import { describe, it, expect, afterEach, vi } from 'vitest';
import { WalkLoomEngine, type StepConfig } from '@walkloom/core';
import {
  WalkLoomUI,
  animations,
  composeAnimations,
  defineAnimation,
  removeMotionStyles,
  solveSpring,
  resolveMotionLayers,
  playfulPack,
} from '../index';
import { compileAnimation, sanitizeKeyframes } from '../motion/compiler';
import { applyStagger, startEnterMotion, startExitMotion } from '../motion/runtime';

function mockTarget(name: string): HTMLElement {
  const el = document.createElement('button');
  el.dataset.tour = name;
  el.textContent = name;
  document.body.appendChild(el);
  return el;
}

describe('spring solver', () => {
  it('produces underdamped overshoot and linear() curve', () => {
    const sol = solveSpring({ stiffness: 320, damping: 16, mass: 1 });
    expect(sol.duration).toBeGreaterThan(150);
    expect(sol.duration).toBeLessThanOrEqual(2000);
    expect(sol.easing.startsWith('linear(0,')).toBe(true);
    expect(sol.easing.endsWith(', 1)')).toBe(true);

    // Underdamped spring overshoots 1.0 before settling
    let maxVal = 0;
    for (let i = 0; i <= 40; i++) maxVal = Math.max(maxVal, sol.sample(i / 40));
    expect(maxVal).toBeGreaterThan(1.02);
  });

  it('stays monotonic for critically damped and overdamped springs', () => {
    const critical = solveSpring({ stiffness: 100, damping: 20, mass: 1 });
    const over = solveSpring({ stiffness: 100, damping: 40, mass: 1 });
    for (const sol of [critical, over]) {
      let prev = 0;
      for (let i = 1; i <= 30; i++) {
        const val = sol.sample(i / 30);
        expect(val).toBeGreaterThanOrEqual(prev - 1e-6);
        expect(val).toBeLessThanOrEqual(1.001);
        prev = val;
      }
    }
  });

  it('memoizes identical spring configs', () => {
    const a = solveSpring({ stiffness: 300, damping: 18 });
    const b = solveSpring({ stiffness: 300, damping: 18 });
    expect(a).toBe(b);
  });
});

describe('CSS keyframe compiler & compositor safety', () => {
  afterEach(() => {
    removeMotionStyles();
    document.head.innerHTML = '';
    document.body.innerHTML = '';
  });

  it('strips non-compositor properties and sanitizes values', () => {
    const clean = sanitizeKeyframes([
      { opacity: 0, transform: 'translateY(8px)', width: '100px', top: '20px' } as Keyframe,
      { opacity: 1, transform: 'none', left: '0px' } as Keyframe,
    ]);
    expect(clean[0]).toEqual({ opacity: 0, transform: 'translateY(8px)' });
    expect(clean[1]).toEqual({ opacity: 1, transform: 'none' });
  });

  it('deduplicates identical @keyframes in a single style element', () => {
    const spec = animations.fade({ duration: 200 }).enter;
    const first = compileAnimation(spec);
    const second = compileAnimation(spec);
    expect(first.animation).toBe(second.animation);

    const style = document.getElementById('walkloom-motion');
    expect(style).not.toBeNull();
    expect(style!.textContent!.match(/@keyframes /g)).toHaveLength(1);
    expect(style!.textContent).not.toContain('width');
  });

  it('supports ShadowRoot containers cleanly', () => {
    const host = document.createElement('div');
    const shadow = host.attachShadow({ mode: 'open' });
    document.body.appendChild(host);

    compileAnimation(animations.scale().enter, shadow);
    expect(shadow.getElementById('walkloom-motion')).not.toBeNull();
    removeMotionStyles(shadow);
    expect(shadow.getElementById('walkloom-motion')).toBeNull();
  });
});

describe('custom animation API & composition', () => {
  it('validates custom animations to compositor-only props', () => {
    const custom = defineAnimation({
      enter: {
        keyframes: [
          { opacity: 0, transform: 'scale(0.8)', marginTop: '10px' } as Keyframe,
          { opacity: 1, transform: 'none' },
        ],
        spring: { stiffness: 280, damping: 18 },
      },
      exit: {
        keyframes: [{ opacity: 1 }, { opacity: 0 }],
        duration: 150,
      },
    });
    expect(custom.enter).not.toHaveProperty('keyframes.0.marginTop');
    expect((custom.enter as { keyframes: Keyframe[] }).keyframes[0]).toEqual({
      opacity: 0,
      transform: 'scale(0.8)',
    });
  });

  it('composes multiple AnimationSpecs over the union of stops', () => {
    const fade = animations.fade({ duration: 200 }).enter as Exclude<
      ReturnType<typeof animations.fade>['enter'],
      unknown[]
    >;
    const slide = animations.slide('up', { duration: 300, distance: 16 }).enter as Exclude<
      ReturnType<typeof animations.slide>['enter'],
      unknown[]
    >;
    const scale = animations.scale({ duration: 300, from: 0.9 }).enter as Exclude<
      ReturnType<typeof animations.scale>['enter'],
      unknown[]
    >;

    const composed = composeAnimations(fade, slide, scale);
    expect(composed.duration).toBe(300);
    expect(composed.keyframes[0]).toMatchObject({
      offset: 0,
      opacity: 0,
      transform: 'translateY(16px) scale(0.9)',
    });
    expect(composed.keyframes[composed.keyframes.length - 1]).toMatchObject({
      offset: 1,
      opacity: 1,
      transform: 'none',
    });
  });
});

describe('motion timeline & stagger', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    removeMotionStyles();
    document.head.innerHTML = '';
    document.body.innerHTML = '';
    Object.defineProperty(window, 'matchMedia', { writable: true, value: undefined });
  });

  it('transitions enter -> hold -> exit and ignores child animationend bubbling', () => {
    vi.useFakeTimers();
    const root = document.createElement('div');
    const child = document.createElement('span');
    root.appendChild(child);
    document.body.appendChild(root);

    startEnterMotion(
      root,
      {
        enter: { keyframes: [{ opacity: 0 }, { opacity: 1 }], duration: 200 },
        hold: animations.pulse({ duration: 1000 }),
        exit: { keyframes: [{ opacity: 1 }, { opacity: 0 }], duration: 120 },
        stagger: 50,
      },
      { staggerTargets: [child] },
    );

    expect(root.dataset.motionPhase).toBe('enter');
    expect(child.style.animationDelay).toBe('0ms');

    // Child finishing stagger must not advance parent's phase prematurely
    child.dispatchEvent(new Event('animationend', { bubbles: true }));
    expect(root.dataset.motionPhase).toBe('enter');

    // Parent finishing enter transitions to hold and starts hold loop
    root.dispatchEvent(new Event('animationend'));
    expect(root.dataset.motionPhase).toBe('hold');
    expect(root.style.animation).toContain('infinite');

    const onDone = vi.fn();
    expect(
      startExitMotion(
        root,
        { exit: { keyframes: [{ opacity: 1 }, { opacity: 0 }], duration: 120 } },
        onDone,
      ),
    ).toBe(true);
    expect(root.dataset.motionPhase).toBe('exit');
    expect(root.inert).toBe(true);

    root.dispatchEvent(new Event('animationend'));
    expect(onDone).toHaveBeenCalledOnce();
  });

  it('applies stagger from start, end, and center with maxDelay cap', () => {
    const parent = document.createElement('div');
    const items = [0, 1, 2, 3].map(() => {
      const c = document.createElement('div');
      parent.appendChild(c);
      return c;
    });
    document.body.appendChild(parent);

    applyStagger(items, { delay: 40, from: 'end', maxDelay: 90 });
    expect(items.map((el) => el.style.animationDelay)).toEqual(['90ms', '80ms', '40ms', '0ms']);

    applyStagger(items, { delay: 40, from: 'center' });
    expect(items.map((el) => el.style.animationDelay)).toEqual(['60ms', '20ms', '20ms', '60ms']);
  });

  it('degrades gracefully when prefers-reduced-motion matches', () => {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: vi.fn().mockReturnValue({ matches: true }),
    });

    const resolved = resolveMotionLayers({
      name: 'custom',
      tokens: playfulPack.tokens,
      motion: {
        enter: { keyframes: [{ transform: 'scale(0.5)' }, { transform: 'none' }], duration: 400 },
      },
    });
    expect(resolved.camera?.spotlightTransition?.duration).toBe(0);

    const node = document.createElement('div');
    document.body.appendChild(node);
    const onDone = vi.fn();
    startExitMotion(
      node,
      { exit: { keyframes: [{ opacity: 1 }, { opacity: 0 }], duration: 300 } },
      onDone,
    );
    expect(onDone).toHaveBeenCalledOnce();
  });

  it('wires pack motion, stagger, and camera through WalkLoomUI', async () => {
    mockTarget('a');
    mockTarget('b');
    const steps: StepConfig[] = [
      { target: 'a', title: 'One', content: 'First' },
      { target: 'b', title: 'Two', content: 'Second' },
    ];
    const engine = new WalkLoomEngine({
      steps,
      behavior: { scrollBehavior: 'none', targetTimeout: 100 },
    });
    const setCameraSpy = vi.spyOn(engine.getOverlay(), 'setCamera');
    const ui = new WalkLoomUI(engine, { pack: 'playful' });

    await ui.init();
    expect(setCameraSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        pushIn: 16,
        easing: expect.stringMatching(/^linear\(/),
      }),
    );

    await engine.start();
    // Wait for rAF enter frame
    await new Promise((r) => requestAnimationFrame(r));
    const tip = document.querySelector<HTMLElement>('.walkloom-tooltip')!;
    expect(tip.dataset.motionPhase).toBe('enter');
    expect(tip.style.animation).toContain('linear(');
    expect(document.getElementById('walkloom-motion')).not.toBeNull();

    ui.setTheme('default');
    expect(setCameraSpy).toHaveBeenLastCalledWith({});
    expect(document.getElementById('walkloom-motion')).toBeNull();

    ui.destroy();
    engine.destroy();
  });
});
