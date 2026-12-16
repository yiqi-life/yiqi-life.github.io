// 一起生活：Service Worker（讓 App 沒網路也能打開、打開更快）
// 這個檔案由 tools/build.mjs 產生，請勿直接修改（要改請改 tools/sw.src.js）
//
// 只處理「App 本身」的檔案，不碰資料：
// - 首頁（index.html）：先向網路要最新版；網路不通或太慢（超過 3 秒）時，改用手機上存的那份
//   手機上存的首頁只在「安裝新版」時跟程式一起更新，確保首頁和程式一定是同一版（沒網路時才不會白畫面）
// - assets/ 裡的程式與樣式：檔名含版本雜湊，內容不會變，直接用手機上存的
// - 雲端資料（Supabase）與其他網站：完全不經過這裡，照常連線
const VERSION = "b36dbc0d8e";
const CACHE = `yiqi-app-${VERSION}`;
const PRECACHE = ["./","manifest.webmanifest","icons/apple-touch-icon.png","icons/icon-192.png","icons/icon-512.png","assets/app-6OX4ER33.js","assets/styles-5XOAWACH.css","assets/chunk-MI2V6P6H.js","assets/chunk-WOT6VMZA.js"];
const APP_SCRIPT = "assets/app-6OX4ER33.js"; // 這一版的主程式，用來確認存到的首頁就是這一版
const NAV_TIMEOUT_MS = 3000;
const SCOPE = new URL(self.registration.scope);
const INDEX = new URL('./', SCOPE).href;

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(PRECACHE.map((u) => new Request(new URL(u, SCOPE).href, { cache: 'reload' })));
    // 網站剛更新、首頁還是舊的（例如網路中途斷掉）：這次先不換版，下次打開 App 會自動再試
    const index = await cache.match(INDEX);
    if (!index || !(await index.text()).includes(APP_SCRIPT)) throw new Error('首頁還不是這一版，稍後再更新');
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key.startsWith('yiqi-app-') && key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== SCOPE.origin || !url.pathname.startsWith(SCOPE.pathname)) return;
  const path = url.pathname.slice(SCOPE.pathname.length);
  if (req.mode === 'navigate') {
    if (path === '' || path === 'index.html') event.respondWith(openApp(req));
    return;
  }
  if (path.startsWith('assets/') || path.startsWith('icons/') || path === 'manifest.webmanifest') event.respondWith(fromCache(req));
});

// 打開 App：網路優先（拿到最新版），網路不通或太慢時用手機上存的版本
// （網路拿到的首頁不另外存：手機上的首頁要跟手機上的程式同一版，由安裝新版時一起更新）
async function openApp(req) {
  const cache = await caches.open(CACHE);
  const network = fetch(req.url, { cache: 'no-cache' });
  try {
    const res = await Promise.race([network, new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), NAV_TIMEOUT_MS))]);
    if (res.ok) return res;
    return (await cache.match(INDEX)) || res; // 網站暫時出錯（例如 404、500）時，也先用存著的版本
  } catch {
    const saved = await cache.match(INDEX);
    if (saved) { network.catch(() => {}); return saved; }
    return network; // 手機上還沒有存過：只能等網路
  }
}

// 有版本雜湊的檔案：手機上有就直接用，沒有再下載並存起來
async function fromCache(req) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok && res.type === 'basic') cache.put(req, res.clone());
  return res;
}
