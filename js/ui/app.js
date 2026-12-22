// 應用程式外殼：路由、版面、群組切換、事件委派、站內通知與提醒。
import { html, render as toHTML } from '../lib/html.js?v=fbe633cf92';
import { fmtDate, fmtDateTime, monthOf, relativeDay } from '../lib/dates.js?v=fbe633cf92';
import { inAppName, isIOS, isStandalone, riskyPlace } from '../lib/env.js?v=fbe633cf92';
import { createRepo } from '../data/repo.js?v=fbe633cf92';
import { createStore, MemoryStorage } from '../data/store.js?v=fbe633cf92';
import { buildSeed } from '../data/seed.js?v=fbe633cf92';
import { colorValue, PURPOSES } from '../data/model.js?v=fbe633cf92';
import { icon } from './icons.js?v=fbe633cf92';
import { toast, openDialog, confirmDialog, attempt, avatar, empty, field, errorMessage, closeAllDialogs, closeTopDialog, hasUnsavedDialog } from './core.js?v=fbe633cf92';
import {
  openEventForm, openEventDetail, openTxForm, openTxDetail, openTaskForm, openShoppingForm, openInfoForm, openGroupForm, toggleTaskWithFeedback, openLinked,
} from './forms.js?v=fbe633cf92';
import { openQuickSay } from './quick-say.js?v=fbe633cf92';
import { occFromKey, activityText } from './views/shared.js?v=fbe633cf92';
import * as overview from './views/overview.js?v=fbe633cf92';
import * as calendar from './views/calendar.js?v=fbe633cf92';
import * as money from './views/money.js?v=fbe633cf92';
import * as tasks from './views/tasks.js?v=fbe633cf92';
import * as vault from './views/vault.js?v=fbe633cf92';
import * as groups from './views/groups.js?v=fbe633cf92';
import * as settings from './views/settings.js?v=fbe633cf92';
import * as cloud from '../data/cloud.js?v=fbe633cf92';
import * as push from '../data/push.js?v=fbe633cf92';

// ───────── 儲存（瀏覽器不允許時退回記憶體並警告） ─────────
let storageWarning = '';
function pickStorage() {
  try {
    const k = '__yiqi_probe';
    window.localStorage.setItem(k, '1');
    window.localStorage.removeItem(k);
    return window.localStorage;
  } catch {
    storageWarning = '這個瀏覽器不允許網站儲存資料（可能是無痕模式或封鎖了網站資料），重新整理後資料會消失。';
    return new MemoryStorage();
  }
}
const OPEN_SPACE_KEY = 'yiqi-open-space';   // 加入群組後重新整理，要切換到的群組
const FLASH_KEY = 'yiqi-flash';             // 重新整理後要顯示的訊息
const LOGIN_OK_KEY = 'yiqi-login-ok';      // 用登入連結登入成功，重新整理後顯示提示
const INVITE_KEY = 'yiqi-invite';           // 歡迎畫面上尚未使用的邀請連結
const session = { // sessionStorage 在部分瀏覽器設定下會丟出錯誤
  get: (k) => { try { return sessionStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { sessionStorage.setItem(k, v); } catch { /* 忽略 */ } },
  remove: (k) => { try { sessionStorage.removeItem(k); } catch { /* 忽略 */ } },
};
// 有雲端登入狀態時改用雲端資料；否則沿用本機（示範／本機帳號）
const SIGNED_OUT_MSG = '這台裝置的登入已經失效。如果你在其他裝置還登入著，請在那台打開「設定 › 在其他裝置登入」，再把連結貼到這裡，就能回到原本的帳號。';
let bootError = null;
let staleBoot = false; // 先用這台裝置上次的資料副本顯示畫面，背景再從雲端讀取最新資料
async function pickStore() {
  if (cloud.cloudConfigured() && cloud.hasCloudSession()) {
    const cached = cloud.loadCachedState();
    if (cached) { staleBoot = true; return cloud.createCloudStore(cached, { stale: true }); }
    try {
      // 網路卡住時不要一直停在「載入中」：20 秒後改顯示可以重試的畫面
      const state = await Promise.race([
        cloud.fetchState(),
        new Promise((_, reject) => setTimeout(() => reject(new Error('連線雲端的時間太久了，可能是網路不穩')), 20000)),
      ]);
      if (state) return cloud.createCloudStore(state);
      // 雲端明確表示登入已失效（網路不通不會走到這裡）
      localStorage.removeItem(cloud.AUTH_KEY);
      cloud.clearLocalCopies();
      await Promise.race([push.forgetDevice(), new Promise((r) => setTimeout(r, 3000))]); // 不要再收到這個帳號的提醒
      session.set(FLASH_KEY, SIGNED_OUT_MSG);
    } catch (e) {
      bootError = e;
      return createStore({ storage: new MemoryStorage() });
    }
  }
  return createStore({ storage: pickStorage() });
}
const SEEN = { seen: true }; // 網址紀錄的標記：用來分辨「返回」和「點連結」
// 換裝置登入連結：#/device/<一次性代碼>
// 這台裝置還沒有雲端帳號時，直接登入；已經有帳號時，等畫面出來後先詢問（避免不小心換掉目前的帳號）
let deviceToken = (/^#\/?device\/([0-9a-f]{64})$/i.exec(location.hash) || [])[1]?.toLowerCase() || null;
let deviceResult = null; // { ok: true } 或 { error }
if (deviceToken) {
  history.replaceState(SEEN, '', `${location.pathname}#/overview`); // 代碼不留在網址列
  if (cloud.cloudConfigured() && !cloud.hasCloudSession()) {
    document.getElementById('app').innerHTML = '<p style="padding:24px">正在登入你的帳號…</p>';
    try { await cloud.redeemLoginLink(deviceToken); deviceResult = { ok: true }; } catch (e) { deviceResult = { error: e }; }
    deviceToken = null;
  }
}
const store = await pickStore();
const repo = createRepo({ store, buildSeed });
const isCloud = () => store.mode === 'cloud';

const more = {
  title: '更多',
  render: (ctx) => html`<div class="page-head"><div><h1 class="page-title" tabindex="-1">更多</h1></div></div>
    <ul class="more-list card">${[['groups', 'users', '群組', '成員、邀請、權限與分類'], ['vault', 'folder', '重要資料', '地址、聯絡、訂位、保固'], ['settings', 'settings', '設定', '個人資料、提醒、隱私、匯出']].map(([r, ic, t, s]) => html`
      <li><a href="#/${r}" class="more-item">${icon(ic)}<span><strong>${t}</strong><small>${s}</small></span>${icon('chevronR', { size: 18 })}</a></li>`)}
      <li><button type="button" class="more-item" data-action="open-notifications">${icon('bell')}<span><strong>通知</strong><small>${ctx.repo.unreadCount() ? `${ctx.repo.unreadCount()} 則新的` : '家人新增或修改了什麼'}</small></span>${icon('chevronR', { size: 18 })}</button></li></ul>`,
};
const VIEWS = { overview, calendar, money, tasks, vault, groups, settings, more };
const NAV = [
  ['overview', 'home', '總覽'], ['calendar', 'calendar', '行事曆'], ['money', 'wallet', '記帳'], ['tasks', 'check', '待辦'],
  ['vault', 'folder', '重要資料'], ['groups', 'users', '群組'], ['settings', 'settings', '設定'],
];
const MOBILE_NAV = [['overview', 'home', '總覽'], ['calendar', 'calendar', '行事曆'], ['money', 'wallet', '記帳'], ['tasks', 'check', '待辦'], ['more', 'more', '更多']];

const ui = {
  route: 'overview', spaceId: null, month: null, groupId: null, revealed: new Set(),
  cal: { view: 'month', cursor: null, selected: null, listMode: 'upcoming', filters: { categoryId: '', memberId: '', status: 'all' } },
  money: { tab: 'list', filters: { type: '', categoryId: '', payerId: '', memberId: '' } },
  tasks: { tab: 'tasks', filters: { assigneeId: '', due: 'all', status: 'open' } },
};
const ctx = { repo, ui, refresh: scheduleRender, go, switchSpace, flash: null, cloud: isCloud() ? { store, ...cloud } : null };

function go(route, { tab } = {}) {
  if (route === 'money' && tab) ui.money.tab = tab;
  if (location.hash === `#/${route}`) { renderNow(); focusTitle(); } else location.hash = `#/${route}`;
}
function switchSpace(id, { silent = false } = {}) {
  if (id === ui.spaceId) return;
  closeAllDialogs();
  ui.spaceId = id;
  ui.revealed.clear();
  ui.money.filters = { type: '', categoryId: '', payerId: '', memberId: '' };
  ui.cal.filters = { categoryId: '', memberId: '', status: 'all' };
  ui.tasks.filters.assigneeId = '';
  repo.rememberSpace(id);
  scheduleRender();
  const s = repo.getSpace(id);
  announce(`已切換到「${s.name}」`);
  if (!silent) toast(`已切換到 ${s.icon} ${s.name}`, { type: 'info', duration: 2500 });
}
function announce(text) { const el = document.getElementById('sr-live'); if (el) { el.textContent = ''; setTimeout(() => { el.textContent = text; }, 50); } }

// ───────── 版面 ─────────
function spaceButton(space, cls) {
  return html`<button type="button" class="space-btn ${cls}" data-action="open-switcher" aria-haspopup="dialog" aria-label="目前空間：${space.name}，點擊切換群組">
    <span class="sb-icon" aria-hidden="true">${space.icon}</span><span class="sb-text"><strong>${space.name}</strong><small>${space.kind === 'personal' ? '個人・只有你' : `${PURPOSES[space.purpose]}・${space.memberCount} 人・${space.role === 'admin' ? '管理員' : '成員'}`}</small></span>${icon('chevronD', { size: 16 })}</button>`;
}
// 同步狀態小標籤（狀態改變時直接更新這個元素，不重繪整頁）
const SYNC_TEXT = { synced: ['已同步', 'ok'], syncing: ['同步中…', 'busy'], offline: ['離線', 'warn'], error: ['同步失敗', 'bad'] };
function syncPill(st) {
  const [text, tone] = SYNC_TEXT[st.state] || SYNC_TEXT.synced;
  const extra = st.pending && st.state !== 'synced' ? `・${st.pending} 項待送出` : '';
  const tip = st.state === 'offline' ? '目前連不上雲端，變更會在恢復連線後自動送出。點擊立即重試。'
    : st.state === 'error' ? `${st.error || '雲端拒絕了變更'}。點擊重新載入雲端資料。` : '資料會自動和雲端同步。點擊重新載入。';
  return html`<button type="button" id="sync-pill" class="sync-pill sync-${tone}" data-action="sync-retry" title="${tip}" aria-label="同步狀態：${text}${extra}。${tip}"><span class="sync-dot" aria-hidden="true"></span><span class="sync-text">${text}${extra}</span></button>`;
}
function updateSyncPill(st) {
  const el = document.getElementById('sync-pill');
  if (el) el.outerHTML = toHTML(syncPill(st));
}

function layout(content, space, me) {
  const unread = repo.unreadCount();
  const demo = repo.mode() === 'demo';
  const active = (r) => (ui.route === r || (r === 'more' && ['vault', 'groups', 'settings'].includes(ui.route)));
  return html`<a href="#main" class="skip-link">跳到主要內容</a>
  <div class="shell" style="--accent:${colorValue(space.color)}">
    <aside class="sidebar" aria-label="主選單">
      <a href="#/overview" class="brand"><span class="brand-mark" aria-hidden="true">一</span>一起生活</a>
      ${spaceButton(space, 'side')}
      <nav aria-label="主要頁面"><ul class="side-nav">${NAV.map(([r, ic, l]) => html`<li><a href="#/${r}" class="nav-link ${ui.route === r ? 'on' : ''}" ${ui.route === r ? html`aria-current="page"` : ''}>${icon(ic)}<span>${l}</span></a></li>`)}</ul></nav>
      <div class="side-foot">
        <button type="button" class="nav-link" data-action="open-notifications">${icon('bell')}<span>通知</span>${unread ? html`<span class="count-badge">${unread}<span class="sr-only"> 則未讀</span></span>` : ''}</button>
        <a href="#/settings" class="me-link">${avatar(me, { size: 30 })}<span><strong>${me.name}</strong><small>${isCloud() ? '雲端同步・免密碼帳號' : demo ? '示範模式・未登入' : '本機帳號・未登入'}</small></span></a>
      </div>
    </aside>
    <div class="main-col">
      <header class="topbar">
        ${spaceButton(space, 'top')}
        <div class="top-actions">
          ${isCloud() ? syncPill(store.status) : ''}
          ${space.archived ? '' : html`<button type="button" class="btn btn-primary btn-sm desk-only" data-action="quick-add">${icon('plus', { size: 16 })} 新增</button>`}
          <button type="button" class="icon-btn bell" data-action="open-notifications" aria-label="通知${unread ? `，${unread} 則未讀` : ''}">${icon('bell')}${unread ? html`<span class="dot-badge" aria-hidden="true">${unread > 9 ? '9+' : unread}</span>` : ''}</button>
          <a href="#/settings" class="mob-only me-mini" aria-label="設定與個人資料">${avatar(me, { size: 30 })}</a>
        </div>
      </header>
      ${demo || storageWarning ? html`<div class="mode-banner" role="note">${icon('info', { size: 16 })}<span>${storageWarning || html`<strong>示範模式</strong>：資料只存在這個瀏覽器，你現在是「${me.name}」。`} <a href="#/settings">說明</a></span></div>` : ''}
      ${space.archived ? html`<div class="mode-banner archived" role="note">${icon('archive', { size: 16 })}<span>「${space.name}」已封存，內容為唯讀。${space.role === 'admin' ? html`<button type="button" class="link-btn inline" data-action="unarchive" data-id="${space.id}">取消封存</button>` : '只有管理員可以取消封存。'}</span></div>` : ''}
      <main id="main" tabindex="-1" class="main">${content}</main>
    </div>
    <nav class="bottom-nav" aria-label="主要頁面">${MOBILE_NAV.map(([r, ic, l]) => html`<a href="#/${r}" class="bn-link ${active(r) ? 'on' : ''}" ${active(r) ? html`aria-current="page"` : ''}>${icon(ic, { size: 22 })}<span>${l}</span></a>`)}</nav>
    ${space.archived ? '' : html`<button type="button" class="fab" data-action="quick-add" aria-label="快速新增">${icon('plus', { size: 26 })}</button>`}
  </div>`;
}

// 透過邀請連結打開、但還沒有帳號時：先顯示是哪個群組邀請你
function inviteCard() {
  const inv = ui.invite;
  if (!inv) return '';
  if (inv.loading) return html`<div class="ob-invite" role="status">正在讀取邀請內容…</div>`;
  if (inv.error) return html`<div class="ob-invite bad" role="alert"><strong>這個邀請連結無法使用</strong><br>${inv.error}<br><small>你仍然可以先建立自己的帳號。</small></div>`;
  const p = inv.preview;
  return html`<div class="ob-invite" role="note"><span class="ob-invite-icon" aria-hidden="true">${p.group_icon}</span><span><strong>你被邀請加入「${p.group_name}」</strong><br><small>目前 ${p.member_count} 位成員。輸入你的稱呼建立帳號後，就會自動加入。</small></span></div>`;
}

// 在 LINE、Facebook 裡面打開：這裡建立的帳號只留在那個 App 裡，先請使用者換到手機的瀏覽器
function inAppNotice() {
  const app = inAppName();
  if (!app) return '';
  const here = ui.invite ? `#/join/${ui.invite.token}` : ''; // 從邀請連結來的：換瀏覽器後仍要看得到邀請
  return html`<div class="notice warn-notice"><p>你正在 <strong>${app}</strong> 裡面打開。在這裡建立的帳號，之後用 Safari 或 Chrome 會找不到。</p>
    ${app === 'LINE' ? html`<a class="btn btn-primary" href="${location.pathname}?openExternalBrowser=1${here}">改用手機的瀏覽器打開</a><p class="small">沒有反應的話，請按畫面角落的選單，選用瀏覽器打開。</p>`
      : html`<p>請按畫面角落的選單，選<strong>用瀏覽器打開</strong>，再建立帳號。</p>`}</div>`;
}

function cloudOnboarding() {
  const joining = ui.invite?.preview;
  // 剛放到 iPhone 主畫面的 App 是空的：多半是要把原本的帳號搬過來，所以先放「貼上登入連結」
  const moved = !joining && isIOS() && isStandalone();
  const login = html`<div class="ob-login ${moved ? 'ob-first' : ''}"><strong>已經有帳號了？</strong><button type="button" class="btn ${moved ? 'btn-primary' : 'btn-secondary'}" data-action="paste-login">${icon('link', { size: 16 })} 貼上登入連結</button>
        <p class="muted small">${moved ? '把複製好的連結貼上，就會回到原本的帳號。' : '在已登入的裝置打開「設定 › 在其他裝置登入」，複製連結後貼到這裡。'}</p></div>`;
  return html`<main class="onboard" id="main">
    <div class="ob-card">
      <div class="brand big"><span class="brand-mark" aria-hidden="true">一</span>一起生活</div>
      <h1>${joining ? '歡迎加入！' : '和家人、伴侶、室友一起管理生活'}</h1>
      ${inviteCard()}
      ${inAppNotice()}
      ${moved ? login : ''}
      ${joining || moved ? '' : html`<p class="lead">共享行事曆、記帳分攤、預算、待辦家務、採買清單與重要資料。每個群組的資料彼此獨立，個人空間只有你看得到。</p>
      <ul class="ob-points"><li>📅 行程與參與回覆</li><li>💰 分攤與結算建議</li><li>🎯 預算與月度回顧</li><li>🧹 家務輪值與採買</li></ul>`}
      <form class="ob-blank ob-primary" data-form="start-cloud" novalidate>
        <h2>${joining ? '建立帳號並加入' : moved ? '還沒有帳號' : '建立我的帳號'}</h2>
        ${field({ label: '你的稱呼（其他成員會看到）', name: 'name', required: true, placeholder: '例如：小安', attrs: 'maxlength="20" autocomplete="nickname"' })}
        <button type="submit" class="btn ${moved ? 'btn-secondary' : 'btn-primary btn-lg'}">${joining ? `建立帳號並加入「${ui.invite.preview.group_name}」` : '建立帳號，開始使用'}</button>
        <p class="muted small">不需要 Email 或密碼。資料存在雲端，群組成員之間會即時同步。</p>
      </form>
      ${joining || moved ? '' : login}
      <div class="ob-honest" role="note"><strong>請先知道：</strong>帳號記在<strong>這個瀏覽器</strong>裡，清除瀏覽器資料或用無痕模式就會回不來。換裝置時，到「設定 › 在其他裝置登入」。</div>
      ${storageWarning ? html`<p class="notice">${storageWarning}</p>` : ''}
      <details class="ob-more"><summary>只想先試試看？</summary>
        <div class="ob-actions">
          <button type="button" class="btn btn-secondary" data-action="start-demo">使用示範資料體驗</button>
          <p class="muted small">示範資料只存在這個瀏覽器，不會上傳，也不會和其他人同步。</p>
        </div>
      </details>
    </div></main>`;
}

function cloudErrorScreen(err) {
  return html`<main class="onboard" id="main"><div class="ob-card">
    <h1>暫時連不上雲端</h1><p class="lead">${err.message}</p>
    <p>你的資料都還在雲端，沒有遺失。請確認網路連線後再試一次。</p>
    <button type="button" class="btn btn-primary" data-action="reload-page">重新連線</button></div></main>`;
}

function onboarding() {
  if (cloud.cloudConfigured()) return cloudOnboarding();
  return html`<main class="onboard" id="main">
    <div class="ob-card">
      <div class="brand big"><span class="brand-mark" aria-hidden="true">一</span>一起生活</div>
      <h1>和家人、伴侶、室友一起管理生活</h1>
      <p class="lead">共享行事曆、記帳分攤、預算、待辦家務、採買清單與重要資料。每個群組的資料彼此獨立，個人空間只有你看得到。</p>
      <ul class="ob-points"><li>📅 行程與參與回覆</li><li>💰 分攤與結算建議</li><li>🎯 預算與月度回顧</li><li>🧹 家務輪值與採買</li></ul>
      <div class="ob-honest" role="note"><strong>先說清楚：</strong>這是單機示範版。沒有真正的帳號登入、雲端同步、邀請寄送或推播通知；資料只存在這個瀏覽器的 localStorage，重新整理後會保留，清除瀏覽器資料後會消失。</div>
      ${storageWarning ? html`<p class="notice">${storageWarning}</p>` : ''}
      <div class="ob-actions">
        <button type="button" class="btn btn-primary btn-lg" data-action="start-demo">使用示範資料體驗（推薦）</button>
        <p class="muted small">內含「家庭」、「我們倆」、「東京旅行」三個群組與個人空間，可切換成員身分測試權限。</p>
      </div>
      <form class="ob-blank" data-form="start-blank" novalidate>
        <h2>或從空白開始</h2>
        ${field({ label: '你的稱呼', name: 'name', required: true, placeholder: '例如：小安', attrs: 'maxlength="20" autocomplete="nickname"' })}
        <button type="submit" class="btn btn-secondary">建立本機帳號</button>
        <p class="muted small">只會在這個瀏覽器建立你的個人空間，不需要 Email 或密碼。</p>
      </form>
    </div></main>`;
}

function errorScreen(err) {
  return html`<main class="onboard" id="main"><div class="ob-card">
    <h1>無法讀取本機資料</h1><p class="lead">${err.message}</p>
    <p>你可以清除這個瀏覽器中「一起生活」的資料後重新開始。這個動作會刪除目前無法讀取的內容。</p>
    <button type="button" class="btn btn-danger" data-action="wipe-broken">清除並重新開始</button></div></main>`;
}

// ───────── 繪製 ─────────
let pending = false;
function scheduleRender() { if (!pending) { pending = true; queueMicrotask(() => { pending = false; renderNow(); }); } }

const THEME_KEY = 'yiqi-theme'; // index.html 會先讀這個，打開 App 時才不會先閃一下白色
const lastTheme = () => { try { return localStorage.getItem(THEME_KEY) || 'light'; } catch { return 'light'; } };
function applyTheme(theme) {
  const root = document.documentElement;
  try { if (localStorage.getItem(THEME_KEY) !== theme) localStorage.setItem(THEME_KEY, theme); } catch { /* 不能存就算了 */ }
  if (theme === 'light' || theme === 'dark') root.dataset.theme = theme; else delete root.dataset.theme;
  // 手機最上方狀態列的顏色跟著深淺色
  const dark = theme === 'dark' || (theme !== 'light' && window.matchMedia?.('(prefers-color-scheme: dark)').matches);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#121214' : '#fbf5ec');
}

// 過了午夜（或換了月份）：還停在「今天」「這個月」的畫面要跟著往前；使用者自己翻到別的日子時不動
let lastToday = null;
function followToday(today) {
  if (lastToday && lastToday !== today) {
    if (ui.month === monthOf(lastToday)) ui.month = monthOf(today);
    if (ui.cal.selected === lastToday) {
      ui.cal.selected = today;
      if (ui.cal.cursor === lastToday) ui.cal.cursor = today;
    }
  }
  lastToday = today;
}
// 重畫時記住使用者展開或收起了哪些區塊（data-keep）；換頁或換空間才恢復預設
let keptPage = '';
function keepFolds(root) {
  const page = `${ui.route}|${ui.spaceId}|${ui.groupId}`;
  const open = page === keptPage ? new Map([...root.querySelectorAll('details[data-keep]')].map((d) => [d.dataset.keep, d.open])) : new Map();
  keptPage = page;
  return () => root.querySelectorAll('details[data-keep]').forEach((d) => { if (open.has(d.dataset.keep)) d.open = open.get(d.dataset.keep); });
}

function renderNow() {
  const root = document.getElementById('app');
  const active = document.activeElement;
  const focusSel = active && root.contains(active) ? focusSelector(active) : null;
  // 雲端資料在背景更新時，保留正在輸入中的文字
  const typing = focusSel && active.matches('input:not([type=checkbox]):not([type=radio]), textarea') ? { value: active.value, start: active.selectionStart, end: active.selectionEnd } : null;
  if (bootError) { root.innerHTML = toHTML(cloudErrorScreen(bootError)); return; }
  if (repo.loadError) { root.innerHTML = toHTML(errorScreen(repo.loadError)); return; }
  if (!repo.isReady()) { applyTheme(lastTheme()); root.innerHTML = toHTML(onboarding()); document.title = '歡迎・一起生活'; return; }
  try { if (!ui.spaceId) throw new Error(); repo.getSpace(ui.spaceId); } catch { ui.spaceId = repo.defaultSpaceId(); }
  const space = repo.getSpace(ui.spaceId);
  const me = repo.currentUser();
  const prefs = repo.getPrefs();
  applyTheme(prefs.theme);
  document.documentElement.style.setProperty('--accent', colorValue(space.color)); // 對話框在 .shell 外，也要套用群組主題色
  Object.assign(ctx, { space, me, prefs, today: repo.today() });
  followToday(ctx.today);
  ui.month ||= monthOf(ctx.today);
  const view = VIEWS[ui.route] || overview;
  let content;
  try { content = view.render(ctx); } catch (e) {
    content = html`<div class="card">${empty({ icon: '⚠️', title: '這個頁面暫時無法顯示', text: errorMessage(e) })}</div>`;
  }
  const restoreFolds = keepFolds(root);
  root.innerHTML = toHTML(layout(content, space, me));
  restoreFolds();
  ctx.flash = null;
  document.title = `${view.title}・${space.name}｜一起生活`;
  if (focusSel) {
    const el = root.querySelector(focusSel);
    el?.focus();
    if (el && typing && 'value' in el) {
      el.value = typing.value;
      try { el.setSelectionRange(typing.start, typing.end); } catch { /* 部分欄位類型不支援 */ }
    }
  }
}
function focusSelector(el) {
  if (el.id) return `#${CSS.escape(el.id)}`;
  const a = el.getAttribute('data-action') || el.getAttribute('data-change');
  if (!a) return null;
  const attrs = ['data-action', 'data-change', 'data-id', 'data-tab', 'data-v', 'data-d', 'data-date', 'data-key', 'name'].map((k) => (el.hasAttribute(k) ? `[${k}="${CSS.escape(el.getAttribute(k))}"]` : '')).join('');
  return attrs || null;
}
function focusTitle() { requestAnimationFrame(() => document.querySelector('.page-title')?.focus({ preventScroll: true })); }

// ───────── 路由 ─────────
const CLOUD_TOKEN = /^[0-9a-f]{64}$/i;
function onRoute() {
  closeAllDialogs();
  const parts = location.hash.replace(/^#\/?/, '').split('/');
  if (parts[0] === 'join' && cloud.cloudConfigured() && CLOUD_TOKEN.test(parts[1] || '')) {
    const token = parts[1].toLowerCase();
    if (isCloud() && repo.isReady()) {
      history.replaceState(SEEN, '', '#/groups');
      ui.route = 'groups';
      renderNow();
      groups.openCloudJoin(ctx, token);
    } else if (!repo.isReady()) {
      // 還沒有帳號：留在歡迎畫面，先顯示邀請內容，建立帳號後自動加入
      history.replaceState(SEEN, '', '#/overview');
      ui.invite = { token, loading: true };
      renderNow();
      cloud.previewInvite(token)
        .then((p) => { ui.invite = p ? { token, preview: p } : { token, error: '找不到這個邀請' }; })
        .catch((e) => { ui.invite = { token, error: errorMessage(e) }; })
        .finally(scheduleRender);
    } else {
      history.replaceState(SEEN, '', '#/overview');
      ui.route = 'overview';
      renderNow();
      toast('你目前在示範或本機模式，無法使用雲端邀請連結。請到「設定」離開示範模式後，再打開一次連結。', { type: 'info', duration: 10000 });
    }
    return;
  }
  if (parts[0] === 'join') {
    const code = (parts[1] || '').toUpperCase();
    history.replaceState(SEEN, '', '#/groups');
    ui.route = 'groups';
    renderNow();
    if (repo.isReady()) groups.openJoin(ctx, code);
    else toast('請先開始使用（示範或本機帳號），再用邀請碼加入', { type: 'info' });
    return;
  }
  if (parts[0] === 'add' || parts[0] === 'event') {
    const link = parseNotifLink(location.href);
    history.replaceState(SEEN, '', '#/overview');
    ui.route = 'overview';
    renderNow();
    setTimeout(() => openFromNotification(link), 0);
    return;
  }
  history.replaceState(SEEN, '');
  ui.route = VIEWS[parts[0]] ? parts[0] : 'overview';
  renderNow();
  window.scrollTo(0, 0);
  focusTitle();
}

// ───────── 用登入連結登入（貼上） ─────────
// iPhone 加到主畫面的 App 和 Safari 是分開的：從別處點開的連結只會在 Safari 打開，
// 所以主畫面 App 需要「貼上登入連結」才能登入原本的帳號。
function openPasteLogin() {
  if (!cloud.cloudConfigured()) return;
  const signedIn = isCloud() && repo.isReady();
  openDialog({
    title: '用登入連結登入', size: 'modal-sm', submitLabel: '登入',
    body: html`<ol class="steps">
        <li>在<strong>已經登入的裝置</strong>上打開「一起生活」，到「設定 › 在其他裝置登入」。</li>
        <li>按「複製連結」，再回到這裡貼上。（10 分鐘內有效、只能用一次）</li></ol>
      ${field({ label: '登入連結', name: 'link', required: true, placeholder: '貼上 …#/device/… 的連結', attrs: 'autocomplete="off" autocapitalize="off" spellcheck="false"' })}
      ${signedIn ? html`<p class="notice warn-notice small">${icon('info', { size: 14 })} <span>這裡目前登入的是「${repo.currentUser().name}」。登入後會換成連結所屬的帳號；如果目前這個帳號沒有在其他裝置登入，換掉後就回不來了。</span></p>` : ''}`,
    onSubmit: async (fd) => {
      const text = String(fd.get('link') || '').trim();
      if (text.includes('/join/')) throw Object.assign(new Error('這是群組的邀請連結'), { name: 'ValidationError', fields: { link: '這是群組的「邀請連結」，不是登入連結。登入連結要在自己的另一台裝置「設定 › 在其他裝置登入」產生。' } });
      const tok = (/([0-9a-f]{64})/i.exec(text) || [])[1];
      if (!tok) throw Object.assign(new Error('請貼上完整的登入連結'), { name: 'ValidationError', fields: { link: '請貼上完整的登入連結' } });
      await cloud.redeemLoginLink(tok.toLowerCase());
      session.set(LOGIN_OK_KEY, '1');
      location.hash = '#/overview';
      location.reload();
      return false;
    },
  });
}

// ───────── 共用動作 ─────────
function requireWritableSpace() {
  if (ctx.space.archived) { toast('這個群組已封存，無法新增內容', { type: 'info' }); return false; }
  return true;
}
function openSwitcher() {
  const spaces = repo.listSpaces();
  const active = spaces.filter((s) => !s.archived);
  const archived = spaces.filter((s) => s.archived);
  const item = (s) => html`<li><button type="button" class="switch-item ${s.id === ui.spaceId ? 'on' : ''}" data-dlg="pick" data-id="${s.id}" aria-current="${s.id === ui.spaceId}" style="--gc:${colorValue(s.color)}">
    <span class="g-icon" aria-hidden="true">${s.icon}</span><span class="g-text"><strong>${s.name}</strong><small>${s.kind === 'personal' ? '個人空間・只有你看得到' : `${PURPOSES[s.purpose]}・${s.memberCount} 位成員・${s.role === 'admin' ? '管理員' : '一般成員'}`}</small></span>
    ${s.id === ui.spaceId ? html`<span class="tag tag-accent">目前</span>` : ''}</button></li>`;
  openDialog({
    title: '切換空間', hideSubmit: true, size: 'modal-sm',
    body: html`<ul class="switch-list">${active.map(item)}</ul>${archived.length ? html`<h3 class="sub-head">已封存</h3><ul class="switch-list">${archived.map(item)}</ul>` : ''}`,
    footer: html`<button type="button" class="btn btn-ghost btn-sm" data-dlg="join">${isCloud() ? '用邀請連結加入' : '用邀請碼加入'}</button><button type="button" class="btn btn-secondary btn-sm" data-dlg="new">${icon('plus', { size: 16 })} 建立群組</button>`,
    actions: {
      pick: (b, api) => { api.close(null); switchSpace(b.dataset.id); },
      new: (b, api) => { api.close(null); openGroupForm(ctx, { onCreated: (g) => switchSpace(g.id, { silent: true }) }); },
      join: (b, api) => { api.close(null); groups.openJoin(ctx); },
    },
  });
}
function openQuickAdd() {
  if (!requireWritableSpace()) return;
  const s = ctx.space;
  // 在行事曆點了某一天再按＋：新增的行程就放在那一天
  const date = ui.route === 'calendar' && ui.cal.view === 'month' && ui.cal.selected !== ctx.today ? ui.cal.selected : null;
  const opts = [['event', 'calendar', '行程'], ['expense', 'wallet', '支出'], ['income', 'wallet', '收入'], ['task', 'check', '待辦'], ['shop', 'cart', '採買'], ['info', 'folder', '資料卡']];
  openDialog({
    title: '要新增什麼？', subtitle: html`存到 ${s.icon} ${s.name}${date ? `・行程放在 ${fmtDate(date)}` : ''}`, hideSubmit: true, size: 'modal-sm',
    body: html`<button type="button" class="say-entry" data-dlg="add" data-k="say">${icon('mic', { size: 22 })}<span><strong>說一句話新增</strong><small>例如「12月水費500元」「明天晚上7點全家吃飯」</small></span></button>
      <div class="quick-grid">${opts.map(([k, ic, l]) => html`<button type="button" class="quick" data-dlg="add" data-k="${k}">${icon(ic)}<span>${l}</span></button>`)}</div>`,
    actions: { add: (b, api) => { api.close(null); quickAdd(b.dataset.k, { date }); } },
  });
}
function quickAdd(k, extra = {}) {
  if (!requireWritableSpace()) return;
  const gid = ctx.space.id;
  if (k === 'say') openQuickSay(ctx, { gid });
  else if (k === 'event') openEventForm(ctx, { gid, date: extra.date || null });
  else if (k === 'expense' || k === 'income') openTxForm(ctx, { gid, type: k });
  else if (k === 'task') openTaskForm(ctx, { gid });
  else if (k === 'shop') openShoppingForm(ctx, { gid });
  else if (k === 'info') openInfoForm(ctx, { gid });
}
// ───────── 從手機通知打開 ─────────
// 通知帶的網址：#/add/expense、#/add/event（直接打開新增表單）、#/event/<行程>（行程詳情）
function parseNotifLink(url) {
  if (!url) return null;
  try {
    const m = /^#\/?(add|event)\/([^/?#]+)/.exec(new URL(url, location.href).hash);
    return m ? { type: m[1], arg: decodeURIComponent(m[2]) } : null;
  } catch { return null; }
}
function openFromNotification(link) {
  if (!link || !repo.isReady()) return;
  if (hasUnsavedDialog()) return; // 表單填到一半：不蓋掉，只把 App 叫到前面
  closeAllDialogs();
  if (ui.route !== 'overview' || location.hash !== '#/overview') {
    history.replaceState(SEEN, '', '#/overview');
    ui.route = 'overview';
    renderNow();
  }
  if (link.type === 'add') {
    if (link.arg === 'expense' || link.arg === 'event') quickAdd(link.arg);
    return;
  }
  try {
    const o = occFromKey(repo, link.arg);
    if (o.event.groupId !== ui.spaceId) switchSpace(o.event.groupId, { silent: true });
    openEventDetail(ctx, o);
  } catch { toast('找不到這個行程，可能已經刪除了', { type: 'info' }); }
}

function openNotifications() {
  const list = repo.listNotifications();
  const fresh = list.filter((n) => !n.read).length;
  const many = new Set(list.map((n) => n.groupId)).size > 1; // 只有一個群組時，不用每一則都寫是哪個群組
  openDialog({
    title: '通知', subtitle: fresh ? `${fresh} 則新的` : '', hideSubmit: true,
    body: list.length ? html`<ul class="notif-list">${list.map((n) => {
      const link = ['event', 'transaction', 'task', 'info'].includes(n.refType);
      return html`<li class="${n.read ? '' : 'unread'}">
      ${link ? html`<button type="button" class="notif-text" data-dlg="open" data-type="${n.refType}" data-id="${n.refId}">${activityText(n)}</button>` : html`<span class="notif-text">${activityText(n)}</span>`}
      <span class="notif-meta">${n.read ? '' : html`<span class="tag tag-accent">新</span> `}${many ? `${n.group.icon} ${n.group.name}・` : ''}${fmtDateTime(n.at)}</span></li>`;
    })}</ul>` : empty({ icon: '🔔', title: '沒有通知', text: '有人邀請你參加行程、新增分攤或指派待辦時，會出現在這裡。' }),
    actions: {
      open: (b, api) => {
        api.close(null);
        try {
          const coll = { event: () => repo.getEvent(b.dataset.id), transaction: () => repo.getTransaction(b.dataset.id), task: () => repo.getTask(b.dataset.id), info: () => repo.getInfo(b.dataset.id) }[b.dataset.type]();
          if (coll.groupId !== ui.spaceId) switchSpace(coll.groupId);
          openLinked(ctx, { type: b.dataset.type, id: b.dataset.id });
        } catch (e) { toast(`${errorMessage(e)}（可能已被刪除）`, { type: 'error' }); }
      },
    },
  });
  if (repo.unreadCount()) attempt(() => repo.markAllRead()); // 打開看過就算已讀（新的那幾則在這次仍會標示「新」）
}

const GLOBAL_ACTIONS = {
  'open-switcher': openSwitcher,
  'switch-space': (el) => switchSpace(el.dataset.id),
  'quick-add': openQuickAdd,
  'open-notifications': openNotifications,
  'new-event': (el) => quickAdd('event', { date: el.dataset.date }),
  'new-tx': (el) => quickAdd(el.dataset.type === 'income' ? 'income' : 'expense'),
  'new-task': () => quickAdd('task'),
  'new-shop': () => quickAdd('shop'),
  'new-info': () => quickAdd('info'),
  'open-occ': (el) => { try { openEventDetail(ctx, occFromKey(repo, el.dataset.key)); } catch (e) { toast(errorMessage(e), { type: 'error' }); } },
  'open-tx': (el) => openTxDetail(ctx, repo.getTransaction(el.dataset.id)),
  'open-task': (el) => openTaskForm(ctx, { gid: ctx.space.id, task: repo.getTask(el.dataset.id) }),
  'toggle-task': (el) => toggleTaskWithFeedback(ctx, el.dataset.id),
  rsvp: (el) => attempt(() => repo.respondEvent(el.dataset.id, el.dataset.status), el.dataset.status === 'accepted' ? '已回覆：參加' : '已回覆：不參加'),
  go: (el) => go(el.dataset.route, { tab: el.dataset.tab }),
  'start-demo': () => { if (attempt(() => repo.initDemo()).ok) { ui.spaceId = null; toast('已載入示範資料，歡迎體驗！'); location.hash = '#/overview'; scheduleRender(); window.scrollTo(0, 0); } },
  'wipe-broken': () => { try { repo.clearAll(); } catch (e) { toast(errorMessage(e), { type: 'error' }); } },
  unarchive: (el) => attempt(() => repo.unarchiveGroup(el.dataset.id), '已取消封存'),
  'sync-retry': () => {
    if (!isCloud()) return;
    const st = store.status.state;
    store.retry({ now: true });
    if (st === 'synced') toast('正在重新載入雲端資料…', { type: 'info', duration: 2000 });
  },
  'reload-page': () => location.reload(),
  'paste-login': () => openPasteLogin(),
  'keep-account': () => settings.openDeviceLink(ctx, riskyPlace()),
  'keep-later': () => { overview.keepLater(); scheduleRender(); },
};
const GLOBAL_FORMS = {
  'start-cloud': async (form) => {
    const input = form.elements.name;
    const err = form.querySelector('[data-error-for="name"]');
    const btn = form.querySelector('[type=submit]');
    const showErr = (m) => { err.textContent = m; input.setAttribute('aria-invalid', 'true'); input.focus(); };
    if (btn.disabled) return;
    btn.disabled = true;
    const label = btn.textContent;
    btn.textContent = '建立中…';
    try {
      await cloud.signUpAnonymously(input.value);
      const token = ui.invite?.preview ? ui.invite.token : null;
      if (token) {
        try {
          const gid = await cloud.joinGroup(token);
          session.set(OPEN_SPACE_KEY, gid);
        } catch (e) {
          session.set(FLASH_KEY, `帳號已建立，但加入群組失敗：${errorMessage(e)}`);
        }
      }
      session.remove(INVITE_KEY);
      location.hash = '#/overview';
      location.reload();
    } catch (e) {
      btn.disabled = false;
      btn.textContent = label;
      showErr(e.fields?.name || errorMessage(e));
    }
  },
  'start-blank': (form) => {
    const name = new FormData(form).get('name');
    const err = form.querySelector('[data-error-for="name"]');
    try { repo.initLocal(name); ui.spaceId = null; toast(`歡迎，${repo.currentUser().name}！已建立你的個人空間`); location.hash = '#/overview'; } catch (e) {
      err.textContent = e.fields?.name || errorMessage(e);
      form.elements.name.setAttribute('aria-invalid', 'true');
      form.elements.name.focus();
    }
  },
};

function viewHandlers(kind) { return (VIEWS[ui.route] || {})[kind] || {}; }

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el || !document.getElementById('app').contains(el)) return;
  const name = el.dataset.action;
  const fn = viewHandlers('actions')[name] || GLOBAL_ACTIONS[name]
    || Object.values(VIEWS).map((v) => v.actions?.[name]).find(Boolean);
  if (!fn) return;
  e.preventDefault();
  try { fn(el, ctx, e); } catch (err) { toast(errorMessage(err), { type: 'error' }); }
});
// 在月曆上左右滑：換月（週檢視換週）。從螢幕邊緣開始滑的是手機的「返回」，不處理
let swipe = null;
document.addEventListener('touchstart', (e) => {
  const t = e.touches[0];
  swipe = e.touches.length === 1 && t.clientX > 24 && t.clientX < window.innerWidth - 24 && e.target.closest?.('.month-grid, .week-grid')
    ? { x: t.clientX, y: t.clientY, at: Date.now() } : null;
}, { passive: true });
document.addEventListener('touchend', (e) => {
  if (!swipe) return;
  const dx = e.changedTouches[0].clientX - swipe.x;
  const dy = e.changedTouches[0].clientY - swipe.y;
  const quick = Date.now() - swipe.at < 700;
  swipe = null;
  if (quick && Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 2) document.querySelector(`[data-action="cal-nav"][data-d="${dx < 0 ? 1 : -1}"]`)?.click();
}, { passive: true });

// 篩選面板：點到外面或按 Esc 就收起來
const closePops = (keep) => document.querySelectorAll('details.pop[open]').forEach((d) => { if (!keep || !d.contains(keep)) d.open = false; });
document.addEventListener('click', (e) => closePops(e.target));
document.addEventListener('keydown', (e) => {
  const pop = document.querySelector('details.pop[open]');
  if (!pop) return;
  if (e.key === 'Escape') { closePops(); pop.querySelector('summary').focus(); }
  // 找帳目：按鍵盤上的「搜尋」後收起面板和鍵盤，直接看結果（注音選字時按的 Enter 不算）
  if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229 && e.target.matches('.pop input')) { e.target.blur(); closePops(); }
});
document.addEventListener('change', (e) => {
  const el = e.target.closest('[data-change]');
  if (!el || !document.getElementById('app').contains(el)) return;
  const fn = viewHandlers('changes')[el.dataset.change];
  if (fn) fn(el, ctx, e);
});
document.addEventListener('submit', (e) => {
  const form = e.target.closest('[data-form]');
  if (!form || !document.getElementById('app').contains(form)) return;
  e.preventDefault();
  const fn = GLOBAL_FORMS[form.dataset.form] || viewHandlers('forms')[form.dataset.form];
  fn?.(form, ctx);
});

// ───────── 提醒（只在 App 開啟時） ─────────
function checkReminders() {
  let due = [];
  try { due = repo.collectDueReminders(); } catch { return; }
  const today = repo.today();
  for (const d of due) {
    const ev = d.occurrence.event;
    const day = relativeDay(d.occurrence.date, today);
    const when = ev.allDay ? `${day}全天` : `${day} ${ev.startTime} 開始`;
    toast(`提醒：「${ev.title}」${when}（${d.group.name}）`, { type: 'info', duration: 10000, actionLabel: '查看', onAction: () => { switchSpace(d.group.id, { silent: true }); openEventDetail(ctx, d.occurrence); } });
    // 這台裝置有開手機通知時，雲端會送出同一則提醒，這裡就不再跳系統通知
    if (!push.pushStatus().subscribed && repo.getPrefs().browserNotify && 'Notification' in window && Notification.permission === 'granted') {
      push.showLocalNotification(`一起生活・${d.group.name}`, { body: `「${ev.title}」${when}`, tag: d.key }).catch(() => { /* 部分瀏覽器不允許 */ });
    }
  }
}

// ───────── 啟動 ─────────
repo.subscribe(scheduleRender);
// 返回（Android 返回鍵、iPhone 從左邊緣往右滑）：有視窗開著時只關掉視窗、留在原頁，填到一半會先問。
// 去過的頁面都帶有 SEEN 標記，帶著標記回來的就是「返回」，沒有標記的是點了連結
let goingBack = false;
window.addEventListener('popstate', (e) => { goingBack = !!e.state?.seen; });
window.addEventListener('hashchange', () => {
  if (goingBack && closeTopDialog()) { history.pushState(SEEN, '', `#/${ui.route}`); return; }
  onRoute();
});
// 重新整理或關掉分頁前先提醒：表單填到一半，或有變更還沒送到雲端
window.addEventListener('beforeunload', (e) => { if ((isCloud() && store.hasPending) || hasUnsavedDialog()) { e.preventDefault(); e.returnValue = ''; } });
if (isCloud()) {
  store.onStatus(updateSyncPill);
  store.onRevert = () => repo.reloadFromStore();
  // names：沒有存成功的是哪幾筆（其他內容照常送出）
  store.onError = (e, names = []) => {
    const what = names[0] ? `「${names[0]}」${names.length > 1 ? `等 ${names.length} 筆` : ''}` : '剛才的變更';
    toast(`${what}沒有存進雲端：${e.message.replace(/。$/, '')}。畫面已還原成雲端上的資料，其他內容不受影響。`, { type: 'error', duration: 12000 });
  };
  cloud.subscribeRealtime(store).catch(() => { /* 即時同步失敗時，仍可手動點同步狀態重新載入 */ });
  const open = session.get(OPEN_SPACE_KEY);
  session.remove(OPEN_SPACE_KEY);
  if (open) { try { repo.getSpace(open); ui.spaceId = open; repo.rememberSpace(open); setTimeout(() => toast(`已加入「${repo.getSpace(open).name}」`), 300); } catch { /* 群組不存在就留在預設空間 */ } }
  if (staleBoot) {
    // 畫面已用上次的副本顯示，現在向雲端讀取最新資料（讀到後畫面自動更新；連不上時同步狀態會顯示「離線」）
    const firstSync = async () => {
      const r = await store.refresh();
      if (r === 'busy') setTimeout(firstSync, 1000);
      else if (r === 'signed-out') {
        // 只有雲端明確拒絕這台裝置的登入時才會走到這裡（網路不通時只會顯示「離線」）
        try { localStorage.removeItem(cloud.AUTH_KEY); } catch { /* 忽略 */ }
        cloud.clearLocalCopies();
        await Promise.race([push.forgetDevice(), new Promise((r) => setTimeout(r, 3000))]); // 不要再收到這個帳號的提醒
        session.set(FLASH_KEY, SIGNED_OUT_MSG);
        location.reload();
      }
    };
    firstSync();
  }
} else {
  window.addEventListener('storage', (e) => { if (e.key === store.key) { closeAllDialogs(); repo.reloadFromStore(); toast('偵測到其他分頁的變更，已重新載入資料', { type: 'info' }); } });
}
if (deviceResult?.ok && repo.isReady()) setTimeout(() => toast(`已登入「${repo.currentUser().name}」的帳號，資料都在這裡了`), 300);
if (deviceResult?.error) setTimeout(() => toast(`無法用這個連結登入：${errorMessage(deviceResult.error)}`, { type: 'error', duration: 12000 }), 300);
if (deviceToken && isCloud() && repo.isReady()) {
  // 這台裝置已經登入某個帳號：先確認
  setTimeout(async () => {
    const ok = await confirmDialog({
      title: '要換成另一個帳號嗎？', danger: true, confirmLabel: '換成連結的帳號',
      message: `這台裝置目前登入的是「${repo.currentUser().name}」。用這個登入連結會換成連結所屬的帳號。`,
      details: ['如果連結就是你自己的帳號，換過去不會有任何影響', '如果是不同帳號：目前這個帳號沒有密碼，除非已在其他裝置登入，否則換掉後就回不來了'],
    });
    if (!ok) return;
    try { await cloud.redeemLoginLink(deviceToken); location.reload(); } catch (e) { toast(`無法用這個連結登入：${errorMessage(e)}`, { type: 'error', duration: 12000 }); }
  }, 300);
}
const flash = session.get(FLASH_KEY);
if (flash) { session.remove(FLASH_KEY); setTimeout(() => toast(flash, { type: 'error', duration: 20000 }), 300); }
if (session.get(LOGIN_OK_KEY) && repo.isReady()) { session.remove(LOGIN_OK_KEY); setTimeout(() => toast(`已登入「${repo.currentUser().name}」的帳號，資料都在這裡了`), 300); }
window.matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', scheduleRender);
// 每次打開 App 都從「總覽」開始（邀請連結除外）。加到主畫面時存下的頁面（例如設定頁）不影響；打開後在 App 裡切換頁面照常
const startLink = parseNotifLink(location.href); // 點通知打開 App 時帶的畫面
// （網址裡的 ?openExternalBrowser=1 只給 LINE 看，打開後就拿掉）
history.replaceState(SEEN, '', `${location.pathname}${/^#\/?join\//.test(location.hash) ? location.hash : '#/overview'}`);
// 歡迎畫面重新整理後，仍記得剛才打開的邀請連結
if (!repo.isReady() && !/^#\/?join\//.test(location.hash)) {
  const saved = session.get(INVITE_KEY);
  if (saved && CLOUD_TOKEN.test(saved)) history.replaceState(SEEN, '', `#/join/${saved}`);
}
if (/^#\/?join\/[0-9a-f]{64}$/i.test(location.hash) && !repo.isReady()) session.set(INVITE_KEY, location.hash.split('/').pop());
// iPhone／Android 的主畫面 App 切到背景後，再點開常常不會重新載入，只是從背景叫回來。
// 離開超過 3 分鐘再回來，就當作重新打開 App，回到「總覽」；表單填到一半（有對話框開著）時不打斷
const BACK_TO_OVERVIEW_MS = 3 * 60 * 1000;
let hiddenAt = document.visibilityState === 'hidden' ? Date.now() : null;
function backToOverview() {
  if (document.querySelector('dialog[open]') || !repo.isReady() || /^#\/?(join|device)\//.test(location.hash)) return;
  // 上次翻到的月份、篩選也回到預設，免得以為資料不見了
  ui.month = null;
  Object.assign(ui.cal, { cursor: null, selected: null, listMode: 'upcoming', filters: { categoryId: '', memberId: '', status: 'all' } });
  Object.assign(ui.money, { tab: 'list', filters: { type: '', categoryId: '', payerId: '', memberId: '' } });
  Object.assign(ui.tasks, { filters: { assigneeId: '', due: 'all', status: 'open' } });
  if (location.hash !== '#/overview') { location.hash = '#/overview'; window.scrollTo(0, 0); }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); return; }
  if (hiddenAt && Date.now() - hiddenAt >= BACK_TO_OVERVIEW_MS) backToOverview();
  hiddenAt = null;
  // 回到 App 時重畫一次：過了午夜後「今天」、問候語要跟著換；順便檢查提醒
  if (!document.querySelector('dialog[open]')) scheduleRender();
  checkReminders();
  // 使用者可能在系統設定裡開關了通知
  if (isCloud()) push.refreshPushStatus().then((changed) => { if (changed && ui.route === 'settings') scheduleRender(); }).catch(() => {});
});
window.addEventListener('pageshow', (e) => { if (e.persisted) backToOverview(); }); // 從瀏覽器快取直接還原頁面時
onRoute();
setTimeout(checkReminders, 1500);
setInterval(checkReminders, 30000);
// ───────── 手機通知 ─────────
if ('serviceWorker' in navigator) {
  // App 開著（或在背景）時點了通知：Service Worker 會把 App 叫到前面並告訴我們要打開哪個畫面
  navigator.serviceWorker.addEventListener('message', (e) => {
    if (e.data?.type !== 'yiqi-open') return;
    hiddenAt = null; // 是點通知回來的，不要再自動回到總覽
    const link = parseNotifLink(e.data.url);
    setTimeout(() => openFromNotification(link), 300); // 等「回到 App」的畫面切換處理完再打開，才不會被關掉
  });
}
// App 是點通知打開的：網址帶著要打開的畫面；有些手機打開時不帶網址，改用 Service Worker 記下的
push.takePendingOpen().then((pending) => {
  const link = startLink || parseNotifLink(pending);
  if (link) setTimeout(() => openFromNotification(link), 300);
  if (startLink) setTimeout(() => push.takePendingOpen(), 3000); // 網址已經帶著畫面：清掉較晚才記下的同一筆，免得下次打開又跳出來
});
// 把這台裝置的通知訂閱登記到目前的帳號（換過帳號時自動改過來）
if (isCloud() && repo.isReady()) {
  const uid = repo.currentUser().id;
  setTimeout(() => push.syncPush(uid).catch(() => { /* 離線時下次再試 */ }).finally(() => { if (ui.route === 'settings') scheduleRender(); }), 2000);
}
// 免密碼帳號只存在瀏覽器裡：請瀏覽器長期保留，手機空間不足時不要自動清掉（Firefox 會跳出詢問視窗，就不主動要求）
if (isCloud() && repo.isReady() && !/Firefox/.test(navigator.userAgent)) navigator.storage?.persist?.().catch(() => { /* 不支援就算了 */ });
// 離線也能打開 App：把 App 本身（不含資料）存在手機上。只在正式網址（https）或本機測試時啟用
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
  const registerSW = () => navigator.serviceWorker.register('./sw.js').catch(() => { /* 不支援或被封鎖時照常使用 */ });
  if (document.readyState === 'complete') registerSW(); else window.addEventListener('load', registerSW);
}
window.__yiqi = { repo, ui }; // 方便在瀏覽器主控台除錯
