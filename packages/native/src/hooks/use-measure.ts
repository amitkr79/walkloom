import { useCallback, type RefObject } from 'react';
import type { PlatformRect } from '@walkloom/core';

interface MeasurableView {
  measureInWindow(cb: (x: number, y: number, width: number, height: number) => void): void;
}

/**
 * Measures a React Native view's screen-coordinate bounding rect.
 * Returns a callback that resolves the rect via `measureInWindow`.
 */
export function useMeasure(ref: RefObject<unknown>): () => Promise<PlatformRect> {
  return useCallback(() => {
    return new Promise<PlatformRect>((resolve, reject) => {
      const view = ref.current as MeasurableView | null;
      if (!view?.measureInWindow) {
        reject(new Error('[WalkLoom] View ref does not support measureInWindow.'));
        return;
      }
      view.measureInWindow((x, y, width, height) => {
        resolve({ x, y, width, height });
      });
    });
  }, [ref]);
}
