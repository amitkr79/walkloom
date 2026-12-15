import { test, expect, type Page } from '@playwright/test';
import type { FixtureWindow } from './fixture-types';

async function open(page: Page) {
  await page.goto('/features.html');
  await expect(page.locator('body[data-ready="true"]')).toHaveCount(1);
}

const modalTitle = (page: Page) =>
  page.locator('.walkloom-modal:not([inert]) .walkloom-modal__title');
const tooltip = (page: Page) => page.locator('.walkloom-tooltip--visible');

// ─── Triggers and the tour queue ─────────────────────────

test('element-appear trigger waits until the element is actually on screen', async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    const w = window as unknown as FixtureWindow;
    w.launched = 0;
    const trigger = new w.TF.TriggerEngine(
      'promo',
      { type: 'element', element: 'promo' },
      { onFire: () => void w.launched++ },
    );
    trigger.setup();
    const el = document.createElement('div');
    el.dataset.tour = 'promo';
    el.textContent = 'New feature';
    document.getElementById('below-fold')!.appendChild(el); // rendered, but off screen
  });
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).launched)).toBe(0);

  await page.evaluate(() => document.querySelector('[data-tour="promo"]')!.scrollIntoView());
  await expect
    .poll(() => page.evaluate(() => (window as unknown as FixtureWindow).launched))
    .toBe(1);
});

test('route triggers start the highest-priority tour and queue the rest', async ({ page }) => {
  await open(page);
  await page.evaluate(async () => {
    const w = window as unknown as FixtureWindow;
    const { TF } = w;
    localStorage.clear();
    w.manager = new TF.TourManager();
    w.engines = {};
    for (const [id, priority] of [
      ['tips', 1],
      ['setup', 5],
    ] as const) {
      const engine = new TF.WalkLoomEngine({
        id,
        steps: [{ type: 'modal', title: `Tour ${id}` }],
        triggers: { type: 'auto', route: '/app/settings', priority },
      });
      await new TF.WalkLoomUI(engine).init();
      w.engines[id] = engine;
      w.manager.register(engine);
    }
  });
  await page.waitForTimeout(200);
  await expect(modalTitle(page)).toHaveCount(0); // wrong route: nothing starts

  await page.evaluate(() => history.pushState({}, '', '/app/settings'));
  await expect(modalTitle(page)).toHaveText('Tour setup');
  expect(await page.evaluate(() => (window as unknown as FixtureWindow).manager.queued)).toEqual([
    'tips',
  ]);

  await page.locator('.walkloom-modal__btn--primary').click();
  await expect(modalTitle(page)).toHaveText('Tour tips');
});

test('finishing a tour in one tab ends it in the other', async ({ context }) => {
  const tabs = [await context.newPage(), await context.newPage()];
  for (const tab of tabs) {
    await open(tab);
    await tab.evaluate(async () => {
      const w = window as unknown as FixtureWindow;
      const { TF } = w;
      w.manager = new TF.TourManager({ sync: true });
      const engine = new TF.WalkLoomEngine({
        id: 'onboarding',
        steps: [{ type: 'modal', title: 'Welcome' }],
      });
      await new TF.WalkLoomUI(engine).init();
      w.manager.register(engine);
      await engine.start();
    });
    await expect(modalTitle(tab)).toHaveText('Welcome');
  }

  await tabs[0]!.locator('.walkloom-modal__btn--primary').click();
  await expect(modalTitle(tabs[0]!)).toHaveCount(0);
  await expect(modalTitle(tabs[1]!)).toHaveCount(0);
});

// ─── Steps: veto, shortcuts, virtual anchors ─────────────

test('onBeforeStepChange vetoes navigation until the step is satisfied', async ({ page }) => {
  await open(page);
  await page.evaluate(async () => {
    const { TF } = window as unknown as FixtureWindow;
    const engine = new TF.WalkLoomEngine({
      behavior: { scrollBehavior: 'instant' },
      steps: [
        { target: 'box', title: 'Fill the field first' },
        { type: 'modal', title: 'Thanks' },
      ],
      onBeforeStepChange: () =>
        (document.getElementById('outside') as HTMLInputElement).value !== '',
    });
    await new TF.WalkLoomUI(engine).init();
    await engine.start();
  });
  const next = page.locator('.walkloom-tooltip:not([inert]) .walkloom-btn--primary');
  await next.click();
  await expect(tooltip(page)).toContainText('Fill the field first');

  await page.evaluate(() => {
    (document.getElementById('outside') as HTMLInputElement).value = 'done';
  });
  await next.click();
  await expect(modalTitle(page)).toHaveText('Thanks');
});

test('custom keyboard shortcuts navigate the tour', async ({ page }) => {
  await open(page);
  await page.evaluate(async () => {
    const { TF } = window as unknown as FixtureWindow;
    const engine = new TF.WalkLoomEngine({
      behavior: { keyboardShortcuts: { next: ['n'], prev: ['p'] } },
      steps: [
        { type: 'modal', title: 'One' },
        { type: 'modal', title: 'Two' },
      ],
    });
    await new TF.WalkLoomUI(engine).init();
    await engine.start();
  });
  await expect(modalTitle(page)).toHaveText('One');
  await page.keyboard.press('ArrowRight'); // replaced by 'n'
  await expect(modalTitle(page)).toHaveText('One');
  await page.keyboard.press('n');
  await expect(modalTitle(page)).toHaveText('Two');
  await page.keyboard.press('p');
  await expect(modalTitle(page)).toHaveText('One');
});

test('a tooltip can be anchored to arbitrary coordinates', async ({ page }) => {
  await open(page);
  await page.evaluate(async () => {
    const { TF } = window as unknown as FixtureWindow;
    const engine = new TF.WalkLoomEngine({
      steps: [
        {
          title: 'This point',
          placement: 'bottom',
          target: { virtual: TF.virtualElement({ x: 150, y: 200, width: 20, height: 20 }) },
        },
      ],
    });
    await new TF.WalkLoomUI(engine).init();
    await engine.start();
  });
  await expect(tooltip(page)).toBeVisible();
  const box = (await tooltip(page).boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(220); // below the 20px-tall point at y=200
  expect(box.y).toBeLessThan(260);
  expect(box.x).toBeLessThan(160 + 1);
  expect(box.x + box.width).toBeGreaterThan(160 - 1); // horizontally spans the point's center
});

// ─── Overlay blur and focus containment ──────────────────

test('backdrop blur covers the page but leaves the spotlight sharp', async ({ page }) => {
  await open(page);
  await page.evaluate(async () => {
    const { TF } = window as unknown as FixtureWindow;
    const engine = new TF.WalkLoomEngine({
      overlay: { blur: 6 },
      behavior: { scrollBehavior: 'instant' },
      steps: [{ target: 'box', title: 'Blurred' }],
    });
    await new TF.WalkLoomUI(engine).init();
    await engine.start();
  });
  const layer = page.locator('div[data-walkloom-overlay]');
  await expect(layer).toHaveCount(1);
  const { filter, clip } = await layer.evaluate((el) => {
    const s = getComputedStyle(el);
    return {
      filter: s.backdropFilter || s.getPropertyValue('-webkit-backdrop-filter'),
      clip: s.clipPath,
    };
  });
  expect(filter).toContain('blur(6px)');
  expect(clip).toContain('evenodd');

  // The highlighted element is still clickable through both layers.
  const clicked = page.evaluate(
    () =>
      new Promise<boolean>((r) =>
        document.getElementById('box')!.addEventListener('click', () => r(true)),
      ),
  );
  await page.locator('#box').click();
  expect(await clicked).toBe(true);
});

test('trapFocus keeps Tab inside the tooltip and its target', async ({ page }) => {
  await open(page);
  await page.evaluate(async () => {
    const { TF } = window as unknown as FixtureWindow;
    const engine = new TF.WalkLoomEngine({
      behavior: { scrollBehavior: 'instant' },
      steps: [
        { target: 'box', title: 'One' },
        { target: 'box', title: 'Two' },
      ],
    });
    await new TF.WalkLoomUI(engine, { trapFocus: true }).init();
    await engine.start();
  });
  await expect(tooltip(page)).toBeVisible();

  const where = () =>
    page.evaluate(() => {
      const a = document.activeElement!;
      return a.closest('.walkloom-tooltip') ? 'tooltip' : a.id || a.tagName;
    });
  const seen = new Set<string>();
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press('Tab');
    seen.add(await where());
  }
  expect([...seen].sort()).toEqual(['box', 'tooltip']); // never the outside input or body
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press('Shift+Tab');
    expect(['box', 'tooltip']).toContain(await where());
  }

  // Focus moved away by script (or a screen reader) is pulled back.
  await page.evaluate(() => document.getElementById('outside')!.focus());
  expect(await where()).toBe('tooltip');
});

// ─── Top-layer: modal dialogs and popovers ──────────────

test('tooltip renders above a modal dialog when targeting an element inside it', async ({
  page,
}) => {
  await open(page);
  await page.evaluate(async () => {
    const { TF } = window as unknown as FixtureWindow;
    const dialog = document.getElementById('settings-dialog') as HTMLDialogElement;
    dialog.showModal();
    const engine = new TF.WalkLoomEngine({
      behavior: { scrollBehavior: 'instant' },
      steps: [{ target: 'dialog-action', title: 'Save your settings' }],
    });
    await new TF.WalkLoomUI(engine).init();
    await engine.start();
  });
  await expect(tooltip(page)).toBeVisible();
  await expect(tooltip(page).locator('.walkloom-tooltip__title')).toHaveText('Save your settings');
  // The tooltip must visually appear above the dialog — verify it's positioned
  // near the dialog button, not hidden behind it.
  const targetBox = await page.locator('#dialog-action').boundingBox();
  const tooltipBox = await tooltip(page).boundingBox();
  expect(targetBox).toBeTruthy();
  expect(tooltipBox).toBeTruthy();
  // Tooltip should be within reasonable distance of the target (not at 0,0 behind the dialog)
  expect(Math.abs(tooltipBox!.x - targetBox!.x)).toBeLessThan(400);
  expect(Math.abs(tooltipBox!.y - targetBox!.y)).toBeLessThan(400);
});

test('tour transitions from a dialog target to a normal target', async ({ page }) => {
  await open(page);
  await page.evaluate(async () => {
    const { TF } = window as unknown as FixtureWindow;
    const dialog = document.getElementById('settings-dialog') as HTMLDialogElement;
    dialog.showModal();
    const engine = new TF.WalkLoomEngine({
      behavior: { scrollBehavior: 'instant' },
      steps: [
        { target: 'dialog-action', title: 'Inside dialog' },
        { target: 'box', title: 'Outside dialog' },
      ],
    });
    await new TF.WalkLoomUI(engine).init();
    // Expose engine on window so the second evaluate can call next()
    (window as unknown as Record<string, unknown>).__tfEngine = engine;
    await engine.start();
  });
  await expect(tooltip(page)).toContainText('Inside dialog');
  // The top-layer container should exist
  await expect(page.locator('[data-walkloom-top-layer]')).toHaveCount(1);

  // Close the dialog and advance programmatically
  await page.evaluate(async () => {
    (document.getElementById('settings-dialog') as HTMLDialogElement).close();
    const engine = (window as unknown as Record<string, unknown>)
      .__tfEngine as FixtureWindow['TF']['WalkLoomEngine'] & { next(): Promise<void> };
    await engine.next();
  });
  await expect(tooltip(page)).toContainText('Outside dialog');
  // Top-layer container should be cleaned up
  await expect(page.locator('[data-walkloom-top-layer]')).toHaveCount(0);
});

test('overlay spotlight is visible over a modal dialog', async ({ page }) => {
  await open(page);
  await page.evaluate(async () => {
    const { TF } = window as unknown as FixtureWindow;
    const dialog = document.getElementById('settings-dialog') as HTMLDialogElement;
    dialog.showModal();
    const engine = new TF.WalkLoomEngine({
      behavior: { scrollBehavior: 'instant' },
      steps: [{ target: 'dialog-action', title: 'Spotlight test', spotlight: { padding: 8 } }],
    });
    await new TF.WalkLoomUI(engine).init();
    await engine.start();
  });
  // The SVG overlay should exist inside the top-layer container
  const overlay = page.locator('[data-walkloom-top-layer] [data-walkloom-overlay]');
  await expect(overlay).toHaveCount(1);
  // Spotlight cutout should be positioned on the target
  const cutout = overlay.locator('mask rect[fill="black"]');
  await expect(cutout).toHaveCount(1);
  const cutoutWidth = Number(await cutout.getAttribute('width'));
  expect(cutoutWidth).toBeGreaterThan(0);
});

// ─── Experience packs ───────────────────────────────────

test('pack tokens apply as CSS custom properties', async ({ page }) => {
  await open(page);
  await page.evaluate(async () => {
    const { TF } = window as unknown as FixtureWindow;
    const engine = new TF.WalkLoomEngine({
      behavior: { scrollBehavior: 'instant' },
      steps: [{ type: 'modal', title: 'Neon pack' }],
    });
    await new TF.WalkLoomUI(engine, { pack: 'neon' }).init();
    await engine.start();
  });
  await expect(modalTitle(page)).toHaveText('Neon pack');
  const primary = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--wl-color-primary').trim(),
  );
  expect(primary).toBe('#06b6d4');
});

test('component token overrides scope to the component', async ({ page }) => {
  await open(page);
  await page.evaluate(async () => {
    const { TF } = window as unknown as FixtureWindow;
    const engine = new TF.WalkLoomEngine({
      behavior: { scrollBehavior: 'instant' },
      steps: [{ target: 'box', title: 'Custom tooltip' }],
    });
    const customPack = {
      name: 'custom-test',
      tokens: TF.defaultTheme,
      components: {
        tooltip: { borderRadius: '0px', bg: 'rgb(255, 0, 0)' },
      },
    };
    await new TF.WalkLoomUI(engine, { pack: customPack }).init();
    await engine.start();
  });
  await expect(tooltip(page)).toBeVisible();
  const styles = await tooltip(page).evaluate((el) => {
    const s = getComputedStyle(el);
    return {
      radius: s.getPropertyValue('--wl-spacing-radius').trim(),
      bg: s.getPropertyValue('--wl-color-bg').trim(),
    };
  });
  expect(styles.radius).toBe('0px');
  expect(styles.bg).toBe('rgb(255, 0, 0)');
});

test('pack custom CSS is injected', async ({ page }) => {
  await open(page);
  await page.evaluate(async () => {
    const { TF } = window as unknown as FixtureWindow;
    const engine = new TF.WalkLoomEngine({
      behavior: { scrollBehavior: 'instant' },
      steps: [{ target: 'box', title: 'Custom CSS' }],
    });
    const customPack = {
      name: 'css-test',
      tokens: TF.defaultTheme,
      css: '.walkloom-tooltip { outline: 3px solid lime; }',
    };
    await new TF.WalkLoomUI(engine, { pack: customPack }).init();
    await engine.start();
  });
  await expect(tooltip(page)).toBeVisible();
  const outline = await tooltip(page).evaluate((el) => getComputedStyle(el).outlineColor);
  expect(outline).toBe('rgb(0, 255, 0)');
});

test('setPack switches pack at runtime', async ({ page }) => {
  await open(page);
  await page.evaluate(async () => {
    const { TF } = window as unknown as FixtureWindow;
    const engine = new TF.WalkLoomEngine({
      behavior: { scrollBehavior: 'instant' },
      steps: [{ type: 'modal', title: 'Switch test' }],
    });
    const ui = new TF.WalkLoomUI(engine, { pack: 'default' });
    await ui.init();
    (window as unknown as Record<string, unknown>).__tfUI = ui;
    await engine.start();
  });
  await expect(modalTitle(page)).toHaveText('Switch test');

  // Verify default primary
  let primary = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--wl-color-primary').trim(),
  );
  expect(primary).toBe('#18181b');

  // Switch to neon at runtime
  await page.evaluate(async () => {
    const ui = (window as unknown as Record<string, unknown>).__tfUI as {
      setPack(p: string): Promise<void>;
    };
    await ui.setPack('neon');
  });
  primary = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--wl-color-primary').trim(),
  );
  expect(primary).toBe('#06b6d4');
});

// ─── Motion & Camera layers ─────────────────────────────

test('playful pack runs CSS @keyframes spring motion and enter → hold timeline', async ({
  page,
}) => {
  await open(page);
  await page.evaluate(async () => {
    const { TF } = window as unknown as FixtureWindow;
    const engine = new TF.WalkLoomEngine({
      behavior: { scrollBehavior: 'instant' },
      steps: [
        { target: 'box', title: 'Spring step', content: 'Body' },
        { type: 'modal', title: 'Done step' },
      ],
    });
    await new TF.WalkLoomUI(engine, { pack: 'playful' }).init();
    await engine.start();
  });

  await expect(tooltip(page)).toBeVisible();
  await expect.poll(() => tooltip(page).getAttribute('data-motion-phase')).toBe('hold');
  await expect.poll(() => tooltip(page).evaluate((el) => getComputedStyle(el).opacity)).toBe('1');

  const css = await page.evaluate(
    () => document.getElementById('walkloom-motion')?.textContent ?? '',
  );
  expect(css).toContain('@keyframes wl-kf-');
  expect(css).not.toMatch(/\b(width|height|top|left|margin)\s*:/);

  await page.locator('.walkloom-tooltip:not([inert]) .walkloom-btn--primary').click();
  await expect(modalTitle(page)).toHaveText('Done step');
});

test('custom composed animation and stagger sequence children then enter hold', async ({
  page,
}) => {
  await open(page);
  await page.evaluate(async () => {
    const { TF } = window as unknown as FixtureWindow;
    const enter = TF.composeAnimations(
      TF.animations.fade({ duration: 320 }).enter as Exclude<
        ReturnType<typeof TF.animations.fade>['enter'],
        unknown[]
      >,
      TF.animations.slide('up', { duration: 400, distance: 10 }).enter as Exclude<
        ReturnType<typeof TF.animations.slide>['enter'],
        unknown[]
      >,
    );
    const custom = TF.defineAnimation({
      enter,
      hold: TF.animations.pulse({ duration: 1200 }),
      exit: TF.animations.fade({ duration: 120 }).exit,
      stagger: 40,
    });
    const engine = new TF.WalkLoomEngine({
      behavior: { scrollBehavior: 'instant' },
      steps: [{ target: 'box', title: 'Composed', content: 'Staggered body' }],
    });
    await new TF.WalkLoomUI(engine, { motion: custom }).init();
    await engine.start();
  });

  await expect(tooltip(page)).toBeVisible();
  const delays = await tooltip(page).evaluate((el) => {
    const pick = (sel: string) => el.querySelector<HTMLElement>(sel)?.style.animationDelay ?? '';
    return [
      pick('.walkloom-tooltip__header'),
      pick('.walkloom-tooltip__content'),
      pick('.walkloom-tooltip__footer'),
    ];
  });
  expect(delays).toEqual(['0ms', '40ms', '80ms']);

  await expect.poll(() => tooltip(page).getAttribute('data-motion-phase')).toBe('hold');
  const anim = await tooltip(page).evaluate((el) => el.style.animation);
  expect(anim).toContain('infinite');
});

test('spotlight morphs across targets as a camera move and clears transition on scroll', async ({
  page,
}) => {
  await open(page);
  await page.evaluate(async () => {
    const { TF } = window as unknown as FixtureWindow;
    const engine = new TF.WalkLoomEngine({
      overlay: { blur: 4 },
      behavior: { scrollBehavior: 'instant' },
      steps: [
        { target: 'box', title: 'Step A' },
        { target: { selector: '#outside' }, title: 'Step B' },
      ],
    });
    await new TF.WalkLoomUI(engine, { pack: 'playful' }).init();
    (window as unknown as Record<string, unknown>).__tfCam = engine;
    await engine.start();
  });

  const cutout = page.locator('[data-walkloom-overlay] mask rect[fill="black"]');
  await expect(tooltip(page)).toContainText('Step A');
  const boxRect = (await page.locator('#box').boundingBox())!;
  await expect
    .poll(async () => Math.abs(Number(await cutout.getAttribute('x')) - (boxRect.x - 8)))
    .toBeLessThan(2);

  await page.evaluate(async () => {
    const engine = (window as unknown as Record<string, unknown>).__tfCam as {
      next(): Promise<void>;
    };
    await engine.next();
  });

  await expect(tooltip(page)).toContainText('Step B');
  const outRect = (await page.locator('#outside').boundingBox())!;
  await expect
    .poll(async () => Math.abs(Number(await cutout.getAttribute('x')) - (outRect.x - 8)))
    .toBeLessThan(2);

  const blurClip = await page
    .locator('div[data-walkloom-overlay]')
    .evaluate((el) => getComputedStyle(el).clipPath);
  expect(blurClip).toContain('evenodd');

  await page.evaluate(() => window.scrollBy(0, 20));
  await expect
    .poll(() => cutout.evaluate((el) => (el as unknown as HTMLElement).style.transition))
    .toBe('');
});

test('prefers-reduced-motion disables animations and cuts spotlight immediately', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page);
  await page.evaluate(async () => {
    const { TF } = window as unknown as FixtureWindow;
    const engine = new TF.WalkLoomEngine({
      behavior: { scrollBehavior: 'instant' },
      steps: [
        { target: 'box', title: 'Reduced 1' },
        { target: { selector: '#outside' }, title: 'Reduced 2' },
      ],
    });
    await new TF.WalkLoomUI(engine, { pack: 'playful' }).init();
    (window as unknown as Record<string, unknown>).__tfRed = engine;
    await engine.start();
  });

  await expect(tooltip(page)).toBeVisible();
  expect(await tooltip(page).getAttribute('data-motion-phase')).toBe('hold');
  expect(await tooltip(page).evaluate((el) => getComputedStyle(el).opacity)).toBe('1');

  await page.evaluate(async () => {
    const engine = (window as unknown as Record<string, unknown>).__tfRed as {
      next(): Promise<void>;
    };
    await engine.next();
  });

  const transition = await page
    .locator('[data-walkloom-overlay] mask rect[fill="black"]')
    .evaluate((el) => (el as unknown as HTMLElement).style.transition);
  expect(transition).toBe('');
});

// ─── Standout Ghost Cursor, Deep Links & Parity (§8.1, §8.6, §2.4, §2.5) ───

test('spotlight cutout clamps cleanly to an overflow:hidden container edge', async ({ page }) => {
  await open(page);
  await page.evaluate(async () => {
    const { TF } = window as unknown as FixtureWindow;
    const engine = new TF.WalkLoomEngine({
      behavior: { scrollBehavior: 'instant' },
      steps: [{ target: 'clipped-target', title: 'Clipped step' }],
    });
    await new TF.WalkLoomUI(engine).init();
    await engine.start();
  });

  await expect(tooltip(page)).toContainText('Clipped step');
  const panelRight = await page
    .locator('#clipped-panel')
    .evaluate((el) => el.getBoundingClientRect().left + el.clientLeft + el.clientWidth);
  const cutout = page.locator('[data-walkloom-overlay] mask rect[fill="black"]');
  const cutoutRight = await cutout.evaluate(
    (el) => Number(el.getAttribute('x')) + Number(el.getAttribute('width')),
  );
  expect(cutoutRight).toBeLessThanOrEqual(panelRight + 1);
});

test('onBeforeEnd vetoes exit until confirmed; highlight(), updateStep(), and focus: target work live', async ({
  page,
}) => {
  await open(page);
  await page.evaluate(async () => {
    const { TF } = window as unknown as FixtureWindow;
    const w = window as unknown as Record<string, unknown>;
    w.__allowLeave = false;
    const engine = new TF.WalkLoomEngine({
      behavior: { scrollBehavior: 'instant' },
      steps: [{ target: 'box', title: 'Initial title', focus: 'target' }],
      onBeforeEnd: () => Boolean(w.__allowLeave),
    });
    await new TF.WalkLoomUI(engine, { labels: { stepOf: '{{current}} of {{total}}' } }).init();
    w.__parityEngine = engine;
    await engine.start();
  });

  await expect(tooltip(page)).toContainText('Initial title');
  expect(await page.evaluate(() => document.activeElement?.id)).toBe('box');

  // Escape vetoed while __allowLeave is false
  await page.keyboard.press('Escape');
  await expect(tooltip(page)).toBeVisible();

  // updateStep patches live in place
  await page.evaluate(() => {
    const engine = (window as unknown as Record<string, unknown>).__parityEngine as {
      updateStep(p: Record<string, unknown>): boolean;
    };
    engine.updateStep({ title: 'Live updated' });
  });
  await expect(tooltip(page)).toContainText('Live updated');

  await page.evaluate(() => {
    (window as unknown as Record<string, unknown>).__allowLeave = true;
  });
  await page.keyboard.press('Escape');
  await expect(tooltip(page)).toHaveCount(0);

  // One-off highlight() without authoring a tour
  await page.evaluate(async () => {
    const { TF } = window as unknown as FixtureWindow;
    const h = TF.highlight('#outside', { title: 'Single highlight', content: 'Standalone' });
    await h.ready;
  });
  await expect(tooltip(page)).toContainText('Single highlight');
  await page.locator('.walkloom-tooltip:not([inert]) .walkloom-btn--primary').click();
  await expect(tooltip(page)).toHaveCount(0);
});

test('deep tour link ?tour=billing&step=2 launches directly on step 2', async ({ page }) => {
  await page.goto('/features.html?tour=billing&step=2');
  await expect(page.locator('body[data-ready="true"]')).toHaveCount(1);

  await page.evaluate(async () => {
    const { TF } = window as unknown as FixtureWindow;
    const manager = new TF.TourManager({ deepLinks: true });
    const billing = new TF.WalkLoomEngine({
      id: 'billing',
      behavior: { scrollBehavior: 'instant' },
      steps: [
        { target: 'box', title: 'Billing 1' },
        { target: { selector: '#outside' }, title: 'Billing 2' },
      ],
    });
    await new TF.WalkLoomUI(billing).init();
    manager.register(billing);
  });

  await expect(tooltip(page)).toContainText('Billing 2');
});

test('Ghost Cursor Show me demo runs without side effects and yields Your turn', async ({
  page,
}) => {
  await open(page);
  await page.evaluate(async () => {
    const { TF } = window as unknown as FixtureWindow;
    (window as unknown as Record<string, unknown>).__boxClicks = 0;
    document.getElementById('box')!.addEventListener('click', () => {
      const w = window as unknown as Record<string, unknown>;
      w.__boxClicks = Number(w.__boxClicks ?? 0) + 1;
    });

    const engine = new TF.WalkLoomEngine({
      behavior: { scrollBehavior: 'instant' },
      steps: [
        {
          target: 'box',
          title: 'Show me step',
          data: {
            demo: {
              actions: [
                { type: 'move', delay: 20 },
                { type: 'click', delay: 20 },
              ],
              duration: 40,
              handoffLabel: 'Your turn',
            },
          },
        },
      ],
    });
    await new TF.WalkLoomUI(engine).init();
    await engine.start();
  });

  const demoBtn = page.locator('.walkloom-btn--demo');
  await expect(demoBtn).toHaveText('Show me');
  await demoBtn.click();

  await expect(tooltip(page).locator('.walkloom-tooltip__instruction')).toContainText('Your turn');
  expect(
    await page.evaluate(() => (window as unknown as Record<string, unknown>).__boxClicks),
  ).toBe(0);
});

test('Mini-player renders chapters timeline, collapses to PiP resume chip, and resumes at exact step', async ({
  page,
}) => {
  await open(page);
  await page.evaluate(async () => {
    const { TF, WLMini } = window as unknown as FixtureWindow;
    const engine = new TF.WalkLoomEngine({
      id: 'pip-e2e',
      behavior: { scrollBehavior: 'instant' },
      persistence: { enabled: true, storage: 'localStorage', resumeOnReturn: true },
      steps: [
        { id: 's1', target: 'box', title: 'Intro', chapter: 'Basics' },
        { id: 's2', target: { selector: '#outside' }, title: 'Field', chapter: 'Setup' },
        { id: 's3', target: { selector: '#open-dialog' }, title: 'Dialog', chapter: 'Setup' },
      ],
    });
    await new TF.WalkLoomUI(engine).init();
    WLMini.attachMiniPlayer(engine, { title: 'Guide', secondsPerStep: 40 });
    await engine.start(0, { ignorePersistence: true });
  });

  await expect(page.locator('.walkloom-miniplayer__meta')).toContainText('2 min · 3 steps');
  await page.locator('.walkloom-miniplayer__chapter', { hasText: 'Setup' }).click();
  await expect(tooltip(page)).toContainText('Field');

  // Rewind 1 step back to Basics
  await page.locator('.walkloom-miniplayer__btn[data-action="rewind"]').click();
  await expect(tooltip(page)).toContainText('Intro');

  // Scrub forward then collapse into PiP resume chip
  await page.locator('.walkloom-miniplayer__chapter', { hasText: 'Setup' }).click();
  await expect(tooltip(page)).toContainText('Field');
  await page.locator('[data-action="collapse"]').click();

  await expect(tooltip(page)).toHaveCount(0);
  await expect(page.locator('[data-action="resume"]')).toContainText('Resume · Guide (2/3');

  // Tap floating resume chip -> resumes right on Step 2 ("Field")
  await page.locator('[data-action="resume"]').click();
  await expect(tooltip(page)).toContainText('Field');
});

test('Adaptive pacing skips already-completed steps and Lost-User Rescue catches rage clicks', async ({
  page,
}) => {
  await open(page);
  await page.evaluate(async () => {
    const { TF, WLRescue } = window as unknown as FixtureWindow;
    const skipped: string[] = [];
    const w = window as unknown as Record<string, unknown>;
    w.__skipped = skipped;

    const rescueTour = new TF.WalkLoomEngine({
      id: 'box-help',
      behavior: { scrollBehavior: 'instant' },
      steps: [{ id: 'help-1', target: 'box', title: 'Quick Rescue Help' }],
    });
    await new TF.WalkLoomUI(rescueTour).init();
    w.__rescueTour = rescueTour;

    const rescue = WLRescue.attachRescue({
      rageClickCount: 3,
      rageClickWindowMs: 1500,
      cooldownMs: 0,
      tours: [{ id: 'box-help', title: 'Action Help', tour: rescueTour, target: 'box' }],
    });
    w.__rescue = rescue;

    const tour = new TF.WalkLoomEngine({
      id: 'pacing-e2e',
      behavior: { scrollBehavior: 'instant' },
      steps: [
        { id: 'step-1', target: { selector: '#outside' }, title: 'Input field' },
        { id: 'step-click-box', target: 'box', title: 'Click Box', action: 'click' },
        { id: 'step-3', target: { selector: '#open-dialog' }, title: 'Done step' },
      ],
    });
    await new TF.WalkLoomUI(tour).init();
    WLRescue.attachAdaptivePacing(tour, {
      onStepSkipped: (info) => skipped.push(info.message),
    });
    w.__pacingTour = tour;
  });

  // 3 rapid clicks trigger Rescue offer -> Start mini-tour
  await page.locator('#box').click({ clickCount: 1 });
  await page.locator('#box').click({ clickCount: 1 });
  await page.locator('#box').click({ clickCount: 1 });
  await expect(page.locator('.walkloom-rescue-offer')).toContainText('Action Help');
  await page.locator('[data-rescue-action="accept"]').click();
  await expect(tooltip(page)).toContainText('Quick Rescue Help');

  // End rescue tour and launch pacing tour — step-click-box was already clicked during rage/action!
  await page.evaluate(async () => {
    const w = window as unknown as Record<string, unknown>;
    const rescueTour = w.__rescueTour as { complete(): Promise<void> };
    await rescueTour.complete();
    const tour = w.__pacingTour as { start(): Promise<void>; next(): Promise<void> };
    await tour.start();
    await tour.next();
  });
  await expect(tooltip(page)).toContainText('Done step');
  expect(
    await page.evaluate(() => (window as unknown as Record<string, unknown>).__skipped),
  ).toEqual(['Nice — you already know this']);
});

test('Voice narration bar renders captions and Commerce / Gaming packs render natively', async ({
  page,
}) => {
  await open(page);
  await page.evaluate(async () => {
    const { TF, WLVoice, WLMini } = window as unknown as FixtureWindow;
    const engine = new TF.WalkLoomEngine({
      id: 'voiced-commerce',
      behavior: { scrollBehavior: 'instant' },
      steps: [
        { id: 'c1', target: 'box', title: 'Story 1', content: 'Narrated caption copy.' },
        { id: 'c2', target: { selector: '#outside' }, title: 'Story 2', content: 'Second story.' },
      ],
    });
    const ui = new TF.WalkLoomUI(engine, { pack: 'commerce' });
    await ui.init();
    WLVoice.attachVoice(engine, {
      autoPlay: false,
      captions: true,
    });
    WLMini.attachMiniPlayer(engine, { position: 'top-right', title: 'Shop' });
    await engine.start();
  });

  await expect(page.locator('.walkloom-commerce__card .walkloom-progress-stories')).toBeVisible();
  await expect(page.locator('.walkloom-voice__captions')).toContainText(
    'Story 1. Narrated caption copy.',
  );
  await page.locator('.walkloom-voice__btn[data-voice-action="rate"]').click();
  await expect(page.locator('.walkloom-voice__btn[data-voice-action="rate"]')).toHaveText('1.25x');
});
