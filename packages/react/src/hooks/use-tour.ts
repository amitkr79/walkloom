import {
  useCallback,
  useDebugValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from 'react';
import type {
  TourEventMap,
  WalkLoomEngine,
  TourProgress,
  TourState,
  ResolvedStep,
} from '@walkloom/core';
import { useTourEngine } from '../context';

export interface UseTourReturn {
  /** False until the matching <Tour> has mounted. Actions are no-ops until then. */
  isReady: boolean;
  start: (fromStep?: number) => Promise<void>;
  next: () => Promise<void>;
  prev: () => Promise<void>;
  goTo: (index: number) => Promise<void>;
  skip: (reason?: string) => Promise<void>;
  complete: () => Promise<void>;
  pause: () => void;
  resume: () => Promise<void>;

  isActive: boolean;
  isPaused: boolean;
  isCompleted: boolean;
  isIdle: boolean;

  currentStep: ResolvedStep | null;
  currentStepIndex: number;
  progress: TourProgress;
  state: TourState;
}

const IDLE_STATE: TourState = /* @__PURE__ */ Object.freeze({
  id: '',
  status: 'idle',
  currentStep: null,
  currentStepIndex: -1,
  steps: [],
  progress: { current: 0, total: 0, percentage: 0 },
  startedAt: null,
  completedAt: null,
});

const resolved = () => Promise.resolve();
const getIdle = () => IDLE_STATE;
const useIsomorphicLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

function useEngineState(engine: WalkLoomEngine | undefined): TourState {
  const subscribe = useCallback(
    (onChange: () => void) => (engine ? engine.subscribe(onChange) : () => {}),
    [engine],
  );
  const getSnapshot = useCallback(() => (engine ? engine.getState() : IDLE_STATE), [engine]);
  return useSyncExternalStore(subscribe, getSnapshot, getIdle);
}

/** Controls and observes the tour rendered by `<Tour id={tourId}>`. */
export function useTour(tourId: string): UseTourReturn {
  const engine = useTourEngine(tourId);
  const state = useEngineState(engine);

  const actions = useMemo(
    () =>
      engine
        ? {
            start: (from?: number) => engine.start(from),
            next: () => engine.next(),
            prev: () => engine.prev(),
            goTo: (i: number) => engine.goTo(i),
            skip: (reason?: string) => engine.skip(reason),
            complete: () => engine.complete(),
            pause: () => engine.pause(),
            resume: () => engine.resume(),
          }
        : {
            start: resolved,
            next: resolved,
            prev: resolved,
            goTo: resolved,
            skip: resolved,
            complete: resolved,
            pause: () => {},
            resume: resolved,
          },
    [engine],
  );

  const result = useMemo(
    () => ({
      ...actions,
      isReady: engine !== undefined,
      isActive: state.status === 'active',
      isPaused: state.status === 'paused',
      isCompleted: state.status === 'completed',
      isIdle: state.status === 'idle',
      currentStep: state.currentStep,
      currentStepIndex: state.currentStepIndex,
      progress: state.progress,
      state,
    }),
    [actions, engine, state],
  );

  useDebugValue(
    result,
    (r) => `${tourId}: ${r.state.status} [${r.currentStepIndex}/${r.progress.total}]`,
  );
  return result;
}

/** Progress of a tour: `{ current, total, percentage }` plus completion flag. */
export function useTourProgress(tourId: string): TourProgress & { isCompleted: boolean } {
  const { progress, isCompleted } = useTour(tourId);
  return useMemo(() => ({ ...progress, isCompleted }), [progress, isCompleted]);
}

/**
 * Subscribes to an engine event (e.g. to forward to analytics). The latest
 * handler is always called, without resubscribing on every render.
 */
export function useTourEvent<K extends keyof TourEventMap>(
  tourId: string,
  event: K,
  handler: (data: TourEventMap[K]) => void,
): void {
  const engine = useTourEngine(tourId);
  const handlerRef = useRef(handler);
  useIsomorphicLayoutEffect(() => {
    handlerRef.current = handler;
  });

  useEffect(() => {
    if (!engine) return;
    return engine.on(event, (data) => handlerRef.current(data));
  }, [engine, event]);
}
