// AI が答えた「平らな紙の格子が写真のどこにあるか」から、紙の反りを求める。
//
// AI の答えをそのまま使うと、細かく波打って罫線がゆがむ。
// 本のページの反りは、横方向にだけ高さが変わる面 (筒を切ったような形) なので、
// AI の答えに最も合うそのような面を求め、その面を平らに伸ばす。
//
// 座標は、四隅で決まる平面の左上を原点、高さを 1、幅を aspect とする。
// カメラが (cx, cy, H) にあるとき、高さ H·ζ の点は、平面上では
//     Y = y + ζ·(Y - cy)      (横 X も同じ)
// だけずれて写る。ζ(X) と、面だけでは表せない小さなずれ e(X) を滑らかな曲線として
//     Y - ζ(X)·(Y - cy) - e(X) = (平らな紙の上での高さ) + 定数
// を最小二乗で解く。未知数について一次式なので一度で解け、外れた点は重みを下げて解き直す。
import { clamp, pose } from './geometry.js';

const KNOTS = 14, N = KNOTS + 3;       // 曲線は 3 次スプライン
const SIGMA = .024;                    // 格子点の誤差 (隣どうしは似た誤差なので大きめ)
const BEND = .03, DRIFT = .002, DRIFT_SIZE = .003, HEIGHT = .3; // ζ の曲がり、e の曲がり、e、ζ のふつうの大きさ
const MIN_BEND = .006;                 // 横線のたわみが高さのこの割合に満たなければ、平らとみなす (A4 で約 2mm)
const MAX_MISFIT = .012;               // 面と AI の答えがこれ以上食い違うなら、本の反りではないとみなす

/** スプラインの、x にかかる 4 つの係数。 */
function spline(x, lo, hi) {
  const t = (x - lo) / (hi - lo) * KNOTS, i = clamp(Math.floor(t), 0, KNOTS - 1), f = t - i;
  return { i, b: [(1 - f) ** 3 / 6, (3 * f ** 3 - 6 * f * f + 4) / 6, (-3 * f ** 3 + 3 * f * f + 3 * f + 1) / 6, f ** 3 / 6] };
}

/** 対称な正定値行列の連立一次方程式 (コレスキー分解)。 */
function solve(A, b, n) {
  const L = new Float64Array(n * n), x = Float64Array.from(b);
  for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) {
    let s = A[i * n + j];
    for (let k = 0; k < j; k++) s -= L[i * n + k] * L[j * n + k];
    if (i === j && !(s > 0)) return null;
    L[i * n + j] = i === j ? Math.sqrt(s) : s / L[j * n + j];
  }
  for (let i = 0; i < n; i++) { for (let k = 0; k < i; k++) x[i] -= L[i * n + k] * x[k]; x[i] /= L[i * n + i]; }
  for (let i = n - 1; i >= 0; i--) { for (let k = i + 1; k < n; k++) x[i] -= L[k * n + i] * x[k]; x[i] /= L[i * n + i]; }
  return x;
}

const median = v => { const s = [...v].sort((a, b) => a - b); return s[s.length >> 1]; };

/**
 * grid: 平らな紙の格子点の位置 (余白 margin 付きで切り出した画像の 0〜1)。
 * 反りがあれば { points: [[u, v, dv], ...], stretch } を返す。平らなら null。
 * points は平らにした紙を横に等分した各列で、四隅を単位正方形とみた横位置 u と、縦の始点 v・長さ dv。
 */
export function bendFrom(grid, px, width, height, margin) {
  const cam = pose(px, width, height);
  if (!cam) return null;
  const { aspect, x: cx, z: H } = cam, cy = clamp(cam.y, -4, 5);
  const lo = -margin * aspect, hi = (1 + margin) * aspect, S = 2 * N + 1;
  const eqs = [];                      // [列の番号, 係数, 右辺]
  for (let r = 0; r < grid.rows; r += 2) for (let c = 0; c < grid.cols; c += 2) {
    const k = r * grid.cols + c;
    const X = (grid.x[k] * (1 + 2 * margin) - margin) * aspect, Y = grid.y[k] * (1 + 2 * margin) - margin;
    const { i, b } = spline(X, lo, hi);
    eqs.push([[0, 1, 2, 3].flatMap(j => [i + j, N + i + j]).concat(2 * N),
      b.flatMap(v => [v * (Y - cy), v]).concat(1), Y - r / (grid.rows - 1)]);
  }
  const prior = new Float64Array(S * S);
  const expect = (cols, coefs, sigma) => cols.forEach((p, a) => cols.forEach((q, b) => {
    prior[p * S + q] += coefs[a] * coefs[b] / sigma ** 2;
  }));
  for (let i = 0; i < N; i++) {
    expect([i], [1], HEIGHT); expect([N + i], [1], DRIFT_SIZE);
    if (i < N - 2) { expect([i, i + 1, i + 2], [1, -2, 1], BEND); expect([N + i, N + i + 1, N + i + 2], [1, -2, 1], DRIFT); }
  }
  prior[S * S - 1] += 1e-9;

  let p = null, weights = eqs.map(() => 1), misfit = 0;
  for (let round = 0; round < 6; round++) {
    const A = prior.slice(), rhs = new Float64Array(S);
    eqs.forEach(([cols, coefs, y], k) => {
      const w = weights[k] / SIGMA ** 2;
      for (let a = 0; a < cols.length; a++) {
        rhs[cols[a]] += coefs[a] * y * w;
        for (let b = 0; b < cols.length; b++) A[cols[a] * S + cols[b]] += coefs[a] * coefs[b] * w;
      }
    });
    p = solve(A, rhs, S);
    if (!p) return null;
    const errors = eqs.map(([cols, coefs, y]) => cols.reduce((s, c, a) => s + coefs[a] * p[c], -y));
    weights = errors.map(e => 1 / (1 + (e / (2 * SIGMA)) ** 2));
    misfit = Math.sqrt(errors.reduce((s, e) => s + e * e, 0) / errors.length);
  }
  const at = X => {
    const { i, b } = spline(X, lo, hi);
    let zeta = 0, e = 0;
    for (let j = 0; j < 4; j++) { zeta += b[j] * p[i + j]; e += b[j] * p[N + i + j]; }
    return { X, zeta, e };
  };
  // 面に沿って測った長さで横に等分し、綴じ目の近くで詰まった文字の幅を戻す
  const FINE = 400, OUT = 100, fine = Array.from({ length: FINE + 1 }, (_, i) => at(i / FINE * aspect)), run = [0];
  for (let i = 1; i <= FINE; i++) {
    const a = fine[i - 1], b = fine[i], x = q => q.X - q.zeta * (q.X - cx);
    run.push(run[i - 1] + Math.hypot(x(b) - x(a), H * (b.zeta - a.zeta)));
  }
  const cols = [];
  for (let j = 0, i = 1; j <= OUT; j++) {
    const s = run[FINE] * j / OUT;
    while (i < FINE && run[i] < s) i++;
    cols.push(at((i - 1 + clamp((s - run[i - 1]) / (run[i] - run[i - 1]), 0, 1)) / FINE * aspect));
  }
  // 上下の端は、もとの四隅の辺とだいたい重なる高さにする
  const flatY = Y => median(cols.map(q => Y - q.zeta * (Y - cy) - q.e));
  const top = flatY(0), tall = flatY(1) - top;
  const points = cols.map(({ X, zeta, e }) => [X / aspect, (top + e - zeta * cy) / (1 - zeta), tall / (1 - zeta)]);
  if (!points.every(q => q.every(Number.isFinite) && q[2] > .5 && q[2] < 2)) return null;
  if (misfit > MAX_MISFIT || sag(points) < MIN_BEND) return null;
  return { points: points.map(q => q.map(v => +v.toFixed(5))), stretch: +clamp(run[FINE] / tall / aspect, .8, 1.5).toFixed(4) };
}

/** 平らな紙の横線が、写真ではどれだけたわんでいるか (高さに対する割合)。 */
function sag(points) {
  let most = 0;
  for (const t of [0, .5, 1]) {
    const xs = points.map(q => q[0]), ys = points.map(q => q[1] + q[2] * t), n = xs.length;
    const mx = xs.reduce((a, b) => a + b) / n, my = ys.reduce((a, b) => a + b) / n;
    const slope = xs.reduce((s, x, i) => s + (x - mx) * (ys[i] - my), 0) / xs.reduce((s, x) => s + (x - mx) ** 2, 0);
    const rest = ys.map((y, i) => y - my - slope * (xs[i] - mx));
    most = Math.max(most, Math.max(...rest) - Math.min(...rest));
  }
  return most;
}

/** warp に渡す、出力の 1 列ごとの写し方。 */
export function columnsFor({ points }, outW) {
  const u = new Float32Array(outW), v = new Float32Array(outW), dv = new Float32Array(outW);
  for (let x = 0; x < outW; x++) {
    const t = (x + .5) / outW * (points.length - 1), i = Math.min(points.length - 2, Math.floor(t)), f = t - i;
    const [a, b] = [points[i], points[i + 1]];
    u[x] = a[0] + (b[0] - a[0]) * f; v[x] = a[1] + (b[1] - a[1]) * f; dv[x] = a[2] + (b[2] - a[2]) * f;
  }
  return { u, v, dv };
}
