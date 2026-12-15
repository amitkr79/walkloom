import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  AnalyticsReporter,
  ABTestEngine,
  getAnonymousId,
  exportLocalData,
  deleteLocalData,
  pseudonymize,
  statsigAssigner,
  type AnalyticsPayload,
  type AnalyticsEvent,
} from '../index';
import {
  InsightsAggregator,
  HyperLogLog,
  aggregate,
  mergeSummaries,
  tourOverview,
  stepMetrics,
  trend,
  segmentBreakdown,
  compareTours,
  topPaths,
  histAdd,
  histQuantile,
  histMerge,
  type Histogram,
} from '../insights';
import { renderDashboard, createLiveDashboard } from '../dashboard';

afterEach(() => {
  document.body.innerHTML = '';
  localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const T0 = Date.UTC(2026, 10, 1, 12);
const DAY = 864e5;

function run(
  sessionId: string,
  steps: Array<['view' | 'done', number, number?]>,
  end: 'completed' | 'skipped' | null,
  opts: { t?: number; tourId?: string; userId?: string; traits?: Record<string, unknown> } = {},
): AnalyticsPayload {
  const tourId = opts.tourId ?? 'onboarding';
  let t = opts.t ?? T0;
  const ev = (
    type: string,
    data: Record<string, unknown> = {},
    stepId?: string,
  ): AnalyticsEvent => ({
    type,
    tourId,
    data,
    timestamp: (t += 1000),
    ...(stepId ? { stepId } : {}),
  });
  const events = [ev('tour_started', { totalSteps: 3 })];
  let last = 0;
  for (const [kind, i, dwell] of steps) {
    last = i;
    events.push(
      kind === 'view'
        ? ev('step_viewed', { stepIndex: i }, `s${i}`)
        : ev('step_completed', { stepIndex: i, dwellTime: dwell ?? 2000 }, `s${i}`),
    );
  }
  if (end === 'completed') events.push(ev('tour_completed', { duration: 1 }));
  if (end === 'skipped') events.push(ev('tour_skipped', { atStep: last }));
  return {
    tourId,
    sessionId,
    timestamp: t,
    events,
    anonymousId: `anon-${sessionId}`,
    ...(opts.userId ? { userId: opts.userId } : {}),
    ...(opts.traits ? { traits: opts.traits } : {}),
  };
}

const full = (id: string, o = {}) =>
  run(
    id,
    [
      ['view', 0],
      ['done', 0, 1000],
      ['view', 1],
      ['done', 1, 3000],
      ['view', 2],
      ['done', 2, 5000],
    ],
    'completed',
    o,
  );
const skipAt1 = (id: string, o = {}) =>
  run(
    id,
    [
      ['view', 0],
      ['done', 0, 1500],
      ['view', 1],
    ],
    'skipped',
    o,
  );
const abandonAt2 = (id: string, o = {}) =>
  run(
    id,
    [
      ['view', 0],
      ['done', 0],
      ['view', 1],
      ['done', 1],
      ['view', 2],
    ],
    null,
    o,
  );

describe('privacy & identity', () => {
  it('persists consent with policy version and re-asks on a new version', () => {
    const r1 = new AnalyticsReporter({ consent: false, consentVersion: 'v1', flushInterval: 0 });
    r1.setConsent(true);
    expect(r1.getConsent()).toMatchObject({ granted: true, version: 'v1' });
    expect(
      new AnalyticsReporter({ consent: false, consentVersion: 'v1', flushInterval: 0 }).getConsent()
        .granted,
    ).toBe(true);
    expect(
      new AnalyticsReporter({ consent: false, consentVersion: 'v2', flushInterval: 0 }).getConsent()
        .granted,
    ).toBe(false);
  });

  it('honors Global Privacy Control unless disabled', () => {
    vi.stubGlobal('navigator', { ...navigator, globalPrivacyControl: true });
    const r = new AnalyticsReporter({ consent: true, flushInterval: 0 });
    r.report({ type: 'x', tourId: 't', data: {} });
    expect(r.getPendingCount()).toBe(0);
    const r2 = new AnalyticsReporter({
      consent: true,
      flushInterval: 0,
      privacy: { respectDoNotTrack: false },
    });
    r2.report({ type: 'x', tourId: 't', data: {} });
    expect(r2.getPendingCount()).toBe(1);
  });

  it('identifies with pseudonymized ids, redacts fields, and attaches ids to payloads', async () => {
    const sent: AnalyticsPayload[] = [];
    const r = new AnalyticsReporter({
      consent: true,
      flushInterval: 0,
      exporters: [(p) => void sent.push(p)],
      privacy: { pseudonymizeUserId: { salt: 's' }, redact: ['email'] },
    });
    r.identify('user-42', { plan: 'pro', email: 'a@b.c' });
    r.report({ type: 'x', tourId: 't', data: { email: 'a@b.c', ok: 1 } });
    await r.flush(true);
    const p = sent[0]!;
    expect(p.userId).toBe(pseudonymize('user-42', 's'));
    expect(p.userId).not.toContain('42');
    expect(p.traits).toEqual({ plan: 'pro' });
    expect(p.events[0]!.data).toEqual({ ok: 1 });
    expect(p.anonymousId).toBe(getAnonymousId());
  });

  it('forget() erases local data, rotates ids and notifies the app', async () => {
    const onForget = vi.fn();
    const r = new AnalyticsReporter({ consent: true, flushInterval: 0, onForget });
    r.identify('u1');
    const before = getAnonymousId();
    localStorage.setItem('walkloom_ab_state', '{}');
    localStorage.setItem('unrelated', '1');
    expect(Object.keys(exportLocalData())).toContain('walkloom_ab_state');
    await r.forget();
    expect(onForget).toHaveBeenCalledWith({ anonymousId: before, userId: 'u1' });
    expect(localStorage.getItem('walkloom_ab_state')).toBeNull();
    expect(localStorage.getItem('unrelated')).toBe('1');
    expect(getAnonymousId()).not.toBe(before);
    expect(deleteLocalData()).toBeGreaterThan(0); // the new anon id
  });

  it('drops queued events older than maxEventAge', async () => {
    vi.useFakeTimers();
    const sent: AnalyticsPayload[] = [];
    const r = new AnalyticsReporter({
      consent: true,
      flushInterval: 0,
      maxEventAge: 1000,
      exporters: [(p) => void sent.push(p)],
    });
    r.report({ type: 'old', tourId: 't', data: {} });
    vi.advanceTimersByTime(5000);
    r.report({ type: 'new', tourId: 't', data: {} });
    await r.flush(true);
    expect(sent[0]!.events.map((e) => e.type)).toEqual(['new']);
  });
});

describe('A/B testing consistency & integrations', () => {
  const test = {
    id: 'ab',
    variants: [
      { id: 'a', tourConfig: {} },
      { id: 'b', tourConfig: {} },
      { id: 'c', tourConfig: {} },
    ],
  };

  it('keeps anonymous users in the same bucket even without the assignment cache', () => {
    const picks = new Set<string>();
    for (let i = 0; i < 5; i++) {
      localStorage.removeItem('walkloom_ab_assign_ab');
      const e = new ABTestEngine();
      e.createTest(test);
      picks.add(e.getVariant('ab').id);
    }
    expect(picks.size).toBe(1);
  });

  it('uses an external assigner and falls back on unknown variants', () => {
    const exp = { get: vi.fn().mockReturnValueOnce('c').mockReturnValueOnce('zzz') };
    const e = new ABTestEngine({ assign: statsigAssigner({ getExperiment: () => exp }) });
    e.createTest(test);
    expect(e.getVariant('ab', 'u1').id).toBe('c');
    e.createTest({ ...test, id: 'ab2' });
    expect(['a', 'b', 'c']).toContain(e.getVariant('ab2', 'u1').id);
  });
});

describe('sketches', () => {
  it('HyperLogLog estimates distinct counts and merges as a union', () => {
    const a = new HyperLogLog();
    const b = new HyperLogLog();
    for (let i = 0; i < 6000; i++) a.add(`u${i}`);
    for (let i = 4000; i < 10000; i++) b.add(`u${i}`);
    expect(Math.abs(a.count() - 6000) / 6000).toBeLessThan(0.08);
    const union = HyperLogLog.parse(a.serialize()).merge(HyperLogLog.parse(b.serialize()));
    expect(Math.abs(union.count() - 10000) / 10000).toBeLessThan(0.08);

    const small = new HyperLogLog();
    for (const id of ['x', 'y', 'z', 'x']) small.add(id);
    expect(small.count()).toBe(3);
    expect(small.serialize().startsWith('s')).toBe(true);
    expect(HyperLogLog.parse(small.serialize()).count()).toBe(3);
  });

  it('histogram quantiles stay within ~8% and merge additively', () => {
    let seed = 3;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const values = Array.from({ length: 4000 }, () => Math.round(100 + rnd() ** 2 * 20000));
    const h1: Histogram = {};
    const h2: Histogram = {};
    values.forEach((v, i) => histAdd(i % 2 ? h1 : h2, v));
    const merged = histMerge({ ...h1 }, h2);
    const sorted = [...values].sort((x, y) => x - y);
    for (const q of [0.5, 0.9]) {
      const exact = sorted[Math.floor(q * (sorted.length - 1))]!;
      expect(Math.abs(histQuantile(merged, q)! - exact) / exact).toBeLessThan(0.08);
    }
    expect(histQuantile({}, 0.5)).toBeNull();
  });
});

describe('insights aggregation', () => {
  const now = T0 + DAY; // abandoned runs are idle by then
  const payloads = [full('s1'), full('s2'), skipAt1('s3'), abandonAt2('s4')];

  it('computes completion, skip and drop-off per step', () => {
    const s = aggregate(payloads, { now });
    const o = tourOverview(s, 'onboarding', { now });
    expect(o).toMatchObject({ runs: 4, completed: 2, skipped: 1, active: 0, users: 4 });
    expect(o.completionRate).toBe(0.5);
    const steps = stepMetrics(s, 'onboarding', { now });
    expect(steps.map((x) => x.reached)).toEqual([4, 4, 3]);
    expect(steps[1]!.skipRate).toBeCloseTo(1 / 4);
    expect(steps[1]!.dropOffRate).toBeCloseTo(1 / 4); // the skipper
    expect(steps[2]!.dropOffRate).toBeCloseTo(1 / 3); // the abandoner
    expect(steps[2]!.medianTime).toBeGreaterThan(4500);
  });

  it('ignores duplicate deliveries and splits restarts into new runs', () => {
    const p = skipAt1('dup');
    const agg = new InsightsAggregator().add([p, p]);
    expect(tourOverview(agg.summary(now), 'onboarding', { now }).runs).toBe(1);
    agg.add(full('dup', { t: T0 + 60_000 }));
    expect(tourOverview(agg.summary(now), 'onboarding', { now })).toMatchObject({
      runs: 2,
      completed: 1,
      skipped: 1,
    });
  });

  it('merging partial summaries matches one pass over all events', () => {
    const all = aggregate(payloads, { now });
    const merged = mergeSummaries(
      aggregate(payloads.slice(0, 2), { now }),
      aggregate(payloads.slice(2), { now }),
    );
    expect(tourOverview(merged, 'onboarding', { now })).toEqual(
      tourOverview(all, 'onboarding', { now }),
    );
    expect(stepMetrics(merged, 'onboarding', { now })).toEqual(
      stepMetrics(all, 'onboarding', { now }),
    );
  });

  it('supports segments, trends, comparisons and top paths', () => {
    const s = aggregate(
      [
        full('a', { traits: { plan: 'pro' } }),
        full('b', { traits: { plan: 'pro' }, t: T0 + DAY }),
        skipAt1('c', { traits: { plan: 'free' } }),
        run('d', [['view', 0]], 'skipped', { tourId: 'other', traits: { plan: 'free' } }),
      ],
      { now: T0 + 2 * DAY, segmentBy: (p) => p.traits?.['plan'] as string },
    );
    const q = { now: T0 + 2 * DAY };
    expect(segmentBreakdown(s, 'onboarding', q).map((x) => [x.segment, x.runs])).toEqual([
      ['pro', 2],
      ['free', 1],
    ]);
    expect(tourOverview(s, 'onboarding', { ...q, segment: 'pro' }).completionRate).toBe(1);
    expect(trend(s, 'onboarding', 'runs', { ...q, days: 3 }).map((x) => x.value)).toEqual([
      2, 1, 0,
    ]);
    const cmp = compareTours(s, 'other', 'onboarding', q);
    expect(cmp.completionLift).toBeCloseTo(2 / 3);
    expect(cmp.pValue).not.toBeNull();
    expect(topPaths(s, 'onboarding', q)[0]).toMatchObject({ path: ['0', '1', '2', '✓'], count: 2 });
  });

  it('exposes anonymized journeys and applies retention', () => {
    const agg = new InsightsAggregator({ retentionDays: 30 }).add([
      full('old', { t: T0 - 60 * DAY }),
      skipAt1('new'),
    ]);
    const j = agg.journeys({ now });
    expect(j).toHaveLength(2);
    expect(JSON.stringify(j)).not.toMatch(/old|new|anon/);
    expect(j[0]!.events.map((e) => e.kind)).toEqual(['view', 'view', 'skip']);
    agg.summary(now);
    expect(agg.size).toBe(1);
  });
});

describe('dashboard', () => {
  const now = () => T0 + DAY;
  const summary = () =>
    aggregate(
      [full('s1', { traits: { plan: 'pro' } }), skipAt1('s2', { traits: { plan: 'free' } })],
      {
        now: now(),
        segmentBy: (p) => p.traits?.['plan'] as string,
      },
    );

  it('renders KPIs, heatmap, funnel, segments and paths; keeps controls across updates', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = renderDashboard(host, summary(), { now, days: 7 });
    expect(host.querySelectorAll('.wl-dash__kpi')).toHaveLength(5);
    expect(host.textContent).toContain('50%'); // completion
    expect(host.querySelectorAll('tbody tr').length).toBeGreaterThanOrEqual(3);
    expect(host.querySelector('.wl-funnel')).not.toBeNull();
    expect(host.textContent).toContain('Top paths');

    const seg = host.querySelector<HTMLSelectElement>('select[aria-label="Segment"]')!;
    expect(seg.hidden).toBe(false);
    seg.value = 'pro';
    seg.dispatchEvent(new Event('change'));
    expect(host.querySelector('select[aria-label="Segment"]')).toBe(seg); // same node: focus kept
    expect(host.querySelector('.wl-dash__kpis')!.textContent).toContain('100%');
    view.update(summary());
    view.destroy();
    expect(host.children).toHaveLength(0);
  });

  it('labels top paths and replays by step id, not just index', () => {
    const host = document.createElement('div');
    renderDashboard(host, summary(), {
      now,
      stepLabel: (i, id) => (id ? `L-${id}` : `index-${i}`),
    });
    expect(host.textContent).toContain('L-s0 → L-s1 → L-s2 → done');
    expect(host.textContent).not.toContain('index-');
  });

  it('exports CSV via a download link', () => {
    const create = vi.fn(() => 'blob:x');
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: create, revokeObjectURL: vi.fn() }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const host = document.createElement('div');
    renderDashboard(host, summary(), { now });
    [...host.querySelectorAll('button')].find((b) => b.textContent === 'Export CSV')!.click();
    expect(create).toHaveBeenCalled();
    expect(click).toHaveBeenCalled();
  });

  it('live mode re-renders from reporter batches and replays journeys', () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0 + 10_000);
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const host = document.createElement('div');
    const live = createLiveDashboard(host, { throttleMs: 100 });
    expect(host.textContent).toContain('Live');
    live.exporter(full('s1'));
    vi.advanceTimersByTime(150);
    expect(host.querySelector('.wl-dash__kpis')!.textContent).toContain('100%');
    const replay = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Replay')!;
    replay.click();
    expect(host.querySelectorAll('.wl-dash__dot[data-on]').length).toBeGreaterThan(0);
    live.destroy();
  });

  it('aggregates and merges target_not_found counts into stepMetrics', () => {
    const p1: AnalyticsPayload = {
      tourId: 't-miss',
      sessionId: 's1',
      timestamp: T0,
      events: [
        { type: 'tour_started', tourId: 't-miss', data: { totalSteps: 2 }, timestamp: T0 + 10 },
        {
          type: 'target_not_found',
          tourId: 't-miss',
          stepId: 'missing-step',
          data: { stepIndex: 1, target: '#gone' },
          timestamp: T0 + 20,
        },
      ],
    };
    const p2: AnalyticsPayload = { ...p1, sessionId: 's2' };
    const merged = mergeSummaries(
      aggregate([p1], { now: T0 + 50 }),
      aggregate([p2], { now: T0 + 50 }),
    );
    const metrics = stepMetrics(merged, 't-miss', { now: T0 + 50 });
    expect(metrics).toHaveLength(1);
    expect(metrics[0]).toMatchObject({ index: 1, id: 'missing-step', targetMissing: 2 });
  });
});

describe('consent default', () => {
  it('is opt-in: nothing is exported until consent is granted', async () => {
    localStorage.removeItem('walkloom_consent');
    const exporter = vi.fn();
    const reporter = new AnalyticsReporter({ exporters: [exporter], flushInterval: 0 });
    expect(reporter.getConsent().granted).toBe(false);
    reporter.report({ type: 'tour:start', tourId: 't' } as never);
    await reporter.flush(true);
    expect(exporter).not.toHaveBeenCalled();
    expect(reporter.getPendingCount()).toBe(0);

    reporter.setConsent(true);
    reporter.report({ type: 'tour:start', tourId: 't' } as never);
    await reporter.flush(true);
    expect(exporter).toHaveBeenCalledOnce();
    reporter.destroy();
  });
});
