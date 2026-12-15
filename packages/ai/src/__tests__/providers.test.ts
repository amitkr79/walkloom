import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  OpenAIProvider,
  CustomProvider,
  GuardedProvider,
  AIRefusalError,
  AIResponseError,
  AIBudgetExceededError,
  AIRateLimitError,
  type AIProvider,
} from '../index';
import {
  validateProviderKey,
  detectProviderConfig,
  resolveProvider,
  checkProviderHealth,
} from '../build';

const openAICreate = vi.fn();
const openAICtorOpts: unknown[] = [];

vi.mock('openai', () => ({
  default: class {
    chat = { completions: { create: openAICreate } };
    constructor(opts: unknown) {
      openAICtorOpts.push(opts);
    }
  },
}));

function oaiReply(json: unknown, extra: Record<string, unknown> = {}) {
  return {
    choices: [
      {
        finish_reason: 'stop',
        message: { content: JSON.stringify(json), refusal: null },
        ...extra,
      },
    ],
    usage: { prompt_tokens: 1000, completion_tokens: 200 },
  };
}

beforeEach(() => {
  openAICreate.mockReset();
  openAICtorOpts.length = 0;
});

describe('OpenAIProvider', () => {
  it('sends strict JSON-schema structured output and strips nullable optionals', async () => {
    openAICreate.mockResolvedValue(
      oaiReply({ title: 'Welcome', content: 'Click here.', cta: null }),
    );
    const provider = new OpenAIProvider({ baseUrl: 'https://proxy.example/openai' });
    const res = await provider.generateContent({ stepTitle: 'Intro' });

    expect(res).toEqual({ title: 'Welcome', content: 'Click here.' });
    const params = openAICreate.mock.calls[0]![0];
    expect(params.model).toBe('gpt-4o-mini');
    expect(params.response_format.type).toBe('json_schema');
    expect(params.response_format.json_schema.strict).toBe(true);
    expect(params.response_format.json_schema.schema.additionalProperties).toBe(false);
    expect(params.response_format.json_schema.schema.required).toContain('cta');
    expect(params.response_format.json_schema.schema.properties.cta.type).toEqual([
      'string',
      'null',
    ]);
  });

  it('refuses direct browser usage without a proxy', async () => {
    const provider = new OpenAIProvider({ apiKey: 'sk-secret' });
    await expect(provider.findElement('save', '<dom/>')).rejects.toThrow(/expose your API key/);
    expect(openAICreate).not.toHaveBeenCalled();
  });

  it('tracks usage/cost and maps refusal and length truncation to typed errors', async () => {
    openAICreate
      .mockResolvedValueOnce(oaiReply({ selector: '#ok', confidence: 0.9, reasoning: 'match' }))
      .mockResolvedValueOnce({
        choices: [{ finish_reason: 'stop', message: { content: null, refusal: 'safety' } }],
      })
      .mockResolvedValueOnce({
        choices: [{ finish_reason: 'length', message: { content: '{"ti' } }],
      });

    const provider = new OpenAIProvider({ baseUrl: '/api/openai', model: 'gpt-4o' });
    await provider.findElement('ok', '<dom/>');
    const usage = provider.getUsage();
    expect(usage.callCount).toBe(1);
    expect(usage.totalCost).toBeCloseTo((1000 * 2.5 + 200 * 10) / 1e6);

    await expect(provider.classifyUser([])).rejects.toBeInstanceOf(AIRefusalError);
    await expect(provider.generateTour('x', '<dom/>')).rejects.toBeInstanceOf(AIResponseError);
  });
});

describe('CustomProvider', () => {
  it('supports generic complete() fallback and task overrides', async () => {
    const complete = vi.fn(async () => JSON.stringify({ title: 'Custom', content: 'Body' }));
    const provider = new CustomProvider({ name: 'my-llm', complete });
    const res = await provider.generateContent({ stepTitle: 'Hint' });
    expect(res).toEqual({ title: 'Custom', content: 'Body' });
    expect(provider.getUsage().callCount).toBe(1);
    expect(complete).toHaveBeenCalledOnce();
  });
});

describe('GuardedProvider', () => {
  function mockInner(overrides: Partial<AIProvider> = {}): AIProvider {
    let calls = 0;
    let cost = 0;
    return {
      name: 'mock',
      findElement: vi.fn(async () => ({ selector: '#a', confidence: 0.9, reasoning: '' })),
      generateContent: vi.fn(async () => {
        calls++;
        cost += 0.02;
        return { title: 'T', content: 'C' };
      }),
      classifyUser: vi.fn(async () => ({ level: 'beginner' as const, confidence: 1, traits: [] })),
      getUsage: () => ({
        inputTokens: calls * 100,
        outputTokens: calls * 50,
        totalCost: cost,
        callCount: calls,
      }),
      resetUsage: () => {
        calls = 0;
        cost = 0;
      },
      ...overrides,
    };
  }

  it('retries transient 429/503 failures and does not retry refusals', async () => {
    const fn = vi
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error('429 rate limit'), { status: 429 }))
      .mockResolvedValueOnce({ title: 'Ok', content: 'Done' });
    const guarded = new GuardedProvider(mockInner({ generateContent: fn }), {
      maxRetries: 2,
      baseRetryDelayMs: 1,
    });
    expect(await guarded.generateContent({})).toEqual({ title: 'Ok', content: 'Done' });
    expect(fn).toHaveBeenCalledTimes(2);

    const refuse = vi.fn().mockRejectedValue(new AIRefusalError('policy'));
    const guardedRefusal = new GuardedProvider(mockInner({ generateContent: refuse }), {
      maxRetries: 3,
      baseRetryDelayMs: 1,
    });
    await expect(guardedRefusal.generateContent({})).rejects.toBeInstanceOf(AIRefusalError);
    expect(refuse).toHaveBeenCalledOnce();
  });

  it('enforces cost and call budgets and notifies hooks', async () => {
    const onBudgetExceeded = vi.fn();
    const onUsageUpdate = vi.fn();
    const guarded = new GuardedProvider(mockInner(), {
      maxCostUsd: 0.03,
      maxCalls: 5,
      onBudgetExceeded,
      onUsageUpdate,
    });
    await guarded.generateContent({});
    await guarded.generateContent({});
    expect(onUsageUpdate).toHaveBeenCalledTimes(2);
    await expect(guarded.generateContent({})).rejects.toBeInstanceOf(AIBudgetExceededError);
    expect(onBudgetExceeded).toHaveBeenCalledOnce();
  });

  it('enforces token-bucket rate limits when timeout is exhausted', async () => {
    const guarded = new GuardedProvider(mockInner(), {
      maxCallsPerMinute: 1,
      rateLimitTimeoutMs: 5,
    });
    await guarded.generateContent({});
    await expect(guarded.generateContent({})).rejects.toBeInstanceOf(AIRateLimitError);
  });
});

describe('Provider registry, validation, and health check', () => {
  it('validates provider API keys', () => {
    expect(validateProviderKey('claude', 'sk-ant-valid-1234567890')).toEqual({ valid: true });
    expect(validateProviderKey('openai', 'sk-valid-1234567890')).toEqual({ valid: true });
    expect(validateProviderKey('gemini', 'AIzaSyValidKey123456')).toEqual({ valid: true });
    expect(validateProviderKey('openai', 'your-api-key').valid).toBe(false);
    expect(validateProviderKey('claude', 'bad key with spaces').valid).toBe(false);
  });

  it('auto-detects provider from env in preference order', () => {
    const env = { GEMINI_API_KEY: 'AIzaTest1234567890', OPENAI_API_KEY: 'sk-test1234567890' };
    expect(detectProviderConfig(env)?.name).toBe('gemini');
    expect(detectProviderConfig(env, ['openai', 'gemini'])?.name).toBe('openai');
    expect(detectProviderConfig({})).toBeNull();
  });

  it('resolves provider and wraps with guard when requested', () => {
    const p = resolveProvider({
      env: { OPENAI_API_KEY: 'sk-test1234567890' },
      guard: { maxCostUsd: 1 },
    });
    expect(p).toBeInstanceOf(GuardedProvider);
    expect(p.name).toBe('openai');
    expect(() => resolveProvider({ env: {} })).toThrow(/No AI provider configured/);
  });

  it('checks provider health and reports latency', async () => {
    const healthy = new CustomProvider({
      name: 'ok-llm',
      generateContent: async () => ({ title: 'Hi', content: 'Ready' }),
    });
    const res = await checkProviderHealth(healthy);
    expect(res.ok).toBe(true);
    expect(res.provider).toBe('ok-llm');

    const broken = new CustomProvider({
      name: 'bad-llm',
      generateContent: async () => {
        throw new Error('upstream down');
      },
    });
    const fail = await checkProviderHealth(broken);
    expect(fail.ok).toBe(false);
    expect(fail.error).toContain('upstream down');
  });
});
