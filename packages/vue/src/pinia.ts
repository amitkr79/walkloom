import { computed, shallowRef, watch, type ComputedRef } from 'vue';
import type { TourState, TourProgress, ResolvedStep } from '@walkloom/core';
import { useTour } from './composables/use-tour';

/**
 * Pinia-compatible tour store. Exposes reactive tour state as a flat store
 * object with `$id` and `$subscribe`, compatible with Pinia DevTools.
 *
 * Works without Pinia installed — just provides the same shape.
 */
export interface TourPiniaStore {
  $id: string;
  status: ComputedRef<string>;
  isActive: ComputedRef<boolean>;
  isPaused: ComputedRef<boolean>;
  isCompleted: ComputedRef<boolean>;
  currentStep: ComputedRef<ResolvedStep | null>;
  currentStepIndex: ComputedRef<number>;
  progress: ComputedRef<TourProgress>;
  start: (fromStep?: number) => Promise<void>;
  next: () => Promise<void>;
  prev: () => Promise<void>;
  goTo: (index: number) => Promise<void>;
  skip: (reason?: string) => Promise<void>;
  complete: () => Promise<void>;
  pause: () => void;
  resume: () => Promise<void>;
  $subscribe: (callback: (state: TourState) => void) => () => void;
}

/**
 * Creates a Pinia-shaped store for a tour. Use within a component setup:
 *
 * ```ts
 * const store = useTourPiniaStore('onboarding')
 * store.start()
 * ```
 */
export function useTourPiniaStore(tourId: string): TourPiniaStore {
  const tour = useTour(tourId);
  const subscribers = new Set<(state: TourState) => void>();
  const lastState = shallowRef(tour.state.value);

  watch(tour.state, (s) => {
    lastState.value = s;
    for (const cb of subscribers) cb(s);
  });

  return {
    $id: `walkloom:${tourId}`,
    status: computed(() => tour.state.value.status),
    isActive: tour.isActive,
    isPaused: tour.isPaused,
    isCompleted: tour.isCompleted,
    currentStep: tour.currentStep,
    currentStepIndex: tour.currentStepIndex,
    progress: tour.progress,
    start: tour.start,
    next: tour.next,
    prev: tour.prev,
    goTo: tour.goTo,
    skip: tour.skip,
    complete: tour.complete,
    pause: tour.pause,
    resume: tour.resume,
    $subscribe: (callback) => {
      subscribers.add(callback);
      return () => subscribers.delete(callback);
    },
  };
}
