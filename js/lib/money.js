// 金額一律以「該幣別最小顯示單位」的整數儲存（新台幣、日圓為元；美元、歐元為分），避免浮點誤差。
export const CURRENCIES = {
  TWD: { code: 'TWD', name: '新台幣', symbol: '$', decimals: 0 }, // 家人都用台幣：顯示成 $1,234 就好，不寫 NT$
  JPY: { code: 'JPY', name: '日圓', symbol: '¥', decimals: 0 },
  USD: { code: 'USD', name: '美元', symbol: 'US$', decimals: 2 },
  EUR: { code: 'EUR', name: '歐元', symbol: '€', decimals: 2 },
  KRW: { code: 'KRW', name: '韓元', symbol: '₩', decimals: 0 },
};
export const BASE_CURRENCY = 'TWD';
const MAX = 1e12;

export function parseAmount(input, currency = BASE_CURRENCY, { allowZero = false } = {}) {
  const c = CURRENCIES[currency];
  if (!c) return { ok: false, error: '不支援的幣別' };
  const s = String(input ?? '').trim().replace(/[,，\s]/g, '');
  if (s === '') return { ok: false, error: '請輸入金額' };
  if (!/^\d+(\.\d+)?$/.test(s)) return { ok: false, error: '金額只能包含數字與小數點' };
  const [int, frac = ''] = s.split('.');
  if (frac.length > c.decimals) {
    return { ok: false, error: c.decimals === 0 ? `${c.name}金額請輸入整數` : `${c.name}最多 ${c.decimals} 位小數` };
  }
  const value = Number(int) * 10 ** c.decimals + Number((frac + '0'.repeat(c.decimals)).slice(0, c.decimals) || 0);
  if (!allowZero && value <= 0) return { ok: false, error: '金額需大於 0' };
  if (value > MAX) return { ok: false, error: '金額過大' };
  return { ok: true, value };
}

export function toInputString(minor, currency = BASE_CURRENCY) {
  const c = CURRENCIES[currency] || CURRENCIES.TWD;
  return c.decimals ? (minor / 10 ** c.decimals).toFixed(c.decimals) : String(minor);
}

export function formatMoney(minor, currency = BASE_CURRENCY, { sign = false } = {}) {
  const c = CURRENCIES[currency] || CURRENCIES.TWD;
  const abs = Math.abs(minor) / 10 ** c.decimals;
  const num = abs.toLocaleString('zh-TW', { minimumFractionDigits: c.decimals, maximumFractionDigits: c.decimals });
  const prefix = minor < 0 ? '−' : sign && minor > 0 ? '+' : '';
  return `${prefix}${c.symbol}\u00a0${num}`; // 符號和數字之間空一格（不斷行的空白），例如 $ 3,115
}

/** 外幣換算為新台幣（四捨五入到元）。rate 為「1 單位外幣 = rate 新台幣」 */
export function convertToBase(minor, currency, rate) {
  if (currency === BASE_CURRENCY) return minor;
  const c = CURRENCIES[currency];
  return Math.round((minor / 10 ** c.decimals) * rate);
}
