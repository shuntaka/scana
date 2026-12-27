// アプリ内カメラ (許可されないときや、他のアプリの中で開いたページでは使えないことがある)。
export class Camera {
  constructor(video) { this.video = video; this.stream = null; this.starting = null; }

  get ready() { return !!this.stream && this.video.videoWidth > 0; }

  start() {
    const track = this.stream?.getVideoTracks()[0];
    if (track?.readyState === 'live' && !track.muted) {
      return this.video.play().catch(() => {});
    }
    return this.starting ??= this.#open().finally(() => { this.starting = null; });
  }

  async #open() {
    if (!navigator.mediaDevices?.getUserMedia) throw new DOMException('', 'NotSupportedError');
    this.stop();
    // iPhone の Safari は縦長の指定だと正しく働かないため、必ず横長で頼む (表示は自動で縦になる)
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } },
    });
    this.video.srcObject = this.stream;
    await this.video.play();
  }

  get #track() { return this.stream?.getVideoTracks()[0]; }
  get hasTorch() { return !!this.#track?.getCapabilities?.().torch; }
  async setTorch(on) { await this.#track?.applyConstraints({ advanced: [{ torch: on }] }); }

  stop() {
    this.stream?.getTracks().forEach(t => t.stop());
    this.stream = null;
    this.video.srcObject = null;
  }

  /** できれば静止画として、だめなら映像の 1 コマとして撮る。 */
  async capture() {
    const { video } = this, w = video.videoWidth, h = video.videoHeight;
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    canvas.getContext('2d').drawImage(video, 0, 0, w, h);
    const frame = new Promise((resolve, reject) =>
      canvas.toBlob(b => b ? resolve(b) : reject(new Error('写真を取り出せませんでした')), 'image/jpeg', .95));
    return await this.#still(w, h).catch(() => null) ?? frame;
  }

  async #still(w, h) {
    if (!('ImageCapture' in window)) return null;
    const photo = new ImageCapture(this.stream.getVideoTracks()[0]).takePhoto();
    const blob = await Promise.race([photo, new Promise((_, no) => setTimeout(no, 2500))]);
    const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
    // 画面で見えていた向き・範囲と食い違う写真や、映像より粗い写真は使わない
    const ok = Math.abs((bmp.width / bmp.height) / (w / h) - 1) < .03 && bmp.width >= w;
    bmp.close();
    return ok ? blob : null;
  }
}
