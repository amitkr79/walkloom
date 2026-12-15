import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

import type { FixtureWindow } from './fixture-types';

// The fixture exposes the SDK as window.TF; tests drive it via page.evaluate.

async function open(page: Page, query = '') {
  await page.goto(`/fixture.html${query}`);
  await page.evaluate(() => localStorage.clear());
  await expect(page.locator('body[data-ready="true"]')).toHaveCount(1);
}

async function seriousViolations(page: Page, selector: string) {
  const scan = await new AxeBuilder({ page }).include(selector).analyze();
  return scan.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => v.id);
}

test.describe('banner', () => {
  test('stacks, runs its CTA, and stays dismissed across reloads', async ({ page }) => {
    await open(page);
    await page.evaluate(() => {
      const { TF } = window as unknown as FixtureWindow;
      (window as unknown as FixtureWindow).ctaClicks = 0;
      const banners = new TF.BannerManager();
      TF.injectBaseStyles();
      banners.show({
        id: 'a',
        title: 'New',
        content: 'Dark mode is here',
        ctaLabel: 'Try it',
        onCta: () => (window as unknown as FixtureWindow).ctaClicks++,
        persistDismissal: true,
      });
      banners.show({ id: 'b', content: 'Maintenance tonight' });
    });

    const stack = page.locator('.walkloom-banner-stack--top .walkloom-banner');
    await expect(stack).toHaveCount(2);
    expect(await seriousViolations(page, '.walkloom-banner-stack')).toEqual([]);

    await page.getByRole('button', { name: 'Try it' }).click();
    expect(await page.evaluate(() => (window as unknown as FixtureWindow).ctaClicks)).toBe(1);

    await page.locator('[data-banner-id="a"] .walkloom-banner__close').click();
    await expect(stack).toHaveCount(1);

    await page.reload();
    const shown = await page.evaluate(() => {
      const { TF } = window as unknown as FixtureWindow;
      return new TF.BannerManager().show({ id: 'a', content: 'x', persistDismissal: true });
    });
    expect(shown).toBe(false);
  });
});

test.describe('hotspot', () => {
  test('pins to its target, reveals a card on hover/focus, and launches on click', async ({
    page,
  }) => {
    await open(page);
    await page.evaluate(() => {
      const { TF } = window as unknown as FixtureWindow;
      TF.injectBaseStyles();
      (window as unknown as FixtureWindow).launched = 0;
      new TF.HotspotManager().add({
        id: 'beta-tip',
        target: 'beta',
        title: 'New: Beta',
        content: 'Click to learn more',
        onClick: () => (window as unknown as FixtureWindow).launched++,
      });
    });

    const beacon = page.getByRole('button', { name: 'New: Beta' });
    const target = page.locator('[data-tour="beta"]');
    const [b, t] = [await beacon.boundingBox(), await target.boundingBox()];
    // Default corner is top-right: the beacon's center sits on that corner.
    expect(Math.abs(b!.x + b!.width / 2 - (t!.x + t!.width))).toBeLessThan(2);
    expect(Math.abs(b!.y + b!.height / 2 - t!.y)).toBeLessThan(2);

    const card = page.locator('.walkloom-hotspot__card');
    await beacon.focus(); // keyboard users get the card too
    await expect(card).toHaveClass(/--visible/);
    await page.keyboard.press('Escape');
    await expect(card).not.toHaveClass(/--visible/);

    await beacon.hover();
    await expect(card).toHaveClass(/--visible/);
    expect(await seriousViolations(page, 'body')).toEqual([]);

    await beacon.click();
    expect(await page.evaluate(() => (window as unknown as FixtureWindow).launched)).toBe(1);
    await expect(beacon).toHaveCount(0); // dismissOnClick
  });
});

test.describe('checklist', () => {
  test('opens, completes items, and persists progress', async ({ page }) => {
    await open(page);
    const mount = () =>
      page.evaluate(() => {
        const { TF } = window as unknown as FixtureWindow;
        TF.injectBaseStyles();
        const widget = new TF.ChecklistWidget({
          title: 'Getting started',
          persistKey: 'e2e',
          startExpanded: true,
          items: [
            { id: 'one', title: 'First task' },
            { id: 'two', title: 'Second task' },
          ],
        });
        widget.mount();
        (window as unknown as FixtureWindow).checklist = widget;
      });

    await mount();
    await expect(page.locator('.walkloom-checklist')).toBeVisible();
    expect(await seriousViolations(page, '.walkloom-checklist')).toEqual([]);

    await page.evaluate(() => (window as unknown as FixtureWindow).checklist.completeItem('one'));
    expect(
      await page.evaluate(
        () => (window as unknown as FixtureWindow).checklist.getProgress().completed,
      ),
    ).toBe(1);

    await page.reload();
    await mount();
    expect(
      await page.evaluate(
        () => (window as unknown as FixtureWindow).checklist.getProgress().completed,
      ),
    ).toBe(1);
  });
});
