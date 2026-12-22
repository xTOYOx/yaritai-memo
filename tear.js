// 半券を下へ引いてちぎると「やった！」へ移る
import { $, state, toast } from './ui.js';
import { openDone } from './write.js';

const HOLD = 300, FAR = 110; // 長押しの長さ（ms）、ちぎれるまでに引く長さ（px）
const calm = matchMedia('(prefers-reduced-motion:reduce)');
const list = $('#list');
let g = null; // いまの指
let blocked = false; // 引いた後の click で、下のボタンを押したことにしない

function begin() {
  clearTimeout(g.timer);
  g.on = true;
  const c = g.card.getBoundingClientRect(), s = g.stub.getBoundingClientRect();
  g.side = s.left - c.left > 5; // PC は右、スマホは下に付いている
  g.card.style.setProperty('--tw', g.side ? `${s.left - c.left}px` : '100%');
  g.card.style.setProperty('--th', g.side ? '100%' : `${s.top - c.top}px`);
  g.card.classList.add('tearing');
  g.card.classList.toggle('down', !g.side);
  navigator.vibrate?.(8);
}

function pull(dx, d) {
  if (!g.torn && d >= FAR) {
    g.torn = true;
    navigator.vibrate?.(25);
  }
  const k = Math.min(1, d / FAR);
  // ちぎれるまでは付け根が残り、傾きながら少しだけ下がる
  g.stub.style.transform = g.torn ? `translate(${dx * 0.4}px,${d}px) rotate(${g.side ? 9 : 4}deg)`
    : g.side ? `translateY(${d * 0.12}px) rotate(${k * 8}deg)` : `translateY(${d * 0.08}px) rotate(${k * 4}deg)`;
}

function restore(card, stub) {
  if (!card.classList.contains('tearing')) return; // もう描き直されている
  for (const a of stub.getAnimations()) a.cancel();
  stub.classList.add('back');
  stub.style.transform = '';
  setTimeout(() => {
    stub.classList.remove('back');
    card.classList.remove('tearing', 'down');
    document.dispatchEvent(new CustomEvent('renamed')); // 引いている間に届いた変更を描く
  }, calm.matches ? 0 : 260);
}

async function finish(cancelled) {
  const { card, stub, id, on, torn, moved, touch, timer } = g;
  clearTimeout(timer);
  g = null;
  if (!on) return;
  blocked = true;
  setTimeout(() => { blocked = false; }, 400);
  const t = state.tickets.get(id);
  if (!torn || cancelled || !t || t.doneOn) {
    if (touch && !moved && !cancelled) toast('下へ引くと、ちぎれます');
    return restore(card, stub);
  }
  await stub.animate([{}, { transform: `${stub.style.transform} translateY(240px) rotate(26deg)`, opacity: 0 }],
    { duration: calm.matches ? 0 : 380, easing: 'cubic-bezier(.5,0,.9,.7)', fill: 'forwards' }).finished.catch(() => {});
  // 決めた時は、「やった！」に移った知らせが届いて描き直されるまで、ちぎれたままにしておく
  openDone(t, done => { if (!done) restore(card, stub); });
}

list.addEventListener('pointerdown', e => {
  const stub = e.target.closest('.tear'), card = stub?.closest('.tk:not(.gone,.tearing)');
  if (g || !card || !e.isPrimary || e.button) return;
  const id = card.dataset.id, t = state.tickets.get(id);
  if (!t || t.doneOn) return;
  g = { card, stub, id, x: e.clientX, y: e.clientY, pointer: e.pointerId, touch: e.pointerType !== 'mouse' };
  if (g.touch) g.timer = setTimeout(begin, HOLD);
});
addEventListener('pointermove', e => {
  if (e.pointerId !== g?.pointer) return;
  const dx = e.clientX - g.x, dy = e.clientY - g.y;
  if (!g.on) {
    if (g.touch) return Math.hypot(dx, dy) > 10 ? finish() : undefined; // 長押しの前に動いたら、ふつうのスクロール
    if (dy < 8 || dy < Math.abs(dx)) return;
    begin();
  }
  g.moved ||= dy > 8;
  pull(dx, Math.max(0, dy));
});
addEventListener('pointerup', e => { if (e.pointerId === g?.pointer) finish(); });
addEventListener('pointercancel', e => { if (e.pointerId === g?.pointer) finish(true); });
// 引いている間だけ画面のスクロールを止める
list.addEventListener('touchmove', e => { if (g?.on && e.cancelable) e.preventDefault(); }, { passive: false });
list.addEventListener('contextmenu', e => { if (g?.touch) e.preventDefault(); });
addEventListener('click', e => {
  if (!blocked || !list.contains(e.target)) return; // 出てきた窓のボタンは止めない
  blocked = false;
  e.stopPropagation();
  e.preventDefault();
}, true);
