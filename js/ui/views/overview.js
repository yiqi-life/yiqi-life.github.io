import { html } from '../../lib/html.js?v=fbe633cf92';
import { addDays, fmtDate, monthOf, nowParts } from '../../lib/dates.js?v=fbe633cf92';
import { formatMoney } from '../../lib/money.js?v=fbe633cf92';
import { icon } from '../icons.js?v=fbe633cf92';
import { progress } from '../core.js?v=fbe633cf92';
import { riskyPlace } from '../../lib/env.js?v=fbe633cf92';
import { KEEP_LABEL, KEEP_WHY, collapseRepeats, eventRow, taskRow } from './shared.js?v=fbe633cf92';

export const title = '總覽';

function greeting(time) {
  const h = Number(time.slice(0, 2));
  return h < 5 ? ['🌙', '夜深了'] : h < 11 ? ['🌤️', '早安'] : h < 17 ? ['☀️', '午安'] : ['🌙', '晚安'];
}

// 總覽只放「今天要知道的事」：等你回覆、今天的行程、要做的待辦、這個月花了多少。其餘點進各頁看
function hero(ctx, time) {
  const { today, me } = ctx;
  const [emoji, hello] = greeting(time);
  return html`<section class="hero hero-slim" aria-labelledby="ov-title">
    <h1 class="page-title" id="ov-title" tabindex="-1"><span class="hero-emoji" aria-hidden="true">${emoji}</span>${hello}，${me.name}</h1>
    <p class="hero-meta">${fmtDate(today)}</p>
  </section>`;
}

// 免密碼帳號可能留不住時（iPhone 的瀏覽器分頁、LINE 裡面）才出現；按「先不用」後 30 天內不再提
const KEEP_KEY = 'yiqi-keep-later';
export function keepLater() { try { localStorage.setItem(KEEP_KEY, String(Date.now())); } catch { /* 不能存就下次再提 */ } }
function keepTip(ctx) {
  const place = ctx.cloud ? riskyPlace() : '';
  if (!place) return '';
  try { if (Date.now() - Number(localStorage.getItem(KEEP_KEY)) < 30 * 86400000) return ''; } catch { /* 讀不到就照常顯示 */ }
  return html`<section class="card keep-tip" aria-labelledby="ov-keep">
    <h2 id="ov-keep">建議${KEEP_LABEL[place]}</h2>
    <p class="small">${KEEP_WHY[place]}。</p>
    <div class="btn-pair"><button type="button" class="btn btn-primary btn-sm" data-action="keep-account">看怎麼做</button><button type="button" class="btn btn-ghost btn-sm" data-action="keep-later">先不用</button></div>
  </section>`;
}

// 結算：只顯示和「我」有關的那幾筆（沒有就整塊不顯示）
function mySettle(ctx, mine) {
  const { repo, me } = ctx;
  return html`<ul class="settle-me">${mine.map((x) => html`<li><span>${x.fromUserId === me.id
    ? html`你要付給 <strong>${repo.userName(x.toUserId)}</strong>`
    : html`<strong>${repo.userName(x.fromUserId)}</strong> 要付給你`}</span><strong class="num">${formatMoney(x.amount)}</strong></li>`)}</ul>`;
}

export function render(ctx) {
  const { repo, space, today, me } = ctx;
  const gid = space.id;
  const personal = space.kind === 'personal';
  const time = nowParts(repo.now()).time;
  const todayOcc = repo.listOccurrences(gid, today, today);
  const upcoming = collapseRepeats(repo.listOccurrences(gid, addDays(today, 1), addDays(today, 14), { status: 'active' })).slice(0, 3);
  const open = repo.listTasks(gid, { status: 'open' });
  const overdue = open.filter((t) => t.dueDate && t.dueDate < today);
  const dueToday = open.filter((t) => t.dueDate === today);
  const soon = open.filter((t) => t.dueDate && t.dueDate > today && t.dueDate <= addDays(today, 7));
  const focus = [...overdue, ...dueToday, ...soon].slice(0, 3);
  const review = repo.monthReview(gid, monthOf(today));
  const { suggestions } = repo.balances(gid);
  const mySettlements = suggestions.filter((x) => x.fromUserId === me.id || x.toUserId === me.id);
  const seen = new Set();
  const pending = repo.listOccurrences(gid, today, addDays(today, 90), { status: 'active' })
    .filter((o) => repo.occurrenceState(o) === 'upcoming' && o.event.participants.some((p) => p.userId === me.id && p.status === 'pending'))
    .filter((o) => !seen.has(o.event.id) && seen.add(o.event.id)).slice(0, 3);
  const t = review.total;

  return html`
    ${hero(ctx, time)}
    ${keepTip(ctx)}
    <div class="cards ${pending.length ? 'cards-4' : ''}">
      ${pending.length ? html`<section class="card card-accent" aria-labelledby="ov-rsvp">
        <div class="card-head"><h2 id="ov-rsvp">等你回覆</h2></div>
        <ul class="rsvp-quick">${pending.map((o) => html`<li>
          <button type="button" class="link-btn" data-action="open-occ" data-key="${o.key}"><strong>${o.event.title}</strong><span class="muted">${fmtDate(o.date)}${o.event.allDay ? ' 全天' : ` ${o.event.startTime}`}</span></button>
          <span class="btn-pair"><button type="button" class="btn btn-sm btn-secondary" data-action="rsvp" data-id="${o.event.id}" data-status="accepted">✓ 參加</button><button type="button" class="btn btn-sm btn-ghost" data-action="rsvp" data-id="${o.event.id}" data-status="declined">✕ 不參加</button></span></li>`)}</ul>
      </section>` : ''}

      <section class="card" aria-labelledby="ov-today">
        <div class="card-head"><h2 id="ov-today">今天</h2><a href="#/calendar" class="link">行事曆 ${icon('chevronR', { size: 16 })}</a></div>
        ${todayOcc.length ? html`<ul class="ev-list">${todayOcc.map((o) => eventRow(ctx, o, { onDate: today }))}</ul>` : html`<p class="muted small">今天沒有行程。</p>`}
        ${upcoming.length ? html`<h3 class="sub-head">接下來</h3><ul class="ev-list">${upcoming.map((o) => eventRow(ctx, o, { showDate: true, compact: true }))}</ul>` : ''}
      </section>

      <section class="card" aria-labelledby="ov-tasks">
        <div class="card-head"><h2 id="ov-tasks">待辦</h2><a href="#/tasks" class="link">全部 ${icon('chevronR', { size: 16 })}</a></div>
        ${focus.length ? html`<ul class="task-list">${focus.map((x) => taskRow(ctx, x))}</ul>` : html`<p class="muted small">${open.length ? '一週內沒有要到期的待辦 🎉' : '沒有待辦事項 🎉'}</p>`}
      </section>

      <section class="card" aria-labelledby="ov-money">
        <div class="card-head"><h2 id="ov-money">這個月花了</h2><a href="#/money" class="link">記帳 ${icon('chevronR', { size: 16 })}</a></div>
        <p class="big-num">${formatMoney(review.summary.expense)}</p>
        ${t.level === 'none' ? '' : html`
          ${progress(t.ratio, { label: '本月預算使用率', level: t.level })}
          <p class="muted small budget-mini">${t.remaining >= 0 ? `預算還剩 ${formatMoney(t.remaining)}` : html`<strong class="danger-text">超出預算 ${formatMoney(-t.remaining)}</strong>`}</p>`}
        ${personal || !mySettlements.length ? '' : html`<div class="settle-box"><div class="card-head"><h3 class="sub-head">誰要付誰</h3><button type="button" class="link link-btn" data-action="go" data-route="money" data-tab="settle">結算 ${icon('chevronR', { size: 16 })}</button></div>${mySettle(ctx, mySettlements)}</div>`}
      </section>
    </div>`;
}
