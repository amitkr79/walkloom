import { test, expect, type Page } from '@playwright/test';
import type { FixtureWindow } from './fixture-types';

/** In-page DevTools inspector: same panel as the extension, any browser. */

async function open(page: Page) {
  await page.goto('/features.html');
  await expect(page.locator('body[data-ready="true"]')).toHaveCount(1);
  await page.evaluate(async () => {
    const w = window as unknown as FixtureWindow & { demo: unknown };
    const engine = new w.TF.WalkLoomEngine({
      id: 'inspect-me',
      behavior: { scrollBehavior: 'instant' },
      animation: { duration: 0 },
      steps: [
        { id: 'first', target: 'box', title: 'First' },
        { id: 'second', target: 'box', title: 'Second' },
      ],
    });
    await new w.TF.WalkLoomUI(engine).init();
    w.demo = engine;
    w.WLDev.openInspector({ engines: [engine], position: 'top-right', height: 380 });
    await engine.start();
  });
  return page.locator('[data-walkloom-devtools="inspector"] .tfd-host');
}

test('inspector shows live state and drives the tour with real clicks', async ({ page }) => {
  const ui = await open(page);
  await expect(ui.locator('.status')).toHaveText('1 tour');
  await expect(ui.locator('tr.current')).toContainText('First');
  await ui.getByRole('button', { name: 'Next ▶' }).click();
  await expect(page.locator('.walkloom-tooltip--visible')).toContainText('Second');
  await expect(ui.locator('tr.current')).toContainText('Second');
});

test('theme editor changes the live tour UI', async ({ page }) => {
  const ui = await open(page);
  await ui.getByRole('tab', { name: 'Theme' }).click();
  const field = ui
    .locator('label.var')
    .filter({ has: page.getByText('--wl-color-primary', { exact: true }) })
    .locator('input[type="text"]');
  await field.fill('rgb(220, 38, 38)');
  await field.press('Enter');
  await expect
    .poll(() =>
      page.evaluate(() =>
        getComputedStyle(document.documentElement).getPropertyValue('--wl-color-primary').trim(),
      ),
    )
    .toBe('rgb(220, 38, 38)');
});

test('the window can be dragged and closed', async ({ page }) => {
  await open(page);
  const frame = page.locator('[data-walkloom-devtools="inspector"]');
  const before = (await frame.boundingBox())!;
  const grip = frame.locator('> div').first();
  const g = (await grip.boundingBox())!;
  await page.mouse.move(g.x + 20, g.y + g.height / 2);
  await page.mouse.down();
  await page.mouse.move(g.x - 80, g.y + 120, { steps: 5 });
  await page.mouse.up();
  const after = (await frame.boundingBox())!;
  expect(after.y).toBeGreaterThan(before.y + 50);

  await frame.getByRole('button', { name: 'Close WalkLoom DevTools' }).click();
  await expect(frame).toHaveCount(0);
});

test('the builder button opens the builder on the page and closes with it', async ({ page }) => {
  const ui = await open(page);
  const btn = ui.locator('.builder-btn');
  await expect(btn).toBeVisible();
  await btn.click();

  const builder = page.locator('[data-walkloom-builder="app"]');
  await expect(builder.locator('.sb')).toBeAttached();
  await expect(builder.locator('.item .t')).toHaveText(['First', 'Second']);
  await expect(btn).toHaveText(/Close builder/);

  // Closing the inspector must not leave the builder behind.
  await page
    .locator('[data-walkloom-devtools="inspector"]')
    .getByRole('button', { name: 'Close WalkLoom DevTools' })
    .click();
  await expect(builder).toHaveCount(0);
});
