import type { WalkLoomEngine } from '../engine/engine';
import type { WalkLoomConfig } from '../types';
import type { TourManager } from '../triggers/manager';
import { toTourConfig, type ContentRuntime, type TourDocument } from './runtime';

/**
 * Keeps a `TourManager` in step with CMS content: eligible tours are registered (their triggers
 * armed), edited tours are swapped and withdrawn ones removed. A tour the user is in the middle
 * of is never swapped or removed under them; the change waits until it ends.
 * Returns a function that stops syncing and destroys the engines it created.
 */
export function syncWithManager(
  content: ContentRuntime,
  manager: TourManager,
  create: (config: WalkLoomConfig, doc: TourDocument) => WalkLoomEngine,
): () => void {
  const engines = new Map<string, { engine: WalkLoomEngine; offs: (() => void)[] }>();
  /** Changes deferred until a running tour ends; `null` means remove. */
  const pending = new Map<string, TourDocument | null>();
  let stopped = false;

  const busy = (engine: WalkLoomEngine) => {
    const status = engine.getState().status;
    return status === 'active' || status === 'paused';
  };

  function drop(id: string): void {
    const current = engines.get(id);
    if (!current) return;
    engines.delete(id);
    for (const off of current.offs) off();
    manager.unregister(id);
    current.engine.destroy();
  }

  function apply(id: string, doc: TourDocument | null): void {
    const current = engines.get(id);
    if (current && busy(current.engine)) {
      pending.set(id, doc);
      return;
    }
    pending.delete(id);
    drop(id);
    if (!doc) return;
    let engine: WalkLoomEngine;
    try {
      engine = create(toTourConfig(doc), doc);
    } catch (e) {
      console.error(`[WalkLoom content] Could not create tour "${id}":`, e);
      return;
    }
    // Run after the manager's own end-of-tour handling (it subscribed first).
    const settle = () =>
      queueMicrotask(() => !stopped && pending.has(id) && apply(id, pending.get(id)!));
    const offs = [
      engine.on('tour:complete', settle),
      engine.on('tour:skip', settle),
      engine.on('tour:stop', settle),
    ];
    engines.set(id, { engine, offs });
    manager.register(engine, doc.priority !== undefined ? { priority: doc.priority } : {});
  }

  for (const doc of content.eligible()) apply(doc.id, doc);
  const off = content.onChange(({ added, updated, removed }) => {
    for (const doc of [...added, ...updated]) apply(doc.id, doc);
    for (const id of removed) apply(id, null);
  });

  return () => {
    stopped = true;
    off();
    pending.clear();
    for (const id of [...engines.keys()]) drop(id);
  };
}
