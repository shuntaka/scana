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
  // 影は少しずつ暗くなるが、黒い塗りは境目で急に暗くなる。明るい紙から少しずつの変化でたどれない暗い升目は、塗りとみなす。
  const paper = all.map(a => Math.max(40, quantile(a, .8))), known = new Uint8Array(cols * rows);
  const light = new Float32Array(cols * rows), reach = [];
  for (let i = 0; i < known.length; i++) {
    const k = [0, 1, 2].map(ch => map[i * 3 + ch] / paper[ch]), top = Math.max(...k);
    light[i] = top > .22 && (top - Math.min(...k)) / top < .2 ? top : 0;
    if (light[i] > .5) { known[i] = 1; reach.push(i); }
  }
  for (let i; (i = reach.pop()) !== undefined;) {
    const c = i % cols;
    for (const j of [c ? i - 1 : -1, c < cols - 1 ? i + 1 : -1, i - cols, i + cols]) {
      if (light[j] > light[i] * .7 && !known[j]) { known[j] = 1; reach.push(j); }
    }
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

const smooth = (lo, hi, v) => { const t = clamp((v - lo) / (hi - lo), 0, 1); return t * t * (3 - 2 * t); };

/** 縦横それぞれ、前後 r 個の範囲の最大 (sign=1) か最小 (sign=-1)。 */
function spread(src, cols, rows, r, sign) {
  const pass = (from, len, lines, step, jump) => {
    const out = new Float32Array(from.length), queue = new Int32Array(len);
    for (let l = 0; l < lines; l++) {
      const o = l * jump;
      let head = 0, tail = 0;
      for (let i = 0; i < len + r; i++) {
        if (i < len) {
          const v = from[o + i * step] * sign;
          while (tail > head && from[o + queue[tail - 1] * step] * sign <= v) tail--;
          queue[tail++] = i;
        }
        if (i >= r) {
          while (queue[head] < i - 2 * r) head++;
          out[o + (i - r) * step] = from[o + queue[head] * step];
        }
      }
    }
    return out;
  };
  return pass(pass(src, cols, rows, 1, cols), rows, cols, cols, 1);
}

/** ぼけて隣とくっついた細かい線を、明るさの差を広げて分ける。色味は変えない。 */
function sharpen(px, w, h, amount) {
  const r = Math.max(1, Math.round(Math.max(w, h) / 1300)), n = (2 * r + 1) ** 2;
  const luma = (x, y) => { const i = (y * w + x) * 4; return px[i] * .3 + px[i + 1] * .59 + px[i + 2] * .11; };
  // 縦に r 行分だけ、書き換える前の明るさを持っておく
  const size = 2 * r + 1, rows = Array.from({ length: size }, () => new Float32Array(w)), sum = new Float32Array(w);
  const read = y => { const row = rows[y % size]; for (let x = 0; x < w; x++) row[x] = luma(x, y); return row; };
  const has = y => y >= 0 && y < h;
  for (let y = 0; y < r && y < h; y++) read(y);
  for (let y = 0; y < h; y++) {
    if (has(y + r)) read(y + r);
    sum.fill(0);
    for (let k = -r; k <= r; k++) { const row = rows[clamp(y + k, 0, h - 1) % size]; for (let x = 0; x < w; x++) sum[x] += row[x]; }
    const here = rows[y % size];
    let s = 0;
    for (let k = -r; k <= r; k++) s += sum[clamp(k, 0, w - 1)];
    for (let x = 0, i = y * w * 4; x < w; x++, i += 4) {
      const d = here[x] - s / n;
      if (d > 6 || d < -6) { const v = (d > 0 ? d - 6 : d + 6) * amount; px[i] += v; px[i + 1] += v; px[i + 2] += v; }
      s += sum[Math.min(w - 1, x + r + 1)] - sum[Math.max(0, x - r)];
    }
  }
}

// 線の濃さ (0〜1) の扱い: 近くでいちばん濃い線を GOAL まで引き上げ、FULL 以上は真っ黒にする
const FULL = .72, GOAL = .8;
// 裏写りは、そのページの本物の文字の半分ほどの濃さしかない。文字とみなさなかった線は、この割合まで薄くする
const GHOST = .35;

/**
 * 細い線 (文字や罫線) だけを濃くする。
 * 小さな文字はぼけて紙の色と混ざり、線が灰色になったり途切れたりして見える。そこで、線を埋めた「地」を
 * 色ごとに見積もり、地との差を、その近くでいちばん濃い線が十分な濃さになるまで広げる。
 * 裏のページの文字が透けた薄い線は、濃くせず逆に薄くする。
 * 広い塗りは地に含まれるので変わらない。色つきの文字は、濃くすると濁るのでほとんど変えない。
 */
function inkStrokes(px, w, h) {
  const long = Math.max(w, h), b = Math.max(1, Math.round(long / 1000));
  const cols = Math.ceil(w / b), rows = Math.ceil(h / b), N = cols * rows;
  const ground = [0, 1, 2].map(() => new Float32Array(N)), low = [0, 1, 2].map(() => new Float32Array(N).fill(255));
  for (let y = 0; y < h; y++) for (let x = 0, i = y * w * 4, row = (y / b | 0) * cols; x < w; x++, i += 4) {
    const k = row + (x / b | 0);
    for (let c = 0; c < 3; c++) {
      const v = px[i + c];
      if (v > ground[c][k]) ground[c][k] = v;
      if (v < low[c][k]) low[c][k] = v;
    }
  }
  const wide = Math.max(2, Math.round(long * .005 / b));     // これの 2 倍より細いものを線とみなす
  for (let c = 0; c < 3; c++) ground[c] = spread(spread(ground[c], cols, rows, wide, 1), cols, rows, wide, -1);
  // 近くでいちばん濃い線の濃さ (0〜1) を色ごとに
  const near = Math.max(1, Math.round(long * .006 / b));
  const depth = low.map((v, c) => spread(v.map((p, k) => (ground[c][k] - p) / 255), cols, rows, near, 1));
  // そのページの文字の濃さ: 線がある場所のうち、濃いほうから 1 割の所
  const peaks = [];
  for (let k = 0; k < N; k += 7) {
    const own = (ground[1][k] - low[1][k]) / 255;
    if (own > .12 && own > depth[1][k] * .8) peaks.push(own);
  }
  const strong = peaks.sort((a, b) => b - a)[peaks.length / 10 | 0] ?? 0, line = clamp(strong / 2, .16, .36);
  const gain = new Float32Array(N), keep = new Float32Array(N).fill(1); // keep: 濃くしない線を残す割合
  for (let k = 0; k < N; k++) {
    const base = [ground[0][k], ground[1][k], ground[2][k]];
    // 紙のざらつきや裏写りのような薄いもの、色つきの文字、写真の中は強めない
    const d = [depth[0][k], depth[1][k], depth[2][k]], top = Math.max(...d);
    const plain = smooth(.65, .85, Math.min(...d) / top) * smooth(110, 180, Math.max(...base)) * smooth(90, 160, Math.min(...base));
    const sure = plain * smooth(line * .8, line * 1.25, top);
    keep[k] = 1 - (1 - GHOST) * plain * (1 - smooth(line * .6, line, top));
    gain[k] = sure && sure * clamp(GOAL / top, 1, 2.5);
  }
  const g = new Float32Array(5), maps = [...ground, gain, keep];
  for (let y = 0; y < h; y++) {
    const gy = clamp((y + .5) / b - .5, 0, rows - 1), r0 = gy | 0, fy = gy - r0, a = r0 * cols, d = Math.min(rows - 1, r0 + 1) * cols;
    for (let x = 0, i = y * w * 4; x < w; x++, i += 4) {
      const k = (x / b | 0);
      if (!gain[a + k] && !gain[d + k] && keep[a + k] === 1 && keep[d + k] === 1) continue;
      const gx = clamp((x + .5) / b - .5, 0, cols - 1), c0 = gx | 0, fx = gx - c0, c1 = Math.min(cols - 1, c0 + 1);
      for (let m = 0; m < 5; m++) {
        const v = maps[m];
        g[m] = (v[a + c0] * (1 - fx) + v[a + c1] * fx) * (1 - fy) + (v[d + c0] * (1 - fx) + v[d + c1] * fx) * fy;
      }
      const s = Math.max(g[0] - px[i], g[1] - px[i + 1], g[2] - px[i + 2]) / 255;
      if (!(s > .01)) continue;
      const sure = Math.min(1, g[3]);
      const boost = Math.max(1, g[3]);
      // 濃い文字のすぐ隣にある薄い線は裏写り。文字そのものが薄い所では、線を細らせないよう残す
      const strict = smooth(1.4, 1.1, boost);
      const t = smooth(.02 + .15 * strict, FULL, s * boost), least = .9 + (GHOST - .9) * strict;
      const f = g[4] + (Math.max(t / s, least) - g[4]) * sure;
      for (let c = 0; c < 3; c++) px[i + c] = g[c] - (g[c] - px[i + c]) * f;
    }
  }
}

/** RGBA をその場で書き換える。 */
export function enhance(px, w, h, mode) {
  if (mode === 'photo') return px;
  const { map, cols, rows, cell } = paperMap(px, w, h);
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
          px[i] = px[i] * 255 / bg; // 255 を超えた分は配列が切り詰める
        }
      }
    }
  }
  sharpen(px, w, h, .6);
  inkStrokes(px, w, h);
  const tone = mode === 'mono' ? curve(.3, .88) : curve(.06, .94);
  for (let i = 0; i < px.length; i += 4) { px[i] = tone[px[i]]; px[i + 1] = tone[px[i + 1]]; px[i + 2] = tone[px[i + 2]]; }
  if (mode === 'mono') {
    for (let i = 0; i < px.length; i += 4) px[i] = px[i + 1] = px[i + 2] = px[i] * .3 + px[i + 1] * .59 + px[i + 2] * .11;
  }
  return px;
}
