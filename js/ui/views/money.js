import { html } from '../../lib/html.js?v=fbe633cf92';
import { addMonthStr, fmtMonth, fmtDateTime, monthOf } from '../../lib/dates.js?v=fbe633cf92';
import { formatMoney, toInputString } from '../../lib/money.js?v=fbe633cf92';
import { icon } from '../icons.js?v=fbe633cf92';
import { empty, select, progress, person, openDialog, field, confirmDialog, attempt, toast } from '../core.js?v=fbe633cf92';
import { pageHead, monthNav, txRow, groupByDate, dateHeading, filterPop, filterNote } from './shared.js?v=fbe633cf92';

// 一排數字磚：依最長的那個數字決定字級，同一排大小一致，窄螢幕（手機）上也不會被切成兩行
const tiles = (items, cls) => html`<dl class="tiles ${cls}" style="--len:${Math.max(...items.map(([, v]) => [...String(v)].length))}">${items.map(([label, value]) => html`
      <div class="tile"><dt>${label}</dt><dd>${value}</dd></div>`)}</dl>`;

export const title = '記帳';
const TABS = [['list', '帳目'], ['settle', '結算'], ['budget', '預算'], ['review', '回顧']];

function m(ctx) { ctx.ui.month ||= monthOf(ctx.today); return ctx.ui.month; }

export function render(ctx) {
  const { space, ui } = ctx;
  const tab = ui.money.tab;
  const personal = space.kind === 'personal';
  const body = tab === 'settle' ? settleTab(ctx) : tab === 'budget' ? budgetTab(ctx) : tab === 'review' ? reviewTab(ctx) : listTab(ctx);
  return html`${pageHead('記帳', html`${space.icon} ${space.name}`, space.archived ? '' : html`
      <button type="button" class="btn btn-secondary fab-dup" data-action="new-tx" data-type="income">${icon('plus', { size: 18 })} 收入</button>
      <button type="button" class="btn btn-primary fab-dup" data-action="new-tx">${icon('plus', { size: 18 })} 支出</button>`, tab === 'settle' ? '' : monthNav(m(ctx), 'money-month', ctx.today))}
    <div class="tabs" role="tablist" aria-label="記帳功能">${TABS.filter(([k]) => !(personal && k === 'settle')).map(([k, l]) => html`
      <button type="button" role="tab" id="mt-${k}" aria-selected="${tab === k}" aria-controls="money-panel" class="tab ${tab === k ? 'on' : ''}" data-action="money-tab" data-tab="${k}">${l}</button>`)}</div>
    <div id="money-panel" role="tabpanel" aria-labelledby="mt-${tab}">${body}</div>`;
}

// ───────── 帳目 ─────────
function listTab(ctx) {
  const { repo, space, ui } = ctx;
  const month = m(ctx);
  const f = ui.money.filters;
  const gid = space.id;
  const members = repo.listMembers(gid).map((x) => x.user);
  // 有打關鍵字時找所有月份（例如想知道上次修冷氣花了多少）
  const q = String(f.q || '').trim();
  const has = (t) => `${t.title} ${t.note || ''} ${repo.category(t.categoryId).name}`.toLowerCase().includes(q.toLowerCase());
  const txs = q ? repo.listTransactions(gid, f).filter(has) : repo.listTransactions(gid, { month, ...f });
  const all = repo.listTransactions(gid, { month });
  const income = all.filter((t) => t.type === 'income').reduce((a, t) => a + t.amountBase, 0);
  const expense = all.filter((t) => t.type === 'expense').reduce((a, t) => a + t.amountBase, 0);
  const review = repo.monthReview(gid, month);
  const cats = [...repo.listCategories(gid, 'expense'), ...repo.listCategories(gid, 'income')];
  const active = [
    q && `「${q}」（所有月份）`,
    f.type && (f.type === 'income' ? '收入' : '支出'),
    f.categoryId && repo.category(f.categoryId).name,
    f.payerId && `${repo.userName(f.payerId)}付款`,
    f.memberId && `和${repo.userName(f.memberId)}有關`,
  ].filter(Boolean);
  const top = review.summary.byCategory.slice(0, 5);
  return html`
    ${tiles([['支出', formatMoney(expense)], ['收入', formatMoney(income)], ['結餘', formatMoney(income - expense, 'TWD', { sign: true })]], 'tiles-3')}
    <div class="two-col">
      <section class="card" aria-labelledby="tx-h">
        <div class="card-head"><h2 id="tx-h">帳目 <span class="muted">${txs.length} 筆</span></h2>${filterPop('money-filters', active.length, html`
            ${field({ label: '找帳目（所有月份）', name: 'q', type: 'search', value: q, placeholder: '例如：冷氣', wide: true, attrs: 'data-change="money-filter" maxlength="20" autocomplete="off" enterkeyhint="search"' })}
            ${select({ label: '類型', name: 'type', value: f.type, attrs: 'data-change="money-filter"', options: [['', '收入與支出'], ['expense', '只看支出'], ['income', '只看收入']] })}
            ${select({ label: '分類', name: 'categoryId', value: f.categoryId, attrs: 'data-change="money-filter"', options: [['', '全部分類'], ...cats.map((c) => [c.id, `${c.icon} ${c.name}（${c.kind === 'income' ? '收入' : '支出'}）`])] })}
            ${space.kind === 'personal' ? '' : html`
            ${select({ label: '付款人', name: 'payerId', value: f.payerId, attrs: 'data-change="money-filter"', options: [['', '全部'], ...members.map((u) => [u.id, u.name])] })}
            ${select({ label: '相關成員', name: 'memberId', value: f.memberId, attrs: 'data-change="money-filter"', options: [['', '全部'], ...members.map((u) => [u.id, `${u.name}（付款或分攤）`])] })}`}`, 'money-clear')}</div>
        ${filterNote(active, 'money-clear')}
        ${txs.length ? groupByDate(txs).map(([d, list]) => html`<section>${dateHeading(d, ctx.today)}<ul class="tx-list">${list.map((t) => txRow(ctx, t))}</ul></section>`)
          : empty({ icon: '🧾', title: active.length ? '沒有符合的帳目' : `${fmtMonth(month)}還沒有帳目`, text: active.length ? '換個關鍵字，或清除篩選看看。' : '記下第一筆支出或收入吧。' })}
      </section>
      <section class="card" aria-labelledby="cat-h">
        <div class="card-head"><h2 id="cat-h">錢花在哪裡</h2><button type="button" class="link link-btn" data-action="money-tab" data-tab="review">回顧 ${icon('chevronR', { size: 16 })}</button></div>
        ${top.length ? catBars(ctx, top, review.summary.expense) : html`<p class="muted small">這個月還沒有支出。</p>`}
      </section>
    </div>`;
}

function catBars(ctx, list, total) {
  const max = Math.max(...list.map((c) => c.amount));
  return html`<ol class="hbars">${list.map((c, i) => {
    const cat = ctx.repo.category(c.id);
    const pct = total ? Math.round((c.amount / total) * 100) : 0;
    return html`<li><span class="hb-label"><span class="rank">${i + 1}</span>${cat.icon} ${cat.name}</span>
      <span class="hb-track" aria-hidden="true"><span style="width:${((c.amount / max) * 100).toFixed(1)}%"></span></span>
      <span class="hb-val">${formatMoney(c.amount)}<small>${pct}%</small></span></li>`;
  })}</ol>`;
}

// ───────── 分攤結算 ─────────
function settleTab(ctx) {
  const { repo, space } = ctx;
  const gid = space.id;
  const { balances, suggestions } = repo.balances(gid);
  const history = repo.listSettlements(gid);
  const memberSet = new Set(repo.memberIds(gid));
  return html`
    <div class="stack">
      <section class="card" aria-labelledby="sg-h">
        <div class="card-head"><h2 id="sg-h">誰要付誰</h2></div>
        ${suggestions.length ? html`<ul class="settle-list">${suggestions.map((s) => html`<li>
          <span class="settle-who">${person(repo.getUser(s.fromUserId))}<span class="arrow">要付給</span>${person(repo.getUser(s.toUserId))}</span>
          <strong class="num">${formatMoney(s.amount)}</strong>
          ${space.archived ? '' : html`<button type="button" class="btn btn-sm btn-secondary" data-action="settle" data-from="${s.fromUserId}" data-to="${s.toUserId}" data-amount="${s.amount}">標記已結清</button>`}</li>`)}</ul>`
          : empty({ icon: '🤝', title: '大家都結清了', text: '目前沒有未結清的分攤金額。' })}
      </section>
      <section class="card" aria-labelledby="bl-h">
        <div class="card-head"><h2 id="bl-h">每個人的狀況</h2></div>
        <ul class="bal-list">${balances.map((b) => html`<li>
          <span class="bal-who">${person(repo.getUser(b.userId), memberSet.has(b.userId) ? '' : '（已離開）')}
            <small class="muted"><span>已付 ${formatMoney(b.paid)}</span><span>應分攤 ${formatMoney(b.share)}</span>${b.settledSent ? html`<span>已還 ${formatMoney(b.settledSent)}</span>` : ''}${b.settledReceived ? html`<span>已收回 ${formatMoney(b.settledReceived)}</span>` : ''}</small></span>
          <span class="bal ${b.net > 0 ? 'pos' : b.net < 0 ? 'neg' : ''}">${b.net > 0 ? `應收 ${formatMoney(b.net)}` : b.net < 0 ? `應付 ${formatMoney(-b.net)}` : '✓ 已結清'}</span></li>`)}</ul>
      </section>
    </div>
    ${history.length ? html`<section class="card" aria-labelledby="hs-h">
      <div class="card-head"><h2 id="hs-h">結清紀錄</h2></div>
      <ul class="history">${history.map((s) => html`<li class="${s.status === 'cancelled' ? 'cancelled' : ''}">
        <span>${repo.userName(s.fromUserId)} → ${repo.userName(s.toUserId)} <strong>${formatMoney(s.amount)}</strong>${s.note ? html` <span class="muted">「${s.note}」</span>` : ''}
          <br><small class="muted">${fmtDateTime(s.createdAt)} 由 ${repo.userName(s.createdBy)} 標記${s.status === 'cancelled' ? `・${fmtDateTime(s.cancelledAt)} 由 ${repo.userName(s.cancelledBy)} 取消` : ''}</small></span>
        ${s.status === 'cancelled' ? html`<span class="tag">已取消</span>` : space.archived ? '' : html`<button type="button" class="btn btn-ghost btn-sm" data-action="cancel-settle" data-id="${s.id}">取消結清</button>`}</li>`)}</ul>
    </section>` : ''}`;
}

function openSettle(ctx, { from, to, amount }) {
  const { repo, space } = ctx;
  openDialog({
    title: '標記已結清', size: 'modal-sm', submitLabel: '確認標記',
    body: html`<p class="settle-who big">${person(repo.getUser(from))}<span class="arrow">付給</span>${person(repo.getUser(to))}</p>
      <div class="form-grid">${field({ label: '金額（新台幣）', name: 'amount', value: toInputString(amount), required: true, prefix: '$', attrs: 'inputmode="numeric"', hint: `建議金額 ${formatMoney(amount)}；可只結清部分` })}
      ${field({ label: '備註（選填）', name: 'note', placeholder: '例如：已用 LINE Pay 轉帳', attrs: 'maxlength="100"' })}</div>
      <p class="notice small">${icon('info', { size: 14 })} 只是記錄，不會真的轉帳。之後可以取消。</p>`,
    onSubmit: (fd) => {
      repo.createSettlement(space.id, { fromUserId: from, toUserId: to, amount: fd.get('amount'), note: fd.get('note') });
      toast('已記錄結清，並通知相關的人');
      return true;
    },
  });
}

// ───────── 預算 ─────────
function budgetTab(ctx) {
  const { repo, space } = ctx;
  const month = m(ctx);
  const r = repo.monthReview(space.id, month);
  const admin = repo.isAdmin(space.id) && !space.archived;
  const prevBudget = repo.getBudget(space.id, addMonthStr(month, -1));
  if (!r.budget) {
    return html`<div class="card">${empty({
      icon: '🎯', title: `${fmtMonth(month)}還沒有設定預算`,
      text: admin ? '設定後就能看到這個月花了多少、還剩多少。' : '只有管理員可以設定，可以請管理員幫忙。',
      action: admin ? html`<div class="btn-pair center"><button type="button" class="btn btn-primary" data-action="edit-budget">設定預算</button>
        ${prevBudget ? html`<button type="button" class="btn btn-secondary" data-action="copy-budget">沿用上個月（${formatMoney(prevBudget.total)}）</button>` : ''}</div>` : '',
    })}</div>`;
  }
  const t = r.total;
  const catSpent = new Map(r.summary.byCategory.map((c) => [c.id, c.amount]));
  const budgeted = new Set(Object.keys(r.budget.categories));
  const unbudgeted = r.summary.byCategory.filter((c) => !budgeted.has(c.id));
  return html`
    <section class="card budget-main" aria-labelledby="bt-h">
      <div class="card-head"><h2 id="bt-h">這個月的預算</h2>${admin ? html`<button type="button" class="btn btn-secondary btn-sm" data-action="edit-budget">${icon('edit', { size: 16 })} 調整</button>` : ''}</div>
      <p class="budget-big"><strong>${formatMoney(t.spent)}</strong> <span class="muted">／ ${formatMoney(t.limit)}</span></p>
      ${progress(t.ratio, { label: '總預算使用率', level: t.level })}
      <p class="budget-text"><span>${t.remaining >= 0 ? html`還剩 <strong>${formatMoney(t.remaining)}</strong>` : html`<strong class="danger-text">超出 ${formatMoney(-t.remaining)}</strong>`}</span><span class="muted">已用 ${Math.round(t.ratio * 100)}%</span></p>
      ${t.level === 'near' ? html`<p class="soft-note">已經用了八成以上，月底前可以稍微留意大額支出。</p>` : ''}
    </section>
    <section class="card" aria-labelledby="bc-h">
      <div class="card-head"><h2 id="bc-h">分類預算</h2></div>
      ${Object.keys(r.budget.categories).length ? html`<ul class="budget-cats">${r.categoryBudgets.map((b) => {
        const cat = repo.category(b.categoryId);
        return html`<li><div class="bc-top"><span>${cat.icon} ${cat.name}</span><span>${formatMoney(b.spent)} <span class="muted">／ ${formatMoney(b.limit)}</span></span></div>
          ${progress(b.ratio, { label: `${cat.name} 預算使用率`, level: b.level })}
          <p class="muted small">${b.remaining >= 0 ? `還剩 ${formatMoney(b.remaining)}` : html`<strong class="danger-text">超出 ${formatMoney(-b.remaining)}</strong>`}</p></li>`;
      })}</ul>` : html`<p class="muted small">沒有設定分類預算，只追蹤總預算。</p>`}
      ${unbudgeted.length ? html`<h3 class="sub-head">沒有設定預算的分類</h3><ul class="plain-list">${unbudgeted.map((c) => html`<li><span>${repo.category(c.id).icon} ${repo.category(c.id).name}</span><span>${formatMoney(catSpent.get(c.id))}</span></li>`)}</ul>` : ''}
      ${admin ? '' : html`<p class="meta-line">只有管理員可以調整預算</p>`}
    </section>`;
}

function openBudget(ctx) {
  const { repo, space } = ctx;
  const month = m(ctx);
  const b = repo.getBudget(space.id, month) || { total: 0, categories: {} };
  const cats = repo.listCategories(space.id, 'expense');
  openDialog({
    title: `設定 ${fmtMonth(month)} 預算`, 
    body: html`<div class="form-grid">${field({ label: '每月總預算', name: 'total', value: b.total ? toInputString(b.total) : '', required: true, prefix: '$', attrs: 'inputmode="numeric"', wide: true, hint: '填 0 可移除這個月的預算' })}
      <fieldset class="field field-wide"><legend>分類預算（選填）</legend><div class="cat-budget-grid">${cats.map((c) => field({ label: `${c.icon} ${c.name}`, name: `cat_${c.id}`, value: b.categories[c.id] ? toInputString(b.categories[c.id]) : '', prefix: '$', attrs: 'inputmode="numeric"' }))}</div>
      <p class="split-summary" data-live="bsum" aria-live="polite"></p></fieldset></div>`,
    onInput: (e, api) => {
      let sum = 0;
      for (const c of cats) sum += Number(String(api.form.elements[`cat_${c.id}`].value).replace(/,/g, '')) || 0;
      const total = Number(String(api.form.elements.total.value).replace(/,/g, '')) || 0;
      const el = api.el.querySelector('[data-live="bsum"]');
      el.textContent = sum ? `分類合計 ${formatMoney(sum)}${total ? (sum > total ? `，超過總預算 ${formatMoney(sum - total)}` : `，未分配 ${formatMoney(total - sum)}`) : ''}` : '';
      el.className = `split-summary ${sum > total && total ? 'warn' : ''}`;
    },
    onSubmit: (fd) => {
      const categories = Object.fromEntries(cats.map((c) => [c.id, fd.get(`cat_${c.id}`)]));
      repo.setBudget(space.id, month, { total: fd.get('total'), categories });
      toast('已儲存預算，並通知成員');
      return true;
    },
  });
}

// ───────── 月度回顧 ─────────
function reviewTab(ctx) {
  const { repo, space } = ctx;
  const month = m(ctx);
  const r = repo.monthReview(space.id, month);
  const s = r.summary;
  if (!s.count) {
    return html`<div class="card">${empty({ icon: '📊', title: `${fmtMonth(month)}沒有帳目`, text: '有記帳之後，這裡會整理錢花在哪裡、每個人付了多少。' })}</div>`;
  }
  const top = s.byCategory[0];
  const diff = r.prev.expense ? s.expense - r.prev.expense : null;
  const notes = [
    top && s.expense ? html`最多的是<strong>「${repo.category(top.id).name}」</strong>，佔 ${Math.round((top.amount / s.expense) * 100)}%` : '',
    diff ? html`比上個月${diff > 0 ? '多' : '少'}花 <strong>${formatMoney(Math.abs(diff))}</strong>` : '',
  ].filter(Boolean);
  const budgetLine = r.total.level === 'none' ? html`<p class="muted small">這個月沒有設定預算。</p>`
    : html`${progress(r.total.ratio, { label: '預算使用率', level: r.total.level })}<p class="budget-text"><span>${formatMoney(r.total.spent)} <span class="muted">／ ${formatMoney(r.total.limit)}</span></span><span class="muted">已用 ${Math.round(r.total.ratio * 100)}%</span></p>`;
  const personal = space.kind === 'personal';
  return html`
    ${tiles([['支出', formatMoney(s.expense)], ['收入', formatMoney(s.income)], ['結餘', formatMoney(s.net, 'TWD', { sign: true })]], 'tiles-3')}
    <div class="two-col">
      <section class="card" aria-labelledby="rk-h"><div class="card-head"><h2 id="rk-h">錢花在哪裡</h2></div>
        ${notes.length ? html`<p class="review-notes">${notes.map((x) => html`<span>${x}</span>`)}</p>` : ''}
        ${s.byCategory.length ? catBars(ctx, s.byCategory, s.expense) : html`<p class="muted small">這個月沒有支出。</p>`}</section>
      ${personal ? html`<section class="card"><div class="card-head"><h2>預算</h2></div>${budgetLine}</section>` : html`
      <section class="card" aria-labelledby="mb-h"><div class="card-head"><h2 id="mb-h">每個人付了多少</h2><button type="button" class="link link-btn" data-action="money-tab" data-tab="settle">結算 ${icon('chevronR', { size: 16 })}</button></div>
        <div class="table-wrap"><table class="data-table"><caption class="sr-only">本月各成員實際付款與應分攤金額</caption>
          <thead><tr><th scope="col">成員</th><th scope="col" class="num">付了</th><th scope="col" class="num">該分攤</th></tr></thead>
          <tbody>${r.members.map((x) => html`<tr><th scope="row">${person(repo.getUser(x.userId))}</th><td class="num">${formatMoney(x.paid)}</td><td class="num">${formatMoney(x.share)}</td></tr>`)}</tbody></table></div>
        ${r.unsettled ? html`<p class="muted small unsettled">到現在還沒結清：<strong>${formatMoney(r.unsettled)}</strong></p>` : ''}
        <h3 class="sub-head">預算</h3>
        ${budgetLine}
      </section>`}
    </div>`;
}

export const actions = {
  'money-tab': (el, ctx) => { ctx.ui.money.tab = el.dataset.tab; ctx.refresh(); document.getElementById(`mt-${el.dataset.tab}`)?.focus(); },
  'money-month': (el, ctx) => { const d = Number(el.dataset.d); ctx.ui.month = d ? addMonthStr(m(ctx), d) : monthOf(ctx.today); ctx.refresh(); },
  'money-clear': (el, ctx) => { ctx.ui.money.filters = { q: '', type: '', categoryId: '', payerId: '', memberId: '' }; ctx.refresh(); },
  settle: (el, ctx) => openSettle(ctx, { from: el.dataset.from, to: el.dataset.to, amount: Number(el.dataset.amount) }),
  'cancel-settle': async (el, ctx) => {
    const ok = await confirmDialog({ title: '取消這筆結清紀錄？', message: '取消後，這筆金額會重新算回未結清。紀錄會保留並標示為「已取消」。', confirmLabel: '取消結清', cancelLabel: '返回' });
    if (ok) attempt(() => ctx.repo.cancelSettlement(el.dataset.id), '已取消結清紀錄');
  },
  'edit-budget': (el, ctx) => openBudget(ctx),
  'copy-budget': (el, ctx) => attempt(() => ctx.repo.copyBudget(ctx.space.id, addMonthStr(m(ctx), -1), m(ctx)), '已沿用上個月的預算'),
};
export const changes = {
  'money-filter': (el, ctx) => { ctx.ui.money.filters[el.name] = el.value; ctx.refresh(); },
};
