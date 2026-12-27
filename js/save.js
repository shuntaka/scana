// 作った PDF を端末に渡す。
// iPhone のホーム画面から開いたときは通常のダウンロードが働かないことがあるため、
// 指で操作する端末では共有メニュー (「"ファイル"に保存」など) を開く。

export async function savePDF(file) {
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try { return await navigator.share({ files: [file] }); }
    catch (e) { if (e?.name === 'AbortError') throw e; console.warn('共有できないためダウンロードします', e); }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file); a.download = file.name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
