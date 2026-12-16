import { html, raw } from '../../lib/html.js?v=fbe633cf92';
import { addMonthStr, fmtMonth, fmtDateTime, monthOf } from '../../lib/dates.js?v=fbe633cf92';
import { formatMoney, toInputString } from '../../lib/money.js?v=fbe633cf92';
import { icon } from '../icons.js?v=fbe633cf92';
import { empty, select, progress, person, avatar, openDialog, field, confirmDialog, attempt, toast, textarea } from '../core.js?v=fbe633cf92';
import { pageHead, monthNav, txRow, groupByDate, dateHeading } from './shared.js?v=fbe633cf92';

// 小卡片上的金額：依字數自動縮小字級，窄螢幕（手機）上也不會被切成兩行
const tileValue = (text) => html`<dd style="--len:${[...String(text)].length}">${text}</dd>`;

export const title = '記帳';
const TABS = [['list', '帳目'], ['settle', '分攤結算'], ['budget', '預算'], ['review', '月度回顧']];

function m(ctx) { ctx.ui.month ||= monthOf(ctx.today); return ctx.ui.month; }

export function render(ctx) {
  const { space, ui } = ctx;
  const tab = ui.money.tab;
  const personal = space.kind === 'personal';
  const body = tab === 'settle' ? settleTab(ctx) : tab === 'budget' ? budgetTab(ctx) : tab === 'review' ? reviewTab(ctx) : listTab(ctx);
  return html`${pageHead('記帳', html`${space.icon} ${space.name}`, space.archived ? '' : html`
      <button type="button" class="btn btn-secondary" data-action="new-tx" data-type="income">${icon('plus', { size: 18 })} 收入</button>
      <button type="button" class="btn btn-primary" data-action="new-tx">${icon('plus', { size: 18 })} 支出</button>`)}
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
  const txs = repo.listTransactions(gid, { month, ...f });
  const all = repo.listTransactions(gid, { month });
  const income = all.filter((t) => t.type === 'income').reduce((a, t) => a + t.amountBase, 0);
  const expense = all.filter((t) => t.type === 'expense').reduce((a, t) => a + t.amountBase, 0);
  const review = repo.monthReview(gid, month);
  const cats = [...repo.listCategories(gid, 'expense'), ...repo.listCategories(gid, 'income')];
  const active = Object.values(f).filter(Boolean).length;
  const top = review.summary.byCategory.slice(0, 5);
  return html`
    <div class="bar-row">${monthNav(month, 'money-month')}</div>
    <dl class="tiles tiles-3">
      <div class="tile"><dt>本月支出</dt>${tileValue(formatMoney(expense))}</div>
      <div class="tile"><dt>本月收入</dt>${tileValue(formatMoney(income))}</div>
      <div class="tile"><dt>淨額</dt>${tileValue(formatMoney(income - expense, 'TWD', { sign: true }))}</div>
    </dl>
    <div class="two-col">
      <section class="card" aria-labelledby="tx-h">
        <div class="card-head"><h2 id="tx-h">帳目明細 <span class="muted">${txs.length} 筆</span></h2></div>
        <details class="filters" ${active ? raw('open') : ''}><summary>${icon('filter', { size: 16 })} 篩選${active ? `（${active}）` : ''}</summary>
          <div class="filter-row">
            ${select({ label: '類型', name: 'type', value: f.type, attrs: 'data-change="money-filter"', options: [['', '收入與支出'], ['expense', '只看支出'], ['income', '只看收入']] })}
            ${select({ label: '分類', name: 'categoryId', value: f.categoryId, attrs: 'data-change="money-filter"', options: [['', '全部分類'], ...cats.map((c) => [c.id, `${c.icon} ${c.name}（${c.kind === 'income' ? '收入' : '支出'}）`])] })}
            ${space.kind === 'personal' ? '' : html`
            ${select({ label: '付款人', name: 'payerId', value: f.payerId, attrs: 'data-change="money-filter"', options: [['', '全部'], ...members.map((u) => [u.id, u.name])] })}
            ${select({ label: '相關成員', name: 'memberId', value: f.memberId, attrs: 'data-change="money-filter"', options: [['', '全部'], ...members.map((u) => [u.id, `${u.name}（付款或分攤）`])] })}`}
            ${active ? html`<button type="button" class="btn btn-ghost btn-sm" data-action="money-clear">清除篩選</button>` : ''}
          </div></details>
        ${txs.length ? groupByDate(txs).map(([d, list]) => html`<section>${dateHeading(d, ctx.today)}<ul class="tx-list">${list.map((t) => txRow(ctx, t))}</ul></section>`)
          : empty({ icon: '🧾', title: active ? '沒有符合篩選條件的帳目' : `${fmtMonth(month)}還沒有帳目`, text: active ? '試著調整或清除篩選。' : '記下第一筆支出或收入吧。' })}
      </section>
      <section class="card" aria-labelledby="cat-h">
        <div class="card-head"><h2 id="cat-h">支出分類</h2><button type="button" class="link link-btn" data-action="money-tab" data-tab="review">月度回顧 ${icon('chevronR', { size: 16 })}</button></div>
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
    <p class="notice">${icon('info', { size: 16 })} App <strong>不會</strong>轉帳或扣款。在 App 外付完錢（現金、轉帳）後，按「標記已結清」記下來就好。</p>
    <div class="stack">
      <section class="card" aria-labelledby="sg-h">
        <div class="card-head"><h2 id="sg-h">建議結算方式</h2></div>
        ${suggestions.length ? html`<ul class="settle-list">${suggestions.map((s) => html`<li>
          <span class="settle-who">${person(repo.getUser(s.fromUserId))}<span class="arrow">應付給</span>${person(repo.getUser(s.toUserId))}</span>
          <strong class="num">${formatMoney(s.amount)}</strong>
          ${space.archived ? '' : html`<button type="button" class="btn btn-sm btn-secondary" data-action="settle" data-from="${s.fromUserId}" data-to="${s.toUserId}" data-amount="${s.amount}">標記已結清</button>`}</li>`)}</ul>
          <p class="muted small">以最少筆數讓每個人都結清的建議；你也可以只結清部分金額。</p>`
          : empty({ icon: '🤝', title: '大家都結清了', text: '目前沒有未結清的分攤金額。' })}
      </section>
      <section class="card" aria-labelledby="bl-h">
        <div class="card-head"><h2 id="bl-h">每位成員的狀況</h2></div>
        <div class="table-wrap"><table class="data-table">
          <caption class="sr-only">成員已支付、應分攤、已結清與未結清金額（新台幣）</caption>
          <thead><tr><th scope="col">成員</th><th scope="col" class="num">已支付</th><th scope="col" class="num">應分攤</th><th scope="col" class="num">已結清<br><small>付出／收到</small></th><th scope="col" class="num">未結清</th></tr></thead>
          <tbody>${balances.map((b) => html`<tr>
            <th scope="row">${person(repo.getUser(b.userId), memberSet.has(b.userId) ? '' : '（已離開）')}</th>
            <td class="num">${formatMoney(b.paid)}</td><td class="num">${formatMoney(b.share)}</td>
            <td class="num">${formatMoney(b.settledSent)}／${formatMoney(b.settledReceived)}</td>
            <td class="num"><span class="bal ${b.net > 0 ? 'pos' : b.net < 0 ? 'neg' : ''}">${b.net > 0 ? `應收 ${formatMoney(b.net)}` : b.net < 0 ? `應付 ${formatMoney(-b.net)}` : '✓ 已結清'}</span></td></tr>`)}</tbody>
        </table></div>
      </section>
    </div>
    <section class="card" aria-labelledby="hs-h">
      <div class="card-head"><h2 id="hs-h">結清紀錄</h2></div>
      ${history.length ? html`<ul class="history">${history.map((s) => html`<li class="${s.status === 'cancelled' ? 'cancelled' : ''}">
        <span>${repo.userName(s.fromUserId)} → ${repo.userName(s.toUserId)} <strong>${formatMoney(s.amount)}</strong>${s.note ? html` <span class="muted">「${s.note}」</span>` : ''}
          <br><small class="muted">${fmtDateTime(s.createdAt)} 由 ${repo.userName(s.createdBy)} 標記${s.status === 'cancelled' ? `・${fmtDateTime(s.cancelledAt)} 由 ${repo.userName(s.cancelledBy)} 取消` : ''}</small></span>
        ${s.status === 'cancelled' ? html`<span class="tag">已取消</span>` : space.archived ? '' : html`<button type="button" class="btn btn-ghost btn-sm" data-action="cancel-settle" data-id="${s.id}">取消結清</button>`}</li>`)}</ul>`
        : html`<p class="muted small">還沒有結清紀錄。</p>`}
    </section>`;
}

function openSettle(ctx, { from, to, amount }) {
  const { repo, space } = ctx;
  openDialog({
    title: '標記已結清', size: 'modal-sm', submitLabel: '確認標記',
    body: html`<p class="settle-who big">${person(repo.getUser(from))}<span class="arrow">付給</span>${person(repo.getUser(to))}</p>
      <div class="form-grid">${field({ label: '金額（新台幣）', name: 'amount', value: toInputString(amount), required: true, prefix: 'NT$', attrs: 'inputmode="numeric"', hint: `建議金額 ${formatMoney(amount)}；可只結清部分` })}
      ${field({ label: '備註（選填）', name: 'note', placeholder: '例如：已用 LINE Pay 轉帳', attrs: 'maxlength="100"' })}</div>
      <p class="notice small">${icon('info', { size: 14 })} 只是記錄，不會真的轉帳。之後可以取消。</p>`,
    onSubmit: (fd) => {
      repo.createSettlement(space.id, { fromUserId: from, toUserId: to, amount: fd.get('amount'), note: fd.get('note') });
      toast('已記錄結清，並在站內通知相關成員');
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
  const head = html`<div class="bar-row">${monthNav(month, 'money-month')}${admin && r.budget ? html`<button type="button" class="btn btn-secondary btn-sm" data-action="edit-budget">${icon('edit', { size: 16 })} 調整預算</button>` : ''}</div>`;
  if (!r.budget) {
    return html`${head}<div class="card">${empty({
      icon: '🎯', title: `${fmtMonth(month)}還沒有設定預算`,
      text: admin ? '設定每月總預算與分類預算，就能看到使用進度。' : '只有群組管理員可以設定預算，可以請管理員協助。',
      action: admin ? html`<div class="btn-pair center"><button type="button" class="btn btn-primary" data-action="edit-budget">設定預算</button>
        ${prevBudget ? html`<button type="button" class="btn btn-secondary" data-action="copy-budget">沿用上個月（${formatMoney(prevBudget.total)}）</button>` : ''}</div>` : '',
    })}</div>`;
  }
  const t = r.total;
  const catSpent = new Map(r.summary.byCategory.map((c) => [c.id, c.amount]));
  const budgeted = new Set(Object.keys(r.budget.categories));
  const unbudgeted = r.summary.byCategory.filter((c) => !budgeted.has(c.id));
  return html`${head}
    <section class="card budget-main" aria-labelledby="bt-h">
      <h2 id="bt-h">每月總預算</h2>
      <p class="budget-big"><strong>${formatMoney(t.spent)}</strong> <span class="muted">／ ${formatMoney(t.limit)}</span></p>
      ${progress(t.ratio, { label: '總預算使用率', level: t.level })}
      <p class="budget-text">已使用 ${Math.round(t.ratio * 100)}%・${t.remaining >= 0 ? `剩餘 ${formatMoney(t.remaining)}` : `超出 ${formatMoney(-t.remaining)}`}
        ${t.level === 'over' ? html`<span class="tag tag-warn">${icon('alert', { size: 12 })} 已超出</span>` : t.level === 'near' ? html`<span class="tag tag-warn">接近上限</span>` : html`<span class="tag tag-ok">✓ 在預算內</span>`}</p>
      ${t.level !== 'ok' ? html`<p class="soft-note">${t.level === 'over' ? '這個月的支出比預算多一些。可以看看下方哪個分類花得比較多，再一起討論是否調整。' : '預算已經用了八成以上，月底前可以稍微留意大額支出。'}</p>` : ''}
    </section>
    <section class="card" aria-labelledby="bc-h">
      <div class="card-head"><h2 id="bc-h">分類預算</h2></div>
      ${Object.keys(r.budget.categories).length ? html`<ul class="budget-cats">${r.categoryBudgets.map((b) => {
        const cat = repo.category(b.categoryId);
        return html`<li><div class="bc-top"><span>${cat.icon} ${cat.name}</span><span>${formatMoney(b.spent)} <span class="muted">／ ${formatMoney(b.limit)}</span></span></div>
          ${progress(b.ratio, { label: `${cat.name} 預算使用率`, level: b.level })}
          <p class="muted small">${Math.round(b.ratio * 100)}%・${b.remaining >= 0 ? `剩餘 ${formatMoney(b.remaining)}` : `超出 ${formatMoney(-b.remaining)}`}${b.level === 'over' ? '（已超出）' : b.level === 'near' ? '（接近上限）' : ''}</p></li>`;
      })}</ul>` : html`<p class="muted small">沒有設定分類預算，只追蹤總預算。</p>`}
      ${unbudgeted.length ? html`<h3 class="sub-head">未設定預算的分類</h3><ul class="plain-list">${unbudgeted.map((c) => html`<li><span>${repo.category(c.id).icon} ${repo.category(c.id).name}</span><span>${formatMoney(catSpent.get(c.id))}</span></li>`)}</ul>` : ''}
      <p class="meta-line">最後由 ${repo.userName(r.budget.updatedBy)} 於 ${fmtDateTime(r.budget.updatedAt)} 設定${admin ? '' : '・只有管理員可以調整'}</p>
    </section>`;
}

function openBudget(ctx) {
  const { repo, space } = ctx;
  const month = m(ctx);
  const b = repo.getBudget(space.id, month) || { total: 0, categories: {} };
  const cats = repo.listCategories(space.id, 'expense');
  openDialog({
    title: `設定 ${fmtMonth(month)} 預算`, subtitle: '金額以新台幣計。分類預算為選填，合計不可超過總預算。',
    body: html`<div class="form-grid">${field({ label: '每月總預算', name: 'total', value: b.total ? toInputString(b.total) : '', required: true, prefix: 'NT$', attrs: 'inputmode="numeric"', wide: true, hint: '填 0 可移除這個月的預算' })}
      <fieldset class="field field-wide"><legend>分類預算（選填）</legend><div class="cat-budget-grid">${cats.map((c) => field({ label: `${c.icon} ${c.name}`, name: `cat_${c.id}`, value: b.categories[c.id] ? toInputString(b.categories[c.id]) : '', prefix: 'NT$', attrs: 'inputmode="numeric"' }))}</div>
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
      toast('已儲存預算，並在站內通知成員');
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
  const head = html`<div class="bar-row">${monthNav(month, 'money-month')}</div>`;
  if (!s.count) {
    return html`${head}<div class="card">${empty({ icon: '📊', title: `${fmtMonth(month)}沒有帳目`, text: '有了收支紀錄後，這裡會整理分類排行、成員支出與預算狀況。資料不足時不會產生統計。' })}</div>`;
  }
  const top = s.byCategory[0];
  const diff = r.prev.expense ? s.expense - r.prev.expense : null;
  const summaryText = [
    `${fmtMonth(month)}共記錄 ${s.count} 筆，支出 ${formatMoney(s.expense)}、收入 ${formatMoney(s.income)}。`,
    top ? `支出最多的分類是「${repo.category(top.id).name}」，佔 ${Math.round((top.amount / s.expense) * 100)}%。` : '',
    diff !== null ? `與上個月相比，支出${diff === 0 ? '持平' : diff > 0 ? `多了 ${formatMoney(diff)}` : `少了 ${formatMoney(-diff)}`}。` : '上個月沒有支出紀錄，暫不比較。',
    r.total.level !== 'none' ? `預算使用 ${Math.round(r.total.ratio * 100)}%。` : '',
  ].join('');
  const personal = space.kind === 'personal';
  return html`${head}
    <section class="card review-summary" aria-labelledby="rv-h"><h2 id="rv-h">本月摘要</h2><p>${summaryText}</p>
      <dl class="tiles tiles-4">
        <div class="tile"><dt>支出</dt>${tileValue(formatMoney(s.expense))}</div>
        <div class="tile"><dt>收入</dt>${tileValue(formatMoney(s.income))}</div>
        <div class="tile"><dt>淨額</dt>${tileValue(formatMoney(s.net, 'TWD', { sign: true }))}</div>
        <div class="tile"><dt>${personal ? '預算使用' : '群組未結清'}</dt>${tileValue(personal ? (r.total.level === 'none' ? '未設定' : `${Math.round(r.total.ratio * 100)}%`) : formatMoney(r.unsettled))}</div>
      </dl></section>
    <div class="two-col">
      <section class="card" aria-labelledby="rk-h"><h2 id="rk-h">支出分類排行</h2>
        ${s.byCategory.length ? catBars(ctx, s.byCategory, s.expense) : html`<p class="muted small">這個月沒有支出。</p>`}
        <p class="muted small">長條長度以最高分類為基準；百分比為佔本月總支出的比例。</p></section>
      ${personal ? html`<section class="card"><h2>預算狀況</h2>${r.total.level === 'none' ? html`<p class="muted">這個月沒有設定預算。</p>` : html`${progress(r.total.ratio, { label: '預算使用率', level: r.total.level })}<p>${formatMoney(r.total.spent)} ／ ${formatMoney(r.total.limit)}</p>`}</section>` : html`
      <section class="card" aria-labelledby="mb-h"><h2 id="mb-h">成員支出摘要</h2>
        <div class="table-wrap"><table class="data-table"><caption class="sr-only">本月各成員實際付款與應分攤金額</caption>
          <thead><tr><th scope="col">成員</th><th scope="col" class="num">本月付款</th><th scope="col" class="num">本月應分攤</th></tr></thead>
          <tbody>${r.members.map((x) => html`<tr><th scope="row">${person(repo.getUser(x.userId))}</th><td class="num">${formatMoney(x.paid)}</td><td class="num">${formatMoney(x.share)}</td></tr>`)}</tbody></table></div>
        <p class="muted small">未結清金額為整個群組累計（不限本月）：${formatMoney(r.unsettled)}。<button type="button" class="link-btn inline" data-action="money-tab" data-tab="settle">查看結算</button></p>
        <h3 class="sub-head">預算狀況</h3>
        ${r.total.level === 'none' ? html`<p class="muted small">這個月沒有設定預算。</p>` : html`${progress(r.total.ratio, { label: '預算使用率', level: r.total.level })}<p class="small">${formatMoney(r.total.spent)} ／ ${formatMoney(r.total.limit)}（${Math.round(r.total.ratio * 100)}%）</p>`}
      </section>`}
    </div>`;
}

export const actions = {
  'money-tab': (el, ctx) => { ctx.ui.money.tab = el.dataset.tab; ctx.refresh(); document.getElementById(`mt-${el.dataset.tab}`)?.focus(); },
  'money-month': (el, ctx) => { ctx.ui.month = addMonthStr(m(ctx), Number(el.dataset.d)); ctx.refresh(); },
  'money-clear': (el, ctx) => { ctx.ui.money.filters = { type: '', categoryId: '', payerId: '', memberId: '' }; ctx.refresh(); },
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
