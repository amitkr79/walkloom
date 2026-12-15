import {
  actionEventName,
  announce,
  normalizeAction,
  resolveTarget,
  type ResolvedStep,
  type StepConfig,
  type WalkLoomEngine,
} from '@walkloom/core';
import { AdaptiveEngine, type AdaptiveRecommendation } from '../adaptive';
import { attachAdaptive, type AdaptiveRuntimeOptions } from '../adaptive-runtime';

export interface PacingSkipInfo {
  step: ResolvedStep;
  reason: 'already-completed' | 'expert-compressed';
  message: string;
}

export interface PacingDemoOffer {
  step: ResolvedStep;
  recommendation: AdaptiveRecommendation;
}

export interface AdaptivePacingOptions extends Omit<AdaptiveRuntimeOptions, 'adaptive'> {
  adaptive?: AdaptiveEngine;
  /** Initial step IDs whose required action was already completed in an earlier visit. */
  completedStepIds?: readonly string[];
  /** Track user interactions on step targets before the tour reaches them (default true). */
  skipCompletedActions?: boolean;
  /** Message surfaced/announced when skipping an already-known step. */
  alreadyKnownMessage?: string;
  /** Compress remaining optional/basic steps automatically once classified as expert/rushing (default true). */
  compressForExperts?: boolean;
  /** Show a brief accessible floating toast when auto-skipping a step (default false in headless/node unless DOM container exists). */
  showNoticeToast?: boolean;
  /** CSP nonce for toast styles if enabled. */
  nonce?: string;
  onStepSkipped?: (info: PacingSkipInfo) => void;
  onCompress?: (info: { compressedStepIds: string[]; keptStepIds: string[] }) => void;
  /** Called on hesitation/idle/rage-click when a demo / Ghost Cursor nudge is warranted. */
  onOfferDemo?: (offer: PacingDemoOffer) => void;
}

export interface CompletedActionTracker {
  isCompleted(stepId: string): boolean;
  markCompleted(stepId: string): void;
  getCompletedIds(): string[];
  dispose(): void;
}

/**
 * Watches configured action steps passively across the page so steps the user
 * has already done on their own can be skipped seamlessly later.
 */
export function trackCompletedActions(
  steps: readonly StepConfig[],
  initialIds: readonly string[] = [],
): CompletedActionTracker {
  const done = new Set<string>(initialIds);
  const disposers: Array<() => void> = [];

  if (typeof document !== 'undefined') {
    const grouped = new Map<
      string,
      Array<{
        stepId: string;
        targetInput: string | NonNullable<StepConfig['target']>;
        action: NonNullable<ReturnType<typeof normalizeAction>>;
      }>
    >();

    for (let i = 0; i < steps.length; i++) {
      const step = steps[i]!;
      const stepId = step.id ?? `step-${i}`;
      const action = normalizeAction(step.action);
      if (!action || action.type === 'none' || action.type === 'scroll') continue;

      const eventName = actionEventName(action);
      const targetInput = action.target ?? step.target;
      if (!targetInput) continue;

      const list = grouped.get(eventName) ?? [];
      list.push({ stepId, targetInput, action });
      grouped.set(eventName, list);
    }

    for (const [eventName, entries] of grouped) {
      const handler = (event: Event) => {
        const node = event.target instanceof Node ? event.target : null;
        if (!node) return;
        for (const { stepId, targetInput, action } of entries) {
          if (done.has(stepId)) continue;
          const resolved = resolveTarget(targetInput);
          if (!resolved) continue;
          const matches = action.strict
            ? node === resolved.element
            : resolved.element.contains(node);
          if (!matches) continue;
          if (action.when && !action.when(event, resolved.element)) continue;
          if (action.validation && !action.validation(resolved.element)) continue;
          done.add(stepId);
        }
      };

      document.addEventListener(eventName, handler, { capture: true, passive: true });
      disposers.push(() => document.removeEventListener(eventName, handler, true));
    }
  }

  return {
    isCompleted: (id) => done.has(id),
    markCompleted: (id) => void done.add(id),
    getCompletedIds: () => [...done],
    dispose: () => {
      for (const off of disposers.splice(0)) off();
    },
  };
}

function showSkipToast(message: string): void {
  if (typeof document === 'undefined' || !document.body) return;
  const toast = document.createElement('div');
  toast.className = 'walkloom-pacing-toast';
  toast.setAttribute('role', 'status');
  toast.textContent = message;
  toast.style.cssText =
    'position:fixed;bottom:20px;left:50%;transform:translateX(-50%);z-index:var(--wl-z-tooltip,99999);' +
    'padding:8px 14px;border-radius:999px;background:var(--wl-color-bg,#16181d);color:var(--wl-color-text,#fff);' +
    'border:1px solid var(--wl-color-border,rgba(255,255,255,.14));font:13px/1.3 var(--wl-font-family,system-ui,-apple-system,sans-serif);' +
    'box-shadow:0 8px 24px var(--wl-color-shadow,rgba(0,0,0,.2));pointer-events:none';
  document.body.appendChild(toast);
  setTimeout(() => toast.remove(), 2400);
}

/**
 * Computes which remaining steps after `currentIndex` can be compressed out for
 * fast/expert users while keeping important milestones and `dependsOn` chains intact.
 */
export function selectCompressedStepIds(
  steps: readonly ResolvedStep[],
  currentIndex: number,
  adaptive: AdaptiveEngine,
): Set<string> {
  const remaining = steps.slice(currentIndex + 1);
  if (remaining.length <= 1) return new Set();

  const cls = adaptive.getLastClassification() ?? adaptive.classifyOffline();
  const isExpert =
    cls.level === 'advanced' || cls.behavior === 'expert' || cls.behavior === 'rushing';
  if (!isExpert) return new Set();

  const skipSet = new Set<string>();
  const requiredDeps = new Set<string>();
  for (const s of remaining) {
    const keep =
      s.config.canSkip === false ||
      s.config.data?.important === true ||
      s.config.data?.difficulty !== 'basic';
    if (keep && Array.isArray(s.config.data?.dependsOn)) {
      for (const d of s.config.data.dependsOn) {
        if (typeof d === 'string') requiredDeps.add(d);
      }
    }
  }

  for (const s of remaining) {
    if (s.config.canSkip === false) continue;
    if (s.config.data?.important === true) continue;
    if (requiredDeps.has(s.id)) continue;
    if (s.config.data?.difficulty === 'basic' || cls.behavior === 'rushing') {
      if (s.config.data?.difficulty === 'basic' || !s.config.action) {
        skipSet.add(s.id);
      }
    }
  }

  return skipSet;
}

/**
 * Full §9 Adaptive Pacing layer:
 * 1. Skips steps the user already completed ("Nice — you already know this")
 * 2. Compresses remaining non-essential/basic steps for experts
 * 3. Surfaces struggle/hesitation demo offers & nudges
 */
export function attachAdaptivePacing(
  engine: WalkLoomEngine,
  options: AdaptivePacingOptions = {},
): {
  adaptive: AdaptiveEngine;
  completedTracker: CompletedActionTracker;
  compressRemaining: () => string[];
  dispose: () => void;
} {
  const adaptive = options.adaptive ?? new AdaptiveEngine();
  const tracker = trackCompletedActions(engine.getConfig().steps, options.completedStepIds ?? []);
  const compressedIds = new Set<string>();
  const offeredForSteps = new Set<string>();
  const alreadyKnownMsg = options.alreadyKnownMessage ?? 'Nice — you already know this';

  const runtime = attachAdaptive(engine, {
    ...options,
    adaptive,
    onAction: (rec) => {
      options.onAction?.(rec);
      const step = rec.step;
      if (
        step &&
        !offeredForSteps.has(step.id) &&
        (rec.action === 'show_hint' ||
          rec.action === 'show_detailed_explanation' ||
          rec.action === 'add_sub_step')
      ) {
        offeredForSteps.add(step.id);
        options.onOfferDemo?.({ step, recommendation: rec });
      }
      if (
        options.compressForExperts !== false &&
        (rec.action === 'skip_basics' ||
          rec.action === 'simplify_remaining' ||
          rec.classification.behavior === 'expert' ||
          rec.classification.behavior === 'rushing')
      ) {
        compressRemaining();
      }
    },
  });

  const compressRemaining = (): string[] => {
    const state = engine.getState();
    const toSkip = selectCompressedStepIds(state.steps, state.currentStepIndex, adaptive);
    const newlyAdded: string[] = [];
    for (const id of toSkip) {
      if (!compressedIds.has(id)) {
        compressedIds.add(id);
        newlyAdded.push(id);
      }
    }
    if (newlyAdded.length > 0) {
      const keptStepIds = state.steps
        .slice(state.currentStepIndex + 1)
        .filter((s) => !compressedIds.has(s.id))
        .map((s) => s.id);
      options.onCompress?.({ compressedStepIds: newlyAdded, keptStepIds });
    }
    return newlyAdded;
  };

  const offBeforeShow = engine.on('step:before-show', ({ step, cancel }) => {
    if (step.config.canSkip === false) return;

    if (options.skipCompletedActions !== false) {
      const pred = step.config.skipIfCompleted;
      const doneViaProp = pred === true || (typeof pred === 'function' && pred() === true);
      if (tracker.isCompleted(step.id) || doneViaProp) {
        cancel();
        options.onStepSkipped?.({
          step,
          reason: 'already-completed',
          message: alreadyKnownMsg,
        });
        if (options.showNoticeToast) showSkipToast(alreadyKnownMsg);
        if (typeof document !== 'undefined') announce(alreadyKnownMsg, 'polite');
        return;
      }
    }

    if (options.compressForExperts !== false && compressedIds.has(step.id)) {
      cancel();
      options.onStepSkipped?.({
        step,
        reason: 'expert-compressed',
        message: 'Skipped for your pace',
      });
    }
  });

  return {
    adaptive,
    completedTracker: tracker,
    compressRemaining,
    dispose: () => {
      offBeforeShow();
      tracker.dispose();
      runtime.dispose();
    },
  };
}
