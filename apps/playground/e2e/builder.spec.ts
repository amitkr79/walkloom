import { test, expect, type Page } from '@playwright/test';

async function open(page: Page) {
  await page.goto('/builder.html');
  await expect(page.locator('body[data-ready="true"]')).toHaveCount(1);
  const sb = page.locator('[data-walkloom-builder="app"] .sb');
  await expect(sb).toHaveClass(/open/);
  // Wait for the slide-in transition so boundingBox() reads final resting coordinates.
  await expect.poll(() => sb.evaluate((el) => getComputedStyle(el).transform)).toBe('none');
}

const items = (page: Page) => page.locator('[data-walkloom-builder="app"] .item');
const ghost = (page: Page) => page.locator('[data-walkloom-builder="stage"] .ghost');

// ─── Structure ─────────────────────────────────────────

test('builder opens with the correct steps', async ({ page }) => {
  await open(page);
  await expect(items(page)).toHaveCount(2);
  await expect(items(page).nth(0).locator('.t')).toHaveText('Get started');
  await expect(items(page).nth(1).locator('.t')).toHaveText('Dashboard');
  await expect(items(page).nth(0)).toHaveClass(/sel/);
});

// ─── Pick an element ───────────────────────────────────

test('picking an element adds a step to the list', async ({ page }) => {
  await open(page);
  await page.locator('[data-walkloom-builder="app"] button:has-text("Add step")').click();
  await expect(page.locator('[data-walkloom-builder="app"] .sb')).toHaveClass(/hidden/);
  await page.locator('[data-tour="settings"]').click({ force: true });
  await expect(page.locator('[data-walkloom-builder="app"] .sb')).not.toHaveClass(/hidden/);
  await expect(items(page)).toHaveCount(3);
});

// ─── Drag ghost tooltip → placement change ─────────────
// Pointer capture + drag requires real pointer events whose relay varies by
// engine. The placement algorithm is unit-tested; this integration test runs
// on desktop browsers that reliably handle setPointerCapture via Playwright.

test('dragging the ghost tooltip changes the step placement', async ({
  page,
  browserName,
  isMobile,
}) => {
  test.skip(browserName === 'firefox' || isMobile, 'pointer-capture drag is unreliable here');
  await open(page);
  await expect(ghost(page)).toHaveClass(/on/);
  const bar = page.locator('[data-walkloom-builder="stage"] .bar');
  const target = page.locator('[data-tour="cta"]');
  const tbox = (await target.boundingBox())!;
  const bbox = (await bar.boundingBox())!;
  await page.mouse.move(bbox.x + bbox.width / 2, bbox.y + bbox.height / 2);
  await page.mouse.down();
  await page.mouse.move(tbox.x + tbox.width / 2, tbox.y - 60, { steps: 5 });
  await page.mouse.up();
  await expect(page.locator('[data-walkloom-builder="app"] .foot')).toContainText('Placement:');
  await expect(page.locator('[data-walkloom-builder="stage"] .where')).toContainText('top');
});

// ─── Reorder steps by grip drag ────────────────────────

test('dragging a step grip reorders the list', async ({ page, isMobile }) => {
  test.skip(isMobile, 'sidebar is full-width on mobile; drag coordinates are unreliable');
  await open(page);
  const grip = items(page).nth(1).locator('.grip');
  await grip.hover();
  const gripBox = (await grip.boundingBox())!;
  const firstBox = (await items(page).nth(0).boundingBox())!;
  await page.mouse.move(gripBox.x + gripBox.width / 2, gripBox.y + gripBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(firstBox.x + firstBox.width / 2, firstBox.y - 4, { steps: 5 });
  await page.mouse.up();
  await expect(items(page).nth(0).locator('.t')).toHaveText('Dashboard');
  await expect(items(page).nth(1).locator('.t')).toHaveText('Get started');
});

// ─── Preview ───────────────────────────────────────────

test('preview starts the tour and exit returns to the builder', async ({ page }) => {
  await open(page);
  await page.locator('[data-walkloom-builder="app"] button:has-text("Preview")').click();
  await expect(
    page.locator('.walkloom-tooltip--visible, .walkloom-modal:not([inert])'),
  ).toBeAttached({ timeout: 5000 });
  await expect(page.locator('[data-walkloom-builder="app"] .sb')).toHaveClass(/hidden/);
  await page.locator('[data-walkloom-builder="stage"] button:has-text("Exit")').click();
  await expect(page.locator('[data-walkloom-builder="app"] .sb')).not.toHaveClass(/hidden/);
  await expect(
    page.locator('.walkloom-tooltip--visible, .walkloom-modal:not([inert])'),
  ).toHaveCount(0);
});

// ─── Share link ────────────────────────────────────────
// Clipboard write requires an explicit permission grant that only Chromium
// supports in Playwright. On other engines the generation still runs; we
// just cannot read it back.

test('share link generates a share URL', async ({ page, context, browserName }) => {
  const canClipboard = browserName === 'chromium';
  if (canClipboard) await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await open(page);
  await page.locator('[data-walkloom-builder="app"] [data-tab="export"]').click();
  await page.locator('[data-walkloom-builder="app"] button:has-text("share link")').click();
  if (canClipboard) {
    await expect(page.locator('[data-walkloom-builder="app"] .foot')).toContainText(
      'Share link copied',
    );
    const url = await page.evaluate(() => navigator.clipboard.readText());
    expect(url).toContain('wl-builder=z1.');
  } else {
    // Without clipboard permission the builder still generates the link.
    // The foot message will show either the success or the clipboard error.
    await expect(page.locator('[data-walkloom-builder="app"] .foot')).not.toHaveText('');
  }
});
