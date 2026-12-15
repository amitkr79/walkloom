import type { RoutePattern, TargetConfig, TriggerConfig } from '../types';
import { browserRouter, type RouterAdapter } from '../router';
import { isVisible, resolveTarget } from '../targeting/resolver';

export interface TriggerState {
  showCount: number;
  lastShown: number | null;
  cooldownUntil: number | null;
  enabled: boolean;
}

export interface TriggerCallbacks {
  onFire: () => void | Promise<void>;
  onCancel?: () => void;
}

export interface TriggerOptions {
  /** Route source for `route` gating; defaults to `browserRouter()`. */
  router?: RouterAdapter;
}

const STORAGE_PREFIX = 'walkloom_trigger_';
const UNITS: Record<string, number> = { s: 1e3, m: 6e4, h: 36e5, d: 864e5 };

function parseDuration(duration: string): number {
  const match = /^(\d+)(s|m|h|d)$/.exec(duration);
  return match ? Number(match[1]) * UNITS[match[2]!]! : 0;
}

/**
 * Compiles a route pattern. Strings match the pathname exactly, with `*`
 * (anything) and `:param` (one segment) wildcards and an optional trailing
 * slash. RegExps test the full path including search and hash.
 */
export function compileRoute(pattern: RoutePattern): (path: string) => boolean {
  if (pattern instanceof RegExp) {
    // A /g or /y regex keeps lastIndex between test() calls; strip them.
    const re = new RegExp(pattern.source, pattern.flags.replace(/[gy]/g, ''));
    return (path) => re.test(path);
  }
  const source = pattern
    .replace(/\/+$/, '')
    .split(/(\*|:[A-Za-z_]\w*)/)
    .map((part) =>
      part === '*'
        ? '.*'
        : part.startsWith(':')
          ? '[^/]+'
          : part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'),
    )
    .join('');
  const re = new RegExp(`^${source}/?$`);
  return (path) => re.test(path.split(/[?#]/)[0]!);
}

/**
 * Decides *when* a tour starts: on load, first visit, idle, custom checks,
 * DOM events, a delay, or when an element appears — optionally only on
 * matching routes. Show counts and cooldowns persist in localStorage, or per
 * user in your own store via `TriggerConfig.state`.
 *
 * Firing only calls `onFire`; starting the tour (and queueing it behind
 * others) is the caller's job — see `TourManager`.
 */
import { normalizeIntent, recordVisit, watchIntent } from './intent';

/** Visits are counted once per page load per tour, not per arm(). */
const visitCounted = new Set<string>();

export class TriggerEngine {
  private readonly config: TriggerConfig;
  private readonly callbacks: TriggerCallbacks;
  private readonly router: RouterAdapter;
  private state: TriggerState;

  /** Cleanups for whatever the current arm() set up. */
  private armed: Array<() => void> = [];
  /** Bumped on every arm/disarm so async checks can tell they are stale. */
  private generation = 0;
  private routeCleanup: (() => void) | null = null;
  /** Storage key suffix: `<scope>:<tourId>` or `<tourId>`. */
  private readonly stateKey: string;
  /** Pending async load from `config.state.storage`; setup() waits for it. */
  private loading: Promise<void> | null = null;
  private setupToken = 0;

  constructor(
    tourId: string,
    config: TriggerConfig,
    callbacks: TriggerCallbacks,
    options: TriggerOptions = {},
  ) {
    this.config = config;
    this.callbacks = callbacks;
    this.router = options.router ?? browserRouter();
    const scope = config.state?.scope;
    this.stateKey = scope ? `${scope}:${tourId}` : tourId;
    const storage = config.state?.storage;
    if (storage) {
      this.state = parseState(null);
      this.loading = Promise.resolve()
        .then(() => storage.get(`${STORAGE_PREFIX}${this.stateKey}`))
        .then((raw) => {
          // Keep anything that changed while loading (e.g. disable()).
          if (this.state.showCount === 0 && this.state.enabled) this.state = parseState(raw);
        })
        .catch((err: unknown) => console.warn('[WalkLoom] Trigger state load failed:', err));
    } else {
      this.state = this.loadState();
    }
  }

  get priority(): number {
    return this.config.priority ?? 0;
  }

  setup(): void {
    this.teardown();
    if (this.loading) {
      const token = this.setupToken;
      void this.loading.then(() => {
        if (token !== this.setupToken) return; // torn down or re-setup meanwhile
        this.loading = null;
        this.setup();
      });
      return;
    }
    if (!this.canFire()) return;

    const { route } = this.config;
    if (route === undefined) {
      this.arm();
      return;
    }

    const matchers = (Array.isArray(route) ? route : [route]).map(compileRoute);
    let matched = false;
    const check = () => {
      const now = matchers.some((m) => m(this.router.currentPath()));
      if (now === matched) return;
      matched = now;
      if (now) this.arm();
      else this.disarm();
    };
    this.routeCleanup = this.router.subscribe?.(check) ?? null;
    check();
  }

  fire(): void {
    if (!this.canFire()) return;

    this.state.showCount++;
    this.state.lastShown = Date.now();
    if (this.config.auto?.cooldown) {
      this.state.cooldownUntil = Date.now() + parseDuration(this.config.auto.cooldown);
    }
    this.saveState();

    try {
      void Promise.resolve(this.callbacks.onFire()).catch(reportFireError);
    } catch (err) {
      reportFireError(err);
    }
  }

  cancel(): void {
    this.teardown();
    this.callbacks.onCancel?.();
  }

  canFire(): boolean {
    return this.state.enabled && !this.isInCooldown() && !this.isMaxShowsReached();
  }

  enable(): void {
    this.state.enabled = true;
    this.saveState();
  }

  disable(): void {
    this.state.enabled = false;
    this.saveState();
    this.teardown();
  }

  reset(): void {
    this.state = { showCount: 0, lastShown: null, cooldownUntil: null, enabled: true };
    this.saveState();
  }

  getState(): TriggerState {
    return { ...this.state };
  }

  teardown(): void {
    this.setupToken++;
    this.disarm();
    this.routeCleanup?.();
    this.routeCleanup = null;
  }

  // ─── Arming ────────────────────────────────────────────

  private arm(): void {
    this.disarm();
    const { type, auto, element, intent } = this.config;
    const delay = auto?.delay ?? 0;

    switch (type ?? (intent ? 'intent' : element ? 'element' : auto ? 'auto' : 'manual')) {
      case 'intent':
        this.armIntent();
        break;
      case 'auto':
        this.armAuto();
        break;
      case 'event':
        this.armEvents();
        break;
      case 'schedule':
        if (delay > 0) this.after(delay, () => this.fire());
        break;
      case 'element':
        if (element) this.armElement(element);
        break;
      default: // manual
        break;
    }
  }

  private disarm(): void {
    this.generation++;
    for (const cleanup of this.armed.splice(0)) cleanup();
  }

  /** Runs `fn` after `ms` (next microtask for 0) unless disarmed first. */
  private after(ms: number, fn: () => void): void {
    const generation = this.generation;
    if (ms > 0) {
      const timer = setTimeout(fn, ms);
      this.armed.push(() => clearTimeout(timer));
    } else {
      queueMicrotask(() => {
        if (generation === this.generation) fn();
      });
    }
  }

  /**
   * Arms a user-intent signal. The visit counter is bumped once per page load
   * so `repeat-visit` counts visits, not re-arms (a route change re-arms).
   */
  private armIntent(): void {
    const intent = normalizeIntent(this.config.intent);
    if (!intent) return;

    if (!visitCounted.has(this.stateKey)) {
      visitCounted.add(this.stateKey);
      recordVisit(this.stateKey);
    }

    const generation = this.generation;
    const delay = this.config.auto?.delay ?? 0;
    const cleanup = watchIntent(intent, this.stateKey, () => {
      if (generation !== this.generation) return;
      if (delay > 0) this.after(delay, () => this.fire());
      else this.fire();
    });
    this.armed.push(cleanup);
  }

  private armAuto(): void {
    const auto = this.config.auto ?? {}; // bare `type: 'auto'` means page-load
    const delay = auto.delay ?? 0;

    switch (auto.condition) {
      case 'first-visit':
        if (this.state.showCount === 0) this.after(delay, () => this.fire());
        break;
      case 'idle':
        this.armIdle(delay > 0 ? delay : 30_000);
        break;
      case 'custom': {
        const custom = auto.custom;
        if (!custom) break;
        const generation = this.generation;
        this.after(delay, () => {
          Promise.resolve()
            .then(custom)
            .then((ok) => {
              // The route may have changed (or teardown run) while it was pending.
              if (ok && generation === this.generation) this.fire();
            })
            .catch(reportFireError);
        });
        break;
      }
      default: // page-load
        this.after(delay, () => this.fire());
    }
  }

  private armIdle(timeout: number): void {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const reset = () => {
      clearTimeout(timer);
      timer = setTimeout(() => this.fire(), timeout);
    };
    const events = ['pointermove', 'pointerdown', 'keydown', 'scroll', 'touchstart'];
    for (const event of events) {
      document.addEventListener(event, reset, { passive: true, capture: true });
    }
    this.armed.push(() => {
      clearTimeout(timer);
      for (const event of events) document.removeEventListener(event, reset, { capture: true });
    });
    reset();
  }

  private armEvents(): void {
    const { start = [], stop = [] } = this.config.events ?? {};
    const fire = () => this.fire();
    const cancel = () => this.callbacks.onCancel?.();
    for (const event of start) document.addEventListener(event, fire);
    for (const event of stop) document.addEventListener(event, cancel);
    this.armed.push(() => {
      for (const event of start) document.removeEventListener(event, fire);
      for (const event of stop) document.removeEventListener(event, cancel);
    });
  }

  /**
   * Fires once the target is rendered, visible and intersecting the viewport.
   * Re-resolves (one pass per frame) on DOM changes, so a target that is
   * re-rendered, toggled by class/style or mounted late is still caught.
   */
  private armElement(target: string | TargetConfig): void {
    let observed: Element | null = null;
    let onScreen = false;
    let frame = 0;
    let done = false;

    const finish = () => {
      if (done || !observed || !onScreen || !isVisible(observed as HTMLElement)) return;
      done = true;
      this.disarm();
      this.fire();
    };

    const io =
      typeof IntersectionObserver === 'function'
        ? new IntersectionObserver((entries) => {
            const entry = entries[entries.length - 1];
            if (entry?.target !== observed) return;
            onScreen = entry.isIntersecting;
            finish();
          })
        : null;

    const check = () => {
      frame = 0;
      const el = resolveTarget(target)?.element ?? null;
      if (el !== observed) {
        if (observed) io?.unobserve(observed);
        observed = el;
        onScreen = !io; // without IntersectionObserver, presence + visibility is enough
        if (el) io?.observe(el);
      }
      finish();
    };

    const mo = new MutationObserver(() => {
      frame ||= requestAnimationFrame(check);
    });
    mo.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'style', 'hidden', 'open'],
    });
    this.armed.push(() => {
      done = true;
      mo.disconnect();
      io?.disconnect();
      if (frame) cancelAnimationFrame(frame);
    });
    check();
  }

  // ─── Persistence ───────────────────────────────────────

  private isInCooldown(): boolean {
    return this.state.cooldownUntil !== null && Date.now() < this.state.cooldownUntil;
  }

  private isMaxShowsReached(): boolean {
    const maxShows = this.config.auto?.maxShows;
    return maxShows !== undefined && maxShows > 0 && this.state.showCount >= maxShows;
  }

  private loadState(): TriggerState {
    try {
      return parseState(localStorage.getItem(`${STORAGE_PREFIX}${this.stateKey}`));
    } catch {
      return parseState(null); // storage unavailable: start fresh
    }
  }

  private saveState(): void {
    const key = `${STORAGE_PREFIX}${this.stateKey}`;
    const value = JSON.stringify(this.state);
    const storage = this.config.state?.storage;
    if (storage) {
      void Promise.resolve()
        .then(() => storage.set(key, value))
        .catch((err: unknown) => console.warn('[WalkLoom] Trigger state save failed:', err));
      return;
    }
    try {
      localStorage.setItem(key, value);
    } catch {
      // Storage unavailable (private mode / quota): counts last for this session.
    }
  }
}

/** Parses stored trigger state; anything missing or corrupt starts fresh. */
function parseState(raw: string | null): TriggerState {
  const fresh: TriggerState = { showCount: 0, lastShown: null, cooldownUntil: null, enabled: true };
  if (!raw) return fresh;
  try {
    const saved = JSON.parse(raw) as Partial<TriggerState>;
    return {
      showCount: Number(saved.showCount) || 0,
      lastShown: typeof saved.lastShown === 'number' ? saved.lastShown : null,
      cooldownUntil: typeof saved.cooldownUntil === 'number' ? saved.cooldownUntil : null,
      enabled: true,
    };
  } catch {
    return fresh;
  }
}

function reportFireError(err: unknown): void {
  console.error('[WalkLoom] Trigger failed:', err);
}
