import { test, expect, type Page } from '@playwright/test';
import type { FixtureWindow } from './fixture-types';

/** Roadmap §2.2 interaction control and §2.3 element lifecycle, in real browsers. */

type W = FixtureWindow & { hits: string[]; tf: { changed: number; shown: number } };

async function open(page: Page) {
  await page.goto('/features.html');
  await expect(page.locator('body[data-ready="true"]')).toHaveCount(1);
}

const tooltip = (page: Page) => page.locator('.walkloom-tooltip--visible');
const hits = (page: Page) => page.evaluate(() => (window as unknown as W).hits);

/** A button pinned top-right (clear of the tooltip) that records its clicks. */
async function addCorner(page: Page, id: string) {
  await page.evaluate((id) => {
    const w = window as unknown as W;
    w.hits ??= [];
    const b = document.createElement('button');
    b.id = id;
    b.type = 'button';
    b.textContent = id;
    b.style.cssText = 'position:fixed;top:4px;right:8px;z-index:1;padding:8px';
    b.addEventListener('click', () => w.hits.push(id));
    document.body.appendChild(b);
  }, id);
}

async function clickCenter(page: Page, selector: string) {
  const box = (await page.locator(selector).boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

test('allowedElements are clickable through the overlay; other page elements are not', async ({
  page,
}) => {
  await open(page);
  await page.evaluate(async () => {
    const { TF } = window as unknown as W;
    const engine = new TF.WalkLoomEngine({
      animation: { duration: 0 },
      behavior: { scrollBehavior: 'instant' },
      steps: [{ target: 'box', title: 'Menu', allowedElements: '#menu' }],
    });
    await new TF.WalkLoomUI(engine).init();
    await engine.start();
  });
  await expect(tooltip(page)).toBeVisible();
  // Added after the step started, like a dropdown the target opens.
  await addCorner(page, 'menu');
  await addCorner(page, 'blocked');
  await page.evaluate(() => (document.getElementById('blocked')!.style.top = '60px'));

  await expect
    .poll(async () => (await page.locator('#menu').click(), hits(page)))
    .toContain('menu');
  await clickCenter(page, '#blocked');
  await page.waitForTimeout(100);
  expect(await hits(page)).not.toContain('blocked');
});

test('a vetoed click never reaches document or body listeners', async ({ page }) => {
  await open(page);
  await page.evaluate(async () => {
    const w = window as unknown as W;
    w.hits = [];
    const box = document.getElementById('box')!;
    document.addEventListener('click', () => w.hits.push('document'));
    document.body.addEventListener('click', () => w.hits.push('body'));
    box.addEventListener('click', () => w.hits.push('box'));
    const engine = new w.TF.WalkLoomEngine({
      animation: { duration: 0 },
      behavior: { scrollBehavior: 'instant' },
      steps: [
        {
          target: 'box',
          title: 'Veto',
          onInteraction: (e) => !(e.type === 'click' && (e.target as Element).id === 'box'),
        },
      ],
    });
    await new w.TF.WalkLoomUI(engine).init();
    await engine.start();
  });
  await expect(tooltip(page)).toBeVisible();
  await clickCenter(page, '#box');
  await page.waitForTimeout(100);
  expect(await hits(page)).toEqual([]);

  // The tour's own buttons are not page interactions.
  await tooltip(page).locator('.walkloom-btn--primary').click();
  await expect(tooltip(page)).toHaveCount(0);
});

test('blockTargetInteraction: true blocks clicks, Enter and Space on the target', async ({
  page,
}) => {
  await open(page);
  await page.evaluate(async () => {
    const w = window as unknown as W;
    w.hits = [];
    document.getElementById('box')!.addEventListener('click', () => w.hits.push('box'));
    const engine = new w.TF.WalkLoomEngine({
      animation: { duration: 0 },
      behavior: { scrollBehavior: 'instant' },
      steps: [{ target: 'box', title: 'Look, do not touch', blockTargetInteraction: true }],
    });
    await new w.TF.WalkLoomUI(engine).init();
    await engine.start();
  });
  await expect(tooltip(page)).toBeVisible();
  await clickCenter(page, '#box');
  await page.locator('#box').focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Space');
  await page.waitForTimeout(100);
  expect(await hits(page)).toEqual([]);
});

test('allowPageInteraction keeps the overlay visible but the page usable', async ({ page }) => {
  await open(page);
  await page.evaluate(async () => {
    const { TF } = window as unknown as W;
    const engine = new TF.WalkLoomEngine({
      animation: { duration: 0 },
      behavior: { scrollBehavior: 'instant' },
      steps: [{ target: 'box', title: 'Free', allowPageInteraction: true }],
    });
    await new TF.WalkLoomUI(engine).init();
    await engine.start();
  });
  await expect(tooltip(page)).toBeVisible();
  await addCorner(page, 'anywhere');
  await page.locator('#anywhere').click();
  expect(await hits(page)).toContain('anywhere');
  const opacity = await page
    .locator('svg[data-walkloom-overlay]')
    .evaluate((el) => getComputedStyle(el).opacity);
  expect(opacity).toBe('1');
});

test('tooltip stays attached to a target re-rendered every 200 ms', async ({ page }) => {
  await open(page);
  await page.evaluate(async () => {
    const w = window as unknown as W;
    const list = document.createElement('ul');
    list.style.cssText = 'position:fixed;top:120px;left:40px;margin:0;padding:0;list-style:none';
    document.body.appendChild(list);
    let n = 0;
    const render = () => {
      // React-style: replace the nodes rather than patch them.
      list.replaceChildren(
        ...['a', 'b', 'c'].map((k) => {
          const li = document.createElement('li');
          li.textContent = `${k} ${n}`;
          li.style.padding = '6px';
          if (k === 'b') li.dataset.tour = 'row';
          return li;
        }),
      );
      n++;
    };
    render();
    setInterval(render, 200);

    w.tf = { changed: 0, shown: 0 };
    const engine = new w.TF.WalkLoomEngine({
      animation: { duration: 0 },
      behavior: { scrollBehavior: 'instant' },
      steps: [{ target: 'row', title: 'Live row', placement: 'right' }],
    });
    engine.on('target:changed', () => w.tf.changed++);
    engine.on('step:show', () => w.tf.shown++);
    await new w.TF.WalkLoomUI(engine).init();
    await engine.start();
  });
  await expect(tooltip(page)).toBeVisible();
  await page.waitForTimeout(900);

  const stats = await page.evaluate(() => (window as unknown as W).tf);
  expect(stats.changed).toBeGreaterThanOrEqual(3);
  expect(stats.shown).toBe(1);

  // Never hidden across swaps: sample the tooltip every frame for ~1 s.
  const hiddenFrames = await page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const tip = document.querySelector<HTMLElement>('.walkloom-tooltip--visible')!;
        let hidden = 0;
        let frames = 0;
        const tick = () => {
          if (!tip.isConnected || getComputedStyle(tip).visibility === 'hidden') hidden++;
          if (++frames < 60) requestAnimationFrame(tick);
          else resolve(hidden);
        };
        requestAnimationFrame(tick);
      }),
  );
  expect(hiddenFrames).toBe(0);

  // Still pointing at the live row. Measured synchronously: the row is
  // replaced every 200 ms, so a locator could resolve a node about to detach.
  const { row, tip } = await page.evaluate(() => ({
    row: document.querySelector('[data-tour="row"]')!.getBoundingClientRect().toJSON(),
    tip: document.querySelector('.walkloom-tooltip--visible')!.getBoundingClientRect().toJSON(),
  }));
  expect(Math.abs(tip.y - row.y)).toBeLessThan(80);
  expect(tip.x).toBeGreaterThan(row.x);
});

test('waitForRemoved advances when the target closes', async ({ page }) => {
  await open(page);
  await page.evaluate(async () => {
    const { TF } = window as unknown as W;
    const panel = document.createElement('div');
    panel.dataset.tour = 'panel';
    panel.textContent = 'Temporary panel';
    panel.style.cssText = 'position:fixed;top:120px;left:40px;padding:12px;background:#eee';
    document.body.appendChild(panel);
    const engine = new TF.WalkLoomEngine({
      animation: { duration: 0 },
      behavior: { scrollBehavior: 'instant' },
      steps: [
        { target: 'panel', title: 'Close the panel', waitForRemoved: Infinity },
        { target: 'box', title: 'After' },
      ],
    });
    await new TF.WalkLoomUI(engine).init();
    await engine.start();
  });
  await expect(tooltip(page)).toContainText('Close the panel');
  await page.evaluate(() => document.querySelector('[data-tour="panel"]')!.remove());
  await expect(tooltip(page)).toContainText('After');
});
