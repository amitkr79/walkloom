import type { StepConfig, TargetConfig, WalkLoomConfig, WalkLoomEngine } from '@walkloom/core';
import type { TargetFallbackChain } from '../offline';
import { scrubPII } from './privacy';
import { IntentRouter, type IntentRouterOptions } from './router';
import type { NavigatorMatchResult, NavigatorStep } from './types';

export type NavigatorStatus =
  | 'idle'
  | 'asking'
  | 'preparing'
  | 'navigating'
  | 'completed'
  | 'unverified'
  | 'permission-denied'
  | 'errored';

export type NavigatorTelemetryEvent =
  | { type: 'assistant:query'; query: string }
  | {
      type: 'assistant:matched';
      query: string;
      intentId?: string;
      tier: string;
      confidence: number;
    }
  | {
      type: 'assistant:permission-denied';
      query: string;
      intentId?: string;
      missingPermissions: string[];
      requiredRoles: string[];
    }
  | { type: 'assistant:unanswered'; query: string }
  | { type: 'assistant:goal-completed'; intentId?: string; title: string; stepsCompleted: number };

export interface NavigatorRouterAdapter {
  getCurrentRoute(): string;
  navigate(route: string): void | Promise<void>;
  subscribe?(cb: () => void): () => void;
}

export interface NavigatorState {
  status: NavigatorStatus;
  match: NavigatorMatchResult | null;
  currentStepIndex: number;
  totalSteps: number;
  error?: string;
  /** Answer text streamed so far while `status` is `asking` (Tier 2 proxies that stream). */
  draft?: string;
}

export interface NavigatorOptions extends IntentRouterOptions {
  /** Router integration for multi-route goals; defaults to browser `location` + `hashchange`/`popstate`. */
  router?: NavigatorRouterAdapter;
  /** Optional hook called whenever a step-level engine needs UI attached (`new WalkLoomUI(engine, ...).init()`). */
  onAttachEngine?: (engine: WalkLoomEngine) => void | Promise<void>;
  /** Partial WalkLoomEngine config inherited by runtime guided steps. */
  engineConfig?: Partial<Omit<WalkLoomConfig, 'steps'>>;
  /** Fallback resolution chain for live semantic step re-grounding across newly mounted UI. */
  fallbackChain?: TargetFallbackChain;
  /** Persistence key in sessionStorage for multi-page reload recovery (`false` disables). */
  persistKey?: string | false;
  onTelemetry?: (event: NavigatorTelemetryEvent) => void;
}

function defaultBrowserRouter(): NavigatorRouterAdapter {
  const current = () =>
    typeof location !== 'undefined' ? `${location.pathname}${location.hash}` : '/';
  return {
    getCurrentRoute: current,
    navigate: (route) => {
      if (typeof location === 'undefined') return;
      if (route.startsWith('#')) {
        location.hash = route;
        return;
      }
      if (route.includes('#') && route.split('#')[0] === location.pathname) {
        location.hash = `#${route.split('#')[1]}`;
        return;
      }
      history.pushState(null, '', route);
      window.dispatchEvent(new PopStateEvent('popstate'));
    },
    subscribe: (cb) => {
      if (typeof window === 'undefined') return () => {};
      window.addEventListener('popstate', cb);
      window.addEventListener('hashchange', cb);
      return () => {
        window.removeEventListener('popstate', cb);
        window.removeEventListener('hashchange', cb);
      };
    },
  };
}

function normalizeRoute(r: string): string {
  const clean = r.trim();
  if (!clean) return '/';
  if (clean.startsWith('#')) {
    const base = typeof location !== 'undefined' ? location.pathname : '/';
    return `${base}${clean}`;
  }
  return clean;
}

function routeMatches(expected: string | undefined, actual: string): boolean {
  if (!expected) return true;
  const exp = normalizeRoute(expected);
  const act = normalizeRoute(actual);
  if (exp === act) return true;
  const expHash = exp.includes('#') ? exp.slice(exp.indexOf('#')) : '';
  const actHash = act.includes('#') ? act.slice(act.indexOf('#')) : '';
  if (expHash && expHash === actHash) return true;
  return exp.replace(/\/$/, '') === act.replace(/\/$/, '');
}

/**
 * Stateful Phase 10 Guided AI Navigator runtime:
 * Handles Step 0 verified prep checklist -> multi-route segments -> dynamic live
 * re-grounding (`TargetFallbackChain` + `ActionWatcher`) -> goal completion telemetry.
 */
export class NavigatorRuntime {
  readonly routerEngine: IntentRouter;
  private readonly navRouter: NavigatorRouterAdapter;
  private readonly options: NavigatorOptions;
  private readonly listeners = new Set<(state: NavigatorState) => void>();
  private readonly persistKey: string | null;

  private state: NavigatorState = {
    status: 'idle',
    match: null,
    currentStepIndex: 0,
    totalSteps: 0,
  };
  private activeEngine: WalkLoomEngine | null = null;
  private activeSegmentStart = 0;
  private activeRunToken = 0;
  private unregisterFallback: (() => void) | null = null;
  private unsubscribeRoute: (() => void) | null = null;
  private destroyed = false;
  private asking: AbortController | null = null;

  constructor(options: NavigatorOptions = {}) {
    this.options = options;
    this.routerEngine = new IntentRouter(options);
    this.navRouter = options.router ?? defaultBrowserRouter();
    this.persistKey =
      options.persistKey === false ? null : (options.persistKey ?? 'walkloom_navigator_goal');
    this.restorePersisted();
  }

  getState(): NavigatorState {
    return { ...this.state };
  }

  getSuggestions(limit = 4) {
    return this.routerEngine.getSuggestions(limit);
  }

  subscribe(listener: (state: NavigatorState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async ask(query: string, root?: HTMLElement): Promise<NavigatorMatchResult> {
    if (this.destroyed) throw new Error('[WalkLoom] NavigatorRuntime is destroyed.');
    const safeQuery = scrubPII(query).trim();
    // A newer question supersedes the one in flight: abort its stream.
    this.asking?.abort();
    const controller = new AbortController();
    this.asking = controller;
    this.setState({ ...this.state, status: 'asking', error: undefined, draft: undefined });
    this.options.onTelemetry?.({ type: 'assistant:query', query: safeQuery });

    let draft = '';
    const match = await this.routerEngine.match(safeQuery, this.navRouter.getCurrentRoute(), root, {
      signal: controller.signal,
      onText: (delta) => {
        if (controller.signal.aborted || this.destroyed) return;
        draft += delta;
        this.setState({ ...this.state, draft });
      },
    });
    if (this.destroyed || controller.signal.aborted) return match;
    this.asking = null;

    if (match.status === 'matched') {
      this.options.onTelemetry?.({
        type: 'assistant:matched',
        query: match.query,
        intentId: match.intent?.id,
        tier: match.tier,
        confidence: match.confidence,
      });
      this.setState({
        status: 'preparing',
        match,
        currentStepIndex: 0,
        totalSteps: match.steps.length,
      });
    } else if (match.status === 'permission-denied') {
      this.options.onTelemetry?.({
        type: 'assistant:permission-denied',
        query: match.query,
        intentId: match.blockedIntentId ?? match.intent?.id,
        missingPermissions: match.missingPermissions ?? [],
        requiredRoles: match.requiredRoles ?? [],
      });
      this.setState({
        status: 'permission-denied',
        match,
        currentStepIndex: 0,
        totalSteps: 0,
      });
    } else {
      this.options.onTelemetry?.({ type: 'assistant:unanswered', query: match.query });
      this.setState({
        status: 'unverified',
        match,
        currentStepIndex: 0,
        totalSteps: 0,
      });
    }
    return match;
  }

  /**
   * Resolves a verified intent directly by ID (used by deep links and WebMCP),
   * enforces RBAC rules, and either shows the Step-0 checklist (`preparing`) or
   * launches the tour immediately when `autoStart` is true.
   */
  async startIntentById(
    intentId: string,
    options: { fromStep?: number; autoStart?: boolean } = {},
  ): Promise<NavigatorMatchResult> {
    if (this.destroyed) throw new Error('[WalkLoom] NavigatorRuntime is destroyed.');
    const match = this.routerEngine.resolveIntent(intentId);

    if (match.status === 'permission-denied') {
      this.options.onTelemetry?.({
        type: 'assistant:permission-denied',
        query: intentId,
        intentId: match.blockedIntentId ?? match.intent?.id,
        missingPermissions: match.missingPermissions ?? [],
        requiredRoles: match.requiredRoles ?? [],
      });
      this.setState({ status: 'permission-denied', match, currentStepIndex: 0, totalSteps: 0 });
      return match;
    }

    if (match.status !== 'matched') {
      this.options.onTelemetry?.({ type: 'assistant:unanswered', query: intentId });
      this.setState({ status: 'unverified', match, currentStepIndex: 0, totalSteps: 0 });
      return match;
    }

    this.options.onTelemetry?.({
      type: 'assistant:matched',
      query: intentId,
      intentId: match.intent?.id,
      tier: match.tier,
      confidence: match.confidence,
    });

    const fromStep = Math.max(
      0,
      Math.min(options.fromStep ?? 0, Math.max(0, match.steps.length - 1)),
    );
    if (options.autoStart) {
      await this.startGoal(match, fromStep);
    } else {
      this.setState({
        status: 'preparing',
        match,
        currentStepIndex: fromStep,
        totalSteps: match.steps.length,
      });
    }
    return match;
  }

  async startGoal(
    match: NavigatorMatchResult | null = this.state.match,
    fromStep = 0,
  ): Promise<void> {
    if (this.destroyed || !match || match.steps.length === 0) return;

    this.teardownActiveEngine();
    const token = ++this.activeRunToken;
    this.setState({
      status: 'navigating',
      match,
      currentStepIndex: fromStep,
      totalSteps: match.steps.length,
      error: undefined,
    });
    this.persistGoal(match, fromStep);

    const targetLookup = (query: string): TargetConfig | undefined => {
      const step = match.steps.find((s) => s.fallbackQuery === query);
      return typeof step?.target === 'object' ? step.target : undefined;
    };
    if (this.options.fallbackChain) {
      this.unregisterFallback = this.options.fallbackChain.register(targetLookup);
    }

    await this.runSegmentFrom(match, fromStep, token);
  }

  async cancel(): Promise<void> {
    this.asking?.abort();
    this.asking = null;
    this.activeRunToken++;
    this.teardownActiveEngine();
    this.clearPersisted();
    this.setState({
      status: 'idle',
      match: null,
      currentStepIndex: 0,
      totalSteps: 0,
    });
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.asking?.abort();
    this.activeRunToken++;
    this.teardownActiveEngine();
    this.listeners.clear();
  }

  private async runSegmentFrom(
    match: NavigatorMatchResult,
    startIdx: number,
    token: number,
  ): Promise<void> {
    if (this.destroyed || token !== this.activeRunToken) return;
    if (startIdx >= match.steps.length) {
      this.completeGoal(match);
      return;
    }

    const firstStep = match.steps[startIdx]!;
    const targetRoute = firstStep.route ?? (startIdx === 0 ? match.intent?.startRoute : undefined);
    if (targetRoute && !routeMatches(targetRoute, this.navRouter.getCurrentRoute())) {
      await this.navRouter.navigate(targetRoute);
      await this.waitMicrotaskFrame();
      if (this.destroyed || token !== this.activeRunToken) return;
    }

    const activeRoute = targetRoute ?? this.navRouter.getCurrentRoute();
    const segmentSteps: NavigatorStep[] = [];
    for (let i = startIdx; i < match.steps.length; i++) {
      const st = match.steps[i]!;
      if (st.route && !routeMatches(st.route, activeRoute) && segmentSteps.length > 0) break;
      segmentSteps.push(st);
    }

    const engineSteps: StepConfig[] = segmentSteps.map(({ route: _r, fallbackQuery, ...rest }) => {
      const target =
        typeof rest.target === 'object' && rest.target && fallbackQuery && !rest.target.aiTarget
          ? { ...rest.target, aiTarget: fallbackQuery }
          : rest.target;
      return { ...rest, target };
    });

    if (this.activeEngine) {
      this.activeEngine.destroy();
      this.activeEngine = null;
    }

    const { WalkLoomEngine } = await import('@walkloom/core');
    if (this.destroyed || token !== this.activeRunToken) return;

    const engine = new WalkLoomEngine({
      behavior: { scrollBehavior: 'smooth', targetTimeout: 5000 },
      ...this.options.engineConfig,
      id: match.intent?.id ?? 'navigator-goal',
      steps: engineSteps,
    });
    this.activeEngine = engine;
    this.activeSegmentStart = startIdx;

    if (this.options.onAttachEngine) {
      await this.options.onAttachEngine(engine);
      if (this.destroyed || token !== this.activeRunToken) return;
    }

    engine.on('step:show', ({ stepIndex }) => {
      if (token !== this.activeRunToken) return;
      const globalIdx = this.activeSegmentStart + stepIndex;
      this.persistGoal(match, globalIdx);
      this.setState({
        status: 'navigating',
        match,
        currentStepIndex: globalIdx,
        totalSteps: match.steps.length,
      });
    });

    engine.on('tour:complete', () => {
      if (token !== this.activeRunToken || this.destroyed) return;
      const nextIdx = startIdx + segmentSteps.length;
      if (nextIdx >= match.steps.length) {
        this.completeGoal(match);
      } else {
        void this.runSegmentFrom(match, nextIdx, token);
      }
    });

    engine.on('tour:skip', () => {
      if (token !== this.activeRunToken || this.destroyed) return;
      this.clearPersisted();
      this.setState({
        status: 'idle',
        match: null,
        currentStepIndex: 0,
        totalSteps: 0,
      });
    });

    await engine.start(0, { ignorePersistence: true });
  }

  private completeGoal(match: NavigatorMatchResult): void {
    this.teardownActiveEngine();
    this.clearPersisted();
    this.options.onTelemetry?.({
      type: 'assistant:goal-completed',
      intentId: match.intent?.id,
      title: match.title,
      stepsCompleted: match.steps.length,
    });
    this.setState({
      status: 'completed',
      match,
      currentStepIndex: Math.max(0, match.steps.length - 1),
      totalSteps: match.steps.length,
    });
  }

  private teardownActiveEngine(): void {
    this.unsubscribeRoute?.();
    this.unsubscribeRoute = null;
    this.unregisterFallback?.();
    this.unregisterFallback = null;
    if (this.activeEngine) {
      this.activeEngine.destroy();
      this.activeEngine = null;
    }
  }

  private persistGoal(match: NavigatorMatchResult, stepIndex: number): void {
    if (!this.persistKey || typeof sessionStorage === 'undefined') return;
    try {
      sessionStorage.setItem(this.persistKey, JSON.stringify({ match, stepIndex }));
    } catch {
      /* storage unavailable */
    }
  }

  private clearPersisted(): void {
    if (!this.persistKey || typeof sessionStorage === 'undefined') return;
    try {
      sessionStorage.removeItem(this.persistKey);
    } catch {
      /* ignore */
    }
  }

  private restorePersisted(): void {
    if (!this.persistKey || typeof sessionStorage === 'undefined') return;
    try {
      const raw = sessionStorage.getItem(this.persistKey);
      if (!raw) return;
      const parsed = JSON.parse(raw) as { match?: NavigatorMatchResult; stepIndex?: number };
      if (parsed.match?.steps?.length) {
        const idx = Math.max(0, Math.min(parsed.stepIndex ?? 0, parsed.match.steps.length - 1));
        this.state = {
          status: 'navigating',
          match: parsed.match,
          currentStepIndex: idx,
          totalSteps: parsed.match.steps.length,
        };
      }
    } catch {
      /* ignore corrupted state */
    }
  }

  private waitMicrotaskFrame(): Promise<void> {
    if (typeof requestAnimationFrame === 'function') {
      return new Promise((r) => requestAnimationFrame(() => r()));
    }
    return Promise.resolve();
  }

  private setState(next: NavigatorState): void {
    this.state = next;
    const snap = this.getState();
    for (const listener of this.listeners) listener(snap);
  }
}

export function createNavigator(options: NavigatorOptions = {}): NavigatorRuntime {
  return new NavigatorRuntime(options);
}
