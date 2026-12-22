import { html } from '../../lib/html.js?v=fbe633cf92';
import { fmtDate, relativeDay, diffDays } from '../../lib/dates.js?v=fbe633cf92';
import { INFO_TYPES } from '../../data/model.js?v=fbe633cf92';
import { icon } from '../icons.js?v=fbe633cf92';
import { empty, toast } from '../core.js?v=fbe633cf92';
import { pageHead } from './shared.js?v=fbe633cf92';
import { openInfoDetail, visBadge } from '../forms.js?v=fbe633cf92';

export const title = '重要資料';

export function render(ctx) {
  const { repo, space, ui, today, prefs } = ctx;
  const cards = repo.listInfo(space.id);
  return html`${pageHead('重要資料', html`${space.icon} ${space.name}`, space.archived ? '' : html`<button type="button" class="btn btn-primary fab-dup" data-action="new-info">${icon('plus', { size: 18 })} 新增資料卡</button>`)}
    <p class="page-note">${icon('lock', { size: 14 })} 新資料卡只有你看得到，可以再改成大家都看得到。<strong>不要存密碼、身分證或信用卡號。</strong></p>
    ${cards.length ? html`<ul class="info-grid">${cards.map((c) => {
      const t = INFO_TYPES[c.type];
      const masked = c.sensitive && prefs.maskSensitive && !ui.revealed.has(c.id);
      const days = c.dueDate ? diffDays(today, c.dueDate) : null;
      return html`<li class="info-card card">
        <div class="info-top"><span class="info-type">${t.icon} ${t.label}</span>${visBadge(c.visibility)}</div>
        <h2 class="info-title"><button type="button" class="link-btn" data-action="open-info" data-id="${c.id}">${c.title}</button></h2>
        ${masked ? html`<p class="info-content masked" aria-label="內容已遮蔽">•••• •••• ••••</p>` : html`<p class="info-content pre">${c.content || '（沒有內容）'}</p>`}
        ${c.dueDate ? html`<p class="info-due ${days < 0 ? 'past' : days <= 30 ? 'soon' : ''}">${icon('calendar', { size: 14 })} ${fmtDate(c.dueDate, { year: true, weekday: false })}・${relativeDay(c.dueDate, today)}</p>` : ''}
        <div class="info-actions">
          ${c.sensitive && prefs.maskSensitive ? html`<button type="button" class="btn btn-ghost btn-sm" data-action="reveal" data-id="${c.id}" aria-pressed="${!masked}">${icon(masked ? 'eye' : 'eyeOff', { size: 16 })} ${masked ? '顯示' : '隱藏'}</button>` : ''}
          ${!masked && c.content ? html`<button type="button" class="btn btn-ghost btn-sm" data-action="copy-info" data-id="${c.id}">${icon('copy', { size: 16 })} 複製</button>` : ''}
          ${c.attachmentIds?.length ? html`<span class="muted small">${icon('paperclip', { size: 14 })} ${c.attachmentIds.length}</span>` : ''}
          ${c.links?.length ? html`<span class="muted small">${icon('link', { size: 14 })} ${c.links.length}</span>` : ''}
        </div></li>`;
    })}</ul>` : html`<div class="card">${empty({ icon: '🗂️', title: '還沒有重要資料', text: '把常用的地址、聯絡電話、訂房代號或保固資訊收在這裡，需要時一找就有。' })}</div>`}`;
}

export const actions = {
  'open-info': (el, ctx) => openInfoDetail(ctx, ctx.repo.getInfo(el.dataset.id)),
  reveal: (el, ctx) => {
    const r = ctx.ui.revealed;
    if (r.has(el.dataset.id)) r.delete(el.dataset.id); else r.add(el.dataset.id);
    ctx.refresh();
  },
  'copy-info': async (el, ctx) => {
    try { await navigator.clipboard.writeText(ctx.repo.getInfo(el.dataset.id).content); toast('已複製到剪貼簿'); } catch { toast('瀏覽器不允許複製，請手動選取文字', { type: 'error' }); }
  },
};
