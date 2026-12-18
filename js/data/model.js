// 資料模型常數與標籤（全站共用）。
export const SCHEMA_VERSION = 1;

export const GROUP_COLORS = [
  { id: 'teal', label: '青綠', value: '#2f7568' },
  { id: 'rose', label: '玫瑰', value: '#a8475e' },
  { id: 'indigo', label: '靛藍', value: '#4f5aa0' },
  { id: 'amber', label: '琥珀', value: '#97580f' },
  { id: 'green', label: '草綠', value: '#4a7339' },
  { id: 'violet', label: '紫羅蘭', value: '#7a4f9c' },
  { id: 'slate', label: '暖灰', value: '#62574f' },
  { id: 'coral', label: '珊瑚', value: '#b04a2e' },
];
export const colorValue = (id) => (GROUP_COLORS.find((c) => c.id === id) || GROUP_COLORS[0]).value;

export const GROUP_ICONS = ['🏠', '💞', '✈️', '🏢', '🐾', '🎓', '🛒', '⛰️', '🍱', '🎉', '🧳', '🌱'];
export const PURPOSES = { family: '家人', couple: '伴侶', roommates: '室友', travel: '旅行', other: '其他' };

export const DEFAULT_CATEGORIES = {
  event: [['家庭', '🏠'], ['約會', '💞'], ['工作', '💼'], ['醫療', '🩺'], ['旅遊', '✈️'], ['家務', '🧹'], ['其他', '📌']],
  expense: [['餐飲', '🍜'], ['日用品', '🧴'], ['交通', '🚇'], ['居家', '🛋️'], ['水電瓦斯', '💡'], ['娛樂', '🎬'], ['旅遊', '✈️'], ['醫療', '🩺'], ['其他', '📦']],
  income: [['薪資', '💼'], ['家用', '🏠'], ['退款', '↩️'], ['其他', '💰']],
  task: [['家務', '🧹'], ['帳單', '🧾'], ['採買', '🛒'], ['其他', '📌']],
};
export const CATEGORY_KIND_LABEL = { event: '行程', expense: '支出', income: '收入', task: '待辦' };

export const RSVP = {
  pending: { label: '待回覆', icon: '…' },
  accepted: { label: '參加', icon: '✓' },
  declined: { label: '不參加', icon: '✕' },
};
export const REMINDERS = [
  [null, '不提醒'], [0, '開始時'], [10, '10 分鐘前'], [30, '30 分鐘前'], [60, '1 小時前'], [120, '2 小時前'], [1440, '1 天前'], [2880, '2 天前'],
];
export const reminderLabel = (m) => (REMINDERS.find(([v]) => v === m) || [null, '不提醒'])[1];

// 手機推播通知的偏好（存在 prefs.push，所有裝置共用；雲端 supabase/functions/push/logic.js 用同樣的預設值）
export const DEFAULT_PUSH_PREFS = { daily: true, dailyTime: '21:00', weekly: true, events: true };
export const PUSH_DAILY_TIMES = [['19:00', '晚上 7 點'], ['20:00', '晚上 8 點'], ['21:00', '晚上 9 點'], ['22:00', '晚上 10 點'], ['23:00', '晚上 11 點']];

export const PRIORITY = {
  high: { label: '高', icon: '▲' },
  medium: { label: '中', icon: '■' },
  low: { label: '低', icon: '▽' },
};
export const TASK_REPEAT = { none: '不重複', daily: '每天', weekly: '每週', monthly: '每月' };

export const VISIBILITY = {
  group: { label: '所有成員', hint: '群組內每位成員都看得到' },
  admins: { label: '管理員與我', hint: '只有群組管理員和建立者看得到' },
  private: { label: '只有我', hint: '只有你自己看得到，其他成員（含管理員）都看不到' },
};

export const INFO_TYPES = {
  address: { label: '地址', icon: '📍' },
  contact: { label: '聯絡資訊', icon: '📞' },
  booking: { label: '訂位／訂房', icon: '🎫' },
  warranty: { label: '保固', icon: '🛡️' },
  bill: { label: '繳費', icon: '🧾' },
  account: { label: '帳號資訊', icon: '🔑' },
  other: { label: '其他', icon: '🗂️' },
};

export const LINK_TYPES = {
  event: { label: '行程', icon: '📅' },
  transaction: { label: '帳目', icon: '💰' },
  task: { label: '待辦', icon: '☑️' },
  info: { label: '資料卡', icon: '🗂️' },
};

const ALPH = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function inviteCode() {
  let s = '';
  for (let i = 0; i < 6; i++) s += ALPH[Math.floor(Math.random() * ALPH.length)];
  return s;
}
let counter = 0;
// 新資料一律使用 UUID：本機與雲端（PostgreSQL uuid 欄位）都能直接使用，前端可先產生 id 做樂觀更新
export function uid() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  counter = (counter + 1) % 4096;
  const h = (n) => Array.from({ length: n }, () => Math.floor(Math.random() * 16).toString(16)).join('');
  return `${h(8)}-${h(4)}-4${h(3)}-${'89ab'[Math.floor(Math.random() * 4)]}${h(3)}-${h(8)}${counter.toString(16).padStart(4, '0')}`;
}

export function defaultCategories(groupId, { stableIds = false } = {}) {
  const out = [];
  for (const [kind, list] of Object.entries(DEFAULT_CATEGORIES)) {
    list.forEach(([name, icon], i) => out.push({ id: stableIds ? `cat_${groupId}_${kind}_${i}` : uid(), groupId, kind, name, icon, sort: i + 1 }));
  }
  return out;
}

export function emptyState() {
  return {
    schemaVersion: SCHEMA_VERSION, session: null, users: [], groups: [], members: [], categories: [],
    events: [], transactions: [], settlements: [], budgets: [], tasks: [], shopping: [], infoCards: [],
    attachments: [], activities: [], prefs: {},
  };
}

export function personalSpace(userId, at) {
  return {
    id: `p_${userId}`, kind: 'personal', name: '個人空間', icon: '🔒', color: 'slate', purpose: 'other',
    createdAt: at, createdBy: userId, archived: false, archivedAt: null, inviteCode: null,
    settings: { membersCanEditAll: false },
  };
}
