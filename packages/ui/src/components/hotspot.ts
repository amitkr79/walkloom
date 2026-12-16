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
  /** Runs on activation (click / Enter), e.g. `() => tour.start()`. */
  onClick?: () => void;
  /** Remove the hotspot after the first activation (default true). */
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
  card: HTMLElement;
  cleanupPosition: (() => void) | null;
  openTimer: ReturnType<typeof setTimeout> | null;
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

    const cardId = `walkloom-hotspot-${config.id}`;
    const card = el('div', 'walkloom-hotspot__card', { id: cardId, role: 'tooltip' });
    if (config.title) {
      const title = el('div', 'walkloom-hotspot__card-title');
      title.textContent = config.title;
      card.appendChild(title);
    }
    if (config.content !== undefined) {
      const body = el('div', 'walkloom-hotspot__card-body');
      setContent(body, config.content, config);
      card.appendChild(body);
    }

    const beacon = new BeaconRenderer(this.container);
    const entry: ActiveHotspot = { config, beacon, card, cleanupPosition: null, openTimer: null };
    const node = beacon.show(target, {
      ...config.beacon,
      label: config.title ?? 'Show tip',
      onClick: () => this.activate(config.id),
    });
    node.setAttribute('aria-describedby', cardId);

    const open = () => this.open(entry, node);
    const close = () => this.close(entry);
    node.addEventListener('mouseenter', () => {
      entry.openTimer = setTimeout(open, this.options.hoverDelay ?? 120);
    });
    node.addEventListener('mouseleave', close);
    node.addEventListener('focus', open);
    node.addEventListener('blur', close);
    node.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') close();
    });

    this.container.appendChild(card);
    this.active.set(config.id, entry);
    return true;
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
  }

  private activate(id: string): void {
    const entry = this.active.get(id);
    if (!entry) return;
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
  }

  private close(entry: ActiveHotspot): void {
    if (entry.openTimer) {
      clearTimeout(entry.openTimer);
      entry.openTimer = null;
    }
    entry.cleanupPosition?.();
    entry.cleanupPosition = null;
    entry.card.classList.remove('walkloom-hotspot__card--visible');
  }
}
