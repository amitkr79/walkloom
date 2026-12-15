import { describe, it, expect, afterEach, vi } from 'vitest';
import { WalkLoomEngine } from '../engine/engine';
import { EventEmitter } from '../events/emitter';
import { OverlayManager } from '../overlay/overlay';
import { TourManager, parseTourLink, buildTourLink, resolveDeepLinkStep } from '../triggers';
import type { StepConfig, WalkLoomConfig } from '../types';

const cleanups: Array<() => void> = [];

function makeButton(id: string): HTMLElement {
  const el = document.createElement('button');
  el.id = id;
  el.dataset.tour = id;
  el.textContent = id;
  document.body.appendChild(el);
  return el;
}

function makeEngine(config: Partial<WalkLoomConfig> & { steps: StepConfig[] }) {
  const e = new WalkLoomEngine({
    headless: true,
    ...config,
    behavior: { scrollBehavior: 'none', targetTimeout: 50, ...config.behavior },
  });
  cleanups.push(() => e.destroy());
  return e;
}

function mockRect(
  el: Element,
  rect: { left: number; top: number; width: number; height: number },
): void {
  Object.defineProperty(el, 'getBoundingClientRect', {
    configurable: true,
    value: () => ({
      ...rect,
      x: rect.left,
      y: rect.top,
      right: rect.left + rect.width,
      bottom: rect.top + rect.height,
      toJSON: () => rect,
    }),
  });
}

afterEach(() => {
  for (const fn of cleanups.splice(0)) fn();
  document.body.innerHTML = '';
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('§2.4 Clipped and transformed container spotlights', () => {
  it('clamps spotlight cutout and click-through hole to the visible intersection inside overflow:hidden', () => {
    const container = document.createElement('div');
    container.style.overflow = 'hidden';
    mockRect(container, { left: 100, top: 50, width: 200, height: 100 });

    const btn = document.createElement('button');
    // Extends past the container on left (80 < 100) and right (340 > 300)
    mockRect(btn, { left: 80, top: 70, width: 260, height: 40 });
    container.appendChild(btn);
    document.body.appendChild(container);

    const overlay = new OverlayManager(new EventEmitter(), { duration: 0 });
    cleanups.push(() => overlay.destroy());
    overlay.show();
    overlay.spotlight(btn, { padding: 8 });
    overlay.setClickThrough(btn, 8);

    const cutout = document.querySelector<SVGRectElement>(
      '[data-walkloom-overlay] mask rect[fill="black"]',
    )!;
    // Clipped edges flush cleanly with 100..300; unclipped vertical sides keep 8px padding (62..118)
    expect(Number(cutout.getAttribute('x'))).toBe(100);
    expect(Number(cutout.getAttribute('width'))).toBe(200);
    expect(Number(cutout.getAttribute('y'))).toBe(62);
    expect(Number(cutout.getAttribute('height'))).toBe(56);
    expect(overlay.getState().targetRect?.width).toBe(260);
  });

  it('collapses cutout to 0x0 and omits click-through when target is scrolled completely out of view', () => {
    const container = document.createElement('div');
    container.style.overflow = 'auto';
    mockRect(container, { left: 0, top: 0, width: 200, height: 100 });

    const btn = document.createElement('button');
    mockRect(btn, { left: 0, top: 150, width: 100, height: 30 });
    container.appendChild(btn);
    document.body.appendChild(container);

    const overlay = new OverlayManager(new EventEmitter(), { duration: 0 });
    cleanups.push(() => overlay.destroy());
    overlay.show();
    overlay.spotlight(btn, { padding: 8 });
    overlay.setClickThrough(btn, 8);

    const cutout = document.querySelector<SVGRectElement>(
      '[data-walkloom-overlay] mask rect[fill="black"]',
    )!;
    const svg = document.querySelector<SVGSVGElement>('svg[data-walkloom-overlay]')!;
    expect(Number(cutout.getAttribute('width'))).toBe(0);
    expect(Number(cutout.getAttribute('height'))).toBe(0);
    expect(svg.style.clipPath).toBe('');
  });

  it('clips fixed targets only by transform containing blocks, not plain overflow ancestors', () => {
    const plain = document.createElement('div');
    plain.style.overflow = 'hidden';
    mockRect(plain, { left: 0, top: 0, width: 50, height: 50 });

    const freeFixed = document.createElement('button');
    freeFixed.style.position = 'fixed';
    mockRect(freeFixed, { left: 20, top: 20, width: 320, height: 40 });
    plain.appendChild(freeFixed);
    document.body.appendChild(plain);

    const overlay = new OverlayManager(new EventEmitter(), { duration: 0 });
    cleanups.push(() => overlay.destroy());
    overlay.show();
    overlay.spotlight(freeFixed, { padding: 0 });

    let cutout = document.querySelector<SVGRectElement>(
      '[data-walkloom-overlay] mask rect[fill="black"]',
    )!;
    // Escapes plain overflow ancestor (full 320 width kept)
    expect(Number(cutout.getAttribute('width'))).toBe(320);

    const transformed = document.createElement('div');
    transformed.style.transform = 'translateX(10px)';
    transformed.style.overflow = 'hidden';
    mockRect(transformed, { left: 10, top: 10, width: 300, height: 200 });

    const trappedFixed = document.createElement('button');
    trappedFixed.style.position = 'fixed';
    mockRect(trappedFixed, { left: 20, top: 20, width: 320, height: 40 });
    transformed.appendChild(trappedFixed);
    document.body.appendChild(transformed);

    overlay.spotlight(trappedFixed, { padding: 0 });
    cutout = document.querySelector<SVGRectElement>(
      '[data-walkloom-overlay] mask rect[fill="black"]',
    )!;
    // Clipped by transform containing block (right: 310 -> 290 width)
    expect(Number(cutout.getAttribute('x'))).toBe(20);
    expect(Number(cutout.getAttribute('width'))).toBe(290);
  });
});

describe('§2.5 Smaller parity items', () => {
  it('supports sync and async onBeforeEnd veto and emits standard end reasons', async () => {
    makeButton('a');
    let allowEnd = false;
    const reasons: string[] = [];
    const engine = makeEngine({
      steps: [{ target: 'a', title: 'Step A' }],
      onBeforeEnd: async (reason) => {
        reasons.push(reason);
        await Promise.resolve();
        return allowEnd;
      },
    });
    const skipped = vi.fn();
    const completed = vi.fn();
    engine.on('tour:skip', skipped);
    engine.on('tour:complete', completed);

    await engine.start();
    await engine.skip('close');
    expect(engine.isActive).toBe(true);
    expect(skipped).not.toHaveBeenCalled();

    await engine.complete();
    expect(engine.isActive).toBe(true);
    expect(completed).not.toHaveBeenCalled();

    allowEnd = true;
    await engine.skip('escape');
    expect(engine.getState().status).toBe('skipped');
    expect(reasons).toEqual(['close', 'done', 'escape']);
    expect(skipped).toHaveBeenCalledWith(expect.objectContaining({ reason: 'escape' }));
  });

  it('supports one-off engine.highlight(), setSteps(), updateStep(), and refresh()', async () => {
    const a = makeButton('a');
    const b = makeButton('b');
    const engine = makeEngine({ steps: [] });
    const updates: string[] = [];
    const stops: Array<string | undefined> = [];
    engine.on('step:update', ({ step }) => updates.push(step.config.title ?? ''));
    engine.on('tour:stop', ({ reason }) => stops.push(reason));

    await engine.highlight(a, { title: 'Quick focus', content: 'Look here' });
    expect(engine.isActive).toBe(true);
    expect(engine.currentStep?.element).toBe(a);
    expect(engine.currentStep?.config.title).toBe('Quick focus');

    expect(engine.updateStep({ title: 'Updated focus' })).toBe(true);
    expect(engine.currentStep?.config.title).toBe('Updated focus');

    engine.refresh();
    expect(updates).toEqual(['Updated focus', 'Updated focus']);

    await engine.setSteps([
      { id: 's1', target: { element: b }, title: 'Replaced 1' },
      { id: 's2', target: { element: a }, title: 'Replaced 2' },
    ]);
    expect(stops).toEqual(['replaced']);
    expect(engine.isActive).toBe(false);
    expect(engine.getState().steps).toHaveLength(2);
    expect(engine.getState().progress).toEqual({ current: 0, total: 2, percentage: 0 });
  });

  it('honors per-step scrollIntoView: false and custom block/inline alignment', async () => {
    const a = makeButton('a');
    const b = makeButton('b');
    const calls: Array<ScrollIntoViewOptions | boolean | undefined> = [];
    for (const el of [a, b]) {
      Object.defineProperty(el, 'getBoundingClientRect', {
        value: () => ({ left: 0, top: 2000, right: 50, bottom: 2040, width: 50, height: 40 }),
      });
      el.scrollIntoView = ((arg?: ScrollIntoViewOptions | boolean) => {
        calls.push(arg);
      }) as typeof el.scrollIntoView;
    }

    const engine = new WalkLoomEngine({
      headless: true,
      behavior: { scrollBehavior: 'instant', targetTimeout: 50 },
      steps: [
        { target: 'a', title: 'No scroll', scrollIntoView: false },
        {
          target: 'b',
          title: 'Aligned scroll',
          scrollIntoView: { block: 'start', inline: 'end', behavior: 'instant', padding: 12 },
        },
      ],
    });
    cleanups.push(() => engine.destroy());

    await engine.start();
    expect(calls).toEqual([]);

    await engine.next();
    expect(calls).toEqual([{ behavior: 'instant', block: 'start', inline: 'end' }]);
  });
});

describe('§8.6 Deep tour links', () => {
  it('parses and builds configurable ?tour=...&step=... links', () => {
    expect(parseTourLink('https://app.test/billing?foo=1&tour=billing&step=3')).toEqual({
      tourId: 'billing',
      stepIndex: 2,
    });
    expect(parseTourLink('?tour=billing&step=export-step')).toEqual({
      tourId: 'billing',
      stepId: 'export-step',
    });
    expect(
      parseTourLink('?guide=setup&s=2', { tourParam: 'guide', stepParam: 's', stepBase: 0 }),
    ).toEqual({ tourId: 'setup', stepIndex: 2 });

    expect(buildTourLink('/billing#top', 'billing', 2)).toBe('/billing?tour=billing&step=3#top');
    expect(buildTourLink('https://app.test/app', 'billing', 'finish')).toBe(
      'https://app.test/app?tour=billing&step=finish',
    );
  });

  it('launches a matching deep-linked tour directly at the target step ahead of auto triggers', async () => {
    makeButton('a');
    makeButton('b');
    makeButton('c');

    const welcome = makeEngine({
      id: 'welcome',
      triggers: { type: 'auto', priority: 100 },
      steps: [{ id: 'w1', target: 'a', title: 'Welcome' }],
    });
    const billing = makeEngine({
      id: 'billing',
      steps: [
        { id: 'b1', target: 'a', title: 'Step 1' },
        { id: 'b2', target: 'b', title: 'Step 2' },
        { id: 'export', target: 'c', title: 'Step 3' },
      ],
    });

    expect(resolveDeepLinkStep(billing, { tourId: 'billing', stepId: 'export' })).toBe(2);

    const onDeepLink = vi.fn();
    const manager = new TourManager({
      deepLinks: { url: '?tour=billing&step=2', onDeepLink },
    });
    cleanups.push(() => manager.destroy());

    manager.register(welcome);
    manager.register(billing);

    await new Promise((r) => setTimeout(r, 25));
    expect(billing.isActive).toBe(true);
    expect(billing.getState().currentStepIndex).toBe(1);
    expect(welcome.isActive).toBe(false);
    expect(onDeepLink).toHaveBeenCalledWith({ tourId: 'billing', stepIndex: 1 });
  });
});
