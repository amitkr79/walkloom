import {
  computeStepPosition,
  createAutoUpdater,
  resolveTarget,
  type TargetConfig,
  type Placement,
  type ComputedPosition,
  registerStorageKey,
} from '@walkloom/core';
import { addClass, el, setContent, type ContentOptions } from '../dom';
import { BeaconRenderer, type BeaconOptions } from './beacon';

export interface HotspotConfig extends ContentOptions {
  id: string;
  target: string | TargetConfig;
  title?: string;
  content?: string;
  placement?: Placement;
  beacon?: Omit<BeaconOptions, 'onClick' | 'label'>;
  /** How the hint card opens: `'hover'` (default), `'click'`, or `'both'`. */
  trigger?: 'hover' | 'click' | 'both';
  /** Optional action button label rendered inside the opened hint card. */
  ctaLabel?: string;
  /** Callback run when clicking the hint card's `ctaLabel` button. */
  onCta?: () => void;
  /** Show a dismiss/close button inside the hint card (`false` hides it). */
  showDismiss?: boolean;
  /** Label for the dismiss control inside the hint card (default `'Dismiss'`). */
  dismissLabel?: string;
  /** Called when the user dismisses the hint via its in-card dismiss control. */
  onDismiss?: () => void;
  /** Runs on beacon activation (click / Enter), e.g. `() => tour.start()`. */
  onClick?: () => void;
  /** Remove the hotspot after the first activation (default `true` for `'hover'`, `false` for `'click'`/`'both'`). */
  dismissOnClick?: boolean;
}

export interface HotspotManagerOptions {
  container?: HTMLElement;
  /** Persist dismissals across reloads under this localStorage key. */
  persistKey?: string;
  /** Hover delay before the card opens, in ms (default 120). */
  hoverDelay?: number;
}

interface ActiveHotspot {
  config: HotspotConfig;
  beacon: BeaconRenderer;
  beaconNode: HTMLButtonElement;
  card: HTMLElement;
  cleanupPosition: (() => void) | null;
  openTimer: ReturnType<typeof setTimeout> | null;
  pinned: boolean;
}

function readDismissed(key: string | undefined): Set<string> {
  if (!key) return new Set();
  try {
    const raw = localStorage.getItem(key);
    return new Set(raw ? (JSON.parse(raw) as string[]) : []);
  } catch {
    return new Set();
  }
}

/**
 * Manages any number of concurrent hotspots: pulsing beacons that reveal a
 * small card on hover or keyboard focus and can launch a tour on click.
 */
export class HotspotManager {
  private container: HTMLElement;
  private readonly options: HotspotManagerOptions;
  private readonly active = new Map<string, ActiveHotspot>();
  private readonly dismissed: Set<string>;
  private outsideCleanup: (() => void) | null = null;

  constructor(options: HotspotManagerOptions = {}) {
    this.options = options;
    this.container = options.container ?? document.body;
    this.dismissed = readDismissed(options.persistKey);
  }

  setContainer(container: HTMLElement): void {
    this.container = container;
  }

  /** Adds a hotspot. Returns false if its target is missing or it was dismissed. */
  add(config: HotspotConfig): boolean {
    if (this.dismissed.has(config.id)) return false;
    this.remove(config.id);

    const target = resolveTarget(config.target)?.element;
    if (!target) return false;

    const trigger = config.trigger ?? 'hover';
    const interactive = Boolean(config.ctaLabel || config.showDismiss || trigger !== 'hover');
    const cardId = `walkloom-hotspot-${config.id}`;
    const card = el('div', 'walkloom-hotspot__card', {
      id: cardId,
      role: interactive ? 'dialog' : 'tooltip',
      ...(interactive && config.title ? { 'aria-label': config.title } : {}),
    });

    if (config.title || config.showDismiss) {
      const head = el('div', 'walkloom-hotspot__card-head');
      if (config.title) {
        const title = el('div', 'walkloom-hotspot__card-title');
        title.textContent = config.title;
        head.appendChild(title);
      }
      if (config.showDismiss) {
        const dismissBtn = el('button', 'walkloom-hotspot__card-dismiss', {
          type: 'button',
          'aria-label': config.dismissLabel ?? 'Dismiss hint',
        });
        dismissBtn.textContent = '×';
        dismissBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          config.onDismiss?.();
          this.dismiss(config.id);
        });
        head.appendChild(dismissBtn);
      }
      card.appendChild(head);
    }

    if (config.content !== undefined) {
      const body = el('div', 'walkloom-hotspot__card-body');
      setContent(body, config.content, config);
      card.appendChild(body);
    }

    if (config.ctaLabel) {
      const actions = el('div', 'walkloom-hotspot__card-actions');
      const cta = el('button', 'walkloom-btn walkloom-btn--primary walkloom-hotspot__card-cta', {
        type: 'button',
      });
      cta.textContent = config.ctaLabel;
      cta.addEventListener('click', (e) => {
        e.stopPropagation();
        (config.onCta ?? config.onClick)?.();
        if (config.dismissOnClick === true) this.dismiss(config.id);
        else this.close(entry);
      });
      actions.appendChild(cta);
      card.appendChild(actions);
    }

    const beacon = new BeaconRenderer(this.container);
    const entry: ActiveHotspot = {
      config,
      beacon,
      beaconNode: null as unknown as HTMLButtonElement,
      card,
      cleanupPosition: null,
      openTimer: null,
      pinned: false,
    };
    const node = beacon.show(target, {
      ...config.beacon,
      label: config.title ?? 'Show tip',
      onClick: () => this.activate(config.id),
    });
    entry.beaconNode = node;
    node.setAttribute('aria-describedby', cardId);
    if (interactive) {
      node.setAttribute('aria-controls', cardId);
      node.setAttribute('aria-expanded', 'false');
    }

    const openHover = () => this.open(entry, node);
    const closeHover = () => {
      if (!entry.pinned) this.close(entry);
    };
    if (trigger === 'hover' || trigger === 'both') {
      node.addEventListener('mouseenter', () => {
        entry.openTimer = setTimeout(openHover, this.options.hoverDelay ?? 120);
      });
      node.addEventListener('mouseleave', closeHover);
      node.addEventListener('focus', openHover);
      node.addEventListener('blur', (e) => {
        if (card.contains(e.relatedTarget as Node | null)) return;
        closeHover();
      });
    }
    const onEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        entry.pinned = false;
        this.close(entry);
        node.focus();
      }
    };
    node.addEventListener('keydown', onEscape);
    card.addEventListener('keydown', onEscape);

    this.container.appendChild(card);
    this.active.set(config.id, entry);
    return true;
  }

  /** Clears persisted hint dismissals so hints can appear again. */
  resetDismissed(): void {
    this.dismissed.clear();
    if (!this.options.persistKey) return;
    try {
      localStorage.removeItem(this.options.persistKey);
    } catch {
      /* storage unavailable */
    }
  }

  remove(id: string): void {
    const entry = this.active.get(id);
    if (!entry) return;
    this.close(entry);
    entry.beacon.destroy();
    entry.card.remove();
    this.active.delete(id);
  }

  /** Removes the hotspot and remembers the dismissal. */
  dismiss(id: string): void {
    this.remove(id);
    this.dismissed.add(id);
    if (!this.options.persistKey) return;
    try {
      registerStorageKey(this.options.persistKey);
      localStorage.setItem(this.options.persistKey, JSON.stringify([...this.dismissed]));
    } catch {
      // Storage unavailable (private mode / quota): dismissal lasts for this session.
    }
  }

  has(id: string): boolean {
    return this.active.has(id);
  }

  clear(): void {
    for (const id of [...this.active.keys()]) this.remove(id);
  }

  destroy(): void {
    this.clear();
    this.outsideCleanup?.();
    this.outsideCleanup = null;
  }

  private activate(id: string): void {
    const entry = this.active.get(id);
    if (!entry) return;
    const trigger = entry.config.trigger ?? 'hover';
    if (trigger === 'click' || trigger === 'both') {
      if (entry.pinned) {
        entry.pinned = false;
        this.close(entry);
      } else {
        entry.pinned = true;
        this.open(entry, entry.beaconNode);
        this.syncOutsideListener();
      }
      entry.config.onClick?.();
      if (entry.config.dismissOnClick === true) this.dismiss(id);
      return;
    }
    entry.config.onClick?.();
    if (entry.config.dismissOnClick !== false) this.dismiss(id);
  }

  private open(entry: ActiveHotspot, anchor: HTMLElement): void {
    if (entry.cleanupPosition) return;
    const config = { placement: entry.config.placement ?? 'top', offset: 10, arrow: false };
    const apply = (pos: ComputedPosition) => {
      entry.card.style.position = pos.strategy;
      entry.card.style.visibility = pos.referenceHidden ? 'hidden' : '';
      entry.card.style.left = `${pos.x}px`;
      entry.card.style.top = `${pos.y}px`;
    };
    void computeStepPosition(anchor, entry.card, config).then(apply);
    entry.cleanupPosition = createAutoUpdater(anchor, entry.card, apply, config);
    addClass(entry.card, 'walkloom-hotspot__card--visible');
    if (entry.beaconNode.hasAttribute('aria-expanded')) {
      entry.beaconNode.setAttribute('aria-expanded', 'true');
    }
  }

  private close(entry: ActiveHotspot): void {
    if (entry.openTimer) {
      clearTimeout(entry.openTimer);
      entry.openTimer = null;
    }
    entry.pinned = false;
    entry.cleanupPosition?.();
    entry.cleanupPosition = null;
    entry.card.classList.remove('walkloom-hotspot__card--visible');
    if (entry.beaconNode.hasAttribute('aria-expanded')) {
      entry.beaconNode.setAttribute('aria-expanded', 'false');
    }
    this.syncOutsideListener();
  }

  private syncOutsideListener(): void {
    let anyPinned = false;
    for (const entry of this.active.values()) {
      if (entry.pinned) {
        anyPinned = true;
        break;
      }
    }
    if (anyPinned && !this.outsideCleanup) {
      const onDown = (e: PointerEvent) => {
        const target = e.target as Node | null;
        for (const entry of this.active.values()) {
          if (entry.pinned && !entry.card.contains(target) && !entry.beaconNode.contains(target)) {
            this.close(entry);
          }
        }
      };
      document.addEventListener('pointerdown', onDown);
      this.outsideCleanup = () => document.removeEventListener('pointerdown', onDown);
    } else if (!anyPinned && this.outsideCleanup) {
      this.outsideCleanup();
      this.outsideCleanup = null;
    }
  }
}
