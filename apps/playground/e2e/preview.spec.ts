import { test, expect, type Page } from '@playwright/test';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startPreviewServer, previewInApp, watchFile, type PreviewServer } from '@walkloom/cli';

/** `walkloom preview`: sandbox and app mode, in real browsers. */

const tooltip = (page: Page) => page.locator('.walkloom-tooltip--visible');

let dir: string;
let server: PreviewServer | null = null;

test.beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'wl-preview-'));
});
test.afterEach(async () => {
  await server?.close();
  server = null;
  await rm(dir, { recursive: true, force: true });
});

const tour = (second: string) => ({
  id: 'preview',
  steps: [
    { target: 'plans', title: 'Pick a plan </script>' },
    { target: { selector: '#pay' }, title: second },
    { target: { selector: 'main > .nope' }, title: 'Cannot be stubbed' },
  ],
});

test('sandbox stubs every target, runs the tour and reloads on save in place', async ({ page }) => {
  const file = join(dir, 'tour.json');
  await writeFile(file, JSON.stringify(tour('Then pay')));
  server = await startPreviewServer({ file });
  const s = server;
  const unwatch = watchFile(file, () => void s.reload());

  await page.goto(server.url);
  await expect(tooltip(page)).toContainText('Pick a plan </script>');
  await expect(page.locator('.wl-stub')).toHaveCount(2);
  await expect(page.locator('.wl-note')).toContainText('Step 3');

  await tooltip(page).locator('.walkloom-btn--primary').click();
  await expect(tooltip(page)).toContainText('Then pay');

  // Save a new title for step 2: the page reloads the tour and stays on step 2.
  await writeFile(file, JSON.stringify(tour('Then pay, edited')));
  await expect(tooltip(page)).toContainText('Then pay, edited');
  await expect(page.locator('#status')).toContainText('Reloaded');
  unwatch();
});

test('sandbox shows validation errors instead of failing silently', async ({ page }) => {
  const file = join(dir, 'tour.json');
  await writeFile(file, JSON.stringify({ steps: [{ title: 'No target' }] }));
  server = await startPreviewServer({ file });
  await page.goto(server.url);
  await expect(page.locator('#errors')).toContainText('requires a "target"');
});

test('app mode injects the SDK into the running app and re-runs on save', async ({
  page,
  baseURL,
}) => {
  const file = join(dir, 'tour.json');
  const appTour = (title: string) => ({
    id: 'in-app',
    steps: [
      { target: 'box', title: 'Real app step' },
      { target: 'box', title },
    ],
  });
  await writeFile(file, JSON.stringify(appTour('Second')));
  const session = await previewInApp({
    file,
    url: `${baseURL}/features.html`,
    // The test's page stands in for a launched browser.
    browser: { newPage: async () => page as never, close: async () => {} },
  });
  await expect(tooltip(page)).toContainText('Real app step');
  await tooltip(page).locator('.walkloom-btn--primary').click();
  await expect(tooltip(page)).toContainText('Second');

  await writeFile(file, JSON.stringify(appTour('Second, edited')));
  await expect(tooltip(page)).toContainText('Second, edited');
  // Only one tour UI, even after re-injection.
  await expect(page.locator('svg[data-walkloom-overlay]')).toHaveCount(1);
  await session.stop();
});
