// 「說一句話新增」的解析規則：把一句中文（打字或 iPhone 鍵盤聽寫）拆成帳目或行程的欄位。
// 純函式，不碰畫面與儲存，也不連網路。看不懂的欄位一律留空（null），由畫面用選項詢問，絕不亂猜後直接存。
import { addDays, addMonthStr, daysInMonth, diffDays, isValidDate, monthEnd, parseDate, toDateStr, weekday } from './dates.js?v=fbe633cf92';

// ───────── 文字整理 ─────────
const SIMPLIFIED = { 块: '塊', 号: '號', 点: '點', 两: '兩', 万: '萬', 钱: '錢', 后: '後', 礼: '禮', 费: '費', 电: '電', 时: '時', 钟: '鐘', 个: '個' };
export function normalize(text) {
  let s = String(text || '')
    .replace(/[\uFF01-\uFF5E]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)) // 全形英數符號 → 半形
    .replace(/[\u3000\s]+/g, ' ')
    .replace(/[块号点两万钱后礼费电时钟个]/g, (c) => SIMPLIFIED[c]);
  s = s.replace(/禮拜|星期/g, '週')
    .replace(/(上|下|這|本|每)周/g, '$1週')
    .replace(/周(?=[一二三四五六日天末])/g, '週')
    .replace(/今晚/g, '今天晚上').replace(/明晚/g, '明天晚上').replace(/昨晚/g, '昨天晚上')
    .replace(/今早/g, '今天早上').replace(/明早/g, '明天早上');
  return s.trim().replace(/[。！!？?～~，,、；;\s]+$/, '');
}

// ───────── 中文數字 ─────────
const CN_DIGIT = { 零: 0, 〇: 0, 一: 1, 二: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const CN_UNIT = { 十: 10, 百: 100, 千: 1000 };
/** 「一千二」→1200、「兩百五」→250、「三萬五」→35000、「1.5萬」→15000、「二十」→20；看不懂回傳 null */
export function cnNumber(str) {
  const s = String(str).replace(/,/g, '');
  if (/^\d+(\.\d+)?$/.test(s)) return Number(s);
  if (/^[零〇一二三四五六七八九]+$/.test(s) && s.length > 1) return Number([...s].map((c) => CN_DIGIT[c]).join(''));
  const toks = s.match(/\d+(?:\.\d+)?|[零〇一二兩三四五六七八九十百千萬]/g);
  if (!toks || toks.join('') !== s) return null;
  let total = 0; let section = 0; let cur = null; let lastUnit = 0; let zero = false;
  for (const t of toks) {
    if (t === '萬') {
      section += cur ?? 0;
      total += (section || 1) * 10000;
      section = 0; cur = null; lastUnit = 10000; zero = false;
    } else if (CN_UNIT[t]) {
      section += (cur ?? 1) * CN_UNIT[t];
      cur = null; lastUnit = CN_UNIT[t]; zero = false;
    } else {
      const v = /\d/.test(t) ? Number(t) : CN_DIGIT[t];
      if (v === 0 && !/\d/.test(t)) { zero = true; continue; }
      if (cur != null) return null; // 「一二百」這類看不懂的寫法
      cur = v;
    }
  }
  if (cur != null) section += !zero && lastUnit >= 100 ? cur * (lastUnit / 10) : cur;
  const n = total + section;
  return Number.isFinite(n) ? n : null;
}

// ───────── 關鍵字 ─────────
const CAT_RULES = {
  expense: [
    ['水電瓦斯', /水費|電費|瓦斯|水電|天然氣/],
    ['醫療', /看醫生|看診|回診|掛號|藥|醫院|診所|牙醫|復健|健檢|疫苗/],
    ['交通', /油錢|油費|加油|停車|捷運|公車|計程車|小黃|uber|高鐵|台鐵|火車|客運|悠遊卡|機票|車票|過路費|etc|車資|機車|修車|洗車|輪胎|保養/i],
    ['旅遊', /住宿|飯店|民宿|旅館|旅行|旅遊|出國|訂房/],
    ['娛樂', /電影|ktv|唱歌|遊戲|門票|演唱會|netflix|串流|展覽|遊樂園/i],
    ['居家', /房租|租金|管理費|網路費|電話費|第四台|家具|修繕|維修|裝潢|家電|冰箱|冷氣|洗衣機|電視|沙發|床墊|棉被|枕頭|ikea|特力屋/i],
    ['日用品', /全聯|好市多|costco|家樂福|大潤發|屈臣氏|康是美|寶雅|衛生紙|衛生棉|洗衣|洗碗精|牙膏|洗髮|沐浴|垃圾袋|尿布|電池|燈泡|日用品|超市/i],
    ['餐飲', /早餐|午餐|晚餐|宵夜|消夜|早午餐|吃|飯|餐|火鍋|咖啡|飲料|手搖|奶茶|拿鐵|豆漿|牛奶|鮮奶|雞蛋|啤酒|便當|麵|外送|下午茶|點心|甜點|蛋糕|月餅|餅乾|零食|冰淇淋|料理|小吃|包子|饅頭|蛋餅|三明治|漢堡|水餃|滷味|天婦羅|燒肉|披薩|壽司|水果|菜|食材|鹹酥雞|炸雞|雞排|麥當勞|肯德基|星巴克/],
  ],
  income: [
    ['薪資', /薪水|薪資|獎金|年終|加班費/],
    ['家用', /家用|生活費/],
    ['退款', /退款|退費|退貨|退錢/],
  ],
  event: [
    ['醫療', /回診|看診|看醫生|掛號|牙醫|醫院|診所|復健|疫苗|健檢|拿藥|檢查/],
    ['工作', /開會|會議|上班|出差|加班|面試|工作|客戶|簡報/],
    ['旅遊', /旅遊|旅行|出國|飛機|班機|露營|出遊|住宿/],
    ['約會', /約會|紀念日|情人節/],
    ['家務', /打掃|倒垃圾|大掃除|洗衣|整理|曬被|修理/],
    ['家庭', /家庭|家人|回家|聚餐|吃飯|爸|媽|阿嬤|阿公|奶奶|爺爺|外婆|外公|全家|生日|拜拜|掃墓|小孩|接送/],
  ],
};
const INCOME_RE = /薪水|薪資|收入|收到|領到|入帳|退款|退費|退錢|獎金|年終|中獎|利息|股利|家用(?!品)|生活費|賺/;
const MONEY_HINT_RE = /付|買|花|繳|費|錢|帳單|元|塊|\$/;
const MONEY_STRONG_RE = /費|錢|帳單|繳|付款/;
const ALL_RE = /大家|全家|全部的?人|所有人|全員|一家人/;

// ───────── 數字樣式 ─────────
const N2 = '(\\d{1,2}|[一二兩三四五六七八九十]{1,3})';
const NUM_CHARS = '[\\d,.零〇一二兩三四五六七八九十百千萬]';
const PERIOD = '(凌晨|半夜|清晨|一早|早上|上午|早|中午|下午|午後|傍晚|晚上|晚間|夜裡|晚)';
const PERIOD_WORD = /凌晨|半夜|清晨|一早|早上|上午|中午|下午|午後|傍晚|晚上|晚間|夜裡/;
const SPLIT_END = '分(?:攤)?(?![別鐘店享手開數])';
// 數字後面接這些字時不是金額（3天、2個、5點…）；但「天婦羅、點心、月餅」這類品名不算
const NOT_MONEY = '(?!\\s*(?:[人個位次張瓶件樓歲公斤週號份]|杯(?!子)|碗(?!粿)|包(?!子|包)|年(?!菜|糕|貨)|月(?!餅|子餐)|天(?!婦)|日(?!用|本|式)|點(?!心)|小時|分(?!攤|給|著)))';
const WD = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 0, 天: 0, 末: 6 };

function num(s) { const n = cnNumber(s); return n == null ? null : n; }
const categoryOf = (kind, s) => (CAT_RULES[kind] || []).find(([, re]) => re.test(s))?.[0] || null;
/** 只看文字猜分類名稱（一般表單依標題自動選分類用）；kind：expense、income、event；猜不到回傳 null */
export const guessCategoryName = (kind, text) => categoryOf(kind, normalize(text));

/** 依時段把「三點」換成 24 小時制；回傳 { h, guess }（guess＝沒講上午下午，是猜的） */
function hour24(h, period) {
  if (h > 24) return null;
  if (h === 24) return { h: 0, guess: false };
  if (period) {
    if (/凌晨|半夜|清晨/.test(period)) return { h: h === 12 ? 0 : h, guess: false };
    if (/一早|早上|上午|^早$/.test(period)) return { h, guess: false };
    if (period === '中午') return { h: h <= 2 ? h + 12 : h, guess: false };
    if (h === 12) return { h: /晚|夜/.test(period) ? 0 : 12, guess: false };
    return { h: h < 12 ? h + 12 : h, guess: false };
  }
  if (h >= 13 || h === 0) return { h, guess: false };
  if (h === 12) return { h: 12, guess: true };
  return { h: h <= 6 ? h + 12 : h, guess: true };
}
const pad = (n) => String(n).padStart(2, '0');
const hm = (h, m) => `${pad(h)}:${pad(m)}`;
function addMinutes(t, mins) {
  const [h, m] = t.split(':').map(Number);
  const v = Math.min(23 * 60 + 59, h * 60 + m + mins);
  return hm(Math.floor(v / 60), v % 60);
}

/**
 * 解析一句話。
 * @param {string} text 使用者輸入的句子
 * @param {object} o today（YYYY-MM-DD）、members（[{id, name}]）、meId、hasGroup（是不是多人群組）
 * @returns 欄位；null 代表句子裡沒講到（或看不懂），畫面要用選項問
 */
export function parseQuick(text, { today, members = [], meId = null } = {}) {
  const src = normalize(text);
  let rest = src;
  const take = (re, fn, keep = false) => {
    // 找到就把那段文字換成空白（避免日期、時間的數字被當成金額，也不留在標題裡）；fn 回傳 false 代表這個不算，繼續找下一個
    // keep：第一個括號只是用來檢查「前面是什麼字」，要留在句子裡（舊版 iPhone 不支援 (?<!…) 這種寫法，所以改用這個方式）
    const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
    for (const m of rest.matchAll(g)) {
      const r = fn(...m);
      if (r === false) continue;
      rest = `${rest.slice(0, m.index)}${keep ? m[1] : ''} ${rest.slice(m.index + m[0].length)}`;
      return r ?? true;
    }
    return null;
  };
  const out = {
    text: src, kind: null, title: '', amount: null, multiAmount: false,
    date: null, monthOnly: null, time: null, endTime: null, timeGuess: false, timeAlt: null, period: null, allDay: false,
    recurrence: null, payerId: null, payerKnown: false, payerUnclear: false, split: null, participants: null, categoryName: null,
  };
  if (!src) return out;

  // ── 重複（只用在行程） ──
  let rec = null;
  take(/每(?:個)?週([一二三四五六日天])/, (m, d) => { rec = { freq: 'weekly', wd: WD[d] }; });
  if (!rec) take(/每兩週|隔週/, () => { rec = { freq: 'biweekly' }; });
  if (!rec) take(new RegExp(`每(?:個)?月\\s*${N2}\\s*[號日]`), (m, d) => { const v = num(d); if (!v || v > 31) return false; rec = { freq: 'monthly', day: v }; });
  if (!rec) take(/每天|每日|天天/, () => { rec = { freq: 'daily' }; });

  // ── 日期（先記下規格，等知道是帳目還是行程再決定年份、月份往前或往後推） ──
  let dspec = null;
  const ymd = new RegExp(`(\\d{4}|[〇零一二三四五六七八九]{4})\\s*[年/.-]\\s*${N2}\\s*[月/.-]\\s*${N2}\\s*[日號]?`);
  take(ymd, (m, y, mo, d) => { dspec = { y: num(y), m: num(mo), d: num(d) }; });
  if (!dspec) take(new RegExp(`${N2}\\s*月\\s*${N2}(?![\\d元塊.萬千百])\\s*[日號]?`), (m, mo, d) => { dspec = { m: num(mo), d: num(d) }; });
  if (!dspec) take(/(^|[^\d/])(\d{1,2})\s*\/\s*(\d{1,2})(?![\d/])/, (m, pre, mo, d) => { dspec = { m: Number(mo), d: Number(d) }; }, true);
  if (!dspec) {
    take(/大後天|大前天|後天|前天|明天|明日|今天|今日|昨天|昨日/, (m) => {
      dspec = { rel: { 大後天: 3, 大前天: -3, 後天: 2, 前天: -2, 明天: 1, 明日: 1, 今天: 0, 今日: 0, 昨天: -1, 昨日: -1 }[m] };
    });
  }
  if (!dspec) take(new RegExp(`${N2}\\s*天(後|前|以後|以前)`), (m, n, dir) => { const v = num(n); if (!v) return false; dspec = { rel: dir.endsWith('後') ? v : -v }; });
  if (!dspec) {
    take(/(上上|下下|上個|下個|這個|上|下|這|本)?週([一二三四五六日天末])/, (m, pre, d) => {
      const week = pre ? { 上上: -2, 下下: 2, 上個: -1, 下個: 1, 這個: 0, 上: -1, 下: 1, 這: 0, 本: 0 }[pre] : null;
      dspec = { wd: WD[d], week };
    });
  }
  if (!dspec) {
    take(new RegExp(`(這個月|本月|這月|上個月|上月|下個月|下月|${N2}\\s*月)\\s*(底|初|中)?`), (m, mo, _n, part) => {
      const rel = { 這個月: 0, 本月: 0, 這月: 0, 上個月: -1, 上月: -1, 下個月: 1, 下月: 1 }[mo];
      const mv = rel == null ? num(mo.replace(/\s*月$/, '')) : null;
      if (rel == null && (!mv || mv > 12)) return false;
      dspec = { month: rel == null ? { m: mv } : { rel }, part: part || null };
    });
  }
  if (!dspec) take(new RegExp(`${N2}\\s*[號日](?![本遊子])`), (m, d) => { const v = num(d); if (!v || v > 31) return false; dspec = { d: v }; });

  // ── 時間 ──
  const tPart = `(?:(\\d{1,2}):(\\d{2})|${N2}\\s*[點時](?![點心數])\\s*(?:(半|一刻|三刻)|${N2}\\s*分?)?(?:鐘)?)`;
  const timeRe = new RegExp(`${PERIOD}?\\s*${tPart}(?:\\s*(?:到|至|-|~|—)\\s*${PERIOD}?\\s*${tPart})?`);
  take(timeRe, (...g) => {
    const [, p1, hh1, mm1, h1, q1, m1, p2, hh2, mm2, h2, q2, m2] = g;
    const one = (period, hh, mm, h, q, mi) => {
      const raw = hh != null ? Number(hh) : num(h);
      if (raw == null) return null;
      // 「買一點水果」的「一點」不是一點鐘：沒有時段、沒有分鐘時不算
      if (h === '一' && !period && !q && mi == null && !/鐘/.test(g[0])) return null;
      const hr = hour24(raw, period);
      if (!hr || hr.h > 23) return null;
      let min = mm != null ? Number(mm) : 0;
      if (q === '半') min = 30; else if (q === '一刻') min = 15; else if (q === '三刻') min = 45; else if (mi != null) min = num(mi) ?? 0;
      if (min > 59) return null;
      return { t: hm(hr.h, min), guess: hr.guess, raw, mm: min };
    };
    const a = one(p1, hh1, mm1, h1, q1, m1);
    if (!a) return false;
    out.time = a.t; out.timeGuess = a.guess; out.period = p1 || null;
    if (a.guess && a.raw !== 12) out.timeAlt = hm((Number(a.t.slice(0, 2)) + 12) % 24, a.mm);
    if (hh2 != null || h2 != null) {
      // 結束時間沒講時段時，跟著開始時間（「下午3點到5點」）
      let b = one(p2 || p1, hh2, mm2, h2, q2, m2);
      if (b && !p2 && !p1 && b.t < a.t) b = one('下午', hh2, mm2, h2, q2, m2);
      if (b && b.t > a.t) out.endTime = b.t;
    }
    return true;
  });
  if (!out.time) take(PERIOD_WORD, (m) => { out.period = m; });
  take(/(?:一)?整天|全天/, () => { out.allDay = true; });
  let duration = null;
  take(new RegExp(`(半|${N2})\\s*(?:個)?(?:半)?\\s*(?:小時|鐘頭)`), (m, n) => {
    const v = n === '半' ? 0.5 : num(n);
    if (!v) return false;
    duration = Math.round((v + (/個半|半小時|半鐘頭/.test(m) && n !== '半' ? 0.5 : 0)) * 60);
  });

  // ── 金額 ──
  const amounts = [];
  const strong = [
    new RegExp(`(?:NT\\$?|NTD|\\$)\\s*(${NUM_CHARS}+)`, 'gi'),
    new RegExp(`(${NUM_CHARS}+)\\s*(?:元|塊錢|塊|圓|NTD|NT)`, 'gi'),
  ];
  for (const re of strong) {
    rest = rest.replace(re, (m, n) => { const v = cnNumber(n); if (v == null || v <= 0) return m; amounts.push(v); return ' '; });
  }
  if (!amounts.length) {
    const weak = [ // 第一個括號：數字前面的那個字，要原樣留著
      new RegExp(`(^|[^\\d.])(\\d[\\d,]*(?:\\.\\d+)?)(?![\\d,.])${NOT_MONEY}`, 'g'),
      /()([一二兩三四五六七八九][零〇一二兩三四五六七八九十百千萬]*[百千萬][零〇一二兩三四五六七八九十百千萬]*)(?![人個份位次張杯碗瓶包件樓歲])/g,
    ];
    for (const re of weak) {
      rest = rest.replace(re, (m, pre, n) => { const v = cnNumber(n); if (v == null || v <= 0) return m; amounts.push(v); return `${pre} `; });
    }
  }
  if (amounts.length) {
    out.amount = Math.round(amounts[0]);
    out.multiAmount = amounts.length > 1;
  }

  // ── 人：誰付的、怎麼分、誰要參加 ──
  // 成員名字；三個字的中文名也認得後兩個字（「陳美玲」講「美玲」），但兩個人撞名時不用
  const people = members.filter((u) => u.name && u.name !== '我');
  const full = new Map(people.map((u) => [u.name, u.id]));
  const alias = new Map();
  const dup = new Set();
  people.forEach((u) => {
    const a = /^[\u4e00-\u9fff]{3}$/.test(u.name) ? u.name.slice(1) : null;
    if (!a || full.has(a)) return; // 有人的全名就叫這兩個字時，以全名為準
    if (alias.has(a) && alias.get(a) !== u.id) dup.add(a); else alias.set(a, u.id);
  });
  dup.forEach((n) => alias.delete(n));
  const nameMap = new Map([...alias, ...full]);
  const names = [...nameMap.keys()].sort((a, b) => b.length - a.length);
  const nameAlt = names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const who = (s) => (s === '我' ? meId : nameMap.get(s) || null);
  const mentioned = (u) => names.some((n) => nameMap.get(n) === u.id && src.includes(n));
  const nameOrMe = nameAlt ? `(?:${nameAlt}|我)` : '我';
  let payerId = null; let payerKnown = false; let split = null;
  // 「幫美珠買藥」：我付，只算在美珠身上
  const helpFor = nameAlt && new RegExp(`幫\\s*(${nameAlt})\\s*(?:付|買|出|墊|代墊)`).exec(rest);
  if (helpFor) { payerId = meId; payerKnown = true; split = { method: 'selected', ids: [who(helpFor[1])] }; }
  if (!payerKnown) {
    take(new RegExp(`(${nameOrMe}|他|她)\\s*(?:先)?(?:付了|付錢|付款|付|出錢|墊了|墊|代墊|刷卡)`), (m, n) => {
      payerKnown = true; payerId = who(n);
      // 「跟俊榮吃火鍋，他付的」：句子裡只提到一位其他成員時，「他／她」就是那個人
      if (!payerId && n !== '我') {
        const named = people.filter((u) => u.id !== meId && mentioned(u));
        if (named.length === 1) payerId = named[0].id;
      }
    });
  }
  if (!payerKnown) {
    take(new RegExp(`(${nameOrMe})\\s*請客|(${nameOrMe})\\s*請(?=吃|喝)`), (m, a, b) => {
      payerKnown = true; payerId = who(a || b); split = { method: 'payer' };
    });
  }
  // 「我跟俊榮分」「俊榮和美珠分」「晚餐900跟俊榮分」（前面只有「跟」時，講話的人或付錢的人也算一份）
  const subject = () => (payerKnown && payerId ? payerId : meId);
  const idsIn = (s, re) => (s.match(new RegExp(re, 'g')) || []).map(who).filter(Boolean);
  const group = new RegExp(`([和跟與]\\s*)?(${nameOrMe}(?:\\s*[和跟與、,及]?\\s*${nameOrMe})*)\\s*(?:兩個人|兩個|三個人|三個|[一二兩三四五六七八九\\d]\\s*個?人)?\\s*(?:一起)?(?:平均)?(?:平)?${SPLIT_END}`);
  take(group, (m, lead, list) => {
    const ids = [...new Set([...(lead ? [subject()] : []), ...idsIn(list, nameOrMe)])].filter(Boolean);
    if (ids.length < 2) return false;
    split = { method: 'selected', ids };
  });
  if (!split) {
    take(new RegExp(`(?:我們)?\\s*([一二兩三四五六七八九\\d])\\s*(?:個人|個|人)\\s*(?:一起)?(?:平均)?(?:平)?${SPLIT_END}`), (m, n) => {
      const k = num(n);
      if (k === members.length) { split = { method: 'equal' }; return; }
      const named = people.filter((u) => u.id !== meId && mentioned(u)).map((u) => u.id);
      if (k === named.length + 1 && meId) split = { method: 'selected', ids: [meId, ...named] };
      else if (k === 1) split = { method: 'payer' };
      else return false;
    });
  }
  if (!split) {
    take(new RegExp(`(?:大家|全家|全部的?人|所有人|全員)\\s*(?:一起)?(?:平均)?(?:平)?${SPLIT_END}`), () => { split = { method: 'equal' }; });
  }
  if (!split) {
    take(new RegExp(`(?:一起|平均)\\s*(?:平均)?(?:平)?${SPLIT_END}|平分|均分|平攤|\\b[Aa]{2}\\b\\s*制?`), () => {
      // 「跟俊榮吃飯900平分」：是跟俊榮兩個人分，不是全部的人（除非有講「大家」）
      const withRe = nameAlt && new RegExp(`[和跟與陪帶約]\\s*((?:${nameAlt})(?:\\s*[和跟與、,及]?\\s*(?:${nameAlt}))*)`, 'g');
      const mates = withRe && !ALL_RE.test(src) ? [...src.matchAll(withRe)].flatMap((x) => idsIn(x[1], nameAlt)) : [];
      split = mates.length ? { method: 'selected', ids: [...new Set([subject(), ...mates])] } : { method: 'equal' };
    });
  }
  if (!split) {
    take(/不用分|不分攤|不分|自己的|自己出|自己付|個人的|只有我/, () => { split = { method: 'payer' }; });
  }
  if (!split) take(/(?:要|再|一起)?分攤/, () => {}); // 只講「分攤」沒講跟誰分：畫面會問，字不留在標題裡
  if (split?.ids) split.ids = split.ids.filter(Boolean);
  if (split?.ids && !split.ids.length) split = null;
  if (split?.ids && split.ids.length > 1 && split.ids.length === members.length) split = { method: 'equal' };

  // 參加的人（行程）
  let participants = null;
  if (/只有我|我自己/.test(src)) participants = { ids: [meId] };
  else if (ALL_RE.test(src)) participants = { all: true };
  else {
    const named = people.filter((u) => u.id !== meId && mentioned(u)).map((u) => u.id);
    if (named.length) participants = { ids: [...(/^(?!.*幫).*(我|跟|和|陪|帶|一起)/.test(src) ? [meId] : []), ...named].filter(Boolean) };
  }

  // ── 是帳目還是行程 ──
  if (out.amount != null) out.kind = INCOME_RE.test(src) ? 'income' : 'expense';
  else if (dspec || out.time || rec || out.allDay) out.kind = !out.time && !rec && MONEY_STRONG_RE.test(src) ? 'expense' : 'event';
  else if (MONEY_HINT_RE.test(src) || payerKnown || split) out.kind = INCOME_RE.test(src) ? 'income' : 'expense';
  else if (participants) out.kind = 'event';
  const isEvent = out.kind === 'event';

  // ── 決定日期（行程往未來找、帳目往過去找） ──
  const t = parseDate(today);
  const dir = isEvent ? 1 : -1;
  const fix = (y, m, d) => (m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(y, m) ? toDateStr(y, m, d) : null);
  if (isEvent && rec) out.recurrence = { freq: rec.freq };
  if (rec?.wd != null && isEvent && !dspec) dspec = { wd: rec.wd, week: null };
  if (rec?.day && isEvent && !dspec) dspec = { d: rec.day };
  if (dspec) {
    if (dspec.rel != null) out.date = addDays(today, dspec.rel);
    else if (dspec.y) out.date = fix(dspec.y < 100 ? 2000 + dspec.y : dspec.y, dspec.m, dspec.d);
    else if (dspec.m && dspec.d) {
      let d = fix(t.y, dspec.m, dspec.d);
      // 「1/5」在 12 月講的是明年；在 1 月講「12/20」的帳目是去年（超過一個月才換年）
      if (d && dir > 0 && diffDays(today, d) < -31) d = fix(t.y + 1, dspec.m, dspec.d);
      if (d && dir < 0 && diffDays(today, d) > 31) d = fix(t.y - 1, dspec.m, dspec.d);
      out.date = d;
    } else if (dspec.d) {
      let ym = today.slice(0, 7);
      const d0 = fix(t.y, t.m, dspec.d);
      // 行程：日子過了就是下個月；帳目：一週內的日子算這個月（「20號繳卡費」），再後面才是上個月
      if (dir > 0 && (!d0 || d0 < today)) ym = addMonthStr(ym, 1);
      if (dir < 0 && (!d0 || diffDays(today, d0) > 7)) ym = addMonthStr(ym, -1);
      const [y, m] = ym.split('-').map(Number);
      out.date = fix(y, m, dspec.d);
    } else if (dspec.wd != null) {
      const monday = addDays(today, -((weekday(today) + 6) % 7));
      const off = (dspec.wd + 6) % 7; // 週一＝0 … 週日＝6
      if (dspec.week != null) out.date = addDays(monday, dspec.week * 7 + off);
      else {
        // 只講「週三」：行程找今天以後最近的週三，帳目找今天以前最近的週三
        const diff = (dspec.wd - weekday(today) + 7) % 7;
        out.date = dir > 0 ? addDays(today, diff) : addDays(today, diff ? diff - 7 : 0);
      }
    } else if (dspec.month) {
      let ym;
      if (dspec.month.rel != null) ym = addMonthStr(today.slice(0, 7), dspec.month.rel);
      else {
        let y = t.y;
        if (dir > 0 && dspec.month.m < t.m) y += 1;
        if (dir < 0 && dspec.month.m > t.m) y -= 1;
        ym = `${y}-${pad(dspec.month.m)}`;
      }
      if (dspec.part === '底') out.date = monthEnd(ym);
      else if (dspec.part === '初') out.date = `${ym}-01`;
      else if (dspec.part === '中') out.date = `${ym}-15`;
      else out.monthOnly = ym;
    }
    if (out.date && !isValidDate(out.date)) out.date = null;
  }
  if (isEvent && out.time) {
    out.endTime = out.endTime || addMinutes(out.time, duration || 60);
    if (out.endTime <= out.time) { if (out.time > '23:58') out.time = '23:58'; out.endTime = '23:59'; }
  }

  // ── 人 ──
  if (!isEvent) {
    out.payerId = payerKnown ? payerId : null;
    out.payerKnown = payerKnown && !!payerId;
    out.payerUnclear = payerKnown && !payerId;
    out.split = split;
  } else {
    out.participants = participants;
  }

  // ── 分類 ──
  out.categoryName = categoryOf(isEvent ? 'event' : out.kind === 'income' ? 'income' : 'expense', src);

  // ── 標題：拿掉已經用掉的部分與贅字 ──
  let title = rest
    .replace(/[,;、]+/g, ' ')
    .replace(/^\s*(?:幫我|請|麻煩)?\s*(?:記一下|記一筆|記帳|記錄|新增|加一筆|加一個|提醒我|提醒)\s*/, '')
    .replace(/(?:花了|付了|總共|一共|合計|用了|繳了|大概|左右)(?=\s|$)/g, ' ')
    .replace(/\s+/g, ' ');
  for (let i = 0; i < 3; i++) {
    title = title.trim()
      .replace(/^(?:我們|我)(?=[要會想去有在跟和帶陪也先就]|$)/, '')
      .replace(/^(?:要去|想要|要|想|需要|預計|打算|記得|然後|，|,|、)(?=.)/, '')
      .replace(/\s*(?:了|的|喔|哦|啦|吧|囉|耶|呢|一下|要|和|跟|，|,|、|。)+$/, '');
  }
  if (isEvent) title = title.replace(/^去(?=..)/, '');
  title = title.replace(/([\u4e00-\u9fff])\s+(?=[\u4e00-\u9fff])/g, '$1').replace(/\s{2,}/g, ' ').trim();
  out.title = title.slice(0, isEvent ? 60 : 40);
  return out;
}
