import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { WalkLoomEngine } from '../engine/engine';
import type { PlatformAdapter, StepConfig } from '../types';

vi.mock('../targeting/resolver', () => ({
  resolveTarget: vi.fn(),
  waitForTarget: vi.fn(() => Promise.reject(new Error('web resolver should not be called'))),
  WalkLoomTargetError: class extends Error {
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
  getScrollParent: vi.fn(() => null),
}));

function cleanup() {
  document.querySelectorAll('[data-walkloom-overlay]').forEach((el) => el.remove());
  document.querySelectorAll('[data-walkloom-live]').forEach((el) => el.remove());
}

describe('PlatformAdapter', () => {
  let engine: WalkLoomEngine;

  beforeEach(cleanup);
  afterEach(() => {
    engine?.destroy();
    cleanup();
  });

  it('delegates target resolution to the platform adapter', async () => {
    const fakeElement = document.createElement('div');
    const resolveTarget = vi.fn(() => fakeElement);
    const platform: PlatformAdapter = { resolveTarget };

    const steps: StepConfig[] = [
      { id: 'a', target: 'my-target', title: 'First', content: 'Hello' },
    ];

    engine = new WalkLoomEngine({ steps, headless: true, platform });
    await engine.start();

    expect(resolveTarget).toHaveBeenCalledWith('my-target');
    expect(engine.getState().status).toBe('active');
    expect(engine.getState().currentStep?.element).toBe(fakeElement);
  });

  it('delegates scrolling to the platform adapter', async () => {
    const fakeElement = document.createElement('div');
    const scrollTo = vi.fn();
    const platform: PlatformAdapter = {
      resolveTarget: () => fakeElement,
      scrollTo,
    };

    const steps: StepConfig[] = [{ id: 'a', target: 'btn', title: 'First', content: 'Hello' }];

    engine = new WalkLoomEngine({ steps, headless: true, platform });
    await engine.start();

    expect(scrollTo).toHaveBeenCalledWith(fakeElement, {
      behavior: 'smooth',
      padding: 80,
    });
  });

  it('skips step when platform adapter resolveTarget returns null', async () => {
    const resolveTarget = vi.fn(() => null);
    const platform: PlatformAdapter = { resolveTarget };

    const steps: StepConfig[] = [{ id: 'a', target: 'missing', title: 'First', content: 'Hello' }];

    const onError = vi.fn();
    engine = new WalkLoomEngine({
      steps,
      headless: true,
      platform,
      onError,
      behavior: { targetTimeout: 0 },
    });
    await engine.start();

    expect(onError).toHaveBeenCalled();
    expect(engine.getState().status).toBe('errored');
  });

  it('works with anchorless steps without calling resolveTarget', async () => {
    const resolveTarget = vi.fn(() => null);
    const platform: PlatformAdapter = { resolveTarget };

    const steps: StepConfig[] = [{ id: 'a', type: 'modal', title: 'Welcome', content: 'Hi' }];

    engine = new WalkLoomEngine({ steps, headless: true, platform });
    await engine.start();

    expect(resolveTarget).not.toHaveBeenCalled();
    expect(engine.getState().status).toBe('active');
    expect(engine.getState().currentStep?.id).toBe('a');
  });

  it('navigates through multiple steps with platform adapter', async () => {
    const elements = new Map<string, HTMLElement>();
    elements.set('btn-1', document.createElement('button'));
    elements.set('btn-2', document.createElement('button'));

    const platform: PlatformAdapter = {
      resolveTarget: (target) => {
        const config = typeof target === 'string' ? { tour: target } : target;
        return elements.get(config.tour ?? '') ?? null;
      },
      scrollTo: vi.fn(),
    };

    const steps: StepConfig[] = [
      { id: 'a', target: 'btn-1', title: 'First', content: 'Step 1' },
      { id: 'b', target: 'btn-2', title: 'Second', content: 'Step 2' },
    ];

    engine = new WalkLoomEngine({ steps, headless: true, platform });
    await engine.start();
    expect(engine.getState().currentStep?.id).toBe('a');
    expect(engine.getState().currentStep?.element).toBe(elements.get('btn-1'));

    await engine.next();
    expect(engine.getState().currentStep?.id).toBe('b');
    expect(engine.getState().currentStep?.element).toBe(elements.get('btn-2'));
  });

  it('uses opaque (non-DOM) element refs from the adapter', async () => {
    const opaqueRef = { nativeTag: 42, __type: 'RNView' } as unknown as HTMLElement;
    const scrollTo = vi.fn();
    const platform: PlatformAdapter = {
      resolveTarget: () => opaqueRef,
      scrollTo,
    };

    const steps: StepConfig[] = [
      { id: 'a', target: 'my-view', title: 'Native step', content: 'Hey' },
    ];

    engine = new WalkLoomEngine({ steps, headless: true, platform });
    await engine.start();

    expect(engine.getState().currentStep?.element).toBe(opaqueRef);
    expect(scrollTo).toHaveBeenCalledWith(opaqueRef, expect.any(Object));
  });

  it('falls through to web resolver when adapter omits resolveTarget', async () => {
    const scrollTo = vi.fn();
    const platform: PlatformAdapter = { scrollTo };

    const el = document.createElement('div');
    el.setAttribute('data-tour', 'step-0');
    document.body.appendChild(el);

    const { waitForTarget } = await import('../targeting/resolver');
    (waitForTarget as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      element: el,
      method: 'tour',
    });

    const steps: StepConfig[] = [{ id: 'a', target: 'step-0', title: 'First', content: 'Hello' }];

    engine = new WalkLoomEngine({ steps, headless: true, platform });
    await engine.start();

    expect(waitForTarget).toHaveBeenCalled();
    expect(scrollTo).toHaveBeenCalledWith(el, expect.any(Object));

    el.remove();
  });

  it('retries resolveTarget until a late-mounting view appears', async () => {
    let view: object | null = null;
    const platform: PlatformAdapter = { resolveTarget: () => view };
    engine = new WalkLoomEngine({
      steps: [{ id: 'a', target: 'late', title: 'Late' }],
      headless: true,
      platform,
      behavior: { targetTimeout: 1000, targetRetryInterval: 10 },
    });
    const started = engine.start();
    setTimeout(() => (view = { mounted: true }), 50);
    await started;
    expect(engine.getState().status).toBe('active');
    expect(engine.getState().currentStep?.element).toEqual({ mounted: true });
  });
});
