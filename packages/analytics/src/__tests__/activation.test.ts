import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { WalkLoomEngine } from '@walkloom/core';
import { ActivationTracker, computeActivationLift, type ActivationRecord } from '../activation';

/**
 * Activation analytics answer the buyer's question — did the tour move the
 * number that matters — rather than the vanity one.
 */

const engines: WalkLoomEngine[] = [];

function makeEngine(id = 'onboarding') {
  const engine = new WalkLoomEngine({
    id,
    headless: true,
    behavior: { scrollBehavior: 'none' },
    steps: [
      { type: 'modal', title: 'One' },
      { type: 'modal', title: 'Two' },
    ],
  });
  engines.push(engine);
  return engine;
}

/** `users` records in one cohort, `activated` of which reached the goal. */
function cohort(
  cohortName: ActivationRecord['cohort'],
  users: number,
  activated: number,
): ActivationRecord[] {
  return Array.from({ length: users }, (_, i) => ({
    tourId: 'onboarding',
    goal: 'project_created',
    cohort: cohortName,
    reachedGoal: i < activated,
    timeToGoal: i < activated ? (i + 1) * 1000 : undefined,
  }));
}

beforeEach(() => localStorage.clear());

afterEach(() => {
  for (const e of engines.splice(0)) e.destroy();
  localStorage.clear();
  vi.useRealTimers();
});

describe('ActivationTracker', () => {
  it('records exposure when the tour starts and completion when it finishes', async () => {
    const tracker = new ActivationTracker({ goal: 'project_created', persistKey: null });
    const engine = makeEngine();
    tracker.attach(engine);

    await engine.start();
    expect(tracker.getRecord()?.cohort).toBe('exposed');

    await engine.next();
    await engine.next();
    expect(tracker.getRecord()?.cohort).toBe('completed');
  });

  it('never downgrades a completed tour back to merely exposed', async () => {
    const tracker = new ActivationTracker({ goal: 'project_created', persistKey: null });
    tracker.expose('onboarding', 'completed');
    tracker.expose('onboarding', 'exposed');
    expect(tracker.getRecord()?.cohort).toBe('completed');
  });

  it('counts a goal reached inside the window', () => {
    const tracker = new ActivationTracker({ goal: 'project_created', persistKey: null });
    tracker.expose('onboarding');
    expect(tracker.recordGoal()).toBe(true);

    const record = tracker.getRecord()!;
    expect(record.reachedGoal).toBe(true);
    expect(record.goal).toBe('project_created');
  });

  it('refuses to credit the tour outside the attribution window', () => {
    const tracker = new ActivationTracker({
      goal: 'project_created',
      window: '1d',
      persistKey: null,
    });
    tracker.expose('onboarding');

    const eightDaysLater = Date.now() + 8 * 864e5;
    expect(tracker.recordGoal(eightDaysLater)).toBe(false);
    expect(tracker.getRecord()?.reachedGoal).toBe(false);
  });

  it('records the goal only once', () => {
    const tracker = new ActivationTracker({ goal: 'project_created', persistKey: null });
    tracker.expose('onboarding');
    expect(tracker.recordGoal()).toBe(true);
    expect(tracker.recordGoal()).toBe(false);
  });

  it('ignores a goal from a user who was never exposed', () => {
    const tracker = new ActivationTracker({ goal: 'project_created', persistKey: null });
    expect(tracker.recordGoal()).toBe(false);
    expect(tracker.getRecord()).toBeNull();
  });

  it('tracks a control user who never saw the tour', () => {
    const tracker = new ActivationTracker({ goal: 'project_created', persistKey: null });
    tracker.recordControl('onboarding');
    tracker.recordGoal();

    const record = tracker.getRecord()!;
    expect(record.cohort).toBe('control');
    expect(record.reachedGoal).toBe(true);
  });

  it('reports each change so the record can be sent upstream', () => {
    const seen: ActivationRecord[] = [];
    const tracker = new ActivationTracker({
      goal: 'project_created',
      persistKey: null,
      onRecord: (r) => seen.push({ ...r }),
    });
    tracker.expose('onboarding');
    tracker.recordGoal();

    expect(seen.map((r) => r.reachedGoal)).toEqual([false, true]);
  });

  it('survives a reload', () => {
    const first = new ActivationTracker({ goal: 'project_created', persistKey: 'demo' });
    first.expose('onboarding', 'completed');
    first.recordGoal();

    const second = new ActivationTracker({ goal: 'project_created', persistKey: 'demo' });
    expect(second.getRecord()).toMatchObject({ cohort: 'completed', reachedGoal: true });
  });

  it('stops listening after destroy', async () => {
    const tracker = new ActivationTracker({ goal: 'project_created', persistKey: null });
    const engine = makeEngine();
    tracker.attach(engine);
    tracker.destroy();

    await engine.start();
    expect(tracker.getRecord()).toBeNull();
  });
});

describe('computeActivationLift', () => {
  it('reports a real, significant lift', () => {
    const records = [...cohort('completed', 400, 240), ...cohort('control', 400, 120)];
    const lift = computeActivationLift(records);

    expect(lift.absoluteLift).toBeCloseTo(0.3, 5);
    expect(lift.relativeLift).toBeCloseTo(1, 5);
    expect(lift.significant).toBe(true);
    expect(lift.summary).toContain('60.0%');
    expect(lift.summary).toContain('30.0%');
  });

  it('refuses to call a small difference significant', () => {
    const records = [...cohort('completed', 20, 11), ...cohort('control', 20, 10)];
    const lift = computeActivationLift(records);

    expect(lift.significant).toBe(false);
    // The honest answer to a tiny sample is "not yet", not a number to quote.
    expect(lift.summary).toContain('Needs more users');
  });

  it('reports a negative lift rather than hiding it', () => {
    const records = [...cohort('completed', 500, 100), ...cohort('control', 500, 250)];
    const lift = computeActivationLift(records);

    expect(lift.absoluteLift).toBeLessThan(0);
    expect(lift.significant).toBe(true);
    expect(lift.summary).toContain('lower');
  });

  it('says so when there is no control cohort', () => {
    const lift = computeActivationLift(cohort('completed', 100, 70));
    expect(lift.absoluteLift).toBeNull();
    expect(lift.summary).toContain('No control cohort');
  });

  it('says so when nobody has seen the tour', () => {
    const lift = computeActivationLift(cohort('control', 50, 10));
    expect(lift.summary).toContain('No users have seen the tour');
  });

  it('falls back to the exposed cohort when nobody completed', () => {
    const records = [...cohort('exposed', 300, 150), ...cohort('control', 300, 90)];
    const lift = computeActivationLift(records);
    expect(lift.significant).toBe(true);
    expect(lift.summary).toContain('saw the tour');
  });

  it('summarises every cohort, including time to activation', () => {
    const records = [
      ...cohort('completed', 10, 4),
      ...cohort('exposed', 6, 2),
      ...cohort('control', 8, 1),
    ];
    const lift = computeActivationLift(records);

    const completed = lift.cohorts.find((c) => c.cohort === 'completed')!;
    expect(completed).toMatchObject({ users: 10, activated: 4, rate: 0.4 });
    // timeToGoal is 1000, 2000, 3000, 4000 -> median 2500.
    expect(completed.medianTimeToGoal).toBe(2500);

    const control = lift.cohorts.find((c) => c.cohort === 'control')!;
    expect(control.users).toBe(8);
  });

  it('handles a control cohort that never activates', () => {
    const records = [...cohort('completed', 200, 80), ...cohort('control', 200, 0)];
    const lift = computeActivationLift(records);
    expect(lift.absoluteLift).toBeCloseTo(0.4, 5);
    // Relative lift against zero is undefined, not Infinity.
    expect(lift.relativeLift).toBeNull();
  });

  it('returns an empty-but-valid result for no data', () => {
    const lift = computeActivationLift([]);
    expect(lift.cohorts).toHaveLength(3);
    expect(lift.significant).toBe(false);
  });
});
