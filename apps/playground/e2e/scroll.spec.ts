import { test, expect, type Page } from '@playwright/test';
import type { FixtureWindow } from './fixture-types';

async function open(page: Page) {
  await page.goto('/scroll.html');
  await expect(page.locator('body[data-ready="true"]')).toHaveCount(1);
}

/**
 * Whether the target is fully visible: inside the viewport, inside every
 * scrollable ancestor's box, and not covered by the sticky header.
 */
function visibility(page: Page, tour: string) {
  return page.evaluate((name) => {
    const el = document.querySelector<HTMLElement>(`[data-tour="${name}"]`)!;
    const r = el.getBoundingClientRect();
    const inside = (c: { top: number; left: number; bottom: number; right: number }) =>
      r.top >= c.top - 1 &&
      r.left >= c.left - 1 &&
      r.bottom <= c.bottom + 1 &&
      r.right <= c.right + 1;
    let clipped = !inside({ top: 0, left: 0, bottom: innerHeight, right: innerWidth });
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const s = getComputedStyle(p);
      if (
        /auto|scroll/.test(s.overflow + s.overflowX + s.overflowY) &&
        !inside(p.getBoundingClientRect())
      ) {
        clipped = true;
      }
    }
    const header = document.querySelector('header')!.getBoundingClientRect();
    return { clipped, underHeader: r.top < header.bottom };
  }, tour);
}

async function runStep(page: Page, target: string) {
  await page.evaluate(async (name) => {
    const { TF } = window as unknown as FixtureWindow;
    const engine = new TF.WalkLoomEngine({
      headless: true,
      behavior: { scrollBehavior: 'smooth', targetTimeout: 1500 },
      steps: [{ target: name }],
    });
    await engine.start();
  }, target);
}

test('scrolls a target two scroll containers deep fully into view', async ({ page }) => {
  await open(page);
  expect((await visibility(page, 'nested')).clipped).toBe(true);
  await runStep(page, 'nested');
  expect(await visibility(page, 'nested')).toEqual({ clipped: false, underHeader: false });
});

test('scrolls a horizontally overflowing target into view', async ({ page }) => {
  await open(page);
  expect((await visibility(page, 'far-right')).clipped).toBe(true);
  await runStep(page, 'far-right');
  expect((await visibility(page, 'far-right')).clipped).toBe(false);
});

test('clears a sticky header even when scrolling to the top edge', async ({ page }) => {
  await open(page);
  await page.evaluate(async () => {
    const { TF } = window as unknown as FixtureWindow;
    const el = document.querySelector<HTMLElement>('[data-tour="under-header"]')!;
    // block: 'start' would naively park the target right under the 120px header.
    await TF.scrollToElement(el, { behavior: 'instant', block: 'start', padding: 8 });
  });
  expect(await visibility(page, 'under-header')).toEqual({ clipped: false, underHeader: false });
});

test('honors prefers-reduced-motion by jumping instead of animating', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page);
  const elapsed = await page.evaluate(async () => {
    const { TF } = window as unknown as FixtureWindow;
    const el = document.querySelector<HTMLElement>('[data-tour="nested"]')!;
    const start = performance.now();
    await TF.scrollToElement(el, { behavior: 'smooth' });
    return performance.now() - start;
  });
  expect(elapsed).toBeLessThan(100); // a smooth scroll takes ~300-800 ms
  expect((await visibility(page, 'nested')).clipped).toBe(false);
});

test('treats a target inside a collapsed section as missing, not visible', async ({ page }) => {
  await open(page);
  const outcome = await page.evaluate(async () => {
    const { TF } = window as unknown as FixtureWindow;
    const errors: string[] = [];
    const engine = new TF.WalkLoomEngine({
      headless: true,
      behavior: { targetTimeout: 300 },
      steps: [{ target: 'collapsed' }],
      onError: (e) => errors.push(e.message),
    });
    await engine.start();
    return { status: engine.getState().status, errors: errors.length };
  });
  // Skipped with an error instead of pointing at an invisible element. With no
  // step shown at all, the tour then ends as errored (a second, 'no-step-shown' report).
  expect(outcome).toEqual({ status: 'errored', errors: 2 });
});

test('hides the tooltip while its target is scrolled out of its panel', async ({ page }) => {
  await open(page);
  await page.evaluate(async () => {
    const { TF } = window as unknown as FixtureWindow;
    const engine = new TF.WalkLoomEngine({
      behavior: { scrollBehavior: 'instant' },
      steps: [{ target: 'nested', title: 'Nested', placement: 'right' }],
    });
    await new TF.WalkLoomUI(engine).init();
    await engine.start();
  });
  const tooltip = page.locator('.walkloom-tooltip');
  await expect(tooltip).toBeVisible();

  await page.evaluate(() => document.getElementById('inner')!.scrollBy(0, 400));
  await expect(tooltip).toBeHidden();

  await page.evaluate(() => document.getElementById('inner')!.scrollBy(0, -400));
  await expect(tooltip).toBeVisible();
});

test('keeps the tooltip inside a custom positioning boundary', async ({ page }) => {
  await open(page);
  const box = await page.evaluate(async () => {
    const { TF } = window as unknown as FixtureWindow;
    const wide = document.getElementById('wide')!;
    const engine = new TF.WalkLoomEngine({
      behavior: { scrollBehavior: 'instant' },
      steps: [
        {
          target: 'far-right',
          title: 'Bounded',
          placement: 'bottom',
          position: { boundary: wide },
        },
      ],
    });
    await new TF.WalkLoomUI(engine).init();
    await engine.start();
    await new Promise((r) => setTimeout(r, 300)); // let positioning settle
    const tip = document.querySelector('.walkloom-tooltip')!.getBoundingClientRect();
    const bound = wide.getBoundingClientRect();
    return {
      tipLeft: tip.left,
      tipRight: tip.right,
      boundLeft: bound.left,
      boundRight: bound.right,
    };
  });
  expect(box.tipLeft).toBeGreaterThanOrEqual(box.boundLeft - 1);
  expect(box.tipRight).toBeLessThanOrEqual(box.boundRight + 1);
});
