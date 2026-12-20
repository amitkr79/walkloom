import { describe, it, expect, afterEach, vi } from 'vitest';
import { WalkLoomEngine } from '../engine/engine';
import { resolveTarget } from '../targeting/resolver';

/** One visible tour at a time: later starts queue behind the running tour. */
const engines: WalkLoomEngine[] = [];
const make = (id: string, extra: Partial<ConstructorParameters<typeof WalkLoomEngine>[0]> = {}) => {
  const e = new WalkLoomEngine({
    id,
    headless: true,
    persistence: { enabled: false },
    steps: [
      { id: `${id}-1`, type: 'modal', title: '1' },
      { id: `${id}-2`, type: 'modal', title: '2' },
    ],
    ...extra,
  });
  engines.push(e);
  return e;
};

afterEach(() => {
  for (const e of engines.splice(0)) e.destroy();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('tour queue', () => {
  it('queues a second tour and starts it when the first completes', async () => {
    const a = make('a');
    const b = make('b');
    const queued = vi.fn();
    b.on('tour:queued', queued);

    await a.start();
    const bStarted = b.start();
    await Promise.resolve();
    expect(b.getState().status).toBe('idle');
    expect(queued).toHaveBeenCalledWith({ tourId: 'b', behind: 'a' });

    await a.complete();
    await bStarted;
    expect(b.getState().status).toBe('active');
  });

  it('serves waiting tours first come, first served', async () => {
    const [a, b, c] = [make('a'), make('b'), make('c')];
    await a.start();
    const order: string[] = [];
    b.on('tour:start', () => order.push('b'));
    c.on('tour:start', () => order.push('c'));
    void b.start();
    void c.start();

    await a.skip();
    await vi.waitFor(() => expect(b.getState().status).toBe('active'));
    expect(c.getState().status).toBe('idle');
    await b.stop();
    await vi.waitFor(() => expect(c.getState().status).toBe('active'));
    expect(order).toEqual(['b', 'c']);
  });

  it('a queued tour that is destroyed or stopped never starts and does not block the queue', async () => {
    const [a, b, c] = [make('a'), make('b'), make('c')];
    await a.start();
    const bStart = vi.fn();
    b.on('tour:start', bStart);
    const bDone = b.start();
    const cDone = c.start();
    b.destroy();
    await bDone;

    a.destroy();
    await cDone;
    expect(bStart).not.toHaveBeenCalled();
    expect(c.getState().status).toBe('active');

    const d = make('d');
    const dDone = d.start();
    await d.stop();
    await dDone;
    await c.stop();
    expect(d.getState().status).toBe('idle');
  });

  it("runs alongside other tours with concurrency: 'parallel'", async () => {
    const a = make('a');
    const b = make('b', { behavior: { concurrency: 'parallel' } });
    await a.start();
    await b.start();
    expect(a.getState().status).toBe('active');
    expect(b.getState().status).toBe('active');
  });

  it('a second start() while queued is a no-op, not a second queue entry', async () => {
    const a = make('a');
    const b = make('b');
    const starts = vi.fn();
    b.on('tour:start', starts);
    await a.start();
    void b.start();
    void b.start();
    await a.complete();
    await vi.waitFor(() => expect(b.getState().status).toBe('active'));
    await b.complete();
    await Promise.resolve();
    expect(starts).toHaveBeenCalledTimes(1);
  });

  it("replaces running tour and drops stale queued waiters with concurrency: 'replace'", async () => {
    const a = make('tab-a');
    const b = make('tab-b'); // queued behind A
    const c = make('tab-c', { behavior: { concurrency: 'replace' } });

    const bStart = vi.fn();
    const aStop = vi.fn();
    a.on('tour:stop', aStop);
    b.on('tour:start', bStart);

    await a.start();
    const bPromise = b.start();
    await Promise.resolve();
    await c.start();
    await bPromise;

    expect(a.getState().status).toBe('idle');
    expect(aStop).toHaveBeenCalledWith({ tourId: 'tab-a', reason: 'replaced' });
    expect(b.getState().status).toBe('idle');
    expect(bStart).not.toHaveBeenCalled();
    expect(c.getState().status).toBe('active');
  });

  it("ignores start() when another tour holds the lock with concurrency: 'drop'", async () => {
    const a = make('a');
    const b = make('b', { behavior: { concurrency: 'drop' } });

    const bStart = vi.fn();
    b.on('tour:start', bStart);

    await a.start();
    await b.start();
    expect(a.getState().status).toBe('active');
    expect(b.getState().status).toBe('idle');

    await a.complete();
    await Promise.resolve();
    expect(bStart).not.toHaveBeenCalled();
    expect(b.getState().status).toBe('idle');
  });

  it('keeps only the latest tour when multiple replace starts fire back-to-back', async () => {
    const a = make('tab-a', { behavior: { concurrency: 'replace' } });
    const b = make('tab-b', { behavior: { concurrency: 'replace' } });
    const c = make('tab-c', { behavior: { concurrency: 'replace' } });

    await a.start();
    await Promise.all([b.start(), c.start()]);

    expect(a.getState().status).toBe('idle');
    expect(b.getState().status).toBe('idle');
    expect(c.getState().status).toBe('active');
  });
});

describe('zero-size targets', () => {
  it('are not treated as visible in browsers with checkVisibility', () => {
    const el = document.createElement('span');
    el.dataset.tour = 'zero';
    document.body.appendChild(el);
    Object.assign(el, { checkVisibility: () => true });
    const rect = vi.spyOn(el, 'getBoundingClientRect');
    // Give the page a layout, as a real browser has (jsdom reports 0×0 everywhere).
    vi.spyOn(document.documentElement, 'getBoundingClientRect').mockReturnValue({
      width: 1280,
      height: 800,
    } as DOMRect);

    rect.mockReturnValue({ width: 0, height: 0 } as DOMRect);
    expect(resolveTarget('zero')).toBeNull();

    rect.mockReturnValue({ width: 40, height: 20 } as DOMRect);
    expect(resolveTarget('zero')?.element).toBe(el);
  });
});
