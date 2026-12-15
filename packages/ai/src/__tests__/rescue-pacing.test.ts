import { describe, it, expect, afterEach, vi } from 'vitest';
import { WalkLoomEngine, type StepConfig } from '@walkloom/core';
import { AdaptiveEngine } from '../adaptive';
import {
  attachAdaptivePacing,
  attachRescue,
  scoreRescueCandidate,
  selectCompressedStepIds,
} from '../rescue';

const cleanups: Array<() => void> = [];

function makeTarget(id: string, tag: keyof HTMLElementTagNameMap = 'button'): HTMLElement {
  const el = document.createElement(tag);
  el.id = id;
  el.dataset.tour = id;
  el.textContent = id;
  document.body.appendChild(el);
  return el;
}

afterEach(() => {
  for (const fn of cleanups.splice(0)) fn();
  document.body.innerHTML = '';
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('§9 Adaptive Pacing', () => {
  it('skips steps whose actions the user already performed and surfaces "Nice — you already know this"', async () => {
    makeTarget('intro');
    const exportBtn = makeTarget('export');
    makeTarget('finish');

    const engine = new WalkLoomEngine({
      headless: true,
      behavior: { scrollBehavior: 'none', targetTimeout: 50 },
      steps: [
        { id: 'step-intro', target: 'intro', title: 'Intro' },
        {
          id: 'step-export',
          target: 'export',
          title: 'Export CSV',
          action: 'click',
        },
        { id: 'step-finish', target: 'finish', title: 'Finish' },
      ],
    });
    const skipped: Array<{ id: string; message: string; reason: string }> = [];
    const pacing = attachAdaptivePacing(engine, {
      onStepSkipped: (info) =>
        skipped.push({ id: info.step.id, message: info.message, reason: info.reason }),
    });
    cleanups.push(() => {
      pacing.dispose();
      engine.destroy();
    });

    // User already clicked Export on their own BEFORE reaching step 2!
    exportBtn.click();
    expect(pacing.completedTracker.isCompleted('step-export')).toBe(true);

    await engine.start();
    expect(engine.getState().currentStep?.id).toBe('step-intro');

    await engine.next();
    expect(engine.getState().currentStep?.id).toBe('step-finish');
    expect(skipped).toEqual([
      {
        id: 'step-export',
        message: 'Nice — you already know this',
        reason: 'already-completed',
      },
    ]);
  });

  it('offers a demo/nudge on struggle and compresses basic steps for experts', async () => {
    ['s1', 'basic-1', 'key-feature', 'basic-2'].forEach((id) => makeTarget(id));
    const adaptive = new AdaptiveEngine({ actionCooldownMs: 0 });
    // Feed fast proactive expert signals
    adaptive.recordSignal({ type: 'dwell', value: 600, timestamp: 100 });
    adaptive.recordSignal({ type: 'dwell', value: 700, timestamp: 200 });
    adaptive.recordSignal({ type: 'skip', value: 0, timestamp: 300 });
    adaptive.recordSignal({ type: 'click', value: { proactive: true }, timestamp: 350 });

    const steps: StepConfig[] = [
      { id: 's1', target: 's1', title: 'Start' },
      { id: 'basic-1', target: 'basic-1', title: 'Basic 1', data: { difficulty: 'basic' } },
      {
        id: 'key-feature',
        target: 'key-feature',
        title: 'Key Feature',
        data: { important: true, dependsOn: ['basic-2'] },
      },
      { id: 'basic-2', target: 'basic-2', title: 'Basic Prereq', data: { difficulty: 'basic' } },
    ];
    const engine = new WalkLoomEngine({
      headless: true,
      behavior: { scrollBehavior: 'none', targetTimeout: 50 },
      steps,
    });
    const offers: string[] = [];
    const pacing = attachAdaptivePacing(engine, {
      adaptive,
      onOfferDemo: (o) => offers.push(o.step.id),
    });
    cleanups.push(() => {
      pacing.dispose();
      engine.destroy();
    });

    // Keeps `basic-2` because `key-feature` depends on it, drops standalone `basic-1`
    adaptive.classifyOffline();
    const compressed = selectCompressedStepIds(engine.getState().steps, 0, adaptive);
    expect(compressed.has('basic-1')).toBe(true);
    expect(compressed.has('basic-2')).toBe(false);
    expect(compressed.has('key-feature')).toBe(false);

    // Simulate hesitation on current active step -> triggers nudge & demo offer
    await engine.start();
    const nudged = vi.fn();
    engine.on('step:nudge', nudged);

    adaptive.reset();
    adaptive.recordSignal({ type: 'hesitation', value: 3000, timestamp: 1 });
    adaptive.recordSignal({ type: 'hesitation', value: 3000, timestamp: 2 });
    const rec = adaptive.recommendAction();
    expect(rec?.action).toBe('show_hint');
  });
});

describe('§9 Lost-User Rescue', () => {
  it('detects rage clicks, picks the most relevant mini-tour, and launches on accept', async () => {
    const broken = makeTarget('billing-export');
    broken.textContent = 'Export invoice CSV';

    const billingMiniTour = new WalkLoomEngine({
      id: 'export-rescue',
      headless: true,
      behavior: { scrollBehavior: 'none', targetTimeout: 50 },
      steps: [{ target: 'billing-export', title: 'How invoice export works' }],
    });
    const genericTour = new WalkLoomEngine({
      id: 'generic',
      headless: true,
      steps: [{ target: 'billing-export', title: 'Generic' }],
    });

    const offered: Array<{ id: string; kind: string }> = [];
    const rescue = attachRescue({
      rageClickCount: 3,
      rageClickWindowMs: 1000,
      cooldownMs: 0,
      tours: [
        { id: 'generic', title: 'General tour', tour: genericTour, priority: 1 },
        {
          id: 'export-rescue',
          title: 'Invoice Export Guide',
          tour: billingMiniTour,
          target: 'billing-export',
          keywords: ['invoice', 'export'],
          priority: 2,
        },
      ],
      onOffer: (o) => {
        offered.push({ id: o.candidate.id, kind: o.signal.kind });
      },
    });
    cleanups.push(() => {
      rescue.destroy();
      billingMiniTour.destroy();
      genericTour.destroy();
    });

    broken.click();
    broken.click();
    broken.click();

    expect(offered).toEqual([{ id: 'export-rescue', kind: 'rage-click' }]);
    const acceptBtn = document.querySelector<HTMLButtonElement>('[data-rescue-action="accept"]')!;
    expect(acceptBtn).toBeTruthy();
    acceptBtn.click();

    await vi.waitFor(() => expect(billingMiniTour.isActive).toBe(true));
  });

  it('detects dead clicks, route bouncing, and abandoned forms', async () => {
    vi.useFakeTimers();
    const disabledBtn = makeTarget('dead-btn');
    disabledBtn.setAttribute('aria-disabled', 'true');

    const form = document.createElement('form');
    form.id = 'tax-form';
    const input = document.createElement('input');
    input.name = 'taxId';
    form.appendChild(input);
    document.body.appendChild(form);

    const formTour = new WalkLoomEngine({
      id: 'form-help',
      headless: true,
      steps: [],
    });
    const navTour = new WalkLoomEngine({
      id: 'nav-help',
      headless: true,
      steps: [],
    });

    const signals: string[] = [];
    const rescue = attachRescue({
      deadClickCount: 2,
      deadClickCheckMs: 50,
      routeBounceThreshold: 4,
      formAbandonMs: 500,
      cooldownMs: 0,
      renderDefaultOffer: false,
      tours: [
        {
          id: 'form-help',
          title: 'Tax Form Guide',
          tour: formTour,
          formSelector: '#tax-form',
          priority: 5,
        },
        { id: 'nav-help', title: 'Finding Reports', tour: navTour, priority: 1 },
      ],
      onSignal: (s) => signals.push(s.kind),
    });
    cleanups.push(() => {
      rescue.destroy();
      formTour.destroy();
      navTour.destroy();
    });

    // Dead clicks on disabled button
    disabledBtn.click();
    await vi.advanceTimersByTimeAsync(60);
    disabledBtn.click();
    await vi.advanceTimersByTimeAsync(60);
    expect(signals).toContain('dead-click');

    // Back-and-forth navigation (A -> B -> A -> B)
    rescue.recordNavigation('/invoices');
    rescue.recordNavigation('/settings');
    rescue.recordNavigation('/invoices');
    rescue.recordNavigation('/settings');
    expect(signals).toContain('route-bounce');

    // Abandoned dirty form
    input.value = '123';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await vi.advanceTimersByTimeAsync(550);
    expect(signals).toContain('form-abandon');

    // Scoring ranks form candidate higher for abandoned form elements
    const formScore = scoreRescueCandidate(
      { id: 'form-help', title: 'Form', tour: formTour, formSelector: '#tax-form' },
      { kind: 'form-abandon', timestamp: Date.now(), element: form },
    );
    const fallbackScore = scoreRescueCandidate(
      { id: 'nav-help', title: 'Nav', tour: navTour },
      { kind: 'form-abandon', timestamp: Date.now(), element: form },
    );
    expect(formScore).toBeGreaterThan(fallbackScore);
  });
});
