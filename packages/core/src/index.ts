// Core engine
export { WalkLoomEngine } from './engine';

// Convenience alias
export { WalkLoomEngine as WalkLoom } from './engine';

// Subsystems
export { EventEmitter } from './events';
export {
  resolveTarget,
  waitForTarget,
  setAITargetResolver,
  isVisible,
  WalkLoomTargetError,
  // Shadow DOM and same-origin iframe targeting
  setDeepTargeting,
  isDeepTargeting,
  deepQuerySelector,
  deepQuerySelectorAll,
  getDeepBoundingClientRect,
  crossFrameAnchor,
  isCrossFrame,
  scrollDeepIntoView,
} from './targeting';
export { computeStepPosition, createAutoUpdater, virtualElement } from './positioning';
export {
  OverlayManager,
  getTopLayerAncestor,
  supportsPopover,
  acquireTopLayerContainer,
  releaseTopLayerContainer,
} from './overlay';
export { scrollToElement, lockScroll } from './scroll';
export { KeyboardManager } from './keyboard';
export { PersistenceManager } from './storage';
export { registerStorageKey } from './privacy/registry';
export { ConditionEngine } from './conditions';
export { AnimationController } from './animation';
export {
  announce,
  announceStepChange,
  announceTourStart,
  announceTourComplete,
  announceTourSkipped,
  cleanupLiveRegion,
  setStepAriaAttributes,
} from './accessibility';

// Optional modules ship as subpath entries to keep the main bundle small:
//   @walkloom/core/multipage, /triggers, /i18n, /ssr, /a11y

// Types
export type {
  Placement,
  StepType,
  AnimationType,
  OverlayClickBehavior,
  StorageType,
  TriggerType,
  AIMode,
  TourStatus,
  TourEndReason,
  StepFocusTarget,
  ScrollIntoViewOption,
  StepStatus,
  TargetMethod,
  TargetConfig,
  SpotlightConfig,
  MediaConfig,
  ActionConfig,
  StepCondition,
  PositionConfig,
  StepConfig,
  ResolvedStep,
  StepRenderContext,
  StepRenderer,
  TourProgress,
  BehaviorConfig,
  PersistenceConfig,
  TriggerConfig,
  TriggerStateStorage,
  BranchConfig,
  AnimationConfig,
  LocaleConfig,
  TourContext,
  WalkLoomConfig,
  TourState,
  ComputedPosition,
  OverlayState,
  OverlayConfig,
  RoutePattern,
  VirtualElement,
  PlatformAdapter,
  PlatformRect,
  ElementsInput,
  StepBehaviorOptions,
  TargetMissingCause,
  TargetMissingPolicy,
} from './types';

export type { CameraConfig } from './overlay';
export type { TourEventMap } from './events';
export type { TargetResult, AITargetResolver } from './targeting';
export type { KeyboardConfig, KeyboardAction, KeyboardCallbacks } from './keyboard';
export type { TourProgressData, StorageAdapter } from './storage';
export type { ScrollOptions } from './scroll';
export type { RectInit } from './positioning';
export type { ConditionResult, BranchResult } from './conditions';
export type { AnimationOptions, TransitionResult } from './animation';
export type { A11yConfig } from './accessibility';

// Action steps (advance when the user does the thing)
export { normalizeAction, actionEventName } from './actions';

export { setGlobalNonce, getGlobalNonce } from './nonce';
