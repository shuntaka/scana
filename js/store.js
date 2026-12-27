// 端末内 (IndexedDB) への保存。写真も状態も外へは送らない。
// 保存できない環境では memory に持ち、開いている間だけ使えるようにする。
const memory = new Map();
export const storage = { persistent: true };

const open = new Promise((resolve, reject) => {
  const r = indexedDB.open('scana', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('files'); r.result.createObjectStore('state'); };
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
});
open.catch(() => { storage.persistent = false; });

async function run(stores, mode, work) {
  const tx = (await open).transaction(stores, mode);
  const done = new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onerror = tx.onabort = () => reject(tx.error ?? new Error('保存を中断しました'));
  });
  const request = work(tx);
  await done;
  return request?.result;
}

let queue = Promise.resolve();

/** 画像の追加・状態の更新・不要になった画像の削除を、まとめて一度に行う。 */
export function commit({ state, add = [], remove = [] }) {
  for (const [key, blob] of add) memory.set(key, blob);
  for (const key of remove) memory.delete(key);
  return queue = queue.then(async () => {
    try {
      // Safari で Blob の保存が不安定な版があるため ArrayBuffer にして保存する
      const entries = await Promise.all([...memory].map(async ([k, b]) => [k, await b.arrayBuffer()]));
      await run(['files', 'state'], 'readwrite', tx => {
        const files = tx.objectStore('files');
        for (const [key, buffer] of entries) files.put(buffer, key);
        for (const key of remove) files.delete(key);
        tx.objectStore('state').put(state, 'current');
      });
      for (const [key] of entries) memory.delete(key);
      storage.persistent = true;
    } catch (e) {
      console.warn('保存できませんでした', e);
      storage.persistent = false;
    }
  });
}

export async function loadState() {
  try { return await run('state', 'readonly', tx => tx.objectStore('state').get('current')); }
  catch { storage.persistent = false; }
}

export async function loadFile(key) {
  if (memory.has(key)) return memory.get(key);
  const buffer = await run('files', 'readonly', tx => tx.objectStore('files').get(key));
  if (!buffer) throw new Error('保存した画像が見つかりません');
  return new Blob([buffer], { type: 'image/jpeg' });
}
