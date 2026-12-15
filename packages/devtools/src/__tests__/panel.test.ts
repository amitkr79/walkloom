import { describe, it, expect, afterEach, vi } from 'vitest';
import { WalkLoomEngine } from '@walkloom/core';
import { openInspector, type InspectorHandle } from '../panel/inspector-entry';
import { mountPanel } from '../panel/entry';
import { DevToolsAgent } from '../agent';
import { createChannel } from '../transport';
import { HOOK_NAME, installHook } from '../hook';

let inspector: InspectorHandle | null = null;
let engine: WalkLoomEngine | null = null;

afterEach(() => {
  inspector?.close();
  engine?.destroy();
  inspector = null;
  engine = null;
  document.body.innerHTML = '';
  delete (globalThis as Record<string, unknown>)[HOOK_NAME];
});

function setup() {
  document.body.innerHTML = '<button data-tour="a">A</button><button data-tour="b">B</button>';
  engine = new WalkLoomEngine({
    id: 'panel-demo',
    headless: true,
    behavior: { scrollBehavior: 'none' },
    steps: [
      { id: 'a', target: 'a', title: 'Alpha' },
      { id: 'b', target: 'b', title: 'Beta' },
    ],
  });
  // Engine existed before the hook: hand it over explicitly.
  inspector = openInspector({ engines: [engine] });
  const shadow = document.querySelector(
    '[data-walkloom-devtools="inspector"] .tfd-host',
  )!.shadowRoot!;
  const $ = <T extends Element = HTMLElement>(sel: string) => shadow.querySelector<T>(sel);
  const $$ = (sel: string) => Array.from(shadow.querySelectorAll<HTMLElement>(sel));
  const tab = (name: string) => $(`[data-tab="${name}"]`)!.click();
  return { $, $$, tab, engine };
}

describe('DevTools panel (in-page inspector)', () => {
  it('puts the CSP nonce on the panel style element', () => {
    document.body.innerHTML = '';
    inspector = openInspector({ nonce: 'abc123' });
    const style = document
      .querySelector('[data-walkloom-devtools="inspector"] .tfd-host')!
      .shadowRoot!.querySelector('style')!;
    expect(style.nonce).toBe('abc123');
  });

  it('lists the tour and shows its live state', async () => {
    const { $, $$, engine } = setup();
    await vi.waitFor(() => expect($('.status')!.textContent).toBe('1 tour'));
    await engine.start();
    await vi.waitFor(() => expect($$('tbody tr')).toHaveLength(2));
    await vi.waitFor(() => expect($('tr.current')!.textContent).toContain('Alpha'));
  });

  it('controls drive the real engine', async () => {
    const { $$, engine } = setup();
    await engine.start();
    await vi.waitFor(() => expect($$('.controls button').length).toBeGreaterThan(0));
    $$('.controls button')
      .find((b) => b.textContent === 'Next ▶')!
      .click();
    await vi.waitFor(() => expect(engine.getState().currentStepIndex).toBe(1));
  });

  it('a breakpoint checkbox pauses the tour when that step shows', async () => {
    const { $, engine } = setup();
    await engine.start();
    const box = await vi.waitFor(() => {
      const el = $<HTMLInputElement>('input[aria-label="Breakpoint on b"]');
      expect(el).toBeTruthy();
      return el!;
    });
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    await vi.waitFor(async () =>
      expect(
        (await inspector!.agent.run('getState', { tourId: 'panel-demo' }))!.breakpoints,
      ).toEqual(['b']),
    );
    await engine.next();
    expect(engine.isPaused).toBe(true);
    await vi.waitFor(() => expect($('.meta')!.textContent).toContain('paused at breakpoint "b"'));
  });

  it('events stream into a virtualized log', async () => {
    const { $, $$, tab, engine } = setup();
    tab('events');
    await engine.start();
    await engine.next();
    await vi.waitFor(() =>
      expect(
        $$('.row')
          .map((r) => r.textContent)
          .join(),
      ).toContain('step:show'),
    );
    // Only a window of rows is in the DOM; the spacer carries the full height.
    expect(parseInt($('.spacer')!.style.height, 10)).toBeGreaterThanOrEqual($$('.row').length * 22);
  });

  it('export renders code for the selected format', async () => {
    const { $, tab } = setup();
    await vi.waitFor(() => expect($('.status')!.textContent).toBe('1 tour'));
    tab('export');
    await vi.waitFor(() => expect($('pre.code')!.textContent).toContain('PanelDemoTour'));
  });

  // ── Builder button ─────────────────────────────────────

  it('opens the builder in the page and keeps its label in step', async () => {
    const { $, engine } = setup();
    await engine.start();
    const btn = await vi.waitFor(() => {
      const el = $<HTMLButtonElement>('.builder-btn');
      expect(el?.hidden).toBe(false); // the in-page agent can open one
      return el!;
    });
    expect(btn.textContent).toBe('⚡ Builder');

    btn.click();
    // The builder mounts into the page's own document, not the panel's shadow root.
    await vi.waitFor(
      () => expect(document.querySelectorAll('[data-walkloom-builder]').length).toBeGreaterThan(0),
      { timeout: 5000 },
    );
    await vi.waitFor(() => expect(btn.textContent).toBe('✕ Close builder'), { timeout: 5000 });

    // Closing it from the builder's own × resets the panel's label.
    document
      .querySelector('[data-walkloom-builder="app"]')!
      .shadowRoot!.querySelector<HTMLButtonElement>('button[aria-label="Close builder"]')!
      .click();
    await vi.waitFor(() => expect(btn.textContent).toBe('⚡ Builder'), { timeout: 5000 });

    // And the button can open it again.
    btn.click();
    await vi.waitFor(() => expect(btn.textContent).toBe('✕ Close builder'), { timeout: 5000 });
    btn.click();
    await vi.waitFor(() => expect(btn.textContent).toBe('⚡ Builder'), { timeout: 5000 });
  });

  it('closing the inspector also tears down the builder it opened', async () => {
    const { $, engine } = setup();
    await engine.start();
    const btn = await vi.waitFor(
      () => {
        const el = $<HTMLButtonElement>('.builder-btn');
        expect(el).toBeTruthy();
        return el!;
      },
      { timeout: 5000 },
    );
    btn.click();
    await vi.waitFor(
      () => expect(document.querySelector('[data-walkloom-builder="app"]')).not.toBeNull(),
      { timeout: 5000 },
    );

    inspector!.close();
    inspector = null;
    await vi.waitFor(
      () => expect(document.querySelector('[data-walkloom-builder="app"]')).toBeNull(),
      { timeout: 5000 },
    );
  });

  it('hides the button when the page cannot open a builder', async () => {
    document.body.innerHTML = '';
    const hook = installHook();
    const [pageSide, panelSide] = createChannel();
    const agent = new DevToolsAgent(pageSide, { hook }); // no loadBuilder
    const host = document.createElement('div');
    document.body.append(host);
    const panel = mountPanel(host, panelSide);
    try {
      const btn = await vi.waitFor(() => {
        const el = host
          .querySelector('.tfd-host')!
          .shadowRoot!.querySelector<HTMLButtonElement>('.builder-btn');
        expect(el).toBeTruthy();
        return el!;
      });
      // `hello` answered builder:false, so the affordance stays hidden.
      await vi.waitFor(() => expect(btn.hidden).toBe(true));
    } finally {
      panel.destroy();
      agent.dispose();
      host.remove();
    }
  });

  it('close removes the window and stops the agent', () => {
    setup();
    inspector!.close();
    inspector = null;
    expect(document.querySelector('[data-walkloom-devtools]')).toBeNull();
  });
});
