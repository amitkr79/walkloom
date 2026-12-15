import { describe, it, expect, afterEach, vi } from 'vitest';
import { WalkLoomEngine } from '@walkloom/core';
import { RingBuffer } from '../ring-buffer';
import { LogHistogram } from '../histogram';
import { uniqueSelector, isUnstableToken } from '../selector';
import { toWire } from '../wire';
import { installHook, getHook, HOOK_NAME } from '../hook';
import { DevToolsAgent } from '../agent';
import { createChannel, DevToolsClient } from '../transport';
import { PROTOCOL_VERSION, PANEL_SOURCE, type WireTourState } from '../protocol';

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const c of cleanups.splice(0)) c();
  document.body.innerHTML = '';
  document.documentElement.removeAttribute('style');
  delete (globalThis as Record<string, unknown>)[HOOK_NAME];
});

describe('RingBuffer', () => {
  it('evicts the oldest entries in O(1) and serves deltas by sequence number', () => {
    const rb = new RingBuffer<string>(3);
    expect(['a', 'b', 'c', 'd', 'e'].map((x) => rb.push(x))).toEqual([1, 2, 3, 4, 5]);
    expect(rb.toArray()).toEqual(['c', 'd', 'e']);
    expect(rb.firstSeq).toBe(3);
    expect(rb.since(3)).toEqual(['d', 'e']);
    expect(rb.since(0)).toEqual(['c', 'd', 'e']); // evicted range is skipped, not an error
    expect(rb.get(2)).toBeUndefined();
    expect(rb.get(4)).toBe('d');
    rb.clear();
    expect(rb.size).toBe(0);
    expect(rb.push('f')).toBe(6); // sequence numbers never repeat
  });

  it('rejects invalid capacities', () => {
    expect(() => new RingBuffer(0)).toThrow(RangeError);
  });
});

describe('LogHistogram', () => {
  it('reports quantiles within its relative error bound, in constant memory', () => {
    const h = new LogHistogram();
    const samples: number[] = [];
    let seed = 7;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 20000; i++) {
      const v = Math.exp(rand() * 8); // 1ms..3s, log-uniform
      samples.push(v);
      h.record(v);
    }
    samples.sort((a, b) => a - b);
    for (const q of [0.5, 0.95, 0.99]) {
      const exact = samples[Math.ceil(q * samples.length) - 1]!;
      expect(Math.abs(h.quantile(q) - exact) / exact).toBeLessThan(0.05);
    }
    expect(h.count).toBe(20000);
  });

  it('merges exactly and ignores invalid samples', () => {
    const a = new LogHistogram();
    const b = new LogHistogram();
    [1, 2, 3].forEach((v) => a.record(v));
    [100, 200].forEach((v) => b.record(v));
    a.record(NaN);
    a.record(-1);
    a.merge(b);
    expect(a.count).toBe(5);
    expect(a.maximum).toBe(200);
    expect(a.minimum).toBe(1);
    expect(() => a.merge(new LogHistogram(1))).toThrow(RangeError);
  });
});

describe('uniqueSelector', () => {
  it('prefers stable attributes and skips generated ids and classes', () => {
    document.body.innerHTML = `
      <div id="app-1234567"><button class="css-1x2y3z4 primary" data-testid="save">Save</button></div>
      <nav><a href="#" data-tour="home">Home</a></nav>`;
    expect(uniqueSelector(document.querySelector('[data-testid]')!)).toBe('[data-testid="save"]');
    expect(uniqueSelector(document.querySelector('a')!)).toBe('[data-tour="home"]');
    expect(isUnstableToken('app-1234567')).toBe(true);
    expect(isUnstableToken('css-1x2y3z4')).toBe(true);
    expect(isUnstableToken('primary')).toBe(false);
  });

  it('falls back to a positional path that is unique and round-trips', () => {
    document.body.innerHTML = `<ul id="list"><li>a</li><li>b</li><li>c</li></ul><ul><li>x</li></ul>`;
    const target = document.querySelectorAll('#list li')[1]!;
    const sel = uniqueSelector(target)!;
    expect(document.querySelectorAll(sel)).toHaveLength(1);
    expect(document.querySelector(sel)).toBe(target);
    expect(sel).toContain('#list');
  });

  it('works inside a shadow root and returns null for detached nodes', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `<button aria-label="Close">x</button><button>y</button>`;
    const btn = root.querySelector('button')!;
    expect(uniqueSelector(btn)).toBe('button[aria-label="Close"]');
    expect(uniqueSelector(document.createElement('div'))).toBeNull();
  });
});

describe('toWire', () => {
  it('replaces DOM nodes, functions, errors and cycles with clone-safe data', () => {
    document.body.innerHTML = '<button id="b" class="x">B</button>';
    const cyclic: Record<string, unknown> = { n: 1 };
    cyclic.self = cyclic;
    const out = toWire({
      el: document.getElementById('b'),
      fn: function named() {},
      err: new TypeError('bad'),
      cyclic,
      long: 'x'.repeat(3000),
      list: Array.from({ length: 250 }, (_, i) => i),
    }) as Record<string, unknown>;
    expect(() => structuredClone(out)).not.toThrow();
    expect(out.el).toMatchObject({ $el: 'button#b.x' });
    expect(out.fn).toBe('[Function named]');
    expect(out.err).toEqual({ name: 'TypeError', message: 'bad' });
    expect((out.cyclic as Record<string, unknown>).self).toBe('[Circular]');
    expect((out.long as string).length).toBe(2001);
    expect((out.list as unknown[]).at(-1)).toBe('… 50 more');
  });
});

describe('hook', () => {
  it('engines created after the hook register themselves; late subscribers get a replay', () => {
    installHook();
    document.body.innerHTML = '<div data-tour="a"></div>';
    const engine = new WalkLoomEngine({ id: 'auto', headless: true, steps: [{ target: 'a' }] });
    const seen: string[] = [];
    const off = getHook()!.subscribe((e, added) => seen.push(`${e.getState().id}:${added}`));
    engine.destroy();
    off();
    expect(seen).toEqual(['auto:true', 'auto:false']);
    expect(Object.keys(globalThis)).not.toContain(HOOK_NAME); // non-enumerable
  });
});

describe('DevToolsAgent over a channel', () => {
  function setup(notifyInterval = 5) {
    document.body.innerHTML = `
      <button data-tour="one">One</button>
      <button data-tour="two">Two</button>
      <button data-tour="two">Two again</button>
      <button data-tour="three">Three</button>`;
    const hook = installHook();
    const [pageSide, panelSide] = createChannel();
    const agent = new DevToolsAgent(pageSide, { hook, notifyInterval });
    const client = new DevToolsClient(panelSide, 1000);
    const engine = new WalkLoomEngine({
      id: 'demo',
      headless: true,
      behavior: { scrollBehavior: 'none', targetTimeout: 100 },
      steps: [
        { id: 'one', target: 'one', title: 'One' },
        { id: 'two', target: 'two', title: 'Two' },
        { id: 'three', target: 'three', title: 'Three' },
      ],
    });
    cleanups.push(() => {
      engine.destroy();
      agent.dispose();
      client.dispose();
    });
    return { agent, client, engine };
  }

  it('lists tours and streams event deltas the panel pulls by sequence', async () => {
    const { client, engine } = setup();
    const hello = await client.call('hello', {});
    expect(hello.version).toBe(PROTOCOL_VERSION);
    expect(hello.tours.map((t) => t.id)).toEqual(['demo']);

    const notified = vi.fn();
    client.on('events', notified);
    await engine.start();
    await vi.waitFor(() => expect(notified).toHaveBeenCalled());
    // Coalesced: one notice for the whole burst of start events.
    expect(notified).toHaveBeenCalledTimes(1);

    const first = await client.call('getEvents', { afterSeq: 0 });
    expect(first.events.map((e) => e.event)).toContain('step:show');
    expect(first.dropped).toBe(false);
    await engine.next();
    const delta = await client.call('getEvents', { afterSeq: first.seq });
    expect(delta.events.every((e) => e.seq > first.seq)).toBe(true);
    expect(delta.events.map((e) => e.event)).toContain('step:hide');
  });

  it('reports dropped events when the reader falls behind the buffer', async () => {
    document.body.innerHTML = '<button data-tour="one">One</button>';
    const hook = installHook();
    const [a, b] = createChannel();
    const agent = new DevToolsAgent(a, { hook, capacity: 4 });
    const client = new DevToolsClient(b);
    const engine = new WalkLoomEngine({ id: 'x', headless: true, steps: [{ target: 'one' }] });
    cleanups.push(() => (engine.destroy(), agent.dispose(), client.dispose()));
    await engine.start();
    await engine.stop();
    const res = await client.call('getEvents', { afterSeq: 0 });
    expect(res.events.length).toBeLessThanOrEqual(4);
    expect(res.dropped).toBe(true);
  });

  it('state is DOM-free and includes resolved elements with selectors', async () => {
    const { client, engine } = setup();
    await engine.start();
    const state = (await client.call('getState', { tourId: 'demo' })) as WireTourState;
    expect(state.steps).toHaveLength(3);
    expect(state.steps[0]!.element).toMatchObject({
      $el: 'button[data-tour="one"]',
      selector: '[data-tour="one"]',
    });
    expect(await client.call('getState', { tourId: 'nope' })).toBeNull();
  });

  it('breakpoints pause on the step; stepOver resumes and advances', async () => {
    const { client, engine } = setup();
    const paused = vi.fn();
    client.on('paused', paused);
    await client.call('setBreakpoints', { tourId: 'demo', stepIds: ['two'] });
    await engine.start();
    await client.call('control', { tourId: 'demo', action: 'next' });
    await vi.waitFor(() => expect(paused).toHaveBeenCalledWith({ tourId: 'demo', stepId: 'two' }));
    expect(engine.isPaused).toBe(true);
    expect((await client.call('getState', { tourId: 'demo' }))!.pausedAtBreakpoint).toBe('two');

    await client.call('control', { tourId: 'demo', action: 'stepOver' });
    expect(engine.isActive).toBe(true);
    expect(engine.getState().currentStepIndex).toBe(2);
  });

  it('inspectTarget reports the winner, ambiguity and draws highlight boxes', async () => {
    const { client } = setup();
    const report = await client.call('inspectTarget', { target: 'two' });
    expect(report.winner?.method).toBe('tour');
    expect(report.candidates).toEqual([{ method: 'tour', count: 2 }]);
    expect(report.highlighted).toBe(2);
    const host = document.querySelector('[data-walkloom-devtools]')!;
    expect(host.shadowRoot!.querySelectorAll('.box')).toHaveLength(2);
    expect(host.shadowRoot!.querySelectorAll('.win')).toHaveLength(1);
    await client.call('clearHighlight', {});
    expect(host.shadowRoot!.querySelectorAll('.box')).toHaveLength(0);

    const none = await client.call('inspectTarget', { target: { selector: '.missing' } });
    expect(none.winner).toBeNull();
    expect(none.candidates).toEqual([{ method: 'selector', count: 0 }]);
  });

  it('theme vars can be read and overridden, but only --wl-* names', async () => {
    const { client } = setup();
    const style = document.createElement('style');
    style.id = 'walkloom-theme';
    style.textContent = ':root { --wl-color-primary: #111; --wl-radius: 4px; }';
    document.head.appendChild(style);
    cleanups.push(() => style.remove());

    await client.call('setThemeVar', { name: '--wl-color-primary', value: 'rebeccapurple' });
    const vars = await client.call('getTheme', {});
    expect(vars.map((v) => v.name)).toEqual(['--wl-color-primary', '--wl-radius']);
    expect(document.documentElement.style.getPropertyValue('--wl-color-primary')).toBe(
      'rebeccapurple',
    );
    await client.call('setThemeVar', { name: '--wl-color-primary', value: null });
    expect(document.documentElement.style.getPropertyValue('--wl-color-primary')).toBe('');
    await expect(client.call('setThemeVar', { name: 'color', value: 'red' })).rejects.toThrow(
      /not a WalkLoom theme variable/,
    );
  });

  it('profiles show time and dwell per step, and exports the config as code', async () => {
    const { client, engine } = setup();
    await engine.start();
    await engine.next();
    const profile = (await client.call('getProfile', { tourId: 'demo' }))!;
    const one = profile.steps.find((s) => s.stepId === 'one')!;
    expect(one.show.count).toBe(1);
    expect(one.dwell.count).toBe(1);
    const exported = (await client.call('exportConfig', { tourId: 'demo', to: 'react' }))!;
    expect(exported.filename).toBe('DemoTour.tsx');
    expect(exported.code).toContain('"two"');
  });

  // ── Builder ownership ──────────────────────────────────
  // The builder must be opened by the AGENT, because the agent always runs in
  // the inspected page. A panel in a DevTools pane that opened it itself would
  // mount the builder into its own document, where picking an app element is
  // impossible.

  /** A stand-in builder module that records how it was opened. */
  function fakeBuilder() {
    const opened: Array<Record<string, unknown>> = [];
    let closes = 0;
    let onClose: (() => void) | undefined;
    const mod = {
      openBuilder(options: Record<string, unknown>) {
        opened.push(options);
        onClose = options.onClose as (() => void) | undefined;
        return Promise.resolve({
          close() {
            closes++;
          },
        });
      },
    };
    return {
      mod,
      opened,
      get closes() {
        return closes;
      },
      /** Simulates the user closing the builder with its own × button. */
      closeFromUI: () => onClose?.(),
    };
  }

  it('hello reports whether this page can open the builder', async () => {
    const plain = setup();
    expect((await plain.client.call('hello', {})).builder).toBe(false);
    await expect(plain.client.call('openBuilder', {})).rejects.toThrow(/not available/);

    const hook = installHook();
    const [a, b] = createChannel();
    const agent = new DevToolsAgent(a, {
      hook,
      loadBuilder: () => Promise.resolve(fakeBuilder().mod),
    });
    const client = new DevToolsClient(b);
    cleanups.push(() => (agent.dispose(), client.dispose()));
    expect((await client.call('hello', {})).builder).toBe(true);
  });

  it('opens the builder seeded with the tour config and closes it on command', async () => {
    const builder = fakeBuilder();
    document.body.innerHTML = '<button data-tour="one">One</button>';
    const hook = installHook();
    const [a, b] = createChannel();
    const agent = new DevToolsAgent(a, { hook, loadBuilder: () => Promise.resolve(builder.mod) });
    const client = new DevToolsClient(b);
    const engine = new WalkLoomEngine({
      id: 'seed',
      headless: true,
      steps: [{ id: 'one', target: 'one', title: 'One' }],
    });
    cleanups.push(() => (engine.destroy(), agent.dispose(), client.dispose()));

    expect(await client.call('openBuilder', { tourId: 'seed' })).toEqual({ open: true });
    expect(builder.opened).toHaveLength(1);
    const config = builder.opened[0]!.config as { id: string; steps: unknown[] };
    expect(config.id).toBe('seed');
    expect(config.steps).toHaveLength(1);

    // Already open: a second request does not mount a second builder.
    expect(await client.call('openBuilder', { tourId: 'seed' })).toEqual({ open: true });
    expect(builder.opened).toHaveLength(1);

    expect(await client.call('closeBuilder', {})).toEqual({ open: false });
    expect(builder.closes).toBe(1);
    // Closing twice is harmless, and reopening works.
    expect(await client.call('closeBuilder', {})).toEqual({ open: false });
    expect(builder.closes).toBe(1);
    await client.call('openBuilder', { tourId: 'seed' });
    expect(builder.opened).toHaveLength(2);
  });

  it('falls back to an empty tour when the id is unknown', async () => {
    const builder = fakeBuilder();
    const hook = installHook();
    const [a, b] = createChannel();
    const agent = new DevToolsAgent(a, { hook, loadBuilder: () => Promise.resolve(builder.mod) });
    const client = new DevToolsClient(b);
    cleanups.push(() => (agent.dispose(), client.dispose()));
    await client.call('openBuilder', {});
    expect(builder.opened[0]!.config).toEqual({ id: 'new-tour', steps: [] });
  });

  it('pushes builder state when the user closes it from its own UI', async () => {
    const builder = fakeBuilder();
    const hook = installHook();
    const [a, b] = createChannel();
    const agent = new DevToolsAgent(a, { hook, loadBuilder: () => Promise.resolve(builder.mod) });
    const client = new DevToolsClient(b);
    cleanups.push(() => (agent.dispose(), client.dispose()));
    const pushed = vi.fn();
    client.on('builder', pushed);
    await client.call('openBuilder', {});

    builder.closeFromUI();
    await vi.waitFor(() => expect(pushed).toHaveBeenCalledWith({ open: false }));
    // The agent dropped its handle, so the next open really opens one.
    await client.call('openBuilder', {});
    expect(builder.opened).toHaveLength(2);
  });

  it('two concurrent open requests mount exactly one builder', async () => {
    const builder = fakeBuilder();
    let release: (() => void) | undefined;
    const gate = new Promise<void>((r) => (release = r));
    const hook = installHook();
    const [a, b] = createChannel();
    const agent = new DevToolsAgent(a, {
      hook,
      loadBuilder: () => gate.then(() => builder.mod),
    });
    const client = new DevToolsClient(b);
    cleanups.push(() => (agent.dispose(), client.dispose()));

    const both = Promise.all([client.call('openBuilder', {}), client.call('openBuilder', {})]);
    release!();
    expect(await both).toEqual([{ open: true }, { open: true }]);
    expect(builder.opened).toHaveLength(1);
  });

  it('disposing the agent closes the builder it opened', async () => {
    const builder = fakeBuilder();
    const hook = installHook();
    const [a, b] = createChannel();
    const agent = new DevToolsAgent(a, { hook, loadBuilder: () => Promise.resolve(builder.mod) });
    const client = new DevToolsClient(b);
    cleanups.push(() => client.dispose());
    await client.call('openBuilder', {});
    agent.dispose();
    expect(builder.closes).toBe(1);
  });

  it('a builder that finishes loading after dispose does not stay mounted', async () => {
    const builder = fakeBuilder();
    let release: (() => void) | undefined;
    const gate = new Promise<void>((r) => (release = r));
    const hook = installHook();
    const [a] = createChannel();
    const agent = new DevToolsAgent(a, { hook, loadBuilder: () => gate.then(() => builder.mod) });
    const pending = agent.run('openBuilder', {});
    agent.dispose();
    release!();
    await pending;
    expect(builder.closes).toBe(1);
  });

  it('rejects requests from a different protocol version with a clear error', async () => {
    document.body.innerHTML = '';
    const hook = installHook();
    const [a, b] = createChannel();
    const agent = new DevToolsAgent(a, { hook });
    cleanups.push(() => agent.dispose());
    const reply = new Promise((resolve) => b.onMessage(resolve));
    b.send({ source: PANEL_SOURCE, v: 999, kind: 'request', id: 1, cmd: 'hello', args: {} });
    expect(await reply).toMatchObject({
      ok: false,
      error: expect.stringContaining('Protocol mismatch'),
    });
  });

  it('includes shared author lint warnings in WireTourState', async () => {
    const hook = installHook();
    const [a, b] = createChannel();
    const agent = new DevToolsAgent(a, { hook });
    const client = new DevToolsClient(b);
    const engine = new WalkLoomEngine({
      id: 'warn-tour',
      headless: true,
      triggers: { type: 'auto', auto: { delay: 1000 } },
      steps: Array.from({ length: 6 }, (_, i) => ({
        type: 'modal' as const,
        ...(i > 0 ? { title: `S${i}` } : { content: 'Missing title' }),
      })),
    });
    cleanups.push(() => (engine.destroy(), agent.dispose(), client.dispose()));

    const s = await client.call('getState', { tourId: 'warn-tour' });
    expect(s?.warnings).toEqual(
      expect.arrayContaining([
        expect.stringContaining('> 5'),
        expect.stringContaining('Step 0 has no title'),
        expect.stringContaining('1000ms delay'),
      ]),
    );
  });
});
