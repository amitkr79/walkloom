import { describe, it, expect, afterEach, vi } from 'vitest';
import { defaultTheme } from '../styles/variables';
import { WalkLoomEngine } from '@walkloom/core';
import {
  WalkLoomUI,
  loadPack,
  resolvePackAsync,
  corporatePack,
  darkPack,
  neonPack,
  type WalkLoomPack,
} from '../index';

const primary = () =>
  getComputedStyle(document.documentElement).getPropertyValue('--wl-color-primary').trim();

// Destroyed after each test: a tour left running holds the one-tour lock.
const engines: WalkLoomEngine[] = [];
function modalTour() {
  const engine = new WalkLoomEngine({
    steps: [
      { type: 'modal', title: 'One' },
      { type: 'modal', title: 'Two' },
    ],
    behavior: { scrollBehavior: 'none' },
  });
  engines.push(engine);
  return engine;
}

let ui: WalkLoomUI | null = null;
afterEach(() => {
  ui?.destroy();
  ui = null;
  for (const e of engines.splice(0)) e.destroy();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('loadPack', () => {
  it('loads a built-in pack once and caches it', async () => {
    const [a, b] = await Promise.all([loadPack('neon'), loadPack('neon')]);
    expect(a).toBe(neonPack);
    expect(b).toBe(a);
    expect(await loadPack('neon')).toBe(a);
  });

  it('rejects unknown names, including Object.prototype keys', async () => {
    await expect(loadPack('nope')).rejects.toThrow(/Unknown pack "nope".*neon/);
    await expect(loadPack('constructor')).rejects.toThrow(/Unknown pack/);
  });
});

describe('WalkLoomUI with a lazily loaded pack', () => {
  it('draws no step before its pack has arrived, even when init is not awaited', async () => {
    const engine = modalTour();
    ui = new WalkLoomUI(engine, { pack: 'cinematic' });
    const packAtRender: Array<string | undefined> = [];
    const render = vi.spyOn(
      WalkLoomUI.prototype as unknown as { renderStep: () => void },
      'renderStep',
    );
    render.mockImplementation(function (this: WalkLoomUI) {
      packAtRender.push(this.getPack()?.name);
    });

    const ready = ui.init(); // not awaited before the tour starts
    await engine.start();
    await ready;
    await vi.waitFor(() => expect(packAtRender).toEqual(['cinematic']));
  });

  it('applies the pack named last when calls overlap', async () => {
    ui = new WalkLoomUI(modalTour());
    await ui.init();
    const first = ui.setPack('glass');
    const second = ui.setPack('dark');
    await Promise.all([first, second]);
    expect(ui.getPack()).toBe(darkPack);
    expect(primary()).toBe(darkPack.tokens.colors.primary);
  });

  it('lets a later setTheme win over a pack still loading', async () => {
    ui = new WalkLoomUI(modalTour());
    await ui.init();
    const loading = ui.setPack('playful');
    ui.setTheme('default');
    await loading;
    expect(ui.getPack()).toBeNull();
    expect(primary()).toBe(defaultTheme.colors.primary);
  });

  it('switches synchronously to a pack that has loaded before, or a pack object', async () => {
    await loadPack('neon');
    ui = new WalkLoomUI(modalTour());
    await ui.init();
    void ui.setPack('neon');
    expect(ui.getPack()).toBe(neonPack);
    const custom: WalkLoomPack = { name: 'custom', tokens: darkPack.tokens };
    void ui.setPack(custom);
    expect(ui.getPack()).toBe(custom);
  });

  it('keeps the tour going with the theme when a pack fails to load', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const engine = modalTour();
    ui = new WalkLoomUI(engine, { pack: 'missing' as 'neon' });
    await ui.init();
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringMatching(/missing/) }),
    );
    await engine.start();
    await vi.waitFor(() =>
      expect(document.querySelector('.walkloom-modal__title')?.textContent).toBe('One'),
    );
    expect(ui.getPack()).toBeNull();
  });

  it('loads a named theme on demand, as tokens only', async () => {
    ui = new WalkLoomUI(modalTour(), { theme: 'corporate' });
    await ui.init();
    expect(primary()).toBe(corporatePack.tokens.colors.primary);
    expect(ui.getPack()).toBeNull();
  });

  it('setPack rejects for an unknown name, so callers can tell', async () => {
    ui = new WalkLoomUI(modalTour());
    await ui.init();
    await expect(ui.setPack('nope' as 'neon')).rejects.toThrow(/Unknown pack/);
    const custom: WalkLoomPack = { name: 'custom', tokens: darkPack.tokens };
    await expect(resolvePackAsync(custom)).resolves.toBe(custom);
    await expect(resolvePackAsync('neon')).resolves.toBe(neonPack);
  });
});

describe('Per-step camera depth-of-field (blur + dim)', () => {
  it('applies step.data.camera blur and dim when entering a step and clears on next step', async () => {
    const a = document.createElement('button');
    a.dataset.tour = 'cam-a';
    const b = document.createElement('button');
    b.dataset.tour = 'cam-b';
    document.body.append(a, b);

    const engine = new WalkLoomEngine({
      behavior: { scrollBehavior: 'none', targetTimeout: 50 },
      steps: [
        { target: 'cam-a', title: 'Step A', data: { camera: { blur: 8, dim: 0.65 } } },
        { target: 'cam-b', title: 'Step B' },
      ],
    });
    engines.push(engine);
    ui = new WalkLoomUI(engine);
    await ui.init();
    await engine.start();

    await vi.waitFor(() =>
      expect(document.querySelector('div[data-walkloom-overlay]')).not.toBeNull(),
    );
    const blurEl = document.querySelector('div[data-walkloom-overlay]') as HTMLDivElement;
    expect(blurEl.style.backdropFilter).toContain('blur(8px)');
    const backdropRect = document.querySelector(
      'svg[data-walkloom-overlay] > rect',
    ) as SVGRectElement;
    expect(backdropRect.style.fillOpacity).toBe('0.65');

    await engine.next();
    await vi.waitFor(() => expect(document.querySelector('div[data-walkloom-overlay]')).toBeNull());
    expect(backdropRect.style.fillOpacity).toBe('');
    engine.destroy();
  });
});
