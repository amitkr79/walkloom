import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TriggerEngine } from '../triggers/trigger';

const router = { currentPath: () => '/', navigate: () => {}, subscribe: () => () => {} };

describe('TriggerEngine state storage', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.useRealTimers());

  it('namespaces localStorage keys by scope', () => {
    const t = new TriggerEngine(
      'tour',
      { state: { scope: 'u1' } },
      { onFire: () => {} },
      { router },
    );
    t.fire();
    expect(localStorage.getItem('walkloom_trigger_u1:tour')).toContain('"showCount":1');
    expect(localStorage.getItem('walkloom_trigger_tour')).toBeNull();
  });

  it('loads from async storage before arming, and saves back', async () => {
    const store = new Map([['walkloom_trigger_u1:tour', JSON.stringify({ showCount: 1 })]]);
    const storage = {
      get: vi.fn(async (k: string) => store.get(k) ?? null),
      set: vi.fn(async (k: string, v: string) => void store.set(k, v)),
    };
    const onFire = vi.fn();
    const t = new TriggerEngine(
      'tour',
      {
        type: 'auto',
        auto: { condition: 'page-load', maxShows: 1 },
        state: { scope: 'u1', storage },
      },
      { onFire },
      { router },
    );
    t.setup();
    await vi.waitFor(() => expect(storage.get).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    // Server says it was already shown once: maxShows reached, never fires.
    expect(onFire).not.toHaveBeenCalled();
    expect(t.canFire()).toBe(false);

    t.reset();
    await vi.waitFor(() =>
      expect(JSON.parse(store.get('walkloom_trigger_u1:tour')!).showCount).toBe(0),
    );
  });
});
