import { describe, it, expect, vi, beforeEach } from 'vitest';
import { GeminiProvider, AIRefusalError, AIResponseError } from '../index';

const create = vi.fn();
const ctorOptions: unknown[] = [];

vi.mock('@google/genai', () => ({
  GoogleGenAI: class {
    interactions = { create };
    constructor(opts: unknown) {
      ctorOptions.push(opts);
    }
  },
}));

const done = (json: unknown, extra: Record<string, unknown> = {}) => ({
  status: 'completed',
  output_text: JSON.stringify(json),
  usage: { total_input_tokens: 1000, total_output_tokens: 100 },
  ...extra,
});

beforeEach(() => {
  create.mockReset();
  ctorOptions.length = 0;
});

describe('GeminiProvider', () => {
  it('sends a structured, non-stored Interactions request', async () => {
    create.mockResolvedValue(done({ selector: '#save', confidence: 0.9, reasoning: 'id' }));
    const result = await new GeminiProvider({ baseUrl: '/api/gemini' }).findElement(
      'save',
      '<dom/>',
    );
    expect(result.selector).toBe('#save');

    const params = create.mock.calls[0]![0];
    expect(params.model).toBe('gemini-3.5-flash-lite');
    expect(params.response_format).toMatchObject({ type: 'text', mime_type: 'application/json' });
    expect(params.response_format.schema.additionalProperties).toBe(false);
    expect(params.system_instruction).toContain('untrusted');
    expect(params.store).toBe(false);
  });

  it('refuses to run in the browser without a proxy', async () => {
    await expect(new GeminiProvider({ apiKey: 'k' }).generateContent({})).rejects.toThrow(
      /expose your API key/,
    );
    expect(create).not.toHaveBeenCalled();
  });

  it('routes through a proxy base URL', async () => {
    create.mockResolvedValue(done({ title: 'T', content: 'C' }));
    await new GeminiProvider({ baseUrl: 'https://proxy.example/gemini' }).generateContent({});
    expect(ctorOptions[0]).toMatchObject({
      httpOptions: { baseUrl: 'https://proxy.example/gemini' },
    });
  });

  it('tracks usage and cost at the model price', async () => {
    create.mockResolvedValue(done({ title: 'T', content: 'C' }));
    const provider = new GeminiProvider({ baseUrl: '/p' });
    await provider.generateContent({});
    const usage = provider.getUsage();
    expect(usage).toMatchObject({ inputTokens: 1000, outputTokens: 100, callCount: 1 });
    expect(usage.totalCost).toBeCloseTo((1000 * 0.3 + 100 * 2.5) / 1e6);
  });

  it('maps incomplete, blocked and malformed responses to typed errors', async () => {
    const provider = new GeminiProvider({ baseUrl: '/p' });
    create.mockResolvedValueOnce({ status: 'incomplete', output_text: '{"ti' });
    await expect(provider.generateContent({})).rejects.toBeInstanceOf(AIResponseError);
    create.mockResolvedValueOnce({ status: 'failed' });
    await expect(provider.generateContent({})).rejects.toBeInstanceOf(AIRefusalError);
    create.mockResolvedValueOnce({ status: 'completed', output_text: 'not json' });
    await expect(provider.generateContent({})).rejects.toThrow(/invalid JSON/);
  });

  it('drafts tours through the shared builder contract', async () => {
    create.mockResolvedValue(done({ steps: [{ selector: '', title: 'Hi', content: 'Welcome' }] }));
    const steps = await new GeminiProvider({ baseUrl: '/p' }).generateTour('onboard', '<dom/>');
    expect(steps).toEqual([{ selector: '', title: 'Hi', content: 'Welcome' }]);
  });
});
