import { useDebugValue, useMemo } from 'react';
import type { ResolvedStep, TourProgress } from '@walkloom/core';
import { useTour } from './use-tour';

export interface UseStepReturn {
  step: ResolvedStep | null;
  index: number;
  isFirst: boolean;
  isLast: boolean;
  progress: TourProgress;
  hasNext: boolean;
  hasPrev: boolean;
  title: string | undefined;
  content: string | undefined;
  canGoBack: boolean;
  canSkip: boolean;
}

export function useStep(tourId: string): UseStepReturn {
  const { currentStep, currentStepIndex, progress, state } = useTour(tourId);

  const result = useMemo(() => {
    const step = currentStep;
    const total = state.steps.length;
    const index = currentStepIndex;

    return {
      step,
      index,
      isFirst: index === 0,
      isLast: index === total - 1,
      progress,
      hasNext: index < total - 1,
      hasPrev: index > 0,
      title: step?.config.title,
      content: step?.config.content,
      canGoBack: step?.config.canGoBack !== false && index > 0,
      canSkip: step?.config.canSkip !== false,
    };
  }, [currentStep, currentStepIndex, progress, state.steps.length]);

  useDebugValue(result, (r) =>
    r.step ? `Step ${r.index}: ${r.title ?? '(untitled)'}` : 'No step',
  );
  return result;
}
