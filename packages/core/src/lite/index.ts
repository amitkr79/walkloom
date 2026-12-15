export type LitePlacement = 'top' | 'bottom' | 'left' | 'right';

export interface LiteStep {
  target?: string | Element | null;
  title?: string;
  content?: string;
  placement?: LitePlacement;
  padding?: number;
  borderRadius?: number;
  nextLabel?: string;
  prevLabel?: string;
  skipLabel?: string;
}

export interface LiteTourOptions {
  steps: readonly LiteStep[];
  padding?: number;
  borderRadius?: number;
  overlayColor?: string;
  nextLabel?: string;
  prevLabel?: string;
  skipLabel?: string;
  finishLabel?: string;
  allowClose?: boolean;
  showProgress?: boolean;
  nonce?: string;
  onShow?: (step: LiteStep, index: number, target: Element | null) => void;
  onComplete?: () => void;
  onSkip?: () => void;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const STYLE_ID = 'walkloom-lite-styles';

const LITE_CSS = `
.wl-lite-overlay{position:fixed;inset:0;width:100vw;height:100vh;z-index:99990;pointer-events:auto}
.wl-lite-pop{position:fixed;z-index:99999;max-width:min(340px,calc(100vw - 24px));min-width:220px;padding:16px 18px;border-radius:var(--wl-lite-radius,10px);background:var(--wl-lite-bg,#ffffff);color:var(--wl-lite-text,#111827);border:1px solid var(--wl-lite-border,#e2e8f0);box-shadow:0 12px 32px rgba(15,23,42,.18);font:400 14px/1.5 system-ui,-apple-system,sans-serif;box-sizing:border-box}
.wl-lite-head{display:flex;justify-content:space-between;align-items:flex-start;gap:8px;margin-bottom:6px}
.wl-lite-title{margin:0;font-size:15px;font-weight:700}
.wl-lite-body{margin:0 0 12px;color:var(--wl-lite-muted,#475569)}
.wl-lite-foot{display:flex;align-items:center;justify-content:space-between;gap:8px}
.wl-lite-prog{font-size:12px;color:var(--wl-lite-muted,#475569)}
.wl-lite-acts{display:flex;gap:6px;margin-left:auto}
.wl-lite-btn{min-height:32px;padding:0 12px;border-radius:7px;border:1px solid var(--wl-lite-border,#cbd5e1);background:transparent;color:inherit;font:inherit;font-size:13px;font-weight:600;cursor:pointer}
.wl-lite-btn--primary{background:var(--wl-lite-primary,#4f46e5);border-color:var(--wl-lite-primary,#4f46e5);color:#ffffff}
`;

function injectStyles(nonce?: string): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const s = document.createElement('style');
  s.id = STYLE_ID;
  if (nonce) s.nonce = nonce;
  s.textContent = LITE_CSS;
  document.head.appendChild(s);
}

function resolveTarget(t: LiteStep['target']): Element | null {
  if (!t) return null;
  if (typeof t !== 'string') return t.isConnected ? t : null;
  try {
    const direct = document.querySelector(t);
    if (direct) return direct;
  } catch {
    /* non-CSS bare identifier -> fall back to data-tour */
  }
  return document.querySelector(`[data-tour="${t.replace(/"/g, '\\"')}"]`);
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(Math.max(v, min), Math.max(min, max));
}

export class LiteTour {
  private readonly options: LiteTourOptions;
  private index = -1;
  private svg: SVGSVGElement | null = null;
  private rectCutout: SVGRectElement | null = null;
  private pop: HTMLDivElement | null = null;
  private prevFocus: HTMLElement | null = null;
  private targetEl: Element | null = null;
  private raf = 0;
  private destroyed = false;

  constructor(options: LiteTourOptions) {
    this.options = options;
  }

  isActive(): boolean {
    return this.index >= 0 && !this.destroyed;
  }

  getIndex(): number {
    return this.index;
  }

  getStep(): LiteStep | null {
    return this.index >= 0 ? (this.options.steps[this.index] ?? null) : null;
  }

  start(startIndex = 0): void {
    if (this.destroyed || this.options.steps.length === 0 || typeof document === 'undefined')
      return;
    injectStyles(this.options.nonce);
    this.prevFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.bindGlobal();
    this.goTo(clamp(startIndex, 0, this.options.steps.length - 1));
  }

  next(): void {
    if (!this.isActive()) return;
    if (this.index + 1 >= this.options.steps.length) {
      this.teardown();
      this.options.onComplete?.();
      return;
    }
    this.goTo(this.index + 1);
  }

  prev(): void {
    if (!this.isActive() || this.index <= 0) return;
    this.goTo(this.index - 1);
  }

  stop(skipped = true): void {
    if (!this.isActive()) return;
    this.teardown();
    if (skipped) this.options.onSkip?.();
  }

  destroy(): void {
    this.destroyed = true;
    this.teardown();
  }

  goTo(idx: number): void {
    const step = this.options.steps[idx];
    if (!step) return;
    this.index = idx;
    this.targetEl = resolveTarget(step.target);
    if (this.targetEl && typeof (this.targetEl as HTMLElement).scrollIntoView === 'function') {
      this.targetEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    this.ensureOverlay();
    this.renderPopover(step, idx);
    this.layout();
    this.options.onShow?.(step, idx, this.targetEl);
  }

  private ensureOverlay(): void {
    if (this.svg) return;
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'wl-lite-overlay');
    svg.setAttribute('aria-hidden', 'true');
    const maskId = `wl-lite-mask-${Math.random().toString(36).slice(2, 8)}`;
    const defs = document.createElementNS(SVG_NS, 'defs');
    const mask = document.createElementNS(SVG_NS, 'mask');
    mask.setAttribute('id', maskId);
    const bg = document.createElementNS(SVG_NS, 'rect');
    bg.setAttribute('width', '100%');
    bg.setAttribute('height', '100%');
    bg.setAttribute('fill', 'white');
    const hole = document.createElementNS(SVG_NS, 'rect');
    hole.setAttribute('fill', 'black');
    mask.append(bg, hole);
    defs.appendChild(mask);

    const shade = document.createElementNS(SVG_NS, 'rect');
    shade.setAttribute('width', '100%');
    shade.setAttribute('height', '100%');
    shade.setAttribute('mask', `url(#${maskId})`);
    shade.style.fill = this.options.overlayColor ?? 'rgba(0,0,0,0.5)';

    svg.append(defs, shade);
    svg.addEventListener('click', () => {
      if (this.options.allowClose !== false) this.stop(true);
    });
    document.body.appendChild(svg);
    this.svg = svg;
    this.rectCutout = hole;
  }

  private renderPopover(step: LiteStep, idx: number): void {
    this.pop?.remove();
    const pop = document.createElement('div');
    pop.className = 'wl-lite-pop';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-modal', 'true');

    if (step.title || this.options.allowClose !== false) {
      const head = document.createElement('div');
      head.className = 'wl-lite-head';
      if (step.title) {
        const h = document.createElement('h3');
        h.className = 'wl-lite-title';
        h.textContent = step.title;
        pop.setAttribute('aria-label', step.title);
        head.appendChild(h);
      }
      if (this.options.allowClose !== false) {
        const x = document.createElement('button');
        x.type = 'button';
        x.className = 'wl-lite-btn';
        x.dataset.liteAction = 'close';
        x.textContent = step.skipLabel ?? this.options.skipLabel ?? '×';
        x.setAttribute('aria-label', 'Close');
        x.addEventListener('click', () => this.stop(true));
        head.appendChild(x);
      }
      pop.appendChild(head);
    }

    if (step.content) {
      const p = document.createElement('p');
      p.className = 'wl-lite-body';
      p.textContent = step.content;
      pop.appendChild(p);
    }

    const total = this.options.steps.length;
    const foot = document.createElement('div');
    foot.className = 'wl-lite-foot';
    if (this.options.showProgress !== false && total > 1) {
      const prog = document.createElement('span');
      prog.className = 'wl-lite-prog';
      prog.textContent = `${idx + 1} / ${total}`;
      foot.appendChild(prog);
    }

    const acts = document.createElement('div');
    acts.className = 'wl-lite-acts';
    if (idx > 0) {
      const prev = document.createElement('button');
      prev.type = 'button';
      prev.className = 'wl-lite-btn';
      prev.dataset.liteAction = 'prev';
      prev.textContent = step.prevLabel ?? this.options.prevLabel ?? 'Back';
      prev.addEventListener('click', () => this.prev());
      acts.appendChild(prev);
    }
    const next = document.createElement('button');
    next.type = 'button';
    next.className = 'wl-lite-btn wl-lite-btn--primary';
    next.dataset.liteAction = 'next';
    next.textContent =
      idx === total - 1
        ? (this.options.finishLabel ?? 'Done')
        : (step.nextLabel ?? this.options.nextLabel ?? 'Next');
    next.addEventListener('click', () => this.next());
    acts.appendChild(next);

    foot.appendChild(acts);
    pop.appendChild(foot);
    document.body.appendChild(pop);
    this.pop = pop;
    next.focus({ preventScroll: true });
  }

  private layout = (): void => {
    const step = this.getStep();
    if (!step || !this.pop) return;
    const pad = step.padding ?? this.options.padding ?? 8;
    const r = step.borderRadius ?? this.options.borderRadius ?? 8;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const pw = this.pop.offsetWidth || 280;
    const ph = this.pop.offsetHeight || 140;

    if (!this.targetEl) {
      this.rectCutout?.setAttribute('width', '0');
      this.rectCutout?.setAttribute('height', '0');
      this.pop.style.left = `${Math.max(12, (vw - pw) / 2)}px`;
      this.pop.style.top = `${Math.max(12, (vh - ph) / 2)}px`;
      return;
    }

    const box = this.targetEl.getBoundingClientRect();
    const cx = box.left - pad;
    const cy = box.top - pad;
    const cw = box.width + pad * 2;
    const ch = box.height + pad * 2;

    if (this.rectCutout) {
      this.rectCutout.setAttribute('x', String(cx));
      this.rectCutout.setAttribute('y', String(cy));
      this.rectCutout.setAttribute('width', String(Math.max(0, cw)));
      this.rectCutout.setAttribute('height', String(Math.max(0, ch)));
      this.rectCutout.setAttribute('rx', String(r));
      this.rectCutout.setAttribute('ry', String(r));
    }

    const gap = 12;
    let place = step.placement ?? 'bottom';
    if (place === 'bottom' && box.bottom + pad + gap + ph > vh && box.top - pad - gap - ph >= 12) {
      place = 'top';
    } else if (place === 'top' && box.top - pad - gap - ph < 12) {
      place = 'bottom';
    }

    let left = box.left + box.width / 2 - pw / 2;
    let top = box.bottom + pad + gap;
    if (place === 'top') top = box.top - pad - gap - ph;
    else if (place === 'left') {
      left = box.left - pad - gap - pw;
      top = box.top + box.height / 2 - ph / 2;
    } else if (place === 'right') {
      left = box.right + pad + gap;
      top = box.top + box.height / 2 - ph / 2;
    }
    this.pop.style.left = `${clamp(left, 12, vw - pw - 12)}px`;
    this.pop.style.top = `${clamp(top, 12, vh - ph - 12)}px`;
  };

  private scheduleLayout = (): void => {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.layout();
    });
  };

  private onKey = (e: KeyboardEvent): void => {
    if (!this.isActive()) return;
    if (e.key === 'Escape' && this.options.allowClose !== false) this.stop(true);
    else if (e.key === 'ArrowRight') this.next();
    else if (e.key === 'ArrowLeft') this.prev();
  };

  private bindGlobal(): void {
    if (typeof window === 'undefined') return;
    window.addEventListener('resize', this.scheduleLayout, { passive: true });
    window.addEventListener('scroll', this.scheduleLayout, { capture: true, passive: true });
    document.addEventListener('keydown', this.onKey);
  }

  private teardown(): void {
    this.index = -1;
    this.targetEl = null;
    if (this.raf) {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('resize', this.scheduleLayout);
      window.removeEventListener('scroll', this.scheduleLayout, { capture: true });
      document.removeEventListener('keydown', this.onKey);
    }
    this.pop?.remove();
    this.pop = null;
    this.svg?.remove();
    this.svg = null;
    this.rectCutout = null;
    if (this.prevFocus?.isConnected) this.prevFocus.focus({ preventScroll: true });
    this.prevFocus = null;
  }
}

export function createLiteTour(options: LiteTourOptions): LiteTour {
  return new LiteTour(options);
}

export function highlightLite(
  step: LiteStep | string | Element,
  options: Omit<LiteTourOptions, 'steps'> = {},
): () => void {
  const s: LiteStep =
    typeof step === 'string' || (typeof Element !== 'undefined' && step instanceof Element)
      ? { target: step }
      : (step as LiteStep);
  const tour = new LiteTour({ finishLabel: 'Got it', ...options, steps: [s] });
  tour.start(0);
  return () => tour.destroy();
}
