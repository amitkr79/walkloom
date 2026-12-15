import { describe, it, expect, afterEach, vi } from 'vitest';
import { WalkLoomEngine } from '@walkloom/core';
import { attachMiniPlayer, createTrailer, deriveChapters, formatExpectedTime } from '../miniplayer';

const cleanups: Array<() => void> = [];

function addTarget(id: string): HTMLElement {
  const el = document.createElement('button');
  el.id = id;
  el.dataset.tour = id;
  el.textContent = id;
  document.body.appendChild(el);
  return el;
}

afterEach(() => {
  for (const fn of cleanups.splice(0)) fn();
  document.body.innerHTML = '';
  localStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('§8.2 Mini-player & PiP resume chip', () => {
  it('leaves navigation to the step tooltip: no dock Next unless showNext is set', async () => {
    ['a', 'b'].forEach(addTarget);
    const make = (showNext?: boolean) => {
      const engine = new WalkLoomEngine({
        id: `nav-${String(showNext)}`,
        headless: true,
        behavior: { scrollBehavior: 'none', targetTimeout: 50 },
        steps: [
          { id: 's1', target: 'a', title: 'One' },
          { id: 's2', target: 'b', title: 'Two' },
        ],
      });
      const player = attachMiniPlayer(engine, { showNext });
      cleanups.push(() => {
        player.destroy();
        engine.destroy();
      });
      return engine;
    };

    await make().start();
    expect(document.querySelector('[data-action="next"]')).toBeNull();
    expect(document.querySelector('[data-action="rewind"]')).not.toBeNull();
    expect(document.querySelector('[data-action="collapse"]')).not.toBeNull();
    for (const fn of cleanups.splice(0)) fn();

    const engine = make(true);
    await engine.start();
    document.querySelector<HTMLButtonElement>('[data-action="next"]')!.click();
    await vi.waitFor(() => expect(engine.getState().currentStepIndex).toBe(1));
  });

  it('groups chapters, formats expected time upfront, seeks via scrubber, and rewinds 1 step', async () => {
    ['a', 'b', 'c', 'd', 'e'].forEach(addTarget);
    const engine = new WalkLoomEngine({
      id: 'onboarding',
      headless: true,
      behavior: { scrollBehavior: 'none', targetTimeout: 50 },
      steps: [
        { id: 's1', target: 'a', title: 'Welcome', chapter: 'Setup' },
        { id: 's2', target: 'b', title: 'Workspace', chapter: 'Setup' },
        { id: 's3', target: 'c', title: 'Import', chapter: 'Data' },
        { id: 's4', target: 'd', title: 'Filters', chapter: 'Data' },
        { id: 's5', target: 'e', title: 'Share', chapter: 'Launch' },
      ],
    });
    const player = attachMiniPlayer(engine, { secondsPerStep: 24, title: 'Workspace Tour' });
    cleanups.push(() => {
      player.destroy();
      engine.destroy();
    });

    expect(deriveChapters(engine.getConfig().steps).map((c) => c.title)).toEqual([
      'Setup',
      'Data',
      'Launch',
    ]);
    expect(formatExpectedTime(engine.getConfig().steps, 24)).toBe('2 min · 5 steps');

    await engine.start();
    expect(player.getMode()).toBe('bar');
    expect(document.querySelector('.walkloom-miniplayer__meta')?.textContent).toContain(
      '2 min · 5 steps',
    );

    // Jump straight to "Launch" chapter (step 4)
    const chapterBtns = [
      ...document.querySelectorAll<HTMLButtonElement>('.walkloom-miniplayer__chapter'),
    ];
    expect(chapterBtns.map((b) => b.textContent)).toEqual(['Setup', 'Data', 'Launch']);
    chapterBtns[2]!.click();
    await vi.waitFor(() => expect(engine.getState().currentStepIndex).toBe(4));

    // Rewind 1 step
    document.querySelector<HTMLButtonElement>('[data-action="rewind"]')!.click();
    await vi.waitFor(() => expect(engine.getState().currentStepIndex).toBe(3));

    // Scrubber range seeks to step 1
    const range = document.querySelector<HTMLInputElement>('.walkloom-miniplayer__range')!;
    range.value = '1';
    range.dispatchEvent(new Event('input'));
    await vi.waitFor(() => expect(engine.getState().currentStepIndex).toBe(1));
  });

  it('collapses to a floating PiP progress-ring chip backed by persistence and resumes at the exact step', async () => {
    ['a', 'b', 'c', 'd'].forEach(addTarget);
    const engine = new WalkLoomEngine({
      id: 'billing-pip',
      headless: true,
      behavior: { scrollBehavior: 'none', targetTimeout: 50 },
      persistence: { enabled: true, storage: 'localStorage', resumeOnReturn: true },
      steps: [
        { id: 's1', target: 'a', title: 'Plan' },
        { id: 's2', target: 'b', title: 'Cards' },
        { id: 's3', target: 'c', title: 'Invoices' },
        { id: 's4', target: 'd', title: 'Alerts' },
      ],
    });
    const player = attachMiniPlayer(engine, { title: 'Billing' });
    cleanups.push(() => {
      player.destroy();
      engine.destroy();
    });

    await engine.start(2, { ignorePersistence: true });
    expect(engine.getState().currentStepIndex).toBe(2);

    // Collapse to floating chip
    await player.collapse();
    expect(engine.isActive).toBe(false);
    expect(player.getMode()).toBe('chip');

    const fg = document.querySelector<SVGCircleElement>('.walkloom-miniplayer__ring-fg')!;
    expect(Number(fg.getAttribute('stroke-dashoffset'))).toBeGreaterThan(0);
    expect(document.querySelector('[data-action="resume"]')?.textContent).toContain('Billing (3/4');

    // Persisted in localStorage across reload
    const savedRaw = localStorage.getItem('walkloom:billing-pip');
    expect(savedRaw).toBeTruthy();
    expect(JSON.parse(savedRaw!).currentStepIndex).toBe(2);

    // Simulate reload with a fresh engine + mini-player reading persistence
    player.destroy();
    engine.destroy();
    const freshEngine = new WalkLoomEngine({
      id: 'billing-pip',
      headless: true,
      behavior: { scrollBehavior: 'none', targetTimeout: 50 },
      persistence: { enabled: true, storage: 'localStorage', resumeOnReturn: true },
      steps: [
        { id: 's1', target: 'a', title: 'Plan' },
        { id: 's2', target: 'b', title: 'Cards' },
        { id: 's3', target: 'c', title: 'Invoices' },
        { id: 's4', target: 'd', title: 'Alerts' },
      ],
    });
    const freshPlayer = attachMiniPlayer(freshEngine, { title: 'Billing' });
    cleanups.push(() => {
      freshPlayer.destroy();
      freshEngine.destroy();
    });

    await vi.waitFor(() => expect(freshPlayer.getMode()).toBe('chip'));
    document.querySelector<HTMLButtonElement>('[data-action="resume"]')!.click();
    await vi.waitFor(() => expect(freshEngine.getState().currentStepIndex).toBe(2));
    expect(freshPlayer.getMode()).toBe('bar');
  });

  it('auto-plays launch trailer beats and hands off on Skip intro', async () => {
    vi.useFakeTimers();
    ['a', 'b', 'c'].forEach(addTarget);
    const intro = new WalkLoomEngine({
      id: 'intro-trailer',
      headless: true,
      behavior: { scrollBehavior: 'none', targetTimeout: 50 },
      steps: [
        { target: 'a', title: 'Scene 1', autoAdvanceDelay: 1000 },
        { target: 'b', title: 'Scene 2', autoAdvanceDelay: 1000 },
      ],
    });
    const main = new WalkLoomEngine({
      id: 'interactive-main',
      headless: true,
      behavior: { scrollBehavior: 'none', targetTimeout: 50 },
      steps: [{ target: 'c', title: 'Start exploring' }],
    });
    const handoffReasons: string[] = [];
    const trailer = createTrailer(intro, {
      handoffTo: main,
      onHandoff: (reason) => {
        handoffReasons.push(reason);
      },
    });
    cleanups.push(() => {
      trailer.destroy();
      intro.destroy();
      main.destroy();
    });

    await trailer.start();
    expect(intro.getState().currentStepIndex).toBe(0);

    await vi.advanceTimersByTimeAsync(1050);
    expect(intro.getState().currentStepIndex).toBe(1);

    // Pause holds scene cleanly
    trailer.pause();
    await vi.advanceTimersByTimeAsync(2000);
    expect(intro.getState().currentStepIndex).toBe(1);

    // Skip intro hands off immediately to interactive tour
    document.querySelector<HTMLButtonElement>('[data-action="skip-intro"]')!.click();
    await vi.waitFor(() => expect(main.isActive).toBe(true));
    expect(handoffReasons).toEqual(['skipped']);
    expect(main.getState().currentStepIndex).toBe(0);
  });
});
