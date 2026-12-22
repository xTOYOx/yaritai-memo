// 書く・編集の窓、やった！の窓、名前の窓
import { PAPER, LIMIT, esc, paperStyle, when, today, dateParts, checkInput } from './lib.js';
import * as store from './store.js';
import { shrink } from './photo.js';
import { $, state, toast, act, copyText } from './ui.js';

const sleep = (ms, value) => new Promise(r => setTimeout(r, ms, value));

/* ---- 書く・編集 ---- */
const W = $('#write'), form = $('form', W), f = form.elements, save = $('#save'), err = $('#err'), perr = $('#perr');
$('#papers').innerHTML = Object.entries(PAPER).map(([k, p]) =>
  `<label style="${paperStyle(k)}" title="${p[0]}"><input type="radio" name="col" value="${k}" aria-label="${p[0]}"></label>`).join('');

// 窓 1 回ぶんの内容。閉じた後で断られても開き直せるように、窓の部品とは別に持つ
let cur;
const held = []; // ほかの窓が閉じるのを待っている内容
const NAMES = ['title', 'date', 'place', 'link', 'col', 'y'];
const read = () => Object.fromEntries(NAMES.map(n => [n, f[n].value.trim()]));
// 自分で作った URL（bytes を持つ物）だけ捨てる。store.photo の URL は使い回される
const release = pic => { if (pic?.bytes) URL.revokeObjectURL(pic.url); };
const lock = () => { save.disabled = cur.saving || cur.loading > 0; };

function prev() {
  const v = read(), { ticket: t, pic } = cur;
  const now = t && (state.tickets.get(t.id) ?? t);
  f.y.disabled = !pic;
  $('#nopic').disabled = !pic;
  $('#cname').textContent = PAPER[v.col][0];
  const bg = pic?.url.startsWith('blob:')
    ? `<div class="bg" style="--y:${+v.y}%;--k:${+pic.k}"><img src="${esc(pic.url)}" alt=""></div>` : '';
  $('#prev').innerHTML = `<div class="tk" style="${paperStyle(v.col)}"><div class="face ${pic ? 'pic' : ''}">${bg}<h2>${esc(v.title || 'ここに題名')}</h2><div class="orn"><i></i></div><p class="info"><span class="cal ${when(v.date) ? '' : 'no'}">${when(v.date) || 'いつか'}</span>${v.place ? `<span>${esc(v.place)}</span>` : ''}</p></div><div class="band"><span>${esc(t ? t.by : state.me)}からのおさそい</span></div><div class="tear"><div class="cnt">${now ? now.wants.length : 1}<small>人</small></div></div></div>`;
}

function show(draft, message = '') {
  if (cur && cur !== draft && !cur.saving) release(cur.pic);
  cur = draft;
  draft.saving = false;
  draft.wrote = null;
  form.reset();
  for (const n of NAMES) f[n].value = draft.values[n];
  draft.base ??= read(); // 部品が整えた後の値と比べないと、触っていない項目まで「変えた」になる
  $('#wt').textContent = draft.ticket ? '直す' : 'やりたいことを書く';
  save.textContent = draft.ticket ? '保存する' : 'メモに残す';
  err.textContent = message;
  perr.textContent = '';
  lock();
  prev();
  W.showModal();
  $('.scroll', W).scrollTop = 0;
}

export function openWrite(ticket) {
  const color = localStorage.getItem('yaritai.color');
  const draft = {
    ticket, saving: false, loading: 0, seq: 0, swapped: false, pic: null,
    values: ticket
      ? { title: ticket.title, date: ticket.date, place: ticket.place, link: ticket.link, col: ticket.color, y: ticket.photoY }
      : { title: '', date: '', place: '', link: '', col: Object.hasOwn(PAPER, color) ? color : 'sky', y: 50 },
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
  f.y.value = 50;
  prev();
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
    return store.saveNew(id, { ...fields, by: state.me, ...(pic && { photoY: v.y, photoK: pic.k }) }, pic?.bytes ?? null);
  }
  const names = { title: 'title', date: 'date', place: 'place', link: 'link', col: 'color', y: 'photoY' };
  const patch = {};
  for (const n of NAMES) if (v[n] !== draft.base[n]) patch[names[n]] = v[n];
  // 写真を外して無くなった時は undefined ではなく null。もともと無ければ何もしない
  const photo = !draft.swapped ? undefined : pic ? pic.bytes : ticket.photoId ? null : undefined;
  if (!pic) delete patch.photoY;
  if (photo) Object.assign(patch, { photoY: v.y, photoK: pic.k });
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
    toast(first === 'wait' ? 'つながったら自動で送ります' : draft.ticket ? '直しました' : 'メモに残しました');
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

/* ---- やった！ ---- */
const D = $('#done'), done = $('form', D), derr = $('.err', D);
let target, after, moved;
// onClose には、「やった！」へ移したかどうかを渡す
export function openDone(ticket, onClose) {
  target = ticket.id;
  after = onClose;
  moved = false;
  done.reset();
  done.elements.date.value = today();
  derr.textContent = '';
  D.showModal();
}
done.addEventListener('submit', e => {
  e.preventDefault();
  if (!D.open) return;
  const { date, note } = done.elements;
  if (!dateParts(date.value)) {
    derr.textContent = 'やった日を入れてください';
    return date.focus();
  }
  moved = true;
  act(store.setDone(target, date.value, note.value.trim()));
  D.close();
  $('#detail').close();
  toast('「やった！」に移しました');
});
D.addEventListener('close', () => after?.(moved));

/* ---- 名前 ---- */
const N = $('#who'), who = $('form', N), nerr = $('.err', N), leave = $('#leave');
export function openName() {
  who.elements.who.value = state.me;
  nerr.textContent = '';
  N.showModal();
}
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
  await Promise.race([store.leave().catch(() => {}), sleep(3000)]);
  location.reload();
});

// 日本語変換を確定する Enter で送らない
for (const el of [form, done, who]) {
  el.addEventListener('keydown', e => {
    if (e.key === 'Enter' && (e.isComposing || e.keyCode === 229)) e.preventDefault();
  });
}
