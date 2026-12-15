import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { WalkLoomEngine } from '../engine/engine';
import { waitForTarget } from '../targeting/resolver';
import type { StepConfig } from '../types';

vi.mock('../targeting/resolver', () => ({
  waitForTarget: vi.fn(),
  resolveTarget: vi.fn(),
  isVisible: () => true,
}));

vi.mock('../scroll/scroll', () => ({
  scrollToElement: vi.fn().mockResolvedValue(undefined),
  lockScroll: vi.fn(() => () => {}),
}));

const mockedWait = vi.mocked(waitForTarget);

function anchor(name: string): HTMLElement {
  const el = document.createElement('div');
  el.setAttribute('data-tour', name);
  document.body.appendChild(el);
  return el;
}

function resolveFromDom(): void {
  mockedWait.mockImplementation((target) => {
    const name = typeof target === 'string' ? target : target.tour;
    const el = name ? document.querySelector<HTMLElement>(`[data-tour="${name}"]`) : null;
    return el
      ? Promise.resolve({ element: el, method: 'tour' as const })
      : Promise.reject(new Error(`missing ${name}`));
  });
}

describe('WalkLoomEngine navigation', () => {
  let engine: WalkLoomEngine | undefined;

  beforeEach(() => {
    document.body.innerHTML = '';
    mockedWait.mockReset();
    resolveFromDom();
  });

  afterEach(() => {
    engine?.destroy();
    engine = undefined;
    vi.useRealTimers();
  });

  it('completes instead of looping when the last step condition is false', async () => {
    anchor('a');
    anchor('b');
    engine = new WalkLoomEngine({
      headless: true,
      steps: [
        { id: 'a', target: 'a' },
        { id: 'b', target: 'b', when: { custom: () => false } },
      ],
    });
    await engine.start();
    await engine.next();
    expect(engine.getState().status).toBe('completed');
  });

  it('skips multiple consecutive ineligible steps iteratively', async () => {
    const steps: StepConfig[] = [{ id: 's0', target: 's0' }];
    anchor('s0');
    for (let i = 1; i < 50; i++)
      steps.push({ id: `s${i}`, target: `s${i}`, when: { custom: () => false } });
    anchor('last');
    steps.push({ id: 'last', target: 'last' });
    engine = new WalkLoomEngine({ headless: true, steps });
    await engine.start();
    await engine.next();
    expect(engine.currentStep?.id).toBe('last');
  });

  it('shows anchorless modal steps without a target', async () => {
    const onShow = vi.fn();
    engine = new WalkLoomEngine({
      headless: true,
      steps: [{ id: 'welcome', type: 'modal', title: 'Welcome' }],
    });
    engine.on('step:show', onShow);
    await engine.start();
    expect(engine.currentStep?.id).toBe('welcome');
    expect(engine.currentStep?.element).toBeNull();
    expect(onShow).toHaveBeenCalledWith(expect.objectContaining({ element: null }));
    expect(mockedWait).not.toHaveBeenCalled();
  });

  it('reports a missing target via onError and tour:error, then skips the step', async () => {
    anchor('ok');
    const onError = vi.fn();
    const onEvent = vi.fn();
    engine = new WalkLoomEngine({
      headless: true,
      onError,
      steps: [
        { id: 'missing', target: 'nope' },
        { id: 'ok', target: 'ok' },
      ],
    });
    engine.on('tour:error', onEvent);
    await engine.start();
    expect(onError).toHaveBeenCalledOnce();
    expect(onEvent).toHaveBeenCalledWith(
      expect.objectContaining({ context: { stepId: 'missing', stepIndex: 0 } }),
    );
    expect(engine.currentStep?.id).toBe('ok');
    expect(engine.getState().steps[0]?.status).toBe('skipped');
  });

  it('reports tooltip steps that omit a target', async () => {
    const onError = vi.fn();
    engine = new WalkLoomEngine({ headless: true, onError, steps: [{ id: 'bad' }] });
    await engine.start();
    // The missing target, then the tour failing because nothing could be shown.
    expect(onError).toHaveBeenCalledTimes(2);
    expect(onError).toHaveBeenLastCalledWith(expect.any(Error), { reason: 'no-step-shown' });
    expect(engine.getState().status).toBe('errored');
  });

  it('completes when at least one step was shown even if later targets are missing', async () => {
    engine = new WalkLoomEngine({
      headless: true,
      steps: [{ id: 'ok', type: 'modal', title: 'Hi' }, { id: 'bad' }],
    });
    await engine.start();
    await engine.next();
    expect(engine.getState().status).toBe('completed');
  });

  it('surfaces exceptions thrown by event listeners as tour:error', async () => {
    const onError = vi.fn();
    engine = new WalkLoomEngine({ headless: true, onError, steps: [{ id: 'm', type: 'modal' }] });
    const boom = new Error('listener broke');
    engine.on('tour:start', () => {
      throw boom;
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await engine.start();
    expect(onError).toHaveBeenCalledWith(boom, { event: 'tour:start', source: 'listener' });
  });

  it('drops stale transitions when navigation overlaps', async () => {
    const a = anchor('a');
    const b = anchor('b');
    const c = anchor('c');
    let releaseB: (() => void) | undefined;
    mockedWait.mockImplementation((target) => {
      if (target === 'b') {
        return new Promise((resolve) => {
          releaseB = () => resolve({ element: b, method: 'tour' });
        });
      }
      return Promise.resolve({ element: target === 'a' ? a : c, method: 'tour' });
    });

    engine = new WalkLoomEngine({
      headless: true,
      steps: [
        { id: 'a', target: 'a' },
        { id: 'b', target: 'b' },
        { id: 'c', target: 'c' },
      ],
    });
    await engine.start();
    const slow = engine.next(); // waits on b
    await engine.goTo(2); // overtakes it
    releaseB?.();
    await slow;
    expect(engine.currentStep?.id).toBe('c');
  });

  it('emits step:hide exactly once per shown step', async () => {
    anchor('a');
    const onHide = vi.fn();
    engine = new WalkLoomEngine({ headless: true, steps: [{ id: 'a', target: 'a' }] });
    engine.on('step:hide', onHide);
    await engine.start();
    await engine.next(); // completes
    expect(onHide).toHaveBeenCalledOnce();
  });

  it('cancels auto-advance when the user navigates away', async () => {
    vi.useFakeTimers();
    anchor('a');
    anchor('b');
    anchor('c');
    engine = new WalkLoomEngine({
      headless: true,
      steps: [
        { id: 'a', target: 'a', autoAdvance: true, autoAdvanceDelay: 1000 },
        { id: 'b', target: 'b' },
        { id: 'c', target: 'c' },
      ],
    });
    await engine.start();
    await engine.next(); // manual move to b
    await vi.advanceTimersByTimeAsync(1500);
    expect(engine.currentStep?.id).toBe('b');
  });

  it('ignores complete() when the tour is not running', async () => {
    const onComplete = vi.fn();
    engine = new WalkLoomEngine({ headless: true, onComplete, steps: [{ type: 'modal' }] });
    await engine.complete();
    expect(onComplete).not.toHaveBeenCalled();
  });
});

describe('WalkLoomEngine state snapshots', () => {
  it('returns a stable snapshot until state changes', async () => {
    document.body.innerHTML = '<div data-tour="a"></div><div data-tour="b"></div>';
    resolveFromDom();
    const engine = new WalkLoomEngine({
      headless: true,
      steps: [{ target: 'a' }, { target: 'b' }],
    });
    const idle = engine.getState();
    expect(engine.getState()).toBe(idle);
    await engine.start();
    const first = engine.getState();
    expect(first).not.toBe(idle);
    expect(engine.getState()).toBe(first);
    expect(Object.isFrozen(first)).toBe(true);
    await engine.next();
    expect(engine.getState()).not.toBe(first);
    expect(first.currentStepIndex).toBe(0);
    engine.destroy();
  });
});
