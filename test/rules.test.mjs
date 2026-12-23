import { test, before, after } from 'node:test';
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import firebase from 'firebase/compat/app';
import 'firebase/compat/firestore';

const { FieldValue, Timestamp, Blob } = firebase.firestore;
// store.test.mjs と同じエミュレーターを並行に使うので、番号を分けて、全消しはしない
const ROOM = 'a'.repeat(64);
const NONE = 'd'.repeat(64);

let env, db;
before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-yaritai',
    firestore: { host: '127.0.0.1', port: 8080, rules: readFileSync('firestore.rules', 'utf8') },
  });
  await env.withSecurityRulesDisabled(async c => {
    await c.firestore().doc(`rooms/${ROOM}`).set({});
    await c.firestore().doc('rooms/short').set({});
  });
  db = env.unauthenticatedContext().firestore();
});
after(() => env.cleanup());

const ticket = (over = {}) => ({
  title: '闇鍋', date: '2027-01-17', place: '品川', link: 'https://example.com/a', color: 'sky',
  by: 'ハル', createdAt: FieldValue.serverTimestamp(), wants: ['ハル'], comments: [],
  photoId: '', photoY: 50, photoK: 0, doneOn: '', doneNote: '', ...over,
});
const comment = (over = {}) => ({ id: 'c1', by: 'ハル', text: 'いいね', at: 1, ...over });
const photo = (size = 10) => ({ data: Blob.fromUint8Array(new Uint8Array(size)), ticketId: 't1' });
const tickets = (room = ROOM) => db.collection(`rooms/${room}/tickets`);
const photos = (room = ROOM) => db.collection(`rooms/${room}/photos`);
const ok = assertSucceeds, ng = assertFails;
async function made(over) {
  const ref = tickets().doc();
  await ok(ref.set(ticket(over)));
  return ref;
}

test('rooms: 1 件読みだけ', async () => {
  await ok(db.doc(`rooms/${ROOM}`).get());
  await ng(db.collection('rooms').get());
  await ng(db.doc(`rooms/${'c'.repeat(64)}`).set({}));
  await ng(db.doc(`rooms/${ROOM}`).set({}));
});

test('tickets: 一覧・作成・やりたい！・ひとこと・やった！・削除・作り直し', async () => {
  const ref = await made();
  await ok(tickets().get());
  await ok(ref.update({ wants: FieldValue.arrayUnion('ユイ') }));
  await ok(ref.update({ wants: FieldValue.arrayRemove('ユイ') }));
  await ok(ref.update({ comments: FieldValue.arrayUnion(comment()) }));
  await ok(ref.update({ comments: FieldValue.arrayRemove(comment()) }));
  await ok(ref.update({ doneOn: '2027-01-18', doneNote: '楽しかった' }));
  await ok(ref.update({ doneOn: '', doneNote: '' }));
  const { createdAt } = (await ref.get()).data();
  await ok(ref.delete());
  await ok(ref.set(ticket({ createdAt })));
});

test('番号が違う・形が違う置き場所は読み書きできない', async () => {
  for (const room of [NONE, 'short']) {
    await ng(tickets(room).get());
    await ng(tickets(room).doc('t').get());
    await ng(tickets(room).doc('t').set(ticket()));
    await ng(tickets(room).doc('t').delete());
  }
  await ok(tickets().get());
  await ok(tickets().doc('t').get());
  await ok(tickets().doc('t').set(ticket()));
  await ok(tickets().doc('t').delete());
});

test('tickets のコレクショングループ検索はできない', async () => {
  await ok(tickets().get());
  await ng(db.collectionGroup('tickets').get());
});

test('中身の検査（作成）', async () => {
  const add = over => tickets().doc().set(ticket(over));
  await ok(add());
  await ng(add({ extra: 1 }));
  const { doneNote, ...lacking } = ticket();
  await ng(tickets().doc().set(lacking));
  await ng(add({ title: '' }));
  await ok(add({ title: 'あ' }));
  await ok(add({ title: 'あ'.repeat(60) }));
  await ng(add({ title: 'あ'.repeat(61) }));
  const name = '😀'.repeat(6); // JS の length は 12
  await ok(add({ by: name, wants: [name] }));
  await ng(add({ color: 'zzz' }));
  await ok(add({ color: 'night' }));
  await ng(add({ link: 'javascript:alert(1)' }));
  await ok(add({ link: 'http://example.com' }));
  await ok(add({ link: '' }));
  await ng(add({ createdAt: Timestamp.fromMillis(Date.now() + 3600e3) }));
  await ok(add({ createdAt: Timestamp.fromMillis(Date.now() - 3600e3) }));
});

test('by と createdAt は書き換えられない', async () => {
  const ref = await made();
  await ng(ref.update({ by: 'ユイ' }));
  await ok(ref.update({ by: 'ハル', title: '鍋' }));
  const { createdAt } = (await ref.get()).data();
  await ng(ref.update({ createdAt: Timestamp.fromMillis(createdAt.toMillis() - 1000) }));
  await ok(ref.update({ createdAt, title: '鍋2' }));
});

test('更新で足せるのは 1 件ずつ、長さの中だけ', async () => {
  const ref = await made();
  await ng(ref.update({ comments: FieldValue.arrayUnion(comment({ text: 'あ'.repeat(141) })) }));
  await ok(ref.update({ comments: FieldValue.arrayUnion(comment({ text: 'あ'.repeat(140) })) }));
  await ng(ref.update({ comments: FieldValue.arrayUnion(comment({ id: 'c2' }), comment({ id: 'c3' })) }));
  await ok(ref.update({ comments: FieldValue.arrayUnion(comment({ id: 'c2' })) }));
  await ng(ref.update({ wants: FieldValue.arrayUnion('あ'.repeat(13)) }));
  await ok(ref.update({ wants: FieldValue.arrayUnion('あ'.repeat(12)) }));
});

test('photos: 作成・1 件読み・削除だけ、200KB まで', async () => {
  const ref = photos().doc();
  await ok(ref.set(photo(200 * 1024)));
  await ok(ref.get());
  await ng(photos().get());
  await ng(ref.update({ ticketId: 't2' }));
  await ng(photos().doc().set(photo(200 * 1024 + 1)));
  await ok(ref.delete());
});

test('photos: 番号が違う置き場所は使えない', async () => {
  await ng(photos(NONE).doc('p').set(photo()));
  await ng(photos(NONE).doc('p').get());
  await ng(photos(NONE).doc('p').delete());
  await ok(photos().doc('p').set(photo()));
  await ok(photos().doc('p').get());
  await ok(photos().doc('p').delete());
});

test('members: 名前だけを、番号が合っている置き場所にだけ書ける', async () => {
  const crew = (room = ROOM) => db.collection(`rooms/${room}/members`);
  const ref = crew().doc('phone');
  await ok(ref.set({ name: 'ハル' }));
  await ok(ref.set({ name: 'ソラ' }));
  await ok(crew().get());
  for (const bad of [{}, { name: '' }, { name: 'あ'.repeat(13) }, { name: 1 }, { name: 'ハル', more: 1 }]) await ng(ref.set(bad));
  await ng(crew().doc('x'.repeat(41)).set({ name: 'ハル' }));
  await ok(ref.delete());
  await ng(crew(NONE).get());
  await ng(crew(NONE).doc('phone').set({ name: 'ハル' }));
});
