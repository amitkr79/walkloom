import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { WalkLoomEngine } from '../engine/engine';
import type { StepConfig } from '../types';

vi.mock('../targeting/resolver', () => ({
  resolveTarget: vi.fn(),
  waitForTarget: vi.fn((target: string | { tour?: string }) => {
    const tourAttr = typeof target === 'string' ? target : target.tour;
    const el = tourAttr
      ? document.querySelector<HTMLElement>(`[data-tour="${tourAttr}"]`)
      : document.createElement('div');
    if (!el) {
      return Promise.reject(new Error(`Target not found: ${tourAttr}`));
    }
    return Promise.resolve({ element: el, method: 'tour' as const });
  }),
  WalkLoomTargetError: class WalkLoomTargetError extends Error {
    constructor(
      public targetDescription: string,
      public stepId: string,
      public timeoutMs: number,
    ) {
      super(`Target not found: ${targetDescription}`);
      this.name = 'WalkLoomTargetError';
    }
  },
  normalizeTarget: vi.fn((t: unknown) => (typeof t === 'string' ? { tour: t } : t)),
  isVisible: vi.fn(() => true),
}));

vi.mock('../scroll/scroll', () => ({
  scrollToElement: vi.fn().mockResolvedValue(undefined),
  lockScroll: vi.fn(() => () => {}),
  getScrollParent: vi.fn(() => document.documentElement),
}));

function createSteps(count: number): StepConfig[] {
  const steps: StepConfig[] = [];
  for (let i = 0; i < count; i++) {
    const el = document.createElement('div');
    el.setAttribute('data-tour', `step-${i}`);
    el.textContent = `Step ${i} content`;
    document.body.appendChild(el);

    steps.push({
      id: `step-${i}`,
      target: { tour: `step-${i}` },
      title: `Step ${i}`,
      content: `Content for step ${i}`,
    });
  }
  return steps;
}

function cleanup() {
  document.querySelectorAll('[data-tour]').forEach((el) => el.remove());
  document.querySelectorAll('[data-walkloom-overlay]').forEach((el) => el.remove());
  document.querySelectorAll('[data-walkloom-live]').forEach((el) => el.remove());
}

describe('WalkLoomEngine', () => {
  let engine: WalkLoomEngine;

  beforeEach(() => {
    cleanup();
  });

  afterEach(() => {
    engine?.destroy();
    cleanup();
  });

  it('initializes with idle state', () => {
    const steps = createSteps(3);
    engine = new WalkLoomEngine({ steps, headless: true });

    const state = engine.getState();
    expect(state.status).toBe('idle');
    expect(state.currentStep).toBeNull();
    expect(state.currentStepIndex).toBe(-1);
    expect(state.steps).toHaveLength(3);
    expect(state.progress.total).toBe(3);
  });

  it('assigns unique IDs to tours', () => {
    const steps = createSteps(1);
    const engine1 = new WalkLoomEngine({ steps, headless: true });
    const engine2 = new WalkLoomEngine({ steps, headless: true });

    expect(engine1.getState().id).not.toBe(engine2.getState().id);
    engine1.destroy();
    engine2.destroy();
    engine = engine1; // assign for afterEach
  });

  it('uses provided ID', () => {
    const steps = createSteps(1);
    engine = new WalkLoomEngine({ id: 'my-tour', steps, headless: true });
    expect(engine.getState().id).toBe('my-tour');
  });

  it('starts a tour and shows first step', async () => {
    const steps = createSteps(3);
    engine = new WalkLoomEngine({ steps, headless: true });

    await engine.start();

    expect(engine.isActive).toBe(true);
    expect(engine.getState().status).toBe('active');
    expect(engine.getState().currentStepIndex).toBe(0);
    expect(engine.getState().currentStep?.id).toBe('step-0');
  });

  it('navigates forward with next()', async () => {
    const steps = createSteps(3);
    engine = new WalkLoomEngine({ steps, headless: true });

    await engine.start();
    expect(engine.getState().currentStepIndex).toBe(0);

    await engine.next();
    expect(engine.getState().currentStepIndex).toBe(1);

    await engine.next();
    expect(engine.getState().currentStepIndex).toBe(2);
  });

  it('navigates backward with prev()', async () => {
    const steps = createSteps(3);
    engine = new WalkLoomEngine({ steps, headless: true });

    await engine.start();
    await engine.next();
    await engine.next();
    expect(engine.getState().currentStepIndex).toBe(2);

    await engine.prev();
    expect(engine.getState().currentStepIndex).toBe(1);
  });

  it('does not go before first step', async () => {
    const steps = createSteps(3);
    engine = new WalkLoomEngine({ steps, headless: true });

    await engine.start();
    await engine.prev();
    expect(engine.getState().currentStepIndex).toBe(0);
  });

  it('auto-completes after last step', async () => {
    const steps = createSteps(2);
    engine = new WalkLoomEngine({ steps, headless: true });

    await engine.start();
    await engine.next();
    await engine.next();

    expect(engine.isCompleted).toBe(true);
    expect(engine.getState().status).toBe('completed');
  });

  it('jumps to specific step with goTo()', async () => {
    const steps = createSteps(5);
    engine = new WalkLoomEngine({ steps, headless: true });

    await engine.start();
    await engine.goTo(3);

    expect(engine.getState().currentStepIndex).toBe(3);
    expect(engine.getState().currentStep?.id).toBe('step-3');
  });

  it('skips the tour', async () => {
    const steps = createSteps(3);
    const onSkip = vi.fn();
    engine = new WalkLoomEngine({ steps, headless: true, onSkip });

    await engine.start();
    await engine.next();
    await engine.skip('test-reason');

    expect(engine.getState().status).toBe('skipped');
    expect(onSkip).toHaveBeenCalledOnce();
  });

  it('pauses and resumes', async () => {
    const steps = createSteps(3);
    engine = new WalkLoomEngine({ steps, headless: true });

    await engine.start();
    await engine.next();

    engine.pause();
    expect(engine.isPaused).toBe(true);

    await engine.resume();
    expect(engine.isActive).toBe(true);
    expect(engine.getState().currentStepIndex).toBe(1);
  });

  it('calls lifecycle callbacks', async () => {
    const steps = createSteps(2);
    const onStart = vi.fn();
    const onComplete = vi.fn();
    const onStepChange = vi.fn();

    engine = new WalkLoomEngine({
      steps,
      headless: true,
      onStart,
      onComplete,
      onStepChange,
    });

    await engine.start();
    expect(onStart).toHaveBeenCalledOnce();

    await engine.next();
    expect(onStepChange).toHaveBeenCalled();

    await engine.next();
    expect(onComplete).toHaveBeenCalledOnce();
  });

  it('emits events', async () => {
    const steps = createSteps(2);
    engine = new WalkLoomEngine({ steps, headless: true });

    const tourStartSpy = vi.fn();
    const stepShowSpy = vi.fn();
    const tourCompleteSpy = vi.fn();

    engine.on('tour:start', tourStartSpy);
    engine.on('step:show', stepShowSpy);
    engine.on('tour:complete', tourCompleteSpy);

    await engine.start();
    expect(tourStartSpy).toHaveBeenCalledOnce();
    expect(stepShowSpy).toHaveBeenCalledOnce();

    await engine.next();
    expect(stepShowSpy).toHaveBeenCalledTimes(2);

    await engine.next();
    expect(tourCompleteSpy).toHaveBeenCalledOnce();
  });

  it('notifies subscribers of state changes', async () => {
    const steps = createSteps(2);
    engine = new WalkLoomEngine({ steps, headless: true });

    const subscriber = vi.fn();
    const unsubscribe = engine.subscribe(subscriber);

    await engine.start();
    expect(subscriber).toHaveBeenCalled();

    unsubscribe();
    subscriber.mockClear();

    await engine.next();
    expect(subscriber).not.toHaveBeenCalled();
  });

  it('tracks progress correctly', async () => {
    const steps = createSteps(4);
    engine = new WalkLoomEngine({ steps, headless: true });

    await engine.start();
    expect(engine.progress.current).toBe(1);
    expect(engine.progress.total).toBe(4);
    expect(engine.progress.percentage).toBe(25);

    await engine.next();
    expect(engine.progress.current).toBe(2);
    expect(engine.progress.percentage).toBe(50);

    await engine.next();
    expect(engine.progress.percentage).toBe(75);
  });

  it('skips conditional steps when user role does not match', async () => {
    const el0 = document.createElement('div');
    el0.setAttribute('data-tour', 'always');
    document.body.appendChild(el0);

    const el1 = document.createElement('div');
    el1.setAttribute('data-tour', 'admin-only');
    document.body.appendChild(el1);

    const el2 = document.createElement('div');
    el2.setAttribute('data-tour', 'everyone');
    document.body.appendChild(el2);

    engine = new WalkLoomEngine({
      steps: [
        { id: 'step-0', target: { tour: 'always' }, title: 'Always' },
        {
          id: 'step-1',
          target: { tour: 'admin-only' },
          title: 'Admin Only',
          when: { userRole: ['admin'] },
        },
        { id: 'step-2', target: { tour: 'everyone' }, title: 'Everyone' },
      ],
      context: { user: { role: 'viewer' } },
      headless: true,
    });

    await engine.start();
    expect(engine.getState().currentStep?.id).toBe('step-0');

    await engine.next();
    expect(engine.getState().currentStep?.id).toBe('step-2');
  });

  it('calls step onBeforeShow and onShow hooks', async () => {
    const onBeforeShow = vi.fn();
    const onShow = vi.fn();

    const el = document.createElement('div');
    el.setAttribute('data-tour', 'hook-test');
    document.body.appendChild(el);

    engine = new WalkLoomEngine({
      steps: [
        {
          target: { tour: 'hook-test' },
          title: 'Test',
          onBeforeShow,
          onShow,
        },
      ],
      headless: true,
    });

    await engine.start();
    expect(onBeforeShow).toHaveBeenCalledOnce();
    expect(onShow).toHaveBeenCalledOnce();
  });

  it('prevents going back when canGoBack is false', async () => {
    const el0 = document.createElement('div');
    el0.setAttribute('data-tour', 'a');
    document.body.appendChild(el0);

    const el1 = document.createElement('div');
    el1.setAttribute('data-tour', 'b');
    document.body.appendChild(el1);

    engine = new WalkLoomEngine({
      steps: [
        { target: { tour: 'a' }, title: 'Step A' },
        { target: { tour: 'b' }, title: 'Step B', canGoBack: false },
      ],
      headless: true,
    });

    await engine.start();
    await engine.next();
    expect(engine.getState().currentStepIndex).toBe(1);

    await engine.prev();
    expect(engine.getState().currentStepIndex).toBe(1);
  });

  it('prevents skipping when canSkip is false', async () => {
    const el = document.createElement('div');
    el.setAttribute('data-tour', 'no-skip');
    document.body.appendChild(el);

    engine = new WalkLoomEngine({
      steps: [{ target: { tour: 'no-skip' }, title: 'No skip', canSkip: false }],
      headless: true,
    });

    await engine.start();
    await engine.skip();
    expect(engine.getState().status).toBe('active');
  });

  it('destroys cleanly', async () => {
    const steps = createSteps(2);
    engine = new WalkLoomEngine({ steps, headless: true });

    const destroySpy = vi.fn();
    engine.on('tour:destroy', destroySpy);

    await engine.start();
    engine.destroy();

    expect(destroySpy).toHaveBeenCalledOnce();
  });

  it('ignores start if already active', async () => {
    const steps = createSteps(2);
    engine = new WalkLoomEngine({ steps, headless: true });

    await engine.start();
    const firstState = engine.getState();

    await engine.start();
    expect(engine.getState().currentStepIndex).toBe(firstState.currentStepIndex);
  });

  it('ignores next/prev when not active', async () => {
    const steps = createSteps(2);
    engine = new WalkLoomEngine({ steps, headless: true });

    await engine.next();
    expect(engine.getState().currentStepIndex).toBe(-1);

    await engine.prev();
    expect(engine.getState().currentStepIndex).toBe(-1);
  });

  it('records startedAt and completedAt timestamps', async () => {
    const steps = createSteps(1);
    engine = new WalkLoomEngine({ steps, headless: true });

    expect(engine.getState().startedAt).toBeNull();
    expect(engine.getState().completedAt).toBeNull();

    await engine.start();
    expect(engine.getState().startedAt).toBeTypeOf('number');

    await engine.next();
    expect(engine.getState().completedAt).toBeTypeOf('number');
  });

  it('emits tour:skip event with reason', async () => {
    const steps = createSteps(2);
    engine = new WalkLoomEngine({ steps, headless: true });

    const skipSpy = vi.fn();
    engine.on('tour:skip', skipSpy);

    await engine.start();
    await engine.skip('user-clicked-x');

    expect(skipSpy).toHaveBeenCalledWith(expect.objectContaining({ reason: 'user-clicked-x' }));
  });

  it('emits tour:pause and tour:resume events', async () => {
    const steps = createSteps(2);
    engine = new WalkLoomEngine({ steps, headless: true });

    const pauseSpy = vi.fn();
    const resumeSpy = vi.fn();
    engine.on('tour:pause', pauseSpy);
    engine.on('tour:resume', resumeSpy);

    await engine.start();
    engine.pause();
    expect(pauseSpy).toHaveBeenCalledOnce();

    await engine.resume();
    expect(resumeSpy).toHaveBeenCalledOnce();
  });

  it('reports an out-of-range goTo and stays on the current step', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const onError = vi.fn();
    engine = new WalkLoomEngine({ steps: createSteps(3), headless: true, onError });

    await engine.start();
    await engine.goTo(1);
    await engine.goTo(99);
    expect(engine.getState().currentStepIndex).toBe(1);
    await engine.goTo(-5);
    await engine.goTo(1.5);
    expect(engine.getState().currentStepIndex).toBe(1);
    expect(onError).toHaveBeenCalledTimes(3);
    expect(onError.mock.calls[0]![1]).toEqual({ reason: 'step-out-of-range', index: 99 });
    warn.mockRestore();
  });

  it('does not start (or report completion for) a tour with no steps', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const onError = vi.fn();
    const complete = vi.fn();
    engine = new WalkLoomEngine({ steps: [], headless: true, onError });
    engine.on('tour:complete', complete);

    await engine.start();
    expect(engine.getState().status).toBe('idle');
    expect(complete).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledWith(expect.any(Error), { reason: 'no-steps' });
    warn.mockRestore();
  });

  it('warns about duplicate step ids', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const onError = vi.fn();
    engine = new WalkLoomEngine({
      steps: [{ id: 'x', title: 'A' }, { id: 'x', title: 'B' }, { title: 'C' }],
      headless: true,
      onError,
    });
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0]![1]).toEqual({ reason: 'duplicate-step-id', stepId: 'x' });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Duplicate step id "x"'));
    warn.mockRestore();
  });
});
