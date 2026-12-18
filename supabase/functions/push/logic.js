// 推播排程：算出「現在」該送哪些通知。純函式（不連網、不讀資料庫），方便測試。
// 行程的展開、可見範圍與「我的行程」判斷，和前端（js/lib/dates.js、js/data/recurrence.js、js/data/repo.js）一致。

// ───────── 日期（台北時間；台灣沒有夏令時間，固定 UTC+8） ─────────
const DAY = 86400000;
const pad = (n) => String(n).padStart(2, '0');
const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];
const toDateStr = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
const parseDate = (s) => { const [y, m, d] = s.split('-').map(Number); return { y, m, d }; };
const toUTC = (s) => { const { y, m, d } = parseDate(s); return Date.UTC(y, m - 1, d); };
const fromUTC = (ms) => { const t = new Date(ms); return toDateStr(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()); };
export const addDays = (s, n) => fromUTC(toUTC(s) + n * DAY);
export const diffDays = (a, b) => Math.round((toUTC(b) - toUTC(a)) / DAY);
export const weekday = (s) => new Date(toUTC(s)).getUTCDay();
const daysInMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
function addMonthsExact(s, n) {
  const { y, m, d } = parseDate(s);
  const idx = y * 12 + (m - 1) + n;
  const ty = Math.floor(idx / 12); const tm = (idx % 12) + 1;
  return d <= daysInMonth(ty, tm) ? toDateStr(ty, tm, d) : null;
}
export const isValidTime = (s) => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
/** 台北牆上時間 → 絕對毫秒 */
export function taipeiToEpoch(date, time = '00:00') {
  const [h, mi] = time.split(':').map(Number);
  return toUTC(date) + (h * 60 + mi - 480) * 60000;
}
/** 絕對毫秒 → 台北的日期與時間 */
export function taipeiParts(ms) {
  const t = new Date(ms + 480 * 60000);
  return { date: toDateStr(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()), time: `${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}` };
}
const minutesOf = (hm) => { const [h, m] = hm.split(':').map(Number); return h * 60 + m; };
const shortDate = (s) => { const { m, d } = parseDate(s); return `${m}/${d}（${WEEKDAYS[weekday(s)]}）`; };
function dayLabel(date, today) {
  const n = diffDays(today, date);
  return n === 0 ? '今天' : n === 1 ? '明天' : n === 2 ? '後天' : shortDate(date);
}

// ───────── 行程 ─────────
/** 資料庫的列 → 和前端相同的行程格式 */
export function eventFromRow(e) {
  const hm = (t) => (t ? String(t).slice(0, 5) : null);
  return {
    id: e.id, groupId: e.group_id, title: e.title, allDay: !!e.all_day, startDate: e.start_date, endDate: e.end_date || e.start_date,
    startTime: hm(e.start_time), location: e.location || '', visibility: e.visibility || 'group', reminderMinutes: e.reminder_minutes,
    recurrence: { freq: e.recur_freq || 'none', until: e.recur_until || null }, exdates: e.exdates || [], cancelledDates: e.cancelled_dates || [],
    status: e.status || 'active', createdBy: e.created_by,
    participants: (e.event_participants || []).map((p) => ({ userId: p.user_id, status: p.status })),
  };
}
function nth(ev, i) {
  const f = ev.recurrence?.freq || 'none';
  if (f === 'daily') return addDays(ev.startDate, i);
  if (f === 'weekly') return addDays(ev.startDate, 7 * i);
  if (f === 'biweekly') return addDays(ev.startDate, 14 * i);
  if (f === 'monthly') return addMonthsExact(ev.startDate, i);
  return i === 0 ? ev.startDate : undefined;
}
/** 列出 ev 在 [from, to]（含）內的所有發生日（和前端 expandEvent 相同） */
export function expandEvent(ev, from, to) {
  const span = diffDays(ev.startDate, ev.endDate);
  const recurring = (ev.recurrence?.freq || 'none') !== 'none';
  const until = ev.recurrence?.until || null;
  const ex = new Set(ev.exdates || []);
  const cancelled = new Set(ev.cancelledDates || []);
  const out = [];
  for (let i = 0; i < 5000; i++) {
    const d = nth(ev, i);
    if (d === undefined) break;
    if (d === null) continue;
    if (d > to || (until && d > until)) break;
    const end = addDays(d, span);
    if (end >= from && !ex.has(d)) out.push({ key: `${ev.id}@${d}`, event: ev, date: d, endDate: end, cancelled: ev.status === 'cancelled' || cancelled.has(d) });
    if (!recurring) break;
  }
  return out;
}
/** 看得到這筆資料嗎（和前端 canSee 相同；role 是這個人在該群組的角色，不是成員則為空） */
export function canSee(rec, role, userId) {
  if (!role) return false;
  const v = rec.visibility || 'group';
  if (v === 'group') return true;
  if (v === 'admins') return role === 'admin' || rec.createdBy === userId;
  return rec.createdBy === userId;
}
/** 這個行程要提醒這個人嗎：參加者（沒有婉拒），或沒有指定參加者時的建立者（和前端相同） */
export function isMine(ev, userId) {
  return ev.participants.some((p) => p.userId === userId && p.status !== 'declined') || (!ev.participants.length && ev.createdBy === userId);
}

// ───────── 偏好 ─────────
export const DEFAULT_PUSH = { daily: true, dailyTime: '21:00', weekly: true, events: true };
export const WEEKLY_TIME = '20:00';
const WINDOW_MIN = 120; // 每日、每週提醒：到了設定時間後 2 小時內補送（例如排程暫停過），之後就不送了
export function pushPrefs(prefs) {
  const raw = prefs && typeof prefs.push === 'object' && prefs.push ? prefs.push : {};
  return {
    daily: raw.daily !== false,
    dailyTime: isValidTime(raw.dailyTime) ? raw.dailyTime : DEFAULT_PUSH.dailyTime,
    weekly: raw.weekly !== false,
    events: raw.events !== false,
  };
}
const inWindow = (now, start) => { const n = minutesOf(now); const s = minutesOf(start); return n >= s && n < s + WINDOW_MIN; };

// ───────── 排程 ─────────
/**
 * 依「每人的群組與行程」算出現在要送的通知。
 * input:
 *   nowMs: 現在（毫秒）
 *   users: [{ id, prefs }]（有開啟通知的裝置的人）
 *   members: [{ group_id, user_id, role }]
 *   groups: [{ id, name, kind, archived_at }]
 *   events: 資料庫的行程列（含 event_participants）
 *   loggedToday: Set(userId)，今天（台北時間）已經自己記過帳的人；還沒查詢時傳 null，就不產生每日記帳提醒
 * 回傳 [{ userId, kind, key, payload: { title, body, url, tag }, ttl, urgency }]
 */
export function planNotifications({ nowMs, users, members, groups, events, loggedToday = null }) {
  const { date: today, time } = taipeiParts(nowMs);
  const groupById = new Map(groups.map((g) => [g.id, g]));
  const evs = events.map(eventFromRow);
  const out = [];
  for (const u of users) {
    const p = pushPrefs(u.prefs);
    const roles = new Map(members.filter((m) => m.user_id === u.id && groupById.get(m.group_id) && !groupById.get(m.group_id).archived_at).map((m) => [m.group_id, m.role]));
    const visible = evs.filter((ev) => canSee(ev, roles.get(ev.groupId), u.id));

    if (p.events) {
      for (const ev of visible) {
        if (ev.reminderMinutes == null || !isMine(ev, u.id)) continue;
        if (!ev.allDay && !isValidTime(ev.startTime)) continue;
        for (const o of expandEvent(ev, today, addDays(today, 3))) {
          if (o.cancelled) continue;
          const start = taipeiToEpoch(o.date, ev.allDay ? '09:00' : ev.startTime);
          const at = start - ev.reminderMinutes * 60000;
          if (nowMs < at || nowMs >= start + 15 * 60000) continue;
          const g = groupById.get(ev.groupId);
          const mins = Math.round((start - nowMs) / 60000);
          const when = ev.allDay ? `${dayLabel(o.date, today)}全天`
            : mins <= 0 ? `${ev.startTime} 開始了`
              : mins < 60 ? `${mins} 分鐘後開始（${ev.startTime}）`
                : `${dayLabel(o.date, today)} ${ev.startTime} 開始`;
          const extra = [ev.location, g && g.kind !== 'personal' ? g.name : ''].filter(Boolean).join('・');
          out.push({
            userId: u.id, kind: 'event', key: `${o.key}@${at}`, urgency: 'high',
            ttl: Math.max(60, Math.round((start + 15 * 60000 - nowMs) / 1000)),
            payload: { title: ev.title, body: extra ? `${when}・${extra}` : when, url: `./#/event/${encodeURIComponent(o.key)}`, tag: `ev-${o.key}` },
          });
        }
      }
    }

    if (p.daily && loggedToday && !loggedToday.has(u.id) && inWindow(time, p.dailyTime)) {
      out.push({
        userId: u.id, kind: 'daily', key: today, urgency: 'normal', ttl: 3 * 3600,
        payload: { title: '今天記帳了嗎？', body: '花 10 秒記下今天的花費，月底對帳更輕鬆。', url: './#/add/expense', tag: 'daily' },
      });
    }

    if (p.weekly && weekday(today) === 0 && inWindow(time, WEEKLY_TIME)) {
      const from = addDays(today, 1); const to = addDays(today, 7);
      let n = 0;
      for (const ev of visible) for (const o of expandEvent(ev, from, to)) if (!o.cancelled && o.date >= from) n++;
      out.push({
        userId: u.id, kind: 'weekly', key: today, urgency: 'normal', ttl: 6 * 3600,
        payload: {
          title: '下週的安排',
          body: n ? `下週有 ${n} 個行程，還有什麼要排進來嗎？` : '下週還沒有行程，先把約會、看診、繳費排進來吧！',
          url: './#/add/event', tag: 'weekly',
        },
      });
    }
  }
  return out;
}

/** 這些人現在是否到了每日記帳提醒的時間（到了才需要查詢今天有沒有記帳） */
export function dailyCandidates(nowMs, users) {
  const { time } = taipeiParts(nowMs);
  return users.filter((u) => { const p = pushPrefs(u.prefs); return p.daily && inWindow(time, p.dailyTime); }).map((u) => u.id);
}
/** 今天（台北時間）00:00 的 ISO 時間，用來查詢今天新增的帳目 */
export function todayStartIso(nowMs) {
  return new Date(taipeiToEpoch(taipeiParts(nowMs).date, '00:00')).toISOString();
}
/** 撈行程的日期範圍：今天到 8 天後（提醒最多提前 2 天；每週提醒看下週 7 天） */
export function eventRange(nowMs) {
  const today = taipeiParts(nowMs).date;
  return { from: today, to: addDays(today, 8) };
}
