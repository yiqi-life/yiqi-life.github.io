// 資料存取層：UI 只透過這裡讀寫資料。每次讀寫都會檢查「目前使用者是否為群組成員」與「可見範圍」。
// 注意：這是單機示範版，權限檢查在前端執行；正式產品必須在伺服器端再做一次同樣的檢查。
import {
  addDays, addMonthsClamp, addMonthStr, fmtShort, isValidDate, isValidTime, monthEnd, monthOf, nowParts, taipeiToEpoch, diffDays,
} from '../lib/dates.js?v=fbe633cf92';
import { CURRENCIES, BASE_CURRENCY, convertToBase, formatMoney, parseAmount } from '../lib/money.js?v=fbe633cf92';
import { expandEvent, isOccurrence, FREQ_LABEL } from './recurrence.js?v=fbe633cf92';
import { buildSplits, budgetStatus, computeBalances, monthSummary, suggestTransfers, splitsInBase } from './finance.js?v=fbe633cf92';
import {
  GROUP_COLORS, GROUP_ICONS, PURPOSES, RSVP, REMINDERS, PRIORITY, TASK_REPEAT, VISIBILITY, INFO_TYPES, LINK_TYPES,
  defaultCategories, emptyState, inviteCode, personalSpace, uid, SCHEMA_VERSION, DEFAULT_PUSH_PREFS, PUSH_DAILY_TIMES,
} from './model.js?v=fbe633cf92';
import { StorageError } from './store.js?v=fbe633cf92';

export { StorageError };
export class AccessError extends Error { constructor(m) { super(m); this.name = 'AccessError'; } }
export class ValidationError extends Error {
  constructor(m, fields = {}) { super(m); this.name = 'ValidationError'; this.fields = fields; }
}

const MAX_ATTACHMENT_CHARS = 900_000; // 約 650KB 的檔案內容（base64）

function fail(fields, message = '請修正標示的欄位') {
  if (Object.keys(fields).length) throw new ValidationError(message, fields);
}
const str = (v) => (typeof v === 'string' ? v.trim() : '');
function textField(errors, key, value, { label, required = false, max = 200 }) {
  const v = str(value);
  if (required && !v) errors[key] = `請輸入${label}`;
  else if (v.length > max) errors[key] = `${label}請在 ${max} 字以內`;
  return v;
}

export function createRepo({ store, clock = () => new Date(), buildSeed = null }) {
  let state = null;
  let loadError = null;
  try { state = store.load(); } catch (e) { loadError = e; }
  if (state && state.schemaVersion !== SCHEMA_VERSION) { loadError = new StorageError('本機資料版本不相容，請重設資料'); state = null; }

  const listeners = new Set();
  const emit = () => listeners.forEach((f) => f());
  const iso = () => clock().toISOString();
  const today = () => nowParts(clock()).date;
  const me = () => state?.session?.userId;

  function commit(fn) {
    const snap = JSON.stringify(state);
    let result;
    try {
      result = fn();
      store.save(state);
    } catch (e) {
      state = JSON.parse(snap);
      throw e;
    }
    emit();
    return result;
  }

  // ───────── 權限 ─────────
  const group = (id) => state.groups.find((g) => g.id === id);
  const membership = (gid, userId = me()) => state.members.find((m) => m.groupId === gid && m.userId === userId);
  const memberIds = (gid) => state.members.filter((m) => m.groupId === gid).map((m) => m.userId);
  const isAdmin = (gid) => membership(gid)?.role === 'admin';

  function requireMember(gid) {
    const g = group(gid); const m = g && membership(gid);
    if (!g || !m) throw new AccessError('你不是這個群組的成員，無法存取其中的資料');
    return { g, m };
  }
  function requireWritable(gid) {
    const r = requireMember(gid);
    if (r.g.archived) throw new AccessError('這個群組已封存，資料為唯讀。如需修改，請管理員先取消封存。');
    return r;
  }
  function requireAdmin(gid, { allowArchived = false } = {}) {
    const r = allowArchived ? requireMember(gid) : requireWritable(gid);
    if (r.m.role !== 'admin') throw new AccessError('只有群組管理員可以執行這個操作');
    return r;
  }
  function canSee(rec) {
    const m = membership(rec.groupId);
    if (!m) return false;
    const v = rec.visibility || 'group';
    if (v === 'group') return true;
    if (v === 'admins') return m.role === 'admin' || rec.createdBy === me();
    return rec.createdBy === me();
  }
  function canEdit(rec, kind) {
    if (!canSee(rec) || group(rec.groupId).archived) return false;
    if (isAdmin(rec.groupId) || rec.createdBy === me()) return true;
    const open = !!group(rec.groupId).settings.membersCanEditAll && (rec.visibility || 'group') === 'group';
    if (kind === 'transaction') return open && rec.payerId === me();
    if (kind === 'event' || kind === 'task' || kind === 'shopping') return open;
    return false;
  }
  function canDelete(rec) {
    return canSee(rec) && !group(rec.groupId).archived && (isAdmin(rec.groupId) || rec.createdBy === me());
  }
  function find(coll, id) {
    const r = state[coll].find((x) => x.id === id);
    if (!r || !canSee(r)) throw new AccessError('找不到這筆資料，或你沒有檢視權限');
    return r;
  }
  function requireEdit(rec, kind) {
    if (!canEdit(rec, kind)) throw new AccessError(group(rec.groupId).archived ? '這個群組已封存，資料為唯讀' : '你沒有編輯這筆資料的權限（可請建立者或管理員協助）');
  }
  function requireDelete(rec) {
    if (!canDelete(rec)) throw new AccessError(group(rec.groupId).archived ? '這個群組已封存，資料為唯讀' : '只有建立者或管理員可以刪除這筆資料');
  }
  const userName = (id) => state.users.find((u) => u.id === id)?.name || '已離開的成員';

  function log(gid, text, { refType = null, refId = null, notify = [], priv = false } = {}) {
    const members = new Set(memberIds(gid));
    state.activities.unshift({
      id: uid('act'), groupId: gid, actorId: me(), text, refType, refId, at: iso(), private: priv,
      recipients: priv ? [] : [...new Set(notify)].filter((u) => u !== me() && members.has(u)),
      readBy: [],
    });
    if (state.activities.length > 500) state.activities.length = 500;
  }

  function checkMember(gid, userId, errors, key, label) {
    if (userId && !membership(gid, userId)) errors[key] = `${label}必須是這個群組的成員`;
  }
  function checkCategory(gid, kind, id, errors, key = 'categoryId') {
    if (!id) { errors[key] = '請選擇分類'; return; }
    const c = state.categories.find((x) => x.id === id);
    if (!c || c.groupId !== gid || c.kind !== kind) errors[key] = '分類不存在於這個群組';
  }
  function checkVisibility(v, allowed, errors) {
    const val = v || allowed[0];
    if (!allowed.includes(val)) errors.visibility = '可見範圍不正確';
    return val;
  }
  const COLL = { event: 'events', transaction: 'transactions', task: 'tasks', info: 'infoCards' };
  function normalizeLinks(gid, links, self, errors) {
    const out = [];
    for (const l of links || []) {
      const coll = COLL[l?.type];
      const rec = coll && state[coll].find((x) => x.id === l.id);
      if (!rec || rec.groupId !== gid || !canSee(rec)) { errors.links = '關聯項目必須是同一個群組中你看得到的資料'; continue; }
      if (self && l.type === self.type && l.id === self.id) continue;
      if (!out.some((o) => o.type === l.type && o.id === l.id)) out.push({ type: l.type, id: l.id });
    }
    return out;
  }
  function checkAttachments(gid, ids, errors) {
    for (const id of ids || []) {
      const a = state.attachments.find((x) => x.id === id);
      if (!a || a.groupId !== gid || !canSee(a)) errors.attachments = '附件不存在或無法存取';
    }
    return [...new Set(ids || [])];
  }
  function syncAttachments(ids, visibility) {
    for (const a of state.attachments) if (ids.includes(a.id)) a.visibility = visibility;
  }
  function dropAttachments(ids) {
    const used = new Set();
    for (const c of ['transactions', 'infoCards']) for (const r of state[c]) (r.attachmentIds || []).forEach((x) => used.add(x));
    state.attachments = state.attachments.filter((a) => !ids.includes(a.id) || used.has(a.id));
  }
  function unlinkEverywhere(type, id) {
    for (const c of Object.values(COLL)) for (const r of state[c]) if (r.links) r.links = r.links.filter((l) => !(l.type === type && l.id === id));
  }

  // ───────── 工作階段與帳號 ─────────
  const api = {
    get loadError() { return loadError; },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    reloadFromStore() {
      try { state = store.load(); loadError = null; } catch (e) { loadError = e; }
      emit();
    },
    isReady: () => !!(state && state.session && state.users.some((u) => u.id === me())),
    mode: () => state?.session?.mode || null,
    today,
    now: () => clock(),
    get store() { return store; },

    initDemo() {
      if (!buildSeed) throw new Error('沒有示範資料產生器');
      const next = buildSeed({ today: today(), now: iso() });
      const snap = state;
      state = next;
      try { store.save(state); } catch (e) { state = snap; throw e; }
      loadError = null; emit();
    },
    initLocal(name) {
      const errors = {};
      const n = textField(errors, 'name', name, { label: '你的稱呼', required: true, max: 20 });
      fail(errors);
      const s = emptyState();
      const u = { id: uid('u'), name: n, avatar: n.slice(0, 1), color: 'teal', createdAt: iso() };
      s.users.push(u);
      const p = personalSpace(u.id, iso());
      s.groups.push(p);
      s.members.push({ id: uid('m'), groupId: p.id, userId: u.id, role: 'admin', joinedAt: iso() });
      s.categories.push(...defaultCategories(p.id));
      s.session = { userId: u.id, mode: 'local' };
      const snap = state; state = s;
      try { store.save(state); } catch (e) { state = snap; throw e; }
      loadError = null; emit();
    },
    clearAll() { store.clear(); state = null; loadError = null; emit(); },

    currentUser() { return state.users.find((u) => u.id === me()); },
    getUser(id) { return state.users.find((u) => u.id === id) || { id, name: '已離開的成員', avatar: '?', color: 'slate' }; },
    userName,
    demoUsers() { return api.mode() === 'demo' ? state.users.map((u) => ({ ...u })) : []; },
    switchUser(userId) {
      if (api.mode() !== 'demo') throw new AccessError('只有示範模式可以切換身分');
      if (!state.users.some((u) => u.id === userId)) throw new ValidationError('找不到這個示範帳號');
      return commit(() => { state.session.userId = userId; });
    },
    updateProfile({ name, avatar, color }) {
      const errors = {};
      const n = textField(errors, 'name', name, { label: '名稱', required: true, max: 20 });
      const a = textField(errors, 'avatar', avatar, { label: '頭像文字', max: 4 }) || n.slice(0, 1);
      if (color && !GROUP_COLORS.some((c) => c.id === color)) errors.color = '顏色不正確';
      fail(errors);
      return commit(() => { Object.assign(api.currentUser(), { name: n, avatar: a, color: color || api.currentUser().color }); });
    },

    getPrefs() {
      const saved = state.prefs[me()] || {};
      return {
        weekStart: 0, defaultReminder: 30, defaultVisibility: 'group', currency: 'TWD',
        browserNotify: false, maskSensitive: true, lastSpaceId: null, firedReminders: [],
        ...saved,
        push: { ...DEFAULT_PUSH_PREFS, ...(saved.push && typeof saved.push === 'object' ? saved.push : {}) },
        // 預設明亮配色；只有使用者在設定裡自己選過外觀，才採用他的選擇（舊資料裡順帶存下的「跟隨系統」不算）
        theme: saved.themeSet ? saved.theme : 'light',
      };
    },
    updatePrefs(patch) {
      const p = api.getPrefs();
      const errors = {};
      if ('weekStart' in patch && ![0, 1].includes(patch.weekStart)) errors.weekStart = '週起始日不正確';
      if ('theme' in patch && !['system', 'light', 'dark'].includes(patch.theme)) errors.theme = '主題不正確';
      if ('currency' in patch && !CURRENCIES[patch.currency]) errors.currency = '幣別不正確';
      if ('defaultReminder' in patch && !REMINDERS.some(([v]) => v === patch.defaultReminder)) errors.defaultReminder = '提醒時間不正確';
      if ('defaultVisibility' in patch && !['group', 'private'].includes(patch.defaultVisibility)) errors.defaultVisibility = '可見範圍不正確';
      if ('push' in patch) {
        const pp = patch.push;
        const okBool = (k) => !(k in pp) || typeof pp[k] === 'boolean';
        if (!pp || typeof pp !== 'object' || Object.keys(pp).some((k) => !(k in DEFAULT_PUSH_PREFS)) || !['daily', 'weekly', 'events'].every(okBool)
          || ('dailyTime' in pp && !PUSH_DAILY_TIMES.some(([t]) => t === pp.dailyTime))) errors.push = '通知設定不正確';
      }
      fail(errors);
      return commit(() => { state.prefs[me()] = { ...p, ...patch, ...('theme' in patch ? { themeSet: true } : {}) }; });
    },
    rememberSpace(id) {
      if (!membership(id) || api.getPrefs().lastSpaceId === id) return;
      try { commit(() => { state.prefs[me()] = { ...api.getPrefs(), lastSpaceId: id }; }); } catch { /* 記住上次空間失敗不影響使用 */ }
    },

    // ───────── 群組 ─────────
    listSpaces({ includeArchived = true } = {}) {
      return state.groups
        .filter((g) => membership(g.id) && (includeArchived || !g.archived))
        .map((g) => ({ ...g, role: membership(g.id).role, memberCount: memberIds(g.id).length }))
        .sort((a, b) => (a.kind === 'personal' ? -1 : b.kind === 'personal' ? 1 : (a.archived - b.archived) || a.createdAt.localeCompare(b.createdAt)));
    },
    getSpace(id) {
      const { g, m } = requireMember(id);
      return { ...g, role: m.role, memberCount: memberIds(id).length };
    },
    defaultSpaceId() {
      const last = api.getPrefs().lastSpaceId;
      if (last && membership(last) && !group(last).archived) return last;
      const spaces = api.listSpaces({ includeArchived: false });
      return spaces.find((g) => g.kind !== 'personal')?.id || spaces.find((g) => g.kind === 'personal')?.id;
    },
    isAdmin: (gid) => isAdmin(gid),
    canEdit: (rec, kind) => canEdit(rec, kind),
    canDelete: (rec) => canDelete(rec),

    createGroup(data) {
      const errors = {};
      const name = textField(errors, 'name', data.name, { label: '群組名稱', required: true, max: 20 });
      const icon = data.icon || '🏠';
      if (!GROUP_ICONS.includes(icon)) errors.icon = '請選擇圖示';
      const color = data.color || 'teal';
      if (!GROUP_COLORS.some((c) => c.id === color)) errors.color = '請選擇主題色';
      const purpose = data.purpose || 'other';
      if (!PURPOSES[purpose]) errors.purpose = '請選擇用途';
      const description = textField(errors, 'description', data.description, { label: '說明', max: 100 });
      fail(errors);
      return commit(() => {
        const g = {
          id: uid('g'), kind: 'group', name, icon, color, purpose, description, createdAt: iso(), createdBy: me(),
          archived: false, archivedAt: null, inviteCode: inviteCode(), settings: { membersCanEditAll: true },
        };
        state.groups.push(g);
        state.members.push({ id: uid('m'), groupId: g.id, userId: me(), role: 'admin', joinedAt: iso() });
        state.categories.push(...defaultCategories(g.id));
        log(g.id, `${userName(me())} 建立了群組「${name}」`);
        return g;
      });
    },
    updateGroup(id, data) {
      const { g } = requireAdmin(id);
      if (g.kind === 'personal') throw new AccessError('個人空間無法修改群組設定');
      const errors = {};
      const name = textField(errors, 'name', data.name ?? g.name, { label: '群組名稱', required: true, max: 20 });
      const description = textField(errors, 'description', data.description ?? g.description, { label: '說明', max: 100 });
      if (data.icon && !GROUP_ICONS.includes(data.icon)) errors.icon = '請選擇圖示';
      if (data.color && !GROUP_COLORS.some((c) => c.id === data.color)) errors.color = '請選擇主題色';
      if (data.purpose && !PURPOSES[data.purpose]) errors.purpose = '請選擇用途';
      fail(errors);
      return commit(() => {
        Object.assign(g, { name, description, icon: data.icon || g.icon, color: data.color || g.color, purpose: data.purpose || g.purpose });
        if ('membersCanEditAll' in data) g.settings.membersCanEditAll = !!data.membersCanEditAll;
        log(id, `${userName(me())} 更新了群組設定`, { notify: memberIds(id) });
      });
    },
    archiveGroup(id) {
      const { g } = requireAdmin(id);
      if (g.kind === 'personal') throw new AccessError('個人空間無法封存');
      return commit(() => {
        g.archived = true; g.archivedAt = iso();
        log(id, `${userName(me())} 封存了群組「${g.name}」，資料改為唯讀`, { notify: memberIds(id) });
      });
    },
    unarchiveGroup(id) {
      const { g } = requireAdmin(id, { allowArchived: true });
      return commit(() => {
        g.archived = false; g.archivedAt = null;
        log(id, `${userName(me())} 取消封存「${g.name}」`, { notify: memberIds(id) });
      });
    },
    listMembers(gid) {
      requireMember(gid);
      return state.members.filter((m) => m.groupId === gid)
        .map((m) => ({ ...m, user: api.getUser(m.userId) }))
        .sort((a, b) => (a.role === b.role ? a.joinedAt.localeCompare(b.joinedAt) : a.role === 'admin' ? -1 : 1));
    },
    memberIds: (gid) => { requireMember(gid); return memberIds(gid); },
    setRole(gid, userId, role) {
      requireAdmin(gid);
      if (!['admin', 'member'].includes(role)) throw new ValidationError('角色不正確');
      const m = membership(gid, userId);
      if (!m) throw new ValidationError('找不到這位成員');
      const admins = state.members.filter((x) => x.groupId === gid && x.role === 'admin');
      if (role === 'member' && m.role === 'admin' && admins.length === 1) throw new ValidationError('群組至少需要一位管理員，請先指定其他管理員');
      return commit(() => {
        m.role = role;
        log(gid, `${userName(me())} 將 ${userName(userId)} 設為${role === 'admin' ? '管理員' : '一般成員'}`, { notify: [userId] });
      });
    },
    removeMember(gid, userId) {
      const { g } = requireAdmin(gid);
      if (userId === me()) throw new ValidationError('要離開群組，請使用「退出群組」');
      if (!membership(gid, userId)) throw new ValidationError('找不到這位成員');
      return commit(() => {
        state.members = state.members.filter((m) => !(m.groupId === gid && m.userId === userId));
        log(gid, `${userName(me())} 將 ${userName(userId)} 移出「${g.name}」`, { notify: memberIds(gid) });
      });
    },
    leaveGroup(gid) {
      const { g, m } = requireMember(gid);
      if (g.kind === 'personal') throw new ValidationError('個人空間無法退出');
      const all = state.members.filter((x) => x.groupId === gid);
      if (all.length === 1) throw new ValidationError('你是唯一的成員，無法退出。若不再使用，可以封存這個群組。');
      if (m.role === 'admin' && all.filter((x) => x.role === 'admin').length === 1) {
        throw new ValidationError('你是唯一的管理員，請先將其他成員設為管理員再退出');
      }
      return commit(() => {
        log(gid, `${userName(me())} 退出了「${g.name}」`, { notify: memberIds(gid) });
        state.members = state.members.filter((x) => x !== m);
        const p = state.prefs[me()];
        if (p && p.lastSpaceId === gid) p.lastSpaceId = null;
      });
    },
    regenerateInvite(gid) {
      const { g } = requireAdmin(gid);
      if (g.kind === 'personal') throw new AccessError('個人空間無法邀請成員');
      return commit(() => { g.inviteCode = inviteCode(); log(gid, `${userName(me())} 重新產生了邀請碼，舊邀請碼已失效`); return g.inviteCode; });
    },
    previewInvite(code) {
      const c = str(code).toUpperCase();
      const g = state.groups.find((x) => x.kind === 'group' && x.inviteCode && x.inviteCode === c);
      if (!g) return null;
      return { id: g.id, name: g.name, icon: g.icon, color: g.color, archived: g.archived, memberCount: memberIds(g.id).length, alreadyMember: !!membership(g.id) };
    },
    joinByCode(code) {
      const p = api.previewInvite(code);
      if (!p) throw new ValidationError('邀請碼無效或已失效（示範模式中，邀請碼只在這台裝置的資料內有效）', { code: '邀請碼無效' });
      if (p.alreadyMember) throw new ValidationError('你已經是這個群組的成員', { code: '你已經是成員' });
      if (p.archived) throw new ValidationError('這個群組已封存，暫時無法加入', { code: '群組已封存' });
      return commit(() => {
        state.members.push({ id: uid('m'), groupId: p.id, userId: me(), role: 'member', joinedAt: iso() });
        log(p.id, `${userName(me())} 透過邀請碼加入了群組`, { notify: memberIds(p.id) });
        return p.id;
      });
    },

    // ───────── 分類 ─────────
    listCategories(gid, kind) {
      requireMember(gid);
      return state.categories.filter((c) => c.groupId === gid && (!kind || c.kind === kind));
    },
    category(id) { return state.categories.find((c) => c.id === id) || { id, name: '未分類', icon: '•' }; },
    createCategory(gid, kind, { name, icon }) {
      requireWritable(gid);
      const errors = {};
      const n = textField(errors, 'name', name, { label: '分類名稱', required: true, max: 10 });
      if (!['event', 'expense', 'income', 'task'].includes(kind)) errors.kind = '分類類型不正確';
      if (state.categories.some((c) => c.groupId === gid && c.kind === kind && c.name === n)) errors.name = '已有同名分類';
      fail(errors);
      return commit(() => {
        const c = { id: uid('cat'), groupId: gid, kind, name: n, icon: str(icon).slice(0, 4) || '🏷️' };
        state.categories.push(c);
        return c;
      });
    },
    deleteCategory(id) {
      const c = state.categories.find((x) => x.id === id);
      if (!c) throw new ValidationError('找不到分類');
      requireAdmin(c.groupId);
      const siblings = state.categories.filter((x) => x.groupId === c.groupId && x.kind === c.kind && x.id !== id);
      const fallback = siblings.find((x) => x.name === '其他') || siblings[0];
      if (!fallback) throw new ValidationError('每種類型至少需要保留一個分類');
      return commit(() => {
        const coll = c.kind === 'event' ? 'events' : c.kind === 'task' ? 'tasks' : 'transactions';
        let moved = 0;
        for (const r of state[coll]) if (r.categoryId === id) { r.categoryId = fallback.id; moved++; }
        for (const b of state.budgets) if (b.categories?.[id] != null) delete b.categories[id];
        state.categories = state.categories.filter((x) => x.id !== id);
        return { moved, fallback };
      });
    },

    // ───────── 行事曆 ─────────
    listOccurrences(gid, from, to, { categoryId = '', memberId = '', status = 'all' } = {}) {
      requireMember(gid);
      const out = [];
      for (const ev of state.events) {
        if (ev.groupId !== gid || !canSee(ev)) continue;
        if (categoryId && ev.categoryId !== categoryId) continue;
        if (memberId && ev.createdBy !== memberId && !ev.participants.some((p) => p.userId === memberId)) continue;
        for (const o of expandEvent(ev, from, to)) {
          if (status === 'active' && o.cancelled) continue;
          if (status === 'cancelled' && !o.cancelled) continue;
          out.push(o);
        }
      }
      return out.sort((a, b) => a.date.localeCompare(b.date)
        || (b.event.allDay - a.event.allDay) || (a.event.startTime || '').localeCompare(b.event.startTime || ''));
    },
    occurrenceState(o) {
      const t = nowParts(clock());
      if (o.cancelled) return 'cancelled';
      const endKey = `${o.endDate} ${o.event.allDay ? '23:59' : o.event.endTime}`;
      return endKey < `${t.date} ${t.time}` ? 'past' : 'upcoming';
    },
    getEvent(id) { return find('events', id); },
    createEvent(gid, data) {
      requireWritable(gid);
      const ev = normalizeEvent(gid, data, null);
      return commit(() => {
        const rec = {
          ...ev, id: uid('ev'), groupId: gid, createdBy: me(), createdAt: iso(), updatedAt: iso(), updatedBy: me(),
          exdates: [], cancelledDates: [], seriesId: null, originalDate: null, status: 'active',
        };
        rec.participants = ev.participantIds.map((userId) => ({ userId, status: userId === me() ? 'accepted' : 'pending' }));
        delete rec.participantIds;
        state.events.push(rec);
        const others = rec.participants.map((p) => p.userId);
        log(gid, `${userName(me())} 新增了行程「${rec.title}」（${fmtShort(rec.startDate)}）${others.some((u) => u !== me()) ? '，並邀請你參加' : ''}`, {
          refType: 'event', refId: rec.id, notify: others, priv: rec.visibility === 'private',
        });
        return rec;
      });
    },
    /** scope: 'series' 修改整個系列；'occurrence' 只修改這次（需提供 occurrenceDate） */
    updateEvent(id, data, { scope = 'series', occurrenceDate = null } = {}) {
      const ev = find('events', id);
      requireEdit(ev, 'event');
      const recurring = ev.recurrence.freq !== 'none';
      if (recurring && scope === 'series' && occurrenceDate && isValidDate(data.startDate) && isValidDate(data.endDate || data.startDate)) {
        // 表單顯示的是「這一次」的日期；修改整個系列時，把位移量套用到系列的起始日
        const shift = diffDays(occurrenceDate, data.startDate);
        const span = diffDays(data.startDate, data.endDate || data.startDate);
        const start = addDays(ev.startDate, shift);
        data = { ...data, startDate: start, endDate: addDays(start, span) };
      }
      const next = normalizeEvent(ev.groupId, data, ev);
      if (scope === 'occurrence' && recurring) {
        if (!occurrenceDate || !isOccurrence(ev, occurrenceDate)) throw new ValidationError('找不到要修改的這一次行程');
        return commit(() => {
          const rec = {
            ...next, id: uid('ev'), groupId: ev.groupId, createdBy: ev.createdBy, createdAt: iso(), updatedAt: iso(), updatedBy: me(),
            exdates: [], cancelledDates: [], seriesId: ev.id, originalDate: occurrenceDate, status: 'active',
            recurrence: { freq: 'none', until: null },
          };
          rec.participants = mergeParticipants(ev.participants, next.participantIds, false);
          delete rec.participantIds;
          ev.exdates.push(occurrenceDate);
          state.events.push(rec);
          const notified = rec.participants.map((p) => p.userId).filter((u) => u !== me());
          log(ev.groupId, `${userName(me())} 修改了「${ev.title}」${fmtShort(occurrenceDate)} 這一次：${describeChange(ev, rec, occurrenceDate)}`, {
            refType: 'event', refId: rec.id, notify: notified, priv: rec.visibility === 'private',
          });
          return { event: rec, notified };
        });
      }
      return commit(() => {
        const timeChanged = ['startDate', 'endDate', 'startTime', 'endTime', 'allDay'].some((k) => ev[k] !== next[k]);
        const summary = describeChange(ev, next);
        const participants = mergeParticipants(ev.participants, next.participantIds, timeChanged);
        Object.assign(ev, next, { participants, updatedAt: iso(), updatedBy: me() });
        delete ev.participantIds;
        if (next.recurrence.freq === 'none') { ev.exdates = []; ev.cancelledDates = []; }
        const notified = participants.map((p) => p.userId).filter((u) => u !== me());
        log(ev.groupId, `${userName(me())} 修改了行程「${ev.title}」：${summary}${timeChanged && notified.length ? '（時間變更，請重新回覆）' : ''}`, {
          refType: 'event', refId: ev.id, notify: notified, priv: ev.visibility === 'private',
        });
        return { event: ev, notified };
      });
    },
    setEventCancelled(id, cancelled, { scope = 'series', occurrenceDate = null } = {}) {
      const ev = find('events', id);
      requireEdit(ev, 'event');
      return commit(() => {
        const when = scope === 'occurrence' && ev.recurrence.freq !== 'none' ? occurrenceDate : null;
        if (when) {
          ev.cancelledDates = ev.cancelledDates.filter((d) => d !== when);
          if (cancelled) ev.cancelledDates.push(when);
        } else {
          ev.status = cancelled ? 'cancelled' : 'active';
        }
        const notified = ev.participants.map((p) => p.userId);
        log(ev.groupId, `${userName(me())} ${cancelled ? '取消' : '恢復'}了行程「${ev.title}」${when ? `（${fmtShort(when)} 這一次）` : ''}`, {
          refType: 'event', refId: ev.id, notify: notified, priv: ev.visibility === 'private',
        });
        return { notified: notified.filter((u) => u !== me()) };
      });
    },
    deleteEvent(id, { scope = 'series', occurrenceDate = null } = {}) {
      const ev = find('events', id);
      requireDelete(ev);
      return commit(() => {
        if (scope === 'occurrence' && ev.recurrence.freq !== 'none') {
          ev.exdates.push(occurrenceDate);
          log(ev.groupId, `${userName(me())} 刪除了「${ev.title}」${fmtShort(occurrenceDate)} 這一次`, { refType: 'event', refId: ev.id, notify: ev.participants.map((p) => p.userId), priv: ev.visibility === 'private' });
          return;
        }
        const ids = new Set([ev.id, ...state.events.filter((e) => e.seriesId === ev.id).map((e) => e.id)]);
        state.events = state.events.filter((e) => !ids.has(e.id));
        ids.forEach((x) => unlinkEverywhere('event', x));
        log(ev.groupId, `${userName(me())} 刪除了行程「${ev.title}」`, { notify: ev.participants.map((p) => p.userId), priv: ev.visibility === 'private' });
      });
    },
    respondEvent(id, status) {
      const ev = find('events', id);
      if (!RSVP[status]) throw new ValidationError('回覆狀態不正確');
      if (group(ev.groupId).archived) throw new AccessError('這個群組已封存，資料為唯讀');
      const p = ev.participants.find((x) => x.userId === me());
      if (!p) throw new AccessError('你不是這個行程的參與者');
      return commit(() => {
        p.status = status; p.respondedAt = iso();
        log(ev.groupId, `${userName(me())} 回覆「${ev.title}」：${RSVP[status].label}`, { refType: 'event', refId: ev.id, notify: [ev.createdBy], priv: ev.visibility === 'private' });
      });
    },

    // ───────── 帳目 ─────────
    listTransactions(gid, { month = '', categoryId = '', payerId = '', memberId = '', type = '' } = {}) {
      requireMember(gid);
      return state.transactions
        .filter((t) => t.groupId === gid && canSee(t)
          && (!month || t.date.startsWith(month)) && (!categoryId || t.categoryId === categoryId)
          && (!payerId || t.payerId === payerId) && (!type || t.type === type)
          && (!memberId || t.payerId === memberId || t.splits.some((s) => s.userId === memberId)))
        .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
    },
    getTransaction(id) { return find('transactions', id); },
    createTransaction(gid, data) {
      requireWritable(gid);
      const tx = normalizeTx(gid, data, null);
      return commit(() => {
        const rec = { ...tx, id: uid('tx'), groupId: gid, createdBy: me(), createdAt: iso(), updatedAt: iso() };
        state.transactions.push(rec);
        syncAttachments(rec.attachmentIds, rec.visibility);
        log(gid, `${userName(me())} 新增了${rec.type === 'income' ? '收入' : '支出'}「${rec.title}」${formatMoney(rec.amount, rec.currency)}`, {
          refType: 'transaction', refId: rec.id, notify: [rec.payerId, ...rec.splits.map((s) => s.userId)],
        });
        return rec;
      });
    },
    updateTransaction(id, data) {
      const tx = find('transactions', id);
      requireEdit(tx, 'transaction');
      const next = normalizeTx(tx.groupId, data, tx);
      return commit(() => {
        const removed = (tx.attachmentIds || []).filter((a) => !next.attachmentIds.includes(a));
        Object.assign(tx, next, { updatedAt: iso(), updatedBy: me() });
        syncAttachments(tx.attachmentIds, tx.visibility);
        dropAttachments(removed);
        log(tx.groupId, `${userName(me())} 修改了帳目「${tx.title}」`, { refType: 'transaction', refId: tx.id, notify: [tx.payerId, ...tx.splits.map((s) => s.userId)] });
        return tx;
      });
    },
    deleteTransaction(id) {
      const tx = find('transactions', id);
      requireDelete(tx);
      return commit(() => {
        state.transactions = state.transactions.filter((t) => t !== tx);
        dropAttachments(tx.attachmentIds || []);
        unlinkEverywhere('transaction', id);
        log(tx.groupId, `${userName(me())} 刪除了帳目「${tx.title}」${formatMoney(tx.amount, tx.currency)}`, { notify: [tx.payerId, ...tx.splits.map((s) => s.userId)] });
      });
    },
    balances(gid) {
      requireMember(gid);
      const txs = state.transactions.filter((t) => t.groupId === gid && canSee(t));
      const st = state.settlements.filter((s) => s.groupId === gid);
      const list = computeBalances(txs, st, memberIds(gid));
      return { balances: list, suggestions: suggestTransfers(list) };
    },
    listSettlements(gid) {
      requireMember(gid);
      return state.settlements.filter((s) => s.groupId === gid).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },
    createSettlement(gid, { fromUserId, toUserId, amount, note }) {
      requireWritable(gid);
      const errors = {};
      const amt = typeof amount === 'number' ? { ok: Number.isInteger(amount) && amount > 0, value: amount, error: '金額需大於 0' } : parseAmount(amount, 'TWD');
      if (!amt.ok) errors.amount = amt.error;
      if (!membership(gid, fromUserId) && !state.transactions.some((t) => t.groupId === gid && (t.payerId === fromUserId || t.splits.some((s) => s.userId === fromUserId)))) errors.fromUserId = '付款人不在這個群組';
      if (!toUserId || fromUserId === toUserId) errors.toUserId = '收款人需為另一位成員';
      if (!isAdmin(gid) && me() !== fromUserId && me() !== toUserId) errors.fromUserId = '只有付款人、收款人或管理員可以標記結清';
      const n = textField(errors, 'note', note, { label: '備註', max: 100 });
      fail(errors);
      return commit(() => {
        const s = { id: uid('st'), groupId: gid, fromUserId, toUserId, amount: amt.value, note: n, status: 'active', createdBy: me(), createdAt: iso(), cancelledAt: null, cancelledBy: null };
        state.settlements.push(s);
        log(gid, `${userName(me())} 標記 ${userName(fromUserId)} → ${userName(toUserId)} ${formatMoney(s.amount)} 已結清`, { refType: 'settlement', refId: s.id, notify: [fromUserId, toUserId] });
        return s;
      });
    },
    cancelSettlement(id) {
      const s = state.settlements.find((x) => x.id === id);
      if (!s) throw new ValidationError('找不到結清紀錄');
      requireWritable(s.groupId);
      if (!isAdmin(s.groupId) && me() !== s.fromUserId && me() !== s.toUserId) throw new AccessError('只有付款人、收款人或管理員可以取消結清');
      if (s.status !== 'active') throw new ValidationError('這筆結清已經取消');
      return commit(() => {
        s.status = 'cancelled'; s.cancelledAt = iso(); s.cancelledBy = me();
        log(s.groupId, `${userName(me())} 取消了結清紀錄 ${userName(s.fromUserId)} → ${userName(s.toUserId)} ${formatMoney(s.amount)}`, { refType: 'settlement', refId: s.id, notify: [s.fromUserId, s.toUserId] });
      });
    },

    // ───────── 預算與回顧 ─────────
    getBudget(gid, month) {
      requireMember(gid);
      return state.budgets.find((b) => b.groupId === gid && b.month === month) || null;
    },
    setBudget(gid, month, { total, categories = {} }) {
      requireAdmin(gid);
      const errors = {};
      if (!/^\d{4}-\d{2}$/.test(month)) errors.month = '月份不正確';
      const t = typeof total === 'number' ? { ok: true, value: total } : parseAmount(total, 'TWD', { allowZero: true });
      if (!t.ok) errors.total = t.error;
      const cats = {};
      for (const [cid, v] of Object.entries(categories)) {
        if (v === '' || v == null) continue;
        const c = state.categories.find((x) => x.id === cid);
        if (!c || c.groupId !== gid || c.kind !== 'expense') { errors[`cat_${cid}`] = '分類不存在'; continue; }
        const a = typeof v === 'number' ? { ok: true, value: v } : parseAmount(v, 'TWD', { allowZero: true });
        if (!a.ok) errors[`cat_${cid}`] = a.error; else if (a.value > 0) cats[cid] = a.value;
      }
      const sum = Object.values(cats).reduce((a, b) => a + b, 0);
      if (t.ok && t.value > 0 && sum > t.value) errors.total = `分類預算合計 ${formatMoney(sum)} 超過每月總預算 ${formatMoney(t.value)}`;
      if (t.ok && t.value === 0 && sum > 0) errors.total = '設定分類預算前，請先設定每月總預算';
      fail(errors);
      return commit(() => {
        state.budgets = state.budgets.filter((b) => !(b.groupId === gid && b.month === month));
        if (t.value > 0) state.budgets.push({ id: uid('bd'), groupId: gid, month, total: t.value, categories: cats, updatedBy: me(), updatedAt: iso() });
        log(gid, t.value > 0 ? `${userName(me())} 設定了 ${month.replace('-', ' 年 ')} 月預算 ${formatMoney(t.value)}` : `${userName(me())} 移除了 ${month} 的預算`, { notify: memberIds(gid) });
      });
    },
    copyBudget(gid, fromMonth, toMonth) {
      const b = api.getBudget(gid, fromMonth);
      if (!b) throw new ValidationError(`${fromMonth} 沒有可複製的預算`);
      return api.setBudget(gid, toMonth, { total: b.total, categories: { ...b.categories } });
    },
    monthReview(gid, month) {
      requireMember(gid);
      const txs = state.transactions.filter((t) => t.groupId === gid && canSee(t));
      const summary = monthSummary(txs, month);
      const prev = monthSummary(txs, addMonthStr(month, -1));
      const budget = api.getBudget(gid, month);
      const total = budgetStatus(budget?.total || 0, summary.expense);
      const catSpent = new Map(summary.byCategory.map((c) => [c.id, c.amount]));
      const categoryBudgets = budget ? Object.entries(budget.categories).map(([cid, limit]) => ({ categoryId: cid, ...budgetStatus(limit, catSpent.get(cid) || 0) })) : [];
      const memberMap = new Map(memberIds(gid).map((u) => [u, { userId: u, paid: 0, share: 0 }]));
      for (const t of txs) {
        if (!t.date.startsWith(month) || t.type !== 'expense') continue;
        if (!memberMap.has(t.payerId)) memberMap.set(t.payerId, { userId: t.payerId, paid: 0, share: 0 });
        memberMap.get(t.payerId).paid += t.amountBase;
        for (const s of splitsInBase(t)) {
          if (!memberMap.has(s.userId)) memberMap.set(s.userId, { userId: s.userId, paid: 0, share: 0 });
          memberMap.get(s.userId).share += s.amount;
        }
      }
      const { balances } = api.balances(gid);
      const unsettled = balances.filter((b) => b.net > 0).reduce((a, b) => a + b.net, 0);
      return { month, summary, prev, budget, total, categoryBudgets, members: [...memberMap.values()], unsettled };
    },

    // ───────── 待辦 ─────────
    listTasks(gid, { assigneeId = '', status = 'open', due = 'all' } = {}) {
      requireMember(gid);
      const t0 = today();
      return state.tasks.filter((t) => {
        if (t.groupId !== gid || !canSee(t)) return false;
        if (assigneeId === 'none' ? t.assigneeId : assigneeId && t.assigneeId !== assigneeId) return false;
        if (status !== 'all' && t.status !== status) return false;
        if (due === 'overdue') return t.dueDate && t.dueDate < t0 && t.status === 'open';
        if (due === 'today') return t.dueDate === t0;
        if (due === 'week') return t.dueDate && t.dueDate >= t0 && t.dueDate <= addDays(t0, 7);
        if (due === 'nodate') return !t.dueDate;
        return true;
      }).sort((a, b) => (a.status === b.status ? 0 : a.status === 'open' ? -1 : 1)
        || (a.dueDate || '9999').localeCompare(b.dueDate || '9999')
        || ['high', 'medium', 'low'].indexOf(a.priority) - ['high', 'medium', 'low'].indexOf(b.priority));
    },
    getTask(id) { return find('tasks', id); },
    createTask(gid, data) {
      requireWritable(gid);
      const t = normalizeTask(gid, data);
      return commit(() => {
        const rec = { ...t, id: uid('tk'), groupId: gid, status: 'open', createdBy: me(), createdAt: iso(), updatedAt: iso(), completedAt: null, completedBy: null, spawnedNextId: null };
        state.tasks.push(rec);
        log(gid, `${userName(me())} 新增了待辦「${rec.title}」${rec.assigneeId && rec.assigneeId !== me() ? `，負責人：${userName(rec.assigneeId)}` : ''}`, {
          refType: 'task', refId: rec.id, notify: [rec.assigneeId], priv: rec.visibility === 'private',
        });
        return rec;
      });
    },
    updateTask(id, data) {
      const t = find('tasks', id);
      requireEdit(t, 'task');
      const next = normalizeTask(t.groupId, data);
      return commit(() => {
        const reassigned = next.assigneeId !== t.assigneeId;
        Object.assign(t, next, { updatedAt: iso() });
        log(t.groupId, `${userName(me())} 修改了待辦「${t.title}」${reassigned && t.assigneeId ? `，指派給 ${userName(t.assigneeId)}` : ''}`, {
          refType: 'task', refId: t.id, notify: [t.assigneeId], priv: t.visibility === 'private',
        });
        return t;
      });
    },
    /** 完成或重新開啟；重複待辦完成時會自動建立下一次 */
    toggleTask(id) {
      const t = find('tasks', id);
      if (group(t.groupId).archived) throw new AccessError('這個群組已封存，資料為唯讀');
      if (!canEdit(t, 'task') && t.assigneeId !== me()) throw new AccessError('只有負責人、建立者或管理員可以變更完成狀態');
      return commit(() => {
        if (t.status === 'open') {
          t.status = 'done'; t.completedAt = iso(); t.completedBy = me();
          let next = null;
          if (t.repeat !== 'none' && t.dueDate) {
            next = { ...t, id: uid('tk'), dueDate: nextDueDate(t), status: 'open', completedAt: null, completedBy: null, createdAt: iso(), updatedAt: iso(), spawnedNextId: null, spawnedFrom: t.id };
            state.tasks.push(next);
            t.spawnedNextId = next.id;
          }
          log(t.groupId, `${userName(me())} 完成了「${t.title}」`, { refType: 'task', refId: t.id, notify: [t.createdBy, t.assigneeId], priv: t.visibility === 'private' });
          return { status: 'done', next };
        }
        t.status = 'open'; t.completedAt = null; t.completedBy = null;
        let removedNext = false;
        const n = t.spawnedNextId && state.tasks.find((x) => x.id === t.spawnedNextId);
        if (n && n.status === 'open' && n.createdAt === n.updatedAt) { state.tasks = state.tasks.filter((x) => x !== n); removedNext = true; }
        t.spawnedNextId = null;
        log(t.groupId, `${userName(me())} 重新開啟了「${t.title}」`, { refType: 'task', refId: t.id, notify: [t.assigneeId], priv: t.visibility === 'private' });
        return { status: 'open', removedNext };
      });
    },
    deleteTask(id) {
      const t = find('tasks', id);
      requireDelete(t);
      return commit(() => {
        state.tasks = state.tasks.filter((x) => x !== t);
        unlinkEverywhere('task', id);
        log(t.groupId, `${userName(me())} 刪除了待辦「${t.title}」`, { priv: t.visibility === 'private' });
      });
    },

    // ───────── 採買清單 ─────────
    listShopping(gid) {
      requireMember(gid);
      return state.shopping.filter((s) => s.groupId === gid && canSee(s))
        .sort((a, b) => (a.purchased - b.purchased) || a.createdAt.localeCompare(b.createdAt));
    },
    getShopping(id) { return find('shopping', id); },
    createShopping(gid, data) {
      requireWritable(gid);
      const s = normalizeShopping(gid, data);
      return commit(() => {
        const rec = { ...s, id: uid('sh'), groupId: gid, purchased: false, purchasedBy: null, purchasedAt: null, createdBy: me(), createdAt: iso(), visibility: 'group' };
        state.shopping.push(rec);
        log(gid, `${userName(me())} 在採買清單加入「${rec.name}」`, { notify: [rec.assigneeId] });
        return rec;
      });
    },
    updateShopping(id, data) {
      const s = find('shopping', id);
      requireEdit(s, 'shopping');
      const next = normalizeShopping(s.groupId, data);
      return commit(() => { Object.assign(s, next); return s; });
    },
    togglePurchased(id) {
      const s = find('shopping', id);
      requireWritable(s.groupId);
      if (!canEdit(s, 'shopping') && s.assigneeId !== me()) throw new AccessError('你沒有變更這個項目的權限');
      return commit(() => {
        s.purchased = !s.purchased; s.purchasedBy = s.purchased ? me() : null; s.purchasedAt = s.purchased ? iso() : null;
        if (s.purchased) log(s.groupId, `${userName(me())} 買好了「${s.name}」`, { notify: [s.createdBy] });
        return s.purchased;
      });
    },
    deleteShopping(id) {
      const s = find('shopping', id);
      requireDelete(s);
      return commit(() => { state.shopping = state.shopping.filter((x) => x !== s); });
    },
    clearPurchased(gid) {
      const { g } = requireWritable(gid);
      if (!isAdmin(gid) && !g.settings.membersCanEditAll) throw new AccessError('只有管理員可以清除已購買項目');
      return commit(() => {
        const n = state.shopping.filter((s) => s.groupId === gid && s.purchased).length;
        state.shopping = state.shopping.filter((s) => !(s.groupId === gid && s.purchased));
        return n;
      });
    },

    // ───────── 重要資料卡 ─────────
    listInfo(gid) {
      requireMember(gid);
      return state.infoCards.filter((c) => c.groupId === gid && canSee(c)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },
    getInfo(id) { return find('infoCards', id); },
    createInfo(gid, data) {
      requireWritable(gid);
      const c = normalizeInfo(gid, data, null);
      return commit(() => {
        const rec = { ...c, id: uid('in'), groupId: gid, createdBy: me(), createdAt: iso(), updatedAt: iso() };
        state.infoCards.push(rec);
        syncAttachments(rec.attachmentIds, rec.visibility);
        log(gid, `${userName(me())} 新增了資料卡「${rec.title}」`, { refType: 'info', refId: rec.id, priv: rec.visibility !== 'group' });
        return rec;
      });
    },
    updateInfo(id, data) {
      const c = find('infoCards', id);
      requireEdit(c, 'info');
      const next = normalizeInfo(c.groupId, data, c);
      return commit(() => {
        const removed = (c.attachmentIds || []).filter((a) => !next.attachmentIds.includes(a));
        Object.assign(c, next, { updatedAt: iso() });
        syncAttachments(c.attachmentIds, c.visibility);
        dropAttachments(removed);
        return c;
      });
    },
    deleteInfo(id) {
      const c = find('infoCards', id);
      requireDelete(c);
      return commit(() => {
        state.infoCards = state.infoCards.filter((x) => x !== c);
        dropAttachments(c.attachmentIds || []);
        unlinkEverywhere('info', id);
      });
    },

    // ───────── 附件（僅存於本機瀏覽器） ─────────
    addAttachment(gid, { name, mime, size, dataUrl }) {
      requireWritable(gid);
      const errors = {};
      const n = textField(errors, 'name', name, { label: '檔名', required: true, max: 120 });
      if (!Number.isFinite(size) || size <= 0) errors.size = '檔案大小不正確';
      fail(errors);
      const keep = typeof dataUrl === 'string' && dataUrl.startsWith('data:') && dataUrl.length <= MAX_ATTACHMENT_CHARS;
      return commit(() => {
        const a = { id: uid('att'), groupId: gid, name: n, mime: str(mime) || 'application/octet-stream', size, dataUrl: keep ? dataUrl : null, storedContent: keep, storage: 'local-browser', visibility: 'private', createdBy: me(), createdAt: iso() };
        state.attachments.push(a);
        return { ...a };
      });
    },
    getAttachment(id) { return find('attachments', id); },
    discardAttachment(id) {
      // 表單取消時清掉尚未被任何資料引用的暫存附件
      const a = state.attachments.find((x) => x.id === id);
      if (!a || a.createdBy !== me()) return;
      const used = ['transactions', 'infoCards'].some((c) => state[c].some((r) => (r.attachmentIds || []).includes(id)));
      if (!used) commit(() => { state.attachments = state.attachments.filter((x) => x !== a); });
    },

    // ───────── 關聯 ─────────
    linkCandidates(gid) {
      requireMember(gid);
      const out = [];
      for (const e of state.events) if (e.groupId === gid && canSee(e)) out.push({ type: 'event', id: e.id, title: e.title, sub: fmtShort(e.startDate) });
      for (const t of state.transactions) if (t.groupId === gid && canSee(t)) out.push({ type: 'transaction', id: t.id, title: t.title, sub: formatMoney(t.amount, t.currency) });
      for (const t of state.tasks) if (t.groupId === gid && canSee(t)) out.push({ type: 'task', id: t.id, title: t.title, sub: t.status === 'done' ? '已完成' : t.dueDate ? fmtShort(t.dueDate) : '' });
      for (const c of state.infoCards) if (c.groupId === gid && canSee(c)) out.push({ type: 'info', id: c.id, title: c.title, sub: INFO_TYPES[c.type]?.label || '' });
      return out;
    },
    /** 雙向解析：本身記錄的關聯＋其他資料指向它的關聯 */
    resolveLinks(type, id) {
      const rec = find(COLL[type], id);
      const cands = api.linkCandidates(rec.groupId);
      const keys = new Set((rec.links || []).map((l) => `${l.type}:${l.id}`));
      for (const [t, c] of Object.entries(COLL)) for (const r of state[c]) {
        if (r.groupId === rec.groupId && (r.links || []).some((l) => l.type === type && l.id === id)) keys.add(`${t}:${r.id}`);
      }
      return cands.filter((c) => keys.has(`${c.type}:${c.id}`));
    },

    // ───────── 站內通知與活動紀錄 ─────────
    listNotifications({ limit = 50 } = {}) {
      return state.activities.filter((a) => a.recipients.includes(me()) && membership(a.groupId)).slice(0, limit)
        .map((a) => ({ ...a, read: a.readBy.includes(me()), group: group(a.groupId) }));
    },
    unreadCount() { return state.activities.filter((a) => a.recipients.includes(me()) && membership(a.groupId) && !a.readBy.includes(me())).length; },
    markAllRead() {
      return commit(() => { for (const a of state.activities) if (a.recipients.includes(me()) && !a.readBy.includes(me())) a.readBy.push(me()); });
    },
    listActivity(gid, { limit = 30 } = {}) {
      requireMember(gid);
      return state.activities.filter((a) => a.groupId === gid && (!a.private || a.actorId === me())).slice(0, limit);
    },

    /** 回傳已到提醒時間、尚未提醒過的行程（僅在 App 開著時檢查） */
    collectDueReminders() {
      if (!api.isReady()) return [];
      const nowMs = clock().getTime();
      const t0 = today();
      const prefs = api.getPrefs();
      const fired = new Set(prefs.firedReminders);
      const due = [];
      for (const g of api.listSpaces({ includeArchived: false })) {
        for (const o of api.listOccurrences(g.id, t0, addDays(t0, 3), { status: 'active' })) {
          const ev = o.event;
          if (ev.reminderMinutes == null) continue;
          const mine = ev.participants.some((p) => p.userId === me() && p.status !== 'declined') || (!ev.participants.length && ev.createdBy === me());
          if (!mine) continue;
          const start = taipeiToEpoch(o.date, ev.allDay ? '09:00' : ev.startTime);
          const at = start - ev.reminderMinutes * 60000;
          const key = `${o.key}:${ev.reminderMinutes}`;
          if (nowMs >= at && nowMs < start + 15 * 60000 && !fired.has(key)) due.push({ key, occurrence: o, group: g });
        }
      }
      if (due.length) {
        commit(() => {
          state.prefs[me()] = { ...prefs, firedReminders: [...due.map((d) => d.key), ...prefs.firedReminders].slice(0, 200) };
          for (const d of due) {
            state.activities.unshift({
              id: uid('act'), groupId: d.group.id, actorId: null, refType: 'event', refId: d.occurrence.event.id, at: iso(), private: true,
              text: `提醒：「${d.occurrence.event.title}」${d.occurrence.event.allDay ? `${fmtShort(d.occurrence.date)} 全天` : `${fmtShort(d.occurrence.date)} ${d.occurrence.event.startTime} 開始`}`,
              recipients: [me()], readBy: [],
            });
          }
        });
      }
      return due;
    },

    /** 匯出「目前使用者看得到的」資料 */
    exportMyData() {
      const gids = new Set(state.groups.filter((g) => membership(g.id)).map((g) => g.id));
      const pick = (coll) => state[coll].filter((r) => gids.has(r.groupId) && canSee(r));
      const users = new Set(state.members.filter((m) => gids.has(m.groupId)).map((m) => m.userId));
      return {
        exportedAt: iso(), app: api.mode() === 'cloud' ? '一起生活' : '一起生活（資料只在這台裝置）', schemaVersion: SCHEMA_VERSION, me: api.currentUser(),
        users: state.users.filter((u) => users.has(u.id)),
        groups: state.groups.filter((g) => gids.has(g.id)),
        members: state.members.filter((m) => gids.has(m.groupId)),
        categories: state.categories.filter((c) => gids.has(c.groupId)),
        events: pick('events'), transactions: pick('transactions'),
        settlements: state.settlements.filter((s) => gids.has(s.groupId)),
        budgets: state.budgets.filter((b) => gids.has(b.groupId)),
        tasks: pick('tasks'), shopping: pick('shopping'), infoCards: pick('infoCards'), attachments: pick('attachments'),
      };
    },
    storageBytes: () => store.bytes(),
  };

  /**
   * 重複待辦的下一次：原期限之後、而且在今天之後的第一次（拖了幾天才完成，下一次不會又排在過去）。
   * 每月重複以「幾號」為準：31 號的待辦遇到小月會提前到月底，下個大月要回到 31 號，不能就此變成 28 號。
   */
  function nextDueDate(t) {
    const after = t.dueDate > today() ? t.dueDate : today();
    if (t.repeat === 'daily') return addDays(after, 1);
    if (t.repeat === 'weekly') return addDays(t.dueDate, (Math.floor(diffDays(t.dueDate, after) / 7) + 1) * 7);
    const day = (s) => Number(s.slice(8));
    const prev = t.spawnedFrom && state.tasks.find((x) => x.id === t.spawnedFrom);
    const clamped = t.dueDate === monthEnd(monthOf(t.dueDate)) && prev?.repeat === 'monthly' && prev.dueDate && day(prev.dueDate) > day(t.dueDate);
    const anchor = clamped ? prev.dueDate : t.dueDate;
    for (let n = 1; ; n++) {
      const d = addMonthsClamp(anchor, n);
      if (d > after) return d;
    }
  }

  // ───────── 欄位正規化與驗證 ─────────
  function normalizeEvent(gid, d, existing) {
    const errors = {};
    const title = textField(errors, 'title', d.title, { label: '行程標題', required: true, max: 60 });
    const allDay = !!d.allDay;
    const startDate = d.startDate;
    const endDate = d.endDate || d.startDate;
    if (!isValidDate(startDate)) errors.startDate = '請選擇開始日期';
    if (!isValidDate(endDate)) errors.endDate = '請選擇結束日期';
    let startTime = null; let endTime = null;
    if (!allDay) {
      if (!isValidTime(d.startTime)) errors.startTime = '請選擇開始時間'; else startTime = d.startTime;
      if (!isValidTime(d.endTime)) errors.endTime = '請選擇結束時間'; else endTime = d.endTime;
    }
    if (!errors.startDate && !errors.endDate) {
      if (endDate < startDate) errors.endDate = '結束日期不能早於開始日期';
      else if (!allDay && startTime && endTime && endDate === startDate && endTime <= startTime) errors.endTime = '結束時間需晚於開始時間；若是跨日行程，請把結束日期改成隔天';
    }
    const freq = d.recurrence?.freq || 'none';
    if (!FREQ_LABEL[freq]) errors.recurrence = '重複規則不正確';
    const until = d.recurrence?.until || null;
    if (freq !== 'none' && until && (!isValidDate(until) || until < startDate)) errors.until = '重複結束日需在開始日期之後';
    if (freq !== 'none' && !errors.startDate && !errors.endDate) {
      const span = diffDays(startDate, endDate);
      const period = { daily: 1, weekly: 7, biweekly: 14, monthly: 28 }[freq];
      if (span >= period) errors.recurrence = '行程天數比重複週期還長，請縮短行程或調整重複規則';
    }
    checkCategory(gid, 'event', d.categoryId, errors);
    const visibility = checkVisibility(d.visibility, ['group', 'private'], errors);
    let participantIds = [...new Set(d.participantIds || [])];
    participantIds.forEach((u) => checkMember(gid, u, errors, 'participantIds', '參與者'));
    if (visibility === 'private' && participantIds.some((u) => u !== me())) errors.participantIds = '「只有我」的行程不能邀請其他成員；要邀請請改為所有成員可見';
    if (d.reminderMinutes != null && !REMINDERS.some(([v]) => v === d.reminderMinutes)) errors.reminderMinutes = '提醒時間不正確';
    const location = textField(errors, 'location', d.location, { label: '地點', max: 100 });
    const note = textField(errors, 'note', d.note, { label: '備註', max: 1000 });
    const links = normalizeLinks(gid, d.links, existing && { type: 'event', id: existing.id }, errors);
    fail(errors);
    participantIds = participantIds.filter((u) => membership(gid, u));
    return {
      title, allDay, startDate, endDate, startTime, endTime, location, note, categoryId: d.categoryId, visibility,
      participantIds, reminderMinutes: d.reminderMinutes ?? null, recurrence: { freq, until: freq === 'none' ? null : until }, links,
    };
  }
  function mergeParticipants(old, ids, resetStatus) {
    return ids.map((userId) => {
      const prev = old.find((p) => p.userId === userId);
      if (!prev) return { userId, status: userId === me() ? 'accepted' : 'pending' };
      if (resetStatus && userId !== me()) return { userId, status: 'pending' };
      return { ...prev };
    });
  }
  function describeChange(a, b, occDate) {
    const parts = [];
    const when = (e, date) => (e.allDay ? `${fmtShort(date || e.startDate)} 全天` : `${fmtShort(date || e.startDate)} ${e.startTime}–${e.endTime}`);
    const aWhen = when(a, occDate); const bWhen = when(b);
    if (aWhen !== bWhen || a.endDate !== b.endDate) parts.push(`時間 ${aWhen} → ${bWhen}`);
    if (a.title !== b.title) parts.push(`標題改為「${b.title}」`);
    if ((a.location || '') !== (b.location || '')) parts.push(`地點改為「${b.location || '未填'}」`);
    return parts.join('；') || '更新了內容';
  }

  function normalizeTx(gid, d, existing) {
    const errors = {};
    const type = d.type === 'income' ? 'income' : 'expense';
    const title = textField(errors, 'title', d.title, { label: '標題', required: true, max: 40 });
    const currency = d.currency || BASE_CURRENCY;
    if (!CURRENCIES[currency]) errors.currency = '不支援的幣別';
    const amt = typeof d.amount === 'number'
      ? { ok: Number.isInteger(d.amount) && d.amount > 0, value: d.amount, error: '金額需為大於 0 的整數' }
      : parseAmount(d.amount, CURRENCIES[currency] ? currency : 'TWD');
    if (!amt.ok) errors.amount = amt.error;
    let rate = 1;
    if (currency !== BASE_CURRENCY) {
      rate = Number(d.rate);
      if (!Number.isFinite(rate) || rate <= 0 || rate > 10000) errors.rate = '請輸入有效匯率（1 單位外幣 = 多少新台幣）';
    }
    if (!isValidDate(d.date)) errors.date = '請選擇日期';
    checkCategory(gid, type, d.categoryId, errors);
    // 編輯舊帳時，當時的付款人、分攤的人就算後來離開群組，也要能保留，不能被迫改成別人
    const before = (existing?.splits || []).map((s) => s.userId);
    if (!d.payerId) errors.payerId = type === 'income' ? '請選擇收款人' : '請選擇付款人';
    else if (d.payerId !== existing?.payerId) checkMember(gid, d.payerId, errors, 'payerId', type === 'income' ? '收款人' : '付款人');
    const note = textField(errors, 'note', d.note, { label: '備註', max: 500 });
    const attachmentIds = checkAttachments(gid, d.attachmentIds, errors);
    const links = normalizeLinks(gid, d.links, existing && { type: 'transaction', id: existing.id }, errors);
    let splits = []; let splitMethod = null;
    if (type === 'expense' && amt.ok && !errors.currency) {
      const now = memberIds(gid);
      const ids = [...now, ...before.filter((u) => !now.includes(u))];
      splitMethod = group(gid).kind === 'personal' ? 'equal' : (d.splitMethod || 'equal');
      const custom = {};
      if (splitMethod === 'custom') {
        for (const [u, v] of Object.entries(d.customAmounts || {})) {
          if (v === '' || v == null) continue;
          const p = typeof v === 'number' ? { ok: Number.isInteger(v) && v >= 0, value: v, error: '格式不正確' } : parseAmount(v, currency, { allowZero: true });
          if (!p.ok) errors[`custom_${u}`] = p.error; else custom[u] = p.value;
        }
      }
      if (!Object.keys(errors).some((k) => k.startsWith('custom_'))) {
        const r = buildSplits({ total: amt.value, currency, method: splitMethod, memberIds: splitMethod === 'equal' ? now : ids, selectedIds: d.selectedIds || [], customAmounts: custom });
        if (!r.ok) errors.splits = r.error; else splits = r.splits;
        // 平均分攤的帳，金額和參與的人都沒變：沿用原本的分攤（除不盡多出來的 1 元不會因為改個備註就換人）
        const untouched = r.ok && before.length && splitMethod !== 'custom' && existing.splitMethod !== 'custom'
          && existing.amount === amt.value && existing.currency === currency
          && splits.length === before.length && splits.every((s) => before.includes(s.userId));
        if (untouched) splits = existing.splits;
      }
    }
    fail(errors, errors.splits && Object.keys(errors).length === 1 ? errors.splits : '請修正標示的欄位');
    return {
      type, title, amount: amt.value, currency, rate, amountBase: convertToBase(amt.value, currency, rate), date: d.date,
      categoryId: d.categoryId, payerId: d.payerId, splitMethod, splits, note, attachmentIds, links, visibility: 'group',
    };
  }

  function normalizeTask(gid, d) {
    const errors = {};
    const title = textField(errors, 'title', d.title, { label: '待辦名稱', required: true, max: 60 });
    const description = textField(errors, 'description', d.description, { label: '說明', max: 500 });
    const assigneeId = d.assigneeId || null;
    checkMember(gid, assigneeId, errors, 'assigneeId', '負責人');
    const dueDate = d.dueDate || null;
    if (dueDate && !isValidDate(dueDate)) errors.dueDate = '期限日期不正確';
    const priority = d.priority || 'medium';
    if (!PRIORITY[priority]) errors.priority = '優先程度不正確';
    const repeat = d.repeat || 'none';
    if (!TASK_REPEAT[repeat]) errors.repeat = '重複週期不正確';
    if (repeat !== 'none' && !dueDate) errors.dueDate = '重複待辦需要設定期限，才能排出下一次';
    checkCategory(gid, 'task', d.categoryId, errors);
    const visibility = checkVisibility(d.visibility, ['group', 'private'], errors);
    if (visibility === 'private' && assigneeId && assigneeId !== me()) errors.assigneeId = '私人待辦只能指派給自己';
    const links = normalizeLinks(gid, d.links, null, errors);
    fail(errors);
    return { title, description, assigneeId, dueDate, priority, repeat, categoryId: d.categoryId, visibility, links };
  }

  function normalizeShopping(gid, d) {
    const errors = {};
    const name = textField(errors, 'name', d.name, { label: '品項', required: true, max: 40 });
    const qty = textField(errors, 'qty', d.qty, { label: '數量', max: 20 });
    const note = textField(errors, 'note', d.note, { label: '備註', max: 100 });
    const assigneeId = d.assigneeId || null;
    checkMember(gid, assigneeId, errors, 'assigneeId', '負責人');
    fail(errors);
    return { name, qty, note, assigneeId };
  }

  function normalizeInfo(gid, d, existing) {
    const errors = {};
    const type = d.type || 'other';
    if (!INFO_TYPES[type]) errors.type = '類型不正確';
    const title = textField(errors, 'title', d.title, { label: '標題', required: true, max: 40 });
    const content = textField(errors, 'content', d.content, { label: '內容', max: 2000 });
    const dueDate = d.dueDate || null;
    if (dueDate && !isValidDate(dueDate)) errors.dueDate = '日期不正確';
    const visibility = checkVisibility(d.visibility, ['private', 'admins', 'group'], errors);
    if (!VISIBILITY[visibility]) errors.visibility = '可見範圍不正確';
    if (group(gid).kind === 'personal' && visibility !== 'private') errors.visibility = '個人空間的資料只能設為「只有我」';
    const attachmentIds = checkAttachments(gid, d.attachmentIds, errors);
    const links = normalizeLinks(gid, d.links, existing && { type: 'info', id: existing.id }, errors);
    fail(errors);
    return { type, title, content, dueDate, visibility, sensitive: !!d.sensitive, attachmentIds, links };
  }

  return api;
}

export { LINK_TYPES };
