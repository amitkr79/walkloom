import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import type { FixtureWindow } from './fixture-types';

/**
 * Phase 2 completion: positioned / sub-step / form modals, the enriched
 * checklist, the custom class prefix and the cinematic pack, in real browsers.
 */

async function open(page: Page) {
  await page.goto('/features.html');
  await expect(page.locator('body[data-ready="true"]')).toHaveCount(1);
}

const modal = (page: Page) => page.locator('.walkloom-modal:not([inert])');
const panel = (page: Page) => page.locator('.walkloom-modal:not([inert]) .walkloom-modal__content');
const modalTitle = (page: Page) =>
  page.locator('.walkloom-modal:not([inert]) .walkloom-modal__title');
const primary = (page: Page) =>
  page.locator('.walkloom-modal:not([inert]) .walkloom-modal__btn--primary');
const tooltip = (page: Page) => page.locator('.walkloom-tooltip--visible');

// ─── 2.2 Modal variants ──────────────────────────────────

test('a positioned modal docks to its anchor and leaves the page clickable', async ({ page }) => {
  await open(page);
  await page.evaluate(async () => {
    const { TF } = window as unknown as FixtureWindow;
    (window as unknown as { ctaClicks: number }).ctaClicks = 0;
    document
      .getElementById('box')!
      .addEventListener(
        'click',
        () => void (window as unknown as { ctaClicks: number }).ctaClicks++,
      );
    const engine = new TF.WalkLoomEngine({
      steps: [
        {
          type: 'modal',
          title: 'Saved views',
          content: 'Pin the filters you use daily.',
          data: { variant: 'positioned', anchor: 'bottom-end' },
        },
      ],
    });
    await new TF.WalkLoomUI(engine).init();
    await engine.start();
  });

  await expect(modalTitle(page)).toHaveText('Saved views');
  await expect(modal(page)).toHaveAttribute('data-variant', 'positioned');
  await expect(modal(page)).toHaveAttribute('data-anchor', 'bottom-end');
  // A non-modal dialog must not claim aria-modal.
  await expect(panel(page)).toHaveAttribute('aria-modal', 'false');

  // The backdrop is click-through, so the app underneath still works.
  await page.locator('#box').click();
  expect(await page.evaluate(() => (window as unknown as { ctaClicks: number }).ctaClicks)).toBe(1);

  // The panel is docked, not centred.
  const box = (await panel(page).boundingBox())!;
  const viewport = page.viewportSize()!;
  expect(box.y + box.height).toBeGreaterThan(viewport.height * 0.6);
});

test('a centered modal keeps aria-modal and blocks the page', async ({ page }) => {
  await open(page);
  await page.evaluate(async () => {
    const { TF } = window as unknown as FixtureWindow;
    const engine = new TF.WalkLoomEngine({
      steps: [{ type: 'modal', title: 'Welcome', content: 'Centered by default.' }],
    });
    await new TF.WalkLoomUI(engine).init();
    await engine.start();
  });

  await expect(modal(page)).toHaveAttribute('data-variant', 'centered');
  await expect(panel(page)).toHaveAttribute('aria-modal', 'true');
  await expect(panel(page)).toHaveAttribute('role', 'dialog');
});

test('modal sub-steps advance inside one modal before the tour moves on', async ({ page }) => {
  await open(page);
  await page.evaluate(async () => {
    const { TF } = window as unknown as FixtureWindow;
    const engine = new TF.WalkLoomEngine({
      behavior: { scrollBehavior: 'instant' },
      steps: [
        {
          type: 'modal',
          title: 'Overview',
          data: {
            subSteps: [
              { title: 'Pane one', content: 'First' },
              { title: 'Pane two', content: 'Second' },
            ],
          },
        },
        { target: 'box', title: 'Next tour step' },
      ],
    });
    await new TF.WalkLoomUI(engine).init();
    await engine.start();
  });

  await expect(modalTitle(page)).toHaveText('Pane one');
  await primary(page).click();
  await expect(modalTitle(page)).toHaveText('Pane two');
  // Still the same tour step: the tooltip has not appeared.
  await expect(tooltip(page)).toHaveCount(0);

  await primary(page).click();
  await expect(tooltip(page)).toBeVisible();
  await expect(tooltip(page).locator('.walkloom-tooltip__title')).toHaveText('Next tour step');
});

test('a modal form collects input and blocks Next until it is valid', async ({ page }) => {
  await open(page);
  await page.evaluate(async () => {
    const { TF } = window as unknown as FixtureWindow;
    const w = window as unknown as { submitted: unknown };
    const engine = new TF.WalkLoomEngine({
      steps: [
        {
          type: 'modal',
          title: 'About you',
          data: {
            fields: [
              { name: 'role', label: 'Your role', required: true },
              { name: 'digest', label: 'Weekly digest', type: 'checkbox' },
            ],
          },
        },
      ],
    });
    await new TF.WalkLoomUI(engine, {
      onFormSubmit: (values) => {
        w.submitted = values;
      },
    }).init();
    await engine.start();
  });

  const roleInput = page.locator('[data-field="role"] .walkloom-modal__input');
  // A form pane lands on its first input rather than the Continue button.
  await expect(roleInput).toBeFocused();

  await primary(page).click();
  await expect(roleInput).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('[data-field="role"] .walkloom-modal__error')).toContainText(
    'required',
  );
  expect(await page.evaluate(() => (window as unknown as { submitted: unknown }).submitted)).toBe(
    undefined,
  );

  await roleInput.fill('Platform engineer');
  await page.locator('.walkloom-modal__checkbox').check();
  // Enter in a single-line field submits, as a real form would.
  await roleInput.press('Enter');

  await expect
    .poll(() => page.evaluate(() => (window as unknown as { submitted: unknown }).submitted))
    .toEqual({ role: 'Platform engineer', digest: true });
});

test('a modal form has no accessibility violations, errors included', async ({ page }) => {
  await open(page);
  await page.evaluate(async () => {
    const { TF } = window as unknown as FixtureWindow;
    const engine = new TF.WalkLoomEngine({
      steps: [
        {
          type: 'modal',
          title: 'Tell us about your team',
          data: {
            fields: [
              { name: 'email', label: 'Work email', required: true },
              {
                name: 'size',
                label: 'Team size',
                type: 'select',
                options: [
                  { value: 'solo', label: 'Just me' },
                  { value: 'team', label: 'A team' },
                ],
              },
              { name: 'notes', label: 'Anything else?', type: 'textarea' },
            ],
          },
        },
      ],
    });
    await new TF.WalkLoomUI(engine).init();
    await engine.start();
  });

  await primary(page).click(); // surface the invalid state
  await expect(page.locator('.walkloom-modal__field--invalid')).toHaveCount(1);
  const results = await new AxeBuilder({ page }).include('.walkloom-modal').analyze();
  expect(results.violations).toEqual([]);
});

// ─── 2.5 Checklist ───────────────────────────────────────

test('checklist task states, skipping and completion badge', async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    const w = window as unknown as FixtureWindow;
    w.checklist = new w.TF.ChecklistWidget({
      title: 'Getting Started',
      startExpanded: true,
      minimizable: true,
      celebrate: false,
      items: [
        { id: 'a', title: 'Connect a repo' },
        { id: 'b', title: 'Invite your team' },
      ],
    });
    w.checklist.mount();
  });

  const row = (id: string) => page.locator(`[data-item-id="${id}"]`);
  await expect(row('a')).toHaveAttribute('data-state', 'todo');

  await page.evaluate(() => (window as unknown as FixtureWindow).checklist.startItem('a'));
  await expect(row('a')).toHaveAttribute('data-state', 'in-progress');
  // The state is in the accessible name, so it is announced.
  await expect(row('a')).toContainText('in progress');

  await page.evaluate(() => (window as unknown as FixtureWindow).checklist.skipItem('a'));
  await expect(row('a')).toHaveAttribute('data-state', 'skipped');
  // Skipped counts as done, so the bar can still reach 100%.
  await expect(page.locator('.walkloom-checklist__progress-bar')).toHaveAttribute(
    'aria-valuenow',
    '50',
  );

  await page.evaluate(() => (window as unknown as FixtureWindow).checklist.completeItem('b'));
  await expect(page.locator('.walkloom-checklist__badge')).toBeVisible();
  await expect(page.locator('.walkloom-checklist__progress-bar')).toHaveAttribute(
    'aria-valuenow',
    '100',
  );
});

test('a checklist task completes itself when its element appears', async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    const w = window as unknown as FixtureWindow;
    w.checklist = new w.TF.ChecklistWidget({
      startExpanded: true,
      celebrate: false,
      pollInterval: 100,
      items: [
        { id: 'project', title: 'Create a project', completeWhen: { selector: '#project-card' } },
        { id: 'invite', title: 'Invite a teammate', completeWhen: { event: 'acme:invited' } },
      ],
    });
    w.checklist.mount();
  });

  await expect(page.locator('[data-item-id="project"]')).toHaveAttribute('data-state', 'todo');

  await page.evaluate(() => {
    const card = document.createElement('div');
    card.id = 'project-card';
    document.body.appendChild(card);
  });
  await expect(page.locator('[data-item-id="project"]')).toHaveAttribute('data-state', 'completed');

  await page.evaluate(() => window.dispatchEvent(new Event('acme:invited')));
  await expect(page.locator('[data-item-id="invite"]')).toHaveAttribute('data-state', 'completed');
});

test('a checklist task completes when its tour completes', async ({ page }) => {
  await open(page);
  await page.evaluate(async () => {
    const w = window as unknown as FixtureWindow;
    const engine = new w.TF.WalkLoomEngine({
      id: 'setup-tour',
      behavior: { scrollBehavior: 'instant' },
      steps: [{ target: 'box', title: 'Only step' }],
    });
    await new w.TF.WalkLoomUI(engine).init();
    w.engines = { setup: engine };
    w.checklist = new w.TF.ChecklistWidget({
      startExpanded: true,
      celebrate: false,
      items: [{ id: 'tour', title: 'Take the tour', completeWhen: { tourId: 'setup-tour' } }],
    });
    w.checklist.mount();
    w.checklist.watch(engine);
    await engine.start();
  });

  await expect(page.locator('[data-item-id="tour"]')).toHaveAttribute('data-state', 'todo');
  await page.evaluate(() => (window as unknown as FixtureWindow).engines.setup!.next());
  await expect(page.locator('[data-item-id="tour"]')).toHaveAttribute('data-state', 'completed');
});

test('the checklist minimizes to a pill and comes back', async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    const w = window as unknown as FixtureWindow;
    w.checklist = new w.TF.ChecklistWidget({
      startExpanded: true,
      minimizable: true,
      celebrate: false,
      items: [{ id: 'a', title: 'One' }],
    });
    w.checklist.mount();
  });

  await page.locator('[data-key="minimize"]').click();
  await expect(page.locator('.walkloom-checklist__pill')).toBeVisible();
  await expect(page.locator('.walkloom-checklist__panel')).toHaveCount(0);

  await page.locator('.walkloom-checklist__pill').click();
  await expect(page.locator('.walkloom-checklist__trigger')).toBeVisible();
});

test('the checklist can be dragged and keeps its position', async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    const w = window as unknown as FixtureWindow;
    w.checklist = new w.TF.ChecklistWidget({
      draggable: true,
      celebrate: false,
      persistKey: 'drag-demo',
      items: [{ id: 'a', title: 'One' }],
    });
    w.checklist.mount();
  });

  const trigger = page.locator('.walkloom-checklist__trigger');
  const before = (await trigger.boundingBox())!;

  await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
  await page.mouse.down();
  await page.mouse.move(before.x - 120, before.y - 90, { steps: 8 });
  await page.mouse.up();

  const after = (await trigger.boundingBox())!;
  expect(after.x).toBeLessThan(before.x - 50);
  expect(after.y).toBeLessThan(before.y - 50);
  // The drag must not toggle the panel open.
  await expect(page.locator('.walkloom-checklist__panel')).toHaveCount(0);

  // The offset is persisted for the next visit.
  const stored = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('walkloom_checklist_drag-demo') ?? '{}'),
  );
  expect(stored.offset.x).toBeLessThan(-50);
});

test('a plain click on the draggable trigger still opens the panel', async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    const w = window as unknown as FixtureWindow;
    w.checklist = new w.TF.ChecklistWidget({
      draggable: true,
      celebrate: false,
      items: [{ id: 'a', title: 'One' }],
    });
    w.checklist.mount();
  });

  await page.locator('.walkloom-checklist__trigger').click();
  await expect(page.locator('.walkloom-checklist__panel')).toBeVisible();
});

test('the checklist celebrates with confetti, but not under reduced motion', async ({ page }) => {
  await open(page);
  const mountAndFinish = () =>
    page.evaluate(() => {
      document.querySelector('.walkloom-checklist')?.remove();
      const w = window as unknown as FixtureWindow;
      w.checklist = new w.TF.ChecklistWidget({
        startExpanded: true,
        items: [{ id: 'a', title: 'One' }],
      });
      w.checklist.mount();
      w.checklist.completeItem('a');
    });

  await mountAndFinish();
  await expect(page.locator('.walkloom-checklist__confetti-piece').first()).toBeAttached();

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await mountAndFinish();
  await expect(page.locator('.walkloom-checklist__confetti')).toHaveCount(0);
  // The static badge still marks the achievement.
  await expect(page.locator('.walkloom-checklist__badge')).toBeVisible();
});

// ─── 2.7 Custom class prefix ─────────────────────────────

test('a custom class prefix mirrors every walkloom class', async ({ page }) => {
  await open(page);
  await page.evaluate(async () => {
    const { TF } = window as unknown as FixtureWindow;
    const engine = new TF.WalkLoomEngine({
      behavior: { scrollBehavior: 'instant' },
      steps: [{ target: 'box', title: 'Prefixed step' }],
    });
    await new TF.WalkLoomUI(engine, { classPrefix: 'acme' }).init();
    await engine.start();
  });

  const tip = page.locator('.acme-tooltip');
  await expect(tip).toBeVisible();
  // Both names are present: ours keeps the stylesheet working, theirs is the hook.
  await expect(tip).toHaveClass(/walkloom-tooltip/);
  await expect(page.locator('.acme-btn--primary')).toBeVisible();
  await expect(page.locator('.acme-tooltip__title')).toHaveText('Prefixed step');

  // The built-in styling still applies through the internal class.
  const padding = await tip.evaluate((el) => getComputedStyle(el).paddingTop);
  expect(padding).not.toBe('');
});

// ─── Cinematic pack ──────────────────────────────────────

test('the cinematic pack frames the step with letterbox bars and chapter markers', async ({
  page,
}) => {
  await open(page);
  await page.evaluate(async () => {
    const { TF } = window as unknown as FixtureWindow;
    const engine = new TF.WalkLoomEngine({
      behavior: { scrollBehavior: 'instant' },
      overlay: { color: 'rgba(0,0,0,0.7)' },
      steps: [
        { target: 'box', title: 'Opening shot' },
        { target: { selector: '#outside' }, title: 'Second shot' },
      ],
    });
    await new TF.WalkLoomUI(engine, { pack: 'cinematic' }).init();
    (window as unknown as Record<string, unknown>).__cine = engine;
    await engine.start();
  });

  // Letterbox bars, decorative and not in the accessibility tree.
  const bars = page.locator('.walkloom-letterbox__bar');
  await expect(bars).toHaveCount(2);
  await expect(page.locator('.walkloom-letterbox')).toHaveAttribute('aria-hidden', 'true');
  await expect
    .poll(() =>
      page
        .locator('.walkloom-letterbox')
        .evaluate((el) => el.classList.contains('walkloom-letterbox--visible')),
    )
    .toBe(true);

  // Lower-third caption styling and chapter progress.
  await expect(page.locator('.walkloom-cinematic__caption')).toBeVisible();
  // Scope to the live tooltip: the outgoing one is still fading out.
  const chapters = tooltip(page).locator('.walkloom-progress-chapters');
  await expect(chapters).toHaveAttribute('aria-valuetext', 'Chapter 1 of 2');
  await expect(chapters.locator('.walkloom-progress-chapters__marker')).toHaveCount(2);
  await expect(chapters.locator('.walkloom-progress-chapters__label')).toHaveText('Chapter 1 of 2');

  // The spotlight is a soft vignette, not a hard cutout.
  const feather = page.locator('[data-walkloom-overlay] feGaussianBlur');
  await expect(feather).toHaveAttribute('stdDeviation', '14');
  const filtered = await page.locator('[data-walkloom-overlay] mask > g').getAttribute('filter');
  expect(filtered).toMatch(/^url\(#wl-spotlight-feather-\d+\)$/);

  await page.evaluate(async () => {
    const engine = (window as unknown as Record<string, unknown>).__cine as {
      next(): Promise<void>;
    };
    await engine.next();
  });
  await expect(chapters).toHaveAttribute('aria-valuetext', 'Chapter 2 of 2');
});

test('the cinematic pack removes its bars when the tour ends', async ({ page }) => {
  await open(page);
  await page.evaluate(async () => {
    const { TF } = window as unknown as FixtureWindow;
    const engine = new TF.WalkLoomEngine({
      behavior: { scrollBehavior: 'instant' },
      steps: [{ target: 'box', title: 'Only shot' }],
    });
    await new TF.WalkLoomUI(engine, { pack: 'cinematic' }).init();
    (window as unknown as Record<string, unknown>).__cine2 = engine;
    await engine.start();
  });

  await expect(page.locator('.walkloom-letterbox__bar')).toHaveCount(2);
  await page.evaluate(async () => {
    const engine = (window as unknown as Record<string, unknown>).__cine2 as {
      next(): Promise<void>;
    };
    await engine.next();
  });
  await expect(page.locator('.walkloom-letterbox')).toHaveCount(0);
});

test('the cinematic pack keeps the look but cuts the motion under reduced motion', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page);
  await page.evaluate(async () => {
    const { TF } = window as unknown as FixtureWindow;
    const engine = new TF.WalkLoomEngine({
      behavior: { scrollBehavior: 'instant' },
      steps: [{ target: 'box', title: 'Reduced shot' }],
    });
    await new TF.WalkLoomUI(engine, { pack: 'cinematic' }).init();
    await engine.start();
  });

  await expect(tooltip(page)).toBeVisible();
  expect(await tooltip(page).getAttribute('data-motion-phase')).toBe('hold');
  expect(await tooltip(page).evaluate((el) => getComputedStyle(el).opacity)).toBe('1');
  // Bars still frame the step; the vignette is part of the look, so it stays.
  await expect(page.locator('.walkloom-letterbox__bar')).toHaveCount(2);
  await expect(page.locator('[data-walkloom-overlay] feGaussianBlur')).toHaveAttribute(
    'stdDeviation',
    '14',
  );
});

test('the cinematic pack passes an accessibility scan', async ({ page }) => {
  await open(page);
  await page.evaluate(async () => {
    const { TF } = window as unknown as FixtureWindow;
    const engine = new TF.WalkLoomEngine({
      behavior: { scrollBehavior: 'instant' },
      steps: [
        { target: 'box', title: 'Opening shot', content: 'A soft vignette and a slow push-in.' },
      ],
    });
    await new TF.WalkLoomUI(engine, { pack: 'cinematic' }).init();
    await engine.start();
  });

  await expect(tooltip(page)).toBeVisible();
  const results = await new AxeBuilder({ page }).include('.walkloom-tooltip').analyze();
  expect(results.violations).toEqual([]);
});

// ─── Shadow DOM & same-origin iframes ───────────────────

test('targets an element inside an open shadow root', async ({ page }) => {
  await open(page);
  await page.evaluate(async () => {
    const { TF } = window as unknown as FixtureWindow;
    TF.setDeepTargeting(true);
    const engine = new TF.WalkLoomEngine({
      behavior: { scrollBehavior: 'instant' },
      steps: [{ target: 'shadow-action', title: 'Inside the shadow root' }],
    });
    await new TF.WalkLoomUI(engine).init();
    await engine.start();
  });

  await expect(tooltip(page)).toBeVisible();
  await expect(tooltip(page).locator('.walkloom-tooltip__title')).toHaveText(
    'Inside the shadow root',
  );

  // The spotlight must sit over the shadow element, not at the origin.
  const cutout = page.locator('[data-walkloom-overlay] mask rect[fill="black"]');
  const shadowBox = await page
    .locator('#shadow-host')
    .evaluate(
      (host) =>
        (host as HTMLElement).shadowRoot!.getElementById('shadow-action')!.getBoundingClientRect()
          .left,
    );
  const cutoutX = Number(await cutout.getAttribute('x'));
  expect(Math.abs(cutoutX - shadowBox)).toBeLessThan(20);
});

test('does not pierce a shadow root unless deep targeting is on', async ({ page }) => {
  await open(page);
  const errors = await page.evaluate(async () => {
    const { TF } = window as unknown as FixtureWindow;
    const seen: string[] = [];
    const engine = new TF.WalkLoomEngine({
      behavior: { scrollBehavior: 'instant', targetTimeout: 300 },
      steps: [{ target: 'shadow-action', title: 'Hidden away' }],
      onError: (e) => seen.push(e.message),
    });
    await new TF.WalkLoomUI(engine).init();
    await engine.start();
    await new Promise((r) => setTimeout(r, 600));
    return seen;
  });
  expect(errors.length).toBeGreaterThan(0);
});

test('targets an element inside a same-origin iframe and spotlights the right place', async ({
  page,
}) => {
  await open(page);
  // The frame must have parsed before its contents can be targeted.
  await expect
    .poll(() =>
      page.evaluate(() => {
        const f = document.getElementById('embedded') as HTMLIFrameElement | null;
        return !!f?.contentDocument?.getElementById('framed');
      }),
    )
    .toBe(true);

  await page.evaluate(async () => {
    const { TF } = window as unknown as FixtureWindow;
    TF.setDeepTargeting(true);
    const engine = new TF.WalkLoomEngine({
      behavior: { scrollBehavior: 'instant' },
      steps: [{ target: 'framed-action', title: 'Inside the frame' }],
    });
    await new TF.WalkLoomUI(engine).init();
    await engine.start();
  });

  await expect(tooltip(page)).toBeVisible();

  // The real test: the cutout must be mapped into the top document's
  // coordinates, i.e. offset by the iframe's own position and border.
  const frameBox = (await page.locator('#embedded').boundingBox())!;
  const cutout = page.locator('[data-walkloom-overlay] mask rect[fill="black"]');
  const cutoutX = Number(await cutout.getAttribute('x'));
  const cutoutY = Number(await cutout.getAttribute('y'));

  expect(cutoutX).toBeGreaterThan(frameBox.x);
  expect(cutoutX).toBeLessThan(frameBox.x + frameBox.width);
  expect(cutoutY).toBeGreaterThan(frameBox.y);
  expect(cutoutY).toBeLessThan(frameBox.y + frameBox.height);

  // And the tooltip is positioned against the same mapped rect.
  const tipBox = (await tooltip(page).boundingBox())!;
  expect(tipBox.x).toBeGreaterThan(frameBox.x - 200);
});
