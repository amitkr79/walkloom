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
  state: WritableSignal<TourState>;
  unsubscribe: () => void;
}

/**
 * Manages tours for an Angular app. Exposes state as signals, so templates
 * update with or without Zone.js. Provide it with `provideWalkLoom()`.
 *
 * Mark targets in templates with the plain attribute `data-tour="name"`.
 */
export class WalkLoomService {
  private readonly tours = new Map<string, TourEntry>();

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

    const state = signal(engine.getState());
    const unsubscribe = engine.subscribe((s) => state.set(s));
    this.tours.set(config.id, { engine, ui, state, unsubscribe });
    return engine;
  }

  getTour(id: string): WalkLoomEngine | undefined {
    return this.tours.get(id)?.engine;
  }

  /** Read-only signal of a tour's state, or undefined if it doesn't exist. */
  state(id: string): Signal<TourState> | undefined {
    return this.tours.get(id)?.state.asReadonly();
  }

  /** Subscribes to state changes. Emits the current state immediately. */
  subscribe(id: string, callback: (state: TourState) => void): () => void {
    const engine = this.getTour(id);
    if (!engine) return () => {};
    callback(engine.getState());
    return engine.subscribe(callback);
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
  }

  destroyAll(): void {
    for (const id of [...this.tours.keys()]) this.destroyTour(id);
  }

  /** Returns an RxJS Observable that emits the tour's state on every change. */
  state$(id: string): Observable<TourState> {
    return new Observable((subscriber) => {
      const engine = this.getTour(id);
      if (!engine) {
        subscriber.complete();
        return;
      }
      subscriber.next(engine.getState());
      const unsub = engine.subscribe((s) => subscriber.next(s));
      return () => unsub();
    });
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
