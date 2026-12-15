import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

/**
 * The documentation site (apps/docs), served on its own port by the config's
 * second webServer. It is covered here rather than in its own runner so the
 * whole suite stays one command.
 */
const DOCS = 'http://localhost:4174';

async function open(page: Page, route = '') {
  await page.goto(`${DOCS}/${route}`);
  await expect(page.locator('.sidebar a').first()).toBeVisible();
}

/**
 * Follows a sidebar link. On a phone the sidebar is a drawer, so it has to be
 * opened first: this keeps every test below viewport-independent.
 */
async function navigate(page: Page, title: string) {
  const menu = page.locator('#menu');
  if (await menu.isVisible()) await menu.click();
  await page.locator('.sidebar a', { hasText: title }).click();
}

test('lands on getting started, with the guides grouped in the sidebar', async ({ page }) => {
  await open(page);
  await expect(page.locator('.prose h1')).toHaveText('Getting started');
  await expect(page.locator('.nav-group')).toContainText([
    'Introduction',
    'Frameworks',
    'Guides',
    'Project',
  ]);
  await expect(page.locator('.sidebar a[aria-current="page"]')).toHaveText('Getting started');
});

test('navigates by hash, keeps deep links and restores the page on reload', async ({ page }) => {
  await open(page);
  await navigate(page, 'Vue');
  await expect(page.locator('.prose h1')).toHaveText('Vue');
  expect(page.url()).toContain('#/vue');

  // A deep link to a heading scrolls to it.
  await page.goto(`${DOCS}/#/steps#step-types`);
  await expect(page.locator('h2#step-types')).toBeInViewport();

  await page.reload();
  await expect(page.locator('.prose h1')).toHaveText('Steps and targeting');
});

test('an interactive example runs the real SDK in its frame', async ({ page }) => {
  await open(page);
  const example = page.locator('.example').first();
  await expect(example).toBeVisible();
  await example.getByRole('button', { name: 'Run' }).click();

  // The tour runs inside the sandboxed frame, against the frame's own DOM.
  const frame = page.frameLocator('.example__frame').first();
  await expect(frame.locator('.walkloom-tooltip--visible')).toContainText('Start here', {
    timeout: 15_000,
  });
  await expect(frame.locator('svg[data-walkloom-overlay]')).toHaveCount(1);

  // Stepping through works, so this is the engine and not a screenshot.
  await frame.locator('.walkloom-tooltip--visible .walkloom-btn--primary').click();
  await expect(frame.locator('.walkloom-tooltip--visible')).toContainText('Activity');
});

test('an edited example runs the edited code, and reset puts it back', async ({ page }) => {
  await open(page);
  const example = page.locator('.example').first();
  const editor = example.locator('textarea');
  await editor.fill(
    [
      "const tour = new WalkLoom.WalkLoomEngine({ id: 'edited', steps: [",
      "  { target: 'new-project', title: 'Edited title', content: 'From the editor.' },",
      '] });',
      'const ui = new WalkLoom.WalkLoomUI(tour);',
      'await ui.init();',
      'await tour.start();',
    ].join('\n'),
  );
  await example.getByRole('button', { name: 'Run' }).click();
  const frame = page.frameLocator('.example__frame').first();
  await expect(frame.locator('.walkloom-tooltip--visible')).toContainText('Edited title', {
    timeout: 15_000,
  });

  await example.getByRole('button', { name: 'Reset' }).click();
  await expect(editor).toHaveValue(/Start here/);
});

test('a broken example reports the error instead of failing silently', async ({ page }) => {
  await open(page);
  const example = page.locator('.example').first();
  await example.locator('textarea').fill('this is not valid javascript(');
  await example.getByRole('button', { name: 'Run' }).click();
  const frame = page.frameLocator('.example__frame').first();
  await expect(frame.locator('#err')).not.toBeEmpty({ timeout: 15_000 });
});

test('the API reference loads on demand and filters', async ({ page }) => {
  await open(page);
  await navigate(page, 'API reference');
  await expect(page.locator('h1')).toHaveText('API reference');
  await expect(page.locator('#api-count')).toContainText('exports');

  // Generated from the real declarations: a class with its members.
  const engine = page
    .locator('.api-item', { has: page.locator('.api-name', { hasText: 'WalkLoomEngine' }) })
    .first();
  await engine.locator('summary').click();
  await expect(engine.locator('.api-sig')).toContainText('class WalkLoomEngine');
  await expect(engine.locator('.api-members li').first()).toContainText('start');

  await page.locator('#api-query').fill('waitForTarget');
  await expect(page.locator('.api-name')).toHaveCount(1);
  await expect(page.locator('.api-name')).toHaveText('waitForTarget');
});

test('search finds a page and jumps to it', async ({ page }) => {
  await open(page);
  await page.locator('#search').fill('migrating');
  const first = page.locator('.results a').first();
  await expect(first).toBeVisible();
  await first.click();
  await expect(page.locator('.prose h1')).toHaveText('Migrating to WalkLoom');

  // `/` focuses the box, as the docs promise.
  await page.keyboard.press('/');
  await expect(page.locator('#search')).toBeFocused();
});

test('the site tour runs on the documentation page itself', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Take a tour of this page' }).click();
  // Not in a frame this time: the tour is spotlighting the real docs chrome.
  await expect(page.locator('.walkloom-tooltip--visible')).toContainText('This is WalkLoom');
  await expect(page.locator('svg[data-walkloom-overlay]')).toHaveCount(1);
  await page.locator('.walkloom-tooltip--visible .walkloom-btn--primary').click();
  await expect(page.locator('.walkloom-tooltip--visible')).toContainText('The guides');
});

test('works at phone width, with the sidebar behind a button', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto(DOCS);
  await expect(page.locator('.prose h1')).toBeVisible();
  const sidebar = page.locator('#sidebar');
  await expect(sidebar).not.toBeInViewport();

  await page.locator('#menu').click();
  await expect(sidebar).toBeInViewport();
  await sidebar.locator('a', { hasText: 'Recipes' }).click();
  await expect(page.locator('.prose h1')).toHaveText('Recipes');
  await expect(sidebar).not.toBeInViewport(); // closes after navigating

  // No horizontal overflow at this width.
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
});

test('the colour scheme can be switched and is remembered', async ({ page }) => {
  await open(page);
  await page.locator('#theme').click();
  const first = await page.evaluate(() => document.documentElement.dataset.theme);
  expect(first).toMatch(/dark|light/);
  await page.reload();
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe(first);
});

test('has no accessibility violations on a guide or the reference', async ({ page }) => {
  // Two full-page axe scans; on Firefox under a parallel run that can pass the
  // default 30 s budget without anything being wrong.
  test.slow();
  await open(page);
  const guide = await new AxeBuilder({ page }).analyze();
  expect(guide.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);

  await page.goto(`${DOCS}/#/api`);
  await expect(page.locator('#api-count')).toBeVisible();
  const api = await new AxeBuilder({ page }).analyze();
  expect(api.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
});
