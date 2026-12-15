import type { PlatformAdapter, TargetConfig, PlatformRect } from '@walkloom/core';
import type { ViewRegistry } from './registry';

export interface NativeMeasureFn {
  (ref: unknown): Promise<PlatformRect>;
}

export interface NativeScrollFn {
  (
    ref: unknown,
    options?: { padding?: number; behavior?: 'smooth' | 'instant' },
  ): void | Promise<void>;
}

export interface NativePlatformConfig {
  registry: ViewRegistry;
  measure?: NativeMeasureFn;
  scrollTo?: NativeScrollFn;
}

function targetName(target: string | TargetConfig): string | undefined {
  if (typeof target === 'string') return target;
  return target.tour ?? target.testId ?? target.selector;
}

/**
 * Creates a {@link PlatformAdapter} backed by a React Native
 * {@link ViewRegistry}. Pass this as `WalkLoomConfig.platform` alongside
 * `headless: true`.
 *
 * Target resolution looks up the view name in the registry (registered via
 * the `useTourTarget` hook or the `TourTarget` component). The returned ref
 * is passed through to `scrollTo` and `measure`.
 */
export function createNativePlatform(config: NativePlatformConfig): PlatformAdapter {
  const { registry } = config;

  return {
    resolveTarget(target) {
      const name = targetName(target);
      if (!name) return null;
      if (!registry.has(name)) return null;
      const ref = registry.get(name);
      return ref?.current ?? null;
    },

    scrollTo: config.scrollTo
      ? (element, options) => config.scrollTo!(element, options)
      : undefined,

    measure: config.measure ? (element) => config.measure!(element) : undefined,
  };
}
