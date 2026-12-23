// 書く・編集の窓、名前の窓
import { PAPER, LIMIT, esc, paperStyle, when, checkInput, packView, viewStyle } from './lib.js';
import * as store from './store.js';
import { shrink } from './photo.js';
import { $, touch, state, toast, act, face, copyText } from './ui.js';

// 窓は開くと最初の入力欄を選ぶが、スマホではキーボードが飛び出すので、見出しを選ばせる
if (touch) for (const h of document.querySelectorAll('#write h2, #who h2')) { h.tabIndex = -1; h.autofocus = true; }

const sleep = (ms, value) => new Promise(r => setTimeout(r, ms, value));

/* ---- 書く・編集 ---- */
const W = $('#write'), form = $('form', W), f = form.elements, save = $('#save'), P = $('#prev'), err = $('#err'), perr = $('#perr');
$('#papers').innerHTML = Object.entries(PAPER).map(([k, p]) =>
  `<label style="${paperStyle(k)}" title="${p[0]}"><input type="radio" name="col" value="${k}" aria-label="${p[0]}"></label>`).join('');

// 窓 1 回ぶんの内容。閉じた後で断られても開き直せるように、窓の部品とは別に持つ
let cur;
const held = []; // ほかの窓が閉じるのを待っている内容
const NAMES = ['title', 'date', 'place', 'link', 'col', 'x', 'y', 'z'];
const read = () => Object.fromEntries(NAMES.map(n => [n, f[n].value.trim()]));
// 自分で作った URL（bytes を持つ物）だけ捨てる。store.photo の URL は使い回される
const release = pic => { if (pic?.bytes) URL.revokeObjectURL(pic.url); };
const lock = () => { save.disabled = cur.saving || cur.loading > 0; };

function prev() {
  const v = read(), { ticket: t, pic } = cur;
  const now = t && (state.tickets.get(t.id) ?? t);
  f.z.disabled = !pic;
  $('#nopic').disabled = !pic;
  $('#cname').textContent = PAPER[v.col][0];
  const card = {
    id: '', title: v.title || 'ここに題名', date: when(v.date) && v.date, place: v.place, by: t ? t.by : state.me, wants: now ? now.wants : [state.me], doneOn: now?.doneOn,
    photoId: pic ? 'new' : '', src: pic?.url, photoX: v.x, photoY: v.y, photoZ: v.z, photoK: pic?.k,
  };
  P.innerHTML = `<div class="tk ${card.doneOn ? 'torn' : ''}" style="${paperStyle(v.col)}" inert>${face(card)}</div>`;
  fit();
}
// 一覧に並ぶ券と同じ幅で描いてから、枠に収まるように縮める。見た目も縦横の比も本物と同じになる
function fit() {
  const el = P.firstElementChild, L = $('#list').clientWidth, gap = 26;
  const n = Math.max(1, Math.floor((L + gap) / ((el.classList.contains('torn') ? 380 : 560) + gap))); // 一覧に並ぶ列の数（style.css の .tk-list と同じ数）
  el.style.width = `${(L - gap * (n - 1)) / n}px`;
  const k = Math.min(P.clientWidth / el.offsetWidth, P.clientHeight / el.offsetHeight);
  el.style.transform = `translate(${(P.clientWidth - el.offsetWidth * k) / 2}px,${(P.clientHeight - el.offsetHeight * k) / 2}px) scale(${k})`;
}
addEventListener('resize', () => { if (W.open) fit(); });

function show(draft, message = '') {
  if (cur && cur !== draft && !cur.saving) release(cur.pic);
  cur = draft;
  draft.saving = false;
  draft.wrote = null;
  form.reset();
  for (const n of NAMES) f[n].value = draft.values[n];
  draft.base ??= read(); // 部品が整えた後の値と比べないと、触っていない項目まで「変えた」になる
  $('#wt').textContent = draft.ticket ? '直す' : 'やりたいことを書く';
  save.textContent = draft.ticket ? '保存する' : 'チケットをつくる';
  err.textContent = message;
  perr.textContent = '';
  lock();
  W.showModal();
  prev(); // 見本は枠の幅を測って縮めるので、開いてから
  $('.scroll', W).scrollTop = 0;
}

export function openWrite(ticket) {
  const color = localStorage.getItem('yaritai.color');
  const draft = {
    ticket, saving: false, loading: 0, seq: 0, swapped: false, pic: null,
    values: ticket
      ? { title: ticket.title, date: ticket.date, place: ticket.place, link: ticket.link, col: ticket.color, x: ticket.photoX, y: ticket.photoY, z: ticket.photoZ }
      : { title: '', date: '', place: '', link: '', col: Object.hasOwn(PAPER, color) ? color : 'sky', x: 50, y: 50, z: 100 },
  };
  if (ticket?.photoId) {
    const pic = draft.pic = { url: '', k: ticket.photoK };
    store.photo(ticket.photoId).then(url => {
      pic.url = url ?? '';
      if (cur === draft && draft.pic === pic) prev();
    }, () => {});
  }
  show(draft);
}

form.addEventListener('input', e => {
  if (e.target.type === 'file') return;
  if (e.target.name === 'title' || e.target.name === 'date' || e.target.name === 'place' || e.target.name === 'link') err.textContent = '';
  prev();
});

f.pic.addEventListener('change', async () => {
  const file = f.pic.files[0], draft = cur, seq = ++draft.seq;
  f.pic.value = ''; // 同じ写真をもう一度選べるように
  if (!file) return;
  perr.textContent = '';
  draft.loading++; // 縮め終わる前に保存すると、写真が抜ける
  lock();
  const pic = await shrink(file).catch(() => null);
  draft.loading--;
  if (cur === draft) lock();
  // 後から選び直した・外した・窓を開き直した時は使わない
  if (cur !== draft || draft.seq !== seq || !W.open) return release(pic);
  if (!pic) {
    perr.textContent = 'この画像は開けませんでした。JPEG か PNG を選んでください';
    perr.scrollIntoView({ block: 'nearest' });
    return;
  }
  release(draft.pic);
  draft.pic = pic;
  draft.swapped = true;
  f.x.value = 50;
  f.y.value = 50;
  f.z.value = 100;
  prev();
});

// 仕上がりの写真を、つかんで動かす・2 本の指で広げる・矢印キーで動かす
const fingers = new Map();
let pinch = 0;
function look() {
  $('.bg', P).style.cssText = `${viewStyle(read())};--k:${+cur.pic.k}`;
}
function move(dx, dy) {
  const box = $('.bg', P), img = $('img', box), w = box.offsetWidth, h = box.offsetHeight;
  const k = box.getBoundingClientRect().width / w; // 見本は縮めて見せている
  const s = Math.max(w / img.naturalWidth, h / img.naturalHeight) * f.z.value / 100;
  for (const [input, d, spare] of [[f.x, dx, img.naturalWidth * s - w], [f.y, dy, img.naturalHeight * s - h]]) {
    if (spare > 1) input.value = Math.min(100, Math.max(0, input.value - d / k / spare * 100)).toFixed(1); // はみ出した分だけ動かせる
  }
  look();
}
P.addEventListener('pointerdown', e => {
  if (e.button || !$('.bg', P)) return;
  P.setPointerCapture(e.pointerId);
  fingers.set(e.pointerId, [e.clientX, e.clientY]);
});
P.addEventListener('pointermove', e => {
  const was = fingers.get(e.pointerId);
  if (!was || !$('.bg', P)) return;
  const wide = () => { const [a, b] = [...fingers.values()]; return Math.hypot(a[0] - b[0], a[1] - b[1]) || 1; };
  const before = fingers.size > 1 && wide();
  fingers.set(e.pointerId, [e.clientX, e.clientY]);
  if (!before) return move(e.clientX - was[0], e.clientY - was[1]);
  pinch = (pinch || +f.z.value) * wide() / before; // range は整数に丸めるので、途中の値は別に持つ
  f.z.value = pinch = Math.min(300, Math.max(100, pinch));
  look();
});
for (const k of ['pointerup', 'pointercancel', 'lostpointercapture']) P.addEventListener(k, e => { fingers.delete(e.pointerId); pinch = 0; });
P.addEventListener('keydown', e => {
  const d = { ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, -10], ArrowDown: [0, 10] }[e.key];
  if (!d || !$('.bg', P)) return;
  e.preventDefault();
  move(...d);
});

$('#nopic').addEventListener('click', () => {
  cur.seq++;
  release(cur.pic);
  cur.pic = null;
  cur.swapped = true;
  perr.textContent = '';
  prev();
});

function send(draft, v) {
  const { ticket, pic } = draft;
  const fields = { title: v.title, date: v.date, place: v.place, link: v.link, color: v.col };
  if (!ticket) {
    localStorage.setItem('yaritai.color', v.col);
    const id = store.newId();
    draft.wrote = id;
    return store.saveNew(id, { ...fields, by: state.me, ...(pic && { photoY: packView(v), photoK: pic.k }) }, pic?.bytes ?? null);
  }
  const names = { title: 'title', date: 'date', place: 'place', link: 'link', col: 'color' };
  const patch = {};
  for (const n in names) if (v[n] !== draft.base[n]) patch[names[n]] = v[n];
  // 写真を外して無くなった時は undefined ではなく null。もともと無ければ何もしない
  const photo = !draft.swapped ? undefined : pic ? pic.bytes : ticket.photoId ? null : undefined;
  if (pic && ['x', 'y', 'z'].some(n => v[n] !== draft.base[n])) patch.photoY = packView(v);
  if (photo) Object.assign(patch, { photoY: packView(v), photoK: pic.k });
  if (!Object.keys(patch).length && photo === undefined) return null;
  return store.saveEdit(ticket, patch, photo);
}

// 閉じた後で断られた内容は、窓がぜんぶ閉じてから開き直す
function reopen() {
  if (held.length && $('#gate').hidden && !document.querySelector('dialog[open]')) show(...held.shift());
}
// close は伝わらないので capture。窓じしんの後始末が先に走るように、ひと呼吸おく
document.addEventListener('close', () => setTimeout(reopen), true);

form.addEventListener('submit', async e => {
  e.preventDefault();
  const draft = cur;
  if (draft.saving || draft.loading) return;
  const v = read();
  // 打ちかけの日にちは value が空になるので、そのまま通すと黙って消える
  const bad = f.date.validity.badInput ? { field: 'date', message: '日にちを確かめてください' } : checkInput(v);
  if (bad) {
    err.textContent = bad.message;
    f[bad.field].focus();
    err.scrollIntoView({ block: 'nearest' });
    return;
  }
  err.textContent = '';
  // 消された券は送っても断られるだけ
  const gone = () => draft.ticket && !state.tickets.has(draft.ticket.id);
  const failed = () => gone() ? 'この券は削除されました' : '保存できませんでした';
  draft.values = v;
  draft.saving = true;
  lock();
  const sent = send(draft, v);
  if (!sent) return W.close();
  const result = sent.then(() => true, () => false);
  const first = await Promise.race([result, sleep(4000, 'wait')]);
  const here = () => cur === draft && W.open;
  if (first !== false) {
    if (here()) W.close();
    toast(first === 'wait' ? 'つながったら自動で送ります' : draft.ticket ? '直しました' : 'チケットをつくりました');
  }
  if (await result) { // 4 秒で閉じた後は、ここで本当の返事を待つ
    draft.saving = false;
    if (!here()) release(draft.pic);
    return;
  }
  if (here()) {
    draft.saving = false;
    draft.wrote = null;
    lock();
    err.textContent = failed();
    err.scrollIntoView({ block: 'nearest' });
    return;
  }
  held.push([draft, failed()]);
  toast(failed());
  reopen();
});

W.addEventListener('close', () => {
  if (W.open) return;
  // 新しい券は保存を始めた時点で一覧に出るので、Esc で先に閉じても知らせる
  if (cur.wrote) document.dispatchEvent(new CustomEvent('wrote', { detail: cur.wrote }));
  cur.wrote = null;
  if (!cur.saving) release(cur.pic);
});

/* ---- 名前 ---- */
const N = $('#who'), who = $('form', N), nerr = $('.err', N), leave = $('#leave');
export function openName() {
  who.elements.who.value = state.me;
  nerr.textContent = '';
  changed();
  N.showModal();
}
// 名前を変えた時だけ「名前を変える」を出す。場所は空けておき、ほかのボタンは動かさない
function changed() {
  const on = who.elements.who.value.trim() !== state.me;
  $('#rename').style.visibility = on ? '' : 'hidden';
  $('[data-close]', N).textContent = on ? 'やめる' : 'とじる';
}
who.addEventListener('input', () => { nerr.textContent = ''; changed(); });
who.addEventListener('submit', e => {
  e.preventDefault();
  if (!N.open) return;
  const name = who.elements.who.value.trim();
  if (!name || name.length > LIMIT.name) {
    nerr.textContent = name ? `名前は${LIMIT.name}文字までです` : '名前を入れてください';
    return who.elements.who.focus();
  }
  N.close();
  if (name === state.me) return;
  state.me = name;
  localStorage.setItem('yaritai.me', name);
  document.dispatchEvent(new CustomEvent('renamed'));
  toast('名前を変えました');
});
// 鍵は # の後ろに付ける。ここはサーバーに送られない
$('#invite').addEventListener('click', () =>
  copyText(`${location.origin}${location.pathname}${location.search}#i=${state.room}`, '招待リンクをコピーしました'));
leave.addEventListener('click', async () => {
  leave.disabled = true;
  localStorage.removeItem('yaritai.room');
  localStorage.removeItem('yaritai.me');
  await Promise.race([store.leave(localStorage.getItem('yaritai.id')).catch(() => {}), sleep(3000)]);
  location.reload();
});

// 日本語変換を確定する Enter で送らない
for (const el of [form, who]) {
  el.addEventListener('keydown', e => {
    if (e.key === 'Enter' && (e.isComposing || e.keyCode === 229)) e.preventDefault();
  });
}
