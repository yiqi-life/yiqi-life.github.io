import { html, raw } from '../../lib/html.js?v=fbe633cf92';
import { CURRENCIES } from '../../lib/money.js?v=fbe633cf92';
import { REMINDERS, GROUP_COLORS, PUSH_DAILY_TIMES } from '../../data/model.js?v=fbe633cf92';
import * as push from '../../data/push.js?v=fbe633cf92';
import { icon } from '../icons.js?v=fbe633cf92';
import { avatar, select, confirmDialog, attempt, toast, openDialog, field, foldCard, errorMessage } from '../core.js?v=fbe633cf92';
import { KEEP_LABEL, KEEP_WHY, pageHead } from './shared.js?v=fbe633cf92';
import { riskyPlace, shareLink } from '../../lib/env.js?v=fbe633cf92';

async function qrSvg(text) {
  const mod = await import('https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/+esm'); // 發布版會打包進 assets/，不向外部下載
  const qrcode = mod.default || mod.qrcode;
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  return qr.createSvgTag({ cellSize: 5, margin: 2, scalable: true, alt: '登入連結的 QR code' });
}

// 產生「在其他裝置登入」的一次性連結（10 分鐘、只能用一次）。同一個連結也用來把帳號搬到比較留得住的地方：
// place 是 'tab'（iPhone 的瀏覽器分頁 → 主畫面的 App）、'inapp'（LINE 等 App 裡 → 手機的瀏覽器），留空則是登入另一台裝置
export function openDeviceLink(ctx, place = '') {
  let timer = null;
  const steps = {
    '': html`<li>用<strong>新手機的相機</strong>掃描 QR code，或把連結傳給自己，再用 Safari 或 Chrome 打開。</li>
        <li>會自動登入<strong>同一個帳號</strong>，這台裝置也會保持登入。</li>
        <li>要登入 iPhone <strong>主畫面的 App</strong>：按「複製連結」，打開主畫面的 App，按「貼上登入連結」。</li>`,
    tab: html`<li>按下面的<strong>「複製連結」</strong>。</li>
        <li>按瀏覽器的「分享」（方框加向上箭頭，找不到就先按「⋯」），選<strong>「加入主畫面」</strong>，再按「新增」。</li>
        <li>從主畫面打開「一起生活」，按<strong>「貼上登入連結」</strong>。</li>`,
    inapp: html`<li>按下面的<strong>「複製連結」</strong>。</li>
        <li>打開 Safari 或 Chrome，貼到網址列並前往。</li>
        <li>會自動登入同一個帳號，之後都從那裡打開。</li>`,
  }[place];
  const api = openDialog({
    title: { '': '在其他裝置登入這個帳號', tab: '放到 iPhone 主畫面', inapp: '改用手機的瀏覽器' }[place], size: 'modal-sm', hideSubmit: true,
    body: html`<p class="muted">正在產生登入連結…</p>`,
    onClose: () => clearInterval(timer),
    actions: {
      regen: () => { api.close(null); openDeviceLink(ctx, place); },
      copy: async (b) => {
        try { await navigator.clipboard.writeText(b.dataset.text); toast('已複製。請只傳給你自己，不要傳給別人'); } catch { toast('這個環境不允許自動複製，請長按連結手動複製', { type: 'info' }); }
      },
    },
  });
  ctx.cloud.createLoginLink().then(async (token) => {
    const link = shareLink(`device/${token}`);
    const until = Date.now() + 10 * 60 * 1000;
    api.setBody(html`<ol class="steps">${steps}</ol>
      ${place ? '' : html`<div class="qr-box" data-live="qr"><p class="muted small">產生 QR code 中…</p></div>`}
      <div class="invite-box fresh"><div class="invite-main"><span class="label"><span data-live="left">10:00</span> 後失效・只能用一次</span><code class="invite-link">${link}</code></div>
        <button type="button" class="btn ${place ? 'btn-primary' : 'btn-secondary'} btn-sm" data-dlg="copy" data-text="${link}">${icon('copy', { size: 16 })} 複製連結</button></div>
      <p class="notice warn-notice small">${icon('info', { size: 14 })} <span>這個連結就是<strong>你帳號的鑰匙</strong>，不要傳給別人。要邀請家人，請用群組頁的「邀請連結」。</span></p>`);
    const tick = () => {
      const left = Math.max(0, until - Date.now());
      const el = api.el.querySelector('[data-live="left"]');
      if (el) el.textContent = `${Math.floor(left / 60000)}:${String(Math.floor(left / 1000) % 60).padStart(2, '0')}`;
      if (!left) { clearInterval(timer); api.setBody(html`<p>這個登入連結已經超過 10 分鐘，失效了。</p><button type="button" class="btn btn-primary" data-dlg="regen">重新產生</button>`); }
    };
    timer = setInterval(tick, 1000);
    if (place) return;
    try { const svg = await qrSvg(link); const box = api.el.querySelector('[data-live="qr"]'); if (box) box.innerHTML = svg; }
    catch { const box = api.el.querySelector('[data-live="qr"]'); if (box) box.innerHTML = '<p class="muted small">QR code 無法顯示，請改用「複製連結」。</p>'; }
  }).catch((e) => api.setBody(html`<p class="field-error" role="alert">無法產生登入連結：${e.message}</p>`));
}

export const title = '設定';

const notifSupported = () => typeof window !== 'undefined' && 'Notification' in window;

// 手機通知（雲端模式）：依這台裝置的狀態顯示開啟按鈕、操作說明或各項提醒的開關
function pushBlock(ctx) {
  const s = push.pushStatus();
  const pp = ctx.prefs.push;
  if (!s.checked) {
    push.refreshPushStatus().then((changed) => { if (changed) ctx.refresh(); }).catch(() => {});
    return html`<p class="muted small">正在確認這台裝置的通知狀態…</p>`;
  }
  if (s.subscribed) {
    const opt = (name, label, hint) => html`<div class="check-field"><input type="checkbox" id="pp-${name}" name="${name}" data-change="push-pref" ${pp[name] ? raw('checked') : ''}><label for="pp-${name}">${label}<span class="hint">${hint}</span></label></div>`;
    return html`<p class="push-state on">${icon('check', { size: 16 })} 這台裝置已開啟通知</p>
      <div class="push-opts">
        ${opt('daily', '每晚提醒記帳', '今天已經記過帳就不會提醒')}
        ${pp.daily ? html`<div class="form-grid">${select({ label: '記帳提醒時間', name: 'dailyTime', value: pp.dailyTime, attrs: 'data-change="push-time"', options: PUSH_DAILY_TIMES })}</div>` : ''}
        ${opt('weekly', '週日晚上 8 點提醒安排下週', '會告訴你下週有幾個行程')}
        ${opt('events', '行程提醒', '依每個行程設定的提醒時間，App 關著也會通知')}
      </div>
      <p class="muted small">這些選項套用到你所有開啟通知的裝置。家人的手機要各自開啟。</p>
      <div class="btn-pair"><button type="button" class="btn btn-secondary btn-sm" data-action="push-test">${icon('bell', { size: 16 })} 傳送測試通知</button>
        <button type="button" class="btn btn-ghost btn-sm" data-action="push-off">關閉這台裝置的通知</button></div>`;
  }
  if (s.ios && !s.standalone) {
    return html`<p>iPhone 要從<strong>主畫面的 App</strong> 打開，才收得到通知。放好後，到那裡的「設定」按「開啟通知」。</p>
      <button type="button" class="btn btn-secondary btn-sm" data-action="keep-account">${KEEP_LABEL[riskyPlace()]}，看怎麼做</button>`;
  }
  if (!s.supported) {
    return html`<p class="notice">${icon('info', { size: 16 })} <span>這個瀏覽器收不到通知。${s.ios ? 'iPhone 需要更新到 iOS 16.4 以上。' : '請改用 Chrome、Edge、Firefox 或 Safari 的最新版。'}</span></p>`;
  }
  const intro = html`<p>開啟後，<strong>App 關著也會收到</strong>：</p>
    <ul class="facts"><li>每晚提醒記帳（今天記過就不會吵你）</li><li>週日晚上提醒安排下週的行程</li><li>行程開始前的提醒</li></ul>`;
  if (s.permission === 'denied') {
    return html`${intro}<p class="notice warn-notice">${icon('alert', { size: 16 })} <span>這台裝置的通知被關掉了。${s.ios ? html`請到 iPhone 的<strong>「設定 › 通知 › 一起生活」</strong>打開「允許通知」` : html`請在瀏覽器網址列左邊的<strong>網站設定</strong>把「通知」改成允許`}，再回來按「開啟通知」。</span></p>
      <button type="button" class="btn btn-primary" data-action="push-on">${icon('bell', { size: 16 })} 開啟通知</button>`;
  }
  return html`${intro}<button type="button" class="btn btn-primary" data-action="push-on">${icon('bell', { size: 16 })} 開啟通知</button>
    <p class="muted small">按下後手機會詢問是否允許通知，請選「允許」。每台裝置要各自開啟一次。</p>`;
}

export function render(ctx) {
  const { repo, prefs, me } = ctx;
  const demo = repo.mode() === 'demo';
  const cloud = !!ctx.cloud;
  const perm = notifSupported() ? Notification.permission : 'unsupported';
  const permText = { granted: '已允許', denied: '已封鎖（需到瀏覽器網站設定中修改）', default: '尚未詢問', unsupported: '這個瀏覽器不支援通知' }[perm];
  const kb = Math.round(repo.storageBytes() / 1024);
  const risk = riskyPlace();
  return html`${pageHead('設定')}
    <div class="settings">
      <section class="card" aria-labelledby="s-acc">
        <h2 id="s-acc">帳號</h2>
        <div class="profile-row">${avatar(me, { size: 48 })}<div><strong>${me.name}</strong><p class="muted small">${cloud ? '資料會同步到雲端' : demo ? '示範帳號' : '只存在這個瀏覽器'}</p></div>
          <button type="button" class="btn btn-secondary btn-sm" data-action="edit-profile">${icon('edit', { size: 16 })} 編輯</button></div>
        ${cloud ? html`<p class="notice warn-notice">${icon('info', { size: 16 })} <span>帳號沒有密碼，只記在這個瀏覽器裡，${KEEP_WHY[risk] || html`<strong>清除瀏覽器資料或登出就回不來了</strong>`}。換手機前，請先按「在其他裝置登入」。</span></p>
          <div class="btn-pair">${risk ? html`<button type="button" class="btn btn-primary btn-sm" data-action="keep-account">${KEEP_LABEL[risk]}</button>` : ''}
            <button type="button" class="btn ${risk ? 'btn-secondary' : 'btn-primary'} btn-sm" data-action="device-link">${icon('link', { size: 16 })} 在其他裝置登入</button>
            <button type="button" class="btn btn-ghost btn-sm" data-action="paste-login">我有登入連結</button></div>`
          : html`<p class="notice">${icon('info', { size: 16 })} <span>沒有連接雲端：資料只存在這個瀏覽器，<strong>不會同步</strong>到其他裝置。</span></p>`}
        ${demo ? html`<h3 class="sub-head">切換示範身分</h3>
          <ul class="identity-list">${repo.demoUsers().map((u) => html`<li>${avatar(u, { size: 28 })}<span>${u.name}</span>${u.id === me.id ? html`<span class="tag tag-accent">目前身分</span>` : html`<button type="button" class="btn btn-ghost btn-sm" data-action="switch-user" data-id="${u.id}">${icon('swap', { size: 14 })} 切換</button>`}</li>`)}</ul>` : ''}
      </section>

      <section class="card" aria-labelledby="s-pref">
        <h2 id="s-pref">偏好</h2>
        <div class="form-grid">
          ${select({ label: '每週第一天', name: 'weekStart', half: true, value: prefs.weekStart, attrs: 'data-change="pref" data-type="number"', options: [[0, '星期日'], [1, '星期一']] })}
          ${select({ label: '外觀', name: 'theme', half: true, value: prefs.theme, attrs: 'data-change="pref"', options: [['light', '明亮'], ['dark', '深色'], ['system', '跟隨手機']] })}
          ${select({ label: '記帳幣別', name: 'currency', half: true, value: prefs.currency, attrs: 'data-change="pref"', options: Object.values(CURRENCIES).map((c) => [c.code, c.name]) })}
          ${select({ label: '新行程和待辦', name: 'defaultVisibility', half: true, value: prefs.defaultVisibility, attrs: 'data-change="pref"', options: [['group', '大家都看得到'], ['private', '只有我看得到']] })}
        </div>
      </section>

      <section class="card" aria-labelledby="s-rem">
        <h2 id="s-rem">提醒與通知</h2>
        <div class="form-grid">${select({ label: '新行程多久前提醒', name: 'defaultReminder', value: prefs.defaultReminder ?? '', attrs: 'data-change="pref" data-type="reminder"', options: REMINDERS.map(([v, l]) => [v ?? '', l]) })}</div>
        ${cloud ? html`<h3 class="sub-head">手機通知</h3>${pushBlock(ctx)}
          <p class="muted small">家人新增或修改內容，會記在右上角的鈴鐺，打開 App 就看得到。</p>` : html`
        <p class="muted small">行程提醒只有 App 開著時才會跳出來；要 App 關著也收到，需要用雲端帳號。瀏覽器通知：${permText}。</p>
        <div class="btn-pair">
          ${perm === 'default' ? html`<button type="button" class="btn btn-secondary" data-action="ask-notify">允許瀏覽器通知</button>` : ''}
          ${perm === 'granted' ? html`<div class="check-field"><input type="checkbox" id="bn" data-change="browser-notify" ${prefs.browserNotify ? raw('checked') : ''}><label for="bn">App 開啟時，行程提醒也用瀏覽器通知顯示</label></div>
            <button type="button" class="btn btn-ghost btn-sm" data-action="test-notify">傳送測試通知</button>` : ''}
        </div>`}
      </section>

      <section class="card" aria-labelledby="s-priv">
        <h2 id="s-priv">隱私</h2>
        <div class="check-field"><input type="checkbox" id="mask" data-change="mask" ${prefs.maskSensitive ? raw('checked') : ''}><label for="mask">「敏感」的資料卡先遮起來<span class="hint">需要時再點「顯示」，避免旁人瞄到</span></label></div>
        <details class="sub-fold" data-keep="set-priv"><summary>誰看得到我的資料？${icon('chevronD', { size: 16 })}</summary><ul class="facts">
          <li>群組的內容只有群組成員看得到；個人空間只有你看得到。</li>
          <li>標示「只有我」的行程、待辦與資料卡，管理員也看不到。</li>
          ${cloud ? html`<li>資料存放在 Supabase 雲端資料庫（東京機房），傳輸全程 HTTPS 加密。誰能看、誰能改由<strong>資料庫的權限規則</strong>檢查，不是只靠畫面隱藏；附件存在私人儲存空間，只有群組成員能透過短時效連結開啟。</li>
          <li>為了讓 App 打開時馬上看得到內容，這台裝置會保留一份<strong>最近一次從雲端讀到的資料</strong>（不含附件），打開後會立刻向雲端更新。按「登出」時會一併刪除。</li>` : html`<li>示範版的資料存在瀏覽器裡，沒有加密。</li>`}
        </ul></details>
      </section>

      <section class="card" aria-labelledby="s-data">
        <h2 id="s-data">資料</h2>
        ${cloud ? '' : html`<p class="muted small">目前用了約 ${kb} KB，瀏覽器通常可以存 5 MB。</p>`}
        <div class="data-actions">
          <div><strong>匯出我的資料</strong><p class="muted small">下載一份備份檔（JSON），包含你看得到的所有內容。</p><div class="btn-pair"><button type="button" class="btn btn-secondary btn-sm" data-action="export">${icon('download', { size: 16 })} 下載</button><button type="button" class="btn btn-ghost btn-sm" data-action="export-copy">複製</button></div></div>
          ${demo ? html`<div><strong>重設示範資料</strong><p class="muted small">清除所有變更，回到初始示範內容。</p><button type="button" class="btn btn-ghost btn-sm" data-action="reset-demo">重設示範資料</button></div>` : ''}
          ${cloud ? html`<div><strong>登出這台裝置</strong><p class="muted small">沒有在其他裝置登入的話，登出後<strong>這個帳號就回不來了</strong>。</p><button type="button" class="btn btn-ghost btn-sm btn-danger-text" data-action="sign-out">登出</button></div>` : html`<div><strong>刪除所有本機資料</strong><p class="muted small">清空這個瀏覽器中的所有資料並回到歡迎畫面。</p><button type="button" class="btn btn-ghost btn-sm btn-danger-text" data-action="wipe">${icon('trash', { size: 16 })} 刪除所有資料</button></div>`}
        </div>
        ${demo ? html`<details class="dev-tools" data-keep="set-dev"><summary>測試工具</summary>
          <div class="check-field"><input type="checkbox" id="simfail" data-change="simfail" ${repo.store.simulateFailure ? raw('checked') : ''}><label for="simfail">模擬儲存失敗<span class="hint">開啟後所有儲存都會失敗，用來檢查錯誤提示與重試流程。重新整理頁面後自動關閉。</span></label></div>
        </details>` : ''}
      </section>

      ${foldCard('set-about', '關於', html`<ul class="facts">
          ${cloud ? html`<li>你正在使用<strong>雲端同步版</strong>：資料存在雲端，群組成員之間會即時同步；離線時的變更會在恢復連線後自動送出（右上角會顯示同步狀態）。</li>
          <li>換手機或電腦：在「設定 › 在其他裝置登入」產生 10 分鐘有效、只能用一次的連結或 QR code。</li>
          <li>手機通知：記帳提醒、下週安排與行程提醒（在「提醒與通知」開啟）。家人新增內容時的即時推播還沒有。</li>
          <li>還沒有：刪除帳號。邀請是用連結，App 不會替你寄出 Email 或簡訊。</li>`
          : html`<li>「一起生活」目前是<strong>單機示範版</strong>：可完整操作，資料會在重新整理後保留，但只存在這個瀏覽器。</li>
          <li>沒有真正的登入、跨裝置同步、邀請寄送、Email／推播通知或雲端附件儲存。</li>`}
          <li>結算只做記錄，<strong>不會真的轉帳</strong>。外幣要自己輸入匯率，統計時換算成新台幣。</li>
          <li>日期與時間都是台北時間。每月重複的行程遇到沒有那一天的月份（例如 31 號）會跳過。</li>
        </ul>`)}
    </div>`;
}

function editProfile(ctx) {
  const { repo } = ctx;
  const me = repo.currentUser();
  openDialog({
    title: '編輯個人資料', size: 'modal-sm',
    body: html`<div class="form-grid">${field({ label: '名稱', name: 'name', value: me.name, required: true, attrs: 'maxlength="20" autocomplete="off"' })}
      ${field({ label: '頭像文字（1–2 字）', name: 'avatar', value: me.avatar, attrs: 'maxlength="4"' })}
      <fieldset class="field field-wide"><legend>頭像顏色</legend><div class="color-grid">${GROUP_COLORS.map((c) => html`<span class="color-opt"><input type="radio" id="pc_${c.id}" name="color" value="${c.id}" ${c.id === me.color ? raw('checked') : ''}><label for="pc_${c.id}"><span class="swatch" style="background:${c.value}"></span>${c.label}</label></span>`)}</div></fieldset></div>`,
    onSubmit: (fd) => { repo.updateProfile({ name: fd.get('name'), avatar: fd.get('avatar'), color: fd.get('color') }); toast('已更新個人資料'); return true; },
  });
}

export const actions = {
  'edit-profile': (el, ctx) => editProfile(ctx),
  'switch-user': (el, ctx) => {
    const r = attempt(() => ctx.repo.switchUser(el.dataset.id));
    if (r.ok) { ctx.ui.spaceId = null; ctx.ui.revealed.clear(); toast(`已切換為「${ctx.repo.currentUser().name}」（示範身分）`); ctx.go('overview'); }
  },
  'ask-notify': async (el, ctx) => {
    if (!notifSupported()) return;
    let p;
    try { p = await Notification.requestPermission(); } catch { toast('這個環境不允許瀏覽器通知，App 會使用站內通知', { type: 'info' }); return; }
    toast(p === 'granted' ? '已允許瀏覽器通知' : p === 'denied' ? '你拒絕了通知權限，App 會改用站內通知' : '尚未決定通知權限', { type: p === 'granted' ? 'success' : 'info' });
    if (p === 'granted') attempt(() => ctx.repo.updatePrefs({ browserNotify: true }));
    ctx.refresh();
  },
  'test-notify': () => {
    push.showLocalNotification('一起生活', { body: '這是測試通知。行程提醒只會在 App 開著時出現。' })
      .then(() => toast('已送出測試通知'), () => toast('無法顯示瀏覽器通知', { type: 'error' }));
  },
  // 手機通知：一定要在點擊當下直接呼叫 enablePush（iPhone 只允許在按下按鈕的當下詢問權限）
  'push-on': (el, ctx) => {
    if (el.disabled) return;
    const job = push.enablePush(ctx.me.id);
    el.disabled = true;
    el.textContent = '開啟中…';
    job.then(() => toast('已開啟通知！可以按「傳送測試通知」試試看'))
      .catch((e) => toast(e.permission === 'denied' ? '你沒有允許通知。之後想開啟，要到手機的「設定 › 通知」裡打開。' : errorMessage(e), { type: e.permission ? 'info' : 'error', duration: 9000 }))
      .finally(() => ctx.refresh());
  },
  'push-off': async (el, ctx) => {
    if (el.disabled) return;
    el.disabled = true;
    try { await push.disablePush(); toast('這台裝置不會再收到通知'); } catch (e) { toast(errorMessage(e), { type: 'error' }); }
    ctx.refresh();
  },
  'push-test': async (el, ctx) => {
    if (el.disabled) return;
    el.disabled = true;
    try { await push.sendTestPush(ctx.me.id); toast('已送出，幾秒內手機就會跳出通知'); } catch (e) { toast(errorMessage(e), { type: 'error', duration: 9000 }); }
    el.disabled = false;
  },
  export: (el, ctx) => {
    const data = ctx.repo.exportMyData();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `一起生活-匯出-${ctx.today}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast('已開始下載。沒看到檔案的話，請改按「複製」', { type: 'info' });
  },
  'export-copy': async (el, ctx) => {
    const text = JSON.stringify(ctx.repo.exportMyData(), null, 2);
    try { await navigator.clipboard.writeText(text); toast(`已複製（約 ${Math.ceil(text.length / 1024)} KB）`); }
    catch { toast('這個環境不允許自動複製', { type: 'error' }); }
  },
  'reset-demo': async (el, ctx) => {
    if (await confirmDialog({ title: '重設示範資料？', danger: true, confirmLabel: '重設', message: '你在示範中新增、修改或刪除的所有內容都會被清除，無法復原。', details: ['回到預設的家庭、伴侶、東京旅行與個人空間資料', '目前身分會改回「林予安」'] })) {
      const r = attempt(() => ctx.repo.initDemo(), '已重設示範資料');
      if (r.ok) { ctx.ui.spaceId = null; ctx.go('overview'); }
    }
  },
  'device-link': (el, ctx) => openDeviceLink(ctx),
  'sign-out': async (el, ctx) => {
    const pending = ctx.cloud.store.hasPending;
    const ok = await confirmDialog({
      title: '確定要登出這台裝置？', danger: true, confirmLabel: '我了解，登出',
      message: '你的帳號沒有 Email 或密碼。如果你沒有在其他裝置登入這個帳號，登出後就再也回不來了。',
      details: [pending ? '還有變更尚未送到雲端，登出後這些變更會遺失' : '不確定的話，請先按「取消」，用「在其他裝置登入」讓手機或另一台電腦也登入', '群組裡你新增的內容會保留，其他成員仍看得到', '之後可以重新建立帳號，再請管理員邀請你加入'],
    });
    if (!ok) return;
    await push.forgetDevice(); // 登出後不要再收到這個帳號的提醒
    try { await ctx.cloud.signOutEverywhere(); } catch { /* 離線時也要能登出這台裝置 */ }
    try { localStorage.removeItem(ctx.cloud.AUTH_KEY); } catch { /* 忽略 */ }
    ctx.cloud.clearCachedState();
    location.hash = '#/overview';
    location.reload();
  },
  wipe: async (el, ctx) => {
    if (await confirmDialog({ title: '刪除所有本機資料？', danger: true, confirmLabel: '永久刪除', message: '這個瀏覽器中的所有群組、行程、帳目、待辦、資料卡與附件都會被刪除，無法復原。', details: ['建議先匯出備份', '不影響其他裝置（示範版本來就沒有同步）'] })) {
      attempt(() => ctx.repo.clearAll(), '已刪除所有本機資料');
      location.hash = '#/overview';
    }
  },
};
export const changes = {
  pref: (el, ctx) => {
    let v = el.value;
    if (el.dataset.type === 'number') v = Number(v);
    if (el.dataset.type === 'reminder') v = v === '' ? null : Number(v);
    if (!attempt(() => ctx.repo.updatePrefs({ [el.name]: v }), '已儲存偏好').ok) ctx.refresh();
  },
  'browser-notify': (el, ctx) => attempt(() => ctx.repo.updatePrefs({ browserNotify: el.checked }), el.checked ? '已開啟瀏覽器提醒' : '已關閉瀏覽器提醒'),
  'push-pref': (el, ctx) => {
    const label = { daily: '記帳提醒', weekly: '週日提醒', events: '行程提醒' }[el.name];
    if (!attempt(() => ctx.repo.updatePrefs({ push: { ...ctx.repo.getPrefs().push, [el.name]: el.checked } }), `已${el.checked ? '開啟' : '關閉'}${label}`).ok) ctx.refresh();
  },
  'push-time': (el, ctx) => {
    if (!attempt(() => ctx.repo.updatePrefs({ push: { ...ctx.repo.getPrefs().push, dailyTime: el.value } }), '已更新記帳提醒時間').ok) ctx.refresh();
  },
  mask: (el, ctx) => attempt(() => ctx.repo.updatePrefs({ maskSensitive: el.checked }), '已更新隱私設定'),
  simfail: (el, ctx) => { ctx.repo.store.simulateFailure = el.checked; toast(el.checked ? '已開啟「模擬儲存失敗」：接下來的儲存都會失敗' : '已關閉模擬儲存失敗', { type: 'info' }); ctx.refresh(); },
};
