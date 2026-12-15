import { describe, it, expect, afterEach, vi } from 'vitest';
import { WalkLoomEngine } from '../engine/engine';

/**
 * Action steps: the tour advances when the user performs the interaction,
 * not when they read about it and press Next.
 */

const engines: WalkLoomEngine[] = [];

function button(id: string, parent: HTMLElement = document.body): HTMLButtonElement {
  const el = document.createElement('button');
  el.id = id;
  el.dataset.tour = id;
  document.body.appendChild(parent === document.body ? el : el);
  if (parent !== document.body) parent.appendChild(el);
  return el;
}

function makeEngine(steps: ConstructorParameters<typeof WalkLoomEngine>[0]['steps']) {
  const engine = new WalkLoomEngine({
    headless: true,
    behavior: { scrollBehavior: 'none', targetTimeout: 200 },
    steps,
  });
  engines.push(engine);
  return engine;
}

afterEach(() => {
  for (const e of engines.splice(0)) e.destroy();
  document.body.innerHTML = '';
  vi.useRealTimers();
});

describe('action steps', () => {
  it('advances when the user clicks the target, not before', async () => {
    const target = button('export');
    button('second');
    const engine = makeEngine([
      { target: 'export', title: 'Click export', action: 'click' },
      { target: 'second', title: 'Done' },
    ]);
    await engine.start();

    expect(engine.getState().currentStepIndex).toBe(0);
    // Pressing Next does nothing while the action is outstanding.
    await engine.next();
    expect(engine.getState().currentStepIndex).toBe(0);

    target.click();
    await vi.waitFor(() => expect(engine.getState().currentStepIndex).toBe(1));
  });

  it('reports a pending action and clears it once performed', async () => {
    const target = button('export');
    const engine = makeEngine([
      { target: 'export', action: 'click' },
      { target: 'export', title: 'Two' },
    ]);
    await engine.start();

    expect(engine.isActionPending()).toBe(true);
    target.click();
    await vi.waitFor(() => expect(engine.isActionPending()).toBe(false));
  });

  it('ignores interactions elsewhere on the page', async () => {
    button('export');
    const other = button('unrelated');
    const engine = makeEngine([{ target: 'export', action: 'click' }, { target: 'export' }]);
    await engine.start();

    other.click();
    expect(engine.getState().currentStepIndex).toBe(0);
    expect(engine.isActionPending()).toBe(true);
  });

  it('counts a click on a descendant unless strict is set', async () => {
    const target = button('export');
    const icon = document.createElement('span');
    target.appendChild(icon);

    const loose = makeEngine([{ target: 'export', action: 'click' }, { target: 'export' }]);
    await loose.start();
    icon.click();
    await vi.waitFor(() => expect(loose.getState().currentStepIndex).toBe(1));
    loose.destroy(); // one tour at a time: the next start would queue behind it

    const strict = makeEngine([
      { target: 'export', action: { type: 'click', strict: true } },
      { target: 'export' },
    ]);
    await strict.start();
    icon.click();
    expect(strict.getState().currentStepIndex).toBe(0);
    target.click();
    await vi.waitFor(() => expect(strict.getState().currentStepIndex).toBe(1));
  });

  it('waits for typing on an input step', async () => {
    const input = document.createElement('input');
    input.dataset.tour = 'name';
    document.body.appendChild(input);
    button('second');

    const engine = makeEngine([
      {
        target: 'name',
        action: { type: 'input', when: (_e, el) => (el as HTMLInputElement).value.length >= 3 },
      },
      { target: 'second' },
    ]);
    await engine.start();

    input.value = 'ab';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(engine.getState().currentStepIndex).toBe(0);

    input.value = 'abc';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await vi.waitFor(() => expect(engine.getState().currentStepIndex).toBe(1));
  });

  it('listens for a custom app event name', async () => {
    const target = button('export');
    button('second');
    const engine = makeEngine([
      { target: 'export', action: { type: 'acme:exported' } },
      { target: 'second' },
    ]);
    await engine.start();

    target.dispatchEvent(new CustomEvent('acme:exported', { bubbles: true }));
    await vi.waitFor(() => expect(engine.getState().currentStepIndex).toBe(1));
  });

  it('honours an explicit action target different from the step target', async () => {
    button('export');
    const menuItem = button('menu-item');
    button('second');
    const engine = makeEngine([
      { target: 'export', action: { type: 'click', target: 'menu-item' } },
      { target: 'second' },
    ]);
    await engine.start();

    menuItem.click();
    await vi.waitFor(() => expect(engine.getState().currentStepIndex).toBe(1));
  });

  it('emits step:action with the originating event', async () => {
    const target = button('export');
    const engine = makeEngine([{ target: 'export', action: 'click' }, { target: 'export' }]);
    const seen: Array<{ stepId: string; event: Event | null }> = [];
    engine.on('step:action', (d) => seen.push({ stepId: d.stepId, event: d.event }));
    await engine.start();

    target.click();
    await vi.waitFor(() => expect(seen).toHaveLength(1));
    expect(seen[0]!.event).toBeInstanceOf(Event);
  });

  it('advance() satisfies the action programmatically', async () => {
    button('export');
    button('second');
    const engine = makeEngine([{ target: 'export', action: 'click' }, { target: 'second' }]);
    await engine.start();

    engine.advance();
    await vi.waitFor(() => expect(engine.getState().currentStepIndex).toBe(1));
  });

  it('nudges instead of advancing when Next is pressed too early', async () => {
    button('export');
    const engine = makeEngine([
      { target: 'export', action: { type: 'click', hint: 'Click Export to continue' } },
      { target: 'export' },
    ]);
    const nudges: Array<string | undefined> = [];
    engine.on('step:nudge', (d) => nudges.push(d.message));
    await engine.start();

    await engine.next();
    // The hint is the default nudge message, so the UI has something to say.
    expect(nudges).toEqual(['Click Export to continue']);
    expect(engine.getState().currentStepIndex).toBe(0);
  });

  it('lets blockNext: false keep Next working while still watching', async () => {
    const target = button('export');
    button('second');
    const engine = makeEngine([
      { target: 'export', action: { type: 'click', blockNext: false } },
      { target: 'second' },
    ]);
    await engine.start();

    expect(engine.isActionPending()).toBe(false);
    await engine.next();
    expect(engine.getState().currentStepIndex).toBe(1);
    void target;
  });

  it('keeps the step in place when autoAdvance is off', async () => {
    const target = button('export');
    button('second');
    const engine = makeEngine([
      { target: 'export', action: { type: 'click', autoAdvance: false } },
      { target: 'second' },
    ]);
    await engine.start();

    target.click();
    await vi.waitFor(() => expect(engine.isActionPending()).toBe(false));
    // Performed, but the tour waits for Next.
    expect(engine.getState().currentStepIndex).toBe(0);
    await engine.next();
    expect(engine.getState().currentStepIndex).toBe(1);
  });

  it('delays the advance so the user can see the result', async () => {
    vi.useFakeTimers();
    const target = button('export');
    button('second');
    const engine = makeEngine([
      { target: 'export', action: { type: 'click', delay: 500 } },
      { target: 'second' },
    ]);
    await engine.start();

    target.click();
    expect(engine.getState().currentStepIndex).toBe(0);
    await vi.advanceTimersByTimeAsync(600);
    expect(engine.getState().currentStepIndex).toBe(1);
  });

  it('emits step:action-timeout when the user never acts', async () => {
    vi.useFakeTimers();
    button('export');
    const engine = makeEngine([{ target: 'export', action: { type: 'click', timeout: 300 } }]);
    const timeouts: string[] = [];
    engine.on('step:action-timeout', (d) => timeouts.push(d.stepId));
    await engine.start();

    await vi.advanceTimersByTimeAsync(400);
    expect(timeouts).toHaveLength(1);
  });

  it('stops watching once the step is left, so a late click cannot double-advance', async () => {
    const target = button('export');
    button('second');
    button('third');
    const engine = makeEngine([
      { target: 'export', action: { type: 'click', blockNext: false } },
      { target: 'second' },
      { target: 'third' },
    ]);
    await engine.start();
    await engine.next();
    expect(engine.getState().currentStepIndex).toBe(1);

    target.click();
    await new Promise((r) => setTimeout(r, 20));
    expect(engine.getState().currentStepIndex).toBe(1);
  });

  it('still sees the click when the app stops propagation', async () => {
    const target = button('export');
    button('second');
    target.addEventListener('click', (e) => e.stopPropagation());
    const engine = makeEngine([{ target: 'export', action: 'click' }, { target: 'second' }]);
    await engine.start();

    target.click();
    await vi.waitFor(() => expect(engine.getState().currentStepIndex).toBe(1));
  });

  it("treats action 'none' as no action at all", async () => {
    button('export');
    button('second');
    const engine = makeEngine([{ target: 'export', action: 'none' }, { target: 'second' }]);
    await engine.start();

    expect(engine.isActionPending()).toBe(false);
    await engine.next();
    expect(engine.getState().currentStepIndex).toBe(1);
  });
});
