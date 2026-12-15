import { describe, it, expect, vi, afterEach } from 'vitest';
import { WalkLoomEngine } from '../engine/engine';
import { virtualElement } from '../positioning/position';
import type { StepConfig, WalkLoomConfig, TourStatus } from '../types';

vi.mock('../scroll/scroll', () => ({
  scrollToElement: vi.fn().mockResolvedValue(undefined),
  lockScroll: vi.fn(() => () => {}),
}));

const modalSteps = (n: number): StepConfig[] =>
  Array.from({ length: n }, (_, i) => ({ id: `s${i}`, type: 'modal', title: `Step ${i}` }));

const engines: WalkLoomEngine[] = [];
function create(config: Partial<WalkLoomConfig> = {}) {
  const engine = new WalkLoomEngine({ headless: true, steps: modalSteps(3), ...config });
  engines.push(engine);
  return engine;
}

afterEach(() => {
  for (const e of engines.splice(0)) e.destroy();
  document.body.innerHTML = '';
});

// ─── Full transition matrix ──────────────────────────────

type From = TourStatus | 'destroyed';
type Action =
  'start' | 'next' | 'prev' | 'goTo' | 'skip' | 'complete' | 'pause' | 'resume' | 'stop';

async function reach(from: From): Promise<WalkLoomEngine> {
  const engine = create();
  if (from === 'idle') return engine;
  if (from === 'destroyed') {
    await engine.start();
    engine.destroy();
    return engine;
  }
  await engine.start();
  await engine.next(); // at step 1 so prev has somewhere to go
  if (from === 'paused') engine.pause();
  if (from === 'completed') await engine.complete();
  if (from === 'skipped') await engine.skip();
  return engine;
}

const run: Record<Action, (e: WalkLoomEngine) => unknown> = {
  start: (e) => e.start(),
  next: (e) => e.next(),
  prev: (e) => e.prev(),
  goTo: (e) => e.goTo(2),
  skip: (e) => e.skip(),
  complete: (e) => e.complete(),
  pause: (e) => e.pause(),
  resume: (e) => e.resume(),
  stop: (e) => e.stop(),
};

/** [from, action, expected status, expected step index (-1 = unchanged)] */
const MATRIX: Array<[From, Action, TourStatus, number]> = [
  ['idle', 'start', 'active', 0],
  ['idle', 'next', 'idle', -1],
  ['idle', 'prev', 'idle', -1],
  ['idle', 'goTo', 'idle', -1],
  ['idle', 'skip', 'idle', -1],
  ['idle', 'complete', 'idle', -1],
  ['idle', 'pause', 'idle', -1],
  ['idle', 'resume', 'idle', -1],
  ['idle', 'stop', 'idle', -1],

  ['active', 'start', 'active', 1], // no restart
  ['active', 'next', 'active', 2],
  ['active', 'prev', 'active', 0],
  ['active', 'goTo', 'active', 2],
  ['active', 'skip', 'skipped', 1],
  ['active', 'complete', 'completed', 1],
  ['active', 'pause', 'paused', 1],
  ['active', 'resume', 'active', 1],
  ['active', 'stop', 'idle', 1],

  ['paused', 'start', 'paused', 1], // resume() continues; start() must not reset progress
  ['paused', 'next', 'paused', 1],
  ['paused', 'prev', 'paused', 1],
  ['paused', 'goTo', 'paused', 1],
  ['paused', 'skip', 'skipped', 1], // a paused tour can still be dismissed
  ['paused', 'complete', 'completed', 1],
  ['paused', 'pause', 'paused', 1],
  ['paused', 'resume', 'active', 1],
  ['paused', 'stop', 'idle', 1],

  ['completed', 'start', 'active', 0], // replay
  ['completed', 'next', 'completed', 1],
  ['completed', 'prev', 'completed', 1],
  ['completed', 'goTo', 'completed', 1],
  ['completed', 'skip', 'completed', 1],
  ['completed', 'complete', 'completed', 1],
  ['completed', 'pause', 'completed', 1],
  ['completed', 'resume', 'completed', 1],
  ['completed', 'stop', 'completed', 1],

  ['skipped', 'start', 'active', 0],
  ['skipped', 'next', 'skipped', 1],
  ['skipped', 'prev', 'skipped', 1],
  ['skipped', 'goTo', 'skipped', 1],
  ['skipped', 'skip', 'skipped', 1],
  ['skipped', 'complete', 'skipped', 1],
  ['skipped', 'pause', 'skipped', 1],
  ['skipped', 'resume', 'skipped', 1],
  ['skipped', 'stop', 'skipped', 1],

  ['destroyed', 'start', 'idle', 0],
  ['destroyed', 'next', 'idle', 0],
  ['destroyed', 'prev', 'idle', 0],
  ['destroyed', 'goTo', 'idle', 0],
  ['destroyed', 'skip', 'idle', 0],
  ['destroyed', 'complete', 'idle', 0],
  ['destroyed', 'pause', 'idle', 0],
  ['destroyed', 'resume', 'idle', 0],
  ['destroyed', 'stop', 'idle', 0],
];

describe('state transitions', () => {
  it('covers every status × action pair', () => {
    const froms = new Set(MATRIX.map(([f]) => f));
    const actions = new Set(MATRIX.map(([, a]) => a));
    expect(MATRIX).toHaveLength(froms.size * actions.size);
  });

  it.each(MATRIX)('%s --%s--> %s', async (from, action, status, index) => {
    const engine = await reach(from);
    const before = engine.getState().currentStepIndex;
    await run[action](engine);
    const state = engine.getState();
    expect(state.status).toBe(status);
    expect(state.currentStepIndex).toBe(index === -1 ? before : index);
  });

  it('emits each lifecycle event exactly once per real transition', async () => {
    const engine = create();
    const events: string[] = [];
    for (const name of ['tour:start', 'tour:pause', 'tour:resume', 'tour:complete'] as const) {
      engine.on(name, () => events.push(name));
    }
    await engine.start();
    engine.pause();
    engine.pause();
    await engine.resume();
    await engine.resume();
    await engine.complete();
    await engine.complete();
    expect(events).toEqual(['tour:start', 'tour:pause', 'tour:resume', 'tour:complete']);
  });
});

// ─── Cancellation ────────────────────────────────────────

describe('cancellation', () => {
  it('onBeforeStart returning false cancels start', async () => {
    const engine = create({ onBeforeStart: () => false });
    await engine.start();
    expect(engine.getState().status).toBe('idle');
  });

  it('ignores a second start() while onBeforeStart is pending', async () => {
    let release!: () => void;
    const onBeforeStart = vi.fn(() => new Promise<void>((r) => (release = r)));
    const engine = create({ onBeforeStart });
    const first = engine.start();
    await engine.start();
    release();
    await first;
    expect(onBeforeStart).toHaveBeenCalledOnce();
    expect(engine.getState().status).toBe('active');
  });

  it('onBeforeStepChange can veto navigation', async () => {
    let valid = false;
    const engine = create({ onBeforeStepChange: () => valid });
    await engine.start();
    await engine.next();
    expect(engine.getState().currentStepIndex).toBe(0);
    valid = true;
    await engine.next();
    expect(engine.getState().currentStepIndex).toBe(1);
  });

  it('a vetoed navigation keeps the current step visible (no hide event)', async () => {
    const engine = create({ onBeforeStepChange: async () => false });
    const hide = vi.fn();
    engine.on('step:hide', hide);
    await engine.start();
    await engine.next();
    expect(hide).not.toHaveBeenCalled();
  });

  it('a newer navigation wins over a slow async veto', async () => {
    let calls = 0;
    const engine = create({
      onBeforeStepChange: () =>
        new Promise<boolean>((r) => setTimeout(() => r(true), ++calls === 1 ? 30 : 0)),
    });
    await engine.start();
    const slow = engine.goTo(1);
    await engine.goTo(2);
    await slow;
    expect(engine.getState().currentStepIndex).toBe(2);
  });

  it('onBeforeShow returning false skips the step in the travel direction', async () => {
    const steps = modalSteps(3);
    steps[1]!.onBeforeShow = () => false;
    const engine = create({ steps });
    await engine.start();
    await engine.next();
    expect(engine.getState().currentStepIndex).toBe(2);
    expect(engine.getState().steps[1]!.status).toBe('skipped');
    await engine.prev();
    expect(engine.getState().currentStepIndex).toBe(0);
  });

  it('step:before-show handlers can cancel a step', async () => {
    const engine = create();
    engine.on('step:before-show', (e) => {
      if (e.stepId === 's0') e.cancel();
    });
    await engine.start();
    expect(engine.getState().currentStepIndex).toBe(1);
  });
});

// ─── stop() and destroy() ────────────────────────────────

describe('stop and destroy', () => {
  it('stop() ends quietly: no complete/skip events, step not marked completed', async () => {
    const engine = create();
    const noisy = vi.fn();
    engine.on('tour:complete', noisy);
    engine.on('tour:skip', noisy);
    engine.on('step:complete', noisy);
    const stopped = vi.fn();
    engine.on('tour:stop', stopped);
    await engine.start();
    await engine.stop('other-tab');
    expect(noisy).not.toHaveBeenCalled();
    expect(stopped).toHaveBeenCalledWith({ tourId: engine.getState().id, reason: 'other-tab' });
    expect(engine.getState().steps[0]!.status).toBe('active');
  });

  it('destroy() is idempotent and leaves no overlay behind', async () => {
    vi.useFakeTimers();
    const engine = create({ headless: false });
    await engine.start();
    expect(document.querySelector('[data-walkloom-overlay]')).not.toBeNull();
    engine.destroy();
    engine.destroy();
    vi.runAllTimers();
    vi.useRealTimers();
    expect(document.querySelector('[data-walkloom-overlay]')).toBeNull();
  });
});

// ─── Virtual anchors and overlay options ─────────────────

describe('virtual anchors', () => {
  it('anchors a step to coordinates and spotlights them', async () => {
    const engine = create({
      headless: false,
      steps: [{ title: 'Point', target: { virtual: virtualElement({ x: 40, y: 60 }) } }],
    });
    await engine.start();
    const step = engine.getState().currentStep!;
    expect(step.element).toBeNull();
    expect(step.targetMethod).toBe('virtual');
    expect(step.anchor?.getBoundingClientRect()).toMatchObject({ left: 40, top: 60 });
    expect(engine.getOverlay().getState().targetRect).toMatchObject({ left: 40, top: 60 });
  });

  it('virtualElement() re-reads a moving point', () => {
    let x = 0;
    const v = virtualElement(() => ({ x, y: 0, width: 10, height: 10 }));
    x = 25;
    expect(v.getBoundingClientRect()).toMatchObject({ left: 25, right: 35 });
  });
});

describe('overlay options', () => {
  it('adds a blur layer that cuts out the spotlight and is removed on hide', async () => {
    vi.useFakeTimers();
    const target = document.createElement('div');
    target.setAttribute('data-tour', 'blur-target');
    document.body.appendChild(target);
    const engine = create({
      headless: false,
      overlay: { blur: 4, opacity: 0.3 },
      steps: [{ target: { element: target }, title: 'Blur' }],
    });
    await engine.start();
    const layer = [...document.querySelectorAll<HTMLElement>('div[data-walkloom-overlay]')][0];
    expect(layer?.style.backdropFilter).toBe('blur(4px)');
    expect(layer?.style.clipPath).toContain('evenodd');
    await engine.complete();
    vi.runAllTimers();
    vi.useRealTimers();
    expect(document.querySelector('div[data-walkloom-overlay]')).toBeNull();
  });
});
