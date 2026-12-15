import { useSyncExternalStore } from 'react';
import type { WalkLoomEngine, ResolvedStep, TourProgress } from '@walkloom/core';

export interface UseNativeStepReturn {
  step: ResolvedStep | null;
  index: number;
  total: number;
  progress: TourProgress;
  isFirst: boolean;
  isLast: boolean;
}

export function useNativeStep(engine: WalkLoomEngine): UseNativeStepReturn {
  const state = useSyncExternalStore(
    engine.subscribe.bind(engine),
    () => engine.getState(),
    () => engine.getState(),
  );

  const step = state.currentStep;
  const total = state.steps.length;
  const index = state.currentStepIndex;

  return {
    step,
    index,
    total,
    progress: state.progress,
    isFirst: index <= 0,
    isLast: index >= total - 1,
  };
}
