import { useCallback, useSyncExternalStore } from 'react';
import type { WalkLoomEngine, TourState } from '@walkloom/core';

export interface UseNativeTourReturn {
  state: TourState;
  start: (fromStep?: number) => Promise<void>;
  next: () => Promise<void>;
  prev: () => Promise<void>;
  skip: (reason?: string) => Promise<void>;
  complete: () => Promise<void>;
  goTo: (index: number) => Promise<void>;
  isActive: boolean;
}

export function useNativeTour(engine: WalkLoomEngine): UseNativeTourReturn {
  const state = useSyncExternalStore(
    engine.subscribe.bind(engine),
    () => engine.getState(),
    () => engine.getState(),
  );

  return {
    state,
    start: useCallback((fromStep?: number) => engine.start(fromStep), [engine]),
    next: useCallback(() => engine.next(), [engine]),
    prev: useCallback(() => engine.prev(), [engine]),
    skip: useCallback((reason?: string) => engine.skip(reason), [engine]),
    complete: useCallback(() => engine.complete(), [engine]),
    goTo: useCallback((index: number) => engine.goTo(index), [engine]),
    isActive: state.status === 'active',
  };
}
