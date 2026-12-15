import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { WalkLoomEngine, waitForTarget, setAITargetResolver } from '@walkloom/core';
import {
  ClaudeProvider,
  AIRefusalError,
  SemanticTargeter,
  TargetCache,
  ContentGenerator,
  trackBehavior,
  buildTourFromPrompt,
  type AIProvider,
  type UserSignal,
} from '../index';

const create = vi.fn();
const ctorOptions: unknown[] = [];

vi.mock('@anthropic-ai/sdk', () => ({
  default: class {
    beta = { messages: { create } };
    constructor(opts: unknown) {
      ctorOptions.push(opts);
    }
  },
}));

function reply(json: unknown, extra: Record<string, unknown> = {}) {
  return {
    stop_reason: 'end_turn',
    content: [{ type: 'text', text: JSON.stringify(json) }],
    usage: { input_tokens: 1000, output_tokens: 100 },
    ...extra,
  };
}

function fakeProvider(overrides: Partial<AIProvider> = {}): AIProvider {
  return {
    name: 'fake',
    findElement: vi.fn(async () => ({ selector: '#x', confidence: 0.9, reasoning: '' })),
    generateContent: vi.fn(async (c) => ({ title: String(c.stepTitle), content: 'c' })),
    classifyUser: vi.fn(async () => ({ level: 'beginner' as const, confidence: 1, traits: [] })),
    getUsage: () => ({ inputTokens: 0, outputTokens: 0, totalCost: 0, callCount: 0 }),
    resetUsage: () => {},
    ...overrides,
  };
}

beforeEach(() => {
  create.mockReset();
  ctorOptions.length = 0;
});

afterEach(() => {
  document.body.innerHTML = '';
  setAITargetResolver(null);
});

describe('ClaudeProvider', () => {
  it('sends a structured-output request with refusal fallback', async () => {
    create.mockResolvedValue(reply({ selector: '#save', confidence: 0.92, reasoning: 'id match' }));
    const provider = new ClaudeProvider({ baseUrl: 'https://proxy.example/anthropic' });
    const result = await provider.findElement('the save button', '<dom/>');

    expect(result.selector).toBe('#save');
    const params = create.mock.calls[0]![0];
    expect(params.model).toBe('claude-opus-5-5');
    expect(params.output_config.format.type).toBe('json_schema');
    expect(params.output_config.format.schema.additionalProperties).toBe(false);
    expect(params.fallbacks).toBe('default');
    expect(params.betas).toContain('server-side-fallback-2026-07-01');
  });

  it('refuses to run in the browser without a proxy', async () => {
    const provider = new ClaudeProvider({ apiKey: 'sk-secret' });
    await expect(provider.findElement('x', '')).rejects.toThrow(/expose your API key/);
    expect(create).not.toHaveBeenCalled();
  });

  it('allows the browser through a proxy, carrying no key', async () => {
    create.mockResolvedValue(reply({ title: 'T', content: 'C' }));
    await new ClaudeProvider({ baseUrl: '/api/ai' }).generateContent({ stepTitle: 'x' });
    expect(ctorOptions[0]).toEqual({ baseURL: '/api/ai', dangerouslyAllowBrowser: true });
  });

  it('raises AIRefusalError on refusal', async () => {
    create.mockResolvedValue(
      reply({}, { stop_reason: 'refusal', stop_details: { category: 'cyber' } }),
    );
    const provider = new ClaudeProvider({ baseUrl: '/api/ai' });
    await expect(provider.classifyUser([])).rejects.toBeInstanceOf(AIRefusalError);
  });

  it('tracks usage and cost', async () => {
    create.mockResolvedValue(reply({ title: 'T', content: 'C' }));
    const provider = new ClaudeProvider({ baseUrl: '/api/ai' });
    await provider.generateContent({});
    const usage = provider.getUsage();
    expect(usage).toMatchObject({ inputTokens: 1000, outputTokens: 100, callCount: 1 });
    expect(usage.totalCost).toBeCloseTo(1000 * 4e-6 + 100 * 20e-6);
  });
});

describe('TargetCache', () => {
  it('evicts least-recently-used entries', () => {
    const cache = new TargetCache(2);
    cache.set('a', '#a', 1);
    cache.set('b', '#b', 1);
    cache.get('a'); // a is now most recent
    cache.set('c', '#c', 1);
    expect(cache.get('a')).not.toBeNull();
    expect(cache.get('b')).toBeNull();
  });
});

describe('SemanticTargeter', () => {
  it('ignores invalid model selectors instead of throwing', async () => {
    const t = new SemanticTargeter(
      fakeProvider({
        findElement: async () => ({ selector: 'div[[', confidence: 0.99, reasoning: '' }),
      }),
    );
    await expect(t.findElement('broken')).resolves.toBeNull();
  });

  it('dedupes concurrent identical queries', async () => {
    document.body.innerHTML = '<button id="x">X</button>';
    const provider = fakeProvider();
    const t = new SemanticTargeter(provider);
    const [a, b] = await Promise.all([t.findElement('x'), t.findElement('x')]);
    expect(a).toBe(b);
    expect(provider.findElement).toHaveBeenCalledOnce();
  });

  it('serves repeat queries from cache and re-queries only stale entries', async () => {
    document.body.innerHTML = '<button id="x">X</button>';
    const provider = fakeProvider();
    const t = new SemanticTargeter(provider);
    await t.findElement('x');
    await t.findElement('x');
    expect(provider.findElement).toHaveBeenCalledOnce();

    t.getCache().set('other', '#other', 0.9);
    document.body.innerHTML = '<button id="y">Y</button>'; // #x gone
    await t.findElement('x');
    expect(provider.findElement).toHaveBeenCalledTimes(2);
    expect(t.getCache().get('other')).not.toBeNull(); // untouched
  });

  it('plugs into core aiTarget resolution', async () => {
    document.body.innerHTML = '<button id="x">X</button>';
    const unregister = new SemanticTargeter(fakeProvider()).register();
    const result = await waitForTarget({ aiTarget: 'the x button' }, { timeout: 500 });
    expect(result.method).toBe('ai');
    expect(result.element.id).toBe('x');
    unregister();
  });
});

describe('ContentGenerator.generateBatch', () => {
  it('bounds concurrency and preserves order', async () => {
    let active = 0;
    let peak = 0;
    const provider = fakeProvider({
      generateContent: async (c) => {
        active++;
        peak = Math.max(peak, active);
        await new Promise((r) => setTimeout(r, 5));
        active--;
        return { title: String(c.stepTitle), content: '' };
      },
    });
    const out = await new ContentGenerator(provider).generateBatch(
      Array.from({ length: 10 }, (_, i) => ({ stepTitle: `s${i}` })),
      3,
    );
    expect(peak).toBeLessThanOrEqual(3);
    expect(out.map((o) => o.title)).toEqual(Array.from({ length: 10 }, (_, i) => `s${i}`));
  });
});

describe('trackBehavior', () => {
  it('detects rage clicks and back navigation', async () => {
    document.body.innerHTML = '<div data-tour="a"></div><div data-tour="b"></div>';
    const engine = new WalkLoomEngine({
      headless: true,
      steps: [{ target: 'a' }, { target: 'b' }],
      behavior: { scrollBehavior: 'none' },
    });
    const signals: UserSignal[] = [];
    const stop = trackBehavior(engine, (s) => signals.push(s));

    await engine.start();
    for (let i = 0; i < 3; i++)
      document.body.dispatchEvent(
        new MouseEvent('click', { clientX: 10, clientY: 10, bubbles: true }),
      );
    await engine.next();
    await engine.prev();

    const types = signals.map((s) => s.type);
    expect(types).toContain('rage-click');
    expect(types).toContain('back');
    expect(types).toContain('dwell');
    stop();
    engine.destroy();
  });
});

describe('buildTourFromPrompt', () => {
  it('keeps only steps whose selectors exist', async () => {
    document.body.innerHTML = '<button id="new">New</button>';
    const provider = fakeProvider({
      generateTour: async () => [
        { selector: '', title: 'Welcome', content: 'Hi' },
        { selector: '#new', title: 'Create', content: 'Start here', placement: 'right' },
        { selector: '#missing', title: 'Ghost', content: '' },
        { selector: 'a[[', title: 'Broken', content: '' },
      ],
    });
    const steps = await buildTourFromPrompt(provider, 'onboard me');
    expect(steps).toEqual([
      { type: 'modal', title: 'Welcome', content: 'Hi' },
      { target: { selector: '#new' }, title: 'Create', content: 'Start here', placement: 'right' },
    ]);
  });
});
