// 画像処理の呼び出し口。Worker が使えなければ画面側で同じ処理をする。
import { jobs } from './jobs.js';

const waiting = new Map();
let seq = 0;

const worker = new Promise(resolve => {
  let w;
  try { w = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' }); }
  catch { return resolve(null); }
  const timer = setTimeout(() => { w.terminate(); resolve(null); }, 6000);
  w.onerror = () => { clearTimeout(timer); resolve(null); };
  w.onmessage = ({ data }) => {
    if (data.ready) { clearTimeout(timer); return resolve(w); }
    const { yes, no } = waiting.get(data.id);
    waiting.delete(data.id);
    data.error ? no(new Error(data.error)) : yes(data.result);
  };
});

export async function process(job, args, transfer = []) {
  const w = await worker;
  if (!w) return jobs[job](args);
  return new Promise((yes, no) => {
    waiting.set(++seq, { yes, no });
    w.postMessage({ id: seq, job, args }, transfer);
  });
}
