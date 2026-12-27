import test from 'node:test';
import assert from 'node:assert/strict';
import { isValidQuad, orderCorners, outputSize, trueAspect, unitToQuad, warp } from '../js/geometry.js';

/** 幅 w・高さ h の紙を傾けて撮ったときの四隅 (px)。 */
function shoot(w, h, tiltX, tiltY, spin, W = 3024, H = 4032, focal = .63) {
  const f = focal * Math.hypot(W, H), c = Math.cos, s = Math.sin;
  return [[-w, -h], [w, -h], [w, h], [-w, h]].map(([a, b]) => {
    let x = a / 2, y = b / 2, z = 0;
    [x, y] = [x * c(spin) - y * s(spin), x * s(spin) + y * c(spin)];
    [y, z] = [y * c(tiltX), y * s(tiltX)];
    [x, z] = [x * c(tiltY) + z * s(tiltY), -x * s(tiltY) + z * c(tiltY)];
    z += 400;
    return { x: W / 2 + f * x / z, y: H / 2 + f * y / z };
  });
}
test('傾けて撮っても縦横比を復元する', () => {
  for (const [w, h] of [[210, 297], [100, 148], [80, 200], [91, 55]])
    for (const tx of [-.6, 0, .5]) for (const ty of [-.4, 0, .3]) {
      const got = trueAspect(shoot(w, h, tx, ty, .15), 3024, 4032);
      assert.ok(Math.abs(got / (w / h) - 1) < .05, `${w}x${h} ${tx} ${ty}: ${got}`);
    }
});
test('焦点距離が2割違っても、傾いた A4 のずれは小さい', () => {
  for (const f of [.5, .76]) {
    const got = trueAspect(shoot(210, 297, .5, 0, 0, 3024, 4032, f), 3024, 4032);
    assert.ok(Math.abs(got * Math.SQRT2 - 1) < .1, String(got));
  }
});
test('角の並べ替えと、ねじれの検出', () => {
  const q = [{ x: 1, y: 1 }, { x: 9, y: 2 }, { x: 8, y: 9 }, { x: 2, y: 8 }];
  assert.deepEqual(orderCorners([q[2], q[0], q[3], q[1]]), q);
  assert.ok(isValidQuad(q)); assert.ok(!isValidQuad([q[0], q[2], q[1], q[3]]));
});
test('射影変換は四隅を正しく写す', () => {
  const q = [{ x: 10, y: 5 }, { x: 90, y: 20 }, { x: 80, y: 95 }, { x: 5, y: 70 }];
  const [a, b, c, d, e, f, g, h] = unitToQuad(q);
  [[0, 0], [1, 0], [1, 1], [0, 1]].forEach(([u, v], i) => {
    const z = g * u + h * v + 1;
    assert.ok(Math.abs((a * u + b * v + c) / z - q[i].x) < 1e-9 && Math.abs((d * u + e * v + f) / z - q[i].y) < 1e-9);
  });
});
test('正面の長方形は変形せずに切り出す', () => {
  const src = new Uint8ClampedArray(8 * 8 * 4).map((_, i) => (i >> 2) % 64 * 4);
  const q = [{ x: 2, y: 2 }, { x: 6, y: 2 }, { x: 6, y: 6 }, { x: 2, y: 6 }];
  const out = warp(src, 8, 8, q, 4, 4);
  assert.equal(out[0], src[(2 * 8 + 2) * 4]); assert.equal(out[60], src[(5 * 8 + 5) * 4]);
  assert.deepEqual(outputSize(q, 8, 8), { width: 4, height: 4 });
});
