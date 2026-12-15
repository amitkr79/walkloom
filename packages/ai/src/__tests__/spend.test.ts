import { describe, it, expect, vi } from 'vitest';
import {
  AIBudgetExceededError,
  createSpendLimiter,
  memorySpendStore,
  type AIProvider,
  type AIUsage,
} from '../index';

/** A provider charging `cost` per call; `fail` makes the call throw after billing. */
function fakeProvider(cost: number, fail = false): AIProvider {
  const usage: AIUsage = { inputTokens: 0, outputTokens: 0, totalCost: 0, callCount: 0 };
  const call = async <T>(v: T): Promise<T> => {
    await Promise.resolve();
    usage.callCount++;
    usage.totalCost += cost;
    if (fail) throw new Error('boom');
    return v;
  };
  return {
    name: 'fake',
    findElement: () => call({ selector: '#a', confidence: 1 } as never),
    generateContent: () => call({ title: 't', content: 'c' } as never),
    classifyUser: () => call({ segment: 'new' } as never),
    getUsage: () => ({ ...usage }),
    resetUsage: () => undefined,
  };
}

describe('createSpendLimiter', () => {
  it('caps calls per user and keeps users apart', async () => {
    const spend = createSpendLimiter({ limits: { user: { maxCalls: 2 } } });
    const ann = spend.provider({ tenant: 't1', user: 'ann' }, () => fakeProvider(0));
    const bob = spend.provider({ tenant: 't1', user: 'bob' }, () => fakeProvider(0));
    await ann.findElement('x', '');
    await ann.findElement('x', '');
    await expect(ann.findElement('x', '')).rejects.toBeInstanceOf(AIBudgetExceededError);
    await expect(bob.findElement('x', '')).resolves.toBeTruthy();
  });

  it('caps cost per tenant across its users and names the scope', async () => {
    const onExceeded = vi.fn();
    const spend = createSpendLimiter({ limits: { tenant: { maxCostUsd: 0.25 } }, onExceeded });
    const a = spend.provider({ tenant: 'acme', user: 'a' }, () => fakeProvider(0.1));
    const b = spend.provider({ tenant: 'acme', user: 'b' }, () => fakeProvider(0.1));
    await a.generateContent({} as never);
    await b.generateContent({} as never);
    await a.generateContent({} as never); // 0.30 spent: over from now on
    const err = await b.generateContent({} as never).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AIBudgetExceededError);
    expect((err as AIBudgetExceededError).scope).toBe('tenant:acme');
    expect(onExceeded).toHaveBeenCalledWith('tenant:acme', expect.any(Object), {
      maxCostUsd: 0.25,
    });
    const other = spend.provider({ tenant: 'other' }, () => fakeProvider(0.1));
    await expect(other.generateContent({} as never)).resolves.toBeTruthy();
  });

  it('reserves before the call, so concurrent requests cannot all pass', async () => {
    const spend = createSpendLimiter({ limits: { tenant: { maxCalls: 3 } } });
    const results = await Promise.allSettled(
      Array.from({ length: 10 }, () =>
        spend.provider({ tenant: 't' }, () => fakeProvider(0)).classifyUser([]),
      ),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(3);
  });

  it('does not count a blocked call, and bills a failed one', async () => {
    const spend = createSpendLimiter({
      limits: { tenant: { maxCalls: 5, maxCostUsd: 1 }, user: { maxCalls: 1 } },
    });
    const u = spend.provider({ tenant: 't', user: 'u' }, () => fakeProvider(0.6, true));
    await expect(u.findElement('x', '')).rejects.toThrow('boom');
    await expect(u.findElement('x', '')).rejects.toBeInstanceOf(AIBudgetExceededError);
    // The user's rejection released the tenant slot it had taken; the failed
    // call's $0.60 still counts against the tenant.
    const v = spend.provider({ tenant: 't', user: 'v' }, () => fakeProvider(0.6));
    await v.findElement('x', '');
    await expect(v.findElement('x', '')).rejects.toThrow(/tenant:t/);
  });

  it('starts a new window at zero and lets limits come from a plan lookup', async () => {
    let t = 0;
    const spend = createSpendLimiter({
      now: () => t,
      limits: async (scope) => ({
        tenant: { maxCalls: scope.tenant === 'pro' ? 2 : 1, windowMs: 1000 },
      }),
    });
    const free = spend.provider({ tenant: 'free' }, () => fakeProvider(0));
    const pro = spend.provider({ tenant: 'pro' }, () => fakeProvider(0));
    await free.findElement('x', '');
    await expect(free.findElement('x', '')).rejects.toBeInstanceOf(AIBudgetExceededError);
    await pro.findElement('x', '');
    await pro.findElement('x', '');
    t = 1000;
    await expect(free.findElement('x', '')).resolves.toBeTruthy();
  });

  it('memorySpendStore expires old windows', () => {
    let t = 0;
    const store = memorySpendStore(() => t);
    store.add('k', { costUsd: 1, calls: 1 }, 100);
    t = 100;
    expect(store.add('k', { costUsd: 0, calls: 0 }, 100)).toEqual({ costUsd: 0, calls: 0 });
  });

  it('reserve/settle works for custom backends', async () => {
    const spend = createSpendLimiter({ limits: { user: { maxCostUsd: 1 } } });
    const ticket = await spend.reserve({ user: 'u' });
    await ticket.settle(1);
    await ticket.settle(1); // idempotent
    await expect(spend.reserve({ user: 'u' })).rejects.toBeInstanceOf(AIBudgetExceededError);
  });
});
