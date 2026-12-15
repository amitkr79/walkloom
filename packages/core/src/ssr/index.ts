import type { WalkLoomConfig, TourState, TourProgress } from '../types';
import type { TourEventMap } from '../events';
import type { WalkLoomEngine } from '../engine';

export function isServer(): boolean {
  return typeof window === 'undefined' || typeof document === 'undefined';
}

export function isBrowser(): boolean {
  return !isServer();
}

export function safeWindow(): Window | null {
  return isBrowser() ? window : null;
}

export function safeDocument(): Document | null {
  return isBrowser() ? document : null;
}

export function safeLocalStorage(): Storage | null {
  if (isServer()) return null;
  try {
    const key = '__walkloom_test__';
    localStorage.setItem(key, '1');
    localStorage.removeItem(key);
    return localStorage;
  } catch {
    return null;
  }
}

export function safeSessionStorage(): Storage | null {
  if (isServer()) return null;
  try {
    const key = '__walkloom_test__';
    sessionStorage.setItem(key, '1');
    sessionStorage.removeItem(key);
    return sessionStorage;
  } catch {
    return null;
  }
}

export function onBrowserReady(callback: () => void): void {
  if (isServer()) return;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', callback, { once: true });
  } else {
    callback();
  }
}

export function createNoopStorage(): Storage {
  const store = new Map<string, string>();

  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string): string | null {
      return store.get(key) ?? null;
    },
    key(index: number): string | null {
      const keys = Array.from(store.keys());
      return keys[index] ?? null;
    },
    removeItem(key: string): void {
      store.delete(key);
    },
    setItem(key: string, value: string): void {
      store.set(key, value);
    },
  };
}

export interface SSRSafeRefHandle<T> {
  current: T | null;
  ensure(): T;
}

export function ssrSafeRef<T>(factory: () => T): SSRSafeRefHandle<T> {
  let instance: T | null = null;

  return {
    get current() {
      return instance;
    },
    ensure(): T {
      if (isServer()) {
        throw new Error('ssrSafeRef.ensure() called on the server. Guard with isBrowser() check.');
      }
      if (instance === null) {
        instance = factory();
      }
      return instance;
    },
  };
}

type EngineMethod =
  'start' | 'next' | 'prev' | 'goTo' | 'skip' | 'complete' | 'pause' | 'resume' | 'destroy';

export class SSRSafeEngine {
  private config: WalkLoomConfig;
  private engine: WalkLoomEngine | null = null;
  private pendingSubscribers: Array<(state: TourState) => void> = [];

  constructor(config: WalkLoomConfig) {
    this.config = config;
  }

  async hydrate(): Promise<void> {
    if (isServer() || this.engine) return;

    const { WalkLoomEngine } = await import('../engine');
    this.engine = new WalkLoomEngine(this.config);

    for (const subscriber of this.pendingSubscribers) {
      this.engine.subscribe(subscriber);
    }
    this.pendingSubscribers = [];
  }

  subscribe(callback: (state: TourState) => void): () => void {
    if (this.engine) {
      return this.engine.subscribe(callback);
    }
    this.pendingSubscribers.push(callback);
    return () => {
      const idx = this.pendingSubscribers.indexOf(callback);
      if (idx >= 0) this.pendingSubscribers.splice(idx, 1);
    };
  }

  getState(): TourState | null {
    return this.engine?.getState() ?? null;
  }

  isHydrated(): boolean {
    return this.engine !== null;
  }

  private invoke(method: EngineMethod, ...args: unknown[]): void {
    if (!this.engine) return;
    const fn = this.engine[method] as (...a: unknown[]) => void;
    fn.call(this.engine, ...args);
  }

  start(): void {
    this.invoke('start');
  }
  next(): void {
    this.invoke('next');
  }
  prev(): void {
    this.invoke('prev');
  }
  goTo(index: number): void {
    this.invoke('goTo', index);
  }
  skip(): void {
    this.invoke('skip');
  }
  complete(): void {
    this.invoke('complete');
  }
  pause(): void {
    this.invoke('pause');
  }
  resume(): void {
    this.invoke('resume');
  }
  destroy(): void {
    this.invoke('destroy');
    this.engine = null;
  }
}

// ─── DeferredEngine ──────────────────────────────────────
// Queues API calls during SSR and auto-initializes on first browser-side call.

type QueuedCall =
  | { method: 'start'; args: [number?] }
  | { method: 'next'; args: [] }
  | { method: 'prev'; args: [] }
  | { method: 'goTo'; args: [number] }
  | { method: 'skip'; args: [string?] }
  | { method: 'complete'; args: [] }
  | { method: 'pause'; args: [] }
  | { method: 'resume'; args: [] };

const IDLE_STATE: TourState = {
  id: '',
  status: 'idle',
  currentStep: null,
  currentStepIndex: -1,
  steps: [],
  progress: { current: 0, total: 0, percentage: 0 },
  startedAt: null,
  completedAt: null,
};

export class DeferredEngine {
  private config: WalkLoomConfig;
  private engine: WalkLoomEngine | null = null;
  private queue: QueuedCall[] = [];
  private subscribers = new Set<(state: TourState) => void>();
  private eventHandlers: Array<{ event: string; handler: (...args: unknown[]) => void }> = [];
  private initializing = false;

  constructor(config: WalkLoomConfig) {
    this.config = config;
  }

  private async ensureEngine(): Promise<WalkLoomEngine> {
    if (this.engine) return this.engine;
    if (this.initializing) {
      return new Promise((resolve) => {
        const check = setInterval(() => {
          if (this.engine) {
            clearInterval(check);
            resolve(this.engine);
          }
        }, 10);
      });
    }

    this.initializing = true;
    const { WalkLoomEngine } = await import('../engine');
    this.engine = new WalkLoomEngine(this.config);

    for (const sub of this.subscribers) {
      this.engine.subscribe(sub);
    }
    for (const { event, handler } of this.eventHandlers) {
      (this.engine.on as (e: string, h: (...a: unknown[]) => void) => void)(event, handler);
    }

    for (const call of this.queue) {
      const fn = this.engine[call.method] as (...a: unknown[]) => unknown;
      await fn.call(this.engine, ...call.args);
    }
    this.queue = [];
    this.initializing = false;

    return this.engine;
  }

  private enqueueOrRun(call: QueuedCall): void {
    if (isServer()) {
      this.queue.push(call);
      return;
    }
    this.ensureEngine().then((eng) => {
      if (!this.queue.includes(call)) {
        const fn = eng[call.method] as (...a: unknown[]) => unknown;
        fn.call(eng, ...call.args);
      }
    });
  }

  async start(fromStep?: number): Promise<void> {
    if (isServer()) {
      this.queue.push({ method: 'start', args: [fromStep] });
      return;
    }
    const eng = await this.ensureEngine();
    await eng.start(fromStep);
  }

  async next(): Promise<void> {
    if (isServer()) {
      this.queue.push({ method: 'next', args: [] });
      return;
    }
    const eng = await this.ensureEngine();
    await eng.next();
  }

  async prev(): Promise<void> {
    if (isServer()) {
      this.queue.push({ method: 'prev', args: [] });
      return;
    }
    const eng = await this.ensureEngine();
    await eng.prev();
  }

  async goTo(index: number): Promise<void> {
    if (isServer()) {
      this.queue.push({ method: 'goTo', args: [index] });
      return;
    }
    const eng = await this.ensureEngine();
    await eng.goTo(index);
  }

  async skip(reason?: string): Promise<void> {
    if (isServer()) {
      this.queue.push({ method: 'skip', args: [reason] });
      return;
    }
    const eng = await this.ensureEngine();
    await eng.skip(reason);
  }

  async complete(): Promise<void> {
    if (isServer()) {
      this.queue.push({ method: 'complete', args: [] });
      return;
    }
    const eng = await this.ensureEngine();
    await eng.complete();
  }

  pause(): void {
    this.enqueueOrRun({ method: 'pause', args: [] });
  }

  resume(): void {
    this.enqueueOrRun({ method: 'resume', args: [] });
  }

  destroy(): void {
    this.queue = [];
    this.engine?.destroy();
    this.engine = null;
  }

  getState(): TourState {
    if (this.engine) return this.engine.getState();
    return {
      ...IDLE_STATE,
      id: this.config.id ?? '',
      steps: [],
      progress: { current: 0, total: this.config.steps.length, percentage: 0 },
    };
  }

  get isActive(): boolean {
    return this.engine?.isActive ?? false;
  }

  get isPaused(): boolean {
    return this.engine?.isPaused ?? false;
  }

  get isCompleted(): boolean {
    return this.engine?.isCompleted ?? false;
  }

  get progress(): TourProgress {
    return this.engine?.progress ?? { current: 0, total: this.config.steps.length, percentage: 0 };
  }

  get isHydrated(): boolean {
    return this.engine !== null;
  }

  subscribe(callback: (state: TourState) => void): () => void {
    this.subscribers.add(callback);
    if (this.engine) {
      return this.engine.subscribe(callback);
    }
    return () => {
      this.subscribers.delete(callback);
    };
  }

  on<K extends keyof TourEventMap>(event: K, handler: (data: TourEventMap[K]) => void): void {
    this.eventHandlers.push({ event, handler: handler as (...args: unknown[]) => void });
    if (this.engine) {
      this.engine.on(event, handler);
    }
  }
}

// ─── NonceManager ────────────────────────────────────────
// CSP-compatible style injection with nonce support.

let globalNonce: string | undefined;

export function setGlobalNonce(nonce: string): void {
  globalNonce = nonce;
}

export class NonceManager {
  private nonce: string | undefined;

  constructor(nonce?: string) {
    this.nonce = nonce;
  }

  getNonce(): string | undefined {
    return this.nonce ?? globalNonce;
  }

  createStyleElement(css: string): HTMLStyleElement {
    const doc = safeDocument();
    if (!doc) {
      throw new Error('NonceManager.createStyleElement() called on the server.');
    }

    const style = doc.createElement('style');
    const nonce = this.getNonce();
    if (nonce) {
      style.setAttribute('nonce', nonce);
    }
    style.textContent = css;
    return style;
  }

  injectStyles(css: string, id?: string): HTMLStyleElement {
    const doc = safeDocument();
    if (!doc) {
      throw new Error('NonceManager.injectStyles() called on the server.');
    }

    if (id) {
      const existing = doc.getElementById(id) as HTMLStyleElement | null;
      if (existing) {
        existing.textContent = css;
        return existing;
      }
    }

    const style = this.createStyleElement(css);
    if (id) {
      style.id = id;
    }
    doc.head.appendChild(style);
    return style;
  }

  removeStyles(id: string): void {
    const doc = safeDocument();
    if (!doc) return;
    const el = doc.getElementById(id);
    el?.remove();
  }
}

// ─── Hydration Utilities ─────────────────────────────────

export function waitForHydration(): Promise<void> {
  if (isServer()) return Promise.resolve();

  return new Promise((resolve) => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      resolve();
    };
    // Same reason as the scroll settle wait: animation callbacks never arrive
    // in a background tab or an offscreen frame, and hydration must not stall.
    timer = setTimeout(finish, 50);
    requestAnimationFrame(finish);
  });
}

export type EffectHook = (effect: () => void | (() => void), deps?: unknown[]) => void;

// Framework bindings import this to pick the right effect hook.
// Returns a marker that framework packages resolve to useLayoutEffect (client) or useEffect (server).
export const useIsomorphicLayoutEffect: 'useLayoutEffect' | 'useEffect' =
  /* @__PURE__ */ isBrowser() ? 'useLayoutEffect' : 'useEffect';
