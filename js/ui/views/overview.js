import { html } from '../../lib/html.js?v=d5eec88c99';
import { addDays, fmtDate, monthOf, fmtDateTime, nowParts } from '../../lib/dates.js?v=d5eec88c99';
import { formatMoney } from '../../lib/money.js?v=d5eec88c99';
import { icon } from '../icons.js?v=d5eec88c99';
import { empty, progress, person, avatar } from '../core.js?v=d5eec88c99';
import { eventRow, taskRow } from './shared.js?v=d5eec88c99';
import { PURPOSES } from '../../data/model.js?v=d5eec88c99';

export const title = '總覽';

function greeting(time) {
  const h = Number(time.slice(0, 2));
  return h < 5 ? ['🌙', '夜深了'] : h < 11 ? ['🌤️', '早安'] : h < 17 ? ['☀️', '午安'] : ['🌙', '晚安'];
}

const WARM_LINES = ['今天也一起好好生活。', '慢慢來，日子是一起過的。', '記得喝水，也記得休息一下。', '一起分擔，生活就輕鬆一點。', '被記得的小事，都是溫暖。', '辛苦了，今天也謝謝彼此。', '把瑣事交給清單，把時間留給彼此。'];
const SOLO_LINES = ['這是只屬於你的小角落。', '照顧好自己，也是一件重要的事。', '慢慢來，一件一件就好。'];
function warmLine(today, personal) {
  const list = personal ? SOLO_LINES : WARM_LINES;
  const n = [...today].reduce((a, c) => a + c.charCodeAt(0), 0);
  return list[n % list.length];
}

function hero(ctx, time) {
  const { repo, space, today, me } = ctx;
  const personal = space.kind === 'personal';
  const [emoji, hello] = greeting(time);
  const members = personal ? [] : repo.listMembers(space.id).map((m) => m.user);
  return html`<section class="hero" aria-labelledby="ov-title">
    <div>
      <h1 class="page-title" id="ov-title" tabindex="-1"><span class="hero-emoji" aria-hidden="true">${emoji}</span>${hello}，${me.name}</h1>
      <p class="hero-line">${warmLine(today, personal)}</p>
      <p class="hero-meta">${fmtDate(today, { year: true })}・目前在 <strong>${space.icon} ${space.name}</strong>${personal ? '（只有你看得到）' : `（${PURPOSES[space.purpose]}）`}</p>
    </div>
    ${members.length ? html`<div class="hero-side"><div class="avatar-stack">${members.slice(0, 6).map((u) => avatar(u, { size: 34 }))}</div><small>${members.length} 位成員一起生活</small></div>` : ''}
  </section>`;
}

export function render(ctx) {
  const { repo, space, today, me } = ctx;
  const gid = space.id;
  const personal = space.kind === 'personal';
  const time = nowParts(repo.now()).time;
  const todayOcc = repo.listOccurrences(gid, today, today);
  const upcoming = repo.listOccurrences(gid, addDays(today, 1), addDays(today, 14), { status: 'active' }).slice(0, 5);
  const open = repo.listTasks(gid, { status: 'open' });
  const overdue = open.filter((t) => t.dueDate && t.dueDate < today);
  const dueToday = open.filter((t) => t.dueDate === today);
  const soon = open.filter((t) => t.dueDate && t.dueDate > today && t.dueDate <= addDays(today, 7));
  const focus = [...overdue, ...dueToday, ...soon].slice(0, 6);
  const review = repo.monthReview(gid, monthOf(today));
  const { suggestions } = repo.balances(gid);
  const seen = new Set();
  const pending = repo.listOccurrences(gid, today, addDays(today, 90), { status: 'active' })
    .filter((o) => repo.occurrenceState(o) === 'upcoming' && o.event.participants.some((p) => p.userId === me.id && p.status === 'pending'))
    .filter((o) => !seen.has(o.event.id) && seen.add(o.event.id)).slice(0, 3);
  const activity = repo.listActivity(gid, { limit: 6 });
  const t = review.total;

  return html`
    ${hero(ctx, time)}
    ${space.archived ? '' : html`<div class="quick-row" role="group" aria-label="快速新增">
      <button type="button" class="quick" data-action="new-event">${icon('calendar')}<span>新增行程</span></button>
      <button type="button" class="quick" data-action="new-tx">${icon('wallet')}<span>記一筆</span></button>
      <button type="button" class="quick" data-action="new-task">${icon('check')}<span>新增待辦</span></button>
      <button type="button" class="quick" data-action="new-shop">${icon('cart')}<span>加入採買</span></button></div>`}
    <div class="cards">
      <section class="card" aria-labelledby="ov-today">
        <div class="card-head"><h2 id="ov-today">今天的行程</h2><a href="#/calendar" class="link">行事曆 ${icon('chevronR', { size: 16 })}</a></div>
        ${todayOcc.length ? html`<ul class="ev-list">${todayOcc.map((o) => eventRow(ctx, o, { onDate: today }))}</ul>` : empty({ icon: '☀️', title: '今天沒有行程', text: '好好休息，或安排點什麼吧。' })}
        <h3 class="sub-head">接下來兩週</h3>
        ${upcoming.length ? html`<ul class="ev-list">${upcoming.map((o) => eventRow(ctx, o, { showDate: true, compact: true }))}</ul>` : html`<p class="muted small">接下來兩週沒有安排。</p>`}
      </section>

      ${pending.length ? html`<section class="card card-accent" aria-labelledby="ov-rsvp">
        <div class="card-head"><h2 id="ov-rsvp">等你回覆</h2></div>
        <ul class="rsvp-quick">${pending.map((o) => html`<li>
          <button type="button" class="link-btn" data-action="open-occ" data-key="${o.key}"><strong>${o.event.title}</strong><span class="muted">${fmtDate(o.date)}${o.event.allDay ? ' 全天' : ` ${o.event.startTime}`}・${repo.userName(o.event.createdBy)} 邀請</span></button>
          <span class="btn-pair"><button type="button" class="btn btn-sm btn-secondary" data-action="rsvp" data-id="${o.event.id}" data-status="accepted">✓ 參加</button><button type="button" class="btn btn-sm btn-ghost" data-action="rsvp" data-id="${o.event.id}" data-status="declined">✕ 不參加</button></span></li>`)}</ul>
      </section>` : ''}

      <section class="card" aria-labelledby="ov-tasks">
        <div class="card-head"><h2 id="ov-tasks">待辦</h2><a href="#/tasks" class="link">全部 ${icon('chevronR', { size: 16 })}</a></div>
        <div class="stat-chips">
          <span class="stat-chip ${overdue.length ? 'danger' : ''}"><strong>${overdue.length}</strong> 逾期</span>
          <span class="stat-chip ${dueToday.length ? 'warn' : ''}"><strong>${dueToday.length}</strong> 今天到期</span>
          <span class="stat-chip"><strong>${soon.length}</strong> 7 天內</span>
        </div>
        ${focus.length ? html`<ul class="task-list">${focus.map((x) => taskRow(ctx, x))}</ul>` : empty({ icon: '🎉', title: open.length ? '近期沒有到期的待辦' : '沒有待辦事項', text: open.length ? `還有 ${open.length} 項沒有期限或在一週後到期。` : '新增一個待辦，分配給成員吧。' })}
      </section>

      <section class="card" aria-labelledby="ov-money">
        <div class="card-head"><h2 id="ov-money">本月收支</h2><a href="#/money" class="link">記帳 ${icon('chevronR', { size: 16 })}</a></div>
        <dl class="tiles">
          <div class="tile"><dt>支出</dt><dd>${formatMoney(review.summary.expense)}</dd></div>
          <div class="tile"><dt>收入</dt><dd>${formatMoney(review.summary.income)}</dd></div>
          <div class="tile"><dt>淨額</dt><dd>${formatMoney(review.summary.net, 'TWD', { sign: true })}</dd></div>
        </dl>
        ${t.level === 'none' ? html`<p class="muted small">${icon('info', { size: 14 })} 這個月還沒有設定預算。<button type="button" class="link-btn inline" data-action="go" data-route="money" data-tab="budget">設定預算</button></p>` : html`
          <div class="budget-line"><span>預算使用 <strong>${Math.round(t.ratio * 100)}%</strong></span><span class="muted">${t.remaining >= 0 ? `剩餘 ${formatMoney(t.remaining)}` : `超出 ${formatMoney(-t.remaining)}`}／${formatMoney(t.limit)}</span></div>
          ${progress(t.ratio, { label: '本月預算使用率', level: t.level })}
          ${t.level !== 'ok' ? html`<p class="soft-note">${t.level === 'over' ? '本月支出已超過預算，可以一起看看哪些分類想調整。' : '本月預算已用了八成以上，接下來可以稍微留意。'}</p>` : ''}`}
      </section>

      ${personal ? '' : html`<section class="card" aria-labelledby="ov-settle">
        <div class="card-head"><h2 id="ov-settle">未結清</h2><button type="button" class="link link-btn" data-action="go" data-route="money" data-tab="settle">結算 ${icon('chevronR', { size: 16 })}</button></div>
        ${suggestions.length ? html`<ul class="settle-mini">${suggestions.slice(0, 4).map((s) => html`<li>${person(repo.getUser(s.fromUserId))}<span class="arrow" aria-label="應付給">→</span>${person(repo.getUser(s.toUserId))}<strong class="num">${formatMoney(s.amount)}</strong></li>`)}</ul>
          <p class="muted small">建議以最少筆數結清，實際付款請在 App 外完成。</p>` : empty({ icon: '🤝', title: '目前都結清了', text: '新增多人分攤的支出後，這裡會顯示誰該付給誰。' })}
      </section>`}

      <section class="card" aria-labelledby="ov-act">
        <div class="card-head"><h2 id="ov-act">最近動態</h2></div>
        ${activity.length ? html`<ul class="activity">${activity.map((a) => html`<li><span>${a.text}</span><time class="muted">${fmtDateTime(a.at)}</time></li>`)}</ul>` : empty({ icon: '📭', title: '還沒有動態' })}
      </section>
    </div>`;
}
