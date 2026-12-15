import type { MediaConfig, StepFocusTarget } from '@walkloom/core';
import {
  addClass,
  toggleClass,
  el,
  button,
  closeButton,
  focusStepSurface,
  setContent,
  trapTab,
  removeAfterTransition,
  staggerTargets,
  type ContentOptions,
} from '../dom';
import {
  getSpecTiming,
  startEnterMotion,
  startExitMotion,
  type ResolvedMotion,
} from '../motion/runtime';
import { renderMedia } from './media';

export type SlideoutSide = 'right' | 'left' | 'bottom';

export interface SlideoutOptions extends ContentOptions {
  title?: string;
  content?: string;
  customContent?: HTMLElement;
  media?: MediaConfig;
  side?: SlideoutSide;
  /** CSS width for left/right panels (default 380px). */
  width?: string;
  /** Persistent panels have no close button and ignore Escape. */
  persistent?: boolean;
  collapsible?: boolean;
  startCollapsed?: boolean;
  /** Trap focus while open (default false: the page stays usable). */
  trapFocus?: boolean;
  actionLabel?: string;
  onAction?: () => void;
  secondaryActionLabel?: string;
  onSecondaryAction?: () => void;
  onClose?: () => void;
  closeLabel?: string;
  isRtl?: boolean;
  focusTarget?: StepFocusTarget;
  targetElement?: HTMLElement | null;
  motion?: ResolvedMotion;
  nonce?: string;
}

/** Edge-anchored panel for longer guides; scrolls internally and can collapse. */
let slideoutCounter = 0;

export class SlideoutRenderer {
  private container: HTMLElement;
  private root: HTMLElement | null = null;
  private options: SlideoutOptions = {};
  private collapsed = false;
  private enterFrame: number | null = null;
  private focusCleanup: (() => void) | undefined;

  constructor(container: HTMLElement) {
    this.container = container;
  }

  setContainer(container: HTMLElement): void {
    this.container = container;
  }

  show(options: SlideoutOptions): HTMLElement {
    this.hide();
    this.options = options;
    this.collapsed = options.startCollapsed ?? false;

    const side = options.side ?? 'right';
    // Unique per instance: a hardcoded id makes `aria-labelledby` resolve to
    // whichever slideout rendered first, so a second panel (or one still
    // exiting) would be announced with the wrong title.
    const titleId = `walkloom-slideout-title-${++slideoutCounter}`;
    const root = el('aside', `walkloom-slideout walkloom-slideout--${side}`, {
      role: 'complementary',
      'aria-labelledby': titleId,
    });
    if (options.width) root.style.setProperty('--wl-slideout-width', options.width);
    if (options.isRtl) root.setAttribute('dir', 'rtl');
    toggleClass(root, 'walkloom-slideout--collapsed', this.collapsed);

    const header = el('div', 'walkloom-slideout__header');
    const title = el('h2', 'walkloom-slideout__title', { id: titleId });
    title.textContent = options.title ?? '';
    header.appendChild(title);

    if (options.collapsible) {
      const toggle = el('button', 'walkloom-slideout__toggle', {
        type: 'button',
        'aria-expanded': String(!this.collapsed),
        'aria-label': 'Toggle panel',
      });
      toggle.textContent = this.collapsed ? '+' : '−';
      toggle.addEventListener('click', () => this.setCollapsed(!this.collapsed));
      header.appendChild(toggle);
    }
    if (!options.persistent) {
      header.appendChild(
        closeButton('walkloom-slideout__close', options.closeLabel ?? 'Close', () => this.close()),
      );
    }
    root.appendChild(header);

    const body = el('div', 'walkloom-slideout__body');
    if (options.media) body.appendChild(renderMedia(options.media, 'walkloom-modal__media'));
    const text = el('div');
    setContent(text, options.customContent ?? options.content, options);
    body.appendChild(text);
    root.appendChild(body);

    if (options.onAction || options.onSecondaryAction) {
      const footer = el('div', 'walkloom-slideout__footer');
      if (options.onSecondaryAction) {
        footer.appendChild(
          button(
            'walkloom-btn walkloom-btn--secondary',
            options.secondaryActionLabel ?? 'Back',
            options.onSecondaryAction,
          ),
        );
      }
      if (options.onAction) {
        footer.appendChild(
          button(
            'walkloom-btn walkloom-btn--primary',
            options.actionLabel ?? 'Next',
            options.onAction,
          ),
        );
      }
      root.appendChild(footer);
    }

    root.addEventListener('keydown', this.onKeydown);
    this.root = root;
    this.container.appendChild(root);

    const slideMotion = this.slideMotion(side, options.motion);
    this.enterFrame = requestAnimationFrame(() => {
      this.enterFrame = null;
      if (this.root !== root) return;
      addClass(root, 'walkloom-slideout--visible');
      if (slideMotion) {
        startEnterMotion(root, slideMotion, {
          staggerTargets: staggerTargets(root),
          nonce: options.nonce,
        });
      }
    });
    this.focusCleanup = focusStepSurface(
      options.focusTarget ?? 'popover',
      root,
      options.targetElement,
    );
    return root;
  }

  setCollapsed(collapsed: boolean): void {
    this.collapsed = collapsed;
    const root = this.root;
    if (!root) return;
    toggleClass(root, 'walkloom-slideout--collapsed', collapsed);
    const toggle = root.querySelector('.walkloom-slideout__toggle');
    if (toggle) {
      toggle.setAttribute('aria-expanded', String(!collapsed));
      toggle.textContent = collapsed ? '+' : '−';
    }
  }

  hide(): void {
    this.focusCleanup?.();
    this.focusCleanup = undefined;
    if (this.enterFrame !== null) {
      cancelAnimationFrame(this.enterFrame);
      this.enterFrame = null;
    }
    const root = this.root;
    if (!root) return;
    const slideMotion = this.slideMotion(this.options.side ?? 'right', this.options.motion);
    const nonce = this.options.nonce;
    this.root = null;
    root.removeEventListener('keydown', this.onKeydown);
    root.classList.remove('walkloom-slideout--visible');
    if (!startExitMotion(root, slideMotion, () => root.remove(), nonce)) {
      removeAfterTransition(root, 500);
    }
  }

  destroy(): void {
    if (this.enterFrame !== null) {
      cancelAnimationFrame(this.enterFrame);
      this.enterFrame = null;
    }
    this.root?.remove();
    this.root = null;
  }

  private slideMotion(side: SlideoutSide, motion?: ResolvedMotion): ResolvedMotion | undefined {
    if (!motion) return undefined;
    const offscreen =
      side === 'left'
        ? 'translateX(-100%)'
        : side === 'bottom'
          ? 'translateY(100%)'
          : 'translateX(100%)';
    return {
      ...motion,
      enter: motion.enter
        ? {
            keyframes: [{ transform: offscreen }, { transform: 'none' }],
            ...getSpecTiming(motion.enter),
            fill: 'both',
          }
        : undefined,
      exit: motion.exit
        ? {
            keyframes: [{ transform: 'none' }, { transform: offscreen }],
            ...getSpecTiming(motion.exit),
            fill: 'forwards',
          }
        : undefined,
    };
  }

  getElement(): HTMLElement | null {
    return this.root;
  }

  private onKeydown = (e: KeyboardEvent): void => {
    if (e.key === 'Escape' && !this.options.persistent) {
      e.stopPropagation();
      this.close();
      return;
    }
    if (this.options.trapFocus && this.root) trapTab(e, this.root);
  };

  private close(): void {
    this.options.onClose?.();
    this.hide();
  }
}
