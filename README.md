# やりたいことメモ

友達とやりたいことを「券」の形で貯めて、見返して、Discord に貼るページ。
GitHub Pages（表示）と Firebase の Firestore（保存）で動く。ビルドは無い。

- 設計書：[docs/superpowers/specs](docs/superpowers/specs/2026-12-22-yaritai-memo-design.md)
- 見た目の基準：[docs/mock/final.html](docs/mock/final.html)

## 最初の設定（1 回だけ、10 分ほど）

Firebase の画面のボタン名は変わることがある。カッコの中は英語表示の時の名前。

1. **プロジェクトを作る**：[Firebase の管理画面](https://console.firebase.google.com/)に Google アカウントで入り、「プロジェクトを追加」（Add project）。名前は `yaritai-memo` など。Google アナリティクスは使わない。支払い方法の登録（Blaze へのアップグレード）はしない
2. **保存場所を作る**：左の「Databases & Storage」→「Firestore」→「データベースを作成」（Create database）。エディションを聞かれたら Standard、場所は `asia-northeast1`（Tokyo、あとで変えられない）、**本番環境モード**（Production mode）を選ぶ
3. **守りのルールを貼る**：Firestore の「ルール」（Rules）タブの中身を全部消し、[firestore.rules](firestore.rules) の中身を貼って「公開」（Publish）
4. **接続設定を写す**：プロジェクトの概要で Web の印（`</>`）を押し、アプリ名を入れて登録。出てきた `firebaseConfig` の `{ … }` を [config.js](config.js) の `export default` の後ろに貼る。この値は公開される前提の物なので、公開リポジトリに入れてよい
5. **合言葉を決める**：`https://xtoyox.github.io/yaritai-memo/tools/room-id.html` を開き、12 文字以上の合言葉（関係のない単語を 4 つなど）を入れて番号を出し、コピーする
6. **置き場所を作る**：Firestore の「データ」（Data）タブで「コレクションを開始」（Add collection）。コレクション ID は `rooms`、ドキュメント ID にコピーした番号。フィールドを 1 つ聞かれたら、名前 `memo`・値 `ok` でよい。保存する

友達には、ページの URL と合言葉を伝える。または、右上の自分の名前を押して「招待リンクをコピー」し、そのリンクを送る（合言葉なしで入れる。**リンクが鍵なので、仲間だけに送る**）。**合言葉と番号は、このリポジトリに書かない。**

合言葉を替えたい時は 5 と 6 をもう一度行う（前の券は引き継がれない）。前の置き場所の `rooms` の番号を消すと、前の合言葉では入れなくなる。

## 直して公開する時

公開の前に `node tools/stamp.mjs` を走らせる（部品に版の印を付ける）。忘れると、見る人の画面に最大 10 分、古い部品が残る。`npm test` が付け忘れを見つける。

## 手元で動かす

Node.js と Java 17 以上が要る。

```sh
npm install
node test/dev.mjs   # 見本の券が入った試し用のページ。止めるのは Ctrl+C
npm test            # 計算・ルール・通しの試験（通しの試験は Chrome を使う）
```

`firebase-tools` は 14 に固定してある（15 以上は新しい Java が要るため）。
