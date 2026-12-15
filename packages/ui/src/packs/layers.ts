import type { WalkLoomPack } from './types';

/*
 * Kept apart from the pack registry (./resolve), which imports every pack:
 * the renderer needs these, and must not make all packs reachable.
 */

export const REDUCED_MOTION_FALLBACK: Pick<WalkLoomPack, 'motion' | 'camera'> = {
  motion: {
    enter: { keyframes: [{ opacity: 0 }, { opacity: 1 }], duration: 120, easing: 'ease' },
    exit: { keyframes: [{ opacity: 1 }, { opacity: 0 }], duration: 80, easing: 'ease' },
  },
  camera: { spotlightTransition: { duration: 0 }, pushIn: 0 },
};

export function resolveMotionLayers(pack: WalkLoomPack): Pick<WalkLoomPack, 'motion' | 'camera'> {
  if (prefersReducedMotion()) {
    return pack.reducedMotion
      ? {
          motion: pack.reducedMotion.motion ?? REDUCED_MOTION_FALLBACK.motion,
          camera: pack.reducedMotion.camera ?? REDUCED_MOTION_FALLBACK.camera,
        }
      : REDUCED_MOTION_FALLBACK;
  }
  return { motion: pack.motion, camera: pack.camera };
}

function prefersReducedMotion(): boolean {
  if (typeof matchMedia !== 'function') return false;
  return matchMedia('(prefers-reduced-motion: reduce)').matches;
}
