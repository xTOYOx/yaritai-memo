// 一覧とパンフレットで共有する部品
import { esc, when, dateParts, discordText, seal, viewStyle, LIMIT } from './lib.js';
import * as store from './store.js';

export const $ = (sel, root = document) => root.querySelector(sel);
export const touch = matchMedia('(pointer:coarse)').matches; // スマホ・タブレット
export const state = { room: '', me: '', tickets: new Map(), tab: 'todo', sort: 'hot' };

// いちばん手前の窓（focus のある窓）。body に置くと dialog の下に隠れる
const front = () => document.activeElement?.closest('dialog[open]') ?? [...document.querySelectorAll('dialog[open]')].at(-1) ?? document.body;

const box = $('.toast');
let timer;
export function toast(text, undo) {
  const [span, button] = box.children;
  span.textContent = text;
  button.hidden = !undo;
  button.onclick = undo ? () => { box.classList.remove('on'); button.hidden = true; undo(); } : null;
  front().append(box);
  box.classList.add('on');
  clearTimeout(timer);
  timer = setTimeout(() => { box.classList.remove('on'); button.hidden = true; }, undo ? 6000 : 2200);
}
// 窓が閉じると中の知らせも消えるので、外へ出す（close は伝わらないので capture）
document.addEventListener('close', e => { if (e.target.contains(box)) front().append(box); }, true);

// 圏外では終わらないので、呼ぶ側は待たない
export const act = promise => promise.then(() => true, () => { toast('保存できませんでした'); return false; });

export const viewOf = t => viewStyle({ x: t.photoX, y: t.photoY, z: t.photoZ });
// src は、書く窓の見本だけが持つ（まだ保存していない写真）
const bg = t => t.photoId && t.src !== ''
  ? `<div class="bg" style="${viewOf(t)};--k:${t.photoK}"><img ${t.src ? `src="${esc(t.src)}" draggable="false"` : `data-photo="${esc(t.photoId)}"`} alt=""></div>` : '';
export const wantBtn = t => t.doneOn
  ? `<div class="stampd">済 ${dateParts(t.doneOn).md}</div>`
  : `<button class="want" data-want="${esc(t.id)}" aria-pressed="${t.wants.includes(state.me)}">やりたい！</button>`;
// 自分が押した券の右上に、自分の名前のはんこ
function stamp(t) {
  if (!t.wants.includes(state.me)) return '';
  const { lines, size } = seal(state.me);
  return `<span class="seal" aria-hidden="true" style="--k:${size.toFixed(3)}"><span>${lines.map(esc).join('<br>')}</span></span>`;
}
// 券 1 枚の中身。一覧と、書く窓の「仕上がり」で同じ物を使う
export const face = t => `<div class="face ${t.photoId ? 'pic' : ''}">${bg(t)}<h2><button class="open" data-open="${esc(t.id)}">${esc(t.title)}</button></h2><div class="orn"><i></i></div>
<p class="info"><span class="cal ${t.date ? '' : 'no'}">${when(t.date) || 'いつか'}</span>${t.place ? `<span>${esc(t.place)}</span>` : ''}</p>
<p class="who2"><span>${t.wants.map(esc).join('、') || 'まだいない'}</span></p>${t.doneOn ? '' : stamp(t)}</div>
<div class="band"><span>${esc(t.by)}からのおさそい</span></div>
${t.doneOn ? '' : `<div class="tear" title="下まで引いてちぎると「やった！」へ"><div class="cnt">${t.wants.length}<small>人</small></div>${wantBtn(t)}${copyBtn(t)}${stamp(t)}</div>`}`; // はんこは、PC では半券の右上、スマホでは表の右上の方だけを見せる（style.css）。済んだ券は、半券をちぎった後の姿

// 押した直後だけ、ぽんと押す動きを付ける（ほかの人の変更で描き直した時は動かさない）
let pressed = { id: '', at: 0 };
export function pon(root, id) {
  if (id === pressed.id && Date.now() - pressed.at < 1000) root.querySelectorAll('.seal').forEach(e => e.classList.add('pon'));
}
export const copyBtn = t => `<button class="copy" data-copy="${esc(t.id)}">Discord用にコピー</button>`;

const urls = new Map(); // 読み済みは描き直しのたびに待たせない
const load = async img => {
  const id = img.dataset.photo, url = await store.photo(id).catch(() => null);
  if (url) { urls.set(id, url); img.src = url; }
};
const near = new IntersectionObserver(entries => {
  for (const { isIntersecting, target } of entries) {
    if (isIntersecting) { near.unobserve(target); load(target); }
  }
}, { rootMargin: '400px' });
export function fillPhotos(root) {
  for (const img of root.querySelectorAll('img[data-photo]:not([src])')) {
    const url = urls.get(img.dataset.photo);
    if (url) img.src = url; else near.observe(img);
  }
}
addEventListener('online', () => fillPhotos(document));

export function toggleWant(id) {
  const t = state.tickets.get(id);
  if (!t || t.doneOn) return;
  const on = !t.wants.includes(state.me);
  if (on && t.wants.length >= LIMIT.wants) return toast(`もう${LIMIT.wants}人います`);
  pressed = { id: on ? id : '', at: Date.now() };
  act(store.want(id, state.me, on));
}

async function put(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    front().append(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    if (!ok) throw new Error('copy');
  }
}
export const copyText = (text, done) => put(text).then(() => toast(done), () => toast('コピーできませんでした'));
export function copyTicket(id) {
  const t = state.tickets.get(id);
  if (t) copyText(discordText(t), 'コピーしました。Discordに貼れます');
}
