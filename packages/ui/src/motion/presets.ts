import type { AnimationSpec, SpringConfig, StaggerConfig } from '../packs/types';
import { resolveTiming, sanitizeKeyframes } from './compiler';

export interface AnimationPair {
  enter: AnimationSpec | AnimationSpec[];
  hold?: AnimationSpec | AnimationSpec[];
  exit: AnimationSpec | AnimationSpec[];
  stagger?: number | StaggerConfig;
}

export interface PresetOptions {
  duration?: number;
  easing?: string;
  spring?: SpringConfig;
}

function pair(
  from: string,
  toExit: string,
  opts: PresetOptions = {},
  defaultDur?: number,
): AnimationPair {
  return {
    enter: {
      keyframes: [
        { opacity: 0, transform: from },
        { opacity: 1, transform: 'none' },
      ],
      duration: opts.duration ?? defaultDur,
      easing: opts.easing,
      spring: opts.spring,
      fill: 'both',
    },
    exit: {
      keyframes: [
        { opacity: 1, transform: 'none' },
        { opacity: 0, transform: toExit },
      ],
      duration: opts.duration ?? 180,
      easing: 'ease-in',
      fill: 'forwards',
    },
  };
}

export const animations = {
  fade(opts: PresetOptions = {}): AnimationPair {
    const d = opts.duration ?? 200;
    return {
      enter: {
        keyframes: [{ opacity: 0 }, { opacity: 1 }],
        duration: d,
        easing: opts.easing ?? 'ease',
        fill: 'both',
      },
      exit: {
        keyframes: [{ opacity: 1 }, { opacity: 0 }],
        duration: Math.round(d * 0.75),
        easing: 'ease-in',
        fill: 'forwards',
      },
    };
  },

  slide(
    direction: 'up' | 'down' | 'left' | 'right' = 'up',
    opts: PresetOptions & { distance?: number } = {},
  ): AnimationPair {
    const d = opts.distance ?? 12;
    const out = Math.round(d * 0.6);
    const axis = direction === 'left' || direction === 'right' ? 'X' : 'Y';
    const sign = direction === 'up' || direction === 'left' ? 1 : -1;
    return pair(`translate${axis}(${sign * d}px)`, `translate${axis}(${-sign * out}px)`, opts);
  },

  scale(opts: PresetOptions & { from?: number } = {}): AnimationPair {
    const s = `scale(${opts.from ?? 0.9})`;
    return pair(s, s, opts);
  },

  flip(opts: PresetOptions & { axis?: 'x' | 'y'; angle?: number } = {}): AnimationPair {
    const fn = opts.axis === 'y' ? 'rotateY' : 'rotateX';
    const a = opts.angle ?? 12;
    return pair(
      `perspective(600px) ${fn}(-${a}deg)`,
      `perspective(600px) ${fn}(${a}deg)`,
      opts,
      280,
    );
  },

  springPop(spring: SpringConfig = { stiffness: 320, damping: 16 }): AnimationPair {
    return pair('scale(0.84) translateY(8px)', 'scale(0.92)', { spring, duration: undefined });
  },

  bounce(spring: SpringConfig = { stiffness: 380, damping: 12 }): AnimationPair {
    return animations.springPop(spring);
  },

  pulse(opts: { scale?: number; duration?: number } = {}): AnimationSpec {
    const s = opts.scale ?? 1.03;
    return {
      keyframes: [
        { transform: 'scale(1)' },
        { transform: `scale(${s})` },
        { transform: 'scale(1)' },
      ],
      duration: opts.duration ?? 2200,
      easing: 'ease-in-out',
      iterations: Infinity,
      fill: 'none',
    };
  },

  float(opts: { distance?: number; duration?: number } = {}): AnimationSpec {
    const d = opts.distance ?? 4;
    return {
      keyframes: [
        { transform: 'translateY(0)' },
        { transform: `translateY(${-d}px)` },
        { transform: 'translateY(0)' },
      ],
      duration: opts.duration ?? 2600,
      easing: 'ease-in-out',
      iterations: Infinity,
      fill: 'none',
    };
  },
};

const sanitizeSpec = (s: AnimationSpec): AnimationSpec => ({
  ...s,
  keyframes: sanitizeKeyframes(s.keyframes),
});
const sanitizeSpecs = (s: AnimationSpec | AnimationSpec[]) =>
  Array.isArray(s) ? s.map(sanitizeSpec) : sanitizeSpec(s);

/** Validates a custom `AnimationSpec` or `AnimationPair` to compositor-only properties. */
export function defineAnimation<T extends AnimationSpec | AnimationPair>(input: T): T {
  if ('keyframes' in input) return sanitizeSpec(input) as T;
  return {
    ...input,
    enter: sanitizeSpecs(input.enter),
    ...(input.hold ? { hold: sanitizeSpecs(input.hold) } : {}),
    exit: sanitizeSpecs(input.exit),
  } as T;
}

function getOffsets(kfs: Keyframe[]): number[] {
  const n = kfs.length;
  return kfs.map((kf, i) =>
    typeof kf.offset === 'number' ? kf.offset : n === 1 ? 1 : i / (n - 1),
  );
}

function sampleSpec(
  spec: AnimationSpec,
  offsets: number[],
  u: number,
): { opacity?: number; transform?: string } {
  const kfs = spec.keyframes;
  if (u <= offsets[0]! || kfs.length === 1 || u >= offsets[offsets.length - 1]!) {
    const edge = kfs[u <= offsets[0]! && kfs.length > 1 ? 0 : kfs.length - 1]!;
    return {
      opacity: typeof edge.opacity === 'number' ? edge.opacity : undefined,
      transform: typeof edge.transform === 'string' ? edge.transform : undefined,
    };
  }
  let idx = 0;
  while (idx < offsets.length - 2 && offsets[idx + 1]! < u) idx++;
  const a = kfs[idx]!;
  const b = kfs[idx + 1]!;
  const span = offsets[idx + 1]! - offsets[idx]!;
  const local = span > 0 ? (u - offsets[idx]!) / span : 0;
  const tf = local < 0.5 ? a.transform : b.transform;
  return {
    opacity:
      typeof a.opacity === 'number' && typeof b.opacity === 'number'
        ? a.opacity + (b.opacity - a.opacity) * local
        : typeof a.opacity === 'number'
          ? a.opacity
          : undefined,
    transform: typeof tf === 'string' ? tf : undefined,
  };
}

/** Composes multiple `AnimationSpec`s into a single unified CSS-keyframe spec. */
export function composeAnimations(...specs: AnimationSpec[]): AnimationSpec {
  const active = specs.filter((s) => s.keyframes.length > 0);
  if (active.length === 0) return { keyframes: [] };
  if (active.length === 1) return sanitizeSpec(active[0]!);

  const meta = active.map((spec) => ({
    spec: sanitizeSpec(spec),
    dur: resolveTiming(spec).duration,
    offsets: getOffsets(spec.keyframes),
  }));
  const totalDur = Math.max(...meta.map((m) => m.dur), 1);

  const union = new Set<number>([0, 1]);
  for (const m of meta) {
    for (const o of m.offsets) union.add(Math.min(1, Math.max(0, o * (m.dur / totalDur))));
  }

  const keyframes: Keyframe[] = Array.from(union)
    .sort((a, b) => a - b)
    .map((u) => {
      let opacity = 1;
      let hasOp = false;
      const tfs: string[] = [];
      let sawNone = false;
      for (const m of meta) {
        const s = sampleSpec(m.spec, m.offsets, Math.min(1, u * (totalDur / Math.max(m.dur, 1))));
        if (s.opacity !== undefined) {
          opacity *= s.opacity;
          hasOp = true;
        }
        if (s.transform) {
          if (s.transform === 'none') sawNone = true;
          else tfs.push(s.transform);
        }
      }
      const kf: Keyframe = { offset: Number(u.toFixed(4)) };
      if (hasOp) kf.opacity = Math.max(0, Math.min(1, Number(opacity.toFixed(4))));
      if (tfs.length > 0) kf.transform = tfs.join(' ');
      else if (sawNone) kf.transform = 'none';
      return kf;
    });

  const first = active[0]!;
  return {
    keyframes,
    duration: totalDur,
    ...(first.spring
      ? { spring: first.spring }
      : { easing: first.easing ?? 'cubic-bezier(0.4, 0, 0.2, 1)' }),
    fill: first.fill ?? 'both',
  };
}
