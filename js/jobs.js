// 重い画像処理。ふだんは worker.js の中で動き、使えない環境では画面側で直接動く。
import { detectDocument, signature } from './detect.js';
import { enhance } from './enhance.js';
import { fillWithPaper, fillWithWhite, findFingers } from './fingers.js';
import { bendFrom, columnsFor } from './flatten.js';
import { DEFAULT_QUAD, outputSize, turnQuad, warp, withMargin } from './geometry.js';
import { INPUT, MARGIN, load, unwarpGrid } from './unwarp.js';

const MAX_SIDE = 4096, MAX_PIXELS = 12.6e6; // iPhone の canvas 上限 (約 1670 万画素) より小さく保つ

function canvasFrom(source, width, height, turns = 0) {
  const side = turns % 2;
  const c = new OffscreenCanvas(side ? height : width, side ? width : height);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate(turns * Math.PI / 2);
  ctx.drawImage(source, -width / 2, -height / 2, width, height);
  return c;
}
const jpeg = (canvas, quality) => canvas.convertToBlob({ type: 'image/jpeg', quality });
const pixels = c => c.getContext('2d').getImageData(0, 0, c.width, c.height);

async function decode(blob) {
  const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height), Math.sqrt(MAX_PIXELS / (bmp.width * bmp.height)));
  const c = canvasFrom(bmp, Math.round(bmp.width * k), Math.round(bmp.height * k));
  bmp.close();
  return c;
}

function detectIn(source, width, height, side) {
  const k = Math.min(1, side / Math.max(width, height));
  const { data, width: w, height: h } = pixels(canvasFrom(source, Math.round(width * k), Math.round(height * k)));
  const found = detectDocument(data, w, h);
  return found && { ...found, sign: signature(data, w, h, found.quad) };
}

/** AI に見せて、turns の向きで見た書類の反りを調べる。平らなら { flat: true }、調べられなければ null。options は bendFrom へ渡す。 */
async function findBend(data, width, height, corners, turns, options) {
  const px = turnQuad(corners, turns);
  // 2 倍の大きさで切り出してから縮め、細かい文字のちらつきを抑える
  const w = INPUT.width * 2, h = INPUT.height * 2;
  try {
    const view = warp(data, width, height, px, w, h, withMargin(MARGIN, w));
    const bend = bendFrom(await unwarpGrid(view, w, h), px, width, height, MARGIN, options);
    return bend ? { ...bend, turns } : { flat: true };
  } catch (e) { console.warn(e); return null; }
}

/** bend: 前に調べた反り。四隅が変わっていなければ使い回す。 */
async function render(source, { quad, turns = 0, mode, wipe = true, flatten = true, bend = null, force = false, fixed = false }) {
  const { data, width, height } = pixels(source);
  const corners = quad.map(p => ({ x: p.x * width, y: p.y * height }));
  if (flatten) bend ??= await findBend(data, width, height, corners, turns, { force, fixed });
  // 反りを見つけた向きのまま平らにし、残りの回転は最後に行う
  const bent = flatten && bend && !bend.flat, facing = bent ? bend.turns : turns, px = bent && bend.corners
    ? bend.corners.map(p => ({ x: p.x * width, y: p.y * height })) // AI が見つけ直した紙の四隅
    : turnQuad(corners, facing);
  const size = outputSize(px, width, height);
  let columns;
  if (bent) {
    size.width = Math.max(1, Math.round(size.width * bend.stretch));
    columns = columnsFor(bend, size.width);
  }
  const flat = new OffscreenCanvas(size.width, size.height);
  const page = warp(data, width, height, px, size.width, size.height, columns);
  const fingers = findFingers(page, size.width, size.height);
  if (fingers && wipe) fillWithPaper(page, size.width, size.height, fingers);
  enhance(page, size.width, size.height, mode);
  if (fingers && wipe && mode !== 'photo') fillWithWhite(page, size.width, size.height, fingers);
  flat.getContext('2d').putImageData(new ImageData(page, size.width, size.height), 0, 0);
  const spin = (turns - facing + 4) % 4, upright = spin ? canvasFrom(flat, size.width, size.height, spin) : flat;
  const k = Math.min(1, 320 / Math.max(upright.width, upright.height));
  const small = canvasFrom(upright, Math.max(1, Math.round(upright.width * k)), Math.max(1, Math.round(upright.height * k)));
  return { corrected: await jpeg(upright, .86), thumb: await jpeg(small, .8), fingers: fingers?.count ?? 0, bend };
}

export const jobs = {
  /** 反りを直す AI を先に読み込んでおく。 */
  async prepare() { await load(); },
  live({ bitmap }) {
    try { return detectIn(bitmap, bitmap.width, bitmap.height, 320); } finally { bitmap.close(); }
  },
  /** hint: 画面内カメラで直前まで見えていた四隅。写真で見つからなければこれを使う。 */
  async ingest({ blob, hint, mode }) {
    const source = await decode(blob);
    const found = detectIn(source, source.width, source.height, 480);
    const quad = found?.quad ?? hint ?? DEFAULT_QUAD;
    // 保存し直すことで、写真に含まれる位置情報なども取り除かれる
    const original = await jpeg(source, .92);
    return { original, quad, turns: 0, detected: !!(found || hint), ...await render(source, { quad, mode }) };
  },
  async rerender({ blob, ...look }) { return render(await decode(blob), look); },
};
