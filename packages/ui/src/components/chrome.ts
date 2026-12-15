import { addClass, el, removeAfterTransition, removeClass } from '../dom';

const DEFAULT_BAR_VH = 6;

/**
 * Letterbox bars docked to the top and bottom of the viewport while a tour is
 * showing — the cinematic pack's framing device.
 *
 * The bars are `aria-hidden` and never take pointer events, so they are purely
 * decorative: nothing about the tour's keyboard or screen-reader behaviour
 * changes when they are on.
 */
export class LetterboxChrome {
  private container: HTMLElement;
  private root: HTMLElement | null = null;
  private enterFrame: number | null = null;

  constructor(container: HTMLElement) {
    this.container = container;
  }

  setContainer(container: HTMLElement): void {
    this.container = container;
    if (this.root?.isConnected) container.appendChild(this.root);
  }

  /** Slides the bars in. Idempotent: calling it again only updates the size. */
  show(size: boolean | number = true): void {
    const vh = typeof size === 'number' ? size : DEFAULT_BAR_VH;
    if (this.root) {
      this.root.style.setProperty('--wl-letterbox-size', `${vh}vh`);
      return;
    }

    const root = el('div', 'walkloom-letterbox', { 'aria-hidden': 'true' });
    root.style.setProperty('--wl-letterbox-size', `${vh}vh`);
    root.append(
      el('div', 'walkloom-letterbox__bar walkloom-letterbox__bar--top'),
      el('div', 'walkloom-letterbox__bar walkloom-letterbox__bar--bottom'),
    );
    this.root = root;
    this.container.appendChild(root);

    this.enterFrame = requestAnimationFrame(() => {
      this.enterFrame = null;
      if (this.root !== root) return;
      addClass(root, 'walkloom-letterbox--visible');
    });
  }

  hide(): void {
    if (this.enterFrame !== null) {
      cancelAnimationFrame(this.enterFrame);
      this.enterFrame = null;
    }
    const root = this.root;
    if (!root) return;
    this.root = null;
    removeClass(root, 'walkloom-letterbox--visible');
    // The transition runs on the bars, not this root, so `transitionend` never
    // targets it and only the fallback fires. It must outlast the slowest pack
    // slide-out (cinematic is 700ms) or the bars would vanish mid-exit.
    removeAfterTransition(root, 900);
  }

  destroy(): void {
    if (this.enterFrame !== null) {
      cancelAnimationFrame(this.enterFrame);
      this.enterFrame = null;
    }
    this.root?.remove();
    this.root = null;
  }

  getElement(): HTMLElement | null {
    return this.root;
  }
}
