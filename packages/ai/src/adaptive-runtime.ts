import type { ResolvedStep, WalkLoomEngine } from '@walkloom/core';
import type { ContentGenerator } from './content-generation';
import { trackBehavior, type BehaviorTrackingOptions } from './behavior';
import { AdaptiveEngine, type AdaptiveRecommendation } from './adaptive';
import type { UserSignal } from './providers';

export interface AdaptiveRuntimeOptions {
  adaptive?: AdaptiveEngine;
  tracking?: BehaviorTrackingOptions;
  /** Optional content generator for real-time content adaptation when user is confused/rushing. */
  contentGenerator?: ContentGenerator;
  /** Suggest a break once this many steps have been shown in a long tour (default 7). */
  longTourThreshold?: number;
  /** Skip basic steps automatically for advanced/expert users (default true). */
  autoSkipBasics?: boolean;
  /** Trigger `engine.nudge()` with a hint when the user gets stuck/confused (default true). */
  nudgeOnStruggle?: boolean;
  /** Called whenever an adaptive action fires (UI/app can render hints, break prompts, or rescue tours). */
  onAction?: (rec: AdaptiveRecommendation & { step: ResolvedStep | null }) => void;
  /** Called with adapted copy when `contentGenerator` rewrites a step for the user. */
  onContentAdapted?: (step: ResolvedStep, adapted: { title: string; content: string }) => void;
}

/**
 * Connects `trackBehavior` + `AdaptiveEngine` to a live `WalkLoomEngine` so
 * tours skip basic steps for experts, nudge with hints on hesitation/rage-clicks,
 * suggest breaks on long tours, and adapt copy to reading speed.
 */
export function attachAdaptive(
  engine: WalkLoomEngine,
  options: AdaptiveRuntimeOptions = {},
): { adaptive: AdaptiveEngine; dispose: () => void } {
  const adaptive = options.adaptive ?? new AdaptiveEngine();
  const autoSkipBasics = options.autoSkipBasics ?? true;
  const nudgeOnStruggle = options.nudgeOnStruggle ?? true;
  const longTourThreshold = options.longTourThreshold ?? 7;

  let stepsShown = 0;
  let breakSuggested = false;

  const evaluate = () => {
    const rec = adaptive.recommendAction();
    if (!rec) return;

    const step = engine.currentStep;
    options.onAction?.({ ...rec, step });

    if (
      nudgeOnStruggle &&
      step &&
      (rec.action === 'show_hint' ||
        rec.action === 'show_detailed_explanation' ||
        rec.action === 'add_sub_step')
    ) {
      const hint =
        typeof step.config.data?.hint === 'string'
          ? step.config.data.hint
          : 'Need help? Check the highlighted area or skip anytime.';
      engine.nudge(hint);
    }

    if (
      options.contentGenerator &&
      step &&
      (rec.action === 'show_detailed_explanation' || rec.action === 'simplify_remaining')
    ) {
      void options.contentGenerator
        .adaptContentForUser(
          { title: step.config.title ?? '', content: step.config.content ?? '' },
          rec.classification,
        )
        .then((adapted) => options.onContentAdapted?.(step, adapted))
        .catch(() => {
          /* non-fatal */
        });
    }
  };

  const stopTracking = trackBehavior(
    engine,
    (signal: UserSignal) => {
      adaptive.recordSignal(signal);
      if (
        signal.type === 'rage-click' ||
        signal.type === 'hesitation' ||
        signal.type === 'idle' ||
        signal.type === 'back' ||
        signal.type === 'skip'
      ) {
        evaluate();
      }
    },
    options.tracking,
  );

  const offBeforeShow = engine.on('step:before-show', ({ step, cancel }) => {
    if (autoSkipBasics && adaptive.shouldSkipStep(step)) {
      cancel();
    }
  });

  const offShow = engine.on('step:show', ({ step }) => {
    stepsShown++;
    if (!breakSuggested && stepsShown >= longTourThreshold) {
      breakSuggested = true;
      options.onAction?.({
        action: 'suggest_break',
        classification: adaptive.getLastClassification() ?? adaptive.classifyOffline(),
        features: adaptive.getFeatures(),
        step,
      });
    }
  });

  return {
    adaptive,
    dispose: () => {
      stopTracking();
      offBeforeShow();
      offShow();
    },
  };
}
