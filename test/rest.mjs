// エミュレーターの REST。dev.mjs（手元で触る用）と e2e で共有する
export const BASE = 'http://127.0.0.1:8080/v1/projects/demo-yaritai/databases/(default)/documents';
const value = v => Array.isArray(v) ? { arrayValue: { values: v.map(value) } }
  : v instanceof Date ? { timestampValue: v.toISOString() }
    : typeof v === 'number' ? (Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v })
      : typeof v === 'object' ? { mapValue: { fields: fields(v) } } : { stringValue: v };
const fields = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, value(v)]));
// Bearer owner は規則を通らずに書ける（エミュレーターだけ）
export async function rest(method, path, data) {
  const send = () => fetch(`${BASE}/${path}`, {
    method, headers: { authorization: 'Bearer owner', 'content-type': 'application/json' },
    body: data && JSON.stringify({ fields: fields(data) }),
  });
  // 起動した直後のエミュレーターは、同時に来た接続を切る（ECONNRESET）ことがある。1 回だけやり直す
  const res = await send().catch(() => new Promise(r => setTimeout(r, 500)).then(send));
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}
export const put = (path, data) => rest('PATCH', path, data);
