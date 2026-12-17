import { WalkLoomEngine } from './engine';
import type { WalkLoomConfig } from './types';

export { WalkLoomEngine, WalkLoomEngine as WalkLoom };
export { EventEmitter } from './events';
export {
  resolveTarget,
  waitForTarget,
  setAITargetResolver,
  isVisible,
  WalkLoomTargetError,
  setDeepTargeting,
  isDeepTargeting,
} from './targeting';
export { ConditionEngine } from './conditions';
export { PersistenceManager } from './storage';
export { KeyboardManager } from './keyboard';

export type {
  Placement,
  StepType,
  OverlayClickBehavior,
  StorageType,
  TriggerType,
  TourStatus,
  TourEndReason,
  StepStatus,
  TargetMethod,
  TargetConfig,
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
  LocaleConfig,
  TourContext,
  WalkLoomConfig,
  TourState,
  PlatformAdapter,
  PlatformRect,
} from './types';
export type { TourEventMap } from './events';

/**
 * Creates a tour engine configured strictly in headless mode (`headless: true`)
 * for custom UIs, React/Vue/Svelte renderers, or non-DOM targets.
 */
export function createHeadlessTour(config: Omit<WalkLoomConfig, 'headless'>): WalkLoomEngine {
  return new WalkLoomEngine({ ...config, headless: true });
}
