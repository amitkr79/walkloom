import { test, expect, chromium, type BrowserContext } from '@playwright/test';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * The real Chrome extension, end to end: MAIN-world hook at document_start,
 * isolated content relay, background routing, lazily injected agent and the
 * panel page. Chromium only (extensions), and it needs the extension built.
 */
const EXTENSION = fileURLToPath(new URL('../../devtools-extension/dist', import.meta.url));

test.skip(({ browserName }) => browserName !== 'chromium', 'Extensions are Chromium-only');
test.skip(!existsSync(`${EXTENSION}/manifest.json`), 'Build apps/devtools-extension first');

let context: BrowserContext;
let extensionId: string;

test.beforeEach(async () => {
  context = await chromium.launchPersistentContext('', {
    channel: 'chromium', // new headless mode, which supports extensions
    args: [`--disable-extensions-except=${EXTENSION}`, `--load-extension=${EXTENSION}`],
  });
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  extensionId = new URL(worker.url()).host;
});
test.afterEach(async () => {
  await context.close();
});

test('hook is installed before app code and engines register themselves', async ({ baseURL }) => {
  const page = await context.newPage();
  await page.goto(`${baseURL}/features.html`);
  await expect(page.locator('body[data-ready="true"]')).toHaveCount(1);
  const registered = await page.evaluate(() => {
    const w = window as unknown as {
      TF: { WalkLoomEngine: new (c: object) => unknown };
      __WALKLOOM_DEVTOOLS_HOOK__?: { engines: Set<unknown> };
    };
    new w.TF.WalkLoomEngine({ id: 'ext', headless: true, steps: [{ target: 'box' }] });
    return w.__WALKLOOM_DEVTOOLS_HOOK__?.engines.size ?? -1;
  });
  expect(registered).toBe(1);
  // No agent until a panel connects.
  expect(await page.evaluate(() => '__tfDevToolsAgent' in window)).toBe(false);
});

test('panel ⇄ background ⇄ content ⇄ agent: inspect and drive a tour', async ({ baseURL }) => {
  const app = await context.newPage();
  await app.goto(`${baseURL}/features.html`);
  await expect(app.locator('body[data-ready="true"]')).toHaveCount(1);
  await app.evaluate(async () => {
    const w = window as unknown as {
      TF: { WalkLoomEngine: new (c: object) => { start(): Promise<void> } };
      demo: unknown;
    };
    const engine = new w.TF.WalkLoomEngine({
      id: 'relay',
      headless: true,
      behavior: { scrollBehavior: 'none' },
      steps: [
        { id: 'one', target: 'box', title: 'First' },
        { id: 'two', target: 'box', title: 'Second' },
      ],
    });
    w.demo = engine;
    await engine.start();
  });

  // The extension has no "tabs" permission (it does not need one), so URLs are
  // hidden from it: the app is simply the newest tab before the panel opens.
  const worker = context.serviceWorkers()[0]!;
  const tabId = await worker.evaluate(async () => (await chrome.tabs.query({})).at(-1)?.id);
  expect(tabId).toEqual(expect.any(Number));
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extensionId}/panel.html?tabId=${tabId}`);

  const ui = panel.locator('.tfd-host');
  await expect(ui.locator('.status')).toHaveText('1 tour', { timeout: 10_000 });
  await expect(ui.locator('tr.current')).toContainText('First');
  expect(await app.evaluate(() => '__tfDevToolsAgent' in window)).toBe(true);

  await ui.getByRole('button', { name: 'Next ▶' }).click();
  await expect
    .poll(() =>
      app.evaluate(
        () =>
          (
            window as unknown as { demo: { getState(): { currentStepIndex: number } } }
          ).demo.getState().currentStepIndex,
      ),
    )
    .toBe(1);
  await expect(ui.locator('tr.current')).toContainText('Second');

  // Target visualizer draws boxes in the inspected page.
  await ui.getByRole('tab', { name: 'Targets' }).click();
  await ui.locator('textarea').fill('box');
  await ui.getByRole('button', { name: 'Highlight' }).click();
  await expect(ui.locator('.result')).toContainText('Resolves via tour');
  await expect
    .poll(() =>
      app.evaluate(
        () =>
          document.querySelector('[data-walkloom-devtools]')?.shadowRoot?.querySelectorAll('.box')
            .length ?? 0,
      ),
    )
    .toBe(1);
});

test('the panel opens the builder in the inspected page, not in the DevTools pane', async ({
  baseURL,
}) => {
  const app = await context.newPage();
  await app.goto(`${baseURL}/features.html`);
  await expect(app.locator('body[data-ready="true"]')).toHaveCount(1);
  await app.evaluate(async () => {
    const w = window as unknown as {
      TF: { WalkLoomEngine: new (c: object) => { start(): Promise<void> } };
    };
    const engine = new w.TF.WalkLoomEngine({
      id: 'buildable',
      headless: true,
      behavior: { scrollBehavior: 'none' },
      steps: [{ id: 'one', target: 'box', title: 'Pick me' }],
    });
    await engine.start();
  });

  const worker = context.serviceWorkers()[0]!;
  const tabId = await worker.evaluate(async () => (await chrome.tabs.query({})).at(-1)?.id);
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extensionId}/panel.html?tabId=${tabId}`);
  const ui = panel.locator('.tfd-host');
  await expect(ui.locator('.status')).toHaveText('1 tour', { timeout: 10_000 });

  const builderBtn = ui.locator('.builder-btn');
  await expect(builderBtn).toBeVisible();
  await builderBtn.click();

  // The builder belongs to the app page. The panel document must stay clean:
  // a builder mounted there could only pick the panel's own UI.
  await expect(app.locator('[data-walkloom-builder="app"] .sb')).toBeAttached({ timeout: 10_000 });
  await expect(app.locator('[data-walkloom-builder="stage"]')).toBeAttached();
  await expect(panel.locator('[data-walkloom-builder]')).toHaveCount(0);
  await expect(builderBtn).toHaveText('✕ Close builder');

  // It is seeded from the inspected tour, and picking works on the real page.
  await expect(app.locator('[data-walkloom-builder="app"] .item .t')).toHaveText(['Pick me']);
  await expect(app.locator('[data-walkloom-builder="app"] input.tour-id')).toHaveValue('buildable');

  await builderBtn.click();
  await expect(app.locator('[data-walkloom-builder="app"]')).toHaveCount(0);
  await expect(builderBtn).toHaveText('⚡ Builder');

  // Closing DevTools must not leave the builder behind on the page.
  await builderBtn.click();
  await expect(app.locator('[data-walkloom-builder="app"]')).toHaveCount(1);
  await panel.close();
  await expect(app.locator('[data-walkloom-builder="app"]')).toHaveCount(0);
});
