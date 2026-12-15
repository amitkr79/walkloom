export { solveSpring } from './spring';
export type { SpringSolution } from './spring';

export {
  COMPOSITOR_PROPS,
  prefersReducedMotion,
  sanitizeKeyframes,
  ensureKeyframes,
  removeMotionStyles,
  resolveTiming,
  compileAnimation,
} from './compiler';
export type { ResolvedTiming, CompiledAnimation } from './compiler';

export { animations, defineAnimation, composeAnimations } from './presets';
export type { AnimationPair, PresetOptions } from './presets';

export { applyStagger, startEnterMotion, startExitMotion, getSpecTiming } from './runtime';
export type { ResolvedMotion } from './runtime';
