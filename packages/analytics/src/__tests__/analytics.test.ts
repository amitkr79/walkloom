import { describe, it, expect, vi, afterEach } from 'vitest';
import { WalkLoomEngine } from '@walkloom/core';
import {
  AnalyticsReporter,
  ABTestEngine,
  twoProportionPValue,
  trackExporter,
  ga4Exporter,
  eventsToCSV,
  type AnalyticsPayload,
} from '../index';
import { renderFunnelChart } from '../dashboard';

afterEach(() => {
  document.body.innerHTML = '';
  localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const event = (type = 'step_viewed') => ({ type, tourId: 't', data: {} });

describe('AnalyticsReporter', () => {
  it('reports engine lifecycle events through exporters', async () => {
    document.body.innerHTML = '<div data-tour="a"></div>';
    const batches: AnalyticsPayload[] = [];
    const reporter = new AnalyticsReporter({
      consent: true,
      exporters: [(p) => void batches.push(p)],
      flushInterval: 0,
      batchSize: 100,
    });
    const engine = new WalkLoomEngine({
      id: 't',
      headless: true,
      steps: [{ target: 'a' }],
      behavior: { scrollBehavior: 'none' },
    });
    const detach = reporter.attach(engine);

    await engine.start();
    await engine.next();
    await reporter.flush();

    expect(batches[0]!.events.map((e) => e.type)).toEqual([
      'tour_started',
      'step_viewed',
      'step_completed',
      'tour_completed',
    ]);
    detach();
    reporter.destroy();
    engine.destroy();
  });

  it('retries failed batches with backoff and keeps order', async () => {
    let fail = true;
    const delivered: string[][] = [];
    const reporter = new AnalyticsReporter({
      consent: true,
      flushInterval: 0,
      batchSize: 100,
      exporters: [
        (p) => {
          if (fail) throw new Error('down');
          delivered.push(p.events.map((e) => e.type));
        },
      ],
    });
    reporter.report(event('a'));
    await reporter.flush();
    expect(reporter.getPendingCount()).toBe(1);

    reporter.report(event('b'));
    await reporter.flush(); // still in backoff: no attempt
    fail = false;
    await reporter.flush(true);
    expect(delivered).toEqual([['a', 'b']]);
    reporter.destroy();
  });

  it('bounds the queue during an outage', async () => {
    const reporter = new AnalyticsReporter({
      consent: true,
      flushInterval: 0,
      batchSize: 1e9,
      maxQueueSize: 5,
      exporters: [() => Promise.reject(new Error('x'))],
    });
    for (let i = 0; i < 20; i++) reporter.report(event(String(i)));
    expect(reporter.getPendingCount()).toBe(5);
    reporter.destroy();
  });

  it('sends nothing without consent and drops queued events on revoke', async () => {
    const exporter = vi.fn();
    const reporter = new AnalyticsReporter({
      consent: false,
      flushInterval: 0,
      exporters: [exporter],
    });
    reporter.report(event());
    expect(reporter.getPendingCount()).toBe(0);
    reporter.setConsent(true);
    reporter.report(event());
    reporter.setConsent(false);
    await reporter.flush();
    expect(exporter).not.toHaveBeenCalled();
    reporter.destroy();
  });

  it('holds events while offline', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    const exporter = vi.fn();
    const reporter = new AnalyticsReporter({
      consent: true,
      flushInterval: 0,
      exporters: [exporter],
    });
    reporter.report(event());
    await reporter.flush(true);
    expect(exporter).not.toHaveBeenCalled();
    expect(reporter.getPendingCount()).toBe(1);
    reporter.destroy();
  });
});

describe('exporters', () => {
  const payload: AnalyticsPayload = {
    tourId: 't',
    sessionId: 's',
    timestamp: 0,
    events: [
      {
        type: 'step_viewed',
        tourId: 't',
        stepId: 'x',
        data: { stepIndex: 1, nested: { a: 1 } },
        timestamp: 0,
      },
    ],
  };

  it('maps events to track calls', () => {
    const track = vi.fn();
    void trackExporter(track)(payload);
    expect(track).toHaveBeenCalledWith(
      'walkloom_step_viewed',
      expect.objectContaining({ tour_id: 't', step_id: 'x', stepIndex: 1 }),
    );
  });

  it('keeps GA4 params primitive', () => {
    const gtag = vi.fn();
    void ga4Exporter(gtag)(payload);
    const params = gtag.mock.calls[0]![2];
    expect(params).not.toHaveProperty('nested');
    expect(params.stepIndex).toBe(1);
  });

  it('escapes CSV fields', () => {
    const csv = eventsToCSV([{ type: 'a,b', tourId: 't"1', data: { x: 1 }, timestamp: 0 }]);
    expect(csv.split('\r\n')[1]).toBe('1970-01-01T00:00:00.000Z,"a,b","t""1",,"{""x"":1}"');
  });
});

describe('ABTestEngine', () => {
  it('buckets fractional weights correctly and deterministically', () => {
    const counts = { a: 0, b: 0 };
    for (let i = 0; i < 2000; i++) {
      localStorage.clear();
      const engine = new ABTestEngine();
      engine.createTest({
        id: 't',
        variants: [
          { id: 'a', weight: 0.2, tourConfig: {} },
          { id: 'b', weight: 0.8, tourConfig: {} },
        ],
      });
      counts[engine.getVariant('t', `user-${i}`).id as 'a' | 'b']++;
    }
    expect(counts.a / 2000).toBeGreaterThan(0.15);
    expect(counts.a / 2000).toBeLessThan(0.25);
  });

  it('counts each user once', () => {
    const engine = new ABTestEngine();
    engine.createTest({
      id: 't',
      variants: [
        { id: 'a', tourConfig: {} },
        { id: 'b', tourConfig: {} },
      ],
    });
    const v = engine.getVariant('t', 'u1');
    engine.getVariant('t', 'u1');
    engine.recordConversion('t', v.id);
    engine.recordConversion('t', v.id);
    const r = engine.getResults('t');
    expect(r.totalImpressions).toBe(1);
    expect(r.totalConversions).toBe(1);
  });

  it('computes a correct two-proportion p-value', () => {
    // 200/1000 vs 150/1000: z ≈ 2.94, p ≈ 0.0033
    expect(twoProportionPValue(200, 1000, 150, 1000)!).toBeCloseTo(0.0033, 3);
    expect(twoProportionPValue(0, 0, 1, 10)).toBeNull();
  });
});

describe('renderFunnelChart', () => {
  it('renders bars, drop-off labels, and an accessible table', () => {
    const host = document.createElement('div');
    renderFunnelChart(host, {
      tourId: 't',
      steps: [
        { stepId: 'a', stepIndex: 0, reached: 100, completed: 80, dropOff: 20 },
        { stepId: 'b', stepIndex: 1, reached: 50, completed: 50, dropOff: 0 },
      ],
    });
    const bars = host.querySelectorAll<HTMLElement>('.wl-funnel__bar');
    expect(bars[1]!.style.width).toBe('50%');
    expect(host.querySelector('.wl-funnel__drop')?.textContent).toBe('−50%');
    expect(host.querySelectorAll('tbody tr')).toHaveLength(2);
    expect(host.querySelector('.wl-funnel__rows')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('shows an empty state with no data', () => {
    const host = document.createElement('div');
    renderFunnelChart(host, { tourId: 't', steps: [] });
    expect(host.textContent).toContain('No tour activity yet');
  });

  it('tracks runtime target:not-found misses across reporter and collector', async () => {
    const { AnalyticsCollector } = await import('../index');
    const batches: AnalyticsPayload[] = [];
    const reporter = new AnalyticsReporter({
      consent: true,
      exporters: [(p) => void batches.push(p)],
      flushInterval: 0,
      batchSize: 100,
    });
    const collector = new AnalyticsCollector();
    const engine = new WalkLoomEngine({
      id: 'miss-tour',
      headless: true,
      behavior: { scrollBehavior: 'none', targetTimeout: 20, targetRetryInterval: 5 },
      steps: [{ id: 'missing-1', target: { selector: '#does-not-exist' }, title: 'Gone' }],
    });
    reporter.attach(engine);
    collector.attach(engine);

    await engine.start();
    await reporter.flush();

    const missEvent = batches.flatMap((b) => b.events).find((e) => e.type === 'target_not_found');
    expect(missEvent).toBeDefined();
    expect(missEvent?.stepId).toBe('missing-1');
    expect(missEvent?.data).toMatchObject({
      stepIndex: 0,
      target: { selector: '#does-not-exist' },
    });
    expect(collector.getStepAnalytics('missing-1')?.missingTargetCount).toBeGreaterThanOrEqual(1);
    expect(collector.getAnalytics().missingTargetCount).toBeGreaterThanOrEqual(1);

    reporter.destroy();
    collector.detach();
    engine.destroy();
  });
});

describe('A/B cross-browser aggregation', () => {
  it('reports exposures and conversions and computes results from aggregated counts', async () => {
    const { ABTestEngine, computeABResults } = await import('../ab-testing');
    localStorage.clear();
    const exposures: unknown[] = [];
    const conversions: unknown[] = [];
    const ab = new ABTestEngine({
      onExposure: (e) => exposures.push(e),
      onConversion: (e) => conversions.push(e),
    });
    const test = {
      id: 't',
      variants: [
        { id: 'a', tourConfig: {} },
        { id: 'b', tourConfig: {} },
      ],
    };
    ab.createTest(test);
    const v = ab.getVariant('t', 'user-1');
    ab.recordConversion('t', v.id);
    expect(exposures).toEqual([{ testId: 't', variantId: v.id, unitId: 'user-1' }]);
    expect(conversions).toEqual([{ testId: 't', variantId: v.id, unitId: 'user-1' }]);

    const results = computeABResults(test, {
      a: { impressions: 1000, conversions: 100 },
      b: { impressions: 1000, conversions: 160 },
    });
    expect(results.winner).toBe('b');
    expect(results.pValue).toBeLessThan(0.05);
  });
});
