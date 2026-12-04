// 安全的 HTML 樣板：所有插入值預設會被跳脫，只有 raw() 包住的內容不跳脫。
export class SafeHTML {
  constructor(value) { this.value = value; }
  toString() { return this.value; }
}

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export function escapeHTML(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
}

function toHTML(v) {
  if (v == null || v === false) return '';
  if (v instanceof SafeHTML) return v.value;
  if (Array.isArray(v)) return v.map(toHTML).join('');
  return escapeHTML(v);
}

export function html(strings, ...values) {
  let out = '';
  strings.forEach((s, i) => {
    out += s;
    if (i < values.length) out += toHTML(values[i]);
  });
  return new SafeHTML(out);
}

export const raw = (s) => new SafeHTML(String(s ?? ''));
export const render = (v) => toHTML(v);
