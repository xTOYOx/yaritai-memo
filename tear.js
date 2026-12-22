// 半券を下へ引いてちぎると「やった！」へ移る
import { $, state, toast } from './ui.js';
import { openDone } from './write.js';

const HOLD = 300, FAR = 140, GRIP = 0.12; // 長押しの長さ（ms）、ちぎれるまでに引く長さ（px）、つまんだ時にめくれる割合
const calm = matchMedia('(prefers-reduced-motion:reduce)');
const list = $('#list');
let g = null; // いまの指
let blocked = false; // 引いた後の click で、下のボタンを押したことにしない

function begin() {
  clearTimeout(g.timer);
  g.on = true;
  const { card, stub, id } = g;
  const W = stub.offsetWidth, H = stub.offsetHeight, x = stub.offsetLeft, y = stub.offsetTop;
  const side = x > 5; // PC は右、スマホは下に付いている
  card.style.setProperty('--tw', side ? `${x}px` : '100%');
  card.style.setProperty('--th', side ? '100%' : `${y}px`);
  card.classList.add('tearing');
  card.classList.toggle('down', !side);
  card.insertAdjacentHTML('beforeend', `<svg class="flap" style="left:${x}px;top:${y}px" width="${W}" height="${H}" aria-hidden="true">
<linearGradient id="fold-${id}" gradientUnits="userSpaceOnUse"><stop stop-opacity=".2"/><stop offset=".14" stop-color="#fff" stop-opacity=".3"/><stop offset=".36" stop-opacity=".03"/><stop offset="1" stop-opacity=".08"/></linearGradient>
<clipPath id="edge-${id}"><polygon/></clipPath><polygon/><polygon fill="url(#fold-${id})"/><g clip-path="url(#edge-${id})"><line/></g></svg>`);
  // 折り目に直角で、はがれた側を向く線。PC は切り取り線の上の角から、スマホは右の角から
  const a = side ? [-0.26, -0.966] : [0.707, -0.707];
  const from = side ? [0, 0] : [W, 0], line = side ? [0, H] : [0, 0]; // 切り取り線の始まりと終わり
  const along = q => (from[0] - q[0]) * a[0] + (from[1] - q[1]) * a[1];
  Object.assign(g, { side, W, H, a, from, line, flap: card.lastElementChild, back: side ? 0.72 : 1, // 手前に起きた紙は短く見える
    split: along(line), all: along(side ? [W, H] : [0, H]) });
  peel(g, g.split * GRIP);
  navigator.vibrate?.(8);
}

// 上の角から s だけはがした形を描く
function peel(t, s) {
  t.s = s;
  const { W, H, a, from, line, back, flap } = t;
  const off = q => (q[0] - from[0]) * a[0] + (q[1] - from[1]) * a[1] + s; // 折り目からの距離。正の側がはがれた所
  const turn = q => { const d = off(q) * (1 + back); return [q[0] - d * a[0], q[1] - d * a[1]]; };
  const cross = (p, q) => { const k = off(p) / (off(p) - off(q)); return [p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k]; };
  const keep = [], gone = [], box = [[0, 0], [W, 0], [W, H], [0, H]];
  box.forEach((p, i) => {
    const q = box[(i + 1) % 4];
    (off(p) > 0 ? gone : keep).push(p);
    if (off(p) > 0 !== off(q) > 0) { const c = cross(p, q); keep.push(c); gone.push(c); }
  });
  t.stub.style.clipPath = `polygon(${keep.map(p => `${p[0]}px ${p[1]}px`).join() || '0 0'})`;
  if (!t.side) flap.style.translate = `${Math.max(0, s - t.split) / -a[1]}px`; // ちぎれた後に、画面の左へ外れないように
  for (const el of flap.querySelectorAll('polygon')) el.setAttribute('points', gone.map(turn).join(' '));
  const put = (el, p, q) => { for (const [k, v] of Object.entries({ x1: p[0], y1: p[1], x2: q[0], y2: q[1] })) el.setAttribute(k, v); };
  const root = [from[0] - a[0] * s, from[1] - a[1] * s];
  put($('linearGradient', flap), root, [root[0] - a[0] * s * back, root[1] - a[1] * s * back]);
  put($('line', flap), turn(from), off(line) > 0 ? turn(line) : cross(from, line)); // 裏返った切り取り線の穴
}

// はがれ具合を to まで動かす
const slide = (t, to, ms) => new Promise(done => {
  const from = t.s, t0 = performance.now(), run = t.run = {};
  if (calm.matches) ms = 1;
  requestAnimationFrame(function tick() {
    if (t.run !== run) return done();
    const k = Math.min(1, (performance.now() - t0) / ms);
    peel(t, from + (to - from) * (1 - (1 - k) ** 2));
    if (k < 1) requestAnimationFrame(tick); else done();
  });
});

function pull(dx, d) {
  if (!g.torn && d >= FAR) {
    g.torn = true;
    navigator.vibrate?.(25);
    slide(g, g.all, 140);
  }
  if (g.torn) { // ちぎれた後は指に付いてくる
    g.flap.style.transform = `translate(${dx * 0.5}px,${d - FAR}px) rotate(${Math.max(-8, Math.min(8, dx * 0.05))}deg)`;
    return;
  }
  // 切り取り線の穴（10px おき）ごとに、ぺり、ぺりと進む
  const n = g.split * (GRIP + (1 - GRIP) * d / FAR) / 10, hole = Math.floor(n);
  if (g.hole < hole) navigator.vibrate?.(4);
  g.hole = hole;
  peel(g, 10 * (hole + (n - hole) ** 3));
}

async function restore(t) {
  const { card, stub, flap } = t;
  if (card.classList.contains('tearing')) {
    for (const a of flap.getAnimations()) a.cancel();
    flap.style.transform = '';
    await slide(t, 0, 280);
  }
  flap.remove();
  if (!card.classList.contains('tearing')) return; // もう描き直されている
  stub.style.clipPath = '';
  card.classList.remove('tearing', 'down');
  document.dispatchEvent(new CustomEvent('renamed')); // 引いている間に届いた変更を描く
}

async function finish(cancelled) {
  const t = g;
  clearTimeout(t.timer);
  g = null;
  if (!t.on) return;
  blocked = true;
  setTimeout(() => { blocked = false; }, 400);
  const ticket = state.tickets.get(t.id);
  if (!t.torn || cancelled || !ticket || ticket.doneOn) {
    if (t.touch && !t.moved && !cancelled) toast('下へ引くと、ちぎれます');
    return restore(t);
  }
  await t.flap.animate([{}, { transform: `${t.flap.style.transform} translateY(240px) rotate(20deg)`, opacity: 0 }],
    { duration: calm.matches ? 0 : 420, easing: 'cubic-bezier(.5,0,.9,.7)', fill: 'forwards' }).finished.catch(() => {});
  // 決めた時は、「やった！」に移った知らせが届いて描き直されるまで、ちぎれたままにしておく
  openDone(ticket, done => { if (done) t.flap.remove(); else restore(t); });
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
