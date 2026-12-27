import { jobs } from './jobs.js';

self.onmessage = async ({ data: { id, job, args } }) => {
  try { self.postMessage({ id, result: await jobs[job](args) }); }
  catch (e) { self.postMessage({ id, error: e?.message || String(e) }); }
};
self.postMessage({ ready: true });
