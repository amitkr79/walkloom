import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { WalkLoomEngine } from '../engine/engine';
import { TourManager, TriggerEngine, compileRoute } from '../triggers';
import type { RouterAdapter } from '../router';
import type { TriggerConfig } from '../types';

vi.mock('../scroll/scroll', () => ({
  scrollToElement: vi.fn().mockResolvedValue(undefined),
  lockScroll: vi.fn(() => () => {}),
}));

/** In-memory router: `go()` navigates and notifies subscribers. */
function fakeRouter(path = '/') {
  const listeners = new Set<() => void>();
  const router: RouterAdapter & { go(p: string): void; listeners: Set<() => void> } = {
    listeners,
    currentPath: () => path,
    navigate: (url) => router.go(url),
    go(p) {
      path = p;
      for (const l of [...listeners]) l();
    },
    subscribe(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  };
  return router;
}

const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => {
  for (let i = 0; i < 5; i++) await tick();
};

const engines: WalkLoomEngine[] = [];
function tour(id: string, triggers?: TriggerConfig) {
  const engine = new WalkLoomEngine({
    id,
    headless: true,
    triggers,
    steps: [{ type: 'modal', title: id }],
  });
  engines.push(engine);
  return engine;
}

beforeEach(() => localStorage.clear());
afterEach(() => {
  for (const e of engines.splice(0)) e.destroy();
  document.body.innerHTML = '';
});

describe('compileRoute', () => {
  it.each([
    ['/settings', '/settings', true],
    ['/settings', '/settings/', true],
    ['/settings', '/settings?tab=1#x', true],
    ['/settings', '/settings/billing', false],
    ['/settings', '/admin/settings', false], // no substring matches
    ['/projects/:id', '/projects/42', true],
    ['/projects/:id', '/projects/42/edit', false],
    ['/docs/*', '/docs/a/b', true],
    ['/a.b', '/aXb', false], // regex metacharacters are literal
  ])('%s vs %s → %s', (pattern, path, expected) => {
    expect(compileRoute(pattern)(path)).toBe(expected);
  });

  it('RegExps test the full path, and /g regexes stay stable across calls', () => {
    const m = compileRoute(/tab=billing/g);
    expect(m('/settings?tab=billing')).toBe(true);
    expect(m('/settings?tab=billing')).toBe(true);
  });
});

describe('TriggerEngine', () => {
  it('route-gated triggers arm on entering a matching route and disarm on leaving', async () => {
    const router = fakeRouter('/home');
    const onFire = vi.fn();
    const trigger = new TriggerEngine(
      't',
      { type: 'auto', auto: { condition: 'page-load', delay: 50 }, route: '/settings' },
      { onFire },
      { router },
    );
    trigger.setup();
    router.go('/settings');
    router.go('/home'); // left before the delay elapsed: must not fire
    await new Promise((r) => setTimeout(r, 80));
    expect(onFire).not.toHaveBeenCalled();

    router.go('/settings');
    await new Promise((r) => setTimeout(r, 80));
    expect(onFire).toHaveBeenCalledOnce();
    trigger.teardown();
    expect(router.listeners.size).toBe(0);
  });

  it('a custom check that resolves after navigating away does not fire', async () => {
    const router = fakeRouter('/a');
    let resolve!: (v: boolean) => void;
    const onFire = vi.fn();
    const trigger = new TriggerEngine(
      't',
      {
        type: 'auto',
        auto: { condition: 'custom', custom: () => new Promise((r) => (resolve = r)) },
        route: '/a',
      },
      { onFire },
      { router },
    );
    trigger.setup();
    await tick();
    router.go('/b');
    resolve(true);
    await tick();
    expect(onFire).not.toHaveBeenCalled();
    trigger.teardown();
  });

  it('element trigger fires once the element is rendered and visible', async () => {
    // happy-dom's IntersectionObserver never fires; the real one is covered in E2E.
    vi.stubGlobal('IntersectionObserver', undefined);
    const onFire = vi.fn();
    const trigger = new TriggerEngine(
      't',
      { type: 'element', element: 'late' },
      { onFire },
      { router: fakeRouter() },
    );
    trigger.setup();
    await settle();
    expect(onFire).not.toHaveBeenCalled();

    const el = document.createElement('div');
    el.setAttribute('data-tour', 'late');
    document.body.appendChild(el);
    await vi.waitFor(() => expect(onFire).toHaveBeenCalledOnce());
    // Further DOM churn must not fire again.
    document.body.appendChild(document.createElement('span'));
    await settle();
    expect(onFire).toHaveBeenCalledOnce();
    trigger.teardown();
    vi.unstubAllGlobals();
  });

  it("a bare type: 'auto' fires on page load", async () => {
    const onFire = vi.fn();
    new TriggerEngine('t', { type: 'auto' }, { onFire }, { router: fakeRouter() }).setup();
    await tick();
    expect(onFire).toHaveBeenCalledOnce();
  });

  it('firing does not emit tour events (the engine owns those)', () => {
    const onFire = vi.fn();
    const trigger = new TriggerEngine('t', { type: 'manual' }, { onFire });
    trigger.fire();
    expect(onFire).toHaveBeenCalledOnce();
  });

  it('survives corrupted persisted state', () => {
    localStorage.setItem('walkloom_trigger_t', '{not json');
    const trigger = new TriggerEngine('t', { type: 'manual' }, { onFire: vi.fn() });
    expect(trigger.getState().showCount).toBe(0);
  });

  it('an async onFire rejection is reported, not thrown', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const trigger = new TriggerEngine(
      't',
      { type: 'manual' },
      { onFire: () => Promise.reject(new Error('x')) },
    );
    trigger.fire();
    await tick();
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });
});

describe('TourManager', () => {
  it('starts the highest-priority tour when several fire together, then the rest in order', async () => {
    const manager = new TourManager({ router: fakeRouter() });
    const auto: TriggerConfig = { type: 'auto', auto: { condition: 'page-load' } };
    const low = tour('low', auto);
    const high = tour('high', { ...auto, priority: 10 });
    const mid = tour('mid', { ...auto, priority: 5 });
    manager.register(low);
    manager.register(high);
    manager.register(mid);
    await settle();

    expect(manager.activeTourId).toBe('high');
    expect(manager.queued).toEqual(['mid', 'low']);
    expect([low, mid].map((t) => t.getState().status)).toEqual(['idle', 'idle']);

    await high.complete();
    await settle();
    expect(manager.activeTourId).toBe('mid');
    await mid.skip();
    await settle();
    expect(manager.activeTourId).toBe('low');
    manager.destroy();
  });

  it('never overlaps: a tour started directly blocks the queue until it ends', async () => {
    const manager = new TourManager({ router: fakeRouter() });
    const a = tour('a');
    const b = tour('b');
    manager.register(a);
    manager.register(b);
    await a.start();
    manager.start('b');
    await settle();
    expect(b.getState().status).toBe('idle');
    await a.complete();
    await settle();
    expect(b.getState().status).toBe('active');
    manager.destroy();
  });

  it('deduplicates requests and moves past a vetoed start', async () => {
    const manager = new TourManager({ router: fakeRouter() });
    const vetoed = new WalkLoomEngine({
      id: 'vetoed',
      headless: true,
      steps: [{ type: 'modal' }],
      onBeforeStart: () => false,
    });
    engines.push(vetoed);
    const next = tour('next');
    manager.register(vetoed, { priority: 1 });
    manager.register(next);
    manager.start('vetoed');
    manager.start('vetoed');
    manager.start('next');
    expect(manager.queued).toEqual(['vetoed', 'next']);
    await settle();
    expect(manager.activeTourId).toBe('next');
    manager.destroy();
  });

  it('unregisters on destroy and cleans up its triggers', async () => {
    const router = fakeRouter();
    const manager = new TourManager({ router });
    const a = tour('a', { type: 'auto', route: '/x' });
    manager.register(a);
    expect(router.listeners.size).toBe(1);
    a.destroy();
    expect(router.listeners.size).toBe(0);
    manager.destroy();
  });

  it('syncs across tabs: finishing in one ends it in the other', async () => {
    const tabA = new TourManager({ sync: 'test-sync', router: fakeRouter() });
    const tabB = new TourManager({ sync: 'test-sync', router: fakeRouter() });
    const a = tour('onboarding');
    // Real tabs are separate pages with separate tour locks; this one shares ours.
    const b = new WalkLoomEngine({
      id: 'onboarding',
      headless: true,
      behavior: { concurrency: 'parallel' },
      steps: [{ type: 'modal' }],
    });
    engines.push(b);
    tabA.register(a);
    tabB.register(b);

    await a.start();
    await b.start();
    const stopped = vi.fn();
    b.on('tour:stop', stopped);
    await a.complete();
    await vi.waitFor(() => expect(b.getState().status).toBe('idle'));
    expect(stopped).toHaveBeenCalledWith({ tourId: 'onboarding', reason: 'other-tab' });
    tabA.destroy();
    tabB.destroy();
  });

  it('ignores malformed cross-tab messages', async () => {
    const manager = new TourManager({ sync: 'test-bad', router: fakeRouter() });
    const a = tour('a');
    manager.register(a);
    await a.start();
    const rogue = new BroadcastChannel('test-bad');
    rogue.postMessage({ type: 'end', tourId: 42 });
    rogue.postMessage('end');
    await settle();
    expect(a.getState().status).toBe('active');
    rogue.close();
    manager.destroy();
  });
});
