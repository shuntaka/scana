// 撮影 → 確認 → セットへ、の流れと「セット」の中身。画面にも保存先にも依存しない。
//
// page = { id, original, corrected, thumb, quad, turns, ... }  (original などは保存済み画像の鍵)

export class Workflow {
  constructor(state = {}) {
    this.pages = state.pages ?? [];
    /** 次の書類は「この id のページの前」に入る。null なら末尾。 */
    this.anchor = state.anchor ?? null;
    /** 撮り直し中のページ。新しい写真を確定するまで元のページは残る。 */
    this.retaking = state.retaking ?? null;
    /** 撮影済みで、まだ確定していないページ。 */
    this.draft = state.draft ?? null;
    this.viewing = null;
  }

  toJSON() {
    const { pages, anchor, retaking, draft } = this;
    return { pages, anchor, retaking, draft };
  }

  get stage() { return this.viewing ? 'page' : this.draft ? 'review' : 'camera'; }
  get viewedPage() { return this.find(this.viewing); }
  get insertIndex() {
    const i = this.indexOf(this.anchor);
    return i < 0 ? this.pages.length : i;
  }
  indexOf(id) { return this.pages.findIndex(p => p.id === id); }
  find(id) { return this.pages.find(p => p.id === id) ?? null; }

  setDraft(page) { this.draft = page; this.viewing = null; }

  /** 確認画面の「撮り直す」。入れる場所や撮り直し対象はそのまま。 */
  discardDraft() { this.draft = null; }

  /** 途中の写真をやめて、撮り直し対象も忘れる。 */
  abandonDraft() { this.draft = null; this.retaking = null; }

  confirmDraft() {
    if (!this.draft) return null;
    const i = this.indexOf(this.retaking);
    let page = this.draft;
    if (i >= 0) {
      page = { ...page, id: this.pages[i].id };
      this.pages[i] = page;
    } else {
      this.pages.splice(this.insertIndex, 0, page);
    }
    this.draft = null; this.retaking = null; this.viewing = null;
    return page;
  }

  /** index 番目の前 (index === 枚数 なら末尾) に、次の書類を入れる。 */
  insertAt(index) {
    this.anchor = this.pages[index]?.id ?? null;
    this.retaking = null; this.viewing = null;
  }

  view(id) { if (this.find(id)) this.viewing = id; }
  closePage() { this.viewing = null; }

  beginRetake(id) {
    if (!this.find(id) || this.draft) return false;
    this.retaking = id; this.viewing = null;
    return true;
  }
  cancelRetake() { this.retaking = null; }

  delete(id) {
    const i = this.indexOf(id);
    if (i < 0) return;
    if (this.anchor === id) this.anchor = this.pages[i + 1]?.id ?? null;
    if (this.retaking === id) this.retaking = null;
    if (this.viewing === id) this.viewing = null;
    this.pages.splice(i, 1);
  }

  move(id, offset) {
    const from = this.indexOf(id), to = from + offset;
    if (from < 0 || to < 0 || to >= this.pages.length) return;
    if (this.anchor === id) this.anchor = this.pages[from + 1]?.id ?? null;
    const [page] = this.pages.splice(from, 1);
    this.pages.splice(to, 0, page);
  }

  /** 四隅や向きを直した結果を反映する。 */
  update(id, changes) {
    if (this.draft?.id === id) { this.draft = { ...this.draft, ...changes }; return; }
    const i = this.indexOf(id);
    if (i >= 0) this.pages[i] = { ...this.pages[i], ...changes };
  }

  /** 今の状態が必要としている画像の鍵。 */
  files() {
    const all = this.draft ? [...this.pages, this.draft] : this.pages;
    return new Set(all.flatMap(p => [p.original, p.corrected, p.thumb]));
  }
}
