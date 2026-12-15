import { describe, it, expect } from 'vitest';
import { compileAudience, AudienceRuleError, type AudienceRule } from '../../content';

const ctx = {
  user: {
    id: 'u1',
    plan: 'pro',
    seats: 12,
    roles: ['admin', 'billing'],
    email: 'a@acme.com',
    signedUpAt: '2026-03-01',
  },
};

describe('compileAudience', () => {
  it.each<[AudienceRule, boolean]>([
    [{ attr: 'user.plan', op: 'eq', value: 'pro' }, true],
    [{ attr: 'user.plan', op: 'neq', value: 'pro' }, false],
    [{ attr: 'user.plan', op: 'in', value: ['team', 'pro'] }, true],
    [{ attr: 'user.plan', op: 'nin', value: ['team', 'pro'] }, false],
    [{ attr: 'user.seats', op: 'gte', value: 12 }, true],
    [{ attr: 'user.seats', op: 'lt', value: 12 }, false],
    [{ attr: 'user.roles', op: 'contains', value: 'billing' }, true],
    [{ attr: 'user.email', op: 'endsWith', value: '@acme.com' }, true],
    [{ attr: 'user.email', op: 'matches', value: '^[a-z]+@' }, true],
    [{ attr: 'user.signedUpAt', op: 'after', value: '2026-01-01' }, true],
    [{ attr: 'user.signedUpAt', op: 'before', value: '2026-01-01' }, false],
    [{ attr: 'user.missing.deep', op: 'exists' }, false],
    [{ attr: 'user.seats', op: 'gt', value: 1 }, true],
    [
      {
        all: [
          { attr: 'user.plan', op: 'eq', value: 'pro' },
          { not: { attr: 'user.seats', op: 'lt', value: 5 } },
        ],
      },
      true,
    ],
    [
      {
        any: [
          { attr: 'user.plan', op: 'eq', value: 'free' },
          { attr: 'user.roles', op: 'contains', value: 'x' },
        ],
      },
      false,
    ],
    [{ all: [] }, true],
    [{ any: [] }, false],
  ])('%j → %s', (rule, expected) => {
    expect(compileAudience(rule)(ctx)).toBe(expected);
  });

  it('does not coerce types', () => {
    expect(compileAudience({ attr: 'user.seats', op: 'eq', value: '12' })(ctx)).toBe(false);
    expect(compileAudience({ attr: 'user.plan', op: 'gt', value: 1 })(ctx)).toBe(false);
  });

  it('evaluates cheap tests first without changing results', () => {
    let regexCalls = 0;
    const user = {
      get email() {
        regexCalls++;
        return 'a@acme.com';
      },
      plan: 'free',
    };
    const rule: AudienceRule = {
      all: [
        { attr: 'user.email', op: 'matches', value: 'acme' },
        { attr: 'user.plan', op: 'eq', value: 'pro' },
      ],
    };
    expect(compileAudience(rule)({ user })).toBe(false);
    expect(regexCalls).toBe(0); // the eq test short-circuited before the regex
  });

  it('rolls out deterministically, independently per tour, and only adds users as it grows', () => {
    const users = Array.from({ length: 20000 }, (_, i) => ({ user: { id: `user-${i}` } }));
    const at = (pct: number, tour = 'a') => {
      const test = compileAudience({ rollout: pct }, tour);
      return new Set(users.filter((u) => test(u)).map((u) => u.user.id));
    };
    const twenty = at(20);
    expect(twenty.size / users.length).toBeGreaterThan(0.18);
    expect(twenty.size / users.length).toBeLessThan(0.22);
    expect(at(20)).toEqual(twenty);
    const fifty = at(50);
    for (const id of twenty) expect(fifty.has(id)).toBe(true);
    const other = at(20, 'b');
    const overlap = [...twenty].filter((id) => other.has(id)).length / twenty.size;
    expect(overlap).toBeGreaterThan(0.15); // ~20% if independent
    expect(overlap).toBeLessThan(0.25);
    expect(at(0).size).toBe(0);
    expect(at(100).size).toBe(users.length);
    expect(compileAudience({ rollout: 100 })({ user: {} })).toBe(false); // no id, no rollout
  });

  it('rejects malformed rules', () => {
    const bad: unknown[] = [
      null,
      [],
      {},
      { attr: 'x', op: 'nope' },
      { attr: 'x', op: 'in', value: 'pro' },
      { attr: 'x', op: 'gt', value: '1' },
      { attr: 'x', op: 'matches', value: '(' },
      { attr: 'x', op: 'matches', value: 'a'.repeat(300) },
      { attr: 'x', op: 'before', value: 'not a date' },
      { attr: '', op: 'exists' },
      { rollout: 120 },
      { all: 'x' },
    ];
    for (const rule of bad)
      expect(() => compileAudience(rule as AudienceRule), JSON.stringify(rule)).toThrow(
        AudienceRuleError,
      );
    let deep: AudienceRule = { attr: 'x', op: 'exists' };
    for (let i = 0; i < 40; i++) deep = { not: deep };
    expect(() => compileAudience(deep)).toThrow(/deeper/);
    const wide: AudienceRule = {
      any: Array.from({ length: 2500 }, () => ({ attr: 'x', op: 'exists' as const })),
    };
    expect(() => compileAudience(wide)).toThrow(/nodes/);
  });
});
