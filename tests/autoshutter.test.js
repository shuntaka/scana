import test from 'node:test';
import assert from 'node:assert/strict';
import { AutoShutter } from '../js/autoshutter.js';
const box = (d = 0, s = .8) => [[.1, .1], [.1 + s, .1], [.1 + s, .1 + s], [.1, .1 + s]].map(([x, y]) => ({ x: x + d, y: y + d }));
const A = [1, 0], B = [0, 1];
const feed = (a, f, from, ms, sign = A) => { for (let t = from; t < from + ms; t += 100) if (a.update(f(t), sign, t).fire) return t - from; return null; };
const shaky = t => box(Math.sin(t) * .018 + Math.sin(t / 900) * .02);

test('手が震えていても約1秒で撮る', () => { const t = feed(new AutoShutter(), shaky, 0, 4000); assert.ok(t !== null && t < 1600, String(t)); });
test('大きく動かしている間は撮らない', () => assert.equal(feed(new AutoShutter(), t => box((t / 100 % 2) * .17 - .08), 0, 5000), null));
test('検出がときどき抜けたり外れたりしても続ける', () => {
  const t = feed(new AutoShutter(), t => t % 500 === 200 ? null : t % 700 === 300 ? box(0, .3) : shaky(t), 0, 4000);
  assert.ok(t !== null && t < 2500, String(t));
});
test('一瞬の乱れでゲージはゼロに戻らない', () => {
  const a = new AutoShutter(); for (let t = 0; t <= 600; t += 100) a.update(box(), A, t);
  assert.ok(a.update(null, null, 700).progress > .6); assert.ok(a.update(box(.1), A, 800).progress > .5);
});
test('小さい・大きくはみ出した書類は撮らない', () => {
  assert.equal(feed(new AutoShutter(), () => box(0, .3), 0, 3000), null);
  assert.equal(feed(new AutoShutter(), () => box(-.1), 0, 3000), null);
});
test('確定後は、カメラが動いても同じ書類は撮らない', () => {
  const a = new AutoShutter(); a.reset(A);
  assert.equal(feed(a, t => box(Math.sin(t / 500) * .09), 0, 6000), null);
});
test('同じ位置で中身だけ替わったら (本をめくったら) 撮る', () => {
  const a = new AutoShutter(); a.reset(A); feed(a, shaky, 0, 1000);
  assert.ok(feed(a, shaky, 1000, 3000, B) !== null);
});
test('よく似た書類でも、いったん見えなくなれば撮る', () => {
  const a = new AutoShutter(); a.reset(A); feed(a, () => null, 0, 900);
  assert.ok(feed(a, shaky, 900, 3000) !== null);
});
