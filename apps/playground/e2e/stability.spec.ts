import { test, expect, type Page } from '@playwright/test';
import type { FixtureWindow } from './fixture-types';

// Heap measurement and forced GC use the Chrome DevTools Protocol.
// Heap and long-task checks use the Chrome DevTools Protocol. Run them on the
// desktop Chromium project only: mobile emulation is the same engine and would
// just double CPU contention for these timing-sensitive measurements.
test.skip(
  ({ browserName, isMobile }) => browserName !== 'chromium' || isMobile,
  'Stability checks run on desktop Chromium only',
);

async function open(page: Page, cells: number) {
  await page.goto(`/fixture.html?cells=${cells}`);
  await expect(page.locator('body[data-ready="true"]')).toHaveCount(1);
}

test('repeated create → run → destroy cycles do not leak memory, DOM, or listeners', async ({
  page,
}) => {
  await open(page, 0);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('HeapProfiler.enable');

  const cycle = (n: number) =>
    page.evaluate(async (count) => {
      const { TF } = window as unknown as FixtureWindow;
      for (let i = 0; i < count; i++) {
        const engine = new TF.WalkLoomEngine({
          id: `leak-${i}`,
          behavior: { scrollBehavior: 'none', targetTimeout: 100 },
          steps: [{ target: 'alpha' }, { type: 'modal', title: 'M' }, { target: 'beta' }],
        });
        const ui = new TF.WalkLoomUI(engine);
        await ui.init();
        await engine.start();
        await engine.next();
        await engine.next();
        await engine.skip();
        ui.destroy();
        engine.destroy();
      }
      // Settle deferred work before measuring: pending animation frames and
      // exit-animation timers briefly hold references to destroyed tours.
      const frame = () => new Promise((r) => requestAnimationFrame(() => r(null)));
      await frame();
      await frame();
      const deadline = performance.now() + 5000;
      while (
        document.querySelector('.walkloom-tooltip, .walkloom-modal, [data-walkloom-overlay]') &&
        performance.now() < deadline
      ) {
        await new Promise((r) => setTimeout(r, 50));
      }
      await new Promise((r) => setTimeout(r, 500));
    }, n);

  const heap = async () => {
    await cdp.send('HeapProfiler.collectGarbage');
    await cdp.send('HeapProfiler.collectGarbage');
    return (await cdp.send('Runtime.getHeapUsage')).usedSize;
  };

  // Exact check: after GC, count live instances of the SDK's main classes via
  // V8's queryObjects. Both counts come from one snapshot, and the CDP handles
  // are released so the measurement itself retains nothing.
  const liveInstances = async () => {
    await cdp.send('HeapProfiler.collectGarbage');
    const counts: Record<string, number> = {};
    for (const className of ['WalkLoomEngine', 'WalkLoomUI'] as const) {
      const objectGroup = `count-${className}`;
      const proto = await cdp.send('Runtime.evaluate', {
        expression: `window.TF.${className}.prototype`,
        objectGroup,
      });
      const { objects } = await cdp.send('Runtime.queryObjects', {
        prototypeObjectId: proto.result.objectId!,
        objectGroup,
      });
      const { result } = await cdp.send('Runtime.callFunctionOn', {
        objectId: objects.objectId!,
        functionDeclaration: 'function () { return this.length; }',
        returnByValue: true,
      });
      counts[className] = result.value as number;
      await cdp.send('Runtime.releaseObjectGroup', { objectGroup });
    }
    return counts;
  };

  await cycle(100); // warm up
  const before = await heap();
  await cycle(300);
  const after = await heap();

  // A real leak never reaches zero; references held by not-yet-run deferred
  // work (timers, frames) under heavy CPU load clear within seconds.
  await expect
    .poll(liveInstances, { timeout: 10_000, intervals: [250, 500, 1000] })
    .toEqual({ WalkLoomEngine: 0, WalkLoomUI: 0 });
  // Coarse sanity bound only (heap bytes are noisy under parallel load);
  // 300 leaked engines with their DOM would be well above this.
  expect(after - before).toBeLessThan(5_000_000);

  const leftovers = await page.evaluate(() => ({
    ui: document.querySelectorAll(
      '.walkloom-tooltip, .walkloom-modal, .walkloom-beacon, [data-walkloom-overlay]',
    ).length,
    styles: document.querySelectorAll('#walkloom-base-styles').length,
  }));
  expect(leftovers).toEqual({ ui: 0, styles: 1 });

  // No document-level keyboard listener survived: arrow keys do nothing now.
  const defaultPrevented = await page.evaluate(() => {
    const e = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true });
    document.body.dispatchEvent(e);
    return e.defaultPrevented;
  });
  expect(defaultPrevented).toBe(false);
});

test('stays responsive on a 5,000-element page', async ({ page }) => {
  await open(page, 5000);

  const timings = await page.evaluate(async () => {
    const { TF } = window as unknown as FixtureWindow;
    const longTasks: Array<{ start: number; duration: number }> = [];
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries())
        longTasks.push({ start: entry.startTime, duration: entry.duration });
    });
    // Windows during which the SDK itself is working (navigation calls).
    const sdkWindows: Array<[number, number]> = [];
    observer.observe({ type: 'longtask', buffered: false });

    const engine = new TF.WalkLoomEngine({
      behavior: { scrollBehavior: 'instant', targetTimeout: 3000 },
      steps: Array.from({ length: 10 }, (_, i) => ({
        target: `cell-${i * 500}`,
        title: `Cell ${i}`,
      })),
    });
    const ui = new TF.WalkLoomUI(engine);
    await ui.init();

    const steps: number[] = [];
    const timed = async (fn: () => Promise<void>) => {
      const start = performance.now();
      await fn();
      const end = performance.now();
      steps.push(end - start);
      sdkWindows.push([start, end]);
    };
    await timed(() => engine.start());
    for (let i = 1; i < 10; i++) await timed(() => engine.next());
    let t = 0;

    // Mutation storm while waiting for a late target: 20 bursts of 200 nodes.
    const late = new TF.WalkLoomEngine({
      headless: true,
      // Runs alongside the visible tour above instead of queueing behind it.
      behavior: { scrollBehavior: 'none', targetTimeout: 5000, concurrency: 'parallel' },
      steps: [{ target: 'late-target' }],
    });
    const grid = document.getElementById('grid')!;
    t = performance.now();
    const waiting = late.start();
    for (let b = 0; b < 20; b++) {
      const frag = document.createDocumentFragment();
      for (let i = 0; i < 200; i++) frag.appendChild(document.createElement('span'));
      grid.appendChild(frag);
      await new Promise((r) => requestAnimationFrame(r));
    }
    const target = document.createElement('div');
    target.dataset.tour = 'late-target';
    target.textContent = 'late';
    grid.appendChild(target);
    await waiting;
    const lateFound = performance.now() - t;

    await new Promise((r) => setTimeout(r, 100));
    observer.disconnect();
    ui.destroy();
    engine.destroy();
    late.destroy();
    // A long task counts against the SDK only if it started while the SDK was working;
    // tasks caused by the test's own DOM churn are excluded.
    const sdkLongTasks = longTasks
      .filter((task) => sdkWindows.some(([a, b]) => task.start >= a && task.start <= b))
      .map((task) => task.duration);
    return { steps, lateFound, longTasks: longTasks.map((x) => x.duration), sdkLongTasks };
  });

  const avg = timings.steps.reduce((a, b) => a + b, 0) / timings.steps.length;
  console.log(
    `step avg ${avg.toFixed(1)}ms, max ${Math.max(...timings.steps).toFixed(1)}ms, ` +
      `late target ${timings.lateFound.toFixed(0)}ms, long tasks ${JSON.stringify(timings.longTasks.map(Math.round))}`,
  );

  expect(avg).toBeLessThan(50);
  expect(Math.max(...timings.steps)).toBeLessThan(150);
  // 20 frames of DOM churn plus detection; coalesced checks keep this near the frame count.
  expect(timings.lateFound).toBeLessThan(1500);
  // Nothing the SDK did blocked the main thread for long.
  expect(timings.sdkLongTasks.filter((d) => d > 100)).toEqual([]);
});
