import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { EventEmitter } from '../events/emitter';
import { OverlayManager } from '../overlay/overlay';

function mockBox(x: number, y: number, width: number, height: number): HTMLElement {
  const el = document.createElement('div');
  el.getBoundingClientRect = () =>
    ({
      x,
      y,
      left: x,
      top: y,
      width,
      height,
      right: x + width,
      bottom: y + height,
      toJSON: () => ({}),
    }) as DOMRect;
  document.body.appendChild(el);
  return el;
}

describe('OverlayManager camera & spotlight morph', () => {
  let emitter: EventEmitter;
  let overlay: OverlayManager;

  beforeEach(() => {
    emitter = new EventEmitter();
    overlay = new OverlayManager(emitter, { duration: 300, easing: 'ease' });
  });

  afterEach(() => {
    overlay.destroy();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
    vi.useRealTimers();
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: undefined,
    });
  });

  it('places initial spotlight on target without transitioning from (0,0)', () => {
    const a = mockBox(100, 120, 80, 40);
    overlay.show();
    overlay.spotlight(a, { padding: 10 });

    const cutout = document.querySelector('mask rect[fill="black"]') as SVGRectElement;
    expect(cutout.getAttribute('x')).toBe('90');
    expect(cutout.getAttribute('y')).toBe('110');
    expect(cutout.getAttribute('width')).toBe('100');
    expect(cutout.getAttribute('height')).toBe('60');
    expect(cutout.style.transition).toBe('');
  });

  it('applies camera transition on step-to-step spotlight morph and clears after completion', () => {
    vi.useFakeTimers();
    const a = mockBox(40, 40, 100, 40);
    const b = mockBox(240, 180, 120, 60);

    overlay.show({ blur: 4 });
    overlay.setCamera({ duration: 420, easing: 'linear(0, 1.05 50%, 1)' });
    overlay.spotlight(a, { padding: 8, shape: 'rect' });
    overlay.spotlight(b, { padding: 8, shape: 'circle' });

    const cutout = document.querySelector('mask rect[fill="black"]') as SVGRectElement;
    expect(cutout.style.transition).toContain('420ms');
    expect(cutout.style.transition).toContain('linear(0, 1.05 50%, 1)');
    expect(cutout.getAttribute('rx')).toBe(cutout.getAttribute('ry'));

    const blur = document.querySelector('div[data-walkloom-overlay]') as HTMLDivElement;
    expect(blur.style.transition).toContain('clip-path 420ms');

    vi.advanceTimersByTime(500);
    expect(cutout.style.transition).toBe('');
    expect(blur.style.transition).not.toContain('clip-path');
  });

  it('clears morph transitions immediately on scroll so tracking has zero lag', () => {
    const a = mockBox(50, 50, 100, 40);
    const b = mockBox(150, 200, 100, 40);

    overlay.show();
    overlay.setCamera({ duration: 400, easing: 'ease-out' });
    overlay.spotlight(a);
    overlay.spotlight(b);

    const cutout = document.querySelector('mask rect[fill="black"]') as SVGRectElement;
    expect(cutout.style.transition).toContain('400ms');

    window.dispatchEvent(new Event('scroll'));
    expect(cutout.style.transition).toBe('');
  });

  it('performs centered push-in when camera.pushIn > 0', () => {
    vi.useFakeTimers();
    const rafCbs: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      rafCbs.push(cb);
      return rafCbs.length;
    });

    const a = mockBox(100, 100, 80, 40);
    overlay.show();
    overlay.setCamera({ duration: 300, easing: 'ease-out', pushIn: 20 });
    overlay.spotlight(a, { padding: 10 });

    const cutout = document.querySelector('mask rect[fill="black"]') as SVGRectElement;
    // Initial frame: expanded by pushIn (20px) around target
    expect(cutout.getAttribute('x')).toBe('70');
    expect(cutout.getAttribute('width')).toBe('140');

    // Run rAFs
    while (rafCbs.length) rafCbs.shift()!(0);
    expect(cutout.style.transition).toContain('300ms');
    expect(cutout.getAttribute('x')).toBe('90');
    expect(cutout.getAttribute('width')).toBe('100');
  });

  it('feathers the cutouts into a vignette when camera.vignette is set', () => {
    const a = mockBox(100, 120, 80, 40);
    overlay.setCamera({ vignette: 14 });
    overlay.show();
    overlay.spotlight(a);

    const svg = document.querySelector('svg[data-walkloom-overlay]')!;
    const group = svg.querySelector('mask > g')!;
    const blur = svg.querySelector('filter feGaussianBlur')!;
    // The cutouts live in the filtered group, so one filter softens them all.
    expect(group.querySelectorAll('rect')).toHaveLength(1);
    expect(blur.getAttribute('stdDeviation')).toBe('14');
    const filterId = (blur.parentElement as unknown as SVGFilterElement).id;
    expect(filterId).toMatch(/^wl-spotlight-feather-\d+$/);
    expect(group.getAttribute('filter')).toBe(`url(#${filterId})`);
  });

  it('leaves the spotlight hard-edged with no vignette', () => {
    const a = mockBox(10, 10, 50, 50);
    overlay.show();
    overlay.spotlight(a);

    const group = document.querySelector('svg[data-walkloom-overlay] mask > g')!;
    expect(group.getAttribute('filter')).toBeNull();
  });

  it('updates the vignette on a live overlay when the pack changes', () => {
    const a = mockBox(10, 10, 50, 50);
    overlay.show();
    overlay.spotlight(a);

    const group = document.querySelector('svg[data-walkloom-overlay] mask > g')!;
    expect(group.getAttribute('filter')).toBeNull();

    overlay.setCamera({ vignette: 8 });
    expect(group.getAttribute('filter')).toMatch(/^url\(#wl-spotlight-feather-\d+\)$/);
    expect(
      document
        .querySelector('svg[data-walkloom-overlay] feGaussianBlur')!
        .getAttribute('stdDeviation'),
    ).toBe('8');

    // Switching back to a pack without a vignette must drop the filter.
    overlay.setCamera({});
    expect(group.getAttribute('filter')).toBeNull();
  });

  it('keeps each overlay instance filter id unique so masks never collide', () => {
    const second = new OverlayManager(emitter, {});
    try {
      overlay.setCamera({ vignette: 6 });
      second.setCamera({ vignette: 6 });
      overlay.show();
      second.show();

      const ids = Array.from(document.querySelectorAll('svg[data-walkloom-overlay] filter')).map(
        (f) => f.id,
      );
      expect(ids).toHaveLength(2);
      expect(new Set(ids).size).toBe(2);
    } finally {
      second.destroy();
    }
  });

  it('disables camera transitions when prefers-reduced-motion matches', () => {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: vi.fn().mockReturnValue({ matches: true }),
    });

    const a = mockBox(50, 50, 100, 40);
    const b = mockBox(200, 200, 100, 40);
    overlay.show();
    overlay.setCamera({ duration: 400, easing: 'ease', pushIn: 24 });
    overlay.spotlight(a);
    overlay.spotlight(b);

    const cutout = document.querySelector('mask rect[fill="black"]') as SVGRectElement;
    expect(cutout.style.transition).toBe('');
    expect(cutout.getAttribute('x')).toBe('192');

    overlay.hide();
    expect(document.querySelector('[data-walkloom-overlay]')).toBeNull();
  });

  it('generates deterministic handDrawnRect and blob cutouts and updates blur clip-path', () => {
    const a = mockBox(40, 60, 120, 48);
    overlay.show({ blur: 4 });
    overlay.spotlight(a, { shape: 'handDrawnRect', wobble: { intensity: 0.6, seed: 77 } });

    const pathEl = document.querySelector('mask path[fill="black"]') as SVGPathElement;
    expect(pathEl).not.toBeNull();
    const d1 = pathEl.getAttribute('d')!;
    expect(d1).toMatch(/^M/);

    // Re-layout (e.g. scroll/resize without moving target) must be identical.
    window.dispatchEvent(new Event('resize'));
    overlay.updateSpotlight(a, { shape: 'handDrawnRect', wobble: { intensity: 0.6, seed: 77 } });
    expect(pathEl.getAttribute('d')).toBe(d1);

    const blur = document.querySelector('div[data-walkloom-overlay]') as HTMLDivElement;
    expect(blur.style.clipPath).toContain(d1);
  });

  it('swaps cutout element between rect and path in updateSpotlight and supports defaultSpotlight', () => {
    const a = mockBox(20, 30, 100, 40);
    overlay.setDefaultSpotlight({ shape: 'handDrawnRect', wobble: { seed: 9, intensity: 0.5 } });
    overlay.show();
    overlay.spotlight(a);

    expect(document.querySelector('mask path[fill="black"]')).not.toBeNull();
    expect(document.querySelector('mask rect[fill="black"]')).toBeNull();

    overlay.updateSpotlight(a, { shape: 'rect' });
    expect(document.querySelector('mask rect[fill="black"]')).not.toBeNull();
    expect(document.querySelector('mask path[fill="black"]')).toBeNull();

    overlay.updateSpotlight(a, { shape: 'blob' });
    expect(document.querySelector('mask path[fill="black"]')).not.toBeNull();
  });

  it('dynamically enables and clears depth-of-field blur + dim via setCamera', () => {
    const a = mockBox(30, 40, 100, 40);
    overlay.show();
    overlay.spotlight(a);
    expect(document.querySelector('div[data-walkloom-overlay]')).toBeNull();

    overlay.setCamera({ blur: 6, dim: 0.72, duration: 250 });
    const blur = document.querySelector('div[data-walkloom-overlay]') as HTMLDivElement;
    expect(blur).not.toBeNull();
    expect(blur.style.backdropFilter).toContain('blur(6px)');
    const backdropRect = document.querySelector(
      'svg[data-walkloom-overlay] > rect',
    ) as SVGRectElement;
    expect(backdropRect.style.fillOpacity).toBe('0.72');

    overlay.setCamera({});
    expect(document.querySelector('div[data-walkloom-overlay]')).toBeNull();
    expect(backdropRect.style.fillOpacity).toBe('');
  });
});
