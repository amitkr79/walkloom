import { addClass, el, trackAnchor } from '../dom';

export type BeaconCorner = 'top-right' | 'top-left' | 'bottom-right' | 'bottom-left' | 'center';

export interface BeaconOptions {
  /** Any CSS color. Defaults to the theme primary color. */
  color?: string;
  /** Dot diameter in px (default 16). */
  size?: number;
  /** Max scale of the pulse ring (default 2.5). */
  pulseScale?: number;
  /** Pulse cycle duration in ms (default 1500). */
  speed?: number;
  /** `badge` renders a static notification dot without the pulse. */
  variant?: 'pulse' | 'badge';
  corner?: BeaconCorner;
  /** Accessible name, e.g. "Learn about exports". */
  label?: string;
  onClick?: () => void;
}

/**
 * A pulsing attention dot pinned to a target. Rendered as a real `<button>`
 * so it is focusable and keyboard-activatable, with a 44px hit area.
 */
export class BeaconRenderer {
  private container: HTMLElement;
  private node: HTMLButtonElement | null = null;
  private options: BeaconOptions = {};
  private stopTracking: (() => void) | null = null;

  constructor(container: HTMLElement) {
    this.container = container;
  }

  setContainer(container: HTMLElement): void {
    this.container = container;
  }

  show(target: HTMLElement, options: BeaconOptions = {}): HTMLButtonElement {
    this.hide();
    this.options = options;

    const node = el('button', 'walkloom-beacon', {
      type: 'button',
      'aria-label': options.label ?? 'Show tip',
    });
    if (options.variant === 'badge') addClass(node, 'walkloom-beacon--badge');
    const style = node.style;
    style.position = 'fixed';
    style.top = '0';
    style.left = '0';
    if (options.size) style.setProperty('--wl-beacon-size', `${options.size}px`);
    if (options.color) style.setProperty('--wl-beacon-color', options.color);
    if (options.pulseScale) style.setProperty('--wl-beacon-scale', String(options.pulseScale));
    if (options.speed) style.setProperty('--wl-beacon-speed', `${options.speed}ms`);

    node.append(
      el('span', 'walkloom-beacon__pulse', { 'aria-hidden': 'true' }),
      el('span', 'walkloom-beacon__dot', { 'aria-hidden': 'true' }),
    );
    node.addEventListener('click', (e) => {
      e.stopPropagation();
      this.options.onClick?.();
    });

    this.node = node;
    this.container.appendChild(node);
    this.place(target.getBoundingClientRect(), true);
    this.stopTracking = trackAnchor(target, (rect, visible) => this.place(rect, visible));
    return node;
  }

  hide(): void {
    this.stopTracking?.();
    this.stopTracking = null;
    this.node?.remove();
    this.node = null;
  }

  destroy(): void {
    this.hide();
  }

  getElement(): HTMLButtonElement | null {
    return this.node;
  }

  /** Writes only: the rect is measured by the shared anchor tracker. */
  private place(r: DOMRect, visible: boolean): void {
    const node = this.node;
    if (!node) return;
    // Its anchor is scrolled away or clipped by a scroll container: don't
    // float the beacon over unrelated content.
    node.style.visibility = visible ? '' : 'hidden';
    const half = (this.options.size ?? 16) / 2;
    const corner = this.options.corner ?? 'top-right';
    const x =
      corner === 'center' ? r.left + r.width / 2 : corner.endsWith('right') ? r.right : r.left;
    const y =
      corner === 'center' ? r.top + r.height / 2 : corner.startsWith('top') ? r.top : r.bottom;
    // transform avoids layout; the node is position: fixed in viewport space.
    node.style.transform = `translate3d(${Math.round(x - half)}px, ${Math.round(y - half)}px, 0)`;
  }
}
