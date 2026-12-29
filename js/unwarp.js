// 曲がった紙を平らにする AI (UVDoc) を端末の中で動かす。写真は外へ送らない。
// AI の本体は大きいので、使うときに一度だけ読み込み、端末に残しておく。
const FILES = { model: '../vendor/uvdoc.onnx', wasm: '../vendor/ort-wasm-simd-threaded.wasm' };
const CACHE = 'scana-ai-1';   // vendor/ の中身を変えたら番号を上げる
const PATIENCE = 12000;       // 通信が遅いとき、撮影後の補正をこれ以上は待たせない

export const INPUT = { width: 488, height: 712 };
export const MARGIN = .08;    // 書類のまわりも少し見せたほうが、端の曲がりを正しく読める
const COLS = 31, ROWS = 45;

async function fetchKept(path) {
  const url = new URL(path, import.meta.url).href;
  const cache = await globalThis.caches?.open(CACHE).catch(() => null);
  const kept = await cache?.match(url).catch(() => null);
  if (kept) return kept.arrayBuffer();
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  const copy = res.clone();
  const data = await res.arrayBuffer();
  await cache?.put(url, copy).catch(() => {}); // 残せなくても使える
  return data;
}

let engine = null;
export function load() {
  engine ??= (async () => {
    globalThis.caches?.keys().then(names => names.filter(n => n.startsWith('scana-ai-') && n !== CACHE).forEach(n => caches.delete(n)), () => {});
    const [ort, model, wasm] = await Promise.all([import('../vendor/ort.wasm.min.mjs'), fetchKept(FILES.model), fetchKept(FILES.wasm)]);
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmBinary = wasm;
    const session = await ort.InferenceSession.create(new Uint8Array(model), { executionProviders: ['wasm'] });
    ort.env.wasm.wasmBinary = undefined;
    return { ort, session };
  })();
  engine.catch(() => { engine = null; }); // 次のときに読み込み直す
  return engine;
}

/** INPUT の 2 倍の RGBA を渡すと、平らな紙の格子点が画像のどこ (0〜1) にあるかを返す。 */
export async function unwarpGrid(px, w, h) {
  const { width: W, height: H } = INPUT, input = new Float32Array(3 * W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * 2 * w + x * 2) * 4, o = y * W + x;
    for (let c = 0; c < 3; c++) {
      input[c * W * H + o] = (px[i + c] + px[i + 4 + c] + px[i + w * 4 + c] + px[i + w * 4 + 4 + c]) / 1020;
    }
  }
  let timer;
  const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error('AIの読み込みに時間がかかっています')), PATIENCE); });
  const { ort, session } = await Promise.race([load(), late]).finally(() => clearTimeout(timer));
  const { output } = await session.run({ input: new ort.Tensor('float32', input, [1, 3, H, W]) });
  const n = COLS * ROWS, d = output.data;
  // AI の座標は端の画素の中心が ±1
  return { cols: COLS, rows: ROWS, x: Float64Array.from({ length: n }, (_, i) => ((d[i] + 1) / 2 * (W - 1) + .5) / W),
    y: Float64Array.from({ length: n }, (_, i) => ((d[n + i] + 1) / 2 * (H - 1) + .5) / H) };
}
