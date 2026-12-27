// 書類を押さえている指を見つけて、紙の色で塗りつぶす。
// 補正後の画像を長辺 360 ほどに縮めて探すので軽い。撮影後の補正のときだけ使う。
//
// 指とみなす条件: 紙の色を基準にして肌の色味であること / 書類の端から入り込んでいること /
// 大きさがほどほどで、辺に沿った帯ではないこと / 印刷の塗りと違って濃淡があること。
import { clamp } from './geometry.js';

const SIDE = 360;

function shrink(px, w, h) {
  const cell = Math.max(1, Math.max(w, h) / SIDE), cols = Math.floor(w / cell), rows = Math.floor(h / cell);
  const out = new Float32Array(cols * rows * 3), n = Math.min(4, Math.ceil(cell));
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const o = (r * cols + c) * 3;
    for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) {
      const i = (Math.floor((r + (a + .5) / n) * cell) * w + Math.floor((c + (b + .5) / n) * cell)) * 4;
      out[o] += px[i]; out[o + 1] += px[i + 1]; out[o + 2] += px[i + 2];
    }
    for (let k = 0; k < 3; k++) out[o + k] /= n * n;
  }
  return { grid: out, cols, rows, cell };
}

/** 紙の白さを色ごとに見積もる。 */
function paperColor(grid) {
  return [0, 1, 2].map(k => {
    const v = new Float32Array(grid.length / 3);
    for (let i = 0; i < v.length; i++) v[i] = grid[i * 3 + k];
    v.sort();
    return Math.max(30, v[Math.floor(v.length * .8)]);
  });
}

/** 0: 肌ではない / 1: 肌かもしれない (爪や明るい部分) / 2: 肌 */
function skinLevel(r, g, b) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  if (max !== r || max < .12) return 0;
  const sat = (max - min) / max, hue = 60 * (g - b) / (max - min || 1);
  if (hue < -14 || hue > 37 || sat > .74) return 0;
  return sat > .19 && max < 1.12 ? 2 : sat > .11 ? 1 : 0;
}

function spread(mask, cols, rows, times) {
  for (let n = 0; n < times; n++) {
    const p = mask.slice();
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      if (!p[i] && ((c && p[i - 1]) || (c < cols - 1 && p[i + 1]) || (r && p[i - cols]) || (r < rows - 1 && p[i + cols]))) mask[i] = 1;
    }
  }
}

/** 指の範囲 (縮めた格子の上のマスク) を返す。無ければ null。 */
export function findFingers(px, w, h) {
  const { grid, cols, rows, cell } = shrink(px, w, h), paper = paperColor(grid), N = cols * rows;
  const level = new Uint8Array(N), value = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const r = grid[i * 3] / paper[0], g = grid[i * 3 + 1] / paper[1], b = grid[i * 3 + 2] / paper[2];
    level[i] = skinLevel(r, g, b);
    value[i] = Math.max(r, g, b);
  }
  const seen = new Uint8Array(N), mask = new Uint8Array(N);
  let count = 0;
  for (let s = 0; s < N; s++) {
    if (seen[s] || level[s] !== 2) continue;
    const blob = [s];
    seen[s] = 1;
    let sure = 0;
    const touch = [0, 0, 0, 0];
    for (let k = 0; k < blob.length; k++) {
      const i = blob[k], c = i % cols, r = (i / cols) | 0;
      if (level[i] === 2) sure++;
      if (r < 2) touch[0]++; if (c >= cols - 2) touch[1]++; if (r >= rows - 2) touch[2]++; if (c < 2) touch[3]++;
      for (const j of [c ? i - 1 : -1, c < cols - 1 ? i + 1 : -1, i - cols, i + cols]) {
        if (j >= 0 && j < N && !seen[j] && level[j]) { seen[j] = 1; blob.push(j); }
      }
    }
    const contact = touch.map((t, k) => t / 2 / (k % 2 ? rows : cols));
    if (Math.max(...touch) < 8 || Math.max(...contact) > .45) continue;
    if (blob.length < N * .0012 || blob.length > N * .16 || sure < blob.length * .45) continue;
    const tones = blob.map(i => value[i]).sort((a, b) => a - b);
    if (tones[Math.floor(tones.length * .9)] - tones[Math.floor(tones.length * .1)] < .1) continue;
    for (const i of blob) mask[i] = 1;
    count++;
  }
  if (!count) return null;
  // 指の中の影や爪の照り返しなど、囲まれた抜けを埋める (書類の端は壁とみなす)
  spread(mask, cols, rows, 3);
  const open = new Uint8Array(N), stack = [];
  const big = [];
  for (let s = 0; s < N; s++) {
    if (mask[s] || open[s]) continue;
    stack.push(s); open[s] = 1;
    const area = [];
    while (stack.length) {
      const i = stack.pop(), c = i % cols;
      area.push(i);
      for (const j of [c ? i - 1 : -1, c < cols - 1 ? i + 1 : -1, i - cols, i + cols]) {
        if (j >= 0 && j < N && !mask[j] && !open[j]) { open[j] = 1; stack.push(j); }
      }
    }
    if (area.length < N * .004) big.push(area);
  }
  for (const area of big) for (const i of area) mask[i] = 1;
  return { mask, cols, rows, cell, grid, count };
}

/** マスクをなめらかに拡大しながら、範囲内の画素だけに work(画素の位置, 濃さ, 格子の位置) を行う。 */
function each({ mask, cols, rows, cell }, w, h, work) {
  for (let r = -1; r < rows; r++) for (let c = -1; c < cols; c++) {
    const r0 = Math.max(0, r), r1 = Math.min(rows - 1, r + 1), c0 = Math.max(0, c), c1 = Math.min(cols - 1, c + 1);
    const a = mask[r0 * cols + c0], b = mask[r0 * cols + c1], d = mask[r1 * cols + c0], e = mask[r1 * cols + c1];
    if (!(a || b || d || e)) continue;
    const yEnd = r === rows - 1 ? h : Math.min(h, Math.ceil((r + 1.5) * cell));
    const xEnd = c === cols - 1 ? w : Math.min(w, Math.ceil((c + 1.5) * cell));
    for (let y = Math.max(0, Math.ceil((r + .5) * cell)); y < yEnd; y++) {
      const fy = clamp((y + .5) / cell - r - .5, 0, 1);
      for (let x = Math.max(0, Math.ceil((c + .5) * cell)); x < xEnd; x++) {
        const fx = clamp((x + .5) / cell - c - .5, 0, 1);
        const t = clamp(((a * (1 - fx) + b * fx) * (1 - fy) + (d * (1 - fx) + e * fx) * fy) * 1.6 - .2, 0, 1);
        if (t) work((y * w + x) * 4, t, [r0 * cols + c0, r0 * cols + c1, r1 * cols + c0, r1 * cols + c1], fx, fy);
      }
    }
  }
}

/** 指の範囲を、まわりの紙の色で埋める。 */
export function fillWithPaper(px, w, h, found) {
  const { mask, cols, rows, grid } = found, N = cols * rows;
  // すぐ外側の「いちばん明るい所」を紙の色とし、内側へ広げていく (文字を引きずらないため)
  const fill = grid.slice(), known = mask.map(m => m ? 0 : 1);
  const sum = i => grid[i * 3] + grid[i * 3 + 1] + grid[i * 3 + 2];
  let front = [];
  for (let i = 0; i < N; i++) {
    if (mask[i]) continue;
    const c = i % cols, r = (i / cols) | 0;
    let edge = false;
    for (let y = Math.max(0, r - 1); y <= Math.min(rows - 1, r + 1); y++)
      for (let x = Math.max(0, c - 1); x <= Math.min(cols - 1, c + 1); x++) edge ||= !!mask[y * cols + x];
    if (!edge) continue;
    let best = i;
    for (let y = Math.max(0, r - 5); y <= Math.min(rows - 1, r + 5); y++)
      for (let x = Math.max(0, c - 5); x <= Math.min(cols - 1, c + 5); x++) {
        const j = y * cols + x;
        if (!mask[j] && sum(j) > sum(best)) best = j;
      }
    for (let k = 0; k < 3; k++) fill[i * 3 + k] = grid[best * 3 + k];
    front.push(i);
  }
  while (front.length) {
    const next = new Map();
    for (const i of front) {
      const c = i % cols;
      for (const j of [c ? i - 1 : -1, c < cols - 1 ? i + 1 : -1, i - cols, i + cols]) {
        if (j < 0 || j >= N || known[j]) continue;
        const t = next.get(j) ?? [0, 0, 0, 0];
        for (let k = 0; k < 3; k++) t[k] += fill[i * 3 + k];
        t[3]++; next.set(j, t);
      }
    }
    for (const [j, t] of next) { for (let k = 0; k < 3; k++) fill[j * 3 + k] = t[k] / t[3]; known[j] = 1; }
    front = [...next.keys()];
  }
  each(found, w, h, (o, t, [a, b, d, e], fx, fy) => {
    for (let k = 0; k < 3; k++) {
      const v = (fill[a * 3 + k] * (1 - fx) + fill[b * 3 + k] * fx) * (1 - fy) + (fill[d * 3 + k] * (1 - fx) + fill[e * 3 + k] * fx) * fy;
      px[o + k] += (v - px[o + k]) * t;
    }
  });
}

/** 仕上げのあと、同じ範囲を真っ白にする。 */
export function fillWithWhite(px, w, h, found) {
  each(found, w, h, (o, t) => { for (let k = 0; k < 3; k++) px[o + k] += (255 - px[o + k]) * t; });
}
