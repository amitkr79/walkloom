import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { TriggerEngine } from '../triggers/trigger';
import { watchIntent, readVisits, recordVisit } from '../triggers/intent';

/**
 * Intent triggers: start the tour because the user looks like they need it.
 */

const cleanups: Array<() => void> = [];

function watch(
  intent: Parameters<typeof watchIntent>[0],
  tourId = 'demo',
): { fired: () => number } {
  let count = 0;
  cleanups.push(watchIntent(intent, tourId, () => count++));
  return { fired: () => count };
}

function target(id = 'cta'): HTMLElement {
  const el = document.createElement('button');
  el.dataset.tour = id;
  el.getBoundingClientRect = () =>
    ({ left: 100, top: 100, right: 200, bottom: 140, width: 100, height: 40 }) as DOMRect;
  document.body.appendChild(el);
  return el;
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  for (const c of cleanups.splice(0)) c();
  document.body.innerHTML = '';
  localStorage.clear();
  vi.useRealTimers();
});

describe('exit intent', () => {
  it('fires when the pointer leaves the top of the document', () => {
    const w = watch({ signal: 'exit-intent' });
    document.dispatchEvent(
      new MouseEvent('mouseout', { clientY: -5, relatedTarget: null, bubbles: true }),
    );
    expect(w.fired()).toBe(1);
  });

  it('ignores movement between elements inside the page', () => {
    const w = watch({ signal: 'exit-intent' });
    const other = document.createElement('div');
    document.body.appendChild(other);
    document.dispatchEvent(
      new MouseEvent('mouseout', { clientY: -5, relatedTarget: other, bubbles: true }),
    );
    // Leaving downwards is the scrollbar or the taskbar, not the tab bar.
    document.dispatchEvent(
      new MouseEvent('mouseout', { clientY: 500, relatedTarget: null, bubbles: true }),
    );
    expect(w.fired()).toBe(0);
  });

  it('fires only once', () => {
    const w = watch({ signal: 'exit-intent' });
    for (let i = 0; i < 3; i++) {
      document.dispatchEvent(
        new MouseEvent('mouseout', { clientY: -1, relatedTarget: null, bubbles: true }),
      );
    }
    expect(w.fired()).toBe(1);
  });
});

describe('rage click', () => {
  it('fires after repeated clicks on the same element', () => {
    const el = target();
    const w = watch({ signal: 'rage-click' });
    el.click();
    el.click();
    expect(w.fired()).toBe(0);
    el.click();
    expect(w.fired()).toBe(1);
  });

  it('does not count clicks spread across different elements', () => {
    const a = target('a');
    const b = target('b');
    const w = watch({ signal: 'rage-click' });
    a.click();
    b.click();
    a.click();
    expect(w.fired()).toBe(0);
  });

  it('forgets clicks older than the window', () => {
    vi.useFakeTimers();
    const el = target();
    const w = watch({ signal: 'rage-click', window: 500 });
    el.click();
    el.click();
    vi.advanceTimersByTime(600);
    el.click();
    expect(w.fired()).toBe(0);
  });

  it('respects a custom count', () => {
    const el = target();
    const w = watch({ signal: 'rage-click', count: 2 });
    el.click();
    el.click();
    expect(w.fired()).toBe(1);
  });

  it('can be scoped to one target', () => {
    target('cta');
    const other = target('other');
    const w = watch({ signal: 'rage-click', target: 'cta' });
    other.click();
    other.click();
    other.click();
    expect(w.fired()).toBe(0);
  });
});

describe('hesitation', () => {
  it('fires after the pointer lingers near the target', () => {
    vi.useFakeTimers();
    target();
    const w = watch({ signal: 'hesitation', target: 'cta', duration: 1000 });

    document.dispatchEvent(new PointerEvent('pointermove', { clientX: 150, clientY: 120 }));
    vi.advanceTimersByTime(1100);
    expect(w.fired()).toBe(1);
  });

  it('cancels when the pointer moves away', () => {
    vi.useFakeTimers();
    target();
    const w = watch({ signal: 'hesitation', target: 'cta', duration: 1000, radius: 10 });

    document.dispatchEvent(new PointerEvent('pointermove', { clientX: 150, clientY: 120 }));
    vi.advanceTimersByTime(500);
    document.dispatchEvent(new PointerEvent('pointermove', { clientX: 900, clientY: 900 }));
    vi.advanceTimersByTime(1000);
    expect(w.fired()).toBe(0);
  });

  it('cancels when the user actually acts', () => {
    vi.useFakeTimers();
    const el = target();
    const w = watch({ signal: 'hesitation', target: 'cta', duration: 1000 });

    document.dispatchEvent(new PointerEvent('pointermove', { clientX: 150, clientY: 120 }));
    vi.advanceTimersByTime(400);
    el.click();
    vi.advanceTimersByTime(1000);
    // They were not hesitating; they were reading.
    expect(w.fired()).toBe(0);
  });
});

describe('dwell', () => {
  it('counts only active time, not a backgrounded tab', () => {
    vi.useFakeTimers();
    const w = watch({ signal: 'dwell', duration: 3000, idleAfter: 60_000 });

    vi.advanceTimersByTime(2000);
    expect(w.fired()).toBe(0);

    // Tab hidden: the clock stops.
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(10_000);
    expect(w.fired()).toBe(0);

    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(3100);
    expect(w.fired()).toBe(1);
  });

  it('stops counting once the user goes idle', () => {
    vi.useFakeTimers();
    const w = watch({ signal: 'dwell', duration: 8000, idleAfter: 2000 });
    // No input at all: only the first `idleAfter` counts as attention.
    vi.advanceTimersByTime(20_000);
    expect(w.fired()).toBe(0);
  });
});

describe('scroll depth', () => {
  it('fires once the page is read far enough', () => {
    const doc = document.documentElement;
    Object.defineProperty(doc, 'scrollHeight', { value: 2000, configurable: true });
    Object.defineProperty(doc, 'clientHeight', { value: 500, configurable: true });
    Object.defineProperty(window, 'scrollY', { value: 0, writable: true, configurable: true });

    const w = watch({ signal: 'scroll-depth', depth: 0.6 });
    expect(w.fired()).toBe(0);

    (window as unknown as { scrollY: number }).scrollY = 900;
    window.dispatchEvent(new Event('scroll'));
    expect(w.fired()).toBe(1);
  });

  it('treats a page that cannot scroll as fully read', () => {
    const doc = document.documentElement;
    Object.defineProperty(doc, 'scrollHeight', { value: 400, configurable: true });
    Object.defineProperty(doc, 'clientHeight', { value: 400, configurable: true });
    const w = watch({ signal: 'scroll-depth' });
    expect(w.fired()).toBe(1);
  });
});

describe('repeat visit', () => {
  it('counts visits in storage', () => {
    expect(readVisits('demo')).toBe(0);
    expect(recordVisit('demo')).toBe(1);
    expect(recordVisit('demo')).toBe(2);
    expect(readVisits('demo')).toBe(2);
  });

  it('fires only from the configured visit onwards', async () => {
    recordVisit('demo');
    const first = watch({ signal: 'repeat-visit', visit: 2 }, 'demo');
    await Promise.resolve();
    expect(first.fired()).toBe(0);

    recordVisit('demo');
    const second = watch({ signal: 'repeat-visit', visit: 2 }, 'demo');
    await Promise.resolve();
    expect(second.fired()).toBe(1);
  });
});

describe('TriggerEngine intent wiring', () => {
  it('fires a tour on an intent signal', () => {
    const el = target();
    let fired = 0;
    const trigger = new TriggerEngine(
      'rage-tour',
      { type: 'intent', intent: { signal: 'rage-click', count: 2 } },
      { onFire: () => void fired++ },
    );
    trigger.setup();
    try {
      el.click();
      el.click();
      expect(fired).toBe(1);
    } finally {
      trigger.teardown();
    }
  });

  it('infers the intent type from the config', () => {
    let fired = 0;
    const trigger = new TriggerEngine(
      'exit-tour',
      { intent: 'exit-intent' },
      { onFire: () => void fired++ },
    );
    trigger.setup();
    try {
      document.dispatchEvent(
        new MouseEvent('mouseout', { clientY: -1, relatedTarget: null, bubbles: true }),
      );
      expect(fired).toBe(1);
    } finally {
      trigger.teardown();
    }
  });

  it('stops listening after teardown', () => {
    const el = target();
    let fired = 0;
    const trigger = new TriggerEngine(
      'rage-tour',
      { intent: { signal: 'rage-click', count: 2 } },
      { onFire: () => void fired++ },
    );
    trigger.setup();
    trigger.teardown();
    el.click();
    el.click();
    expect(fired).toBe(0);
  });
});
