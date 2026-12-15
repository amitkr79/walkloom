import { computed, type Ref } from 'vue';
import type { ResolvedStep, TourProgress } from '@walkloom/core';
import { useTour } from './use-tour';

export interface UseStepReturn {
  step: Ref<ResolvedStep | null>;
  index: Ref<number>;
  isFirst: Ref<boolean>;
  isLast: Ref<boolean>;
  progress: Ref<TourProgress>;
  hasNext: Ref<boolean>;
  hasPrev: Ref<boolean>;
  title: Ref<string | undefined>;
  content: Ref<string | undefined>;
  canGoBack: Ref<boolean>;
  canSkip: Ref<boolean>;
}

export function useStep(tourId: string): UseStepReturn {
  const tour = useTour(tourId);

  return {
    step: tour.currentStep,
    index: tour.currentStepIndex,
    isFirst: computed(() => tour.currentStepIndex.value === 0),
    isLast: computed(() => {
      const total = tour.state.value.steps.length;
      return tour.currentStepIndex.value === total - 1;
    }),
    progress: tour.progress,
    hasNext: computed(() => {
      const total = tour.state.value.steps.length;
      return tour.currentStepIndex.value < total - 1;
    }),
    hasPrev: computed(() => tour.currentStepIndex.value > 0),
    title: computed(() => tour.currentStep.value?.config.title),
    content: computed(() => tour.currentStep.value?.config.content),
    canGoBack: computed(() => {
      const step = tour.currentStep.value;
      return step?.config.canGoBack !== false && tour.currentStepIndex.value > 0;
    }),
    canSkip: computed(() => {
      const step = tour.currentStep.value;
      return step?.config.canSkip !== false;
    }),
  };
}
