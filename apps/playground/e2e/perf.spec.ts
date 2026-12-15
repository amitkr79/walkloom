import { test, expect, type Page } from '@playwright/test';
import type { FixtureWindow } from './fixture-types';

/**
 * Frame budget analysis. Step transitions must leave the main thread free
 * (the browser's 16.7 ms frame at 60 fps is shared with the app) and animate
 * only what the compositor can run without layout or paint.
 */

const PACKS = ['default', 'playful', 'neon', 'cinematic', 'sketch'] as const;

async function open(page: Page, cells = 0) {
  await page.goto(`/fixture.html?cells=${cells}`);
  await expect(page.locator('body[data-ready="true"]')).toHaveCount(1);
}

/** Starts a 4-step tour (three targets, then a modal) with `pack`. */
async function startTour(page: Page, pack: string) {
  await page.evaluate(async (pack) => {
    const { TF } = window as unknown as FixtureWindow;
    const engine = new TF.WalkLoomEngine({
      behavior: { scrollBehavior: 'instant' },
      steps: [
        { target: 'alpha', title: 'Alpha', content: 'One' },
        { target: 'beta', title: 'Beta', content: 'Two' },
        { target: 'gamma', title: 'Gamma', content: 'Three' },
        { type: 'modal', title: 'Modal', content: 'Four' },
      ],
    });
    await new TF.WalkLoomUI(engine, { pack }).init();
    (window as unknown as { __engine: typeof engine }).__engine = engine;
    await engine.start();
  }, pack);
}

/**
 * Walks the tour forward and back `rounds` times, a transition every 450 ms,
 * sampling every frame: its length, and what each running animation animates.
 */
function walk(page: Page, rounds: number) {
  return page.evaluate(async (rounds) => {
    const engine = (
      window as unknown as { __engine: { next(): Promise<void>; prev(): Promise<void> } }
    ).__engine;
    const animated = new Set<string>();
    const deltas: number[] = [];
    let last = 0;
    let running = true;
    const sample = (t: number) => {
      if (last) deltas.push(t - last);
      last = t;
      for (const a of document.getAnimations()) {
        const target = (a.effect as KeyframeEffect | null)?.target;
        const owner = target instanceof SVGElement ? 'svg' : 'html';
        if ('transitionProperty' in a) {
          animated.add(`${owner}:${(a as CSSTransition).transitionProperty}`);
        } else {
          for (const frame of (a.effect as KeyframeEffect).getKeyframes()) {
            for (const prop of Object.keys(frame)) {
              if (!['offset', 'computedOffset', 'easing', 'composite'].includes(prop)) {
                animated.add(`${owner}:${prop}`);
              }
            }
          }
        }
      }
      if (running) requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
    const pause = () => new Promise((r) => setTimeout(r, 450));
    for (let i = 0; i < rounds; i++) {
      for (let s = 0; s < 3; s++) await engine.next().then(pause);
      for (let s = 0; s < 3; s++) await engine.prev().then(pause);
    }
    running = false;
    deltas.sort((a, b) => a - b);
    return {
      animated: [...animated].sort(),
      frames: deltas.length,
      p95: deltas[Math.floor(deltas.length * 0.95)] ?? 0,
    };
  }, rounds);
}

/** Properties the compositor animates without layout or paint. */
const COMPOSITED = new Set(['transform', 'opacity', 'translate', 'scale', 'rotate']);
/**
 * The spotlight morph moves the overlay's SVG cutout (x/y/width/height/rx/ry),
 * which repaints the overlay's mask each frame: the one deliberate exception,
 * measured by the frame budget test below.
 */
const SPOTLIGHT = new Set(['x', 'y', 'width', 'height', 'rx', 'ry', 'd']);

for (const pack of PACKS) {
  test(`${pack} pack animates only compositor properties`, async ({ page }) => {
    await open(page);
    await startTour(page, pack);
    const { animated } = await walk(page, 1);
    expect(animated.length).toBeGreaterThan(0);
    const offenders = animated.filter((entry) => {
      const [owner, prop] = entry.split(':') as [string, string];
      return !(COMPOSITED.has(prop) || (owner === 'svg' && SPOTLIGHT.has(prop)));
    });
    expect(offenders).toEqual([]);
  });
}

test.describe('frame budget', () => {
  // CDP metrics: desktop Chromium only (mobile emulation is the same engine).
  test.skip(
    ({ browserName, isMobile }) => browserName !== 'chromium' || isMobile,
    'Chromium DevTools Protocol only',
  );

  for (const pack of PACKS) {
    test(`${pack}: transitions use under half of each frame on a 1,000-element page`, async ({
      page,
    }) => {
      await open(page, 1000);
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Performance.enable');
      await startTour(page, pack);
      await page.waitForTimeout(500);
      // CPU time of the renderer's main thread, so other processes competing
      // for the machine (parallel test workers) don't inflate it.
      const cpuSeconds = async () =>
        (await cdp.send('Performance.getMetrics')).metrics.find((m) => m.name === 'ThreadTime')!
          .value;

      const cpuBefore = await cpuSeconds();
      const wallBefore = Date.now();
      const { p95 } = await walk(page, 2);
      const cpuMs = ((await cpuSeconds()) - cpuBefore) * 1000;
      // Spread over the frames a 60 fps display shows in that time.
      const frames = (Date.now() - wallBefore) / (1000 / 60);
      const mainThreadPerFrame = cpuMs / frames;

      test.info().annotations.push({
        type: 'frame budget',
        description: `${pack}: ${mainThreadPerFrame.toFixed(2)} ms main thread per frame, p95 frame ${p95.toFixed(1)} ms`,
      });
      // Main-thread work (script, style, layout, paint recording) per frame,
      // over 12 transitions: under half the 60 fps budget leaves the rest of
      // every frame to the app.
      expect(mainThreadPerFrame).toBeLessThan(8);
    });
  }
});

test('a target hidden by a stylesheet alone is noticed at once, not by polling', async ({
  page,
}) => {
  await open(page);
  await page.evaluate(async () => {
    const { TF } = window as unknown as FixtureWindow;
    const engine = new TF.WalkLoomEngine({
      // Polling every 10 s: only the ResizeObserver can notice in time.
      behavior: { scrollBehavior: 'instant', targetRetryInterval: 10_000 },
      steps: [
        { target: 'alpha', title: 'Alpha', waitForRemoved: 5000 },
        { type: 'modal', title: 'After' },
      ],
    });
    await new TF.WalkLoomUI(engine).init();
    await engine.start();
  });
  await expect(page.locator('.walkloom-tooltip__title')).toHaveText('Alpha');

  // No DOM mutation under <body>: a new rule in <head> collapses the target.
  await page.evaluate(() => {
    const style = document.createElement('style');
    style.textContent = '[data-tour="alpha"] { display: none; }';
    document.head.append(style);
  });
  await expect(page.locator('.walkloom-modal__title')).toHaveText('After', { timeout: 2000 });
});

test('AI embeddings run in a Web Worker, off the main thread', async ({ page }) => {
  await open(page);
  const result = await page.evaluate(async () => {
    const { WLAI } = window as unknown as FixtureWindow;
    const worker = WLAI.startEmbedWorker();
    const embedder = WLAI.workerEmbedder(worker);
    try {
      const [[context]] = await Promise.all([embedder.embed(['context']), embedder.embed(['x'])]);
      const targeter = new WLAI.EmbeddingTargeter(embedder, { minSimilarity: 0.1 });
      const found = await targeter.findElement('gamma');
      return { inWorker: context![26], found: found?.dataset.tour };
    } finally {
      embedder.terminate();
    }
  });
  expect(result).toEqual({ inWorker: 1, found: 'gamma' });
});
