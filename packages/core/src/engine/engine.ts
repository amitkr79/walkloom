import type {
  WalkLoomConfig,
  TourState,
  TourStatus,
  TourEndReason,
  ResolvedStep,
  StepConfig,
  TargetConfig,
  TourProgress,
  SpotlightConfig,
  PositionConfig,
  ComputedPosition,
  VirtualElement,
  StepBehaviorOptions,
  TargetMissingCause,
} from '../types';
import { EventEmitter } from '../events/emitter';
import { waitForTarget, resolveTarget, isVisible } from '../targeting/resolver';
import { guardInteractions, resolveElements } from '../interaction';
import { computeStepPosition, createAutoUpdater } from '../positioning/position';
import { OverlayManager } from '../overlay/overlay';
import { scrollToElement } from '../scroll/scroll';
import { KeyboardManager } from '../keyboard/keyboard';
import { PersistenceManager, type TourProgressData } from '../storage/storage';
import { ActionWatcher, normalizeAction } from '../actions/action';
import { crossFrameAnchor, isCrossFrame, scrollDeepIntoView } from '../targeting/deep';
import {
  acquireTourLock,
  cancelLockWait,
  lockHolder,
  registerLockEvictor,
  releaseTourLock,
  replaceTourLock,
} from './tour-lock';

let tourIdCounter = 0;

/**
 * Installed by the WalkLoom DevTools extension before the app runs, so every
 * engine is discoverable without app changes. Absent in production pages.
 */
interface DevToolsHook {
  register(engine: WalkLoomEngine): void;
  unregister(engine: WalkLoomEngine): void;
}
const devtoolsHook = (): DevToolsHook | undefined =>
  (globalThis as { __WALKLOOM_DEVTOOLS_HOOK__?: DevToolsHook }).__WALKLOOM_DEVTOOLS_HOOK__;

function generateStepId(index: number): string {
  return `step-${index}`;
}

function resolveSteps(configs: StepConfig[]): ResolvedStep[] {
  return configs.map((config, index) => ({
    id: config.id ?? generateStepId(index),
    index,
    config,
    status: 'pending' as const,
    element: null,
    anchor: null,
    targetMethod: null,
  }));
}

function clampIndex(index: number, total: number): number {
  return Math.max(0, Math.min(index, total - 1));
}

const ANCHORLESS_TYPES: ReadonlySet<StepConfig['type']> = new Set(['modal', 'banner', 'slideout']);

function isAnchorlessType(type: StepConfig['type']): boolean {
  return ANCHORLESS_TYPES.has(type);
}

export class WalkLoomEngine {
  private config: WalkLoomConfig;
  private emitter: EventEmitter;
  private overlay: OverlayManager;
  private keyboard: KeyboardManager;
  private persistence: PersistenceManager;
  private state: TourState;
  private autoUpdateCleanup: (() => void) | null = null;
  private stepShowTimestamp = 0;
  private subscribers = new Set<(state: TourState) => void>();
  private previousFocusedElement: HTMLElement | null = null;
  private scrollLockCleanup: (() => void) | null = null;
  private autoAdvanceTimer: ReturnType<typeof setTimeout> | null = null;
  private navigationToken = 0;
  /** Watches for the interaction the current step is waiting on. */
  private actionWatcher: ActionWatcher | null = null;
  /** True while the current step's UI is shown (guards duplicate hide events). */
  private stepVisible = false;
  private snapshot: TourState | null = null;
  /** Aborts the target wait of a navigation that has been superseded. */
  private navAbort = new AbortController();
  /** Aborted when the current step hides; ends its guards, watchers and waits. */
  private stepAbort = new AbortController();
  private stepCleanups: Array<() => void> = [];
  private starting = false;
  private ending = false;
  /** Steps actually shown since the last start(); 0 at the end means the tour failed. */
  private shownThisRun = 0;
  /** Waiting for another tour to finish (see tour-lock). */
  private queued = false;
  /** Bumped by stop/skip/destroy so an in-flight start() abandons itself. */
  private startToken = 0;
  private destroyed = false;

  constructor(config: WalkLoomConfig) {
    this.config = {
      behavior: {},
      animation: {},
      locale: {},
      ...config,
    };

    const tourId = config.id ?? `tour-${++tourIdCounter}`;

    this.emitter = new EventEmitter({
      onHandlerError: (error, event) => this.reportError(error, { event, source: 'listener' }),
    });
    this.overlay = new OverlayManager(this.emitter, this.config.animation);
    this.keyboard = new KeyboardManager({
      enabled: this.config.behavior?.keyboardNavigation !== false,
      escapeToClose: this.config.behavior?.escapeToClose !== false,
      arrowNavigation: true,
      shortcuts: this.config.behavior?.keyboardShortcuts,
    });
    this.persistence = new PersistenceManager(this.config.persistence, this.config.version);

    this.state = {
      id: tourId,
      status: 'idle',
      currentStep: null,
      currentStepIndex: -1,
      steps: resolveSteps(config.steps),
      progress: { current: 0, total: config.steps.length, percentage: 0 },
      startedAt: null,
      completedAt: null,
    };

    this.setupOverlayClickHandler();
    this.validateSteps();
    devtoolsHook()?.register(this);
  }

  // ─── Public API ────────────────────────────────────────

  async start(fromStep = 0, options?: { ignorePersistence?: boolean }): Promise<void> {
    // Paused tours continue with resume(); a destroyed engine never restarts.
    const { status } = this.state;
    if (
      this.destroyed ||
      this.starting ||
      this.queued ||
      status === 'active' ||
      status === 'paused'
    )
      return;
    if (this.state.steps.length === 0) {
      // Reporting "completed" here inflated completion rates for empty tours.
      this.warn(`Tour "${this.state.id}" has no steps`, {
        reason: 'no-steps',
      });
      return;
    }

    const token = ++this.startToken;
    this.starting = true;
    try {
      if ((await this.config.onBeforeStart?.(this.getState())) === false) return;
      if (this.config.persistence?.resumeOnReturn && !options?.ignorePersistence) {
        const saved = await this.persistence.getProgress(this.state.id);
        if (saved && !saved.completed) {
          fromStep = saved.currentStepIndex;
        }
      }
    } finally {
      this.starting = false;
    }
    if (this.destroyed || token !== this.startToken || this.state.status === 'active') return;

    // One visible tour at a time (unless `concurrency: 'parallel'`).
    const concurrency = this.config.behavior?.concurrency ?? 'queue';
    if (concurrency !== 'parallel') {
      const evict = () => this.stop('replaced');
      if (concurrency === 'drop') {
        const holder = lockHolder();
        if (holder !== null && holder !== this) return;
        const lock = acquireTourLock(this, evict);
        if (lock !== true) return;
      } else if (concurrency === 'replace') {
        const acquired = await replaceTourLock(this, evict);
        if (!acquired) return;
        if (
          this.destroyed ||
          token !== this.startToken ||
          (this.state.status as TourStatus) === 'active'
        ) {
          releaseTourLock(this);
          return;
        }
        registerLockEvictor(this, evict);
      } else {
        const lock = acquireTourLock(this, evict);
        if (lock !== true) {
          this.queued = true;
          const holder = lockHolder() as WalkLoomEngine | null;
          this.emitter.emit('tour:queued', {
            tourId: this.state.id,
            behind: holder?.state.id ?? '',
          });
          const acquired = await lock;
          this.queued = false;
          if (!acquired) return;
          if (
            this.destroyed ||
            token !== this.startToken ||
            (this.state.status as TourStatus) === 'active'
          ) {
            releaseTourLock(this);
            return;
          }
          registerLockEvictor(this, evict);
        }
      }
    }

    this.previousFocusedElement =
      typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;

    this.setStatus('active');
    this.state.startedAt = Date.now();
    this.shownThisRun = 0;

    if (!this.config.headless) {
      this.overlay.show(this.config.overlay);
    }

    this.keyboard.attach({
      onNext: () => this.next(),
      onPrev: () => this.prev(),
      onClose: () => this.skip('escape'),
    });

    this.emitter.emit('tour:start', {
      tourId: this.state.id,
      totalSteps: this.state.steps.length,
    });

    this.config.onStart?.(this.getState());

    await this.navigate(fromStep);
  }

  /**
   * `force` bypasses a pending action, for callers that know better (a custom
   * UI with its own skip affordance). The default refuses and nudges, so a
   * user who presses Next without doing the thing is told, not advanced.
   */
  async next(options?: { force?: boolean }): Promise<void> {
    if (this.state.status !== 'active') return;

    if (!options?.force && this.isActionPending()) {
      this.nudge();
      return;
    }

    const nextIndex = this.state.currentStepIndex + 1;

    if (nextIndex >= this.state.steps.length) {
      await this.complete();
      return;
    }

    await this.navigate(nextIndex);
  }

  /**
   * True while the current step is waiting for the user to do something and
   * that action blocks Next.
   */
  isActionPending(): boolean {
    if (!this.actionWatcher?.pending) return false;
    const action = normalizeAction(this.state.currentStep?.config.action);
    return action?.blockNext !== false;
  }

  /**
   * Marks the current step's action as done without the user performing it —
   * for an app that already knows the user did the equivalent elsewhere.
   */
  advance(): void {
    this.actionWatcher?.satisfy();
  }

  /**
   * Signals that the user did the wrong thing, so the UI can draw attention to
   * the step. Emits `step:nudge`; the default UI shakes (or flashes under
   * reduced motion).
   */
  nudge(message?: string): void {
    const step = this.state.currentStep;
    if (!step) return;
    const action = normalizeAction(step.config.action);
    this.emitter.emit('step:nudge', {
      stepId: step.id,
      stepIndex: step.index,
      message: message ?? action?.hint,
    });
  }

  async prev(): Promise<void> {
    if (this.state.status !== 'active') return;
    if (this.state.currentStepIndex <= 0) return;

    const currentStep = this.state.currentStep;
    if (currentStep?.config.canGoBack === false) return;

    await this.navigate(this.state.currentStepIndex - 1);
  }

  /**
   * Jumps to a step by index. An index outside the tour is a caller bug: it is
   * reported through `onError` / `tour:error` and the tour stays where it is.
   */
  async goTo(index: number): Promise<void> {
    if (this.state.status !== 'active') return;
    const total = this.state.steps.length;
    if (!Number.isInteger(index) || index < 0 || index >= total) {
      this.warn(`goTo(${index}) is out of range`, {
        reason: 'step-out-of-range',
        index,
      });
      return;
    }
    await this.navigate(index);
  }

  /** Internal navigation: clamps, so a stale saved index lands on a real step. */
  private async navigate(index: number): Promise<void> {
    if (this.state.status !== 'active') return;

    const total = this.state.steps.length;
    if (total === 0) {
      await this.complete();
      return;
    }

    const requested = clampIndex(index, total);
    const direction: 1 | -1 = requested >= this.state.currentStepIndex ? 1 : -1;
    // Each navigation gets a token; any await that resumes after a newer
    // navigation started is stale and must abandon its work.
    const token = ++this.navigationToken;
    const isStale = () => token !== this.navigationToken || this.state.status !== 'active';

    const previous = this.state.currentStep;
    const target = this.state.steps[requested]!;
    if (previous && this.stepVisible && this.config.onBeforeStepChange) {
      this.emitter.emit('step:transition-pending', { from: previous, to: target });
      let allowed: void | boolean = false;
      try {
        allowed = await this.config.onBeforeStepChange(previous, target);
      } finally {
        if (token === this.navigationToken) {
          this.emitter.emit('step:transition-settled', {
            from: previous,
            to: target,
            allowed: allowed !== false,
          });
        }
      }
      if (isStale() || allowed === false) return;
    }

    this.navAbort.abort();
    this.navAbort = new AbortController();
    this.clearAutoAdvance();
    await this.hideCurrentStep();

    // Iterate (never recurse) over candidate steps in the travel direction,
    // skipping steps whose condition fails or whose target never appears.
    for (let i = requested; i >= 0 && i < total; i += direction) {
      const step = this.state.steps[i]!;
      if (!this.evaluateCondition(step.config.when)) continue;

      if (step.config.delay) {
        await new Promise((r) => setTimeout(r, step.config.delay));
        if (isStale()) return;
      }

      let cancelled = false;
      this.emitter.emit('step:before-show', {
        stepId: step.id,
        stepIndex: i,
        step,
        cancel: () => {
          cancelled = true;
        },
      });
      if ((await step.config.onBeforeShow?.(step)) === false) cancelled = true;
      if (isStale()) return;
      if (cancelled) {
        step.status = 'skipped';
        continue;
      }

      const element = await this.resolveStepElement(step);
      if (isStale()) return;
      if (element === undefined) {
        step.status = 'skipped';
        const policy = await this.missingPolicy(step, 'timeout');
        if (isStale()) return;
        if (policy === 'stay' && previous) {
          await this.showStep(previous, previous.element, previous.anchor);
          return;
        }
        if (policy === 'previous' && i > 0) {
          await this.navigate(i - 1);
          return;
        }
        continue;
      }

      await this.showStep(step, element, this.anchorFor(step, element));
      return;
    }

    // Ran off the end going forward: the tour is done, unless no step could be
    // shown at all (every target missing), which is a failure, not a completion.
    // Going backward with no eligible step: restore the step we left.
    if (direction === 1) {
      if (this.shownThisRun === 0 && this.state.steps.some((s) => s.status === 'skipped')) {
        await this.fail(
          new Error(`[WalkLoom] Tour "${this.state.id}" ended without showing any step`),
        );
      } else {
        await this.complete();
      }
    } else if (previous) {
      await this.showStep(previous, previous.element, previous.anchor);
    }
  }

  async skip(reason: TourEndReason = 'api'): Promise<void> {
    if (this.state.status !== 'active' && this.state.status !== 'paused') this.startToken++;
    if (this.queued) cancelLockWait(this);
    if (
      this.destroyed ||
      this.ending ||
      (this.state.status !== 'active' && this.state.status !== 'paused')
    )
      return;

    const canSkipCheck = this.state.currentStep;
    if (canSkipCheck?.config.canSkip === false) return;
    if (!(await this.confirmEnd(reason))) return;
    if (this.destroyed || (this.state.status !== 'active' && this.state.status !== 'paused'))
      return;

    const currentStep = this.state.currentStep;
    if (currentStep) {
      currentStep.status = 'skipped';
    }

    this.setStatus('skipped');
    await this.cleanup();

    this.emitter.emit('tour:skip', {
      tourId: this.state.id,
      atStep: this.state.currentStepIndex,
      reason,
    });

    if (currentStep) {
      this.config.onSkip?.(this.getState(), currentStep, reason);
    }

    await this.persistence.saveProgress({
      tourId: this.state.id,
      currentStepIndex: this.state.currentStepIndex,
      completedSteps: this.getCompletedStepIndices(),
      skippedSteps: this.getSkippedStepIndices(),
      startedAt: this.state.startedAt ?? Date.now(),
      lastActiveAt: Date.now(),
      completed: false,
      dismissed: true,
    });

    this.notifySubscribers();
  }

  async complete(): Promise<void> {
    if (
      this.destroyed ||
      this.ending ||
      (this.state.status !== 'active' && this.state.status !== 'paused')
    )
      return;
    if (!(await this.confirmEnd('done'))) return;
    if (this.destroyed || (this.state.status !== 'active' && this.state.status !== 'paused'))
      return;

    if (this.state.currentStep) {
      this.state.currentStep.status = 'completed';
    }

    this.state.completedAt = Date.now();
    this.setStatus('completed');
    await this.cleanup();

    const duration = this.state.completedAt - (this.state.startedAt ?? 0);

    this.emitter.emit('tour:complete', {
      tourId: this.state.id,
      duration,
      stepsCompleted: this.getCompletedStepIndices().length,
    });

    this.config.onComplete?.(this.getState());

    await this.persistence.saveProgress({
      tourId: this.state.id,
      currentStepIndex: this.state.currentStepIndex,
      completedSteps: this.getCompletedStepIndices(),
      skippedSteps: this.getSkippedStepIndices(),
      startedAt: this.state.startedAt ?? Date.now(),
      lastActiveAt: Date.now(),
      completed: true,
    });

    this.notifySubscribers();
  }

  pause(): void {
    if (this.state.status !== 'active') return;

    this.setStatus('paused');
    this.keyboard.detach();

    this.emitter.emit('tour:pause', {
      tourId: this.state.id,
      atStep: this.state.currentStepIndex,
    });

    this.notifySubscribers();
  }

  async resume(): Promise<void> {
    if (this.state.status !== 'paused') return;

    this.setStatus('active');

    this.keyboard.attach({
      onNext: () => this.next(),
      onPrev: () => this.prev(),
      onClose: () => this.skip('escape'),
    });

    this.emitter.emit('tour:resume', {
      tourId: this.state.id,
      atStep: this.state.currentStepIndex,
    });

    this.notifySubscribers();
  }

  /**
   * Ends the tour quietly: hides it without recording a completion or skip
   * (no `tour:complete`/`tour:skip`, nothing persisted). Status returns to
   * `idle`, so it can start again. Used when another tab finishes the tour.
   */
  async stop(reason: TourEndReason = 'api'): Promise<void> {
    this.startToken++;
    if (this.queued) cancelLockWait(this);
    if (this.state.status !== 'active' && this.state.status !== 'paused') return;
    this.setStatus('idle');
    await this.cleanup(false);
    this.emitter.emit('tour:stop', { tourId: this.state.id, reason });
    this.notifySubscribers();
  }

  /** One-off highlight of a single element without authoring a full tour. */
  async highlight(
    target: string | TargetConfig | HTMLElement,
    options: Partial<Omit<StepConfig, 'target'>> = {},
  ): Promise<void> {
    const resolvedTarget: string | TargetConfig =
      typeof target === 'object' && target !== null && 'nodeType' in target
        ? { element: target }
        : typeof target === 'string' && /^[#.\[]/.test(target)
          ? { tour: target, selector: target }
          : target;
    await this.setSteps([
      {
        id: 'highlight',
        type: 'tooltip',
        ...options,
        target: resolvedTarget,
      },
    ]);
    await this.start(0, { ignorePersistence: true });
  }

  /** Replaces all steps; stops quietly (`'replaced'`) if currently running. */
  async setSteps(steps: StepConfig[]): Promise<void> {
    if (this.destroyed) return;
    if (this.state.status === 'active' || this.state.status === 'paused') {
      await this.stop('replaced');
    }
    this.config = { ...this.config, steps: [...steps] };
    this.state.steps = resolveSteps(steps);
    this.validateSteps();
    this.state.currentStep = null;
    this.state.currentStepIndex = -1;
    this.state.startedAt = null;
    this.state.completedAt = null;
    this.state.progress = { current: 0, total: steps.length, percentage: 0 };
    this.setStatus('idle');
    releaseTourLock(this);
    this.notifySubscribers();
  }

  /** Patches a step config (defaults to current step); refreshes live if showing. */
  updateStep(
    patch: Partial<StepConfig>,
    stepIndexOrId: number | string = this.state.currentStepIndex,
  ): boolean {
    if (this.destroyed) return false;
    const step =
      typeof stepIndexOrId === 'number'
        ? this.state.steps[stepIndexOrId]
        : this.state.steps.find((s) => s.id === stepIndexOrId);
    if (!step) return false;

    step.config = { ...step.config, ...patch };
    this.config.steps[step.index] = step.config;
    if (this.stepVisible && this.state.currentStep === step) {
      if (patch.target !== undefined) {
        const hit = resolveTarget(step.config.target!, undefined, step.id);
        if (hit) {
          step.element = hit.element;
          step.anchor = this.anchorFor(step, hit.element);
          step.targetMethod = hit.method;
        }
      }
      this.applyStepOverlay(step, step.element, step.anchor);
      if (patch.action !== undefined) this.startStepAction(step);
      this.emitter.emit('step:update', { stepId: step.id, stepIndex: step.index, step });
    }
    this.notifySubscribers();
    return true;
  }

  /** Re-measures overlay spotlight and notifies active UI to reposition. */
  refresh(): void {
    if (this.destroyed || this.state.status !== 'active' || !this.stepVisible) return;
    const step = this.state.currentStep;
    if (!step) return;
    if (step.config.target && (!step.element || !step.element.isConnected)) {
      const hit = resolveTarget(step.config.target, undefined, step.id);
      if (hit) {
        step.element = hit.element;
        step.anchor = this.anchorFor(step, hit.element);
        step.targetMethod = hit.method;
      }
    }
    this.applyStepOverlay(step, step.element, step.anchor);
    this.emitter.emit('step:update', { stepId: step.id, stepIndex: step.index, step });
    this.notifySubscribers();
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.startToken++;
    cancelLockWait(this);
    // Every public method checks the status, so idle makes them all no-ops.
    if (this.state.status === 'active' || this.state.status === 'paused') this.setStatus('idle');
    void this.cleanup(false);

    this.emitter.emit('tour:destroy', { tourId: this.state.id });
    devtoolsHook()?.unregister(this);
    this.emitter.removeAllListeners();
    this.subscribers.clear();
    this.overlay.destroy();
    this.keyboard.destroy();
  }

  // ─── State Access ──────────────────────────────────────

  /**
   * Immutable snapshot of the tour state. The same object is returned until
   * the state changes, so it is safe for `useSyncExternalStore` and other
   * identity-based change detection.
   */
  getState(): TourState {
    this.snapshot ??= Object.freeze({
      ...this.state,
      steps: this.state.steps.map((s) => ({ ...s })),
      currentStep: this.state.currentStep ? { ...this.state.currentStep } : null,
      progress: { ...this.state.progress },
    });
    return this.snapshot;
  }

  /** The config this tour was created with. */
  getConfig(): Readonly<WalkLoomConfig> {
    return this.config;
  }

  /** Progress saved by a previous session, or null (requires `persistence.enabled`). */
  getSavedProgress(): Promise<TourProgressData | null> {
    return this.persistence.getProgress(this.state.id);
  }

  get isActive(): boolean {
    return this.state.status === 'active';
  }

  get isPaused(): boolean {
    return this.state.status === 'paused';
  }

  get isCompleted(): boolean {
    return this.state.status === 'completed';
  }

  get currentStep(): ResolvedStep | null {
    return this.state.currentStep;
  }

  get progress(): TourProgress {
    return { ...this.state.progress };
  }

  subscribe(callback: (state: TourState) => void): () => void {
    this.subscribers.add(callback);
    return () => {
      this.subscribers.delete(callback);
    };
  }

  // ─── Event API ─────────────────────────────────────────

  on: EventEmitter['on'] = (event, handler) => this.emitter.on(event, handler);
  once: EventEmitter['once'] = (event, handler) => this.emitter.once(event, handler);
  off: EventEmitter['off'] = (event, handler) => this.emitter.off(event, handler);
  /** Every event, with its name (used by DevTools and loggers). */
  onAny: EventEmitter['onAny'] = (handler) => this.emitter.onAny(handler);

  // ─── Positioning (for headless consumers) ──────────────

  async computePosition(
    floating: HTMLElement,
    config?: PositionConfig,
    arrowEl?: HTMLElement,
  ): Promise<ComputedPosition | null> {
    const target = this.state.currentStep?.anchor;
    if (!target) return null;

    return computeStepPosition(
      target,
      floating,
      config ?? {
        placement: this.state.currentStep?.config.placement,
        ...this.state.currentStep?.config.position,
      },
      arrowEl,
    );
  }

  startAutoUpdate(
    floating: HTMLElement,
    onUpdate: (pos: ComputedPosition) => void,
    config?: PositionConfig,
    arrowEl?: HTMLElement,
  ): () => void {
    const target = this.state.currentStep?.anchor;
    if (!target) return () => {};

    return createAutoUpdater(
      target,
      floating,
      onUpdate,
      config ?? {
        placement: this.state.currentStep?.config.placement,
        ...this.state.currentStep?.config.position,
      },
      arrowEl,
    );
  }

  getOverlay(): OverlayManager {
    return this.overlay;
  }

  // ─── Internal ──────────────────────────────────────────

  /**
   * Resolves the step's anchor. Returns `null` for anchorless steps and
   * `undefined` when a required target could not be found (step is skipped).
   */
  private async resolveStepElement(step: ResolvedStep): Promise<HTMLElement | null | undefined> {
    const { target } = step.config;
    if (typeof target === 'object' && target.virtual) {
      step.targetMethod = 'virtual';
      return null;
    }
    if (target === undefined || target === '') {
      if (isAnchorlessType(step.config.type)) {
        step.targetMethod = null;
        return null;
      }
      this.reportError(
        new Error(
          `[WalkLoom] Step "${step.id}" has no target. Only modal, banner and slideout steps may omit it.`,
        ),
        { stepId: step.id, stepIndex: step.index },
      );
      return undefined;
    }

    // Platform adapter provides its own target resolution (e.g. React Native
    // view-ref registry). The returned value may not be a real HTMLElement on
    // non-web platforms, but the engine only passes it to scrollTo/measure and
    // stores it on ResolvedStep — it never calls DOM methods on it directly
    // when headless: true.
    if (this.config.platform?.resolveTarget) {
      const signal = this.navAbort.signal;
      const resolved = await this.pollPlatformTarget(step, signal);
      if (signal.aborted) return undefined;
      if (resolved) {
        step.targetMethod = 'element';
        return resolved as HTMLElement;
      }
      this.reportError(
        new Error(`[WalkLoom] Platform adapter could not resolve target for step "${step.id}".`),
        { stepId: step.id, stepIndex: step.index },
      );
      return undefined;
    }

    try {
      const result = await this.waitForStepTarget(step, this.navAbort.signal, true);
      step.targetMethod = result.method;
      return result.element;
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return undefined;
      this.reportError(err instanceof Error ? err : new Error(String(err)), {
        stepId: step.id,
        stepIndex: step.index,
      });
      return undefined;
    }
  }

  /**
   * Retries `platform.resolveTarget` until `targetTimeout` (as the DOM path does), so
   * a view that mounts a moment after navigation is still found. Null on timeout/abort.
   */
  private async pollPlatformTarget(step: ResolvedStep, signal: AbortSignal): Promise<unknown> {
    const resolve = this.config.platform!.resolveTarget!;
    const deadline = Date.now() + (this.config.behavior?.targetTimeout ?? 5000);
    const interval = this.config.behavior?.targetRetryInterval ?? 200;
    let waiting = false;
    for (;;) {
      try {
        const found = resolve(step.config.target!);
        if (found) return found;
      } catch {
        // adapter threw: treat as not found yet
      }
      const left = deadline - Date.now();
      if (signal.aborted || left <= 0) return null;
      if (!waiting) {
        waiting = true;
        this.opt(step, 'onWaitingForTarget')?.(step, signal);
      }
      await new Promise((r) => setTimeout(r, Math.min(interval, left)));
    }
  }

  /** `waitForTarget` for a step, with `onWaitingForTarget` and abort wiring. */
  private async waitForStepTarget(
    step: ResolvedStep,
    signal: AbortSignal,
    report: boolean,
    timeout = this.config.behavior?.targetTimeout ?? 5000,
  ) {
    const wait = new AbortController();
    const stop = () => wait.abort();
    signal.addEventListener('abort', stop);
    try {
      return await waitForTarget(step.config.target!, {
        timeout,
        interval: this.config.behavior?.targetRetryInterval ?? 200,
        emitter: report ? this.emitter : undefined,
        stepId: step.id,
        signal: wait.signal,
        onWait: () => this.opt(step, 'onWaitingForTarget')?.(step, wait.signal),
      });
    } finally {
      wait.abort();
      signal.removeEventListener('abort', stop);
    }
  }

  /** A step option, falling back to the tour-wide value in `behavior`. */
  private opt<K extends keyof StepBehaviorOptions>(
    step: ResolvedStep,
    key: K,
  ): StepBehaviorOptions[K] {
    return step.config[key] ?? this.config.behavior?.[key];
  }

  /** Resolves `onTargetMissing` to a policy; a throwing handler falls back to skip. */
  private async missingPolicy(
    step: ResolvedStep,
    cause: TargetMissingCause,
  ): Promise<'skip' | 'stay' | 'previous'> {
    const policy = this.opt(step, 'onTargetMissing') ?? 'skip';
    if (typeof policy !== 'function') return policy;
    try {
      return (await policy({ step, cause })) ?? 'stay';
    } catch (err) {
      this.reportError(err instanceof Error ? err : new Error(String(err)), { stepId: step.id });
      return 'skip';
    }
  }

  /** Spotlight, click-through, allowed elements and page interaction for a step. */
  private applyStepOverlay(
    step: ResolvedStep,
    element: HTMLElement | null,
    anchor: HTMLElement | VirtualElement | null,
  ): void {
    if (this.config.headless) return;
    const spotlightConfig = this.resolveSpotlightConfig(step.config.spotlight);
    if (anchor && spotlightConfig.enabled !== false) {
      this.overlay.spotlight(anchor, spotlightConfig);
      if (element && !this.blockMode(step)) {
        this.overlay.setClickThrough(element, spotlightConfig.padding ?? 8);
      }
    } else {
      this.overlay.clearSpotlight();
    }
    const allowed = this.opt(step, 'allowedElements');
    this.overlay.setAllowedElements(allowed ? () => resolveElements(allowed) : null);
    this.overlay.setPageInteraction(!!this.opt(step, 'allowPageInteraction'));
  }

  private blockMode(step: ResolvedStep): boolean | 'clicks' {
    return (
      this.opt(step, 'blockTargetInteraction') ??
      (this.config.behavior?.allowInteractionWithHighlighted === false ? 'clicks' : false)
    );
  }

  /**
   * Keeps the step attached to its target while it is shown. A target that is
   * replaced (framework re-render) is re-resolved and swapped in place; one
   * that disappears advances (`waitForRemoved`), waits to come back, or falls
   * to `onTargetMissing`.
   */
  private watchTarget(step: ResolvedStep, element: HTMLElement): void {
    const { target, waitForRemoved } = step.config;
    if (!target || this.config.platform?.resolveTarget || isCrossFrame(element)) return;
    if (typeof MutationObserver === 'undefined') return;

    const signal = this.stepAbort.signal;
    const removalDeadline =
      waitForRemoved === undefined ? -1 : Date.now() + Math.max(0, waitForRemoved);
    let frame: number | null = null;
    let busy = false;

    const check = () => {
      frame = null;
      if (busy || signal.aborted) return;
      if (step.element && isVisible(step.element)) return;
      const found = resolveTarget(target, undefined, step.id)?.element;
      if (found) {
        this.swapTarget(step, found);
        return;
      }
      busy = true;
      void this.handleTargetLost(step, signal, Date.now() <= removalDeadline).finally(() => {
        busy = false;
      });
    };
    // A ResizeObserver on the target catches what no mutation reports: a media
    // query, `:hover` or sibling selector setting `display: none` collapses its
    // box. It follows the target across re-render swaps.
    const resized =
      typeof ResizeObserver === 'function' ? new ResizeObserver(() => schedule()) : null;
    let observed: HTMLElement | null = null;
    const schedule = () => {
      if (step.element !== observed) {
        if (observed) resized?.unobserve(observed);
        observed = step.element;
        if (observed) resized?.observe(observed);
      }
      if (frame === null && !signal.aborted) frame = requestAnimationFrame(check);
    };

    // A detached target is handled in the observer's microtask, before the
    // browser renders or Floating UI measures the dead node, so a re-render
    // swap never shows a frame of hidden or misplaced UI. Otherwise only a
    // class/style/hidden change on the target or an ancestor can hide it:
    // mutations elsewhere (a ticking clock, a live feed) trigger no work.
    const observer = new MutationObserver((records) => {
      const el = step.element;
      if (el && !el.isConnected) check();
      else if (!el || records.some((r) => r.type === 'attributes' && r.target.contains(el))) {
        schedule();
      }
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['style', 'class', 'hidden'],
    });
    schedule();
    // What neither observer sees (opacity or visibility set by a stylesheet
    // alone, mutations inside shadow roots) is caught by a slow safety-net
    // poll, which also rests while the tab is hidden.
    const poll = setInterval(
      () => document.visibilityState !== 'hidden' && schedule(),
      Math.max(this.config.behavior?.targetRetryInterval ?? 200, resized ? 1000 : 200),
    );
    this.stepCleanups.push(() => {
      observer.disconnect();
      resized?.disconnect();
      clearInterval(poll);
      if (frame !== null) cancelAnimationFrame(frame);
    });
  }

  private async handleTargetLost(
    step: ResolvedStep,
    signal: AbortSignal,
    advance: boolean,
  ): Promise<void> {
    if (advance) {
      void this.next({ force: true });
      return;
    }
    const comeBack = async (timeout?: number) => {
      try {
        const { element } = await this.waitForStepTarget(step, signal, false, timeout);
        if (!signal.aborted) this.swapTarget(step, element);
        return true;
      } catch {
        return false;
      }
    };
    if ((await comeBack()) || signal.aborted) return;

    const policy = await this.missingPolicy(step, 'removed');
    if (signal.aborted) return;
    if (policy === 'skip') {
      void this.next({ force: true });
    } else if (policy === 'previous' && step.index > 0 && step.config.canGoBack !== false) {
      void this.prev();
    } else {
      await comeBack(2 ** 31 - 1);
    }
  }

  private swapTarget(step: ResolvedStep, element: HTMLElement): void {
    const oldElement = step.element;
    if (!oldElement || oldElement === element) return;
    step.element = element;
    step.anchor = this.anchorFor(step, element);
    this.applyStepOverlay(step, element, step.anchor);
    this.emitter.emit('target:changed', { stepId: step.id, oldElement, newElement: element });
    this.notifySubscribers();
  }

  /**
   * What the overlay and tooltip position against.
   *
   * An element inside an iframe reports coordinates in *its own* viewport, so
   * using it directly would draw the spotlight in the wrong place. Those get
   * a live virtual anchor that maps the rect up through the frame chain,
   * while `step.element` stays the real node so interactions still target it.
   */
  private anchorFor(
    step: ResolvedStep,
    element: HTMLElement | null,
  ): HTMLElement | VirtualElement | null {
    if (!element) return this.virtualAnchor(step);
    return isCrossFrame(element) ? crossFrameAnchor(element) : element;
  }

  private virtualAnchor(step: ResolvedStep): VirtualElement | null {
    const { target } = step.config;
    return typeof target === 'object' ? (target.virtual ?? null) : null;
  }

  private async showStep(
    step: ResolvedStep,
    element: HTMLElement | null,
    anchor: HTMLElement | VirtualElement | null,
  ): Promise<void> {
    step.element = element;
    step.anchor = anchor;
    step.status = 'active';
    this.stepVisible = true;

    const prevStep = this.state.currentStep;
    this.state.currentStep = step;
    this.state.currentStepIndex = step.index;
    this.updateProgress();

    if (element && step.config.scrollIntoView !== false) {
      const siv =
        typeof step.config.scrollIntoView === 'object' ? step.config.scrollIntoView : undefined;
      const behavior = siv?.behavior ?? this.config.behavior?.scrollBehavior ?? 'smooth';
      const padding = siv?.padding ?? this.config.behavior?.scrollPadding ?? 80;
      if (this.config.platform?.scrollTo) {
        await this.config.platform.scrollTo(element, {
          behavior: behavior === 'none' ? 'instant' : behavior,
          padding,
        });
      } else if (this.config.platform?.resolveTarget) {
        // Platform targets (e.g. React Native views) aren't DOM nodes: without an
        // adapter scrollTo there is nothing safe to scroll.
      } else if (isCrossFrame(element)) {
        scrollDeepIntoView(element, behavior === 'none' ? 'instant' : behavior);
      } else {
        await scrollToElement(element, {
          behavior,
          padding,
          ...(siv?.block ? { block: siv.block } : {}),
          ...(siv?.inline ? { inline: siv.inline } : {}),
        });
      }
    }

    this.stepAbort = new AbortController();
    this.applyStepOverlay(step, element, anchor);
    this.stepCleanups.push(
      guardInteractions(step, {
        blockTargetInteraction: this.blockMode(step),
        onInteraction: this.opt(step, 'onInteraction'),
      }),
    );
    if (element) this.watchTarget(step, element);

    this.startStepAction(step);

    this.stepShowTimestamp = Date.now();
    this.shownThisRun++;

    this.emitter.emit('step:show', {
      stepId: step.id,
      stepIndex: step.index,
      element,
      step,
    });

    step.config.onShow?.(step);
    this.config.onStepChange?.(prevStep, step);

    await this.saveProgress();
    this.notifySubscribers();

    if (step.config.autoAdvance && step.config.autoAdvanceDelay) {
      this.autoAdvanceTimer = setTimeout(() => {
        this.autoAdvanceTimer = null;
        if (this.state.currentStep === step && this.state.status === 'active') {
          void this.next();
        }
      }, step.config.autoAdvanceDelay);
    }
  }

  /**
   * Arms the step's `action`, if it has one. The step then advances when the
   * user performs it rather than when they press Next.
   */
  private startStepAction(step: ResolvedStep): void {
    this.stopStepAction();
    const action = normalizeAction(step.config.action);
    if (!action) return;

    const token = this.navigationToken;
    const watcher = new ActionWatcher({
      step,
      action,
      emitter: this.emitter,
      onSatisfied: () => {
        // A slow `delay` must not advance a step the user has already left.
        if (token !== this.navigationToken || this.state.currentStep !== step) return;
        this.notifySubscribers();
        if (action.autoAdvance !== false) void this.next({ force: true });
      },
      onTimeout: () => {
        if (token !== this.navigationToken) return;
        this.notifySubscribers();
      },
    });
    this.actionWatcher = watcher;
    watcher.start();
  }

  private stopStepAction(): void {
    this.actionWatcher?.stop();
    this.actionWatcher = null;
  }

  private stopStepWatchers(): void {
    this.stepAbort.abort();
    for (const fn of this.stepCleanups.splice(0)) fn();
  }

  private clearAutoAdvance(): void {
    if (this.autoAdvanceTimer !== null) {
      clearTimeout(this.autoAdvanceTimer);
      this.autoAdvanceTimer = null;
    }
  }

  /** Ends a tour that could not show anything: status 'errored', progress untouched. */
  private async fail(error: Error): Promise<void> {
    this.reportError(error, { reason: 'no-step-shown' });
    this.setStatus('errored');
    await this.cleanup(false);
    this.notifySubscribers();
  }

  /** A configuration or API misuse: logged for the developer and reported. */
  private warn(message: string, context: Record<string, unknown>): void {
    console.warn(`[WalkLoom] ${message}`);
    this.reportError(new Error(`[WalkLoom] ${message}`), context);
  }

  /** Step ids key analytics, branching and `goTo`-by-id; they must be unique. */
  private validateSteps(): void {
    const seen = new Set<string>();
    for (const step of this.state.steps) {
      if (seen.has(step.id)) {
        this.warn(`Duplicate step id "${step.id}"`, {
          reason: 'duplicate-step-id',
          stepId: step.id,
        });
      }
      seen.add(step.id);
    }
  }

  private reportError(error: Error, context: Record<string, unknown>): void {
    this.emitter.emit('tour:error', { tourId: this.state.id, error, context });
    this.config.onError?.(error, context);
  }

  /** `completeStep` false: hide without recording the step as completed. */
  private async hideCurrentStep(completeStep = true): Promise<void> {
    const current = this.state.currentStep;
    if (!current || !this.stepVisible) return;
    this.stepVisible = false;

    const dwellTime = Date.now() - this.stepShowTimestamp;

    this.stopStepAction();
    this.stopStepWatchers();
    this.autoUpdateCleanup?.();
    this.autoUpdateCleanup = null;

    this.emitter.emit('step:hide', {
      stepId: current.id,
      stepIndex: current.index,
      duration: dwellTime,
    });

    if (!completeStep) {
      current.config.onHide?.(current);
      return;
    }
    if (current.status === 'active') {
      current.status = 'completed';
    }
    this.emitter.emit('step:complete', {
      stepId: current.id,
      stepIndex: current.index,
      dwellTime,
    });

    current.config.onHide?.(current);
  }

  private async cleanup(completeStep = true): Promise<void> {
    this.navigationToken++;
    this.navAbort.abort();
    this.clearAutoAdvance();
    await this.hideCurrentStep(completeStep);

    this.overlay.hide();
    this.keyboard.detach();

    this.scrollLockCleanup?.();
    this.scrollLockCleanup = null;

    if (this.previousFocusedElement) {
      this.previousFocusedElement.focus();
      this.previousFocusedElement = null;
    }

    // Release the global lock AFTER overlay.hide() and teardown finish so
    // the next tour can never mount an overlay while this one is still visible.
    if (this.state.status !== 'active' && this.state.status !== 'paused') {
      releaseTourLock(this);
    }
  }

  private setStatus(status: TourStatus): void {
    this.state.status = status;
    this.snapshot = null;
    this.emitter.emit('state:change', { state: this.getState() });
  }

  private updateProgress(): void {
    this.snapshot = null;
    const current = this.state.currentStepIndex + 1;
    const total = this.state.steps.length;
    this.state.progress = {
      current,
      total,
      percentage: Math.round((current / total) * 100),
    };
  }

  private evaluateCondition(condition: StepConfig['when']): boolean {
    if (!condition) return true;

    const ctx = this.config.context ?? {};

    if (condition.custom) {
      return condition.custom(ctx);
    }

    if (condition.userRole) {
      const userRole = (ctx.user as Record<string, unknown> | undefined)?.role as
        string | undefined;
      if (userRole && !condition.userRole.includes(userRole)) return false;
    }

    if (condition.plan) {
      const userPlan = (ctx.user as Record<string, unknown> | undefined)?.plan as
        string | undefined;
      if (userPlan && !condition.plan.includes(userPlan)) return false;
    }

    return true;
  }

  private resolveSpotlightConfig(spotlight: StepConfig['spotlight']): SpotlightConfig {
    if (spotlight === false) return { enabled: false };
    if (spotlight === true || spotlight === undefined) return { enabled: true };
    return { enabled: true, ...spotlight };
  }

  private async confirmEnd(reason: TourEndReason): Promise<boolean> {
    if (!this.config.onBeforeEnd) return true;
    this.ending = true;
    try {
      return (await this.config.onBeforeEnd(reason, this.getState())) !== false;
    } catch (err) {
      this.reportError(err instanceof Error ? err : new Error(String(err)), { reason });
      return true;
    } finally {
      this.ending = false;
    }
  }

  private setupOverlayClickHandler(): void {
    this.emitter.on('overlay:click', () => {
      // Clicking the backdrop while the step is waiting for an interaction is
      // the classic "wrong thing": nudge rather than silently doing nothing.
      if (this.isActionPending()) {
        this.nudge();
        return;
      }
      const behavior = this.config.behavior?.overlayClickBehavior ?? 'none';
      switch (behavior) {
        case 'next':
          void this.next();
          break;
        case 'close':
          void this.skip('overlay');
          break;
        case 'none':
        default:
          break;
      }
    });
  }

  private async saveProgress(): Promise<void> {
    if (!this.config.persistence?.enabled) return;

    await this.persistence.saveProgress({
      tourId: this.state.id,
      currentStepIndex: this.state.currentStepIndex,
      completedSteps: this.getCompletedStepIndices(),
      skippedSteps: this.getSkippedStepIndices(),
      startedAt: this.state.startedAt ?? Date.now(),
      lastActiveAt: Date.now(),
      completed: false,
    });
  }

  private getCompletedStepIndices(): number[] {
    return this.state.steps.filter((s) => s.status === 'completed').map((s) => s.index);
  }

  private getSkippedStepIndices(): number[] {
    return this.state.steps.filter((s) => s.status === 'skipped').map((s) => s.index);
  }

  private notifySubscribers(): void {
    this.snapshot = null;
    const snapshot = this.getState();
    for (const sub of this.subscribers) {
      try {
        sub(snapshot);
      } catch (err) {
        console.error('[WalkLoom] Error in subscriber:', err);
      }
    }
  }
}
