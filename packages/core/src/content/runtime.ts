import type { StepConfig, WalkLoomConfig } from '../types';
import {
  compileAudience,
  type AudienceContext,
  type AudiencePredicate,
  type AudienceRule,
} from './audience';
import { flagAllows, type FlagProvider } from './flags';
import { hashJSON } from './hash';
import {
  BoundaryScheduler,
  isLive,
  parseSchedule,
  type ContentSchedule,
  type ParsedSchedule,
} from './schedule';
import { ContentFetchError, type ContentSource } from './sources';

/** A tour as delivered by a CMS: a tour config plus when, to whom and behind which flag it shows. */
export interface TourDocument extends Partial<Omit<WalkLoomConfig, 'id' | 'steps'>> {
  id: string;
  steps: StepConfig[];
  schedule?: ContentSchedule;
  audience?: AudienceRule;
  /** Feature flag that must be on (`"key"`) or off (`"!key"`). */
  flag?: string;
  /** Higher wins when several tours want to start at once. */
  priority?: number;
  /** The CMS's own revision marker; informational. */
  revision?: string | number;
}

export interface ContentChange {
  added: TourDocument[];
  updated: TourDocument[];
  removed: string[];
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface ContentOptions {
  source: ContentSource;
  /** Who is viewing, for audience rules: `{ user: { id, plan, … }, … }`. */
  context?: AudienceContext;
  flags?: FlagProvider;
  /**
   * Keeps the last good content so tours are available instantly on the next visit, then
   * revalidates in the background. Default: `localStorage`, one week. `false` disables it.
   */
  cache?: false | { key?: string; storage?: StorageLike; maxAge?: number };
  /** Revalidate this often while the page is visible, in ms (default 5 minutes; 0 = never). */
  pollInterval?: number;
  retry?: { attempts?: number; baseDelay?: number; maxDelay?: number };
  /** Fetch failures, rejected documents and storage errors. Never thrown. */
  onError?: (error: Error) => void;
  /** Clock override for tests. */
  now?: () => number;
}

export interface ContentRuntime {
  /** Resolves once content is available (from cache or network) or the first fetch has failed. */
  readonly ready: Promise<void>;
  /** Tours that may show right now, highest priority first. */
  eligible(): TourDocument[];
  /** Every valid document, eligible or not. */
  documents(): TourDocument[];
  /** An eligible tour, as an engine config. */
  getTour(id: string): WalkLoomConfig | null;
  /** Fires when the set of eligible tours, or the content of one, changes. */
  onChange(listener: (change: ContentChange) => void): () => void;
  /** Replaces the audience context and re-evaluates audience rules. */
  setContext(context: AudienceContext): void;
  /** Fetches now. Concurrent calls share one request. */
  refresh(): Promise<void>;
  destroy(): void;
}

interface Entry {
  doc: TourDocument;
  hash: string;
  audience: AudiencePredicate | null;
  schedule: ParsedSchedule;
}

interface CachePayload {
  v: 1;
  at: number;
  docs: unknown[];
}

const CONTENT_KEYS = ['schedule', 'audience', 'flag', 'priority', 'revision'] as const;

/** Strips content metadata, leaving a config for `new WalkLoomEngine()`. */
export function toTourConfig(doc: TourDocument): WalkLoomConfig {
  const config: Record<string, unknown> = { ...doc };
  for (const k of CONTENT_KEYS) delete config[k];
  return config as unknown as WalkLoomConfig;
}

/** Validates one raw document. Returns the reason when it is rejected. */
export function normalizeDocument(raw: unknown): Entry | string {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 'not an object';
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === 'number' && Number.isFinite(r.id) ? String(r.id) : r.id;
  if (typeof id !== 'string' || !id.trim() || id.length > 200) return 'missing or invalid "id"';
  if (!Array.isArray(r.steps) || r.steps.length === 0) return `"${id}" has no steps`;
  const bad = r.steps.findIndex((s) => !s || typeof s !== 'object' || Array.isArray(s));
  if (bad !== -1) return `"${id}" step ${bad + 1} is missing or not an object`;
  if (r.flag !== undefined && typeof r.flag !== 'string') return `"${id}" has a non-string "flag"`;
  if (r.priority !== undefined && !(typeof r.priority === 'number' && Number.isFinite(r.priority)))
    return `"${id}" has a non-numeric "priority"`;
  const schedule = parseSchedule(r.schedule as ContentSchedule | undefined);
  if (!schedule) return `"${id}" has an invalid or empty schedule`;
  let audience: AudiencePredicate | null = null;
  if (r.audience !== undefined && r.audience !== null) {
    try {
      audience = compileAudience(r.audience as AudienceRule, id);
    } catch (e) {
      return `"${id}" audience: ${(e as Error).message}`;
    }
  }
  const doc = { ...r, id } as TourDocument;
  return { doc, hash: hashJSON(doc), audience, schedule };
}

export function createContent(options: ContentOptions): ContentRuntime {
  const { source, flags } = options;
  const now = options.now ?? Date.now;
  const pollInterval = options.pollInterval ?? 5 * 60_000;
  const attempts = Math.max(1, options.retry?.attempts ?? 4);
  const baseDelay = options.retry?.baseDelay ?? 500;
  const maxDelay = options.retry?.maxDelay ?? 30_000;
  const report = (e: unknown) => {
    try {
      options.onError?.(e instanceof Error ? e : new Error(String(e)));
    } catch {
      /* a failing error handler must not break content delivery */
    }
  };

  // Polling re-delivers the same bad document; say so once, not every few minutes.
  const warned = new Set<string>();
  const warnOnce = (message: string) => {
    if (warned.has(message) || warned.size > 500) return;
    warned.add(message);
    report(new Error(message));
  };

  const cacheOpt = options.cache === false ? null : (options.cache ?? {});
  const storage: StorageLike | null =
    cacheOpt?.storage ?? (cacheOpt && typeof localStorage !== 'undefined' ? localStorage : null);
  const cacheKey = `walkloom:content:${cacheOpt?.key ?? source.name}`;
  const maxAge = cacheOpt?.maxAge ?? 7 * 24 * 3600_000;

  let context: AudienceContext = options.context ?? {};
  const docs = new Map<string, Entry>();
  /** id → hash of the eligible version last announced. */
  const eligibleSet = new Map<string, string>();
  const audienceIds = new Set<string>();
  const flaggedIds = new Set<string>();
  const listeners = new Set<(change: ContentChange) => void>();
  let sorted: TourDocument[] | null = null;
  let snapshotAt = -Infinity;
  let lastFresh = -Infinity;
  let destroyed = false;
  const abort = new AbortController();
  const cleanups: (() => void)[] = [];

  const scheduler = new BoundaryScheduler((due) => recompute(due), now);

  const allows = (e: Entry): boolean => {
    if (!isLive(e.schedule, now()) || !flagAllows(flags, e.doc.flag)) return false;
    if (!e.audience) return true;
    try {
      return e.audience(context);
    } catch {
      return false;
    }
  };

  /** Re-evaluates only `ids` (default: everything) and announces the difference. */
  function recompute(ids?: Iterable<string>): void {
    const change: ContentChange = { added: [], updated: [], removed: [] };
    const keys = ids ?? new Set([...docs.keys(), ...eligibleSet.keys()]);
    for (const id of keys) {
      const entry = docs.get(id);
      const shown = eligibleSet.get(id);
      if (entry && allows(entry)) {
        if (shown === entry.hash) continue;
        eligibleSet.set(id, entry.hash);
        (shown === undefined ? change.added : change.updated).push(entry.doc);
      } else if (shown !== undefined) {
        eligibleSet.delete(id);
        change.removed.push(id);
      }
    }
    if (!change.added.length && !change.updated.length && !change.removed.length) return;
    sorted = null;
    for (const listener of [...listeners]) {
      try {
        listener(change);
      } catch (e) {
        report(e);
      }
    }
  }

  /**
   * Applies a snapshot. Our own fetches are sequential (single-flight), so they always apply;
   * snapshots from the cache or another tab apply only if newer. Returns the valid raw documents.
   */
  function apply(raw: unknown[], at: number, own = false): unknown[] | null {
    if (!own && at <= snapshotAt) return null;
    snapshotAt = Math.max(snapshotAt, at);
    const next = new Map<string, Entry>();
    const valid: unknown[] = [];
    for (const item of raw) {
      const id = (item as { id?: unknown } | null)?.id;
      // Unchanged documents keep their compiled audience: only edits pay to recompile.
      const result = normalizeDocument(item);
      if (typeof result === 'string') {
        warnOnce(`[WalkLoom content] Ignored a document from ${source.name}: ${result}`);
        continue;
      }
      if (next.has(result.doc.id)) {
        warnOnce(`[WalkLoom content] Duplicate tour id "${String(id)}"; kept the first.`);
        continue;
      }
      const prev = docs.get(result.doc.id);
      next.set(result.doc.id, prev && prev.hash === result.hash ? prev : result);
      valid.push(item);
    }
    for (const id of docs.keys()) if (!next.has(id)) scheduler.delete(id);
    docs.clear();
    audienceIds.clear();
    flaggedIds.clear();
    for (const [id, entry] of next) {
      docs.set(id, entry);
      if (entry.audience) audienceIds.add(id);
      if (entry.doc.flag) flaggedIds.add(id);
      scheduler.set(id, entry.schedule);
    }
    sorted = null;
    recompute();
    return valid;
  }

  function persist(valid: unknown[], at: number): void {
    if (!storage) return;
    try {
      storage.setItem(cacheKey, JSON.stringify({ v: 1, at, docs: valid } satisfies CachePayload));
    } catch (e) {
      report(e); // quota exceeded or storage disabled: keep working from memory
    }
  }

  function readCache(text: string | null): CachePayload | null {
    if (!text) return null;
    try {
      const p = JSON.parse(text) as CachePayload;
      return p && p.v === 1 && typeof p.at === 'number' && Array.isArray(p.docs) ? p : null;
    } catch {
      return null;
    }
  }

  // ─── Fetching ───────────────────────────────────────────

  let pollTimer: ReturnType<typeof setTimeout> | null = null;
  const hidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';

  /** Next poll, jittered ±10% so tabs and clients drift apart instead of hitting the CMS together. */
  function schedulePoll(): void {
    if (pollTimer !== null) clearTimeout(pollTimer);
    pollTimer = null;
    if (destroyed || pollInterval <= 0 || hidden()) return;
    pollTimer = setTimeout(() => void refresh(), pollInterval * (0.9 + Math.random() * 0.2));
  }

  const sleep = (ms: number) =>
    new Promise<void>((resolve) => {
      const t = setTimeout(resolve, ms);
      abort.signal.addEventListener('abort', () => (clearTimeout(t), resolve()), { once: true });
    });

  async function load(): Promise<void> {
    for (let attempt = 0; ; attempt++) {
      try {
        const raw = await source.fetch(abort.signal);
        if (destroyed) return;
        const at = now();
        lastFresh = at;
        if (raw) {
          if (!Array.isArray(raw))
            throw new ContentFetchError(`${source.name} returned a non-array`, 200, false);
          const valid = apply(raw, at, true);
          if (valid) persist(valid, at);
        }
        return;
      } catch (e) {
        if (destroyed) return;
        const retryable = !(e instanceof ContentFetchError) || e.retryable;
        if (!retryable || attempt + 1 >= attempts) {
          // Keep serving the last good content.
          report(e);
          return;
        }
        // Exponential backoff with full jitter.
        await sleep(Math.random() * Math.min(maxDelay, baseDelay * 2 ** attempt));
        if (destroyed) return;
      }
    }
  }

  let inflight: Promise<void> | null = null;
  function refresh(): Promise<void> {
    if (destroyed) return Promise.resolve();
    return (inflight ??= load().finally(() => {
      inflight = null;
      schedulePoll();
    }));
  }

  // ─── Boot ───────────────────────────────────────────────

  if (storage) {
    let cached: CachePayload | null = null;
    try {
      cached = readCache(storage.getItem(cacheKey));
    } catch (e) {
      report(e);
    }
    if (cached && now() - cached.at <= maxAge) {
      apply(cached.docs, cached.at);
      lastFresh = cached.at;
    }
  }

  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== cacheKey) return;
      const p = readCache(e.newValue);
      // Another tab fetched: take its content and push our own poll back.
      if (p && apply(p.docs, p.at)) {
        lastFresh = Math.max(lastFresh, p.at);
        schedulePoll();
      }
    };
    const onVisibility = () => {
      if (hidden()) {
        if (pollTimer !== null) clearTimeout(pollTimer);
        pollTimer = null;
        return;
      }
      scheduler.check(); // timers drift while a device sleeps
      if (pollInterval > 0 && now() - lastFresh >= pollInterval) void refresh();
      else schedulePoll();
    };
    const onOnline = () => void refresh();
    window.addEventListener('storage', onStorage);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', onOnline);
    cleanups.push(() => {
      window.removeEventListener('storage', onStorage);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', onOnline);
    });
  }

  if (source.subscribe) {
    let debounce: ReturnType<typeof setTimeout> | null = null;
    // CMS events arrive in bursts (one per field on save): coalesce them into one fetch.
    const off = source.subscribe(() => {
      if (debounce !== null) clearTimeout(debounce);
      debounce = setTimeout(() => {
        debounce = null;
        void refresh();
      }, 250);
    });
    cleanups.push(() => {
      if (debounce !== null) clearTimeout(debounce);
      off();
    });
  }
  if (flags?.subscribe) cleanups.push(flags.subscribe(() => recompute(flaggedIds)));

  const first = refresh();
  const ready = docs.size || snapshotAt > -Infinity ? Promise.resolve() : first;

  return {
    ready,
    eligible() {
      if (!sorted) {
        sorted = [...eligibleSet.keys()]
          .map((id) => docs.get(id)!.doc)
          .sort(
            (a, b) =>
              (b.priority ?? 0) - (a.priority ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
          );
      }
      return sorted.slice();
    },
    documents: () => [...docs.values()].map((e) => e.doc),
    getTour(id) {
      const entry = eligibleSet.has(id) ? docs.get(id) : undefined;
      return entry ? toTourConfig(entry.doc) : null;
    },
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setContext(next) {
      context = next ?? {};
      recompute(audienceIds);
    },
    refresh,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      abort.abort();
      if (pollTimer !== null) clearTimeout(pollTimer);
      scheduler.destroy();
      for (const c of cleanups) c();
      listeners.clear();
    },
  };
}
