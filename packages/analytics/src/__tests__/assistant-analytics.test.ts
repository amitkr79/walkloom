import { describe, it, expect, afterEach } from 'vitest';
import { AnalyticsReporter, type AnalyticsPayload } from '../index';
import { aggregate, mergeSummaries, topUnmetQueries } from '../insights';

afterEach(() => {
  Object.defineProperty(navigator, 'doNotTrack', { value: '0', configurable: true });
  Object.defineProperty(navigator, 'globalPrivacyControl', {
    value: undefined,
    configurable: true,
  });
});

describe('§10.4 Unmet-Intent Assistant Analytics', () => {
  it('records assistant events and respects GPC + privacy.redact', async () => {
    const batches: AnalyticsPayload[] = [];
    const reporter = new AnalyticsReporter({
      consent: true,
      batchSize: 10,
      flushInterval: 0,
      privacy: { redact: ['query'] },
      exporters: [(p) => void batches.push(p)],
    });

    reporter.reportAssistant({ type: 'assistant:query', query: 'renew driving license' });
    reporter.reportAssistant({
      type: 'assistant:matched',
      query: 'renew driving license',
      intentId: 'renew-license',
      tier: 'tier1-lexical',
      confidence: 0.92,
    });
    reporter.reportAssistant({ type: 'assistant:unanswered', query: 'apply for boat tag' });
    reporter.reportAssistant({
      type: 'assistant:goal-completed',
      intentId: 'renew-license',
      title: 'Renew Driving License',
      stepsCompleted: 3,
    });

    await reporter.flush(true);
    reporter.destroy();

    expect(batches).toHaveLength(1);
    const events = batches[0]!.events;
    expect(events.map((e) => e.type)).toEqual([
      'assistant:query',
      'assistant:matched',
      'assistant:unanswered',
      'assistant:goal-completed',
    ]);
    expect(events[0]!.data['query']).toBeUndefined();

    // Respects GPC opt-out
    Object.defineProperty(navigator, 'globalPrivacyControl', { value: true, configurable: true });
    const gpcBatches: AnalyticsPayload[] = [];
    const gpcReporter = new AnalyticsReporter({
      consent: true,
      batchSize: 1,
      flushInterval: 0,
      exporters: [(p) => void gpcBatches.push(p)],
    });
    gpcReporter.reportAssistant({ type: 'assistant:query', query: 'should not track' });
    await gpcReporter.flush(true);
    gpcReporter.destroy();
    expect(gpcBatches).toHaveLength(0);
  });

  it('aggregates unmet queries and merges assistant stats in InsightsAggregator', async () => {
    const sent: AnalyticsPayload[] = [];
    const reporter = new AnalyticsReporter({
      consent: true,
      batchSize: 10,
      flushInterval: 0,
      exporters: [(p) => void sent.push(p)],
    });

    reporter.reportAssistant({ type: 'assistant:query', query: 'Boat Tax' });
    reporter.reportAssistant({ type: 'assistant:unanswered', query: 'Boat Tax' });
    reporter.reportAssistant({ type: 'assistant:query', query: 'boat tax' });
    reporter.reportAssistant({ type: 'assistant:unanswered', query: 'boat tax' });
    reporter.reportAssistant({ type: 'assistant:query', query: 'Renew license' });
    reporter.reportAssistant({
      type: 'assistant:matched',
      query: 'Renew license',
      intentId: 'renew-license',
      tier: 'tier1-vector',
      confidence: 0.95,
    });
    reporter.reportAssistant({
      type: 'assistant:goal-completed',
      intentId: 'renew-license',
      title: 'Renew License',
      stepsCompleted: 2,
    });
    await reporter.flush(true);
    reporter.destroy();

    const s1 = aggregate(sent);
    expect(s1.assistant).toEqual({
      queries: 3,
      matched: 1,
      unanswered: 2,
      goalsCompleted: 1,
      unmetQueries: { 'boat tax': 2 },
    });

    const merged = mergeSummaries(s1, s1);
    expect(merged.assistant?.queries).toBe(6);
    expect(topUnmetQueries(merged)).toEqual([{ query: 'boat tax', count: 4 }]);
  });
});
