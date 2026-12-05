// 示範資料：日期都相對於「今天」產生，所以任何時候打開都有今天與近期的內容。
// 人物皆為虛構。
import { addDays, addMonthStr, monthOf, weekday } from '../lib/dates.js?v=d5eec88c99';
import { convertToBase } from '../lib/money.js?v=d5eec88c99';
import { equalSplit } from './finance.js?v=d5eec88c99';
import { defaultCategories, emptyState, personalSpace } from './model.js?v=d5eec88c99';

export function buildSeed({ today, now }) {
  const s = emptyState();
  const d = (n) => addDays(today, n);
  const month = monthOf(today);
  const lastMonth = addMonthStr(month, -1);
  const inMonth = (n) => { const x = d(n); return monthOf(x) === month ? x : today; };
  let seq = 0;
  const id = (p) => `${p}_seed${(++seq).toString(36)}`;
  const at = (minsAgo = 0) => new Date(new Date(now).getTime() - minsAgo * 60000).toISOString();

  const users = [
    ['u_an', '林予安', '安', 'teal'], ['u_mom', '陳美玲', '玲', 'rose'], ['u_dad', '林志明', '明', 'indigo'],
    ['u_ching', '林予晴', '晴', 'amber'], ['u_yu', '張哲宇', '宇', 'green'], ['u_wen', '黃筱雯', '雯', 'violet'],
  ];
  for (const [uid, name, avatar, color] of users) {
    s.users.push({ id: uid, name, avatar, color, createdAt: at(60 * 24 * 90) });
    const p = personalSpace(uid, at(60 * 24 * 90));
    s.groups.push(p);
    s.members.push({ id: id('m'), groupId: p.id, userId: uid, role: 'admin', joinedAt: p.createdAt });
    s.categories.push(...defaultCategories(p.id, { stableIds: true }));
  }
  const mkGroup = (gid, name, icon, color, purpose, description, code, members) => {
    s.groups.push({
      id: gid, kind: 'group', name, icon, color, purpose, description, createdAt: at(60 * 24 * 60), createdBy: members[0][0],
      archived: false, archivedAt: null, inviteCode: code, settings: { membersCanEditAll: true },
    });
    members.forEach(([u, role], i) => s.members.push({ id: id('m'), groupId: gid, userId: u, role, joinedAt: at(60 * 24 * 60 - i) }));
    s.categories.push(...defaultCategories(gid, { stableIds: true }));
  };
  mkGroup('g_family', '家庭', '🏠', 'teal', 'family', '林家大小事', 'FAM8K2', [['u_an', 'admin'], ['u_mom', 'admin'], ['u_dad', 'member'], ['u_ching', 'member']]);
  mkGroup('g_couple', '我們倆', '💞', 'rose', 'couple', '約會、紀念日與兩人開銷', 'LUV7Q4', [['u_an', 'admin'], ['u_yu', 'admin']]);
  mkGroup('g_japan', '東京旅行', '✈️', 'indigo', 'travel', '四天三夜東京行', 'TKY5N9', [['u_an', 'admin'], ['u_yu', 'member'], ['u_wen', 'member']]);

  const cat = (gid, kind, name) => s.categories.find((c) => c.groupId === gid && c.kind === kind && c.name === name).id;
  const P = (ids, statuses = {}) => ids.map((u) => ({ userId: u, status: statuses[u] || 'pending' }));

  const ev = (gid, by, o) => {
    const e = {
      id: o.id || id('ev'), groupId: gid, title: o.title, allDay: !!o.allDay, startDate: o.start, endDate: o.end || o.start,
      startTime: o.allDay ? null : o.st, endTime: o.allDay ? null : o.et, location: o.location || '', note: o.note || '',
      categoryId: cat(gid, 'event', o.cat), visibility: o.visibility || 'group', participants: o.participants || [],
      reminderMinutes: o.reminder ?? null, recurrence: { freq: o.freq || 'none', until: null }, links: o.links || [],
      exdates: [], cancelledDates: [], seriesId: null, originalDate: null, status: o.status || 'active',
      createdBy: by, createdAt: at(60 * 24 * 7), updatedAt: at(60 * 24 * 7), updatedBy: by,
    };
    s.events.push(e);
    return e;
  };
  // 週日聚餐：從最近的週日開始每週重複
  const sunday = addDays(today, (7 - weekday(today)) % 7 - 7);
  // 家庭
  ev('g_family', 'u_mom', { title: '週日家庭晚餐', start: sunday, st: '18:00', et: '20:00', location: '家裡', cat: '家庭', freq: 'weekly', reminder: 60,
    participants: P(['u_an', 'u_mom', 'u_dad', 'u_ching'], { u_an: 'accepted', u_mom: 'accepted', u_dad: 'accepted' }) });
  ev('g_family', 'u_mom', { title: '媽媽回診', start: d(3), st: '10:00', et: '11:30', location: '臺大醫院 西址', cat: '醫療', reminder: 1440,
    note: '記得帶健保卡與上次的檢查報告', participants: P(['u_mom', 'u_an'], { u_mom: 'accepted' }) });
  ev('g_family', 'u_an', { title: '年終大掃除', start: d(9), allDay: true, cat: '家務', participants: P(['u_an', 'u_mom', 'u_dad', 'u_ching'], { u_an: 'accepted', u_dad: 'declined' }) });
  ev('g_family', 'u_ching', { title: '爸爸生日', start: d(15), allDay: true, cat: '家庭', reminder: 2880, participants: P(['u_an', 'u_mom', 'u_ching'], { u_ching: 'accepted' }) });
  ev('g_family', 'u_dad', { title: '社區管委會', start: d(-2), st: '19:30', et: '21:00', location: '社區交誼廳', cat: '其他', participants: P(['u_dad'], { u_dad: 'accepted' }) });
  ev('g_family', 'u_mom', { title: '冷氣保養（已改期）', start: d(1), st: '14:00', et: '16:00', cat: '家務', status: 'cancelled', participants: P(['u_mom'], { u_mom: 'accepted' }) });
  // 伴侶
  ev('g_couple', 'u_yu', { title: '約會晚餐', start: d(1), st: '19:00', et: '21:00', location: '大稻埕', cat: '約會', reminder: 120, participants: P(['u_an', 'u_yu'], { u_yu: 'accepted' }) });
  ev('g_couple', 'u_an', { title: '宜蘭兩天一夜', start: d(10), end: d(11), allDay: true, location: '宜蘭礁溪', cat: '旅遊', participants: P(['u_an', 'u_yu'], { u_an: 'accepted', u_yu: 'accepted' }) });
  ev('g_couple', 'u_an', { title: '象山夜景（跨日）', start: d(6), st: '21:00', end: d(7), et: '01:00', location: '象山', cat: '約會', participants: P(['u_an', 'u_yu'], { u_an: 'accepted' }) });
  // 東京旅行
  const trip = ev('g_japan', 'u_an', { title: '東京旅行', start: d(20), end: d(23), allDay: true, location: '東京', cat: '旅遊', participants: P(['u_an', 'u_yu', 'u_wen'], { u_an: 'accepted', u_yu: 'accepted' }) });
  ev('g_japan', 'u_an', { title: '桃園機場集合', start: d(20), st: '06:30', et: '07:00', location: '桃園機場 第二航廈', cat: '旅遊', reminder: 1440, participants: P(['u_an', 'u_yu', 'u_wen'], { u_an: 'accepted', u_wen: 'accepted' }) });
  ev('g_japan', 'u_wen', { title: '行前會議（線上）', start: d(4), st: '21:00', et: '22:00', cat: '旅遊', participants: P(['u_an', 'u_yu', 'u_wen'], { u_wen: 'accepted' }) });
  // 個人
  ev('p_u_an', 'u_an', { title: '牙醫洗牙', start: d(2), st: '14:30', et: '15:30', location: '巷口牙醫診所', cat: '醫療', reminder: 60, participants: P(['u_an'], { u_an: 'accepted' }) });
  ev('p_u_an', 'u_an', { title: '專案簡報', start: today, st: '16:00', et: '17:00', cat: '工作', reminder: 30, participants: P(['u_an'], { u_an: 'accepted' }) });
  ev('p_u_an', 'u_an', { title: '健身', start: d(-weekday(today) + 3), st: '07:00', et: '08:00', cat: '其他', freq: 'weekly', participants: P(['u_an'], { u_an: 'accepted' }) });

  // ── 帳目 ──
  const tx = (gid, by, o) => {
    const currency = o.currency || 'TWD'; const rate = o.rate || 1;
    const amountBase = convertToBase(o.amount, currency, rate);
    let splits = [];
    if (o.type !== 'income') {
      if (o.custom) splits = Object.entries(o.custom).map(([userId, amount]) => ({ userId, amount }));
      else splits = equalSplit(o.amount, o.among);
    }
    const t = {
      id: o.id || id('tx'), groupId: gid, type: o.type || 'expense', title: o.title, amount: o.amount, currency, rate, amountBase,
      date: o.date, categoryId: cat(gid, o.type === 'income' ? 'income' : 'expense', o.cat), payerId: o.payer,
      splitMethod: o.type === 'income' ? null : o.custom ? 'custom' : o.method || 'equal', splits, note: o.note || '',
      attachmentIds: [], links: o.links || [], visibility: 'group', createdBy: by, createdAt: at(60 * 24), updatedAt: at(60 * 24),
    };
    s.transactions.push(t);
    return t;
  };
  const fam = ['u_an', 'u_mom', 'u_dad', 'u_ching'];
  tx('g_family', 'u_mom', { title: '全聯採買', amount: 2380, date: inMonth(-1), cat: '日用品', payer: 'u_mom', among: fam });
  tx('g_family', 'u_an', { title: '水電費', amount: 1860, date: inMonth(-3), cat: '水電瓦斯', payer: 'u_an', among: ['u_an', 'u_mom', 'u_dad'], method: 'selected', note: '予晴住宿舍，這期不分攤' });
  tx('g_family', 'u_dad', { title: '網路月租費', amount: 899, date: `${month}-01`, cat: '居家', payer: 'u_dad', among: fam });
  tx('g_family', 'u_an', { title: '週日家庭晚餐外帶', amount: 3200, date: inMonth(-2), cat: '餐飲', payer: 'u_an', custom: { u_an: 800, u_mom: 800, u_dad: 1000, u_ching: 600 } });
  tx('g_family', 'u_ching', { title: '早餐材料', amount: 456, date: today, cat: '餐飲', payer: 'u_ching', among: fam });
  tx('g_family', 'u_dad', { title: '爸爸轉入家用', type: 'income', amount: 20000, date: `${month}-01`, cat: '家用', payer: 'u_dad' });
  tx('g_family', 'u_mom', { title: '好市多採買', amount: 5680, date: `${lastMonth}-12`, cat: '日用品', payer: 'u_mom', among: fam });
  tx('g_family', 'u_an', { title: '中秋烤肉', amount: 4200, date: `${lastMonth}-20`, cat: '餐飲', payer: 'u_an', among: fam });
  tx('g_family', 'u_dad', { title: '家用轉入', type: 'income', amount: 20000, date: `${lastMonth}-01`, cat: '家用', payer: 'u_dad' });
  s.budgets.push({ id: id('bd'), groupId: 'g_family', month, total: 15000, categories: { [cat('g_family', 'expense', '餐飲')]: 4000, [cat('g_family', 'expense', '日用品')]: 3000, [cat('g_family', 'expense', '水電瓦斯')]: 2500 }, updatedBy: 'u_mom', updatedAt: at(60 * 24 * 3) });
  s.settlements.push({ id: id('st'), groupId: 'g_family', fromUserId: 'u_ching', toUserId: 'u_an', amount: 500, note: '上個月晚餐', status: 'active', createdBy: 'u_an', createdAt: at(60 * 24 * 5), cancelledAt: null, cancelledBy: null });

  tx('g_couple', 'u_yu', { title: '約會晚餐', amount: 1680, date: inMonth(-1), cat: '餐飲', payer: 'u_yu', among: ['u_an', 'u_yu'] });
  tx('g_couple', 'u_an', { title: '電影票與爆米花', amount: 760, date: inMonth(-4), cat: '娛樂', payer: 'u_an', among: ['u_an', 'u_yu'] });
  tx('g_couple', 'u_an', { title: '礁溪民宿訂金', amount: 3000, date: inMonth(-2), cat: '旅遊', payer: 'u_an', among: ['u_an', 'u_yu'] });
  s.budgets.push({ id: id('bd'), groupId: 'g_couple', month, total: 6000, categories: { [cat('g_couple', 'expense', '餐飲')]: 2500 }, updatedBy: 'u_an', updatedAt: at(60 * 24 * 3) });

  const hotel = tx('g_japan', 'u_an', { title: '新宿飯店訂金', amount: 48000, currency: 'JPY', rate: 0.21, date: inMonth(-6), cat: '旅遊', payer: 'u_an', among: ['u_an', 'u_yu', 'u_wen'], note: '匯率為刷卡當日概估' });
  const flight = tx('g_japan', 'u_yu', { title: '來回機票', amount: 27600, date: inMonth(-5), cat: '交通', payer: 'u_yu', custom: { u_an: 9200, u_yu: 9200, u_wen: 9200 } });
  tx('g_japan', 'u_wen', { title: '網卡與保險', amount: 1350, date: inMonth(-1), cat: '其他', payer: 'u_wen', among: ['u_an', 'u_yu', 'u_wen'] });
  s.settlements.push({ id: id('st'), groupId: 'g_japan', fromUserId: 'u_wen', toUserId: 'u_yu', amount: 5000, note: '先還一部分機票', status: 'active', createdBy: 'u_wen', createdAt: at(60 * 24 * 2), cancelledAt: null, cancelledBy: null });
  trip.links = [{ type: 'transaction', id: hotel.id }, { type: 'transaction', id: flight.id }];

  tx('p_u_an', 'u_an', { title: `${Number(month.slice(5))}月薪資`, type: 'income', amount: 52000, date: `${month}-01` > today ? today : `${month}-01`, cat: '薪資', payer: 'u_an' });
  tx('p_u_an', 'u_an', { title: '午餐便當', amount: 120, date: today, cat: '餐飲', payer: 'u_an', among: ['u_an'] });
  tx('p_u_an', 'u_an', { title: '捷運儲值', amount: 500, date: inMonth(-2), cat: '交通', payer: 'u_an', among: ['u_an'] });
  tx('p_u_an', 'u_an', { title: '設計書籍', amount: 680, date: inMonth(-3), cat: '娛樂', payer: 'u_an', among: ['u_an'] });
  s.budgets.push({ id: id('bd'), groupId: 'p_u_an', month, total: 12000, categories: {}, updatedBy: 'u_an', updatedAt: at(60 * 24 * 3) });

  // ── 待辦 ──
  const task = (gid, by, o) => {
    const t = {
      id: id('tk'), groupId: gid, title: o.title, description: o.desc || '', assigneeId: o.who || null, dueDate: o.due ?? null,
      priority: o.priority || 'medium', repeat: o.repeat || 'none', categoryId: cat(gid, 'task', o.cat || '家務'),
      visibility: o.visibility || 'group', links: [], status: o.done ? 'done' : 'open', createdBy: by,
      createdAt: at(60 * 24 * 4), updatedAt: at(60 * 24 * 4), completedAt: o.done ? at(60 * 5) : null, completedBy: o.done ? o.who : null, spawnedNextId: null,
    };
    s.tasks.push(t);
    return t;
  };
  task('g_family', 'u_mom', { title: '倒垃圾與資源回收', who: 'u_ching', due: today, repeat: 'weekly', cat: '家務', desc: '週二、四、六垃圾車 19:40' });
  task('g_family', 'u_mom', { title: '繳第四台費用', who: 'u_dad', due: d(-2), repeat: 'monthly', cat: '帳單', priority: 'high' });
  task('g_family', 'u_mom', { title: '預約冷氣清洗', who: 'u_an', due: d(5), cat: '家務' });
  task('g_family', 'u_an', { title: '換客廳燈泡', who: 'u_dad', due: d(-1), cat: '家務', done: true });
  task('g_family', 'u_mom', { title: '整理年菜清單', who: 'u_mom', due: d(12), cat: '其他', priority: 'low' });
  task('g_couple', 'u_yu', { title: '確認宜蘭民宿入住時間', who: 'u_yu', due: d(3), cat: '其他' });
  task('g_couple', 'u_an', { title: '準備紀念日驚喜', who: 'u_an', due: d(8), cat: '其他', visibility: 'private', desc: '只有我看得到：訂花＋寫卡片' });
  task('g_japan', 'u_an', { title: '換日幣', who: 'u_wen', due: d(14), cat: '其他' });
  task('g_japan', 'u_an', { title: '線上辦理入境申報', who: 'u_an', due: d(18), cat: '其他', priority: 'high' });
  task('p_u_an', 'u_an', { title: '繳信用卡費', who: 'u_an', due: d(4), cat: '帳單', priority: 'high', repeat: 'monthly' });
  task('p_u_an', 'u_an', { title: '回覆房東續約', who: 'u_an', due: d(-1), cat: '其他' });

  const shop = (gid, by, name, qty, who, purchased = false) => s.shopping.push({
    id: id('sh'), groupId: gid, name, qty, note: '', assigneeId: who, purchased, purchasedBy: purchased ? who : null,
    purchasedAt: purchased ? at(60) : null, createdBy: by, createdAt: at(60 * 24), visibility: 'group',
  });
  shop('g_family', 'u_mom', '衛生紙', '2 串', 'u_an');
  shop('g_family', 'u_mom', '鮮奶', '2 瓶', 'u_mom');
  shop('g_family', 'u_ching', '洗碗精', '1 瓶', 'u_ching', true);
  shop('g_family', 'u_mom', '雞蛋', '1 盒', null);
  shop('g_couple', 'u_yu', '咖啡豆', '半磅', 'u_yu');
  shop('g_japan', 'u_wen', '旅行用轉接頭', '2 個', 'u_wen');

  // ── 資料卡 ──
  const info = (gid, by, o) => {
    const c = {
      id: id('in'), groupId: gid, type: o.type, title: o.title, content: o.content, dueDate: o.due || null,
      visibility: o.visibility || 'group', sensitive: !!o.sensitive, attachmentIds: [], links: o.links || [],
      createdBy: by, createdAt: at(60 * 24 * 10), updatedAt: at(60 * 24 * 10),
    };
    s.infoCards.push(c);
    return c;
  };
  info('g_family', 'u_mom', { type: 'account', title: '家裡 Wi-Fi', content: '網路名稱：Lin-Home-5G\n密碼：sunny-garden-2026', sensitive: true });
  info('g_family', 'u_dad', { type: 'warranty', title: '客廳冷氣保固', content: '品牌：（示範）\n購買日：2024/7/12\n保固 3 年，保固卡在電視櫃抽屜', due: '2027-07-12' });
  info('g_family', 'u_mom', { type: 'contact', title: '社區管理室', content: '電話：02-0000-0000（示範號碼）\n服務時間：08:00–22:00' });
  info('g_family', 'u_an', { type: 'bill', title: '房屋稅', content: '每年 5 月開徵，可用信用卡繳納', due: d(150), visibility: 'admins' });
  const booking = info('g_japan', 'u_an', { type: 'booking', title: '新宿飯店訂房', content: '確認碼：DEMO-4821\n入住：下午 3 點後\n地址：東京都新宿區（示範）', sensitive: true, links: [{ type: 'event', id: trip.id }] });
  info('g_japan', 'u_yu', { type: 'booking', title: '機票訂位代號', content: '訂位代號：DEMO7Q\n去程 08:50 起飛，回程 18:20 起飛', sensitive: true, links: [{ type: 'transaction', id: flight.id }] });
  info('g_japan', 'u_wen', { type: 'contact', title: '駐日代表處緊急電話', content: '出發前請自行查詢最新號碼並存到手機' });
  info('p_u_an', 'u_an', { type: 'account', title: '健保與保險資料', content: '保單放在書桌第二個抽屜', visibility: 'private', sensitive: true });
  trip.links.push({ type: 'info', id: booking.id });

  // ── 站內通知 ──
  const act = (gid, actor, text, recipients, minsAgo, refType = null, refId = null) => s.activities.push({
    id: id('act'), groupId: gid, actorId: actor, text, refType, refId, at: at(minsAgo), private: false, recipients, readBy: [],
  });
  act('g_family', 'u_mom', '陳美玲 新增了行程「媽媽回診」，並邀請你參加', ['u_an'], 90);
  act('g_couple', 'u_yu', '張哲宇 新增了支出「約會晚餐」NT$1,680', ['u_an'], 300);
  act('g_japan', 'u_wen', '黃筱雯 標記 黃筱雯 → 張哲宇 NT$5,000 已結清（僅為紀錄，App 未進行任何付款）', ['u_yu', 'u_an'], 60 * 24 * 2);
  act('g_family', 'u_ching', '林予晴 新增了支出「早餐材料」NT$456', ['u_an', 'u_mom', 'u_dad'], 30);
  s.activities.sort((a, b) => b.at.localeCompare(a.at));

  s.session = { userId: 'u_an', mode: 'demo' };
  s.prefs.u_an = { lastSpaceId: 'g_family' };
  return s;
}
