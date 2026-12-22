// 「說一句話」新增：打字或按 iPhone 鍵盤的麥克風聽寫，App 自動填好帳目或行程；
// 句子裡沒講到的（日期、怎麼分、誰要參加…）用按鈕問，按「儲存」才會存。全部在手機上解析，不連 AI、不送出句子。
import { html, render } from '../lib/html.js?v=fbe633cf92';
import { addDays, fmtShort, monthEnd, WEEKDAYS, weekday, isValidDate, isValidTime } from '../lib/dates.js?v=fbe633cf92';
import { formatMoney } from '../lib/money.js?v=fbe633cf92';
import { FREQ_LABEL } from '../data/recurrence.js?v=fbe633cf92';
import { parseQuick } from '../lib/quick-parse.js?v=fbe633cf92';
import { openDialog, toast, avatar } from './core.js?v=fbe633cf92';
import { icon } from './icons.js?v=fbe633cf92';
import { openTxForm, openEventForm } from './forms.js?v=fbe633cf92';

const KIND_LABEL = { expense: '支出', income: '收入', event: '行程' };
const PERIOD_TIMES = {
  凌晨: ['05:00', '06:00'], 清晨: ['06:00', '07:00'], 一早: ['07:00', '08:00'], 早上: ['08:00', '09:00', '10:00'], 上午: ['09:00', '10:00', '11:00'],
  中午: ['12:00'], 下午: ['14:00', '15:00', '16:00'], 午後: ['14:00', '15:00'], 傍晚: ['17:00', '18:00'], 晚上: ['18:00', '19:00', '20:00'], 晚間: ['19:00', '20:00'], 夜裡: ['21:00', '22:00'], 半夜: ['00:00', '01:00'],
};
const dayLabel = (d, today) => {
  const n = Math.round((Date.parse(d) - Date.parse(today)) / 86400000);
  const rel = { '-2': '前天', '-1': '昨天', 0: '今天', 1: '明天', 2: '後天' }[n];
  return `${rel ? `${rel} ` : ''}${fmtShort(d)}（${WEEKDAYS[weekday(d)]}）`;
};
const timeLabel = (t) => {
  const h = Number(t.slice(0, 2));
  const p = h < 6 ? '凌晨' : h < 12 ? '上午' : h < 13 ? '中午' : h < 18 ? '下午' : '晚上';
  return `${p} ${h > 12 ? h - 12 : h || 12}:${t.slice(3)}`;
};
// 「下午 3:00（到 4:00）」：同一個時段就不用再講一次下午
const endLabel = (start, end) => { const [p, t] = timeLabel(end).split(' '); return timeLabel(start).startsWith(p) ? t : `${p} ${t}`; };
const plusHour = (t) => { const h = Number(t.slice(0, 2)); return h >= 23 ? '23:59' : `${String(h + 1).padStart(2, '0')}:${t.slice(3)}`; };

/** 打開「說一句話」對話框（gid：要存到哪個空間） */
export function openQuickSay(ctx, { gid }) {
  const { repo } = ctx;
  const space = repo.getSpace(gid);
  const personal = space.kind === 'personal';
  const me = repo.currentUser().id;
  const members = repo.listMembers(gid).map((m) => m.user);
  const nameOf = (id) => members.find((u) => u.id === id)?.name || '';
  const today = repo.today();
  const st = { text: '', p: null, a: {} };
  // 例句用這個群組真的有的名字（三個字的名字講後兩個字）
  const other = members.find((u) => u.id !== me);
  const short = other && (/^[\u4e00-\u9fff]{3}$/.test(other.name) ? other.name.slice(1) : other.name);
  const examples = personal
    ? ['12月水費500元', '全聯買菜1280', '下週三下午三點看牙醫', '明天晚上7點健身']
    : ['12月水費500元', `${short}付了全聯1280大家平分`, '下週三下午三點帶媽媽回診', '明天晚上7點全家吃飯'];

  // 句子 + 使用者點過的選項 → 最後要存的值（null＝還要問）
  function resolve() {
    const p = st.p; const a = st.a;
    const kind = a.kind || p.kind || null;
    const isEvent = kind === 'event';
    const catKind = isEvent ? 'event' : kind === 'income' ? 'income' : 'expense';
    const cats = repo.listCategories(gid, catKind);
    const catByName = (n) => cats.find((c) => c.name === n);
    const categoryId = (cats.some((c) => c.id === a.categoryId) && a.categoryId)
      || (p.categoryName && catByName(p.categoryName)?.id) || catByName('其他')?.id || cats[0]?.id || '';
    const r = { kind, isEvent, cats, categoryId };
    r.title = (a.title ?? p.title).trim();
    r.titleFallback = cats.find((c) => c.id === categoryId)?.name || KIND_LABEL[kind] || '';
    r.date = a.date || p.date || null;
    r.monthOnly = !r.date ? p.monthOnly : null;
    if (!isEvent) {
      const amt = a.amount != null ? a.amount : p.amount;
      r.amount = Number.isInteger(amt) && amt > 0 ? amt : null;
      r.payerId = personal ? me : (a.payerId || p.payerId || (p.payerUnclear ? null : me));
      r.payerGuessed = !personal && !a.payerId && !p.payerKnown;
      if (kind === 'expense' && !personal) {
        r.split = a.split || (p.split ? (p.split.method === 'selected' ? 'pick' : p.split.method) : null);
        r.splitIds = a.splitIds || (p.split?.method === 'selected' ? p.split.ids : []);
      }
    } else {
      r.time = a.time || (p.allDay ? 'allday' : p.time) || 'allday';
      r.timeDefaulted = !a.time && !p.time && !p.allDay;
      r.endTime = r.time && r.time !== 'allday' ? (r.time === p.time && p.endTime > p.time ? p.endTime : plusHour(r.time)) : null;
      r.freq = a.freq || p.recurrence?.freq || 'none';
      if (!personal) {
        const pp = p.participants;
        r.people = a.people || (pp ? (pp.all ? 'all' : pp.ids.length === 1 && pp.ids[0] === me ? 'me' : 'pick') : null);
        r.peopleIds = a.peopleIds || (pp?.ids || []);
      }
    }
    r.missing = [];
    if (!kind) r.missing.push(['kind', '這是支出、收入還是行程？']);
    if (kind && !isEvent && !r.amount) r.missing.push(['amount', '請輸入金額']);
    if (kind && !r.date) r.missing.push(['date', '請選日期']);
    if (kind && !isEvent && !r.payerId && !personal) r.missing.push(['payer', kind === 'income' ? '請選誰收的' : '請選誰付的']);
    if (kind === 'expense' && !personal && (!r.split || (r.split === 'pick' && !r.splitIds.length))) r.missing.push(['split', '請選怎麼分']);
    if (isEvent && !personal && (!r.people || (r.people === 'pick' && !r.peopleIds.length))) r.missing.push(['people', '請選誰要參加']);
    if (isEvent && r.time && r.time !== 'allday' && !isValidTime(r.time)) r.missing.push(['time', '時間格式不正確']);
    return r;
  }

  // ───────── 畫面 ─────────
  const chip = (q, v, label, on, extra = '') => html`<button type="button" class="say-chip ${on ? 'on' : ''}" data-dlg="pick" data-q="${q}" data-v="${v}" aria-pressed="${on ? 'true' : 'false'}" ${extra}>${label}</button>`;
  const row = (q, label, body, { need = false, hint = '' } = {}) => html`<div class="say-row ${need ? 'need' : ''}" data-row="${q}">
    <div class="say-label">${label}${need ? html`<span class="say-need">要選</span>` : ''}${hint ? html`<small>${hint}</small>` : ''}</div>
    <div class="say-opts">${body}</div><p class="field-error" data-error-for="q_${q}"></p></div>`;
  const memberToggles = (q, ids) => html`<div class="say-members">${members.map((u) => html`<button type="button" class="say-chip say-person ${ids.includes(u.id) ? 'on' : ''}" data-dlg="toggle" data-q="${q}" data-v="${u.id}" aria-pressed="${ids.includes(u.id) ? 'true' : 'false'}">${avatar(u, { size: 20, title: false })} ${u.id === me ? `${u.name}（我）` : u.name}</button>`)}</div>`;

  function dateOptions(r) {
    const opts = [];
    if (r.monthOnly) {
      const first = `${r.monthOnly}-01`;
      if (today.startsWith(r.monthOnly)) opts.push(today);
      opts.push(first, monthEnd(r.monthOnly));
    } else if (r.isEvent) opts.push(today, addDays(today, 1), addDays(today, 2));
    else opts.push(today, addDays(today, -1), addDays(today, -2));
    if (r.date && !opts.includes(r.date)) opts.unshift(r.date);
    return [...new Set(opts)].filter(isValidDate);
  }
  function timeOptions(r) {
    const p = st.p;
    const opts = [];
    if (p.time) opts.push(p.time);
    if (p.timeAlt) opts.push(p.timeAlt);
    if (!p.time) (PERIOD_TIMES[p.period] || ['09:00', '12:00', '19:00']).forEach((t) => opts.push(t));
    if (r.time && r.time !== 'allday' && !opts.includes(r.time)) opts.unshift(r.time);
    return [...new Set(opts)];
  }

  function card() {
    if (!st.p || !st.p.text) return '';
    const r = resolve();
    const need = new Set(r.missing.map(([k]) => k));
    const p = st.p;
    const parts = [];
    parts.push(row('kind', '類型', ['expense', 'income', 'event'].map((k) => chip('kind', k, KIND_LABEL[k], r.kind === k)), { need: need.has('kind') }));
    if (!r.kind) return html`<div class="say-card">${parts}</div>`;
    parts.push(html`<div class="say-row"><label class="say-label" for="say_title">${r.isEvent ? '標題' : '項目'}</label>
      <div class="say-opts"><input id="say_title" class="say-input" name="sayTitle" value="${r.title}" placeholder="${r.titleFallback}" maxlength="${r.isEvent ? 60 : 40}" autocomplete="off"></div></div>`);
    if (!r.isEvent) {
      parts.push(row('amount', '金額', html`<span class="input-prefix say-amount"><span aria-hidden="true">$</span><input name="sayAmount" inputmode="numeric" autocomplete="off" aria-label="金額" value="${r.amount ?? ''}" placeholder="0"></span>`, { need: need.has('amount') }));
    }
    parts.push(row('date', '日期', html`${dateOptions(r).map((d) => chip('date', d, dayLabel(d, today), r.date === d))}
      <label class="say-chip say-pickdate">${icon('calendar', { size: 15 })} 其他日期<input type="date" name="sayDate" value="${r.date || ''}" aria-label="選其他日期"></label>`,
    { need: need.has('date'), hint: r.monthOnly ? `${Number(r.monthOnly.slice(5))}月的哪一天？` : '' }));
    if (r.isEvent) {
      parts.push(row('time', '時間', html`${chip('time', 'allday', '全天', r.time === 'allday')}
        ${timeOptions(r).map((t) => chip('time', t, t === r.time ? `${timeLabel(t)}（到 ${endLabel(t, r.endTime)}）` : timeLabel(t), r.time === t))}
        <label class="say-chip say-pickdate">${icon('clock', { size: 15 })} 其他時間<input type="time" name="sayTime" value="${r.time && r.time !== 'allday' ? r.time : ''}" aria-label="選其他時間"></label>`,
      { need: need.has('time'), hint: r.timeDefaulted ? '沒講到時間，先選全天' : p.timeGuess && r.time === p.time ? '沒講上午或下午，請確認' : '' }));
      if (!personal) {
        parts.push(row('people', '誰要參加', html`${chip('people', 'all', `全部（${members.length} 人）`, r.people === 'all')}${chip('people', 'me', '只有我', r.people === 'me')}${chip('people', 'pick', '選人…', r.people === 'pick')}
          ${r.people === 'pick' ? memberToggles('peopleIds', r.peopleIds) : ''}`, { need: need.has('people') }));
      }
      if (r.freq !== 'none' || p.recurrence) {
        parts.push(row('freq', '重複', html`${chip('freq', p.recurrence?.freq || r.freq, FREQ_LABEL[p.recurrence?.freq || r.freq], r.freq !== 'none')}${chip('freq', 'none', '不重複', r.freq === 'none')}`));
      }
    } else if (!personal) {
      parts.push(row('payer', r.kind === 'income' ? '誰收的' : '誰付的', members.map((u) => chip('payer', u.id, u.id === me ? `${u.name}（我）` : u.name, r.payerId === u.id)),
        { need: need.has('payer'), hint: r.payerGuessed ? '沒講到，先選你' : '' }));
      if (r.kind === 'expense') {
        parts.push(row('split', '怎麼分', html`${chip('split', 'equal', `大家平分（${members.length} 人）`, r.split === 'equal')}${chip('split', 'payer', r.payerId && r.payerId !== me ? `不用分（${nameOf(r.payerId)}自己出）` : '不用分', r.split === 'payer')}${chip('split', 'pick', '選人分…', r.split === 'pick')}
          ${r.split === 'pick' ? memberToggles('splitIds', r.splitIds) : ''}`, { need: need.has('split') }));
      }
    }
    parts.push(html`<div class="say-row"><label class="say-label" for="say_cat">分類</label><div class="say-opts">
      <select id="say_cat" class="say-input say-select" name="sayCat">${r.cats.map((c) => html`<option value="${c.id}" ${c.id === r.categoryId ? 'selected' : ''}>${c.icon} ${c.name}</option>`)}</select></div></div>`);
    const warn = p.multiAmount ? html`<p class="notice warn-notice small">${icon('alert', { size: 14 })} 這句話有好幾個金額，先記第一筆 ${formatMoney(r.amount || 0)}，其他的請再說一次。</p>` : '';
    return html`<div class="say-card">${warn}${parts}</div>`;
  }

  function body() {
    return html`<div class="say">
      <label class="say-q" for="say_text">說說看要記什麼？</label>
      <textarea id="say_text" name="say" class="say-text" rows="2" maxlength="200" enterkeyhint="done" autocomplete="off" placeholder="例如：12月水費500元"></textarea>
      <p class="say-tip">${icon('mic', { size: 15 })} 按鍵盤上的麥克風就能用說的</p>
      <div class="say-examples" data-examples>${examples.map((e) => html`<button type="button" class="say-ex" data-dlg="example" data-v="${e}">${e}</button>`)}</div>
      <div data-card></div>
    </div>`;
  }

  let api = null;
  const paint = () => {
    api.el.querySelector('[data-card]').innerHTML = render(card());
    api.el.querySelector('[data-examples]').hidden = !!st.text.trim();
  };
  const reparse = (text) => {
    if (text !== st.text) { delete st.a.title; delete st.a.amount; }
    st.text = text;
    st.p = parseQuick(text, { today, members: members.map((u) => ({ id: u.id, name: u.name })), meId: me });
    paint();
  };

  function buildData(r) {
    const title = r.title || r.titleFallback;
    if (r.isEvent) {
      const prefs = repo.getPrefs();
      const ids = personal ? [me] : r.people === 'all' ? members.map((u) => u.id) : r.people === 'me' ? [me] : [...new Set(r.peopleIds)];
      const allDay = r.time === 'allday';
      return {
        title, allDay, startDate: r.date, endDate: r.date, startTime: allDay ? null : r.time, endTime: allDay ? null : r.endTime,
        location: '', note: '', categoryId: r.categoryId, participantIds: ids, reminderMinutes: prefs.defaultReminder,
        recurrence: { freq: r.freq, until: null }, visibility: ids.some((u) => u !== me) ? 'group' : prefs.defaultVisibility, links: [],
      };
    }
    const data = {
      type: r.kind, title, amount: r.amount, currency: 'TWD', rate: 1, date: r.date, categoryId: r.categoryId, payerId: r.payerId,
      splitMethod: 'equal', selectedIds: [], customAmounts: {}, note: '', attachmentIds: [], links: [],
    };
    if (r.kind === 'expense' && !personal) {
      if (r.split === 'payer') { data.splitMethod = 'selected'; data.selectedIds = [r.payerId]; }
      if (r.split === 'pick') { data.splitMethod = 'selected'; data.selectedIds = [...new Set(r.splitIds)]; }
    }
    return data;
  }

  // 改用完整表單：把目前解析到的內容帶過去
  function openFull() {
    const r = st.p?.text ? resolve() : null;
    api.close(null);
    if (!r || !r.kind) { openTxForm(ctx, { gid, type: 'expense', prefill: r ? { title: r.title } : null }); return; }
    const d = { ...buildData(r), title: r.title };
    if (r.isEvent) {
      openEventForm(ctx, {
        gid, date: d.startDate || null,
        prefill: {
          title: d.title, allDay: d.allDay, ...(d.startDate ? { startDate: d.startDate, endDate: d.startDate } : {}),
          ...(d.allDay ? {} : { startTime: d.startTime, endTime: d.endTime }), categoryId: d.categoryId,
          ...(personal || r.people ? { participantIds: d.participantIds } : {}), freq: r.freq,
        },
      });
    } else {
      openTxForm(ctx, {
        gid, type: r.kind,
        prefill: {
          title: d.title, amount: r.amount ? String(r.amount) : '', ...(d.date ? { date: d.date } : {}), categoryId: d.categoryId, payerId: d.payerId || me,
          ...(r.split ? { splitMethod: d.splitMethod, selectedIds: d.splitMethod === 'selected' ? d.selectedIds : repo.memberIds(gid) } : {}),
        },
      });
    }
  }

  api = openDialog({
    title: '說一句話新增', subtitle: html`存到 ${space.icon} ${space.name}`, submitLabel: '儲存', size: 'say-modal',
    body: body(),
    footer: html`<button type="button" class="btn btn-ghost btn-sm" data-dlg="full">完整表單</button>`,
    initialFocus: '#say_text',
    onInput: (e) => {
      const t = e.target;
      if (t.name === 'say') reparse(t.value);
      else if (t.name === 'sayTitle') st.a.title = t.value;
      else if (t.name === 'sayAmount') {
        const v = t.value.replace(/[^\d]/g, '');
        st.a.amount = v ? Number(v) : 0;
        api.el.querySelector('[data-row="amount"]')?.classList.toggle('need', !v || Number(v) <= 0);
      }
    },
    onChange: (e) => {
      const t = e.target;
      if (t.name === 'sayDate' && isValidDate(t.value)) { st.a.date = t.value; paint(); }
      if (t.name === 'sayTime' && isValidTime(t.value)) { st.a.time = t.value; paint(); }
      if (t.name === 'sayCat') st.a.categoryId = t.value;
    },
    actions: {
      example: (b) => {
        const ta = api.el.querySelector('#say_text');
        ta.value = b.dataset.v;
        reparse(ta.value);
      },
      pick: (b) => {
        const { q, v } = b.dataset;
        if (q === 'kind') { st.a = { kind: v, title: st.a.title, amount: st.a.amount }; }
        else if (q === 'split') { st.a.split = v; if (v === 'pick' && !st.a.splitIds) st.a.splitIds = resolve().splitIds?.length ? resolve().splitIds : [me]; }
        else if (q === 'people') { st.a.people = v; if (v === 'pick' && !st.a.peopleIds) st.a.peopleIds = resolve().peopleIds?.length ? resolve().peopleIds : [me]; }
        else if (q === 'payer') st.a.payerId = v;
        else st.a[q] = v;
        paint();
      },
      toggle: (b) => {
        const { q, v } = b.dataset;
        const cur = new Set(st.a[q] || resolve()[q] || []); // 從畫面上已經選的人開始加減（句子裡講到的人也算）
        if (cur.has(v)) cur.delete(v); else cur.add(v);
        st.a[q] = members.map((u) => u.id).filter((id) => cur.has(id));
        paint();
      },
      full: () => openFull(),
    },
    onSubmit: () => {
      if (!st.p?.text) { const e = new Error('先說一句話，或打字輸入要記的內容'); e.name = 'ValidationError'; throw e; }
      const r = resolve();
      if (r.missing.length) {
        paint();
        api.el.querySelector('.say-row.need')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
        const e = new Error(`還差一點：${r.missing.map(([, m]) => m.replace(/^請(輸入|選)/, '')).join('、')}`);
        e.name = 'ValidationError';
        e.fields = Object.fromEntries(r.missing.map(([k, m]) => [`q_${k}`, m]));
        throw e;
      }
      const data = buildData(r);
      if (r.isEvent) {
        const rec = repo.createEvent(gid, data);
        const others = rec.participants.filter((x) => x.userId !== me).length;
        toast(`已新增行程「${rec.title}」${fmtShort(rec.startDate)}${others ? `，並邀請了 ${others} 位成員` : ''}`, {
          actionLabel: '修改', onAction: () => openEventForm(ctx, { gid, event: repo.getEvent(rec.id) }),
        });
      } else {
        const tx = repo.createTransaction(gid, data);
        toast(`已新增${tx.type === 'income' ? '收入' : '支出'}「${tx.title}」${formatMoney(tx.amount, tx.currency)}`, {
          actionLabel: '修改', onAction: () => openTxForm(ctx, { gid, tx: repo.getTransaction(tx.id) }),
        });
      }
      return true;
    },
  });
  // 鍵盤上的「完成」：收起鍵盤，看下面的確認內容（不換行、不直接儲存）
  api.el.querySelector('#say_text').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); e.target.blur(); }
  });
  return api;
}
