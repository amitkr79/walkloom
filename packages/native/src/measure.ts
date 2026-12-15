import type { PlatformRect } from '@walkloom/core';
import type { NativeMeasureFn } from './platform';

interface MeasurableView {
  measureInWindow(cb: (x: number, y: number, w: number, h: number) => void): void;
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
  return new Promise((resolve) =>
    view.measureInWindow!((x, y, width, height) => resolve({ x, y, width, height })),
  );
}
