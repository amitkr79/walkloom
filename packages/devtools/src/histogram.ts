/**
 * Log-bucketed histogram for latency measurements.
 *
 * Values land in buckets whose bounds grow by a constant ratio, so every
 * quantile is reported within ±(ratio-1)/2 relative error (≈±2.5% at the
 * default 1.05) no matter how many samples arrive. Recording is O(1) and the
 * memory is a few hundred integers, independent of sample count — unlike
 * keeping raw samples for a percentile, which grows without bound. Two
 * histograms with the same parameters merge by adding counts, so per-step
 * profiles roll up into a tour profile exactly.
 */
export class LogHistogram {
  private readonly counts: Uint32Array;
  private readonly logRatio: number;
  private total = 0;
  private sum = 0;
  private minValue = Infinity;
  private maxValue = -Infinity;

  constructor(
    /** Smallest value distinguished; anything below shares the first bucket. */
    readonly min = 0.01,
    /** Largest value tracked; anything above shares the last bucket. */
    readonly max = 600_000,
    readonly ratio = 1.05,
  ) {
    if (!(min > 0 && max > min && ratio > 1)) throw new RangeError('Invalid histogram parameters');
    this.logRatio = Math.log(ratio);
    this.counts = new Uint32Array(Math.ceil(Math.log(max / min) / this.logRatio) + 1);
  }

  get count(): number {
    return this.total;
  }

  get mean(): number {
    return this.total ? this.sum / this.total : 0;
  }

  get minimum(): number {
    return this.total ? this.minValue : 0;
  }

  get maximum(): number {
    return this.total ? this.maxValue : 0;
  }

  private bucket(value: number): number {
    if (value <= this.min) return 0;
    const i = Math.floor(Math.log(value / this.min) / this.logRatio) + 1;
    return Math.min(i, this.counts.length - 1);
  }

  record(value: number): void {
    if (!Number.isFinite(value) || value < 0) return;
    this.counts[this.bucket(value)]!++;
    this.total++;
    this.sum += value;
    if (value < this.minValue) this.minValue = value;
    if (value > this.maxValue) this.maxValue = value;
  }

  /** Value at quantile `q` (0-1): the geometric midpoint of its bucket. */
  quantile(q: number): number {
    if (this.total === 0) return 0;
    const rank = Math.max(1, Math.ceil(Math.min(1, Math.max(0, q)) * this.total));
    let seen = 0;
    for (let i = 0; i < this.counts.length; i++) {
      seen += this.counts[i]!;
      if (seen >= rank) {
        if (i === 0) return Math.min(this.min, this.maxValue);
        const lower = this.min * Math.pow(this.ratio, i - 1);
        const mid = lower * Math.sqrt(this.ratio);
        // Never report outside what was actually observed.
        return Math.min(this.maxValue, Math.max(this.minValue, mid));
      }
    }
    return this.maxValue;
  }

  /** Adds another histogram's samples (same min/max/ratio required). */
  merge(other: LogHistogram): this {
    if (other.min !== this.min || other.max !== this.max || other.ratio !== this.ratio) {
      throw new RangeError('Cannot merge histograms with different parameters');
    }
    for (let i = 0; i < this.counts.length; i++) this.counts[i]! += other.counts[i]!;
    this.total += other.total;
    this.sum += other.sum;
    this.minValue = Math.min(this.minValue, other.minValue);
    this.maxValue = Math.max(this.maxValue, other.maxValue);
    return this;
  }

  summary(): { count: number; mean: number; min: number; p50: number; p95: number; max: number } {
    return {
      count: this.total,
      mean: this.mean,
      min: this.minimum,
      p50: this.quantile(0.5),
      p95: this.quantile(0.95),
      max: this.maximum,
    };
  }
}
