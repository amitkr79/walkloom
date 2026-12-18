import type {
  Placement,
  MediaConfig,
  ComputedPosition,
  PositionConfig,
  StepFocusTarget,
  VirtualElement,
} from '@walkloom/core';
import { computeStepPosition, createAutoUpdater } from '@walkloom/core';
import {
  addClass,
  removeClass,
  el,
  button,
  closeButton,
  focusStepSurface,
  setContent,
  removeAfterTransition,
  staggerTargets,
  type ContentOptions,
} from '../dom';
import { startEnterMotion, startExitMotion, type ResolvedMotion } from '../motion/runtime';
import type { ShapeDecoration } from '../shapes/decoration';
import type { TooltipShapeConfig } from '../shapes/types';
import { renderMedia } from './media';
import { ProgressIndicator, type ProgressStyle, type StepOfFormatter } from './progress';

export interface TooltipOptions extends ContentOptions {
  title?: string;
  content?: string | Node;
  placement: Placement;
  /** Offset, flip/shift and boundary overrides (from the step's `position`). */
  position?: PositionConfig;
  stepIndex: number;
  totalSteps: number;
  canGoBack: boolean;
  canSkip: boolean;
  showProgress: boolean;
  progressStyle?: ProgressStyle;
  nextLabel: string;
  prevLabel: string;
  skipLabel: string;
  finishLabel: string;
  closeLabel?: string;
  stepOfLabel?: StepOfFormatter;
  media?: MediaConfig;
  isFirst: boolean;
  isLast: boolean;
  isRtl?: boolean;
  /** Compact variant: smaller padding, no footer progress (inline hints). */
  compact?: boolean;
  /** Move focus into the tooltip when shown (default true). */
  autoFocus?: boolean;
  /** Per-step focus target (`'popover'` default, `'target'`, or `'none'`). */
  focusTarget?: StepFocusTarget;
  /** Real target element (used when `focusTarget === 'target'`). */
  targetElement?: HTMLElement | null;
  /** Optional Ghost Cursor "Show me" trigger label + callback. */
  demoLabel?: string;
  demoStatus?: string;
  onDemo?: () => void;
  /** Tap left/right outer card edges to go prev/next (thumb-friendly retail/mobile). */
  tapNavigation?: boolean;
  /**
   * Instruction for an action step ("Click Export to continue"). Shown above
   * the controls and announced politely, so a screen-reader user is told what
   * the step is waiting for rather than left with a dead Next button.
   */
  instruction?: string;
  /** Disables Next while the step's action has not been performed. */
  actionPending?: boolean;
  /** Disables navigation while an async `onBeforeStepChange` transition is pending. */
  loading?: boolean;
  /** Extra CSS class(es) added to the tooltip root element. */
  popoverClass?: string;
  /** Restrict which buttons render (`['next', 'prev', 'close', 'skip']`). */
  showButtons?: Array<'next' | 'prev' | 'close' | 'skip'>;
  /**
   * Bottom-sheet layout for narrow viewports: the card docks to the bottom
   * edge at full width instead of floating beside the target, which is what
   * stops it being wider than the screen or pointing somewhere off it. The
   * spotlight still marks the target.
   */
  sheet?: boolean;
  /** SVG shape decoration config (resolved from pack + step). */
  shapeConfig?: TooltipShapeConfig | null;
  /** Pre-created decoration (synchronous fast path when shapes module is already loaded). */
  shapeDecoration?: ShapeDecoration | null;
  onNext: () => void;
  onPrev: () => void;
  onSkip: () => void;
  onClose: () => void;
  motion?: ResolvedMotion;
  nonce?: string;
}

const STATIC_SIDE: Record<string, string> = {
  top: 'bottom',
  bottom: 'top',
  left: 'right',
  right: 'left',
};
const ARROW_OFFSET = '-5px';

export class TooltipRenderer {
  private container: HTMLElement;
  private tooltip: HTMLElement | null = null;
  private arrowEl: HTMLElement | null = null;
  private decoration: ShapeDecoration | null = null;
  private lastPlacement: Placement = 'bottom';
  private autoUpdateCleanup: (() => void) | null = null;
  private currentOptions: TooltipOptions | null = null;
  private exiting: HTMLElement | null = null;
  private exitingDeco: ShapeDecoration | null = null;
  private enterFrame: number | null = null;
  private nudgeTimer: ReturnType<typeof setTimeout> | null = null;
  private focusCleanup: (() => void) | undefined;

  constructor(container: HTMLElement) {
    this.container = container;
  }

  setContainer(container: HTMLElement): void {
    this.container = container;
  }

  show(reference: HTMLElement | VirtualElement, options: TooltipOptions): HTMLElement {
    this.hide();
    this.currentOptions = options;

    const tooltip = this.build(options);
    if (options.sheet) addClass(tooltip, 'walkloom-tooltip--sheet');
    this.lastPlacement = options.placement;
    if (options.shapeDecoration || options.shapeConfig) {
      addClass(tooltip, 'walkloom-tooltip--shaped');
    }
    this.tooltip = tooltip;
    this.container.appendChild(tooltip);
    if (options.shapeDecoration) {
      this.decoration = options.shapeDecoration;
      this.decoration.attach(tooltip, this.lastPlacement, options.nonce);
    } else if (options.shapeConfig) {
      const cfg = options.shapeConfig;
      void import('../shapes/decoration').then(({ ShapeDecoration: Deco }) => {
        if (this.tooltip !== tooltip) return;
        const deco = new Deco(cfg);
        this.decoration = deco;
        deco.attach(tooltip, this.lastPlacement, options.nonce);
      });
    }

    addClass(tooltip, 'walkloom-tooltip--entering');
    this.enterFrame = requestAnimationFrame(() => {
      this.enterFrame = null;
      removeClass(tooltip, 'walkloom-tooltip--entering');
      addClass(tooltip, 'walkloom-tooltip--visible');
      if (options.motion) {
        startEnterMotion(tooltip, options.motion, {
          staggerTargets: staggerTargets(
            tooltip,
            'walkloom-tooltip__close',
            'walkloom-tooltip__arrow',
          ),
          nonce: options.nonce,
        });
      }
    });

    // A sheet is laid out by CSS against the viewport, so Floating UI has
    // nothing to compute and must not fight the stylesheet.
    if (!options.sheet) this.position(reference, options.placement, options.position);

    const focusMode = options.focusTarget ?? (options.autoFocus === false ? 'none' : 'popover');
    this.focusCleanup = focusStepSurface(focusMode, tooltip, options.targetElement);
    return tooltip;
  }

  /** Re-renders in place, keeping the element (and its position) stable. */
  update(partial: Partial<TooltipOptions>): void {
    if (!this.tooltip || !this.currentOptions) return;
    const opts = { ...this.currentOptions, ...partial };
    this.currentOptions = opts;

    const svg = this.decoration?.getElement();
    const fresh = this.build(opts);
    this.tooltip.replaceChildren(...Array.from(fresh.childNodes));
    if (svg) this.tooltip.prepend(svg);
    this.arrowEl = this.tooltip.querySelector('.walkloom-tooltip__arrow');
    this.tooltip.setAttribute('aria-label', fresh.getAttribute('aria-label') ?? '');
  }

  /** Follows a re-rendered target without rebuilding, so focus and content stay put. */
  retarget(reference: HTMLElement | VirtualElement): void {
    const o = this.currentOptions;
    if (!this.tooltip || !o || o.sheet) return;
    this.autoUpdateCleanup?.();
    this.decoration?.setPlacement(this.lastPlacement);
    this.position(reference, o.placement, o.position);
  }

  hide(immediate = false): void {
    this.focusCleanup?.();
    this.focusCleanup = undefined;

    if (this.enterFrame !== null) {
      cancelAnimationFrame(this.enterFrame);
      this.enterFrame = null;
    }
    this.autoUpdateCleanup?.();
    this.autoUpdateCleanup = null;

    const decoration = this.decoration;
    this.decoration = null;
    decoration?.stopObserving();

    if (immediate) {
      this.exitingDeco?.detach();
      this.exiting?.remove();
      this.exitingDeco = null;
      this.exiting = null;
    }

    const tooltip = this.tooltip;
    if (!tooltip) {
      decoration?.detach();
      return;
    }
    const motion = this.currentOptions?.motion;
    const nonce = this.currentOptions?.nonce;
    this.tooltip = null;
    this.arrowEl = null;
    this.currentOptions = null;

    if (immediate) {
      decoration?.detach();
      tooltip.remove();
      return;
    }

    removeClass(tooltip, 'walkloom-tooltip--visible', 'walkloom-tooltip--entering');
    this.exiting = tooltip;
    this.exitingDeco = decoration;
    if (
      startExitMotion(
        tooltip,
        motion,
        () => {
          decoration?.detach();
          tooltip.remove();
          if (this.exiting === tooltip) {
            this.exiting = null;
            this.exitingDeco = null;
          }
        },
        nonce,
      )
    ) {
      return;
    }

    addClass(tooltip, 'walkloom-tooltip--exiting');
    // While it fades out, the old tooltip must not be focusable, clickable or
    // announced: a stale "Next" button would navigate twice.
    removeAfterTransition(tooltip, 250);
  }

  destroy(): void {
    if (this.nudgeTimer !== null) {
      clearTimeout(this.nudgeTimer);
      this.nudgeTimer = null;
    }
    this.hide(true);
  }

  /**
   * Draws attention to the tooltip when the user does the wrong thing. The
   * CSS picks shake or a plain flash depending on `prefers-reduced-motion`.
   */
  nudge(): void {
    const tooltip = this.tooltip;
    if (!tooltip) return;
    if (this.nudgeTimer !== null) clearTimeout(this.nudgeTimer);
    // Re-trigger even if a nudge is already running.
    delete tooltip.dataset.nudge;
    void tooltip.offsetWidth;
    tooltip.dataset.nudge = 'true';
    this.nudgeTimer = setTimeout(() => {
      this.nudgeTimer = null;
      delete tooltip.dataset.nudge;
    }, 600);
  }

  getElement(): HTMLElement | null {
    return this.tooltip;
  }

  // ─── DOM ───────────────────────────────────────────────

  private build(o: TooltipOptions): HTMLElement {
    const titleId = `walkloom-tt-${o.stepIndex}-title`;
    const root = el(
      'div',
      o.compact ? 'walkloom-tooltip walkloom-tooltip--compact' : 'walkloom-tooltip',
      {
        role: 'dialog',
        'aria-modal': 'false',
        'aria-roledescription': 'tour step',
        'aria-label': o.title ?? `Step ${o.stepIndex + 1} of ${o.totalSteps}`,
      },
    );
    if (o.title) root.setAttribute('aria-labelledby', titleId);
    if (o.popoverClass) addClass(root, ...o.popoverClass.split(/\s+/).filter(Boolean));
    if (o.isRtl) root.setAttribute('dir', 'rtl');
    if (o.isLast) root.setAttribute('data-last-step', 'true');
    if (o.tapNavigation) {
      root.setAttribute('data-tap-nav', 'true');
      root.addEventListener('click', (e) => {
        const target = e.target as Element | null;
        if (target?.closest('button, a, input, select, textarea, [role="button"]')) return;
        const rect = root.getBoundingClientRect();
        if (rect.width <= 0) return;
        const relX = (e.clientX - rect.left) / rect.width;
        const prevEdge = o.isRtl ? relX > 0.74 : relX < 0.26;
        const nextEdge = o.isRtl ? relX < 0.26 : relX > 0.74;
        if (prevEdge && o.canGoBack && !o.isFirst) o.onPrev();
        else if (nextEdge) o.onNext();
      });
    }

    const allow = (btn: 'next' | 'prev' | 'close' | 'skip') =>
      !o.showButtons || o.showButtons.includes(btn);

    if (allow('close')) {
      root.appendChild(closeButton('walkloom-tooltip__close', o.closeLabel ?? 'Close', o.onClose));
    }

    if (o.title) {
      const header = el('div', 'walkloom-tooltip__header');
      const title = el('div', 'walkloom-tooltip__title', { id: titleId });
      title.textContent = o.title;
      header.appendChild(title);
      root.appendChild(header);
    }

    const content = el('div', 'walkloom-tooltip__content');
    if (o.media) content.appendChild(renderMedia(o.media, 'walkloom-tooltip__media'));
    if (o.content !== undefined) {
      const body = el('div', 'walkloom-tooltip__body');
      setContent(body, o.content, o);
      content.appendChild(body);
    }
    root.appendChild(content);

    if (o.showProgress && o.totalSteps > 1 && !o.compact) {
      const progress = new ProgressIndicator({
        style: o.progressStyle ?? 'dots',
        className: 'walkloom-tooltip__progress',
        dotClassName: 'walkloom-tooltip__dot',
        label: o.stepOfLabel,
      });
      progress.update(o.stepIndex, o.totalSteps);
      root.appendChild(progress.element);
    }

    if (o.instruction || o.demoStatus) {
      const instruction = el('div', 'walkloom-tooltip__instruction', {
        role: 'status',
        'aria-live': 'polite',
      });
      const dot = el('span', 'walkloom-tooltip__instruction-dot', { 'aria-hidden': 'true' });
      const text = el('span');
      text.textContent =
        o.demoStatus && o.instruction
          ? `${o.demoStatus} — ${o.instruction}`
          : (o.demoStatus ?? o.instruction ?? '');
      instruction.append(dot, text);
      root.appendChild(instruction);
    }

    const footer = this.buildFooter(o);
    if (footer) root.appendChild(footer);

    if (!o.sheet) {
      const arrow = el('div', 'walkloom-tooltip__arrow', { 'aria-hidden': 'true' });
      this.arrowEl = arrow;
      root.appendChild(arrow);
    } else {
      this.arrowEl = null;
      // A grab handle reads as "this is a sheet" and marks the safe drag area.
      root.prepend(el('div', 'walkloom-tooltip__handle', { 'aria-hidden': 'true' }));
    }
    return root;
  }

  private buildFooter(o: TooltipOptions): HTMLElement | null {
    const allow = (btn: 'next' | 'prev' | 'close' | 'skip') =>
      !o.showButtons || o.showButtons.includes(btn);
    const footer = el('div', 'walkloom-tooltip__footer');
    if (o.canSkip && !o.isLast && allow('skip')) {
      footer.appendChild(button('walkloom-btn walkloom-btn--ghost', o.skipLabel, o.onSkip));
    }
    if (o.demoLabel && o.onDemo) {
      footer.appendChild(
        button('walkloom-btn walkloom-btn--ghost walkloom-btn--demo', o.demoLabel, o.onDemo),
      );
    }
    const nav = el('div', 'walkloom-tooltip__nav');
    if (o.canGoBack && !o.isFirst && allow('prev')) {
      const prevBtn = button('walkloom-btn walkloom-btn--secondary', o.prevLabel, o.onPrev);
      if (o.loading) prevBtn.disabled = true;
      nav.appendChild(prevBtn);
    }
    // On the last step "next" completes the tour — it must not route through skip.
    if (allow('next')) {
      const next = button(
        o.loading
          ? 'walkloom-btn walkloom-btn--primary walkloom-btn--loading'
          : 'walkloom-btn walkloom-btn--primary',
        o.isLast ? o.finishLabel : o.nextLabel,
        o.onNext,
      );
      if (o.actionPending || o.loading) {
        // Disabled rather than hidden: the control's presence tells the user the
        // step will continue, and `aria-disabled` keeps it announced and
        // focusable so they can discover why.
        next.setAttribute('aria-disabled', 'true');
        if (o.loading) next.setAttribute('aria-busy', 'true');
        next.disabled = true;
      }
      nav.appendChild(next);
    }
    if (nav.childElementCount > 0) footer.appendChild(nav);
    return footer.childElementCount > 0 ? footer : null;
  }

  // ─── Positioning ───────────────────────────────────────

  private position(
    reference: HTMLElement | VirtualElement,
    placement: Placement,
    overrides?: PositionConfig,
  ): void {
    const tooltip = this.tooltip;
    if (!tooltip) return;
    const config: PositionConfig = { arrow: true, offset: 12, ...overrides, placement };

    const apply = (pos: ComputedPosition) => {
      if (this.tooltip !== tooltip) return; // superseded
      this.lastPlacement = pos.placement;
      this.decoration?.setPlacement(pos.placement);
      tooltip.style.position = pos.strategy;
      // Target scrolled out of its panel: hide rather than point at nothing.
      tooltip.style.visibility = pos.referenceHidden ? 'hidden' : '';
      tooltip.style.transform = '';
      tooltip.style.left = `${pos.x}px`;
      tooltip.style.top = `${pos.y}px`;

      const arrow = this.arrowEl;
      if (!arrow || !pos.arrow) return;
      const side = STATIC_SIDE[pos.placement.split('-')[0] ?? 'bottom'] ?? 'top';
      arrow.style.left = pos.arrow.x != null ? `${pos.arrow.x}px` : '';
      arrow.style.top = pos.arrow.y != null ? `${pos.arrow.y}px` : '';
      arrow.style.right = '';
      arrow.style.bottom = '';
      arrow.style.setProperty(side, ARROW_OFFSET);
      arrow.dataset.side = side;
    };

    void computeStepPosition(reference, tooltip, config, this.arrowEl ?? undefined).then(apply);
    this.autoUpdateCleanup = createAutoUpdater(
      reference,
      tooltip,
      apply,
      config,
      this.arrowEl ?? undefined,
    );
  }
}
