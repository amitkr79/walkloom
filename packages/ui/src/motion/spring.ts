import type { SpringConfig } from '../packs/types';

export interface SpringSolution {
  /** Settled duration in milliseconds. */
  duration: number;
  /** CSS `linear(...)` timing function string. */
  easing: string;
  /** Evaluates normalized progress `y(t)` for `t in [0, 1]`. */
  sample: (progress: number) => number;
}

const CACHE = new Map<string, SpringSolution>();

function evalSpring(t: number, k: number, c: number, m: number, v0: number): number {
  const w0 = Math.sqrt(k / m);
  const zeta = c / (2 * Math.sqrt(k * m));

  if (zeta < 1 - 1e-6) {
    const wd = w0 * Math.sqrt(1 - zeta * zeta);
    return (
      1 - Math.exp(-zeta * w0 * t) * (Math.cos(wd * t) + ((zeta * w0 - v0) / wd) * Math.sin(wd * t))
    );
  }
  if (zeta <= 1 + 1e-6) {
    return 1 - Math.exp(-w0 * t) * (1 + (w0 - v0) * t);
  }
  const g = w0 * Math.sqrt(zeta * zeta - 1);
  const r1 = -w0 * zeta + g;
  const r2 = -w0 * zeta - g;
  const c2 = (-v0 - r1) / (r2 - r1);
  return 1 - ((1 - c2) * Math.exp(r1 * t) + c2 * Math.exp(r2 * t));
}

/**
 * Solves a damped harmonic oscillator analytically, finds its exact settling
 * duration, and compiles a pruned CSS `linear(...)` timing curve.
 */
export function solveSpring(config: SpringConfig = {}): SpringSolution {
  const k = Math.max(1, config.stiffness ?? 260);
  const c = Math.max(0.1, config.damping ?? 20);
  const m = Math.max(0.01, config.mass ?? 1);
  const v0 = config.velocity ?? 0;

  const key = `${k}|${c}|${m}|${v0}`;
  const cached = CACHE.get(key);
  if (cached) return cached;

  const w0 = Math.sqrt(k / m);
  const zeta = c / (2 * Math.sqrt(k * m));
  const decay =
    zeta <= 1 + 1e-6 ? zeta * w0 : Math.abs(-w0 * zeta + w0 * Math.sqrt(zeta * zeta - 1));
  const tMax = Math.min(2, Math.max(0.25, 7.5 / Math.max(0.1, decay)));

  let settled = 0.12;
  for (let t = tMax; t >= 0.12; t -= 0.01) {
    if (Math.abs(1 - evalSpring(t, k, c, m, v0)) > 0.001) {
      settled = Math.min(2, t + 0.02);
      break;
    }
  }

  const samples = 36;
  const raw: Array<[number, number]> = [];
  for (let i = 0; i < samples; i++) {
    const p = i / (samples - 1);
    raw.push([p, i === 0 ? 0 : i === samples - 1 ? 1 : evalSpring(p * settled, k, c, m, v0)]);
  }

  // Prune nearly collinear stops so smooth spring tails collapse to minimal CSS.
  const stops: string[] = ['0'];
  let lastP = 0;
  let lastY = 0;
  for (let i = 1; i < samples - 1; i++) {
    const [p, y] = raw[i]!;
    const [np, ny] = raw[i + 1]!;
    const interp = lastY + ((ny - lastY) * (p - lastP)) / (np - lastP);
    if (Math.abs(y - interp) > 0.002) {
      stops.push(`${Number(y.toFixed(4))} ${Number((p * 100).toFixed(1))}%`);
      lastP = p;
      lastY = y;
    }
  }
  stops.push('1');

  const solution: SpringSolution = {
    duration: Math.round(settled * 1000),
    easing: `linear(${stops.join(', ')})`,
    sample: (p) => (p <= 0 ? 0 : p >= 1 ? 1 : evalSpring(p * settled, k, c, m, v0)),
  };

  if (CACHE.size >= 64) CACHE.delete(CACHE.keys().next().value!);
  CACHE.set(key, solution);
  return solution;
}
