/**
 * Loading heavy features on demand. AI targeting, analytics and the like
 * stay out of the initial bundle and are fetched (with `import()`) only when
 * a page actually needs them, without losing anything that happened before.
 *
 * ```ts
 * lazyPlugin(engine, async () => {
 *   const { AnalyticsReporter } = await import('@walkloom/analytics');
 *   const reporter = new AnalyticsReporter({ endpoint: '/events' });
 *   return (e) => reporter.attach(e);
 * });
 * ```
 */
import type { WalkLoomEngine } from '../engine';
import { EventEmitter } from '../events/emitter';
import { setAITargetResolver, type AITargetResolver } from '../targeting';

/**
 * Memoizes an async loader: one request at a time, the result cached once it
 * succeeds, and a failure forgotten so the next call tries again.
 */
export function lazy<T>(load: () => Promise<T>): () => Promise<T> {
  let pending: Promise<T> | null = null;
  return () =>
    (pending ??= load().catch((error: unknown) => {
      pending = null;
      throw error;
    }));
}

/**
 * Registers AI targeting that downloads only when a step first needs it: a
 * step whose `aiTarget` the DOM could not resolve. Until then no AI code is
 * fetched. Returns a function that unregisters it.
 *
 * ```ts
 * lazyAITargetResolver(async () => {
 *   const { SemanticTargeter, ClaudeProvider } = await import('@walkloom/ai');
 *   const targeter = new SemanticTargeter({ provider: new ClaudeProvider({ … }) });
 *   return (query) => targeter.findElement(query);
 * });
 * ```
 */
export function lazyAITargetResolver(load: () => Promise<AITargetResolver>): () => void {
  const resolver = lazy(load);
  setAITargetResolver(async (query, signal) => (await resolver())(query, signal));
  return () => setAITargetResolver(null);
}

export type PluginAttach = (engine: WalkLoomEngine) => void | (() => void);

export interface LazyPluginOptions {
  /**
   * When to start loading: `'idle'` (default) once the browser is idle,
   * `'start'` when a tour first starts, or `'now'`.
   */
  when?: 'idle' | 'start' | 'now';
  /** Events kept while loading; past this the oldest are dropped. Default 500. */
  maxBuffered?: number;
}

export interface LazyPlugin {
  /** Settles once the plugin is attached and has seen every buffered event. */
  ready: Promise<void>;
  /** Detaches the plugin, or cancels it if it has not loaded yet. */
  dispose(): void;
}

const ENGINE_EVENTS = new Set(['on', 'once', 'off', 'onAny']);

/**
 * Attaches a plugin that is loaded later, without losing the events that
 * happen meanwhile. From this call on, every engine event is recorded in a
 * bounded ring buffer; once the plugin has loaded and attached, it receives
 * them in their original order, then live events. A plugin that reads engine
 * state while replaying sees the current state, not the state at the time.
 */
export function lazyPlugin(
  engine: WalkLoomEngine,
  load: () => Promise<PluginAttach>,
  options: LazyPluginOptions = {},
): LazyPlugin {
  const capacity = Math.max(1, options.maxBuffered ?? 500);
  const ring: Array<[string, unknown]> = [];
  let head = 0; // index of the oldest entry once the ring is full
  let local: EventEmitter | null = null;
  let detach: (() => void) | void;
  let disposed = false;

  const stopRecording = engine.onAny((event, data) => {
    if (local) {
      (local.emit as (e: string, d: unknown) => void)(event, data);
    } else if (ring.length < capacity) {
      ring.push([event, data]);
    } else {
      ring[head] = [event, data];
      head = (head + 1) % capacity;
    }
  });

  let stopTrigger: (() => void) | undefined;
  let release!: () => void;
  const begin = new Promise<void>((resolve) => {
    release = resolve;
    const when = options.when ?? 'idle';
    if (when === 'now') resolve();
    else if (when === 'start') stopTrigger = engine.once('tour:start', () => resolve());
    else if (typeof requestIdleCallback === 'function') {
      const id = requestIdleCallback(() => resolve(), { timeout: 2000 });
      stopTrigger = () => cancelIdleCallback(id);
    } else {
      const id = setTimeout(resolve, 1);
      stopTrigger = () => clearTimeout(id);
    }
  });

  const ready = begin
    .then(() => (disposed ? undefined : load()))
    .then((attach) => {
      if (!attach || disposed) return;
      const emitter = new EventEmitter();
      // The plugin sees the real engine, except that it subscribes to a
      // private emitter, which replays the backlog before going live.
      const facade = new Proxy(engine, {
        get(target, key) {
          if (typeof key === 'string' && ENGINE_EVENTS.has(key)) {
            const method = emitter[key as keyof EventEmitter] as (...args: unknown[]) => unknown;
            return method.bind(emitter);
          }
          const value: unknown = Reflect.get(target, key, target);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
      detach = attach(facade);
      const emit = emitter.emit as (e: string, d: unknown) => void;
      for (let i = 0; i < ring.length; i++) emit.apply(emitter, ring[(head + i) % ring.length]!);
      ring.length = 0;
      local = emitter;
    });
  ready.catch((error: unknown) => {
    stopRecording();
    ring.length = 0;
    console.error('[WalkLoom] A lazily loaded plugin failed to load:', error);
  });

  return {
    ready,
    dispose() {
      disposed = true;
      stopTrigger?.();
      release(); // settle `ready` without loading
      stopRecording();
      ring.length = 0;
      local = null;
      if (typeof detach === 'function') detach();
    },
  };
}
