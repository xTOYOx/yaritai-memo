import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pbkdf2Sync } from 'node:crypto';
import { people, packView, unpackView, seal, PAPER, LIMIT, esc, paperStyle, when, dateParts, today, cleanTicket, discordText, sortIds, checkInput, roomId, scrimK } from '../lib.js';

const ticket = (id, o) => cleanTicket(id, { createdAt: 0, ...o });

test('定数', () => {
  assert.equal(Object.keys(PAPER).length, 8);
  assert.deepEqual(PAPER.sky, ['水色', '#b0d8f0', '#2d3047', '#a01f45', '#e7f3fb']);
  assert.deepEqual(LIMIT, { title: 60, place: 40, link: 500, name: 12, comment: 140, lines: 10, note: 200, wants: 50, comments: 200 });
});

test('discordText: 全部ある', () => assert.equal(
  discordText({ title: '夜の水族館に行く', date: '2027-01-17', place: '品川', link: 'https://example.com/aquarium', wants: ['ハル', 'ミナト', 'ユイ'] }),
  '**夜の水族館に行く**\n日にち：1/17(日)　場所：品川\nhttps://example.com/aquarium\nやりたい！：ハル、ミナト、ユイ'));
test('discordText: 空の項目は行ごと出ない', () => assert.equal(discordText({ title: '闇鍋', date: '', place: '', link: '', wants: [] }), '**闇鍋**'));

test('people: 自分が先頭、あとは出てきた順で、同じ名前は 1 つ', () => {
  const t = (createdAt, by, wants, says) => ({ createdAt, by, wants, comments: says.map(by => ({ by })) });
  assert.deepEqual(people([t(2, 'ソラ', ['ハル'], []), t(1, 'ミナト', ['ミナト', 'ユイ'], ['アキ', 'ハル'])], 'ハル'), ['ハル', 'ミナト', 'ユイ', 'アキ', 'ソラ']);
  assert.deepEqual(people([], 'ハル'), ['ハル']);
});

test('sortIds hot: 人数の多い順、同じなら新しい順', () => {
  const ts = [ticket('a', { wants: ['1', '2'], createdAt: 1 }), ticket('b', { wants: ['1', '2'], createdAt: 2 }), ticket('c', { wants: ['1', '2', '3'] }),
    ticket('d', { doneOn: '2027-01-01', createdAt: 9 })];
  assert.deepEqual(sortIds(ts, 'todo', 'hot'), ['c', 'b', 'a']);
  assert.deepEqual(sortIds(ts, 'todo', 'new'), ['b', 'a', 'c']);
  assert.deepEqual(ts.map(t => t.id), ['a', 'b', 'c', 'd']); // 元の並びは変えない
});
test('sortIds done: 既定はやった日の新しい順', () => {
  const ts = [ticket('a', { doneOn: '2026-11-01', createdAt: 3 }), ticket('b', { doneOn: '2026-12-01', createdAt: 1, wants: [] }),
    ticket('c', { doneOn: '2026-11-01', createdAt: 5, wants: ['1'] }), ticket('d', {})];
  assert.deepEqual(sortIds(ts, 'done', 'hot'), ['b', 'c', 'a']);
  assert.deepEqual(sortIds(ts, 'done', 'new'), ['c', 'a', 'b']);
});

test('cleanTicket: 欠け・型違いでも落ちない', () => {
  const t = cleanTicket('x', { title: 5, wants: 'a', comments: [null, { text: 1 }, { id: '1', by: 'ハル', text: 'ok', at: 1 }], color: 'zzz' });
  assert.deepEqual([t.title, t.wants, t.comments.length, t.color], ['', [], 1, 'sky']);
  assert.deepEqual([t.photoY, t.photoK, t.link, t.doneOn, t.pending], [50, 0.6, '', '', false]);
  assert.equal(cleanTicket('x', null, true).pending, true);
  assert.equal(cleanTicket('x', { color: 'constructor' }).color, 'sky');
  const arr = cleanTicket('x', { color: ['night'], link: ['https://a.example/'], date: ['2027-01-17'], doneOn: ['2027-01-17'] });
  assert.deepEqual([arr.color, arr.link, arr.date, arr.doneOn], ['sky', '', '', '']);
});
test('cleanTicket: createdAt・wants・link・写真の値', () => {
  assert.equal(cleanTicket('x', { createdAt: { toMillis: () => 123 } }).createdAt, 123);
  assert.equal(cleanTicket('x', { createdAt: 456 }).createdAt, 456);
  const before = Date.now();
  assert.ok(cleanTicket('x', { createdAt: null }).createdAt >= before);
  assert.deepEqual(cleanTicket('x', { wants: ['a', 1, 'a', null, 'b'] }).wants, ['a', 'b']);
  assert.equal(cleanTicket('x', { link: 'javascript:alert(1)' }).link, '');
  assert.equal(cleanTicket('x', { link: 'https://a.example/' }).link, 'https://a.example/');
  const hi = cleanTicket('x', { photoY: 500, photoK: 3 }), lo = cleanTicket('x', { photoY: -1, photoK: -1 }), bad = cleanTicket('x', { photoY: 'a', photoK: NaN });
  assert.deepEqual([hi.photoY, hi.photoK, lo.photoY, lo.photoK, bad.photoY, bad.photoK], [100, 0.8, 0, 0, 50, 0.6]);
});

test('esc: 記号を文字として出す', () => {
  assert.equal(esc(`<b a="1">&'`), '&lt;b a=&quot;1&quot;&gt;&amp;&#39;');
  assert.equal(esc(null) + esc(undefined), '');
  assert.equal(esc('😀'), '😀');
});

test('paperStyle', () => {
  assert.equal(paperStyle('sky'), '--by:#b0d8f0;--pi:#2d3047;--band:#2d3047;--mark:#a01f45;--lite:#e7f3fb;--pg:color-mix(in srgb,#b0d8f0 38%,#fff)');
  assert.ok(paperStyle('night').endsWith('--pg:#2c2925'));
  assert.equal(paperStyle('zzz'), paperStyle('sky'));
  assert.equal(paperStyle('__proto__'), paperStyle('sky'));
});

test('日付', () => {
  assert.equal(when('2027-01-17'), '1/17(日)');
  for (const bad of ['', 'abc', '2027-02-30', '2027-13-01', undefined]) assert.equal(when(bad), '');
  assert.deepEqual(dateParts('2027-01-17'), { md: '1/17', year: 2027, wd: '日' });
  assert.equal(dateParts(''), null);
  assert.equal(today(new Date(2027, 0, 5, 0, 30)), '2027-01-05');
});

test('checkInput', () => {
  const ok = { title: '闇鍋', date: '', place: '', link: '' };
  assert.equal(checkInput(ok), null);
  assert.equal(checkInput({ ...ok, date: '2027-01-17', place: '品川', link: 'https://example.com/a' }), null);
  assert.deepEqual(checkInput({ ...ok, title: '  ' }), { field: 'title', message: 'やりたいことを入れてください' });
  assert.equal(checkInput({ ...ok, title: 'あ'.repeat(61) }).field, 'title');
  assert.equal(checkInput({ ...ok, date: '2027-02-30' }).field, 'date');
  assert.equal(checkInput({ ...ok, place: 'あ'.repeat(41) }).field, 'place');
  for (const link of ['javascript:alert(1)', 'HTTP://example.com', 'https://a b', 'https://example.com/' + 'a'.repeat(500)])
    assert.equal(checkInput({ ...ok, link }).field, 'link', link);
});

test('roomId: 決まった値・表記ゆれ・短い物', async () => {
  const id = await roomId('abcdefghijkl');
  assert.match(id, /^[0-9a-f]{64}$/);
  assert.equal(id, pbkdf2Sync('abcdefghijkl', 'yaritai-memo/v1', 600000, 32, 'sha256').toString('hex'));
  assert.equal(await roomId('  ａｂｃｄｅｆｇｈｉｊｋｌ　'), id);
  await assert.rejects(roomId('short'), RangeError);
  await assert.rejects(roomId('  abcdefghijk  '), RangeError);
});

test('scrimK: 白は暗く、黒は 0.3', () => {
  const fill = v => new Uint8ClampedArray(24 * 24 * 4).fill(v);
  const white = scrimK(fill(255));
  assert.ok(white >= 0.6 && white <= 0.8, String(white));
  assert.equal(white, Math.round(white * 50) / 50);
  assert.equal(scrimK(fill(0)), 0.3);
});

test('packView: 位置と大きさが往復し、photoY の決まり（0〜100）に収まる。前からある値はそのまま', () => {
  for (const [x, y, z] of [[0, 0, 100], [100, 100, 300], [37.5, 62.1, 180], [50, 50, 100]]) {
    const v = packView({ x: String(x), y: String(y), z: String(z) }), u = unpackView(v);
    assert.ok(v >= 0 && v <= 100, String(v));
    assert.ok(Math.abs(u.photoX - x) < 0.06 && Math.abs(u.photoY - y) < 0.11 && u.photoZ === z, JSON.stringify([x, y, z, u]));
  }
  for (const y of [0, 37, 50, 100]) assert.deepEqual(unpackView(y), { photoX: 50, photoY: y, photoZ: 100 });
});

test('seal: 名前の全部の字が残り、丸に収まる', () => {
  for (const name of ['ハル', 'とよた', 'たかはし', 'Toyota', 'ABCDEFGHIJKL', 'あいうえおかきくけこさし', '😀', '👨‍👩‍👧と犬']) {
    const { lines, size } = seal(name), latin = /^[ -~]*$/.test(name);
    assert.equal(lines.join(''), name);
    const w = Math.max(...lines.map(l => [...new Intl.Segmenter('ja').segment(l)].length)) * size * (latin ? 0.6 : 1), h = lines.length * size * 1.08;
    assert.ok(Math.hypot(w, h) < 0.86, `${name} ${Math.hypot(w, h)}`); // 内側の輪の直径
  }
});

test('index.html の印が、いまの部品と合っている（合わない時は node tools/stamp.mjs）', async () => {
  const { stamped } = await import('../tools/stamp.mjs');
  const { readFileSync } = await import('node:fs');
  assert.equal(readFileSync('index.html', 'utf8'), stamped());
});
