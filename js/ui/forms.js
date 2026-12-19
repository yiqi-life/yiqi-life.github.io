// 新增／編輯／檢視對話框：行程、帳目、待辦、採買、資料卡、群組。
import { html, raw } from '../lib/html.js?v=fbe633cf92';
import { addDays, fmtDate, fmtShort, nowParts, diffDays, relativeDay } from '../lib/dates.js?v=fbe633cf92';
import { CURRENCIES, formatMoney, parseAmount, toInputString, convertToBase } from '../lib/money.js?v=fbe633cf92';
import { buildSplits, SPLIT_LABEL } from '../data/finance.js?v=fbe633cf92';
import { FREQ_LABEL } from '../data/recurrence.js?v=fbe633cf92';
import { attachmentUrl } from '../data/cloud.js?v=fbe633cf92';
import {
  RSVP, REMINDERS, reminderLabel, PRIORITY, TASK_REPEAT, VISIBILITY, INFO_TYPES, LINK_TYPES, GROUP_ICONS, GROUP_COLORS, PURPOSES, colorValue,
} from '../data/model.js?v=fbe633cf92';
import {
  openDialog, confirmDialog, chooseDialog, toast, field, textarea, select, checkbox, radios, avatar, person, badge, attempt, errorMessage, moreOptions,
} from './core.js?v=fbe633cf92';
import { icon } from './icons.js?v=fbe633cf92';

// ───────── 共用片段 ─────────
function spacePicker(repo, gid, editable, mode = 'choose') {
  const s = repo.getSpace(gid);
  const note = s.kind === 'personal'
    ? html`${icon('lock', { size: 16 })} 只有你看得到`
    : html`${icon('users', { size: 16 })} ${mode === 'all' ? `${s.memberCount} 位成員都看得到` : `${s.memberCount} 位成員`}`;
  if (!editable) return html`<div class="space-banner" style="--accent:${colorValue(s.color)}">${note}</div>`;
  const spaces = repo.listSpaces({ includeArchived: false });
  return html`<div class="space-pick field-wide" style="--accent:${colorValue(s.color)}">
    ${select({ label: '儲存到', name: '__space', value: gid, attrs: 'data-space-picker', options: spaces.map((x) => [x.id, `${x.icon} ${x.name}（${x.kind === 'personal' ? '只有你' : `${x.memberCount} 位成員`}）`]) })}
    <p class="space-banner">${note}</p></div>`;
}

function linkPicker(repo, gid, selected = [], self = null) {
  const cands = repo.linkCandidates(gid).filter((c) => !(self && c.type === self.type && c.id === self.id));
  const sel = new Set(selected.map((l) => `${l.type}:${l.id}`));
  if (!cands.length) return '';
  return html`<details class="field-wide links-picker" ${sel.size ? raw('open') : ''}>
    <summary>${icon('link', { size: 16 })} 關聯項目 <span class="muted">（已選 ${sel.size} 項，只能關聯同一空間的資料）</span></summary>
    <div class="link-groups">${Object.entries(LINK_TYPES).map(([type, meta]) => {
      const list = cands.filter((c) => c.type === type);
      if (!list.length) return '';
      return html`<div><p class="link-type">${meta.icon} ${meta.label}</p>${list.map((c) => checkbox({ name: 'link', value: `${c.type}:${c.id}`, checked: sel.has(`${c.type}:${c.id}`), label: html`${c.title} <span class="muted">${c.sub}</span>` }))}</div>`;
    })}</div></details>`;
}
const readLinks = (fd) => fd.getAll('link').map((v) => { const [type, id] = v.split(':'); return { type, id }; });

function linkedList(repo, type, id) {
  let items = [];
  try { items = repo.resolveLinks(type, id); } catch { return ''; }
  if (!items.length) return '';
  return html`<section class="detail-sec"><h3>${icon('link', { size: 16 })} 關聯項目</h3><ul class="link-list">${items.map((l) => html`
    <li><button type="button" class="link-chip" data-dlg="openlink" data-type="${l.type}" data-id="${l.id}">${LINK_TYPES[l.type].icon} <span class="sr-only">${LINK_TYPES[l.type].label}：</span>${l.title} <span class="muted">${l.sub}</span></button></li>`)}</ul></section>`;
}
const linkAction = (ctx) => (b, api) => { api.close(null); openLinked(ctx, { type: b.dataset.type, id: b.dataset.id }); };

export function openLinked(ctx, { type, id }) {
  const { repo } = ctx;
  try {
    if (type === 'event') {
      const ev = repo.getEvent(id);
      const t0 = repo.today();
      const occ = repo.listOccurrences(ev.groupId, t0, addDays(t0, 400)).find((o) => o.event.id === id)
        || { key: `${id}@${ev.startDate}`, event: ev, date: ev.startDate, endDate: ev.endDate, cancelled: ev.status === 'cancelled', isRecurring: ev.recurrence.freq !== 'none' };
      openEventDetail(ctx, occ);
    } else if (type === 'transaction') openTxDetail(ctx, repo.getTransaction(id));
    else if (type === 'task') openTaskForm(ctx, { gid: repo.getTask(id).groupId, task: repo.getTask(id) });
    else if (type === 'info') openInfoDetail(ctx, repo.getInfo(id));
  } catch (e) { toast(errorMessage(e), { type: 'error' }); }
}

// ───────── 附件（僅存本機） ─────────
const fmtSize = (b) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
function attItem(a) {
  return html`<li class="att-item" data-att="${a.id}">
    ${a.dataUrl && a.mime.startsWith('image/') ? html`<img src="${a.dataUrl}" alt="${a.name} 預覽" class="att-thumb">` : html`<span class="att-file" aria-hidden="true">📄</span>`}
    <span class="att-meta"><span class="att-name">${a.name}</span><span class="muted">${fmtSize(a.size)}${a.storedContent ? (a.storage === 'cloud' ? ' · 已上傳' : ' · 已附加') : ' · 僅記錄檔名（檔案過大，未儲存內容）'}</span></span>
    <input type="hidden" name="att" value="${a.id}">
    <button type="button" class="icon-btn" data-dlg="rm-att" data-id="${a.id}" aria-label="移除附件 ${a.name}">${icon('x', { size: 16 })}</button></li>`;
}
function attachmentsField(repo, ids = [], label = '收據／附件') {
  const list = ids.map((id) => { try { return repo.getAttachment(id); } catch { return null; } }).filter(Boolean);
  return html`<div class="field field-wide"><span class="label">${label}</span>
    <ul class="att-list" data-att-list>${list.map(attItem)}</ul>
    <label class="btn btn-ghost btn-sm file-btn">${icon('paperclip', { size: 16 })} 加入圖片或 PDF<input type="file" accept="image/*,application/pdf" multiple data-attach class="sr-only"></label>
    <p class="hint">${repo.mode() === 'cloud' ? '會上傳到雲端的私人空間，只有群組成員能開啟。圖片會自動壓縮。' : '只存在這個瀏覽器，換裝置或清除瀏覽器資料後就看不到。'}</p>
    <p class="field-error" data-error-for="attachments"></p></div>`;
}
function readAsDataURL(file) {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(file); });
}
async function downscale(file, max = 1280, q = 0.8) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const scale = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', q);
  } finally { URL.revokeObjectURL(url); }
}
/** 處理附件上傳 change 事件；added 用來在取消時清掉暫存附件 */
async function handleAttach(e, api, repo, gid, added) {
  const input = e.target;
  const files = [...input.files];
  input.value = '';
  const listEl = api.el.querySelector('[data-att-list]');
  for (const file of files) {
    if (!/^image\/|^application\/pdf$/.test(file.type)) { toast(`「${file.name}」不是圖片或 PDF，未加入`, { type: 'error' }); continue; }
    let dataUrl = null; let mime = file.type;
    try {
      if (file.type.startsWith('image/')) { dataUrl = await downscale(file); mime = 'image/jpeg'; }
      else if (file.size <= 600 * 1024) dataUrl = await readAsDataURL(file);
    } catch { dataUrl = null; }
    const r = attempt(() => repo.addAttachment(gid, { name: file.name, mime, size: file.size, dataUrl }));
    if (r.ok) {
      added.add(r.value.id);
      listEl.insertAdjacentHTML('beforeend', String(attItem(r.value)));
      if (!r.value.storedContent) toast(`「${file.name}」檔案較大，只記錄檔名，未儲存內容`, { type: 'info' });
    }
  }
}
function cleanupAttachments(repo, added, keep) {
  for (const id of added) if (!keep.includes(id)) { try { repo.discardAttachment(id); } catch { /* 忽略 */ } }
}
function attachmentView(repo, ids) {
  const list = (ids || []).map((id) => { try { return repo.getAttachment(id); } catch { return null; } }).filter(Boolean);
  if (!list.length) return '';
  return html`<section class="detail-sec"><h3>${icon('paperclip', { size: 16 })} 附件 <span class="muted">${list.some((a) => a.storage === 'cloud') ? '' : '（存於本機瀏覽器）'}</span></h3><ul class="att-list">${list.map((a) => html`
    <li class="att-item">${a.dataUrl && a.mime.startsWith('image/') ? html`<button type="button" class="att-open" data-dlg="viewatt" data-id="${a.id}" aria-label="放大檢視 ${a.name}"><img src="${a.dataUrl}" alt="" class="att-thumb"></button>` : html`<span class="att-file" aria-hidden="true">📄</span>`}
      <span class="att-meta"><span class="att-name">${a.name}</span><span class="muted">${fmtSize(a.size)}${a.storedContent ? '' : ' · 僅記錄檔名'}</span></span>
      ${a.storedContent && !a.dataUrl && a.storagePath ? html`<button type="button" class="btn btn-ghost btn-sm" data-dlg="openatt" data-id="${a.id}">開啟</button>`
        : a.storedContent && a.dataUrl && !a.mime.startsWith('image/') ? html`<a class="btn btn-ghost btn-sm" href="${a.dataUrl}" download="${a.name}">下載</a>` : ''}</li>`)}</ul></section>`;
}
// 雲端附件：向雲端要一個 5 分鐘有效的私人連結，再開啟
const openAttAction = (repo) => async (b) => {
  const a = repo.getAttachment(b.dataset.id);
  const win = window.open('', '_blank'); // 先開視窗，避免被瀏覽器的彈出視窗封鎖擋掉
  b.disabled = true;
  try {
    const url = await attachmentUrl(a.storagePath);
    if (win) { win.opener = null; win.location.href = url; } else location.href = url;
  } catch (e) { win?.close(); toast(`無法開啟附件：${errorMessage(e)}`, { type: 'error' }); }
  finally { b.disabled = false; }
};
const viewAttAction = (repo) => (b) => {
  const a = repo.getAttachment(b.dataset.id);
  openDialog({ title: a.name, hideSubmit: true, size: 'modal-lg', body: html`<img src="${a.dataUrl}" alt="${a.name}" class="att-full">` });
};

function membersOf(repo, gid) { return repo.listMembers(gid).map((m) => m.user); }
function catOptions(repo, gid, kind) { return repo.listCategories(gid, kind).map((c) => [c.id, `${c.icon} ${c.name}`]); }
function readOnlyNote(repo, gid) {
  const s = repo.getSpace(gid);
  return s.archived ? html`<p class="notice">${icon('archive', { size: 16 })} 這個群組已封存，內容為唯讀。</p>` : '';
}

// ═════════ 行程 ═════════
function eventDraft(repo, event, occurrence, date) {
  const me = repo.currentUser().id;
  const prefs = repo.getPrefs();
  if (event) {
    return {
      title: event.title, allDay: event.allDay, startDate: occurrence?.date || event.startDate, endDate: occurrence?.endDate || event.endDate,
      startTime: event.startTime || '09:00', endTime: event.endTime || '10:00', location: event.location, note: event.note,
      categoryId: event.categoryId, participantIds: event.participants.map((p) => p.userId), reminderMinutes: event.reminderMinutes,
      freq: event.recurrence.freq, until: event.recurrence.until || '', visibility: event.visibility, links: event.links || [],
    };
  }
  const t = nowParts(repo.now());
  const d0 = date || t.date;
  let st = '09:00';
  if (d0 === t.date) { const h = Math.min(22, Number(t.time.slice(0, 2)) + 1); st = `${String(h).padStart(2, '0')}:00`; }
  const et = `${String(Math.min(23, Number(st.slice(0, 2)) + 1)).padStart(2, '0')}:00`;
  return {
    title: '', allDay: false, startDate: d0, endDate: d0, startTime: st, endTime: et, location: '', note: '', categoryId: '',
    participantIds: [me], reminderMinutes: prefs.defaultReminder, freq: 'none', until: '', visibility: prefs.defaultVisibility, links: [],
  };
}
function readEventDraft(fd) {
  return {
    title: fd.get('title') || '', allDay: fd.get('allDay') === 'on', startDate: fd.get('startDate'), endDate: fd.get('endDate') || fd.get('startDate'),
    startTime: fd.get('startTime'), endTime: fd.get('endTime'), location: fd.get('location') || '', note: fd.get('note') || '',
    categoryId: fd.get('categoryId'), participantIds: fd.getAll('participantIds'),
    reminderMinutes: fd.get('reminderMinutes') === '' ? null : Number(fd.get('reminderMinutes')),
    freq: fd.get('freq') || 'none', until: fd.get('until') || '', visibility: fd.get('visibility') || 'group', links: readLinks(fd),
  };
}
function eventBody(repo, gid, d, { editing, event }) {
  const space = repo.getSpace(gid);
  const members = membersOf(repo, gid);
  const personal = space.kind === 'personal';
  const cats = catOptions(repo, gid, 'event');
  const catId = cats.some(([id]) => id === d.categoryId) ? d.categoryId : cats[0]?.[0];
  return html`<div class="form-grid ev-form" data-allday="${d.allDay ? 1 : 0}" data-freq="${d.freq}">
    ${spacePicker(repo, gid, !editing)}
    ${field({ label: '標題', name: 'title', value: d.title, required: true, placeholder: '例如：週末家庭聚餐', wide: true, attrs: 'maxlength="60" autocomplete="off"' })}
    ${field({ label: '日期', name: 'startDate', type: 'date', value: d.startDate, required: true })}
    <div class="all-day-row">${checkbox({ label: '全天', name: 'allDay', checked: d.allDay })}</div>
    <div class="time-only">${field({ label: '開始時間', name: 'startTime', type: 'time', value: d.startTime, required: true })}</div>
    <div class="time-only">${field({ label: '結束時間', name: 'endTime', type: 'time', value: d.endTime, required: true })}</div>
    ${personal ? html`<input type="hidden" name="participantIds" value="${repo.currentUser().id}">` : html`
      <fieldset class="field field-wide"><legend>誰要參加</legend>
        <div class="chip-checks">${members.map((u) => checkbox({ name: 'participantIds', value: u.id, checked: d.participantIds.includes(u.id), label: html`${avatar(u, { size: 20 })} ${u.name}` }))}</div>
        <p class="field-error" data-error-for="participantIds"></p></fieldset>`}
    ${moreOptions(html`
      ${field({ label: '結束日期', name: 'endDate', type: 'date', value: d.endDate, required: true, hint: '跨日行程才需要改' })}
      ${field({ label: '地點', name: 'location', value: d.location, attrs: 'maxlength="100"' })}
      ${select({ label: '分類', name: 'categoryId', value: catId, options: cats, required: true })}
      ${select({ label: '提醒', name: 'reminderMinutes', value: d.reminderMinutes ?? '', options: REMINDERS.map(([v, l]) => [v ?? '', l]), hint: repo.mode() === 'cloud' ? '開啟手機通知的人，App 關著也會收到提醒' : 'App 開著時才會提醒' })}
      ${select({ label: '重複', name: 'freq', value: d.freq, options: Object.entries(FREQ_LABEL) })}
      <div class="until-only">${field({ label: '重複到（選填）', name: 'until', type: 'date', value: d.until, hint: '留空表示一直重複' })}</div>
      <p class="field-error field-wide" data-error-for="recurrence"></p>
      ${personal ? html`<input type="hidden" name="visibility" value="group">` : radios({
        legend: '誰看得到', name: 'visibility', value: d.visibility,
        options: [['group', VISIBILITY.group.label, ''], ['private', VISIBILITY.private.label, '不能邀請其他人']],
      })}
      ${textarea({ label: '備註', name: 'note', value: d.note, placeholder: '例如要帶的東西' })}
      ${linkPicker(repo, gid, d.links, event && { type: 'event', id: event.id })}`, {
      open: !!(d.location || d.note || d.freq !== 'none' || d.links.length || d.endDate !== d.startDate || d.visibility === 'private'),
      summary: '地點、提醒、重複、跨日、備註',
    })}
  </div>`;
}
function eventChange(repo, state, e, api, editing, event) {
  const t = e.target;
  const wrap = api.el.querySelector('.ev-form');
  if (t.matches('[data-space-picker]')) {
    const d = readEventDraft(new FormData(api.form));
    state.gid = t.value;
    d.participantIds = [repo.currentUser().id]; d.links = [];
    api.setBody(eventBody(repo, state.gid, d, { editing, event }));
    api.el.querySelector('[data-space-picker]').focus();
    return;
  }
  if (t.name === 'allDay') wrap.dataset.allday = t.checked ? 1 : 0;
  if (t.name === 'freq') wrap.dataset.freq = t.value;
  if (t.name === 'startDate') {
    const end = api.form.elements.endDate;
    if (end.value < t.value) end.value = t.value;
  }
  if (t.name === 'visibility' && t.value === 'private') {
    api.form.querySelectorAll('input[name="participantIds"]').forEach((c) => { if (c.value !== repo.currentUser().id) c.checked = false; });
  }
}

export function openEventForm(ctx, { gid, event = null, occurrence = null, date = null, prefill = null }) {
  const { repo } = ctx;
  const editing = !!event;
  const state = { gid: event?.groupId || gid };
  const d = { ...eventDraft(repo, event, occurrence, date), ...(prefill || {}) };
  openDialog({
    title: editing ? '編輯行程' : '新增行程',
    subtitle: editing && event.recurrence.freq !== 'none' ? `這是重複行程（${FREQ_LABEL[event.recurrence.freq]}），儲存時可選擇修改範圍` : '',
    body: eventBody(repo, state.gid, d, { editing, event }),
    onChange: (e, api) => eventChange(repo, state, e, api, editing, event),
    onSubmit: async (fd) => {
      const v = readEventDraft(fd);
      const data = { ...v, recurrence: { freq: v.freq, until: v.until || null } };
      if (!editing) {
        const rec = repo.createEvent(state.gid, data);
        const others = rec.participants.filter((p) => p.userId !== repo.currentUser().id).length;
        toast(others ? `已新增行程，並在站內通知 ${others} 位參與者（未寄出 Email 或推播）` : '已新增行程');
        return true;
      }
      let scope = 'series';
      if (event.recurrence.freq !== 'none' && occurrence) {
        scope = await chooseDialog({
          title: '要修改哪些行程？', message: `「${event.title}」是重複行程。`,
          options: [
            { value: 'occurrence', label: `只修改這次（${fmtShort(occurrence.date)}）`, description: '其他日期維持原樣；這一次會變成獨立行程' },
            { value: 'series', label: '修改整個系列', description: '所有日期一起更新（已個別修改過的那幾次不受影響）' },
          ],
        });
        if (!scope) return false;
      }
      const r = repo.updateEvent(event.id, data, { scope, occurrenceDate: occurrence?.date });
      toast(r.notified.length ? `已儲存，並在站內通知 ${r.notified.length} 位參與者（未寄出 Email 或推播）` : '已儲存變更');
      return true;
    },
  });
}

function eventWhen(occ) {
  const ev = occ.event;
  const cross = occ.endDate !== occ.date;
  if (ev.allDay) return cross ? `${fmtDate(occ.date)} – ${fmtDate(occ.endDate)}（全天，共 ${diffDays(occ.date, occ.endDate) + 1} 天）` : `${fmtDate(occ.date)} 全天`;
  return cross ? `${fmtDate(occ.date)} ${ev.startTime} – ${fmtDate(occ.endDate)} ${ev.endTime}（跨日）` : `${fmtDate(occ.date)} ${ev.startTime} – ${ev.endTime}`;
}

export function openEventDetail(ctx, occ) {
  const { repo } = ctx;
  const me = repo.currentUser().id;
  const build = (o) => {
    const ev = o.event;
    const st = repo.occurrenceState(o);
    const cat = repo.category(ev.categoryId);
    const mine = ev.participants.find((p) => p.userId === me);
    const archived = repo.getSpace(ev.groupId).archived;
    return html`
      ${readOnlyNote(repo, ev.groupId)}
      <div class="detail-head">
        <p class="detail-when">${icon('clock', { size: 18 })} ${eventWhen(o)}</p>
        <div class="badges">${badge(`${cat.icon} ${cat.name}`)}${o.isRecurring ? badge(html`${icon('repeat', { size: 13 })} ${FREQ_LABEL[ev.recurrence.freq]}${ev.recurrence.until ? `，到 ${fmtShort(ev.recurrence.until)}` : ''}`) : ''}
          ${st === 'cancelled' ? badge('✕ 已取消', 'danger') : st === 'past' ? badge('已結束', 'muted') : ''}
          ${ev.visibility === 'private' ? badge(html`${icon('lock', { size: 13 })} 只有我`) : ''}${ev.seriesId ? badge('重複行程中單獨修改的一次') : ''}</div>
      </div>
      ${ev.location ? html`<p class="detail-row">${icon('pin', { size: 18 })} ${ev.location}</p>` : ''}
      <p class="detail-row">${icon('bell', { size: 18 })} ${reminderLabel(ev.reminderMinutes)}${repo.mode() === 'cloud' ? '' : html`<span class="muted">（僅站內提醒）</span>`}</p>
      ${ev.note ? html`<p class="detail-note">${ev.note}</p>` : ''}
      ${ev.participants.length ? html`<section class="detail-sec"><h3>參與成員</h3><ul class="rsvp-list">${ev.participants.map((p) => html`
        <li>${person(repo.getUser(p.userId), p.userId === ev.createdBy ? '（建立者）' : '')}<span class="rsvp rsvp-${p.status}">${RSVP[p.status].icon} ${RSVP[p.status].label}</span></li>`)}</ul></section>` : ''}
      ${mine && !archived && st !== 'cancelled' ? html`<section class="detail-sec"><h3 id="rsvp-h">你的回覆</h3>
        <div class="segmented" role="group" aria-labelledby="rsvp-h">${['accepted', 'declined', 'pending'].map((s) => html`
          <button type="button" class="seg ${mine.status === s ? 'on' : ''}" aria-pressed="${mine.status === s}" data-dlg="rsvp" data-status="${s}">${RSVP[s].icon} ${RSVP[s].label}</button>`)}</div>
        ${o.isRecurring ? html`<p class="hint">重複行程的回覆會套用到整個系列。</p>` : ''}</section>` : ''}
      ${linkedList(repo, 'event', ev.id)}
      <p class="meta-line">由 ${repo.userName(ev.createdBy)} 建立${ev.updatedBy && ev.updatedAt !== ev.createdAt ? `，${repo.userName(ev.updatedBy)} 最後修改` : ''}</p>`;
  };
  const footer = (o) => {
    const ev = o.event;
    return html`${repo.canDelete(ev) ? html`<button type="button" class="btn btn-ghost btn-danger-text" data-dlg="delete">${icon('trash', { size: 16 })} 刪除</button>` : ''}
      ${repo.canEdit(ev, 'event') ? html`<button type="button" class="btn btn-ghost" data-dlg="cancel">${o.cancelled ? '恢復行程' : '取消行程'}</button>
      <button type="button" class="btn btn-secondary" data-dlg="edit">${icon('edit', { size: 16 })} 編輯</button>` : ''}`;
  };
  let cur = occ;
  const refreshOcc = () => {
    const ev = repo.getEvent(cur.event.id);
    cur = { ...cur, event: ev, cancelled: ev.status === 'cancelled' || (ev.cancelledDates || []).includes(cur.date) };
  };
  const askScope = async (verb) => (cur.isRecurring ? chooseDialog({
    title: `要${verb}哪些行程？`, message: `「${cur.event.title}」是重複行程。`,
    options: [{ value: 'occurrence', label: `只${verb}這次（${fmtShort(cur.date)}）` }, { value: 'series', label: `${verb}整個系列` }],
  }) : 'series');
  const dlg = openDialog({
    title: cur.event.title, hideSubmit: true, body: build(cur), footer: footer(cur),
    actions: {
      rsvp: (b, api) => {
        const r = attempt(() => repo.respondEvent(cur.event.id, b.dataset.status), `已回覆：${RSVP[b.dataset.status].label}`);
        if (r.ok) { refreshOcc(); api.setBody(build(cur)); api.el.querySelector(`[data-status="${b.dataset.status}"]`)?.focus(); }
      },
      edit: (b, api) => { api.close(null); openEventForm(ctx, { gid: cur.event.groupId, event: cur.event, occurrence: cur }); },
      cancel: async (b, api) => {
        const to = !cur.cancelled;
        const scope = await askScope(to ? '取消' : '恢復');
        if (!scope) return;
        if (to && !(await confirmDialog({ title: '取消這個行程？', message: '行程會保留並標示為「已取消」，參與者會收到站內通知。之後仍可恢復。', confirmLabel: '取消行程', cancelLabel: '返回' }))) return;
        const r = attempt(() => repo.setEventCancelled(cur.event.id, to, { scope, occurrenceDate: cur.date }), to ? '已取消行程，並在站內通知參與者' : '已恢復行程');
        if (r.ok) { refreshOcc(); api.setBody(build(cur)); api.setFooter(footer(cur)); }
      },
      delete: async (b, api) => {
        const scope = await askScope('刪除');
        if (!scope) return;
        const ok = await confirmDialog({
          title: '確定要刪除？', danger: true, confirmLabel: '刪除',
          message: scope === 'occurrence' ? `會刪除 ${fmtShort(cur.date)} 這一次，其他日期保留。` : `「${cur.event.title}」${cur.isRecurring ? '整個系列（含個別修改過的那幾次）' : ''}會被永久刪除，無法復原。`,
          details: ['參與者會收到站內通知', '與其他資料的關聯會一併移除'],
        });
        if (!ok) return;
        if (attempt(() => repo.deleteEvent(cur.event.id, { scope, occurrenceDate: cur.date }), '已刪除').ok) api.close(null);
      },
      openlink: linkAction(ctx),
    },
  });
  return dlg;
}

// ═════════ 帳目 ═════════
function txDraft(repo, gid, tx, type) {
  const me = repo.currentUser().id;
  if (tx) {
    return {
      type: tx.type, title: tx.title, amount: toInputString(tx.amount, tx.currency), currency: tx.currency, rate: tx.currency === 'TWD' ? '' : String(tx.rate),
      date: tx.date, categoryId: tx.categoryId, payerId: tx.payerId, splitMethod: tx.splitMethod || 'equal',
      selectedIds: tx.splits.map((s) => s.userId), custom: Object.fromEntries(tx.splits.map((s) => [s.userId, toInputString(s.amount, tx.currency)])),
      note: tx.note, attachmentIds: tx.attachmentIds || [], links: tx.links || [],
    };
  }
  return {
    type, title: '', amount: '', currency: repo.getPrefs().currency || 'TWD', rate: '', date: repo.today(), categoryId: '', payerId: me,
    splitMethod: 'equal', selectedIds: repo.memberIds(gid), custom: {}, note: '', attachmentIds: [], links: [],
  };
}
function readTxDraft(fd, memberIdsList) {
  return {
    type: fd.get('type') || 'expense', title: fd.get('title') || '', amount: fd.get('amount') || '', currency: fd.get('currency') || 'TWD', rate: fd.get('rate') || '',
    date: fd.get('date'), categoryId: fd.get('categoryId'), payerId: fd.get('payerId'), splitMethod: fd.get('splitMethod') || 'equal',
    selectedIds: fd.getAll('selectedIds'), custom: Object.fromEntries(memberIdsList.map((u) => [u, fd.get(`custom_${u}`) || ''])),
    note: fd.get('note') || '', attachmentIds: fd.getAll('att'), links: readLinks(fd),
  };
}
function txBody(repo, gid, d, { editing, tx }) {
  const space = repo.getSpace(gid);
  const personal = space.kind === 'personal';
  const members = membersOf(repo, gid);
  const kind = d.type === 'income' ? 'income' : 'expense';
  const cats = catOptions(repo, gid, kind);
  const catId = cats.some(([id]) => id === d.categoryId) ? d.categoryId : cats[0]?.[0];
  const cur = CURRENCIES[d.currency] || CURRENCIES.TWD;
  return html`<div class="form-grid tx-form" data-method="${d.splitMethod}" data-currency="${d.currency}">
    ${spacePicker(repo, gid, !editing, 'all')}
    ${radios({ legend: '類型', name: 'type', value: d.type, options: [['expense', '支出'], ['income', '收入']] })}
    ${field({ label: '標題', name: 'title', value: d.title, required: true, wide: true, placeholder: d.type === 'income' ? '例如：薪資、家用轉入' : '例如：全聯採買', attrs: 'maxlength="40" autocomplete="off"' })}
    ${field({ label: '金額', name: 'amount', value: d.amount, required: true, prefix: cur.symbol, attrs: `inputmode="${cur.decimals ? 'decimal' : 'numeric'}" autocomplete="off"`, hint: cur.decimals ? `最多 ${cur.decimals} 位小數` : '' })}
    ${field({ label: '日期', name: 'date', type: 'date', value: d.date, required: true })}
    ${select({ label: '分類', name: 'categoryId', value: catId, options: cats, required: true })}
    ${personal ? html`<input type="hidden" name="payerId" value="${repo.currentUser().id}">` : select({
      label: d.type === 'income' ? '收款人' : '付款人', name: 'payerId', value: d.payerId, required: true,
      options: members.map((u) => [u.id, u.name]),
    })}
    ${d.type === 'expense' && !personal ? html`
      <fieldset class="field field-wide split-box"><legend>分攤方式</legend>
        <div class="radio-row">${Object.entries(SPLIT_LABEL).map(([v, l]) => html`<div class="radio-opt"><input type="radio" id="sm_${v}" name="splitMethod" value="${v}" ${d.splitMethod === v ? raw('checked') : ''}><label for="sm_${v}"><span>${l}</span></label></div>`)}</div>
        <ul class="split-members">${members.map((u) => html`<li>
          <span class="sel-only"><input type="checkbox" id="sel_${u.id}" name="selectedIds" value="${u.id}" ${d.selectedIds.includes(u.id) ? raw('checked') : ''}></span>
          <label for="${d.splitMethod === 'custom' ? `custom_${u.id}` : `sel_${u.id}`}" class="split-name">${avatar(u, { size: 22 })} ${u.name}</label>
          <span class="custom-only input-prefix input-sm"><span aria-hidden="true">${cur.symbol}</span><input id="custom_${u.id}" name="custom_${u.id}" value="${d.custom[u.id] || ''}" inputmode="decimal" aria-label="${u.name} 分攤金額" autocomplete="off"></span>
          <span class="share-preview" data-share-for="${u.id}"></span>
          <p class="field-error" data-error-for="custom_${u.id}"></p></li>`)}</ul>
        <p class="split-summary" data-live="split" aria-live="polite"></p>
        <p class="field-error" data-error-for="splits" role="alert"></p>
      </fieldset>` : ''}
    ${moreOptions(html`
      ${select({ label: '幣別', name: 'currency', value: d.currency, options: Object.values(CURRENCIES).map((c) => [c.code, `${c.name}（${c.code}）`]) })}
      <div class="fx-only field-wide fx-row">
        ${field({ label: `匯率：1 ${cur.name} ＝ ? 新台幣`, name: 'rate', value: d.rate, required: true, attrs: 'inputmode="decimal" autocomplete="off"', hint: '請自己輸入匯率' })}
        <p class="fx-preview" data-live="fx" aria-live="polite"></p>
      </div>
      ${textarea({ label: '備註', name: 'note', value: d.note, max: 500 })}
      ${attachmentsField(repo, d.attachmentIds, '收據或照片')}
      ${linkPicker(repo, gid, d.links, tx && { type: 'transaction', id: tx.id })}`, {
      open: !!(d.currency !== 'TWD' || d.note || d.attachmentIds.length || d.links.length),
      summary: '外幣、備註、收據照片',
    })}
  </div>`;
}
function updateTxLive(repo, gid, api) {
  const f = api.form;
  const wrap = api.el.querySelector('.tx-form');
  if (!wrap) return;
  const currency = f.elements.currency.value;
  wrap.dataset.currency = currency;
  const amt = parseAmount(f.elements.amount.value, currency);
  const fx = api.el.querySelector('[data-live="fx"]');
  if (fx) {
    const rate = Number(f.elements.rate?.value);
    fx.textContent = currency !== 'TWD' && amt.ok && rate > 0 ? `約合 ${formatMoney(convertToBase(amt.value, currency, rate))}（結算一律以新台幣計）` : '';
  }
  const sum = api.el.querySelector('[data-live="split"]');
  if (!sum) return;
  const method = f.querySelector('input[name="splitMethod"]:checked')?.value || 'equal';
  wrap.dataset.method = method;
  const ids = repo.memberIds(gid);
  api.el.querySelectorAll('[data-share-for]').forEach((s) => { s.textContent = ''; });
  if (!amt.ok) { sum.textContent = '輸入金額後會顯示每人分攤'; sum.className = 'split-summary'; return; }
  if (method === 'custom') {
    let total = 0; let bad = false;
    for (const u of ids) {
      const v = f.elements[`custom_${u}`]?.value;
      if (!v) continue;
      const p = parseAmount(v, currency, { allowZero: true });
      if (p.ok) total += p.value; else bad = true;
    }
    const diff = amt.value - total;
    sum.className = `split-summary ${diff === 0 && !bad ? 'ok' : 'warn'}`;
    sum.textContent = bad ? '有成員的金額格式不正確'
      : `已分配 ${formatMoney(total, currency)}／總額 ${formatMoney(amt.value, currency)}${diff === 0 ? ' ✓ 金額相符' : diff > 0 ? `，尚差 ${formatMoney(diff, currency)}` : `，多出 ${formatMoney(-diff, currency)}`}`;
    return;
  }
  const r = buildSplits({ total: amt.value, currency, method, memberIds: ids, selectedIds: [...f.querySelectorAll('input[name="selectedIds"]:checked')].map((c) => c.value) });
  if (!r.ok) { sum.className = 'split-summary warn'; sum.textContent = r.error; return; }
  sum.className = 'split-summary ok';
  for (const s of r.splits) { const el = api.el.querySelector(`[data-share-for="${s.userId}"]`); if (el) el.textContent = formatMoney(s.amount, currency); }
  const uneven = new Set(r.splits.map((s) => s.amount)).size > 1;
  sum.textContent = `${r.splits.length} 人分攤，每人 ${formatMoney(r.splits[0].amount, currency)}${uneven ? '（無法整除，部分成員多分 1 元）' : ''}`;
}

export function openTxForm(ctx, { gid, tx = null, type = 'expense', prefill = null }) {
  const { repo } = ctx;
  const editing = !!tx;
  const state = { gid: tx?.groupId || gid };
  const added = new Set();
  let saved = null;
  const rebuild = (api, d) => { api.setBody(txBody(repo, state.gid, d, { editing, tx })); updateTxLive(repo, state.gid, api); };
  const dlg = openDialog({
    title: editing ? '編輯帳目' : '新增帳目',
    body: txBody(repo, state.gid, { ...txDraft(repo, state.gid, tx, type), ...(prefill || {}) }, { editing, tx }),
    onInput: (e, api) => updateTxLive(repo, state.gid, api),
    onChange: (e, api) => {
      const t = e.target;
      if (t.matches('[data-attach]')) { handleAttach(e, api, repo, state.gid, added); return; }
      if (t.matches('[data-space-picker]') || t.name === 'type' || t.name === 'currency') {
        const d = readTxDraft(new FormData(api.form), repo.memberIds(state.gid));
        if (t.matches('[data-space-picker]')) {
          cleanupAttachments(repo, added, []); added.clear();
          state.gid = t.value; d.payerId = repo.currentUser().id; d.selectedIds = repo.memberIds(state.gid); d.custom = {}; d.links = []; d.attachmentIds = [];
        }
        rebuild(api, d);
        api.el.querySelector(t.matches('[data-space-picker]') ? '[data-space-picker]' : `[name="${t.name}"]${t.type === 'radio' ? ':checked' : ''}`)?.focus();
        return;
      }
      updateTxLive(repo, state.gid, api);
    },
    actions: { 'rm-att': (b) => b.closest('.att-item').remove() },
    onSubmit: (fd) => {
      const d = readTxDraft(fd, repo.memberIds(state.gid));
      const data = { ...d, customAmounts: d.custom, rate: d.currency === 'TWD' ? 1 : d.rate };
      saved = editing ? repo.updateTransaction(tx.id, data) : repo.createTransaction(state.gid, data);
      toast(editing ? '已儲存變更' : `已新增${saved.type === 'income' ? '收入' : '支出'} ${formatMoney(saved.amount, saved.currency)}`);
      return true;
    },
    onClose: () => cleanupAttachments(repo, added, saved ? saved.attachmentIds : []),
  });
  updateTxLive(repo, state.gid, dlg);
}

export function openTxDetail(ctx, tx) {
  const { repo } = ctx;
  const build = (t) => {
    const cat = repo.category(t.categoryId);
    const income = t.type === 'income';
    return html`${readOnlyNote(repo, t.groupId)}
      <div class="detail-head">
        <p class="big-amount ${income ? 'pos' : ''}">${income ? '收入 ' : '支出 '}${formatMoney(t.amount, t.currency)}</p>
        ${t.currency !== 'TWD' ? html`<p class="muted">以匯率 ${t.rate} 換算約 ${formatMoney(t.amountBase)}（結算以新台幣計）</p>` : ''}
        <div class="badges">${badge(`${cat.icon} ${cat.name}`)}${badge(fmtDate(t.date, { year: true }))}</div>
      </div>
      <p class="detail-row">${person(repo.getUser(t.payerId), income ? ' 收款' : ' 付款')}</p>
      ${!income && t.splits.length > 1 ? html`<section class="detail-sec"><h3>分攤明細 <span class="muted">（${SPLIT_LABEL[t.splitMethod]}）</span></h3>
        <table class="mini-table"><thead><tr><th scope="col">成員</th><th scope="col" class="num">應分攤</th></tr></thead><tbody>
        ${t.splits.map((s) => html`<tr><td>${person(repo.getUser(s.userId))}</td><td class="num">${formatMoney(s.amount, t.currency)}</td></tr>`)}
        </tbody></table></section>` : ''}
      ${t.note ? html`<p class="detail-note">${t.note}</p>` : ''}
      ${attachmentView(repo, t.attachmentIds)}
      ${linkedList(repo, 'transaction', t.id)}
      <p class="meta-line">由 ${repo.userName(t.createdBy)} 新增</p>`;
  };
  openDialog({
    title: tx.title, hideSubmit: true, body: build(tx),
    footer: html`${repo.canDelete(tx) ? html`<button type="button" class="btn btn-ghost btn-danger-text" data-dlg="delete">${icon('trash', { size: 16 })} 刪除</button>` : ''}
      ${repo.canEdit(tx, 'transaction') ? html`<button type="button" class="btn btn-secondary" data-dlg="edit">${icon('edit', { size: 16 })} 編輯</button>` : ''}`,
    actions: {
      edit: (b, api) => { api.close(null); openTxForm(ctx, { gid: tx.groupId, tx }); },
      delete: async (b, api) => {
        const ok = await confirmDialog({
          title: '刪除這筆帳目？', danger: true, confirmLabel: '刪除',
          message: `「${tx.title}」${formatMoney(tx.amount, tx.currency)} 會被永久刪除，無法復原。`,
          details: ['分攤與結算金額會重新計算', '附件會一併從本機刪除', '已標記的結清紀錄不會被刪除'],
        });
        if (ok && attempt(() => repo.deleteTransaction(tx.id), '已刪除帳目').ok) api.close(null);
      },
      viewatt: viewAttAction(repo), openatt: openAttAction(repo),
      openlink: linkAction(ctx),
    },
  });
}

// ═════════ 待辦 ═════════
function taskBody(repo, gid, d, { editing, task }) {
  const space = repo.getSpace(gid);
  const personal = space.kind === 'personal';
  const members = membersOf(repo, gid);
  const cats = catOptions(repo, gid, 'task');
  return html`<div class="form-grid">
    ${spacePicker(repo, gid, !editing)}
    ${field({ label: '要做什麼', name: 'title', value: d.title, required: true, wide: true, placeholder: '例如：倒垃圾、繳電費', attrs: 'maxlength="60" autocomplete="off"' })}
    ${personal ? html`<input type="hidden" name="assigneeId" value="${repo.currentUser().id}">` : select({ label: '誰負責', name: 'assigneeId', value: d.assigneeId || '', options: [['', '未指派'], ...members.map((u) => [u.id, u.name])] })}
    ${field({ label: '期限', name: 'dueDate', type: 'date', value: d.dueDate || '' })}
    ${moreOptions(html`
      ${textarea({ label: '說明', name: 'description', value: d.description, rows: 2, max: 500 })}
      ${select({ label: '重複', name: 'repeat', value: d.repeat, options: Object.entries(TASK_REPEAT), hint: '完成後會自動排出下一次' })}
      ${select({ label: '優先程度', name: 'priority', value: d.priority, options: Object.entries(PRIORITY).map(([k, v]) => [k, `${v.icon} ${v.label}`]) })}
      ${select({ label: '分類', name: 'categoryId', value: d.categoryId, options: cats, required: true })}
      ${personal ? html`<input type="hidden" name="visibility" value="group">` : radios({ legend: '誰看得到', name: 'visibility', value: d.visibility, options: [['group', VISIBILITY.group.label, ''], ['private', VISIBILITY.private.label, '只能指派給自己']] })}
      ${linkPicker(repo, gid, d.links, task && { type: 'task', id: task.id })}`, {
      open: !!(d.description || d.repeat !== 'none' || d.priority !== 'medium' || d.visibility === 'private' || d.links?.length),
      summary: '重複、說明、優先程度',
    })}
  </div>`;
}
const readTask = (fd) => ({
  title: fd.get('title') || '', description: fd.get('description') || '', assigneeId: fd.get('assigneeId') || null, dueDate: fd.get('dueDate') || null,
  priority: fd.get('priority'), categoryId: fd.get('categoryId'), repeat: fd.get('repeat'), visibility: fd.get('visibility') || 'group', links: readLinks(fd),
});

export function openTaskForm(ctx, { gid, task = null, dueDate = null }) {
  const { repo } = ctx;
  const editing = !!task;
  const state = { gid: task?.groupId || gid };
  const prefs = repo.getPrefs();
  const d = task ? { ...task } : {
    title: '', description: '', assigneeId: repo.currentUser().id, dueDate: dueDate || repo.today(), priority: 'medium',
    categoryId: repo.listCategories(state.gid, 'task')[0]?.id, repeat: 'none', visibility: prefs.defaultVisibility, links: [],
  };
  const canEdit = !editing || repo.canEdit(task, 'task');
  if (editing && !canEdit) return openTaskReadOnly(ctx, task);
  openDialog({
    title: editing ? '編輯待辦' : '新增待辦',
    subtitle: editing ? `${task.status === 'done' ? '✓ 已完成' : '未完成'}・由 ${repo.userName(task.createdBy)} 建立` : '',
    body: taskBody(repo, state.gid, d, { editing, task }),
    footer: editing ? html`${repo.canDelete(task) ? html`<button type="button" class="btn btn-ghost btn-danger-text" data-dlg="delete">${icon('trash', { size: 16 })} 刪除</button>` : ''}
      <button type="button" class="btn btn-ghost" data-dlg="toggle">${task.status === 'done' ? '重新開啟' : '✓ 標記完成'}</button>` : '',
    onChange: (e, api) => {
      if (e.target.matches('[data-space-picker]')) {
        const nd = readTask(new FormData(api.form));
        state.gid = e.target.value; nd.assigneeId = repo.currentUser().id; nd.links = []; nd.categoryId = null;
        nd.categoryId = repo.listCategories(state.gid, 'task')[0]?.id;
        api.setBody(taskBody(repo, state.gid, nd, { editing, task }));
        api.el.querySelector('[data-space-picker]').focus();
      }
    },
    actions: {
      delete: async (b, api) => {
        const ok = await confirmDialog({ title: '刪除這個待辦？', danger: true, confirmLabel: '刪除', message: `「${task.title}」會被永久刪除，無法復原。${task.repeat !== 'none' ? '已排出的下一次不受影響。' : ''}` });
        if (ok && attempt(() => repo.deleteTask(task.id), '已刪除待辦').ok) api.close(null);
      },
      toggle: (b, api) => { api.close(null); toggleTaskWithFeedback(ctx, task.id); },
    },
    onSubmit: (fd) => {
      const data = readTask(fd);
      if (editing) { repo.updateTask(task.id, data); toast('已儲存變更'); } else {
        const t = repo.createTask(state.gid, data);
        toast(t.assigneeId && t.assigneeId !== repo.currentUser().id ? `已新增待辦，並在站內通知 ${repo.userName(t.assigneeId)}` : '已新增待辦');
      }
      return true;
    },
  });
}
function openTaskReadOnly(ctx, task) {
  const { repo } = ctx;
  const me = repo.currentUser().id;
  openDialog({
    title: task.title, hideSubmit: true,
    body: html`${readOnlyNote(repo, task.groupId)}<p class="notice">${icon('info', { size: 16 })} 這個待辦由 ${repo.userName(task.createdBy)} 建立，群組設定只允許建立者或管理員編輯。</p>
      ${task.description ? html`<p class="detail-note">${task.description}</p>` : ''}
      <p class="detail-row">負責人：${task.assigneeId ? repo.userName(task.assigneeId) : '未指派'}</p>
      <p class="detail-row">期限：${task.dueDate ? fmtDate(task.dueDate) : '無'}　優先：${PRIORITY[task.priority].label}　${TASK_REPEAT[task.repeat]}</p>`,
    footer: task.assigneeId === me ? html`<button type="button" class="btn btn-secondary" data-dlg="toggle">${task.status === 'done' ? '重新開啟' : '✓ 標記完成'}</button>` : '',
    actions: { toggle: (b, api) => { api.close(null); toggleTaskWithFeedback(ctx, task.id); } },
  });
}
export function toggleTaskWithFeedback(ctx, id) {
  const { repo } = ctx;
  const t = repo.getTask(id);
  const r = attempt(() => repo.toggleTask(id));
  if (!r.ok) return;
  if (r.value.status === 'done') {
    ctx.flash = id;
    toast(r.value.next ? `完成「${t.title}」！下一次已排在 ${fmtDate(r.value.next.dueDate)}` : `完成「${t.title}」！`, {
      actionLabel: '復原', onAction: () => attempt(() => repo.toggleTask(id), '已復原為未完成'),
    });
  } else toast(`已重新開啟「${t.title}」${r.value.removedNext ? '，並收回自動排出的下一次' : ''}`);
}

// ═════════ 採買 ═════════
export function openShoppingForm(ctx, { gid, item = null }) {
  const { repo } = ctx;
  const editing = !!item;
  const state = { gid: item?.groupId || gid };
  const body = (g, d) => html`<div class="form-grid">${spacePicker(repo, g, !editing, 'all')}
    ${field({ label: '品項', name: 'name', value: d.name, required: true, placeholder: '例如：鮮奶', attrs: 'maxlength="40" autocomplete="off"' })}
    ${field({ label: '數量', name: 'qty', value: d.qty, placeholder: '例如：2 瓶', attrs: 'maxlength="20"' })}
    ${repo.getSpace(g).kind === 'personal' ? '' : select({ label: '誰去買', name: 'assigneeId', value: d.assigneeId || '', options: [['', '誰有空誰買'], ...membersOf(repo, g).map((u) => [u.id, u.name])] })}
    ${field({ label: '備註', name: 'note', value: d.note, placeholder: '例如：低脂', attrs: 'maxlength="100"' })}</div>`;
  const d0 = item || { name: '', qty: '', assigneeId: '', note: '' };
  openDialog({
    title: editing ? '編輯採買項目' : '新增採買項目', body: body(state.gid, d0),
    footer: editing && repo.canDelete(item) ? html`<button type="button" class="btn btn-ghost btn-danger-text" data-dlg="delete">${icon('trash', { size: 16 })} 刪除</button>` : '',
    actions: {
      delete: async (b, api) => {
        if (await confirmDialog({ title: '刪除這個項目？', danger: true, confirmLabel: '刪除', message: `「${item.name}」會從採買清單移除。` })
          && attempt(() => repo.deleteShopping(item.id), '已刪除').ok) api.close(null);
      },
    },
    onChange: (e, api) => {
      if (e.target.matches('[data-space-picker]')) { const fd = new FormData(api.form); state.gid = e.target.value; api.setBody(body(state.gid, { name: fd.get('name'), qty: fd.get('qty'), note: fd.get('note'), assigneeId: '' })); }
    },
    onSubmit: (fd) => {
      const data = { name: fd.get('name'), qty: fd.get('qty'), note: fd.get('note'), assigneeId: fd.get('assigneeId') || null };
      if (editing) repo.updateShopping(item.id, data); else repo.createShopping(state.gid, data);
      toast(editing ? '已儲存' : `已加入採買清單：${data.name.trim()}`);
      return true;
    },
  });
}

// ═════════ 資料卡 ═════════
function infoBody(repo, gid, d, { editing, card }) {
  const personal = repo.getSpace(gid).kind === 'personal';
  return html`<div class="form-grid">${spacePicker(repo, gid, !editing)}
    ${select({ label: '類型', name: 'type', value: d.type, options: Object.entries(INFO_TYPES).map(([k, v]) => [k, `${v.icon} ${v.label}`]) })}
    ${field({ label: '標題', name: 'title', value: d.title, required: true, placeholder: '例如：冷氣保固', attrs: 'maxlength="40" autocomplete="off"' })}
    ${textarea({ label: '內容', name: 'content', value: d.content, rows: 4, max: 2000, placeholder: '地址、電話、訂位代號、保固資訊等' })}
    ${personal ? html`<input type="hidden" name="visibility" value="private">` : radios({
      legend: '誰看得到', name: 'visibility', value: d.visibility, inline: false,
      options: Object.entries(VISIBILITY).reverse().map(([k, v]) => [k, v.label, v.hint]),
    })}
    ${moreOptions(html`
      ${field({ label: '相關日期', name: 'dueDate', type: 'date', value: d.dueDate || '', hint: '例如保固到期日、繳費期限' })}
      <div class="field-wide">${checkbox({ label: '敏感資訊（列表中先遮住，點一下才顯示）', name: 'sensitive', checked: d.sensitive })}</div>
      ${attachmentsField(repo, d.attachmentIds, '附件（文件、保固卡照片等）')}
      ${linkPicker(repo, gid, d.links, card && { type: 'info', id: card.id })}`, {
      open: !!(d.dueDate || !d.sensitive || d.attachmentIds?.length || d.links?.length),
      summary: '日期、遮住敏感內容、附件',
    })}
  </div>`;
}
const readInfo = (fd) => ({
  type: fd.get('type'), title: fd.get('title') || '', content: fd.get('content') || '', dueDate: fd.get('dueDate') || null,
  visibility: fd.get('visibility') || 'private', sensitive: fd.get('sensitive') === 'on', attachmentIds: fd.getAll('att'), links: readLinks(fd),
});
export function openInfoForm(ctx, { gid, card = null }) {
  const { repo } = ctx;
  const editing = !!card;
  const state = { gid: card?.groupId || gid };
  const added = new Set();
  let saved = null;
  const d0 = card || { type: 'other', title: '', content: '', dueDate: '', visibility: 'private', sensitive: true, attachmentIds: [], links: [] };
  openDialog({
    title: editing ? '編輯資料卡' : '新增資料卡', body: infoBody(repo, state.gid, d0, { editing, card }),
    onChange: async (e, api) => {
      const t = e.target;
      if (t.matches('[data-attach]')) { handleAttach(e, api, repo, state.gid, added); return; }
      if (t.matches('[data-space-picker]')) {
        const d = readInfo(new FormData(api.form));
        cleanupAttachments(repo, added, []); added.clear();
        state.gid = t.value; d.attachmentIds = []; d.links = []; d.visibility = 'private';
        api.setBody(infoBody(repo, state.gid, d, { editing, card }));
        api.el.querySelector('[data-space-picker]').focus();
      }
      if (t.name === 'visibility' && t.value === 'group' && api.form.elements.sensitive?.checked) {
        const ok = await confirmDialog({ title: '要讓所有成員都看得到嗎？', message: '這筆資料標記為敏感資訊。改為「所有成員」後，群組內每個人都能看到內容。', confirmLabel: '確定公開給成員' });
        if (!ok) api.form.querySelector('input[name="visibility"][value="private"]').checked = true;
      }
    },
    actions: { 'rm-att': (b) => b.closest('.att-item').remove() },
    onSubmit: (fd) => {
      const data = readInfo(fd);
      saved = editing ? repo.updateInfo(card.id, data) : repo.createInfo(state.gid, data);
      toast(`已儲存「${saved.title}」・可見範圍：${VISIBILITY[saved.visibility].label}`);
      return true;
    },
    onClose: () => cleanupAttachments(repo, added, saved ? saved.attachmentIds : []),
  });
}
export function openInfoDetail(ctx, card) {
  const { repo } = ctx;
  const t = INFO_TYPES[card.type];
  openDialog({
    title: card.title, hideSubmit: true,
    body: html`${readOnlyNote(repo, card.groupId)}<div class="badges">${badge(`${t.icon} ${t.label}`)}${visBadge(card.visibility)}${card.sensitive ? badge('敏感') : ''}</div>
      <p class="detail-note pre">${card.content || '（沒有內容）'}</p>
      ${card.dueDate ? html`<p class="detail-row">${icon('calendar', { size: 18 })} ${fmtDate(card.dueDate, { year: true })}（${relativeDay(card.dueDate, repo.today())}）</p>` : ''}
      ${attachmentView(repo, card.attachmentIds)}${linkedList(repo, 'info', card.id)}
      <p class="meta-line">由 ${repo.userName(card.createdBy)} 建立</p>`,
    footer: html`${repo.canDelete(card) ? html`<button type="button" class="btn btn-ghost btn-danger-text" data-dlg="delete">${icon('trash', { size: 16 })} 刪除</button>` : ''}
      ${repo.canEdit(card, 'info') ? html`<button type="button" class="btn btn-secondary" data-dlg="edit">${icon('edit', { size: 16 })} 編輯</button>` : ''}`,
    actions: {
      edit: (b, api) => { api.close(null); openInfoForm(ctx, { gid: card.groupId, card }); },
      delete: async (b, api) => {
        if (await confirmDialog({ title: '刪除這張資料卡？', danger: true, confirmLabel: '刪除', message: `「${card.title}」與其附件會被永久刪除，無法復原。` })
          && attempt(() => repo.deleteInfo(card.id), '已刪除資料卡').ok) api.close(null);
      },
      viewatt: viewAttAction(repo), openatt: openAttAction(repo), openlink: linkAction(ctx),
    },
  });
}
export function visBadge(v) {
  const ic = v === 'private' ? 'lock' : v === 'admins' ? 'eye' : 'users';
  return badge(html`${icon(ic, { size: 13 })} ${VISIBILITY[v].label}`, v === 'group' ? '' : 'private');
}

// ═════════ 群組 ═════════
export function openGroupForm(ctx, { group = null, onCreated } = {}) {
  const { repo } = ctx;
  const editing = !!group;
  const g = group || { name: '', icon: '🏠', color: 'teal', purpose: 'family', description: '' };
  openDialog({
    title: editing ? '編輯群組' : '建立新群組',
    subtitle: editing ? '' : '你會成為這個群組的管理員。建立後可以產生邀請連結，邀請其他人加入。',
    body: html`<div class="form-grid">
      ${field({ label: '群組名稱', name: 'name', value: g.name, required: true, placeholder: '例如：家庭、室友、日本旅行', attrs: 'maxlength="20" autocomplete="off"' })}
      ${select({ label: '用途', name: 'purpose', value: g.purpose, options: Object.entries(PURPOSES) })}
      <fieldset class="field field-wide"><legend>圖示</legend><div class="icon-grid">${GROUP_ICONS.map((ic, i) => html`
        <span class="icon-opt"><input type="radio" id="gi_${i}" name="icon" value="${ic}" ${ic === g.icon ? raw('checked') : ''}><label for="gi_${i}"><span aria-hidden="true">${ic}</span><span class="sr-only">圖示 ${ic}</span></label></span>`)}</div>
        <p class="field-error" data-error-for="icon"></p></fieldset>
      <fieldset class="field field-wide"><legend>主題色</legend><div class="color-grid">${GROUP_COLORS.map((c) => html`
        <span class="color-opt"><input type="radio" id="gc_${c.id}" name="color" value="${c.id}" ${c.id === g.color ? raw('checked') : ''}><label for="gc_${c.id}"><span class="swatch" style="background:${c.value}"></span>${c.label}</label></span>`)}</div>
        <p class="field-error" data-error-for="color"></p></fieldset>
      ${field({ label: '簡短說明（選填）', name: 'description', value: g.description, wide: true, attrs: 'maxlength="100"' })}
    </div>`,
    submitLabel: editing ? '儲存' : '建立群組',
    onSubmit: (fd) => {
      const data = { name: fd.get('name'), purpose: fd.get('purpose'), icon: fd.get('icon'), color: fd.get('color'), description: fd.get('description') };
      if (editing) { repo.updateGroup(group.id, data); toast('已更新群組'); } else {
        const ng = repo.createGroup(data);
        toast(`已建立「${ng.name}」，並切換到這個群組`);
        onCreated?.(ng);
      }
      return true;
    },
  });
}
