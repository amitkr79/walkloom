import { describe, it, expect, afterEach, vi } from 'vitest';
import { WalkLoomEngine } from '../engine/engine';
import { blockedPath } from '../overlay/overlay';
import { waitForTarget } from '../targeting/resolver';
import type { WalkLoomConfig } from '../types';

/** §2.2 interaction control and §2.3 element lifecycle. */

const engines: WalkLoomEngine[] = [];

function el(id: string, tag = 'button'): HTMLElement {
  const node = document.createElement(tag);
  node.id = id;
  node.dataset.tour = id;
  node.textContent = id;
  document.body.appendChild(node);
  return node;
}

function makeEngine(config: Partial<WalkLoomConfig> & Pick<WalkLoomConfig, 'steps'>) {
  const engine = new WalkLoomEngine({
    headless: true,
    ...config,
    behavior: {
      scrollBehavior: 'none',
      targetTimeout: 150,
      targetRetryInterval: 20,
      ...config.behavior,
    },
  });
  engines.push(engine);
  return engine;
}

/** Records which listeners an event reached. */
function spyListeners(target: HTMLElement, type: string) {
  const hits: string[] = [];
  const add = (node: EventTarget, name: string) =>
    node.addEventListener(type, () => hits.push(name));
  add(document, 'document');
  add(document.body, 'body');
  add(target, 'target');
  return hits;
}

afterEach(() => {
  for (const e of engines.splice(0)) e.destroy();
  document.body.innerHTML = '';
  vi.useRealTimers();
});

describe('blockTargetInteraction', () => {
  it('true blocks clicks and Enter/Space on the target before any app listener', async () => {
    const target = el('save');
    const engine = makeEngine({ steps: [{ target: 'save', blockTargetInteraction: true }] });
    await engine.start();

    const clicks = spyListeners(target, 'click');
    const keys = spyListeners(target, 'keydown');
    target.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    target.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    expect(clicks).toEqual([]);
    expect(keys).toEqual([]);

    // Other keys are not interactions.
    target.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    expect(keys).toEqual(['target', 'body', 'document']);
  });

  it("'clicks' blocks pointer activation but leaves keyboard activation alone", async () => {
    const target = el('save');
    const engine = makeEngine({ steps: [{ target: 'save', blockTargetInteraction: 'clicks' }] });
    await engine.start();

    const clicks = spyListeners(target, 'click');
    target.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    expect(clicks).toEqual([]);
    // Enter on a button produces a click with detail 0.
    target.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
    expect(clicks).toEqual(['target', 'body', 'document']);
  });

  it('allowInteractionWithHighlighted: false acts as blockTargetInteraction: clicks', async () => {
    const target = el('save');
    const engine = makeEngine({
      behavior: { allowInteractionWithHighlighted: false },
      steps: [{ target: 'save' }],
    });
    await engine.start();
    const clicks = spyListeners(target, 'click');
    target.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    expect(clicks).toEqual([]);
  });

  it('stops blocking once the step hides', async () => {
    const target = el('save');
    el('next');
    const engine = makeEngine({
      steps: [{ target: 'save', blockTargetInteraction: true }, { target: 'next' }],
    });
    await engine.start();
    await engine.next();
    const clicks = spyListeners(target, 'click');
    target.click();
    expect(clicks).toEqual(['target', 'body', 'document']);
  });
});

describe('onInteraction', () => {
  it('a vetoed interaction never reaches document, body or the element', async () => {
    const danger = el('danger');
    const safe = el('safe');
    el('step');
    const seen: string[] = [];
    const engine = makeEngine({
      steps: [
        {
          target: 'step',
          onInteraction: (event) => {
            seen.push(event.type);
            return (event.target as Element).id !== 'danger';
          },
        },
      ],
    });
    await engine.start();

    const dangerHits = spyListeners(danger, 'click');
    danger.click();
    expect(dangerHits).toEqual([]);

    const safeHits = spyListeners(safe, 'click');
    safe.click();
    expect(safeHits).toEqual(['target', 'body', 'document']);
    expect(seen).toContain('click');
  });

  it('is not consulted for the tour UI itself', async () => {
    el('step');
    const tooltipButton = document.createElement('button');
    tooltipButton.className = 'walkloom-btn walkloom-btn--primary';
    document.body.appendChild(tooltipButton);
    const handler = vi.fn(() => false);
    const engine = makeEngine({
      behavior: { onInteraction: handler },
      steps: [{ target: 'step' }],
    });
    await engine.start();

    const hits = spyListeners(tooltipButton, 'click');
    tooltipButton.click();
    expect(handler).not.toHaveBeenCalled();
    expect(hits).toEqual(['target', 'body', 'document']);
  });
});

describe('overlay interaction modes', () => {
  /** True when the clip path made of axis-aligned cells covers (x, y). */
  function covered(path: string, x: number, y: number): boolean {
    const cells = [...path.matchAll(/M(-?[\d.]+) (-?[\d.]+)H(-?[\d.]+)V(-?[\d.]+)/g)];
    return cells.some(([, l, t, r, b]) => x > +l! && x < +r! && y > +t! && y < +b!);
  }

  it('blockedPath leaves every hole open, including overlapping ones', () => {
    const d = blockedPath([
      [100, 100, 200, 140],
      [150, 120, 260, 300],
    ]);
    expect(covered(d, 50, 50)).toBe(true);
    expect(covered(d, 120, 110)).toBe(false); // first hole
    expect(covered(d, 175, 130)).toBe(false); // overlap
    expect(covered(d, 250, 280)).toBe(false); // second hole
    expect(covered(d, 120, 200)).toBe(true); // between them
  });

  it('allowedElements cut extra click-through holes and are re-resolved', async () => {
    el('menu-button');
    const engine = makeEngine({
      headless: false,
      steps: [{ target: 'menu-button', allowedElements: '.dropdown' }],
    });
    await engine.start();
    const svg = document.querySelector<SVGSVGElement>('svg[data-walkloom-overlay]')!;
    const holesBefore = (svg.style.clipPath.match(/Z/g) ?? []).length;

    const menu = document.createElement('div');
    menu.className = 'dropdown';
    menu.getBoundingClientRect = () => new DOMRect(400, 400, 100, 100);
    document.body.appendChild(menu);
    await vi.waitFor(() =>
      expect((svg.style.clipPath.match(/Z/g) ?? []).length).toBeGreaterThan(holesBefore),
    );
  });

  it('allowPageInteraction keeps the backdrop visible but lets input through', async () => {
    el('a');
    el('b');
    const engine = makeEngine({
      headless: false,
      animation: { duration: 0 },
      steps: [{ target: 'a', allowPageInteraction: true }, { target: 'b' }],
    });
    await engine.start();
    const svg = document.querySelector<SVGSVGElement>('svg[data-walkloom-overlay]')!;
    expect(svg.style.pointerEvents).toBe('none');
    expect(svg.style.opacity).not.toBe('0');

    await engine.next();
    expect(svg.style.pointerEvents).toBe('auto');
  });
});

describe('element lifecycle', () => {
  it('follows a re-rendered target and emits target:changed once per swap', async () => {
    const first = el('row');
    const engine = makeEngine({ steps: [{ target: 'row', title: 'Row' }] });
    const changed = vi.fn();
    const shown = vi.fn();
    engine.on('target:changed', changed);
    engine.on('step:show', shown);
    await engine.start();

    const second = document.createElement('button');
    second.dataset.tour = 'row';
    first.replaceWith(second);

    await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
    expect(changed.mock.calls[0]![0]).toMatchObject({ oldElement: first, newElement: second });
    expect(engine.currentStep?.element).toBe(second);
    expect(shown).toHaveBeenCalledTimes(1);
    expect(engine.getState().currentStepIndex).toBe(0);
  });

  it('counts the action on the re-rendered target', async () => {
    const first = el('go');
    el('done');
    const engine = makeEngine({ steps: [{ target: 'go', action: 'click' }, { target: 'done' }] });
    await engine.start();
    const second = document.createElement('button');
    second.dataset.tour = 'go';
    first.replaceWith(second);
    await vi.waitFor(() => expect(engine.currentStep?.element).toBe(second));

    second.click();
    await vi.waitFor(() => expect(engine.getState().currentStepIndex).toBe(1));
  });

  it('waitForRemoved advances when the target disappears', async () => {
    const modal = el('modal', 'div');
    el('after');
    const engine = makeEngine({
      steps: [{ target: 'modal', waitForRemoved: Infinity }, { target: 'after' }],
    });
    await engine.start();
    modal.remove();
    await vi.waitFor(() => expect(engine.getState().currentStepIndex).toBe(1));
  });

  it('waitForRemoved stops watching after its window', async () => {
    const modal = el('modal', 'div');
    el('after');
    const missing = vi.fn(() => 'stay' as const);
    const engine = makeEngine({
      steps: [
        { target: 'modal', waitForRemoved: 0, onTargetMissing: missing },
        { target: 'after' },
      ],
    });
    await engine.start();
    await new Promise((r) => setTimeout(r, 10));
    modal.remove();
    await vi.waitFor(() => expect(missing).toHaveBeenCalled());
    expect(engine.getState().currentStepIndex).toBe(0);
  });

  it('a removed target that does not come back falls to onTargetMissing (skip by default)', async () => {
    const gone = el('gone');
    el('after');
    const engine = makeEngine({ steps: [{ target: 'gone' }, { target: 'after' }] });
    await engine.start();
    gone.remove();
    await vi.waitFor(() => expect(engine.getState().currentStepIndex).toBe(1), { timeout: 2000 });
  });

  it("'stay' on removal keeps the step and re-attaches when the target returns", async () => {
    const gone = el('gone');
    el('after');
    const changed = vi.fn();
    const engine = makeEngine({
      steps: [{ target: 'gone', onTargetMissing: 'stay' }, { target: 'after' }],
    });
    engine.on('target:changed', changed);
    await engine.start();
    gone.remove();
    await new Promise((r) => setTimeout(r, 300));
    expect(engine.getState().currentStepIndex).toBe(0);

    el('gone');
    await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
    expect(engine.getState().currentStepIndex).toBe(0);
  });

  it('onTargetMissing receives the cause and its policy is applied on timeout', async () => {
    el('one');
    const cases: string[] = [];
    const engine = makeEngine({
      behavior: {
        onTargetMissing: ({ cause }) => {
          cases.push(cause);
          return 'stay';
        },
      },
      steps: [{ target: 'one' }, { target: 'never' }, { target: 'one' }],
    });
    await engine.start();
    await engine.next();
    expect(cases).toEqual(['timeout']);
    expect(engine.getState().currentStepIndex).toBe(0);
    expect(engine.isActive).toBe(true);
  });

  it("'previous' on timeout goes to the step before the missing one", async () => {
    el('one');
    el('two');
    const engine = makeEngine({
      steps: [
        { target: 'one' },
        { target: 'two' },
        { target: 'never', onTargetMissing: 'previous' },
      ],
    });
    await engine.start(2);
    expect(engine.getState().currentStepIndex).toBe(1);
  });

  it('onWaitingForTarget gets a signal that aborts once the target appears', async () => {
    let signal: AbortSignal | null = null;
    const engine = makeEngine({
      steps: [{ target: 'late', onWaitingForTarget: (_step, s) => (signal = s) }],
    });
    const started = engine.start();
    await vi.waitFor(() => expect(signal).not.toBeNull());
    expect(signal!.aborted).toBe(false);
    el('late');
    await started;
    expect(signal!.aborted).toBe(true);
    expect(engine.currentStep?.element?.id).toBe('late');
  });

  it('onWaitingForTarget is not called when the target is already there', async () => {
    el('here');
    const waiting = vi.fn();
    const engine = makeEngine({ steps: [{ target: 'here', onWaitingForTarget: waiting }] });
    await engine.start();
    expect(waiting).not.toHaveBeenCalled();
  });

  it('waitForTarget rejects with AbortError when its signal aborts', async () => {
    const ctrl = new AbortController();
    const wait = waitForTarget('nope', { timeout: 5000, signal: ctrl.signal });
    ctrl.abort();
    await expect(wait).rejects.toMatchObject({ name: 'AbortError' });
  });
});
