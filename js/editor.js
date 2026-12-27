// 四隅を指で直す画面。適用なら新しい四隅、やめたら null を返す。
import { FULL_QUAD, clamp, isValidQuad } from './geometry.js';

const $ = id => document.getElementById(id);
const NAMES = ['左上', '右上', '右下', '左下'];
const ZOOM = 2.6;

export async function editCorners(blob, initial) {
  const dialog = $('editor'), area = $('edit-area'), img = $('edit-image'), loupe = $('loupe');
  const polygon = $('edit-shape').firstElementChild, url = URL.createObjectURL(blob);
  let quad = initial.map(p => ({ ...p })), box = { x: 0, y: 0, w: 1, h: 1 };
  img.src = url;
  try { await img.decode(); } catch (e) { URL.revokeObjectURL(url); throw e; }

  const corners = NAMES.map((name, i) => {
    const b = document.createElement('button');
    b.className = 'corner';
    b.setAttribute('aria-label', `${name}の角 (矢印キーでも動かせます)`);
    let grab = null;
    b.onpointerdown = e => {
      b.setPointerCapture(e.pointerId);
      grab = { x: e.clientX - quad[i].x * box.w, y: e.clientY - quad[i].y * box.h };
      magnify(i);
    };
    b.onpointermove = e => { if (grab) { move(i, (e.clientX - grab.x) / box.w, (e.clientY - grab.y) / box.h); magnify(i); } };
    b.onpointerup = b.onpointercancel = () => { grab = null; loupe.hidden = true; };
    b.onkeydown = e => {
      const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (d) { e.preventDefault(); move(i, quad[i].x + d[0] * .004, quad[i].y + d[1] * .004); }
    };
    area.append(b);
    return b;
  });

  function move(i, x, y) { quad[i] = { x: clamp(x, 0, 1), y: clamp(y, 0, 1) }; draw(); }
  const place = p => ({ x: box.x + p.x * box.w, y: box.y + p.y * box.h });

  function draw() {
    const at = quad.map(place);
    polygon.setAttribute('points', at.map(p => `${p.x},${p.y}`).join(' '));
    corners.forEach((b, i) => { b.style.left = at[i].x + 'px'; b.style.top = at[i].y + 'px'; });
    const ok = isValidQuad(quad);
    $('edit-apply').disabled = !ok;
    $('edit-hint').textContent = ok ? '丸を書類の角に合わせてください' : '角の位置が入れ替わっています';
  }
  function magnify(i) {
    const r = 58, p = quad[i];
    loupe.hidden = false;
    loupe.style.left = place(p).x > area.clientWidth / 2 ? '12px' : 'auto';
    loupe.style.right = place(p).x > area.clientWidth / 2 ? 'auto' : '12px';
    loupe.style.backgroundImage = `url(${url})`;
    loupe.style.backgroundSize = `${box.w * ZOOM}px ${box.h * ZOOM}px`;
    loupe.style.backgroundPosition = `${r - p.x * box.w * ZOOM}px ${r - p.y * box.h * ZOOM}px`;
  }
  function layout() {
    const pad = 28, W = area.clientWidth - pad * 2, H = area.clientHeight - pad * 2;
    const k = Math.min(W / img.naturalWidth, H / img.naturalHeight);
    const w = img.naturalWidth * k, h = img.naturalHeight * k;
    box = { x: pad + (W - w) / 2, y: pad + (H - h) / 2, w, h };
    Object.assign(img.style, { left: box.x + 'px', top: box.y + 'px', width: w + 'px', height: h + 'px' });
    draw();
  }

  dialog.showModal();
  layout();
  const watcher = new ResizeObserver(layout);
  watcher.observe(area);
  return new Promise(resolve => {
    const finish = value => {
      watcher.disconnect();
      corners.forEach(b => b.remove());
      loupe.hidden = true; loupe.style.backgroundImage = '';
      img.removeAttribute('src');
      URL.revokeObjectURL(url);
      dialog.oncancel = null;
      dialog.close();
      resolve(value);
    };
    $('edit-cancel').onclick = () => finish(null);
    $('edit-full').onclick = () => { quad = FULL_QUAD.map(p => ({ ...p })); draw(); };
    $('edit-apply').onclick = () => finish(quad);
    dialog.oncancel = e => { e.preventDefault(); finish(null); };
  });
}
