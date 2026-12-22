import { html } from '../../lib/html.js?v=fbe633cf92';
import { fmtDateTime } from '../../lib/dates.js?v=fbe633cf92';
import { shareLink } from '../../lib/env.js?v=fbe633cf92';
import { PURPOSES, CATEGORY_KIND_LABEL, colorValue } from '../../data/model.js?v=fbe633cf92';
import { icon } from '../icons.js?v=fbe633cf92';
import { avatar, badge, chooseDialog, confirmDialog, attempt, toast, openDialog, field, foldCard, errorMessage } from '../core.js?v=fbe633cf92';
import { activityText, pageHead } from './shared.js?v=fbe633cf92';
import { openGroupForm } from '../forms.js?v=fbe633cf92';

export const title = '群組';

export function render(ctx) {
  const { repo, ui } = ctx;
  const spaces = repo.listSpaces();
  ui.groupId = spaces.some((s) => s.id === ui.groupId) ? ui.groupId : ctx.space.id;
  const sel = repo.getSpace(ui.groupId);
  return html`${pageHead('群組', '每個群組的資料分開管理', html`
      <button type="button" class="btn btn-secondary" data-action="join-group">加入群組</button>
      <button type="button" class="btn btn-primary" data-action="new-group">${icon('plus', { size: 18 })} 建立群組</button>`)}
    <div class="groups-layout">
      <nav class="group-list card" aria-label="我的空間與群組"><ul>${spaces.map((s) => html`<li>
        <button type="button" class="group-item ${s.id === sel.id ? 'on' : ''}" aria-current="${s.id === sel.id ? 'true' : 'false'}" data-action="pick-group" data-id="${s.id}" style="--gc:${colorValue(s.color)}">
          <span class="g-icon" aria-hidden="true">${s.icon}</span>
          <span class="g-text"><strong>${s.name}</strong><small>${s.kind === 'personal' ? '只有你' : `${s.memberCount} 位成員・${s.role === 'admin' ? '管理員' : '一般成員'}`}${s.archived ? '・已封存' : ''}</small></span>
          ${s.id === ctx.space.id ? html`<span class="tag tag-accent">目前</span>` : ''}</button></li>`)}</ul></nav>
      <div class="group-detail">${detail(ctx, sel)}</div>
    </div>`;
}

function detail(ctx, g) {
  const { repo } = ctx;
  const admin = g.role === 'admin';
  const personal = g.kind === 'personal';
  const members = repo.listMembers(g.id);
  const link = g.inviteCode ? `${location.origin}${location.pathname}#/join/${g.inviteCode}` : '';
  const activity = repo.listActivity(g.id, { limit: 8 });
  return html`
    <section class="card group-hero" style="--gc:${colorValue(g.color)}">
      <div class="gh-main"><span class="gh-icon" aria-hidden="true">${g.icon}</span><div>
        <h2>${g.name}</h2><p class="muted">${personal ? '個人空間，只有你看得到' : [PURPOSES[g.purpose], g.description].filter(Boolean).join('・')}</p>
        ${g.archived ? html`<div class="badges">${badge(html`${icon('archive', { size: 13 })} 已封存，只能看`, 'warn')}</div>` : ''}</div></div>
      <div class="btn-pair">${g.id !== ctx.space.id ? html`<button type="button" class="btn btn-primary btn-sm" data-action="switch-space" data-id="${g.id}">切換到這裡</button>` : ''}
        ${admin && !personal && !g.archived ? html`<button type="button" class="btn btn-secondary btn-sm" data-action="edit-group" data-id="${g.id}">${icon('edit', { size: 16 })} 編輯</button>` : ''}</div>
    </section>

    ${personal ? '' : html`<section class="card" aria-labelledby="mem-h">
      <div class="card-head"><h2 id="mem-h">成員 <span class="muted">${members.length} 位</span></h2></div>
      <ul class="member-list">${members.map((m) => html`<li>
        <span class="person">${avatar(m.user, { size: 32 })}<span><strong>${m.user.name}</strong>${m.userId === repo.currentUser().id ? '（你）' : ''}<br><small class="muted">${m.role === 'admin' ? '管理員' : '一般成員'}</small></span></span>
        ${admin && !g.archived && m.userId !== repo.currentUser().id ? html`
          <button type="button" class="btn btn-ghost btn-sm" data-action="manage-member" data-gid="${g.id}" data-uid="${m.userId}" data-role="${m.role}" aria-label="管理 ${m.user.name}">管理</button>` : ''}</li>`)}</ul>
    </section>

    ${ctx.cloud ? cloudInviteSection(ctx, g, admin) : html`<section class="card" aria-labelledby="inv-h">
      <div class="card-head"><h2 id="inv-h">邀請成員</h2></div>
      <p class="muted small">示範模式的邀請碼只在這台裝置有效，別人的手機打開不會加入。</p>
      ${g.archived ? html`<p class="muted">群組已封存，暫停邀請。</p>` : html`
        <div class="invite-box"><div><span class="label">邀請碼</span><code class="invite-code">${g.inviteCode}</code></div>
          <button type="button" class="btn btn-secondary btn-sm" data-action="copy" data-text="${g.inviteCode}">${icon('copy', { size: 16 })} 複製</button>
          <button type="button" class="btn btn-ghost btn-sm" data-action="copy" data-text="${link}">${icon('link', { size: 16 })} 複製連結</button>
          ${admin ? html`<button type="button" class="btn btn-ghost btn-sm" data-action="regen-invite" data-id="${g.id}">重新產生</button>` : ''}</div>`}
    </section>`}

    ${foldCard('grp-perm', '權限', html`
      <div class="check-field"><input type="checkbox" id="perm-edit" data-change="perm-edit" data-id="${g.id}" ${g.settings.membersCanEditAll ? 'checked' : ''} ${admin && !g.archived ? '' : 'disabled'}>
        <label for="perm-edit">大家可以改彼此的行程、待辦與採買<span class="hint">${admin ? '關掉後，每個人只能改自己新增的' : '只有管理員可以調整'}</span></label></div>
      <ul class="facts">
        <li><strong>管理員</strong>：管理成員、預算、分類，也能編輯或刪除群組裡的內容。</li>
        <li><strong>一般成員</strong>：可以新增所有內容，刪除只限自己新增的。</li>
        <li>標示「只有我」的資料，連管理員也看不到。</li></ul>`)}`}

    ${foldCard('grp-cats', '分類', html`
      ${['event', 'expense', 'income', 'task'].map((k) => html`<div class="cat-block"><h3 class="sub-head">${CATEGORY_KIND_LABEL[k]}分類</h3>
        <ul class="cat-chips">${repo.listCategories(g.id, k).map((c) => html`<li class="cat-chip">${c.icon} ${c.name}${admin && !g.archived ? html`<button type="button" class="icon-btn sm" data-action="del-cat" data-id="${c.id}" aria-label="刪除分類 ${c.name}">${icon('x', { size: 14 })}</button>` : ''}</li>`)}
        ${!g.archived ? html`<li><button type="button" class="btn btn-ghost btn-sm" data-action="add-cat" data-gid="${g.id}" data-kind="${k}">${icon('plus', { size: 14 })} 新增</button></li>` : ''}</ul></div>`)}
      <p class="muted small">刪掉分類時，原本的資料會改放到「其他」。${admin ? '' : '只有管理員可以刪除。'}</p>`)}

    ${foldCard('grp-act', '最近動態', activity.length ? html`<ul class="activity">${activity.map((a) => html`<li><span>${activityText(a)}</span><time class="muted">${fmtDateTime(a.at)}</time></li>`)}</ul>` : html`<p class="muted small">還沒有動態。</p>`)}

    ${personal ? '' : foldCard('grp-leave', admin ? '封存或退出群組' : '退出群組', html`
      ${admin ? html`<div class="dz-row"><div><strong>${g.archived ? '取消封存' : '封存群組'}</strong><p class="muted small">${g.archived ? '恢復後大家可以再新增與編輯。' : '資料都留著，但大家只能看、不能改。隨時可以恢復。'}</p></div>
        <button type="button" class="btn ${g.archived ? 'btn-secondary' : 'btn-ghost btn-danger-text'}" data-action="${g.archived ? 'unarchive' : 'archive'}" data-id="${g.id}">${icon('archive', { size: 16 })} ${g.archived ? '取消封存' : '封存'}</button></div>` : ''}
      <div class="dz-row"><div><strong>退出群組</strong><p class="muted small">你會看不到這個群組，你新增的資料會留給其他人。</p></div>
        <button type="button" class="btn btn-ghost btn-danger-text" data-action="leave" data-id="${g.id}">${icon('logout', { size: 16 })} 退出</button></div>`, { cls: 'danger-zone' })}`;
}

// ───────── 雲端邀請（只有雜湊值存在資料庫，完整連結只在產生當下顯示一次） ─────────
const inviteLink = (token) => shareLink(`join/${token}`);
function loadInvites(ctx, gid) {
  ctx.ui.invites ||= {};
  const prev = ctx.ui.invites[gid] || {};
  ctx.ui.invites[gid] = { ...prev, loading: true };
  ctx.cloud.listInvites(gid)
    .then((list) => { ctx.ui.invites[gid] = { ...ctx.ui.invites[gid], loading: false, list, error: null }; })
    .catch((e) => { ctx.ui.invites[gid] = { ...ctx.ui.invites[gid], loading: false, list: [], error: errorMessage(e) }; })
    .finally(() => ctx.refresh());
}
function cloudInviteSection(ctx, g, admin) {
  if (g.kind === 'personal') return '';
  const inv = ctx.ui.invites?.[g.id];
  if (admin && !g.archived && !inv) queueMicrotask(() => loadInvites(ctx, g.id));
  const now = Date.now();
  // 剛產生的連結：成員人數變多（有人用它加入了）就不再顯示，避免把已失效的連結再傳出去
  if (inv?.fresh && g.memberCount > inv.freshMembers) { inv.fresh = null; inv.joined = true; queueMicrotask(() => loadInvites(ctx, g.id)); }
  const fresh = inv?.fresh || null;
  const active = (inv?.list || []).filter((i) => !i.revoked_at && new Date(i.expires_at).getTime() > now && i.uses < i.max_uses);
  let body;
  if (g.archived) body = html`<p class="muted">群組已封存，暫停邀請。</p>`;
  else if (!admin) body = html`<p class="muted small">想邀請新成員，請管理員產生邀請連結傳給對方。</p>`;
  else {
    body = html`<p class="muted small">把連結用 LINE 傳給對方，打開後輸入稱呼就加入了。<strong>一個連結只能一個人用</strong>，7 天內有效。</p>
      ${fresh ? html`<div class="invite-box fresh" role="status"><div class="invite-main"><span class="label">新的邀請連結（只會顯示這一次）</span><code class="invite-link">${fresh}</code></div>
        <button type="button" class="btn btn-primary btn-sm" data-action="copy" data-text="${fresh}">${icon('copy', { size: 16 })} 複製連結</button>
        ${typeof navigator.share === 'function' ? html`<button type="button" class="btn btn-secondary btn-sm" data-action="share-invite" data-text="${fresh}" data-name="${g.name}">${icon('link', { size: 16 })} 分享…</button>` : ''}</div>` : ''}
      <button type="button" class="btn ${fresh ? 'btn-ghost' : 'btn-primary'} btn-sm" data-action="cloud-invite" data-id="${g.id}">${icon('plus', { size: 16 })} ${fresh ? '再產生一個' : '產生邀請連結'}</button>
      ${inv?.joined ? html`<p class="notice small" role="status">${icon('info', { size: 14 })} 剛才的連結已經有人用來加入了。要再邀請別人，請產生新的連結。</p>` : ''}
      ${inv?.error ? html`<p class="field-error" role="alert">無法讀取邀請連結清單：${inv.error}</p>` : ''}
      ${active.length ? html`<h3 class="sub-head">還沒有人用的連結</h3><ul class="invite-list">${active.map((i) => html`<li>
        <span><strong>${fmtDateTime(i.created_at)} 建立</strong><br><small class="muted">${fmtDateTime(i.expires_at)} 到期</small></span>
        <button type="button" class="btn btn-ghost btn-sm btn-danger-text" data-action="revoke-invite" data-id="${i.id}" data-gid="${g.id}">作廢</button></li>`)}</ul>` : inv?.loading ? html`<p class="muted small">讀取中…</p>` : ''}`;
  }
  return html`<section class="card" aria-labelledby="inv-h"><div class="card-head"><h2 id="inv-h">邀請成員</h2></div>${body}</section>`;
}

// 從貼上的文字取出邀請碼（可以是整個連結）
const parseToken = (s) => (/([0-9a-f]{64})/i.exec(String(s || '')) || [])[1]?.toLowerCase() || '';

export function openCloudJoin(ctx, token = '') {
  let seq = 0;
  const show = async (api, t) => {
    const box = api.el.querySelector('[data-live="inv"]');
    const my = ++seq;
    if (!t) { box.innerHTML = ''; return; }
    box.innerHTML = String(html`<p class="muted small">讀取邀請內容…</p>`);
    try {
      const p = await ctx.cloud.previewInvite(t);
      if (my !== seq) return;
      box.innerHTML = String(p ? html`<div class="space-banner"><span aria-hidden="true">${p.group_icon}</span> <strong>${p.group_name}</strong>・${p.member_count} 位成員${p.already_member ? '（你已經是成員）' : ''}</div>` : html`<p class="field-error">找不到這個邀請</p>`);
    } catch (e) {
      if (my === seq) box.innerHTML = String(html`<p class="field-error">${errorMessage(e)}</p>`);
    }
  };
  const api = openDialog({
    title: '用邀請連結加入群組', size: 'modal-sm', submitLabel: '加入',
    body: html`${field({ label: '邀請連結', name: 'link', value: token ? inviteLink(token) : '', required: true, placeholder: '貼上管理員傳給你的連結', attrs: 'autocomplete="off" spellcheck="false"' })}
      <div data-live="inv" aria-live="polite"></div>
      <p class="muted small">加入後你會成為一般成員，其他成員會看到你的稱呼「${ctx.repo.currentUser().name}」。</p>`,
    onInput: (e, a) => show(a, parseToken(a.form.elements.link.value)),
    onSubmit: async (fd) => {
      const t = parseToken(fd.get('link'));
      if (!t) throw Object.assign(new Error('請貼上完整的邀請連結'), { name: 'ValidationError', fields: { link: '請貼上完整的邀請連結' } });
      const gid = await ctx.cloud.joinGroup(t);
      // 背景剛好正在同步時，這次讀取會被略過（busy）：等它做完再讀一次，才看得到新群組
      const joined = () => { try { return ctx.repo.getSpace(gid); } catch { return null; } };
      for (let i = 0, r = 'busy'; i < 20 && r === 'busy' && !joined(); i++) {
        if (i) await new Promise((ok) => setTimeout(ok, 300));
        r = await ctx.cloud.store.refresh({ force: true });
      }
      if (!joined()) { toast('已經加入群組了，但現在讀不到最新資料。請確認網路後重新打開 App。', { type: 'info', duration: 10000 }); return true; }
      ctx.ui.groupId = gid;
      ctx.switchSpace(gid, { silent: true });
      toast(`已加入「${joined().name}」`);
      return true;
    },
  });
  if (token) show(api, token);
}

export function openJoin(ctx, code = '') {
  if (ctx.cloud) return openCloudJoin(ctx, parseToken(code));
  const { repo } = ctx;
  const preview = (c) => {
    const p = c.length >= 6 ? repo.previewInvite(c) : null;
    if (!c) return '';
    if (!p) return html`<p class="muted small">${c.length >= 6 ? '找不到這個邀請碼。' : ''}</p>`;
    return html`<div class="space-banner" style="--accent:${colorValue(p.color)}"><span aria-hidden="true">${p.icon}</span> <strong>${p.name}</strong>・${p.memberCount} 位成員${p.alreadyMember ? '（你已經是成員）' : p.archived ? '（已封存）' : ''}</div>`;
  };
  openDialog({
    title: '用邀請碼加入群組', size: 'modal-sm', submitLabel: '加入',
    body: html`${field({ label: '邀請碼（6 碼）', name: 'code', value: code, required: true, attrs: 'maxlength="6" autocomplete="off" style="text-transform:uppercase;letter-spacing:.2em"' })}
      <div data-live="inv">${preview(code.toUpperCase())}</div>
      <p class="notice small">${icon('info', { size: 14 })} 示範模式：邀請碼只對這台裝置的本機資料有效。加入後你會成為一般成員，目前身分是「${repo.currentUser().name}」。</p>`,
    onInput: (e, api) => { api.el.querySelector('[data-live="inv"]').innerHTML = String(preview(String(api.form.elements.code.value).trim().toUpperCase())); },
    onSubmit: (fd) => {
      const gid = repo.joinByCode(fd.get('code'));
      ctx.switchSpace(gid);
      toast('已加入群組，並切換到該群組');
      return true;
    },
  });
}

function addCategory(ctx, gid, kind) {
  openDialog({
    title: `新增${CATEGORY_KIND_LABEL[kind]}分類`, size: 'modal-sm', submitLabel: '新增',
    body: html`<div class="form-grid">${field({ label: '名稱', name: 'name', required: true, attrs: 'maxlength="10" autocomplete="off"' })}${field({ label: '圖示（可用表情符號）', name: 'icon', placeholder: '例如：🐶', attrs: 'maxlength="4"' })}</div>`,
    onSubmit: (fd) => { ctx.repo.createCategory(gid, kind, { name: fd.get('name'), icon: fd.get('icon') }); toast('已新增分類'); return true; },
  });
}

async function setRole(ctx, gid, uid, role) {
  const name = ctx.repo.userName(uid);
  const toAdmin = role === 'admin';
  if (await confirmDialog({ title: toAdmin ? `將 ${name} 設為管理員？` : `將 ${name} 改為一般成員？`, message: toAdmin ? '管理員可以管理成員、設定預算、封存群組，並編輯或刪除群組內容。' : '對方將無法再管理成員、預算與群組設定。', confirmLabel: '確定' })) {
    attempt(() => ctx.repo.setRole(gid, uid, role), '已更新角色');
  }
}
async function removeMember(ctx, gid, uid) {
  const name = ctx.repo.userName(uid);
  if (await confirmDialog({ title: `將 ${name} 移出群組？`, danger: true, confirmLabel: '移出', message: `${name} 將看不到這個群組的任何資料。`, details: ['對方新增的資料與帳目會保留', '還沒結清的金額仍會顯示（標示為已離開）'] })) {
    attempt(() => ctx.repo.removeMember(gid, uid), `已將 ${name} 移出群組`);
  }
}

export const actions = {
  'pick-group': (el, ctx) => { ctx.ui.groupId = el.dataset.id; ctx.refresh(); requestAnimationFrame(() => document.querySelector('.group-detail h2')?.scrollIntoView({ block: 'nearest' })); },
  'new-group': (el, ctx) => openGroupForm(ctx, { onCreated: (g) => { ctx.ui.groupId = g.id; ctx.switchSpace(g.id, { silent: true }); } }),
  'edit-group': (el, ctx) => openGroupForm(ctx, { group: ctx.repo.getSpace(el.dataset.id) }),
  'join-group': (el, ctx) => openJoin(ctx),
  'cloud-invite': async (el, ctx) => {
    if (el.disabled) return;
    el.disabled = true;
    const gid = el.dataset.id;
    try {
      const token = await ctx.cloud.createInvite(gid);
      ctx.ui.invites ||= {};
      ctx.ui.invites[gid] = { ...ctx.ui.invites[gid], fresh: inviteLink(token), freshMembers: ctx.repo.getSpace(gid).memberCount, joined: false };
      toast('已產生邀請連結，請複製後傳給對方');
      loadInvites(ctx, gid);
    } catch (e) { toast(errorMessage(e), { type: 'error' }); el.disabled = false; }
  },
  'share-invite': async (el) => {
    try { await navigator.share({ title: '一起生活', text: `邀請你加入「${el.dataset.name}」`, url: el.dataset.text }); } catch { /* 使用者取消分享 */ }
  },
  'revoke-invite': async (el, ctx) => {
    if (!await confirmDialog({ title: '作廢這個邀請連結？', message: '已經加入的成員不受影響；還沒使用的人打開這個連結將無法加入。', confirmLabel: '作廢', danger: true })) return;
    try {
      await ctx.cloud.revokeInvite(el.dataset.id);
      const inv = ctx.ui.invites?.[el.dataset.gid];
      if (inv) inv.fresh = null;
      toast('已作廢邀請連結');
      loadInvites(ctx, el.dataset.gid);
    } catch (e) { toast(errorMessage(e), { type: 'error' }); }
  },
  copy: async (el, ctx) => {
    try { await navigator.clipboard.writeText(el.dataset.text); toast(ctx.cloud ? '已複製，可以貼到 LINE 或簡訊傳給對方' : '已複製（示範模式：只在這台裝置有效）'); } catch { toast(`無法自動複製，請手動複製：${el.dataset.text}`, { type: 'info', duration: 9000 }); }
  },
  'regen-invite': async (el, ctx) => {
    if (await confirmDialog({ title: '重新產生邀請碼？', message: '舊的邀請碼與連結會立即失效。', confirmLabel: '重新產生' })) attempt(() => ctx.repo.regenerateInvite(el.dataset.id), '已產生新的邀請碼');
  },
  'manage-member': async (el, ctx) => {
    const { gid, uid, role } = el.dataset;
    const next = role === 'admin' ? 'member' : 'admin';
    const pick = await chooseDialog({
      title: ctx.repo.userName(uid),
      options: [
        { value: 'role', label: next === 'admin' ? '設為管理員' : '改為一般成員', description: next === 'admin' ? '可以管理成員、預算、分類和所有內容' : '不能再管理成員、預算與群組設定' },
        { value: 'remove', label: '移出群組', description: '對方會看不到這個群組，資料會留下來' },
      ],
    });
    if (pick === 'role') setRole(ctx, gid, uid, next);
    if (pick === 'remove') removeMember(ctx, gid, uid);
  },
  archive: async (el, ctx) => {
    const g = ctx.repo.getSpace(el.dataset.id);
    if (await confirmDialog({ title: `封存「${g.name}」？`, confirmLabel: '封存', message: '封存後：', details: ['所有資料保留，成員仍看得到', '任何人都不能新增、編輯或刪除內容', '暫停邀請新成員', '管理員可隨時取消封存'] })) {
      attempt(() => ctx.repo.archiveGroup(g.id), `已封存「${g.name}」`);
    }
  },
  unarchive: (el, ctx) => attempt(() => ctx.repo.unarchiveGroup(el.dataset.id), '已取消封存'),
  leave: async (el, ctx) => {
    const g = ctx.repo.getSpace(el.dataset.id);
    const ok = await confirmDialog({ title: `退出「${g.name}」？`, danger: true, confirmLabel: '退出群組', message: '退出後：', details: ['你將看不到這個群組的行程、帳目、待辦與資料', '你建立的內容會留在群組中', '你在分攤中的未結清金額仍會保留在群組帳上', '需要重新取得邀請碼才能再加入'] });
    if (!ok) return;
    const r = attempt(() => ctx.repo.leaveGroup(g.id));
    if (r.ok) { toast(`已退出「${g.name}」`); ctx.ui.groupId = null; if (ctx.ui.spaceId === g.id) ctx.switchSpace(ctx.repo.defaultSpaceId(), { silent: true }); }
  },
  'add-cat': (el, ctx) => addCategory(ctx, el.dataset.gid, el.dataset.kind),
  'del-cat': async (el, ctx) => {
    const c = ctx.repo.category(el.dataset.id);
    if (await confirmDialog({ title: `刪除分類「${c.name}」？`, danger: true, confirmLabel: '刪除', message: '使用這個分類的資料會改歸到「其他」，相關的分類預算會移除。' })) {
      attempt(() => ctx.repo.deleteCategory(c.id), (r) => `已刪除，${r.moved} 筆資料改歸「${r.fallback.name}」`);
    }
  },
};
export const changes = {
  'perm-edit': (el, ctx) => {
    const g = ctx.repo.getSpace(el.dataset.id);
    const r = attempt(() => ctx.repo.updateGroup(g.id, { membersCanEditAll: el.checked }), '已更新權限設定');
    if (!r.ok) el.checked = !el.checked;
  },
};
export { errorMessage };
