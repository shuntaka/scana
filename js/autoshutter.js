// 自動シャッターの判断。
// 手持ちの揺れは必ずあるので、「静止したか」ではなく「同じ書類に向け続けているか」を見る。
// 揺れが大きいときはゲージが少し戻るだけで、ゼロには戻さない。
import { quadArea } from './geometry.js';
import { similarity } from './detect.js';

const HOLD = 800;       // ゲージが満ちるまでの時間 (ms)
const STEADY = .07;     // 平均の位置からこの範囲 (画面に対する割合) なら構えているとみなす
const CALM = .045;      // 撮る瞬間に許す、直前の検出からの動き (写真のぶれ防止)
const JUMP = .16;       // これ以上ずれたら、別の場所を見ている
const DRAIN = .5;       // 条件を外れている間にゲージが戻る速さ
const LOST = 700;       // これだけ書類が見えなければ、入れ替え中とみなす
const SAME = .6;        // 中身の近さがこれ以上なら同じ書類
const MIN_AREA = .13;

const shift = (a, b) => Math.max(...a.map((p, i) => Math.hypot(p.x - b[i].x, p.y - b[i].y)));

export class AutoShutter {
  constructor() { this.reset(); }

  /** 次の撮影に備える。done に撮り終えた書類の特徴を渡すと、別の書類になるまで撮らない。 */
  reset(done = null) {
    this.done = done;
    this.different = 0;
    this.lostAt = null;
    this.base = this.last = null;
    this.away = 0;
    this.charge = 0;
    this.time = null;
  }

  /** 検出結果 (四隅と中身の特徴) を 1 回分渡す。{ fire, progress, hint } を返す。 */
  update(quad, sign, now) {
    const dt = Math.min(250, now - (this.time ?? now));
    this.time = now;
    if (quad) this.lostAt = null; else this.lostAt ??= now;
    const lost = !quad && now - this.lostAt >= LOST;

    if (this.done) {
      this.different = quad && similarity(sign, this.done) < SAME ? this.different + 1 : 0;
      if (this.different < 3 && !lost) return { fire: false, progress: 0, hint: 'next' };
      this.done = null;
    }
    const result = (fire, hint) => ({ fire, progress: Math.min(1, this.charge / HOLD), hint });
    const drain = hint => { this.charge = Math.max(0, this.charge - dt * DRAIN); return result(false, hint); };

    if (!quad) {
      if (lost) { this.base = this.last = null; this.charge = 0; }
      return drain(this.charge > 0 ? 'hold' : 'find');
    }
    const step = this.last ? shift(quad, this.last) : 0;
    this.last = quad;
    if (!this.base) this.base = quad;
    const off = shift(quad, this.base);
    if (off > JUMP) {
      // 1 回だけの誤検出は無視し、続いたら新しい場所に切り替える
      if (++this.away < 3) return drain('hold');
      this.base = quad; this.charge = 0;
    }
    this.away = 0;
    this.base = this.base.map((p, i) => ({ x: p.x * .6 + quad[i].x * .4, y: p.y * .6 + quad[i].y * .4 }));
    if (quadArea(quad) < MIN_AREA) return drain('closer');
    if (quad.filter(p => p.x < .004 || p.y < .004 || p.x > .996 || p.y > .996).length > 1) return drain('whole');
    if (off > STEADY) return drain('hold');
    this.charge += dt;
    if (this.charge < HOLD || step > CALM) return result(false, 'hold');
    this.charge = 0;
    return { fire: true, progress: 1, hint: 'hold' };
  }
}
