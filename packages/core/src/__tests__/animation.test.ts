import { describe, it, expect, vi, beforeEach } from 'vitest';
import { AnimationController } from '../animation';

function mockElement(): HTMLElement {
  const el = document.createElement('div');
  el.animate = vi.fn().mockReturnValue({
    onfinish: null,
    oncancel: null,
    cancel: vi.fn(),
    addEventListener: vi.fn((event: string, cb: () => void) => {
      if (event === 'finish') setTimeout(cb, 0);
    }),
  });
  return el;
}

describe('AnimationController', () => {
  let controller: AnimationController;

  beforeEach(() => {
    controller = new AnimationController({
      stepTransition: 'fade',
      duration: 300,
      easing: 'ease-in-out',
      respectReducedMotion: true,
    });
  });

  it('reports correct duration and easing', () => {
    expect(controller.duration).toBe(300);
    expect(controller.easing).toBe('ease-in-out');
  });

  it('uses defaults when no config', () => {
    const c = new AnimationController();
    expect(c.duration).toBe(300);
    expect(c.easing).toBe('cubic-bezier(0.4, 0, 0.2, 1)');
  });

  it('calls element.animate for step in', async () => {
    const el = mockElement();
    await controller.animateStepIn(el, 'fade');
    expect(el.animate).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ opacity: '0' }),
        expect.objectContaining({ opacity: '1' }),
      ]),
      expect.objectContaining({ duration: 300 }),
    );
  });

  it('calls element.animate for step out', async () => {
    const el = mockElement();
    await controller.animateStepOut(el, 'fade');
    expect(el.animate).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ opacity: '1' }),
        expect.objectContaining({ opacity: '0' }),
      ]),
      expect.objectContaining({ duration: 300 }),
    );
  });

  it('uses slide keyframes', async () => {
    const el = mockElement();
    await controller.animateStepIn(el, 'slide');
    expect(el.animate).toHaveBeenCalledWith(
      expect.arrayContaining([expect.objectContaining({ transform: 'translateY(8px)' })]),
      expect.any(Object),
    );
  });

  it('uses scale keyframes', async () => {
    const el = mockElement();
    await controller.animateStepIn(el, 'scale');
    expect(el.animate).toHaveBeenCalledWith(
      expect.arrayContaining([expect.objectContaining({ transform: 'scale(0.9)' })]),
      expect.any(Object),
    );
  });

  it('skips animation for type none', async () => {
    const el = mockElement();
    await controller.animateStepIn(el, 'none');
    expect(el.animate).not.toHaveBeenCalled();
    expect(el.style.opacity).toBe('1');
  });

  it('cancels all active animations on destroy', () => {
    const el = mockElement();
    const mockAnim = {
      cancel: vi.fn(),
      onfinish: null,
      oncancel: null,
      addEventListener: vi.fn(),
    };
    (el.animate as ReturnType<typeof vi.fn>).mockReturnValue(mockAnim);

    controller.animateStepIn(el, 'fade');
    controller.destroy();
    expect(mockAnim.cancel).toHaveBeenCalled();
  });

  it('respects reduced motion by setting styles directly', async () => {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: vi.fn().mockReturnValue({ matches: true }),
    });

    const c = new AnimationController({ respectReducedMotion: true });
    expect(c.isReducedMotion).toBe(true);
    expect(c.duration).toBe(0);

    const el = mockElement();
    await c.animateStepIn(el, 'fade');
    expect(el.animate).not.toHaveBeenCalled();

    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: vi.fn().mockReturnValue({ matches: false }),
    });
  });

  it('can override reduced motion preference', () => {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: vi.fn().mockReturnValue({ matches: true }),
    });

    const c = new AnimationController({ respectReducedMotion: false });
    expect(c.isReducedMotion).toBe(false);

    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: vi.fn().mockReturnValue({ matches: false }),
    });
  });

  it('creates pulse animation', () => {
    const el = mockElement();
    const result = controller.pulse(el, 1.3);
    expect(el.animate).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ transform: 'scale(1)' }),
        expect.objectContaining({ transform: 'scale(1.3)' }),
      ]),
      expect.objectContaining({ iterations: Infinity }),
    );
    expect(result.animation).toBeDefined();
  });
});
