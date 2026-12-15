import {
  DestroyRef,
  inject,
  makeEnvironmentProviders,
  signal,
  InjectionToken,
  PLATFORM_ID,
  type EnvironmentProviders,
  type Signal,
  type WritableSignal,
} from '@angular/core';
import { Observable } from 'rxjs';
import { WalkLoomEngine, type WalkLoomConfig, type TourState } from '@walkloom/core';
import { WalkLoomUI, type WalkLoomUIConfig } from '@walkloom/ui';

export interface WalkLoomOptions {
  /** Default UI options, or `false` for headless. */
  ui?: WalkLoomUIConfig | false;
}

interface TourEntry {
  engine: WalkLoomEngine;
  ui: WalkLoomUI | null;
  unsubscribe: () => void;
}

/**
 * Per-id state slot, created on first read. Templates and streams can ask for a
 * tour before `createTour()` resolves (it is async) and still update when the
 * tour appears, is replaced, or is destroyed.
 */
interface StateSlot {
  state: WritableSignal<TourState | undefined>;
  listeners: Set<(state: TourState) => void>;
}

/**
 * Manages tours for an Angular app. Exposes state as signals, so templates
 * update with or without Zone.js. Provide it with `provideWalkLoom()`.
 *
 * Mark targets in templates with the plain attribute `data-tour="name"`.
 */
export class WalkLoomService {
  private readonly tours = new Map<string, TourEntry>();
  private readonly slots = new Map<string, StateSlot>();

  constructor(
    private readonly options: WalkLoomOptions = {},
    private readonly isBrowser = typeof document !== 'undefined',
  ) {}

  /** Creates (or replaces) a tour. On the server it is created headless and never started. */
  async createTour(config: WalkLoomConfig & { id: string }): Promise<WalkLoomEngine> {
    this.destroyTour(config.id);
    const engine = new WalkLoomEngine(config);
    const uiConfig = this.options.ui ?? {};
    const ui =
      this.isBrowser && uiConfig !== false && !config.headless
        ? new WalkLoomUI(engine, uiConfig)
        : null;
    await ui?.init();

    const unsubscribe = engine.subscribe((s) => this.publish(config.id, s));
    this.tours.set(config.id, { engine, ui, unsubscribe });
    this.publish(config.id, engine.getState());
    return engine;
  }

  private slot(id: string): StateSlot {
    let slot = this.slots.get(id);
    if (!slot) {
      slot = {
        state: signal<TourState | undefined>(this.tours.get(id)?.engine.getState()),
        listeners: new Set(),
      };
      this.slots.set(id, slot);
    }
    return slot;
  }

  private publish(id: string, state: TourState | undefined): void {
    const slot = this.slots.get(id);
    if (!slot) return;
    slot.state.set(state);
    if (state) for (const fn of slot.listeners) fn(state);
  }

  getTour(id: string): WalkLoomEngine | undefined {
    return this.tours.get(id)?.engine;
  }

  /**
   * Read-only signal of a tour's state. Safe to read before `createTour()`
   * resolves: it holds `undefined` until the tour exists, then tracks it.
   */
  state(id: string): Signal<TourState | undefined> {
    return this.slot(id).state.asReadonly();
  }

  /**
   * Subscribes to state changes, including a tour created later. Emits the
   * current state immediately if the tour exists.
   */
  subscribe(id: string, callback: (state: TourState) => void): () => void {
    const slot = this.slot(id);
    slot.listeners.add(callback);
    const current = this.getTour(id)?.getState();
    if (current) callback(current);
    return () => slot.listeners.delete(callback);
  }

  start(id: string, fromStep?: number): Promise<void> {
    if (!this.isBrowser) return Promise.resolve();
    return this.getTour(id)?.start(fromStep) ?? Promise.resolve();
  }

  destroyTour(id: string): void {
    const entry = this.tours.get(id);
    if (!entry) return;
    entry.unsubscribe();
    entry.ui?.destroy();
    entry.engine.destroy();
    this.tours.delete(id);
    this.publish(id, undefined);
  }

  destroyAll(): void {
    for (const id of [...this.tours.keys()]) this.destroyTour(id);
  }

  /**
   * RxJS Observable of the tour's state: the current state (if the tour
   * exists) and every change after, including a tour created later.
   */
  state$(id: string): Observable<TourState> {
    return new Observable((subscriber) => this.subscribe(id, (s) => subscriber.next(s)));
  }
}

export const WALKLOOM_OPTIONS = /* @__PURE__ */ new InjectionToken<WalkLoomOptions>(
  'WALKLOOM_OPTIONS',
);

/**
 * Registers `WalkLoomService` (SSR-aware; tours are destroyed with the
 * injector). Usage: `bootstrapApplication(App, { providers: [provideWalkLoom()] })`.
 */
export function provideWalkLoom(options: WalkLoomOptions = {}): EnvironmentProviders {
  return makeEnvironmentProviders([
    { provide: WALKLOOM_OPTIONS, useValue: options },
    {
      provide: WalkLoomService,
      useFactory: () => {
        const platform = inject(PLATFORM_ID);
        const service = new WalkLoomService(inject(WALKLOOM_OPTIONS), platform === 'browser');
        inject(DestroyRef).onDestroy(() => service.destroyAll());
        return service;
      },
    },
  ]);
}

// ---------------------------------------------------------------------------
// Tour target utility
// ---------------------------------------------------------------------------

/**
 * Sets the `data-tour` attribute on an element. Use from a component's
 * lifecycle or via `Renderer2`:
 *
 * ```ts
 * ngAfterViewInit() {
 *   setTourTarget(this.buttonRef.nativeElement, 'save');
 * }
 * ```
 */
export function setTourTarget(element: HTMLElement, name: string): void {
  element.dataset['tour'] = name;
}

/** Removes the `data-tour` attribute from an element. */
export function clearTourTarget(element: HTMLElement): void {
  delete element.dataset['tour'];
}

// ---------------------------------------------------------------------------
// NgModule-compatible provider
// ---------------------------------------------------------------------------

/**
 * For NgModule-based apps, use `importProvidersFrom()` or add to module providers:
 *
 * ```ts
 * import { importProvidersFrom } from '@angular/core';
 * import { provideWalkLoom } from '@walkloom/angular';
 *
 * @NgModule({ providers: [provideWalkLoom()] })
 * export class AppModule {}
 * ```
 *
 * For standalone apps, `provideWalkLoom()` works directly in `bootstrapApplication`.
 */

export { angularRouter } from './router';
export type { AngularRouterLike } from './router';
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
