import {
  WalkLoomEngine,
  type WalkLoomConfig,
  type TourState,
  type Placement,
  type StepType,
  type StepConfig,
  type TourProgress,
  type ResolvedStep,
} from '@walkloom/core';
import { WalkLoomUI, type WalkLoomUIConfig } from '@walkloom/ui';

type Subscriber<T> = (value: T) => void;

/** Minimal Svelte store contract (works with `$store` in Svelte 4 and 5). */
export interface Readable<T> {
  subscribe: (run: Subscriber<T>) => () => void;
}

export interface TourStore extends Readable<TourState> {
  start: (fromStep?: number) => Promise<void>;
  next: () => Promise<void>;
  prev: () => Promise<void>;
  goTo: (index: number) => Promise<void>;
  skip: (reason?: string) => Promise<void>;
  complete: () => Promise<void>;
  pause: () => void;
  resume: () => Promise<void>;
  /** Releases the engine, UI and listeners. Call from `onDestroy`. */
  destroy: () => void;
  getEngine: () => WalkLoomEngine;
}

export interface TourStoreOptions {
  /** Default UI options, or `false` for headless. */
  ui?: WalkLoomUIConfig | false;
  /**
   * `manual` (default): call `start()` yourself. `page-load`: start on mount.
   * `first-visit`: start on mount unless a previous visit completed or
   * dismissed it (enables persistence unless you configure it).
   */
  trigger?: 'manual' | 'first-visit' | 'page-load';
  /** Delay before an automatic start, in ms (default 0). */
  autoStartDelay?: number;
}

/**
 * Creates a tour as a Svelte store. Safe to call during SSR: the default UI
 * is only initialized in the browser, on the first `start()`.
 */
export function createTourStore(config: WalkLoomConfig, options: TourStoreOptions = {}): TourStore {
  const trigger = options.trigger ?? 'manual';
  const engine = new WalkLoomEngine({
    ...config,
    persistence: config.persistence ?? (trigger === 'first-visit' ? { enabled: true } : undefined),
  });
  const uiConfig = options.ui ?? {};
  let ui: WalkLoomUI | null = null;
  let uiReady: Promise<void> | null = null;

  const ensureUI = (): Promise<void> => {
    if (uiConfig === false || config.headless || typeof document === 'undefined')
      return Promise.resolve();
    if (!uiReady) {
      ui = new WalkLoomUI(engine, uiConfig);
      uiReady = ui.init();
    }
    return uiReady;
  };

  let destroyed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const start = async (fromStep?: number) => {
    await ensureUI();
    await engine.start(fromStep);
  };

  // Automatic starts run in the browser only, after the component has mounted
  // (a task after the synchronous init), so targets are in the DOM.
  if (trigger !== 'manual' && typeof document !== 'undefined') {
    timer = setTimeout(async () => {
      if (trigger === 'first-visit') {
        const saved = await engine.getSavedProgress();
        // Finished or dismissed tours stay closed; interrupted ones start again.
        if (saved?.completed || saved?.dismissed) return;
      }
      if (!destroyed) await start();
    }, options.autoStartDelay ?? 0);
  }

  return {
    subscribe(run) {
      run(engine.getState());
      return engine.subscribe(run);
    },
    start,
    next: () => engine.next(),
    prev: () => engine.prev(),
    goTo: (index) => engine.goTo(index),
    skip: (reason) => engine.skip(reason),
    complete: () => engine.complete(),
    pause: () => engine.pause(),
    resume: () => engine.resume(),
    destroy: () => {
      destroyed = true;
      clearTimeout(timer);
      ui?.destroy();
      engine.destroy();
    },
    getEngine: () => engine,
  };
}

/** Derived store that only notifies when the selected value changes (`Object.is`). */
export function createDerivedStore<T>(
  store: Readable<TourState>,
  select: (state: TourState) => T,
): Readable<T> {
  return {
    subscribe(run) {
      let initialized = false;
      let last: T;
      return store.subscribe((state) => {
        const next = select(state);
        if (initialized && Object.is(next, last)) return;
        initialized = true;
        last = next;
        run(next);
      });
    },
  };
}

export const isActive = (store: TourStore) =>
  createDerivedStore(store, (s) => s.status === 'active');
export const isPaused = (store: TourStore) =>
  createDerivedStore(store, (s) => s.status === 'paused');
export const isCompleted = (store: TourStore) =>
  createDerivedStore(store, (s) => s.status === 'completed');
export const currentStep = (store: TourStore) => createDerivedStore(store, (s) => s.currentStep);
export const progress = (store: TourStore) => createDerivedStore(store, (s) => s.progress);

/** `<button use:tourTarget={'save'}>` — marks an element as a tour target. */
export function tourTarget(node: HTMLElement, name: string) {
  node.dataset.tour = name;
  return {
    update(next: string) {
      node.dataset.tour = next;
    },
    destroy() {
      delete node.dataset.tour;
    },
  };
}

// ---------------------------------------------------------------------------
// Context-based component helpers
// ---------------------------------------------------------------------------

const TOUR_CONTEXT_KEY = Symbol('WalkLoomStore');

type SvelteContext = {
  setContext: (key: unknown, value: unknown) => void;
  getContext: <T>(key: unknown) => T;
  onMount: (fn: () => void | (() => void)) => void;
  onDestroy: (fn: () => void) => void;
};

let _svelte: SvelteContext | null = null;
function getSvelteRuntime(): SvelteContext {
  if (!_svelte) {
    // Dynamic import avoided — svelte is a peer dep and externalized.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    _svelte = require('svelte') as SvelteContext;
  }
  return _svelte;
}

/**
 * Creates a `TourStore`, registers it in Svelte context and destroys it
 * when the component unmounts. Call this in a component's `<script>` block.
 *
 * ```svelte
 * <script>
 *   import { initTour } from '@walkloom/svelte'
 *   const tour = initTour({ steps: [...] })
 * </script>
 * <slot {tour} />
 * ```
 */
export function initTour(config: WalkLoomConfig, options: TourStoreOptions = {}): TourStore {
  const { setContext, onDestroy } = getSvelteRuntime();
  const store = createTourStore(config, options);
  setContext(TOUR_CONTEXT_KEY, store);
  onDestroy(() => store.destroy());
  return store;
}

/** Retrieves the tour store from Svelte context (set by `initTour`). */
export function getTourContext(): TourStore {
  const { getContext } = getSvelteRuntime();
  return getContext<TourStore>(TOUR_CONTEXT_KEY);
}

// ---------------------------------------------------------------------------
// Step configuration helper
// ---------------------------------------------------------------------------

export interface StepDefinition {
  target?: string;
  title?: string;
  content?: string;
  placement?: Placement;
  type?: StepType;
  canGoBack?: boolean;
  canSkip?: boolean;
  data?: Record<string, unknown>;
}

/** Builds a `StepConfig` from a simple definition. Identity helper for type safety. */
export function defineStep(step: StepDefinition): StepConfig {
  return step;
}

// ---------------------------------------------------------------------------
// SvelteKit SSR compatibility
// ---------------------------------------------------------------------------

/** `true` only in the browser. Use to guard store creation in SvelteKit load functions. */
export const browser = typeof document !== 'undefined';

// ---------------------------------------------------------------------------
// Svelte 5 runes compatibility
// ---------------------------------------------------------------------------

export interface TourStateObject {
  readonly status: string;
  readonly isActive: boolean;
  readonly isPaused: boolean;
  readonly isCompleted: boolean;
  readonly isIdle: boolean;
  readonly currentStepIndex: number;
  readonly progress: TourProgress;
  readonly currentStep: ResolvedStep | null;
}

/**
 * Creates a plain getter-based object whose properties reflect the tour state.
 * Compatible with Svelte 5 `$state()` and `$derived()`. Subscribe to updates
 * via the standard store contract on the returned `store` property.
 *
 * ```svelte
 * <script>
 *   import { createTourState } from '@walkloom/svelte'
 *   const { state, store } = createTourState({ steps: [...] })
 *   // With Svelte 5 runes: let snapshot = $derived(state)
 * </script>
 * ```
 */
export function createTourState(
  config: WalkLoomConfig,
  options: TourStoreOptions = {},
): { state: TourStateObject; store: TourStore } {
  const store = createTourStore(config, options);
  let current = store.getEngine().getState();
  store.subscribe((s) => {
    current = s;
  });

  const state: TourStateObject = {
    get status() {
      return current.status;
    },
    get isActive() {
      return current.status === 'active';
    },
    get isPaused() {
      return current.status === 'paused';
    },
    get isCompleted() {
      return current.status === 'completed';
    },
    get isIdle() {
      return current.status === 'idle';
    },
    get currentStepIndex() {
      return current.currentStepIndex;
    },
    get progress() {
      return current.progress;
    },
    get currentStep() {
      return current.currentStep;
    },
  };

  return { state, store };
}

export { svelteKitRouter } from './router';
export type { SvelteKitRouterOptions } from './router';
export type { RouterAdapter } from '@walkloom/core/multipage';

export { WalkLoomEngine } from '@walkloom/core';
export type {
  WalkLoomConfig,
  TourState,
  TourProgress,
  ResolvedStep,
  StepConfig,
  Placement,
  StepType,
  TourStatus,
  TourContext,
} from '@walkloom/core';
export type { WalkLoomUIConfig, ThemeName } from '@walkloom/ui';
