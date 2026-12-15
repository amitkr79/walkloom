import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

/**
 * Visual regression over the component gallery.
 *
 * Baselines are per platform (Playwright suffixes the file with the OS), so a
 * run on a machine without baselines writes them instead of failing. Refresh
 * them deliberately with:
 *
 *   pnpm --filter @walkloom/playground test:e2e:visual -- --update-snapshots
 *
 * Only the `visual` project runs this file, and only on Chromium at a fixed
 * viewport — font rasterization differs enough between engines that
 * cross-browser pixel baselines are noise, not signal.
 */

const PACKS = [
  'default',
  'dark',
  'glass',
  'minimal',
  'playful',
  'corporate',
  'neon',
  'cinematic',
  'sketch',
  'commerce',
  'trailer',
  'gaming',
] as const;

/** Cases rendered for every pack; snapshotted once per pack. */
const PER_PACK_CASES = ['tooltip', 'tooltip-shaped', 'modal-packed'] as const;

/** Cases whose look does not depend on the pack; snapshotted on `default`. */
const STRUCTURAL_CASES = [
  'tooltip-compact',
  'tooltip-rtl',
  'progress-dots',
  'progress-bar',
  'progress-fraction',
  'progress-chapters',
  'progress-stories',
  'modal-centered',
  'modal-positioned',
  'modal-substeps',
  'modal-form',
  'modal-form-invalid',
  'slideout-right',
  'slideout-left',
  'slideout-bottom',
  'banner-top',
  'banner-bottom',
  'beacon-pulse',
  'beacon-badge',
  'checklist-states',
  'checklist-skipped',
  'checklist-complete',
  'checklist-collapsed',
  'checklist-minimized',
  'checklist-inline',
  'checklist-sidebar',
  'shape-blob',
  'shape-speech-bubble',
  'shape-hand-drawn',
  'shape-shield',
  'shape-ellipse',
] as const;

async function openGallery(page: Page, pack: string): Promise<void> {
  await page.goto(`/gallery.html?pack=${pack}`);
  // `settle()` strips every transition and animation, then flags the body.
  await expect(page.locator('body[data-ready="true"]')).toBeAttached();
  await page.waitForFunction(() => document.fonts.status === 'loaded');
}

test.describe('component gallery', () => {
  test.describe.configure({ mode: 'parallel' });

  for (const pack of PACKS) {
    test(`${pack} pack renders its cases`, async ({ page }) => {
      await openGallery(page, pack);
      for (const id of PER_PACK_CASES) {
        const stage = page.locator(`[data-case="${id}"] .case__stage`);
        await expect(stage).toBeVisible();
        await expect(stage).toHaveScreenshot(`${pack}-${id}.png`);
      }
    });
  }

  test('structural variants render', async ({ page }) => {
    await openGallery(page, 'default');
    for (const id of STRUCTURAL_CASES) {
      const stage = page.locator(`[data-case="${id}"] .case__stage`);
      await expect(stage).toBeVisible();
      await expect(stage).toHaveScreenshot(`${id}.png`);
    }
  });

  test('every declared case is present on the page', async ({ page }) => {
    await openGallery(page, 'default');
    const rendered = await page
      .locator('[data-case]')
      .evaluateAll((nodes) => nodes.map((n) => (n as HTMLElement).dataset.case));
    // Catches a case being renamed or dropped without the list being updated.
    for (const id of [...PER_PACK_CASES, ...STRUCTURAL_CASES]) {
      expect(rendered).toContain(id);
    }
  });

  test('the gallery has no accessibility violations', async ({ page }) => {
    await openGallery(page, 'default');
    const results = await new AxeBuilder({ page }).include('#gallery').analyze();
    expect(results.violations).toEqual([]);
  });

  test('the cinematic gallery has no accessibility violations', async ({ page }) => {
    await openGallery(page, 'cinematic');
    const results = await new AxeBuilder({ page }).include('#gallery').analyze();
    expect(results.violations).toEqual([]);
  });

  test('the sketch gallery has no accessibility violations', async ({ page }) => {
    await openGallery(page, 'sketch');
    const results = await new AxeBuilder({ page }).include('#gallery').analyze();
    expect(results.violations).toEqual([]);
  });

  test('the commerce gallery has no accessibility violations', async ({ page }) => {
    await openGallery(page, 'commerce');
    const results = await new AxeBuilder({ page }).include('#gallery').analyze();
    expect(results.violations).toEqual([]);
  });

  test('the trailer gallery has no accessibility violations', async ({ page }) => {
    await openGallery(page, 'trailer');
    const results = await new AxeBuilder({ page }).include('#gallery').analyze();
    expect(results.violations).toEqual([]);
  });

  test('the gaming gallery has no accessibility violations', async ({ page }) => {
    await openGallery(page, 'gaming');
    const results = await new AxeBuilder({ page }).include('#gallery').analyze();
    expect(results.violations).toEqual([]);
  });
});
