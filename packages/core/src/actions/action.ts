import type { ActionConfig, ResolvedStep } from '../types';
import type { EventEmitter } from '../events/emitter';
import { resolveTarget } from '../targeting/resolver';

/** Events we listen for on the document; anything else is used verbatim. */
const DEFAULT_EVENT: Record<string, string> = {
  click: 'click',
  input: 'input',
  change: 'change',
  submit: 'submit',
  hover: 'pointerenter',
  scroll: 'scroll',
};

export function normalizeAction(
  action: ActionConfig | ActionConfig['type'] | undefined,
): ActionConfig | null {
  if (!action) return null;
  const config = typeof action === 'string' ? ({ type: action } as ActionConfig) : action;
  return config.type === 'none' ? null : config;
}

/** The DOM event name an action listens for. */
export function actionEventName(action: ActionConfig): string {
  return DEFAULT_EVENT[action.type] ?? action.type;
}

export interface ActionWatchOptions {
  step: ResolvedStep;
  action: ActionConfig;
  emitter: EventEmitter;
  /** Called once the action is satisfied (after any `delay`). */
  onSatisfied: () => void;
  /** Called when `timeout` elapses without the action happening. */
  onTimeout?: () => void;
}

/**
 * Watches for the interaction a step is waiting on.
 *
 * The listener sits on the document in the capture phase so it still fires
 * when the app stops propagation on its own handlers, and it never calls
 * `preventDefault` — the user's real click must reach the real button, since
 * the whole point is that they perform the action rather than read about it.
 */
export class ActionWatcher {
  private detach: (() => void) | null = null;
  private timeoutTimer: ReturnType<typeof setTimeout> | null = null;
  private delayTimer: ReturnType<typeof setTimeout> | null = null;
  private satisfied = false;
  private readonly options: ActionWatchOptions;

  constructor(options: ActionWatchOptions) {
    this.options = options;
  }

  /** True while the step is still waiting for the user. */
  get pending(): boolean {
    return !this.satisfied;
  }

  start(): void {
    const { action, step } = this.options;
    const eventName = actionEventName(action);

    // `action.target` overrides the step's target, for "click the thing the
    // target just opened" flows.
    // Read the step's element per event: a re-rendered target is swapped in place.
    const fixed = action.target ? (resolveTarget(action.target)?.element ?? null) : undefined;

    const handler = (event: Event) => {
      if (this.satisfied) return;
      if (!this.matches(event, fixed === undefined ? step.element : fixed, action)) return;
      this.satisfy(event);
    };

    document.addEventListener(eventName, handler, { capture: true, passive: true });
    this.detach = () => document.removeEventListener(eventName, handler, { capture: true });

    if (action.timeout && action.timeout > 0) {
      this.timeoutTimer = setTimeout(() => {
        this.timeoutTimer = null;
        if (this.satisfied) return;
        this.options.emitter.emit('step:action-timeout', {
          stepId: step.id,
          stepIndex: step.index,
        });
        this.options.onTimeout?.();
      }, action.timeout);
    }
  }

  private matches(event: Event, scope: HTMLElement | null, action: ActionConfig): boolean {
    const node = event.target;
    if (scope) {
      if (!(node instanceof Node)) return false;
      // `strict` means the target itself, not a descendant — useful when the
      // target is a container and only its own activation should count.
      const hit = action.strict ? node === scope : scope === node || scope.contains(node);
      if (!hit) return false;
    }
    if (action.when && !action.when(event, scope)) return false;
    if (action.validation && scope && !action.validation(scope)) return false;
    return true;
  }

  /** Marks the action done, as if the user had performed it. */
  satisfy(event?: Event): void {
    if (this.satisfied) return;
    this.satisfied = true;
    this.clearListeners();

    const { step, emitter, action } = this.options;
    emitter.emit('step:action', { stepId: step.id, stepIndex: step.index, event: event ?? null });

    if (action.delay && action.delay > 0) {
      this.delayTimer = setTimeout(() => {
        this.delayTimer = null;
        this.options.onSatisfied();
      }, action.delay);
      return;
    }
    this.options.onSatisfied();
  }

  private clearListeners(): void {
    this.detach?.();
    this.detach = null;
    if (this.timeoutTimer !== null) {
      clearTimeout(this.timeoutTimer);
      this.timeoutTimer = null;
    }
  }

  stop(): void {
    this.clearListeners();
    if (this.delayTimer !== null) {
      clearTimeout(this.delayTimer);
      this.delayTimer = null;
    }
  }
}
