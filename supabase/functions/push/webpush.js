// Web Push：把通知加密後送到手機的推播服務（Apple、Google、Mozilla、Microsoft）。
// 只用 WebCrypto 實作，不依賴第三方套件（Supabase Edge Functions 的 Deno 與 Node 都能執行）：
// - 訊息加密：RFC 8291（Message Encryption for Web Push）＋ RFC 8188（aes128gcm）
// - 伺服器身分：RFC 8292（VAPID），用 ES256 簽署的 JWT

const te = new TextEncoder();

export function b64uEncode(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function b64uDecode(str) {
  const s = String(str).replace(/=+$/, '').replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(s + '='.repeat((4 - (s.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
async function hkdf(salt, ikm, info, length) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}

/** 讀入 VAPID 金鑰：公鑰是 65 bytes 未壓縮點的 base64url，私鑰是 32 bytes 的 base64url */
export async function importVapidKeys({ publicKey, privateKey }) {
  const pub = b64uDecode(publicKey);
  if (pub.length !== 65 || pub[0] !== 4) throw new Error('VAPID 公鑰格式不正確');
  if (b64uDecode(privateKey).length !== 32) throw new Error('VAPID 私鑰格式不正確');
  const jwk = { kty: 'EC', crv: 'P-256', x: b64uEncode(pub.slice(1, 33)), y: b64uEncode(pub.slice(33)), d: privateKey.replace(/=+$/, '') };
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  return { publicKey: b64uEncode(pub), key };
}

/** VAPID 的 Authorization 標頭（JWT 有效 12 小時；推播服務規定不能超過 24 小時） */
export async function vapidAuthorization(endpoint, vapid, subject, now = Date.now()) {
  const header = b64uEncode(te.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64uEncode(te.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject })));
  const unsigned = `${header}.${claims}`;
  // WebCrypto 的 ECDSA 簽章本來就是 JWT 要的 r||s（64 bytes）格式
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, vapid.key, te.encode(unsigned));
  return `vapid t=${unsigned}.${b64uEncode(sig)}, k=${vapid.publicKey}`;
}

/** 依 RFC 8291 加密通知內容（只有那台手機解得開）。salt、localKeys 只在測試時指定 */
export async function encryptPayload(plaintext, p256dh, authSecret, { salt, localKeys } = {}) {
  const uaPublic = b64uDecode(p256dh);
  const auth = b64uDecode(authSecret);
  if (uaPublic.length !== 65 || uaPublic[0] !== 4) throw new Error('裝置公鑰（p256dh）格式不正確');
  if (auth.length !== 16) throw new Error('裝置驗證碼（auth）格式不正確');
  const s = salt || crypto.getRandomValues(new Uint8Array(16));
  const keys = localKeys || await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, keys.privateKey, 256));
  const ikm = await hkdf(auth, shared, concat(te.encode('WebPush: info\0'), uaPublic, asPublic), 32);
  const cek = await hkdf(s, ikm, te.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(s, ikm, te.encode('Content-Encoding: nonce\0'), 12);
  const data = typeof plaintext === 'string' ? te.encode(plaintext) : plaintext;
  if (data.length > 3000) throw new Error('通知內容太長');
  const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aes, concat(data, new Uint8Array([2]))));
  // 標頭：salt(16) | record size(4) | 公鑰長度(1) | 這次的臨時公鑰(65)
  const header = new Uint8Array(21 + asPublic.length);
  header.set(s, 0);
  new DataView(header.buffer).setUint32(16, 4096);
  header[20] = asPublic.length;
  header.set(asPublic, 21);
  return concat(header, cipher);
}

/**
 * 送出一則通知。回傳 { ok, status, gone, text }：
 * gone = 推播服務說這個訂閱已失效（使用者關掉通知、刪掉 App），應該刪除
 */
// 只送到已知的推播服務（Apple、Google、Mozilla、Microsoft）；和資料庫 register_push_subscription 的檢查相同
const PUSH_SERVICE = /^https:\/\/([a-z0-9-]+\.)*(push\.apple\.com|googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com)\//;
export const isPushEndpoint = (url) => typeof url === 'string' && PUSH_SERVICE.test(url);

export async function sendWebPush(sub, payload, { vapid, subject, ttl = 3600, urgency = 'normal', fetchImpl = fetch } = {}) {
  // 不明的網址不送，並當作失效的訂閱（呼叫端會刪掉）
  if (!isPushEndpoint(sub.endpoint)) return { ok: false, status: 0, gone: true, text: '不是已知的推播服務網址' };
  const body = await encryptPayload(JSON.stringify(payload), sub.p256dh, sub.auth);
  const res = await fetchImpl(sub.endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Encoding': 'aes128gcm',
      TTL: String(Math.max(0, Math.round(ttl))),
      Urgency: urgency,
      Authorization: await vapidAuthorization(sub.endpoint, vapid, subject),
    },
    body,
  });
  const ok = res.status >= 200 && res.status < 300;
  const text = ok ? '' : (await res.text().catch(() => '')).slice(0, 300);
  return { ok, status: res.status, gone: res.status === 404 || res.status === 410, text };
}
