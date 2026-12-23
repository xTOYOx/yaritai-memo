// 入口・一覧・押した時の振り分け
import { esc, paperStyle, people, sortIds, roomId } from './lib.js';
import * as store from './store.js';
import { $, state, toast, face, pon, fillPhotos, toggleWant, copyTicket } from './ui.js';
import { openBook, refreshBook } from './book.js';
import { openWrite, openName } from './write.js';
import './tear.js';

/* ---- 一覧 ---- */
const list = $('#list');
const cards = new Map(); // ID ごとに要素を使い回す
const arrived = new Set(); // サーバーに届いたことのある券
let order = [], loaded = false, wrote = null, stop = null;

function card(id) {
  let el = cards.get(id);
  if (!el) {
    el = document.createElement('article');
    el.dataset.id = id;
    cards.set(id, el);
  }
  return el;
}

function paint(el) {
  const t = state.tickets.get(el.dataset.id);
  const why = !t ? '削除されました'
    : !!t.doneOn === (state.tab === 'done') ? ''
      : t.doneOn ? '「やった！」に移りました' : '「やりたい」に戻りました';
  if (!why && el.classList.contains('tearing')) return; // 半券を引いている間は触らない
  if (why) {
    // 中身は残して大きさを保つ
    el.className = el.classList.contains('torn') ? 'tk torn gone' : 'tk gone';
    el.dataset.why = why;
    el.querySelectorAll('button').forEach(b => { b.disabled = true; });
    el.html = null; // 戻ってきた時に必ず描き直してボタンを生き返らせる
    return;
  }
  el.className = t.doneOn ? 'tk torn' : 'tk';
  delete el.dataset.why;
  const style = paperStyle(t.color);
  if (el.paper !== style) el.style.cssText = el.paper = style;
  const html = face(t);
  if (el.html !== html) {
    const had = el.contains(document.activeElement) && ['want', 'copy', 'open'].find(k => k in document.activeElement.dataset);
    const old = $('img[data-photo]', el);
    el.innerHTML = el.html = html;
    pon(el, t.id);
    const img = $('img[data-photo]', el);
    if (old && img && old.dataset.photo === img.dataset.photo) img.replaceWith(old); // 写真のちらつき防止
    if (had) $(`[data-${had}]`, el)?.focus({ preventScroll: true });
    fillPhotos(el);
  }
  // 一瞬で届く書き込みでは印を出さない
  if (!t.pending) {
    clearTimeout(el.timer);
    el.timer = el.late = 0;
  } else el.timer ||= setTimeout(() => { el.late = 1; if (el.isConnected) paint(el); }, 1000);
  const mark = $(':scope > .wait', el);
  if (!el.late) mark?.remove();
  else if (!mark) el.insertAdjacentHTML('beforeend', '<span class="wait">送信待ち</span>');
}

function render() {
  for (const b of document.querySelectorAll('[data-tab]')) b.setAttribute('aria-pressed', b.dataset.tab === state.tab);
  for (const b of document.querySelectorAll('[data-sort]')) b.setAttribute('aria-pressed', b.dataset.sort === state.sort);
  $('[data-sort=hot]').textContent = state.tab === 'done' ? 'やった日順' : '人気順';
  $('#me').textContent = state.me;
  const all = [...state.tickets.values()], todo = all.filter(t => !t.doneOn).length;
  $('#n1').textContent = loaded ? todo : '';
  $('#n2').textContent = loaded ? all.length - todo : '';
  $('#lead').textContent = loaded ? `${todo}枚のおさそい` : '';
  const crew = loaded ? people(all, state.me, members.values()) : [];
  $('#mates').textContent = loaded ? `${crew.length}人` : '';
  $('#crt').textContent = `なかま ${crew.length}人`;
  $('#crewlist').innerHTML = crew.map((n, i) => `<li>${esc(n)}${i ? '' : '<small>あなた</small>'}</li>`).join('');
  if (!loaded) return list.replaceChildren();

  // 見ている間は並びを変えず、新しい券だけ末尾に足す
  for (const t of all) if (!t.pending) arrived.add(t.id);
  // 届く前に断られた券は「削除された」のではないので、抜け殻を残さない
  order = order.filter(id => state.tickets.has(id) || arrived.has(id));
  const seen = new Set(order);
  order.push(...sortIds(all, state.tab, 'new').filter(id => !seen.has(id)));
  if (!order.length) {
    const more = state.tab === 'todo' ? '<p>最初の1枚を作りましょう</p><button class="btn" data-write>作る</button>' : '';
    list.innerHTML = `<div class="empty"><p>まだ何もありません${more ? '。' : ''}</p>${more}</div>`;
    return;
  }
  let box = $('.tk-list', list);
  if (!box) {
    box = document.createElement('div');
    list.replaceChildren(box);
  }
  box.className = state.tab === 'done' ? 'tk-list did' : 'tk-list';
  order.forEach((id, i) => {
    const el = card(id);
    if (box.children[i] !== el) box.insertBefore(el, box.children[i] ?? null); // 動かすと focus が外れるので必要な時だけ
    paint(el);
  });
  while (box.children.length > order.length) box.lastChild.remove();
}

// 並べ直すのはここだけ：最初に届いた時・タブ・並び順・自分が書いた時
function reorder() {
  order = sortIds([...state.tickets.values()], state.tab, state.sort);
  render();
}

function showWrote() {
  if (!state.tickets.has(wrote)) return false; // まだ届いていなければ、届いた時に
  // 届く前の時刻は秒で丸まり、直前の券より古く見えることがあるので、必ず先頭に置く
  order = [wrote, ...sortIds([...state.tickets.values()], state.tab, state.sort).filter(id => id !== wrote)];
  wrote = null;
  render();
  scrollTo(0, 0);
  return true;
}
document.addEventListener('wrote', e => {
  wrote = e.detail;
  state.tab = 'todo';
  state.sort = 'new';
  if (!showWrote()) reorder();
});
document.addEventListener('renamed', () => { enroll(); render(); }); // 名前の窓が state.me を替えた後

// 押している間に描き直すとボタンが入れ替わり、その押しが消える。離すまで待つ
let pressed = 0, late = null;
const flush = () => { clearTimeout(pressed); pressed = 0; late?.(); late = null; };
addEventListener('pointerdown', () => { clearTimeout(pressed); pressed = setTimeout(flush, 1500); }, true); // 離した知らせが来ない時の保険
for (const type of ['pointerup', 'pointercancel']) addEventListener(type, () => setTimeout(flush, 60), true); // click は離した後に来る

/* ---- なかま ---- */
let members = new Map(), sent = null; // 端末ごとの番号 → 名前、最後に送った名前
// 入った人として記録する。名前が合っている時は書かない。断られた時に送り続けないよう、同じ名前は 1 回だけ
function enroll() {
  const id = localStorage.getItem('yaritai.id') ?? store.newId();
  localStorage.setItem('yaritai.id', id);
  if (members.get(id) === state.me || sent === state.me) return;
  sent = state.me;
  store.join(id, state.me);
}

/* ---- 入口 ---- */
const gate = $('#gate'), form = $('form', gate), enter = $('button', form);
let invite = ''; // 招待リンクで来た時の番号
const setInvite = id => {
  invite = id;
  $('.pw', form).hidden = !!id;
  $('.invited', form).hidden = !id;
};
const say = text => { $('#gerr').textContent = text; };
const behind = on => document.querySelectorAll('.mast, .bar, .app').forEach(el => { el.inert = on; });

function showGate(text = '') {
  gate.hidden = false;
  behind(true);
  form.elements.who.value ||= localStorage.getItem('yaritai.me') ?? '';
  say(text);
}

function open(room, me) {
  Object.assign(state, { room, me });
  gate.hidden = true;
  behind(false);
  render();
  const opened = Date.now();
  let cached = true;
  const show = (tickets, fromCache) => {
    state.tickets = new Map(tickets.map(t => [t.id, t]));
    // 開いた直後は手元の控えが先に届くので、サーバーの中身が届いた時にもう一度だけ並べる
    const first = !loaded || (cached && !fromCache && Date.now() - opened < 5000);
    cached &&= fromCache;
    loaded = true;
    if (!(wrote && showWrote())) first ? reorder() : render();
    refreshBook();
  };
  const tickets = store.openRoom(room, (...news) => {
    if (pressed) late = () => show(...news); else show(...news);
  }, error => {
    if (error.code !== 'permission-denied') return toast('読み込めませんでした');
    localStorage.removeItem('yaritai.room');
    stop?.();
    late = null;
    document.querySelectorAll('dialog[open]').forEach(d => d.close());
    state.tickets.clear();
    cards.clear();
    order = [];
    loaded = false;
    render();
    showGate('合言葉をもう一度入れてください');
  });
  const crew = store.openMembers(now => { members = now; enroll(); render(); });
  stop = () => { tickets(); crew(); members = new Map(); sent = null; };
}

form.addEventListener('submit', async e => {
  e.preventDefault();
  const pass = form.elements.pass.value, me = form.elements.who.value.trim();
  if (!me || !(pass || invite)) return say(invite ? '名前を入れてください' : '合言葉と名前を入れてください');
  if (!store.ready) return say('まだ準備中です（接続設定がありません）');
  say('');
  enter.disabled = true;
  enter.ariaBusy = 'true';
  let room, result;
  try {
    room = invite || await roomId(pass);
    result = await store.checkRoom(room);
  } catch (error) {
    result = error instanceof RangeError ? 'wrong' : 'offline';
  }
  enter.disabled = false;
  enter.ariaBusy = null;
  if (result === 'wrong' && invite) {
    setInvite('');
    return say('この招待リンクは使えません。合言葉で入ってください');
  }
  if (result === 'wrong') return say('合言葉が違うようです');
  if (result !== 'ok') return say('つながりませんでした。電波を確かめてください');
  localStorage.setItem('yaritai.room', room);
  localStorage.setItem('yaritai.me', me);
  form.elements.pass.value = '';
  setInvite('');
  open(room, me);
});

/* ---- 押した時 ---- */
document.addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  const k = b.dataset;
  if (k.tab) { state.tab = k.tab; reorder(); }
  else if (k.sort) { state.sort = k.sort; reorder(); }
  else if (k.want) toggleWant(k.want);
  else if (k.copy) copyTicket(k.copy);
  else if (k.open) openBook(k.open);
  else if (b.id === 'add' || 'write' in k) openWrite();
  else if (b.id === 'me') openName();
  else if (b.id === 'mates') $('#crew').showModal();
  else if ('close' in k) b.closest('dialog').close();
});
// 券のどこを押しても開く（ボタンの上は除く）。文字を選んでいるときは開かない
list.addEventListener('click', e => {
  if (e.target.closest('button, a')) return;
  const el = e.target.closest('.tk:not(.gone)');
  if (el && !String(getSelection())) openBook(el.dataset.id);
});

/* ---- 始まり ---- */
const room = localStorage.getItem('yaritai.room'), me = localStorage.getItem('yaritai.me');
const linked = location.hash.startsWith('#i='), key = /^#i=([0-9a-f]{64})$/.exec(location.hash)?.[1];
if (linked) history.replaceState(null, '', location.pathname + location.search); // 鍵を画面と履歴に残さない
addEventListener('hashchange', () => { if (location.hash.startsWith('#i=')) location.reload(); }); // 開いたままのタブに貼った時
enter.disabled = false;
render();
// 別の置き場所への招待なら、入る前に入口で確かめる
if (room && me && store.ready && (!key || key === room)) open(room, me);
else {
  if (key) setInvite(key);
  showGate(!store.ready ? 'まだ準備中です（接続設定がありません）'
    : linked && !key ? '招待リンクが途中で切れているようです' : '');
}
