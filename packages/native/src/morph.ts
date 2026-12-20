import { useEffect, useRef, useState } from 'react';
import type { PlatformRect } from '@walkloom/core';

/** Cubic ease-out matching natural spotlight deceleration. */
export function easeOutCubic(t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  return 1 - (1 - clamped) ** 3;
}

/** Linearly interpolates between two rects at progress `t ∈ [0, 1]`. */
export function interpolateRect(from: PlatformRect, to: PlatformRect, t: number): PlatformRect {
  return {
    x: from.x + (to.x - from.x) * t,
    y: from.y + (to.y - from.y) * t,
    width: from.width + (to.width - from.width) * t,
    height: from.height + (to.height - from.height) * t,
  };
}

/**
 * Optional driver interface for consumers that want to delegate interpolation
 * to `react-native-reanimated` without forcing it as a dependency of
 * `@walkloom/native`.
 */
export interface SpotlightMorphDriver {
  start(
    from: PlatformRect,
    to: PlatformRect,
    durationMs: number,
    onFrame: (rect: PlatformRect) => void,
    onDone: () => void,
  ): () => void;
}

export interface UseMorphingRectOptions {
  /** Enable smooth morphing between target rects. Default `false`. */
  enabled?: boolean;
  /** Transition duration in ms. Default `260`. */
  duration?: number;
  /** Skip animation when system Reduce Motion is enabled. */
  reduceMotion?: boolean;
  /** Optional custom driver (e.g. backed by `react-native-reanimated`). */
  driver?: SpotlightMorphDriver;
}

function defaultRafDriver(
  from: PlatformRect,
  to: PlatformRect,
  durationMs: number,
  onFrame: (rect: PlatformRect) => void,
  onDone: () => void,
): () => void {
  let cancelled = false;
  let rafId: number | null = null;
  const start = Date.now();

  const tick = () => {
    if (cancelled) return;
    const elapsed = Date.now() - start;
    const rawT = durationMs > 0 ? Math.min(1, elapsed / durationMs) : 1;
    const eased = easeOutCubic(rawT);
    onFrame(interpolateRect(from, to, eased));
    if (rawT < 1) {
      rafId = requestAnimationFrame(tick);
    } else {
      onDone();
    }
  };

  if (typeof requestAnimationFrame === 'function') {
    rafId = requestAnimationFrame(tick);
  } else {
    onFrame(to);
    onDone();
  }

  return () => {
    cancelled = true;
    if (rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafId);
    }
  };
}

function rectsEqual(a: PlatformRect | null, b: PlatformRect | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    Math.abs(a.x - b.x) < 0.5 &&
    Math.abs(a.y - b.y) < 0.5 &&
    Math.abs(a.width - b.width) < 0.5 &&
    Math.abs(a.height - b.height) < 0.5
  );
}

/**
 * Smoothly morphs a spotlight rect from the previous step's target to the next.
 * Uses `requestAnimationFrame` with cubic ease-out by default (zero extra
 * dependencies) and supports plugging in a `react-native-reanimated` driver.
 */
export function useMorphingRect(
  target: PlatformRect | null,
  options: UseMorphingRectOptions = {},
): PlatformRect | null {
  const { enabled = false, duration = 260, reduceMotion = false, driver } = options;
  const [displayed, setDisplayed] = useState<PlatformRect | null>(target);
  const currentRef = useRef<PlatformRect | null>(target);

  useEffect(() => {
    if (
      !enabled ||
      reduceMotion ||
      !target ||
      !currentRef.current ||
      rectsEqual(currentRef.current, target)
    ) {
      currentRef.current = target;
      setDisplayed(target);
      return;
    }

    const from = currentRef.current;
    const run = driver ? driver.start : defaultRafDriver;
    const cancel = run(
      from,
      target,
      duration,
      (frame) => {
        currentRef.current = frame;
        setDisplayed(frame);
      },
      () => {
        currentRef.current = target;
        setDisplayed(target);
      },
    );

    return () => {
      cancel();
    };
  }, [target, enabled, duration, reduceMotion, driver]);

  return enabled && !reduceMotion ? displayed : target;
}
