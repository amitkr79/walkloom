import type { WalkLoomEngine } from '@walkloom/core';

/**
 * The global hook every `WalkLoomEngine` reports to on construction.
 *
 * The DevTools extension installs it at `document_start`, before any app code
 * runs, so tours are found with no app changes. Engines created before an
 * agent attaches are kept, so attaching late still sees them.
 */
export const HOOK_NAME = '__WALKLOOM_DEVTOOLS_HOOK__';

export interface DevToolsHook {
  readonly engines: ReadonlySet<WalkLoomEngine>;
  register(engine: WalkLoomEngine): void;
  unregister(engine: WalkLoomEngine): void;
  /** Subscribe to registrations; existing engines are replayed immediately. */
  subscribe(listener: (engine: WalkLoomEngine, added: boolean) => void): () => void;
}

type HookHost = { [HOOK_NAME]?: DevToolsHook };

export function getHook(host: object = globalThis): DevToolsHook | undefined {
  return (host as HookHost)[HOOK_NAME];
}

/** Installs the hook (idempotent) and returns it. */
export function installHook(host: object = globalThis): DevToolsHook {
  const existing = getHook(host);
  if (existing) return existing;

  const engines = new Set<WalkLoomEngine>();
  const listeners = new Set<(engine: WalkLoomEngine, added: boolean) => void>();
  const notify = (engine: WalkLoomEngine, added: boolean) => {
    for (const l of listeners) {
      try {
        l(engine, added);
      } catch (err) {
        console.error('[WalkLoom DevTools] hook listener failed:', err);
      }
    }
  };

  const hook: DevToolsHook = {
    engines,
    register(engine) {
      if (engines.has(engine)) return;
      engines.add(engine);
      notify(engine, true);
    },
    unregister(engine) {
      if (engines.delete(engine)) notify(engine, false);
    },
    subscribe(listener) {
      listeners.add(listener);
      for (const e of engines) listener(e, true);
      return () => listeners.delete(listener);
    },
  };
  // Non-enumerable and fixed, so app code iterating globals or reassigning
  // the name by accident cannot break DevTools.
  Object.defineProperty(host, HOOK_NAME, { value: hook, configurable: true });
  return hook;
}
