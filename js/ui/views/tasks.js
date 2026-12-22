import { html } from '../../lib/html.js?v=fbe633cf92';
import { addDays } from '../../lib/dates.js?v=fbe633cf92';
import { icon } from '../icons.js?v=fbe633cf92';
import { empty, select, avatar, attempt, confirmDialog, toast } from '../core.js?v=fbe633cf92';
import { pageHead, taskRow, filterPop, filterNote } from './shared.js?v=fbe633cf92';
import { openShoppingForm } from '../forms.js?v=fbe633cf92';

export const title = '待辦與採買';

export function render(ctx) {
  const { space, ui } = ctx;
  const tab = ui.tasks.tab;
  return html`${pageHead('待辦與採買', html`${space.icon} ${space.name}`, space.archived ? '' : (tab === 'tasks'
    ? html`<button type="button" class="btn btn-primary fab-dup" data-action="new-task">${icon('plus', { size: 18 })} 新增待辦</button>`
    : html`<button type="button" class="btn btn-primary fab-dup" data-action="new-shop">${icon('plus', { size: 18 })} 新增採買</button>`), html`<div class="tabs" role="tablist" aria-label="待辦與採買">
      <button type="button" role="tab" id="tt-tasks" aria-selected="${tab === 'tasks'}" aria-controls="tasks-panel" class="tab ${tab === 'tasks' ? 'on' : ''}" data-action="tasks-tab" data-tab="tasks">待辦</button>
      <button type="button" role="tab" id="tt-shop" aria-selected="${tab === 'shop'}" aria-controls="tasks-panel" class="tab ${tab === 'shop' ? 'on' : ''}" data-action="tasks-tab" data-tab="shop">採買</button>
    </div>`)}
    <div id="tasks-panel" role="tabpanel" aria-labelledby="tt-${tab}">${tab === 'shop' ? shopTab(ctx) : taskTab(ctx)}</div>`;
}

function taskTab(ctx) {
  const { repo, space, ui, today, me } = ctx;
  const f = ui.tasks.filters;
  const members = repo.listMembers(space.id).map((m) => m.user);
  const list = repo.listTasks(space.id, f);
  let just = null;
  if (ctx.flash && !list.some((t) => t.id === ctx.flash)) { try { just = repo.getTask(ctx.flash); } catch { just = null; } }
  const justSec = just ? html`<section class="task-sec"><h2 class="sec-title">剛完成</h2><ul class="task-list">${taskRow(ctx, just)}</ul></section>` : '';
  const personal = space.kind === 'personal';
  const DUE = [['all', '全部'], ['overdue', '已逾期'], ['today', '今天到期'], ['week', '7 天內'], ['nodate', '沒有期限']];
  const STATUS = [['open', '未完成'], ['done', '已完成'], ['all', '全部']];
  const active = [
    f.assigneeId && (f.assigneeId === 'none' ? '還沒指派' : `${repo.userName(f.assigneeId)}負責`),
    f.due !== 'all' && DUE.find(([k]) => k === f.due)[1],
    f.status !== 'open' && (f.status === 'done' ? '已完成' : '含已完成'),
  ].filter(Boolean);
  const filters = html`<div class="card-tool">${filterPop('task-filters', active.length, html`
    ${personal ? '' : select({ label: '負責人', name: 'assigneeId', value: f.assigneeId, attrs: 'data-change="task-filter"', options: [['', '所有人'], [me.id, `我（${me.name}）`], ...members.filter((u) => u.id !== me.id).map((u) => [u.id, u.name]), ['none', '還沒指派']] })}
    ${select({ label: '到期', name: 'due', value: f.due, attrs: 'data-change="task-filter"', options: DUE })}
    ${select({ label: '狀態', name: 'status', value: f.status, attrs: 'data-change="task-filter"', options: STATUS })}`, 'task-clear')}</div>${filterNote(active, 'task-clear')}`;
  if (!list.length && !just) {
    return html`<div class="card has-tool">${filters}${empty({ icon: f.status === 'done' ? '📋' : '🎉', title: active.length ? '沒有符合的待辦' : '目前沒有待辦', text: active.length ? '調整或清除篩選看看。' : '新增家務或待辦，指派給家人並設定期限。' })}</div>`;
  }
  let sections;
  if (f.status === 'open' && f.due === 'all') {
    const groups = [
      ['逾期', 'danger', list.filter((t) => t.dueDate && t.dueDate < today)],
      ['今天', 'warn', list.filter((t) => t.dueDate === today)],
      ['7 天內', '', list.filter((t) => t.dueDate > today && t.dueDate <= addDays(today, 7))],
      ['之後', '', list.filter((t) => t.dueDate > addDays(today, 7))],
      ['沒有期限', '', list.filter((t) => !t.dueDate)],
    ];
    sections = groups.filter(([, , l]) => l.length).map(([label, kind, l]) => html`<section class="task-sec ${kind}"><h2 class="sec-title">${kind === 'danger' ? icon('alert', { size: 16 }) : ''}${label} <span class="count">${l.length}</span></h2><ul class="task-list">${l.map((t) => taskRow(ctx, t))}</ul></section>`);
  } else sections = html`<ul class="task-list">${list.map((t) => taskRow(ctx, t))}</ul>`;
  return html`<div class="card has-tool">${filters}${justSec}${sections}</div>`;
}

function shopTab(ctx) {
  const { repo, space } = ctx;
  const items = repo.listShopping(space.id);
  const todo = items.filter((s) => !s.purchased);
  const done = items.filter((s) => s.purchased);
  const row = (s) => html`<li class="task-row ${s.purchased ? 'done' : ''}">
    <button type="button" class="check ${s.purchased ? 'on' : ''}" data-action="toggle-shop" data-id="${s.id}" aria-pressed="${s.purchased}" aria-label="${s.purchased ? `標記為未購買：${s.name}` : `標記已購買：${s.name}`}">${s.purchased ? '✓' : ''}</button>
    <button type="button" class="task-main" data-action="open-shop" data-id="${s.id}"><span class="task-title">${s.name}${s.qty ? html` <span class="qty">× ${s.qty}</span>` : ''}</span>
      ${s.note || (s.purchased ? s.purchasedBy : s.assigneeId) ? html`<span class="task-meta">${s.purchased
    ? (s.purchasedBy ? html`<span class="muted">${repo.userName(s.purchasedBy)} 買了</span>` : '')
    : (s.assigneeId ? html`<span class="assignee">${avatar(repo.getUser(s.assigneeId), { size: 18 })}${repo.userName(s.assigneeId)}</span>` : '')}
        ${s.note ? html`<span class="muted">${s.note}</span>` : ''}</span>` : ''}</button></li>`;
  return html`
    ${space.archived ? '' : html`<form class="quick-add card" data-form="quick-shop" novalidate>
      <label for="qs-name" class="sr-only">品項</label><input id="qs-name" name="name" placeholder="要買什麼？" maxlength="40" autocomplete="off" enterkeyhint="done" required>
      <label for="qs-qty" class="sr-only">數量</label><input id="qs-qty" name="qty" placeholder="數量" maxlength="20" class="qty-input" autocomplete="off">
      <button type="submit" class="btn btn-primary" aria-label="加入採買清單">${icon('plus', { size: 20 })}<span>加入</span></button>
      <p class="field-error" id="qs-err" aria-live="polite"></p></form>`}
    <div class="card">
      <h2 class="sec-title">要買的 <span class="count">${todo.length}</span></h2>
      ${todo.length ? html`<ul class="task-list">${todo.map(row)}</ul>` : empty({ icon: '🛒', title: '採買清單是空的', text: '想到要買什麼就加進來，大家都看得到。' })}
      ${done.length ? html`<div class="sec-split"><h2 class="sec-title">已購買 <span class="count">${done.length}</span></h2>
        ${space.archived ? '' : html`<button type="button" class="btn btn-ghost btn-sm" data-action="clear-shop">${icon('trash', { size: 14 })} 清除已購買</button>`}</div>
        <ul class="task-list">${done.map(row)}</ul>` : ''}
    </div>`;
}

export const actions = {
  'tasks-tab': (el, ctx) => { ctx.ui.tasks.tab = el.dataset.tab; ctx.refresh(); document.getElementById(`tt-${el.dataset.tab}`)?.focus(); },
  'toggle-shop': (el, ctx) => {
    const { id } = el.dataset;
    const r = attempt(() => ctx.repo.togglePurchased(id));
    if (!r.ok) return;
    const { name } = ctx.repo.getShopping(id);
    toast(r.value ? `「${name}」買好了` : `「${name}」移回要買的`, { actionLabel: '復原', onAction: () => attempt(() => ctx.repo.togglePurchased(id)) });
  },
  'task-clear': (el, ctx) => { ctx.ui.tasks.filters = { assigneeId: '', due: 'all', status: 'open' }; ctx.refresh(); },
  'open-shop': (el, ctx) => {
    const item = ctx.repo.getShopping(el.dataset.id);
    if (!ctx.repo.canEdit(item, 'shopping')) { toast('你沒有編輯這個項目的權限', { type: 'info' }); return; }
    openShoppingForm(ctx, { gid: item.groupId, item });
  },
  'clear-shop': async (el, ctx) => {
    const n = ctx.repo.listShopping(ctx.space.id).filter((s) => s.purchased).length;
    if (await confirmDialog({ title: `清除 ${n} 個已購買項目？`, message: '這些項目會從清單永久移除，無法復原。', confirmLabel: '清除', danger: true })) {
      attempt(() => ctx.repo.clearPurchased(ctx.space.id), (c) => `已清除 ${c} 個項目`);
    }
  },
};
export const changes = {
  'task-filter': (el, ctx) => { ctx.ui.tasks.filters[el.name] = el.value; ctx.refresh(); },
};
export const forms = {
  'quick-shop': (form, ctx) => {
    const fd = new FormData(form);
    const err = form.querySelector('#qs-err');
    if (!String(fd.get('name') || '').trim()) { err.textContent = '請輸入品項名稱'; form.elements.name.setAttribute('aria-invalid', 'true'); form.elements.name.focus(); return; }
    const r = attempt(() => ctx.repo.createShopping(ctx.space.id, { name: fd.get('name'), qty: fd.get('qty') }), `已加入「${String(fd.get('name')).trim()}」`);
    if (r.ok) { form.reset(); requestAnimationFrame(() => document.getElementById('qs-name')?.focus()); }
  },
};
