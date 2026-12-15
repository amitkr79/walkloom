import { describe, it, expect, vi, afterEach } from 'vitest';
import { WalkLoomEngine, waitForTarget, setAITargetResolver } from '../index';
import { lazy, lazyAITargetResolver, lazyPlugin, type PluginAttach } from '../lazy';

// Destroyed after each test: a tour left running would hold the one-tour lock.
const created: WalkLoomEngine[] = [];
const modalTour = () => {
  const engine = new WalkLoomEngine({
    steps: [
      { id: 'one', type: 'modal', title: 'One' },
      { id: 'two', type: 'modal', title: 'Two' },
    ],
    behavior: { scrollBehavior: 'none' },
  });
  created.push(engine);
  return engine;
};

/** A plugin that records the events it sees, by name. */
function recorder(seen: string[]): PluginAttach {
  return (engine) => {
    const offs = (['tour:start', 'step:show', 'step:hide', 'tour:complete'] as const).map((e) =>
      engine.on(e, () => seen.push(e)),
    );
    return () => offs.forEach((off) => off());
  };
}

afterEach(() => {
  for (const e of created.splice(0)) e.destroy();
  setAITargetResolver(null);
  document.body.innerHTML = '';
});

describe('lazy', () => {
  it('runs one load at a time and caches the result', async () => {
    const load = vi.fn(async () => ({ value: 1 }));
    const get = lazy(load);
    const [a, b] = await Promise.all([get(), get()]);
    expect(a).toBe(b);
    expect(await get()).toBe(a);
    expect(load).toHaveBeenCalledOnce();
  });

  it('retries after a failed load', async () => {
    const load = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce('ok');
    const get = lazy(load);
    await expect(get()).rejects.toThrow('offline');
    expect(await get()).toBe('ok');
    expect(load).toHaveBeenCalledTimes(2);
  });
});

describe('lazyAITargetResolver', () => {
  it('loads AI only when a step first needs it, and only once', async () => {
    const button = document.createElement('button');
    button.textContent = 'Buy';
    document.body.appendChild(button);
    const find = vi.fn(async () => button);
    const load = vi.fn(async () => find);
    lazyAITargetResolver(load);
    expect(load).not.toHaveBeenCalled();

    // A target the DOM resolves needs no AI.
    button.dataset.tour = 'buy';
    await waitForTarget('buy');
    expect(load).not.toHaveBeenCalled();

    const first = await waitForTarget({ aiTarget: 'the buy button' }, { timeout: 1000 });
    const second = await waitForTarget({ aiTarget: 'purchase' }, { timeout: 1000 });
    expect(first.element).toBe(button);
    expect(first.method).toBe('ai');
    expect(second.element).toBe(button);
    expect(load).toHaveBeenCalledOnce();
    expect(find).toHaveBeenCalledTimes(2);
  });
});

describe('lazyPlugin', () => {
  it('replays what happened while loading, in order, then goes live', async () => {
    const engine = modalTour();
    const seen: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const plugin = lazyPlugin(
      engine,
      async () => {
        await gate;
        return recorder(seen);
      },
      { when: 'now' },
    );

    await engine.start();
    expect(seen).toEqual([]);
    release();
    await plugin.ready;
    expect(seen).toEqual(['tour:start', 'step:show']);

    await engine.next();
    expect(seen).toEqual(['tour:start', 'step:show', 'step:hide', 'step:show']);
    plugin.dispose();
    await engine.next();
    expect(seen).toHaveLength(4);
  });

  it('keeps only the newest events past maxBuffered', async () => {
    const engine = modalTour();
    const all: string[] = [];
    engine.onAny((name) => all.push(name));
    const names: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const plugin = lazyPlugin(
      engine,
      async () => {
        await gate;
        return (e) => {
          e.onAny((name) => names.push(name));
        };
      },
      { when: 'now', maxBuffered: 3 },
    );
    await engine.start();
    await engine.next();
    release();
    await plugin.ready;
    expect(all.length).toBeGreaterThan(3);
    expect(names).toEqual(all.slice(-3));
  });

  it("with when: 'start', loads nothing until a tour starts", async () => {
    const engine = modalTour();
    const seen: string[] = [];
    const load = vi.fn(async () => recorder(seen));
    const plugin = lazyPlugin(engine, load, { when: 'start' });
    await new Promise((r) => setTimeout(r, 10));
    expect(load).not.toHaveBeenCalled();
    await engine.start();
    await plugin.ready;
    expect(load).toHaveBeenCalledOnce();
    expect(seen).toEqual(['tour:start', 'step:show']);
  });

  it('gives the plugin the real engine for everything but subscriptions', async () => {
    const engine = modalTour();
    let stepsSeen = -1;
    const plugin = lazyPlugin(
      engine,
      async () => (e) => {
        stepsSeen = e.getState().steps.length;
      },
      { when: 'now' },
    );
    await plugin.ready;
    expect(stepsSeen).toBe(2);
  });

  it('never attaches when disposed before loading', async () => {
    const engine = modalTour();
    const attach = vi.fn();
    const plugin = lazyPlugin(engine, async () => attach, { when: 'start' });
    plugin.dispose();
    await engine.start();
    await plugin.ready;
    expect(attach).not.toHaveBeenCalled();
  });

  it('reports a failed load and stops recording', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const engine = modalTour();
    const plugin = lazyPlugin(engine, () => Promise.reject(new Error('404')), { when: 'now' });
    await expect(plugin.ready).rejects.toThrow('404');
    await Promise.resolve();
    expect(error).toHaveBeenCalledWith(expect.stringMatching(/failed to load/), expect.any(Error));
    error.mockRestore();
  });
});
