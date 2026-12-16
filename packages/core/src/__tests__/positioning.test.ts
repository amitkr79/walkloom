import { describe, it, expect, afterEach, vi } from 'vitest';
import { computeStepPosition, virtualElement } from '../positioning/position';

function makeBox(x: number, y: number, w: number, h: number): HTMLElement {
  const el = document.createElement('div');
  el.getBoundingClientRect = () =>
    ({
      x,
      y,
      left: x,
      top: y,
      right: x + w,
      bottom: y + h,
      width: w,
      height: h,
      toJSON: () => ({}),
    }) as DOMRect;
  Object.defineProperty(el, 'offsetWidth', { value: w, configurable: true });
  Object.defineProperty(el, 'offsetHeight', { value: h, configurable: true });
  document.body.appendChild(el);
  return el;
}

describe('computeStepPosition', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('leaves the cross-axis arrow coordinate undefined so CSS side offset is not overridden', async () => {
    const ref = virtualElement({ x: 300, y: 300, width: 100, height: 40 });
    const floating = makeBox(0, 0, 200, 80);
    const arrow = makeBox(0, 0, 10, 10);

    const topPos = await computeStepPosition(
      ref,
      floating,
      { placement: 'top', flip: false },
      arrow,
    );
    expect(topPos.placement).toBe('top');
    expect(topPos.arrow?.x).toBeTypeOf('number');
    expect(topPos.arrow?.y).toBeUndefined();

    const bottomPos = await computeStepPosition(
      ref,
      floating,
      { placement: 'bottom', flip: false },
      arrow,
    );
    expect(bottomPos.placement).toBe('bottom');
    expect(bottomPos.arrow?.x).toBeTypeOf('number');
    expect(bottomPos.arrow?.y).toBeUndefined();

    const leftPos = await computeStepPosition(
      ref,
      floating,
      { placement: 'left', flip: false },
      arrow,
    );
    expect(leftPos.placement).toBe('left');
    expect(leftPos.arrow?.x).toBeUndefined();
    expect(leftPos.arrow?.y).toBeTypeOf('number');

    const rightPos = await computeStepPosition(
      ref,
      floating,
      { placement: 'right', flip: false },
      arrow,
    );
    expect(rightPos.placement).toBe('right');
    expect(rightPos.arrow?.x).toBeUndefined();
    expect(rightPos.arrow?.y).toBeTypeOf('number');
  });

  it('applies both x and y when offset is an object', async () => {
    const ref = virtualElement({ x: 300, y: 300, width: 100, height: 40 });
    const floating = makeBox(0, 0, 120, 60);

    const base = await computeStepPosition(ref, floating, {
      placement: 'bottom',
      offset: 10,
      flip: false,
      shift: false,
    });
    const shifted = await computeStepPosition(ref, floating, {
      placement: 'bottom',
      offset: { x: 25, y: 18 },
      flip: false,
      shift: false,
    });

    expect(shifted.x - base.x).toBe(25);
    expect(shifted.y - base.y).toBe(8);
  });

  it('uses Floating UI autoPlacement when placement is auto or autoPlacement is true', async () => {
    Object.defineProperty(document.documentElement, 'clientWidth', {
      value: 1024,
      configurable: true,
    });
    Object.defineProperty(document.documentElement, 'clientHeight', {
      value: 768,
      configurable: true,
    });
    // Anchor tucked at top-left (x=10, y=10) with an even taller vertical block
    // isn't needed: right has ~974px free vs bottom ~718px free, so autoPlacement picks 'right'.
    const ref = virtualElement({ x: 10, y: 10, width: 40, height: 40 });
    const floating = makeBox(0, 0, 120, 80);

    const autoPl = await computeStepPosition(ref, floating, { placement: 'auto' });
    expect(autoPl.placement).toBe('right');

    const optPl = await computeStepPosition(ref, floating, {
      placement: 'top',
      autoPlacement: true,
    });
    expect(optPl.placement).toBe('right');
  });
});
