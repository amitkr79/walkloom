import { useCallback, useEffect, useRef, useState } from 'react';
import type { WalkLoomEngine } from '@walkloom/core';
import { scrollToTop, type ScrollSource } from './scroll';

interface GlobalPrepSlot {
  ownerId: symbol;
  cancel: () => void;
}

const PREP_LOCK_KEY = Symbol.for('walkloom.native.prepLock');

function prepSlot(): { current: GlobalPrepSlot | null } {
  const g = globalThis as { [PREP_LOCK_KEY]?: { current: GlobalPrepSlot | null } };
  return (g[PREP_LOCK_KEY] ??= { current: null });
}

/**
 * Cancels whichever screen is currently preparing to start a tour across the
 * entire app (even across duplicated bundles via `globalThis`).
 */
export function cancelGlobalTourPreparation(): void {
  const slot = prepSlot();
  const prev = slot.current;
  slot.current = null;
  prev?.cancel();
}

export interface TourPreparationOptions {
  /**
   * Current route string (e.g. from React Navigation or Expo Router
   * `segments.join('/')`). Changing routes during the grace period cancels a
   * pending start; changing routes while active stops the tour.
   */
  currentRoute?: string;
  /**
   * Screen/tab focus state (e.g. `useIsFocused()` from React Navigation).
   * When `focused` flips to `false`, pending preparation and any active tour
   * owned by this hook are cancelled immediately.
   */
  focused?: boolean;
  /**
   * Cancel any previous screen's pending preparation (and stop its active tour)
   * when this screen calls `prepareAndStart()`. Prevents overlapping tours on
   * rapid tab switching. Default `true`.
   */
  exclusive?: boolean;
  /** Time window after start where route change cancels preparation. Default 1000. */
  gracePeriodMs?: number;
  /** Debounce window for route-change detection. Default 200. */
  routeDebounceMs?: number;
  /** Wait for blocking overlay to mount before scrolling. Default 150. */
  overlayRenderDelayMs?: number;
  /** Wait after `scrollToTop` before starting the engine. Default 500. */
  scrollSettleDelayMs?: number;
  /** Hard safety cap so `isPreparing` can never get stuck. Default 2500. */
  safetyTimeoutMs?: number;
  /** Optional scroll container to reset to top before starting. */
  scrollSource?: ScrollSource;
}

export interface UseTourPreparationReturn {
  /** True while blocking touches and scrolling to top before step 0 appears. */
  isPreparing: boolean;
  /**
   * Starts the tour through the battle-tested two-phase sequence:
   * 1. Exclusively claims the global preparation lock (cancelling any previous
   *    tab's pending prep and stopping its active tour when `exclusive` is true).
   * 2. Immediately sets `isPreparing = true` so `TourOverlay` blocks touches.
   * 3. After `overlayRenderDelayMs`, scrolls the screen to top (if provided).
   * 4. After `scrollSettleDelayMs`, invokes `engine.start(fromStep)`.
   */
  prepareAndStart: (opts?: { fromStep?: number; scrollSource?: ScrollSource }) => void;
  /** Cancels any pending preparation and stops the engine. */
  cancel: () => void;
}

/**
 * Global preparation controller usable outside React (and in unit tests).
 * Guarantees that only one screen can prepare or start a tour at a time across
 * rapid tab switches.
 */
export function createTourPreparationController(
  engine: WalkLoomEngine,
  options: Pick<
    TourPreparationOptions,
    | 'exclusive'
    | 'overlayRenderDelayMs'
    | 'scrollSettleDelayMs'
    | 'safetyTimeoutMs'
    | 'scrollSource'
  > & { onPreparingChange?: (preparing: boolean) => void } = {},
) {
  const {
    exclusive = true,
    overlayRenderDelayMs = 150,
    scrollSettleDelayMs = 500,
    safetyTimeoutMs = 2500,
    scrollSource,
    onPreparingChange,
  } = options;

  const ownerId = Symbol('walkloom.prepOwner');
  let preparing = false;
  let pendingStart = false;
  let startTimestamp = 0;
  let overlayTimer: ReturnType<typeof setTimeout> | null = null;
  let settleTimer: ReturnType<typeof setTimeout> | null = null;
  let safetyTimer: ReturnType<typeof setTimeout> | null = null;

  const setPreparing = (next: boolean) => {
    if (preparing === next) return;
    preparing = next;
    onPreparingChange?.(next);
  };

  const clearTimers = () => {
    if (overlayTimer !== null) {
      clearTimeout(overlayTimer);
      overlayTimer = null;
    }
    if (settleTimer !== null) {
      clearTimeout(settleTimer);
      settleTimer = null;
    }
    if (safetyTimer !== null) {
      clearTimeout(safetyTimer);
      safetyTimer = null;
    }
  };

  const releaseGlobalSlot = () => {
    const slot = prepSlot();
    if (slot.current?.ownerId === ownerId) {
      slot.current = null;
    }
  };

  const cancel = () => {
    clearTimers();
    pendingStart = false;
    startTimestamp = 0;
    setPreparing(false);
    releaseGlobalSlot();
    const status = engine.getState().status;
    if (status === 'active' || status === 'paused') {
      void engine.stop('replaced');
    }
  };

  const prepareAndStart = (opts?: { fromStep?: number; scrollSource?: ScrollSource }) => {
    if (exclusive) {
      const slot = prepSlot();
      const prev = slot.current;
      if (prev && prev.ownerId !== ownerId) {
        slot.current = null;
        prev.cancel();
      }
      slot.current = { ownerId, cancel };
    }

    clearTimers();
    pendingStart = true;
    startTimestamp = Date.now();
    setPreparing(true);

    const source = opts?.scrollSource ?? scrollSource;

    safetyTimer = setTimeout(() => {
      safetyTimer = null;
      if (pendingStart && engine.getState().status !== 'active') {
        pendingStart = false;
        startTimestamp = 0;
        setPreparing(false);
        releaseGlobalSlot();
      }
    }, safetyTimeoutMs);

    overlayTimer = setTimeout(() => {
      overlayTimer = null;
      if (!pendingStart) return;
      const scrolled = source ? scrollToTop(source, { animated: true }) : false;
      const wait = scrolled ? scrollSettleDelayMs : 0;

      settleTimer = setTimeout(() => {
        settleTimer = null;
        if (!pendingStart) return;
        if (exclusive && prepSlot().current?.ownerId !== ownerId) {
          pendingStart = false;
          setPreparing(false);
          return;
        }
        pendingStart = false;
        setPreparing(false);
        void engine.start(opts?.fromStep);
      }, wait);
    }, overlayRenderDelayMs);
  };

  return {
    get isPreparing() {
      return preparing;
    },
    get isPending() {
      return pendingStart;
    },
    get startTimestamp() {
      return startTimestamp;
    },
    prepareAndStart,
    cancel,
    destroy: () => {
      clearTimers();
      pendingStart = false;
      setPreparing(false);
      releaseGlobalSlot();
    },
  };
}

/**
 * Router-agnostic preparation, exclusive global lock & focus-guard hook
 * extracted from Rahi Seva's `TourGuideProvider` and hardened for rapid tab
 * switching.
 */
export function useTourPreparation(
  engine: WalkLoomEngine,
  options: TourPreparationOptions = {},
): UseTourPreparationReturn {
  const {
    currentRoute,
    focused,
    exclusive = true,
    gracePeriodMs = 1000,
    routeDebounceMs = 200,
    overlayRenderDelayMs = 150,
    scrollSettleDelayMs = 500,
    safetyTimeoutMs = 2500,
    scrollSource,
  } = options;

  const [isPreparing, setIsPreparing] = useState(false);
  const previousRouteRef = useRef(currentRoute);
  const routeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const controllerRef = useRef<ReturnType<typeof createTourPreparationController> | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = createTourPreparationController(engine, {
      exclusive,
      overlayRenderDelayMs,
      scrollSettleDelayMs,
      safetyTimeoutMs,
      scrollSource,
      onPreparingChange: setIsPreparing,
    });
  }
  const controller = controllerRef.current;

  const cancel = useCallback(() => controller.cancel(), [controller]);
  const prepareAndStart = useCallback(
    (opts?: { fromStep?: number; scrollSource?: ScrollSource }) => {
      if (focused === false) return;
      controller.prepareAndStart(opts);
    },
    [controller, focused],
  );

  // Focus-guard: leaving a tab cancels pending preparation and stops its active tour.
  useEffect(() => {
    if (focused === false) {
      controller.cancel();
    }
  }, [focused, controller]);

  // Route-change cancellation with debounce + grace period.
  useEffect(() => {
    if (currentRoute === undefined) return;
    if (previousRouteRef.current === undefined) {
      previousRouteRef.current = currentRoute;
      return;
    }
    if (currentRoute === previousRouteRef.current) return;

    if (routeTimerRef.current !== null) clearTimeout(routeTimerRef.current);

    routeTimerRef.current = setTimeout(() => {
      routeTimerRef.current = null;
      if (currentRoute === previousRouteRef.current) return;
      previousRouteRef.current = currentRoute;

      const elapsed = Date.now() - controller.startTimestamp;
      const isActive = engine.getState().status === 'active';
      if ((controller.isPending || controller.isPreparing) && elapsed < gracePeriodMs) {
        controller.cancel();
      } else if (isActive) {
        controller.cancel();
      }
    }, routeDebounceMs);

    return () => {
      if (routeTimerRef.current !== null) {
        clearTimeout(routeTimerRef.current);
        routeTimerRef.current = null;
      }
    };
  }, [currentRoute, gracePeriodMs, routeDebounceMs, controller, engine]);

  useEffect(() => {
    return () => {
      if (routeTimerRef.current !== null) {
        clearTimeout(routeTimerRef.current);
        routeTimerRef.current = null;
      }
      controller.destroy();
    };
  }, [controller]);

  return { isPreparing, prepareAndStart, cancel };
}
