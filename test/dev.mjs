// 手元で触る用：エミュレーターとページを立て、見本の券を入れる。止めるのは Ctrl+C
import { spawn, spawnSync } from 'node:child_process';
import { connect } from 'node:net';
import { resolve } from 'node:path';
import { serve } from './serve.mjs';
import { roomId } from '../lib.js';

const PASS = 'demo-passphrase-01';
const root = resolve(import.meta.dirname, '..');
const busy = port => new Promise(r => {
  const s = connect(port, '127.0.0.1').once('connect', () => { s.destroy(); r(true); }).once('error', () => r(false));
});
for (const port of [8080, 5180]) {
  if (await busy(port)) {
    console.error(`ポート ${port} は使われています。先に動いている方を止めてください`);
    process.exit(1);
  }
}
await serve();

// firebase.cmd は shell なしで起動できないので、中の js を直接動かす
const emu = spawn(process.execPath, [resolve(root, 'node_modules/firebase-tools/lib/bin/firebase.js'),
  'emulators:start', '--only', 'firestore', '--project', 'demo-yaritai'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
// 子の Java まで止めないと 8080 が塞がったままになる
const stop = () => {
  if (emu.exitCode !== null) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(emu.pid), '/T', '/F']);
  else emu.kill('SIGINT');
};
process.on('exit', stop);
for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP']) process.on(signal, () => process.exit());

let log = '';
await new Promise((ready, fail) => {
  for (const out of [emu.stdout, emu.stderr]) out.on('data', d => { log += d; if (log.includes('All emulators ready')) ready(); });
  emu.on('exit', () => fail(new Error(log)));
});

const BASE = 'http://127.0.0.1:8080/v1/projects/demo-yaritai/databases/(default)/documents';
const value = v => Array.isArray(v) ? { arrayValue: { values: v.map(value) } }
  : v instanceof Date ? { timestampValue: v.toISOString() }
    : typeof v === 'number' ? { integerValue: String(v) }
      : typeof v === 'object' ? { mapValue: { fields: fields(v) } } : { stringValue: v };
const fields = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, value(v)]));
// Bearer owner は規則を通らずに書ける（エミュレーターだけ）
async function put(path, data) {
  const res = await fetch(`${BASE}/${path}`, {
    method: 'PATCH', headers: { authorization: 'Bearer owner', 'content-type': 'application/json' },
    body: JSON.stringify({ fields: fields(data) }),
  });
  if (!res.ok) throw new Error(await res.text());
}

const room = await roomId(PASS);
await put(`rooms/${room}`, {});
const ALL = ['ハル', 'ミナト', 'ユイ', 'ソラ'];
const seeds = [
  ['夜の水族館に行く', 'pink', 'ユイ', '2027-01-17', '品川', ALL.slice(0, 3), [['ミナト', '夜だけ照明が変わるらしい'], ['ハル', '日曜なら行ける']], { link: 'https://example.com/aquarium' }],
  ['朝まで桃鉄99年', 'sky', 'ミナト', '', 'オンライン', ALL, [['ソラ', '本当に99年やる？']]],
  ['初日の出を海で見る', 'orange', 'ハル', '2027-01-01', '九十九里', ['ハル', 'ミナト', 'ソラ'], [['ミナト', '車出せるよ']]],
  ['ボードゲームカフェで新作を片っ端から', 'violet', 'ユイ', '', '秋葉原', ['ユイ'], []],
  ['工場夜景を撮りに行く', 'night', 'ハル', '', '川崎', ['ハル'], []],
  ['日帰りでスノボ', 'green', 'ミナト', '2027-02-06', '湯沢', ['ミナト', 'ソラ'], []],
  ['闇鍋', 'white', 'ソラ', '2026-11-28', 'ミナトの家', ALL, [['ユイ', 'グミは二度と入れない']], { doneOn: '2026-11-28', doneNote: 'グミは溶ける' }],
  ['高尾山で紅葉を見る', 'kraft', 'ユイ', '2026-11-14', '高尾山', ['ハル', 'ユイ'], [], { doneOn: '2026-11-14' }],
];
// 規則は更新のたびに券全体を調べるので、全項目を正しい型で入れる
await Promise.all(seeds.map(([title, color, by, date, place, wants, comments, over], i) =>
  put(`rooms/${room}/tickets/seed${i}`, {
    title, color, by, date, place, wants, link: '',
    comments: comments.map(([who, text], n) => ({ id: `c${i}-${n}`, by: who, text, at: Date.now() - 1000 * (9 - n) })),
    createdAt: new Date(Date.now() - 60000 * (i + 1)), photoId: '', photoY: 50, photoK: 0, doneOn: '', doneNote: '', ...over,
  })));

console.log(`\nhttp://localhost:5180/?emu\n合言葉: ${PASS}\n（Ctrl+C で止まります）`);
