// 補正した書類の仕上げ。
//   photo … 撮ったままの色
//   clean … 影や照明のむらを消し、紙を白くする
//   mono  … clean をさらに白黒の文字向けにする
import { clamp } from './geometry.js';

export const MODES = ['clean', 'photo', 'mono'];

/** 画面を格子に分け、それぞれの場所の「紙の明るさ」を色ごとに見積もる。 */
function paperMap(px, w, h) {
  const cell = Math.max(8, Math.round(Math.max(w, h) / 80));
  const cols = Math.ceil(w / cell), rows = Math.ceil(h / cell), step = Math.max(1, Math.floor(cell / 14));
  let map = new Float32Array(cols * rows * 3);
  const hist = new Uint32Array(256), all = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
  const quantile = (hst, q) => {
    let n = 0; for (const v of hst) n += v;
    let k = n * (1 - q), i = 255;
    while (i > 0 && (k -= hst[i]) > 0) i--;
    return i;
  };
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) for (let ch = 0; ch < 3; ch++) {
    hist.fill(0);
    for (let y = r * cell; y < Math.min(h, (r + 1) * cell); y += step)
      for (let x = c * cell; x < Math.min(w, (c + 1) * cell); x += step) hist[px[(y * w + x) * 4 + ch]]++;
    const v = quantile(hist, .85);
    map[(r * cols + c) * 3 + ch] = v;
    all[ch][v]++;
  }
  // 影は紙の色のまま暗くなるだけ。色味が違う升目や極端に暗い升目は写真や塗りつぶしとみなし、
  // そこだけ周囲の紙の明るさで補う (写真の色を白く飛ばさないため)。
  const paper = all.map(a => Math.max(40, quantile(a, .8))), known = new Uint8Array(cols * rows);
  for (let i = 0; i < known.length; i++) {
    const k = [0, 1, 2].map(ch => map[i * 3 + ch] / paper[ch]), top = Math.max(...k);
    known[i] = top > .22 && (top - Math.min(...k)) / top < .2 ? 1 : 0;
  }
  // 写真の中で色が混ざり、たまたま紙の色に見えた細い部分を除く
  for (let n = 0; n < 2; n++) {
    const prev = known.slice();
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      let yes = 0, total = 0;
      for (let y = Math.max(0, r - 1); y <= Math.min(rows - 1, r + 1); y++)
        for (let x = Math.max(0, c - 1); x <= Math.min(cols - 1, c + 1); x++) { total++; yes += prev[y * cols + x]; }
      if (yes < total * .6) known[r * cols + c] = 0;
    }
  }
  if (known.reduce((n, v) => n + v, 0) < known.length * .15) {
    for (let i = 0; i < map.length; i++) map[i] = paper[i % 3];
    known.fill(1);
  }
  for (let left = true; left;) {
    left = false;
    const next = known.slice();
    for (let i = 0; i < known.length; i++) {
      if (known[i]) continue;
      const c = i % cols, near = [c > 0 && i - 1, c < cols - 1 && i + 1, i - cols, i + cols]
        .filter(j => j !== false && j >= 0 && j < known.length && known[j]);
      if (!near.length) { left = true; continue; }
      for (let ch = 0; ch < 3; ch++) map[i * 3 + ch] = near.reduce((t, j) => t + map[j * 3 + ch], 0) / near.length;
      next[i] = 1;
    }
    known.set(next);
  }
  // 文字の多い升目が暗く出るのを、周囲の明るい升目で埋めてからならす
  const pass = (src, pick) => {
    const out = new Float32Array(src.length);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) for (let ch = 0; ch < 3; ch++) {
      const near = [];
      for (let y = Math.max(0, r - 1); y <= Math.min(rows - 1, r + 1); y++)
        for (let x = Math.max(0, c - 1); x <= Math.min(cols - 1, c + 1); x++) near.push(src[(y * cols + x) * 3 + ch]);
      out[(r * cols + c) * 3 + ch] = pick(near);
    }
    return out;
  };
  const mean = a => a.reduce((s, v) => s + v, 0) / a.length;
  map = pass(map, a => a.sort((x, y) => x - y)[Math.floor(a.length * .7)]);
  map = pass(map, mean);
  return { map, cols, rows, cell };
}

// 紙の地色はちょうど白に、文字は少し濃くする
const curve = (lo, hi) => Uint8ClampedArray.from({ length: 512 }, (_, i) => {
  const t = clamp((i / 255 - lo) / (hi - lo), 0, 1);
  return 255 * (t * .55 + t * t * (3 - 2 * t) * .45);
});

/** RGBA をその場で書き換える。 */
export function enhance(px, w, h, mode) {
  if (mode === 'photo') return px;
  const { map, cols, rows, cell } = paperMap(px, w, h);
  const tone = mode === 'mono' ? curve(.3, .88) : curve(.06, .94);
  for (let y = 0; y < h; y++) {
    const gy = clamp((y + .5) / cell - .5, 0, rows - 1), r0 = Math.floor(gy), fy = gy - r0;
    const a = r0 * cols * 3, b = Math.min(rows - 1, r0 + 1) * cols * 3;
    for (let c0 = -1; c0 < cols; c0++) {
      const from = Math.max(0, Math.ceil((c0 + .5) * cell)), to = Math.min(w, Math.ceil((c0 + 1.5) * cell));
      const l = Math.max(0, c0) * 3, r = Math.min(cols - 1, c0 + 1) * 3;
      for (let ch = 0; ch < 3; ch++) {
        const left = map[a + l + ch] * (1 - fy) + map[b + l + ch] * fy;
        const right = map[a + r + ch] * (1 - fy) + map[b + r + ch] * fy;
        const slope = (right - left) / cell;
        let bg = left + (from - (c0 + .5) * cell) * slope;
        for (let i = (y * w + from) * 4 + ch, end = (y * w + to) * 4; i < end; i += 4, bg += slope) {
          px[i] = tone[Math.min(511, px[i] * 255 / bg | 0)];
        }
      }
    }
  }
  if (mode === 'mono') {
    for (let i = 0; i < px.length; i += 4) px[i] = px[i + 1] = px[i + 2] = px[i] * .3 + px[i + 1] * .59 + px[i + 2] * .11;
  }
  return px;
}
