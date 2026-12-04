// 日期工具：所有日期以「台北時間的牆上時間」字串 YYYY-MM-DD / HH:mm 儲存，
// 運算時一律以 UTC 毫秒進行，避免瀏覽器本地時區或夏令時間干擾。
export const TZ = 'Asia/Taipei';
export const TZ_LABEL = '台北時間（UTC+8）';
const pad = (n) => String(n).padStart(2, '0');
const DAY = 86400000;
export const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];

export function toDateStr(y, m, d) { return `${y}-${pad(m)}-${pad(d)}`; }
export function parseDate(s) { const [y, m, d] = s.split('-').map(Number); return { y, m, d }; }
function toUTC(s) { const { y, m, d } = parseDate(s); return Date.UTC(y, m - 1, d); }
function fromUTC(ms) { const t = new Date(ms); return toDateStr(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()); }

export function isValidDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const { y, m, d } = parseDate(s);
  return m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(y, m);
}
export function isValidTime(s) { return typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s); }

export function addDays(s, n) { return fromUTC(toUTC(s) + n * DAY); }
/** b - a，單位：天 */
export function diffDays(a, b) { return Math.round((toUTC(b) - toUTC(a)) / DAY); }
export function weekday(s) { return new Date(toUTC(s)).getUTCDay(); }
export function daysInMonth(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
export function monthOf(s) { return s.slice(0, 7); }
export function addMonthStr(ym, n) {
  let [y, m] = ym.split('-').map(Number);
  const idx = y * 12 + (m - 1) + n;
  return `${Math.floor(idx / 12)}-${pad((idx % 12) + 1)}`;
}
/** 月份加減；目標月份沒有該日時回傳 null（例如 1/31 + 1 個月） */
export function addMonthsExact(s, n) {
  const { d } = parseDate(s);
  const [y, m] = addMonthStr(s.slice(0, 7), n).split('-').map(Number);
  return d <= daysInMonth(y, m) ? toDateStr(y, m, d) : null;
}
/** 月份加減；目標月份沒有該日時取該月最後一天 */
export function addMonthsClamp(s, n) {
  const { d } = parseDate(s);
  const [y, m] = addMonthStr(s.slice(0, 7), n).split('-').map(Number);
  return toDateStr(y, m, Math.min(d, daysInMonth(y, m)));
}
export function monthStart(ym) { return `${ym}-01`; }
export function monthEnd(ym) { const [y, m] = ym.split('-').map(Number); return toDateStr(y, m, daysInMonth(y, m)); }
export function startOfWeek(s, weekStart = 0) { return addDays(s, -((weekday(s) - weekStart + 7) % 7)); }

const partsFmt = new Map();
/** 取得指定時區的現在日期與時間字串 */
export function nowParts(now = new Date(), tz = TZ) {
  if (!partsFmt.has(tz)) {
    partsFmt.set(tz, new Intl.DateTimeFormat('en-CA', {
      timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }));
  }
  const p = Object.fromEntries(partsFmt.get(tz).formatToParts(now).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}
/** 台北牆上時間 → 絕對毫秒（台灣無夏令時間，固定 UTC+8） */
export function taipeiToEpoch(date, time = '00:00') {
  const [h, mi] = time.split(':').map(Number);
  return toUTC(date) + (h * 60 + mi - 480) * 60000;
}

export function fmtDate(s, { year = false, weekday: wd = true } = {}) {
  const { y, m, d } = parseDate(s);
  return `${year ? `${y}年` : ''}${m}月${d}日${wd ? `（${WEEKDAYS[weekday(s)]}）` : ''}`;
}
export function fmtShort(s) { const { m, d } = parseDate(s); return `${m}/${d}`; }
export function fmtMonth(ym) { const [y, m] = ym.split('-').map(Number); return `${y}年${m}月`; }
export function fmtDateTime(iso) {
  const p = nowParts(new Date(iso));
  return `${fmtShort(p.date)} ${p.time}`;
}
export function relativeDay(s, today) {
  const n = diffDays(today, s);
  if (n === 0) return '今天';
  if (n === 1) return '明天';
  if (n === 2) return '後天';
  if (n === -1) return '昨天';
  if (n < 0) return `${-n} 天前`;
  return `${n} 天後`;
}
