import type { ShapeName } from './types';
import { SeededRandom } from './wobble';

export interface PathOptions {
  radius?: number;
  tailSide?: 'bottom' | 'top' | 'left' | 'right';
  tailPosition?: number;
  tailSize?: number;
}

const DEFAULT_RADIUS = 12;
const BLOB_POINTS = 8;
const KAPPA = 0.5522847498;

export function rectPath(w: number, h: number, r?: number): string {
  if (w <= 0 || h <= 0) return 'M0 0Z';
  const rx = Math.max(0, Math.min(r ?? DEFAULT_RADIUS, w / 2, h / 2));
  return (
    `M${rx} 0` +
    `L${w - rx} 0A${rx} ${rx} 0 0 1 ${w} ${rx}` +
    `L${w} ${h - rx}A${rx} ${rx} 0 0 1 ${w - rx} ${h}` +
    `L${rx} ${h}A${rx} ${rx} 0 0 1 0 ${h - rx}` +
    `L0 ${rx}A${rx} ${rx} 0 0 1 ${rx} 0Z`
  );
}

export function blobPath(w: number, h: number, seed?: number): string {
  const rng = new SeededRandom(seed ?? 42);
  const cx = w / 2;
  const cy = h / 2;
  const rx = w / 2 - 2;
  const ry = h / 2 - 2;
  const jitter = 0.09;

  const points: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < BLOB_POINTS; i++) {
    const angle = (Math.PI * 2 * i) / BLOB_POINTS;
    const rFactor = 1 + rng.nextBipolar() * jitter;
    points.push({
      x: cx + Math.cos(angle) * rx * rFactor,
      y: cy + Math.sin(angle) * ry * rFactor,
    });
  }

  let d = `M${r2(points[0]!.x)} ${r2(points[0]!.y)}`;
  for (let i = 0; i < BLOB_POINTS; i++) {
    const p0 = points[(i - 1 + BLOB_POINTS) % BLOB_POINTS]!;
    const p1 = points[i]!;
    const p2 = points[(i + 1) % BLOB_POINTS]!;
    const p3 = points[(i + 2) % BLOB_POINTS]!;

    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;

    d += `C${r2(cp1x)} ${r2(cp1y)} ${r2(cp2x)} ${r2(cp2y)} ${r2(p2.x)} ${r2(p2.y)}`;
  }
  return d + 'Z';
}

export function speechBubblePath(w: number, h: number, opts?: PathOptions): string {
  if (w <= 0 || h <= 0) return 'M0 0Z';
  const r = Math.max(0, Math.min(opts?.radius ?? DEFAULT_RADIUS, w / 2, h / 2));
  const side = opts?.tailSide ?? 'bottom';
  const pos = Math.max(0, Math.min(1, opts?.tailPosition ?? 0.5));
  const ts = Math.max(0, opts?.tailSize ?? 10);
  const half = Math.min(ts / 2, Math.max(0, (side === 'top' || side === 'bottom' ? w : h) / 2 - r));

  // Bubble body fills [0..w, 0..h]; the tail extends outward by `ts` (inside
  // Floating UI's offset gap) so tooltip text/buttons never overlap the tail.
  let d = `M${r} 0`;

  // Top edge
  if (side === 'top' && half > 0) {
    const tx = clamp(w * pos, r + half, w - r - half);
    d += `L${tx - half} 0L${tx} ${-ts}L${tx + half} 0`;
  }
  d += `L${w - r} 0A${r} ${r} 0 0 1 ${w} ${r}`;

  // Right edge
  if (side === 'right' && half > 0) {
    const ty = clamp(h * pos, r + half, h - r - half);
    d += `L${w} ${ty - half}L${w + ts} ${ty}L${w} ${ty + half}`;
  }
  d += `L${w} ${h - r}A${r} ${r} 0 0 1 ${w - r} ${h}`;

  // Bottom edge
  if (side === 'bottom' && half > 0) {
    const tx = clamp(w * pos, r + half, w - r - half);
    d += `L${tx + half} ${h}L${tx} ${h + ts}L${tx - half} ${h}`;
  }
  d += `L${r} ${h}A${r} ${r} 0 0 1 0 ${h - r}`;

  // Left edge
  if (side === 'left' && half > 0) {
    const ty = clamp(h * pos, r + half, h - r - half);
    d += `L0 ${ty + half}L${-ts} ${ty}L0 ${ty - half}`;
  }
  d += `L0 ${r}A${r} ${r} 0 0 1 ${r} 0Z`;

  return d;
}

function clamp(v: number, min: number, max: number): number {
  return min > max ? (min + max) / 2 : Math.max(min, Math.min(max, v));
}

export function handDrawnRectPath(w: number, h: number): string {
  return `M0 0L${w} 0L${w} ${h}L0 ${h}Z`;
}

export function shieldPath(w: number, h: number): string {
  const cx = w / 2;
  const inset = w * 0.03;
  const shoulderY = h * 0.11;
  const waistY = h * 0.72;
  return (
    `M${cx} 2` +
    `L${w - inset} ${shoulderY}` +
    `L${w - inset - 2} ${waistY}` +
    `Q${w - inset - 6} ${h * 0.91} ${cx} ${h - 2}` +
    `Q${inset + 6} ${h * 0.91} ${inset + 2} ${waistY}` +
    `L${inset} ${shoulderY}Z`
  );
}

export function ellipsePath(w: number, h: number): string {
  const cx = w / 2;
  const cy = h / 2;
  const rx = cx;
  const ry = cy;
  const kx = rx * KAPPA;
  const ky = ry * KAPPA;
  return (
    `M${cx} 0` +
    `C${cx + kx} 0 ${w} ${cy - ky} ${w} ${cy}` +
    `C${w} ${cy + ky} ${cx + kx} ${h} ${cx} ${h}` +
    `C${cx - kx} ${h} 0 ${cy + ky} 0 ${cy}` +
    `C0 ${cy - ky} ${cx - kx} 0 ${cx} 0Z`
  );
}

function r2(v: number): number {
  return Math.round(v * 100) / 100;
}

export const shapeGenerators: Record<
  ShapeName,
  (w: number, h: number, opts?: PathOptions) => string
> = {
  rect: (w, h, opts) => rectPath(w, h, opts?.radius),
  blob: (w, h) => blobPath(w, h),
  speechBubble: speechBubblePath,
  handDrawnRect: handDrawnRectPath,
  shield: shieldPath,
  ellipse: ellipsePath,
};
