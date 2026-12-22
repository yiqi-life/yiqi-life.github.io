// 雲端模式（Supabase）：登入、讀取全部資料、把變更依序寫回雲端、接收其他成員的即時變更。
//
// 運作方式（樂觀更新）：
// 1. 畫面上的操作先由 repo 在記憶體中驗證並套用（和本機模式同一套規則），畫面立即更新。
// 2. 這裡的 store.save() 比對前後差異，轉成資料庫操作排入佇列，依序送出。
// 3. 雲端拒絕（例如權限不足）時，只撤回那一次儲存的內容，其他變更照常送出；全部送完後重新從雲端載入，畫面回到雲端的真實狀態。
// 4. 斷線或雲端暫時忙碌時保留佇列，稍後自動重送；有未送出的變更時，關閉分頁會提醒。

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

// 更新登入憑證失敗時，登入元件只把 500～504、520～530 當成「雲端暫時故障」；其他錯誤（用量超過 402、被防火牆擋 403、
// 太頻繁 429、專案暫停 540…）它都會直接刪掉這台裝置的登入資料，免密碼帳號就再也回不來了。
// 所以只有雲端明確說「這個登入已經失效」時才原樣交給它，其他一律改成 503，稍後會再試。
const LOGIN_DEAD = /^(refresh_token_not_found|refresh_token_already_used|session_not_found|session_expired|user_not_found|user_banned)$/;
async function cloudFetch(input, init) {
  const res = await fetch(input, init);
  if (res.ok || !/\/auth\/v1\/token\b/.test(typeof input === 'string' ? input : input?.url || String(input))) return res;
  const body = await res.clone().json().catch(() => null) || {};
  const dead = res.status < 500 && ([body.code, body.error_code].some((c) => LOGIN_DEAD.test(c)) || /invalid refresh token|refresh token is not valid/i.test(`${body.msg || ''} ${body.message || ''} ${body.error_description || ''}`));
  return dead ? res : new Response(JSON.stringify({ message: `temporary (${res.status})` }), { status: 503, headers: { 'Content-Type': 'application/json' } });
}

let clientPromise = null;
export function getClient() {
  // 網址要直接寫在 import() 裡：發布時建置程式會把它換成打包好的同版本元件（不再從外部 CDN 下載）
  clientPromise ||= import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.2/+esm').then(({ createClient }) => createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: AUTH_KEY },
    global: { fetch: cloudFetch },
  })).catch((e) => { clientPromise = null; throw new CloudError('無法載入雲端連線元件，請確認網路後再試', { cause: e }); });
  return clientPromise;
}

// 更新登入憑證失敗後，登入元件有 60 秒會直接回報上次的失敗、不真的重試。
// 使用者按了「同步」或網路剛恢復時先解除，才不會按了沒反應（欄位是元件內部的，換版本後若不存在就略過）
async function allowRefreshNow() {
  try {
    const { auth } = await getClient();
    if ('lastRefreshFailure' in auth) auth.lastRefreshFailure = null;
  } catch { /* 連線元件還沒載入 */ }
}

// 網路不通或雲端暫時故障，導致無法確認登入狀態（不是「已登出」）
function offlineError(message = '目前無法連上雲端，變更會在恢復連線後自動送出') {
  const e = new CloudError(message);
  e.offline = true;
  return e;
}

// 把資料庫錯誤轉成看得懂的中文
export function cloudError(error) {
  if (!error) return new CloudError('雲端發生未知錯誤');
  const msg = error.message || String(error);
  if (error.offline) return error;
  if (/Failed to fetch|NetworkError|fetch failed|Load failed|network/i.test(msg)) return offlineError();
  if (/[一-鿿]/.test(msg)) return new CloudError(msg.replace(/^.*?ERROR:\s*/, ''));
  if (error.code === '42501' || /row-level security|permission denied/i.test(msg)) return new CloudError('雲端拒絕了這個變更：你沒有這個操作的權限');
  if (error.code === '23514') return new CloudError('雲端拒絕了這個變更：資料不符合規則');
  if (/JWT|session|refresh token/i.test(msg)) return new CloudError('登入狀態已失效，請重新整理頁面');
  return new CloudError(`雲端錯誤：${msg}`);
}
const check = ({ data, error }) => { if (error) throw cloudError(error); return data; };

// 送出變更時用：分清楚「雲端暫時忙碌／登入憑證剛好過期」與「雲端拒絕這筆資料」。
// 前者要保留變更、稍後再送；後者才撤回。分錯的話，使用者記的帳會不見。
const TEMPORARY_STATUS = new Set([401, 408, 425, 429, 502, 503, 504]);
const TEMPORARY_CODE = /^(08|40|53|57|58)[0-9A-Z]{3}$|^55P03$|^PGRST(00|30)/; // 連線中斷、資源不足、逾時、鎖定、登入憑證過期
function sendError(error, status) {
  const st = Number(status || error?.status || error?.statusCode) || 0;
  const code = String(error?.code || '');
  if (TEMPORARY_STATUS.has(st) || st >= 520 || (st === 500 && !code) || TEMPORARY_CODE.test(code)) return offlineError('雲端暫時忙碌，變更會在稍後自動送出');
  return cloudError(error);
}
const checkSent = ({ data, error, status }) => { if (error) throw sendError(error, status); return data; };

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
  clearLocalCopies();
  const sb = await getClient();
  await sb.auth.signOut({ scope: 'local' });
}

// ───────── 這台裝置上的資料副本（讓 App 打開時可以馬上顯示、沒網路也能用） ─────────
// 依帳號分開存放：畫面上的資料（含還沒送出的變更），以及等待送出的變更。換帳號或登出時刪除。
// 打開 App 後會先送出等待中的變更，再向雲端讀取最新資料。
const CACHE_PREFIX = 'yiqi-cloud-cache:';
const PENDING_PREFIX = 'yiqi-cloud-pending:';
/** 登出或登入失效時：刪掉這台裝置上的資料副本與尚未送出的變更 */
export function clearLocalCopies() {
  clearCachedState();
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k?.startsWith(PENDING_PREFIX)) localStorage.removeItem(k);
    }
  } catch { /* 瀏覽器不允許儲存時略過 */ }
}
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
  // 還沒上傳的照片內容很大，不放進副本（等待送出的變更裡另有一份）
  const slim = state.attachments?.some((a) => a.dataUrl) ? { ...state, attachments: state.attachments.map((a) => (a.dataUrl ? { ...a, dataUrl: null } : a)) } : state;
  try { localStorage.setItem(CACHE_PREFIX + state.session.userId, JSON.stringify(slim)); } catch { /* 空間不足就不保留副本 */ }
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
  const { data, error } = await sb.auth.getSession();
  const session = data?.session;
  if (!session) {
    // 登入過期需要更新、但這時網路不通或雲端暫時故障：登入資料仍留在這台裝置上，這不是「已登出」。
    // （只有雲端明確拒絕時，登入元件才會自己刪掉登入資料；在那之前絕不能當成登出，否則免密碼帳號就回不來了）
    if (error && hasCloudSession()) throw offlineError('目前連不上雲端，暫時無法確認登入狀態。恢復連線後會自動同步');
    return null;
  }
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

// 重送已經成功過的新增（例如 App 在送出後、記錄完成前被關掉）：雲端已有同一個 id，視為成功
const isDuplicateId = (error) => error?.code === '23505' && /_pkey|\(id\)=/.test(`${error.message || ''} ${error.details || ''}`);
const isDuplicateFile = (error) => String(error?.statusCode ?? error?.status ?? '') === '409' || /already exists|duplicate/i.test(error?.message || '');
function checkInsert({ error, status }) { if (error && !isDuplicateId(error)) throw sendError(error, status); return null; }

// 送出前先確認登入憑證有效。過期又暫時換不到新的時，元件會改用「未登入」的身分送出，
// 雲端就會以權限不足拒絕，變更會被誤以為無效而撤回；所以這時要先等，不能送
async function requireSession(sb) {
  const { data } = await sb.auth.getSession();
  if (!data?.session) throw offlineError(hasCloudSession() ? '目前連不上雲端，暫時無法確認登入狀態。恢復連線後會自動同步' : '登入狀態已失效，請重新整理頁面');
}

async function runOp(sb, op) {
  switch (op.type) {
    case 'rpc': {
      const res = await sb.rpc(op.fn, op.args);
      return op.fn === 'create_group' ? checkInsert(res) : checkSent(res);
    }
    case 'insert': return checkInsert(await sb.from(op.table).insert(op.row));
    case 'upsert': return checkSent(await sb.from(op.table).upsert(op.row, { onConflict: op.onConflict, ignoreDuplicates: !!op.ignoreDuplicates }));
    case 'update': {
      const rows = checkSent(await sb.from(op.table).update(op.row).match(op.match).select('*'));
      if (!rows?.length) throw new CloudError('雲端拒絕了這個變更：你沒有修改這筆資料的權限，或資料已被其他成員刪除');
      return rows;
    }
    case 'delete': return checkSent(await sb.from(op.table).delete().match(op.match));
    case 'attach': {
      const a = op.attachment;
      let path = null;
      if (a.dataUrl) {
        path = `${a.groupId}/${a.id}/${safeName(a.name)}`;
        const { error } = await sb.storage.from('attachments').upload(path, dataUrlToBlob(a.dataUrl), { contentType: a.mime, upsert: false });
        if (error && !isDuplicateFile(error)) throw sendError(error);
      }
      return checkInsert(await sb.from('attachments').insert({ id: a.id, group_id: a.groupId, name: a.name, mime: a.mime, size: a.size, storage_path: path }));
    }
    case 'detach': {
      const a = op.attachment;
      checkSent(await sb.from('attachments').delete().eq('id', a.id));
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
  let running = false;
  let version = 0;                     // 每次本機變更 +1，用來判斷背景重新載入是否過時
  // 等待送出的操作。也存在這台裝置上：沒網路時新增的資料，關掉 App 後再打開仍會補送，不會不見
  const pendingKey = initial?.session?.userId ? PENDING_PREFIX + initial.session.userId : null;
  let queue = loadPending();
  // 同一次儲存產生的操作編成同一批（op.batch）：雲端拒絕其中一項時，只撤回這一批
  let batchSeq = 0;
  const newBatch = () => `${Date.now().toString(36)}-${++batchSeq}`;
  let rejected = [];                   // 這一輪被雲端拒絕的變更，送完後一次告訴使用者
  let needReload = false;              // 有變更被拒絕：畫面上還留著那筆內容，要重新載入雲端資料才會還原
  let status = { state: stale || queue.length ? 'syncing' : 'synced', pending: queue.length, error: null, at: new Date().toISOString() };
  if (!stale) saveCachedState(initial);
  const listeners = new Set();
  const handlers = { onRevert: null, onError: null };
  const setStatus = (s) => { status = { ...status, ...s, pending: queue.length }; listeners.forEach((f) => f(status)); };
  const clone = (x) => JSON.parse(JSON.stringify(x));

  function loadPending() {
    if (!pendingKey) return [];
    try {
      const p = JSON.parse(localStorage.getItem(pendingKey) || 'null');
      return Array.isArray(p?.ops) ? p.ops : [];
    } catch { return []; }
  }
  function persistPending() {
    if (!pendingKey) return;
    const write = (ops) => localStorage.setItem(pendingKey, JSON.stringify({ v: 1, at: new Date().toISOString(), ops }));
    try {
      if (!queue.length) { localStorage.removeItem(pendingKey); return; }
      try { write(queue); } catch {
        // 空間不足（多半是還沒上傳的照片太大）：照片以外的變更仍要保住
        write(queue.map((op) => (op.type === 'attach' && op.attachment.dataUrl ? { ...op, attachment: { ...op.attachment, dataUrl: null } } : op)));
      }
    } catch {
      // 連這樣都寫不進去：刪掉舊的紀錄，避免下次打開時重送過時的變更（App 開著時仍會照常送出）
      try { localStorage.removeItem(pendingKey); } catch { /* 忽略 */ }
    }
  }

  // 這批變更是哪一筆資料（提示訊息用），例如「水費」
  function nameOf(ops) {
    for (const op of ops) {
      const name = op.args?.p?.title || op.row?.title || op.row?.name || op.args?.p_name || op.attachment?.name;
      if (name) return String(name).slice(0, 20);
    }
    return '';
  }
  function reportRejected() {
    const list = rejected;
    rejected = [];
    if (list.length) handlers.onError?.(list[0].error, list.map((r) => r.name));
  }

  async function pump() {
    if (running) return;
    running = true;
    const pause = (err) => { // 連不上：變更留著，恢復連線後再送
      running = false;
      setStatus({ state: 'offline', error: err.message });
      reportRejected();
    };
    let sb;
    try { sb = await getClient(); } catch (e) { pause(cloudError(e)); return; }
    while (queue.length) {
      setStatus({ state: 'syncing' });
      const op = queue[0];
      try {
        await requireSession(sb);
        await runOp(sb, op);
        queue.shift();
        persistPending();
      } catch (e) {
        const err = e.offline ? e : cloudError(e);
        if (err.offline) { pause(err); return; }
        // 雲端拒絕：只撤回同一次儲存的內容；離線時記的其他帳目、行程照常送出
        const batch = queue.filter((x) => x === op || (op.batch && x.batch === op.batch));
        queue = queue.filter((x) => !batch.includes(x));
        persistPending();
        rejected.push({ error: err, name: nameOf(batch) });
        needReload = true;
      }
    }
    running = false;
    if (needReload) {
      setStatus({ state: 'error', error: rejected[0]?.error.message || status.error });
      reportRejected();
      await api.refresh({ force: true });
      return;
    }
    setStatus({ state: 'synced', error: null, at: new Date().toISOString() });
  }
  // 上次沒送出的變更：App 一打開就補送（沒網路時會顯示「離線」，恢復連線後自動重試）
  if (queue.length) setTimeout(pump, 0);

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
      if (ops.length) {
        const batch = newBatch();
        queue.push(...ops.map((op) => ({ ...op, batch })));
        persistPending();
        saveCachedState(shadow); // 下次打開時，畫面上也看得到這次的變更
        setStatus({ state: 'syncing' });
        pump();
      }
    },
    clear() { queue = []; persistPending(); shadow = null; },
    bytes() { try { return JSON.stringify(shadow).length * 2; } catch { return 0; } },
    get status() { return status; },
    get hasPending() { return queue.length > 0; },
    onStatus(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    set onRevert(fn) { handlers.onRevert = fn; },
    set onError(fn) { handlers.onError = fn; },
    // now：使用者按了「同步」、或剛恢復連線，要馬上重試；平常每 20 秒的自動重試不用
    async retry({ now = false } = {}) {
      if (now) await allowRefreshNow();
      if (queue.length) pump(); else api.refresh();
    },
    // 從雲端重新載入；有尚未送出的變更時先不覆蓋（避免畫面上的修改消失）
    async refresh({ force = false } = {}) {
      if (!force && (queue.length || running)) return 'busy';
      const v = version;
      let fresh;
      try { fresh = await fetchState(); } catch (e) { setStatus({ state: 'offline', error: cloudError(e).message }); return false; }
      if (!fresh) return 'signed-out'; // 登入狀態已失效
      // 讀取期間又有新的變更：先送出去，送完會再重新載入（直接蓋掉的話，剛記的內容會從畫面上消失一下）
      if (v !== version) {
        if (!force) return 'busy';
        needReload = true;
        if (queue.length || running) return 'busy';
        return api.refresh({ force });
      }
      needReload = queue.length > 0 || running; // 強制載入時還有沒送完的變更：送完後再載入一次，畫面才會完整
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
  window.addEventListener('online', () => store.retry({ now: true }));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (store.status.state === 'offline') store.retry({ now: true }); else later();
  });
  setInterval(() => { if (store.status.state === 'offline') store.retry(); }, 20000);
  return channel;
}
