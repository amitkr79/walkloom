/**
 * One visible tour at a time across the entire runtime (including micro-frontends
 * or duplicated SDK bundles, via `globalThis[Symbol.for('walkloom.tourLock')]`).
 *
 * Supported policies (configured via `behavior.concurrency`):
 * - `'queue'` (default): wait in a FIFO queue until the running tour ends.
 * - `'replace'`: immediately evict the running tour and drop stale queued
 *   waiters — ideal for rapid tab/route switching on both web and mobile.
 * - `'drop'`: silently ignore `start()` if another tour already holds the lock.
 * - `'parallel'`: bypass the lock and render simultaneously.
 */
interface Waiter {
  owner: object;
  resolve: (acquired: boolean) => void;
}

type EvictFn = () => void | Promise<void>;

interface TourLock {
  holder: object | null;
  evict: EvictFn | null;
  queue: Waiter[];
  replaceSeq: number;
}

const KEY = Symbol.for('walkloom.tourLock');

function lock(): TourLock {
  const g = globalThis as { [KEY]?: TourLock };
  return (g[KEY] ??= { holder: null, evict: null, queue: [], replaceSeq: 0 });
}

/** The tour currently holding the lock, if any. */
export function lockHolder(): object | null {
  return lock().holder;
}

/**
 * Takes the lock, waiting behind the current holder if there is one.
 * Resolves `false` if the wait was cancelled with {@link cancelLockWait} or
 * dropped by a later `replaceTourLock`.
 */
export function acquireTourLock(owner: object, onEvict?: EvictFn): true | Promise<boolean> {
  const l = lock();
  if (l.holder === null || l.holder === owner) {
    l.holder = owner;
    l.evict = onEvict ?? l.evict;
    return true;
  }
  return new Promise<boolean>((resolve) => l.queue.push({ owner, resolve }));
}

/**
 * Claims the lock for `owner` immediately by cancelling all stale queued
 * waiters and evicting the previous holder. If another `replaceTourLock`
 * arrives while waiting for the previous holder's async cleanup, this call
 * resolves `false` so only the **latest** tab/route wins.
 */
export async function replaceTourLock(owner: object, onEvict?: EvictFn): Promise<boolean> {
  const l = lock();
  const seq = ++l.replaceSeq;

  // Drop every stale waiter queued behind the old tour (e.g. fast Tab A → B → C).
  cancelAllLockWaiters();

  if (l.holder === null || l.holder === owner) {
    l.holder = owner;
    l.evict = onEvict ?? l.evict;
    return true;
  }

  const prevEvict = l.evict;
  const prevHolder = l.holder;
  l.evict = null;

  if (prevEvict) {
    try {
      await prevEvict();
    } catch {
      // Never let a throwing evicted tour deadlock the incoming tour.
    }
  }

  // Another replace arrived during eviction — let the newer caller win.
  if (l.replaceSeq !== seq) return false;

  // If the previous holder still holds the lock (e.g. no evictor registered),
  // forcibly transfer ownership so the new tour cannot deadlock.
  if (l.holder === prevHolder || l.holder === null || l.holder === owner) {
    l.holder = owner;
    l.evict = onEvict ?? null;
    return true;
  }

  return false;
}

/** Updates the eviction callback for the current lock holder. */
export function registerLockEvictor(owner: object, onEvict: EvictFn): void {
  const l = lock();
  if (l.holder === owner) l.evict = onEvict;
}

/** Releases the lock and hands it straight to the next waiter. */
export function releaseTourLock(owner: object): void {
  const l = lock();
  if (l.holder !== owner) return;
  l.evict = null;
  const next = l.queue.shift();
  l.holder = next?.owner ?? null;
  next?.resolve(true);
}

/** Drops a queued start (tour stopped or destroyed before its turn). */
export function cancelLockWait(owner: object): void {
  const l = lock();
  const i = l.queue.findIndex((w) => w.owner === owner);
  if (i === -1) return;
  const [waiter] = l.queue.splice(i, 1);
  waiter!.resolve(false);
}

/** Drops every queued waiter (used by `replace` concurrency on rapid navigation). */
export function cancelAllLockWaiters(): void {
  const l = lock();
  if (l.queue.length === 0) return;
  const stale = l.queue.splice(0, l.queue.length);
  for (const w of stale) w.resolve(false);
}
