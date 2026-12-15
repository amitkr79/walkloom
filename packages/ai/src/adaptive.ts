import type { AIProvider, UserSignal, UserClassification } from './providers';
import type { ResolvedStep } from '@walkloom/core';
import {
  DEFAULT_DECISION_TREE,
  compileThresholdsToTree,
  evaluateDecisionTree,
  extractBehaviorFeatures,
  type AdaptiveActionType,
  type BehaviorFeatures,
  type DecisionThresholds,
  type DecisionTreeNode,
} from './decision-tree';

export interface AdaptiveConfig {
  provider?: AIProvider;
  maxSignals?: number;
  classificationInterval?: number;
  dwellThresholdSlow?: number;
  dwellThresholdFast?: number;
  skipThreshold?: number;
  /** Pre-compiled offline decision tree (defaults to compiled threshold tree). */
  decisionTree?: DecisionTreeNode;
  /** Custom thresholds compiled into the offline tree when `decisionTree` isn't supplied. */
  thresholds?: DecisionThresholds;
  /** Minimum ms before repeating the same adaptive action (default 20_000). */
  actionCooldownMs?: number;
}

export interface AdaptiveRecommendation {
  action: AdaptiveActionType;
  classification: UserClassification;
  features: BehaviorFeatures;
}

const DEFAULT_CONFIG = {
  maxSignals: 500,
  classificationInterval: 30000,
  dwellThresholdSlow: 15000,
  dwellThresholdFast: 1500,
  skipThreshold: 0.3,
  actionCooldownMs: 20_000,
};

export class AdaptiveEngine {
  private readonly config: typeof DEFAULT_CONFIG & {
    provider?: AIProvider;
    decisionTree: DecisionTreeNode;
  };
  private signals: UserSignal[] = [];
  private lastClassification: UserClassification | null = null;
  private lastClassificationTime = 0;
  private startTime = Date.now();
  private readonly actionCooldowns = new Map<AdaptiveActionType, number>();

  constructor(config: AdaptiveConfig = {}) {
    const decisionTree =
      config.decisionTree ??
      (config.thresholds ||
      config.dwellThresholdFast ||
      config.dwellThresholdSlow ||
      config.skipThreshold
        ? compileThresholdsToTree({
            dwellFastMs: config.dwellThresholdFast,
            dwellSlowMs: config.dwellThresholdSlow,
            skipRateHigh: config.skipThreshold,
            ...config.thresholds,
          })
        : DEFAULT_DECISION_TREE);

    this.config = {
      ...DEFAULT_CONFIG,
      ...config,
      decisionTree,
    };
  }

  recordSignal(signal: UserSignal): void {
    this.signals.push(signal);

    if (this.signals.length > this.config.maxSignals) {
      this.signals = this.signals.slice(-this.config.maxSignals);
    }
  }

  async classifyUser(): Promise<UserClassification> {
    const now = Date.now();
    if (
      this.lastClassification &&
      now - this.lastClassificationTime < this.config.classificationInterval
    ) {
      return this.lastClassification;
    }

    if (this.config.provider && this.signals.length >= 5) {
      try {
        this.lastClassification = await this.config.provider.classifyUser(this.signals);
        this.lastClassificationTime = now;
        return this.lastClassification;
      } catch {
        // fall through to offline decision tree
      }
    }

    this.lastClassification = this.classifyOffline();
    this.lastClassificationTime = now;
    return this.lastClassification;
  }

  /** Zero-network classification using the compiled decision tree. */
  classifyOffline(
    features: BehaviorFeatures = this.getFeatures(),
  ): UserClassification & { recommendedAction: AdaptiveActionType } {
    if (features.totalSteps < 2 && features.rageClicks < 2 && features.hesitationCount < 2) {
      return {
        level: 'beginner',
        confidence: 0.3,
        traits: ['insufficient-data'],
        behavior: 'engaged',
        recommendedAction: 'continue',
      };
    }
    const leaf = evaluateDecisionTree(this.config.decisionTree, features);
    return {
      level: leaf.level,
      confidence: leaf.confidence,
      traits: [...leaf.traits],
      behavior: leaf.behavior,
      recommendedAction: leaf.action,
    };
  }

  /** Returns the next cooldown-respecting adaptive recommendation, or `null`. */
  recommendAction(now = Date.now()): AdaptiveRecommendation | null {
    const features = this.getFeatures(now);
    const offline = this.classifyOffline(features);
    const action = offline.recommendedAction;
    if (action === 'continue') return null;

    const until = this.actionCooldowns.get(action) ?? 0;
    if (now < until) return null;

    this.actionCooldowns.set(action, now + this.config.actionCooldownMs);
    const classification: UserClassification = {
      level: offline.level,
      confidence: offline.confidence,
      traits: offline.traits,
      behavior: offline.behavior,
    };
    this.lastClassification = classification;
    this.lastClassificationTime = now;
    return { action, classification, features };
  }

  getFeatures(now = Date.now()): BehaviorFeatures {
    return extractBehaviorFeatures(this.signals, this.startTime, now);
  }

  shouldSimplify(): boolean {
    const agg = this.getFeatures();
    if (agg.totalSteps < 2) return false;
    return (
      agg.avgDwellTime < this.config.dwellThresholdFast || agg.skipRate > this.config.skipThreshold
    );
  }

  shouldSkipStep(step: ResolvedStep): boolean {
    if (this.signals.length < 3) return false;

    const classification = this.lastClassification ?? this.classifyOffline();

    if (
      (classification.level === 'advanced' || classification.behavior === 'expert') &&
      classification.confidence >= 0.75
    ) {
      const isBasicStep =
        step.config.data?.difficulty === 'basic' || step.config.data?.level === 'beginner';
      if (isBasicStep) return true;
    }

    if (classification.behavior === 'rushing') {
      const isOptional = step.config.canSkip !== false;
      return isOptional && this.shouldSimplify();
    }

    return false;
  }

  suggestNextStep(steps: ResolvedStep[], currentIndex: number): number {
    const classification = this.lastClassification ?? this.classifyOffline();

    if (
      classification.behavior === 'rushing' ||
      classification.behavior === 'expert' ||
      classification.level === 'advanced'
    ) {
      for (let i = currentIndex + 1; i < steps.length; i++) {
        const step = steps[i];
        if (!step) continue;
        const isImportant =
          step.config.data?.important === true || step.config.data?.difficulty !== 'basic';
        if (isImportant) return i;
      }
    }

    return currentIndex + 1;
  }

  /**
   * Dependency-respecting relevance ordering for remaining steps after
   * `currentIndex`. Basic steps are moved later for advanced/rushing users
   * while respecting any `data.dependsOn` prerequisite step ids.
   */
  rankRemainingSteps(steps: readonly ResolvedStep[], currentIndex: number): ResolvedStep[] {
    const remaining = steps.slice(currentIndex + 1);
    if (remaining.length <= 1) return remaining;

    const cls = this.lastClassification ?? this.classifyOffline();
    const isAdvanced =
      cls.level === 'advanced' || cls.behavior === 'expert' || cls.behavior === 'rushing';

    const priorityOf = (s: ResolvedStep): number => {
      let score = typeof s.config.data?.priority === 'number' ? s.config.data.priority : 0;
      if (s.config.data?.important === true) score += 10;
      if (isAdvanced && s.config.data?.difficulty === 'basic') score -= 10;
      if (!isAdvanced && s.config.data?.difficulty === 'basic') score += 5;
      return score;
    };

    // Kahn-like stable priority queue respecting `dependsOn` inside `remaining`.
    const idToStep = new Map(remaining.map((s) => [s.id, s]));
    const inDegree = new Map<string, number>();
    const dependents = new Map<string, string[]>();
    const origPos = new Map(remaining.map((s, idx) => [s.id, idx]));

    for (const s of remaining) {
      const deps = Array.isArray(s.config.data?.dependsOn)
        ? (s.config.data.dependsOn as string[]).filter((d) => idToStep.has(d))
        : [];
      inDegree.set(s.id, deps.length);
      for (const dep of deps) {
        const list = dependents.get(dep) ?? [];
        list.push(s.id);
        dependents.set(dep, list);
      }
    }

    const ready = remaining.filter((s) => (inDegree.get(s.id) ?? 0) === 0);
    const ordered: ResolvedStep[] = [];
    while (ready.length > 0) {
      ready.sort(
        (a, b) =>
          priorityOf(b) - priorityOf(a) || (origPos.get(a.id) ?? 0) - (origPos.get(b.id) ?? 0),
      );
      const next = ready.shift()!;
      ordered.push(next);
      for (const depId of dependents.get(next.id) ?? []) {
        const deg = (inDegree.get(depId) ?? 1) - 1;
        inDegree.set(depId, deg);
        if (deg === 0) ready.push(idToStep.get(depId)!);
      }
    }

    // Safety fallback if a cycle existed in user metadata.
    if (ordered.length < remaining.length) {
      const seen = new Set(ordered.map((s) => s.id));
      for (const s of remaining) {
        if (!seen.has(s.id)) ordered.push(s);
      }
    }
    return ordered;
  }

  /** Recommends tooltip copy length from observed average dwell time. */
  recommendedContentLength(): 'short' | 'medium' | 'detailed' {
    const f = this.getFeatures();
    if (f.avgDwellTime < this.config.dwellThresholdFast * 2) return 'short';
    if (f.avgDwellTime > this.config.dwellThresholdSlow) return 'detailed';
    return 'medium';
  }

  getSignals(): UserSignal[] {
    return [...this.signals];
  }

  getLastClassification(): UserClassification | null {
    return this.lastClassification ? { ...this.lastClassification } : null;
  }

  reset(): void {
    this.signals = [];
    this.lastClassification = null;
    this.lastClassificationTime = 0;
    this.startTime = Date.now();
    this.actionCooldowns.clear();
  }
}
