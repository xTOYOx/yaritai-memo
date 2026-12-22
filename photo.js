// 写真を端末の中で縮める。撮影場所などの情報も残らない
import { scrimK } from './lib.js';

const canvas = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });

export async function shrink(file) {
  const src = await createImageBitmap(file, { imageOrientation: 'from-image' });
  let side = 1000, q = 0.82, a, blob;
  try {
    for (;;) {
      const z = Math.min(1, side / Math.max(src.width, src.height));
      a = canvas(Math.max(1, Math.round(src.width * z)), Math.max(1, Math.round(src.height * z)));
      const g = a.getContext('2d');
      g.fillStyle = '#fff'; // 透明な所が JPEG で黒くならないように
      g.fillRect(0, 0, a.width, a.height);
      g.drawImage(src, 0, 0, a.width, a.height);
      blob = await new Promise(r => a.toBlob(r, 'image/jpeg', q));
      if (!blob) throw new Error('toBlob');
      if (blob.size <= 180e3) break;
      if (q > 0.5) q -= 0.1; else side *= 0.8;
    }
  } finally {
    src.close();
  }
  const u = canvas(24, 24).getContext('2d');
  u.drawImage(a, 0, 0, 24, 24);
  return {
    bytes: new Uint8Array(await blob.arrayBuffer()),
    url: URL.createObjectURL(blob),
    k: scrimK(u.getImageData(0, 0, 24, 24).data),
  };
}
