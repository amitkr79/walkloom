import type {
  AIProvider,
  AITargetResult,
  AIUsage,
  ContentContext,
  GeneratedContent,
  GeneratedTourStep,
  UserClassification,
  UserSignal,
} from './index';
import { AIBudgetExceededError } from './base';

/** Who a call is billed to. Each part that is set gets its own budget. */
export interface SpendScope {
  tenant?: string;
  user?: string;
}

/** A cap over a fixed window (default one day, UTC-aligned). */
export interface SpendLimit {
  maxCostUsd?: number;
  maxCalls?: number;
  windowMs?: number;
}

export interface SpendLimits {
  tenant?: SpendLimit;
  user?: SpendLimit;
}

export interface SpendTotals {
  costUsd: number;
  calls: number;
}

/**
 * Shared counter backend. `add` must be atomic and return the totals after the
 * add; `ttlMs` is how long the key must live. One Redis hash per key fits:
 * `HINCRBYFLOAT k cost d` + `HINCRBY k calls n` + `PEXPIRE k ttl` in a MULTI.
 */
export interface SpendStore {
  add(key: string, delta: SpendTotals, ttlMs: number): Promise<SpendTotals> | SpendTotals;
}

export interface SpendLimiterOptions {
  /** Caps per scope, or a function returning them (e.g. from the tenant's plan). */
  limits: SpendLimits | ((scope: SpendScope) => SpendLimits | Promise<SpendLimits>);
  /** Counter backend. Default: in-memory, correct only for a single server process. */
  store?: SpendStore;
  /** Fired when a cap blocks a call, with the scope key that ran out (`tenant:acme`). */
  onExceeded?: (key: string, totals: SpendTotals, limit: SpendLimit) => void;
  /** Clock, for tests. */
  now?: () => number;
}

const DAY = 86_400_000;

/**
 * In-memory `SpendStore`. Entries expire with their window and are swept as
 * new ones arrive, so memory stays proportional to the scopes active now.
 */
export function memorySpendStore(now: () => number = Date.now): SpendStore {
  const entries = new Map<string, SpendTotals & { expires: number }>();
  let nextSweep = 0;
  return {
    add(key, delta, ttlMs) {
      const t = now();
      if (t >= nextSweep) {
        for (const [k, v] of entries) if (v.expires <= t) entries.delete(k);
        nextSweep = t + 60_000;
      }
      let entry = entries.get(key);
      if (!entry || entry.expires <= t) {
        entry = { costUsd: 0, calls: 0, expires: t + ttlMs };
        entries.set(key, entry);
      }
      entry.costUsd += delta.costUsd;
      entry.calls += delta.calls;
      return { costUsd: entry.costUsd, calls: entry.calls };
    },
  };
}

export interface SpendLimiter {
  /**
   * Reserves one call for every scope, or throws `AIBudgetExceededError`
   * (nothing stays reserved). Pair it with `settle`, also when the call fails.
   */
  reserve(scope: SpendScope): Promise<SpendReservation>;
  /**
   * A provider billed to `scope`. Pass a factory so each request gets its own
   * provider instance: its usage then belongs to this scope alone, even when
   * other requests run at the same time. Constructing a provider is cheap.
   */
  provider(scope: SpendScope, create: () => AIProvider): AIProvider;
}

export interface SpendReservation {
  /** Records the call's actual cost (USD). A failed call passes 0. */
  settle(costUsd: number): Promise<void>;
}

/**
 * Per-tenant and per-user AI spend caps for your server, where the API key
 * lives. `guardProvider` caps one provider instance; this caps a customer
 * across every request, process and (with a shared store) server.
 *
 * A call is counted before it runs, so concurrent requests cannot all slip
 * under `maxCalls`. Cost is only known after a call, so `maxCostUsd` can be
 * overshot by the calls already in flight when it is reached.
 *
 * @example
 * const spend = createSpendLimiter({
 *   limits: { tenant: { maxCostUsd: 20 }, user: { maxCalls: 200 } },
 *   store: redisSpendStore, // omit for a single process
 * });
 * const ai = spend.provider({ tenant: org.id, user: user.id }, () =>
 *   new ClaudeProvider({ apiKey: process.env.ANTHROPIC_API_KEY! }),
 * );
 */
export function createSpendLimiter(options: SpendLimiterOptions): SpendLimiter {
  const now = options.now ?? Date.now;
  const store = options.store ?? memorySpendStore(now);

  async function caps(scope: SpendScope): Promise<Array<[string, SpendLimit, number]>> {
    const limits =
      typeof options.limits === 'function' ? await options.limits(scope) : options.limits;
    const out: Array<[string, SpendLimit, number]> = [];
    const add = (name: string, limit: SpendLimit | undefined) => {
      if (!limit || (limit.maxCalls === undefined && limit.maxCostUsd === undefined)) return;
      const windowMs = limit.windowMs ?? DAY;
      const bucket = Math.floor(now() / windowMs);
      // The window index is part of the key, so a new window starts at zero
      // without a reset job; the TTL lets the store drop old windows.
      out.push([`${name}@${bucket}`, limit, windowMs]);
    };
    if (scope.tenant !== undefined) add(`tenant:${scope.tenant}`, limits.tenant);
    if (scope.user !== undefined) {
      add(`user:${scope.tenant ?? ''}/${scope.user}`, limits.user);
    }
    return out;
  }

  const over = (t: SpendTotals, l: SpendLimit) =>
    (l.maxCalls !== undefined && t.calls > l.maxCalls) ||
    (l.maxCostUsd !== undefined && t.costUsd >= l.maxCostUsd);

  async function reserve(scope: SpendScope): Promise<SpendReservation> {
    const keys = await caps(scope);
    const taken: typeof keys = [];
    const release = () =>
      Promise.all(taken.map(([k, , t]) => store.add(k, { costUsd: 0, calls: -1 }, t)));
    for (const entry of keys) {
      const [key, limit, ttl] = entry;
      let totals: SpendTotals;
      try {
        totals = await store.add(key, { costUsd: 0, calls: 1 }, ttl);
      } catch (err) {
        await release().catch(() => undefined);
        throw err;
      }
      taken.push(entry);
      if (over(totals, limit)) {
        await release();
        const spent = { costUsd: totals.costUsd, calls: totals.calls - 1 };
        options.onExceeded?.(key.slice(0, key.lastIndexOf('@')), spent, limit);
        throw new AIBudgetExceededError(
          spent.costUsd,
          limit.maxCostUsd ?? Infinity,
          spent.calls,
          limit.maxCalls,
          key.slice(0, key.lastIndexOf('@')),
        );
      }
    }
    let settled = false;
    return {
      async settle(costUsd) {
        if (settled || !(costUsd > 0)) return void (settled = true);
        settled = true;
        await Promise.all(keys.map(([k, , t]) => store.add(k, { costUsd, calls: 0 }, t)));
      },
    };
  }

  function provider(scope: SpendScope, create: () => AIProvider): AIProvider {
    const inner = create();
    const run = async <T>(call: () => Promise<T>): Promise<T> => {
      const ticket = await reserve(scope);
      const before = inner.getUsage().totalCost;
      try {
        return await call();
      } finally {
        // A failed call can still have been billed (e.g. a refusal), so settle either way.
        await ticket.settle(inner.getUsage().totalCost - before);
      }
    };
    return {
      name: inner.name,
      findElement: (d: string, dom: string): Promise<AITargetResult> =>
        run(() => inner.findElement(d, dom)),
      generateContent: (c: ContentContext): Promise<GeneratedContent> =>
        run(() => inner.generateContent(c)),
      classifyUser: (s: UserSignal[]): Promise<UserClassification> =>
        run(() => inner.classifyUser(s)),
      generateTour: inner.generateTour
        ? (p: string, dom: string): Promise<GeneratedTourStep[]> =>
            run(() => inner.generateTour!(p, dom))
        : undefined,
      getUsage: (): AIUsage => inner.getUsage(),
      resetUsage: () => inner.resetUsage(),
    };
  }

  return { reserve, provider };
}
