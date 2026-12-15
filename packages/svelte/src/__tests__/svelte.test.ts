import { describe, it, expect, afterEach, vi } from 'vitest';
import {
  createTourStore,
  createTourState,
  currentStep,
  isActive,
  tourTarget,
  browser,
  defineStep,
} from '../index';

afterEach(() => {
  document.body.innerHTML = '';
  document.head.innerHTML = '';
});

const behavior = { scrollBehavior: 'none' as const, targetTimeout: 200 };

describe('@walkloom/svelte', () => {
  it('follows the store contract and renders the default UI', async () => {
    document.body.innerHTML = '<button data-tour="a">A</button>';
    const tour = createTourStore({ steps: [{ target: 'a', title: 'Hi' }], behavior });
    const seen: string[] = [];
    const stop = tour.subscribe((s) => seen.push(s.status));
    expect(seen).toEqual(['idle']); // called synchronously on subscribe

    await tour.start();
    expect(seen.at(-1)).toBe('active');
    expect(document.querySelector('.walkloom-tooltip__title')?.textContent).toBe('Hi');

    stop();
    tour.destroy();
  });

  it('derived stores only emit on change', async () => {
    document.body.innerHTML = '<button data-tour="a">A</button><button data-tour="b">B</button>';
    const tour = createTourStore(
      { steps: [{ target: 'a' }, { target: 'b' }], behavior },
      { ui: false },
    );
    const active: boolean[] = [];
    const steps: Array<string | undefined> = [];
    isActive(tour).subscribe((v) => active.push(v));
    currentStep(tour).subscribe((s) => steps.push(s?.id));

    await tour.start();
    await tour.next();
    expect(active).toEqual([false, true]);
    expect(steps).toEqual([undefined, 'step-0', 'step-1']);
    tour.destroy();
  });

  it('tourTarget action sets and clears data-tour', () => {
    const node = document.createElement('div');
    const action = tourTarget(node, 'x');
    expect(node.dataset.tour).toBe('x');
    action.update('y');
    expect(node.dataset.tour).toBe('y');
    action.destroy();
    expect(node.dataset.tour).toBeUndefined();
  });

  it('createTourState provides a getter-based state object (runes compat)', async () => {
    document.body.innerHTML = '<button data-tour="r">R</button>';
    const { state, store } = createTourState(
      { steps: [{ target: 'r', title: 'Runes' }], behavior },
      { ui: false },
    );
    expect(state.status).toBe('idle');
    expect(state.isActive).toBe(false);
    expect(state.isIdle).toBe(true);

    await store.start();
    expect(state.status).toBe('active');
    expect(state.isActive).toBe(true);
    expect(state.currentStepIndex).toBe(0);
    expect(state.currentStep?.config.title).toBe('Runes');
    store.destroy();
  });

  it('browser flag is true in jsdom', () => {
    expect(browser).toBe(true);
  });

  it('defineStep is a typed identity helper', () => {
    const step = defineStep({ target: 'x', title: 'Hello' });
    expect(step).toEqual({ target: 'x', title: 'Hello' });
  });

  describe('trigger', () => {
    afterEach(() => localStorage.clear());
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

    it('first-visit starts once, then stays closed after it was dismissed', async () => {
      document.body.innerHTML = '<button data-tour="a">A</button>';
      const config = { id: 'sv-visit', steps: [{ target: 'a', title: 'Hi' }], behavior };
      const first = createTourStore(config, { ui: false, trigger: 'first-visit' });
      await vi.waitFor(() => expect(first.getEngine().getState().status).toBe('active'));
      await first.skip();
      first.destroy();

      const second = createTourStore(config, { ui: false, trigger: 'first-visit' });
      await wait(30);
      expect(second.getEngine().getState().status).toBe('idle');
      second.destroy();
    });

    it('page-load starts after the delay, and never if destroyed first', async () => {
      document.body.innerHTML = '<button data-tour="a">A</button>';
      const config = { id: 'sv-load', steps: [{ target: 'a', title: 'Hi' }], behavior };
      const gone = createTourStore(config, { ui: false, trigger: 'page-load', autoStartDelay: 40 });
      const start = vi.spyOn(gone.getEngine(), 'start');
      gone.destroy();
      await wait(60);
      expect(start).not.toHaveBeenCalled();

      const kept = createTourStore(config, { ui: false, trigger: 'page-load', autoStartDelay: 20 });
      expect(kept.getEngine().getState().status).toBe('idle');
      await vi.waitFor(() => expect(kept.getEngine().getState().status).toBe('active'));
      kept.destroy();
    });
  });
});
