import test from 'node:test';
import assert from 'node:assert/strict';
import { enhance } from '../js/enhance.js';
const W = 400, H = 560;
const paint = f => { const p = new Uint8ClampedArray(W * H * 4); for (let i = 0; i < W * H; i++) p.set([...f(i % W, i / W | 0), 255], i * 4); return p; };
const at = (p, x, y) => [...p.slice((y * W + x) * 4, (y * W + x) * 4 + 3)];
test('影のある紙は白くなり、文字は黒いまま残る', () => {
  const out = enhance(paint((x, y) => { const k = 1 - .55 * x / W; return (x % 20 < 3 && y % 14 < 6 ? [30, 30, 32] : [240, 236, 228]).map(v => v * k); }), W, H, 'clean');
  for (const x of [15, 215, 375]) assert.ok(Math.min(...at(out, x, 290)) > 238, String(at(out, x, 290)));
  assert.ok(Math.max(...at(out, 361, 282)) < 90, String(at(out, 361, 282)));
});
test('色のついた写真は白く飛ばない', () => {
  const out = enhance(paint((x, y) => x > 80 && x < 320 && y > 80 && y < 300 ? [60, 90, 140] : [240, 236, 228]), W, H, 'clean');
  const [r, , b] = at(out, 200, 190); assert.ok(r < 90 && b < 190 && b > r + 50, String(at(out, 200, 190)));
});
test('「撮ったまま」は変えない', () => { const p = paint(() => [100, 120, 90]); assert.deepEqual(at(enhance(p, W, H, 'photo'), 9, 9), [100, 120, 90]); });
/** 白い紙に、ぼけて薄くなった細い縦線を 12px おきに引く。 */
const lines = (ink, paper = [240, 236, 228]) => paint((x, y) => {
  const t = y % 20 < 14 ? [.15, .55, .15][(x % 12) - 4] ?? 0 : 0;
  return paper.map((p, c) => p + (ink[c] - p) * t);
});
test('ぼけて灰色になった細い文字は、黒くなり、隣とはくっつかない', () => {
  const out = enhance(lines([25, 25, 28]), W, H, 'clean');
  assert.ok(Math.max(...at(out, 197, 206)) < 70, String(at(out, 197, 206)));
  assert.ok(Math.min(...at(out, 203, 206)) > 238, String(at(out, 203, 206)));
});
test('細い色つき文字は、黒くならず色が残る', () => {
  const [r, , b] = at(enhance(lines([200, 30, 30]), W, H, 'clean'), 197, 206);
  assert.ok(r > 190 && r > b + 60, `${r} ${b}`);
});
test('紙のざらつきは文字とみなさない', () => {
  const out = enhance(paint((x, y) => { const n = (x * 7919 + y * 104729) % 17 - 8; return [225 + n, 222 + n, 215 + n]; }), W, H, 'clean');
  let low = 255; for (let i = 0; i < out.length; i += 4) low = Math.min(low, out[i]);
  assert.ok(low > 200, String(low));
});
test('黒い塗りの見出しは、影と間違えて白くしない', () => {
  // 照明の照り返しで、中央が少し明るい黒い帯
  const out = enhance(paint((x, y) => x > 40 && x < 300 && y > 60 && y < 200 ? Array(3).fill(70 + 25 * Math.exp(-(((x - 170) / 60) ** 2))) : [240, 236, 228]), W, H, 'clean');
  assert.ok(Math.max(...at(out, 170, 130)) < 120, String(at(out, 170, 130)));
});
test('裏のページが透けた薄い文字は濃くせず、同じページのかすれた文字は濃くする', () => {
  const out = enhance(paint((x, y) => {
    // 上から順に、濃い文字・かすれた文字・裏写り
    const depth = y < 190 ? .8 : y < 370 ? .5 : .24, t = y % 20 < 14 && x % 24 >= 4 && x % 24 < 7 ? depth : 0;
    return [240, 236, 228].map(p => p * (1 - t));
  }), W, H, 'clean');
  const [strong, faded, ghost] = [106, 286, 466].map(y => at(out, 197, y)[1]);
  assert.ok(strong < 20 && faded < 60, `${strong} ${faded}`);
  assert.ok(ghost > 225, String(ghost));
});
