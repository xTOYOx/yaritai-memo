# やりたいことメモ Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development。手順はチェックボックス（`- [ ]`）で進める。

**Goal:** 友達とやりたいことを券の形で貯め、見返して Discord に貼れる共有ページを、GitHub Pages＋Firestore で動かす。

**Architecture:** ビルドなしの静的ページ。計算だけの `lib.js`、写真の `photo.js`、Firestore とのやり取りだけの `store.js`、画面の `app.js` に分ける。合言葉から計算した番号をデータの置き場所の名前にし、守りは `firestore.rules` が受け持つ。

**Tech Stack:** HTML/CSS/ES モジュール、Firebase Web SDK 13.5.1（`https://www.gstatic.com/firebasejs/13.5.1/`）、試験は `node --test`・Firebase エミュレーター・puppeteer-core（手元の Chrome）。

**Spec:** `docs/superpowers/specs/2026-12-22-yaritai-memo-design.md`。見た目の基準は `docs/mock/final.html`。

## Global Constraints

- 画面の文はすべて日本語。文言は設計書のとおり
- 窓の大きさ・位置と操作ボタンの場所は、開いている間の操作で変えない。スクロールバーはどこにも出さない
- 名前・文・リンクはすべて `esc()` を通す。リンクは http/https だけ
- 合言葉と置き場所の番号を、リポジトリ・ログ・URL に書かない
- 本番で読む外部の物は Firebase SDK と Google Fonts だけ。`devDependencies` は試験用だけ
- 色・余白・書体の値は見本から写し、作り直さない。見本の `.pick` 帯、`demo()`、仮データ、「この見本では動きません」は持ち込まない
- 試験のブラウザは `--headless=new --mute-audio`。ポートは 5180（ページ）と 8080（エミュレーター）

## Review Focus

- ほかの人の書き込みが届いた時、書きかけのひとことや「書く」窓の入力が消えない → Task 3・4
- 圏外で書いてページを閉じ、つながった後に開くと、1 枚だけ届いている → Task 4
- 券を続けて 2 回押す・保存を 2 回押しても、二重に登録されない → Task 4
- 項目が欠けた・型の違う券が 1 枚混じっても、一覧全体が壊れない → Task 1
- 名前に `<` `"` や絵文字があっても、表示と「やりたい！」の付け外しが正しい → Task 1・4

---

### Task 1: 計算の部分（`lib.js`・`tools/room-id.html`）

**Files:** Create `lib.js`, `tools/room-id.html`, `test/lib.test.mjs`, `package.json`

**Interfaces — Produces（すべて `lib.js` の名前付き export、DOM と Firebase に触らない）:**
```js
PAPER                      // 見本の表そのまま {sky:[名前,紙,インク,印,写真上の文字], ...8色}
LIMIT = {title:60, place:40, link:500, name:12, comment:140, note:200, wants:50, comments:200}
esc(s): string             // & < > " ' を置き換える。null/undefined は ''
paperStyle(color): string  // 見本の paper()。知らない色は sky
when(ymd): string          // '2027-01-17' → '1/17(日)'、'' や不正は ''
dateParts(ymd): {md, year, wd} | null   // {md:'1/17', year:2027, wd:'日'}
today(now=new Date()): string           // 端末の時計で 'YYYY-MM-DD'
cleanTicket(id, raw, pending=false): Ticket // 欠け・型違いを空や既定で埋める。createdAt は数値ミリ秒にする
discordText(t): string
sortIds(tickets, tab, sort): string[]   // tab 'todo'|'done'、sort 'hot'|'new'
checkInput({title,date,place,link}): {field, message} | null
roomId(pass): Promise<string>           // 16進64文字。短い（整えた後12文字未満）時は throw RangeError
scrimK(rgba): number                    // 見本 shrink 内の k の計算。0.3〜0.8、0.02 きざみ
```
`Ticket = {id,title,date,place,link,color,by,createdAt,wants:string[],comments:{id,by,text,at}[],photoId,photoY,photoK,doneOn,doneNote,pending}`

- [ ] **Step 1: 失敗する試験を書く**（`test/lib.test.mjs`、`node:test`）
```js
test('discordText: 全部ある', () => assert.equal(discordText({title:'夜の水族館に行く',date:'2027-01-17',place:'品川',link:'https://example.com/aquarium',wants:['ハル','ミナト','ユイ']}),
 '**夜の水族館に行く**\n日にち：1/17(日)　場所：品川\nhttps://example.com/aquarium\nやりたい！：ハル、ミナト、ユイ'));
test('discordText: 空の項目は行ごと出ない', () => assert.equal(discordText({title:'闇鍋',date:'',place:'',link:'',wants:[]}), '**闇鍋**'));
test('sortIds hot: 人数の多い順、同じなら新しい順');      // wants 2/2/3、createdAt 1/2/0 → [c,b,a]
test('sortIds done: 既定はやった日の新しい順');            // tab 'done' では sort 'hot' を doneOn 降順として扱う
test('cleanTicket: 欠け・型違いでも落ちない', () => { const t = cleanTicket('x', {title:5,wants:'a',comments:[null,{text:1},{id:'1',by:'ハル',text:'ok',at:1}],color:'zzz'}); assert.deepEqual([t.title,t.wants,t.comments.length,t.color],['',[],1,'sky']); });
test('esc: 記号を文字として出す', () => assert.equal(esc(`<b a="1">&'`), '&lt;b a=&quot;1&quot;&gt;&amp;&#39;'));
test('checkInput');  // 空の題名 → {field:'title',message:'やりたいことを入れてください'}。'javascript:alert(1)' → field 'link'。正しい物 → null
test('roomId: 決まった値・表記ゆれ・短い物'); // 同じ合言葉で同じ 64 桁の16進。全角 'ａｂｃｄｅｆｇｈｉｊｋｌ' と前後の空白つき 'abcdefghijkl' が一致。'short' は RangeError
test('scrimK: 白は暗く、黒は 0.3');  // 全面白 → 0.6 以上 0.8 以下、全面黒 → 0.3
```
- [ ] **Step 2:** `node --test test/lib.test.mjs` → 失敗（モジュールが無い）
- [ ] **Step 3: 実装**。`roomId` は `crypto.subtle` の PBKDF2-SHA256、塩 `yaritai-memo/v1`、600000 回、256bit。整え方は `normalize('NFKC').trim()`
- [ ] **Step 4: `tools/room-id.html`**：`../lib.js` を読み、合言葉を入れて「番号を出す」→ 番号とコピーのボタン。短い時は「12 文字以上にしてください（単語 4 つなど）」。「入れた合言葉はどこにも送りません」と書く
- [ ] **Step 5:** `node --test test/lib.test.mjs` → 全部通る → コミット `feat: 計算の部分と番号を出すページ`

### Task 2: ルールと読み書き（`firestore.rules`・`store.js`）

**Files:** Create `firestore.rules`, `firebase.json`, `config.js`, `store.js`, `test/rules.test.mjs`

**Interfaces — Consumes:** `cleanTicket`, `roomId`（Task 1）。**Produces（`store.js`）:**
```js
ready: boolean                         // config.js に projectId がある、または ?emu
checkRoom(room): Promise<'ok'|'wrong'|'offline'>   // getDocFromServer。5 秒で返事が無ければ 'offline'
openRoom(room, onTickets, onError): () => void     // onSnapshot(includeMetadataChanges)。onTickets(Ticket[], fromCache)、戻り値で停止
newId(): string
saveNew(id, fields, photoBytes|null): Promise<void>     // createdAt は serverTimestamp。写真があれば writeBatch で同時に
saveEdit(ticket, patch, photo): Promise<void>           // photo: undefined=そのまま / null=外す / Uint8Array=差し替え
want(id, name, on), addComment(id, c), dropComment(id, c), setDone(id, doneOn, doneNote): Promise<void>
remove(ticket): Promise<() => Promise<void>>            // 戻り値は取り消し。同じ ID・同じ createdAt で作り直す
leave(): Promise<void>
photo(photoId): Promise<string|null>                    // object URL。getDocFromCache → 無ければ getDocFromServer。同じ ID は 1 回だけ
```
- `config.js` は `export default {}`（作者があとで埋める）。`localhost` で `?emu` が付いた時だけ projectId `demo-yaritai`、`connectFirestoreEmulator(db,'127.0.0.1',8080)`
- `initializeFirestore(app,{localCache:persistentLocalCache({tabManager:persistentMultipleTabManager()})})`
- 券は `data({serverTimestamps:'estimate'})` で読む（届く前の `createdAt` が null にならないように）
- `leave()`：`terminate` と `clearIndexedDbPersistence` で手元の控えを消す
- `photoY`・`photoK` は `Number()` にして書く
- `remove`：写真があれば中身を手元に取ってから券と写真を一緒に消す。4 秒で取れなければ写真は残して券だけ消す（取り消しで失わないため）
- ルールの中身は `firestore.rules`（設計書 4.3 のとおり、親セッションが書いた物を使い、変えるなら理由を報告する）

- [ ] **Step 1: ルールの試験を書く**（`@firebase/rules-unit-testing`、番号は `'a'.repeat(64)`）
  - 通る：1 件読み rooms／tickets の一覧・作成（serverTimestamp）・やりたい！の足し引き・ひとことの足し引き・やった！・削除・元の createdAt での作り直し／photos の作成・1 件読み・削除／全角 60 文字の題名／絵文字入りで `length` 12 の名前
  - 断る：rooms の一覧と作成／無い番号の tickets の読み書き／tickets のコレクショングループ検索／知らない項目／題名 0 文字・全角 61 文字／色 `zzz`／`javascript:` のリンク／`by` と `createdAt` の書き換え／1 時間後の createdAt／ひとこと 141 文字／1 度に 2 件のひとこと／photos の一覧・更新・200KB 超え／無い番号の photos
- [ ] **Step 2:** `npm run test:rules`（`firebase emulators:exec --only firestore --project demo-yaritai "node --test test/rules.test.mjs"`）→ 全部通る
- [ ] **Step 3: `store.js` を書く** → 同じ試験ファイルの流儀で、2 つの利用者から：書く→もう片方に届く、同時の「やりたい！」が両方残る、削除→取り消しで写真ごと戻る
- [ ] **Step 4:** コミット `feat: ルールと読み書き`

### Task 3: 画面（`index.html`・`style.css`・`app.js`・`photo.js`）

3a（Step 1〜3）、3b（Step 4）、3c（Step 5〜7）に分けて渡す。Step 1 は親が済ませた（画像で見本と一致）。

**Files:** `ui.js`（共有の部品）、`app.js`（入口・一覧・押した時の振り分け）、`book.js`（パンフレット）、`write.js`（書く・やった！・名前の窓）、`photo.js`。

**画面どうしの Interfaces:**
```js
// ui.js
$(sel, root=document)
state = {room, me, tickets: Map<id,Ticket>, tab:'todo', sort:'hot'}
toast(text, undo?)            // undo があれば「取り消す」を 6 秒出す。無ければ 2.2 秒。開いている窓の中に出す
act(promise): Promise<boolean>  // 失敗したら「保存できませんでした」を toast して false
bg(t), wantBtn(t), copyBtn(t)   // 見本と同じ HTML。写真は <img data-photo="ID"> で出し、fillPhotos が埋める
fillPhotos(root)                // data-photo の img に store.photo の URL を入れる（近づいたら）
toggleWant(id), copyTicket(id)  // 押した時の動き
// book.js
openBook(id), refreshBook()     // refreshBook は state.tickets が変わるたびに呼ばれる
// write.js
openWrite(ticket?), openDone(ticket), openName()
// 書き終えたら document に CustomEvent('wrote',{detail:id})。app.js が新しい順にして先頭を見せる
```

**Consumes:** Task 1・2 の一覧の名前どおり。**Produces（`photo.js`）:** `shrink(file): Promise<{bytes:Uint8Array, url:string, k:number}>`（見本の `shrink`。開けない時は throw）

- [ ] **Step 1: 見本を分ける**：`final.html` の生きている HTML と CSS を `index.html`・`style.css` に移す。使われていない指定は持ち込まない
- [ ] **Step 2: 入口**：`localStorage` の `yaritai.room`・`yaritai.me` があれば素通り。無ければ入場券。`checkRoom` の結果で「合言葉が違うようです」「つながりませんでした」。`ready` が false なら「まだ準備中です」。読み込み中に `permission-denied` が来たら入場券に戻す
- [ ] **Step 3: 一覧**：表示順 `order` は、開いた時・タブ・並び順・自分が書いた時だけ `sortIds` で作り直す。届いた新しい券は末尾、消えた・移った券は抜け殻。券は ID ごとに要素を持ち、中身が変わった券だけ描き直す。写真は `IntersectionObserver` で近づいたら読む。0 枚の時の案内
- [ ] **Step 4: パンフレット**：届いた変更は部分ごとに描き直し、`.say` の入力欄は作り直さない。自分のひとことに「消す」。やった！の窓（日にち＝今日、感想）、感想の表示、やりたいに戻す、編集、削除＋6 秒の「取り消す」。開いている券が消えたら閉じて「この券は削除されました」
- [ ] **Step 5: 書く・編集の窓**：設計書 4.5 の流れ（4 秒待ち、送信待ち、断られたら内容を残す・開き直す）。保存中はボタンを押せない。編集は変えた項目だけ送る。書きかけで届いた変更は入力を上書きしない
- [ ] **Step 6: 名前の窓**：名前の変更、「この端末から出る」（`localStorage` の 2 つと手元の控え `leave()` を消して読み直す）
- [ ] **Step 7:** `?emu` で開き、コンソールのエラーが 0 → コミット `feat: 画面`

### Task 4: 通しの試験（`test/e2e.mjs`）

**Files:** Create `test/e2e.mjs`, `test/serve.mjs`（`node:http` の静的配信、5180）

- [ ] **Step 1:** エミュレーター＋puppeteer-core の Chrome 2 人（別の利用者データ）で、次を 1 つずつ `assert`：
  違う合言葉で入れない／正しい合言葉で入る／A が書く→B に出る／同時の「やりたい！」が 2 人とも残る／A の書きかけのひとことが B の書き込みで消えない／写真つきの券が B に出る／編集／やった！→戻す／B が見ている間に A が消す→抜け殻、並べ直すと消える／取り消しで戻る／保存の連打で 1 枚／通信を切って書く→「送信待ち」で、新しい順の先頭にある→戻すと 1 枚だけ届く／名前 `<b>"😀` で壊れない／コピーした文が設計書の形（`navigator.clipboard.writeText` を差し替えて読む）
- [ ] **Step 2:** 1280×860・390×844 で、書く窓・パンフレット・操作列の `getBoundingClientRect()` が操作の前後で同じ
- [ ] **Step 3:** `npm test` が lib・rules・e2e を続けて走らせて全部通る → コミット `test: 通しの試験`

### Task 5: 公開と手順書（親セッションが行う）

**Files:** Create `README.md`, `.gitignore`, `.nojekyll`
- [ ] 公開リポジトリ `xTOYOx/yaritai-memo`、Pages は `main` の直下。作者向けの Firebase の手順（作成・Firestore 有効化・設定の貼り付け・ルールの貼り付け・番号で `rooms` を作る）
- [ ] 公開した URL で、違う合言葉では読めないことを実物で確かめる（作者の設定のあと）
