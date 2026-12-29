// 四隅 (quad) は [左上, 右上, 右下, 左下] の順。各点は {x, y}。
// 保存するときは画像の幅・高さを 1 とした正規化座標を使う。

export const FULL_QUAD = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
export const DEFAULT_QUAD = [{ x: .08, y: .08 }, { x: .92, y: .08 }, { x: .92, y: .92 }, { x: .08, y: .92 }];

// スマートフォンの背面メインカメラの焦点距離 ÷ 画像の対角線 (おおよそ 26〜28mm 相当)。
const FOCAL_PER_DIAGONAL = 0.63;
const ROOT2 = Math.SQRT2;

const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
export const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** 左上→右上→右下→左下 (画面上で時計回り) の、つぶれていない凸四角形か。 */
export function isValidQuad(q) {
  return q.every((p, i) => cross(p, q[(i + 1) % 4], q[(i + 2) % 4]) > 1e-4);
}

export function quadArea(q) {
  let s = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4];
    s += a.x * b.y - b.x * a.y;
  }
  return Math.abs(s) / 2;
}

/** 順不同の 4 点を [左上, 右上, 右下, 左下] に並べる。 */
export function orderCorners(points) {
  const cx = points.reduce((s, p) => s + p.x, 0) / 4;
  const cy = points.reduce((s, p) => s + p.y, 0) / 4;
  const ring = [...points].sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));
  let start = 0;
  ring.forEach((p, i) => { if (p.x + p.y < ring[start].x + ring[start].y) start = i; });
  return [0, 1, 2, 3].map(i => ring[(start + i) % 4]);
}

function solve3(a, b, c, d) {
  // a*x + b*y + c*z = d (列ベクトル) をクラメルの公式で解く
  const det = (u, v, w) =>
    u[0] * (v[1] * w[2] - v[2] * w[1]) - v[0] * (u[1] * w[2] - u[2] * w[1]) + w[0] * (u[1] * v[2] - u[2] * v[1]);
  const D = det(a, b, c);
  if (Math.abs(D) < 1e-9) return null;
  return [det(d, b, c) / D, det(a, d, c) / D, det(a, b, d) / D];
}

/**
 * 四隅が空間に置かれた平行四辺形だとして、書類から見たカメラの位置を求める。
 * 書類の左上が原点、高さが 1。{ aspect: 幅, x, y: カメラの真下の点, z: 書類からの距離 }
 */
export function pose(px, width, height) {
  const f = FOCAL_PER_DIAGONAL * Math.hypot(width, height);
  const [m1, m2, m3, m4] = px.map(p => [(p.x - width / 2) / f, (p.y - height / 2) / f, 1]);
  const neg = v => v.map(n => -n);
  const depth = solve3(neg(m2), m3, neg(m4), neg(m1));
  if (!depth?.every(d => d > 0.1 && d < 10)) return null;
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const side = (m, d) => m.map((n, i) => n * d - m1[i]);
  const ex = side(m2, depth[0]), ey = side(m4, depth[2]);
  const w = Math.hypot(...ex), h = Math.hypot(...ey);
  const n = [ex[1] * ey[2] - ex[2] * ey[1], ex[2] * ey[0] - ex[0] * ey[2], ex[0] * ey[1] - ex[1] * ey[0]];
  return { aspect: w / h, x: -dot(m1, ex) / w / h, y: -dot(m1, ey) / h / h, z: Math.abs(dot(m1, n)) / Math.hypot(...n) / h };
}

/**
 * 書類の本当の縦横比 (幅 ÷ 高さ) を、斜めから撮った四隅から推定する。
 * 辺の長さだけで決めると、傾けて撮ったときに縦か横へつぶれるため、
 * カメラの画角を使って「空間に置かれた平行四辺形」として復元する。
 */
export function trueAspect(px, width, height) {
  const side = (dist(px[0], px[1]) + dist(px[3], px[2])) / (dist(px[0], px[3]) + dist(px[1], px[2]));
  const est = pose(px, width, height)?.aspect;
  const aspect = est / side > 0.5 && est / side < 2 ? est : side;
  // A4/B5 などの √2 比にごく近いものは、ぴったり揃える
  for (const paper of [ROOT2, 1 / ROOT2]) if (Math.abs(aspect / paper - 1) < 0.03) return paper;
  return aspect;
}

/** 補正後の画像サイズ (px)。元の解像度をなるべく保つ。 */
export function outputSize(px, width, height, maxSide = 3508) {
  const aspect = trueAspect(px, width, height);
  let w = Math.max(dist(px[0], px[1]), dist(px[3], px[2]));
  let h = Math.max(dist(px[0], px[3]), dist(px[1], px[2]));
  if (w / h > aspect) h = w / aspect; else w = h * aspect;
  const k = Math.min(1, maxSide / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) };
}

/** 単位正方形 (0,0)-(1,1) を四隅へ写す射影変換 [a,b,c,d,e,f,g,h]。 */
export function unitToQuad([p0, p1, p2, p3]) {
  const dx1 = p1.x - p2.x, dx2 = p3.x - p2.x, sx = p0.x - p1.x + p2.x - p3.x;
  const dy1 = p1.y - p2.y, dy2 = p3.y - p2.y, sy = p0.y - p1.y + p2.y - p3.y;
  const den = dx1 * dy2 - dx2 * dy1;
  const g = (sx * dy2 - dx2 * sy) / den, h = (dx1 * sy - sx * dy1) / den;
  return [p1.x - p0.x + g * p1.x, p3.x - p0.x + h * p3.x, p0.x,
          p1.y - p0.y + g * p1.y, p3.y - p0.y + h * p3.y, p0.y, g, h];
}

/** 画像を時計回りに turns 回まわしたとき、左上から順になるように四隅を並べ替える。 */
export const turnQuad = (q, turns) => q.map((_, i) => q[(i - turns % 4 + 4) % 4]);

/** 四隅の外側へ、幅・高さの m 倍ずつ余白を広げて切り出すときの columns。 */
export function withMargin(m, outW) {
  return { u: Float32Array.from({ length: outW }, (_, x) => (x + .5) / outW * (1 + 2 * m) - m),
    v: new Float32Array(outW).fill(-m), dv: new Float32Array(outW).fill(1 + 2 * m) };
}

/**
 * RGBA の src から四隅の内側を切り出し、outW×outH の長方形に引き伸ばす。
 * columns があれば、出力の x 列・高さ t (0〜1) には、四隅を単位正方形とみた (u[x], v[x] + dv[x] * t) を写す。
 */
export function warp(src, sw, sh, quadPx, outW, outH, columns = withMargin(0, outW)) {
  const [a, b, c, d, e, f, g, h] = unitToQuad(quadPx), { u: us, v: vs, dv } = columns;
  const out = new Uint8ClampedArray(outW * outH * 4);
  let o = 0;
  for (let y = 0; y < outH; y++) {
    const t = (y + .5) / outH;
    for (let x = 0; x < outW; x++, o += 4) {
      const u = us[x], v = vs[x] + dv[x] * t;
      const z = g * u + h * v + 1;
      let X = (a * u + b * v + c) / z - .5, Y = (d * u + e * v + f) / z - .5;
      X = X < 0 ? 0 : X > sw - 1.001 ? sw - 1.001 : X;
      Y = Y < 0 ? 0 : Y > sh - 1.001 ? sh - 1.001 : Y;
      const x0 = X | 0, y0 = Y | 0, fx = X - x0, fy = Y - y0;
      const i = (y0 * sw + x0) * 4, j = i + sw * 4;
      const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
      out[o] = src[i] * w00 + src[i + 4] * w10 + src[j] * w01 + src[j + 4] * w11;
      out[o + 1] = src[i + 1] * w00 + src[i + 5] * w10 + src[j + 1] * w01 + src[j + 5] * w11;
      out[o + 2] = src[i + 2] * w00 + src[i + 6] * w10 + src[j + 2] * w01 + src[j + 6] * w11;
      out[o + 3] = 255;
    }
  }
  return out;
}
