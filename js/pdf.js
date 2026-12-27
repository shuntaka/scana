// JPEG をそのまま埋め込む最小限の PDF 書き出し (再圧縮による劣化がない)。

const A4 = [595.28, 841.89];

export function jpegInfo(bytes) {
  let i = 2;
  while (i + 9 < bytes.length) {
    if (bytes[i] !== 0xff) { i++; continue; }
    const m = bytes[i + 1];
    if (m === 0xff) { i++; continue; }
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      return { height: bytes[i + 5] << 8 | bytes[i + 6], width: bytes[i + 7] << 8 | bytes[i + 8], components: bytes[i + 9] };
    }
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd8)) { i += 2; continue; }
    i += 2 + (bytes[i + 2] << 8 | bytes[i + 3]);
  }
  throw new Error('JPEG として読めない画像です');
}

/** paper: 'a4' = A4 に収める (向きは自動) / 'image' = 書類の形のまま。 */
export function pageLayout(w, h, paper) {
  const landscape = w > h;
  const long = A4[1];
  if (paper === 'image') {
    const k = long / Math.max(w, h);
    return { page: [w * k, h * k], rect: [0, 0, w * k, h * k] };
  }
  const page = landscape ? [A4[1], A4[0]] : [...A4];
  const k = Math.min(page[0] / w, page[1] / h), rw = w * k, rh = h * k;
  return { page, rect: [(page[0] - rw) / 2, (page[1] - rh) / 2, rw, rh] };
}

const n = v => String(+v.toFixed(3));
const utf16 = s => '<FEFF' + Array.from({ length: s.length }, (_, i) => s.charCodeAt(i).toString(16).padStart(4, '0')).join('') + '>';

/** jpegs: Uint8Array の配列 → PDF の Blob */
export function buildPDF(jpegs, { paper = 'a4', title = '' } = {}) {
  const enc = new TextEncoder(), parts = [], offsets = [];
  let length = 0;
  const push = d => { const b = typeof d === 'string' ? enc.encode(d) : d; parts.push(b); length += b.length; };
  const object = (id, ...body) => { offsets[id] = length; push(`${id} 0 obj\n`); body.forEach(push); push('\nendobj\n'); };

  push('%PDF-1.4\n');
  push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
  const pageId = i => 4 + i * 3;
  object(1, '<< /Type /Catalog /Pages 2 0 R >>');
  object(2, `<< /Type /Pages /Count ${jpegs.length} /Kids [${jpegs.map((_, i) => `${pageId(i)} 0 R`).join(' ')}] >>`);
  object(3, `<< /Title ${utf16(title)} /Producer (Scana) >>`);
  jpegs.forEach((jpeg, i) => {
    const { width, height, components } = jpegInfo(jpeg), id = pageId(i);
    const { page, rect: [x, y, w, h] } = pageLayout(width, height, paper);
    const draw = `q ${n(w)} 0 0 ${n(h)} ${n(x)} ${n(y)} cm /Im Do Q`;
    object(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${n(page[0])} ${n(page[1])}] /Contents ${id + 1} 0 R /Resources << /XObject << /Im ${id + 2} 0 R >> >> >>`);
    object(id + 1, `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`);
    object(id + 2, `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /${components === 1 ? 'DeviceGray' : 'DeviceRGB'} /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`, jpeg, '\nendstream');
  });
  const xref = length;
  push(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
  for (let i = 1; i < offsets.length; i++) push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  push(`trailer\n<< /Size ${offsets.length} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts, { type: 'application/pdf' });
}
