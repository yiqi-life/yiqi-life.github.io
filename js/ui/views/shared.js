import { html } from '../../lib/html.js?v=fbe633cf92';
import { fmtDate, fmtMonth, fmtShort, relativeDay, diffDays } from '../../lib/dates.js?v=fbe633cf92';
import { formatMoney } from '../../lib/money.js?v=fbe633cf92';
import { expandEvent } from '../../data/recurrence.js?v=fbe633cf92';
import { RSVP } from '../../data/model.js?v=fbe633cf92';
import { icon } from '../icons.js?v=fbe633cf92';
import { avatar } from '../core.js?v=fbe633cf92';

export function pageHead(title, sub = '', actions = '') {
  return html`<div class="page-head"><div><h1 class="page-title" tabindex="-1">${title}</h1>${sub ? html`<p class="page-sub">${sub}</p>` : ''}</div>${actions ? html`<div class="page-actions">${actions}</div>` : ''}</div>`;
}

/** 通知與動態的文字：以前存下來的紀錄，金額也統一寫成「$ 3,115」 */
export const activityText = (a) => String(a.text).replace('（僅為紀錄，App 未進行任何付款）', '').replace(/(?:NT)?\$\s?(?=\d)/g, '$\u00a0');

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
  // 精簡顯示：清單只放時間與標題；地點、待你回覆、私人另起一行（其他細節點進去看）
  const when = compact ? (ev.allDay ? '全天' : ev.startTime) : timeLabel(o, onDate);
  const waiting = mine && mine.status === 'pending' && state === 'upcoming';
  const meta = !compact && (ev.location || waiting || ev.visibility === 'private');
  return html`<li><button type="button" class="ev-row ${state}${compact ? ' compact' : ''}" data-action="open-occ" data-key="${o.key}">
    <span class="ev-time">${showDate ? html`<strong>${fmtShort(o.date)}</strong> ` : ''}${when}</span>
    <span class="ev-main"><span class="ev-title">${cat.icon} ${ev.title}${state === 'cancelled' ? html` <span class="tag tag-danger">已取消</span>` : state === 'past' ? html` <span class="tag">已結束</span>` : ''}</span>
      ${meta ? html`<span class="ev-meta">${ev.location ? html`${icon('pin', { size: 13 })} ${ev.location}` : ''}${waiting ? html` <span class="tag tag-warn">待你回覆</span>` : ''}${ev.visibility === 'private' ? html` ${icon('lock', { size: 13, label: '只有我看得到' })}` : ''}</span>` : ''}
    </span></button></li>`;
}

// 清單用的期限文字：只有逾期、今天才上色，其他用淡色字（不用標籤）
function dueText(t, today) {
  if (!t.dueDate) return '';
  if (t.status === 'open' && t.dueDate < today) return html`<span class="due danger">逾期 ${diffDays(t.dueDate, today)} 天</span>`;
  if (t.dueDate === today) return html`<span class="due warn">今天到期</span>`;
  const n = diffDays(today, t.dueDate);
  return html`<span class="due">${n > 0 && n <= 7 ? relativeDay(t.dueDate, today) : fmtShort(t.dueDate)}</span>`;
}

export function taskRow(ctx, t) {
  const { repo, today, space } = ctx;
  const done = t.status === 'done';
  const flash = ctx.flash === t.id;
  // 精簡顯示：一行標題＋一行「期限・負責人」；優先、重複、私人等細節點進去看
  const who = space?.kind !== 'personal' && t.assigneeId ? repo.getUser(t.assigneeId) : null;
  const due = done ? '' : dueText(t, today);
  const doneBy = done && t.completedBy ? repo.userName(t.completedBy) : '';
  return html`<li class="task-row ${done ? 'done' : ''} ${flash ? 'just-done' : ''}">
    <button type="button" class="check ${done ? 'on' : ''}" data-action="toggle-task" data-id="${t.id}" aria-pressed="${done}" aria-label="${done ? `重新開啟：${t.title}` : `標記完成：${t.title}`}">${done ? '✓' : ''}</button>
    <button type="button" class="task-main" data-action="open-task" data-id="${t.id}">
      <span class="task-title">${t.priority === 'high' && !done ? html`<span class="prio-mark" title="高優先">!<span class="sr-only">高優先</span></span>` : ''}${t.title}</span>
      ${due || who || doneBy ? html`<span class="task-meta">${due}${who ? html`<span class="assignee">${avatar(who, { size: 18 })}${who.name}</span>` : ''}${doneBy ? html`<span class="muted">${doneBy} 完成</span>` : ''}</span>` : ''}
    </button></li>`;
}

export function txRow(ctx, t) {
  const { repo } = ctx;
  const cat = repo.category(t.categoryId);
  const income = t.type === 'income';
  return html`<li><button type="button" class="tx-row" data-action="open-tx" data-id="${t.id}">
    <span class="tx-icon" aria-hidden="true">${cat.icon}</span>
    <span class="tx-main"><span class="tx-title">${t.title}${t.attachmentIds?.length ? html` ${icon('paperclip', { size: 13, label: '有附件' })}` : ''}</span>
      ${ctx.space?.kind === 'personal' ? '' : html`<span class="tx-meta">${repo.userName(t.payerId)} ${income ? '收款' : '付款'}</span>`}</span>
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
