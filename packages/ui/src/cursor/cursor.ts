import type { CursorAction, DemoReplayStatus, DemoStepConfig, GhostCursorOptions } from './types';

const STYLE_ATTR = 'data-walkloom-cursor-styles';
const SVG_NS = 'http://www.w3.org/2000/svg';

const CURSOR_CSS = /* css */ `
.walkloom-cursor{position:fixed;top:0;left:0;z-index:2147483647;pointer-events:none;opacity:0;will-change:transform,opacity;transition:opacity 160ms ease}
.walkloom-cursor--visible{opacity:.96}
.walkloom-cursor__pointer{display:block;width:24px;height:24px;filter:drop-shadow(0 3px 6px rgba(15,23,42,.35))}
.walkloom-cursor__pulse{position:fixed;width:28px;height:28px;margin:-14px 0 0 -14px;border-radius:50%;border:2px solid var(--wl-color-primary,#4f46e5);background:color-mix(in srgb,var(--wl-color-primary,#4f46e5) 18%,transparent);pointer-events:none;z-index:2147483646;opacity:0}
.walkloom-cursor__pulse--active{animation:walkloom-cursor-ripple 620ms ease-out forwards}
@keyframes walkloom-cursor-ripple{0%{opacity:1;transform:scale(.4)}to{opacity:0;transform:scale(1.6)}}
.walkloom-cursor__label{position:absolute;left:20px;top:20px;padding:2px 7px;border-radius:999px;font:600 11px/1.4 var(--wl-font-family,system-ui,sans-serif);color:#fff;background:var(--wl-color-primary,#4f46e5);white-space:nowrap}
.walkloom-cursor__pill{position:fixed;z-index:2147483647;pointer-events:none;padding:4px 9px;border-radius:6px;font:500 12px/1.3 var(--wl-font-family,system-ui,sans-serif);color:#fff;background:rgba(15,23,42,.92);box-shadow:0 6px 18px rgba(15,23,42,.24);white-space:nowrap;max-width:220px;overflow:hidden;text-overflow:ellipsis}
[data-walkloom-demo-hover]{outline:2px solid var(--wl-color-primary,#4f46e5);outline-offset:2px}
@media(prefers-reduced-motion:reduce){.walkloom-cursor{transition:none}@keyframes walkloom-cursor-ripple{0%{opacity:1}to{opacity:0}}}
`;

function prefersReducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function injectCursorStyles(target: ParentNode = document.head, nonce?: string): void {
  if (typeof document === 'undefined') return;
  if (target.querySelector?.(`[${STYLE_ATTR}]`)) return;
  const style = document.createElement('style');
  style.setAttribute(STYLE_ATTR, '1');
  if (nonce) style.setAttribute('nonce', nonce);
  style.textContent = CURSOR_CSS;
  target.appendChild(style);
}

export function removeCursorStyles(target: ParentNode = document.head): void {
  target.querySelector?.(`[${STYLE_ATTR}]`)?.remove();
}

function buildPointerSvg(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '24');
  svg.setAttribute('height', '24');
  svg.setAttribute('class', 'walkloom-cursor__pointer');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', 'M5 3L19 12L12.2 13.8L9 20.5L5 3Z');
  path.setAttribute('fill', '#ffffff');
  path.setAttribute('stroke', '#0f172a');
  path.setAttribute('stroke-width', '1.8');
  path.setAttribute('stroke-linejoin', 'round');
  svg.appendChild(path);
  return svg;
}

function resolveActionTarget(
  action: CursorAction,
  fallback: HTMLElement | null,
): HTMLElement | null {
  if (!action.target) return fallback;
  if (typeof action.target === 'string') {
    if (typeof document === 'undefined') return null;
    return document.querySelector<HTMLElement>(action.target);
  }
  return action.target;
}

/**
 * Infers sensible default replay actions when a step passes `demo: true`
 * or omits `actions`, without creating side effects.
 */
export function inferDemoActions(element: HTMLElement | null, actionType?: string): CursorAction[] {
  if (actionType === 'input' || element?.tagName === 'INPUT' || element?.tagName === 'TEXTAREA') {
    const ph = element?.getAttribute('placeholder')?.trim();
    return [{ type: 'move' }, { type: 'type', text: ph || 'Sample text' }];
  }
  return [{ type: 'move' }, { type: 'click' }];
}

/**
 * Translucent UI demo cursor that glides between targets, simulates interactions
 * safely without mutating the app (unless `allowSideEffects: true`), and
 * yields control immediately on any user input.
 */
export class GhostCursor {
  private container: HTMLElement;
  private readonly nonce?: string;
  private readonly onHandoff?: GhostCursorOptions['onHandoff'];
  private root: HTMLElement | null = null;
  private pulseEl: HTMLElement | null = null;
  private pillEl: HTMLElement | null = null;
  private highlighted: HTMLElement | null = null;
  private abort: AbortController | null = null;
  private unlistenInterrupt: (() => void) | null = null;
  private internalDispatch = false;
  private playingState = false;
  private pos = { x: 24, y: 24 };

  constructor(options: GhostCursorOptions = {}) {
    this.container = options.container ?? document.body;
    this.nonce = options.nonce;
    this.onHandoff = options.onHandoff;
  }

  get isPlaying(): boolean {
    return this.playingState;
  }

  setContainer(container: HTMLElement): void {
    this.container = container;
    injectCursorStyles(container === document.body ? document.head : container, this.nonce);
    if (this.root && this.root.parentElement !== container) container.appendChild(this.root);
    if (this.pulseEl && this.pulseEl.parentElement !== container)
      container.appendChild(this.pulseEl);
    if (this.pillEl && this.pillEl.parentElement !== container) container.appendChild(this.pillEl);
  }

  async play(
    actions: CursorAction[],
    fallbackTarget: HTMLElement | null,
    config: DemoStepConfig = {},
  ): Promise<DemoReplayStatus> {
    this.stop();
    if (actions.length === 0) return 'complete';

    const styleRoot = this.container === document.body ? document.head : this.container;
    injectCursorStyles(styleRoot, this.nonce);
    this.ensureNodes();

    const ctrl = new AbortController();
    this.abort = ctrl;
    this.playingState = true;
    const { signal } = ctrl;

    let endReason: DemoReplayStatus = 'stopped';
    const cancelWith = (reason: DemoReplayStatus) => {
      if (ctrl.signal.aborted) return;
      endReason = reason;
      ctrl.abort();
    };

    const onHumanInput = () => {
      if (this.internalDispatch) return;
      cancelWith('interrupted');
    };
    const events = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;
    for (const ev of events)
      window.addEventListener(ev, onHumanInput, { capture: true, passive: true });
    this.unlistenInterrupt = () => {
      for (const ev of events) window.removeEventListener(ev, onHumanInput, true);
    };

    const reduced = prefersReducedMotion();
    const legDuration = reduced ? 0 : (config.duration ?? 480);

    try {
      // A labelled cursor reads as a demonstration, not the user's own pointer.
      const label = this.root!.querySelector<HTMLElement>('.walkloom-cursor__label');
      if (label) {
        label.hidden = config.cursorLabel === false;
        label.textContent = config.cursorLabel === false ? '' : (config.cursorLabel ?? 'Demo');
      }
      this.positionCursor(this.pos.x, this.pos.y, 0);
      this.root!.classList.add('walkloom-cursor--visible');

      for (const act of actions) {
        if (signal.aborted) break;
        const target = resolveActionTarget(act, fallbackTarget);
        if (target) {
          const rect = target.getBoundingClientRect();
          const cx = rect.left + rect.width / 2;
          const cy = rect.top + rect.height / 2;
          this.positionCursor(cx, cy, legDuration);
          await this.sleep(legDuration, signal);
          if (signal.aborted) break;

          await this.performAction(act, target, cx, cy, Boolean(config.allowSideEffects), signal);
        }
        if (signal.aborted) break;
        const pause = reduced ? Math.min(act.delay ?? 200, 200) : (act.delay ?? 320);
        if (pause > 0) await this.sleep(pause, signal);
      }
      if (!signal.aborted) endReason = 'complete';
    } finally {
      this.cleanupRun();
    }

    this.onHandoff?.(endReason);
    return endReason;
  }

  /** Cancels any active demo playback quietly (`'stopped'`). */
  stop(): void {
    this.abort?.abort();
    this.cleanupRun();
  }

  destroy(): void {
    this.stop();
    this.root?.remove();
    this.pulseEl?.remove();
    this.pillEl?.remove();
    this.root = null;
    this.pulseEl = null;
    this.pillEl = null;
  }

  private ensureNodes(): void {
    if (!this.root) {
      const root = document.createElement('div');
      root.className = 'walkloom-cursor';
      root.setAttribute('aria-hidden', 'true');
      root.appendChild(buildPointerSvg());
      const label = document.createElement('span');
      label.className = 'walkloom-cursor__label';
      root.appendChild(label);
      this.root = root;
      this.container.appendChild(root);
    }
    if (!this.pulseEl) {
      const pulse = document.createElement('div');
      pulse.className = 'walkloom-cursor__pulse';
      pulse.setAttribute('aria-hidden', 'true');
      this.pulseEl = pulse;
      this.container.appendChild(pulse);
    }
  }

  private positionCursor(x: number, y: number, durationMs: number): void {
    this.pos = { x, y };
    if (!this.root) return;
    this.root.style.transition =
      durationMs > 0
        ? `transform ${durationMs}ms cubic-bezier(.22,1,.36,1), opacity 160ms ease`
        : 'none';
    this.root.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`;
  }

  private async performAction(
    act: CursorAction,
    target: HTMLElement,
    x: number,
    y: number,
    allowSideEffects: boolean,
    signal: AbortSignal,
  ): Promise<void> {
    this.setHoverHighlight(target);

    if (act.type === 'hover' || act.type === 'move') {
      if (allowSideEffects) {
        this.withInternalDispatch(() => {
          target.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
        });
      }
      return;
    }

    if (act.type === 'click' || act.type === 'open') {
      this.triggerPulse(x, y);
      if (allowSideEffects) {
        this.withInternalDispatch(() => {
          target.click();
        });
      }
      await this.sleep(220, signal);
      return;
    }

    if (act.type === 'type') {
      const text = act.text ?? '';
      if (
        allowSideEffects &&
        (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)
      ) {
        this.withInternalDispatch(() => {
          target.focus({ preventScroll: true });
        });
        for (let i = 1; i <= text.length; i++) {
          if (signal.aborted) break;
          this.withInternalDispatch(() => {
            target.value = text.slice(0, i);
            target.dispatchEvent(new Event('input', { bubbles: true }));
          });
          await this.sleep(45, signal);
        }
      } else {
        this.showTypingPill(x, y, text);
        await this.sleep(Math.min(900, Math.max(300, text.length * 40)), signal);
        this.pillEl?.remove();
        this.pillEl = null;
      }
    }
  }

  private withInternalDispatch(fn: () => void): void {
    this.internalDispatch = true;
    try {
      fn();
    } finally {
      this.internalDispatch = false;
    }
  }

  private setHoverHighlight(target: HTMLElement): void {
    if (this.highlighted && this.highlighted !== target) {
      this.highlighted.removeAttribute('data-walkloom-demo-hover');
    }
    this.highlighted = target;
    target.setAttribute('data-walkloom-demo-hover', 'true');
  }

  private triggerPulse(x: number, y: number): void {
    const pulse = this.pulseEl;
    if (!pulse) return;
    pulse.style.left = `${Math.round(x)}px`;
    pulse.style.top = `${Math.round(y)}px`;
    pulse.classList.remove('walkloom-cursor__pulse--active');
    void pulse.offsetWidth;
    pulse.classList.add('walkloom-cursor__pulse--active');
  }

  private showTypingPill(x: number, y: number, text: string): void {
    this.pillEl?.remove();
    const pill = document.createElement('div');
    pill.className = 'walkloom-cursor__pill';
    pill.setAttribute('aria-hidden', 'true');
    pill.textContent = text ? `Typing: ${text}` : 'Typing…';
    pill.style.left = `${Math.round(x + 14)}px`;
    pill.style.top = `${Math.round(y + 18)}px`;
    this.pillEl = pill;
    this.container.appendChild(pill);
  }

  private sleep(ms: number, signal: AbortSignal): Promise<void> {
    if (ms <= 0 || signal.aborted) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      };
      const onAbort = () => {
        clearTimeout(timer);
        done();
      };
      const timer = setTimeout(done, ms);
      signal.addEventListener('abort', onAbort, { once: true });
    });
  }

  private cleanupRun(): void {
    this.playingState = false;
    this.abort = null;
    this.unlistenInterrupt?.();
    this.unlistenInterrupt = null;
    if (this.highlighted) {
      this.highlighted.removeAttribute('data-walkloom-demo-hover');
      this.highlighted = null;
    }
    this.root?.classList.remove('walkloom-cursor--visible');
    this.pulseEl?.classList.remove('walkloom-cursor__pulse--active');
    this.pillEl?.remove();
    this.pillEl = null;
  }
}
