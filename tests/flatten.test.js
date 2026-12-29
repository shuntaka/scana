import test from 'node:test';
import assert from 'node:assert/strict';
import { bendFrom, columnsFor } from '../js/flatten.js';
import { turnQuad, unitToQuad, warp } from '../js/geometry.js';

const W = 3024, H = 4032, F = .63 * Math.hypot(W, H), ASPECT = .707, MARGIN = .08, COLS = 31, ROWS = 45;

/** 高さ height(x) に反った紙 (高さ 1) を、上から少し傾けて撮る。 */
function shoot(height) {
  const tilt = .15, cam = { x: .35, y: .5 + 1.7 * Math.sin(tilt), z: 1.7 * Math.cos(tilt) };
  const project = (x, y) => {
    const X = x - cam.x, Y = y - cam.y, Z = height(x) - cam.z;
    const v = Y * Math.cos(tilt) - Z * Math.sin(tilt), depth = -Z * Math.cos(tilt) - Y * Math.sin(tilt);
    return { x: W / 2 + F * X / depth, y: H / 2 + F * v / depth };
  };
  // 紙に沿った長さ → x
  const xs = [0], run = [0];
  while (run.at(-1) < ASPECT) {
    const x = xs.at(-1), n = x + .0005;
    xs.push(n); run.push(run.at(-1) + Math.hypot(.0005, height(n) - height(x)));
  }
  const place = (s, t) => project(xs[Math.max(0, run.findIndex(r => r >= s * ASPECT * .9999))], t);
  return { place, px: [place(0, 0), place(1, 0), place(1, 1), place(0, 1)] };
}
/** 写真の点を、四隅を単位正方形とみた位置に戻す。 */
function back(px, p) {
  const [a, b, c, d, e, f, g, h] = unitToQuad(px);
  const A = a - g * p.x, B = b - h * p.x, C = p.x - c, D = d - g * p.y, E = e - h * p.y, G = p.y - f, det = A * E - B * D;
  return [(C * E - B * G) / det, (A * G - C * D) / det];
}
/** wobble: AI の答えに混ざる波打ち。 */
function gridOf({ place, px }, wobble = 0) {
  const x = [], y = [];
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
    const [u, v] = back(px, place(c / (COLS - 1), r / (ROWS - 1)));
    x.push((u + MARGIN) / (1 + 2 * MARGIN));
    y.push((v + wobble * Math.sin(c * 1.9 + r * .7) + MARGIN) / (1 + 2 * MARGIN));
  }
  return { cols: COLS, rows: ROWS, x, y };
}
const bend = (sheet, wobble) => bendFrom(gridOf(sheet, wobble), sheet.px, W, H, MARGIN);

for (const [name, height] of [
  ['綴じ目に向かって落ちる本のページ', x => .14 * (1 - Math.exp(-x / .1)) * (1 - .7 * x)],
  ['中央がふくらんだ紙', x => .1 * Math.sin(Math.PI * x / ASPECT)],
  ['中央がへこんだ紙', x => -.08 * Math.sin(Math.PI * x / ASPECT)],
]) test(`${name}を平らにする`, () => {
  const sheet = shoot(height), found = bend(sheet, .003);
  assert.ok(found);
  const { u, v, dv } = columnsFor(found, 200);
  for (const t of [.1, .5, .9]) for (let c = 2; c <= 28; c++) {
    // 紙の上の点 (s, t) が、補正後にも同じ割合の所へ来るか
    const s = c / 30, [U, V] = back(sheet.px, sheet.place(s, t));
    const x = u.findIndex(a => a >= U), got = [(x + .5) / 200, (V - v[x]) / dv[x]];
    assert.ok(Math.abs(got[0] - s) < .03, `横 ${s}: ${got[0]}`);
    const mid = back(sheet.px, sheet.place(.5, t)), m = u.findIndex(a => a >= mid[0]);
    assert.ok(Math.abs(got[1] - (mid[1] - v[m]) / dv[m]) < .006, `縦 ${s},${t}: ${got[1]}`);
  }
});
test('四隅が紙より外側にずれていても、紙を見つけ直して平らにする', () => {
  const sheet = shoot(x => .14 * (1 - Math.exp(-x / .1)) * (1 - .7 * x)), [a, b, c, d] = sheet.px;
  // 上の辺だけ、奥にある別のページの端を拾った
  const px = [{ x: a.x + 120, y: a.y - 800 }, { x: b.x + 180, y: b.y - 400 }, c, d];
  const found = bendFrom(gridOf({ place: sheet.place, px }), px, W, H, MARGIN);
  assert.ok(found?.corners);
  assert.ok(!bendFrom(gridOf({ place: sheet.place, px }), px, W, H, MARGIN, { force: true, fixed: true })?.corners);
  found.corners.forEach((p, i) => assert.ok(Math.hypot(p.x * W - sheet.px[i].x, p.y * H - sheet.px[i].y) < 200, `${i}`));
});
test('頼まれたときは、わずかな反りも直す', () => {
  const sheet = shoot(x => .008 * Math.sin(Math.PI * x / ASPECT)), grid = gridOf(sheet);
  assert.equal(bendFrom(grid, sheet.px, W, H, MARGIN), null);
  assert.ok(bendFrom(grid, sheet.px, W, H, MARGIN, { force: true }));
});
test('平らな紙は、AI の答えが少し波打っていても変えない', () => {
  assert.equal(bend(shoot(() => 0), .003), null);
});
test('本の反りでは説明できない答えは使わない', () => {
  assert.equal(bend(shoot(() => 0), .05), null);
});
test('向きを変えた四隅から、その向きの画像を切り出す', () => {
  // 2×2 の画像 [1 2 / 3 4] を時計回りに 1 回まわすと [3 1 / 4 2]
  const src = Uint8ClampedArray.from([10, 20, 30, 40].flatMap(v => [v, v, v, 255])), quad = [[0, 0], [2, 0], [2, 2], [0, 2]].map(([x, y]) => ({ x, y }));
  const out = warp(src, 2, 2, turnQuad(quad, 1), 2, 2);
  assert.deepEqual([0, 4, 8, 12].map(i => Math.round(out[i] / 10)), [3, 1, 4, 2]);
});
