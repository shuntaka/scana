import { Workflow } from './workflow.js';
import { Camera } from './camera.js';
import { commit, loadFile, loadState, storage } from './store.js';
import { process } from './processor.js';
import { editCorners } from './editor.js';
import { buildPDF } from './pdf.js';
import { savePDF } from './save.js';
import { AutoShutter } from './autoshutter.js';

const $ = id => document.getElementById(id);
const flow = new Workflow(await loadState());
const camera = new Camera($('video'));
const urls = new Map();       // サムネイルの鍵 → 表示用 URL
const auto = new AutoShutter();
const prefs = { mode: 'clean', auto: true, ...readPrefs() };
let source = 'off';           // off: 開始前 / live: 画面内カメラ (自動撮影) / native: iPhone 標準のカメラ
let torch = false;
let lastQuad = null;          // 画面内カメラで直前に見えていた四隅
let lastSign = null;          // その書類の中身の特徴
let shotSign = null;          // 最後に撮った書類の特徴 (同じ書類を続けて撮らないため)
let notice = '';
let busy = false;
let colors = false;           // 色の選択肢を開いているか
let hint = '';                // 撮影中の案内

// ---- 共通 ----

function readPrefs() { try { return JSON.parse(localStorage.getItem('scana-prefs')) ?? {}; } catch { return {}; } }
function savePrefs() { try { localStorage.setItem('scana-prefs', JSON.stringify(prefs)); } catch { /* 覚えられなくても動く */ } }

function ask(title, body, actions) {
  const d = $('ask'), [h, p, box] = d.children;
  h.textContent = title; p.textContent = body;
  return new Promise(resolve => {
    const close = value => { d.oncancel = null; d.close(); resolve(value); };
    box.replaceChildren(...actions.map(([value, label, cls = '']) => {
      const b = document.createElement('button');
      b.textContent = label; b.className = cls;
      b.onclick = () => close(value);
      return b;
    }));
    d.oncancel = e => { e.preventDefault(); close(null); };
    d.showModal();
  });
}

async function working(label, task) {
  if (busy) return;
  busy = true;
  $('busy').firstElementChild.textContent = label;
  $('busy').hidden = false;
  try { return await task(); }
  catch (e) { console.error(e); notice = `うまくいきませんでした。もう一度お試しください。(${e?.message || e?.name || e})`; }
  finally { busy = false; $('busy').hidden = true; render(); }
}

/** 状態を変え、使わなくなった画像を消し、保存して描き直す。 */
function change(edit, add = []) {
  const before = flow.files();
  edit();
  const after = flow.files();
  const saved = commit({ state: JSON.parse(JSON.stringify(flow)), add, remove: [...before].filter(k => !after.has(k)) });
  saved.then(() => { $('unsaved').hidden = storage.persistent; });
  render();
}

const store = blob => { const key = crypto.randomUUID(); return [key, blob]; };

async function thumbURL(key) {
  if (!urls.has(key)) urls.set(key, loadFile(key).then(b => URL.createObjectURL(b)));
  return urls.get(key);
}
function showThumb(img, key) { thumbURL(key).then(u => { img.src = u; }, () => { img.alt = '画像を読み込めません'; }); }

// ---- 撮影と補正 ----

function ingest(blob, hint = null) {
  return working('歪みと反りを補正しています', async () => {
    const r = await process('ingest', { blob, hint, mode: prefs.mode });
    const add = [store(r.original), store(r.corrected), store(r.thumb)];
    notice = !r.detected ? '書類の端を見つけられませんでした。「四隅」で合わせてください。'
      : r.bend ? '' : '反りを調べられませんでした。通信できる場所で「反りを直す」を押してください。';
    change(() => flow.setDraft({
      id: crypto.randomUUID(), original: add[0][0], corrected: add[1][0], thumb: add[2][0], quad: r.quad, turns: 0, mode: prefs.mode,
      wipe: true, fingers: r.fingers, flatten: true, bend: r.bend,
    }), add);
  });
}

function rework(page, changes) {
  // 反りを直す機能がなかったころのページは、頼まれるまで元の形のままにする
  const { quad, turns, mode, wipe = true, flatten = false } = { ...page, ...changes };
  // 四隅を直したら反りも調べ直す。反りのなかったページは、向きを変えると見つかることがある (横向きに撮った本)
  // 平らとみなしたページで「反りを直す」を押されたら、わずかな反りも直す
  const force = !!changes.flatten && !!page.bend?.flat;
  const fixed = 'quad' in changes || !!page.fixed; // 人が合わせた四隅は、AI に動かさせない
  const again = force || 'quad' in changes || ('turns' in changes && page.bend?.flat);
  return working('補正し直しています', async () => {
    const r = await process('rerender', { blob: await loadFile(page.original), quad, turns, mode, wipe, flatten, bend: again ? null : page.bend, force, fixed });
    const add = [store(r.corrected), store(r.thumb)];
    notice = !changes.flatten || (r.bend && !r.bend.flat) ? ''
      : r.bend ? '反りは見つかりませんでした。' : '反りを調べられませんでした。通信できる場所でもう一度お試しください。';
    change(() => flow.update(page.id, { quad, fixed, turns, mode, wipe, flatten, bend: r.bend, fingers: r.fingers, corrected: add[0][0], thumb: add[1][0] }), add);
  });
}

const isFlattened = page => !!page.flatten && !!page.bend && !page.bend.flat;
/** 反りを直す AI (初回だけ約12MB) を、撮っている間に読み込んでおく。失敗しても、補正のときにもう一度試す。 */
const prepare = () => { process('prepare', {}).catch(e => console.warn(e)); };

for (const input of [$('native'), $('native2'), $('pick')]) {
  input.onchange = () => {
    const [file] = input.files;
    input.value = '';
    if (file) ingest(file);
  };
}
function shoot() {
  if (!camera.ready || busy) return;
  const hint = lastQuad;
  shotSign = lastQuad && lastSign;
  const shot = camera.capture();
  $('flash').classList.remove('on'); void $('flash').offsetWidth; $('flash').classList.add('on');
  working('撮影しています', () => shot).then(blob => { if (blob) ingest(blob, hint); });
}
$('shoot-live').onclick = shoot;

$('start').onclick = $('retry-live').onclick = async () => {
  prepare();
  try {
    await camera.start();
    source = 'live'; notice = '';
    auto.reset();
  } catch (e) {
    console.warn(e);
    camera.stop();
    source = 'native';
    notice = e?.name === 'NotFoundError' ? 'カメラが見つかりませんでした。'
      : '自動撮影を使えませんでした。カメラを許可すると使えます。今は赤いボタンからiPhoneのカメラで撮れます。';
  }
  render();
};
$('auto').onclick = () => { prefs.auto = !prefs.auto; savePrefs(); auto.reset(); render(); };
$('torch').onclick = async () => {
  try { await camera.setTorch(!torch); torch = !torch; } catch (e) { console.warn(e); notice = 'ライトを点けられませんでした。'; }
  render();
};
document.addEventListener('visibilitychange', () => {
  if (document.hidden || source !== 'live') return;
  torch = false; auto.reset();
  camera.start().catch(() => { source = 'off'; camera.stop(); }).then(render);
});

// 映像から書類を探し続け、枠を重ねる。静止したら自動で撮る。
const HINTS = {
  find: '書類を映してください', closer: 'もう少し近づけてください', whole: '書類全体を入れてください',
  hold: 'そのまま構えてください', next: '次の書類を映してください',
};
const small = document.createElement('canvas');
let misses = 0;
let frame = null;             // 画面に出している枠 (検出の揺れをならしたもの)
let placed = { x: 0, y: 0, w: 1, h: 1 };

// iPhone の Safari は、縦向きのカメラ映像を <video> のままだと小さく描くことがある。
// そこで映像は canvas に自分で描き、枠も同じ計算で重ねて、必ず一致させる。
function paint() {
  requestAnimationFrame(paint);
  const v = $('video'), view = $('view');
  if (source !== 'live' || flow.stage !== 'camera' || document.hidden || !v.videoWidth || busy) return;
  if (v.paused) v.play().catch(() => {});
  const W = view.clientWidth, H = view.clientHeight, dpr = Math.min(2, devicePixelRatio || 1);
  if (!W || !H) return;
  if (view.width !== Math.round(W * dpr) || view.height !== Math.round(H * dpr)) {
    view.width = Math.round(W * dpr); view.height = Math.round(H * dpr);
  }
  // 横幅いっぱいに広げ、上下の操作部に隠れない範囲の中央へ寄せる
  const k = Math.max(W / v.videoWidth, H / v.videoHeight), w = v.videoWidth * k, h = v.videoHeight * k;
  const top = document.getElementById('head').offsetHeight, bottom = H - $('panel').offsetHeight;
  placed = { x: (W - w) / 2, y: Math.min(0, Math.max(H - h, (top + bottom - h) / 2)), w, h };
  $('stage').style.setProperty('--panel', $('panel').offsetHeight + 'px');
  $('stage').style.setProperty('--head', top + 'px');
  const c = view.getContext('2d');
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.drawImage(v, placed.x, placed.y, w, h);
}
requestAnimationFrame(paint);

function showFrame(quad, progress, text) {
  const jump = !frame || !quad || quad.some((p, i) => Math.hypot(p.x - frame[i].x, p.y - frame[i].y) > .1);
  frame = jump ? quad : frame.map((p, i) => ({ x: p.x * .5 + quad[i].x * .5, y: p.y * .5 + quad[i].y * .5 }));
  $('live').firstElementChild.setAttribute('points',
    frame ? frame.map(p => `${placed.x + p.x * placed.w},${placed.y + p.y * placed.h}`).join(' ') : '');
  $('shoot-live').style.setProperty('--p', progress);
  if (hint !== text) { hint = text; $('target-text').textContent = titleText(); }
}
async function look() {
  const watching = () => !busy && !document.hidden && source === 'live' && camera.ready && flow.stage === 'camera'
    && !document.querySelector('dialog[open]');
  if (watching()) {
    const v = $('video'), k = 320 / Math.max(v.videoWidth, v.videoHeight);
    small.width = v.videoWidth * k; small.height = v.videoHeight * k;
    small.getContext('2d').drawImage(v, 0, 0, small.width, small.height);
    const bitmap = await createImageBitmap(small);
    const found = await process('live', { bitmap }, [bitmap]);
    if (watching()) {
      if (found) { lastQuad = found.quad; lastSign = found.sign; misses = 0; } else if (++misses > 2) lastQuad = null;
      if (prefs.auto) {
        const { fire, progress, hint: next } = auto.update(found?.quad ?? null, found?.sign ?? null, performance.now());
        showFrame(lastQuad, progress, HINTS[next]);
        if (fire) shoot();
      } else showFrame(lastQuad, 0, lastQuad ? 'ボタンで撮影できます' : HINTS.find);
    }
  }
}
(async () => { for (;;) { await look().catch(e => console.warn(e)); await new Promise(r => setTimeout(r, 40)); } })();

// ---- ボタン ----

/** 未確定の写真があるときは、どうするかを先に決めてもらう。続けてよければ true。 */
async function settleDraft() {
  if (!flow.draft) return true;
  const answer = await ask('確定していない写真があります', '先にこの写真をどうするか選んでください。', [
    ['keep', '確定してセットに入れる', 'solid'], ['drop', '写真を捨てる', 'danger'], [null, 'やめる', 'quiet']]);
  if (!answer) return false;
  auto.reset(shotSign);
  change(() => answer === 'keep' ? flow.confirmDraft() : flow.abandonDraft());
  return true;
}
/** iPhone のカメラを開く。必ずタップの処理の中で呼ぶ。 */
const openCamera = () => { if (source === 'native') $('native').click(); };

const actions = {
  async retake(page) {
    if (flow.stage === 'review') {
      // iPhone のカメラでは、撮り終えるまで今の写真を残しておく
      if (source === 'native') return openCamera();
      auto.reset();
      change(() => flow.discardDraft());
      return;
    }
    if (!await settleDraft()) return;
    auto.reset();
    change(() => flow.beginRetake(page.id));
    openCamera();
  },
  async adjust(page) {
    try {
      const quad = await editCorners(await loadFile(page.original), page.quad);
      if (quad) await rework(page, { quad });
    } catch (e) { notice = `写真を開けませんでした。(${e.message})`; render(); }
  },
  rotate: page => rework(page, { turns: (page.turns + 1) % 4 }),
  confirm() { notice = ''; auto.reset(shotSign); change(() => flow.confirmDraft()); },
  'confirm-next'() { actions.confirm(); openCamera(); },
  earlier: page => change(() => flow.move(page.id, -1)),
  later: page => change(() => flow.move(page.id, 1)),
  async delete(page) {
    const n = numberOf(flow.indexOf(page.id));
    if (await ask(`${n}枚目を削除しますか？`, '元に戻せません。', [['yes', '削除する', 'danger'], [null, 'やめる', 'quiet']])) {
      change(() => flow.delete(page.id));
    }
  },
  close: () => change(() => flow.closePage()),
};
$('app').addEventListener('click', e => {
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act && !busy) { if (!['adjust'].includes(act)) notice = ''; actions[act](flow.viewedPage ?? flow.draft); }
});
$('color').onclick = () => { colors = !colors; render(); };
$('modes').onclick = e => {
  const mode = e.target.closest('[data-mode]')?.dataset.mode, page = flow.viewedPage ?? flow.draft;
  if (!mode || !page || busy || (page.mode ?? 'photo') === mode) return;
  if (flow.stage === 'review') { prefs.mode = mode; savePrefs(); } // 次に撮る書類にも使う
  rework(page, { mode });
};
$('fingers').onclick = () => {
  const page = flow.viewedPage ?? flow.draft;
  if (page && !busy) rework(page, { wipe: page.wipe === false });
};
$('bend').onclick = () => {
  const page = flow.viewedPage ?? flow.draft;
  if (page && !busy) rework(page, { flatten: !isFlattened(page) });
};
$('cancel-retake').onclick = () => change(() => flow.cancelRetake());
function reset() {
  change(() => { flow.pages = []; flow.anchor = null; flow.viewing = null; flow.abandonDraft(); });
}

// ---- 描画 ----

let shownKey = null;
async function showImage(key) {
  if (key === shownKey) return;
  shownKey = key;
  const img = $('shown'), old = img.src;
  img.removeAttribute('src');
  if (old) URL.revokeObjectURL(old);
  if (!key) return;
  try {
    const blob = await loadFile(key);
    if (shownKey === key) img.src = URL.createObjectURL(blob);
  } catch (e) { notice = e.message; render(); }
}

function renderStrip() {
  const { pages } = flow, items = [];
  const target = flow.retaking ? -1 : flow.insertIndex;
  const button = (cls, label, onclick, ...children) => {
    const b = document.createElement('button');
    b.className = cls; b.setAttribute('aria-label', label); b.onclick = onclick; b.append(...children);
    items.push(b);
    return b;
  };
  const thumb = (key, number, cls, label, onclick) => {
    const img = document.createElement('img'), n = document.createElement('b');
    img.alt = ''; n.textContent = number; showThumb(img, key);
    button('thumb ' + cls, label, onclick, img, n);
  };
  // 確認中の写真は、入る予定の場所に先に並べて見せる
  const draftSlot = number => thumb(flow.draft.thumb, number, flow.viewing ? '' : 'on', `確認中の${number}枚目`,
    () => { notice = ''; change(() => flow.closePage()); });
  for (let i = 0; i <= pages.length; i++) {
    if (flow.draft && i === target) draftSlot(i + 1);
    else {
      button('gap' + (i === target ? ' on' : ''), `${i + 1}枚目として入れる`,
        () => { notice = ''; change(() => flow.insertAt(i)); }, '+').setAttribute('aria-pressed', i === target);
    }
    if (i === pages.length) break;
    const p = pages[i], n = numberOf(i);
    if (flow.draft && p.id === flow.retaking) draftSlot(n);
    else thumb(p.thumb, n, (p.id === flow.viewing ? 'on' : '') + (p.id === flow.retaking ? 'on retaking' : ''), `${n}枚目を開く`,
      () => { notice = ''; change(() => flow.view(p.id)); });
  }
  const strip = $('strip'), left = strip.scrollLeft;
  strip.replaceChildren(...items);
  strip.scrollLeft = left;
  const mark = strip.querySelector('.thumb.on') ?? strip.querySelector('.gap.on');
  if (mark) {
    const x = mark.offsetLeft - strip.offsetLeft;
    if (x < strip.scrollLeft + 40 || x + mark.offsetWidth > strip.scrollLeft + strip.clientWidth - 40) {
      strip.scrollLeft = x - strip.clientWidth / 2 + mark.offsetWidth / 2;
    }
  }
}

/** 画面に見せる番号。確認中の写真を挿入する予定なら、その後ろを 1 つずらして数える。 */
const numberOf = i => i + 1 + (flow.draft && !flow.retaking && i >= flow.insertIndex ? 1 : 0);

function titleText() {
  const page = flow.viewedPage, retake = flow.indexOf(flow.retaking) + 1, n = retake || flow.insertIndex + 1;
  if (page) return `${numberOf(flow.indexOf(page.id))}枚目`;
  if (flow.stage === 'review') return retake ? `${n}枚目をこれに差し替えますか？` : `${n}枚目はこれでいいですか？`;
  if (source === 'live') return `${n}枚目${retake ? 'の撮り直し' : ''}：${hint || HINTS.find}`;
  return retake ? `${n}枚目を撮り直します` : flow.pages.length ? `${n}枚目を撮影します` : '書類をスキャンします';
}

function render() {
  const live = source === 'live', { stage, pages } = flow, page = flow.viewedPage, current = page ?? flow.draft;
  const shooting = stage === 'camera', act = name => document.querySelector(`[data-act=${name}]`);
  if (shooting) colors = false;
  // ① どの書類か ② 何をするか
  $('strip').hidden = !pages.length;
  $('target-text').textContent = titleText();
  act('earlier').hidden = act('later').hidden = !page || pages.length < 2;
  act('earlier').disabled = pages[0] === page;
  act('later').disabled = pages.at(-1) === page;
  // ③ 画像
  $('camera-stage').hidden = !shooting;
  $('image-stage').hidden = shooting;
  $('art').toggleAttribute('hidden', live);
  $('view').toggleAttribute('hidden', !live);
  $('live').toggleAttribute('hidden', !live);
  $('app').classList.toggle('immersive', live && shooting);
  if (live && shooting && $('video').paused && !busy) $('video').play().catch(() => {});
  // ④ 直す
  $('camera-tools').hidden = !shooting;
  $('image-tools').hidden = shooting;
  $('side-native').hidden = source !== 'off';
  $('retry-live').hidden = source !== 'native';
  $('auto').hidden = !live;
  $('auto').lastElementChild.textContent = `自動 ${prefs.auto ? 'オン' : 'オフ'}`;
  $('auto').setAttribute('aria-pressed', prefs.auto);
  $('torch').hidden = !live || !camera.hasTorch;
  $('torch').lastElementChild.textContent = `ライト ${torch ? 'オン' : 'オフ'}`;
  $('torch').setAttribute('aria-pressed', torch);
  const mode = current?.mode ?? 'photo';
  for (const b of $('modes').children) {
    b.setAttribute('aria-pressed', b.dataset.mode === mode);
    if (b.dataset.mode === mode) $('color').lastElementChild.textContent = `色：${b.textContent}`;
  }
  $('modes').hidden = !colors;
  $('color').setAttribute('aria-expanded', colors);
  $('fingers').hidden = !current?.fingers;
  $('fingers').lastElementChild.textContent = current?.wipe === false ? '指を消す' : '指を戻す';
  $('bend').hidden = !current;
  $('bend').lastElementChild.textContent = current && isFlattened(current) ? '反りを戻す' : '反りを直す';
  // ⑤ 決める
  for (const c of document.querySelectorAll('[data-for]')) c.hidden = c.dataset.for !== stage;
  $('start').hidden = source !== 'off';
  $('shoot-native').hidden = source !== 'native';
  $('shoot-live').hidden = !live;
  $('cancel-retake').hidden = !flow.retaking;
  $('finish').hidden = !pages.length || !!flow.retaking;
  $('finish').lastElementChild.textContent = `${pages.length}枚をPDFに`;
  act('confirm-next').hidden = source !== 'native';
  act('confirm').classList.toggle('solid', source !== 'native');
  act('close').textContent = flow.draft ? '確認に戻る' : '撮影に戻る';
  $('notice').textContent = notice; $('notice').hidden = !notice;
  $('shown').alt = page ? `${numberOf(flow.indexOf(page.id))}枚目の補正結果` : '補正結果';
  showImage(shooting ? null : (page ?? flow.draft).corrected);
  renderStrip();
  const used = flow.files();
  for (const [key, url] of urls) if (!used.has(key)) { urls.delete(key); url.then(u => URL.revokeObjectURL(u), () => {}); }
}

// ---- PDF ----

let jpegs = null;

$('finish').onclick = async () => {
  if (!await settleDraft()) return;
  await working('PDFを作っています', async () => {
    jpegs = [];
    for (const p of flow.pages) jpegs.push(new Uint8Array(await (await loadFile(p.corrected)).arrayBuffer()));
    const d = new Date(), z = n => String(n).padStart(2, '0');
    $('filename').value = `スキャン ${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}${z(d.getMinutes())}`;
    $('result-title').textContent = `${flow.pages.length}枚をPDFにします`;
    showSaved(false);
    $('save-status').textContent = '';
    $('result-pages').replaceChildren(...flow.pages.map((p, i) => {
      const img = document.createElement('img');
      img.alt = `${i + 1}枚目`; showThumb(img, p.thumb);
      return img;
    }));
    $('result').showModal();
  });
};
$('result-back').onclick = () => $('result').close();
$('result').onclose = () => { jpegs = null; };

/** 保存できたら、最下段の主ボタンを次の一手に替える。 */
function showSaved(saved) {
  $('save').hidden = $('discard').hidden = saved;
  $('new-set').hidden = $('save-again').hidden = !saved;
}

$('save').onclick = $('save-again').onclick = async e => {
  const status = $('save-status'), button = e.currentTarget;
  const name = $('filename').value.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim() || 'スキャン';
  button.disabled = true;
  status.textContent = '';
  try {
    const paper = document.querySelector('[name=paper]:checked').value;
    await savePDF(new File([buildPDF(jpegs, { paper, title: name })], `${name}.pdf`, { type: 'application/pdf' }));
    showSaved(true);
    status.textContent = 'PDFを渡しました。保存先で開けることを確かめてから、次のセットへ進んでください。';
  } catch (e) {
    status.textContent = e?.name === 'AbortError' ? '保存を取りやめました。セットは残っています。'
      : `PDFを保存できませんでした。セットは残っています。もう一度お試しください。(${e?.message || e?.name})`;
  } finally { button.disabled = false; }
};
$('new-set').onclick = $('discard').onclick = async () => {
  if (await ask('今のセットを空にしますか？', `${flow.pages.length}枚の書類が消えます。元に戻せません。必要ならPDFを保存してから進んでください。`,
    [['yes', '空にして次へ進む', 'danger'], [null, 'やめる', 'quiet']])) { $('result').close(); reset(); }
};

$('unsaved').hidden = storage.persistent;
render();
