import { test, expect, type Page } from '@playwright/test';
import type { FixtureWindow } from './fixture-types';

/** A mock CMS endpoint with ETags, serving whatever `state.docs` holds. */
async function cms(
  page: Page,
  state: { docs: unknown[]; version: number; requests: number; notModified: number },
  // Playwright cannot fulfil a 304 in WebKit; there the conditional request is answered in full.
  can304 = true,
) {
  await page.route('**/cms/tours.json', async (route) => {
    state.requests++;
    const etag = `"v${state.version}"`;
    if (route.request().headers()['if-none-match'] === etag) {
      state.notModified++;
      if (can304) return route.fulfill({ status: 304, headers: { ETag: etag } });
    }
    return route.fulfill({ json: { tours: state.docs }, headers: { ETag: etag } });
  });
}

const welcome = (title: string) => ({
  id: 'welcome',
  steps: [{ type: 'modal', title }],
  triggers: { type: 'auto' },
});

async function open(page: Page) {
  await page.goto('/fixture.html');
  await expect(page.locator('body[data-ready="true"]')).toHaveCount(1);
}

test('a CMS edit reaches the page without a deploy, but never swaps a tour mid-way', async ({
  page,
  browserName,
}) => {
  const state = { docs: [welcome('Welcome v1')], version: 1, requests: 0, notModified: 0 };
  await cms(page, state, browserName !== 'webkit');
  await open(page);
  await page.evaluate(() => localStorage.clear());
  await page.evaluate(async () => {
    const w = window as unknown as FixtureWindow & { created: string[] };
    const { TF, WLContent } = w;
    w.created = [];
    w.content = WLContent.createContent({
      source: WLContent.httpSource({ url: '/cms/tours.json' }),
      pollInterval: 0,
    });
    w.manager = new TF.TourManager();
    WLContent.syncWithManager(w.content, w.manager, (config) => {
      const engine = new TF.WalkLoomEngine({ ...config, persistence: { enabled: false } });
      void new TF.WalkLoomUI(engine).init();
      w.created.push(String((config.steps[0] as { title?: string }).title));
      return engine;
    });
    await w.content.ready;
  });
  const title = page.locator('.walkloom-modal__title');
  await expect(title).toHaveText('Welcome v1');

  state.docs = [welcome('Welcome v2')];
  state.version = 2;
  await page.evaluate(() => (window as unknown as FixtureWindow).content.refresh());
  await page.waitForTimeout(100);
  await expect(title).toHaveText('Welcome v1'); // the user is mid-tour: no swap
  expect(await page.evaluate(() => (window as unknown as { created: string[] }).created)).toEqual([
    'Welcome v1',
  ]);

  await page.locator('.walkloom-modal__btn--primary').click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { created: string[] }).created))
    .toEqual(['Welcome v1', 'Welcome v2']);

  // Unchanged content is asked for conditionally (a 304 where the browser allows mocking one).
  await page.evaluate(() => (window as unknown as FixtureWindow).content.refresh());
  expect(state.notModified).toBe(1);
});

test('the next visit shows cached tours instantly and tabs share one fetch', async ({
  context,
}) => {
  const state = { docs: [welcome('A')], version: 1, requests: 0, notModified: 0 };
  const a = await context.newPage();
  await cms(a, state);
  await open(a);
  await a.evaluate(() => localStorage.clear());
  const start = (page: Page) =>
    page.evaluate(() => {
      const w = window as unknown as FixtureWindow;
      w.content = w.WLContent.createContent({
        source: w.WLContent.httpSource({ url: '/cms/tours.json' }),
        pollInterval: 0,
      });
      // Synchronous read, before any network round trip.
      return w.content.eligible().map((t) => t.steps[0]!.title);
    });
  expect(await start(a)).toEqual([]);
  await a.evaluate(() => (window as unknown as FixtureWindow).content.ready);

  // Second tab: content is there synchronously from the cache.
  const b = await context.newPage();
  const bState = { docs: [welcome('A')], version: 1, requests: 0, notModified: 0 };
  await cms(b, bState);
  await open(b);
  expect(await start(b)).toEqual(['A']);
  await b.evaluate(() => (window as unknown as FixtureWindow).content.ready);
  const bRequests = bState.requests;

  // Tab A fetches an edit; tab B picks it up through storage without a request of its own.
  state.docs = [welcome('B')];
  state.version = 2;
  await a.evaluate(() => (window as unknown as FixtureWindow).content.refresh());
  await expect
    .poll(() =>
      b.evaluate(() =>
        (window as unknown as FixtureWindow).content.eligible().map((t) => t.steps[0]!.title),
      ),
    )
    .toEqual(['B']);
  expect(bState.requests).toBe(bRequests);
});
