// 2 人で同時に使う通しの試験。npm run test:e2e（エミュレーター 8080 が要る）
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import puppeteer from 'puppeteer-core';
import { serve } from './serve.mjs';
import { put, rest } from './rest.mjs';
import { roomId } from '../lib.js';

const ORIGIN = 'http://127.0.0.1:5180';
const APP = `${ORIGIN}/?emu`;
const PC = { width: 1280, height: 860 }, PHONE = { width: 390, height: 844 };
const errors = []; // 16 で 0 件を確かめる
let server, browser;

before(async () => {
  server = await serve();
  browser = await puppeteer.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    args: ['--mute-audio'],
    // 付いたままだと、見えるスクロールバーを調べる試験が必ず通ってしまう
    ignoreDefaultArgs: ['--hide-scrollbars'],
  });
  const probe = await browser.newPage();
  await probe.setContent('<div style="width:100px;height:100px;overflow-y:scroll"></div>');
  assert.ok(await probe.$eval('div', e => e.offsetWidth - e.clientWidth) > 0, 'この Chrome ではスクロールバーの幅を測れない');
  await probe.close();
});
after(async () => {
  await browser?.close();
  server?.closeAllConnections();
  server?.close();
});

/* ---- 置き場所（REST で直接見る・書く） ---- */
const plain = v => 'mapValue' in v ? decode(v.mapValue.fields)
  : 'arrayValue' in v ? (v.arrayValue.values ?? []).map(plain)
    : 'integerValue' in v ? Number(v.integerValue) : Object.values(v)[0];
const decode = (f = {}) => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, plain(v)]));

async function makeRoom(id = randomBytes(32).toString('hex')) {
  await put(`rooms/${id}`, {});
  const list = async name => ((await rest('GET', `rooms/${id}/${name}?pageSize=100`)).documents ?? [])
    .map(d => ({ id: d.name.split('/').at(-1), ...decode(d.fields) }));
  let n = 0;
  return {
    id,
    tickets: () => list('tickets'),
    photos: () => list('photos'),
    members: () => list('members'),
    // 規則は更新のたびに券全体を調べるので、全項目を正しい型で入れる。後に足した券ほど古い
    async seed(key, over = {}) {
      await put(`rooms/${id}/tickets/${key}`, {
        title: key, date: '', place: '', link: '', color: 'sky', by: 'ユイ', wants: ['ユイ'], comments: [],
        createdAt: new Date(Date.now() - 60000 * ++n), photoId: '', photoY: 50, photoK: 0, doneOn: '', doneNote: '', ...over,
      });
      return key;
    },
    patch: (key, data) => put(`rooms/${id}/tickets/${key}?${Object.keys(data).map(k => `updateMask.fieldPaths=${k}`).join('&')}`, data),
  };
}
// Node 側の条件待ち（固定の時間は待たない）
async function poll(check, what, ms = 15000) {
  const end = Date.now() + ms;
  for (;;) {
    const got = await check();
    if (got) return got;
    if (Date.now() > end) assert.fail(`時間切れ：${what}`);
    await sleep(100);
  }
}

/* ---- 利用者 ---- */
function watch(page, label) {
  page.on('console', m => {
    if (m.type() !== 'error' || page.offline) return;
    if (/fonts\.(googleapis|gstatic)\.com/.test(`${m.text()} ${m.location().url}`)) return;
    // エミュレーターの受信の接続（Listen）の 400 がまれに出た。原因は未確認
    if (/status of 400/.test(m.text()) && /:8080\/google\.firestore\.v1\.Firestore\/Listen\/channel\?/.test(m.location().url)) return;
    errors.push(`${label}: ${m.text()} ${m.location().url ?? ''}`);
  });
  page.on('pageerror', e => errors.push(`${label}: pageerror ${e.message}`));
  page.on('dialog', d => { errors.push(`${label}: alert が出た ${d.message()}`); d.dismiss(); });
}
async function openPage(context, label, size) {
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  watch(page, label);
  await page.setViewport(size);
  // 開く動きの途中で測らないように
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  return page;
}
// t の終わりに context を閉じる。room を渡すと合言葉の入力を飛ばす
async function user(t, name, room, size = PC) {
  const context = await browser.createBrowserContext();
  t.after(() => context.close());
  const enter = async () => {
    const page = await openPage(context, `${t.name} / ${name}`, size);
    if (room) {
      await page.evaluateOnNewDocument((origin, r, me) => {
        if (location.origin !== origin) return;
        localStorage.setItem('yaritai.room', r);
        localStorage.setItem('yaritai.me', me);
      }, ORIGIN, room.id, name);
    }
    await page.goto(APP);
    if (room) await loaded(page);
    return page;
  };
  return { context, enter, page: await enter() };
}
const until = (page, fn, ...args) => page.waitForFunction(fn, {}, ...args);
// サーバーの中身が届くまで（手元の控えだけの表示で始めない）
const loaded = page => until(page, () => /枚のおさそい/.test(document.querySelector('#lead').textContent));
const text = (page, sel) => page.$eval(sel, e => e.textContent);
const waitText = (page, sel, want) => until(page, (s, w) => document.querySelector(s)?.textContent.includes(w), sel, want);
const has = (page, sel) => page.waitForSelector(sel);
const gone = (page, sel) => until(page, s => !document.querySelector(s), sel);
const closed = (page, sel) => until(page, s => !document.querySelector(s).open, sel);
const card = id => `.tk-list > .tk[data-id="${id}"]`;
const ids = page => page.$$eval('.tk-list > .tk', a => a.map(e => e.dataset.id));
const set = (page, sel, v) => page.$eval(sel, (e, v) => { e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); }, v);
const fill = async (page, sel, v) => { await set(page, sel, ''); await page.type(sel, v); };
// 券の中身は、ほかの人の書き込みが届くと作り直される。押す瞬間に差し替わっても取り直す
const tap = (page, sel) => page.locator(sel).click();
const openBook = async (page, id) => { await tap(page, `${card(id)} .open`); await has(page, '#detail[open] .book'); };
const closeBook = async page => { await page.click('#bk [data-close]'); await closed(page, '#detail'); };
// 半券の「○人」の所をつかんで、下へ引いて離す
async function tear(page, id, far, sel = '.cnt') {
  const p = await (await has(page, `${card(id)} .tear ${sel}`)).clickablePoint();
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move(p.x + 4, p.y + far, { steps: 8 });
  await page.mouse.up();
}
// 落ちる紙：元の半券と同じ大きさで、伸びきった後は縮みもゆがみも無く、切り取る前の下の端より上へ出ない
const stubOf = (page, id) => page.$eval(`${card(id)} .tear`, e => { const r = e.getBoundingClientRect(); return { W: r.width, H: r.height, line: r.left - e.parentNode.getBoundingClientRect().left > 5 ? r.bottom : r.top }; });
async function checkFall(page, was) {
  const { size, m, up } = await page.evaluate(was => {
    const e = document.querySelector('.scrap');
    const frames = e.getAnimations()[0].effect.getKeyframes().map(f => f.transform), W = e.offsetWidth, H = e.offsetHeight;
    const top = t => { const M = new DOMMatrix(t); return Math.min(...[[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => { const p = M.transformPoint(new DOMPoint(x * W / 2, y * H / 2)); return p.y / p.w + H / 2; })); };
    return { size: [Math.round(W - was.W), Math.round(H - was.H)], up: Math.max(...frames.map(t => was.line - top(t))),
      m: frames.slice(20).map(t => /matrix\(([^)]*)/.exec(t)[1].split(',').map(Number)) };
  }, was);
  assert.deepEqual(size, [0, 0]);
  for (const [a, b, c, d] of m) assert.ok(Math.abs(Math.hypot(a, b) - 1) + Math.abs(Math.hypot(c, d) - 1) + Math.abs(a * c + b * d) < 0.001 && a * d - b * c > 0, `${[a, b, c, d]}`);
  assert.ok(up < 2, `切り取る前の下の端より ${up}px 上へ出た`);
}
const openWrite = async page => { await page.click('#add'); await has(page, '#write[open]'); };
const openEdit = async page => { await page.click('#bk [data-edit]'); await has(page, '#write[open]'); };
const save = async page => { await page.click('#save'); await closed(page, '#write'); };
const comment = async (page, v) => { await page.type('#bk [name=say]', v); await page.keyboard.press('Enter'); };
const sent = page => until(page, async () => [...(await import('./ui.js')).state.tickets.values()].every(t => !t.pending));
// canvas で作った雑音の絵（ベタ塗りだと縮める繰り返しを通らない）を file 入力に渡す
async function choosePhoto(page) {
  await page.$eval('#write [name=pic]', async input => {
    const c = Object.assign(document.createElement('canvas'), { width: 3000, height: 2000 });
    const g = c.getContext('2d'), d = g.createImageData(3000, 2000), px = new Uint32Array(d.data.buffer);
    for (let i = 0, x = 1; i < px.length; i++) { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; px[i] = x | 0xff000000; }
    g.putImageData(d, 0, 0);
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.95));
    const dt = new DataTransfer();
    dt.items.add(new File([blob], 'big.jpg', { type: 'image/jpeg' }));
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await until(page, () => document.querySelector('#prev img') && !document.querySelector('#save').disabled);
}
const shown = (page, sel) => until(page, s => document.querySelector(s)?.naturalWidth > 0, sel);

/* ---- 大きさと位置 ---- */
const settle = async page => {
  await page.mouse.move(1, 1); // 券の上だと浮いて位置が変わる
  await page.evaluate(async () => { await document.fonts.ready; await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); });
};
// scroller の中で流れる物は、流れた分を戻して比べる
const rects = async (page, selectors, scroller) => {
  await settle(page);
  return page.evaluate((selectors, scroller) => {
    const box = scroller && document.querySelector(scroller);
    return Object.fromEntries(selectors.flatMap(sel => [...document.querySelectorAll(sel)].map((e, i) => {
      const r = e.getBoundingClientRect(), y = box && box !== e && box.contains(e) ? r.y + box.scrollTop : r.y;
      return [`${sel} #${i}`, [r.x, y, r.width, r.height].map(Math.round).join(' ')];
    })));
  }, selectors, scroller);
};
// 横にはみ出さない・見えるスクロールバーが無い。あふれている枠の名前を返す（空振りの確認用）
async function noBars(page, root = 'body') {
  const r = await page.evaluate(root => {
    const doc = document.documentElement, bad = [], full = [];
    if (doc.scrollWidth !== innerWidth) bad.push(`ページの横幅 ${doc.scrollWidth} ≠ ${innerWidth}`);
    if (doc.clientWidth !== innerWidth) bad.push('ページにスクロールバー');
    const top = document.querySelector(root);
    for (const e of [top, ...top.querySelectorAll('*')]) {
      const s = getComputedStyle(e), name = e.id ? `#${e.id}` : `${e.tagName.toLowerCase()}.${e.className}`;
      if (!e.clientWidth || ![s.overflowX, s.overflowY].some(v => v === 'auto' || v === 'scroll')) continue;
      const x = e.offsetWidth - e.clientWidth - parseFloat(s.borderLeftWidth) - parseFloat(s.borderRightWidth);
      const y = e.offsetHeight - e.clientHeight - parseFloat(s.borderTopWidth) - parseFloat(s.borderBottomWidth);
      if (x >= 1 || y >= 1) bad.push(`${name} にスクロールバー`);
      if (e.scrollWidth > e.clientWidth) bad.push(`${name} が横にはみ出す`);
      if (e.scrollHeight > e.clientHeight) full.push(name);
    }
    return { bad, full };
  }, root);
  assert.deepEqual(r.bad, []);
  return r.full;
}

describe('2 人で使う', { concurrency: 6, timeout: 90000 }, () => {
  test('1 合言葉：違うと入れず、正しいと入れて、読み直すと素通り', async t => {
    const pass = `とおしの試験 ${randomBytes(8).toString('hex')}`;
    const room = await makeRoom(await roomId(pass));
    await room.seed('seed');
    const { page } = await user(t, 'ハル');
    await has(page, '#gate:not([hidden]) .copy:not(:disabled)');
    await page.type('#gate [name=pass]', 'ちがう合言葉ちがう合言葉');
    await page.type('#gate [name=who]', 'ハル');
    await page.click('#gate .copy');
    await waitText(page, '#gerr', '合言葉が違うようです');
    assert.equal(await page.$eval('#gate', e => e.hidden), false);
    assert.deepEqual(await ids(page), []);
    await fill(page, '#gate [name=pass]', pass);
    await page.click('#gate .copy');
    await has(page, '#gate[hidden]');
    await has(page, card('seed'));
    const noSecret = async () => {
      const store = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie]));
      assert.ok(!store.includes(pass) && !store.includes('ちがう合言葉'), `端末に合言葉が残る ${store}`);
      assert.ok(!store.includes(encodeURIComponent(pass)));
      assert.equal(page.url(), APP);
    };
    await noSecret();
    await page.reload();
    await loaded(page);
    await has(page, card('seed'));
    assert.equal(await page.$eval('#gate', e => e.hidden), true);
    await noSecret();
  });

  test('2 A が書くと B の末尾に足され、A では先頭', async t => {
    const room = await makeRoom();
    await room.seed('few', { wants: ['ユイ'] });
    await room.seed('many', { wants: ['ユイ', 'ソラ', 'ミナト'] });
    const [a, b] = [(await user(t, 'ハル', room)).page, (await user(t, 'ミナト', room)).page];
    assert.deepEqual(await ids(b), ['many', 'few']);
    await openWrite(a);
    await a.type('#write [name=title]', '朝の市場に行く');
    await save(a);
    await until(b, () => document.querySelectorAll('.tk-list > .tk').length === 3);
    const id = (await poll(async () => (await room.tickets()).find(x => x.title === '朝の市場に行く'), '書いた券が届く')).id;
    assert.deepEqual(await ids(b), ['many', 'few', id]);
    assert.equal(await text(b, `${card(id)} h2`), '朝の市場に行く');
    assert.deepEqual(await ids(a), [id, 'few', 'many']); // 新しい順
  });

  test('3 同時の「やりたい！」が 2 人とも残り、連打しても合う', async t => {
    const room = await makeRoom();
    const id = await room.seed('same');
    const [a, b] = [(await user(t, 'ハル', room)).page, (await user(t, 'ミナト', room)).page];
    const want = `${card(id)} [data-want]`;
    // 画面 2 つと置き場所がそろうのを待つ
    const agree = async names => {
      for (const page of [a, b]) {
        await until(page, (s, w, c) => document.querySelector(`${s} .who2 span`).textContent.split('、').sort().join() === w
          && parseInt(document.querySelector(`${s} .cnt`).textContent, 10) === c, card(id), [...names].sort().join(), names.length);
      }
      await poll(async () => [...(await room.tickets())[0].wants].sort().join() === [...names].sort().join(), `置き場所が ${names}`);
      for (const [page, me] of [[a, 'ハル'], [b, 'ミナト']]) {
        await has(page, `${want}[aria-pressed="${names.includes(me)}"]`);
      }
    };
    await Promise.all([a, b].map(p => p.$eval(want, e => e.click())));
    await agree(['ユイ', 'ハル', 'ミナト']);
    // 同じ場所を本物のマウスで押す（券は描き直されるので、要素でなく座標で）
    const clicker = async page => {
      const box = await (await page.$(want)).boundingBox();
      return () => page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    };
    const [pa, pb] = [await clicker(a), await clicker(b)];
    // 画面が追いつく前の超高速の連打：外れか付きかは問わず、3 か所が同じで重複が無いこと
    await Promise.all([[pa, 5], [pb, 4]].map(async ([press, times]) => { for (let i = 0; i < times; i++) await press(); }));
    // 1 台の書き込みは順に届くので、後から足した 1 件の返事が来れば、連打の分も届き終えている
    await Promise.all([a, b].map(page => page.evaluate(async id => {
      const store = await import('./store.js');
      await store.addComment(id, { id: store.newId(), by: 'x', text: 'x', at: 0 });
    }, id)));
    const now = (await room.tickets())[0].wants;
    assert.equal(new Set(now).size, now.length, `重複 ${now}`);
    assert.ok(now.includes('ユイ'));
    await agree(now);
    // 表示が替わるのを見て次を押す：押した回数どおりになる
    const toggle = async (page, press, times) => {
      for (let i = 0; i < times; i++) {
        const was = await page.$eval(want, e => e.getAttribute('aria-pressed'));
        await press();
        await has(page, `${want}[aria-pressed="${was !== 'true'}"]`);
      }
    };
    await Promise.all([toggle(a, pa, 5), toggle(b, pb, 4)]);
    const flip = (list, name) => list.includes(name) ? list.filter(x => x !== name) : [...list, name];
    await agree(flip(now, 'ハル'));
  });

  test('4 A の書きかけのひとことは、B の書き込みで消えない', async t => {
    const room = await makeRoom();
    const id = await room.seed('talk', { title: '鍋の会' });
    const [a, b] = [(await user(t, 'ハル', room)).page, (await user(t, 'ミナト', room)).page];
    await openBook(a, id);
    await a.type('#bk [name=say]', '書きかけの');
    const kept = async what => {
      assert.deepEqual(await a.evaluate(() => [document.activeElement.name, document.querySelector('#bk [name=say]').value]),
        ['say', '書きかけの'], `${what}の後`);
    };
    await openBook(b, id);
    await comment(b, 'ミナトのひとこと');
    await waitText(a, '#bk .cms', 'ミナトのひとこと');
    await kept('ひとこと');
    await tap(b, '#bk [data-want]');
    await waitText(a, '#bk .cast', 'ミナト');
    await kept('やりたい！');
    await openEdit(b);
    await fill(b, '#write [name=title]', '鍋の会を年が明ける前にぜったい開きたい');
    await save(b);
    await waitText(a, '#bk h2', '年が明ける前に');
    await kept('題名の編集');
    await a.keyboard.type('続き');
    assert.equal(await a.$eval('#bk [name=say]', e => e.value), '書きかけの続き');
  });

  test('5 A が書いている途中に B が券を足しても、入力が残る', async t => {
    const room = await makeRoom();
    await room.seed('seed');
    const [a, b] = [(await user(t, 'ハル', room)).page, (await user(t, 'ミナト', room)).page];
    await openWrite(a);
    await set(a, '#write [name=date]', '2027-03-03');
    await a.type('#write [name=place]', '上野');
    await a.type('#write [name=link]', 'https://example.com/x');
    await a.type('#write [name=title]', '花見の下見');
    await openWrite(b);
    await b.type('#write [name=title]', 'B の券');
    await save(b);
    await until(a, () => [...document.querySelectorAll('.tk-list h2')].some(e => e.textContent === 'B の券'));
    assert.deepEqual(await a.$$eval('#write :is([name=title],[name=date],[name=place],[name=link])', e => e.map(x => x.value)),
      ['花見の下見', '2027-03-03', '上野', 'https://example.com/x']);
    assert.equal(await a.evaluate(() => document.activeElement.name), 'title');
    assert.equal(await a.$eval('#write', e => e.open), true);
  });

  test('6 写真つきの券が B の一覧とパンフレットに出て、200KB 以下', async t => {
    const room = await makeRoom();
    const [a, b] = [(await user(t, 'ハル', room)).page, (await user(t, 'ミナト', room)).page];
    await openWrite(a);
    await a.type('#write [name=title]', '写真の券');
    await choosePhoto(a);
    await save(a);
    await shown(b, '.tk-list .bg img');
    const [id] = await ids(b);
    await openBook(b, id);
    await shown(b, '#bk .cover img');
    const [photo, ...others] = await room.photos();
    assert.equal(others.length, 0);
    const bytes = Buffer.from(photo.data, 'base64');
    assert.ok(bytes.length <= 200 * 1024, `${bytes.length} bytes`);
    assert.ok(await b.$eval('#bk .cover img', i => Math.max(i.naturalWidth, i.naturalHeight)) <= 1000);
  });

  test('7 編集で変えた項目だけを書き、B が変えた別の項目は残る', async t => {
    const room = await makeRoom();
    const id = await room.seed('edit', { title: '元の題', place: '品川' });
    const [a, b] = [(await user(t, 'ハル', room)).page, (await user(t, 'ミナト', room)).page];
    await openBook(a, id);
    await openEdit(a);
    await openBook(b, id);
    await openEdit(b);
    await fill(b, '#write [name=place]', '新宿');
    await save(b);
    await waitText(a, card(id), '新宿'); // A の窓は開いたまま、手元には届いた
    await fill(a, '#write [name=title]', '直した題');
    await save(a);
    for (const page of [a, b]) {
      await waitText(page, '#bk h2', '直した題');
      await waitText(page, '#bk .where', '新宿');
    }
    await poll(async () => { const [x] = await room.tickets(); return x.title === '直した題' && x.place === '新宿'; }, '2 人の直しが残る');
  });

  test('8 やった！にすると B の「やった！」に出て、戻せる', async t => {
    const room = await makeRoom();
    const id = await room.seed('done', { title: '闇鍋' });
    const [a, b] = [(await user(t, 'ハル', room)).page, (await user(t, 'ミナト', room)).page];
    await openBook(a, id);
    assert.equal(await a.$('#bk [data-done]'), null, '「やった！にする」は開いた画面に出さない');
    await closeBook(a);
    await tear(a, id, 360);
    await waitText(a, '.toast', '「やった！」に移しました');
    await has(a, `${card(id)}.gone[data-why="「やった！」に移りました"]`);
    assert.deepEqual(await a.$$eval('dialog[open]', x => x.length), 0);
    await has(b, `${card(id)}.gone[data-why="「やった！」に移りました"]`);
    await b.click('[data-tab=done]');
    // 「やった！」には、右側をちぎった後の券が並ぶ
    await has(b, `${card(id)}.torn .band`);
    assert.equal(await b.$(`${card(id)} .tear`), null);
    await room.patch(id, { doneNote: 'グミは溶ける' }); // 前に書いた感想は、いまも読める
    await openBook(b, id);
    await waitText(b, '#bk .review', 'グミは溶ける');
    await closeBook(b);
    await a.click('[data-tab=done]');
    await openBook(a, id);
    assert.equal(await text(a, '#bk [data-done]'), 'やりたいに戻す');
    await a.click('#bk [data-done]');
    await has(b, `${card(id)}.gone[data-why="「やりたい」に戻りました"]`);
    await b.click('[data-tab=todo]');
    await has(b, `${card(id)} [data-want]`);
    await poll(async () => (await room.tickets())[0].doneOn === '', '置き場所で戻る');
  });

  test('9 A が消すと B は抜け殻（位置は不動）、取り消すと戻り、並べ直すと消える', async t => {
    const room = await makeRoom();
    for (const key of ['one', 'two', 'three']) await room.seed(key);
    const [a, b] = [(await user(t, 'ハル', room)).page, (await user(t, 'ミナト', room)).page];
    assert.deepEqual(await ids(b), ['one', 'two', 'three']);
    const places = () => rects(b, ['.tk-list > .tk']);
    const before = await places();
    const remove = async () => {
      await openBook(a, 'one');
      await a.click('#bk [data-del]');
      await has(b, `${card('one')}.gone[data-why="削除されました"]`);
    };
    await remove();
    assert.deepEqual(await places(), before);
    assert.deepEqual(await ids(b), ['one', 'two', 'three']);
    assert.ok(await b.$$eval(`${card('one')} button`, e => e.length && e.every(x => x.disabled)));
    await a.click('.toast button'); // 本物のクリックで「取り消す」
    await has(b, `${card('one')}:not(.gone) [data-want]:not(:disabled)`);
    assert.deepEqual(await places(), before);
    await poll(async () => (await room.tickets()).length === 3, '置き場所に戻る');
    await remove();
    await b.click('[data-sort=new]');
    await gone(b, card('one'));
    assert.deepEqual(await ids(b), ['two', 'three']);
  });

  test('10 保存を続けて押しても 1 枚だけ', async t => {
    const room = await makeRoom();
    const [a, b] = [(await user(t, 'ハル', room)).page, (await user(t, 'ミナト', room)).page];
    await openWrite(a);
    await a.type('#write [name=title]', '連打の券');
    await a.$eval('#write form', f => { f.requestSubmit(); f.requestSubmit(); f.querySelector('#save').click(); f.requestSubmit(); });
    await closed(a, '#write');
    await sent(a);
    await has(b, '.tk-list > .tk');
    assert.equal((await room.tickets()).length, 1);
    assert.equal((await ids(a)).length, 1);
    assert.equal((await ids(b)).length, 1);
    // 券を 2 回続けて押しても、窓は 1 つで何も増えない
    await a.locator(`${card((await ids(a))[0])} .info`).click({ count: 2 });
    await has(a, '#detail[open] .book');
    assert.equal((await a.$$('dialog[open]')).length, 1);
    assert.equal((await room.tickets()).length, 1);
  });

  test('11 圏外で書いて閉じても、つないで開くと 1 枚だけ届く', async t => {
    const room = await makeRoom();
    await room.seed('old1');
    await room.seed('old2', { wants: ['ユイ', 'ソラ'] });
    const A = await user(t, 'ハル', room);
    const b = (await user(t, 'ミナト', room)).page;
    const a = A.page;
    a.offline = true;
    await a.setOfflineMode(true);
    await until(a, () => !navigator.onLine);
    await openWrite(a);
    await a.type('#write [name=title]', '圏外の券');
    await save(a);
    await waitText(a, '.toast span', 'つながったら自動で送ります');
    await waitText(a, '.tk-list > .tk:first-child', '送信待ち');
    assert.equal(await text(a, '.tk-list > .tk:first-child h2'), '圏外の券');
    assert.equal(await a.$eval('[data-sort=new]', e => e.getAttribute('aria-pressed')), 'true');
    assert.equal((await room.tickets()).length, 2, '圏外なのに届いている');
    await a.close();
    const again = await A.enter();
    await poll(async () => (await room.tickets()).length >= 3, '開き直すと届く');
    await has(b, '.tk-list > .tk:nth-child(3)');
    await sent(again);
    assert.equal((await room.tickets()).filter(x => x.title === '圏外の券').length, 1);
    for (const page of [again, b]) {
      assert.equal((await page.$$eval('.tk-list h2', e => e.filter(x => x.textContent === '圏外の券').length)), 1);
    }
  });

  test('12 タグや絵文字は文字として出て、何も実行されない', async t => {
    const name = '<b>"😀', evil = '<img src=x onerror="window.pwned=1">';
    const room = await makeRoom();
    const [a, b] = [(await user(t, name, room)).page, (await user(t, 'ミナト', room)).page];
    await openWrite(a);
    for (const field of ['title', 'place']) await a.type(`#write [name=${field}]`, evil);
    await save(a);
    await has(b, '.tk-list > .tk');
    const [id] = await ids(b);
    await openBook(a, id);
    await comment(a, evil);
    await openBook(b, id);
    await waitText(b, '#bk .cms', evil);
    for (const page of [a, b]) {
      assert.equal(await text(page, `${card(id)} h2`), evil);
      assert.equal(await text(page, `${card(id)} .info span:last-child`), evil);
      assert.equal(await text(page, '#bk h2'), evil);
      assert.equal(await text(page, '#bk .where'), evil);
      assert.equal(await text(page, '#bk .msg p'), evil);
      assert.equal(await text(page, '#bk .msg b'), name); // 送り主は、自分の分にも出す
      assert.equal(await text(page, '#bk .cast span'), name);
      assert.equal(await text(page, `${card(id)} .who2 span`), name);
    }
    // 書いた本人の付け外し
    await tap(a, '#bk [data-want]');
    await waitText(b, '#bk .cast', 'まだいない');
    await tap(a, '#bk [data-want]');
    await waitText(b, '#bk .cast', name);
    await poll(async () => (await room.tickets())[0].wants.join() === name, '名前が 1 つだけ');
    await openEdit(b); // 仕上がりの見本も
    assert.equal(await text(b, '#prev h2'), evil);
    for (const page of [a, b]) {
      assert.equal(await page.evaluate(() => window.pwned), undefined);
      assert.equal(await page.$('img[src="x"], .tk b, h2 img'), null);
    }
  });

  test('17 押している最中にほかの人の変更が届いても、その押しが効く', async t => {
    const room = await makeRoom();
    await room.seed('x');
    const { page } = await user(t, 'ハル', room);
    const press = async (sel, change) => {
      const p = await (await has(page, sel)).clickablePoint();
      await page.mouse.move(p.x, p.y);
      await page.mouse.down();
      await room.patch('x', change);
      // 画面を描き直さなくても、中身が届いたことは控えで分かる
      await until(page, async (r, want) => {
        const { getDocsFromCache, collection, getFirestore } = await import('https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js');
        const snap = await getDocsFromCache(collection(getFirestore(), 'rooms', r, 'tickets'));
        return snap.docs.some(d => Object.entries(want).every(([k, v]) => d.data()[k] === v));
      }, room.id, change);
      await sleep(100);
      await page.mouse.up();
    };
    await press(`${card('x')} .want`, { place: '海' });
    await poll(async () => (await room.tickets())[0].wants.includes('ハル'), '一覧の「やりたい！」が付く');
    await waitText(page, `${card('x')} .info`, '海');
    await press(`${card('x')} .open`, { place: '山' });
    await has(page, '#detail[open] .book');
    await waitText(page, '#bk .where', '山');
    await press('#bk .tear2 [data-want]', { place: '川', doneNote: '' });
    await poll(async () => !(await room.tickets())[0].wants.includes('ハル'), 'パンフレットの「やりたい！」が外れる');
    await waitText(page, '#bk .where', '川');
  });

  test('18 招待リンク：コピーした物を開くと、名前だけで入れる', async t => {
    const room = await makeRoom();
    await room.seed('x');
    const { page: a } = await user(t, 'ハル', room);
    await a.evaluate(() => { navigator.clipboard.writeText = async s => { window.copied = s; }; });
    await a.click('#me');
    await has(a, '#who[open]');
    await a.click('#invite');
    await waitText(a, '.toast', '招待リンクをコピーしました');
    const link = await a.evaluate(() => window.copied);
    assert.equal(link, `${APP}#i=${room.id}`);

    const { page: b, context } = await user(t, 'ミナト');
    // 開いたままのタブに貼った時（# だけが変わる）
    await b.evaluate(u => { location.href = u; }, link);
    await has(b, '#gate:not([hidden]) .invited:not([hidden])');
    await has(b, '#gate .copy:not(:disabled)');
    assert.equal(b.url(), APP, '鍵がアドレス欄に残る');
    assert.equal(await b.$eval('#gate [name=pass]', e => e.checkVisibility()), false);
    await b.click('#gate .copy');
    await waitText(b, '#gerr', '名前を入れてください');
    await b.type('#gate [name=who]', 'ミナト');
    await b.click('#gate .copy');
    await has(b, card('x'));
    await b.reload();
    await loaded(b);
    // もう入っている人は、そのまま開く
    const again = await openPage(context, '18 again', PC);
    await again.goto(link);
    await has(again, card('x'));
    assert.equal(await again.$eval('#gate', e => e.hidden), true);
    assert.equal(again.url(), APP);
  });
  test('19 使えない招待リンクは断り、合言葉の欄に戻る', async t => {
    const { page } = await user(t, 'ミナト');
    await page.goto('about:blank');
    await page.goto(`${APP}#i=${'e'.repeat(64)}`);
    await has(page, '#gate .copy:not(:disabled)');
    await page.type('#gate [name=who]', 'ミナト');
    await page.click('#gate .copy');
    await waitText(page, '#gerr', 'この招待リンクは使えません');
    assert.equal(await page.$eval('#gate [name=pass]', e => e.checkVisibility()), true);
    await page.goto('about:blank');
    await page.goto(`${APP}#i=${'e'.repeat(20)}`);
    await waitText(page, '#gerr', '途中で切れている');
    assert.equal(page.url(), APP);
  });

  test('20 ひとことは改行でき、長い文で欄が伸び、送ると戻る', async t => {
    const room = await makeRoom();
    await room.seed('x', { comments: Array.from({ length: 20 }, (_, i) => ({ id: `c${i}`, by: 'ユイ', text: `その${i}`, at: i })) });
    const { page } = await user(t, 'ハル', room);
    await openBook(page, 'x');
    // 後ろの一覧は、入力欄が伸びても大きさも位置も変わらない
    const list = () => page.$eval('#bk .cms', e => [e.getBoundingClientRect().top, e.offsetHeight, e.scrollTop].join());
    const h = () => page.$eval('#bk [name=say]', e => e.offsetHeight);
    const still = () => page.evaluate(() => ['#detail', '#bk .hero', '#bk .mini', '#bk .ops', '#bk .tear2']
      .map(q => { const r = document.querySelector(q).getBoundingClientRect(); return [r.x, r.y, r.width, r.height].join(); }).join('|'));
    const one = await h(), place = await still(), behind = await list();
    await page.type('#bk [name=say]', '一行目');
    await page.keyboard.down('Shift');
    await page.keyboard.press('Enter');
    await page.keyboard.up('Shift');
    await page.type('#bk [name=say]', '二行目');
    const two = await h();
    assert.ok(two > one, `伸びない ${one}→${two}`);
    assert.equal(await list(), behind, '一覧が動いた');
    assert.equal((await room.tickets())[0].comments.length, 20, 'Shift+Enter で送られた');
    await page.keyboard.press('Enter');
    await waitText(page, '#bk .msg.mine p', '一行目');
    assert.equal(await h(), one, '送った後に戻らない');
    await poll(async () => (await room.tickets())[0].comments.at(-1).text === '一行目\n二行目', '改行のまま届く');
    const lines = await page.$eval('#bk .msg.mine p', e => Math.floor(e.getBoundingClientRect().height / parseFloat(getComputedStyle(e).lineHeight)));
    assert.equal(lines, 2, '改行して見える');
    // 改行を打たなくても、1 列に入りきらなければ折り返して伸びる。上限の後は中で動く
    await page.type('#bk [name=say]', 'あ'.repeat(40));
    assert.ok(await h() > one);
    // 10 行で止まる。続けて押しても増えず、貼り付けた分は消さずに 10 行に収める
    const value = () => page.$eval('#bk [name=say]', e => e.value);
    await set(page, '#bk [name=say]', '');
    for (let i = 1; i <= 13; i++) {
      await page.type('#bk [name=say]', `${i}`);
      await page.keyboard.down('Shift');
      await page.keyboard.press('Enter');
      await page.keyboard.up('Shift');
    }
    assert.equal((await value()).split('\n').length, 10);
    await waitText(page, '.toast', '改行は10行までです');
    const ten = await h();
    assert.ok(ten > 250, `10 行ぶん広がらない ${ten}`);
    await set(page, '#bk [name=say]', Array.from({ length: 14 }, (_, i) => `行${i}`).join('\n'));
    assert.equal((await value()).split('\n').length, 10);
    assert.ok((await value()).endsWith('行9 行10 行11 行12 行13'));
    assert.equal(await page.evaluate(() => document.querySelector('.say').getBoundingClientRect().top > document.querySelector('.rule').getBoundingClientRect().bottom), true, 'チャット欄からはみ出した');
    assert.equal(await still(), place, 'ほかの部品が動いた');
  });
  test('21 スマホの Enter は改行、「送る」で送る', async t => {
    const room = await makeRoom();
    await room.seed('x');
    const { page } = await user(t, 'ハル', room, { ...PHONE, isMobile: true, hasTouch: true });
    await openBook(page, 'x');
    await comment(page, '上');
    await page.type('#bk [name=say]', '下');
    assert.equal(await page.$eval('#bk [name=say]', e => e.value), '上\n下');
    // 「送る」を押したら、入力欄に戻らない（戻るとキーボードがまた開く）
    await page.tap('#bk .mini');
    await waitText(page, '#bk .cms', '下');
    assert.notEqual(await page.evaluate(() => document.activeElement.name), 'say');
    assert.equal(await page.$eval('#bk [name=say]', e => e.value), '');
    // 低い画面でも、広がるのはチャット欄の中だけ
    await page.setViewport({ width: 375, height: 560, isMobile: true, hasTouch: true });
    await set(page, '#bk [name=say]', '\n'.repeat(9));
    assert.equal(await page.evaluate(() => document.querySelector('.say').getBoundingClientRect().top > document.querySelector('.rule').getBoundingClientRect().bottom), true, 'チャット欄からはみ出した');
    await set(page, '#bk [name=say]', '上\n下');
    await page.click('#bk .mini');
    await poll(async () => (await room.tickets())[0].comments[0]?.text === '上\n下', '届く');
  });

  test('30 スマホでは、窓を開いただけでは入力欄を選ばない（選ぶとキーボードが出る）。PC はすぐ打てる', async t => {
    const room = await makeRoom();
    await room.seed('x');
    const [a, b] = [(await user(t, 'ハル', room, { ...PHONE, isMobile: true, hasTouch: true })).page, (await user(t, 'ミナト', room)).page];
    const on = page => page.evaluate(() => document.activeElement.name ?? document.activeElement.tagName);
    const close = async (page, sel) => { await page.click(`${sel} [data-close]`); await closed(page, sel); };
    for (const [button, dialog, name] of [['#me', '#who', 'who'], ['#add', '#write', 'title']]) {
      await a.tap(button);
      await has(a, `${dialog}[open]`);
      assert.equal(await on(a), 'H2', dialog);
      await close(a, dialog);
      await b.click(button);
      await has(b, `${dialog}[open]`);
      assert.equal(await on(b), name, dialog);
      await close(b, dialog);
    }
    await openBook(a, 'x');
    await a.tap('#bk [data-edit]');
    await has(a, '#write[open]');
    assert.equal(await on(a), 'H2', '編集');
  });

  test('31 名前の窓：変えた時だけ「名前を変える」が出て、ボタンは動かない', async t => {
    const room = await makeRoom();
    const { page } = await user(t, 'ハル', room);
    const look = () => page.$$eval('#who .foot button', a => a.map(e => [e.textContent, getComputedStyle(e).visibility]));
    const parts = ['#who', '#who [name=who]', '#who .foot button', '#invite', '#leave'];
    await page.click('#me');
    await has(page, '#who[open]');
    const first = await rects(page, parts);
    assert.deepEqual(await look(), [['とじる', 'visible'], ['名前を変える', 'hidden']]);
    await page.type('#who [name=who]', 'カ');
    assert.deepEqual(await look(), [['やめる', 'visible'], ['名前を変える', 'visible']]);
    assert.deepEqual(await rects(page, parts), first);
    await set(page, '#who [name=who]', 'ハル'); // 元に戻したら、変えていないのと同じ
    assert.deepEqual(await look(), [['とじる', 'visible'], ['名前を変える', 'hidden']]);
    await set(page, '#who [name=who]', 'ハルカ');
    await page.click('#rename');
    await closed(page, '#who');
    await waitText(page, '#me', 'ハルカ');
    await page.click('#me'); // 開き直すと、新しい名前で「とじる」から
    assert.deepEqual(await look(), [['とじる', 'visible'], ['名前を変える', 'hidden']]);
    await page.click('#who [data-close]');
    await closed(page, '#who');
  });

  for (const size of [PC, { ...PHONE, isMobile: true, hasTouch: true }, { width: 800, height: 900 }]) {
    test(`32 仕上がりは、できあがる券と同じ見た目・同じ比（${size.width}）`, async t => {
      const room = await makeRoom();
      const { page } = await user(t, 'ハル', room, size);
      // 券の中の部品が、券の幅を 1 とした時にどこにあるか
      const shape = sel => page.$eval(sel, e => {
        const r = e.getBoundingClientRect();
        return ['h2', '.info', '.who2', '.band', '.tear', '.cnt', '.want', '.copy', '.bg'].map(s => { const q = e.querySelector(s).getBoundingClientRect(); return [s, ...[q.x - r.x, q.y - r.y, q.width, q.height].map(v => v / r.width)]; }).concat([['card', 0, 0, 1, r.height / r.width]]);
      });
      const inside = async when => {
        const box = await page.evaluate(() => { const p = document.querySelector('#prev').getBoundingClientRect(), c = document.querySelector('#prev .tk').getBoundingClientRect(); return [c.left - p.left, c.top - p.top, p.right - c.right, p.bottom - c.bottom]; });
        assert.ok(box.every(v => v > -1) && Math.min(box[0] + box[2], box[1] + box[3]) < 2, `${when}：枠に合っていない ${box}`);
      };
      const make = async title => {
        await openWrite(page);
        await inside('開いた直後');
        await set(page, '#write [name=title]', title);
        await set(page, '#write [name=place]', '品川');
        await choosePhoto(page);
        await until(page, () => document.querySelector('#prev img').naturalWidth);
        await inside('入力した後');
        const want = await shape('#prev .tk');
        await save(page);
        await until(page, v => document.querySelector('.tk-list h2')?.textContent === v, title);
        await shown(page, '.tk-list .bg img');
        await settle(page);
        await sleep(250);
        const got = await shape('.tk-list > .tk');
        want.forEach((w, i) => w.slice(1).forEach((v, j) => assert.ok(Math.abs(v - got[i][j + 1]) < 0.012, `${title} ${w} / ${got[i]}`)));
      };
      await make('二枚目から');
      await make('とても長い題名のおさそいで、二行にも三行にもなるような物を書いてみた時の券');
      await openBook(page, (await ids(page))[0]);
      await openEdit(page);
      await inside('編集を開いた直後');
    });
  }

  test('33 なかま：入っただけの人も一覧に出て、名前を変えると替わり、出ると消える', async t => {
    const room = await makeRoom();
    await room.seed('x', { by: 'ユイ', wants: ['ユイ', '<b>x</b>'] }); // 券にだけ名前がある人
    const { page: a } = await user(t, 'ハル', room);
    const { page: b } = await user(t, 'ミナト', room);
    await waitText(a, '#mates', '4人');
    const list = page => page.$$eval('#crewlist li', e => e.map(x => x.textContent));
    await a.click('#mates');
    await has(a, '#crew[open]');
    assert.equal(await a.evaluate(() => document.activeElement.id), 'crt', '開いただけで「とじる」が選ばれている');
    assert.deepEqual(await list(a), ['ハルあなた', 'ミナト', 'ユイ', '<b>x</b>']);
    const parts = ['#crew', '#crew .whead', '#crew .foot button'], first = await rects(a, parts);
    // 開いたままでも、入れ替わりが届く
    await b.click('#me');
    await set(b, '#who [name=who]', 'ソラ');
    await b.click('#rename');
    await until(a, () => /ソラ/.test(document.querySelector('#crewlist').textContent));
    assert.deepEqual((await list(a)).sort(), ['<b>x</b>', 'ソラ', 'ハルあなた', 'ユイ'].sort());
    // 名前を変えても 1 台で 1 人のまま
    assert.equal((await room.members()).length, 2);
    await b.click('#me');
    await b.click('#leave');
    await poll(async () => !(await room.members()).some(m => m.name === 'ソラ'), '出た人が消える');
    await until(a, () => !/ソラ/.test(document.querySelector('#crewlist').textContent));
    assert.deepEqual(await rects(a, parts), first);
    await a.click('#crew [data-close]');
    await closed(a, '#crew');
  });

  test('22 ひとことは下が新しく、さかのぼって読んでいる所は動かない', async t => {
    const room = await makeRoom();
    const talk = n => Array.from({ length: n }, (_, i) => ({ id: `c${i}`, by: 'ユイ', text: `その${i}`, at: Date.now() - 1000 * (99 - i) }));
    await room.seed('x', { comments: talk(30) });
    const { page } = await user(t, 'ハル', room);
    await openBook(page, 'x');
    const gap = () => page.$eval('#bk .cms', e => Math.round(e.scrollHeight - e.scrollTop - e.clientHeight));
    assert.ok(await gap() <= 1, '開いた時にいちばん新しい所が見えない');
    await room.patch('x', { comments: talk(31) });
    await waitText(page, '#bk .cms', 'その30');
    assert.ok(await gap() <= 1, '下を見ている時に付いていかない');
    await page.$eval('#bk .cms', e => { e.scrollTop = 100; });
    await room.patch('x', { comments: talk(32) });
    await waitText(page, '#bk .cms', 'その31');
    assert.equal(await page.$eval('#bk .cms', e => e.scrollTop), 100, '読んでいる所が動いた');
    await comment(page, '自分の');
    await waitText(page, '#bk .msg.mine', '自分の');
    await until(page, () => { const e = document.querySelector('#bk .cms'); return e.scrollHeight - e.scrollTop - e.clientHeight <= 1; });
    assert.equal(await page.$eval('#bk .cms > :last-child p', e => e.textContent), '自分の');
  });

  test('23 めくれる途中の表紙より手前に、右ページの物が出ない', async t => {
    const room = await makeRoom();
    await room.seed('x', { comments: [{ id: 'c', by: 'ユイ', text: 'あ', at: 1 }] });
    const { page } = await user(t, 'ハル', room);
    await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'no-preference' }]);
    await openBook(page, 'x');
    // 表紙がまだ右ページを全部おおっている所で止め、右ページのどこを指しても表紙に当たるか
    const front = await page.evaluate(() => {
      document.getAnimations().forEach(a => { a.pause(); a.currentTime = 70; });
      const r = document.querySelector('#bk .inside').getBoundingClientRect(), bad = new Set();
      for (let i = 1; i < 10; i++) for (let j = 1; j < 24; j++) {
        const e = document.elementFromPoint(r.x + r.width * i / 10, r.y + r.height * j / 24);
        if (!e.closest('.leaf')) bad.add(e.className || e.tagName);
      }
      return [...bad];
    });
    assert.deepEqual(front, []);
  });

  test('24 半券：途中で離す・やめると戻り、押しただけの時は今までどおり', async t => {
    const room = await makeRoom();
    for (const k of ['x', 'y']) await room.seed(k);
    const { page } = await user(t, 'ハル', room);
    const whole = () => until(page, () => !document.querySelector('.tearing'));
    const place = () => page.$eval(`${card('x')} .tear`, e => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].join(); });
    const first = await place(), was = await stubOf(page, 'x');
    // 「やりたい！」のボタンの上から引いても、押したことにしない
    for (const [sel, far] of [['.cnt', 60], ['.want', 60], ['.copy', 60], ['.cnt', 200]]) { // 200 は線の途中まで
      await tear(page, 'x', far, sel);
      await whole();
    }
    // 引いている途中は、右上からめくれて、左下はまだ付いている。紙の角はいつも指の所
    const grip = await (await has(page, `${card('x')} .tear .cnt`)).clickablePoint();
    const tipAt = (x, y) => until(page, (x, y) => [...document.querySelectorAll('.flap > polygon')].some(el =>
      [...el.points].some(p => { const q = p.matrixTransform(el.getScreenCTM()); return Math.hypot(q.x - x, q.y - y) < 1.5; })), x, y);
    await page.mouse.move(grip.x, grip.y);
    await page.mouse.down();
    for (const [x, y] of [[0, 30], [25, 70], [-30, 90]]) {
      await page.mouse.move(grip.x + x, grip.y + y, { steps: 4 });
      await tipAt(grip.x + x, grip.y + y);
    }
    assert.deepEqual(await page.$eval(`${card('x')} .tear`, e => {
      const r = e.getBoundingClientRect(), at = (x, y) => document.elementsFromPoint(x, y).includes(e);
      return [at(r.right - 8, r.top + 8), at(r.left + 8, r.bottom - 8)];
    }), [false, true]);
    await page.mouse.up();
    await whole();
    // 左半分をつかむと、左上の角からめくれる
    await page.mouse.move(grip.x - 45, grip.y);
    await page.mouse.down();
    await page.mouse.move(grip.x - 45, grip.y + 90, { steps: 6 });
    await tipAt(grip.x - 45, grip.y + 90);
    assert.deepEqual(await page.$eval(`${card('x')} .tear`, e => {
      const r = e.getBoundingClientRect(), at = (x, y) => document.elementsFromPoint(x, y).includes(e);
      return [at(r.left + 8, r.top + 8), at(r.left + 8, r.bottom - 8), at(r.right - 8, r.bottom - 8)];
    }), [false, true, true]);
    await page.mouse.up();
    await whole();
    // 一覧の枠の外へ出ても切れない
    await page.mouse.move(grip.x, grip.y);
    await page.mouse.down();
    await page.mouse.move(grip.x, grip.y + 30, { steps: 3 });
    await page.mouse.move(grip.x + 160, grip.y + 150, { steps: 6 }); // 横へ大きく引いても、下まで行かなければ付いたまま
    await tipAt(grip.x + 160, grip.y + 150);
    assert.notEqual(await page.$eval(`${card('x')} .tear`, e => e.style.clipPath), 'polygon(0px 0px)');
    // 端まで引くと、押したままでも手から離れて落ち、窓が出る。落ちる紙でページは伸びない
    const tall = await page.evaluate(() => document.documentElement.scrollHeight);
    const motion = value => page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value }]);
    await motion('no-preference'); // ふだんの試験は動きを省いている
    await page.mouse.move(grip.x + 60, grip.y + 350, { steps: 6 });
    await has(page, 'body > .scrap');
    await has(page, 'body > .rest'); // 残った券が、タブへ飛ぶ
    assert.equal(await page.evaluate(() => document.documentElement.scrollHeight), tall);
    await checkFall(page, was);
    await has(page, `${card('x')}.gone`); // 指を離す前でも、元の場所は抜け殻
    await page.mouse.up();
    await sleep(100);
    assert.equal(await page.$('dialog[open]'), null);
    await page.click('.toast button'); // 取り消すと、落ちている途中でも元の券に戻る
    await page.waitForFunction(() => !document.querySelector('.scrap'), { timeout: 500 });
    await has(page, `${card('x')}:not(.gone) .want`);
    await until(page, () => !document.querySelector('.rest'));
    await motion('reduce');
    assert.equal(await page.$('.flap, .tearing'), null);
    await tear(page, 'x', 360, '.want');
    await has(page, `${card('x')}.gone`);
    assert.equal(await page.evaluate(() => String(getSelection())), '', '引いた先の文字が選ばれた');
    await poll(async () => (await room.tickets())[0].doneOn, '移ったことが届く');
    await page.click('.toast button');
    await has(page, `${card('x')}:not(.gone) .want`);
    await room.patch('x', { place: '海' });
    await waitText(page, `${card('x')} .info`, '海');
    await page.mouse.move(5, 5);
    await until(page, (s, w) => { const r = document.querySelector(s).getBoundingClientRect(); return [r.x, r.y, r.width, r.height].join() === w; }, `${card('x')} .tear`, first);
    await poll(async () => (await room.tickets()).every(k => k.wants.join() === 'ユイ' && k.doneOn === ''), '元に戻る');
    assert.equal(await page.$eval('#detail', e => e.open), false);
    await sleep(450); // 引いた直後の click を捨てる間
    await tap(page, `${card('x')} .want`);
    await has(page, `${card('x')} .want[aria-pressed="true"]`);
  });
  test('26 画面の下の端にある券も、画面の中で引ききってちぎれる', async t => {
    const room = await makeRoom();
    for (const k of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']) await room.seed(k);
    for (const [size, sel] of [[PC, '.cnt'], [{ width: 1280, height: 640 }, '.cnt'], [PC, '.copy']]) {
      const { page } = await user(t, 'ハル', room, size);
      const id = (await ids(page)).at(-1);
      await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
      const p = await (await has(page, `${card(id)} .tear ${sel}`)).clickablePoint();
      await page.mouse.move(p.x, p.y);
      await page.mouse.down();
      await page.mouse.move(p.x, size.height - 4, { steps: 10 });
      await sleep(200);
      await has(page, `${card(id)}.gone`); // 離す前に切れている
      await page.mouse.up();
      await page.click('.toast button');
      await has(page, `${card(id)}:not(.gone) .want`);
    }
  });
  test('27 どこをつかんでも、切れた紙は上へはみ出さない', async t => {
    const room = await makeRoom();
    await room.seed('x');
    const { page } = await user(t, 'ハル', room);
    await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'no-preference' }]);
    const was = await stubOf(page, 'x');
    for (const [x, y, dx] of [[12, 12, 0], [70, 60, 0], [70, 200, 30], [100, 20, 0], [155, 100, 0], [155, 20, -60], [40, 40, 80], [150, 40, 80]]) {
      const r = await page.$eval(`${card('x')} .tear`, e => { const r = e.getBoundingClientRect(); return [r.x, r.y]; });
      await page.mouse.move(r[0] + x, r[1] + y);
      await page.mouse.down();
      await page.mouse.move(r[0] + x, r[1] + y + 30, { steps: 3 });
      await sleep(180);
      await page.mouse.move(r[0] + x + dx, r[1] + y + 380, { steps: 25 });
      await has(page, 'body > .scrap');
      await checkFall(page, was).catch(e => { throw new Error(`つかんだ所 ${[x, y, dx]}: ${e.message}`); });
      await page.mouse.up();
      await page.click('.toast button');
      await has(page, `${card('x')}:not(.gone) .want`);
      await until(page, () => !document.querySelector('.rest, .toast.on'));
    }
  });
  test('25 スマホ：長押ししてから引くとちぎれ、ふつうのスクロールではちぎれない', async t => {
    const room = await makeRoom();
    for (const k of ['a', 'b', 'c', 'd', 'e']) await room.seed(k);
    const { page } = await user(t, 'ハル', room, { ...PHONE, isMobile: true, hasTouch: true });
    const at = async id => (await has(page, `${card(id)} .tear .cnt`)).clickablePoint();
    const swipe = async (p, dy, hold) => {
      await page.touchscreen.touchStart(p.x, p.y);
      if (hold) await has(page, '.tearing');
      for (let i = 1; i <= 8; i++) { await page.touchscreen.touchMove(p.x, p.y + dy * i / 8); await sleep(16); }
      await page.touchscreen.touchEnd();
    };
    await swipe(await at('a'), -200, false);
    await until(page, () => scrollY > 50);
    assert.equal(await page.$('.tearing'), null);
    await sleep(600); // 指を離した後の惰性が止まるまで
    await page.evaluate(() => scrollTo(0, 0));
    await until(page, () => scrollY === 0);
    // 長押しだけして離すと、やり方を知らせる
    const p = await at('a');
    await page.touchscreen.touchStart(p.x, p.y);
    await has(page, '.tearing');
    await page.touchscreen.touchEnd();
    await waitText(page, '.toast', '下まで引くと');
    await until(page, () => !document.querySelector('.tearing'));
    await sleep(450);
    const y = await page.evaluate(() => scrollY);
    await swipe(await at('a'), 230, true);
    await has(page, `${card('a')}.gone[data-why="「やった！」に移りました"]`);
    assert.equal(await page.evaluate(() => scrollY), y, '引いている間に画面が動いた');
    await poll(async () => (await room.tickets()).find(k => k.id === 'a').doneOn, '届く');
    await page.tap('[data-tab=done]');
    await has(page, `${card('a')}.torn`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), PHONE.width);
  });

  test('28 やりたい！を押すと自分の名前のはんこが付き、ほかの物は動かない。もう一度押すと消える', async t => {
    const room = await makeRoom();
    await room.seed('x');
    const [a, b] = [(await user(t, 'ハル', room)).page, (await user(t, 'ミナト', room)).page];
    const parts = [card('x'), `${card('x')} .want`, `${card('x')} .cnt`, `${card('x')} .copy`];
    const before = await rects(a, parts);
    await tap(a, `${card('x')} .want`);
    await waitText(a, `${card('x')} .seal`, 'ハル');
    await a.mouse.move(5, 5);
    await until(a, () => !document.querySelector('.tk:hover'));
    await sleep(250);
    assert.deepEqual(await rects(a, parts), before);
    await waitText(b, `${card('x')} .cnt`, '2');
    assert.equal(await b.$(`${card('x')} .seal`), null, '人のはんこは出ない');
    // ボタンは残り、はんこは券の右上（PC は半券、スマホは表）に 1 つだけ見える
    assert.equal(await text(a, `${card('x')} .want`), 'やりたい！');
    const corner = () => a.$eval(card('x'), e => { const r = e.getBoundingClientRect(); return [...e.querySelectorAll('.seal')].filter(s => s.offsetWidth).map(s => { const q = s.getBoundingClientRect(); return [q.right <= r.right + 12 && r.right - q.right < 25, q.top >= r.top - 12 && q.top - r.top < 25]; }); });
    assert.deepEqual(await corner(), [[true, true]]);
    await a.setViewport(PHONE);
    assert.deepEqual(await corner(), [[true, true]]);
    await a.setViewport(PC);
    // はんこがかぶさっていても、「やりたい！」のボタンは端まで押せる
    assert.ok(await a.$eval(`${card('x')} .want`, e => { const r = e.getBoundingClientRect(); return document.elementFromPoint(r.left + r.width / 2, r.top + 3) === e; }));
    await tap(a, `${card('x')} .want`);
    await gone(a, `${card('x')} .seal`);
  });
  test('29 写真をつかんで動かし、大きさを変えると、ほかの人にも同じ見え方で出る', async t => {
    const room = await makeRoom();
    const [a, b] = [(await user(t, 'ハル', room)).page, (await user(t, 'ミナト', room)).page];
    await openWrite(a);
    await a.type('#write [name=title]', '写真の券');
    await choosePhoto(a);
    await until(a, () => document.querySelector('#prev img').naturalWidth);
    const view = (page, sel) => page.$eval(sel, e => ['--x', '--y', '--z'].map(k => parseFloat(getComputedStyle(e).getPropertyValue(k))));
    assert.deepEqual(await view(a, '#prev .bg img'), [50, 50, 1]);
    await a.$eval('#write [name=z]', e => { e.value = 200; e.dispatchEvent(new Event('input', { bubbles: true })); });
    const spot = () => a.$eval('#prev .bg img', e => { const r = e.getBoundingClientRect(); return [r.x, r.y]; });
    await a.$eval('#prev', e => e.scrollIntoView({ block: 'center' }));
    const p = await (await a.$('#prev .face')).clickablePoint(), from = await spot();
    await a.mouse.move(p.x, p.y);
    await a.mouse.down();
    await a.mouse.move(p.x + 30, p.y - 20, { steps: 5 });
    await a.mouse.up();
    const set = await view(a, '#prev .bg img'), to = await spot();
    assert.ok(set[0] < 50 && set[1] > 50 && set[2] === 2, String(set));
    assert.ok(from[0] !== to[0]);
    await a.mouse.move(p.x + 90, p.y - 90); // 離した後は付いてこない
    assert.deepEqual(await view(a, '#prev .bg img'), set);
    await a.focus('#prev');
    await a.keyboard.press('ArrowRight');
    const last = await view(a, '#prev .bg img');
    assert.ok(last[0] < set[0]);
    await save(a);
    await shown(b, '.tk-list .bg img');
    const near = (got, want) => got.forEach((v, i) => assert.ok(Math.abs(v - want[i]) < 0.15, `${got} / ${want}`));
    near(await view(b, '.tk-list .bg img'), last);
    const [id] = await ids(b);
    await openBook(b, id);
    near(await view(b, '#bk .shot img'), last);
    // ほかの項目だけ直しても、位置は変わらない
    const [was] = await room.tickets();
    await b.click('#bk [data-edit]');
    await has(b, '#write[open]');
    await b.type('#write [name=place]', '海');
    await save(b);
    await poll(async () => (await room.tickets())[0].place === '海', '直しが届く');
    assert.equal((await room.tickets())[0].photoY, was.photoY);
    // 広げても画面は横に伸びない
    assert.equal(await b.evaluate(() => document.documentElement.scrollWidth), PC.width);
  });

  test('13 コピーした文が設計書の形', async t => {
    const room = await makeRoom();
    const full = await room.seed('full', {
      title: '夜の水族館に行く', date: '2027-01-17', place: '品川', link: 'https://example.com/aquarium', wants: ['ハル', 'ミナト', 'ユイ'],
    });
    const bare = await room.seed('bare', { title: '闇鍋', wants: [] });
    const page = (await user(t, 'ハル', room)).page;
    await page.evaluate(() => { navigator.clipboard.writeText = async v => { window.copied = v; }; });
    const copy = async sel => {
      await page.evaluate(() => { window.copied = null; });
      await tap(page, sel);
      await until(page, () => window.copied !== null);
      return page.evaluate(() => window.copied);
    };
    const expected = '**夜の水族館に行く**\n日にち：1/17(日)　場所：品川\nhttps://example.com/aquarium\nやりたい！：ハル、ミナト、ユイ';
    assert.equal(await copy(`${card(full)} [data-copy]`), expected);
    await waitText(page, '.toast span', 'コピーしました。Discordに貼れます');
    assert.equal(await copy(`${card(bare)} [data-copy]`), '**闇鍋**');
    await openBook(page, full);
    assert.equal(await copy('#bk [data-copy]'), expected);
  });

  test('14 欠けた券・型の違う券が混じっても、ほかの券は普通に出る', async t => {
    const room = await makeRoom();
    await room.seed('good1', { title: 'ふつうの券', place: '品川' });
    await room.seed('good2', { title: 'もう 1 枚' });
    await put(`rooms/${room.id}/tickets/broken1`, { title: '欠けた券' });
    await put(`rooms/${room.id}/tickets/broken2`, {
      title: 5, date: 20270101, place: ['x'], link: 'javascript:alert(1)', color: 99, by: { a: 'b' },
      wants: 'ハル', comments: [1, 'a', { id: 2 }], createdAt: 'きのう', photoId: 3, photoY: 'x', doneOn: 1, doneNote: [],
    });
    const page = (await user(t, 'ハル', room)).page;
    await has(page, card('broken2'));
    assert.equal((await ids(page)).length, 4);
    assert.equal(await text(page, `${card('good1')} h2`), 'ふつうの券');
    assert.equal(await text(page, `${card('good1')} .info span:last-child`), '品川');
    await tap(page, `${card('good2')} [data-want]`);
    await waitText(page, `${card('good2')} .who2`, 'ハル');
    await openBook(page, 'good1');
    await comment(page, '出た');
    await waitText(page, '#bk .cms', '出た');
    await closeBook(page);
    await page.click('[data-sort=new]');
    assert.equal((await ids(page)).length, 4);
  });

  for (const size of [PC, PHONE]) {
    const at = `${size.width}×${size.height}`;

    test(`15 書く窓は動かない（${at}）`, async t => {
      const room = await makeRoom();
      const page = (await user(t, 'ハル', room, size)).page;
      await openWrite(page);
      const parts = ['#write', '#write .whead', '#write [name=title]', '#write [name=date]', '#write [name=place]', '#write [name=link]',
        '#papers', '#prev', '.photo', '#write [name=z]', '#write .foot', '#write .foot button', '#err', '#perr'];
      const measure = () => rects(page, parts, '#write .scroll');
      const first = await measure();
      const same = async what => assert.deepEqual(await measure(), first, `${what}の後`);
      await page.click('#save');
      await waitText(page, '#err', 'やりたいことを入れてください');
      await same('誤りの文');
      await page.click('#papers label:nth-child(8)');
      await waitText(page, '#cname', '夜');
      await same('色');
      await page.type('#write [name=title]', 'とても長い題名'.repeat(8));
      await page.type('#write [name=place]', '長い場所の名前'.repeat(5));
      await same('長い入力');
      await choosePhoto(page);
      await same('写真');
      const full = await noBars(page, '#write');
      if (size === PHONE) assert.ok(full.length, '中で流れる枠が無い＝調べになっていない');
      await page.click('#nopic');
      await gone(page, '#prev img');
      await same('写真を外す');
    });

    test(`15 パンフレットは動かない（${at}）`, async t => {
      const room = await makeRoom();
      const id = await room.seed('book', { title: '動かない窓の券', date: '2027-01-17', place: '品川', link: 'https://example.com/a', wants: ['ハル'] });
      const page = (await user(t, 'ハル', room, size)).page;
      await openBook(page, id);
      // 名前が 2 行になると、ひとことの一覧がその分だけ縮む（押す所は動かない）
      const parts = ['#detail', '.book', '.leaf', '#bk .hero', '#bk .say', '#bk .say textarea',
        '.ops', '.ops button', '.tear2', '.tear2 button', '.inside', '#bk .body'];
      const measure = async () => {
        await page.$eval('.book', e => { e.scrollTop = 0; });
        return rects(page, parts);
      };
      const first = await measure();
      const same = async what => assert.deepEqual(await measure(), first, `${what}の後`);
      for (const pressed of [false, true]) {
        await tap(page, '#bk [data-want]');
        await has(page, `#bk [data-want][aria-pressed="${pressed}"]`);
        await same('やりたい！');
      }
      await room.patch(id, { comments: Array.from({ length: 20 }, (_, i) => ({ id: `m${i}`, by: i % 2 ? 'ハル' : 'ながいなまえの人です', text: `ひとこと${i} `.repeat(6), at: i })) });
      await until(page, () => document.querySelectorAll('#bk .msg').length === 20);
      await same('ひとこと 20 件');
      await room.patch(id, { wants: ['ハル', ...Array.from({ length: 19 }, (_, i) => `なまえが長い人その${i}`)] });
      await until(page, () => document.querySelectorAll('#bk .cast span').length === 20);
      await same('名前 20 人');
      const full = await noBars(page, '#detail');
      assert.ok(full.some(n => n.includes('cast')), `名前の枠があふれていない ${full}`);
      assert.ok(full.some(n => n.includes('cms')), `流れる枠があふれていない ${full}`);
    });

    test(`15 操作列は動かない（${at}）`, async t => {
      const room = await makeRoom();
      for (let i = 0; i < 9; i++) await room.seed(`todo${i}`);
      await room.seed('did', { doneOn: '2026-11-28' });
      const page = (await user(t, 'ハル', room, size)).page;
      assert.ok(await page.evaluate(() => document.documentElement.scrollHeight > innerHeight));
      await noBars(page);
      const parts = ['.bar', '.tabs button', '.sort button', '#add'];
      const measure = () => rects(page, parts);
      const first = await measure(), moved = {};
      // ずれた操作を全部出すため、最後にまとめて比べる
      for (const sel of ['[data-sort=new]', '[data-tab=done]', '[data-sort=hot]', '[data-tab=todo]']) {
        await page.click(sel);
        await has(page, `${sel}[aria-pressed=true]`);
        await noBars(page);
        for (const [k, v] of Object.entries(await measure())) if (v !== first[k]) moved[`${sel} の後の ${k}`] = `${first[k]} → ${v}`;
      }
      assert.deepEqual(moved, {});
    });
  }
});

test('16 想定外のコンソールエラーと pageerror が 0', () => assert.deepEqual(errors, []));
