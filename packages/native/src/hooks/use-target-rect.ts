import { useEffect, useState } from 'react';
import type { WalkLoomEngine, PlatformRect, TourState } from '@walkloom/core';
import { measureTargetWithRetry } from '../measure';
import { useOptionalNativeContext } from '../provider';

export interface TargetRectState {
  state: TourState;
  rect: PlatformRect | null;
  /** Re-measures the current target; call from an `onLayout` handler. */
  remeasure: () => void;
}

/**
 * Subscribes to the engine and keeps the current step's on-screen rect up to
 * date, retrying while the view reports no size (common right after a
 * navigation). Shared by the overlay and the tooltip so both agree on where
 * the target is.
 */
export function useTargetRect(engine: WalkLoomEngine): TargetRectState {
  const [state, setState] = useState<TourState>(() => engine.getState());
  const [rect, setRect] = useState<PlatformRect | null>(null);
  const [nonce, setNonce] = useState(0);

  const measure = useOptionalNativeContext()?.measure;

  useEffect(() => {
    let token = 0;
    let alive = true;

    const run = (s: TourState) => {
      const current = ++token;
      const el = s.currentStep?.element;
      if (!el) {
        setRect(null);
        return;
      }
      void measureTargetWithRetry(el, measure, {
        isCurrent: () => alive && token === current,
      }).then((next) => {
        if (alive && token === current) setRect(next);
      });
    };

    const unsub = engine.subscribe((s) => {
      setState(s);
      run(s);
    });
    run(engine.getState());

    return () => {
      alive = false;
      unsub();
    };
  }, [engine, measure, nonce]);

  return { state, rect, remeasure: () => setNonce((n) => n + 1) };
}
