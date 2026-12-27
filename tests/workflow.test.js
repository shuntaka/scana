import test from 'node:test';
import assert from 'node:assert/strict';
import { Workflow } from '../js/workflow.js';
const page = id => ({ id, original: id + 'o', corrected: id + 'c', thumb: id + 't' });
const ids = f => f.pages.map(p => p.id).join('');
const add = (f, id) => { f.setDraft(page(id)); return f.confirmDraft(); };
const abc = () => { const f = new Workflow(); 'abc'.split('').forEach(i => add(f, i)); return f; };

test('確定した順に末尾へ入る', () => assert.equal(ids(abc()), 'abc'));
test('途中へ続けて入れると、入れた順に並ぶ', () => {
  const f = abc(); f.insertAt(1); add(f, 'x'); add(f, 'y');
  assert.equal(ids(f), 'axybc');
  f.insertAt(0); add(f, 'z'); assert.equal(ids(f), 'zaxybc');
});
test('撮り直しは同じ位置で差し替わり、確定までは元が残る', () => {
  const f = abc(); f.view('b'); f.beginRetake('b'); f.setDraft(page('n'));
  assert.equal(f.pages[1].original, 'bo');
  f.confirmDraft();
  assert.equal(f.pages[1].original, 'no'); assert.equal(f.pages.length, 3);
  add(f, 'd'); assert.equal(f.pages.at(-1).id, 'd');
});
test('撮り直し後も、選んであった挿入位置に戻る', () => {
  const f = abc(); f.insertAt(1); f.beginRetake('b'); add(f, 'n'); add(f, 'x');
  assert.deepEqual(f.pages.map(p => p.original), ['ao', 'xo', 'no', 'co']);
});
test('削除しても挿入位置がずれない', () => {
  const f = abc(); f.insertAt(1); f.delete('b'); add(f, 'x'); assert.equal(ids(f), 'axc');
  const g = abc(); g.insertAt(2); g.delete('a'); add(g, 'x'); assert.equal(ids(g), 'bxc');
  const h = abc(); h.insertAt(2); h.delete('c'); add(h, 'x'); assert.equal(ids(h), 'abx');
});
test('撮り直し中のページを消したら、写真は挿入になる', () => {
  const f = abc(); f.beginRetake('b'); f.setDraft(page('n')); f.delete('b'); f.confirmDraft();
  assert.equal(ids(f), 'acn');
});
test('確認中でも別の書類を見て消せる。写真は残る', () => {
  const f = abc(); f.setDraft(page('n')); f.view('a'); assert.equal(f.stage, 'page');
  f.delete('a'); assert.equal(f.stage, 'review'); f.confirmDraft(); assert.equal(ids(f), 'bcn');
});
test('確認中は別のページの撮り直しを始めない', () => {
  const f = abc(); f.setDraft(page('n')); assert.equal(f.beginRetake('a'), false);
});
test('並べ替え', () => {
  const f = abc(); f.move('a', 1); assert.equal(ids(f), 'bac'); f.move('b', -1); assert.equal(ids(f), 'bac');
});
test('保存して読み直しても同じ', () => {
  const f = abc(); f.insertAt(1); f.setDraft(page('n'));
  const g = new Workflow(JSON.parse(JSON.stringify(f)));
  g.confirmDraft(); assert.equal(ids(g), 'anbc'); assert.equal(g.files().size, 12);
});
