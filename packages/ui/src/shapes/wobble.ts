import type { WobbleConfig } from './types';

const DEFAULT_INTENSITY = 0.5;
const DEFAULT_SEED = 42;
const MAX_OFFSET = 3;
const SEGMENT_LENGTH = 20;

// LCG parameters from Numerical Recipes.
const LCG_A = 1664525;
const LCG_C = 1013904223;
const LCG_M = 0x100000000;

export class SeededRandom {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0;
  }

  next(): number {
    this.state = (LCG_A * this.state + LCG_C) % LCG_M;
    return this.state / LCG_M;
  }

  nextBipolar(): number {
    return this.next() * 2 - 1;
  }
}

interface PathCommand {
  type: string;
  values: number[];
}

const NUM_RE = /-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g;

function parseCommands(d: string): PathCommand[] {
  const commands: PathCommand[] = [];
  const re = /([MLHVCSQTAZmlhvcsqtaz])([^MLHVCSQTAZmlhvcsqtaz]*)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(d)) !== null) {
    const type = match[1]!;
    const raw = match[2]!.trim();
    const values = raw.length > 0 ? (raw.match(NUM_RE) ?? []).map(Number) : [];
    commands.push({ type, values });
  }
  return commands;
}

function serializeCommands(commands: PathCommand[]): string {
  return commands
    .map((c) => {
      if (c.values.length === 0) return c.type;
      const nums = c.values.map((v) => Math.round(v * 100) / 100);
      return `${c.type}${nums.join(' ')}`;
    })
    .join('');
}

function distance(x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  return Math.sqrt(dx * dx + dy * dy);
}

function perpendicular(x1: number, y1: number, x2: number, y2: number): [number, number] {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.sqrt(dx * dx + dy * dy);
  if (len === 0) return [0, 1];
  return [-dy / len, dx / len];
}

function subdivideAndOffset(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  rng: SeededRandom,
  intensity: number,
): PathCommand[] {
  const dist = distance(x1, y1, x2, y2);
  const segments = Math.max(1, Math.round(dist / SEGMENT_LENGTH));
  const [px, py] = perpendicular(x1, y1, x2, y2);
  const offset = intensity * MAX_OFFSET;

  const result: PathCommand[] = [];
  for (let i = 1; i <= segments; i++) {
    const t = i / segments;
    let x = x1 + (x2 - x1) * t;
    let y = y1 + (y2 - y1) * t;
    // Don't offset the final point (it must stay at the target).
    if (i < segments) {
      const r = rng.nextBipolar() * offset;
      x += px * r;
      y += py * r;
    }
    result.push({ type: 'L', values: [x, y] });
  }
  return result;
}

export function wobblePath(pathData: string, config: WobbleConfig): string {
  const intensity = config.intensity ?? DEFAULT_INTENSITY;
  if (intensity <= 0) return pathData;

  const seed = config.seed ?? DEFAULT_SEED;
  const rng = new SeededRandom(seed);
  const commands = parseCommands(pathData);

  let curX = 0;
  let curY = 0;
  let startX = 0;
  let startY = 0;
  const result: PathCommand[] = [];

  for (const cmd of commands) {
    const { type, values } = cmd;
    const isRel = type >= 'a' && type <= 'z';
    const upper = type.toUpperCase();
    switch (upper) {
      case 'M': {
        for (let i = 0; i + 1 < values.length; i += 2) {
          const tx = (isRel && result.length > 0 ? curX : 0) + values[i]!;
          const ty = (isRel && result.length > 0 ? curY : 0) + values[i + 1]!;
          if (i === 0) {
            curX = tx;
            curY = ty;
            startX = curX;
            startY = curY;
            result.push({ type: 'M', values: [curX, curY] });
          } else {
            result.push(...subdivideAndOffset(curX, curY, tx, ty, rng, intensity));
            curX = tx;
            curY = ty;
          }
        }
        break;
      }

      case 'L': {
        for (let i = 0; i + 1 < values.length; i += 2) {
          const tx = (isRel ? curX : 0) + values[i]!;
          const ty = (isRel ? curY : 0) + values[i + 1]!;
          result.push(...subdivideAndOffset(curX, curY, tx, ty, rng, intensity));
          curX = tx;
          curY = ty;
        }
        break;
      }

      case 'H': {
        for (const v of values) {
          const tx = (isRel ? curX : 0) + v;
          result.push(...subdivideAndOffset(curX, curY, tx, curY, rng, intensity));
          curX = tx;
        }
        break;
      }

      case 'V': {
        for (const v of values) {
          const ty = (isRel ? curY : 0) + v;
          result.push(...subdivideAndOffset(curX, curY, curX, ty, rng, intensity));
          curY = ty;
        }
        break;
      }

      case 'C': {
        const offset = intensity * MAX_OFFSET * 0.5;
        for (let i = 0; i + 5 < values.length; i += 6) {
          const ox = isRel ? curX : 0;
          const oy = isRel ? curY : 0;
          const abs = [
            ox + values[i]!,
            oy + values[i + 1]!,
            ox + values[i + 2]!,
            oy + values[i + 3]!,
            ox + values[i + 4]!,
            oy + values[i + 5]!,
          ];
          const wobbled = abs.map((v) => v + rng.nextBipolar() * offset);
          // Keep final point exact.
          wobbled[4] = abs[4]!;
          wobbled[5] = abs[5]!;
          result.push({ type: 'C', values: wobbled });
          curX = abs[4]!;
          curY = abs[5]!;
        }
        break;
      }

      case 'Q': {
        const offset = intensity * MAX_OFFSET * 0.5;
        for (let i = 0; i + 3 < values.length; i += 4) {
          const ox = isRel ? curX : 0;
          const oy = isRel ? curY : 0;
          const abs = [
            ox + values[i]!,
            oy + values[i + 1]!,
            ox + values[i + 2]!,
            oy + values[i + 3]!,
          ];
          const wobbled = abs.map((v) => v + rng.nextBipolar() * offset);
          wobbled[2] = abs[2]!;
          wobbled[3] = abs[3]!;
          result.push({ type: 'Q', values: wobbled });
          curX = abs[2]!;
          curY = abs[3]!;
        }
        break;
      }

      case 'A': {
        for (let i = 0; i + 6 < values.length; i += 7) {
          const tx = (isRel ? curX : 0) + values[i + 5]!;
          const ty = (isRel ? curY : 0) + values[i + 6]!;
          result.push({
            type: 'A',
            values: [
              values[i]!,
              values[i + 1]!,
              values[i + 2]!,
              values[i + 3]!,
              values[i + 4]!,
              tx,
              ty,
            ],
          });
          curX = tx;
          curY = ty;
        }
        break;
      }

      case 'Z':
        result.push({ type: 'Z', values: [] });
        curX = startX;
        curY = startY;
        break;

      default:
        result.push(cmd);
    }
  }

  return serializeCommands(result);
}

export function doubleStrokePath(pathData: string, config: WobbleConfig): string {
  const seed = (config.seed ?? DEFAULT_SEED) + 1000;
  const intensity = (config.intensity ?? DEFAULT_INTENSITY) * 0.8;
  return wobblePath(pathData, { ...config, seed, intensity });
}

export function wobblePoints(
  points: Array<[number, number]>,
  config: Required<WobbleConfig>,
): Array<[number, number]> {
  if (config.intensity <= 0) return points;
  const rng = new SeededRandom(config.seed);
  const offset = config.intensity * MAX_OFFSET;
  return points.map(([x, y]) => [x + rng.nextBipolar() * offset, y + rng.nextBipolar() * offset]);
}
