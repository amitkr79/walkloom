import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = join(dirname(fileURLToPath(import.meta.url)), '../../../packages/ui/dist');
const CDN = 'https://cdn.walkloom.test/';

test('CDN build loads from another origin and fetches a pack only when it is used', async ({
  page,
}) => {
  const fetched: string[] = [];
  await page.route(`${CDN}**`, (route) => {
    const file = new URL(route.request().url()).pathname.slice(1);
    fetched.push(file);
    return route.fulfill({
      path: join(dist, 'cdn', file),
      headers: { 'content-type': 'text/javascript', 'access-control-allow-origin': '*' },
    });
  });
  await page.goto('/fixture.html');
  await expect(page.locator('body[data-ready="true"]')).toHaveCount(1);

  // The published hash must match what the browser computes, or it blocks the script.
  const sri = (JSON.parse(readFileSync(join(dist, 'sri.json'), 'utf8')) as Record<string, string>)[
    'cdn/index.js'
  ];
  await page.evaluate(
    ([src, integrity]) =>
      new Promise<void>((resolve, reject) => {
        const script = document.createElement('script');
        script.type = 'module';
        script.crossOrigin = 'anonymous';
        script.integrity = integrity!;
        script.src = src!;
        script.onload = () => resolve();
        script.onerror = () => reject(new Error('integrity check failed'));
        document.head.append(script);
      }),
    [`${CDN}index.js`, sri],
  );
  const packChunk = (name: string) => fetched.filter((f) => f.startsWith(`${name}-`));
  expect(
    ['neon', 'playful', 'cinematic', 'glass', 'sketch', 'decoration', 'annotations'].flatMap(
      packChunk,
    ),
  ).toEqual([]);

  await page.evaluate(async (url) => {
    const TF = (await import(url)) as {
      WalkLoomEngine: new (config: unknown) => { start(): Promise<void> };
      WalkLoomUI: new (engine: unknown, config: unknown) => { init(): Promise<void> };
    };
    const engine = new TF.WalkLoomEngine({
      behavior: { scrollBehavior: 'instant' },
      steps: [{ type: 'modal', title: 'From the CDN' }],
    });
    await new TF.WalkLoomUI(engine, { pack: 'neon' }).init();
    await engine.start();
  }, `${CDN}index.js`);

  await expect(page.locator('.walkloom-modal__title')).toHaveText('From the CDN');
  const primary = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--wl-color-primary').trim(),
  );
  expect(primary).toBe('#06b6d4');
  expect(packChunk('neon')).toHaveLength(1);
  expect(
    ['playful', 'cinematic', 'glass', 'sketch', 'decoration', 'annotations'].flatMap(packChunk),
  ).toEqual([]);
});
