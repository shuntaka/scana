import test from 'node:test';
import assert from 'node:assert/strict';
import { fillWithPaper, findFingers } from '../js/fingers.js';
const W = 700, H = 1000, PAPER = [205, 192, 170];
const paint = f => { const p = new Uint8ClampedArray(W * H * 4); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) p.set([...(f(x, y) ?? PAPER), 255], (y * W + x) * 4); return p; };
const skin = t => [184, 132, 94].map(v => v * (1.05 - .5 * Math.abs(t) ** 3));
const finger = (x, y) => x > W - 110 && Math.abs(y - 600) < 40 ? skin((y - 600) / 40) : null;
test('端から入った指を見つけ、紙の色で埋める', () => {
  const p = paint(finger), f = findFingers(p, W, H); assert.equal(f?.count, 1);
  fillWithPaper(p, W, H, f);
  for (const [x, y] of [[W - 5, 600], [W - 100, 600], [W - 50, 565]]) PAPER.forEach((v, k) => assert.ok(Math.abs(p[(y * W + x) * 4 + k] - v) < 6));
});
test('端に触れていない肌色は残す', () => assert.equal(findFingers(paint((x, y) => x < W - 200 ? finger(x + 200, y) : null), W, H)?.count, undefined));
test('平らに塗られた印刷、帯、黄色い見出しは残す', () => {
  assert.equal(findFingers(paint((x, y) => x > W - 80 && Math.abs(y - 600) < 50 ? [195, 155, 120] : null), W, H)?.count, undefined);
  assert.equal(findFingers(paint((x, y) => y > H - 70 ? skin((x % 80 - 40) / 40) : null), W, H)?.count, undefined);
  assert.equal(findFingers(paint((x, y) => x > W - 60 && y < 200 ? [200, 150, 30] : null), W, H)?.count, undefined);
});
test('何もない紙では何もしない', () => assert.equal(findFingers(paint(() => null), W, H)?.count, undefined));
