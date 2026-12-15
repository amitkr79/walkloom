import { describe, it, expect, vi } from 'vitest';
import type { WalkLoomConfig } from '@walkloom/core';
import { checkTours, formatCheckReport, type CheckBrowser, type CheckPage } from '../check';

/**
 * The checker's orchestration is tested with a fake browser: no Playwright,
 * no downloads, and the probe's own behaviour is exercised in a real browser
 * by the playground's E2E suite.
 */

interface FakeMatch {
  matches: number;
  visible: number;
}

/** A page whose probe answers from a lookup keyed by the target's text. */
function fakeBrowser(
  answers: Record<string, FakeMatch>,
  options: { visited?: string[]; failOn?: string } = {},
): CheckBrowser {
  const visited = options.visited ?? [];
  const page: CheckPage = {
    async goto(url) {
      if (options.failOn && url.includes(options.failOn)) throw new Error('net::ERR_FAILED');
      visited.push(url);
      return undefined;
    },
    async evaluate<R, A>(_fn: (arg: A) => R, arg: A): Promise<R> {
      const input = arg as unknown as { target: string | Record<string, unknown> };
      const key =
        typeof input.target === 'string'
          ? input.target
          : String(input.target.tour ?? input.target.selector ?? input.target.testId ?? '');
      return (answers[key] ?? { matches: 0, visible: 0 }) as unknown as R;
    },
    async close() {},
  };
  return {
    async newPage() {
      return page;
    },
    async close() {},
  };
}

const tour = (steps: WalkLoomConfig['steps'], extra: Partial<WalkLoomConfig> = {}) =>
  ({ id: 'onboarding', steps, ...extra }) as WalkLoomConfig;

describe('checkTours', () => {
  it('passes when every target resolves', async () => {
    const report = await checkTours({
      url: 'http://localhost:3000',
      tours: [tour([{ target: 'save' }, { target: 'export' }])],
      launch: async () =>
        fakeBrowser({ save: { matches: 1, visible: 1 }, export: { matches: 1, visible: 1 } }),
    });

    expect(report.ok).toBe(true);
    expect(report.checked).toBe(2);
    expect(report.failures).toBe(0);
    expect(report.tours[0]!.steps.every((s) => s.status === 'ok')).toBe(true);
  });

  it('fails the run when a target has gone missing', async () => {
    const report = await checkTours({
      url: 'http://localhost:3000',
      tours: [tour([{ target: 'save' }, { target: 'renamed-away' }])],
      launch: async () => fakeBrowser({ save: { matches: 1, visible: 1 } }),
    });

    expect(report.ok).toBe(false);
    expect(report.failures).toBe(1);
    const failed = report.tours[0]!.steps[1]!;
    expect(failed.status).toBe('missing');
    expect(failed.message).toContain('renamed-away');
    // This is the whole point: a redesign that drops data-tour fails CI.
    expect(failed.stepIndex).toBe(1);
  });

  it('reports an element that exists but is invisible', async () => {
    const report = await checkTours({
      url: 'http://localhost:3000',
      tours: [tour([{ target: 'hidden-tab' }])],
      launch: async () => fakeBrowser({ 'hidden-tab': { matches: 1, visible: 0 } }),
    });

    expect(report.tours[0]!.steps[0]!.status).toBe('hidden');
    expect(report.ok).toBe(false);
  });

  it('reports an ambiguous target, which the engine would silently resolve', async () => {
    const report = await checkTours({
      url: 'http://localhost:3000',
      tours: [tour([{ target: { selector: '.btn' } }])],
      launch: async () => fakeBrowser({ '.btn': { matches: 4, visible: 4 } }),
    });

    const step = report.tours[0]!.steps[0]!;
    expect(step.status).toBe('ambiguous');
    expect(step.matches).toBe(4);
    expect(step.message).toContain('4 elements');
  });

  it('accepts an ambiguous target when strict is off', async () => {
    const report = await checkTours({
      url: 'http://localhost:3000',
      tours: [tour([{ target: { selector: '.btn' } }])],
      strict: false,
      launch: async () => fakeBrowser({ '.btn': { matches: 4, visible: 4 } }),
    });
    expect(report.ok).toBe(true);
    expect(report.tours[0]!.steps[0]!.status).toBe('ok');
  });

  it('skips steps that legitimately have no target', async () => {
    const report = await checkTours({
      url: 'http://localhost:3000',
      tours: [tour([{ type: 'modal', title: 'Welcome' }, { type: 'banner' }])],
      launch: async () => fakeBrowser({}),
    });

    expect(report.ok).toBe(true);
    expect(report.tours[0]!.steps.map((s) => s.status)).toEqual(['skipped', 'skipped']);
  });

  it('flags a tooltip step with no target at all', async () => {
    const report = await checkTours({
      url: 'http://localhost:3000',
      tours: [tour([{ title: 'Nowhere' }])],
      launch: async () => fakeBrowser({}),
    });

    expect(report.ok).toBe(false);
    expect(report.tours[0]!.steps[0]!.message).toContain('must have a target');
  });

  it('skips runtime-only anchors it cannot check from a cold load', async () => {
    const report = await checkTours({
      url: 'http://localhost:3000',
      tours: [
        tour([
          { target: { virtual: { getBoundingClientRect: () => new DOMRect() } } },
          { target: { element: () => null } },
        ]),
      ],
      launch: async () => fakeBrowser({}),
    });
    expect(report.ok).toBe(true);
    expect(report.tours[0]!.steps.map((s) => s.status)).toEqual(['skipped', 'skipped']);
  });

  it("visits the tour's own route when the trigger names a literal path", async () => {
    const visited: string[] = [];
    await checkTours({
      url: 'http://localhost:3000',
      tours: [tour([{ target: 'save' }], { triggers: { route: '/settings' } })],
      launch: async () => fakeBrowser({ save: { matches: 1, visible: 1 } }, { visited }),
    });
    expect(visited[0]).toBe('http://localhost:3000/settings');
  });

  it('ignores route patterns it cannot visit', async () => {
    const visited: string[] = [];
    await checkTours({
      url: 'http://localhost:3000',
      tours: [tour([{ target: 'save' }], { triggers: { route: '/projects/:id' } })],
      launch: async () => fakeBrowser({ save: { matches: 1, visible: 1 } }, { visited }),
    });
    // Falls back to the base URL, untouched.
    expect(visited[0]).toBe('http://localhost:3000');
  });

  it('loads each distinct route only once', async () => {
    const visited: string[] = [];
    await checkTours({
      url: 'http://localhost:3000',
      tours: [tour([{ target: 'a' }, { target: 'b' }, { target: 'c' }])],
      launch: async () =>
        fakeBrowser(
          {
            a: { matches: 1, visible: 1 },
            b: { matches: 1, visible: 1 },
            c: { matches: 1, visible: 1 },
          },
          { visited },
        ),
    });
    expect(visited).toHaveLength(1);
  });

  it('records a page that will not load without aborting the run', async () => {
    const report = await checkTours({
      url: 'http://localhost:3000',
      tours: [tour([{ target: 'save' }], { triggers: { route: '/broken' } })],
      launch: async () => fakeBrowser({}, { failOn: '/broken' }),
    });

    expect(report.ok).toBe(false);
    expect(report.tours[0]!.error).toContain('ERR_FAILED');
  });

  it('checks several tours in one run', async () => {
    const report = await checkTours({
      url: 'http://localhost:3000',
      tours: [
        tour([{ target: 'a' }], { id: 'first' }),
        tour([{ target: 'missing' }], { id: 'second' }),
      ],
      launch: async () => fakeBrowser({ a: { matches: 1, visible: 1 } }),
    });

    expect(report.tours.map((t) => t.tourId)).toEqual(['first', 'second']);
    expect(report.checked).toBe(2);
    expect(report.failures).toBe(1);
  });

  it('closes the browser even when a tour throws', async () => {
    const close = vi.fn(async () => {});
    await checkTours({
      url: 'http://localhost:3000',
      tours: [tour([{ target: 'save' }], { triggers: { route: '/broken' } })],
      launch: async () => ({ ...fakeBrowser({}, { failOn: '/broken' }), close }),
    });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('explains how to install Playwright when it is missing', async () => {
    await expect(checkTours({ url: 'http://localhost:3000', tours: [tour([])] })).rejects.toThrow(
      /Playwright/,
    );
  });
});

describe('formatCheckReport', () => {
  it('summarises a healthy run', async () => {
    const report = await checkTours({
      url: 'http://localhost:3000',
      tours: [tour([{ target: 'save' }])],
      launch: async () => fakeBrowser({ save: { matches: 1, visible: 1 } }),
    });
    const text = formatCheckReport(report);
    expect(text).toContain('onboarding');
    expect(text).toContain('All 1 step targets resolved.');
  });

  it('names every broken step', async () => {
    const report = await checkTours({
      url: 'http://localhost:3000',
      tours: [tour([{ target: 'gone' }, { target: 'ok' }])],
      launch: async () => fakeBrowser({ ok: { matches: 1, visible: 1 } }),
    });
    const text = formatCheckReport(report);
    expect(text).toContain('no element matches "gone"');
    expect(text).toContain('1 of 2 step targets need attention.');
  });
});
