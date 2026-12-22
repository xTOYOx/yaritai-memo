import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { resolveObjectURL } from 'node:buffer';
import { setTimeout as sleep } from 'node:timers/promises';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';

// 本物の store.js を node で読むため、CDN の URL を npm の同じ版に読み替える。
// 読み込んだ側の ?a ?b をアプリ名にして、接続を別々にする
const CDN = 'https://www.gstatic.com/firebasejs/13.5.1/';
const appUrl = import.meta.resolve('firebase/app');
const storeUrl = import.meta.resolve('firebase/firestore');
registerHooks({
  resolve(spec, context, next) {
    if (spec === `${CDN}firebase-firestore.js`) return { url: storeUrl, shortCircuit: true };
    if (spec !== `${CDN}firebase-app.js`) return next(spec, context);
    const name = new URL(context.parentURL).search.slice(1);
    const code = `export * from '${appUrl}'; import { initializeApp as init } from '${appUrl}';
      export const initializeApp = config => init(config, '${name}');`;
    return { url: `data:text/javascript,${encodeURIComponent(code)}`, shortCircuit: true };
  },
});
globalThis.location = { hostname: 'localhost', search: '?emu' };

// rules.test.mjs と並行に走るので、番号を分ける
const ROOM = 'b'.repeat(64);
let env, a, b;
const seen = { a: [], b: [] };
const stops = [];

before(async () => {
  env = await initializeTestEnvironment({ projectId: 'demo-yaritai', firestore: { host: '127.0.0.1', port: 8080 } });
  await env.withSecurityRulesDisabled(c => c.firestore().doc(`rooms/${ROOM}`).set({}));
  a = await import('../store.js?a');
  b = await import('../store.js?b');
  for (const [k, s] of [['a', a], ['b', b]]) {
    stops.push(s.openRoom(ROOM, t => { seen[k] = t; }, e => { throw e; }));
  }
});
after(async () => {
  stops.forEach(stop => stop());
  await a?.leave();
  await b?.leave();
  await env?.cleanup();
});

async function until(check) {
  for (let i = 0; i < 200; i++) {
    const v = check();
    if (v) return v;
    await sleep(25);
  }
  assert.fail(`届かなかった: ${check}`);
}
const got = (who, id, check = () => true) => until(() => seen[who].find(t => t.id === id && !t.pending && check(t)));
async function raw(path) {
  let data;
  await env.withSecurityRulesDisabled(async c => { data = (await c.firestore().doc(`rooms/${ROOM}/${path}`).get()).data(); });
  return data;
}
const bytesOf = async url => [...new Uint8Array(await resolveObjectURL(url).arrayBuffer())];
const fields = { title: '闇鍋', by: 'ハル' };
async function made(bytes = null) {
  const id = a.newId();
  await a.saveNew(id, fields, bytes);
  return got('a', id);
}

test('checkRoom', async () => {
  // 2 つが別の接続でないと、「届く」は手元の反映だけで通ってしまう
  const { getApps } = await import('firebase/app');
  assert.deepEqual(getApps().map(x => x.name).filter(n => n === 'a' || n === 'b'), ['a', 'b']);
  assert.equal(a.ready, true);
  assert.equal(await a.checkRoom(ROOM), 'ok');
  assert.equal(await a.checkRoom('c'.repeat(64)), 'wrong');
});

test('書くと、もう片方に届く', async () => {
  const { id } = await made();
  const t = await got('b', id);
  assert.equal(t.title, '闇鍋');
  assert.deepEqual(t.wants, ['ハル']);
  assert.equal(typeof t.createdAt, 'number');
});

test('同時の「やりたい！」は両方残る', async () => {
  const { id } = await made();
  await got('b', id);
  await Promise.all([a.want(id, 'ユイ', true), b.want(id, 'ソラ', true)]);
  for (const who of ['a', 'b']) await got(who, id, t => t.wants.includes('ユイ') && t.wants.includes('ソラ'));
  await b.want(id, 'ソラ', false);
  await got('a', id, t => !t.wants.includes('ソラ') && t.wants.includes('ユイ'));
});

test('ひとことの追加と削除、やった！', async () => {
  const { id } = await made();
  await a.addComment(id, { id: 'c1', by: 'ハル', text: 'いいね', at: Date.now() });
  const t = await got('b', id, x => x.comments.length === 1);
  await b.dropComment(id, t.comments[0]);
  await got('a', id, x => x.comments.length === 0);
  await a.setDone(id, '2027-01-18', '楽しかった');
  await got('b', id, x => x.doneOn === '2027-01-18' && x.doneNote === '楽しかった');
});

test('編集は変えた項目だけ書くので、ほかの人の直しが残る', async () => {
  const { id } = await made();
  const old = await got('a', id);
  await b.saveEdit(await got('b', id), { title: '鍋' });
  await a.saveEdit(old, { title: old.title, place: '渋谷' });
  await got('b', id, t => t.title === '鍋' && t.place === '渋谷');
});

test('写真: もう片方で読める。差し替えと外すで、古い写真は消える', async () => {
  const { id, photoId } = await made(new Uint8Array([1, 2, 3]));
  await got('b', id);
  const url = await b.photo(photoId);
  assert.deepEqual(await bytesOf(url), [1, 2, 3]);
  assert.equal(await b.photo(photoId), url);

  await a.saveEdit(await got('a', id), { title: '鍋', photoY: '30', photoK: '0.4' }, new Uint8Array([4, 5]));
  const next = await got('b', id, t => t.photoId !== photoId);
  assert.deepEqual([next.title, next.photoY, next.photoK], ['鍋', 30, 0.4]);
  assert.deepEqual(await bytesOf(await b.photo(next.photoId)), [4, 5]);
  assert.equal(await raw(`photos/${photoId}`), undefined);

  await a.saveEdit(await got('a', id, t => t.photoId === next.photoId), {}, null);
  await got('b', id, t => t.photoId === '');
  assert.equal(await raw(`photos/${next.photoId}`), undefined);
});

test('削除して取り消すと、写真ごと同じ createdAt で戻る', async () => {
  const { id, photoId } = await made(new Uint8Array([7, 8]));
  const before = await raw(`tickets/${id}`);
  const undo = await b.remove(await got('b', id));
  await until(() => !seen.a.some(t => t.id === id));
  assert.equal(await raw(`tickets/${id}`), undefined);
  assert.equal(await raw(`photos/${photoId}`), undefined);
  await undo();
  await got('a', id);
  const restored = await raw(`tickets/${id}`);
  assert.ok(restored.createdAt.isEqual(before.createdAt));
  assert.deepEqual({ ...restored, createdAt: 0 }, { ...before, createdAt: 0 });
  assert.deepEqual([...(await raw(`photos/${photoId}`)).data.toUint8Array()], [7, 8]);
});

test('photo: 無い時は null で、覚えない', async () => {
  assert.equal(await a.photo(''), null);
  const id = a.newId();
  assert.equal(await a.photo(id), null);
  await env.withSecurityRulesDisabled(async c => {
    const { default: firebase } = await import('firebase/compat/app');
    await import('firebase/compat/firestore');
    await c.firestore().doc(`rooms/${ROOM}/photos/${id}`)
      .set({ data: firebase.firestore.Blob.fromUint8Array(new Uint8Array([9])), ticketId: 't' });
  });
  assert.deepEqual(await bytesOf(await a.photo(id)), [9]);
});
