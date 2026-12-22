// 共用 UI：對話框、確認、提示訊息與表單欄位。
import { html, raw, render } from '../lib/html.js?v=fbe633cf92';
import { icon } from './icons.js?v=fbe633cf92';
import { colorValue } from '../data/model.js?v=fbe633cf92';

let fid = 0;
const nextId = (name) => `f_${String(name).replace(/[^\w-]/g, '')}_${++fid}`;

// ───────── 提示訊息（aria-live） ─────────
// 對話框開著時，對話框以外的東西會被蓋住、也按不到，所以提示要放進最上層的對話框裡
const topLayer = () => [...document.querySelectorAll('dialog[open]')].pop() || document.body;
const MAX_TOASTS = 3;
/** key：同一類的提示只留最新一則（連續打勾時才不會疊滿畫面）；一般的「已儲存」類提示預設互相取代 */
export function toast(message, { type = 'success', actionLabel, onAction, duration = 5000, key = type === 'success' ? 'done' : '' } = {}) {
  let region = document.getElementById('toasts');
  if (!region) { region = document.createElement('div'); region.id = 'toasts'; region.className = 'toasts'; region.setAttribute('aria-live', 'polite'); }
  const layer = topLayer();
  if (region.parentNode !== layer) layer.appendChild(region);
  if (key) region.querySelectorAll(`.toast[data-key="${key}"]`).forEach((t) => t.remove());
  const shown = [...region.querySelectorAll('.toast')];
  if (shown.length >= MAX_TOASTS) (shown.find((t) => !t.classList.contains('toast-error')) || shown[0]).remove(); // 錯誤訊息盡量留著
  const el = document.createElement('div');
  el.className = `toast toast-${type} toast-in`;
  if (key) el.dataset.key = key;
  setTimeout(() => el.classList.remove('toast-in'), 300);
  el.setAttribute('role', type === 'error' ? 'alert' : 'status');
  const sym = type === 'error' ? '⚠' : type === 'info' ? 'ℹ' : '✓';
  el.innerHTML = render(html`<span class="toast-sym" aria-hidden="true">${sym}</span><span class="toast-msg">${message}</span>${actionLabel ? html`<button type="button" class="btn btn-ghost btn-sm toast-action">${actionLabel}</button>` : ''}<button type="button" class="icon-btn toast-close" aria-label="關閉提示">${icon('x', { size: 16 })}</button>`);
  const close = () => { el.classList.add('leaving'); setTimeout(() => el.remove(), 200); };
  el.querySelector('.toast-close').onclick = close;
  if (actionLabel) el.querySelector('.toast-action').onclick = () => { close(); onAction?.(); };
  region.appendChild(el);
  if (duration) setTimeout(close, duration);
}

export function errorMessage(err) {
  if (!err) return '發生未知錯誤';
  if (['ValidationError', 'AccessError', 'StorageError', 'CloudError'].includes(err.name)) return err.message;
  console.error(err);
  return '發生未預期的錯誤，請再試一次';
}

/** 執行資料操作並統一處理錯誤 */
export function attempt(fn, success) {
  try {
    const r = fn();
    if (success) toast(typeof success === 'function' ? success(r) : success);
    return { ok: true, value: r };
  } catch (e) {
    toast(errorMessage(e) + (e.name === 'StorageError' ? '（資料未儲存，可再試一次）' : ''), { type: 'error', duration: 7000 });
    return { ok: false, error: e };
  }
}

// ───────── 對話框 ─────────
const openDialogs = new Set();
const markOpen = () => document.documentElement.classList.toggle('dialog-open', openDialogs.size > 0); // 樣式用：開著時停用「下拉重新整理」
/** 換頁、換空間或換身分時關閉所有對話框，避免殘留其他空間的內容 */
export function closeAllDialogs() { [...openDialogs].reverse().forEach((a) => a.close(null)); }
/** 返回時用：只關掉最上面的對話框，填到一半會先問。沒有對話框開著時回傳 false */
export function closeTopDialog() {
  const top = [...openDialogs].pop();
  top?.requestClose();
  return !!top;
}
/** 有沒有表單填到一半還沒儲存（例如點通知打開 App 時，不要蓋掉正在填的內容） */
export const hasUnsavedDialog = () => [...openDialogs].some((a) => a.isDirty());
const FIRST_FIELD = ['input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=file])', 'select', 'textarea'].map((s) => `.modal-body ${s}`).join(', ');
/**
 * openDialog：建立 <dialog>，處理防重複送出、欄位錯誤、失敗重試。
 * onSubmit(formData, form, api) 回傳 false 可保持開啟；丟出 ValidationError 會標示欄位。
 * quiet：編輯既有資料時用，手機上打開先不跳出鍵盤（想改哪一格再點）。
 * startDirty：一打開就帶著使用者輸入過的內容，關閉前要先確認。
 */
export function openDialog({
  title, subtitle = '', body, submitLabel = '儲存', cancelLabel = '取消', danger = false, size = '',
  onSubmit, hideSubmit = false, footer = null, actions = {}, onInput, onChange, onClose, initialFocus, quiet = false, startDirty = false,
}) {
  const dlg = document.createElement('dialog');
  dlg.className = `modal ${size}`;
  const titleId = nextId('dlgtitle');
  dlg.setAttribute('aria-labelledby', titleId);
  dlg.innerHTML = render(html`
    <form class="modal-form" novalidate>
      <header class="modal-head">
        <div><h2 id="${titleId}" class="modal-title" tabindex="-1">${title}</h2>${subtitle ? html`<div class="modal-sub">${subtitle}</div>` : ''}</div>
        <button type="button" class="icon-btn" data-dlg="close" aria-label="關閉對話框">${icon('x')}</button>
      </header>
      <div class="modal-body"></div>
      <div class="form-error" role="alert" hidden></div>
      <footer class="modal-foot">
        <div class="foot-extra"></div>
        <button type="button" class="btn btn-ghost foot-close" data-dlg="close">${hideSubmit ? '關閉' : cancelLabel}</button>
        ${hideSubmit ? '' : html`<button type="submit" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-submit>${submitLabel}</button>`}
      </footer>
    </form>`);
  const form = dlg.querySelector('form');
  const bodyEl = dlg.querySelector('.modal-body');
  const errBox = dlg.querySelector('.form-error');
  const submitBtn = dlg.querySelector('[data-submit]');
  let busy = false;
  let closed = false;
  // 表單填了東西還沒儲存：點到背景、按「取消」或 ✕ 時先確認，避免手機上不小心點到外面就全部不見
  let dirty = startDirty;
  const guarded = !!onSubmit && !hideSubmit;
  let resolveDone;
  const done = new Promise((r) => { resolveDone = r; });

  const api = {
    el: dlg, form,
    isDirty: () => guarded && dirty && !closed,
    requestClose,
    setBody(content) {
      // 重畫表單時，維持「更多選項」原本展開的狀態
      const wasOpen = bodyEl.querySelector('details.more-opts')?.open;
      bodyEl.innerHTML = render(content);
      if (wasOpen) bodyEl.querySelector('details.more-opts')?.setAttribute('open', '');
    },
    setFooter(content) {
      const extra = dlg.querySelector('.foot-extra');
      extra.innerHTML = render(content).trim();
      // 只是看內容的對話框：底部有「編輯、刪除」時不再多放一個「關閉」（右上角就有 ✕）
      if (hideSubmit) dlg.querySelector('.foot-close').hidden = !!extra.innerHTML;
    },
    close(result) {
      if (closed) return;
      closed = true;
      openDialogs.delete(api);
      markOpen();
      dlg.close();
      const toasts = dlg.querySelector('#toasts');
      dlg.remove();
      if (toasts) topLayer().appendChild(toasts); // 提示還沒消失：移回畫面上繼續顯示
      onClose?.(result);
      resolveDone(result);
    },
    clearErrors() {
      errBox.hidden = true; errBox.textContent = '';
      dlg.querySelectorAll('[data-error-for]').forEach((e) => { e.textContent = ''; });
      dlg.querySelectorAll('[aria-invalid="true"]').forEach((e) => e.removeAttribute('aria-invalid'));
    },
    showError(err) {
      const fields = err?.fields || {};
      let first = null;
      for (const [k, msg] of Object.entries(fields)) {
        const slot = dlg.querySelector(`[data-error-for="${k}"]`);
        if (slot) slot.textContent = msg;
        const input = dlg.querySelector(`[name="${k}"]`) || slot?.closest('.field')?.querySelector('input,select,textarea');
        if (input) { input.setAttribute('aria-invalid', 'true'); first ||= input; }
        // 出錯的欄位收在「更多選項」裡時，自動展開讓使用者看得到
        for (let d = (slot || input)?.closest('details'); d; d = d.parentElement?.closest('details')) d.open = true;
      }
      const unshown = Object.entries(fields).filter(([k]) => !dlg.querySelector(`[data-error-for="${k}"]`)).map(([, v]) => v);
      let msg = errorMessage(err);
      if (unshown.length) msg = unshown.join('；');
      if (err?.name === 'StorageError') msg += '。資料尚未儲存，你可以再按一次「' + (submitLabel) + '」重試。';
      errBox.textContent = msg;
      errBox.hidden = false;
      (first || errBox).focus?.();
      if (!first) errBox.scrollIntoView({ block: 'nearest' });
    },
    done,
  };
  if (body != null) api.setBody(body);
  if (footer) api.setFooter(footer);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy || !onSubmit) return;
    busy = true;
    api.clearErrors();
    if (submitBtn) { submitBtn.disabled = true; submitBtn.setAttribute('aria-busy', 'true'); submitBtn.dataset.label = submitBtn.textContent; submitBtn.textContent = '儲存中…'; }
    try {
      // 先讓畫面顯示「儲存中…」再開始存（資料很多時，存的瞬間畫面會停一下）
      await new Promise((r) => { setTimeout(r, 60); requestAnimationFrame(() => setTimeout(r, 0)); });
      const res = await onSubmit(new FormData(form), form, api);
      if (res !== false) api.close(res ?? true);
    } catch (err) {
      api.showError(err);
    } finally {
      busy = false;
      if (submitBtn && !closed) { submitBtn.disabled = false; submitBtn.removeAttribute('aria-busy'); submitBtn.textContent = submitBtn.dataset.label; }
    }
  });
  let asking = false;
  async function requestClose() {
    if (closed || asking) return;
    if (guarded && dirty && !busy) {
      asking = true;
      const leave = await confirmDialog({
        title: '還沒儲存，要離開嗎？', message: '剛才輸入的內容會不見。', confirmLabel: '不儲存，離開', cancelLabel: '繼續編輯', danger: true,
      });
      asking = false;
      if (!leave) return;
    }
    api.close(null);
  }
  if (guarded) {
    form.addEventListener('input', () => { dirty = true; });
    form.addEventListener('change', () => { dirty = true; });
  }
  dlg.addEventListener('click', (e) => {
    const b = e.target.closest('[data-dlg]');
    if (b && dlg.contains(b)) {
      const name = b.dataset.dlg;
      if (name === 'close') { requestClose(); return; }
      if (actions[name]) { e.preventDefault(); actions[name](b, api, e); }
    }
    if (e.target === dlg) requestClose(); // 點背景關閉
  });
  dlg.addEventListener('cancel', (e) => { e.preventDefault(); requestClose(); });
  dlg.addEventListener('close', () => api.close(null)); // 被瀏覽器直接關掉時（例如 Android 連按兩次返回），也要收乾淨
  if (onInput) dlg.addEventListener('input', (e) => onInput(e, api));
  if (onChange) dlg.addEventListener('change', (e) => onChange(e, api));
  document.body.appendChild(dlg);
  openDialogs.add(api);
  markOpen();
  dlg.showModal();
  const focusEl = quiet && window.matchMedia?.('(pointer: coarse)').matches ? dlg.querySelector('.modal-title')
    : (initialFocus && dlg.querySelector(initialFocus)) || dlg.querySelector(FIRST_FIELD);
  (focusEl || dlg.querySelector('.modal-head .icon-btn')).focus();
  return api;
}

/** 確認對話框：回傳 Promise<boolean> */
export function confirmDialog({ title, message, details = [], confirmLabel = '確定', danger = false, cancelLabel = '取消' }) {
  const d = openDialog({
    title, size: 'modal-sm', submitLabel: confirmLabel, cancelLabel, danger,
    body: html`<div class="confirm-body">${message ? html`<p>${message}</p>` : ''}${details.length ? html`<ul class="impact-list">${details.map((x) => html`<li>${x}</li>`)}</ul>` : ''}</div>`,
    onSubmit: () => true,
    initialFocus: '[data-dlg="close"]',
  });
  d.el.querySelector('.modal-foot [data-dlg="close"]').focus();
  return d.done.then((r) => r === true);
}

/** 選擇對話框（例如重複行程的修改範圍）：回傳選項 value 或 null */
export function chooseDialog({ title, message, options }) {
  const d = openDialog({
    title, size: 'modal-sm', hideSubmit: true,
    body: html`${message ? html`<p class="muted">${message}</p>` : ''}<div class="choice-list">${options.map((o, i) => html`
      <button type="button" class="choice" data-dlg="pick" data-i="${i}"><strong>${o.label}</strong>${o.description ? html`<span>${o.description}</span>` : ''}</button>`)}</div>`,
    actions: { pick: (b, api) => api.close(options[Number(b.dataset.i)].value) },
  });
  d.el.querySelector('.choice')?.focus();
  return d.done;
}

/** 平常用不到的整塊內容收起來，要看再點開（id 用來在畫面更新後維持展開） */
export function foldCard(id, title, content, { open = false, cls = '' } = {}) {
  return html`<details class="card fold ${cls}" data-keep="${id}" ${open ? raw('open') : ''}><summary><h2>${title}</h2>${icon('chevronD', { size: 18 })}</summary><div class="fold-body">${content}</div></details>`;
}

// ───────── 表單欄位 ─────────
/** 不常用的欄位收進「更多選項」：已經填過內容（open）或出錯時會展開 */
export function moreOptions(content, { open = false, summary = '' } = {}) {
  return html`<details class="more-opts field-wide" ${open ? raw('open') : ''}>
    <summary><span class="more-label">更多選項</span>${summary ? html`<span class="more-sum">${summary}</span>` : ''}${icon('chevronD', { size: 18 })}</summary>
    <div class="form-grid">${content}</div></details>`;
}

const errSlot = (name) => html`<p class="field-error" data-error-for="${name}" aria-live="polite"></p>`;

/** half：手機上也和下一格並排（短欄位用，例如日期、數量） */
export function field({ label, name, type = 'text', value = '', required = false, hint = '', placeholder = '', attrs = '', wide = false, half = false, prefix = '', cls = '' }) {
  const id = nextId(name);
  return html`<div class="field ${wide ? 'field-wide' : ''} ${half ? 'field-half' : ''} ${cls}">
    <label for="${id}">${label}${required ? html`<span class="req" aria-hidden="true"> *</span>` : ''}</label>
    <div class="${prefix ? 'input-prefix' : ''}">${prefix ? html`<span aria-hidden="true">${prefix}</span>` : ''}
    <input id="${id}" name="${name}" type="${type}" value="${value ?? ''}" ${required ? raw('required aria-required="true"') : ''} placeholder="${placeholder}" ${raw(attrs)} ${hint ? raw(`aria-describedby="${id}_h"`) : ''}></div>
    ${hint ? html`<p class="hint" id="${id}_h">${hint}</p>` : ''}${errSlot(name)}</div>`;
}

export function textarea({ label, name, value = '', hint = '', rows = 3, placeholder = '', max = 1000 }) {
  const id = nextId(name);
  return html`<div class="field field-wide"><label for="${id}">${label}</label>
    <textarea id="${id}" name="${name}" rows="${rows}" maxlength="${max}" placeholder="${placeholder}">${value ?? ''}</textarea>
    ${hint ? html`<p class="hint">${hint}</p>` : ''}${errSlot(name)}</div>`;
}

export function select({ label, name, options, value = '', hint = '', required = false, attrs = '', wide = false, half = false }) {
  const id = nextId(name);
  return html`<div class="field ${wide ? 'field-wide' : ''} ${half ? 'field-half' : ''}"><label for="${id}">${label}${required ? html`<span class="req" aria-hidden="true"> *</span>` : ''}</label>
    <select id="${id}" name="${name}" ${raw(attrs)}>${options.map(([v, l]) => html`<option value="${v ?? ''}" ${String(v ?? '') === String(value ?? '') ? raw('selected') : ''}>${l}</option>`)}</select>
    ${hint ? html`<p class="hint">${hint}</p>` : ''}${errSlot(name)}</div>`;
}

export function checkbox({ label, name, checked = false, hint = '', value = 'on', attrs = '' }) {
  const id = nextId(name);
  return html`<div class="check-field"><input type="checkbox" id="${id}" name="${name}" value="${value}" ${checked ? raw('checked') : ''} ${raw(attrs)}>
    <label for="${id}">${label}${hint ? html`<span class="hint">${hint}</span>` : ''}</label></div>`;
}

/** 兩三個短選項的單選，排成一條（支出／收入） */
export function segments({ legend, name, options, value }) {
  return html`<fieldset class="field field-wide"><legend class="sr-only">${legend}</legend>
    <div class="seg-radio">${options.map(([v, l]) => {
      const id = nextId(name);
      return html`<span><input type="radio" id="${id}" name="${name}" value="${v}" ${String(v) === String(value) ? raw('checked') : ''}><label for="${id}">${l}</label></span>`;
    })}</div></fieldset>`;
}

export function radios({ legend, name, options, value, hint = '', inline = true }) {
  return html`<fieldset class="field field-wide radios ${inline ? 'inline' : ''}"><legend>${legend}</legend>
    <div class="radio-row">${options.map(([v, l, h]) => {
      const id = nextId(name);
      return html`<div class="radio-opt"><input type="radio" id="${id}" name="${name}" value="${v}" ${String(v) === String(value) ? raw('checked') : ''}><label for="${id}"><span>${l}</span>${h ? html`<small>${h}</small>` : ''}</label></div>`;
    })}</div>${hint ? html`<p class="hint">${hint}</p>` : ''}${errSlot(name)}</fieldset>`;
}

// ───────── 小元件 ─────────
export function avatar(user, { size = 28, title = true } = {}) {
  return html`<span class="avatar" style="--av:${colorValue(user.color)};--s:${size}px" ${title ? html`title="${user.name}"` : ''} aria-hidden="true">${user.avatar || user.name?.slice(0, 1) || '?'}</span>`;
}
export function person(user, extra = '') {
  return html`<span class="person">${avatar(user, { size: 22 })}<span>${user.name}${extra}</span></span>`;
}
export function empty({ icon: ic = '🌿', title, text = '', action = '' }) {
  return html`<div class="empty"><div class="empty-icon" aria-hidden="true">${ic}</div><p class="empty-title">${title}</p>${text ? html`<p class="empty-text">${text}</p>` : ''}${action}</div>`;
}
export function badge(text, kind = '') { return html`<span class="badge ${kind ? `badge-${kind}` : ''}">${text}</span>`; }
export function progress(ratio, { label, level = 'ok' }) {
  const pct = Math.max(0, Math.min(1, ratio)) * 100;
  return html`<div class="progress progress-${level}" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(ratio * 100)}" aria-label="${label}"><span style="width:${pct.toFixed(1)}%"></span></div>`;
}
