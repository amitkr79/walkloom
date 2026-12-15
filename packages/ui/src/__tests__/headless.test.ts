import { describe, it, expect, afterEach, vi } from 'vitest';
import { WalkLoomEngine, type StepRenderContext } from '@walkloom/core';
import { WalkLoomUI } from '../renderer';

/**
 * Bring-your-own-component: a step (or a whole tour) can be drawn by the host
 * while WalkLoom keeps doing the hard parts — resolving the target,
 * spotlighting it and positioning the container.
 */

function target(id = 'box'): HTMLElement {
  const el = document.createElement('button');
  el.id = id;
  el.dataset.tour = id;
  el.textContent = 'Target';
  document.body.appendChild(el);
  return el;
}

const engines: WalkLoomEngine[] = [];
const uis: WalkLoomUI[] = [];

async function mount(
  steps: ConstructorParameters<typeof WalkLoomEngine>[0]['steps'],
  uiConfig: ConstructorParameters<typeof WalkLoomUI>[1] = {},
) {
  const engine = new WalkLoomEngine({ behavior: { scrollBehavior: 'none' }, steps });
  const ui = new WalkLoomUI(engine, uiConfig);
  engines.push(engine);
  uis.push(ui);
  await ui.init();
  await engine.start();
  return { engine, ui };
}

afterEach(() => {
  for (const ui of uis.splice(0)) ui.destroy();
  for (const engine of engines.splice(0)) engine.destroy();
  document.body.innerHTML = '';
  document.head.innerHTML = '';
  localStorage.clear();
});

describe('custom step rendering', () => {
  it('renders the step with the supplied function instead of a tooltip', async () => {
    target();
    await mount([
      {
        target: 'box',
        title: 'Mine',
        render: (container) => {
          container.innerHTML = '<p id="custom-body">my own markup</p>';
        },
      },
    ]);

    expect(document.querySelector('#custom-body')?.textContent).toBe('my own markup');
    // The built-in tooltip must not also render.
    expect(document.querySelector('.walkloom-tooltip')).toBeNull();
    expect(document.querySelector('[data-walkloom-custom]')).not.toBeNull();
  });

  it('hands the renderer a complete, navigable context', async () => {
    target();
    target('second');
    let seen: StepRenderContext | null = null;
    const { engine } = await mount([
      { target: 'box', title: 'One' },
      {
        target: 'second',
        title: 'Two',
        render: (_c, ctx) => {
          seen = ctx;
        },
      },
    ]);
    await engine.next();

    const ctx = seen as unknown as StepRenderContext;
    expect(ctx).not.toBeNull();
    expect(ctx.index).toBe(1);
    expect(ctx.total).toBe(2);
    expect(ctx.isFirst).toBe(false);
    expect(ctx.isLast).toBe(true);
    expect(ctx.element?.id).toBe('second');
    expect(ctx.step.config.title).toBe('Two');
    expect(typeof ctx.next).toBe('function');
    expect(typeof ctx.goTo).toBe('function');
  });

  it('drives the tour from the context actions', async () => {
    target();
    target('second');
    const { engine } = await mount([
      {
        target: 'box',
        render: (container, ctx) => {
          const btn = document.createElement('button');
          btn.id = 'go';
          btn.addEventListener('click', ctx.next);
          container.appendChild(btn);
        },
      },
      { target: 'second', title: 'Two' },
    ]);

    document.querySelector<HTMLButtonElement>('#go')!.click();
    await vi.waitFor(() => expect(engine.getState().currentStepIndex).toBe(1));
  });

  it('runs the cleanup when the step hides', async () => {
    target();
    const cleanup = vi.fn();
    const { engine } = await mount([
      { target: 'box', render: () => cleanup },
      { target: 'box', title: 'Two' },
    ]);

    expect(cleanup).not.toHaveBeenCalled();
    await engine.next();
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[data-walkloom-custom]')).toBeNull();
  });

  it('runs the cleanup on destroy too, so a framework can unmount', async () => {
    target();
    const cleanup = vi.fn();
    const { ui } = await mount([{ target: 'box', render: () => cleanup }]);
    ui.destroy();
    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  it('still spotlights the target for a custom step', async () => {
    target();
    await mount([{ target: 'box', render: (c) => void (c.textContent = 'x') }]);
    expect(document.querySelector('[data-walkloom-overlay]')).not.toBeNull();
  });

  it('centres an anchorless custom step', async () => {
    await mount([{ type: 'modal', render: (c) => void (c.textContent = 'centred') }]);
    const root = document.querySelector<HTMLElement>('[data-walkloom-custom]')!;
    expect(root.style.placeItems).toBe('center');
    expect(document.querySelector('.walkloom-modal')).toBeNull();
  });
});

describe('tour-wide custom rendering', () => {
  it('applies a default renderer to every step', async () => {
    target();
    target('second');
    const { engine } = await mount(
      [
        { target: 'box', title: 'One' },
        { target: 'second', title: 'Two' },
      ],
      { render: (c, ctx) => void (c.textContent = `custom:${ctx.step.config.title}`) },
    );

    expect(document.querySelector('[data-walkloom-custom]')?.textContent).toBe('custom:One');
    await engine.next();
    expect(document.querySelector('[data-walkloom-custom]')?.textContent).toBe('custom:Two');
    expect(document.querySelector('.walkloom-tooltip')).toBeNull();
  });

  it("lets a step's own renderer win over the tour-wide one", async () => {
    target();
    await mount([{ target: 'box', render: (c) => void (c.textContent = 'step') }], {
      render: (c) => void (c.textContent = 'tour'),
    });
    expect(document.querySelector('[data-walkloom-custom]')?.textContent).toBe('step');
  });
});

describe('fully headless UI', () => {
  it('renders no component at all when components are disabled', async () => {
    target();
    await mount([{ target: 'box', title: 'Nothing drawn' }], { components: false });

    expect(document.querySelector('.walkloom-tooltip')).toBeNull();
    expect(document.querySelector('.walkloom-modal')).toBeNull();
    expect(document.querySelector('[data-walkloom-custom]')).toBeNull();
    // The overlay and spotlight are still WalkLoom's job.
    expect(document.querySelector('[data-walkloom-overlay]')).not.toBeNull();
  });

  it('still honours a per-step renderer in headless mode', async () => {
    target();
    await mount(
      [
        { target: 'box', title: 'Plain' },
        { target: 'box', render: (c) => void (c.textContent = 'drawn') },
      ],
      { components: false },
    );
    expect(document.querySelector('[data-walkloom-custom]')).toBeNull();

    await engines[0]!.next();
    expect(document.querySelector('[data-walkloom-custom]')?.textContent).toBe('drawn');
  });
});

describe('action step UI', () => {
  it('shows the instruction and disables Next until the action happens', async () => {
    const el = target();
    const { engine } = await mount([
      {
        target: 'box',
        title: 'Export',
        action: { type: 'click', hint: 'Click Export to continue' },
      },
      { target: 'box', title: 'Done' },
    ]);

    const instruction = document.querySelector('.walkloom-tooltip__instruction');
    expect(instruction?.textContent).toContain('Click Export to continue');
    // Announced politely so a screen reader explains the dead Next button.
    expect(instruction?.getAttribute('aria-live')).toBe('polite');

    const next = document.querySelector<HTMLButtonElement>('.walkloom-btn--primary')!;
    expect(next.disabled).toBe(true);
    expect(next.getAttribute('aria-disabled')).toBe('true');

    el.click();
    await vi.waitFor(() => expect(engine.getState().currentStepIndex).toBe(1));
  });

  it('re-enables Next when the action is satisfied without advancing', async () => {
    const el = target();
    await mount([
      {
        target: 'box',
        title: 'Export',
        action: { type: 'click', hint: 'Click it', autoAdvance: false },
      },
    ]);

    expect(document.querySelector<HTMLButtonElement>('.walkloom-btn--primary')!.disabled).toBe(
      true,
    );
    el.click();
    await vi.waitFor(() => {
      const next = document.querySelector<HTMLButtonElement>('.walkloom-btn--primary')!;
      expect(next.disabled).toBe(false);
    });
    expect(document.querySelector('.walkloom-tooltip__instruction')).toBeNull();
  });

  it('nudges the tooltip when the user presses Next too early', async () => {
    target();
    const { engine } = await mount([
      { target: 'box', action: { type: 'click', hint: 'Click it' } },
      { target: 'box' },
    ]);

    await engine.next();
    const tooltip = document.querySelector<HTMLElement>('.walkloom-tooltip')!;
    expect(tooltip.dataset.nudge).toBe('true');
    expect(engine.getState().currentStepIndex).toBe(0);
  });

  it('leaves Next alone for steps with no action', async () => {
    target();
    await mount([{ target: 'box', title: 'Plain' }]);
    expect(document.querySelector<HTMLButtonElement>('.walkloom-btn--primary')!.disabled).toBe(
      false,
    );
    expect(document.querySelector('.walkloom-tooltip__instruction')).toBeNull();
  });
});

describe('mobile bottom sheet', () => {
  const setWidth = (width: number) => {
    Object.defineProperty(window, 'innerWidth', { value: width, configurable: true });
  };

  it('is off unless asked for', async () => {
    setWidth(390);
    target();
    await mount([{ target: 'box', title: 'Plain' }]);
    expect(document.querySelector('.walkloom-tooltip--sheet')).toBeNull();
  });

  it('docks the tooltip at narrow widths when enabled', async () => {
    setWidth(390);
    target();
    await mount([{ target: 'box', title: 'Docked' }], { mobileSheet: true });

    const tip = document.querySelector('.walkloom-tooltip')!;
    expect(tip.classList.contains('walkloom-tooltip--sheet')).toBe(true);
    // A sheet has no arrow to point with, and gains a grab handle.
    expect(tip.querySelector('.walkloom-tooltip__arrow')).toBeNull();
    expect(tip.querySelector('.walkloom-tooltip__handle')).not.toBeNull();
  });

  it('stays a floating tooltip on wide viewports', async () => {
    setWidth(1280);
    target();
    await mount([{ target: 'box', title: 'Floating' }], { mobileSheet: true });

    const tip = document.querySelector('.walkloom-tooltip')!;
    expect(tip.classList.contains('walkloom-tooltip--sheet')).toBe(false);
    expect(tip.querySelector('.walkloom-tooltip__arrow')).not.toBeNull();
  });

  it('honours a custom breakpoint', async () => {
    setWidth(900);
    target();
    await mount([{ target: 'box' }], { mobileSheet: { breakpoint: 1024 } });
    expect(document.querySelector('.walkloom-tooltip--sheet')).not.toBeNull();
  });
});
