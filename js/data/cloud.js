// 雲端模式（Supabase）：登入、讀取全部資料、把變更依序寫回雲端、接收其他成員的即時變更。
//
// 運作方式（樂觀更新）：
// 1. 畫面上的操作先由 repo 在記憶體中驗證並套用（和本機模式同一套規則），畫面立即更新。
// 2. 這裡的 store.save() 比對前後差異，轉成資料庫操作排入佇列，依序送出。
// 3. 雲端拒絕（例如權限不足）時，顯示原因並重新從雲端載入，畫面回到雲端的真實狀態。
// 4. 斷線時保留佇列，恢復連線後自動重送；有未送出的變更時，關閉分頁會提醒。

import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from '../config.js?v=fbe633cf92';
import { fromRows, diffToOps } from './cloud-map.js?v=fbe633cf92';
import { StorageError } from './store.js?v=fbe633cf92';

// 雲端回傳的錯誤（訊息已翻成中文，可以直接顯示給使用者）
export class CloudError extends Error {
  constructor(message, options) { super(message, options); this.name = 'CloudError'; }
}

const PROJECT_REF = new URL(SUPABASE_URL).hostname.split('.')[0];
export const AUTH_KEY = `sb-${PROJECT_REF}-auth-token`;

export const cloudConfigured = () => !!(SUPABASE_URL && SUPABASE_PUBLISHABLE_KEY);
export function hasCloudSession() {
  try { return !!localStorage.getItem(AUTH_KEY); } catch { return false; }
}

let clientPromise = null;
export function getClient() {
  // 網址要直接寫在 import() 裡：發布時建置程式會把它換成打包好的同版本元件（不再從外部 CDN 下載）
  clientPromise ||= import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.2/+esm').then(({ createClient }) => createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: AUTH_KEY },
  })).catch((e) => { clientPromise = null; throw new CloudError('無法載入雲端連線元件，請確認網路後再試', { cause: e }); });
  return clientPromise;
}

// 把資料庫錯誤轉成看得懂的中文
export function cloudError(error) {
  if (!error) return new CloudError('雲端發生未知錯誤');
  const msg = error.message || String(error);
  if (/Failed to fetch|NetworkError|fetch failed|Load failed|network/i.test(msg)) {
    const e = new CloudError('目前無法連上雲端，變更會在恢復連線後自動送出'); e.offline = true; return e;
  }
  if (/[一-鿿]/.test(msg)) return new CloudError(msg.replace(/^.*?ERROR:\s*/, ''));
  if (error.code === '42501' || /row-level security|permission denied/i.test(msg)) return new CloudError('雲端拒絕了這個變更：你沒有這個操作的權限');
  if (error.code === '23514') return new CloudError('雲端拒絕了這個變更：資料不符合規則');
  if (/JWT|session|refresh token/i.test(msg)) return new CloudError('登入狀態已失效，請重新整理頁面');
  return new CloudError(`雲端錯誤：${msg}`);
}
const check = ({ data, error }) => { if (error) throw cloudError(error); return data; };

// ───────── 帳號 ─────────
export async function signUpAnonymously(name) {
  const sb = await getClient();
  const n = String(name || '').trim();
  if (!n) throw Object.assign(new CloudError('請輸入你的稱呼'), { fields: { name: '請輸入你的稱呼' } });
  if (n.length > 20) throw Object.assign(new CloudError('稱呼請在 20 字以內'), { fields: { name: '稱呼請在 20 字以內' } });
  const { data, error } = await sb.auth.signInAnonymously({ options: { data: { name: n } } });
  if (error) throw cloudError(error);
  return data.user;
}
export async function previewInvite(token) {
  const sb = await getClient();
  const rows = check(await sb.rpc('preview_invite', { p_token: token }));
  return rows?.[0] || null;
}
export async function joinGroup(token) {
  const sb = await getClient();
  return check(await sb.rpc('join_group', { p_token: token }));
}
export async function createInvite(groupId, { days = 7 } = {}) { // 一次性：一個連結只能讓一個人加入
  const sb = await getClient();
  return check(await sb.rpc('create_invite', { p_group: groupId, p_days: days, p_max_uses: 1 }));
}
export async function listInvites(groupId) {
  const sb = await getClient();
  return check(await sb.from('group_invites').select('id, created_at, expires_at, max_uses, uses, revoked_at, created_by').eq('group_id', groupId).order('created_at', { ascending: false }));
}
export async function revokeInvite(id) {
  const sb = await getClient();
  return check(await sb.rpc('revoke_invite', { p_invite: id }));
}
// ───────── 換裝置登入 ─────────
// 在已登入的裝置產生 10 分鐘有效、只能用一次的代碼
export async function createLoginLink() {
  const sb = await getClient();
  return check(await sb.rpc('create_login_link'));
}
// 在新裝置用代碼登入同一個帳號（由伺服器端的 Edge Function 兌換）
export async function redeemLoginLink(token) {
  const sb = await getClient();
  let res;
  try {
    res = await fetch(`${SUPABASE_URL}/functions/v1/redeem-login-link`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: SUPABASE_PUBLISHABLE_KEY },
      body: JSON.stringify({ token }),
    });
  } catch (e) { throw cloudError(e); }
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.token_hash) throw new CloudError(body.error || '暫時無法登入，請稍後再試');
  const { error } = await sb.auth.verifyOtp({ token_hash: body.token_hash, type: 'magiclink' });
  if (error) throw cloudError(error);
}

export async function signOutEverywhere() {
  clearCachedState();
  const sb = await getClient();
  await sb.auth.signOut({ scope: 'local' });
}

// ───────── 這台裝置上的資料副本（讓 App 打開時可以馬上顯示） ─────────
// 只存雲端讀回來的狀態、依帳號分開；換帳號或登出時刪除。打開 App 後仍會立刻向雲端重新讀取最新資料。
const CACHE_PREFIX = 'yiqi-cloud-cache:';
function sessionUserId() {
  try { return JSON.parse(localStorage.getItem(AUTH_KEY) || 'null')?.user?.id || null; } catch { return null; }
}
export function loadCachedState() {
  const uid = sessionUserId();
  if (!uid) return null;
  try {
    const c = JSON.parse(localStorage.getItem(CACHE_PREFIX + uid) || 'null');
    return c?.session?.userId === uid ? c : null;
  } catch { return null; }
}
export function clearCachedState() {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k?.startsWith(CACHE_PREFIX)) localStorage.removeItem(k);
    }
  } catch { /* 瀏覽器不允許儲存時略過 */ }
}
function saveCachedState(state) {
  if (!state?.session?.userId) return;
  clearCachedState();
  try { localStorage.setItem(CACHE_PREFIX + state.session.userId, JSON.stringify(state)); } catch { /* 空間不足就不保留副本 */ }
}

// 讀取一個資料表的全部可見資料（超過 1000 筆時分頁）
async function selectAll(sb, table, columns = '*', order = null) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    let q = sb.from(table).select(columns).range(from, from + 999);
    if (order) q = q.order(order, { ascending: false });
    const rows = check(await q);
    out.push(...rows);
    if (rows.length < 1000 || (table === 'activities' && out.length >= 500)) break;
  }
  return out;
}

export async function fetchState() {
  const sb = await getClient();
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return null;
  const me = session.user.id;
  const tables = {
    groups: '*', group_members: '*', profiles: '*', categories: '*',
    events: '*, event_participants(user_id, status)', transactions: '*, transaction_splits(user_id, amount)',
    settlements: '*', budgets: '*', tasks: '*', shopping_items: '*', info_cards: '*', attachments: '*',
  };
  // 所有資料表同時讀取（不要一個等一個）
  const [entries, activities, reads, prefs] = await Promise.all([
    Promise.all(Object.entries(tables).map(async ([t, cols]) => [t, await selectAll(sb, t, cols)])),
    sb.from('activities').select('*').order('created_at', { ascending: false }).limit(500).then(check),
    sb.from('activity_reads').select('activity_id').then(check),
    sb.from('user_prefs').select('prefs').eq('user_id', me).maybeSingle().then(check),
  ]);
  const rows = Object.fromEntries(entries);
  rows.activities = activities;
  rows.activity_reads = reads;
  rows.user_prefs = prefs;
  return fromRows(rows, me);
}

// ───────── 執行操作 ─────────
function dataUrlToBlob(dataUrl) {
  const [head, b64] = dataUrl.split(',');
  const mime = /data:([^;]+)/.exec(head)?.[1] || 'application/octet-stream';
  const bin = atob(b64);
  const buf = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
  return new Blob([buf], { type: mime });
}
const safeName = (n) => String(n).replace(/[^\w.\-一-鿿]+/g, '_').slice(0, 80) || 'file';

async function runOp(sb, op) {
  switch (op.type) {
    case 'rpc': return check(await sb.rpc(op.fn, op.args));
    case 'insert': return check(await sb.from(op.table).insert(op.row));
    case 'upsert': return check(await sb.from(op.table).upsert(op.row, { onConflict: op.onConflict, ignoreDuplicates: !!op.ignoreDuplicates }));
    case 'update': {
      const rows = check(await sb.from(op.table).update(op.row).match(op.match).select('*'));
      if (!rows?.length) throw new CloudError('雲端拒絕了這個變更：你沒有修改這筆資料的權限，或資料已被其他成員刪除');
      return rows;
    }
    case 'delete': return check(await sb.from(op.table).delete().match(op.match));
    case 'attach': {
      const a = op.attachment;
      let path = null;
      if (a.dataUrl) {
        path = `${a.groupId}/${a.id}/${safeName(a.name)}`;
        check(await sb.storage.from('attachments').upload(path, dataUrlToBlob(a.dataUrl), { contentType: a.mime, upsert: false }));
      }
      return check(await sb.from('attachments').insert({ id: a.id, group_id: a.groupId, name: a.name, mime: a.mime, size: a.size, storage_path: path }));
    }
    case 'detach': {
      const a = op.attachment;
      check(await sb.from('attachments').delete().eq('id', a.id));
      if (a.storagePath) await sb.storage.from('attachments').remove([a.storagePath]);
      return null;
    }
    default: throw new CloudError(`未知的同步操作：${op.type}`);
  }
}

export async function attachmentUrl(path) {
  const sb = await getClient();
  return check(await sb.storage.from('attachments').createSignedUrl(path, 300)).signedUrl;
}

// ───────── 雲端 store（給 repo 使用，介面與本機 store 相同） ─────────
// stale：initial 是這台裝置上次存下的副本，畫面先顯示它，同步狀態顯示「同步中」直到從雲端讀回最新資料
export function createCloudStore(initial, { stale = false } = {}) {
  let shadow = initial;                // 本機目前認定的狀態（包含尚未送出的變更）
  let queue = [];                      // 等待送出的操作
  let running = false;
  let version = 0;                     // 每次本機變更 +1，用來判斷背景重新載入是否過時
  let status = { state: stale ? 'syncing' : 'synced', pending: 0, error: null, at: new Date().toISOString() };
  if (!stale) saveCachedState(initial);
  const listeners = new Set();
  const handlers = { onRevert: null, onError: null };
  const setStatus = (s) => { status = { ...status, ...s, pending: queue.length }; listeners.forEach((f) => f(status)); };
  const clone = (x) => JSON.parse(JSON.stringify(x));

  async function pump() {
    if (running) return;
    running = true;
    const sb = await getClient();
    while (queue.length) {
      setStatus({ state: 'syncing' });
      const op = queue[0];
      try {
        await runOp(sb, op);
        queue.shift();
      } catch (e) {
        const err = e.offline ? e : cloudError(e);
        if (err.offline) {
          running = false;
          setStatus({ state: 'offline', error: err.message });
          return;
        }
        // 雲端拒絕：丟棄這批變更，回到雲端的真實狀態
        queue = [];
        running = false;
        setStatus({ state: 'error', error: err.message });
        handlers.onError?.(err);
        await api.refresh({ force: true });
        return;
      }
    }
    running = false;
    setStatus({ state: 'synced', error: null, at: new Date().toISOString() });
  }

  const api = {
    key: AUTH_KEY,
    mode: 'cloud',
    simulateFailure: false,
    load() { return clone(shadow); },
    save(next) {
      if (api.simulateFailure) throw new StorageError('（測試用）模擬儲存失敗：資料未寫入');
      const ops = diffToOps(shadow, next);
      shadow = clone(next);
      version++;
      if (ops.length) { queue.push(...ops); setStatus({ state: 'syncing' }); pump(); }
    },
    clear() { queue = []; shadow = null; },
    bytes() { try { return JSON.stringify(shadow).length * 2; } catch { return 0; } },
    get status() { return status; },
    get hasPending() { return queue.length > 0; },
    onStatus(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    set onRevert(fn) { handlers.onRevert = fn; },
    set onError(fn) { handlers.onError = fn; },
    retry() { if (queue.length) pump(); else api.refresh(); },
    // 從雲端重新載入；有尚未送出的變更時先不覆蓋（避免畫面上的修改消失）
    async refresh({ force = false } = {}) {
      if (!force && (queue.length || running)) return 'busy';
      const v = version;
      let fresh;
      try { fresh = await fetchState(); } catch (e) { setStatus({ state: 'offline', error: cloudError(e).message }); return false; }
      if (!fresh) return 'signed-out'; // 登入狀態已失效
      if (!force && v !== version) return 'busy';
      shadow = fresh;
      saveCachedState(fresh);
      handlers.onRevert?.();
      if (!queue.length && !running) setStatus({ state: 'synced', error: force ? status.error : null, at: new Date().toISOString() });
      return true;
    },
  };
  return api;
}

// 即時同步：任何看得到的資料有變動，就（稍候合併後）重新載入
export async function subscribeRealtime(store) {
  const sb = await getClient();
  let timer = null;
  const later = () => { clearTimeout(timer); timer = setTimeout(async () => { if ((await store.refresh()) === 'busy') later(); }, 600); };
  const channel = sb.channel('yiqi-sync').on('postgres_changes', { event: '*', schema: 'public' }, later);
  channel.subscribe();
  window.addEventListener('online', () => store.retry());
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') later(); });
  setInterval(() => { if (store.status.state === 'offline') store.retry(); }, 20000);
  return channel;
}
