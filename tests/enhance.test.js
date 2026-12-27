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
