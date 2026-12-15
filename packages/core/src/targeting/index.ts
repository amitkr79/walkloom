export {
  resolveTarget,
  waitForTarget,
  normalizeTarget,
  isVisible,
  WalkLoomTargetError,
  setAITargetResolver,
  setDeepTargeting,
  isDeepTargeting,
} from './resolver';
export type { TargetResult, AITargetResolver } from './resolver';
export {
  deepQuerySelector,
  deepQuerySelectorAll,
  getDeepBoundingClientRect,
  crossFrameAnchor,
  isCrossFrame,
  scrollDeepIntoView,
} from './deep';
