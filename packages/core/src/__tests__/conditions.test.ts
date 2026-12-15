import { describe, it, expect } from 'vitest';
import { ConditionEngine } from '../conditions';
import type { ResolvedStep, StepCondition } from '../types';

function makeStep(when?: StepCondition): ResolvedStep {
  return {
    id: 'step-0',
    index: 0,
    config: { target: '#test', when },
    status: 'pending',
    element: null,
    anchor: null,
    targetMethod: null,
  };
}

describe('ConditionEngine', () => {
  it('passes when no condition is set', () => {
    const engine = new ConditionEngine();
    const result = engine.evaluateStep(makeStep());
    expect(result.passed).toBe(true);
  });

  it('evaluates userRole condition', () => {
    const engine = new ConditionEngine({ user: { role: 'admin' } });
    expect(engine.evaluate({ userRole: ['admin', 'editor'] }).passed).toBe(true);
    expect(engine.evaluate({ userRole: ['viewer'] }).passed).toBe(false);
  });

  it('evaluates plan condition', () => {
    const engine = new ConditionEngine({ user: { plan: 'pro' } });
    expect(engine.evaluate({ plan: ['pro', 'enterprise'] }).passed).toBe(true);
    expect(engine.evaluate({ plan: ['free'] }).passed).toBe(false);
  });

  it('evaluates custom condition', () => {
    const engine = new ConditionEngine({ featureX: true });
    expect(engine.evaluate({ custom: (ctx) => !!ctx.featureX }).passed).toBe(true);
    expect(engine.evaluate({ custom: (ctx) => !!ctx.featureY }).passed).toBe(false);
  });

  it('catches errors in custom conditions', () => {
    const engine = new ConditionEngine();
    const result = engine.evaluate({
      custom: () => {
        throw new Error('oops');
      },
    });
    expect(result.passed).toBe(false);
    expect(result.reason).toContain('oops');
  });

  it('filters steps based on conditions', () => {
    const engine = new ConditionEngine({ user: { role: 'admin' } });
    const steps = [
      makeStep({ userRole: ['admin'] }),
      makeStep({ userRole: ['viewer'] }),
      makeStep(),
    ];
    steps[0]!.id = 'admin-step';
    steps[1]!.id = 'viewer-step';
    steps[2]!.id = 'any-step';

    const filtered = engine.filterSteps(steps);
    expect(filtered.map((s) => s.id)).toEqual(['admin-step', 'any-step']);
  });

  it('resolves branches', () => {
    const engine = new ConditionEngine({ user: { plan: 'pro' } });
    const result = engine.resolveBranch({
      enabled: true,
      branches: {
        'pro-path': {
          condition: (ctx) => (ctx.user as Record<string, unknown>)?.plan === 'pro',
          steps: ['step-a', 'step-b'],
        },
        'free-path': {
          condition: (ctx) => (ctx.user as Record<string, unknown>)?.plan === 'free',
          steps: ['step-c'],
        },
      },
    });
    expect(result).toEqual({ branchId: 'pro-path', stepIds: ['step-a', 'step-b'] });
  });

  it('falls back to defaultBranch', () => {
    const engine = new ConditionEngine({});
    const result = engine.resolveBranch({
      enabled: true,
      branches: {
        'admin-path': {
          condition: () => false,
          steps: ['step-a'],
        },
        default: {
          condition: () => false,
          steps: ['step-x', 'step-y'],
        },
      },
      defaultBranch: 'default',
    });
    expect(result).toEqual({ branchId: 'default', stepIds: ['step-x', 'step-y'] });
  });

  it('applies branches to reorder steps', () => {
    const engine = new ConditionEngine();
    const steps: ResolvedStep[] = [
      { ...makeStep(), id: 'a', index: 0 },
      { ...makeStep(), id: 'b', index: 1 },
      { ...makeStep(), id: 'c', index: 2 },
    ];

    const result = engine.applyBranch(steps, {
      branchId: 'reverse',
      stepIds: ['c', 'a'],
    });

    expect(result.map((s) => s.id)).toEqual(['c', 'a']);
    expect(result[0]!.index).toBe(0);
    expect(result[1]!.index).toBe(1);
  });

  it('composes conditions with all/any/not', () => {
    const engine = new ConditionEngine({ user: { role: 'admin', plan: 'pro' } });

    const combined = engine.all({ userRole: ['admin'] }, { plan: ['pro'] });
    expect(engine.evaluate(combined).passed).toBe(true);

    const anyOne = engine.any({ userRole: ['viewer'] }, { plan: ['pro'] });
    expect(engine.evaluate(anyOne).passed).toBe(true);

    const negated = engine.not({ userRole: ['viewer'] });
    expect(engine.evaluate(negated).passed).toBe(true);
  });

  it('provides static condition helpers', () => {
    const roleCondition = ConditionEngine.hasRole('admin', 'editor');
    expect(roleCondition.userRole).toEqual(['admin', 'editor']);

    const planCondition = ConditionEngine.hasPlan('pro');
    expect(planCondition.plan).toEqual(['pro']);
  });

  it('hasFeature checks app.features', () => {
    const condition = ConditionEngine.hasFeature('darkMode');
    const engine1 = new ConditionEngine({ app: { features: ['darkMode', 'beta'] } });
    expect(engine1.evaluate(condition).passed).toBe(true);

    const engine2 = new ConditionEngine({ app: { features: { darkMode: true } } });
    expect(engine2.evaluate(condition).passed).toBe(true);

    const engine3 = new ConditionEngine({ app: { features: ['other'] } });
    expect(engine3.evaluate(condition).passed).toBe(false);
  });

  it('matchesContext traverses nested paths', () => {
    const condition = ConditionEngine.matchesContext('user.settings.theme', 'dark');
    const engine = new ConditionEngine({ user: { settings: { theme: 'dark' } } });
    expect(engine.evaluate(condition).passed).toBe(true);
  });

  it('updateContext merges context', () => {
    const engine = new ConditionEngine({ user: { role: 'admin' } });
    engine.updateContext({ app: { version: '2.0' } });
    const ctx = engine.getContext();
    expect(ctx.user).toEqual({ role: 'admin' });
    expect(ctx.app).toEqual({ version: '2.0' });
  });
});
