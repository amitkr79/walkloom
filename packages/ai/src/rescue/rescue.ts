import { resolveTarget, type TargetConfig, type WalkLoomEngine } from '@walkloom/core';

export type FrustrationKind = 'rage-click' | 'dead-click' | 'route-bounce' | 'form-abandon';

export interface FrustrationSignal {
  kind: FrustrationKind;
  timestamp: number;
  element?: HTMLElement | null;
  route?: string;
  details?: Record<string, unknown>;
}

export interface RescueTourCandidate {
  id: string;
  title: string;
  /** Engine instance or lazy factory for starting the mini-tour on acceptance. */
  tour: WalkLoomEngine | (() => WalkLoomEngine);
  /** Optional route prefix or regex where this mini-tour applies. */
  route?: string | RegExp;
  /** Optional target element/selector associated with this mini-tour. */
  target?: string | TargetConfig;
  /** Optional selector matching a relevant form or region. */
  formSelector?: string;
  /** Topic keywords matched against frustrated element text, id, aria-label, or form fields. */
  keywords?: string[];
  /** Higher breaks ties cleanly. */
  priority?: number;
}

export interface RescueOffer {
  candidate: RescueTourCandidate;
  signal: FrustrationSignal;
  score: number;
  accept: () => Promise<void>;
  dismiss: () => void;
}

export interface RescueOptions {
  tours: readonly RescueTourCandidate[];
  /** Clicks needed inside `rageClickWindowMs` within `rageClickRadiusPx` (default 3). */
  rageClickCount?: number;
  rageClickWindowMs?: number;
  rageClickRadiusPx?: number;
  /** Non-responsive clicks needed before firing `dead-click` (default 2). */
  deadClickCount?: number;
  deadClickCheckMs?: number;
  /** Navigation count revisiting <= 2 routes within `routeBounceWindowMs` (default 4). */
  routeBounceThreshold?: number;
  routeBounceWindowMs?: number;
  /** Idle time on a dirty unsubmitted form before firing `form-abandon` (default 6000ms). */
  formAbandonMs?: number;
  /** Global cooldown between rescue offers in ms (default 30000ms). */
  cooldownMs?: number;
  /** Cooldown for a candidate the user dismissed in ms (default 120000ms). */
  dismissCooldownMs?: number;
  /** Optional router subscribe function so SPA route bounces are caught automatically. */
  subscribeRoute?: (cb: () => void) => () => void;
  /** Don't interrupt when any watched engine is currently active. */
  isTourActive?: () => boolean;
  /** Custom offer handler; return `false` to prevent rendering the default rescue pill. */
  onOffer?: (offer: RescueOffer) => boolean | void;
  /** Render a compact floating offer pill on frustration (default true when document.body exists). */
  renderDefaultOffer?: boolean;
  onSignal?: (signal: FrustrationSignal) => void;
}

const DEFAULT_RAGE_COUNT = 3;
const DEFAULT_RAGE_WINDOW_MS = 800;
const DEFAULT_RAGE_RADIUS_PX = 36;
const DEFAULT_DEAD_COUNT = 2;
const DEFAULT_DEAD_CHECK_MS = 220;
const DEFAULT_BOUNCE_THRESHOLD = 4;
const DEFAULT_BOUNCE_WINDOW_MS = 45_000;
const DEFAULT_FORM_ABANDON_MS = 6_000;
const DEFAULT_COOLDOWN_MS = 30_000;
const DEFAULT_DISMISS_COOLDOWN_MS = 120_000;

function routeMatches(pattern: string | RegExp | undefined, currentRoute: string): boolean {
  if (!pattern) return false;
  if (typeof pattern === 'string') return currentRoute.includes(pattern);
  return pattern.test(currentRoute);
}

function elementKeywords(el: HTMLElement | null | undefined): string {
  if (!el) return '';
  return [
    el.id,
    el.getAttribute('name'),
    el.getAttribute('aria-label'),
    el.getAttribute('data-tour'),
    el.textContent,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

export function scoreRescueCandidate(
  candidate: RescueTourCandidate,
  signal: FrustrationSignal,
): number {
  let score = candidate.priority ?? 0;
  const route = signal.route ?? (typeof location !== 'undefined' ? location.pathname : '/');

  if (candidate.route) {
    if (!routeMatches(candidate.route, route)) return -1;
    score += 4;
  }

  if (candidate.formSelector && signal.element) {
    const form = signal.element.closest(candidate.formSelector);
    if (form) score += signal.kind === 'form-abandon' ? 10 : 6;
  }

  if (candidate.target && signal.element) {
    const target = resolveTarget(candidate.target)?.element;
    if (target && (target === signal.element || target.contains(signal.element))) {
      score += 10;
    }
  }

  if (candidate.keywords?.length && signal.element) {
    const hay = elementKeywords(signal.element);
    for (const kw of candidate.keywords) {
      if (hay.includes(kw.toLowerCase())) score += 3;
    }
  }

  // Fallback relevance when candidate declares no target/form filter.
  if (!candidate.target && !candidate.formSelector && !candidate.keywords?.length) {
    score += 1;
  }

  return score;
}

/**
 * Watches real user frustration across the page (rage clicks, dead clicks on
 * non-responsive controls, back-and-forth route navigation, abandoned forms) and
 * offers a relevant rescue mini-tour.
 */
export class RescueWatcher {
  private readonly options: RescueOptions;
  private readonly disposers: Array<() => void> = [];
  private readonly dismissedUntil = new Map<string, number>();

  private lastOfferAt = -Infinity;
  private clicks: Array<{ t: number; x: number; y: number }> = [];
  private deadClicks = new WeakMap<Element, number[]>();
  private routeHistory: Array<{ route: string; t: number }> = [];
  private dirtyForms = new Map<HTMLElement, ReturnType<typeof setTimeout>>();
  private activeOfferEl: HTMLElement | null = null;
  private deadCheckTimers: Array<ReturnType<typeof setTimeout>> = [];
  private destroyed = false;

  constructor(options: RescueOptions) {
    this.options = options;
    if (typeof document !== 'undefined') this.attach();
  }

  recordNavigation(route = typeof location !== 'undefined' ? location.pathname : '/'): void {
    if (this.destroyed) return;
    const now = Date.now();
    const last = this.routeHistory[this.routeHistory.length - 1];
    if (last?.route === route) return;

    const windowMs = this.options.routeBounceWindowMs ?? DEFAULT_BOUNCE_WINDOW_MS;
    this.routeHistory.push({ route, t: now });
    this.routeHistory = this.routeHistory.filter((r) => now - r.t <= windowMs);

    const threshold = this.options.routeBounceThreshold ?? DEFAULT_BOUNCE_THRESHOLD;
    if (this.routeHistory.length >= threshold) {
      const distinct = new Set(this.routeHistory.map((r) => r.route));
      if (distinct.size <= 2) {
        this.routeHistory = [];
        this.handleSignal({
          kind: 'route-bounce',
          timestamp: now,
          route,
          details: { routes: [...distinct] },
        });
      }
    }
  }

  triggerSignal(signal: FrustrationSignal): boolean {
    return this.handleSignal(signal);
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    for (const off of this.disposers.splice(0)) off();
    for (const timer of this.dirtyForms.values()) clearTimeout(timer);
    this.dirtyForms.clear();
    for (const timer of this.deadCheckTimers.splice(0)) clearTimeout(timer);
    this.activeOfferEl?.remove();
    this.activeOfferEl = null;
  }

  private attach(): void {
    const rageCount = this.options.rageClickCount ?? DEFAULT_RAGE_COUNT;
    const rageWindow = this.options.rageClickWindowMs ?? DEFAULT_RAGE_WINDOW_MS;
    const rageRadiusSq = (this.options.rageClickRadiusPx ?? DEFAULT_RAGE_RADIUS_PX) ** 2;
    const deadCount = this.options.deadClickCount ?? DEFAULT_DEAD_COUNT;
    const deadCheckMs = this.options.deadClickCheckMs ?? DEFAULT_DEAD_CHECK_MS;

    const onClick = (e: MouseEvent) => {
      if (this.destroyed || this.options.tours.length === 0) return;
      if (e.target instanceof Element && e.target.closest('.walkloom-rescue-offer')) return;

      const targetEl = e.target instanceof HTMLElement ? e.target : null;
      const now = Date.now();

      // 1. Rage clicks
      this.clicks.push({ t: now, x: e.clientX, y: e.clientY });
      this.clicks = this.clicks.filter((c) => now - c.t <= rageWindow);
      const nearCount = this.clicks.filter(
        (c) => (c.x - e.clientX) ** 2 + (c.y - e.clientY) ** 2 <= rageRadiusSq,
      ).length;
      if (nearCount >= rageCount) {
        this.clicks = [];
        this.handleSignal({
          kind: 'rage-click',
          timestamp: now,
          element: targetEl,
          route: typeof location !== 'undefined' ? location.pathname : '/',
          details: { count: nearCount },
        });
        return;
      }

      // 2. Dead clicks (disabled elements or static UI that produced no response)
      if (!targetEl) return;
      const clickable = targetEl.closest<HTMLElement>(
        'button,[role="button"],a,[aria-disabled="true"],[disabled]',
      );
      if (!clickable) return;

      const href = clickable.getAttribute('href');
      const isDisabled =
        clickable.hasAttribute('disabled') ||
        clickable.getAttribute('aria-disabled') === 'true' ||
        href === '#' ||
        href === '';

      const beforeHref = typeof location !== 'undefined' ? location.href : '';
      const beforeActive = document.activeElement;
      const beforeChildCount = document.body.children.length;

      const timer = setTimeout(() => {
        if (this.destroyed) return;
        const idx = this.deadCheckTimers.indexOf(timer);
        if (idx >= 0) this.deadCheckTimers.splice(idx, 1);

        const changed =
          !isDisabled &&
          ((typeof location !== 'undefined' && location.href !== beforeHref) ||
            (document.activeElement !== beforeActive && clickable !== document.activeElement) ||
            document.body.children.length !== beforeChildCount);
        if (changed) return;

        const prev = (this.deadClicks.get(clickable) ?? []).filter((t) => now - t <= 4000);
        prev.push(Date.now());
        this.deadClicks.set(clickable, prev);
        if (prev.length >= deadCount) {
          this.deadClicks.delete(clickable);
          this.handleSignal({
            kind: 'dead-click',
            timestamp: Date.now(),
            element: clickable,
            route: typeof location !== 'undefined' ? location.pathname : '/',
          });
        }
      }, deadCheckMs);
      this.deadCheckTimers.push(timer);
    };

    const scheduleFormAbandon = (form: HTMLElement) => {
      const existing = this.dirtyForms.get(form);
      if (existing) clearTimeout(existing);
      const timer = setTimeout(() => {
        this.dirtyForms.delete(form);
        if (this.destroyed || !form.isConnected) return;
        this.handleSignal({
          kind: 'form-abandon',
          timestamp: Date.now(),
          element: form,
          route: typeof location !== 'undefined' ? location.pathname : '/',
        });
      }, this.options.formAbandonMs ?? DEFAULT_FORM_ABANDON_MS);
      this.dirtyForms.set(form, timer);
    };

    const onInput = (e: Event) => {
      const el = e.target instanceof HTMLElement ? e.target : null;
      const form = el?.closest<HTMLElement>('form, [data-tour-form]');
      if (form) scheduleFormAbandon(form);
    };

    const onSubmit = (e: Event) => {
      const form =
        e.target instanceof HTMLElement
          ? e.target.closest<HTMLElement>('form, [data-tour-form]')
          : null;
      if (!form) return;
      if (form instanceof HTMLFormElement && !form.checkValidity()) {
        this.handleSignal({
          kind: 'form-abandon',
          timestamp: Date.now(),
          element: form,
          route: typeof location !== 'undefined' ? location.pathname : '/',
          details: { invalidSubmit: true },
        });
        return;
      }
      const timer = this.dirtyForms.get(form);
      if (timer) clearTimeout(timer);
      this.dirtyForms.delete(form);
    };

    const onFocusOut = (e: FocusEvent) => {
      const target = e.target instanceof HTMLElement ? e.target : null;
      const form = target?.closest<HTMLElement>('form, [data-tour-form]');
      if (!form || !this.dirtyForms.has(form)) return;
      const next = e.relatedTarget instanceof Node ? e.relatedTarget : null;
      if (!next || !form.contains(next)) {
        // User left a dirty form unsubmitted.
        scheduleFormAbandon(form);
      }
    };

    document.addEventListener('click', onClick, { capture: true, passive: true });
    document.addEventListener('input', onInput, { capture: true, passive: true });
    document.addEventListener('change', onInput, { capture: true, passive: true });
    document.addEventListener('submit', onSubmit, true);
    document.addEventListener('focusout', onFocusOut, true);

    this.disposers.push(
      () => document.removeEventListener('click', onClick, true),
      () => document.removeEventListener('input', onInput, true),
      () => document.removeEventListener('change', onInput, true),
      () => document.removeEventListener('submit', onSubmit, true),
      () => document.removeEventListener('focusout', onFocusOut, true),
    );

    if (typeof window !== 'undefined') {
      const onNav = () => this.recordNavigation();
      window.addEventListener('popstate', onNav);
      window.addEventListener('hashchange', onNav);
      this.disposers.push(
        () => window.removeEventListener('popstate', onNav),
        () => window.removeEventListener('hashchange', onNav),
      );
    }

    if (this.options.subscribeRoute) {
      this.disposers.push(this.options.subscribeRoute(() => this.recordNavigation()));
    }
  }

  private handleSignal(signal: FrustrationSignal): boolean {
    if (this.destroyed) return false;
    this.options.onSignal?.(signal);
    if (this.options.isTourActive?.()) return false;

    const now = Date.now();
    const cooldown = this.options.cooldownMs ?? DEFAULT_COOLDOWN_MS;
    if (now - this.lastOfferAt < cooldown) return false;

    let best: { candidate: RescueTourCandidate; score: number } | null = null;
    for (const candidate of this.options.tours) {
      const until = this.dismissedUntil.get(candidate.id) ?? 0;
      if (now < until) continue;
      const score = scoreRescueCandidate(candidate, signal);
      if (score < 0) continue;
      if (!best || score > best.score) best = { candidate, score };
    }
    if (!best) return false;

    this.lastOfferAt = now;
    const offer: RescueOffer = {
      candidate: best.candidate,
      signal,
      score: best.score,
      accept: async () => {
        this.activeOfferEl?.remove();
        this.activeOfferEl = null;
        const engine =
          typeof best!.candidate.tour === 'function'
            ? best!.candidate.tour()
            : best!.candidate.tour;
        await engine.start(0, { ignorePersistence: true });
      },
      dismiss: () => {
        this.dismissedUntil.set(
          best!.candidate.id,
          Date.now() + (this.options.dismissCooldownMs ?? DEFAULT_DISMISS_COOLDOWN_MS),
        );
        this.activeOfferEl?.remove();
        this.activeOfferEl = null;
      },
    };

    const allowed = this.options.onOffer?.(offer);
    if (allowed !== false && this.options.renderDefaultOffer !== false) {
      this.renderOfferPill(offer);
    }
    return true;
  }

  private renderOfferPill(offer: RescueOffer): void {
    if (typeof document === 'undefined' || !document.body) return;
    this.activeOfferEl?.remove();

    const pill = document.createElement('div');
    pill.className = 'walkloom-rescue-offer';
    pill.setAttribute('role', 'status');
    pill.style.cssText =
      'position:fixed;bottom:16px;right:16px;z-index:var(--wl-z-tooltip,99999);display:flex;align-items:center;gap:10px;' +
      'padding:10px 14px;border-radius:var(--wl-spacing-radius,12px);background:var(--wl-color-bg,#16181d);' +
      'color:var(--wl-color-text,#fff);border:1px solid var(--wl-color-border,rgba(255,255,255,.14));' +
      'font:13px/1.4 var(--wl-font-family,system-ui,sans-serif);box-shadow:0 12px 32px var(--wl-color-shadow,rgba(0,0,0,.22));' +
      'max-width:min(360px,calc(100vw - 24px))';

    const label = document.createElement('span');
    label.textContent = offer.candidate.title;

    const startBtn = document.createElement('button');
    startBtn.type = 'button';
    startBtn.dataset.rescueAction = 'accept';
    startBtn.textContent = 'Show me';
    startBtn.style.cssText =
      'padding:5px 10px;border:0;border-radius:6px;background:var(--wl-color-primary,#4f46e5);' +
      'color:var(--wl-color-primary-text,#fff);font:inherit;font-weight:600;cursor:pointer';
    startBtn.addEventListener('click', () => void offer.accept());

    const dismissBtn = document.createElement('button');
    dismissBtn.type = 'button';
    dismissBtn.dataset.rescueAction = 'dismiss';
    dismissBtn.textContent = '×';
    dismissBtn.setAttribute('aria-label', 'Dismiss help suggestion');
    dismissBtn.style.cssText =
      'padding:2px 6px;border:0;border-radius:6px;background:transparent;color:var(--wl-color-text-secondary,#cbd5e1);font:inherit;cursor:pointer';
    dismissBtn.addEventListener('click', () => offer.dismiss());

    pill.append(label, startBtn, dismissBtn);
    document.body.appendChild(pill);
    this.activeOfferEl = pill;
  }
}

export function attachRescue(options: RescueOptions): RescueWatcher {
  return new RescueWatcher(options);
}
