import { test, expect, type BrowserContext } from '@playwright/test';
import { existsSync } from 'node:fs';
import { sep } from 'node:path';
import {
  launchDevTools,
  playwrightLauncher,
  type DevToolsContext,
  type PersistentLauncher,
} from '@walkloom/cli';

/**
 * `walkloom devtools`, for real: the built CLI launches Chromium with the
 * extension copy it carries in `dist/extension`, opens the app, and the
 * extension's hook is in the page before any app code runs. This is what a
 * developer gets with no Chrome Web Store involved.
 */
test.skip(({ browserName }) => browserName !== 'chromium', 'Extensions are Chromium-only');

test('opens the app with the bundled DevTools extension loaded', async ({ baseURL }) => {
  let context: BrowserContext | undefined;
  // The CLI's own loader — plain Playwright, as `walkloom devtools` runs it —
  // wrapped to keep hold of the context for the assertions. One adjustment:
  // inside the test runner every launch inherits the project's device scale
  // factor, which Playwright refuses to combine with the real-size window
  // (`viewport: null`) the CLI asks for. The CLI's own process has no runner;
  // devtools.test.ts asserts it requests `viewport: null`.
  const real = await playwrightLauncher();
  const launch: PersistentLauncher = async (dir, options) => {
    const created = await real(dir, {
      ...options,
      viewport: { width: 1280, height: 800 },
    } as never);
    context = created as unknown as BrowserContext;
    return created as DevToolsContext;
  };

  const session = await launchDevTools({
    url: `${baseURL}/features.html`,
    profile: 'fresh',
    autoOpenDevTools: false,
    headless: true,
    launch,
  });

  try {
    // The copy shipped inside the CLI package, not the workspace build.
    expect(session.extensionPath.endsWith(['cli', 'dist', 'extension'].join(sep))).toBe(true);

    // The extension is running…
    const worker = context!.serviceWorkers()[0] ?? (await context!.waitForEvent('serviceworker'));
    expect(worker.url()).toMatch(/^chrome-extension:\/\/[a-p]{32}\/background\.js$/);

    // …the app is open in the first tab…
    const page = context!.pages()[0]!;
    await expect(page).toHaveURL(/features\.html$/);
    await expect(page.locator('body[data-ready="true"]')).toHaveCount(1);

    // …and its hook was installed before the app ran, so tours register with
    // no change to the app at all.
    const registered = await page.evaluate(() => {
      const w = window as unknown as {
        TF: { WalkLoomEngine: new (c: object) => unknown };
        __WALKLOOM_DEVTOOLS_HOOK__?: { engines: Set<unknown> };
      };
      new w.TF.WalkLoomEngine({ id: 'cli', headless: true, steps: [{ target: 'box' }] });
      return w.__WALKLOOM_DEVTOOLS_HOOK__?.engines.size ?? -1;
    });
    expect(registered).toBe(1);
  } finally {
    await session.stop();
  }

  // A --fresh profile leaves nothing behind.
  await expect.poll(() => existsSync(session.profile)).toBe(false);
});
