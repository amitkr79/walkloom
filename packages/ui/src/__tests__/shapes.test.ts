import { describe, it, expect, afterEach, vi } from 'vitest';
import { WalkLoomEngine } from '@walkloom/core';
import { SeededRandom, wobblePath, doubleStrokePath, wobblePoints } from '../shapes/wobble';
import {
  rectPath,
  blobPath,
  speechBubblePath,
  handDrawnRectPath,
  shieldPath,
  ellipsePath,
  shapeGenerators,
} from '../shapes/paths';
import { ShapeDecoration, resolveShapeConfig } from '../shapes/decoration';
import { TextAnnotation, AnnotationManager } from '../shapes/annotations';
import { TooltipRenderer } from '../components/tooltip';
import { WalkLoomUI } from '../renderer';
import type { ShapeName } from '../shapes/types';

describe('SeededRandom', () => {
  it('produces deterministic sequences', () => {
    const a = new SeededRandom(42);
    const b = new SeededRandom(42);
    const valuesA = Array.from({ length: 10 }, () => a.next());
    const valuesB = Array.from({ length: 10 }, () => b.next());
    expect(valuesA).toEqual(valuesB);
  });

  it('produces different sequences for different seeds', () => {
    const a = new SeededRandom(42);
    const b = new SeededRandom(99);
    const valuesA = Array.from({ length: 5 }, () => a.next());
    const valuesB = Array.from({ length: 5 }, () => b.next());
    expect(valuesA).not.toEqual(valuesB);
  });

  it('returns values in [0, 1)', () => {
    const rng = new SeededRandom(1);
    for (let i = 0; i < 100; i++) {
      const v = rng.next();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('nextBipolar returns values in [-1, 1)', () => {
    const rng = new SeededRandom(1);
    for (let i = 0; i < 100; i++) {
      const v = rng.nextBipolar();
      expect(v).toBeGreaterThanOrEqual(-1);
      expect(v).toBeLessThan(1);
    }
  });
});

describe('wobblePath', () => {
  it('returns a valid SVG path string', () => {
    const result = wobblePath('M0,0 L100,0 L100,100 L0,100 Z', { intensity: 0.5, seed: 42 });
    expect(result).toMatch(/^M/);
    expect(result.length).toBeGreaterThan(0);
  });

  it('is deterministic with the same seed', () => {
    const path = 'M10,10 L200,10 L200,100 L10,100 Z';
    const a = wobblePath(path, { intensity: 0.5, seed: 42 });
    const b = wobblePath(path, { intensity: 0.5, seed: 42 });
    expect(a).toBe(b);
  });

  it('produces different results with different seeds', () => {
    const path = 'M10,10 L200,10 L200,100 L10,100 Z';
    const a = wobblePath(path, { intensity: 0.5, seed: 42 });
    const b = wobblePath(path, { intensity: 0.5, seed: 99 });
    expect(a).not.toBe(b);
  });

  it('intensity 0 returns near-original path', () => {
    const path = 'M10,10 L200,10 L200,100 L10,100 Z';
    const result = wobblePath(path, { intensity: 0, seed: 42 });
    expect(result).toContain('M10,10');
  });

  it('handles curve commands', () => {
    const path = 'M10,10 C50,0 150,0 200,10';
    const result = wobblePath(path, { intensity: 0.3, seed: 42 });
    expect(result).toMatch(/^M/);
  });

  it('handles relative commands (h/v/l) and scientific notation without NaN', () => {
    const rect = rectPath(200, 100, 10);
    const wobbledRect = wobblePath(rect, { intensity: 0.5, seed: 42 });
    expect(wobbledRect).not.toContain('NaN');
    expect(wobbledRect).not.toBe(rect);

    const rel = 'M10 10 h100 v50 l-100 0 z';
    const wobbledRel = wobblePath(rel, { intensity: 0.6, seed: 7 });
    expect(wobbledRel).not.toContain('NaN');
    expect(wobbledRel).toContain('L');

    const sci = 'M1e-5,2.5e-4 L100-20 L0,0 Z';
    const wobbledSci = wobblePath(sci, { intensity: 0.5, seed: 1 });
    expect(wobbledSci).not.toContain('NaN');
  });
});

describe('doubleStrokePath', () => {
  it('returns a path different from the primary wobble', () => {
    const path = 'M10,10 L200,10 L200,100 L10,100 Z';
    const primary = wobblePath(path, { intensity: 0.5, seed: 42 });
    const secondary = doubleStrokePath(path, { intensity: 0.5, seed: 42 });
    expect(secondary).not.toBe(primary);
  });

  it('is deterministic', () => {
    const path = 'M10,10 L200,10 L200,100 L10,100 Z';
    const a = doubleStrokePath(path, { intensity: 0.5, seed: 42 });
    const b = doubleStrokePath(path, { intensity: 0.5, seed: 42 });
    expect(a).toBe(b);
  });
});

describe('Path generators', () => {
  describe('rectPath', () => {
    it('generates a valid path for a rectangle', () => {
      const d = rectPath(300, 150, 8);
      expect(d).toMatch(/^M/);
      expect(d).toContain('Z');
    });

    it('handles zero radius', () => {
      const d = rectPath(300, 150, 0);
      expect(d).toMatch(/^M/);
    });
  });

  describe('blobPath', () => {
    it('generates a closed path', () => {
      const d = blobPath(300, 150, 42);
      expect(d).toMatch(/^M/);
      expect(d).toContain('Z');
    });

    it('is deterministic with the same seed', () => {
      const a = blobPath(300, 150, 42);
      const b = blobPath(300, 150, 42);
      expect(a).toBe(b);
    });

    it('produces different shapes for different seeds', () => {
      const a = blobPath(300, 150, 42);
      const b = blobPath(300, 150, 99);
      expect(a).not.toBe(b);
    });
  });

  describe('speechBubblePath', () => {
    it('generates a path with default options', () => {
      const d = speechBubblePath(300, 150);
      expect(d).toMatch(/^M/);
      expect(d).toContain('Z');
    });

    it('respects tailSide option', () => {
      const bottom = speechBubblePath(300, 150, { tailSide: 'bottom' });
      const top = speechBubblePath(300, 150, { tailSide: 'top' });
      expect(bottom).not.toBe(top);
    });
  });

  describe('handDrawnRectPath', () => {
    it('generates a valid closed path', () => {
      const d = handDrawnRectPath(300, 150);
      expect(d).toMatch(/^M/);
      expect(d).toContain('Z');
    });
  });

  describe('shieldPath', () => {
    it('generates a valid path', () => {
      const d = shieldPath(300, 180);
      expect(d).toMatch(/^M/);
      expect(d).toContain('Z');
    });
  });

  describe('ellipsePath', () => {
    it('generates a valid path', () => {
      const d = ellipsePath(300, 150);
      expect(d).toMatch(/^M/);
      expect(d).toContain('Z');
    });
  });

  describe('shapeGenerators registry', () => {
    it('has entries for all ShapeNames', () => {
      const names: ShapeName[] = [
        'rect',
        'blob',
        'speechBubble',
        'handDrawnRect',
        'shield',
        'ellipse',
      ];
      for (const name of names) {
        expect(shapeGenerators[name]).toBeTypeOf('function');
      }
    });

    it('each generator returns a valid path', () => {
      for (const [name, gen] of Object.entries(shapeGenerators)) {
        const d = gen(200, 100);
        expect(d, `${name} should return a path starting with M`).toMatch(/^M/);
      }
    });
  });
});

describe('wobblePoints', () => {
  it('returns the same number of points', () => {
    const points: Array<[number, number]> = [
      [0, 0],
      [100, 0],
      [100, 100],
      [0, 100],
    ];
    const result = wobblePoints(points, { intensity: 0.5, seed: 42, doubleStroke: false });
    expect(result).toHaveLength(4);
  });

  it('is deterministic', () => {
    const points: Array<[number, number]> = [
      [0, 0],
      [100, 0],
      [100, 100],
      [0, 100],
    ];
    const config = { intensity: 0.5, seed: 42, doubleStroke: false };
    const a = wobblePoints(points, config);
    const b = wobblePoints(points, config);
    expect(a).toEqual(b);
  });
});

describe('ShapeDecoration, annotations, and WalkLoomUI integration', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    document.head.innerHTML = '';
    vi.restoreAllMocks();
    Object.defineProperty(window, 'matchMedia', { writable: true, value: undefined });
  });

  it('resolveShapeConfig merges pack wobble defaults and step overrides', () => {
    expect(resolveShapeConfig(undefined, undefined)).toBeNull();
    const resolved = resolveShapeConfig(
      {
        tooltip: {
          shape: 'handDrawnRect',
          stroke: '#78716c',
          wobble: { intensity: 0.7, seed: 42 },
        },
        wobble: { intensity: 0.7, seed: 42 },
      },
      { shape: 'blob', wobble: { seed: 7 } },
    );
    expect(resolved).toEqual({
      shape: 'blob',
      stroke: '#78716c',
      wobble: { intensity: 0.7, seed: 7 },
    });
    const disabled = resolveShapeConfig(
      { tooltip: { shape: 'handDrawnRect', wobble: { intensity: 0.7, seed: 42 } } },
      { wobble: false },
    );
    expect(disabled?.wobble).toBe(false);
  });

  it('ShapeDecoration injects shape CSS lazily, applies className/morph, and skips wobble on reduced motion', () => {
    const tooltip = document.createElement('div');
    Object.defineProperty(tooltip, 'offsetWidth', { value: 280 });
    Object.defineProperty(tooltip, 'offsetHeight', { value: 120 });
    document.body.appendChild(tooltip);

    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: vi.fn().mockReturnValue({ matches: true }),
    });

    const deco = new ShapeDecoration({
      shape: 'handDrawnRect',
      wobble: { intensity: 0.8, seed: 42, doubleStroke: true },
      morph: true,
      className: 'custom-shape',
    });
    deco.attach(tooltip, 'bottom');

    const svg = tooltip.querySelector('svg.wl-shape')!;
    expect(svg).not.toBeNull();
    expect(tooltip.dataset.shape).toBe('handDrawnRect');
    expect(svg.classList.contains('wl-shape--morph')).toBe(true);
    expect(svg.classList.contains('custom-shape')).toBe(true);
    expect(document.getElementById('walkloom-shape-styles')).not.toBeNull();
    // Under prefers-reduced-motion, wobble & doubleStroke are disabled.
    expect(svg.querySelectorAll('path')).toHaveLength(1);
    expect(svg.querySelector('path')!.getAttribute('d')).toBe(handDrawnRectPath(280, 120));
    deco.detach();
    expect(tooltip.dataset.shape).toBeUndefined();

    // Without reduced motion, doubleStroke emits a stroke-only secondary pass.
    Object.defineProperty(window, 'matchMedia', { writable: true, value: undefined });
    const full = new ShapeDecoration({
      shape: 'handDrawnRect',
      wobble: { intensity: 0.7, seed: 42, doubleStroke: true },
      fill: '#faf9f6',
    });
    full.attach(tooltip, 'bottom');
    const paths = tooltip.querySelectorAll('svg.wl-shape path');
    expect(paths).toHaveLength(2);
    expect(paths[0]!.getAttribute('fill')).toBe('#faf9f6');
    expect(paths[1]!.getAttribute('fill')).toBe('none');
    full.detach();
  });

  it('TooltipRenderer.update preserves ShapeDecoration SVG in DOM', () => {
    const container = document.createElement('div');
    const target = document.createElement('button');
    document.body.append(container, target);

    const cfg = { shape: 'blob' as const, fill: '#faf9f6' };
    const renderer = new TooltipRenderer(container);
    const tip = renderer.show(target, {
      title: 'Step',
      content: 'Click target',
      placement: 'bottom',
      stepIndex: 0,
      totalSteps: 2,
      canGoBack: false,
      canSkip: true,
      showProgress: false,
      nextLabel: 'Next',
      prevLabel: 'Back',
      skipLabel: 'Skip',
      finishLabel: 'Done',
      isFirst: true,
      isLast: false,
      instruction: 'Click target',
      actionPending: true,
      shapeConfig: cfg,
      shapeDecoration: new ShapeDecoration(cfg),
      onNext: () => {},
      onPrev: () => {},
      onSkip: () => {},
      onClose: () => {},
    });

    expect(tip.firstElementChild?.classList.contains('wl-shape')).toBe(true);
    renderer.update({ actionPending: false, instruction: undefined });
    expect(tip.firstElementChild?.classList.contains('wl-shape')).toBe(true);
    renderer.destroy();
  });

  it('TextAnnotation finds text across inline elements and AnnotationManager cleans up', () => {
    const p = document.createElement('p');
    p.innerHTML = 'Hello <strong>important</strong> phrase here';
    document.body.appendChild(p);

    const mgr = new AnnotationManager();
    mgr.show(p, [{ text: 'important phrase', style: 'circle' }]);
    expect(document.querySelectorAll('svg.wl-annotation')).toHaveLength(1);
    mgr.hide();
    expect(document.querySelectorAll('svg.wl-annotation')).toHaveLength(0);

    const single = new TextAnnotation(p, { text: 'important', style: 'marker' });
    expect(single.show()).toBe(true);
    expect(document.querySelectorAll('svg.wl-annotation')).toHaveLength(1);
    single.hide();
    expect(document.querySelectorAll('svg.wl-annotation')).toHaveLength(0);
  });

  it('WalkLoomUI adds zero shape DOM when inactive and wires sketch spotlight + highlights when active', async () => {
    const btn = document.createElement('button');
    btn.dataset.tour = 'target';
    btn.innerHTML = 'Open <em>Canvas</em>';
    document.body.appendChild(btn);

    const plainEngine = new WalkLoomEngine({
      steps: [{ target: 'target', title: 'Plain' }],
      behavior: { scrollBehavior: 'none', targetTimeout: 100 },
    });
    const plainUi = new WalkLoomUI(plainEngine);
    await plainUi.init();
    await plainEngine.start();
    expect(document.querySelector('svg.wl-shape')).toBeNull();
    expect(document.getElementById('walkloom-shape-styles')).toBeNull();
    plainUi.destroy();
    plainEngine.destroy();

    const sketchEngine = new WalkLoomEngine({
      steps: [
        {
          target: 'target',
          title: 'Sketch',
          data: { highlight: { text: 'Open Canvas', style: 'marker' } },
        },
      ],
      behavior: { scrollBehavior: 'none', targetTimeout: 100 },
    });
    const sketchUi = new WalkLoomUI(sketchEngine, { pack: 'sketch' });
    await sketchUi.init();
    await sketchEngine.start();

    expect(document.querySelector('.walkloom-tooltip--shaped')).not.toBeNull();
    expect(document.querySelector('svg.wl-shape')).not.toBeNull();
    expect(
      document.querySelector('[data-walkloom-overlay] mask path[fill="black"]'),
    ).not.toBeNull();
    await vi.waitFor(() => expect(document.querySelectorAll('svg.wl-annotation')).toHaveLength(1));
    sketchUi.destroy();
    sketchEngine.destroy();
    expect(document.querySelectorAll('svg.wl-annotation')).toHaveLength(0);
  });
});
