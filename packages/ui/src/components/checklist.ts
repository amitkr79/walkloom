import type { WalkLoomEngine } from '@walkloom/core';
import { addClass, el, toggleClass } from '../dom';
import { prefersReducedMotion } from '../motion/compiler';
import { injectBaseStyles, injectChecklistStyles } from '../styles/base';

/** Task lifecycle. `'completed'` and `'skipped'` both count as finished. */
export type ChecklistItemState = 'todo' | 'in-progress' | 'completed' | 'skipped';

/**
 * How a task completes itself without an explicit `completeItem()` call.
 * Every rule listed is watched; the first one to fire completes the task.
 */
export interface ChecklistCompletion {
  /** Complete when an element matching this selector exists in the document. */
  selector?: string;
  /** Complete when this event fires on `window` (e.g. `'acme:project-created'`). */
  event?: string;
  /** Complete when a watched engine completes this tour id (see `watch()`). */
  tourId?: string;
  /** Polled predicate, evaluated on every watcher tick. */
  check?: () => boolean;
}

export interface ChecklistItem {
  id: string;
  title: string;
  description?: string;
  tourId?: string;
  /** Legacy boolean form of `state`; `true` is equivalent to `'completed'`. */
  completed?: boolean;
  state?: ChecklistItemState;
  action?: () => void;
  icon?: string;
  /** Automatic completion rules; requires `watch()` for `tourId`. */
  completeWhen?: ChecklistCompletion;
}

export type ChecklistPosition =
  'bottom-right' | 'bottom-left' | 'top-right' | 'top-left' | 'inline' | 'sidebar';

export interface ChecklistConfig {
  title?: string;
  items: ChecklistItem[];
  /**
   * `'inline'` renders in normal document flow inside the mount container;
   * `'sidebar'` pins a full-height panel to the inline-end edge. The four
   * corners float above the page.
   */
  position?: ChecklistPosition;
  startExpanded?: boolean;
  showProgress?: boolean;
  completionMessage?: string;
  onComplete?: () => void;
  onItemComplete?: (item: ChecklistItem) => void;
  onItemStateChange?: (item: ChecklistItem, state: ChecklistItemState) => void;
  persistKey?: string;
  /** Lets the user drag the widget; the position is persisted with `persistKey`. */
  draggable?: boolean;
  /** Adds a minimize control that hides the widget behind a small pill. */
  minimizable?: boolean;
  /** Confetti burst + badge when every task finishes (default true). */
  celebrate?: boolean;
  /** How often automatic completion rules are re-evaluated, ms (default 1000). */
  pollInterval?: number;
  /** CSP nonce for the injected style elements. */
  nonce?: string;
}

const PERSIST_PREFIX = 'walkloom_checklist_';
const CIRCLE_RADIUS = 18;
const CIRCLE_CIRCUMFERENCE = 113.09733552923255; // 2 * Math.PI * CIRCLE_RADIUS
const CONFETTI_PIECES = 18;
const FINISHED: ChecklistItemState[] = ['completed', 'skipped'];

interface PersistedState {
  states?: Record<string, ChecklistItemState>;
  offset?: { x: number; y: number };
  minimized?: boolean;
  /** Pre-states format: list of completed ids. */
  completed?: string[];
}

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string>,
): SVGElementTagNameMap[K] {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const key in attrs) node.setAttribute(key, attrs[key]!);
  return node;
}

/** Normalizes the legacy `completed` boolean into a state. */
function initialState(item: ChecklistItem): ChecklistItemState {
  if (item.state) return item.state;
  return item.completed ? 'completed' : 'todo';
}

export class ChecklistWidget {
  private config: ChecklistConfig;
  private items: ChecklistItem[];
  private expanded = false;
  private minimized = false;
  private root: HTMLElement | null = null;
  private triggerEl: HTMLElement | null = null;
  private panelEl: HTMLElement | null = null;
  private mountTarget: HTMLElement | null = null;
  private offset: { x: number; y: number } | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  /** Engine subscriptions from `watch()`; survive `updateItems()`. */
  private readonly engineDisposers: Array<() => void> = [];
  /** Per-item `completeWhen` listeners; replaced whenever the items change. */
  private readonly ruleDisposers: Array<() => void> = [];
  private dragCleanup: (() => void) | null = null;
  private celebrated = false;
  /** Restores keyboard focus across the re-render that follows an action. */
  private refocus: string | null = null;

  constructor(config: ChecklistConfig) {
    this.config = {
      title: 'Getting Started',
      position: 'bottom-right',
      startExpanded: false,
      showProgress: true,
      completionMessage: 'All done! Great job!',
      celebrate: true,
      ...config,
    };
    this.items = config.items.map((item) => ({ ...item, state: initialState(item) }));
    this.expanded = this.config.startExpanded ?? false;
    this.loadPersistedState();
    this.celebrated = this.isFinished();
  }

  mount(container?: HTMLElement): void {
    // The widget is used standalone (no tour running, no WalkLoomUI), so it
    // cannot rely on anything else having injected the stylesheet. Idempotent.
    injectBaseStyles(document.head, this.config.nonce);
    injectChecklistStyles(document.head, this.config.nonce);
    this.mountTarget = container ?? document.body;
    this.root = this.createRoot();
    this.mountTarget.appendChild(this.root);
    this.render();
    this.startWatching();
  }

  unmount(): void {
    this.stopWatching();
    this.dragCleanup?.();
    this.dragCleanup = null;
    this.root?.remove();
    this.root = null;
    this.triggerEl = null;
    this.panelEl = null;
  }

  // ─── Task state ────────────────────────────

  /** Sets a task's state, persisting and re-rendering. */
  setItemState(itemId: string, state: ChecklistItemState): void {
    const item = this.items.find((i) => i.id === itemId);
    if (!item || item.state === state) return;

    item.state = state;
    item.completed = state === 'completed';
    this.persistState();
    this.render();
    this.config.onItemStateChange?.(item, state);
    if (state === 'completed') this.config.onItemComplete?.(item);
    this.checkAllDone();
  }

  getItemState(itemId: string): ChecklistItemState | undefined {
    return this.items.find((i) => i.id === itemId)?.state;
  }

  completeItem(itemId: string): void {
    this.setItemState(itemId, 'completed');
  }

  startItem(itemId: string): void {
    this.setItemState(itemId, 'in-progress');
  }

  skipItem(itemId: string): void {
    this.setItemState(itemId, 'skipped');
  }

  resetItem(itemId: string): void {
    this.setItemState(itemId, 'todo');
  }

  resetAll(): void {
    for (const item of this.items) {
      item.state = 'todo';
      item.completed = false;
    }
    this.celebrated = false;
    this.persistState();
    this.render();
  }

  expand(): void {
    this.expanded = true;
    this.minimized = false;
    this.render();
  }

  collapse(): void {
    this.expanded = false;
    this.render();
  }

  toggle(): void {
    this.expanded = !this.expanded;
    this.render();
  }

  /** Hides the widget behind a small pill; `restore()` brings it back. */
  minimize(): void {
    this.minimized = true;
    this.expanded = false;
    this.persistState();
    this.render();
  }

  restore(): void {
    this.minimized = false;
    this.persistState();
    this.render();
  }

  isMinimized(): boolean {
    return this.minimized;
  }

  updateItems(items: ChecklistItem[]): void {
    this.items = items.map((item) => ({ ...item, state: initialState(item) }));
    this.loadPersistedState();
    this.celebrated = this.isFinished();
    this.render();
    this.startWatching();
  }

  getProgress(): { completed: number; total: number; percentage: number } {
    const total = this.items.length;
    // Skipped tasks count as done: the bar must be able to reach 100%.
    const completed = this.items.filter((i) => FINISHED.includes(i.state ?? 'todo')).length;
    return {
      completed,
      total,
      percentage: total > 0 ? Math.round((completed / total) * 100) : 0,
    };
  }

  destroy(): void {
    this.unmount();
    this.items = [];
  }

  // ─── Dynamic completion detection ──────────

  /**
   * Completes tasks whose `completeWhen.tourId` (or legacy `tourId`) matches a
   * tour the engine finishes. Returns an unsubscribe function.
   */
  watch(engine: WalkLoomEngine): () => void {
    const dispose = engine.on('tour:complete', () => {
      const id = engine.getState().id;
      for (const item of this.items) {
        const wanted = item.completeWhen?.tourId ?? item.tourId;
        if (wanted === id && !FINISHED.includes(item.state ?? 'todo')) {
          this.completeItem(item.id);
        }
      }
    });
    this.engineDisposers.push(dispose);
    return dispose;
  }

  /** Starts selector/event/predicate watchers for items that declare them. */
  private startWatching(): void {
    this.stopRuleWatchers();
    const rules = this.items.filter((i) => i.completeWhen);
    if (rules.length === 0) return;

    for (const item of rules) {
      const eventName = item.completeWhen!.event;
      if (!eventName) continue;
      const handler = () => this.completeItem(item.id);
      window.addEventListener(eventName, handler);
      this.ruleDisposers.push(() => window.removeEventListener(eventName, handler));
    }

    const needsPoll = rules.some((i) => i.completeWhen!.selector || i.completeWhen!.check);
    if (!needsPoll) return;

    const tick = () => {
      for (const item of rules) {
        if (FINISHED.includes(item.state ?? 'todo')) continue;
        const rule = item.completeWhen!;
        const hit =
          (rule.selector ? !!document.querySelector(rule.selector) : false) ||
          (rule.check ? rule.check() : false);
        if (hit) this.completeItem(item.id);
      }
    };
    tick();
    this.pollTimer = setInterval(tick, this.config.pollInterval ?? 1000);
  }

  /** Tears down `completeWhen` listeners and the poll timer. */
  private stopRuleWatchers(): void {
    if (this.pollTimer !== null) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    for (const dispose of this.ruleDisposers.splice(0)) dispose();
  }

  private stopWatching(): void {
    this.stopRuleWatchers();
    for (const dispose of this.engineDisposers.splice(0)) dispose();
  }

  private isFinished(): boolean {
    const { completed, total } = this.getProgress();
    return total > 0 && completed === total;
  }

  private checkAllDone(): void {
    if (!this.isFinished() || this.celebrated) return;
    this.celebrated = true;
    this.config.onComplete?.();
    if (this.config.celebrate !== false) this.celebrate();
  }

  // ─── DOM Construction ──────────────────────

  private createRoot(): HTMLElement {
    const root = el('div', 'walkloom-checklist');
    root.setAttribute('data-position', this.config.position ?? 'bottom-right');
    return root;
  }

  private render(): void {
    if (!this.root) return;

    // Re-rendering wipes the subtree, so remember where focus was and put it
    // back: without this, completing a task with the keyboard drops focus to
    // <body> and the user loses their place.
    const active = document.activeElement;
    const focusKey =
      this.refocus ??
      (active instanceof HTMLElement && this.root.contains(active)
        ? (active.dataset.key ?? null)
        : null);
    this.refocus = null;

    this.root.replaceChildren();
    this.root.setAttribute('data-expanded', String(this.expanded));
    this.root.setAttribute('data-minimized', String(this.minimized));
    if (this.offset) {
      this.root.style.setProperty('--wl-checklist-x', `${this.offset.x}px`);
      this.root.style.setProperty('--wl-checklist-y', `${this.offset.y}px`);
      addClass(this.root, 'walkloom-checklist--dragged');
    }

    if (this.minimized) {
      this.root.appendChild(this.buildMinimizedPill());
    } else {
      // `inline` and `sidebar` are always-open layouts: a floating round
      // trigger would have nothing to float over.
      const inlineLayout = this.config.position === 'inline' || this.config.position === 'sidebar';
      if (!inlineLayout) {
        this.triggerEl = this.buildTrigger();
        this.root.appendChild(this.triggerEl);
      } else {
        this.triggerEl = null;
      }
      if (this.expanded || inlineLayout) {
        this.panelEl = this.buildPanel();
        this.root.appendChild(this.panelEl);
      }
    }

    if (focusKey) {
      const exact = this.root.querySelector<HTMLElement>(`[data-key="${focusKey}"]`);
      // The remembered row can disappear (completing it drops it from the tab
      // order), so fall back to the nearest control rather than losing focus.
      const fallback = this.root.querySelector<HTMLElement>(
        '[data-key="trigger"], [data-key="pill"], .walkloom-checklist__panel [data-key]',
      );
      (exact ?? fallback)?.focus();
    }
  }

  private buildMinimizedPill(): HTMLElement {
    const { completed, total } = this.getProgress();
    const pill = el('button', 'walkloom-checklist__pill', { type: 'button' });
    pill.dataset.key = 'pill';
    pill.textContent = `${this.config.title ?? 'Checklist'} ${completed}/${total}`;
    pill.addEventListener('click', () => {
      this.refocus = 'trigger';
      this.restore();
    });
    return pill;
  }

  private buildTrigger(): HTMLElement {
    const btn = el('button', 'walkloom-checklist__trigger', { type: 'button' });
    btn.dataset.key = 'trigger';
    // The accessible name is built from the visible count plus screen-reader-only
    // text, so it contains the visible label (WCAG 2.5.3 label-in-name):
    // "Getting Started, 1/3 completed".
    btn.setAttribute('aria-expanded', String(this.expanded));

    const { completed, total, percentage } = this.getProgress();

    const svg = svgEl('svg', {
      viewBox: '0 0 44 44',
      class: 'walkloom-checklist__ring',
      'aria-hidden': 'true',
    });
    const circle = (extra: Record<string, string>) =>
      svgEl('circle', {
        cx: '22',
        cy: '22',
        r: String(CIRCLE_RADIUS),
        fill: 'none',
        stroke: 'currentColor',
        'stroke-width': '3',
        ...extra,
      });
    svg.append(
      circle({ opacity: '0.15' }),
      circle({
        'stroke-linecap': 'round',
        'stroke-dasharray': String(CIRCLE_CIRCUMFERENCE),
        'stroke-dashoffset': String(
          CIRCLE_CIRCUMFERENCE - (percentage / 100) * CIRCLE_CIRCUMFERENCE,
        ),
        class: 'walkloom-checklist__ring-progress',
      }),
    );
    btn.appendChild(svg);

    const srBefore = el('span', 'walkloom-sr-only');
    srBefore.textContent = `${this.config.title ?? 'Checklist'}, `;
    const count = el('span', 'walkloom-checklist__count');
    count.textContent = `${completed}/${total}`;
    const srAfter = el('span', 'walkloom-sr-only');
    srAfter.textContent = ' completed';
    btn.append(srBefore, count, srAfter);

    btn.addEventListener('click', () => {
      this.refocus = 'trigger';
      this.toggle();
    });
    if (this.config.draggable) this.attachDrag(btn);

    return btn;
  }

  private buildPanel(): HTMLElement {
    const panel = el('div', 'walkloom-checklist__panel', {
      role: 'region',
      'aria-label': this.config.title ?? 'Onboarding checklist',
    });

    const header = el('div', 'walkloom-checklist__header');
    const titleRow = el('div', 'walkloom-checklist__title-row');
    const title = el('h3', 'walkloom-checklist__title');
    title.textContent = this.config.title ?? 'Getting Started';
    titleRow.appendChild(title);

    const actions = el('div', 'walkloom-checklist__actions');
    if (this.config.minimizable) {
      const min = el('button', 'walkloom-checklist__icon-btn', {
        type: 'button',
        'aria-label': 'Minimize checklist',
      });
      min.dataset.key = 'minimize';
      min.textContent = '–';
      min.addEventListener('click', () => {
        this.refocus = 'pill';
        this.minimize();
      });
      actions.appendChild(min);
    }
    const inlineLayout = this.config.position === 'inline' || this.config.position === 'sidebar';
    if (!inlineLayout) {
      const closeBtn = el('button', 'walkloom-checklist__close walkloom-checklist__icon-btn', {
        type: 'button',
        'aria-label': 'Close checklist',
      });
      closeBtn.dataset.key = 'close';
      closeBtn.innerHTML =
        '<svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true"><path d="M1 1l12 12M13 1L1 13" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
      closeBtn.addEventListener('click', () => {
        this.refocus = 'trigger';
        this.collapse();
      });
      actions.appendChild(closeBtn);
    }
    if (actions.childElementCount > 0) titleRow.appendChild(actions);
    header.appendChild(titleRow);

    if (this.config.showProgress) {
      const { completed, total, percentage } = this.getProgress();
      const progressInfo = el('div', 'walkloom-checklist__progress-info');
      progressInfo.textContent = `${completed} of ${total} complete`;
      header.appendChild(progressInfo);

      const progressBar = el('div', 'walkloom-checklist__progress-bar', {
        role: 'progressbar',
        'aria-label': 'Checklist progress',
        'aria-valuemin': '0',
        'aria-valuemax': '100',
        'aria-valuenow': String(percentage),
      });
      const fill = el('div', 'walkloom-checklist__progress-fill');
      fill.style.width = `${percentage}%`;
      progressBar.appendChild(fill);
      header.appendChild(progressBar);
    }

    panel.appendChild(header);

    const itemsContainer = el('div', 'walkloom-checklist__items');
    for (const item of this.items) itemsContainer.appendChild(this.buildItem(item));
    panel.appendChild(itemsContainer);

    if (this.isFinished()) {
      const footer = el('div', 'walkloom-checklist__footer');
      const badge = el('span', 'walkloom-checklist__badge', { 'aria-hidden': 'true' });
      badge.textContent = '\u{1F389}';
      const message = el('span', 'walkloom-checklist__footer-text');
      message.textContent = this.config.completionMessage ?? 'All done!';
      footer.append(badge, message);
      panel.appendChild(footer);
    }

    return panel;
  }

  private buildItem(item: ChecklistItem): HTMLElement {
    const state = item.state ?? 'todo';
    const finished = FINISHED.includes(state);
    const row = el('div', 'walkloom-checklist__item');
    addClass(row, `walkloom-checklist__item--${state}`);
    toggleClass(row, 'walkloom-checklist__item--completed', finished);
    row.setAttribute('data-item-id', item.id);
    row.setAttribute('data-state', state);

    const check = el('div', 'walkloom-checklist__item-check', { 'aria-hidden': 'true' });
    if (state === 'completed') {
      check.innerHTML =
        '<svg width="12" height="12" viewBox="0 0 12 12" fill="none"><path d="M2 6l3 3 5-6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    } else if (state === 'skipped') {
      check.innerHTML =
        '<svg width="12" height="12" viewBox="0 0 12 12" fill="none"><path d="M2 6h8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
    } else if (state === 'in-progress') {
      addClass(check, 'walkloom-checklist__item-check--active');
    }
    row.appendChild(check);

    const content = el('div', 'walkloom-checklist__item-content');
    const titleEl = el('div', 'walkloom-checklist__item-title');
    if (item.icon) {
      const iconSpan = el('span', 'walkloom-checklist__item-icon', { 'aria-hidden': 'true' });
      iconSpan.textContent = item.icon;
      titleEl.appendChild(iconSpan);
    }
    titleEl.appendChild(document.createTextNode(item.title));
    content.appendChild(titleEl);

    if (item.description) {
      const desc = el('div', 'walkloom-checklist__item-description');
      desc.textContent = item.description;
      content.appendChild(desc);
    }

    // The state is part of the accessible name, so a screen reader announces
    // "Invite your team, in progress" rather than just the title.
    const srState = el('span', 'walkloom-sr-only');
    srState.textContent = `, ${state === 'in-progress' ? 'in progress' : state}`;
    content.appendChild(srState);

    row.appendChild(content);

    if (!finished) {
      row.setAttribute('role', 'button');
      row.setAttribute('tabindex', '0');
      row.dataset.key = `item-${item.id}`;
      const activate = () => {
        this.refocus = `item-${item.id}`;
        item.action?.();
      };
      row.addEventListener('click', activate);
      row.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          activate();
        }
      });
    }

    return row;
  }

  // ─── Celebration ───────────────────────────

  /**
   * Confetti burst over the widget. Reduced motion gets the badge only (the
   * panel footer), never moving particles.
   */
  private celebrate(): void {
    if (!this.root || prefersReducedMotion()) return;

    const burst = el('div', 'walkloom-checklist__confetti', { 'aria-hidden': 'true' });
    for (let i = 0; i < CONFETTI_PIECES; i++) {
      const piece = el('span', 'walkloom-checklist__confetti-piece');
      // Deterministic spread so the burst looks designed rather than random.
      const angle = (i / CONFETTI_PIECES) * 360;
      piece.style.setProperty('--wl-confetti-angle', `${angle}deg`);
      piece.style.setProperty('--wl-confetti-delay', `${(i % 6) * 40}ms`);
      piece.style.setProperty('--wl-confetti-distance', `${60 + (i % 4) * 18}px`);
      burst.appendChild(piece);
    }
    this.root.appendChild(burst);
    // Animation is 1.1s; remove a little after so nothing lingers in the DOM.
    setTimeout(() => burst.remove(), 1400);
  }

  // ─── Dragging ──────────────────────────────

  /**
   * Pointer-drag the widget by its trigger. Uses pointer capture so the drag
   * survives the pointer leaving the button, and only starts after 4px of
   * movement so a plain click still toggles the panel.
   */
  private attachDrag(handle: HTMLElement): void {
    this.dragCleanup?.();
    handle.style.touchAction = 'none';

    let startX = 0;
    let startY = 0;
    let base = { x: 0, y: 0 };
    let dragging = false;

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      startX = e.clientX;
      startY = e.clientY;
      base = this.offset ?? { x: 0, y: 0 };
      dragging = false;
      handle.setPointerCapture(e.pointerId);
      handle.addEventListener('pointermove', onPointerMove);
      handle.addEventListener('pointerup', onPointerUp);
      handle.addEventListener('pointercancel', onPointerUp);
    };

    const onPointerMove = (e: PointerEvent) => {
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (!dragging && Math.abs(dx) + Math.abs(dy) < 4) return;
      dragging = true;
      this.offset = { x: base.x + dx, y: base.y + dy };
      const root = this.root;
      if (!root) return;
      root.style.setProperty('--wl-checklist-x', `${this.offset.x}px`);
      root.style.setProperty('--wl-checklist-y', `${this.offset.y}px`);
      addClass(root, 'walkloom-checklist--dragged');
    };

    const onPointerUp = (e: PointerEvent) => {
      handle.releasePointerCapture?.(e.pointerId);
      handle.removeEventListener('pointermove', onPointerMove);
      handle.removeEventListener('pointerup', onPointerUp);
      handle.removeEventListener('pointercancel', onPointerUp);
      if (!dragging) return;
      // Swallow the click that follows a drag so the panel does not toggle.
      handle.addEventListener('click', (ev) => ev.stopImmediatePropagation(), {
        capture: true,
        once: true,
      });
      this.persistState();
    };

    handle.addEventListener('pointerdown', onPointerDown);
    this.dragCleanup = () => handle.removeEventListener('pointerdown', onPointerDown);
  }

  // ─── Persistence ───────────────────────────

  private persistState(): void {
    const key = this.config.persistKey;
    if (!key) return;
    try {
      const states: Record<string, ChecklistItemState> = {};
      for (const item of this.items) {
        if (item.state && item.state !== 'todo') states[item.id] = item.state;
      }
      const payload: PersistedState = { states };
      if (this.offset) payload.offset = this.offset;
      if (this.minimized) payload.minimized = true;
      localStorage.setItem(`${PERSIST_PREFIX}${key}`, JSON.stringify(payload));
    } catch {
      // storage unavailable
    }
  }

  private loadPersistedState(): void {
    const key = this.config.persistKey;
    if (!key) return;
    try {
      const raw = localStorage.getItem(`${PERSIST_PREFIX}${key}`);
      if (!raw) return;
      const parsed: PersistedState | string[] = JSON.parse(raw);

      // Pre-states releases stored a bare array of completed ids.
      const states = Array.isArray(parsed)
        ? Object.fromEntries(parsed.map((id) => [id, 'completed' as ChecklistItemState]))
        : (parsed.states ?? {});

      for (const item of this.items) {
        const state = states[item.id];
        if (state) {
          item.state = state;
          item.completed = state === 'completed';
        }
      }
      if (!Array.isArray(parsed)) {
        if (parsed.offset) this.offset = parsed.offset;
        if (parsed.minimized) this.minimized = true;
      }
    } catch {
      // storage unavailable or corrupt
    }
  }
}
