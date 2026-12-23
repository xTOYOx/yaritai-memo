import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js';
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager, memoryLocalCache,
  connectFirestoreEmulator, terminate, clearIndexedDbPersistence,
  collection, doc, onSnapshot, getDocFromCache, getDocFromServer, setDoc, deleteDoc, updateDoc, writeBatch,
  arrayUnion, arrayRemove, serverTimestamp, Timestamp, Bytes,
} from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js';
import config from './config.js';
import { cleanTicket } from './lib.js';

const at = globalThis.location;
const emu = ['localhost', '127.0.0.1'].includes(at?.hostname) && new URLSearchParams(at.search).has('emu');
export const ready = emu || !!config.projectId;

// 設定を貼る前の公開ページでも、読み込みだけで落ちないようにする
const db = ready ? initializeFirestore(initializeApp(emu ? { projectId: 'demo-yaritai' } : config), {
  localCache: globalThis.indexedDB
    ? persistentLocalCache({ tabManager: persistentMultipleTabManager() })
    : memoryLocalCache(),
}) : null;
if (emu) connectFirestoreEmulator(db, '127.0.0.1', 8080);

let room; // openRoom で決まる
const ticketRef = id => doc(db, 'rooms', room, 'tickets', id);
const photoRef = id => doc(db, 'rooms', room, 'photos', id);
const read = async ref => {
  const cached = await getDocFromCache(ref).catch(() => null);
  return cached?.exists() ? cached : getDocFromServer(ref);
};
const limit = (promise, ms, fallback) => {
  let timer;
  return Promise.race([promise, new Promise(r => { timer = setTimeout(r, ms, fallback); })])
    .finally(() => clearTimeout(timer));
};
const numbers = fields => {
  const out = { ...fields };
  for (const k of ['photoY', 'photoK']) if (k in out) out[k] = Number(out[k]);
  return out;
};
const putPhoto = (batch, id, bytes, ticketId) =>
  batch.set(photoRef(id), { data: Bytes.fromUint8Array(bytes), ticketId });

export const checkRoom = key => limit(
  getDocFromServer(doc(db, 'rooms', key)).then(s => (s.exists() ? 'ok' : 'wrong'), () => 'offline'),
  5000, 'offline');

export function openRoom(key, onTickets, onError) {
  room = key;
  return onSnapshot(collection(db, 'rooms', key, 'tickets'), { includeMetadataChanges: true },
    snap => onTickets(snap.docs.map(d =>
      cleanTicket(d.id, d.data({ serverTimestamps: 'estimate' }), d.metadata.hasPendingWrites)), snap.metadata.fromCache),
    onError);
}

export const newId = () => doc(collection(db, 'rooms')).id;

export async function saveNew(id, fields, photoBytes) {
  const batch = writeBatch(db);
  const photoId = photoBytes ? newId() : '';
  if (photoBytes) putPhoto(batch, photoId, photoBytes, id);
  batch.set(ticketRef(id), numbers({
    title: '', date: '', place: '', link: '', color: 'sky', wants: [fields.by], comments: [],
    photoY: 50, photoK: 0, doneOn: '', doneNote: '',
    ...fields, photoId, createdAt: serverTimestamp(),
  }));
  await batch.commit();
}

export async function saveEdit(ticket, patch, photo) {
  const batch = writeBatch(db);
  const changes = numbers(patch);
  // 全項目を渡されても、ほかの人の直しを上書きしない
  for (const k in changes) if (changes[k] === ticket[k]) delete changes[k];
  if (photo !== undefined) {
    changes.photoId = photo ? newId() : '';
    if (photo) putPhoto(batch, changes.photoId, photo, ticket.id);
    if (ticket.photoId) batch.delete(photoRef(ticket.photoId));
  }
  if (!Object.keys(changes).length) return;
  batch.update(ticketRef(ticket.id), changes);
  await batch.commit();
}

const change = (id, fields) => updateDoc(ticketRef(id), fields);
export const want = (id, name, on) => change(id, { wants: (on ? arrayUnion : arrayRemove)(name) });
export const addComment = (id, c) => change(id, { comments: arrayUnion(c) });
export const dropComment = (id, c) => change(id, { comments: arrayRemove(c) });
export const setDone = (id, doneOn, doneNote) => change(id, { doneOn, doneNote });

export async function remove(ticket) {
  const ref = ticketRef(ticket.id);
  // 取り消しで元どおりにするため、整える前の中身を控える
  const snap = await getDocFromCache(ref).catch(() => null);
  let data;
  if (snap?.exists()) {
    data = snap.data();
    // まだ届いていない券は時刻が無い。端末の時計を書くと、進んでいた時に断られる
    data.createdAt ??= serverTimestamp();
  } else {
    const { id, pending, ...rest } = ticket;
    data = { ...rest, createdAt: Timestamp.fromMillis(ticket.createdAt) };
  }
  const pref = data.photoId ? photoRef(data.photoId) : null;
  const pic = pref && await limit(read(pref).catch(() => null), 4000, null);
  const batch = writeBatch(db);
  batch.delete(ref);
  // 中身を控えられなかった写真は、取り消しで失わないように残す
  if (pic?.exists()) batch.delete(pref);
  // 圏外では返事が来ないので長くは待たない。すぐ断られた時だけ失敗にする
  await limit(batch.commit(), 1000);
  return async () => {
    const undo = writeBatch(db);
    undo.set(ref, data);
    if (pic?.exists()) undo.set(pref, pic.data());
    await undo.commit();
  };
}

// なかま。ルールが古くて断られる間は、券に出てくる名前だけで足りるので、だまって何もしない
const memberRef = id => doc(db, 'rooms', room, 'members', id);
export const openMembers = onMembers => onSnapshot(collection(db, 'rooms', room, 'members'),
  snap => onMembers(new Map(snap.docs.map(d => [d.id, d.data().name]).filter(([, name]) => typeof name === 'string'))), () => {});
export const join = (id, name) => setDoc(memberRef(id), { name }).catch(() => {});

export async function leave(id) {
  if (id) await limit(deleteDoc(memberRef(id)).catch(() => {}), 1000);
  await terminate(db);
  // 別のタブが開いていると消せないが、出る操作は止めない
  await clearIndexedDbPersistence(db).catch(() => {});
}

const urls = new Map();
export function photo(photoId) {
  if (!photoId) return Promise.resolve(null);
  if (!urls.has(photoId)) {
    const forget = () => { urls.delete(photoId); return null; }; // 失敗は覚えない
    urls.set(photoId, read(photoRef(photoId)).then(s => (s.exists()
      ? URL.createObjectURL(new Blob([s.data().data.toUint8Array()], { type: 'image/jpeg' }))
      : forget()), forget));
  }
  return urls.get(photoId);
}
