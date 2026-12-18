// 推播的兩個動作：排程（每分鐘一次，送出到期的提醒）與測試通知。
// 資料庫存取由呼叫端傳入（db），方便用假資料測試；實際的查詢寫在 index.ts。
import { planNotifications, dailyCandidates, todayStartIso, eventRange } from './logic.js';

const unique = (xs) => [...new Set(xs)];
const claimKey = (r) => `${r.user_id}|${r.kind}|${r.key}`;
// 推播服務暫時出問題（逾時、太多請求、伺服器錯誤）：釋放這則通知，下一分鐘再試
const transient = (r) => !r.gone && (r.status === 0 || r.status === 429 || r.status >= 500);

async function deliver(db, send, subs, payload, opts, log) {
  const results = await Promise.all(subs.map((s) => send(s, payload, opts).catch((e) => ({ ok: false, status: 0, gone: false, text: String(e?.message || e) }))));
  const ok = []; const gone = [];
  results.forEach((r, i) => {
    if (r.ok) ok.push(subs[i].id);
    else if (r.gone) gone.push(subs[i].id);
    else log?.(`推播失敗 ${r.status} ${new URL(subs[i].endpoint).host}：${r.text}`);
  });
  if (gone.length) await db.removeSubscriptions(gone);
  if (ok.length) await db.markSuccess(ok);
  return { results, ok: ok.length, gone: gone.length };
}

/**
 * 排程：算出現在該送的通知並送出。每則通知先在 push_deliveries 登記（同一則只會登記成功一次），登記到的才送，
 * 所以排程重疊或重試也不會重複通知。
 * dryRun：只計算不送出；allUsers（只能搭配 dryRun）：用所有成員來算，用來檢查查詢與計算是否正常
 */
export async function runTick({ db, send, nowMs = Date.now(), dryRun = false, allUsers = false, log = console.error }) {
  const subs = await db.subscriptions();
  const subsByUser = new Map();
  for (const s of subs) subsByUser.set(s.user_id, [...(subsByUser.get(s.user_id) || []), s]);
  const userIds = allUsers && dryRun ? await db.allUserIds() : [...subsByUser.keys()];
  const summary = { users: userIds.length, planned: 0, kinds: {}, sent: 0, failed: 0, removed: 0 };
  if (!userIds.length) return summary;

  const prefs = await db.prefs(userIds);
  const users = userIds.map((id) => ({ id, prefs: prefs.get(id) || {} }));
  const members = await db.members(userIds);
  const groupIds = unique(members.map((m) => m.group_id));
  const groups = groupIds.length ? await db.groups(groupIds) : [];
  const activeIds = groups.filter((g) => !g.archived_at).map((g) => g.id);
  const { from, to } = eventRange(nowMs);
  const events = activeIds.length ? await db.events(activeIds, from, to) : [];
  const dailyIds = dailyCandidates(nowMs, users);
  const loggedToday = dailyIds.length ? await db.loggedToday(dailyIds, todayStartIso(nowMs)) : new Set();

  const plan = planNotifications({ nowMs, users, members, groups, events, loggedToday });
  summary.planned = plan.length;
  for (const n of plan) summary.kinds[n.kind] = (summary.kinds[n.kind] || 0) + 1;
  if (dryRun || !plan.length) return summary;

  const rows = plan.map((n) => ({ user_id: n.userId, kind: n.kind, key: n.key }));
  const claimed = await db.claim(rows);
  const retry = [];
  await Promise.all(plan.map(async (n, i) => {
    if (!claimed.has(claimKey(rows[i]))) return; // 已經送過
    const targets = subsByUser.get(n.userId) || [];
    const r = await deliver(db, send, targets, n.payload, { ttl: n.ttl, urgency: n.urgency }, log);
    summary.removed += r.gone;
    if (r.ok) summary.sent++;
    else {
      summary.failed++;
      if (r.results.some(transient)) retry.push(rows[i]);
    }
  }));
  if (retry.length) await db.unclaim(retry);
  return summary;
}

export const TEST_PAYLOAD = { title: '通知測試成功 🎉', body: '之後的記帳與行程提醒，都會像這樣出現在手機上。', url: './#/overview', tag: 'test' };

/** 測試通知：送到這個人的裝置（有指定 endpoint 時只送那一台） */
export async function runTest({ db, send, userId, endpoint = null, log = console.error }) {
  const subs = (await db.subscriptionsOf(userId)).filter((s) => !endpoint || s.endpoint === endpoint);
  if (!subs.length) return { status: 404, body: { error: '這台裝置還沒有登記通知，請先按「開啟通知」' } };
  const r = await deliver(db, send, subs, TEST_PAYLOAD, { ttl: 600, urgency: 'high' }, log);
  return { status: 200, body: { sent: r.ok, removed: r.gone, results: r.results.map((x) => ({ ok: x.ok, status: x.status, text: x.text })) } };
}
