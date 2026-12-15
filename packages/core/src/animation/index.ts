import type { AnimationConfig, AnimationType } from '../types';

export interface AnimationOptions {
  duration: number;
  easing: string;
  fill?: FillMode;
}

export interface TransitionResult {
  animation: Animation | null;
  finished: Promise<void>;
}

const DEFAULT_DURATION = 300;
const DEFAULT_EASING = 'cubic-bezier(0.4, 0, 0.2, 1)';

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export class AnimationController {
  private config: AnimationConfig;
  private activeAnimations = new Set<Animation>();

  constructor(config: AnimationConfig = {}) {
    this.config = config;
  }

  get isReducedMotion(): boolean {
    if (this.config.respectReducedMotion === false) return false;
    return prefersReducedMotion();
  }

  get duration(): number {
    if (this.isReducedMotion) return 0;
    return this.config.duration ?? DEFAULT_DURATION;
  }

  get easing(): string {
    return this.config.easing ?? DEFAULT_EASING;
  }

  // ─── Step Transitions ──────────────────────────────────

  async animateStepIn(element: HTMLElement, type?: AnimationType): Promise<void> {
    const animType = type ?? this.config.stepTransition ?? 'fade';

    if (animType === 'none' || this.isReducedMotion) {
      element.style.opacity = '1';
      return;
    }

    const keyframes = this.getEnterKeyframes(animType);
    await this.animate(element, keyframes);
  }

  async animateStepOut(element: HTMLElement, type?: AnimationType): Promise<void> {
    const animType = type ?? this.config.stepTransition ?? 'fade';

    if (animType === 'none' || this.isReducedMotion) {
      element.style.opacity = '0';
      return;
    }

    const keyframes = this.getExitKeyframes(animType);
    await this.animate(element, keyframes);
  }

  async crossfade(outElement: HTMLElement, inElement: HTMLElement): Promise<void> {
    if (this.isReducedMotion) {
      outElement.style.opacity = '0';
      inElement.style.opacity = '1';
      return;
    }

    await Promise.all([this.animateStepOut(outElement), this.animateStepIn(inElement)]);
  }

  // ─── Spotlight Morphing ────────────────────────────────

  morphSpotlight(
    svgRect: SVGRectElement,
    target: DOMRect,
    padding: number,
    borderRadius: number,
  ): TransitionResult {
    if (this.isReducedMotion || this.config.spotlightTransition === 'none') {
      svgRect.setAttribute('x', String(target.x - padding));
      svgRect.setAttribute('y', String(target.y - padding));
      svgRect.setAttribute('width', String(target.width + padding * 2));
      svgRect.setAttribute('height', String(target.height + padding * 2));
      svgRect.setAttribute('rx', String(borderRadius));
      svgRect.setAttribute('ry', String(borderRadius));
      return { animation: null, finished: Promise.resolve() };
    }

    const animation = svgRect.animate(
      [
        {
          x: target.x - padding,
          y: target.y - padding,
          width: target.width + padding * 2,
          height: target.height + padding * 2,
          rx: borderRadius,
          ry: borderRadius,
        },
      ],
      {
        duration: this.duration,
        easing: this.easing,
        fill: 'forwards',
      },
    );

    this.track(animation);

    const finished = new Promise<void>((resolve) => {
      animation.onfinish = () => {
        svgRect.setAttribute('x', String(target.x - padding));
        svgRect.setAttribute('y', String(target.y - padding));
        svgRect.setAttribute('width', String(target.width + padding * 2));
        svgRect.setAttribute('height', String(target.height + padding * 2));
        svgRect.setAttribute('rx', String(borderRadius));
        svgRect.setAttribute('ry', String(borderRadius));
        resolve();
      };
      animation.oncancel = () => resolve();
    });

    return { animation, finished };
  }

  // ─── Overlay ───────────────────────────────────────────

  fadeOverlayIn(element: HTMLElement): TransitionResult {
    return this.animate(element, [{ opacity: '0' }, { opacity: '1' }]);
  }

  fadeOverlayOut(element: HTMLElement): TransitionResult {
    return this.animate(element, [{ opacity: '1' }, { opacity: '0' }]);
  }

  // ─── Beacon / Hotspot Pulse ────────────────────────────

  pulse(element: HTMLElement, scale = 1.5): TransitionResult {
    if (this.isReducedMotion) {
      return { animation: null, finished: Promise.resolve() };
    }

    const animation = element.animate(
      [
        { transform: 'scale(1)', opacity: '1' },
        { transform: `scale(${scale})`, opacity: '0' },
      ],
      {
        duration: this.duration * 3,
        easing: 'ease-out',
        iterations: Infinity,
      },
    );

    this.track(animation);

    return {
      animation,
      finished: new Promise(() => {}),
    };
  }

  // ─── Utility ───────────────────────────────────────────

  cancelAll(): void {
    for (const anim of this.activeAnimations) {
      anim.cancel();
    }
    this.activeAnimations.clear();
  }

  destroy(): void {
    this.cancelAll();
  }

  // ─── Internal ──────────────────────────────────────────

  private animate(
    element: HTMLElement,
    keyframes: Keyframe[],
    options?: Partial<AnimationOptions>,
  ): TransitionResult {
    if (this.isReducedMotion) {
      const last = keyframes[keyframes.length - 1];
      if (last) {
        for (const [prop, val] of Object.entries(last)) {
          if (typeof val === 'string') {
            element.style.setProperty(prop, val);
          }
        }
      }
      return { animation: null, finished: Promise.resolve() };
    }

    const animation = element.animate(keyframes, {
      duration: options?.duration ?? this.duration,
      easing: options?.easing ?? this.easing,
      fill: options?.fill ?? 'forwards',
    });

    this.track(animation);

    const finished = new Promise<void>((resolve) => {
      animation.onfinish = () => resolve();
      animation.oncancel = () => resolve();
    });

    return { animation, finished };
  }

  private track(animation: Animation): void {
    this.activeAnimations.add(animation);
    const cleanup = () => this.activeAnimations.delete(animation);
    animation.addEventListener('finish', cleanup, { once: true });
    animation.addEventListener('cancel', cleanup, { once: true });
  }

  private getEnterKeyframes(type: AnimationType): Keyframe[] {
    switch (type) {
      case 'fade':
        return [{ opacity: '0' }, { opacity: '1' }];

      case 'slide':
        return [
          { opacity: '0', transform: 'translateY(8px)' },
          { opacity: '1', transform: 'translateY(0)' },
        ];

      case 'scale':
        return [
          { opacity: '0', transform: 'scale(0.9)' },
          { opacity: '1', transform: 'scale(1)' },
        ];

      case 'flip':
        return [
          { opacity: '0', transform: 'perspective(400px) rotateX(-10deg)' },
          { opacity: '1', transform: 'perspective(400px) rotateX(0)' },
        ];

      default:
        return [{ opacity: '0' }, { opacity: '1' }];
    }
  }

  private getExitKeyframes(type: AnimationType): Keyframe[] {
    switch (type) {
      case 'fade':
        return [{ opacity: '1' }, { opacity: '0' }];

      case 'slide':
        return [
          { opacity: '1', transform: 'translateY(0)' },
          { opacity: '0', transform: 'translateY(-8px)' },
        ];

      case 'scale':
        return [
          { opacity: '1', transform: 'scale(1)' },
          { opacity: '0', transform: 'scale(0.9)' },
        ];

      case 'flip':
        return [
          { opacity: '1', transform: 'perspective(400px) rotateX(0)' },
          { opacity: '0', transform: 'perspective(400px) rotateX(10deg)' },
        ];

      default:
        return [{ opacity: '1' }, { opacity: '0' }];
    }
  }
}
