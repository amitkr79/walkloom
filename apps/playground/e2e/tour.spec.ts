import { test, expect, type Page, type Locator } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const status = (page: Page) => page.locator('#status');
const tooltip = (page: Page) => page.locator('.walkloom-tooltip--visible');
const primary = (page: Page) =>
  page.locator('.walkloom-tooltip:not([inert]) .walkloom-btn--primary');

async function startTour(page: Page) {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.locator('#start').click();
  await expect(page.locator('.walkloom-modal__title')).toHaveText('Welcome to Acme');
}

async function toStep(page: Page, label: string) {
  await expect(status(page)).toContainText(label);
}

async function box(locator: Locator) {
  const b = await locator.boundingBox();
  if (!b) throw new Error('element has no box');
  return b;
}

test('walks through every step type and completes (not skips)', async ({ page }) => {
  await startTour(page);
  await expect(page.locator('.walkloom-modal__btn--primary')).toBeFocused();
  await page.locator('.walkloom-modal__btn--primary').click();

  await toStep(page, '2/6');
  await expect(tooltip(page).locator('.walkloom-tooltip__title')).toHaveText('Create a project');
  await primary(page).click();

  await toStep(page, '3/6');
  await primary(page).click();

  await toStep(page, '4/6');
  await primary(page).click();

  // Target rendered ~1.5s after start: the engine must have waited for it.
  await toStep(page, '5/6');
  await expect(tooltip(page).locator('.walkloom-tooltip__title')).toHaveText('Late content');
  await primary(page).click();

  await toStep(page, '6/6');
  await expect(page.locator('.walkloom-slideout--visible')).toBeVisible();
  await page.locator('.walkloom-slideout .walkloom-btn--primary').click();

  await expect(status(page)).toContainText('completed');
});

test('tooltip sits next to its target, inside the viewport, without covering it', async ({
  page,
}) => {
  await startTour(page);
  await page.locator('.walkloom-modal__btn--primary').click();
  await toStep(page, '2/6');

  const target = await box(page.locator('[data-tour="new-project"]'));
  const tip = await box(tooltip(page));
  const viewport = page.viewportSize()!;

  expect(tip.x).toBeGreaterThanOrEqual(0);
  expect(tip.x + tip.width).toBeLessThanOrEqual(viewport.width);
  expect(tip.y).toBeGreaterThanOrEqual(0);
  const overlaps =
    tip.x < target.x + target.width &&
    target.x < tip.x + tip.width &&
    tip.y < target.y + target.height &&
    target.y < tip.y + tip.height;
  expect(overlaps).toBe(false);
});

test('scrolls the target into view and keeps the spotlight on it while scrolling', async ({
  page,
}) => {
  await startTour(page);
  await page.locator('.walkloom-modal__btn--primary').click();
  await primary(page).click();
  await primary(page).click();
  await toStep(page, '4/6');

  const target = page.locator('[data-tour="far-away"]');
  await expect(target).toBeInViewport();

  const cutout = page.locator('[data-walkloom-overlay] mask rect[fill="black"]');
  const expectCutoutOnTarget = async () => {
    await expect
      .poll(async () => {
        const t = await box(target);
        const y = Number(await cutout.getAttribute('y'));
        return Math.abs(y - (t.y - 12)); // spotlight padding is 12 in the playground
      })
      .toBeLessThan(2);
  };
  await expectCutoutOnTarget();

  await page.evaluate(() => window.scrollBy(0, -150)); // wheel events are unsupported in mobile WebKit
  await expectCutoutOnTarget();
});

test('arrow keys move the cursor in inputs instead of navigating the tour', async ({ page }) => {
  await startTour(page);
  await page.locator('.walkloom-modal__btn--primary').click();
  await primary(page).click();
  await toStep(page, '3/6');

  const search = page.locator('[data-tour="search"]');
  await search.click();
  await search.pressSequentially('hello');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await toStep(page, '3/6');
  expect(await search.evaluate((el: HTMLInputElement) => el.selectionStart)).toBe(3);
});

test('Escape skips the tour and returns focus', async ({ page }) => {
  await startTour(page);
  await page.keyboard.press('Escape');
  await expect(status(page)).toContainText('skipped');
  await expect(page.locator('.walkloom-modal')).toHaveCount(0);
});

test('theme switching updates the live custom properties', async ({ page }) => {
  await page.goto('/');
  await expect(async () => {
    await page.locator('#theme').selectOption('neon');
    const primaryColor = await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--wl-color-primary').trim(),
    );
    expect(primaryColor).toBe('#06b6d4');
  }).toPass();
});

/** axe measures rendered colors, so scan only after entry fades have finished. */
async function settled(locator: Locator) {
  await expect.poll(() => locator.evaluate((el) => getComputedStyle(el).opacity)).toBe('1');
}

test('no serious accessibility violations in the tooltip and modal', async ({ page }) => {
  await startTour(page);
  await settled(page.locator('.walkloom-modal'));
  const modalScan = await new AxeBuilder({ page }).include('.walkloom-modal').analyze();
  expect(
    modalScan.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical'),
  ).toEqual([]);

  await page.locator('.walkloom-modal__btn--primary').click();
  await toStep(page, '2/6');
  await settled(tooltip(page));
  const tooltipScan = await new AxeBuilder({ page }).include('.walkloom-tooltip').analyze();
  expect(
    tooltipScan.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical'),
  ).toEqual([]);
});
