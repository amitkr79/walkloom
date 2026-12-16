import type { PlatformRect } from '@walkloom/core';
import type { NativeMeasureFn } from './platform';

interface MeasurableView {
  measureInWindow(cb: (x: number, y: number, w: number, h: number) => void): void;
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
