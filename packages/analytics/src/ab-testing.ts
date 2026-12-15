import type { WalkLoomConfig } from '@walkloom/core';
import { unitHash } from './hash';
import { getAnonymousId } from './privacy';

export interface ABVariant {
  id: string;
  weight?: number;
  tourConfig: Partial<WalkLoomConfig>;
}

export interface ABTest {
  id: string;
  /** The first variant is the control. */
  variants: ABVariant[];
  allocation?: 'random' | 'sequential';
  /** Fraction of users (0-1) enrolled; the rest get the control and aren't counted. Default 1. */
  rollout?: number;
  /** Significance level for declaring a winner (default 0.05). */
  alpha?: number;
}

export interface ABVariantResult {
  id: string;
  impressions: number;
  conversions: number;
  conversionRate: number;
}

export interface ABTestResults {
  testId: string;
  variants: ABVariantResult[];
  totalImpressions: number;
  totalConversions: number;
  /** Best variant, only when it beats the runner-up with p < alpha. */
  winner: string | null;
  /** Two-sided p-value of best vs runner-up (two-proportion z-test), or null if not computable. */
  pValue: number | null;
}

const STORAGE_PREFIX = 'walkloom_ab_';

/**
 * Delegates assignment to an external experimentation tool. Return a variant id
 * to use it, or null/undefined to fall back to WalkLoom's own bucketing.
 * See `launchDarklyAssigner`, `statsigAssigner`, `growthbookAssigner`.
 */
export type VariantAssigner = (test: ABTest, unitId: string) => string | null | undefined;

/** One experiment event, for sending to your backend (see `ABTestEngineOptions`). */
export interface ABExperimentEvent {
  testId: string;
  variantId: string;
  /** The bucketing unit: the `userId` passed to `getVariant`, else the anonymous id. */
  unitId: string;
}

export interface ABTestEngineOptions {
  assign?: VariantAssigner;
  /**
   * Called on each counted impression (first assignment per browser). Local counts
   * describe only this browser; forward these to your backend, aggregate there, and
   * compute results with `computeABResults`.
   */
  onExposure?: (event: ABExperimentEvent) => void;
  /** Called on each counted conversion (at most once per browser per test). */
  onConversion?: (event: ABExperimentEvent) => void;
}

/** Per-variant totals, e.g. aggregated server-side from `onExposure` / `onConversion`. */
export type ABVariantCounts = Record<string, { impressions: number; conversions: number }>;

/**
 * Results (rates, winner, p-value) from counts. Pure, so the same statistics run on
 * your server over every user's events, not just one browser's.
 */
export function computeABResults(test: ABTest, counts: ABVariantCounts): ABTestResults {
  const variants: ABVariantResult[] = test.variants.map((v) => {
    const impressions = counts[v.id]?.impressions ?? 0;
    const conversions = counts[v.id]?.conversions ?? 0;
    return {
      id: v.id,
      impressions,
      conversions,
      conversionRate: impressions > 0 ? conversions / impressions : 0,
    };
  });

  const totalImpressions = variants.reduce((s, v) => s + v.impressions, 0);
  const totalConversions = variants.reduce((s, v) => s + v.conversions, 0);

  const [best, runnerUp] = [...variants].sort((a, b) => b.conversionRate - a.conversionRate);
  const pValue =
    best && runnerUp
      ? twoProportionPValue(
          best.conversions,
          best.impressions,
          runnerUp.conversions,
          runnerUp.impressions,
        )
      : null;
  const winner = pValue !== null && pValue < (test.alpha ?? 0.05) ? best!.id : null;

  return { testId: test.id, variants, totalImpressions, totalConversions, winner, pValue };
}

/** Standard normal CDF (Abramowitz & Stegun 7.1.26, |error| < 1.5e-7). */
function normalCdf(z: number): number {
  const t = 1 / (1 + (0.3275911 * Math.abs(z)) / Math.SQRT2);
  const poly =
    t *
    (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
  const erf = 1 - poly * Math.exp(-(z * z) / 2);
  return z >= 0 ? (1 + erf) / 2 : (1 - erf) / 2;
}

/**
 * Two-sided p-value for the difference of two conversion rates (pooled
 * two-proportion z-test). Returns null when either arm has no data or the
 * pooled rate is 0 or 1 (no variance).
 */
export function twoProportionPValue(
  conv1: number,
  n1: number,
  conv2: number,
  n2: number,
): number | null {
  if (n1 === 0 || n2 === 0) return null;
  const pooled = (conv1 + conv2) / (n1 + n2);
  const se = Math.sqrt(pooled * (1 - pooled) * (1 / n1 + 1 / n2));
  if (se === 0) return null;
  const z = (conv1 / n1 - conv2 / n2) / se;
  return 2 * (1 - normalCdf(Math.abs(z)));
}

export class ABTestEngine {
  private tests = new Map<string, ABTest>();
  private impressions = new Map<string, Map<string, number>>();
  private conversions = new Map<string, Map<string, number>>();

  private readonly assign?: VariantAssigner;
  private readonly options: ABTestEngineOptions;
  /** Unit of the last assignment per test, so conversions report the same unit. */
  private readonly units = new Map<string, string>();

  constructor(options: ABTestEngineOptions = {}) {
    this.options = options;
    this.assign = options.assign;
    this.loadState();
  }

  createTest(test: ABTest): void {
    if (test.variants.length < 2) {
      throw new Error(`[WalkLoom] A/B test "${test.id}" needs at least 2 variants.`);
    }
    this.tests.set(test.id, test);

    if (!this.impressions.has(test.id)) {
      this.impressions.set(test.id, new Map());
    }
    if (!this.conversions.has(test.id)) {
      this.conversions.set(test.id, new Map());
    }

    for (const v of test.variants) {
      const impMap = this.impressions.get(test.id)!;
      if (!impMap.has(v.id)) impMap.set(v.id, 0);
      const convMap = this.conversions.get(test.id)!;
      if (!convMap.has(v.id)) convMap.set(v.id, 0);
    }
  }

  /**
   * Assigns (once) and returns the variant for this user. Without `userId` the
   * persisted anonymous id is used, so assignment is stable across reloads
   * even where the assignment cache can't be stored.
   */
  getVariant(testId: string, userId?: string): ABVariant {
    const test = this.tests.get(testId);
    if (!test) {
      throw new Error(`[WalkLoom] A/B test "${testId}" not found.`);
    }

    const control = test.variants[0]!;
    const cached = this.getCachedAssignment(testId);
    if (cached) {
      // Returning user: same variant, not a new impression.
      return test.variants.find((v) => v.id === cached) ?? control;
    }

    const unit = userId ?? getAnonymousId();
    this.units.set(testId, unit);
    const externalId = this.assign?.(test, unit);
    const external = externalId ? test.variants.find((v) => v.id === externalId) : undefined;

    const rollout = test.rollout ?? 1;
    if (!external && rollout < 1 && unitHash(`${testId}:rollout:${unit}`) >= rollout) {
      return control; // not enrolled: uncounted control experience
    }

    const variant =
      external ??
      (test.allocation === 'sequential'
        ? this.allocateSequential(test)
        : this.allocateWeighted(test, unit));
    this.cacheAssignment(testId, variant.id);
    this.recordImpression(testId, variant.id);
    this.saveState();
    this.notify(this.options.onExposure, { testId, variantId: variant.id, unitId: unit });
    return variant;
  }

  /** Records a conversion; counted at most once per user (browser) per test. */
  recordConversion(testId: string, variantId: string): void {
    const convMap = this.conversions.get(testId);
    if (!convMap) return;
    const flag = `${STORAGE_PREFIX}converted_${testId}`;
    try {
      if (localStorage.getItem(flag)) return;
      localStorage.setItem(flag, '1');
    } catch {
      // storage unavailable: count it
    }

    const current = convMap.get(variantId) ?? 0;
    convMap.set(variantId, current + 1);
    this.saveState();
    const unitId = this.units.get(testId) ?? getAnonymousId();
    this.notify(this.options.onConversion, { testId, variantId, unitId });
  }

  /** Host callbacks must never break assignment or counting. */
  private notify(cb: ((e: ABExperimentEvent) => void) | undefined, event: ABExperimentEvent): void {
    try {
      cb?.(event);
    } catch (err) {
      console.error('[WalkLoom] A/B callback failed:', err);
    }
  }

  getResults(testId: string): ABTestResults {
    const test = this.tests.get(testId);
    if (!test) {
      throw new Error(`[WalkLoom] A/B test "${testId}" not found.`);
    }

    const impMap = this.impressions.get(testId) ?? new Map<string, number>();
    const convMap = this.conversions.get(testId) ?? new Map<string, number>();
    const counts: ABVariantCounts = {};
    for (const v of test.variants) {
      counts[v.id] = { impressions: impMap.get(v.id) ?? 0, conversions: convMap.get(v.id) ?? 0 };
    }
    return computeABResults(test, counts);
  }

  removeTest(testId: string): void {
    this.tests.delete(testId);
    this.impressions.delete(testId);
    this.conversions.delete(testId);
    this.removeCachedAssignment(testId);
    try {
      localStorage.removeItem(`${STORAGE_PREFIX}converted_${testId}`);
    } catch {
      // storage unavailable
    }
    this.saveState();
  }

  private allocateWeighted(test: ABTest, unit: string): ABVariant {
    const totalWeight = test.variants.reduce((s, v) => s + (v.weight ?? 1), 0);

    // Works for fractional weights: bucket is a point in [0, totalWeight).
    const bucket = unitHash(`${test.id}:${unit}`) * totalWeight;
    let cumulative = 0;

    for (const variant of test.variants) {
      cumulative += variant.weight ?? 1;
      if (bucket < cumulative) {
        return variant;
      }
    }

    return test.variants[test.variants.length - 1]!;
  }

  private allocateSequential(test: ABTest): ABVariant {
    const impMap = this.impressions.get(test.id);
    if (!impMap) return test.variants[0]!;

    let minImpressions = Infinity;
    let selected = test.variants[0]!;

    for (const variant of test.variants) {
      const count = impMap.get(variant.id) ?? 0;
      if (count < minImpressions) {
        minImpressions = count;
        selected = variant;
      }
    }

    return selected;
  }

  private recordImpression(testId: string, variantId: string): void {
    const impMap = this.impressions.get(testId);
    if (!impMap) return;

    const current = impMap.get(variantId) ?? 0;
    impMap.set(variantId, current + 1);
  }

  private getCachedAssignment(testId: string): string | null {
    try {
      return localStorage.getItem(`${STORAGE_PREFIX}assign_${testId}`);
    } catch {
      return null;
    }
  }

  private cacheAssignment(testId: string, variantId: string): void {
    try {
      localStorage.setItem(`${STORAGE_PREFIX}assign_${testId}`, variantId);
    } catch {
      // storage unavailable
    }
  }

  private removeCachedAssignment(testId: string): void {
    try {
      localStorage.removeItem(`${STORAGE_PREFIX}assign_${testId}`);
    } catch {
      // storage unavailable
    }
  }

  private loadState(): void {
    try {
      const raw = localStorage.getItem(`${STORAGE_PREFIX}state`);
      if (!raw) return;

      const state = JSON.parse(raw) as {
        impressions: Record<string, Record<string, number>>;
        conversions: Record<string, Record<string, number>>;
      };

      for (const [testId, variants] of Object.entries(state.impressions)) {
        this.impressions.set(testId, new Map(Object.entries(variants)));
      }
      for (const [testId, variants] of Object.entries(state.conversions)) {
        this.conversions.set(testId, new Map(Object.entries(variants)));
      }
    } catch {
      // storage unavailable or corrupt
    }
  }

  private saveState(): void {
    try {
      const impressions: Record<string, Record<string, number>> = {};
      for (const [testId, map] of this.impressions) {
        impressions[testId] = Object.fromEntries(map);
      }
      const conversions: Record<string, Record<string, number>> = {};
      for (const [testId, map] of this.conversions) {
        conversions[testId] = Object.fromEntries(map);
      }

      localStorage.setItem(`${STORAGE_PREFIX}state`, JSON.stringify({ impressions, conversions }));
    } catch {
      // storage unavailable
    }
  }
}

/** LaunchDarkly: a string flag per test whose value is the variant id. */
export function launchDarklyAssigner(
  client: { variation(key: string, fallback: unknown): unknown },
  flagKey: (testId: string) => string = (id) => id,
): VariantAssigner {
  return (test) => {
    const v = client.variation(flagKey(test.id), null);
    return typeof v === 'string' ? v : null;
  };
}

/** Statsig: an experiment per test with a string parameter (default `variant`). */
export function statsigAssigner(
  client: { getExperiment(name: string): { get(param: string, fallback: unknown): unknown } },
  param = 'variant',
): VariantAssigner {
  return (test) => {
    const v = client.getExperiment(test.id).get(param, null);
    return typeof v === 'string' ? v : null;
  };
}

/** GrowthBook: a string feature per test whose value is the variant id. */
export function growthbookAssigner(client: {
  getFeatureValue(key: string, fallback: unknown): unknown;
}): VariantAssigner {
  return (test) => {
    const v = client.getFeatureValue(test.id, null);
    return typeof v === 'string' ? v : null;
  };
}
