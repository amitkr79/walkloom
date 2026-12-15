import type { AnalyticsPayload } from '../reporter';
import { twoProportionPValue } from '../ab-testing';
import { HyperLogLog, histAdd, histMerge, histQuantile, keepTop, type Histogram } from './sketches';

export { HyperLogLog, histAdd, histMerge, histQuantile } from './sketches';
export type { Histogram } from './sketches';

/*
 * Client-side tour insights. `InsightsAggregator` folds reporter payloads into
 * per-session runs; `summary()` turns runs into a compact, mergeable
 * `InsightsSummary` (tour -> UTC day -> segment), and every query below is
 * filter -> merge -> derive over that summary. Summaries from many browsers,
 * exports or days combine with `mergeSummaries`.
 */

export interface StepStats {
  id?: string;
  /** Runs that showed this step. */
  reached: number;
  completed: number;
  /** Runs skipped while on this step. */
  skipped: number;
  /** Runs that ended here without finishing the tour (skipped or abandoned). */
  dropped: number;
  dwellSum: number;
  /** Log histogram of completed-step dwell time (ms). */
  dwell: Histogram;
  /** Runtime `target:not-found` misses reported for this step. */
  targetMissing?: number;
}

export interface SegmentStats {
  runs: number;
  completed: number;
  skipped: number;
  /** Runs still in progress (not finished, not idle). */
  active: number;
  /** Serialized HyperLogLog of distinct users. */
  users: string;
  steps: Record<string, StepStats>;
  /** Most frequent step paths, e.g. `"0>1>0>1>2>✓"`. */
  paths: Record<string, number>;
}

export interface AssistantStats {
  queries: number;
  matched: number;
  unanswered: number;
  goalsCompleted: number;
  unmetQueries: Record<string, number>;
}

export interface InsightsSummary {
  v: 1;
  tours: Record<string, Record<string, Record<string, SegmentStats>>>;
  assistant?: AssistantStats;
}

export interface InsightsOptions {
  /** Segment per session, e.g. `(p) => p.traits?.plan as string`. Default `'all'`. */
  segmentBy?: (payload: AnalyticsPayload) => string | null | undefined;
  /** Inactivity after which an unfinished run counts as abandoned (default 30 min). */
  idleMs?: number;
  /** Runs older than this are discarded (default 90 days). */
  retentionDays?: number;
  /** Memory bound on tracked runs; oldest are evicted first (default 50 000). */
  maxRuns?: number;
  /** Distinct paths kept per segment-day (default 50). */
  maxPaths?: number;
}

export type JourneyOutcome = 'completed' | 'skipped' | 'abandoned' | 'active';

/** One anonymized run: relative times and step indices only, no ids. */
export interface Journey {
  tourId: string;
  outcome: JourneyOutcome;
  startedAt: number;
  duration: number;
  events: Array<{ at: number; kind: 'view' | 'done' | 'skip'; step?: number }>;
}

interface Run {
  tourId: string;
  segment: string;
  user: string;
  start: number;
  last: number;
  reached: Map<number, string | undefined>;
  done: Map<number, number>;
  missing: Map<number, { count: number; id?: string }>;
  outcome?: 'completed' | 'skipped';
  skipAt?: number;
  lastView: number;
  lastViewT: number;
  path: Array<[number, string]>;
  seen: Set<string>;
}

const DAY = 864e5;
const dayOf = (t: number) => Math.floor(t / DAY);
const dateOf = (day: number) => new Date(day * DAY).toISOString().slice(0, 10);
const num = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;
const MAX_PATH = 24;

function emptySegment(): SegmentStats {
  return { runs: 0, completed: 0, skipped: 0, active: 0, users: '', steps: {}, paths: {} };
}

function stepOf(seg: SegmentStats, index: number, id?: string): StepStats {
  const st = (seg.steps[index] ??= {
    reached: 0,
    completed: 0,
    skipped: 0,
    dropped: 0,
    dwellSum: 0,
    dwell: {},
  });
  if (id && !st.id) st.id = id;
  return st;
}

/** Sorted, de-duplicated path tokens, capped, with an outcome marker. */
function pathKey(run: Run, abandoned: boolean): string {
  const tokens: string[] = [];
  for (const [, tok] of [...run.path].sort((a, b) => a[0] - b[0])) {
    if (tokens[tokens.length - 1] !== tok) tokens.push(tok);
  }
  if (abandoned) tokens.push('…');
  return tokens.length > MAX_PATH
    ? [...tokens.slice(0, MAX_PATH - 1), '…'].join('>')
    : tokens.join('>');
}

/** Streams reporter payloads into per-session runs. */
export class InsightsAggregator {
  private readonly runs = new Map<string, Run>();
  private assistant: AssistantStats = {
    queries: 0,
    matched: 0,
    unanswered: 0,
    goalsCompleted: 0,
    unmetQueries: {},
  };
  private seq = 0;

  constructor(private readonly options: InsightsOptions = {}) {}

  add(payloads: AnalyticsPayload | AnalyticsPayload[]): this {
    for (const p of Array.isArray(payloads) ? payloads : [payloads]) this.addPayload(p);
    return this;
  }

  /** Builds the mergeable summary; also prunes runs past retention. */
  summary(now = Date.now()): InsightsSummary {
    const { idleMs = 30 * 6e4, retentionDays = 90, maxPaths = 50 } = this.options;
    const cutoff = now - retentionDays * DAY;
    const out: InsightsSummary = { v: 1, tours: {} };
    if (this.assistant.queries > 0 || this.assistant.goalsCompleted > 0) {
      out.assistant = {
        ...this.assistant,
        unmetQueries: { ...this.assistant.unmetQueries },
      };
      keepTop(out.assistant.unmetQueries, maxPaths);
    }
    const hlls = new Map<SegmentStats, HyperLogLog>();

    for (const [key, r] of this.runs) {
      if (r.last < cutoff) {
        this.runs.delete(key);
        continue;
      }
      const days = (out.tours[r.tourId] ??= {});
      const seg = ((days[dayOf(r.start)] ??= {})[r.segment] ??= emptySegment());
      let hll = hlls.get(seg);
      if (!hll) hlls.set(seg, (hll = new HyperLogLog()));
      hll.add(r.user);

      const idle = !r.outcome && now - r.last > idleMs;
      seg.runs++;
      if (r.outcome === 'completed') seg.completed++;
      else if (r.outcome === 'skipped') seg.skipped++;
      else if (!idle) seg.active++;

      for (const [i, id] of r.reached) {
        const st = stepOf(seg, i, id);
        st.reached++;
        const d = r.done.get(i);
        if (d !== undefined) {
          st.completed++;
          st.dwellSum += d;
          histAdd(st.dwell, d);
        }
      }
      for (const [i, m] of r.missing) {
        const st = stepOf(seg, i, m.id);
        st.targetMissing = (st.targetMissing ?? 0) + m.count;
      }
      if (r.outcome === 'skipped' && r.skipAt !== undefined) stepOf(seg, r.skipAt).skipped++;
      if (r.outcome !== 'completed' && (r.outcome || idle) && r.lastView >= 0) {
        stepOf(seg, r.lastView).dropped++;
      }
      if (r.outcome || idle) {
        const k = pathKey(r, idle);
        seg.paths[k] = (seg.paths[k] ?? 0) + 1;
      }
    }
    for (const [seg, hll] of hlls) {
      seg.users = hll.serialize();
      keepTop(seg.paths, maxPaths);
    }
    return out;
  }

  /** Most recent anonymized runs for replay (no session or user ids). */
  journeys(options: { tourId?: string; limit?: number; now?: number } = {}): Journey[] {
    const { limit = 20, now = Date.now() } = options;
    const idleMs = this.options.idleMs ?? 30 * 6e4;
    const picked = [...this.runs.values()]
      .filter((r) => !options.tourId || r.tourId === options.tourId)
      .sort((a, b) => b.start - a.start)
      .slice(0, limit);
    return picked.map((r) => ({
      tourId: r.tourId,
      outcome: r.outcome ?? (now - r.last > idleMs ? 'abandoned' : 'active'),
      startedAt: r.start,
      duration: r.last - r.start,
      events: [...r.path]
        .sort((a, b) => a[0] - b[0])
        .map(([t, tok]) => ({
          at: t - r.start,
          ...(tok === '✓'
            ? { kind: 'done' as const }
            : tok === '×'
              ? { kind: 'skip' as const, ...(r.skipAt !== undefined ? { step: r.skipAt } : {}) }
              : { kind: 'view' as const, step: Number(tok) }),
        })),
    }));
  }

  clear(): void {
    this.runs.clear();
    this.assistant = { queries: 0, matched: 0, unanswered: 0, goalsCompleted: 0, unmetQueries: {} };
  }

  get size(): number {
    return this.runs.size;
  }

  private addPayload(p: AnalyticsPayload): void {
    const segment = this.options.segmentBy?.(p) || 'all';
    const user = p.userId ?? p.anonymousId ?? p.sessionId;
    for (const e of p.events) {
      if (e.type.startsWith('assistant:')) {
        if (e.type === 'assistant:query') this.assistant.queries++;
        else if (e.type === 'assistant:matched') this.assistant.matched++;
        else if (e.type === 'assistant:goal-completed') this.assistant.goalsCompleted++;
        else if (e.type === 'assistant:unanswered') {
          this.assistant.unanswered++;
          const q = typeof e.data['query'] === 'string' ? e.data['query'].trim().toLowerCase() : '';
          if (q) this.assistant.unmetQueries[q] = (this.assistant.unmetQueries[q] ?? 0) + 1;
        }
        continue;
      }
      const key = `${p.sessionId}\u0001${e.tourId}`;
      let run = this.runs.get(key);
      const sig = `${e.timestamp}|${e.type}|${e.stepId ?? ''}`;
      if (run?.seen.has(sig)) continue; // at-least-once delivery duplicate

      // A restart in the same session starts a new run; keep the old one.
      if (e.type === 'tour_started' && run && (run.outcome || run.reached.size > 0)) {
        this.runs.set(`${key}#${++this.seq}`, run);
        run = undefined;
      }
      if (!run) {
        run = {
          tourId: e.tourId,
          segment,
          user,
          start: e.timestamp,
          last: e.timestamp,
          reached: new Map(),
          done: new Map(),
          missing: new Map(),
          lastView: -1,
          lastViewT: -Infinity,
          path: [],
          seen: new Set(),
        };
        this.runs.delete(key); // re-insert so eviction order follows activity
        this.runs.set(key, run);
        this.evict();
      }
      run.seen.add(sig);
      run.start = Math.min(run.start, e.timestamp);
      run.last = Math.max(run.last, e.timestamp);

      const idx = num(e.data['stepIndex']);
      switch (e.type) {
        case 'step_viewed':
          if (idx === undefined) break;
          run.reached.set(idx, e.stepId);
          if (e.timestamp >= run.lastViewT) {
            run.lastView = idx;
            run.lastViewT = e.timestamp;
          }
          run.path.push([e.timestamp, String(idx)]);
          break;
        case 'step_completed':
          if (idx !== undefined) run.done.set(idx, Math.max(0, num(e.data['dwellTime']) ?? 0));
          break;
        case 'tour_completed':
          run.outcome = 'completed';
          run.path.push([e.timestamp, '✓']);
          break;
        case 'tour_skipped':
          if (!run.outcome) {
            run.outcome = 'skipped';
            run.skipAt = num(e.data['atStep']) ?? (run.lastView >= 0 ? run.lastView : undefined);
          }
          run.path.push([e.timestamp, '×']);
          break;
        case 'target_not_found': {
          const missIdx = idx ?? 0;
          const cur = run.missing.get(missIdx) ?? { count: 0, id: e.stepId };
          cur.count++;
          if (e.stepId && !cur.id) cur.id = e.stepId;
          run.missing.set(missIdx, cur);
          break;
        }
      }
    }
  }

  private evict(): void {
    const max = this.options.maxRuns ?? 50_000;
    for (const key of this.runs.keys()) {
      if (this.runs.size <= max) break;
      this.runs.delete(key);
    }
  }
}

/** One-shot: payloads -> summary. */
export function aggregate(
  payloads: AnalyticsPayload[],
  options?: InsightsOptions & { now?: number },
): InsightsSummary {
  return new InsightsAggregator(options).add(payloads).summary(options?.now);
}

function mergeSegment(into: SegmentStats, from: SegmentStats): SegmentStats {
  into.runs += from.runs;
  into.completed += from.completed;
  into.skipped += from.skipped;
  into.active += from.active;
  if (from.users) {
    into.users = into.users
      ? HyperLogLog.parse(into.users).merge(HyperLogLog.parse(from.users)).serialize()
      : from.users;
  }
  for (const i in from.steps) {
    const s = from.steps[i]!;
    const t = stepOf(into, Number(i), s.id);
    t.reached += s.reached;
    t.completed += s.completed;
    t.skipped += s.skipped;
    t.dropped += s.dropped;
    t.dwellSum += s.dwellSum;
    if (s.targetMissing) t.targetMissing = (t.targetMissing ?? 0) + s.targetMissing;
    histMerge(t.dwell, s.dwell);
  }
  for (const k in from.paths) into.paths[k] = (into.paths[k] ?? 0) + from.paths[k]!;
  return into;
}

/** Combines summaries (e.g. from many browsers or exports). Path lists stay capped. */
export function mergeSummaries(...summaries: InsightsSummary[]): InsightsSummary {
  const out: InsightsSummary = { v: 1, tours: {} };
  for (const s of summaries) {
    if (s.assistant) {
      const a = (out.assistant ??= {
        queries: 0,
        matched: 0,
        unanswered: 0,
        goalsCompleted: 0,
        unmetQueries: {},
      });
      a.queries += s.assistant.queries;
      a.matched += s.assistant.matched;
      a.unanswered += s.assistant.unanswered;
      a.goalsCompleted += s.assistant.goalsCompleted;
      for (const [q, n] of Object.entries(s.assistant.unmetQueries)) {
        a.unmetQueries[q] = (a.unmetQueries[q] ?? 0) + n;
      }
    }
    for (const tour in s.tours) {
      const days = (out.tours[tour] ??= {});
      for (const day in s.tours[tour]) {
        const segs = (days[day] ??= {});
        for (const seg in s.tours[tour]![day]) {
          mergeSegment((segs[seg] ??= emptySegment()), s.tours[tour]![day]![seg]!);
        }
      }
    }
  }
  for (const days of Object.values(out.tours))
    for (const segs of Object.values(days))
      for (const seg of Object.values(segs)) keepTop(seg.paths, 50);
  return out;
}

export interface QueryOptions {
  /** Inclusive range start / end (Date or epoch ms). */
  from?: Date | number;
  to?: Date | number;
  /** Last N days ending at `to` (or now). Ignored when `from` is set. */
  days?: number;
  /** Only this segment. */
  segment?: string;
  now?: number;
}

function dayRange(o: QueryOptions): [number, number] {
  const to = dayOf(o.to !== undefined ? +o.to : (o.now ?? Date.now()));
  const from =
    o.from !== undefined ? dayOf(+o.from) : o.days ? to - Math.max(1, o.days) + 1 : -Infinity;
  return [from, to];
}

/** Merged stats for one tour over a range (and optional segment). */
export function collect(
  summary: InsightsSummary,
  tourId: string,
  o: QueryOptions = {},
): SegmentStats {
  const [from, to] = dayRange(o);
  const acc = emptySegment();
  const days = summary.tours[tourId] ?? {};
  for (const day in days) {
    const d = Number(day);
    if (d < from || d > to) continue;
    for (const seg in days[day]) {
      if (o.segment === undefined || o.segment === seg) mergeSegment(acc, days[day]![seg]!);
    }
  }
  return acc;
}

export interface TourOverview {
  runs: number;
  completed: number;
  skipped: number;
  active: number;
  users: number;
  completionRate: number;
  skipRate: number;
  /** Median / p90 time spent on a step (ms), across all steps. */
  medianStepTime: number | null;
  p90StepTime: number | null;
}

const rate = (a: number, b: number) => (b > 0 ? a / b : 0);

function overviewOf(s: SegmentStats): TourOverview {
  const dwell: Histogram = {};
  for (const st of Object.values(s.steps)) histMerge(dwell, st.dwell);
  return {
    runs: s.runs,
    completed: s.completed,
    skipped: s.skipped,
    active: s.active,
    users: HyperLogLog.parse(s.users).count(),
    completionRate: rate(s.completed, s.runs),
    skipRate: rate(s.skipped, s.runs),
    medianStepTime: histQuantile(dwell, 0.5),
    p90StepTime: histQuantile(dwell, 0.9),
  };
}

export function tourOverview(
  summary: InsightsSummary,
  tourId: string,
  o?: QueryOptions,
): TourOverview {
  return overviewOf(collect(summary, tourId, o));
}

export interface StepMetrics {
  index: number;
  id?: string;
  reached: number;
  /** Share of runs that reached this step. */
  reachRate: number;
  completionRate: number;
  skipRate: number;
  dropOffRate: number;
  avgTime: number | null;
  medianTime: number | null;
  p90Time: number | null;
  targetMissing: number;
}

/** Per-step funnel, skip, drop-off and time metrics, in step order. */
export function stepMetrics(
  summary: InsightsSummary,
  tourId: string,
  o?: QueryOptions,
): StepMetrics[] {
  const s = collect(summary, tourId, o);
  return Object.keys(s.steps)
    .map(Number)
    .sort((a, b) => a - b)
    .map((index) => {
      const st = s.steps[index]!;
      return {
        index,
        ...(st.id ? { id: st.id } : {}),
        reached: st.reached,
        reachRate: rate(st.reached, s.runs),
        completionRate: rate(st.completed, st.reached),
        skipRate: rate(st.skipped, st.reached),
        dropOffRate: rate(st.dropped, st.reached),
        avgTime: st.completed > 0 ? Math.round(st.dwellSum / st.completed) : null,
        medianTime: histQuantile(st.dwell, 0.5),
        p90Time: histQuantile(st.dwell, 0.9),
        targetMissing: st.targetMissing ?? 0,
      };
    });
}

export type TrendMetric = 'runs' | 'completed' | 'completionRate' | 'skipRate' | 'users';

/** Daily series (UTC dates, gaps filled with 0) for one metric. */
export function trend(
  summary: InsightsSummary,
  tourId: string,
  metric: TrendMetric,
  o: QueryOptions = {},
): Array<{ date: string; value: number }> {
  const days = summary.tours[tourId] ?? {};
  const [start, to] = dayRange(o);
  let from = start;
  if (from === -Infinity) {
    const present = Object.keys(days).map(Number);
    if (present.length === 0) return [];
    from = Math.min(...present);
  }
  const out: Array<{ date: string; value: number }> = [];
  for (let d = from; d <= to; d++) {
    const s = emptySegment();
    for (const seg in days[d] ?? {}) {
      if (o.segment === undefined || o.segment === seg) mergeSegment(s, days[d]![seg]!);
    }
    const value =
      metric === 'users'
        ? HyperLogLog.parse(s.users).count()
        : metric === 'completionRate'
          ? rate(s.completed, s.runs)
          : metric === 'skipRate'
            ? rate(s.skipped, s.runs)
            : s[metric];
    out.push({ date: dateOf(d), value });
  }
  return out;
}

/** Overview per segment (role, plan, cohort, ...), largest first. */
export function segmentBreakdown(
  summary: InsightsSummary,
  tourId: string,
  o: QueryOptions = {},
): Array<TourOverview & { segment: string }> {
  const [from, to] = dayRange(o);
  const bySeg = new Map<string, SegmentStats>();
  const days = summary.tours[tourId] ?? {};
  for (const day in days) {
    const d = Number(day);
    if (d < from || d > to) continue;
    for (const seg in days[day]) {
      let acc = bySeg.get(seg);
      if (!acc) bySeg.set(seg, (acc = emptySegment()));
      mergeSegment(acc, days[day]![seg]!);
    }
  }
  return [...bySeg]
    .map(([segment, s]) => ({ segment, ...overviewOf(s) }))
    .sort((a, b) => b.runs - a.runs);
}

export interface TourComparison {
  a: TourOverview;
  b: TourOverview;
  /** Completion rate of b minus a (absolute). */
  completionLift: number;
  /** Two-sided p-value of the completion difference, or null if not computable. */
  pValue: number | null;
}

/** Tour A vs tour B (or the same tour across two ranges via `oa` / `ob`). */
export function compareTours(
  summary: InsightsSummary,
  a: string,
  b: string,
  oa: QueryOptions = {},
  ob: QueryOptions = oa,
): TourComparison {
  const A = tourOverview(summary, a, oa);
  const B = tourOverview(summary, b, ob);
  return {
    a: A,
    b: B,
    completionLift: B.completionRate - A.completionRate,
    pValue: twoProportionPValue(B.completed, B.runs, A.completed, A.runs),
  };
}

/** Most common step paths (journeys), e.g. `['0','1','0','1','2','✓']`. */
export function topPaths(
  summary: InsightsSummary,
  tourId: string,
  o: QueryOptions = {},
  limit = 5,
): Array<{ path: string[]; count: number; share: number }> {
  const { paths } = collect(summary, tourId, o);
  let total = 0;
  for (const k in paths) total += paths[k]!;
  return Object.entries(paths)
    .sort((x, y) => y[1] - x[1])
    .slice(0, limit)
    .map(([k, count]) => ({ path: k.split('>'), count, share: rate(count, total) }));
}

/** Tour ids present in a summary. */
export const tourIds = (summary: InsightsSummary): string[] => Object.keys(summary.tours);

/** Most frequent unanswered assistant queries sorted by count descending. */
export function topUnmetQueries(
  summary: InsightsSummary,
  limit = 10,
): Array<{ query: string; count: number }> {
  return Object.entries(summary.assistant?.unmetQueries ?? {})
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([query, count]) => ({ query, count }));
}
