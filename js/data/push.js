// 手機推播通知（雲端模式）：這台裝置的通知訂閱、登記到雲端、測試通知。
// - iPhone 需要 iOS 16.4 以上，而且要從「加到主畫面」的 App 打開才有推播功能（Safari 分頁裡沒有）
// - 每台裝置要各自開啟；要送哪些通知（記帳、下週安排、行程）存在個人偏好 prefs.push，所有裝置共用
// - 通知由雲端的 Edge Function「push」送出（見 supabase/README.md）
import { VAPID_PUBLIC_KEY } from '../config.js?v=fbe633cf92';
import { getClient, CloudError, cloudError } from './cloud.js?v=fbe633cf92';

const SYNC_KEY = 'yiqi-push-sync';          // 上次把這台裝置登記到雲端的時間（避免每次打開都登記）
const NOTIFY_CACHE = 'yiqi-notify';          // Service Worker 記下「App 沒開著時點了哪則通知」
const PENDING_OPEN = '__notify-open';

function b64uDecode(str) {
  const s = String(str).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(s + '='.repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
const serverKey = () => b64uDecode(VAPID_PUBLIC_KEY);
function sameServerKey(sub) {
  const k = sub.options?.applicationServerKey;
  if (!k) return true; // 瀏覽器沒提供就當作相同
  const a = new Uint8Array(k); const b = serverKey();
  return a.length === b.length && a.every((x, i) => x === b[i]);
}
const store = {
  get: (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* 忽略 */ } },
  remove: (k) => { try { localStorage.removeItem(k); } catch { /* 忽略 */ } },
};

/** 這台裝置的環境：是不是 iPhone／iPad、是不是從主畫面打開、支不支援推播、通知權限 */
export function pushEnv() {
  const nav = typeof navigator === 'undefined' ? {} : navigator;
  const ios = /iPad|iPhone|iPod/.test(nav.userAgent || '') || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1);
  const standalone = nav.standalone === true || (typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches);
  const supported = !!VAPID_PUBLIC_KEY && 'serviceWorker' in nav && typeof window !== 'undefined' && 'PushManager' in window && 'Notification' in window;
  const permission = typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;
  return { ios, standalone, supported, permission };
}

// 目前狀態（給畫面同步讀取；checked = 已經向瀏覽器確認過）
let status = { checked: false, subscribed: false, ...pushEnv() };
export const pushStatus = () => status;

async function registration(timeoutMs = 10000) {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;
  return Promise.race([navigator.serviceWorker.ready, new Promise((r) => setTimeout(() => r(null), timeoutMs))]);
}
async function currentSubscription(timeoutMs) {
  const reg = await registration(timeoutMs);
  return reg ? reg.pushManager.getSubscription().catch(() => null) : null;
}

/** 重新確認這台裝置的狀態；有變化時回傳 true（畫面需要重畫） */
export async function refreshPushStatus() {
  const env = pushEnv();
  const sub = env.supported ? await currentSubscription(5000) : null;
  const next = { ...env, checked: true, subscribed: !!sub && env.permission === 'granted' };
  const changed = JSON.stringify(next) !== JSON.stringify(status);
  status = next;
  return changed;
}

// 舊版的 Service Worker 收到推播不會顯示通知：開啟前先確認目前這一版會顯示，必要時等它更新
function swHandlesPush(worker) {
  if (!worker) return Promise.resolve(false);
  return new Promise((resolve) => {
    const ch = new MessageChannel();
    const t = setTimeout(() => resolve(false), 1500);
    ch.port1.onmessage = (e) => { clearTimeout(t); resolve(!!e.data?.push); };
    worker.postMessage({ type: 'yiqi-ping' }, [ch.port2]);
  });
}
async function readyRegistration() {
  const reg = await registration();
  if (!reg) throw new CloudError('這個瀏覽器目前無法使用通知，請重新打開 App 再試一次');
  if (await swHandlesPush(reg.active)) return reg;
  await reg.update().catch(() => {});
  for (let i = 0; i < 8; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    if (await swHandlesPush(reg.active)) return reg;
  }
  throw new CloudError('App 正在更新，請把 App 完全關掉再重新打開，然後再按一次「開啟通知」');
}

async function register(sub) {
  const j = sub.toJSON();
  const sb = await getClient();
  const { error } = await sb.rpc('register_push_subscription', {
    p_endpoint: j.endpoint, p_p256dh: j.keys?.p256dh, p_auth: j.keys?.auth, p_user_agent: (navigator.userAgent || '').slice(0, 300),
  });
  if (error) throw cloudError(error);
}

/**
 * 開啟這台裝置的通知。一定要在按鈕的點擊事件裡「直接」呼叫：
 * iPhone 只允許在使用者按下按鈕的當下詢問通知權限（中間不能先等其他事情）。
 */
export async function enablePush(userId) {
  if (typeof Notification === 'undefined') throw new CloudError('這個瀏覽器不支援通知');
  let permission = Notification.permission;
  if (permission !== 'granted') permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    status = { ...status, ...pushEnv(), checked: true, subscribed: false };
    throw Object.assign(new CloudError(permission === 'denied' ? '你沒有允許通知' : '還沒有允許通知'), { permission });
  }
  const reg = await readyRegistration();
  let sub = await reg.pushManager.getSubscription();
  if (sub && !sameServerKey(sub)) { await sub.unsubscribe().catch(() => {}); sub = null; }
  if (!sub) {
    try { sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: serverKey() }); } catch (e) {
      throw new CloudError('手機的推播服務暫時沒有回應，請確認網路後再試一次', { cause: e });
    }
  }
  await register(sub);
  store.set(SYNC_KEY, { mark: `${userId}|${sub.endpoint}`, at: Date.now() });
  status = { ...pushEnv(), checked: true, subscribed: true };
}

/** 關閉這台裝置的通知（先在手機上取消訂閱，確保不會再收到；雲端的紀錄盡量一併刪除） */
export async function disablePush() {
  const sub = await currentSubscription(3000);
  store.remove(SYNC_KEY);
  status = { ...pushEnv(), checked: true, subscribed: false };
  if (!sub) return;
  const endpoint = sub.endpoint;
  await sub.unsubscribe().catch(() => {});
  try {
    const sb = await getClient();
    await sb.from('push_subscriptions').delete().eq('endpoint', endpoint);
  } catch { /* 離線時刪不掉也沒關係：訂閱已取消，雲端下次送出時會發現並自動刪除 */ }
}

/**
 * App 打開時：把這台裝置的訂閱登記到目前的帳號（換過帳號、雲端紀錄被清掉時自動修復），一天最多一次。
 * 使用者在系統設定關掉通知時，順便取消訂閱。
 */
export async function syncPush(userId) {
  const env = pushEnv();
  if (!env.supported) { status = { ...env, checked: true, subscribed: false }; return; }
  let sub = await currentSubscription(10000);
  if (sub && env.permission !== 'granted') { await sub.unsubscribe().catch(() => {}); sub = null; }
  if (sub && !sameServerKey(sub)) {
    // 伺服器換了金鑰：用新金鑰重新訂閱
    await sub.unsubscribe().catch(() => {});
    const reg = await registration(3000);
    sub = reg ? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: serverKey() }).catch(() => null) : null;
  }
  status = { ...env, checked: true, subscribed: !!sub };
  if (!sub) return;
  const mark = `${userId}|${sub.endpoint}`;
  const last = store.get(SYNC_KEY);
  if (last?.mark === mark && Date.now() - last.at < 24 * 3600 * 1000) return;
  await register(sub);
  store.set(SYNC_KEY, { mark, at: Date.now() });
}

/** 登出前：取消這台裝置的通知，避免登出後還收到這個帳號的提醒 */
export async function forgetDevice() {
  try { await disablePush(); } catch { /* 盡量就好 */ }
}

/** 傳送測試通知到這台裝置（由雲端送出，和真正的提醒走同一條路） */
export async function sendTestPush(userId, { retried = false } = {}) {
  const sub = await currentSubscription(3000);
  if (!sub) throw new CloudError('這台裝置還沒有開啟通知');
  const sb = await getClient();
  const { data, error } = await sb.functions.invoke('push', { body: { action: 'test', endpoint: sub.endpoint } });
  if (error) {
    const res = typeof Response !== 'undefined' && error.context instanceof Response ? error.context : null;
    if (!res) throw new CloudError('連不上雲端，請確認網路後再試一次');
    let body = {};
    try { body = await res.json(); } catch { /* 不是 JSON */ }
    if (res.status === 404 && !retried) {
      // 雲端沒有這台裝置的紀錄（例如被清掉了）：重新登記後再試一次
      await register(sub);
      store.set(SYNC_KEY, { mark: `${userId}|${sub.endpoint}`, at: Date.now() });
      return sendTestPush(userId, { retried: true });
    }
    throw new CloudError(body?.error || '暫時無法傳送測試通知，請稍後再試');
  }
  if (!data?.sent) {
    const r = data?.results?.[0];
    throw new CloudError(r ? `推播服務沒有接受這則通知（${r.status}${r.text ? `：${r.text}` : ''}）` : '測試通知沒有送出');
  }
}

/** App 沒開著時點了通知：Service Worker 會記下要打開的網址（2 分鐘內有效），App 打開後讀取一次 */
export async function takePendingOpen() {
  try {
    if (typeof caches === 'undefined') return null;
    const key = new URL(PENDING_OPEN, location.href).href;
    const cache = await caches.open(NOTIFY_CACHE);
    const res = await cache.match(key);
    if (!res) return null;
    await cache.delete(key);
    const { url, at } = await res.json();
    return Date.now() - at < 2 * 60 * 1000 ? url : null;
  } catch { return null; }
}

/** App 開著時顯示系統通知（iPhone 不支援頁面直接 new Notification，要透過 Service Worker） */
export async function showLocalNotification(title, options) {
  const reg = await registration(2000);
  if (reg?.showNotification) return reg.showNotification(title, options);
  return new Notification(title, options); // eslint-disable-line no-new
}
