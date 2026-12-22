// 一覧とパンフレットで共有する部品
import { esc, dateParts, discordText, LIMIT } from './lib.js';
import * as store from './store.js';

export const $ = (sel, root = document) => root.querySelector(sel);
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

export const bg = t => t.photoId
  ? `<div class="bg" style="--y:${t.photoY}%;--k:${t.photoK}"><img data-photo="${esc(t.photoId)}" alt=""></div>` : '';
export const wantBtn = t => t.doneOn
  ? `<div class="stampd">済 ${dateParts(t.doneOn).md}</div>`
  : `<button class="want" data-want="${esc(t.id)}" aria-pressed="${t.wants.includes(state.me)}">やりたい！</button>`;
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
