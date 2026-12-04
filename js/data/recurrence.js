// 重複行程展開。支援：不重複、每天、每週、每兩週、每月（依開始日期的「幾號」）。
// 每月重複遇到該月沒有那一天（例如 31 號）時，該月略過，不自動挪到月底。
import { addDays, addMonthsExact, diffDays } from '../lib/dates.js?v=ab6bb33d9e';

export const FREQ_LABEL = { none: '不重複', daily: '每天', weekly: '每週', biweekly: '每兩週', monthly: '每月' };

function nth(ev, i) {
  const f = ev.recurrence?.freq || 'none';
  if (f === 'daily') return addDays(ev.startDate, i);
  if (f === 'weekly') return addDays(ev.startDate, 7 * i);
  if (f === 'biweekly') return addDays(ev.startDate, 14 * i);
  if (f === 'monthly') return addMonthsExact(ev.startDate, i);
  return i === 0 ? ev.startDate : undefined;
}

/** 列出 ev 在 [from, to]（含）內的所有發生日（以開始日表示，跨日行程只要有重疊就列入） */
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
    if (d === null) continue; // 每月重複遇到沒有該日的月份
    if (d > to || (until && d > until)) break;
    const end = addDays(d, span);
    if (end >= from && !ex.has(d)) {
      out.push({
        key: `${ev.id}@${d}`, event: ev, date: d, endDate: end, isRecurring: recurring,
        cancelled: ev.status === 'cancelled' || cancelled.has(d),
      });
    }
    if (!recurring) break;
  }
  return out;
}

/** 某日期是否為該系列的實際發生日 */
export function isOccurrence(ev, date) {
  return expandEvent(ev, date, date).some((o) => o.date === date);
}
