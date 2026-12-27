// 写真の中から書類の四隅を探す。
// 輪郭の強い点 → 直線 (ハフ変換) → 4 本の組み合わせを採点、という流れ。
import { isValidQuad, orderCorners, quadArea, clamp, warp } from './geometry.js';

const THETAS = 180;
const COS = Float32Array.from({ length: THETAS }, (_, t) => Math.cos(t * Math.PI / THETAS));
const SIN = Float32Array.from({ length: THETAS }, (_, t) => Math.sin(t * Math.PI / THETAS));

function blur(src, w, h, radius) {
  const tmp = new Float32Array(src.length), out = new Float32Array(src.length), n = radius * 2 + 1;
  for (let y = 0; y < h; y++) {
    let s = 0;
    for (let k = -radius; k <= radius; k++) s += src[y * w + clamp(k, 0, w - 1)];
    for (let x = 0; x < w; x++) {
      tmp[y * w + x] = s / n;
      s += src[y * w + Math.min(w - 1, x + radius + 1)] - src[y * w + Math.max(0, x - radius)];
    }
  }
  for (let x = 0; x < w; x++) {
    let s = 0;
    for (let k = -radius; k <= radius; k++) s += tmp[clamp(k, 0, h - 1) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = s / n;
      s += tmp[Math.min(h - 1, y + radius + 1) * w + x] - tmp[Math.max(0, y - radius) * w + x];
    }
  }
  return out;
}

/** 横または縦に、幅 2r+1 の最大値 (sign=1) か最小値 (sign=-1) を取る。 */
function extreme(src, w, h, r, sign, vertical) {
  const out = new Float32Array(src.length), len = vertical ? h : w, lines = vertical ? w : h, step = vertical ? w : 1;
  const queue = new Int32Array(len);
  for (let l = 0; l < lines; l++) {
    const o = vertical ? l : l * w;
    let head = 0, tail = 0;
    for (let i = 0; i < len + r; i++) {
      if (i < len) {
        const v = src[o + i * step] * sign;
        while (tail > head && src[o + queue[tail - 1] * step] * sign <= v) tail--;
        queue[tail++] = i;
      }
      if (i >= r) {
        while (queue[head] < i - 2 * r) head++;
        out[o + (i - r) * step] = src[o + queue[head] * step];
      }
    }
  }
  return out;
}

/** 細くて暗いもの (文字・罫線・タイルの目地) を消し、紙と机の境目だけを残す。 */
function closeInk(p, w, h, r) {
  p = extreme(extreme(p, w, h, r, 1, false), w, h, r, 1, true);
  return extreme(extreme(p, w, h, r, -1, false), w, h, r, -1, true);
}

/** 色ごとの勾配のうち最も強いものを使う (明るさが同じで色だけ違う机にも対応)。 */
function gradients(rgba, w, h, ink) {
  const gx = new Float32Array(w * h), gy = new Float32Array(w * h), mag = new Float32Array(w * h);
  for (let c = 0; c < 3; c++) {
    let p = new Float32Array(w * h);
    for (let i = 0; i < p.length; i++) p[i] = rgba[i * 4 + c];
    p = blur(p, w, h, 1);
    if (ink) p = closeInk(p, w, h, ink);
    p = blur(p, w, h, 1);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const a = p[i - w - 1], b = p[i - w], d = p[i - w + 1], e = p[i - 1], f = p[i + 1];
      const g = p[i + w - 1], k = p[i + w], l = p[i + w + 1];
      const dx = d + 2 * f + l - a - 2 * e - g, dy = g + 2 * k + l - a - 2 * b - d;
      const m = Math.hypot(dx, dy);
      if (m > mag[i]) { mag[i] = m; gx[i] = dx; gy[i] = dy; }
    }
  }
  return { gx, gy, mag };
}

function edgePoints({ gx, gy, mag }, w, h) {
  const points = [];
  for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
    const i = y * w + x, m = mag[i];
    if (m < 9) continue;
    const ax = Math.abs(gx[i]), ay = Math.abs(gy[i]);
    const step = ax > ay * 2.4 ? 1 : ay > ax * 2.4 ? w : gx[i] * gy[i] > 0 ? w + 1 : w - 1;
    if (m >= mag[i - step] && m > mag[i + step]) points.push(i);
  }
  const limit = Math.round((w + h) * 7);
  if (points.length > limit) {
    points.sort((a, b) => mag[b] - mag[a]);
    points.length = limit;
  }
  return points;
}

function houghLines(points, { gx, gy, mag }, w, h, count) {
  const diag = Math.ceil(Math.hypot(w, h)), R = diag * 2 + 1;
  const acc = new Float32Array(THETAS * R);
  for (const i of points) {
    const x = i % w, y = (i / w) | 0;
    const t0 = Math.round(Math.atan2(gy[i], gx[i]) * THETAS / Math.PI);
    const weight = Math.min(1, .4 + mag[i] / 200);
    for (let k = -4; k <= 4; k++) {
      const t = ((t0 + k) % THETAS + THETAS) % THETAS;
      acc[t * R + Math.round(x * COS[t] + y * SIN[t]) + diag] += weight;
    }
  }
  const minVotes = Math.min(w, h) * .12, peaks = [];
  for (let t = 0; t < THETAS; t++) for (let r = 1; r < R - 1; r++) {
    const i = t * R + r, v = acc[i] + .5 * (acc[i - 1] + acc[i + 1]);
    if (v > minVotes) peaks.push({ t, r: r - diag, v });
  }
  peaks.sort((a, b) => b.v - a.v);
  const lines = [];
  for (const p of peaks) {
    const near = lines.some(l => {
      let dt = Math.abs(l.t - p.t), r = p.r;
      if (dt > 90) { dt = 180 - dt; r = -r; }
      return dt < 7 && Math.abs(l.r - r) < 7;
    });
    if (!near) lines.push(p);
    if (lines.length >= count) break;
  }
  return lines;
}

function intersect(a, b) {
  const D = COS[a.t] * SIN[b.t] - SIN[a.t] * COS[b.t];
  if (Math.abs(D) < .3) return null;
  return { x: (a.r * SIN[b.t] - b.r * SIN[a.t]) / D, y: (COS[a.t] * b.r - COS[b.t] * a.r) / D };
}

/** 辺に沿って、向きの揃った輪郭がどれだけ続いているか (0〜1、符号は明暗の向き)。 */
function support(a, b, g, w, h, from = 0, to = 1) {
  const len = Math.hypot(b.x - a.x, b.y - a.y), nx = -(b.y - a.y) / len, ny = (b.x - a.x) / len;
  const n = Math.max(6, Math.round(len * (to - from) / 4));
  let inward = 0, outward = 0, seen = 0;
  for (let k = 0; k < n; k++) {
    const t = from + (to - from) * (k + .5) / n;
    const px = a.x + (b.x - a.x) * t, py = a.y + (b.y - a.y) * t;
    if (px < 2 || py < 2 || px > w - 3 || py > h - 3) continue;
    seen++;
    let best = 0;
    for (let s = -2; s <= 2; s++) {
      const i = Math.round(py + ny * s) * w + Math.round(px + nx * s);
      const d = g.gx[i] * nx + g.gy[i] * ny;
      if (Math.abs(d) > Math.abs(best) && Math.abs(d) > g.mag[i] * .85) best = d;
    }
    if (best > 9) inward++; else if (best < -9) outward++;
  }
  if (!seen) return { value: 0, sign: 0, seen: 0 };
  return { value: Math.max(inward, outward) / n, sign: inward >= outward ? 1 : -1, seen };
}

function score(q, g, w, h) {
  let sum = 0, min = 1, bright = 0, beyond = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4], s = support(a, b, g, w, h);
    sum += s.value; min = Math.min(min, s.value); bright += s.sign > 0 ? 1 : 0;
    // 角の先まで線が続いているなら、机や床の線の可能性が高い
    beyond += support(a, b, g, w, h, -.16, -.03).value + support(a, b, g, w, h, 1.03, 1.16).value;
    if (min < .35) return 0;
  }
  const area = quadArea(q) / (w * h);
  return (sum / 4) * (.4 + .6 * min) * (.55 + .45 * Math.sqrt(area)) * (1 - .05 * beyond) * (.7 + .3 * bright / 4);
}

/** 周辺の輪郭点へ最小二乗で当て直し、1px 未満の精度にする。 */
function refine(q, points, g, w, h) {
  const lines = q.map((a, i) => {
    const b = q[(i + 1) % 4], len = Math.hypot(b.x - a.x, b.y - a.y);
    const ux = (b.x - a.x) / len, uy = (b.y - a.y) / len, sel = [];
    for (const p of points) {
      const x = p % w, y = (p / w) | 0, along = (x - a.x) * ux + (y - a.y) * uy;
      const off = -(x - a.x) * uy + (y - a.y) * ux;
      const facing = Math.abs(-g.gx[p] * uy + g.gy[p] * ux) / g.mag[p];
      if (along > len * .04 && along < len * .96 && Math.abs(off) < 3 && facing > .93) sel.push([along, off]);
    }
    let m = 0, c = 0;
    if (sel.length > len * .2) {
      let sx = 0, sy = 0, sxx = 0, sxy = 0;
      for (const [x, y] of sel) { sx += x; sy += y; sxx += x * x; sxy += x * y; }
      const n = sel.length, D = n * sxx - sx * sx;
      if (Math.abs(D) > 1e-6) { m = (n * sxy - sx * sy) / D; c = (sy - m * sx) / n; }
    }
    const at = t => ({ x: a.x + ux * t - uy * (m * t + c), y: a.y + uy * t + ux * (m * t + c) });
    return [at(0), at(len)];
  });
  return q.map((p, i) => {
    const [a, b] = lines[(i + 3) % 4], [c, d] = lines[i];
    const D = (a.x - b.x) * (c.y - d.y) - (a.y - b.y) * (c.x - d.x);
    if (Math.abs(D) < 1e-6) return p;
    const s = a.x * b.y - a.y * b.x, t = c.x * d.y - c.y * d.x;
    const r = { x: (s * (c.x - d.x) - (a.x - b.x) * t) / D, y: (s * (c.y - d.y) - (a.y - b.y) * t) / D };
    return Math.hypot(r.x - p.x, r.y - p.y) < 8 ? r : p;
  });
}

/** 縮小済み (長辺 300〜500px) の RGBA から四隅を探す。見つからなければ null。 */
export function detectDocument(rgba, w, h) {
  return search(rgba, w, h, Math.round(Math.max(w, h) / 80));
}

function search(rgba, w, h, ink) {
  const g = gradients(rgba, w, h, ink);
  const points = edgePoints(g, w, h);
  const lines = houghLines(points, g, w, h, 26);
  const pairs = [];
  for (let i = 0; i < lines.length; i++) for (let j = i + 1; j < lines.length; j++) {
    let dt = Math.abs(lines[i].t - lines[j].t);
    if (dt > 90) dt = 180 - dt;
    if (dt < 40) pairs.push([lines[i], lines[j]]);
  }
  const mx = w * .04, my = h * .04;
  const inside = p => p && p.x > -mx && p.y > -my && p.x < w + mx && p.y < h + my;
  let best = null, bestScore = .42;
  for (let i = 0; i < pairs.length; i++) for (let j = i + 1; j < pairs.length; j++) {
    const [a, b] = pairs[i], [c, d] = pairs[j];
    const p = intersect(a, c); if (!inside(p)) continue;
    const q = intersect(a, d); if (!inside(q)) continue;
    const r = intersect(b, d); if (!inside(r)) continue;
    const s = intersect(b, c); if (!inside(s)) continue;
    const quad = orderCorners([p, q, r, s]);
    if (!isValidQuad(quad) || quadArea(quad) < w * h * .08) continue;
    const v = score(quad, g, w, h);
    if (v > bestScore) { bestScore = v; best = quad; }
  }
  if (!best) return null;
  const quad = refine(best, points, g, w, h)
    .map(p => ({ x: clamp((p.x + .5) / w, 0, 1), y: clamp((p.y + .5) / h, 0, 1) }));
  return isValidQuad(quad) ? { quad, score: bestScore } : null;
}

/**
 * 書類の「中身」のおおまかな特徴。枠の位置が揺れても同じ書類なら近い値になり、
 * 本をめくったときのように同じ位置で中身だけ替わったことを見分けられる。
 */
export function signature(rgba, w, h, quad) {
  const W = 48, H = 64, px = warp(rgba, w, h, quad.map(p => ({ x: p.x * w, y: p.y * h })), W, H);
  let g = new Float32Array(W * H);
  for (let i = 0; i < g.length; i++) g[i] = px[i * 4] * .3 + px[i * 4 + 1] * .59 + px[i * 4 + 2] * .11;
  const fine = blur(blur(g, W, H, 1), W, H, 1), wide = blur(blur(g, W, H, 7), W, H, 7);
  const out = [];
  for (let y = 5; y < H - 5; y += 2) for (let x = 4; x < W - 4; x += 2) out.push(fine[y * W + x] - wide[y * W + x]);
  const mean = out.reduce((s, v) => s + v, 0) / out.length;
  const size = Math.sqrt(out.reduce((s, v) => s + (v - mean) ** 2, 0)) || 1;
  return out.map(v => (v - mean) / size);
}

/** 2 つの特徴の近さ (同じ書類なら 1 に近い)。 */
export const similarity = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
