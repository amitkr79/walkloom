import type {
  OverlayState,
  OverlayConfig,
  SpotlightConfig,
  AnimationConfig,
  VirtualElement,
} from '../types';
import type { EventEmitter } from '../events/emitter';

const SVG_NS = 'http://www.w3.org/2000/svg';
const DEFAULT_PADDING = 8;
const DEFAULT_RADIUS = 8;
const CLIP_OVERFLOW = /hidden|clip|scroll|auto/;
const FIXED_CB_CONTAIN = /paint|layout|strict|content/;
const FIXED_CB_WILL = /transform|filter|perspective/;

interface VisibleRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
  cL: boolean;
  cT: boolean;
  cR: boolean;
  cB: boolean;
}

function parentOrHost(node: Element): Element | null {
  if (node.parentElement) return node.parentElement;
  const root = node.getRootNode?.();
  return typeof ShadowRoot !== 'undefined' && root instanceof ShadowRoot ? root.host : null;
}

function isFixedContainingBlock(s: CSSStyleDeclaration): boolean {
  return (
    (!!s.transform && s.transform !== 'none') ||
    (!!s.filter && s.filter !== 'none') ||
    (!!s.perspective && s.perspective !== 'none') ||
    FIXED_CB_CONTAIN.test(s.contain || '') ||
    FIXED_CB_WILL.test(s.willChange || '')
  );
}

/**
 * Visible viewport rect of `anchor`, intersected with clipping `overflow`
 * ancestors (and transform containing blocks for fixed children). Tracks which
 * sides were clipped so spotlight padding never bleeds outside a container.
 */
function measureVisibleRect(anchor: Element | VirtualElement): VisibleRect {
  const raw = anchor.getBoundingClientRect();
  let left = raw.left;
  let top = raw.top;
  let right = raw.right;
  let bottom = raw.bottom;
  let cL = false;
  let cT = false;
  let cR = false;
  let cB = false;

  if ('nodeType' in anchor && anchor.nodeType === 1 && typeof getComputedStyle === 'function') {
    const el = anchor as Element;
    let fixed = getComputedStyle(el).position === 'fixed';
    const root = el.ownerDocument.documentElement;
    for (let anc = parentOrHost(el); anc && anc !== root; anc = parentOrHost(anc)) {
      const st = getComputedStyle(anc);
      if (fixed) {
        if (!isFixedContainingBlock(st)) continue;
        fixed = false;
      }
      if (CLIP_OVERFLOW.test(`${st.overflow}${st.overflowX}${st.overflowY}`)) {
        const ar = anc.getBoundingClientRect();
        const cw = (anc as HTMLElement).clientWidth;
        const ch = (anc as HTMLElement).clientHeight;
        const hasClient = cw > 0 || ch > 0;
        const cl = hasClient ? ar.left + anc.clientLeft : ar.left;
        const ct = hasClient ? ar.top + anc.clientTop : ar.top;
        const cr = hasClient ? cl + cw : ar.right;
        const cb = hasClient ? ct + ch : ar.bottom;
        if (cl > left) {
          left = cl;
          cL = true;
        }
        if (ct > top) {
          top = ct;
          cT = true;
        }
        if (cr < right) {
          right = cr;
          cR = true;
        }
        if (cb < bottom) {
          bottom = cb;
          cB = true;
        }
      }
      if (st.position === 'fixed') fixed = true;
    }
  }

  const width = Math.max(0, right - left);
  const height = Math.max(0, bottom - top);
  return {
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    cL,
    cT,
    cR,
    cB,
  };
}

let overlayCounter = 0;

/** SVG path for a rounded rectangle (radii clamped like SVG `<rect>` does). */
function roundedRectPath(x: number, y: number, w: number, h: number, rx: number, ry: number) {
  rx = Math.min(rx, w / 2);
  ry = Math.min(ry, h / 2);
  const arc = (dx: number, dy: number) => `a${rx} ${ry} 0 0 1 ${dx} ${dy}`;
  return (
    `M${x + rx} ${y}h${w - 2 * rx}${arc(rx, ry)}v${h - 2 * ry}${arc(-rx, ry)}` +
    `h${-(w - 2 * rx)}${arc(-rx, -ry)}v${-(h - 2 * ry)}${arc(rx, -ry)}Z`
  );
}

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string>,
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);
  for (const key in attrs) node.setAttribute(key, attrs[key]!);
  return node;
}

/**
 * Clip path covering everything except `holes` ([left, top, right, bottom]).
 * Built from grid cells rather than one outline with holes, so overlapping
 * holes (a dropdown over its trigger) stay open under any fill rule.
 */
export function blockedPath(holes: Array<[number, number, number, number]>): string {
  const xs = [-1, 99999];
  const ys = [-1, 99999];
  const clamp = (v: number) => Math.min(99999, Math.max(-1, v));
  const boxes = holes
    .map(([l, t, r, b]) => [clamp(l), clamp(t), clamp(r), clamp(b)] as const)
    .filter(([l, t, r, b]) => r > l && b > t);
  for (const [l, t, r, b] of boxes) {
    xs.push(l, r);
    ys.push(t, b);
  }
  const axis = (a: number[]) => [...new Set(a)].sort((m, n) => m - n);
  const gx = axis(xs);
  const gy = axis(ys);
  let d = '';
  for (let i = 0; i < gx.length - 1; i++) {
    for (let j = 0; j < gy.length - 1; j++) {
      const cx = (gx[i]! + gx[i + 1]!) / 2;
      const cy = (gy[j]! + gy[j + 1]!) / 2;
      if (boxes.some(([l, t, r, b]) => cx > l && cx < r && cy > t && cy < b)) continue;
      d += `M${gx[i]} ${gy[j]}H${gx[i + 1]}V${gy[j + 1]}H${gx[i]}Z`;
    }
  }
  return d || 'M0 0Z';
}

/** Anything with a client rect: an element or a virtual (coordinate) anchor. */
type Anchor = Element | VirtualElement;

interface Region {
  element: Anchor;
  config: SpotlightConfig;
  cutout: SVGRectElement | SVGPathElement;
}

export interface CameraConfig {
  duration?: number;
  easing?: string;
  /** Initial spotlight expansion (px) for a centered push-in when a cutout first appears. */
  pushIn?: number;
  /**
   * Feathers the spotlight edge by this many px, turning the hard cutout into a
   * soft vignette (used by the cinematic pack). The separate `overlay.blur`
   * layer keeps a hard clip, so prefer one or the other.
   */
  vignette?: number;
  /** Camera depth-of-field backdrop blur in px (overrides `overlay.blur`). */
  blur?: number;
  /** Camera backdrop dim opacity 0–1 (overrides `overlay.opacity`). */
  dim?: number;
}

/** Whether a spotlight shape requires a `<path>` element instead of `<rect>`. */
function needsPathCutout(config: SpotlightConfig): boolean {
  return !!(config.cutoutPath || config.shape === 'blob' || config.shape === 'handDrawnRect');
}

/** Generates an SVG path for a blob-shaped cutout around a bounding box. */
function blobCutoutPath(x: number, y: number, w: number, h: number): string {
  const cx = x + w / 2;
  const cy = y + h / 2;
  const rx = w / 2;
  const ry = h / 2;
  const ox = rx * 0.08;
  const oy = ry * 0.06;
  return (
    `M${cx} ${y - oy}` +
    `C${cx + rx * 0.55 + ox} ${y - oy}, ${x + w + ox} ${cy - ry * 0.55 - oy}, ${x + w + ox} ${cy}` +
    `C${x + w + ox} ${cy + ry * 0.55 + oy}, ${cx + rx * 0.55 - ox} ${y + h + oy}, ${cx} ${y + h + oy}` +
    `C${cx - rx * 0.55 - ox} ${y + h + oy}, ${x - ox} ${cy + ry * 0.55 - oy}, ${x - ox} ${cy}` +
    `C${x - ox} ${cy - ry * 0.55 + oy}, ${cx - rx * 0.55 + ox} ${y - oy}, ${cx} ${y - oy}Z`
  );
}

/** Deterministic hand-drawn rounded rect cutout path using seeded LCG wobble. */
function handDrawnRectCutoutPath(
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  seed = 123,
  intensity = 0.5,
): string {
  if (intensity <= 0) return roundedRectPath(x, y, w, h, r, r);
  r = Math.min(r, w / 2, h / 2);
  let s = seed >>> 0 || 1;
  const amp = intensity * 3;
  const pt = (px: number, py: number) => {
    s = (1664525 * s + 1013904223) >>> 0;
    const jx = ((s / 0x100000000) * 2 - 1) * amp;
    s = (1664525 * s + 1013904223) >>> 0;
    const jy = ((s / 0x100000000) * 2 - 1) * amp;
    return `${Math.round((px + jx) * 10) / 10} ${Math.round((py + jy) * 10) / 10}`;
  };
  return (
    `M${pt(x + r, y)}L${pt(x + w / 2, y)}L${pt(x + w - r, y)}` +
    `Q${pt(x + w, y)} ${pt(x + w, y + r)}` +
    `L${pt(x + w, y + h / 2)}L${pt(x + w, y + h - r)}` +
    `Q${pt(x + w, y + h)} ${pt(x + w - r, y + h)}` +
    `L${pt(x + w / 2, y + h)}L${pt(x + r, y + h)}` +
    `Q${pt(x, y + h)} ${pt(x, y + h - r)}` +
    `L${pt(x, y + h / 2)}L${pt(x, y + r)}` +
    `Q${pt(x, y)} ${pt(x + r, y)}Z`
  );
}

function cutoutTransition(duration: number, easing: string): string {
  return ['x', 'y', 'width', 'height', 'rx', 'ry', 'd']
    .map((p) => `${p} ${duration}ms ${easing}`)
    .join(', ');
}

/**
 * SVG backdrop with one or more spotlight cutouts. Cutouts track their targets
 * through scroll (any container), resize and layout shifts; updates are
 * coalesced to at most one layout read per animation frame.
 */
export class OverlayManager {
  private readonly overlayId = ++overlayCounter;
  private readonly maskId = `wl-spotlight-mask-${this.overlayId}`;
  private readonly featherId = `wl-spotlight-feather-${this.overlayId}`;
  private svg: SVGSVGElement | null = null;
  private backdropRect: SVGRectElement | null = null;
  /** Optional blur layer under the SVG; clipped so cutouts stay sharp. */
  private blurLayer: HTMLDivElement | null = null;
  private mask: SVGMaskElement | null = null;
  /** Group holding the cutouts; carries the feather filter when a vignette is set. */
  private cutoutGroup: SVGGElement | null = null;
  private featherBlur: SVGFEGaussianBlurElement | null = null;
  private regions: Region[] = [];
  private clickThrough: { element: HTMLElement; padding: number } | null = null;
  /** Extra click-through elements, re-resolved on every layout. */
  private allowed: (() => Element[]) | null = null;
  private allowedObserver: MutationObserver | null = null;
  /** Overlay stays visible but lets the page receive input. */
  private pageInteraction = false;
  private frame: number | null = null;
  private pushInFrame: number | null = null;
  private morphTimer: ReturnType<typeof setTimeout> | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private tracking = false;
  private container: HTMLElement | null = typeof document !== 'undefined' ? document.body : null;
  private cameraDuration: number;
  private cameraEasing: string;
  private cameraPushIn = 0;
  private cameraVignette = 0;
  private cameraBlur: number | undefined;
  private cameraDim: number | undefined;
  private baseBlur: number | undefined;
  private baseOpacity: number | undefined;
  private defaultSpotlight: SpotlightConfig = {};
  /** While true the backdrop neither dims the page nor takes pointer events. */
  private passThrough = false;
  private currentState: OverlayState = {
    visible: false,
    targetRect: null,
    spotlightPadding: DEFAULT_PADDING,
    spotlightBorderRadius: DEFAULT_RADIUS,
  };

  constructor(
    private readonly emitter: EventEmitter,
    private readonly animationConfig: AnimationConfig = {},
  ) {
    this.cameraDuration = animationConfig.duration ?? 300;
    this.cameraEasing = animationConfig.easing ?? 'ease';
  }

  /** Updates spotlight camera transition timing and depth-of-field blur/dim. */
  setCamera(camera: CameraConfig = {}): void {
    this.cameraDuration = camera.duration ?? this.animationConfig.duration ?? 300;
    this.cameraEasing = camera.easing ?? this.animationConfig.easing ?? 'ease';
    this.cameraPushIn = camera.pushIn ?? 0;
    this.cameraVignette = Math.max(0, camera.vignette ?? 0);
    this.cameraBlur = camera.blur;
    this.cameraDim = camera.dim;
    this.applyVignette();
    this.applyBackdropEffects();
  }

  /** Sets fallback spotlight defaults (shape/wobble) applied unless overridden per step. */
  setDefaultSpotlight(config: SpotlightConfig = {}): void {
    this.defaultSpotlight = config;
    for (const r of this.regions) {
      r.cutout = this.syncCutout(this.mergeSpotlight(r.config), r);
    }
    if (this.regions.length) this.scheduleLayout();
  }

  private mergeSpotlight(config: SpotlightConfig): SpotlightConfig {
    return { ...this.defaultSpotlight, ...config };
  }

  /**
   * Makes the backdrop invisible and transparent to pointer events without
   * tearing it down, so a step can leave the page fully usable (a positioned
   * modal, or `allowPageInteraction`) and the next step can dim it again.
   */
  setPassThrough(enabled: boolean): void {
    if (this.passThrough === enabled) return;
    this.passThrough = enabled;
    this.applyPassThrough();
  }

  isPassThrough(): boolean {
    return this.passThrough;
  }

  /** Keeps the backdrop visible while the page underneath stays fully usable. */
  setPageInteraction(enabled: boolean): void {
    this.pageInteraction = enabled;
    this.applyPassThrough();
  }

  private applyPassThrough(): void {
    const svg = this.svg;
    if (!svg) return;
    svg.style.pointerEvents = this.passThrough || this.pageInteraction ? 'none' : 'auto';
    svg.style.opacity = this.passThrough ? '0' : '1';
    if (this.blurLayer) this.blurLayer.style.opacity = this.passThrough ? '0' : '1';
  }

  /** Syncs depth-of-field blur layer and backdrop opacity on a live overlay. */
  private applyBackdropEffects(): void {
    if (!this.svg) return;
    const blur = this.cameraBlur ?? this.baseBlur;
    const dim = this.cameraDim ?? this.baseOpacity;
    if (this.backdropRect) {
      this.backdropRect.style.fillOpacity = dim !== undefined ? String(dim) : '';
    }
    if (blur && blur > 0) {
      if (!this.blurLayer) {
        const layer = document.createElement('div');
        layer.setAttribute('data-walkloom-overlay', '');
        layer.setAttribute('aria-hidden', 'true');
        Object.assign(layer.style, {
          position: 'fixed',
          inset: '0',
          zIndex: 'var(--wl-z-overlay, 99990)',
          pointerEvents: 'none',
          transition: this.blurTransition(this.duration),
          opacity: this.passThrough ? '0' : '1',
        });
        this.svg.parentNode?.insertBefore(layer, this.svg);
        this.blurLayer = layer;
      }
      const px = `blur(${blur}px)`;
      this.blurLayer.style.backdropFilter = px;
      this.blurLayer.style.setProperty('-webkit-backdrop-filter', px);
      if (this.regions.length) this.layout();
    } else if (this.blurLayer) {
      this.blurLayer.remove();
      this.blurLayer = null;
    }
  }

  /** Syncs the feather filter with `cameraVignette` on a live overlay. */
  private applyVignette(): void {
    const group = this.cutoutGroup;
    if (!group) return;
    if (this.cameraVignette > 0 && this.featherBlur) {
      this.featherBlur.setAttribute('stdDeviation', String(this.cameraVignette));
      group.setAttribute('filter', `url(#${this.featherId})`);
    } else {
      group.removeAttribute('filter');
    }
  }

  /**
   * Moves the live overlay into a different container. Used by the top-layer
   * system to promote the overlay into a popover when a tour step targets
   * an element inside a modal dialog or popover.
   */
  setContainer(container: HTMLElement): void {
    if (this.container === container) return;
    this.container = container;
    if (this.blurLayer?.isConnected) container.appendChild(this.blurLayer);
    if (this.svg?.isConnected) container.appendChild(this.svg);
  }

  getContainer(): HTMLElement {
    return (this.container ??= document.body);
  }

  private get reducedMotion(): boolean {
    return (
      this.animationConfig.respectReducedMotion !== false &&
      typeof matchMedia === 'function' &&
      matchMedia('(prefers-reduced-motion: reduce)').matches
    );
  }

  private get duration(): number {
    return this.reducedMotion ? 0 : this.cameraDuration;
  }

  private blurTransition(dur: number, withClip = false): string {
    if (dur <= 0) return 'none';
    const base = `opacity ${dur}ms ${this.cameraEasing}`;
    return withClip ? `${base}, clip-path ${dur}ms ${this.cameraEasing}` : base;
  }

  /** Shows the backdrop. A string is shorthand for `{ color }`. */
  show(options: string | OverlayConfig = {}): void {
    if (this.svg) return;
    const { color, opacity, blur } = typeof options === 'string' ? { color: options } : options;
    this.baseBlur = blur;
    this.baseOpacity = opacity;

    const dur = this.duration;
    const transition = this.blurTransition(dur);
    const svg = svgEl('svg', { 'data-walkloom-overlay': '', 'aria-hidden': 'true' });
    Object.assign(svg.style, {
      position: 'fixed',
      inset: '0',
      width: '100vw',
      height: '100vh',
      zIndex: 'var(--wl-z-overlay, 99990)',
      pointerEvents: 'auto',
      transition,
      opacity: dur > 0 ? '0' : '1',
    });

    const defs = svgEl('defs', {});
    this.mask = svgEl('mask', { id: this.maskId });
    this.mask.appendChild(
      svgEl('rect', { x: '0', y: '0', width: '100%', height: '100%', fill: 'white' }),
    );
    // Cutouts live in a group so a single feather filter can soften them all.
    // `filterUnits="userSpaceOnUse"` keeps the blur region in viewport pixels,
    // so a cutout near the edge is not clipped by a bbox-relative region.
    const feather = svgEl('filter', {
      id: this.featherId,
      filterUnits: 'userSpaceOnUse',
      x: '-10000',
      y: '-10000',
      width: '30000',
      height: '30000',
    });
    this.featherBlur = svgEl('feGaussianBlur', { stdDeviation: '0' });
    feather.appendChild(this.featherBlur);
    this.cutoutGroup = svgEl('g', {});
    this.mask.appendChild(this.cutoutGroup);
    defs.append(feather, this.mask);
    this.applyVignette();

    const backdrop = svgEl('rect', {
      x: '0',
      y: '0',
      width: '100%',
      height: '100%',
      mask: `url(#${this.maskId})`,
    });
    backdrop.style.fill = color ?? 'var(--wl-color-overlay-bg, rgba(0, 0, 0, 0.5))';
    this.backdropRect = backdrop;

    svg.append(defs, backdrop);
    svg.addEventListener('click', this.handleOverlayClick);
    (this.container ??= document.body).appendChild(svg);
    this.svg = svg;

    // SVG masks don't apply to backdrop-filter, so blur lives on its own layer,
    // clipped with an even-odd path that leaves the cutouts unblurred.
    this.applyBackdropEffects();
    if (dur > 0 && this.blurLayer) this.blurLayer.style.opacity = '0';

    if (this.passThrough) {
      this.applyPassThrough();
    } else if (dur > 0) {
      const layer = this.blurLayer;
      requestAnimationFrame(() => {
        if (this.svg !== svg || this.passThrough) return;
        svg.style.opacity = '1';
        if (layer) layer.style.opacity = '1';
      });
    }

    this.currentState.visible = true;
    this.emitter.emit('overlay:show', {});
  }

  hide(): void {
    const svg = this.svg;
    if (!svg) return;

    this.clearMorphTransition();
    this.stopTracking();
    const dur = this.duration;
    const layer = this.blurLayer;
    this.blurLayer = null;
    if (layer) {
      if (dur > 0) {
        layer.style.opacity = '0';
        setTimeout(() => layer.remove(), dur);
      } else {
        layer.remove();
      }
    }
    this.svg = null;
    this.backdropRect = null;
    this.mask = null;
    this.cutoutGroup = null;
    this.featherBlur = null;
    this.baseBlur = undefined;
    this.baseOpacity = undefined;
    this.regions = [];
    this.clickThrough = null;
    this.setAllowedElements(null);
    this.pageInteraction = false;

    svg.removeEventListener('click', this.handleOverlayClick);
    if (dur > 0) {
      svg.style.opacity = '0';
      setTimeout(() => svg.remove(), dur);
    } else {
      svg.remove();
    }

    this.passThrough = false;
    this.currentState = {
      visible: false,
      targetRect: null,
      spotlightPadding: DEFAULT_PADDING,
      spotlightBorderRadius: DEFAULT_RADIUS,
    };
    this.emitter.emit('overlay:hide', {});
  }

  /** Spotlights a single element, morphing from the previous cutout if any. */
  spotlight(element: Anchor, config: SpotlightConfig = {}): void {
    this.spotlightMany([{ element, config }]);
  }

  /** Spotlights several elements at once. Existing cutouts are reused so they animate. */
  spotlightMany(targets: Array<{ element: Anchor; config?: SpotlightConfig }>): void {
    if (!this.mask) return;

    this.clearMorphTransition();
    const hadRegions = this.regions.length > 0;
    while (this.regions.length > targets.length) this.regions.pop()!.cutout.remove();

    targets.forEach((t, i) => {
      const config = t.config ?? {};
      const merged = this.mergeSpotlight(config);
      const existing = this.regions[i];
      if (existing) {
        existing.element = t.element;
        existing.cutout = this.syncCutout(merged, existing);
        existing.config = config;
      } else {
        this.regions.push({ element: t.element, config, cutout: this.syncCutout(merged) });
      }
    });

    const dur = this.duration;
    if (!hadRegions && this.cameraPushIn > 0 && dur > 0) {
      this.layout(false, this.cameraPushIn);
      this.pushInFrame = requestAnimationFrame(() => {
        this.pushInFrame = null;
        if (this.svg) this.layout(true);
      });
    } else {
      this.layout(hadRegions);
    }
    this.startTracking();
  }

  clearSpotlight(): void {
    this.clearMorphTransition();
    for (const r of this.regions) r.cutout.remove();
    this.regions = [];
    this.clearClickThrough();
    this.currentState.targetRect = null;
    this.stopTracking();
  }

  /** Re-measures on the next frame. Kept for API compatibility. */
  updateSpotlight(element: Anchor, config: SpotlightConfig = {}): void {
    const region = this.regions[0];
    if (region) {
      region.element = element;
      region.cutout = this.syncCutout(this.mergeSpotlight(config), region);
      region.config = config;
      this.scheduleLayout();
    } else {
      this.spotlight(element, config);
    }
  }

  private syncCutout(config: SpotlightConfig, existing?: Region): SVGRectElement | SVGPathElement {
    const wantsPath = needsPathCutout(config);
    if (existing && (existing.cutout.tagName === 'path') === wantsPath) {
      return existing.cutout;
    }
    existing?.cutout.remove();
    const cutout = wantsPath
      ? svgEl('path', { fill: 'black', d: 'M0 0Z' })
      : svgEl('rect', { fill: 'black', x: '0', y: '0', width: '0', height: '0' });
    (this.cutoutGroup ?? this.mask!).appendChild(cutout);
    return cutout;
  }

  /** Lets pointer events reach `element` through the backdrop. */
  setClickThrough(element: HTMLElement, padding = 0): void {
    if (!this.svg) return;
    this.clickThrough = { element, padding };
    this.layoutClickThrough();
    this.startTracking();
  }

  clearClickThrough(): void {
    this.clickThrough = null;
    this.layoutClickThrough();
  }

  /**
   * Extra elements that stay clickable through the backdrop. The resolver runs
   * on every layout, and DOM changes trigger one, so an element that appears
   * later (a dropdown the target opens) opens up as soon as it renders.
   */
  setAllowedElements(resolve: (() => Element[]) | null): void {
    this.allowed = resolve;
    this.allowedObserver?.disconnect();
    this.allowedObserver = null;
    if (resolve && this.svg && typeof MutationObserver !== 'undefined') {
      this.allowedObserver = new MutationObserver(this.scheduleLayout);
      this.allowedObserver.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['style', 'class', 'hidden', 'open'],
      });
      this.startTracking();
    }
    this.layoutClickThrough();
  }

  getState(): Readonly<OverlayState> {
    return { ...this.currentState };
  }

  destroy(): void {
    // The emitter belongs to the engine; the overlay must not clear its listeners.
    this.hide();
  }

  // ─── Layout ────────────────────────────────────────────

  private clearMorphTransition = (): void => {
    if (this.morphTimer !== null) {
      clearTimeout(this.morphTimer);
      this.morphTimer = null;
    }
    if (this.pushInFrame !== null) {
      cancelAnimationFrame(this.pushInFrame);
      this.pushInFrame = null;
    }
    for (const r of this.regions) r.cutout.style.transition = '';
    if (this.blurLayer) this.blurLayer.style.transition = this.blurTransition(this.duration);
  };

  private layout(animate = false, expand = 0): void {
    let first: DOMRect | null = null;
    const dur = animate ? this.duration : 0;
    const trans = dur > 0 ? cutoutTransition(dur, this.cameraEasing) : '';
    // Outer rectangle (well past any viewport) plus one hole per cutout.
    let blurPath = 'M-1 -1H99999V99999H-1Z';

    for (const region of this.regions) {
      const vis = measureVisibleRect(region.element);
      const empty = vis.width <= 0 || vis.height <= 0;
      const rect = region.element.getBoundingClientRect() as DOMRect;
      first ??= empty ? ({ ...rect, ...vis, x: vis.left, y: vis.top } as DOMRect) : rect;
      const cfg = this.mergeSpotlight(region.config);
      const padding = empty ? 0 : (cfg.padding ?? DEFAULT_PADDING) + expand;
      const x = vis.left - (vis.cL ? 0 : padding);
      const rightEdge = vis.right + (vis.cR ? 0 : padding);
      const topEdge = vis.top - (vis.cT ? 0 : padding);
      const bottomEdge = vis.bottom + (vis.cB ? 0 : padding);
      const width = empty ? 0 : Math.max(0, rightEdge - x);
      const height = empty ? 0 : Math.max(0, bottomEdge - topEdge);
      const shape = cfg.shape ?? 'rect';
      const radius = empty ? 0 : (cfg.borderRadius ?? DEFAULT_RADIUS);

      const y = shape === 'circle' ? vis.top + vis.height / 2 - width / 2 : topEdge;
      const h = shape === 'circle' ? width : height;

      const c = region.cutout;
      if (animate) c.style.transition = trans;

      let pathD: string | null = null;
      if (cfg.cutoutPath) {
        // Custom path: translate to the target's bounding box
        pathD = cfg.cutoutPath;
        c.setAttribute('transform', `translate(${x}, ${y})`);
      } else if (shape === 'blob') {
        pathD = blobCutoutPath(x, y, width, h);
        c.removeAttribute('transform');
      } else if (shape === 'handDrawnRect') {
        const wobble = cfg.wobble;
        const seed = typeof wobble === 'object' ? wobble.seed : undefined;
        const intensity =
          this.reducedMotion || wobble === false
            ? 0
            : typeof wobble === 'object'
              ? wobble.intensity
              : undefined;
        pathD = handDrawnRectCutoutPath(x, y, width, h, radius, seed, intensity);
        c.removeAttribute('transform');
      }

      if (pathD !== null) {
        c.setAttribute('d', pathD);
        if (this.blurLayer) {
          blurPath += cfg.cutoutPath ? roundedRectPath(x, y, width, h, radius, radius) : pathD;
        }
      } else {
        const rx = shape === 'rect' ? radius : width / 2;
        const ry = shape === 'circle' ? width / 2 : shape === 'ellipse' ? height / 2 : rx;
        c.setAttribute('x', String(x));
        c.setAttribute('y', String(y));
        c.setAttribute('width', String(width));
        c.setAttribute('height', String(h));
        c.setAttribute('rx', String(rx));
        c.setAttribute('ry', String(ry));
        if (this.blurLayer) blurPath += roundedRectPath(x, y, width, h, rx, ry);
      }
    }

    if (this.blurLayer) {
      if (dur > 0) this.blurLayer.style.transition = this.blurTransition(dur, true);
      this.blurLayer.style.clipPath = `path(evenodd, '${blurPath}')`;
    }
    if (dur > 0) this.morphTimer = setTimeout(this.clearMorphTransition, dur + 30);

    const primary = this.regions[0];
    this.currentState.targetRect = first;
    this.currentState.spotlightPadding = primary?.config.padding ?? DEFAULT_PADDING;
    this.currentState.spotlightBorderRadius = primary?.config.borderRadius ?? DEFAULT_RADIUS;

    this.layoutClickThrough();
  }

  private layoutClickThrough(): void {
    if (!this.svg) return;
    const holes: Array<[number, number, number, number]> = [];
    const hole = (el: Element, pad: number) => {
      const v = measureVisibleRect(el);
      if (v.width <= 0 || v.height <= 0) return;
      holes.push([
        v.left - (v.cL ? 0 : pad),
        v.top - (v.cT ? 0 : pad),
        v.right + (v.cR ? 0 : pad),
        v.bottom + (v.cB ? 0 : pad),
      ]);
    };
    if (this.clickThrough) hole(this.clickThrough.element, this.clickThrough.padding);
    for (const el of this.allowed?.() ?? []) hole(el, 0);
    this.svg.style.clipPath = holes.length ? `path('${blockedPath(holes)}')` : '';
  }

  private onViewportChange = (): void => {
    this.clearMorphTransition();
    this.scheduleLayout();
  };

  private scheduleLayout = (): void => {
    if (this.frame !== null) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = null;
      this.layout();
    });
  };

  private startTracking(): void {
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver ??= new ResizeObserver(this.scheduleLayout);
      this.resizeObserver.disconnect();
      for (const r of this.regions) {
        if (r.element instanceof Element) this.resizeObserver.observe(r.element);
      }
      if (this.clickThrough) this.resizeObserver.observe(this.clickThrough.element);
    }
    if (this.tracking) return;
    this.tracking = true;
    // Capture phase catches scrolling in any nested container.
    window.addEventListener('scroll', this.onViewportChange, { capture: true, passive: true });
    window.addEventListener('resize', this.onViewportChange, { passive: true });
  }

  private stopTracking(): void {
    this.allowedObserver?.disconnect();
    this.allowedObserver = null;
    if (this.frame !== null) {
      cancelAnimationFrame(this.frame);
      this.frame = null;
    }
    this.resizeObserver?.disconnect();
    if (!this.tracking) return;
    this.tracking = false;
    window.removeEventListener('scroll', this.onViewportChange, { capture: true });
    window.removeEventListener('resize', this.onViewportChange);
  }

  private handleOverlayClick = (event: MouseEvent): void => {
    this.emitter.emit('overlay:click', { event });
  };
}
