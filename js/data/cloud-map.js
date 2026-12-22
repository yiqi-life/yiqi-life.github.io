// 雲端資料對應：資料庫列 ⇄ 前端資料模型，以及「兩份狀態的差異 → 要送到雲端的操作」。
// 這個檔案是純函式（不連網），方便單元測試。

import { SCHEMA_VERSION } from './model.js?v=fbe633cf92';

const iso = (x) => (x ? new Date(x).toISOString() : null);
const hm = (t) => (t ? String(t).slice(0, 5) : null);
const REF_TYPES = new Set(['event', 'transaction', 'task', 'shopping', 'info', 'settlement', 'group']);

// ───────── 資料庫 → 前端 ─────────
export function fromRows(rows, me) {
  const reads = new Set((rows.activity_reads || []).map((r) => r.activity_id));
  return {
    schemaVersion: SCHEMA_VERSION,
    session: { userId: me, mode: 'cloud' },
    users: (rows.profiles || []).map((p) => ({ id: p.id, name: p.name, avatar: p.avatar || p.name.slice(0, 1), color: p.color, createdAt: iso(p.created_at) })),
    groups: (rows.groups || []).map((g) => ({
      id: g.id, kind: g.kind, name: g.name, icon: g.icon, color: g.color, purpose: g.purpose, description: g.description || '',
      createdAt: iso(g.created_at), createdBy: g.created_by, archived: !!g.archived_at, archivedAt: iso(g.archived_at),
      inviteCode: null, settings: { membersCanEditAll: !!g.members_can_edit_all },
    })),
    members: (rows.group_members || []).map((m) => ({ id: `${m.group_id}:${m.user_id}`, groupId: m.group_id, userId: m.user_id, role: m.role, joinedAt: iso(m.joined_at) })),
    categories: (rows.categories || []).map((c) => ({ id: c.id, groupId: c.group_id, kind: c.kind, name: c.name, icon: c.icon, sort: c.sort })),
    events: (rows.events || []).map((e) => ({
      id: e.id, groupId: e.group_id, title: e.title, allDay: e.all_day, startDate: e.start_date, endDate: e.end_date,
      startTime: hm(e.start_time), endTime: hm(e.end_time), location: e.location, note: e.note, categoryId: e.category_id,
      visibility: e.visibility,
      participants: (e.event_participants || []).map((p) => ({ userId: p.user_id, status: p.status }))
        .sort((a, b) => a.userId.localeCompare(b.userId)),
      reminderMinutes: e.reminder_minutes, recurrence: { freq: e.recur_freq, until: e.recur_until }, links: e.links || [],
      exdates: e.exdates || [], cancelledDates: e.cancelled_dates || [], seriesId: e.series_id, originalDate: e.original_date,
      status: e.status, createdBy: e.created_by, createdAt: iso(e.created_at), updatedAt: iso(e.updated_at), updatedBy: e.updated_by,
    })),
    transactions: (rows.transactions || []).map((t) => ({
      id: t.id, groupId: t.group_id, type: t.type, title: t.title, amount: Number(t.amount), currency: t.currency, rate: Number(t.rate),
      amountBase: Number(t.amount_base), date: t.date, categoryId: t.category_id, payerId: t.payer_id, splitMethod: t.split_method,
      splits: (t.transaction_splits || []).map((s) => ({ userId: s.user_id, amount: Number(s.amount) })),
      note: t.note, attachmentIds: t.attachment_ids || [], links: t.links || [], visibility: t.visibility,
      createdBy: t.created_by, createdAt: iso(t.created_at), updatedAt: iso(t.updated_at),
    })),
    settlements: (rows.settlements || []).map((s) => ({
      id: s.id, groupId: s.group_id, fromUserId: s.from_user, toUserId: s.to_user, amount: Number(s.amount), note: s.note,
      status: s.status, createdBy: s.created_by, createdAt: iso(s.created_at), cancelledAt: iso(s.cancelled_at), cancelledBy: s.cancelled_by,
    })),
    budgets: (rows.budgets || []).map((b) => ({
      id: `${b.group_id}:${b.month}`, groupId: b.group_id, month: b.month, total: Number(b.total), categories: b.categories || {},
      updatedBy: b.updated_by, updatedAt: iso(b.updated_at),
    })),
    tasks: (rows.tasks || []).map((t) => ({
      id: t.id, groupId: t.group_id, title: t.title, description: t.description, assigneeId: t.assignee_id, dueDate: t.due_date,
      priority: t.priority, repeat: t.repeat, categoryId: t.category_id, visibility: t.visibility, links: t.links || [],
      status: t.status, createdBy: t.created_by, createdAt: iso(t.created_at), updatedAt: iso(t.updated_at),
      completedAt: iso(t.completed_at), completedBy: t.completed_by, spawnedNextId: t.spawned_next_id, spawnedFrom: t.spawned_from,
    })),
    shopping: (rows.shopping_items || []).map((s) => ({
      id: s.id, groupId: s.group_id, name: s.name, qty: s.qty, note: s.note, assigneeId: s.assignee_id, purchased: s.purchased,
      purchasedBy: s.purchased_by, purchasedAt: iso(s.purchased_at), createdBy: s.created_by, createdAt: iso(s.created_at), visibility: s.visibility,
    })),
    infoCards: (rows.info_cards || []).map((c) => ({
      id: c.id, groupId: c.group_id, type: c.type, title: c.title, content: c.content, dueDate: c.due_date, visibility: c.visibility,
      sensitive: c.sensitive, attachmentIds: c.attachment_ids || [], links: c.links || [], createdBy: c.created_by,
      createdAt: iso(c.created_at), updatedAt: iso(c.updated_at),
    })),
    attachments: (rows.attachments || []).map((a) => ({
      id: a.id, groupId: a.group_id, name: a.name, mime: a.mime, size: a.size, dataUrl: null, storedContent: !!a.storage_path,
      storage: 'cloud', storagePath: a.storage_path, visibility: 'private', createdBy: a.created_by, createdAt: iso(a.created_at),
    })),
    activities: (rows.activities || []).map((a) => ({
      id: a.id, groupId: a.group_id, actorId: a.actor_id, text: a.text, refType: a.ref_type, refId: a.ref_id, at: iso(a.created_at),
      private: a.private, recipients: a.recipients || [], readBy: reads.has(a.id) ? [me] : [],
    })).sort((a, b) => b.at.localeCompare(a.at)),
    prefs: { [me]: rows.user_prefs?.prefs || {} },
  };
}

// ───────── 前端 → 資料庫列 ─────────
const groupRow = (g) => ({
  name: g.name, icon: g.icon, color: g.color, purpose: g.purpose, description: g.description || '',
  members_can_edit_all: !!g.settings?.membersCanEditAll, archived_at: g.archived ? (g.archivedAt || new Date().toISOString()) : null,
});
const eventRow = (e) => ({
  id: e.id, group_id: e.groupId, title: e.title, all_day: !!e.allDay, start_date: e.startDate, end_date: e.endDate || e.startDate,
  start_time: e.allDay ? null : e.startTime, end_time: e.allDay ? null : e.endTime, location: e.location || '', note: e.note || '',
  category_id: e.categoryId || null, visibility: e.visibility || 'group', reminder_minutes: e.reminderMinutes ?? null,
  recur_freq: e.recurrence?.freq || 'none', recur_until: e.recurrence?.until || null, exdates: e.exdates || [],
  cancelled_dates: e.cancelledDates || [], series_id: e.seriesId || null, original_date: e.originalDate || null,
  status: e.status || 'active', links: e.links || [],
});
const txRow = (t) => ({
  id: t.id, group_id: t.groupId, type: t.type, title: t.title, amount: t.amount, currency: t.currency, rate: t.rate,
  amount_base: t.amountBase, date: t.date, category_id: t.categoryId || null, payer_id: t.payerId,
  split_method: t.type === 'expense' ? (t.splitMethod || 'equal') : null, note: t.note || '',
  attachment_ids: t.attachmentIds || [], links: t.links || [],
});
const taskRow = (t) => ({
  title: t.title, description: t.description || '', assignee_id: t.assigneeId || null, due_date: t.dueDate || null,
  priority: t.priority, repeat: t.repeat, category_id: t.categoryId || null, visibility: t.visibility || 'group', links: t.links || [],
});
const shopRow = (s) => ({ name: s.name, qty: s.qty || '', note: s.note || '', assignee_id: s.assigneeId || null });
const infoRow = (c) => ({
  type: c.type, title: c.title, content: c.content || '', due_date: c.dueDate || null, visibility: c.visibility,
  sensitive: !!c.sensitive, attachment_ids: c.attachmentIds || [], links: c.links || [],
});

// ───────── 差異 → 操作 ─────────
const byId = (list) => new Map((list || []).map((x) => [x.id, x]));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function changes(prev, next) {
  const p = byId(prev); const n = byId(next);
  const added = []; const changed = []; const removed = [];
  for (const [id, x] of n) { const o = p.get(id); if (!o) added.push(x); else if (!same(o, x)) changed.push([o, x]); }
  for (const [id, x] of p) if (!n.has(id)) removed.push(x);
  return { added, changed, removed };
}
const changedKeys = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => !same(a[k], b[k]));

// 操作格式：{ type: 'rpc', fn, args } | { type: 'insert'|'upsert', table, row, onConflict } | { type: 'update', table, row, match } | { type: 'delete', table, match } | { type: 'upload', ... }
export function diffToOps(prev, next) {
  const me = next.session?.userId;
  const ops = [];
  if (!prev || !next || prev.session?.userId !== me) return ops;

  // 個人資料與偏好
  const pm = prev.users.find((u) => u.id === me); const nm = next.users.find((u) => u.id === me);
  if (pm && nm && !same(pm, nm)) ops.push({ type: 'update', table: 'profiles', row: { name: nm.name, avatar: nm.avatar || null, color: nm.color }, match: { id: me } });
  if (!same(prev.prefs?.[me], next.prefs?.[me])) ops.push({ type: 'upsert', table: 'user_prefs', row: { user_id: me, prefs: next.prefs[me] || {}, updated_at: new Date().toISOString() }, onConflict: 'user_id' });

  // 群組
  const g = changes(prev.groups, next.groups);
  for (const x of g.added) {
    if (x.kind !== 'group') continue;
    ops.push({ type: 'rpc', fn: 'create_group', args: { p_name: x.name, p_icon: x.icon, p_color: x.color, p_purpose: x.purpose, p_id: x.id, p_description: x.description || '', p_seed: false } });
  }
  for (const [o, x] of g.changed) if (!same(groupRow(o), groupRow(x))) ops.push({ type: 'update', table: 'groups', row: groupRow(x), match: { id: x.id } });

  // 成員角色
  const m = changes(prev.members, next.members);
  for (const [o, x] of m.changed) if (o.role !== x.role) ops.push({ type: 'update', table: 'group_members', row: { role: x.role }, match: { group_id: x.groupId, user_id: x.userId } });

  // 分類（新增、改名）
  const c = changes(prev.categories, next.categories);
  for (const x of c.added) ops.push({ type: 'insert', table: 'categories', row: { id: x.id, group_id: x.groupId, kind: x.kind, name: x.name, icon: x.icon, sort: x.sort ?? 99 } });
  for (const [o, x] of c.changed) if (o.name !== x.name || o.icon !== x.icon) ops.push({ type: 'update', table: 'categories', row: { name: x.name, icon: x.icon }, match: { id: x.id } });

  // 附件（要先上傳，帳目／資料卡才能引用）
  const at = changes(prev.attachments, next.attachments);
  for (const x of at.added) ops.push({ type: 'attach', attachment: x });

  // 行程
  const ev = changes(prev.events, next.events);
  for (const x of ev.added) {
    ops.push({ type: 'rpc', fn: 'save_event', args: { p: eventRow(x), p_participants: x.participants.map((p) => p.userId), p_reset: false } });
  }
  for (const [o, x] of ev.changed) {
    const core = (e) => ({ ...eventRow(e), participants: e.participants.map((p) => p.userId).sort() });
    const reset = x.participants.some((p) => p.userId !== me && p.status === 'pending' && o.participants.find((q) => q.userId === p.userId && q.status !== 'pending'));
    if (!same(core(o), core(x)) || reset) {
      ops.push({ type: 'rpc', fn: 'save_event', args: { p: eventRow(x), p_participants: x.participants.map((p) => p.userId), p_reset: reset } });
    }
    const mine = (e) => e.participants.find((p) => p.userId === me)?.status;
    if (mine(x) && mine(o) !== mine(x)) ops.push({ type: 'rpc', fn: 'respond_event', args: { p_event: x.id, p_status: mine(x) } });
  }

  // 帳目
  const tx = changes(prev.transactions, next.transactions);
  for (const x of [...tx.added, ...tx.changed.map(([, y]) => y)]) {
    ops.push({ type: 'rpc', fn: 'save_transaction', args: { p: txRow(x), p_splits: (x.splits || []).map((s) => ({ user_id: s.userId, amount: s.amount })) } });
  }

  // 結清
  const st = changes(prev.settlements, next.settlements);
  for (const x of st.added) ops.push({ type: 'insert', table: 'settlements', row: { id: x.id, group_id: x.groupId, from_user: x.fromUserId, to_user: x.toUserId, amount: x.amount, note: x.note || '' } });
  for (const [o, x] of st.changed) if (o.status === 'active' && x.status === 'cancelled') ops.push({ type: 'rpc', fn: 'cancel_settlement', args: { p_id: x.id } });

  // 預算
  const bd = changes(prev.budgets.map((b) => ({ ...b, id: `${b.groupId}:${b.month}` })), next.budgets.map((b) => ({ ...b, id: `${b.groupId}:${b.month}` })));
  for (const x of [...bd.added, ...bd.changed.map(([, y]) => y)]) {
    ops.push({ type: 'upsert', table: 'budgets', row: { group_id: x.groupId, month: x.month, total: x.total, categories: x.categories || {}, updated_at: new Date().toISOString() }, onConflict: 'group_id,month' });
  }
  // 移除某個月的預算（以前只刪在手機上，下次同步又會跑回來）
  for (const x of bd.removed) ops.push({ type: 'delete', table: 'budgets', match: { group_id: x.groupId, month: x.month } });

  // 待辦：內容修改走一般更新；完成狀態走專用函式（負責人也能勾）
  const tk = changes(prev.tasks, next.tasks);
  for (const x of tk.added) {
    ops.push({ type: 'insert', table: 'tasks', row: { id: x.id, group_id: x.groupId, ...taskRow(x), status: x.status, spawned_from: x.spawnedFrom || null, completed_by: x.completedBy || null, completed_at: x.completedAt || null } });
  }
  const STATUS = ['status', 'completedAt', 'completedBy', 'spawnedNextId', 'updatedAt'];
  for (const [o, x] of tk.changed) {
    const keys = changedKeys(o, x);
    if (!same(taskRow(o), taskRow(x))) ops.push({ type: 'update', table: 'tasks', row: taskRow(x), match: { id: x.id } });
    if (keys.some((k) => STATUS.includes(k) && k !== 'updatedAt')) {
      ops.push({ type: 'rpc', fn: 'set_task_done', args: { p_task: x.id, p_done: x.status === 'done', p_spawned: x.status === 'done' ? (x.spawnedNextId || null) : null } });
    }
  }

  // 採買
  const sh = changes(prev.shopping, next.shopping);
  for (const x of sh.added) ops.push({ type: 'insert', table: 'shopping_items', row: { id: x.id, group_id: x.groupId, ...shopRow(x) } });
  for (const [o, x] of sh.changed) {
    if (!same(shopRow(o), shopRow(x))) ops.push({ type: 'update', table: 'shopping_items', row: shopRow(x), match: { id: x.id } });
    if (o.purchased !== x.purchased) ops.push({ type: 'rpc', fn: 'set_purchased', args: { p_item: x.id, p_purchased: x.purchased } });
  }

  // 資料卡
  const ic = changes(prev.infoCards, next.infoCards);
  for (const x of ic.added) ops.push({ type: 'insert', table: 'info_cards', row: { id: x.id, group_id: x.groupId, ...infoRow(x) } });
  for (const [o, x] of ic.changed) if (!same(infoRow(o), infoRow(x))) ops.push({ type: 'update', table: 'info_cards', row: infoRow(x), match: { id: x.id } });

  // 刪除（先刪內容，再刪分類與成員）
  for (const x of ev.removed) ops.push({ type: 'delete', table: 'events', match: { id: x.id } });
  for (const x of tx.removed) ops.push({ type: 'delete', table: 'transactions', match: { id: x.id } });
  for (const x of tk.removed) ops.push({ type: 'delete', table: 'tasks', match: { id: x.id } });
  for (const x of sh.removed) ops.push({ type: 'delete', table: 'shopping_items', match: { id: x.id } });
  for (const x of ic.removed) ops.push({ type: 'delete', table: 'info_cards', match: { id: x.id } });
  for (const x of at.removed) ops.push({ type: 'detach', attachment: x });
  for (const x of c.removed) ops.push({ type: 'rpc', fn: 'delete_category', args: { p_id: x.id } });
  for (const x of m.removed) ops.push({ type: 'delete', table: 'group_members', match: { group_id: x.groupId, user_id: x.userId } });

  // 動態與通知（自己產生的才送；已讀只記自己的）
  const ac = changes(prev.activities, next.activities);
  for (const x of ac.added) {
    if (x.actorId !== me) continue;
    ops.push({ type: 'insert', table: 'activities', row: { id: x.id, group_id: x.groupId, actor_id: me, text: x.text.slice(0, 300), ref_type: REF_TYPES.has(x.refType) ? x.refType : null, ref_id: x.refId || null, private: !!x.private, recipients: x.private ? [] : (x.recipients || []) } });
  }
  // 已讀紀錄一次送出（打開通知時可能有好幾十則，不要一則一則送）
  const read = ac.changed.filter(([o, x]) => !o.readBy.includes(me) && x.readBy.includes(me)).map(([, x]) => ({ activity_id: x.id, user_id: me }));
  if (read.length) ops.push({ type: 'upsert', table: 'activity_reads', row: read, onConflict: 'activity_id,user_id', ignoreDuplicates: true });
  return ops;
}
