import { hash32 } from '../hash';

/*
 * Mergeable sketches. Every structure here combines associatively, so
 * summaries built in different tabs, days or exports add up to the same
 * answer as one pass over all events, and stay small and JSON-serializable.
 */

const P = 10;
const M = 1024; // 1 << P registers: ~3.25% standard error

const toB64 = (bytes: ArrayLike<number>) => btoa(String.fromCharCode(...Array.from(bytes)));
const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/**
 * HyperLogLog distinct counter (Flajolet et al.) with linear-counting small-range
 * correction. Merging is a per-register max, so unique users add up correctly
 * across days and segments without storing ids.
 */
export class HyperLogLog {
  constructor(readonly registers = new Uint8Array(M)) {}

  add(value: string): void {
    const h = hash32(value);
    const i = h >>> (32 - P);
    // Leading zeros of the remaining 22 bits, +1; the sentinel bit caps the rank at 23.
    const rank = Math.clz32((h << P) | (1 << (P - 1))) + 1;
    if (rank > this.registers[i]!) this.registers[i] = rank;
  }

  merge(other: HyperLogLog): this {
    const r = this.registers;
    other.registers.forEach((v, i) => {
      if (v > r[i]!) r[i] = v;
    });
    return this;
  }

  count(): number {
    let sum = 0;
    let zeros = 0;
    for (const v of this.registers) {
      sum += 2 ** -v;
      if (v === 0) zeros++;
    }
    if (zeros === M) return 0;
    const raw = ((0.7213 / (1 + 1.079 / M)) * M * M) / sum;
    return Math.round(raw <= 2.5 * M && zeros > 0 ? M * Math.log(M / zeros) : raw);
  }

  /** Base64; sparse (2 bytes per set register) while under half full, dense otherwise. */
  serialize(): string {
    const sparse: number[] = [];
    this.registers.forEach((v, i) => {
      if (v) sparse.push((i << 5) | v);
    });
    if (sparse.length * 2 < M) return `s${toB64(sparse.flatMap((x) => [x >> 8, x & 255]))}`;
    return `d${toB64(this.registers)}`;
  }

  static parse(s?: string): HyperLogLog {
    const hll = new HyperLogLog();
    if (!s) return hll;
    const bytes = fromB64(s.slice(1));
    if (s[0] === 'd') hll.registers.set(bytes.subarray(0, M));
    else
      for (let k = 0; k + 1 < bytes.length; k += 2) {
        const x = (bytes[k]! << 8) | bytes[k + 1]!;
        hll.registers[x >> 5] = x & 31;
      }
    return hll;
  }
}

/** Sparse log-bucketed histogram: bucket -> count. */
export type Histogram = Record<string, number>;

const GAMMA = 1.15; // relative error bound (γ-1)/(γ+1) ≈ 7%
const LOG_GAMMA = 0.13976194237515863; // Math.log(GAMMA), folded so bundlers can drop it

/**
 * Records `value` (e.g. ms) in a DDSketch-style log histogram: bucket k covers
 * (γ^(k-1), γ^k], so a day of step timings is a few dozen integers and
 * quantiles keep bounded relative error after any number of merges.
 */
export function histAdd(h: Histogram, value: number, n = 1): void {
  const b = value <= 1 ? 0 : Math.ceil(Math.log(value) / LOG_GAMMA);
  h[b] = (h[b] ?? 0) + n;
}

export function histMerge(into: Histogram, from: Histogram): Histogram {
  for (const k in from) into[k] = (into[k] ?? 0) + from[k]!;
  return into;
}

/** Approximate `q`-quantile (0-1), or null for an empty histogram. */
export function histQuantile(h: Histogram, q: number): number | null {
  const keys = Object.keys(h)
    .map(Number)
    .sort((a, b) => a - b);
  let total = 0;
  for (const k of keys) total += h[k]!;
  if (total === 0) return null;
  const rank = q * (total - 1);
  let seen = 0;
  for (const k of keys) {
    seen += h[k]!;
    if (seen > rank) return k === 0 ? 1 : Math.round((2 * GAMMA ** k) / (GAMMA + 1));
  }
  return null;
}

/** Keeps only the `cap` largest entries of a count map (in place). */
export function keepTop(counts: Record<string, number>, cap: number): void {
  const keys = Object.keys(counts);
  if (keys.length <= cap) return;
  keys.sort((a, b) => counts[b]! - counts[a]!);
  for (const k of keys.slice(cap)) delete counts[k];
}
