import { describe, it, expect, afterEach, vi } from 'vitest';
import { createHeadlessTour } from '../headless';
import { WalkLoomEngine } from '../engine';

const engines: WalkLoomEngine[] = [];

afterEach(() => {
  for (const e of engines.splice(0)) e.destroy();
  document.body.innerHTML = '';
});

function addTarget(id = 'btn') {
  const el = document.createElement('button');
  el.dataset.tour = id;
  document.body.appendChild(el);
  return el;
}

describe('@walkloom/core/headless', () => {
  it('creates a headless engine that drives steps without injecting an overlay', async () => {
    addTarget('first');
    addTarget('second');
    const tour = createHeadlessTour({
      id: 'headless-demo',
      steps: [
        { target: 'first', title: 'Step 1' },
        { target: 'second', title: 'Step 2' },
      ],
    });
    engines.push(tour);

    const shown: string[] = [];
    tour.on('step:show', ({ step }) => shown.push(step.config.title ?? ''));

    await tour.start();
    expect(shown).toEqual(['Step 1']);
    expect(document.querySelector('.walkloom-overlay')).toBeNull();

    await tour.next();
    expect(shown).toEqual(['Step 1', 'Step 2']);
    await tour.next();
    expect(tour.getState().status).toBe('completed');
  });
});

describe('async transition pending / settled ("Wait for a Save")', () => {
  it('emits transition-pending & transition-settled around async onBeforeStepChange', async () => {
    addTarget('a');
    addTarget('b');

    let resolveSave!: (ok: boolean) => void;
    const onBeforeStepChange = vi.fn(
      () =>
        new Promise<boolean>((r) => {
          resolveSave = r;
        }),
    );

    const tour = new WalkLoomEngine({
      id: 'save-tour',
      behavior: { scrollBehavior: 'none' },
      onBeforeStepChange,
      steps: [
        { id: 'step-a', target: 'a', title: 'Form' },
        { id: 'step-b', target: 'b', title: 'Saved' },
      ],
    });
    engines.push(tour);

    const events: string[] = [];
    tour.on('step:transition-pending', ({ from, to }) =>
      events.push(`pending:${from.id}->${to.id}`),
    );
    tour.on('step:transition-settled', ({ allowed }) => events.push(`settled:${allowed}`));

    await tour.start();
    const p1 = tour.next();
    expect(onBeforeStepChange).toHaveBeenCalledTimes(1);
    expect(events).toEqual(['pending:step-a->step-b']);

    resolveSave(true);
    await p1;
    expect(events).toEqual(['pending:step-a->step-b', 'settled:true']);
    expect(tour.currentStep?.id).toBe('step-b');
  });

  it('always settles even when onBeforeStepChange rejects so navigation does not wedge', async () => {
    addTarget('a');
    addTarget('b');

    let shouldFail = true;
    const tour = new WalkLoomEngine({
      id: 'recover-tour',
      behavior: { scrollBehavior: 'none' },
      onBeforeStepChange: async () => {
        if (shouldFail) throw new Error('Network error');
        return true;
      },
      steps: [
        { id: 'step-a', target: 'a', title: 'Form' },
        { id: 'step-b', target: 'b', title: 'Saved' },
      ],
    });
    engines.push(tour);

    let settledAllowed: boolean | null = null;
    tour.on('step:transition-settled', ({ allowed }) => {
      settledAllowed = allowed;
    });

    await tour.start();
    await expect(tour.next()).rejects.toThrow('Network error');
    expect(settledAllowed).toBe(false);

    shouldFail = false;
    await tour.next();
    expect(tour.currentStep?.id).toBe('step-b');
  });
});
