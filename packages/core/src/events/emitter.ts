import type {
  ResolvedStep,
  TourState,
  TourEndReason,
  TargetMethod,
  ComputedPosition,
} from '../types';

export interface TourEventMap {
  'tour:start': { tourId: string; totalSteps: number };
  /** Another tour is running; this one starts when it ends. */
  'tour:queued': { tourId: string; behind: string };
  'tour:complete': { tourId: string; duration: number; stepsCompleted: number };
  'tour:skip': { tourId: string; atStep: number; reason?: TourEndReason };
  'tour:pause': { tourId: string; atStep: number };
  'tour:resume': { tourId: string; atStep: number };
  'tour:destroy': { tourId: string };
  /** Ended without completing or skipping, e.g. finished in another tab. */
  'tour:stop': { tourId: string; reason?: TourEndReason };
  'tour:error': { tourId: string; error: Error; context?: Record<string, unknown> };

  /** Call `cancel()` from a handler to skip this step. */
  'step:before-show': {
    stepId: string;
    stepIndex: number;
    step: ResolvedStep;
    cancel: () => void;
  };
  'step:show': {
    stepId: string;
    stepIndex: number;
    element: HTMLElement | null;
    step: ResolvedStep;
  };
  'step:hide': { stepId: string; stepIndex: number; duration: number };
  /** Current step config or target geometry changed via `updateStep()` / `refresh()`. */
  'step:update': { stepId: string; stepIndex: number; step: ResolvedStep };
  'step:interact': { stepId: string; stepIndex: number; event: Event };
  'step:complete': { stepId: string; stepIndex: number; dwellTime: number };
  /** The step's required interaction happened. */
  'step:action': { stepId: string; stepIndex: number; event: Event | null };
  /** The interaction did not happen within the action's timeout. */
  'step:action-timeout': { stepId: string; stepIndex: number };
  /** The user did the wrong thing; the UI should draw attention to the step. */
  'step:nudge': { stepId: string; stepIndex: number; message?: string };
  /** An async `onBeforeStepChange` transition hook is currently awaiting completion. */
  'step:transition-pending': { from: ResolvedStep; to: ResolvedStep };
  /** The async `onBeforeStepChange` hook settled (`allowed` false keeps the user on `from`). */
  'step:transition-settled': { from: ResolvedStep; to: ResolvedStep; allowed: boolean };

  'target:found': { stepId: string; element: HTMLElement; method: TargetMethod };
  'target:not-found': { stepId: string; config: unknown };
  'target:changed': { stepId: string; oldElement: HTMLElement; newElement: HTMLElement };

  'position:computed': { stepId: string; position: ComputedPosition };
  'position:updated': { stepId: string; position: ComputedPosition };

  'overlay:show': Record<string, never>;
  'overlay:hide': Record<string, never>;
  'overlay:click': { event: MouseEvent };

  'state:change': { state: TourState };
}

type EventHandler<T> = (data: T) => void;
type WildcardHandler = (eventName: string, data: unknown) => void;

export class EventEmitter {
  private handlers = new Map<string, Set<EventHandler<unknown>>>();
  private onceHandlers = new Map<string, Set<EventHandler<unknown>>>();
  private wildcardHandlers = new Set<WildcardHandler>();
  private history: Array<{ event: string; data: unknown; timestamp: number }> = [];
  private maxHistory = 100;

  /**
   * `onHandlerError` receives exceptions thrown by listeners (after they are logged),
   * so a host can surface them as `tour:error`. Never called for errors thrown by
   * `tour:error` listeners themselves, which would loop.
   */
  constructor(
    private readonly options: { onHandlerError?: (error: Error, event: string) => void } = {},
  ) {}

  private handlerFailed(event: string, kind: string, err: unknown): void {
    console.error(`[WalkLoom] Error in ${kind} for "${event}":`, err);
    if (event === 'tour:error') return;
    this.options.onHandlerError?.(err instanceof Error ? err : new Error(String(err)), event);
  }

  on<K extends keyof TourEventMap>(event: K, handler: EventHandler<TourEventMap[K]>): () => void {
    const handlers = this.handlers.get(event) ?? new Set();
    handlers.add(handler as EventHandler<unknown>);
    this.handlers.set(event, handlers);

    return () => {
      handlers.delete(handler as EventHandler<unknown>);
    };
  }

  once<K extends keyof TourEventMap>(event: K, handler: EventHandler<TourEventMap[K]>): () => void {
    const handlers = this.onceHandlers.get(event) ?? new Set();
    handlers.add(handler as EventHandler<unknown>);
    this.onceHandlers.set(event, handlers);

    return () => {
      handlers.delete(handler as EventHandler<unknown>);
    };
  }

  onAny(handler: WildcardHandler): () => void {
    this.wildcardHandlers.add(handler);
    return () => {
      this.wildcardHandlers.delete(handler);
    };
  }

  emit<K extends keyof TourEventMap>(event: K, data: TourEventMap[K]): void {
    this.history.push({ event, data, timestamp: Date.now() });
    if (this.history.length > this.maxHistory) {
      this.history.shift();
    }

    const handlers = this.handlers.get(event);
    if (handlers) {
      for (const handler of handlers) {
        try {
          handler(data);
        } catch (err) {
          this.handlerFailed(event, 'event handler', err);
        }
      }
    }

    const onceHandlers = this.onceHandlers.get(event);
    if (onceHandlers) {
      for (const handler of onceHandlers) {
        try {
          handler(data);
        } catch (err) {
          this.handlerFailed(event, 'once handler', err);
        }
      }
      this.onceHandlers.delete(event);
    }

    for (const handler of this.wildcardHandlers) {
      try {
        handler(event, data);
      } catch (err) {
        this.handlerFailed(event, 'wildcard handler', err);
      }
    }
  }

  off<K extends keyof TourEventMap>(event: K, handler?: EventHandler<TourEventMap[K]>): void {
    if (!handler) {
      this.handlers.delete(event);
      this.onceHandlers.delete(event);
      return;
    }
    this.handlers.get(event)?.delete(handler as EventHandler<unknown>);
    this.onceHandlers.get(event)?.delete(handler as EventHandler<unknown>);
  }

  removeAllListeners(): void {
    this.handlers.clear();
    this.onceHandlers.clear();
    this.wildcardHandlers.clear();
  }

  getHistory(): ReadonlyArray<{ event: string; data: unknown; timestamp: number }> {
    return this.history;
  }

  clearHistory(): void {
    this.history = [];
  }
}
