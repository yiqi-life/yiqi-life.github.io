import { html } from '../../lib/html.js?v=fbe633cf92';
import {
  addDays, addMonthStr, diffDays, fmtDate, fmtMonth, monthEnd, monthOf, monthStart, startOfWeek, WEEKDAYS, parseDate, fmtShort, weekday,
} from '../../lib/dates.js?v=fbe633cf92';
import { icon } from '../icons.js?v=fbe633cf92';
import { empty, select } from '../core.js?v=fbe633cf92';
import { pageHead, eventRow, groupByDate, dateHeading, filterPop, filterNote, collapseRepeats } from './shared.js?v=fbe633cf92';
import { openEventForm } from '../forms.js?v=fbe633cf92';

export const title = '行事曆';

function cal(ctx) {
  const c = ctx.ui.cal;
  c.cursor ||= ctx.today;
  c.selected ||= ctx.today;
  return c;
}

function spread(occs, from, to) {
  const m = new Map();
  for (const o of occs) {
    for (let d = o.date < from ? from : o.date; d <= o.endDate && d <= to; d = addDays(d, 1)) {
      if (!m.has(d)) m.set(d, []);
      m.get(d).push(o);
    }
  }
  return m;
}

export function render(ctx) {
  const { repo, space, today, prefs } = ctx;
  const c = cal(ctx);
  const gid = space.id;
  const ws = prefs.weekStart;
  const f = c.filters;
  const members = repo.listMembers(gid).map((m) => m.user);
  const cats = repo.listCategories(gid, 'event');
  const statusOn = c.view !== 'list' && f.status !== 'all'; // 列表檢視另外有「已取消」分頁，不看這個條件
  const active = [
    f.categoryId && repo.category(f.categoryId).name,
    f.memberId && repo.userName(f.memberId),
    statusOn && (f.status === 'active' ? '未取消' : '已取消'),
  ].filter(Boolean);

  const weekStart = startOfWeek(c.cursor, ws);
  const titleText = c.view === 'week' ? `${fmtShort(weekStart)} – ${fmtShort(addDays(weekStart, 6))}` : fmtMonth(monthOf(c.cursor));
  // 已經看得到今天時，就不用再放「今天」按鈕
  const onToday = c.view === 'week' ? weekStart === startOfWeek(today, ws) : monthOf(c.cursor) === monthOf(today) && c.selected === today;

  const views = html`<div class="segmented" role="group" aria-label="檢視方式">${[['month', '月'], ['week', '週'], ['list', '列表']].map(([v, l]) => html`
      <button type="button" class="seg ${c.view === v ? 'on' : ''}" aria-pressed="${c.view === v}" data-action="cal-view" data-v="${v}">${l}</button>`)}</div>`;
  const toolbar = html`<div class="cal-toolbar">
    ${c.view !== 'list' ? html`<div class="month-nav">
      <button type="button" class="icon-btn" data-action="cal-nav" data-d="-1" aria-label="${c.view === 'week' ? '上一週' : '上個月'}">${icon('chevronL')}</button>
      <span class="month-label" aria-live="polite">${titleText}</span>
      <button type="button" class="icon-btn" data-action="cal-nav" data-d="1" aria-label="${c.view === 'week' ? '下一週' : '下個月'}">${icon('chevronR')}</button>
      ${onToday ? '' : html`<button type="button" class="btn btn-ghost btn-sm" data-action="cal-today">今天</button>`}</div>` : html`
      <div class="segmented" role="group" aria-label="列表範圍">${[['upcoming', '接下來'], ['today', '今天'], ['past', '過去'], ['cancelled', '已取消']].map(([v, l]) => html`
        <button type="button" class="seg ${c.listMode === v ? 'on' : ''}" aria-pressed="${c.listMode === v}" data-action="cal-list" data-v="${v}">${l}</button>`)}</div>`}
    ${filterPop('cal-filters', active.length, html`
        ${select({ label: '分類', name: 'categoryId', value: f.categoryId, attrs: 'data-change="cal-filter"', options: [['', '全部分類'], ...cats.map((x) => [x.id, `${x.icon} ${x.name}`])] })}
        ${space.kind === 'personal' ? '' : select({ label: '成員', name: 'memberId', value: f.memberId, attrs: 'data-change="cal-filter"', options: [['', '全部成員'], ...members.map((u) => [u.id, `${u.name}（建立或參與）`])] })}
        ${c.view === 'list' ? '' : select({ label: '狀態', name: 'status', value: f.status, attrs: 'data-change="cal-filter"', options: [['all', '全部（含已取消）'], ['active', '只看未取消'], ['cancelled', '只看已取消']] })}`, 'cal-clear')}
  </div>${filterNote(active, 'cal-clear')}`;

  let body;
  if (c.view === 'month') body = monthView(ctx, c, ws);
  else if (c.view === 'week') body = weekView(ctx, c, ws);
  else body = listView(ctx, c);

  return html`${pageHead('行事曆', html`${space.icon} ${space.name}`, space.archived ? '' : html`<button type="button" class="btn btn-primary fab-dup" data-action="new-event" data-date="${c.view === 'month' ? c.selected : ''}">${icon('plus', { size: 18 })} 新增行程</button>`, views)}
    ${toolbar}${body}`;
}

function monthView(ctx, c, ws) {
  const { repo, space, today } = ctx;
  const ym = monthOf(c.cursor);
  const start = startOfWeek(monthStart(ym), ws);
  const weeks = Math.ceil((diffDays(start, monthEnd(ym)) + 1) / 7); // 只畫這個月用得到的週數（4 到 6 週）
  const end = addDays(start, weeks * 7 - 1);
  const occs = repo.listOccurrences(space.id, start, end, c.filters);
  const byDay = spread(occs, start, end);
  const heads = Array.from({ length: 7 }, (_, i) => WEEKDAYS[(i + ws) % 7]);
  const days = Array.from({ length: weeks * 7 }, (_, i) => addDays(start, i));
  const sel = byDay.get(c.selected) || [];
  return html`<div class="month-wrap">
    <div class="month-grid" role="grid" aria-label="${fmtMonth(ym)}">
      <div class="mg-row mg-head" role="row">${heads.map((h) => html`<span role="columnheader" class="mg-wd" aria-label="週${h}">${h}</span>`)}</div>
      ${Array.from({ length: weeks }, (_, r) => html`<div class="mg-row" role="row">${days.slice(r * 7, r * 7 + 7).map((d) => {
        const list = byDay.get(d) || [];
        const out = monthOf(d) !== ym;
        const active = list.filter((o) => !o.cancelled).length;
        return html`<div role="gridcell" class="mg-cell"><button type="button" class="day ${out ? 'out' : ''} ${d === today ? 'today' : ''} ${d === c.selected ? 'sel' : ''}"
          data-action="cal-select" data-date="${d}" aria-pressed="${d === c.selected}" aria-label="${fmtDate(d)}${d === today ? '（今天）' : ''}，${list.length ? `${list.length} 個行程${active !== list.length ? `（${list.length - active} 個已取消）` : ''}` : '沒有行程'}">
          <span class="day-num">${parseDate(d).d}</span>
          <span class="day-chips" aria-hidden="true">${list.slice(0, 3).map((o) => html`<span class="chip ${o.cancelled ? 'cancelled' : ''}">${repo.category(o.event.categoryId).icon}<span class="chip-t">${o.event.title}</span></span>`)}
          ${list.length > 3 ? html`<span class="chip more">+${list.length - 3}</span>` : ''}</span>
          ${active ? html`<span class="day-dots" aria-hidden="true">${Array.from({ length: Math.min(active, 3) }, () => html`<i></i>`)}</span>` : ''}
        </button></div>`;
      })}</div>`)}
    </div>
    <section class="day-panel card" aria-labelledby="dp-h">
      <div class="card-head"><h2 id="dp-h">${fmtDate(c.selected)}${c.selected === today ? '・今天' : ''}</h2>
        ${space.archived ? '' : html`<button type="button" class="btn btn-sm btn-secondary fab-dup" data-action="new-event" data-date="${c.selected}" aria-label="在 ${fmtDate(c.selected)} 新增行程">${icon('plus', { size: 16 })} 新增</button>`}</div>
      ${sel.length ? html`<ul class="ev-list">${sel.map((o) => eventRow(ctx, o, { onDate: c.selected }))}</ul>` : html`<p class="muted small">這天沒有行程。</p>`}
    </section></div>`;
}

function weekView(ctx, c, ws) {
  const { repo, space, today } = ctx;
  const start = startOfWeek(c.cursor, ws);
  const end = addDays(start, 6);
  const byDay = spread(repo.listOccurrences(space.id, start, end, c.filters), start, end);
  return html`<div class="week-grid">${Array.from({ length: 7 }, (_, i) => {
    const d = addDays(start, i);
    const list = byDay.get(d) || [];
    return html`<section class="week-col ${d === today ? 'today' : ''} ${d < today ? 'gone' : ''}" aria-label="${fmtDate(d)}${list.length ? '' : '，沒有行程'}">
      <h3 class="week-head"><strong>${fmtShort(d)}</strong><span>週${WEEKDAYS[weekday(d)]}</span>${d === today ? html`<span class="tag tag-accent">今天</span>` : ''}</h3>
      ${space.archived ? '' : html`<button type="button" class="icon-btn add-day" data-action="new-event" data-date="${d}" aria-label="在 ${fmtDate(d)} 新增行程">${icon('plus', { size: 18 })}</button>`}
      ${list.length ? html`<ul class="ev-list">${list.map((o) => eventRow(ctx, o, { onDate: d, compact: true }))}</ul>` : ''}
    </section>`;
  })}</div>`;
}

function listView(ctx, c) {
  const { repo, space, today } = ctx;
  const filters = { ...c.filters };
  let list;
  if (c.listMode === 'today') list = repo.listOccurrences(space.id, today, today, filters);
  else if (c.listMode === 'upcoming') list = repo.listOccurrences(space.id, today, addDays(today, 90), { ...filters, status: 'active' }).filter((o) => repo.occurrenceState(o) === 'upcoming');
  else if (c.listMode === 'past') list = repo.listOccurrences(space.id, addDays(today, -90), today, { ...filters, status: 'active' }).filter((o) => repo.occurrenceState(o) === 'past').reverse();
  else list = repo.listOccurrences(space.id, addDays(today, -90), addDays(today, 365), { ...filters, status: 'cancelled' });
  if (c.listMode === 'upcoming' || c.listMode === 'past') list = collapseRepeats(list);
  if (!list.length) {
    const msg = { upcoming: ['未來 90 天沒有行程', '新增一個行程，讓大家知道接下來要做什麼。'], today: ['今天沒有行程', ''], past: ['過去 90 天沒有已結束的行程', ''], cancelled: ['沒有已取消的行程', ''] }[c.listMode];
    return empty({ icon: '🗓️', title: msg[0], text: msg[1] });
  }
  return html`<div class="card list-card">${groupByDate(list).map(([d, os]) => html`<section>${dateHeading(d, today)}<ul class="ev-list">${os.map((o) => eventRow(ctx, o, { repeat: true }))}</ul></section>`)}</div>`;
}

export const actions = {
  'cal-view': (el, ctx) => { cal(ctx).view = el.dataset.v; ctx.refresh(); },
  'cal-list': (el, ctx) => { cal(ctx).listMode = el.dataset.v; ctx.refresh(); },
  'cal-nav': (el, ctx) => {
    const c = cal(ctx); const d = Number(el.dataset.d);
    if (c.view === 'week') c.cursor = addDays(c.cursor, 7 * d);
    else {
      const ym = addMonthStr(monthOf(c.cursor), d);
      c.selected = ym === monthOf(ctx.today) ? ctx.today : monthStart(ym); // 翻回本月時停在今天
      c.cursor = c.selected;
    }
    ctx.refresh();
  },
  'cal-today': (el, ctx) => { const c = cal(ctx); c.cursor = ctx.today; c.selected = ctx.today; ctx.refresh(); },
  'cal-select': (el, ctx) => {
    const c = cal(ctx); c.selected = el.dataset.date;
    if (monthOf(c.selected) !== monthOf(c.cursor)) c.cursor = c.selected;
    ctx.refresh();
    requestAnimationFrame(() => {
      document.querySelector(`[data-action="cal-select"][data-date="${c.selected}"]`)?.focus();
      if (window.matchMedia('(max-width: 899px)').matches) document.querySelector('.day-panel')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  },
  'cal-clear': (el, ctx) => { cal(ctx).filters = { categoryId: '', memberId: '', status: 'all' }; ctx.refresh(); },
};
export const changes = {
  'cal-filter': (el, ctx) => { cal(ctx).filters[el.name] = el.value; ctx.refresh(); },
};
export { openEventForm };
