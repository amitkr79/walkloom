import { describe, it, expect, afterEach, vi } from 'vitest';
import { WalkLoomEngine } from '@walkloom/core';
import { ChecklistWidget } from '../components/checklist';
import { CHECKLIST_THEME_NAMES, injectChecklistThemes } from '../checklist-themes';
import { createHints } from '../hints';
import { WalkLoomUI } from '../renderer';

function target(id: string) {
  const el = document.createElement('button');
  el.id = id;
  el.dataset.tour = id;
  el.textContent = id;
  document.body.appendChild(el);
  return el;
}

const cleanups: Array<() => void> = [];

afterEach(() => {
  for (const fn of cleanups.splice(0)) fn();
  document.body.innerHTML = '';
  document.head.innerHTML = '';
  localStorage.clear();
});

describe('ChecklistWidget extensions & 15 themes', () => {
  it('interpolates {{remaining}}/{{percent}}/{{completed}}/{{total}}, writes CSS vars, renders links & auto-watches item.tour', async () => {
    target('t1');
    const stepTour = new WalkLoomEngine({
      id: 'welcome-subtour',
      behavior: { scrollBehavior: 'none' },
      steps: [{ target: 't1', title: 'Inside sub-tour' }],
    });
    cleanups.push(() => stepTour.destroy());

    injectChecklistThemes();
    const list = new ChecklistWidget({
      title: 'Setup ({{remaining}} left)',
      subtitle: '{{percent}}% complete',
      launcherText: '{{remaining}}',
      completeTitle: 'All {{total}} finished!',
      completeDescription: 'Workspace is ready.',
      completeLauncherText: 'Done!',
      theme: 'progress-ring',
      banner: { src: 'https://example.com/welcome.gif', alt: 'Welcome animation' },
      items: [
        { id: 'tour-task', title: 'Take quick tour', tour: stepTour, badge: '1 min' },
        {
          id: 'docs-link',
          title: 'Read API docs',
          href: 'https://walkloom-sdk.vercel.app/docs',
          target: '_blank',
        },
        { id: 'unsafe-link', title: 'Ignore bad URL', href: 'javascript:alert(1)' },
      ],
    });
    list.mount();
    cleanups.push(() => list.destroy());

    const root = document.querySelector<HTMLElement>('.walkloom-checklist')!;
    expect(root.dataset.checklistTheme).toBe('progress-ring');
    expect(root.style.getPropertyValue('--wl-checklist-progress')).toBe('0%');
    expect(root.querySelector('.walkloom-checklist__count')?.textContent).toBe('3');

    list.expand();
    expect(root.querySelector('.walkloom-checklist__title')?.textContent).toBe('Setup (3 left)');
    expect(root.querySelector('.walkloom-checklist__subtitle')?.textContent).toBe('0% complete');
    expect(root.querySelector<HTMLImageElement>('.walkloom-checklist__banner img')?.alt).toBe(
      'Welcome animation',
    );
    expect(root.querySelector('.walkloom-checklist__item-badge')?.textContent).toBe('1 min');

    // Anchor row for safe https href, non-anchor for unsafe javascript: URL
    const docLink = root.querySelector<HTMLAnchorElement>('[data-item-id="docs-link"]');
    expect(docLink?.tagName).toBe('A');
    expect(docLink?.rel).toBe('noopener noreferrer');
    const badRow = root.querySelector('[data-item-id="unsafe-link"]');
    expect(badRow?.tagName).toBe('DIV');

    // Clicking the tour item launches the WalkLoomEngine & completing it marks the item done
    const tourRow = root.querySelector<HTMLElement>('[data-item-id="tour-task"]')!;
    expect(tourRow.querySelector('.walkloom-checklist__item-chevron')).not.toBeNull();
    tourRow.click();
    expect(list.getItemState('tour-task')).toBe('in-progress');
    await vi.waitFor(() => expect(stepTour.getState().status).toBe('active'));
    await stepTour.next();
    expect(list.getItemState('tour-task')).toBe('completed');
    expect(root.style.getPropertyValue('--wl-checklist-progress')).toBe('33%');

    // Finish remaining tasks -> Celebration completeTitle / completeLauncherText activate
    list.completeItem('docs-link');
    list.completeItem('unsafe-link');
    expect(root.classList.contains('walkloom-checklist--done')).toBe(true);
    expect(root.querySelector('.walkloom-checklist__title')?.textContent).toBe('All 3 finished!');
    list.collapse();
    expect(root.querySelector('.walkloom-checklist__count')?.textContent).toBe('Done!');
  });

  it('supports runtime theme switching across all 15 built-in themes', () => {
    const list = new ChecklistWidget({
      items: [{ id: 'a', title: 'Step A' }],
    });
    list.mount();
    cleanups.push(() => list.destroy());

    expect(CHECKLIST_THEME_NAMES).toHaveLength(15);
    const root = document.querySelector<HTMLElement>('.walkloom-checklist')!;
    for (const theme of CHECKLIST_THEME_NAMES) {
      list.setTheme(theme);
      expect(root.dataset.checklistTheme).toBe(theme);
      expect(root.classList.contains(`walkloom-checklist--theme-${theme}`)).toBe(true);
    }
  });
});

describe('@walkloom/ui/hints & createHints', () => {
  it('opens on click, runs CTA, dismisses from card button with persistence, and resets cleanly', () => {
    target('hint-anchor');
    const onCta = vi.fn();
    const onDismiss = vi.fn();

    const hints = createHints(
      [
        {
          id: 'export-hint',
          target: 'hint-anchor',
          title: 'New CSV export',
          content: 'Try scheduled exports.',
          ctaLabel: 'Start tour',
          onCta,
          onDismiss,
        },
      ],
      { persistKey: 'test_hints_persist' },
    );
    cleanups.push(() => hints.destroy());

    const beacon = document.querySelector<HTMLButtonElement>('.walkloom-beacon')!;
    const card = document.querySelector<HTMLElement>('.walkloom-hotspot__card')!;
    expect(card.classList.contains('walkloom-hotspot__card--visible')).toBe(false);

    // Click opens card (doesn't immediately destroy it)
    beacon.click();
    expect(card.classList.contains('walkloom-hotspot__card--visible')).toBe(true);
    expect(beacon.getAttribute('aria-expanded')).toBe('true');

    // Clicking CTA fires onCta and closes card
    card.querySelector<HTMLButtonElement>('.walkloom-hotspot__card-cta')!.click();
    expect(onCta).toHaveBeenCalledTimes(1);
    expect(card.classList.contains('walkloom-hotspot__card--visible')).toBe(false);

    // Re-open and dismiss via in-card × button
    beacon.click();
    card.querySelector<HTMLButtonElement>('.walkloom-hotspot__card-dismiss')!.click();
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(document.querySelector('.walkloom-beacon')).toBeNull();
    expect(localStorage.getItem('test_hints_persist')).toContain('export-hint');

    hints.reset();
    expect(document.querySelector('.walkloom-beacon')).not.toBeNull();
  });
});

describe('onPopoverRender, popoverClass, showButtons, and Wait-for-Save spinner', () => {
  it('runs onPopoverRender with cleanup and honors popoverClass, showButtons, and async transition loading', async () => {
    target('s1');
    target('s2');

    let resolveNext!: (ok: boolean) => void;
    const cleaned = vi.fn();

    const engine = new WalkLoomEngine({
      id: 'popover-hooks',
      behavior: { scrollBehavior: 'none' },
      onBeforeStepChange: () =>
        new Promise<boolean>((r) => {
          resolveNext = r;
        }),
      steps: [
        {
          target: 's1',
          title: 'Step 1',
          popoverClass: 'custom-card',
          showButtons: ['next'],
          onPopoverRender: (popover, ctx) => {
            const note = document.createElement('span');
            note.className = 'injected-badge';
            note.textContent = `idx:${ctx.index}`;
            popover.appendChild(note);
            return cleaned;
          },
        },
        {
          target: 's2',
          title: 'Step 2',
        },
      ],
    });
    const ui = new WalkLoomUI(engine);
    cleanups.push(() => {
      ui.destroy();
      engine.destroy();
    });

    await ui.init();
    await engine.start();

    const tooltip = document.querySelector<HTMLElement>('.walkloom-tooltip')!;
    expect(tooltip.classList.contains('custom-card')).toBe(true);
    // Close button and Skip button hidden by showButtons: ['next']
    expect(tooltip.querySelector('.walkloom-tooltip__close')).toBeNull();
    expect(tooltip.querySelector('.walkloom-btn--ghost')).toBeNull();
    expect(tooltip.querySelector('.injected-badge')?.textContent).toBe('idx:0');

    // Trigger async Next -> primary button gains loading spinner + aria-busy
    const nextPromise = engine.next();
    const loadingBtn = document.querySelector<HTMLButtonElement>('.walkloom-btn--primary')!;
    expect(loadingBtn.disabled).toBe(true);
    expect(loadingBtn.getAttribute('aria-busy')).toBe('true');
    expect(loadingBtn.classList.contains('walkloom-btn--loading')).toBe(true);

    resolveNext(true);
    await nextPromise;
    expect(cleaned).toHaveBeenCalledTimes(1);
    expect(engine.currentStep?.config.title).toBe('Step 2');
  });
});
