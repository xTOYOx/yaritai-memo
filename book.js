// パンフレット
import { esc, paperStyle, dateParts, LIMIT } from './lib.js';
import * as store from './store.js';
import { $, state, toast, act, wantBtn, copyBtn, fillPhotos } from './ui.js';
import { openDone, openWrite } from './write.js';

const D = $('#detail'), bk = $('#bk');
let cur = null;
const touch = matchMedia('(pointer:coarse)').matches; // スマホは Shift が押しにくいので Enter を改行にする
const removing = new Set(); // 自分で消している券。「削除されました」を出さない

// 1〜2桁の数字は縦中横。esc の後だと &#39; の 39 まで割れるので、先に分ける
const tcy = s => s.split(/([0-9A-Za-z]+)/).map(p => /^\d{1,2}$/.test(p) ? `<span class="tcy">${p}</span>` : esc(p)).join('');
const host = u => { try { return new URL(u).host; } catch { return u; } };

const leaf = t => {
  const L = t.title.length > 20 ? 'long' : t.title.length > 9 ? 'mid' : '';
  return `<section class="pg cover ${t.photoId ? 'ph' : 'tx'}">${t.photoId
    ? `<button class="shot" data-fit aria-label="写真の全体を見る"><img data-photo="${esc(t.photoId)}" style="object-position:50% ${t.photoY}%" alt=""></button>`
    : '<div class="frm"></div>'}
<div class="ttl"><h2 id="dt" class="${L}">${t.photoId ? esc(t.title) : tcy(t.title)}</h2><div class="orn"><i></i></div><p class="from">${esc(t.by)}からのおさそい</p></div></section>
<div class="pg outer" aria-hidden="true"><div class="frm"></div><b>${esc(t.title)}</b><div class="orn"><i></i></div></div>`;
};
const hero = t => {
  const d = dateParts(t.date);
  return `<div class="date">${d ? `<b>${d.md}</b><span>${d.year}年<br>${d.wd}曜日</span>` : '<b class="no">いつか</b>'}</div>
<div><p class="where ${t.place ? '' : 'no'}">${esc(t.place) || '場所はこれから'}</p>${t.link ? `<a class="url" href="${esc(t.link)}" target="_blank" rel="noopener noreferrer">${esc(host(t.link))}</a>` : ''}</div>`;
};
// 一覧の先頭に入れる。上に差し込むと、入力欄が下がってしまう
const review = t => t.doneOn && t.doneNote ? `<p class="review"><b>感想</b><span>${esc(t.doneNote)}</span></p>` : '';
const comments = t => [...t.comments].reverse().map(c =>
  `<p><b>${esc(c.by)}</b><span>${esc(c.text)}</span>${c.by === state.me ? `<button class="del" data-drop="${esc(c.id)}" aria-label="このひとことを消す">消す</button>` : ''}</p>`).join('')
  || '<p class="none">まだありません</p>';

// 変わった枠だけ描き直す
const put = (sel, html) => {
  const el = $(sel, bk);
  if (el.html !== html) el.innerHTML = el.html = html;
};

function paint(t) {
  const focus = bk.contains(document.activeElement) && document.activeElement;
  // 上の題名などが伸び縮みしても、書いている入力欄は画面の同じ場所に置く
  const typing = focus?.name === 'say' && focus, top = typing && typing.getBoundingClientRect().top;
  const style = paperStyle(t.color), book = $('.book', bk);
  if (book.paper !== style) book.style.cssText = book.paper = style;

  const cover = $('.leaf', bk), html = leaf(t);
  if (cover.html !== html) {
    const shot = $('.shot', cover), old = shot && $('img', shot);
    cover.innerHTML = cover.html = html;
    const img = $('img[data-photo]', cover);
    // 同じ写真は読み直さない。全体表示もそのまま
    if (img && old?.dataset.photo === img.dataset.photo) {
      old.style.cssText = img.style.cssText;
      img.replaceWith(old);
      $('.shot', cover).className = shot.className;
    }
    fillPhotos(cover);
  }

  put('.hero', hero(t));
  put('.sec i', `${t.wants.length}人`);
  put('.cast', t.wants.map(n => `<span>${esc(n)}</span>`).join('') || 'まだいない');
  put('.cms', review(t) + comments(t));
  put('[data-done]', t.doneOn ? 'やりたいに戻す' : 'やった！にする');
  // 「閉じる」などは作り直さず、先頭の「やりたい！」だけ替える
  const tear = $('.tear2', bk), want = wantBtn(t);
  if (tear.html !== want) {
    tear.firstElementChild.outerHTML = tear.html = want;
  }

  // 動くのはスマホでは .book、背の低い画面では .body。片方で直れば残りは 0
  if (typing) for (const el of [book, $('.body', bk)]) el.scrollTop += typing.getBoundingClientRect().top - top;

  // 描き直しで消えた所に focus があれば戻す
  if (focus && !focus.isConnected) {
    const key = ['fit', 'drop', 'want'].find(k => k in focus.dataset);
    const same = key && [...bk.querySelectorAll(`[data-${key}]`)].find(b => b.dataset[key] === focus.dataset[key]);
    (same || $('.body', bk)).focus({ preventScroll: true });
  }
}

export function openBook(id) {
  const t = state.tickets.get(id);
  if (!t) return;
  cur = id;
  bk.innerHTML = `<div class="book opening"><div class="leaf"></div>
<section class="pg inside"><div class="body" tabindex="-1">
<div class="hero"></div><div class="rule"></div>
<p class="sec">やりたい！<i></i></p><p class="cast"></p>
<p class="sec">ひとこと</p>
<form class="say"><textarea name="say" rows="1" maxlength="${LIMIT.comment}" aria-label="ひとことを書く" placeholder="ひとことを書く" autocomplete="off" enterkeyhint="${touch ? 'enter' : 'send'}"></textarea><button class="mini">送る</button></form>
<div class="cms"></div>
</div><p class="ops"><button data-done></button><button data-edit>編集</button><button data-del>削除</button></p>
<div class="tear2"><span></span>${copyBtn(t)}<button class="want" data-close>閉じる</button></div></section></div>`;
  paint(t);
  D.showModal();
  $('.body', bk).focus({ preventScroll: true });
}

export function refreshBook() {
  if (!D.open) return;
  const t = state.tickets.get(cur);
  if (t) return paint(t);
  D.close();
  if (!removing.has(cur)) toast('この券は削除されました');
}

async function del(t) {
  if (removing.has(t.id)) return; // 消している間に開き直して押しても 1 回だけ
  removing.add(t.id);
  D.close(); // 先に閉じる：二度押しと、消えた知らせを防ぐ
  try {
    const undo = await store.remove(t);
    toast('削除しました', () => act(undo()));
  } catch {
    toast('保存できませんでした');
  }
  removing.delete(t.id);
}

const outside = el => el === D || el === bk;
let downOutside = false; // 中で文字を選んで外で離した時は閉じない
D.addEventListener('mousedown', e => { downOutside = outside(e.target); });
D.addEventListener('click', e => {
  if (outside(e.target)) return downOutside && D.close();
  const b = e.target.closest('button'), t = state.tickets.get(cur);
  if (!b || !t) return;
  const k = b.dataset;
  if ('fit' in k) b.classList.toggle('whole');
  else if ('edit' in k) openWrite(t);
  else if ('del' in k) del(t);
  else if ('done' in k) {
    if (!t.doneOn) return openDone(t);
    D.close();
    toast('「やりたい」に戻しました');
    act(store.setDone(t.id, '', ''));
  } else if ('drop' in k) {
    const c = t.comments.find(c => c.id === k.drop);
    if (c) act(store.dropComment(t.id, c));
  }
});
// 変換を確定する Enter で送らない（Safari は isComposing が立たない）
D.addEventListener('keydown', e => {
  if (e.key !== 'Enter' || e.target.name !== 'say') return;
  if (e.isComposing || e.keyCode === 229) return e.preventDefault();
  if (touch || e.shiftKey) return; // 改行
  e.preventDefault();
  e.target.form.requestSubmit();
});
const grow = el => { el.style.height = ''; el.style.height = `${el.scrollHeight}px`; };
D.addEventListener('input', e => { if (e.target.name === 'say') grow(e.target); });
D.addEventListener('submit', e => {
  e.preventDefault();
  const input = e.target.elements.say, text = input.value.trim().replace(/\n{3,}/g, '\n\n'), t = state.tickets.get(cur);
  if (!text || !t) return;
  if (t.comments.length >= LIMIT.comments) return toast(`ひとことは${LIMIT.comments}件までです`);
  input.value = '';
  grow(input);
  input.focus({ preventScroll: true });
  $('.cms', bk).scrollTop = 0; // 新しい順なので、送った物は先頭
  act(store.addComment(cur, { id: store.newId(), by: state.me, text, at: Date.now() }));
});
