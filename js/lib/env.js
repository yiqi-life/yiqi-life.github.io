// App 是在哪裡打開的：主畫面的 App、iPhone 的瀏覽器分頁，還是 LINE 這類 App 裡的小瀏覽器。
// 帳號沒有密碼、只記在瀏覽器裡，所以在哪裡打開會影響帳號留不留得住：
// - iPhone 的瀏覽器分頁：一週沒打開這個網站，Safari 會清掉它存的資料；從主畫面打開的 App 不會。
// - LINE、Facebook 裡的小瀏覽器：帳號只留在那個 App 裡，之後用 Safari 或 Chrome 打開會找不到。

const nav = () => (typeof navigator === 'undefined' ? {} : navigator);

export const isIOS = () => /iPad|iPhone|iPod/.test(nav().userAgent || '') || (nav().platform === 'MacIntel' && nav().maxTouchPoints > 1);
export const isStandalone = () => nav().standalone === true || (typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches);

/** 在哪個 App 裡面打開（LINE、Facebook…）；一般瀏覽器和主畫面的 App 回傳空字串 */
export function inAppName() {
  const ua = nav().userAgent || '';
  return /\bLine\//.test(ua) ? 'LINE' : /Instagram/.test(ua) ? 'Instagram' : /Messenger/.test(ua) ? 'Messenger' : /FBAN|FBAV|FB_IAB/.test(ua) ? 'Facebook' : '';
}

/** 帳號可能留不住的地方：'inapp'（LINE 等 App 裡）、'tab'（iPhone 的瀏覽器分頁）；其他地方回傳空字串 */
export const riskyPlace = () => (inAppName() ? 'inapp' : isIOS() && !isStandalone() ? 'tab' : '');

/** 要傳出去的連結。LINE 看到 openExternalBrowser=1 會改用手機的瀏覽器打開，不會留在 LINE 裡 */
export const shareLink = (hash) => `${location.origin}${location.pathname}?openExternalBrowser=1#/${hash}`;
