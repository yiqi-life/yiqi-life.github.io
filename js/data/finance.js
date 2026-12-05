// 分攤、結算與預算的純計算函式（不碰儲存，方便測試）。
import { formatMoney } from '../lib/money.js?v=d5eec88c99';

export const SPLIT_LABEL = { equal: '全體平均分攤', selected: '指定成員平均分攤', custom: '自訂金額' };

/** 平均分攤；無法整除的餘數由清單前面的人各多分 1 單位，總和必定等於 total */
export function equalSplit(total, userIds) {
  const n = userIds.length;
  if (!n) return [];
  const base = Math.floor(total / n);
  const rem = total - base * n;
  return userIds.map((userId, i) => ({ userId, amount: base + (i < rem ? 1 : 0) }));
}

/** 依權重分配整數金額（最大餘數法），總和必定等於 total */
export function proportional(total, parts) {
  const sum = parts.reduce((a, p) => a + p.amount, 0);
  if (!sum) return parts.map((p) => ({ ...p, amount: 0 }));
  const raw = parts.map((p) => ({ userId: p.userId, exact: (total * p.amount) / sum }));
  const res = raw.map((r) => ({ userId: r.userId, amount: Math.floor(r.exact), frac: r.exact - Math.floor(r.exact) }));
  let left = total - res.reduce((a, r) => a + r.amount, 0);
  [...res].sort((a, b) => b.frac - a.frac).forEach((r) => { if (left > 0) { r.amount += 1; left -= 1; } });
  return res.map(({ userId, amount }) => ({ userId, amount }));
}

/**
 * 建立分攤明細。
 * method: equal（全體成員）、selected（指定成員平均）、custom（自訂金額，需與總額一致）
 */
export function buildSplits({ total, currency = 'TWD', method, memberIds = [], selectedIds = [], customAmounts = {} }) {
  if (method === 'equal') {
    if (!memberIds.length) return { ok: false, error: '群組沒有可分攤的成員' };
    return { ok: true, splits: equalSplit(total, memberIds) };
  }
  if (method === 'selected') {
    const ids = memberIds.filter((id) => selectedIds.includes(id));
    if (!ids.length) return { ok: false, error: '請至少選擇一位分攤成員' };
    return { ok: true, splits: equalSplit(total, ids) };
  }
  if (method === 'custom') {
    const splits = memberIds
      .map((userId) => ({ userId, amount: Number(customAmounts[userId] || 0) }))
      .filter((s) => s.amount > 0);
    if (splits.some((s) => !Number.isInteger(s.amount) || s.amount < 0)) return { ok: false, error: '自訂分攤金額格式不正確' };
    const sum = splits.reduce((a, s) => a + s.amount, 0);
    if (!splits.length) return { ok: false, error: '請至少為一位成員填寫分攤金額' };
    if (sum !== total) {
      const diff = total - sum;
      return {
        ok: false,
        error: `各成員分攤合計 ${formatMoney(sum, currency)}，與帳目金額 ${formatMoney(total, currency)} 不一致（${diff > 0 ? '尚差' : '多出'} ${formatMoney(Math.abs(diff), currency)}）`,
      };
    }
    return { ok: true, splits };
  }
  return { ok: false, error: '請選擇分攤方式' };
}

/** 帳目分攤換算為新台幣（外幣帳依比例分配換算後總額） */
export function splitsInBase(tx) {
  if (tx.currency === 'TWD') return tx.splits || [];
  return proportional(tx.amountBase, tx.splits || []);
}

/**
 * 計算每位成員的已支付、應分攤、已結清（付出／收到）與淨額（新台幣）。
 * net > 0：別人應付給他；net < 0：他應付給別人。
 */
export function computeBalances(transactions, settlements, memberIds = []) {
  const b = new Map();
  const get = (id) => {
    if (!b.has(id)) b.set(id, { userId: id, paid: 0, share: 0, settledSent: 0, settledReceived: 0, net: 0 });
    return b.get(id);
  };
  memberIds.forEach(get);
  for (const tx of transactions) {
    if (tx.type !== 'expense' || !tx.splits?.length) continue;
    get(tx.payerId).paid += tx.amountBase;
    for (const s of splitsInBase(tx)) get(s.userId).share += s.amount;
  }
  for (const s of settlements) {
    if (s.status !== 'active') continue;
    get(s.fromUserId).settledSent += s.amount;
    get(s.toUserId).settledReceived += s.amount;
  }
  for (const v of b.values()) v.net = v.paid - v.share + v.settledSent - v.settledReceived;
  return [...b.values()];
}

/** 以最少筆數建議「誰付給誰」（貪婪配對），只建議、不會發起任何付款 */
export function suggestTransfers(balances) {
  const debtors = balances.filter((x) => x.net < 0).map((x) => ({ id: x.userId, amt: -x.net })).sort((a, b) => b.amt - a.amt);
  const creditors = balances.filter((x) => x.net > 0).map((x) => ({ id: x.userId, amt: x.net })).sort((a, b) => b.amt - a.amt);
  const out = [];
  let i = 0; let j = 0;
  while (i < debtors.length && j < creditors.length) {
    const amt = Math.min(debtors[i].amt, creditors[j].amt);
    if (amt > 0) out.push({ fromUserId: debtors[i].id, toUserId: creditors[j].id, amount: amt });
    debtors[i].amt -= amt; creditors[j].amt -= amt;
    if (!debtors[i].amt) i++;
    if (!creditors[j].amt) j++;
  }
  return out;
}

/** 月份收支摘要（新台幣） */
export function monthSummary(transactions, ym) {
  const list = transactions.filter((t) => t.date.startsWith(ym));
  let income = 0; let expense = 0;
  const byCat = new Map(); const byPayer = new Map();
  for (const t of list) {
    if (t.type === 'income') { income += t.amountBase; continue; }
    expense += t.amountBase;
    byCat.set(t.categoryId, (byCat.get(t.categoryId) || 0) + t.amountBase);
    byPayer.set(t.payerId, (byPayer.get(t.payerId) || 0) + t.amountBase);
  }
  const sortDesc = (m) => [...m.entries()].map(([id, amount]) => ({ id, amount })).sort((a, b) => b.amount - a.amount);
  return { count: list.length, income, expense, net: income - expense, byCategory: sortDesc(byCat), byPayer: sortDesc(byPayer) };
}

/** 預算狀態：near 為使用 80% 以上，over 為超出 */
export function budgetStatus(limit, spent) {
  if (!limit) return { limit: 0, spent, remaining: 0, ratio: 0, level: 'none' };
  const ratio = spent / limit;
  return { limit, spent, remaining: limit - spent, ratio, level: ratio > 1 ? 'over' : ratio >= 0.8 ? 'near' : 'ok' };
}
