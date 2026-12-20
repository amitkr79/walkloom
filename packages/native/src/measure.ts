import type { PlatformRect } from '@walkloom/core';
import type { NativeMeasureFn } from './platform';

interface MeasurableView {
  measureInWindow(cb: (x: number, y: number, w: number, h: number) => void): void;
  measureLayout?(
    relativeToNativeNode: unknown,
    onSuccess: (x: number, y: number, w: number, h: number) => void,
    onFail?: () => void,
  ): void;
}

/** A rect is usable once it has real size. 0×0 means "not laid out yet". */
export function isUsableRect(rect: PlatformRect | null): rect is PlatformRect {
  return rect != null && rect.width > 0 && rect.height > 0;
}

/**
 * Measures a step target: the provider's `measure` when given (custom layouts,
 * nested scroll views), otherwise the view's own `measureInWindow`. Resolves null
 * when the target can't be measured.
 */
export function measureTarget(
  el: unknown,
  measure?: NativeMeasureFn,
): Promise<PlatformRect | null> {
  if (!el) return Promise.resolve(null);
  if (measure) return measure(el).catch(() => null);
  const view = el as Partial<MeasurableView>;
  if (typeof view.measureInWindow !== 'function') return Promise.resolve(null);
  return new Promise((resolve) => {
    let settled = false;
    // measureInWindow never fires if the view is detached mid-flight.
    const done = (rect: PlatformRect | null) => {
      if (!settled) {
        settled = true;
        resolve(rect);
      }
    };
    try {
      view.measureInWindow!((x, y, width, height) => done({ x, y, width, height }));
    } catch {
      done(null);
    }
  });
}

/**
 * Measures `el` relative to `ancestor` using `measureLayout`.
 *
 * Inside a `ScrollView` this returns the true content-relative offset (not the
 * visible window position), which avoids guessing the current scroll offset.
 * Resolves `null` if unsupported or if `el` is not a descendant of `ancestor`.
 */
export function measureRelativeTo(el: unknown, ancestor: unknown): Promise<PlatformRect | null> {
  if (!el || !ancestor) return Promise.resolve(null);
  const view = el as Partial<MeasurableView>;
  if (typeof view.measureLayout !== 'function') return Promise.resolve(null);
  return new Promise((resolve) => {
    let settled = false;
    const done = (rect: PlatformRect | null) => {
      if (!settled) {
        settled = true;
        resolve(rect);
      }
    };
    try {
      view.measureLayout!(
        ancestor,
        (x, y, width, height) => done({ x, y, width, height }),
        () => done(null),
      );
    } catch {
      done(null);
    }
  });
}

export interface MeasureRetryOptions {
  /** How many attempts before giving up. Default 8. */
  attempts?: number;
  /** Base delay in ms; grows linearly per attempt. Default 32. */
  delayMs?: number;
  /** Returns false to abort (e.g. the step changed). */
  isCurrent?: () => boolean;
}

/**
 * Measures a target, retrying while it reports no size.
 *
 * A freshly navigated or just-mounted view often measures 0×0 on the first
 * frame, which would otherwise park the spotlight at the top-left corner. This
 * retries with a growing delay until the view has real bounds.
 */
export async function measureTargetWithRetry(
  el: unknown,
  measure?: NativeMeasureFn,
  options: MeasureRetryOptions = {},
): Promise<PlatformRect | null> {
  const { attempts = 8, delayMs = 32, isCurrent } = options;
  let last: PlatformRect | null = null;

  for (let i = 0; i < attempts; i++) {
    if (isCurrent && !isCurrent()) return null;
    last = await measureTarget(el, measure);
    if (isUsableRect(last)) return last;
    if (i < attempts - 1) {
      await new Promise((r) => setTimeout(r, delayMs * (i + 1)));
    }
  }
  return last;
}

export interface WaitForSettleOptions {
  /** Max time (ms) to wait for motion to stop. Default 600. */
  timeoutMs?: number;
  /** Poll interval (ms). Default 48. */
  intervalMs?: number;
  /** Max position delta (px) considered "settled". Default 1. */
  tolerance?: number;
  /** Optional abort predicate (e.g. step changed). */
  isCurrent?: () => boolean;
}

/**
 * Waits until a scrolling/animating view reports a stable rect across two
 * consecutive polls, instead of blocking on a blind fixed timeout.
 */
export async function waitForRectSettle(
  el: unknown,
  measure?: NativeMeasureFn,
  options: WaitForSettleOptions = {},
): Promise<PlatformRect | null> {
  const { timeoutMs = 600, intervalMs = 48, tolerance = 1, isCurrent } = options;
  const deadline = Date.now() + timeoutMs;
  let previous = await measureTarget(el, measure);

  while (Date.now() < deadline) {
    if (isCurrent && !isCurrent()) return null;
    await new Promise((r) => setTimeout(r, intervalMs));
    if (isCurrent && !isCurrent()) return null;
    const next = await measureTarget(el, measure);
    if (
      isUsableRect(previous) &&
      isUsableRect(next) &&
      Math.abs(next.x - previous.x) <= tolerance &&
      Math.abs(next.y - previous.y) <= tolerance &&
      Math.abs(next.width - previous.width) <= tolerance &&
      Math.abs(next.height - previous.height) <= tolerance
    ) {
      return next;
    }
    previous = next;
  }

  return previous;
}
