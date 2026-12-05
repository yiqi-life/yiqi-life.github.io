import { html } from '../../lib/html.js?v=13acc88f70';
import { fmtDate, fmtMonth, fmtShort, relativeDay, diffDays } from '../../lib/dates.js?v=13acc88f70';
import { formatMoney } from '../../lib/money.js?v=13acc88f70';
import { expandEvent } from '../../data/recurrence.js?v=13acc88f70';
import { PRIORITY, TASK_REPEAT, RSVP } from '../../data/model.js?v=13acc88f70';
import { icon } from '../icons.js?v=13acc88f70';
import { avatar } from '../core.js?v=13acc88f70';

export function pageHead(title, sub = '', actions = '') {
  return html`<div class="page-head"><div><h1 class="page-title" tabindex="-1">${title}</h1>${sub ? html`<p class="page-sub">${sub}</p>` : ''}</div>${actions ? html`<div class="page-actions">${actions}</div>` : ''}</div>`;
}

export function monthNav(ym, action) {
  return html`<div class="month-nav" role="group" aria-label="切換月份">
    <button type="button" class="icon-btn" data-action="${action}" data-d="-1" aria-label="上個月">${icon('chevronL')}</button>
    <span class="month-label" aria-live="polite">${fmtMonth(ym)}</span>
    <button type="button" class="icon-btn" data-action="${action}" data-d="1" aria-label="下個月">${icon('chevronR')}</button></div>`;
}

export function occFromKey(repo, key) {
  const at = key.lastIndexOf('@');
  const ev = repo.getEvent(key.slice(0, at));
  const date = key.slice(at + 1);
  return expandEvent(ev, date, date).find((o) => o.date === date)
    || { key, event: ev, date, endDate: date, cancelled: ev.status === 'cancelled', isRecurring: false };
}

export function timeLabel(o, onDate = o.date) {
  const ev = o.event;
  if (ev.allDay) {
    if (o.endDate === o.date) return '全天';
    const n = diffDays(o.date, o.endDate) + 1;
    return onDate <= o.date ? `全天・共 ${n} 天` : `全天・第 ${diffDays(o.date, onDate) + 1}/${n} 天`;
  }
  if (o.endDate !== o.date) {
    if (onDate === o.date) return `${ev.startTime} 起（跨日）`;
    if (onDate === o.endDate) return `至 ${ev.endTime}`;
    return '整天（跨日）';
  }
  return `${ev.startTime}–${ev.endTime}`;
}

export function eventRow(ctx, o, { showDate = false, onDate = o.date, compact = false } = {}) {
  const { repo } = ctx;
  const ev = o.event;
  const cat = repo.category(ev.categoryId);
  const state = repo.occurrenceState(o);
  const me = repo.currentUser().id;
  const mine = ev.participants.find((p) => p.userId === me);
  const others = ev.participants.length;
  return html`<li><button type="button" class="ev-row ${state}" data-action="open-occ" data-key="${o.key}">
    <span class="ev-time">${showDate ? html`<strong>${fmtShort(o.date)}</strong> ` : ''}${timeLabel(o, onDate)}</span>
    <span class="ev-main"><span class="ev-title">${cat.icon} ${ev.title}${state === 'cancelled' ? html` <span class="tag tag-danger">已取消</span>` : state === 'past' ? html` <span class="tag">已結束</span>` : ''}</span>
      ${compact ? '' : html`<span class="ev-meta">${ev.location ? html`${icon('pin', { size: 13 })} ${ev.location}　` : ''}${o.isRecurring ? html`${icon('repeat', { size: 13 })} 重複　` : ''}${others > 1 ? html`${icon('users', { size: 13 })} ${others} 人` : ''}${mine && mine.status === 'pending' && state === 'upcoming' ? html`　<span class="tag tag-warn">待你回覆</span>` : ''}${ev.visibility === 'private' ? html`　${icon('lock', { size: 13 })} 只有我` : ''}</span>`}
    </span></button></li>`;
}

export function dueLabel(t, today) {
  if (!t.dueDate) return '';
  if (t.status === 'open' && t.dueDate < today) return html`<span class="tag tag-danger">${icon('alert', { size: 12 })} 逾期 ${diffDays(t.dueDate, today)} 天</span>`;
  if (t.dueDate === today) return html`<span class="tag tag-warn">今天到期</span>`;
  return html`<span class="tag">${relativeDay(t.dueDate, today)}・${fmtShort(t.dueDate)}</span>`;
}

export function taskRow(ctx, t) {
  const { repo, today } = ctx;
  const done = t.status === 'done';
  const flash = ctx.flash === t.id;
  return html`<li class="task-row ${done ? 'done' : ''} ${flash ? 'just-done' : ''}">
    <button type="button" class="check ${done ? 'on' : ''}" data-action="toggle-task" data-id="${t.id}" aria-pressed="${done}" aria-label="${done ? `重新開啟：${t.title}` : `標記完成：${t.title}`}">${done ? '✓' : ''}</button>
    <button type="button" class="task-main" data-action="open-task" data-id="${t.id}">
      <span class="task-title">${t.title}</span>
      <span class="task-meta">${dueLabel(t, today)}
        ${t.priority === 'high' ? html`<span class="tag tag-strong">${PRIORITY.high.icon} 高優先</span>` : t.priority === 'low' ? html`<span class="tag">${PRIORITY.low.icon} 低</span>` : ''}
        ${t.repeat !== 'none' ? html`<span class="tag">${icon('repeat', { size: 12 })} ${TASK_REPEAT[t.repeat]}</span>` : ''}
        ${t.visibility === 'private' ? html`<span class="tag">${icon('lock', { size: 12 })} 私人</span>` : ''}
        ${t.assigneeId ? html`<span class="assignee">${avatar(repo.getUser(t.assigneeId), { size: 18 })}${repo.userName(t.assigneeId)}</span>` : html`<span class="muted">未指派</span>`}
        ${done && t.completedBy ? html`<span class="muted">・${repo.userName(t.completedBy)} 完成</span>` : ''}
      </span></button></li>`;
}

export function txRow(ctx, t) {
  const { repo } = ctx;
  const cat = repo.category(t.categoryId);
  const income = t.type === 'income';
  return html`<li><button type="button" class="tx-row" data-action="open-tx" data-id="${t.id}">
    <span class="tx-icon" aria-hidden="true">${cat.icon}</span>
    <span class="tx-main"><span class="tx-title">${t.title}${t.attachmentIds?.length ? html` ${icon('paperclip', { size: 13, label: '有附件' })}` : ''}</span>
      <span class="tx-meta">${cat.name}・${repo.userName(t.payerId)} ${income ? '收款' : '付款'}${!income && t.splits.length > 1 ? `・${t.splits.length} 人分攤` : ''}</span></span>
    <span class="tx-amt ${income ? 'pos' : 'neg'}"><span class="sr-only">${income ? '收入' : '支出'}</span>${income ? '+' : '−'}${formatMoney(t.amount, t.currency).replace('−', '')}${t.currency !== 'TWD' ? html`<small>≈ ${formatMoney(t.amountBase)}</small>` : ''}</span>
  </button></li>`;
}

export function rsvpText(s) { return `${RSVP[s].icon} ${RSVP[s].label}`; }
export function groupByDate(list, key = (x) => x.date) {
  const m = new Map();
  for (const x of list) { const k = key(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x); }
  return [...m.entries()];
}
export const dateHeading = (d, today) => html`<h3 class="date-head">${fmtDate(d)}<span class="muted">${relativeDay(d, today)}</span></h3>`;
