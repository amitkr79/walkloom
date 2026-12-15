import type { WalkLoomEngine } from '@walkloom/core';
import { twoProportionPValue } from './ab-testing';

/**
 * Activation analytics: did the tour actually move the number that matters?
 *
 * Completion rate is a vanity metric — a user can finish every step and still
 * never do the thing the product exists for. The question a buyer asks is
 * "did onboarding change activation?", and it is the one question the
 * expensive tools answer badly, because they only see their own flows.
 *
 * The split here is deliberate:
 *
 *  - `ActivationTracker` runs in the browser and records what *this* user
 *    did: were they shown the tour, did they finish it, did they reach the
 *    goal inside the window.
 *  - `computeActivationLift` is a pure function over many such records, so
 *    the same maths runs in a server aggregator, a notebook or the
 *    embeddable dashboard.
 *
 * One browser cannot tell you a lift; it can only contribute an honest row.
 */

export type ActivationCohort = 'completed' | 'exposed' | 'control';

/** One user's outcome for one tour/goal pair. */
export interface ActivationRecord {
  tourId: string;
  goal: string;
  cohort: ActivationCohort;
  reachedGoal: boolean;
  /** Milliseconds from exposure to the goal, when it was reached. */
  timeToGoal?: number;
}

export interface ActivationConfig {
  /** The product event that counts as activation, e.g. `'project_created'`. */
  goal: string;
  /** How long after exposure the goal still counts. Default 7 days. */
  window?: string | number;
  /** Storage key prefix; set to null to keep everything in memory. */
  persistKey?: string | null;
  /** Called whenever this user's record changes, for sending upstream. */
  onRecord?: (record: ActivationRecord) => void;
}

interface StoredState {
  tourId: string;
  cohort: ActivationCohort;
  exposedAt: number;
  reachedGoal: boolean;
  timeToGoal?: number;
}

const PREFIX = 'walkloom_activation_';
const UNITS: Record<string, number> = { s: 1e3, m: 6e4, h: 36e5, d: 864e5 };
const DEFAULT_WINDOW = 604_800_000; // 7 days

function parseWindow(window: string | number | undefined): number {
  if (typeof window === 'number') return window;
  if (!window) return DEFAULT_WINDOW;
  const match = /^(\d+)(s|m|h|d)$/.exec(window);
  return match ? Number(match[1]) * UNITS[match[2]!]! : DEFAULT_WINDOW;
}

/**
 * Records one user's journey from "saw the tour" to "did the thing".
 *
 * Attach it to an engine and call `recordGoal()` from wherever the product
 * event actually happens — that call site is the honest one, because only the
 * app knows what activation means.
 */
export class ActivationTracker {
  private readonly config: ActivationConfig;
  private readonly windowMs: number;
  private state: StoredState | null = null;
  private readonly disposers: Array<() => void> = [];

  constructor(config: ActivationConfig) {
    this.config = config;
    this.windowMs = parseWindow(config.window);
    this.state = this.load();
  }

  /**
   * Starts recording for `engine`. Exposure is recorded when the tour starts
   * and the cohort is upgraded to `completed` when it finishes, so a user who
   * skipped halfway is counted separately from one who saw it through.
   */
  attach(engine: WalkLoomEngine): () => void {
    const tourId = engine.getState().id;
    const dispose = [
      engine.on('tour:start', () => this.expose(tourId, 'exposed')),
      engine.on('tour:complete', () => this.expose(tourId, 'completed')),
    ];
    const off = () => {
      for (const d of dispose) d();
    };
    this.disposers.push(off);
    return off;
  }

  /** Records that this user was shown (or finished) the tour. */
  expose(tourId: string, cohort: ActivationCohort = 'exposed'): void {
    const existing = this.state;
    // Completing outranks being exposed; never downgrade a finished tour.
    if (existing?.tourId === tourId && existing.cohort === 'completed') return;

    this.state = {
      tourId,
      cohort,
      exposedAt: existing?.tourId === tourId ? existing.exposedAt : Date.now(),
      reachedGoal: existing?.tourId === tourId ? existing.reachedGoal : false,
      timeToGoal: existing?.tourId === tourId ? existing.timeToGoal : undefined,
    };
    this.save();
    this.emit();
  }

  /** Records a user who was never shown the tour, for the control cohort. */
  recordControl(tourId: string): void {
    if (this.state?.tourId === tourId) return;
    this.state = { tourId, cohort: 'control', exposedAt: Date.now(), reachedGoal: false };
    this.save();
    this.emit();
  }

  /**
   * Call this when the product event happens. Returns true if it counted —
   * it does not outside the attribution window, or if already recorded.
   */
  recordGoal(at: number = Date.now()): boolean {
    const state = this.state;
    if (!state || state.reachedGoal) return false;
    const elapsed = at - state.exposedAt;
    // Outside the window the tour cannot reasonably claim the credit.
    if (elapsed > this.windowMs) return false;

    state.reachedGoal = true;
    state.timeToGoal = elapsed;
    this.save();
    this.emit();
    return true;
  }

  /** This user's contribution to the aggregate, or null if never exposed. */
  getRecord(): ActivationRecord | null {
    const state = this.state;
    if (!state) return null;
    return {
      tourId: state.tourId,
      goal: this.config.goal,
      cohort: state.cohort,
      reachedGoal: state.reachedGoal,
      timeToGoal: state.timeToGoal,
    };
  }

  reset(): void {
    this.state = null;
    if (this.key) {
      try {
        localStorage.removeItem(this.key);
      } catch {
        /* storage unavailable */
      }
    }
  }

  destroy(): void {
    for (const dispose of this.disposers.splice(0)) dispose();
  }

  private emit(): void {
    const record = this.getRecord();
    if (record) this.config.onRecord?.(record);
  }

  private get key(): string | null {
    const persist = this.config.persistKey;
    return persist === null ? null : `${PREFIX}${persist ?? this.config.goal}`;
  }

  private save(): void {
    if (!this.key || !this.state) return;
    try {
      localStorage.setItem(this.key, JSON.stringify(this.state));
    } catch {
      /* storage unavailable */
    }
  }

  private load(): StoredState | null {
    if (!this.key) return null;
    try {
      const raw = localStorage.getItem(this.key);
      return raw ? (JSON.parse(raw) as StoredState) : null;
    } catch {
      return null;
    }
  }
}

export interface CohortSummary {
  cohort: ActivationCohort;
  users: number;
  activated: number;
  rate: number;
  /** Median ms from exposure to the goal, among those who reached it. */
  medianTimeToGoal: number | null;
}

export interface ActivationLift {
  goal: string;
  tourId: string | null;
  cohorts: CohortSummary[];
  /** Activation rate of the best tour cohort minus the control rate. */
  absoluteLift: number | null;
  /** The same as a proportion of the control rate. */
  relativeLift: number | null;
  pValue: number | null;
  significant: boolean;
  /** A plain-language verdict, because this is the number people quote. */
  summary: string;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}

function summarize(cohort: ActivationCohort, records: ActivationRecord[]): CohortSummary {
  const mine = records.filter((r) => r.cohort === cohort);
  const activated = mine.filter((r) => r.reachedGoal);
  return {
    cohort,
    users: mine.length,
    activated: activated.length,
    rate: mine.length === 0 ? 0 : activated.length / mine.length,
    medianTimeToGoal: median(
      activated.map((r) => r.timeToGoal).filter((t): t is number => typeof t === 'number'),
    ),
  };
}

/**
 * Turns many users' records into the answer: did the tour move activation,
 * and can we believe the difference?
 *
 * Significance uses the same two-proportion test as the A/B engine, so a lift
 * is never reported as real on a handful of users.
 */
export function computeActivationLift(
  records: ActivationRecord[],
  options: { alpha?: number } = {},
): ActivationLift {
  const alpha = options.alpha ?? 0.05;
  const goal = records[0]?.goal ?? '';
  const tourId = records[0]?.tourId ?? null;

  const cohorts: CohortSummary[] = (['completed', 'exposed', 'control'] as ActivationCohort[]).map(
    (c) => summarize(c, records),
  );

  const control = cohorts.find((c) => c.cohort === 'control')!;
  // "Completed" is the cohort worth comparing; fall back to merely exposed.
  const treated =
    cohorts.find((c) => c.cohort === 'completed' && c.users > 0) ??
    cohorts.find((c) => c.cohort === 'exposed')!;

  if (control.users === 0 || treated.users === 0) {
    return {
      goal,
      tourId,
      cohorts,
      absoluteLift: null,
      relativeLift: null,
      pValue: null,
      significant: false,
      summary:
        control.users === 0
          ? 'No control cohort yet, so the tour cannot be credited with anything.'
          : 'No users have seen the tour yet.',
    };
  }

  const absoluteLift = treated.rate - control.rate;
  const relativeLift = control.rate === 0 ? null : absoluteLift / control.rate;
  const pValue = twoProportionPValue(
    treated.activated,
    treated.users,
    control.activated,
    control.users,
  );
  const significant = pValue !== null && pValue < alpha;

  const pct = (n: number) => `${(n * 100).toFixed(1)}%`;
  const direction = absoluteLift >= 0 ? 'higher' : 'lower';
  const summary = significant
    ? `Users who ${treated.cohort === 'completed' ? 'completed' : 'saw'} the tour activated at ` +
      `${pct(treated.rate)} against ${pct(control.rate)} for the control — ` +
      `${pct(Math.abs(absoluteLift))} ${direction} (p=${pValue!.toFixed(3)}).`
    : `No significant difference yet: ${pct(treated.rate)} against ${pct(control.rate)} ` +
      `(p=${pValue === null ? 'n/a' : pValue.toFixed(3)}). Needs more users.`;

  return { goal, tourId, cohorts, absoluteLift, relativeLift, pValue, significant, summary };
}
