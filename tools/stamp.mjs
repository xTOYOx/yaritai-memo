// 公開の前に `node tools/stamp.mjs`。部品の中身から作った印を index.html に書く。
// GitHub Pages は 10 分間、前に読んだ部品を使い回させる。印が変われば、別の物として必ず読み直される
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const root = new URL('../', import.meta.url);
const files = ['app.js', 'book.js', 'config.js', 'lib.js', 'photo.js', 'store.js', 'style.css', 'tear.js', 'ui.js', 'write.js'];
export function stamped() {
  const hash = createHash('sha256');
  for (const f of files) hash.update(readFileSync(new URL(f, root), 'utf8').replaceAll('\r\n', '\n'));
  return readFileSync(new URL('index.html', root), 'utf8').replaceAll(/\?v=\w+/g, `?v=${hash.digest('hex').slice(0, 10)}`);
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) writeFileSync(new URL('index.html', root), stamped());
