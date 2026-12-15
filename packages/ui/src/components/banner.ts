import {
  addClass,
  el,
  closeButton,
  setContent,
  removeAfterTransition,
  staggerTargets,
  type ContentOptions,
} from '../dom';
import { startEnterMotion, startExitMotion, type ResolvedMotion } from '../motion/runtime';

export interface BannerOptions extends ContentOptions {
  id: string;
  title?: string;
  content?: string;
  /** Short text or emoji shown before the message. */
  icon?: string;
  position?: 'top' | 'bottom' | 'inline';
  /** Mount point for `inline` banners. */
  container?: HTMLElement;
  ctaLabel?: string;
  onCta?: () => void;
  dismissible?: boolean;
  /** Auto-dismiss after this many ms. Paused while hovered or focused. */
  autoDismiss?: number;
  /** Remember dismissal across reloads (localStorage). */
  persistDismissal?: boolean;
  onDismiss?: () => void;
  /** `assertive` for urgent notices; defaults to `polite`. */
  politeness?: 'polite' | 'assertive';
  closeLabel?: string;
  motion?: ResolvedMotion;
  nonce?: string;
}

const STORAGE_KEY = 'walkloom_dismissed_banners';

interface ActiveBanner {
  node: HTMLElement;
  options: BannerOptions;
  timer: ReturnType<typeof setTimeout> | null;
  remaining: number;
  startedAt: number;
}

/**
 * Announcement bars. Top/bottom banners stack in a shared fixed container;
 * inline banners render into a host element.
 */
export class BannerManager {
  private root: HTMLElement;
  private readonly stacks = new Map<'top' | 'bottom', HTMLElement>();
  private readonly banners = new Map<string, ActiveBanner>();

  constructor(root: HTMLElement = document.body) {
    this.root = root;
  }

  setContainer(root: HTMLElement): void {
    this.root = root;
  }

  /** Shows a banner. Returns false if it was previously dismissed with persistence. */
  show(options: BannerOptions): boolean {
    if (options.persistDismissal && this.isPersistedDismissed(options.id)) return false;
    this.remove(options.id);

    const position = options.position ?? 'top';
    const node = el('div', `walkloom-banner walkloom-banner--${position}`, {
      role: options.politeness === 'assertive' ? 'alert' : 'status',
      'data-banner-id': options.id,
    });

    if (options.icon) {
      const icon = el('span', 'walkloom-banner__icon', { 'aria-hidden': 'true' });
      icon.textContent = options.icon;
      node.appendChild(icon);
    }
    const text = el('div', 'walkloom-banner__text');
    if (options.title) {
      const title = el('strong', 'walkloom-banner__title');
      title.textContent = options.title;
      text.appendChild(title);
    }
    const message = el('span');
    setContent(message, options.content, options);
    text.appendChild(message);
    node.appendChild(text);

    if (options.ctaLabel && options.onCta) {
      const cta = el('button', 'walkloom-banner__cta', { type: 'button' });
      cta.textContent = options.ctaLabel;
      cta.addEventListener('click', () => options.onCta?.());
      node.appendChild(cta);
    }
    if (options.dismissible !== false) {
      node.appendChild(
        closeButton('walkloom-banner__close', options.closeLabel ?? 'Dismiss', () =>
          this.dismiss(options.id),
        ),
      );
    }

    if (position === 'inline') {
      addClass(node, 'walkloom-banner--inline');
      (options.container ?? this.root).appendChild(node);
    } else {
      this.stack(position).appendChild(node);
    }

    if (options.motion) {
      startEnterMotion(node, options.motion, {
        staggerTargets: staggerTargets(node, 'walkloom-banner__close'),
        nonce: options.nonce,
      });
    }

    const entry: ActiveBanner = {
      node,
      options,
      timer: null,
      remaining: options.autoDismiss ?? 0,
      startedAt: 0,
    };
    this.banners.set(options.id, entry);
    if (options.autoDismiss) {
      this.startTimer(entry);
      const pause = () => this.pauseTimer(entry);
      const resume = () => this.startTimer(entry);
      node.addEventListener('mouseenter', pause);
      node.addEventListener('mouseleave', resume);
      node.addEventListener('focusin', pause);
      node.addEventListener('focusout', resume);
    }
    return true;
  }

  /** User-initiated close: fires `onDismiss` and persists if configured. */
  dismiss(id: string): void {
    const entry = this.banners.get(id);
    if (!entry) return;
    this.remove(id);
    if (entry.options.persistDismissal) this.persistDismissed(id);
    entry.options.onDismiss?.();
  }

  /** Removes without counting as a dismissal. */
  remove(id: string): void {
    const entry = this.banners.get(id);
    if (!entry) return;
    if (entry.timer) clearTimeout(entry.timer);
    this.banners.delete(id);
    if (
      startExitMotion(
        entry.node,
        entry.options.motion,
        () => entry.node.remove(),
        entry.options.nonce,
      )
    ) {
      return;
    }
    entry.node.style.opacity = '0';
    removeAfterTransition(entry.node, 250);
  }

  has(id: string): boolean {
    return this.banners.has(id);
  }

  destroy(): void {
    for (const id of [...this.banners.keys()]) this.remove(id);
    for (const stack of this.stacks.values()) stack.remove();
    this.stacks.clear();
  }

  private stack(position: 'top' | 'bottom'): HTMLElement {
    let stack = this.stacks.get(position);
    if (!stack) {
      stack = el('div', `walkloom-banner-stack walkloom-banner-stack--${position}`);
      this.root.appendChild(stack);
      this.stacks.set(position, stack);
    }
    return stack;
  }

  private startTimer(entry: ActiveBanner): void {
    if (entry.timer || entry.remaining <= 0) return;
    entry.startedAt = Date.now();
    entry.timer = setTimeout(() => this.dismiss(entry.options.id), entry.remaining);
  }

  private pauseTimer(entry: ActiveBanner): void {
    if (!entry.timer) return;
    clearTimeout(entry.timer);
    entry.timer = null;
    entry.remaining -= Date.now() - entry.startedAt;
  }

  private isPersistedDismissed(id: string): boolean {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? (JSON.parse(raw) as string[]).includes(id) : false;
    } catch {
      return false;
    }
  }

  private persistDismissed(id: string): void {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const ids = new Set<string>(raw ? (JSON.parse(raw) as string[]) : []);
      ids.add(id);
      localStorage.setItem(STORAGE_KEY, JSON.stringify([...ids]));
    } catch {
      // Storage unavailable: dismissal lasts for this page view only.
    }
  }
}
