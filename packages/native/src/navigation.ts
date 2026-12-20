/**
 * Router-agnostic navigation adapters for cross-screen React Native tours.
 *
 * Works with React Navigation (`navigationRef`), Expo Router (`router`), or any
 * custom navigator — zero hard dependency on either router library.
 */
import type { StepConfig } from '@walkloom/core';
import type { ViewRegistry } from './registry';

export interface NavigationAdapter {
  /** Navigates to a screen/route name (with optional params). */
  navigate(screen: string, params?: Record<string, unknown>): void | Promise<void>;
  /** Returns the currently active screen/route name if known. */
  getCurrentRoute?(): string | undefined;
}

export interface ReactNavigationRefLike {
  isReady(): boolean;
  navigate(name: string, params?: Record<string, unknown>): void;
  getCurrentRoute?(): { name?: string } | undefined;
}

export interface ExpoRouterLike {
  push?(href: string | { pathname: string; params?: Record<string, unknown> }): void;
  navigate?(href: string | { pathname: string; params?: Record<string, unknown> }): void;
}

/** Adapts a React Navigation `createNavigationContainerRef()`. */
export function createReactNavigationAdapter(
  navigationRef: ReactNavigationRefLike,
): NavigationAdapter {
  return {
    navigate(screen, params) {
      if (!navigationRef.isReady()) return;
      navigationRef.navigate(screen, params);
    },
    getCurrentRoute() {
      return navigationRef.isReady() ? navigationRef.getCurrentRoute?.()?.name : undefined;
    },
  };
}

/** Adapts Expo Router's `router` object (no direct import needed). */
export function createExpoRouterAdapter(
  router: ExpoRouterLike,
  getCurrentRoute?: () => string | undefined,
): NavigationAdapter {
  return {
    navigate(screen, params) {
      const target = params ? { pathname: screen, params } : screen;
      if (typeof router.navigate === 'function') {
        router.navigate(target);
      } else if (typeof router.push === 'function') {
        router.push(target);
      }
    },
    getCurrentRoute,
  };
}

export interface StepWithScreen extends StepConfig {
  /** Logical screen scope / route name to navigate to before showing this step. */
  screen?: string;
  /** Optional route params forwarded to `adapter.navigate(screen, params)`. */
  screenParams?: Record<string, unknown>;
  /** Wait (ms) after triggering navigation before resolving the target. Default 0. */
  navigateDelayMs?: number;
}

/**
 * Attaches automatic screen navigation and `ViewRegistry.setActiveScope()`
 * updates to steps that declare a `screen` property. Preserves any existing
 * `onBeforeShow` hook.
 */
export function attachStepNavigation(
  steps: readonly StepWithScreen[],
  adapter: NavigationAdapter,
  registry?: ViewRegistry,
): StepConfig[] {
  return steps.map((step) => {
    const { screen, screenParams, navigateDelayMs = 0, onBeforeShow, ...rest } = step;
    if (!screen) return step;

    return {
      ...rest,
      onBeforeShow: async (resolved) => {
        registry?.setActiveScope(screen);
        const current = adapter.getCurrentRoute?.();
        if (current !== screen) {
          await adapter.navigate(screen, screenParams);
          if (navigateDelayMs > 0) {
            await new Promise((r) => setTimeout(r, navigateDelayMs));
          }
        }
        return onBeforeShow?.(resolved);
      },
    };
  });
}
