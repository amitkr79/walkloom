import { describe, it, expect, afterEach, vi } from 'vitest';
import { WalkLoomEngine } from '@walkloom/core';
import { WalkLoomUI } from '../renderer';
import { highlight } from '../highlight';
import { ProgressIndicator } from '../components/progress';
import { GhostCursor } from '../cursor';

const cleanups: Array<() => void> = [];

function addEl(tag: string, id: string): HTMLElement {
  const el = document.createElement(tag);
  el.id = id;
  el.dataset.tour = id;
  el.textContent = id;
  document.body.appendChild(el);
  return el;
}

const tick = () => new Promise((r) => setTimeout(r, 20));

afterEach(() => {
  for (const fn of cleanups.splice(0)) fn();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('§8.1 GhostCursor (@walkloom/ui/cursor)', () => {
  it('plays with zero side effects by default and invokes onHandoff', async () => {
    const btn = addEl('button', 'export');
    const realClick = vi.fn();
    btn.addEventListener('click', realClick);

    const onHandoff = vi.fn();
    const cursor = new GhostCursor({ onHandoff });
    cleanups.push(() => cursor.destroy());

    const status = await cursor.play(
      [
        { type: 'move', delay: 5 },
        { type: 'click', delay: 5 },
      ],
      btn,
      { duration: 5 },
    );

    expect(status).toBe('complete');
    expect(realClick).not.toHaveBeenCalled();
    expect(onHandoff).toHaveBeenCalledWith('complete');
  });

  it('labels the cursor as a demo by default, accepts a custom label, and hides it with false', async () => {
    const btn = addEl('button', 'label-target');
    const cursor = new GhostCursor();
    cleanups.push(() => cursor.destroy());
    const label = () => document.querySelector<HTMLElement>('.walkloom-cursor__label')!;

    await cursor.play([{ type: 'move', delay: 0 }], btn, { duration: 0 });
    expect(label().textContent).toBe('Demo');
    expect(label().hidden).toBe(false);

    await cursor.play([{ type: 'move', delay: 0 }], btn, { duration: 0, cursorLabel: 'Watch' });
    expect(label().textContent).toBe('Watch');

    await cursor.play([{ type: 'move', delay: 0 }], btn, { duration: 0, cursorLabel: false });
    expect(label().hidden).toBe(true);
  });

  it('click ripple is a one-shot fade-out animation, not a persistent ring', async () => {
    const { injectCursorStyles } = await import('../cursor');
    injectCursorStyles(document.head);
    const css = document.head.querySelector('[data-walkloom-cursor-styles]')?.textContent ?? '';
    expect(css).toMatch(
      /\.walkloom-cursor__pulse--active\{animation:walkloom-cursor-ripple [^}]*forwards\}/,
    );
    expect(css).toMatch(/@keyframes walkloom-cursor-ripple\{[^@]*to\{opacity:0/);
  });

  it('executes clicks/typing when allowSideEffects is true and yields cleanly on user input', async () => {
    const input = addEl('input', 'email') as HTMLInputElement;
    const cursor = new GhostCursor();
    cleanups.push(() => cursor.destroy());

    const statusOk = await cursor.play(
      [{ type: 'type', target: input, text: 'hi', delay: 5 }],
      input,
      { allowSideEffects: true, duration: 5 },
    );
    expect(statusOk).toBe('complete');
    expect(input.value).toBe('hi');

    // User interruption mid-playback aborts immediately
    const promise = cursor.play([{ type: 'move', target: input, delay: 500 }], input, {
      duration: 500,
    });
    window.dispatchEvent(new Event('pointerdown'));
    expect(await promise).toBe('interrupted');
  });

  it('wires Show me button lazily in WalkLoomUI and updates status on handoff', async () => {
    const btn = addEl('button', 'save');
    const realClick = vi.fn();
    btn.addEventListener('click', realClick);

    const engine = new WalkLoomEngine({
      steps: [
        {
          target: 'save',
          title: 'Save item',
          content: 'Demo first, then do it yourself.',
          data: {
            demo: {
              actions: [{ type: 'click', delay: 5 }],
              duration: 5,
              handoffLabel: 'Your turn',
            },
          },
        },
      ],
      behavior: { scrollBehavior: 'none' },
    });
    const ui = new WalkLoomUI(engine);
    cleanups.push(() => {
      ui.destroy();
      engine.destroy();
    });

    await ui.init();
    await engine.start();

    const demoBtn = document.querySelector<HTMLButtonElement>('.walkloom-btn--demo');
    expect(demoBtn?.textContent).toBe('Show me');
    demoBtn!.click();

    await vi.waitFor(() => {
      expect(document.querySelector('.walkloom-tooltip__instruction')?.textContent).toContain(
        'Your turn',
      );
    });
    expect(realClick).not.toHaveBeenCalled();
  });
});

describe('§2.5 UI parity: progress template, focus target, updateStep live patch & highlight()', () => {
  it('supports {{current}} / {{total}} template strings in labels and ProgressIndicator', async () => {
    const p = new ProgressIndicator({ style: 'fraction', label: 'Step {{current}} / {{total}}' });
    p.update(1, 4);
    expect(p.element.textContent).toBe('Step 2 / 4');

    addEl('button', 'a');
    addEl('button', 'b');
    const engine = new WalkLoomEngine({
      steps: [
        { target: 'a', title: 'A' },
        { target: 'b', title: 'B' },
      ],
      behavior: { scrollBehavior: 'none' },
    });
    const ui = new WalkLoomUI(engine, {
      progressStyle: 'fraction',
      labels: { stepOf: '{{current}} / {{total}}' },
    });
    cleanups.push(() => {
      ui.destroy();
      engine.destroy();
    });
    await ui.init();
    await engine.start();
    expect(document.querySelector('.walkloom-progress-text')?.textContent).toBe('1 / 2');
  });

  it('honors per-step focus: target, none, and popover cleanly', async () => {
    const divTarget = addEl('div', 'box');
    const outsideBtn = addEl('button', 'outside');
    outsideBtn.focus();

    const engine = new WalkLoomEngine({
      steps: [
        { target: 'box', title: 'Focus none', focus: 'none' },
        { target: 'box', title: 'Focus target', focus: 'target' },
      ],
      behavior: { scrollBehavior: 'none' },
    });
    const ui = new WalkLoomUI(engine);
    cleanups.push(() => {
      ui.destroy();
      engine.destroy();
    });
    await ui.init();
    await engine.start();

    // focus: 'none' leaves focus where it was
    expect(document.activeElement).toBe(outsideBtn);

    await engine.next();
    expect(document.activeElement).toBe(divTarget);
    expect(divTarget.getAttribute('tabindex')).toBe('-1');

    await engine.skip('close');
    expect(divTarget.hasAttribute('tabindex')).toBe(false);
  });

  it('updates live tooltip in place via engine.updateStep() and renders one-off highlight()', async () => {
    const btn = addEl('button', 'solo');
    const engine = new WalkLoomEngine({
      steps: [{ target: { element: btn }, title: 'Initial' }],
      behavior: { scrollBehavior: 'none' },
    });
    const ui = new WalkLoomUI(engine);
    cleanups.push(() => {
      ui.destroy();
      engine.destroy();
    });
    await ui.init();
    await engine.start();

    const tooltipNode = document.querySelector('.walkloom-tooltip');
    expect(document.querySelector('.walkloom-tooltip__title')?.textContent).toBe('Initial');
    engine.updateStep({ title: 'Patched live', content: 'Updated body' });
    expect(document.querySelector('.walkloom-tooltip')).toBe(tooltipNode);
    expect(document.querySelector('.walkloom-tooltip__title')?.textContent).toBe('Patched live');
    expect(document.querySelector('.walkloom-tooltip__body')?.textContent).toBe('Updated body');
    ui.destroy();
    engine.destroy();

    const onDismiss = vi.fn();
    const handle = highlight(btn, {
      title: 'One-off',
      content: 'No tour needed',
      onDismiss,
    });
    cleanups.push(() => handle.destroy());
    await handle.ready;
    await tick();

    expect(document.querySelector('.walkloom-tooltip__title')?.textContent).toBe('One-off');
    document.querySelector<HTMLButtonElement>('.walkloom-btn--primary')!.click();
    await tick();
    expect(onDismiss).toHaveBeenCalledOnce();
    expect(document.querySelector('.walkloom-tooltip')).toBeNull();
  });
});
