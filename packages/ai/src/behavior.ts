import type { WalkLoomEngine } from '@walkloom/core';
import type { UserSignal } from './providers';

export interface BehaviorTrackingOptions {
  /** Clicks needed inside the window to count as a rage click (default 3). */
  rageClickCount?: number;
  /** Rage-click time window in ms (default 700). */
  rageClickWindow?: number;
  /** Max distance in px between clicks of one burst (default 30). */
  rageClickRadius?: number;
  /** No pointer/key activity for this long emits `idle` (default 15000ms). */
  idleTimeout?: number;
  /** Radius (px) around target considered hovering/hesitating (default 40). */
  hesitationRadius?: number;
  /** Hover duration near target without clicking before emitting `hesitation` (default 2500ms). */
  hesitationDuration?: number;
  /** Target click within this ms after `step:show` marks a proactive/expert click (default 1200ms). */
  expertClickWindowMs?: number;
}

interface Click {
  t: number;
  x: number;
  y: number;
}

/**
 * Derives behavior signals (dwell, skips, back nav, rage clicks, mouse hesitation,
 * scroll reversals, proactive target clicks, idle, and tab visibility) from a
 * running tour. All listeners are passive and cleaned up by the returned disposer.
 */
export function trackBehavior(
  engine: WalkLoomEngine,
  record: (signal: UserSignal) => void,
  options: BehaviorTrackingOptions = {},
): () => void {
  const rageCount = options.rageClickCount ?? 3;
  const rageWindow = options.rageClickWindow ?? 700;
  const rageRadiusSq = (options.rageClickRadius ?? 30) ** 2;
  const idleTimeout = options.idleTimeout ?? 15_000;
  const hesitationRadius = options.hesitationRadius ?? 40;
  const hesitationDuration = options.hesitationDuration ?? 2_500;
  const expertClickWindow = options.expertClickWindowMs ?? 1_200;

  const stepIndex = () => engine.getState().currentStepIndex;
  const emit = (type: UserSignal['type'], value: unknown) =>
    record({ type, value, timestamp: Date.now(), stepIndex: stepIndex() });

  let lastIndex = -1;
  let stepShownAt = 0;
  let hesitationTimer: ReturnType<typeof setTimeout> | undefined;
  /** One hesitation signal per step; repeats would inflate the classifier's counts. */
  let hesitatedThisStep = false;
  let lastMoveCheck = -Infinity;
  let scrollDistance = 0;
  let lastScrollY = typeof window !== 'undefined' ? window.scrollY : 0;
  let lastScrollDir = 0;
  let scrollReversals = 0;

  const clearHesitation = () => {
    if (hesitationTimer !== undefined) {
      clearTimeout(hesitationTimer);
      hesitationTimer = undefined;
    }
  };

  const flushScroll = () => {
    if (scrollDistance > 120) {
      emit('scroll', { distancePx: Math.round(scrollDistance), reversals: scrollReversals });
    }
    scrollDistance = 0;
    scrollReversals = 0;
  };

  const disposers = [
    engine.on('step:complete', ({ dwellTime }) => {
      clearHesitation();
      flushScroll();
      emit('dwell', dwellTime);
    }),
    engine.on('step:show', ({ stepIndex: index }) => {
      clearHesitation();
      hesitatedThisStep = false;
      stepShownAt = Date.now();
      if (lastIndex >= 0 && index < lastIndex) emit('back', lastIndex - index);
      lastIndex = index;
    }),
    engine.on('tour:skip', ({ atStep }) => {
      clearHesitation();
      flushScroll();
      emit('skip', atStep);
    }),
    engine.on('tour:complete', ({ duration }) => {
      clearHesitation();
      flushScroll();
      emit('complete', duration);
    }),
  ];

  const clicks: Click[] = [];
  const onClick = (e: MouseEvent) => {
    clearHesitation();
    const now = e.timeStamp || Date.now();
    clicks.push({ t: now, x: e.clientX, y: e.clientY });
    while (clicks.length && now - clicks[0]!.t > rageWindow) clicks.shift();
    const near = clicks.filter(
      (c) => (c.x - e.clientX) ** 2 + (c.y - e.clientY) ** 2 <= rageRadiusSq,
    ).length;
    if (near >= rageCount) {
      emit('rage-click', near);
      clicks.length = 0;
    } else if (engine.isActive) {
      const target = engine.currentStep?.element;
      const elapsed = Date.now() - stepShownAt;
      if (target && e.target instanceof Node && target.contains(e.target)) {
        emit('click', {
          proactive: elapsed <= expertClickWindow,
          latencyMs: Math.max(0, elapsed),
        });
      }
    }
    resetIdle();
  };

  const onPointerMove = (e: PointerEvent) => {
    resetIdle();
    if (!engine.isActive || hesitatedThisStep) return;
    // pointermove fires at display rate; sampling ~20Hz keeps layout reads off the hot path.
    const now = e.timeStamp || Date.now();
    if (now - lastMoveCheck < 50) return;
    lastMoveCheck = now;
    const target = engine.currentStep?.element;
    if (!target || typeof target.getBoundingClientRect !== 'function') return;

    const r = target.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return;

    const nearTarget =
      e.clientX >= r.left - hesitationRadius &&
      e.clientX <= r.right + hesitationRadius &&
      e.clientY >= r.top - hesitationRadius &&
      e.clientY <= r.bottom + hesitationRadius;

    if (nearTarget) {
      if (hesitationTimer === undefined) {
        hesitationTimer = setTimeout(() => {
          hesitationTimer = undefined;
          if (engine.isActive) {
            hesitatedThisStep = true;
            emit('hesitation', { durationMs: hesitationDuration });
          }
        }, hesitationDuration);
      }
    } else {
      clearHesitation();
    }
  };

  let lastScrollSample = 0;
  const onScroll = () => {
    if (!engine.isActive || typeof window === 'undefined') return;
    const now = Date.now();
    if (now - lastScrollSample < 120) return;
    lastScrollSample = now;

    const y = window.scrollY;
    const dy = y - lastScrollY;
    lastScrollY = y;
    if (Math.abs(dy) < 4) return;
    scrollDistance += Math.abs(dy);
    const dir = dy > 0 ? 1 : -1;
    if (lastScrollDir !== 0 && dir !== lastScrollDir) scrollReversals++;
    lastScrollDir = dir;
  };

  // Activity only stamps a time; the single pending timer re-arms itself for the
  // remainder. Avoids a clearTimeout+setTimeout pair on every pointermove/keydown.
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let lastActivity = Date.now();
  const onIdleTimer = () => {
    const since = Date.now() - lastActivity;
    if (since < idleTimeout) {
      idleTimer = setTimeout(onIdleTimer, idleTimeout - since);
      return;
    }
    idleTimer = undefined; // re-armed by the next activity
    if (engine.isActive) emit('idle', idleTimeout);
  };
  const resetIdle = () => {
    lastActivity = Date.now();
    idleTimer ??= setTimeout(onIdleTimer, idleTimeout);
  };

  const onVisibility = () => {
    if (document.visibilityState === 'hidden' && engine.isActive) emit('tab-hidden', true);
  };

  const passive = { passive: true, capture: true } as const;
  document.addEventListener('click', onClick, passive);
  document.addEventListener('keydown', resetIdle, passive);
  document.addEventListener('pointermove', onPointerMove, passive);
  document.addEventListener('scroll', onScroll, passive);
  document.addEventListener('visibilitychange', onVisibility);
  resetIdle();

  return () => {
    for (const dispose of disposers) dispose();
    clearTimeout(idleTimer);
    clearHesitation();
    document.removeEventListener('click', onClick, passive);
    document.removeEventListener('keydown', resetIdle, passive);
    document.removeEventListener('pointermove', onPointerMove, passive);
    document.removeEventListener('scroll', onScroll, passive);
    document.removeEventListener('visibilitychange', onVisibility);
  };
}
