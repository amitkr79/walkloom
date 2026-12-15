import {
  computed,
  onMounted,
  onScopeDispose,
  shallowRef,
  watch,
  type ComputedRef,
  type Ref,
  type ShallowRef,
} from 'vue';
import {
  WalkLoomEngine,
  type WalkLoomConfig,
  type TourState,
  type ResolvedStep,
  type TourProgress,
} from '@walkloom/core';
import { WalkLoomUI, type WalkLoomUIConfig } from '@walkloom/ui';
import { useRegistry } from '../plugin';

export interface UseTourReturn {
  /** False until the tour is created (after mount). Actions are no-ops until then. */
  isReady: ComputedRef<boolean>;
  start: (fromStep?: number) => Promise<void>;
  next: () => Promise<void>;
  prev: () => Promise<void>;
  goTo: (index: number) => Promise<void>;
  skip: (reason?: string) => Promise<void>;
  complete: () => Promise<void>;
  pause: () => void;
  resume: () => Promise<void>;

  isActive: ComputedRef<boolean>;
  isPaused: ComputedRef<boolean>;
  isCompleted: ComputedRef<boolean>;
  isIdle: ComputedRef<boolean>;

  currentStep: ComputedRef<ResolvedStep | null>;
  currentStepIndex: ComputedRef<number>;
  progress: ComputedRef<TourProgress>;
  state: Readonly<Ref<TourState>>;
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

/** Controls and observes a tour created with `useCreateTour` or `<WalkLoomTour>`. */
export function useTour(tourId: string): UseTourReturn {
  const registry = useRegistry('useTour()');
  const engine = computed(() => registry.engines.get(tourId));
  // shallowRef: snapshots are immutable and contain DOM nodes; never deep-proxy them.
  const state = shallowRef<TourState>(IDLE_STATE);

  watch(
    engine,
    (current, _prev, onCleanup) => {
      state.value = current?.getState() ?? IDLE_STATE;
      if (current) onCleanup(current.subscribe((s) => (state.value = s)));
    },
    { immediate: true },
  );

  const call =
    <A extends unknown[]>(fn: (e: WalkLoomEngine, ...args: A) => Promise<void>) =>
    (...args: A) =>
      engine.value ? fn(engine.value, ...args) : Promise.resolve();

  return {
    isReady: computed(() => engine.value !== undefined),
    start: call((e, from?: number) => e.start(from)),
    next: call((e) => e.next()),
    prev: call((e) => e.prev()),
    goTo: call((e, i: number) => e.goTo(i)),
    skip: call((e, reason?: string) => e.skip(reason)),
    complete: call((e) => e.complete()),
    pause: () => engine.value?.pause(),
    resume: call((e) => e.resume()),

    isActive: computed(() => state.value.status === 'active'),
    isPaused: computed(() => state.value.status === 'paused'),
    isCompleted: computed(() => state.value.status === 'completed'),
    isIdle: computed(() => state.value.status === 'idle'),
    currentStep: computed(() => state.value.currentStep),
    currentStepIndex: computed(() => state.value.currentStepIndex),
    progress: computed(() => state.value.progress),
    state,
  };
}

export interface CreateTourOptions {
  /** UI options for this tour, overriding the plugin default. `false` = headless. */
  ui?: WalkLoomUIConfig | false;
  /** Start automatically once mounted. */
  autoStart?: boolean;
  /** DOM element to render the UI into (escapes z-index stacking contexts). */
  container?: HTMLElement;
}

/**
 * Creates a tour bound to the current component. The engine is created on
 * mount (SSR-safe) and destroyed when the component's scope is disposed.
 */
export function useCreateTour(
  id: string,
  config: Omit<WalkLoomConfig, 'id'>,
  options: CreateTourOptions = {},
): ShallowRef<WalkLoomEngine | null> {
  const registry = useRegistry('useCreateTour()');
  const engineRef = shallowRef<WalkLoomEngine | null>(null);
  let ui: WalkLoomUI | null = null;
  let disposed = false;

  onMounted(async () => {
    const engine = new WalkLoomEngine({ ...config, id });
    const uiConfig = options.ui ?? registry.ui;
    if (uiConfig !== false && !config.headless) {
      const resolvedUI = options.container
        ? { ...(typeof uiConfig === 'object' ? uiConfig : {}), container: options.container }
        : typeof uiConfig === 'object'
          ? uiConfig
          : {};
      ui = new WalkLoomUI(engine, resolvedUI);
      await ui.init();
    }
    if (disposed) {
      ui?.destroy();
      engine.destroy();
      return;
    }
    registry.engines.set(id, engine);
    engineRef.value = engine;
    if (options.autoStart) void engine.start();
  });

  onScopeDispose(() => {
    disposed = true;
    const engine = engineRef.value;
    if (!engine) return;
    if (registry.engines.get(id) === engine) registry.engines.delete(id);
    ui?.destroy();
    engine.destroy();
    engineRef.value = null;
  });

  return engineRef;
}
