import type { Placement } from '@walkloom/core';
import type { TooltipShapeConfig, ShapeName, PackShape, WobbleConfig } from './types';
import { shapeGenerators } from './paths';
import { wobblePath, doubleStrokePath } from './wobble';
import { injectShapeStyles } from '../styles/shapes.css';
import { prefersReducedMotion } from '../motion/compiler';

const SVG_NS = 'http://www.w3.org/2000/svg';

export class ShapeDecoration {
  private tooltip: HTMLElement | null = null;
  private svg: SVGSVGElement | null = null;
  private primaryPath: SVGPathElement | null = null;
  private secondaryPath: SVGPathElement | null = null;
  private ro: ResizeObserver | null = null;
  private config: TooltipShapeConfig;
  private placement: Placement = 'bottom';
  private lastW = 0;
  private lastH = 0;
  private lastPlacement: Placement | null = null;

  constructor(config: TooltipShapeConfig) {
    this.config = config;
  }

  attach(tooltip: HTMLElement, placement: Placement, nonce?: string): void {
    const root = tooltip.getRootNode();
    injectShapeStyles(root instanceof ShadowRoot ? root : document.head, nonce);

    this.tooltip = tooltip;
    tooltip.dataset.shape = this.resolveShapeName();
    this.placement = placement;
    this.svg = document.createElementNS(SVG_NS, 'svg');
    this.svg.classList.add('wl-shape');
    if (this.config.morph) this.svg.classList.add('wl-shape--morph');
    if (this.config.className) {
      for (const cls of this.config.className.split(/\s+/)) {
        if (cls) this.svg.classList.add(cls);
      }
    }
    this.svg.setAttribute('aria-hidden', 'true');

    this.primaryPath = document.createElementNS(SVG_NS, 'path');
    this.primaryPath.classList.add('wl-shape__path');
    this.svg.appendChild(this.primaryPath);

    const wobble = this.resolveWobble();
    if (wobble && wobble.doubleStroke) {
      this.secondaryPath = document.createElementNS(SVG_NS, 'path');
      this.secondaryPath.classList.add('wl-shape__path', 'wl-shape__path--secondary');
      this.svg.appendChild(this.secondaryPath);
    }

    tooltip.prepend(this.svg);

    this.updatePath(tooltip.offsetWidth, tooltip.offsetHeight);

    if (typeof ResizeObserver === 'function') {
      this.ro = new ResizeObserver((entries) => {
        for (const entry of entries) {
          const width = tooltip.offsetWidth || entry.contentRect.width;
          const height = tooltip.offsetHeight || entry.contentRect.height;
          if (width > 0 && height > 0) this.updatePath(width, height);
        }
      });
      this.ro.observe(tooltip);
    }
  }

  getElement(): SVGSVGElement | null {
    return this.svg;
  }

  setPlacement(placement: Placement): void {
    if (this.placement === placement) return;
    this.placement = placement;
    if (this.lastW > 0 && this.lastH > 0) {
      this.updatePath(this.lastW, this.lastH);
    }
  }

  /** Stops observing resize events while letting the SVG fade out with its tooltip. */
  stopObserving(): void {
    this.ro?.disconnect();
    this.ro = null;
  }

  detach(): void {
    this.stopObserving();
    this.svg?.remove();
    if (this.tooltip) {
      delete this.tooltip.dataset.shape;
      this.tooltip = null;
    }
    this.svg = null;
    this.primaryPath = null;
    this.secondaryPath = null;
    this.lastW = 0;
    this.lastH = 0;
    this.lastPlacement = null;
  }

  private updatePath(w: number, h: number): void {
    if (!this.svg || !this.primaryPath || w <= 0 || h <= 0) return;
    if (w === this.lastW && h === this.lastH && this.placement === this.lastPlacement) return;
    this.lastW = w;
    this.lastH = h;
    this.lastPlacement = this.placement;

    this.svg.setAttribute('viewBox', `0 0 ${w} ${h}`);

    const shapeName = this.resolveShapeName();
    let baseD: string;
    if (this.isCustomPath()) {
      baseD = this.config.shape!;
    } else {
      const generator = shapeGenerators[shapeName];
      if (!generator) return;
      const pathOpts =
        shapeName === 'speechBubble' ? { tailSide: this.tailSideFromPlacement() } : undefined;
      baseD = generator(w, h, pathOpts);
    }

    const wobble = this.resolveWobble();
    const d = wobble ? wobblePath(baseD, wobble) : baseD;
    this.applyPathAttributes(this.primaryPath, d);

    if (this.secondaryPath && wobble?.doubleStroke) {
      const d2 = doubleStrokePath(baseD, wobble);
      this.applyPathAttributes(this.secondaryPath, d2, true);
    }
  }

  private isCustomPath(): boolean {
    const s = this.config.shape;
    return !!s && (s.startsWith('M') || s.startsWith('m'));
  }

  private resolveShapeName(): ShapeName {
    const s = this.config.shape;
    if (!s || this.isCustomPath()) return 'rect';
    return s as ShapeName;
  }

  private resolveWobble(): WobbleConfig | null {
    if (this.config.wobble === false || prefersReducedMotion()) return null;
    return this.config.wobble ?? null;
  }

  private tailSideFromPlacement(): 'top' | 'bottom' | 'left' | 'right' {
    const base = this.placement.split('-')[0];
    switch (base) {
      case 'top':
        return 'bottom';
      case 'bottom':
        return 'top';
      case 'left':
        return 'right';
      case 'right':
        return 'left';
      default:
        return 'bottom';
    }
  }

  private applyPathAttributes(path: SVGPathElement, d: string, strokeOnly = false): void {
    path.setAttribute('d', d);
    path.setAttribute(
      'fill',
      strokeOnly ? 'none' : (this.config.fill ?? 'var(--wl-color-bg, #1a1a2e)'),
    );
    path.setAttribute(
      'stroke',
      this.config.stroke ?? 'var(--wl-color-border, rgba(255,255,255,0.1))',
    );
    const width = this.config.strokeWidth ?? 1.5;
    path.setAttribute('stroke-width', String(strokeOnly ? Math.max(1, width * 0.65) : width));
    path.setAttribute('stroke-linejoin', 'round');
    if (strokeOnly) {
      path.setAttribute('opacity', '0.3');
    } else if (this.config.filter) {
      path.setAttribute('filter', this.config.filter);
    }
  }
}

function mergeWobble(
  base: WobbleConfig | false | undefined,
  over: WobbleConfig | false | undefined,
): WobbleConfig | false | undefined {
  if (over === false) return false;
  if (over && typeof over === 'object') {
    return base && typeof base === 'object' ? { ...base, ...over } : over;
  }
  return base;
}

export function resolveShapeConfig(
  packShape: PackShape | undefined,
  stepShape: TooltipShapeConfig | string | undefined,
): TooltipShapeConfig | null {
  if (stepShape === undefined && !packShape?.tooltip) return null;

  const baseTooltip = packShape?.tooltip;
  const defaultWobble = mergeWobble(packShape?.wobble, baseTooltip?.wobble);
  const base: TooltipShapeConfig = baseTooltip
    ? { ...baseTooltip, ...(defaultWobble !== undefined ? { wobble: defaultWobble } : {}) }
    : {};

  if (typeof stepShape === 'string') {
    return { ...base, shape: stepShape };
  }
  if (stepShape) {
    const wobble = mergeWobble(defaultWobble, stepShape.wobble);
    return { ...base, ...stepShape, ...(wobble !== undefined ? { wobble } : {}) };
  }
  return Object.keys(base).length > 0 ? base : null;
}
