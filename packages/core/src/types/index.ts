import type { VirtualElement } from '@floating-ui/dom';

export type { VirtualElement };

export type Placement =
  | 'top'
  | 'top-start'
  | 'top-end'
  | 'bottom'
  | 'bottom-start'
  | 'bottom-end'
  | 'left'
  | 'left-start'
  | 'left-end'
  | 'right'
  | 'right-start'
  | 'right-end'
  | 'auto';

export type StepType = 'tooltip' | 'modal' | 'slideout' | 'hotspot' | 'beacon' | 'banner';

export type AnimationType = 'fade' | 'slide' | 'scale' | 'flip' | 'none';

export type OverlayClickBehavior = 'next' | 'close' | 'none';
export type ScrollBehavior = 'smooth' | 'instant' | 'none';
export type StorageType = 'localStorage' | 'sessionStorage' | 'cookie' | 'custom';
export type TriggerType = 'manual' | 'auto' | 'event' | 'schedule' | 'element' | 'intent';
export type AIMode = 'static' | 'local' | 'cloud' | 'hybrid';

export type TourStatus = 'idle' | 'active' | 'paused' | 'completed' | 'skipped' | 'errored';

export type TourEndReason =
  'done' | 'close' | 'escape' | 'overlay' | 'replaced' | 'api' | (string & {});

export type StepFocusTarget = 'popover' | 'target' | 'none';

export type ScrollIntoViewOption =
  | false
  | {
      behavior?: ScrollBehavior;
      block?: ScrollLogicalPosition;
      inline?: ScrollLogicalPosition;
      padding?: number;
    };

export type StepStatus = 'pending' | 'active' | 'completed' | 'skipped';

export type TargetMethod =
  'tour' | 'selector' | 'role' | 'text' | 'testId' | 'ai' | 'element' | 'virtual';

export interface TargetConfig {
  tour?: string;
  selector?: string;
  role?: string;
  text?: string;
  testId?: string;
  aiTarget?: string;
  element?: HTMLElement | (() => HTMLElement | null);
  /**
   * Anchor to arbitrary coordinates instead of an element (canvas, maps,
   * charts). See `virtualElement()`. Takes precedence over other methods.
   */
  virtual?: VirtualElement;
  resolutionOrder?: TargetMethod[];
  /**
   * Search inside open shadow roots and same-origin iframes for this target.
   * Overrides the global `setDeepTargeting()` setting either way.
   */
  deep?: boolean;
}

/**
 * Everything a custom renderer needs to draw a step: the resolved target, the
 * step's place in the tour, and the navigation actions. Deliberately free of
 * any rendering concern, so the same contract serves a DOM renderer, a React
 * component and a React Native view.
 */
export interface StepRenderContext {
  step: ResolvedStep;
  /** Resolved target, or `null` for anchorless and virtual-anchor steps. */
  element: HTMLElement | null;
  /** What to position against: the element, or a virtual (coordinate) anchor. */
  anchor: HTMLElement | VirtualElement | null;
  index: number;
  total: number;
  isFirst: boolean;
  isLast: boolean;
  /** Resolved placement for this step, after the step's own overrides. */
  placement: Placement;
  next(): void;
  prev(): void;
  skip(): void;
  close(): void;
  goTo(index: number): void;
}

/**
 * Draws a step into `container`. Return a cleanup function to tear your
 * rendering down (unmount a React root, drop listeners) when the step hides.
 */
export type StepRenderer = (container: HTMLElement, ctx: StepRenderContext) => void | (() => void);

export interface SpotlightConfig {
  enabled?: boolean;
  padding?: number;
  borderRadius?: number;
  animation?: 'pulse' | 'morph' | 'none';
  shape?: 'rect' | 'circle' | 'ellipse' | 'blob' | 'handDrawnRect';
  /** Custom SVG path string for the cutout. Overrides `shape`. */
  cutoutPath?: string;
  /** Wobble options for `handDrawnRect` cutouts, or `false` for clean lines. */
  wobble?: { intensity?: number; seed?: number } | false;
}

export interface MediaConfig {
  type: 'image' | 'video' | 'lottie' | 'gif';
  src: string;
  alt?: string;
  autoplay?: boolean;
  thumbnail?: string;
  width?: number;
  height?: number;
}

/**
 * Makes a step wait for the user to actually do something before it advances,
 * instead of reading about it and pressing Next.
 */
export interface ActionConfig {
  /**
   * The interaction to wait for. The named kinds map to DOM events
   * (`hover` is `pointerenter`); any other string is used as the event name
   * verbatim, so custom app events work. `'none'` disables the action.
   */
  type:
    | 'click'
    | 'input'
    | 'change'
    | 'submit'
    | 'hover'
    | 'scroll'
    | 'custom'
    | 'none'
    | (string & {});
  /** Element the interaction must happen on. Defaults to the step's target. */
  target?: string;
  /** Only the element itself counts, not its descendants. */
  strict?: boolean;
  /** Extra condition on the event; return false to keep waiting. */
  when?: (event: Event, element: HTMLElement | null) => boolean;
  /** Element-only predicate. Kept for the original `validation` shape. */
  validation?: (element: HTMLElement) => boolean;
  /** Pause after the interaction before advancing, so the user sees the result. */
  delay?: number;
  /** Give up waiting after this long; emits `step:action-timeout`. */
  timeout?: number;
  /** Instruction shown in the step UI, e.g. "Click Export to continue". */
  hint?: string;
  /** Keep Next (and the keyboard shortcut) disabled until done. Default true. */
  blockNext?: boolean;
  /** Advance the tour as soon as the action happens. Default true. */
  autoAdvance?: boolean;
}

/**
 * A signal that the user needs help now, rather than a timer deciding for
 * them. Click- and intent-triggered tours complete far more often than
 * delay-triggered ones.
 */
export type IntentSignal =
  /** Pointer heads for the browser chrome: about to leave. */
  | 'exit-intent'
  /** Repeated clicks in one place: expected something to happen. */
  | 'rage-click'
  /** Hovers near a control without using it: unsure what it does. */
  | 'hesitation'
  /** Accumulated *active* time, excluding hidden tabs and idle stretches. */
  | 'dwell'
  /** Read this far down the page. */
  | 'scroll-depth'
  /** Their Nth visit. */
  | 'repeat-visit';

export interface IntentConfig {
  signal: IntentSignal;
  /** Element the signal is measured against (`hesitation`, `rage-click`). */
  target?: string | TargetConfig;
  /** `hesitation` hover time / `dwell` active time, in ms. */
  duration?: number;
  /** `dwell`: treat the user as idle after this long without input (15s). */
  idleAfter?: number;
  /** `hesitation`: how close to the target counts as hovering it, px (40). */
  radius?: number;
  /** `rage-click`: clicks needed (3)... */
  count?: number;
  /** ...within this window, ms (800). */
  window?: number;
  /** `repeat-visit`: fire from this visit onwards (2). */
  visit?: number;
  /** `scroll-depth`: fraction of the page read, 0-1 (0.6). */
  depth?: number;
}

export interface StepCondition {
  userRole?: string[];
  plan?: string[];
  custom?: (context: TourContext) => boolean;
}

export interface PositionConfig {
  placement?: Placement;
  strategy?: 'absolute' | 'fixed';
  offset?: number | { x: number; y: number };
  flip?: boolean;
  shift?: boolean;
  arrow?: boolean;
  boundary?: Element | 'viewport' | 'document';
  padding?: number;
  autoPlacement?: boolean;
}

/** Elements given as a selector, a node, a list of either, or a function returning them. */
export type ElementsInput =
  string | Element | Array<string | Element> | (() => Element | Element[] | null | undefined);

/** Why a step's target is missing: it never appeared, or it vanished mid-step. */
export type TargetMissingCause = 'timeout' | 'removed';

/**
 * What to do when a step's target is missing.
 * - `skip`: move on in the travel direction (`removed`: go to the next step).
 * - `stay`: `timeout` re-shows the step the user was on; `removed` keeps the
 *   step open and waits for the target to come back.
 * - `previous`: go to the step before the missing one.
 * A function decides per case; return a policy, or nothing if it navigated itself.
 */
export type TargetMissingPolicy =
  | 'skip'
  | 'stay'
  | 'previous'
  | ((ctx: {
      step: ResolvedStep;
      cause: TargetMissingCause;
    }) => 'skip' | 'stay' | 'previous' | void | Promise<'skip' | 'stay' | 'previous' | void>);

/**
 * Interaction control and target lifecycle. Set per step, or tour-wide in
 * `behavior` (the step's value wins).
 */
export interface StepBehaviorOptions {
  /**
   * Extra elements that stay clickable through the overlay, e.g. the dropdown
   * the target opens. Selectors and functions are re-resolved as the page changes.
   */
  allowedElements?: ElementsInput;
  /**
   * Make the highlighted target inert. `'clicks'` blocks pointer activation;
   * `true` also blocks Enter/Space while it has focus.
   */
  blockTargetInteraction?: boolean | 'clicks';
  /** Keep the overlay visible but let the whole page receive input. */
  allowPageInteraction?: boolean;
  /**
   * Called for each pointer/click and Enter/Space keydown that reaches the page
   * (not the tour UI) during the step. Return `false` to veto it: the event is
   * stopped before any app listener, including ones on `document` and `body`.
   */
  onInteraction?: (event: Event, step: ResolvedStep) => boolean | void;
  /** What to do when the target never appears or disappears mid-step. Default `'skip'`. */
  onTargetMissing?: TargetMissingPolicy;
  /**
   * Called when the engine starts waiting for a target that is not on the page
   * yet (or vanished mid-step). `signal` aborts when the wait ends for any
   * reason: found, timed out, or the user navigated away.
   */
  onWaitingForTarget?: (step: ResolvedStep, signal: AbortSignal) => void;
}

export interface StepConfig extends StepBehaviorOptions {
  id?: string;
  /**
   * Element to attach the step to. Optional for `modal`, `banner` and `slideout` steps,
   * which render without an anchor. Tooltip-style steps require a target.
   */
  target?: string | TargetConfig;
  title?: string;
  content?: string;
  type?: StepType;

  placement?: Placement;
  position?: PositionConfig;
  spotlight?: SpotlightConfig | boolean;
  media?: MediaConfig;
  action?: ActionConfig | ActionConfig['type'];
  when?: StepCondition;

  canGoBack?: boolean;
  canSkip?: boolean;
  showProgress?: boolean;
  /** Restrict which footer/chrome controls appear on this step (`['next', 'prev', 'close', 'skip']`). */
  showButtons?: Array<'next' | 'prev' | 'close' | 'skip'>;
  /** Extra CSS class(es) appended to the popover (`tooltip` or `modal`) root element. */
  popoverClass?: string;
  nextLabel?: string;
  prevLabel?: string;
  skipLabel?: string;

  delay?: number;
  autoAdvance?: boolean;
  autoAdvanceDelay?: number;
  /** Optional chapter label used by `@walkloom/ui/miniplayer` timeline scrubber. */
  chapter?: string;
  /** Optional estimated reading/completion time in seconds for Mini-player upfront display. */
  estimatedSeconds?: number;
  /** Optional voice narration overrides (`@walkloom/ui/voice` and `walkloom voice`). */
  voice?: {
    script?: string;
    url?: string;
    lang?: string;
    voice?: string;
  };
  /**
   * Adaptive pacing check: if true (or callback returns true) when reaching this
   * step, `@walkloom/ai` skips it as already known.
   */
  skipIfCompleted?: boolean | (() => boolean | Promise<boolean>);
  /** Which element receives focus when this step shows (default `'popover'`). */
  focus?: StepFocusTarget;
  /** Override tour scrolling for this step (`false` disables auto-scrolling). */
  scrollIntoView?: ScrollIntoViewOption;
  /**
   * Advance when the target disappears (e.g. a modal it points at closes),
   * watching for this many ms (`Infinity`: the whole step). A re-render that
   * replaces the node with a new match does not count as disappearing.
   */
  waitForRemoved?: number;

  data?: Record<string, unknown>;

  /**
   * Draw this step yourself instead of using the built-in components. The
   * container is positioned against the target for you (placement, flip and
   * shift still apply); everything inside it is yours.
   *
   * A tour-wide default can be set with `WalkLoomUIConfig.render`.
   */
  render?: StepRenderer;
  /**
   * Hook invoked after the built-in tooltip/modal DOM is rendered, letting you
   * augment or append custom buttons/badges without replacing the default UI.
   * Return an optional cleanup callback run when the step hides.
   */
  onPopoverRender?: (popover: HTMLElement, ctx: StepRenderContext) => void | (() => void);

  /** Return `false` to skip this step (it continues in the travel direction). */
  onBeforeShow?: (step: ResolvedStep) => void | boolean | Promise<void | boolean>;
  onShow?: (step: ResolvedStep) => void;
  onHide?: (step: ResolvedStep) => void;
  onInteract?: (step: ResolvedStep, event: Event) => void;
}

export interface ResolvedStep {
  id: string;
  index: number;
  config: StepConfig;
  status: StepStatus;
  /** Resolved anchor element; `null` for anchorless steps (modal, banner). */
  element: HTMLElement | null;
  /** What the UI positions against: `element`, or a virtual element. */
  anchor: HTMLElement | VirtualElement | null;
  targetMethod: TargetMethod | null;
}

export interface TourProgress {
  current: number;
  total: number;
  percentage: number;
}

export interface BehaviorConfig extends StepBehaviorOptions {
  scrollBehavior?: ScrollBehavior;
  scrollPadding?: number;
  overlayClickBehavior?: OverlayClickBehavior;
  keyboardNavigation?: boolean;
  escapeToClose?: boolean;
  closeOnOutsideClick?: boolean;
  /** `false` is the same as `blockTargetInteraction: 'clicks'`. */
  allowInteractionWithHighlighted?: boolean;
  disablePageScroll?: boolean;
  repositionOnScroll?: boolean;
  repositionOnResize?: boolean;
  observeTargetMutation?: boolean;
  targetTimeout?: number;
  targetRetryInterval?: number;
  /**
   * What happens when a tour starts while another is already running:
   * - `'queue'` (default): wait in FIFO order and start when the running tour ends.
   * - `'replace'`: evict the running tour and drop stale queued waiters (best for rapid tab/route switching).
   * - `'drop'`: silently ignore `start()` while another tour holds the lock.
   * - `'parallel'`: run alongside other tours.
   */
  concurrency?: 'queue' | 'replace' | 'drop' | 'parallel';
  /**
   * Replace the default keys per action, e.g. `{ next: ['ArrowRight', 'n'], close: ['Escape', 'Shift+Q'] }`.
   * Modifiers: `Ctrl`, `Alt`, `Shift`, `Meta`. An empty array disables the action.
   */
  keyboardShortcuts?: Partial<Record<'next' | 'prev' | 'close', string[]>>;
}

export interface OverlayConfig {
  /** Backdrop color (default: the theme's `--wl-color-overlay-bg`). */
  color?: string;
  /** Backdrop opacity, 0–1, applied on top of the color. */
  opacity?: number;
  /** Blurs the page behind the backdrop, in px (spotlighted targets stay sharp). */
  blur?: number;
}

export interface PersistenceConfig {
  enabled?: boolean;
  storage?: StorageType;
  key?: string;
  resumeOnReturn?: boolean;
  expiresAfter?: string;
  customStorage?: {
    get: (key: string) => Promise<string | null>;
    set: (key: string, value: string) => Promise<void>;
    remove: (key: string) => Promise<void>;
  };
}

export interface TriggerConfig {
  type?: TriggerType;
  auto?: {
    condition?: 'first-visit' | 'page-load' | 'idle' | 'custom';
    delay?: number;
    maxShows?: number;
    cooldown?: string;
    custom?: () => boolean | Promise<boolean>;
  };
  events?: {
    start?: string[];
    stop?: string[];
  };
  /**
   * Only fire while the current route matches. Strings match the pathname
   * (`*` = any characters, `:id` = one segment, trailing slash ignored);
   * RegExps test pathname + search + hash. Re-evaluated on every navigation.
   */
  route?: RoutePattern | RoutePattern[];
  /** `type: 'element'`: fire once this target is rendered, visible and on screen. */
  element?: string | TargetConfig;
  /** `type: 'intent'`: fire on a user-intent signal rather than a timer. */
  intent?: IntentConfig | IntentSignal;
  /** When several tours want to start at once, the highest priority wins (default 0). */
  priority?: number;
  /**
   * Where show counts, cooldowns and the enabled flag live. Default: localStorage,
   * shared by everyone using the browser. `scope` (e.g. a user id) namespaces the
   * keys, including intent visit counts; `storage` moves trigger state to your
   * backend so it follows the user across devices (the trigger arms once it loads).
   */
  state?: {
    scope?: string;
    storage?: TriggerStateStorage;
  };
}

/** Sync or async key/value store for trigger state (see `TriggerConfig.state`). */
export interface TriggerStateStorage {
  get(key: string): string | null | Promise<string | null>;
  set(key: string, value: string): void | Promise<void>;
}

export type RoutePattern = string | RegExp;

export interface BranchConfig {
  enabled?: boolean;
  branches?: Record<
    string,
    {
      condition: (context: TourContext) => boolean;
      steps: string[];
    }
  >;
  defaultBranch?: string;
}

export interface AnimationConfig {
  stepTransition?: AnimationType;
  spotlightTransition?: 'morph' | 'fade' | 'none';
  duration?: number;
  easing?: string;
  respectReducedMotion?: boolean;
}

export interface LocaleConfig {
  language?: string;
  rtl?: boolean;
  strings?: {
    next?: string;
    prev?: string;
    skip?: string;
    finish?: string;
    stepOf?: string;
    close?: string;
  };
}

export interface TourContext {
  user?: Record<string, unknown>;
  app?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface WalkLoomConfig {
  id?: string;
  version?: string;
  steps: StepConfig[];
  headless?: boolean;
  multiPage?: boolean;

  /**
   * Replace the engine's built-in web services (target resolution, scrolling,
   * measurement) with platform-specific implementations. This is the seam for
   * React Native and other non-DOM runtimes.
   *
   * Omitted methods fall through to the web defaults. On non-web platforms,
   * also set `headless: true` and supply `persistence.customStorage`.
   */
  platform?: PlatformAdapter;

  behavior?: BehaviorConfig;
  persistence?: PersistenceConfig;
  triggers?: TriggerConfig;
  overlay?: OverlayConfig;
  branching?: BranchConfig;
  animation?: AnimationConfig;
  locale?: LocaleConfig;
  context?: TourContext;

  theme?: string | Record<string, unknown>;

  /** Return `false` to cancel `start()`. */
  onBeforeStart?: (tour: TourState) => void | boolean | Promise<void | boolean>;
  /**
   * Runs before every navigation between steps (next, prev, goTo). Return
   * `false` to veto it and stay on the current step, e.g. until a form is valid.
   */
  onBeforeStepChange?: (
    from: ResolvedStep,
    to: ResolvedStep,
  ) => void | boolean | Promise<void | boolean>;
  /** Return `false` to cancel ending the tour (e.g. a leave confirmation dialog). */
  onBeforeEnd?: (
    reason: TourEndReason,
    tour: TourState,
  ) => void | boolean | Promise<void | boolean>;
  onStart?: (tour: TourState) => void;
  onComplete?: (tour: TourState) => void;
  onSkip?: (tour: TourState, step: ResolvedStep, reason?: TourEndReason) => void;
  onError?: (error: Error, context: Record<string, unknown>) => void;
  onStepChange?: (from: ResolvedStep | null, to: ResolvedStep) => void;
}

export interface TourState {
  id: string;
  status: TourStatus;
  currentStep: ResolvedStep | null;
  currentStepIndex: number;
  steps: ResolvedStep[];
  progress: TourProgress;
  startedAt: number | null;
  completedAt: number | null;
}

export interface ComputedPosition {
  x: number;
  y: number;
  placement: Placement;
  arrow?: { x?: number; y?: number };
  strategy: 'absolute' | 'fixed';
  /** The target is scrolled out of its clipping container; hide the floating UI. */
  referenceHidden?: boolean;
}

export interface OverlayState {
  visible: boolean;
  targetRect: DOMRect | null;
  spotlightPadding: number;
  spotlightBorderRadius: number;
}

/**
 * Screen-coordinate rectangle returned by {@link PlatformAdapter.measure}.
 */
export interface PlatformRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Pluggable platform services so the engine can run outside the browser DOM.
 *
 * On web the engine uses its built-in services (querySelector, scrollIntoView,
 * getBoundingClientRect). Supply a `PlatformAdapter` to replace them — for
 * example with React Native's `measureInWindow` and `ScrollView.scrollTo`.
 *
 * Every method is optional: omitted methods fall through to the web default.
 * On non-web platforms, pair this with `headless: true` to skip the DOM
 * overlay, and `persistence.customStorage` to replace localStorage.
 */
export interface PlatformAdapter {
  /**
   * Find the step target. Return `null` when not found (the engine retries
   * until `targetTimeout`). On web this wraps `querySelector`; on React
   * Native it checks a view-ref registry.
   *
   * The returned element is passed through to `scrollTo` and `measure` and
   * stored on `ResolvedStep.element`. On non-web platforms it may not be a
   * real `HTMLElement` — the engine never calls DOM methods on it when
   * `headless: true`.
   */
  resolveTarget?(target: string | TargetConfig): unknown | null;

  /**
   * Bring the target into view. Called with whatever `resolveTarget` returned.
   * On web: `scrollIntoView`. On RN: `ScrollView.scrollTo`.
   */
  scrollTo?(
    element: unknown,
    options?: { behavior?: 'smooth' | 'instant'; padding?: number },
  ): void | Promise<void>;

  /**
   * Measure the target's position and size in screen coordinates.
   * On web: `getBoundingClientRect`. On RN: `measureInWindow`.
   */
  measure?(element: unknown): PlatformRect | Promise<PlatformRect>;
}
