// 半券を下へ引いてちぎると「やった！」へ移る
import { today } from './lib.js';
import * as store from './store.js';
import { $, state, toast, act } from './ui.js';

const HOLD = 300, BACK = 0.3; // 長押しの長さ（ms）、手前に起きた紙の見かけの長さ
const calm = matchMedia('(prefers-reduced-motion:reduce)');
const list = $('#list');
let g = null; // いまの指
let blocked = false; // 引いた後の click で、下のボタンを押したことにしない
let held = false; // つまんだ指がまだ付いている

function begin() {
  clearTimeout(g.timer);
  g.on = held = true;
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
  Object.assign(g, { side, lead: 0, x0: x, y0: y, flap: card.lastElementChild, box: [[0, 0], [W, 0], [W, H], [0, H]],
    holes: side ? [[0, 0], [0, H]] : [[0, 0], [W, 0]] }); // 切り取り線の両端
  aim(g);
  g.tip = g.q[0] < W / 2 ? [0, 0] : [W, 0]; // つまむ角。左半分なら左上、右半分なら右上
  g.end = side ? [0, H] : [W - g.tip[0], 0]; // 切り取り線の、最後にはがれる端
  // 画面の下に余りが少ない時は、短く引いても端まで届くようにする
  g.slack = BACK;
  const low = bend(g, [g.q[0], g.q[1] + innerHeight - 24 - g.py]);
  g.slack = Math.min(BACK, Math.max(0, low.reach / low.need - 1));
  const t = g;
  tween(t, 150, k => { t.lead = k; hold(t); }); // 角が指の所まで来る
  navigator.vibrate?.(8);
}

// 指の位置を、半券の左上から測る
function aim(t) {
  const r = t.card.getBoundingClientRect();
  t.q = [t.px - r.left - t.x0, t.py - r.top - t.y0];
}

const off = (t, p) => (p[0] - t.tip[0]) * t.a[0] + (p[1] - t.tip[1]) * t.a[1] + t.s; // 折り目からの距離。正の側がはがれた所

// 角を q へ引いた時の折り目の向き a と、その向きに引いた長さ reach、線の端まではがすのに要る長さ need
function bend(t, q) {
  const v = [t.tip[0] - q[0], t.tip[1] - q[1]], dir = t.tip[0] ? 1 : -1;
  // 横に引いても線がまとめて外れないよう、傾きに限りを付ける
  // PC の左上からの時は、引くほど折り目を水平に近づけ、右下が付いたまま残らないようにする
  const most = t.side && dir < 0 ? 0.35 * Math.max(0, 1 - q[1] / (t.end[1] * (1 + t.slack))) : 0.8;
  const x = Math.min(most, Math.max(t.side ? 0 : 0.4, v[0] * dir / (Math.hypot(...v) || 1)));
  const a = [x * dir, -Math.sqrt(1 - x * x)];
  return { v, a, reach: Math.max(0, v[0] * a[0] + v[1] * a[1]), need: (t.tip[0] - t.end[0]) * a[0] + (t.tip[1] - t.end[1]) * a[1] };
}

// つまんだ角がちょうど指の所に来るように折る
function hold(t) {
  const { v, a, reach } = bend(t, t.q);
  // 10px おきに少し引っかかりながら、ぺり、ぺりと進む
  const n = reach * t.lead / (1 + t.slack) / 10, hole = Math.floor(n);
  if (t.hole < hole) navigator.vibrate?.(4);
  t.hole = hole;
  t.a = a;
  t.s = 10 * (hole < 2 ? n : hole + (n - hole) ** 3);
  t.v = t.s ? v.map(n => n * t.lead / t.s) : a; // はがれた所を裏返す向きと長さ
  peel(t);
}

function peel(t) {
  const { a, s, v, flap, tip, box } = t;
  const turn = p => { const d = off(t, p); return [p[0] - d * v[0], p[1] - d * v[1]]; };
  const cross = (p, q) => { const k = off(t, p) / (off(t, p) - off(t, q)); return [p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k]; };
  const keep = [], gone = [];
  box.forEach((p, i) => {
    const q = box[(i + 1) % 4], up = off(t, p) > 0;
    (up ? gone : keep).push(p);
    if (up !== off(t, q) > 0) { const c = cross(p, q); keep.push(c); gone.push(c); }
  });
  t.stub.style.clipPath = `polygon(${keep.map(p => `${p[0]}px ${p[1]}px`).join() || '0 0'})`;
  for (const el of flap.querySelectorAll('polygon')) el.setAttribute('points', gone.map(turn).join(' '));
  const put = (el, p, q) => { for (const [k, v] of Object.entries({ x1: p[0], y1: p[1], x2: q[0], y2: q[1] })) el.setAttribute(k, v); };
  const root = tip.map((n, i) => n - a[i] * s);
  put($('linearGradient', flap), root, root.map((n, i) => n - a[i] * s * (v[0] * a[0] + v[1] * a[1] - 1)));
  const [p, q] = t.holes, up = [off(t, p) > 0, off(t, q) > 0], line = $('line', flap); // 裏返った切り取り線の穴
  line.style.display = up[0] || up[1] ? '' : 'none';
  if (up[0] || up[1]) put(line, up[0] ? turn(p) : cross(p, q), up[1] ? turn(q) : cross(p, q));
}

const tween = (t, ms, step) => new Promise(done => {
  const t0 = performance.now(), run = t.run = {};
  if (calm.matches) ms = 1;
  requestAnimationFrame(function tick() {
    if (t.run !== run) return done();
    const k = Math.min(1, (performance.now() - t0) / ms);
    step(1 - (1 - k) ** 2);
    if (k < 1) requestAnimationFrame(tick); else done();
  });
});
// はがれ具合を to まで動かす
const slide = (t, to, ms) => { const from = t.s; return tween(t, ms, k => { t.s = from + (to - from) * k; peel(t); }); };

function pull() {
  aim(g);
  hold(g);
  if (off(g, g.end) <= 0) return;
  // 切り取り線が端まではがれたら、押したままでも手から離れて落ちる
  g.torn = true;
  navigator.vibrate?.(25);
  finish();
}

// 切れた紙は、縮んで見えていた分がぴんと伸びて元の大きさに戻り、裏表のある 1 枚の紙としてひらひら落ちる
function flutter(t) {
  const { card, stub, box, tip, end, a, v } = t, r = card.getBoundingClientRect(), [W, H] = box[2];
  const scrap = document.createElement('div'), front = stub.cloneNode(true);
  front.removeAttribute('style');
  scrap.className = `scrap${t.side ? '' : ' down'}`;
  scrap.inert = true;
  scrap.style.cssText = `${card.style.cssText};--p:${getComputedStyle(card).getPropertyValue('--p')};width:${W}px;height:${H}px`;
  scrap.innerHTML = '<div></div><div><i></i></div>';
  scrap.firstChild.append(front);
  if (calm.matches) return;
  document.body.append(scrap);
  // 折り返しは p - (折り目からの距離)×v。from は切れた瞬間の見かけの形、to は縮みもゆがみも無い折り返し（＝回した紙の裏）
  const turned = v => [v[0] * a[0] - 1, v[1] * a[0], -v[0] * a[1], 1 - v[1] * a[1]];
  const from = turned(v), to = turned(a.map(n => n * 2));
  // 最後まで付いていた角を軸に、下へ伸びる。at はその角の場所、arm は角から見た紙の真ん中（裏から）
  const d = off(t, end), at = [r.left + t.x0 + end[0] - d * v[0], r.top + t.y0 + end[1] - d * v[1]], arm = [end[0] - W / 2, H / 2 - end[1]];
  const pose = e => {
    const m = from.map((n, i) => n + (to[i] - n) * e);
    const y = at[1] + m[1] * arm[0] + m[3] * arm[1], tall = (Math.abs(m[1]) * W + Math.abs(m[3]) * H) / 2;
    // 切り取る前にあった高さより上へは出ない
    return { m, x: at[0] + m[0] * arm[0] + m[2] * arm[1] - W / 2, y: y + Math.max(0, at[1] - (y - tall)) * e - H / 2 };
  };
  const far = innerHeight - pose(1).y - H / 2 + Math.hypot(W, H) * 0.7, time = 1200 + far, way = tip[0] ? -1 : 1, frames = [];
  for (let i = 0; i <= 60; i++) {
    const k = i / 60, w = k * Math.PI * 4, big = Math.min(1, k * 4); // 左右に 2 往復。振れは少しずつ大きく
    const { m, x, y } = pose(1 - (1 - Math.min(1, k * time / 240)) ** 2);
    const down = far * (k ** 1.4 - 0.035 * big * Math.sin(w * 2)); // 振れの端では少し止まる
    const f = Math.min(1, Math.max(0, (k - 0.2) / 0.4)), flip = 180 * f * f * (3 - 2 * f); // 途中で 1 回ひるがえって表が出る
    frames.push({ transform: `translate(${x + way * 46 * big * Math.sin(w)}px,${y + down}px) perspective(900px) rotateX(${flip + 32 * big * Math.sin(w + 0.6)}deg) rotateY(${way * 26 * big * Math.sin(w)}deg) rotate(${way * -16 * big * Math.sin(w + 0.4)}deg) matrix(${m},0,0) rotateY(180deg)` });
  }
  t.scrap = scrap;
  scrap.animate(frames, { duration: time, fill: 'forwards' }).onfinish = () => scrap.remove();
}

async function restore(t) {
  const { card, stub, flap } = t;
  if (card.classList.contains('tearing')) await slide(t, 0, 280);
  flap.remove();
  if (!card.classList.contains('tearing')) return; // もう描き直されている
  stub.style.clipPath = '';
  card.classList.remove('tearing', 'down');
  document.dispatchEvent(new CustomEvent('renamed')); // 引いている間に届いた変更を描く
}

function finish(cancelled) {
  const t = g;
  clearTimeout(t.timer);
  g = null;
  if (!t.on) return;
  blocked = true;
  if (!t.torn) {
    if (t.touch && !t.moved && !cancelled) toast('下まで引くと、ちぎれます');
    return restore(t);
  }
  const ticket = state.tickets.get(t.id);
  if (!ticket || ticket.doneOn) return restore(t); // 引いている間に、ほかの人が消した・移した
  flutter(t);
  send(t);
  toast('「やった！」に移しました', () => { t.scrap?.remove(); act(store.setDone(t.id, '', '')); });
  act(store.setDone(t.id, today(), ''));
}

// 残った券は「やった！」のタブへ飛んでいき、元の場所は抜け殻になる
function send({ card, flap, side, x0, y0 }) {
  flap.remove();
  const r = card.getBoundingClientRect(), W = side ? x0 : r.width, H = side ? r.height : y0;
  const rest = card.cloneNode(true), tab = $('[data-tab=done]'), to = tab.getBoundingClientRect();
  $('.tear', rest).remove();
  rest.className = 'tk torn rest';
  rest.inert = true;
  rest.style.cssText += `;left:${r.left}px;top:${r.top}px;width:${W}px;height:${H}px`;
  // 書き込みの知らせより先に、同じ見た目の抜け殻にする（paint を参照）
  card.className = 'tk gone';
  card.dataset.why = '「やった！」に移りました';
  card.html = null;
  if (calm.matches) return;
  document.body.append(rest);
  const x = to.left + to.width / 2 - r.left - W / 2, y = to.top + to.height / 2 - r.top - H / 2;
  rest.animate([
    { transform: 'none', easing: 'ease-out' },
    { transform: 'translate(0,-12px) rotate(-1.5deg) scale(1.02)', offset: 0.25, easing: 'cubic-bezier(.5,0,.8,.7)' },
    { transform: `translate(${x * 0.8}px,${y * 0.8}px) rotate(-7deg) scale(.25)`, opacity: 1, offset: 0.88 },
    { transform: `translate(${x}px,${y}px) rotate(-8deg) scale(.06)`, opacity: 0 },
  ], 700).onfinish = () => {
    rest.remove();
    tab.animate([{ scale: 1 }, { scale: 1.14 }, { scale: 1 }], 260);
  };
}

addEventListener('pointerdown', () => { blocked = false; }, true); // 新しく押した分は捨てない
list.addEventListener('pointerdown', e => {
  const stub = e.target.closest('.tear'), card = stub?.closest('.tk:not(.gone,.tearing)');
  if (g || !card || !e.isPrimary || e.button) return;
  const id = card.dataset.id, t = state.tickets.get(id);
  if (!t || t.doneOn) return;
  g = { card, stub, id, x: e.clientX, y: e.clientY, px: e.clientX, py: e.clientY, pointer: e.pointerId, touch: e.pointerType !== 'mouse' };
  if (g.touch) g.timer = setTimeout(begin, HOLD);
});
addEventListener('pointermove', e => {
  if (e.pointerId !== g?.pointer) return;
  const dx = e.clientX - g.x, dy = e.clientY - g.y;
  g.px = e.clientX;
  g.py = e.clientY;
  if (!g.on) {
    if (g.touch) return Math.hypot(dx, dy) > 10 ? finish() : undefined; // 長押しの前に動いたら、ふつうのスクロール
    if (dy < 8 || dy < Math.abs(dx)) return;
    begin();
  }
  g.moved ||= dy > 8;
  pull();
});
const release = e => {
  if (e.pointerId === g?.pointer) finish(e.type === 'pointercancel');
  held = false;
  if (blocked) setTimeout(() => { blocked = false; }, 400);
};
addEventListener('pointerup', release);
addEventListener('pointercancel', release);
// 引いている間だけ画面のスクロールを止める
list.addEventListener('touchmove', e => { if (held && e.cancelable) e.preventDefault(); }, { passive: false });
list.addEventListener('contextmenu', e => { if (g?.touch) e.preventDefault(); });
addEventListener('click', e => {
  if (!blocked || !list.contains(e.target)) return; // 出てきた窓のボタンは止めない
  blocked = false;
  e.stopPropagation();
  e.preventDefault();
}, true);
