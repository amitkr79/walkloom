import { describe, it, expect, vi } from 'vitest';
import {
  syncWithManager,
  type ContentChange,
  type ContentRuntime,
  type TourDocument,
} from '../../content';
import { TourManager } from '../../triggers';
import type { WalkLoomEngine } from '../../engine/engine';
import type { WalkLoomConfig, TourStatus } from '../../types';

/** Just enough engine for the manager and the sync helper. */
function fakeEngine(config: WalkLoomConfig) {
  const handlers = new Map<string, Set<() => void>>();
  let status: TourStatus = 'idle';
  const engine = {
    config,
    destroyed: false,
    getState: () => ({ id: config.id!, status }),
    getConfig: () => config,
    on(event: string, fn: () => void) {
      if (!handlers.has(event)) handlers.set(event, new Set());
      handlers.get(event)!.add(fn);
      return () => handlers.get(event)!.delete(fn);
    },
    emit(event: string) {
      handlers.get(event)?.forEach((fn) => fn());
    },
    setStatus(s: TourStatus) {
      status = s;
    },
    destroy() {
      engine.destroyed = true;
      engine.emit('tour:destroy');
    },
  };
  return engine;
}

function fakeContent(initial: TourDocument[]) {
  let listener: ((c: ContentChange) => void) | null = null;
  const content = {
    eligible: () => initial,
    onChange: (l: (c: ContentChange) => void) => ((listener = l), () => (listener = null)),
  } as unknown as ContentRuntime;
  return {
    content,
    emit: (c: Partial<ContentChange>) => listener?.({ added: [], updated: [], removed: [], ...c }),
  };
}

const doc = (id: string, title = 'v1', priority?: number): TourDocument => ({
  id,
  steps: [{ target: '#x', title }],
  ...(priority !== undefined ? { priority } : {}),
  audience: { rollout: 100 },
});

describe('syncWithManager', () => {
  it('registers, swaps and removes engines, deferring changes to a running tour', async () => {
    const manager = new TourManager();
    const register = vi.spyOn(manager, 'register');
    const created: ReturnType<typeof fakeEngine>[] = [];
    const { content, emit } = fakeContent([doc('a', 'v1', 3)]);
    const stop = syncWithManager(content, manager, (config) => {
      const e = fakeEngine(config);
      created.push(e);
      return e as unknown as WalkLoomEngine;
    });

    expect(created[0]!.config).toEqual({ id: 'a', steps: [{ target: '#x', title: 'v1' }] }); // metadata stripped
    expect(register.mock.calls[0]![1]).toEqual({ priority: 3 });

    // Idle tour: swapped at once.
    emit({ updated: [doc('a', 'v2')] });
    expect(created[0]!.destroyed).toBe(true);
    expect(created[1]!.config.steps[0]!.title).toBe('v2');

    // Running tour: the update waits for the end, and only the latest pending change applies.
    created[1]!.setStatus('active');
    emit({ updated: [doc('a', 'v3')] });
    emit({ updated: [doc('a', 'v4')] });
    expect(created).toHaveLength(2);
    created[1]!.setStatus('completed');
    created[1]!.emit('tour:complete');
    await Promise.resolve();
    expect(created).toHaveLength(3);
    expect(created[2]!.config.steps[0]!.title).toBe('v4');

    // Removal of a running tour waits too.
    created[2]!.setStatus('paused');
    emit({ removed: ['a'] });
    expect(created[2]!.destroyed).toBe(false);
    created[2]!.setStatus('skipped');
    created[2]!.emit('tour:skip');
    await Promise.resolve();
    expect(created[2]!.destroyed).toBe(true);

    emit({ added: [doc('b')] });
    stop();
    expect(created[3]!.destroyed).toBe(true);
    emit({ added: [doc('c')] });
    expect(created).toHaveLength(4);
  });

  it('skips a tour whose engine cannot be created', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { content } = fakeContent([doc('a')]);
    const stop = syncWithManager(content, new TourManager(), () => {
      throw new Error('bad config');
    });
    expect(error).toHaveBeenCalled();
    stop();
    error.mockRestore();
  });
});
