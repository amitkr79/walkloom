import { describe, it, expect, afterEach, vi } from 'vitest';
import { WalkLoomEngine, type StepConfig } from '@walkloom/core';
import { WalkLoomUI } from '../renderer';

const flush = () => new Promise((r) => setTimeout(r, 0));

function setup(steps: StepConfig[], uiConfig = {}) {
  const engine = new WalkLoomEngine({
    steps,
    behavior: { scrollBehavior: 'none', targetTimeout: 100 },
  });
  const ui = new WalkLoomUI(engine, uiConfig);
  return { engine, ui };
}

function addTarget(name: string): HTMLElement {
  const el = document.createElement('button');
  el.dataset.tour = name;
  el.textContent = name;
  document.body.appendChild(el);
  return el;
}

describe('WalkLoomUI', () => {
  let cleanup: (() => void) | undefined;

  afterEach(() => {
    cleanup?.();
    cleanup = undefined;
    document.body.innerHTML = '';
    document.head.innerHTML = '';
  });

  it('injects base and theme styles once', async () => {
    const { engine, ui } = setup([{ target: 'a' }]);
    cleanup = () => {
      ui.destroy();
      engine.destroy();
    };
    await ui.init();
    await ui.init();
    expect(document.querySelectorAll('#walkloom-base-styles')).toHaveLength(1);
    expect(document.getElementById('walkloom-theme')?.textContent).toContain('--wl-color-primary');
  });

  it('renders a tooltip for tooltip steps', async () => {
    addTarget('a');
    const { engine, ui } = setup([{ target: 'a', title: 'Hello', content: 'World' }]);
    cleanup = () => {
      ui.destroy();
      engine.destroy();
    };
    await ui.init();
    await engine.start();
    const tooltip = document.querySelector('.walkloom-tooltip');
    expect(tooltip?.querySelector('.walkloom-tooltip__title')?.textContent).toBe('Hello');
    expect(tooltip?.querySelector('.walkloom-tooltip__body')?.textContent).toBe('World');
  });

  it('completes (not skips) the tour from the finish button', async () => {
    addTarget('a');
    const { engine, ui } = setup([{ target: 'a', title: 'Only step' }]);
    cleanup = () => {
      ui.destroy();
      engine.destroy();
    };
    const onSkip = vi.fn();
    engine.on('tour:skip', onSkip);
    await ui.init();
    await engine.start();

    const finish = document.querySelector<HTMLButtonElement>('.walkloom-btn--primary');
    expect(finish?.textContent).toBe('Done');
    finish!.click();
    await flush();

    expect(engine.getState().status).toBe('completed');
    expect(onSkip).not.toHaveBeenCalled();
  });

  it('renders anchorless steps as modals', async () => {
    const { engine, ui } = setup([{ type: 'modal', title: 'Welcome', content: 'Hi' }]);
    cleanup = () => {
      ui.destroy();
      engine.destroy();
    };
    await ui.init();
    await engine.start();
    expect(document.querySelector('.walkloom-modal__title')?.textContent).toBe('Welcome');
  });

  it('renders banner steps and advances via the CTA', async () => {
    const { engine, ui } = setup([
      { type: 'banner', title: 'New', content: 'Feature', data: { icon: '*' } },
      { type: 'modal', title: 'Next' },
    ]);
    cleanup = () => {
      ui.destroy();
      engine.destroy();
    };
    await ui.init();
    await engine.start();
    const cta = document.querySelector<HTMLButtonElement>('.walkloom-banner__cta');
    expect(cta).not.toBeNull();
    cta!.click();
    await flush();
    expect(engine.currentStep?.index).toBe(1);
  });

  it('renders target-less slideout steps as slideouts, not modals', async () => {
    const { engine, ui } = setup([{ type: 'slideout', title: 'Guide', content: 'Long help' }]);
    cleanup = () => {
      ui.destroy();
      engine.destroy();
    };
    await ui.init();
    await engine.start();
    expect(engine.getState().status).toBe('active');
    expect(document.querySelector('.walkloom-slideout__title')?.textContent).toBe('Guide');
    expect(document.querySelector('.walkloom-modal')).toBeNull();
  });

  it('makes the outgoing tooltip inert so stale buttons cannot be used', async () => {
    addTarget('a');
    addTarget('b');
    const { engine, ui } = setup([{ target: 'a' }, { target: 'b' }]);
    cleanup = () => {
      ui.destroy();
      engine.destroy();
    };
    await ui.init();
    await engine.start();
    const first = document.querySelector<HTMLElement>('.walkloom-tooltip')!;
    await engine.next();
    expect(first.inert).toBe(true);
    expect(first.getAttribute('aria-hidden')).toBe('true');
  });

  it('uses custom labels', async () => {
    addTarget('a');
    addTarget('b');
    const { engine, ui } = setup([{ target: 'a' }, { target: 'b' }], {
      labels: { next: 'Weiter', skip: 'Überspringen' },
    });
    cleanup = () => {
      ui.destroy();
      engine.destroy();
    };
    await ui.init();
    await engine.start();
    const text = Array.from(document.querySelectorAll('.walkloom-tooltip button')).map(
      (b) => b.textContent,
    );
    expect(text).toContain('Weiter');
    expect(text).toContain('Überspringen');
  });

  it('switches themes by name and rejects unknown names', async () => {
    const { engine, ui } = setup([{ target: 'a' }], { theme: 'neon' });
    cleanup = () => {
      ui.destroy();
      engine.destroy();
    };
    await ui.init();
    expect(document.getElementById('walkloom-theme')?.textContent).toContain('#06b6d4');
    ui.setTheme({ colors: { primary: '#ff0000' } });
    expect(document.getElementById('walkloom-theme')?.textContent).toContain('#ff0000');
    await expect(ui.setTheme('nope' as never)).rejects.toThrow(/Unknown theme "nope"/);
  });

  it('stops rendering after destroy', async () => {
    addTarget('a');
    const { engine, ui } = setup([{ target: 'a' }]);
    cleanup = () => engine.destroy();
    await ui.init();
    ui.destroy();
    await engine.start();
    expect(document.querySelector('.walkloom-tooltip')).toBeNull();
  });

  it('positions tooltip arrow on the opposite edge for top and left placements', async () => {
    const target = addTarget('a');
    target.getBoundingClientRect = () =>
      ({
        x: 300,
        y: 300,
        left: 300,
        top: 300,
        right: 380,
        bottom: 340,
        width: 80,
        height: 40,
        toJSON: () => ({}),
      }) as DOMRect;

    const { engine, ui } = setup([
      { target: 'a', title: 'Top', placement: 'top', position: { flip: false } },
      { target: 'a', title: 'Left', placement: 'left', position: { flip: false } },
    ]);
    cleanup = () => {
      ui.destroy();
      engine.destroy();
    };
    await ui.init();
    await engine.start();
    await vi.waitFor(() => {
      const topArrow = document.querySelector<HTMLElement>(
        '.walkloom-tooltip:not([inert]) .walkloom-tooltip__arrow',
      );
      expect(topArrow?.dataset.side).toBe('bottom');
      expect(topArrow?.style.bottom).toBe('-5px');
      expect(topArrow?.style.top).toBe('');
    });

    await engine.next();

    await vi.waitFor(() => {
      const leftArrow = document.querySelector<HTMLElement>(
        '.walkloom-tooltip:not([inert]) .walkloom-tooltip__arrow',
      );
      expect(leftArrow?.dataset.side).toBe('right');
      expect(leftArrow?.style.right).toBe('-5px');
      expect(leftArrow?.style.left).toBe('');
    });
  });

  it('forwards slideout, banner, and beacon options from step.data', async () => {
    addTarget('a');
    const inlineHost = document.createElement('div');
    document.body.appendChild(inlineHost);

    const { engine, ui } = setup([
      {
        type: 'slideout',
        title: 'Docs',
        data: { side: 'left', width: '440px', collapsible: true, startCollapsed: true },
      },
      {
        type: 'banner',
        title: 'Inline',
        content: 'Alert',
        data: { position: 'inline', container: inlineHost, politeness: 'assertive' },
      },
      {
        type: 'beacon',
        target: 'a',
        title: 'Look here',
        data: { color: '#ef4444', size: 20, variant: 'badge', corner: 'bottom-left' },
      },
    ]);
    cleanup = () => {
      ui.destroy();
      engine.destroy();
    };
    await ui.init();
    await engine.start();

    const slideout = document.querySelector<HTMLElement>('.walkloom-slideout')!;
    expect(slideout.className).toContain('walkloom-slideout--left');
    expect(slideout.className).toContain('walkloom-slideout--collapsed');
    expect(slideout.style.getPropertyValue('--wl-slideout-width')).toBe('440px');
    expect(slideout.querySelector('.walkloom-slideout__toggle')).not.toBeNull();

    await engine.next();
    const banner = inlineHost.querySelector<HTMLElement>('.walkloom-banner--inline')!;
    expect(banner).not.toBeNull();
    expect(banner.getAttribute('role')).toBe('alert');

    await engine.next();
    const beacon = document.querySelector<HTMLElement>('.walkloom-beacon')!;
    expect(beacon.className).toContain('walkloom-beacon--badge');
    expect(beacon.style.getPropertyValue('--wl-beacon-color')).toBe('#ef4444');
    expect(beacon.style.getPropertyValue('--wl-beacon-size')).toBe('20px');
  });

  it('renders hotspot steps with a hoverable card that advances on click', async () => {
    addTarget('a');
    const { engine, ui } = setup([
      {
        type: 'hotspot',
        target: 'a',
        title: 'Hotspot tip',
        content: 'Revealed on hover/focus',
        data: { color: '#22c55e' },
      },
      { type: 'modal', title: 'Next step' },
    ]);
    cleanup = () => {
      ui.destroy();
      engine.destroy();
    };
    await ui.init();
    await engine.start();

    expect(document.querySelector('.walkloom-tooltip')).toBeNull();
    const beacon = document.querySelector<HTMLButtonElement>('.walkloom-beacon')!;
    expect(beacon).not.toBeNull();
    expect(beacon.style.getPropertyValue('--wl-beacon-color')).toBe('#22c55e');

    beacon.dispatchEvent(new FocusEvent('focus'));
    const card = document.querySelector<HTMLElement>('.walkloom-hotspot__card')!;
    expect(card.className).toContain('walkloom-hotspot__card--visible');
    expect(card.textContent).toContain('Hotspot tip');
    expect(card.textContent).toContain('Revealed on hover/focus');

    beacon.click();
    await flush();
    expect(engine.currentStep?.index).toBe(1);
    expect(document.querySelector('.walkloom-modal__title')?.textContent).toBe('Next step');
  });
});
