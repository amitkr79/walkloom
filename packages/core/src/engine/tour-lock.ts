/**
 * One visible tour at a time. Two tours started together used to render two
 * overlays and two tooltips on top of each other; now the later one waits in a
 * FIFO queue and starts when the running tour ends.
 *
 * Kept on `globalThis` so engines from duplicated bundles (a micro-frontend
 * shipping its own copy of the SDK) still share one lock.
 */
interface Waiter {
  owner: object;
  resolve: (acquired: boolean) => void;
}

interface TourLock {
  holder: object | null;
  queue: Waiter[];
}

const KEY = Symbol.for('walkloom.tourLock');

function lock(): TourLock {
  const g = globalThis as { [KEY]?: TourLock };
  return (g[KEY] ??= { holder: null, queue: [] });
}

/** The tour currently holding the lock, if any. */
export function lockHolder(): object | null {
  return lock().holder;
}

/**
 * Takes the lock, waiting behind the current holder if there is one.
 * Resolves `false` if the wait was cancelled with {@link cancelLockWait}.
 */
export function acquireTourLock(owner: object): true | Promise<boolean> {
  const l = lock();
  if (l.holder === null || l.holder === owner) {
    l.holder = owner;
    return true;
  }
  return new Promise<boolean>((resolve) => l.queue.push({ owner, resolve }));
}

/** Releases the lock and hands it straight to the next waiter. */
export function releaseTourLock(owner: object): void {
  const l = lock();
  if (l.holder !== owner) return;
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
