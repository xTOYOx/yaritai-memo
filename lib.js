// 計算だけ。DOM と Firebase に触らない（node で試験するため）
export const PAPER = { // 名前, 紙, インク, 印, 写真の上の文字
  sky: ['水色', '#b0d8f0', '#2d3047', '#a01f45', '#e7f3fb'], pink: ['桃', '#f7c0d0', '#2d3047', '#a01f45', '#fdecf1'],
  orange: ['橙', '#ffd3a8', '#2d3047', '#a01f45', '#fff2e5'], green: ['若草', '#c0dfb4', '#2d3047', '#a01f45', '#ecf5e9'],
  kraft: ['クラフト', '#efcf80', '#1a150a', '#96210f', '#faf1d9'], violet: ['藤', '#d3c8ee', '#2d3047', '#a01f45', '#f2eefa'],
  white: ['白', '#ffffff', '#2d3047', '#b32650', '#ffffff'], night: ['夜', '#1f1d1a', '#efcf80', '#ff9d7a', '#faf1d9'],
};
export const LIMIT = { title: 60, place: 40, link: 500, name: 12, comment: 140, lines: 10, note: 200, wants: 50, comments: 200 };

export const esc = s => String(s ?? '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));

const colorName = c => typeof c === 'string' && Object.hasOwn(PAPER, c) ? c : 'sky';
export function paperStyle(color) {
  const c = colorName(color), p = PAPER[c];
  return `--by:${p[1]};--pi:${p[2]};--band:${p[2]};--mark:${p[3]};--lite:${p[4]};--pg:${c === 'night' ? '#2c2925' : `color-mix(in srgb,${p[1]} 38%,#fff)`}`;
}

export function dateParts(ymd) {
  const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(ymd);
  if (!m) return null;
  const x = new Date(+m[1], m[2] - 1, +m[3]);
  // 2/30 のような日は Date が繰り上げるので、戻して確かめる
  if (x.getMonth() !== m[2] - 1 || x.getDate() !== +m[3]) return null;
  return { md: `${x.getMonth() + 1}/${x.getDate()}`, year: x.getFullYear(), wd: '日月火水木金土'[x.getDay()] };
}
export function when(ymd) {
  const d = dateParts(ymd);
  return d ? `${d.md}(${d.wd})` : '';
}
// toISOString は UTC なので朝は前日になる
export const today = (now = new Date()) =>
  `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

// firestore.rules と同じく小文字の http/https だけ
const isLink = s => typeof s === 'string' && /^https?:\/\/\S+$/.test(s);
const str = v => typeof v === 'string' ? v : '';
const day = v => typeof v === 'string' && dateParts(v) ? v : '';
const num = (v, max, def) => Number.isFinite(v) ? Math.min(max, Math.max(0, v)) : def;

// 写真の見せ方：左右 x・上下 y（0〜100）と大きさ z（100〜300）。保存の項目を増やさずに済むよう、photoY の小数に x と z を詰める。
// 小数の無い物（前からある券）は、左右はまん中・等倍。小数を知らない古い画面でも、上下の位置だけは合う
export function packView({ x, y, z }) {
  const n = (v, lo, hi) => Math.min(hi, Math.max(lo, Number(v)));
  const Y = Math.round(n(y, 0, 100) * 9.99);
  return Math.floor(Y / 10) + ((Y % 10) * 1e7 + Math.round(n(x, 0, 100) * 10) * 1e3 + Math.round(n(z, 100, 300))) / 1e8;
}
export function unpackView(v) {
  const whole = Math.floor(v), n = Math.round((v - whole) * 1e8), z = n % 1e3;
  if (z < 100 || z > 300) return { photoX: 50, photoY: v, photoZ: 100 };
  return { photoX: Math.min(100, Math.floor(n % 1e7 / 1e3) / 10), photoY: Math.round((whole * 10 + Math.floor(n / 1e7)) / 0.999) / 10, photoZ: z };
}
export const viewStyle = ({ x, y, z }) => `--x:${+x}%;--y:${+y}%;--z:${z / 100}`;

// はんこの名前：丸に収まるように行を分け、文字の大きさ（丸の直径に対する割合）を決める
export function seal(name) {
  const c = [...new Intl.Segmenter('ja').segment(name)].map(s => s.segment), latin = /^[\x20-\x7e]*$/.test(name);
  const rows = latin ? (c.length > 9 ? 2 : 1) : c.length < 4 ? 1 : c.length < 9 ? 2 : 3, per = Math.ceil(c.length / rows);
  const lines = Array.from({ length: Math.ceil(c.length / per) }, (_, i) => c.slice(i * per, i * per + per).join(''));
  return { lines, size: Math.min(0.4, 0.84 / Math.hypot(per * (latin ? 0.6 : 1), lines.length * 1.08)) };
}

export function cleanTicket(id, raw, pending = false) {
  const r = raw ?? {}, at = r.createdAt;
  return {
    id, title: str(r.title), date: day(r.date), place: str(r.place), link: isLink(r.link) ? r.link : '',
    color: colorName(r.color), by: str(r.by),
    createdAt: typeof at?.toMillis === 'function' ? at.toMillis() : Number.isFinite(at) ? at : Date.now(),
    wants: Array.isArray(r.wants) ? [...new Set(r.wants.filter(w => typeof w === 'string'))] : [],
    comments: Array.isArray(r.comments)
      ? r.comments.filter(c => [c?.id, c?.by, c?.text].every(v => typeof v === 'string'))
        .map(c => ({ id: c.id, by: c.by, text: c.text, at: Number.isFinite(c.at) ? c.at : 0 }))
      : [],
    photoId: str(r.photoId), ...unpackView(num(r.photoY, 100, 50)), photoK: num(r.photoK, 0.8, 0.6),
    doneOn: day(r.doneOn), doneNote: str(r.doneNote), pending,
  };
}

export const discordText = t => [
  `**${t.title}**`,
  [t.date && '日にち：' + when(t.date), t.place && '場所：' + t.place].filter(Boolean).join('　'),
  t.link,
  t.wants.length && 'やりたい！：' + t.wants.join('、'),
].filter(Boolean).join('\n');

// このメモにいる人：自分が先頭、次に入った人、あとは券に出てくる名前（入った人を記録する前からいる人）
export const people = (tickets, me, joined = []) => [...new Set([me, ...joined, ...[...tickets].sort((a, b) => a.createdAt - b.createdAt)
  .flatMap(t => [t.by, ...t.wants, ...t.comments.map(c => c.by)])])].filter(Boolean);

export function sortIds(tickets, tab, sort) {
  const done = tab === 'done';
  const first = sort !== 'hot' ? () => 0
    : done ? (a, b) => b.doneOn.localeCompare(a.doneOn)
      : (a, b) => b.wants.length - a.wants.length;
  return tickets.filter(t => !!t.doneOn === done)
    .sort((a, b) => first(a, b) || b.createdAt - a.createdAt)
    .map(t => t.id);
}

export function checkInput({ title, date, place, link }) {
  const bad = (field, message) => ({ field, message });
  const t = title.trim(), p = place.trim(), l = link.trim();
  if (!t) return bad('title', 'やりたいことを入れてください');
  if (t.length > LIMIT.title) return bad('title', `やりたいことは${LIMIT.title}文字までです`);
  if (date && !dateParts(date)) return bad('date', '日にちを確かめてください');
  if (p.length > LIMIT.place) return bad('place', `場所は${LIMIT.place}文字までです`);
  if (l.length > LIMIT.link) return bad('link', `リンクは${LIMIT.link}文字までです`);
  if (l && !isLink(l)) return bad('link', 'リンクは http:// か https:// で始まる形にしてください');
  return null;
}

export async function roomId(pass) {
  const s = pass.normalize('NFKC').trim();
  if ([...s].length < 12) throw new RangeError('passphrase too short');
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(s), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode('yaritai-memo/v1'), iterations: 600000 }, key, 256);
  return Array.from(new Uint8Array(bits), b => b.toString(16).padStart(2, '0')).join('');
}

const lum = (r, g, b) => {
  const f = v => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
// いちばん明るい所でも文字が読める暗さ。小数の足し込みは 0.8 を超えうるので整数で回す
export function scrimK(rgba) {
  const ok = k => {
    for (let i = 0; i < rgba.length; i += 4)
      if (lum(rgba[i] * (1 - k) + 16 * k, rgba[i + 1] * (1 - k) + 12 * k, rgba[i + 2] * (1 - k) + 6 * k) > 0.14) return false;
    return true;
  };
  let n = 15; // n/50 = k
  while (n < 40 && !ok(n / 50)) n++;
  return n / 50;
}
