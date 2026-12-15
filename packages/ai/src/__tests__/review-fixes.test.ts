import { describe, it, expect, vi, afterEach } from 'vitest';
import { GuardedProvider, type AIProvider } from '../index';
import { matchesSerializedElement } from '../build';
import { TargetFallbackChain } from '../offline';
import { Glossary, TourTranslator } from '../localization';

function provider(overrides: Partial<AIProvider> = {}): AIProvider {
  return {
    name: 'fake',
    findElement: vi.fn(async () => ({ selector: '', confidence: 0, reasoning: '' })),
    generateContent: vi.fn(async (c) => ({ title: '', content: `[${c.language}]` })),
    classifyUser: vi.fn(async () => ({ level: 'beginner' as const, confidence: 1, traits: [] })),
    getUsage: () => ({ inputTokens: 0, outputTokens: 0, totalCost: 0, callCount: 0 }),
    resetUsage: () => {},
    ...overrides,
  };
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('review fixes', () => {
  it('does not retry non-transient errors whose message merely contains "rate"', async () => {
    const fn = vi.fn().mockRejectedValue(new Error('Failed to generate content'));
    const guarded = new GuardedProvider(provider({ generateContent: fn }), {
      maxRetries: 3,
      baseRetryDelayMs: 1,
    });
    await expect(guarded.generateContent({})).rejects.toThrow('Failed to generate');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('sends the serialized DOM to a raw provider in the fallback chain', async () => {
    document.body.innerHTML = `<button id="save-btn">Save</button>`;
    const findElement = vi.fn(async (_d: string, dom: string) => ({
      selector: dom.includes('save-btn') ? '#save-btn' : '',
      confidence: 0.9,
      reasoning: '',
    }));
    const chain = new TargetFallbackChain({ ai: provider({ findElement }), order: ['ai'] });
    const hit = await chain.resolve('save button');
    expect(hit?.layer).toBe('ai');
    expect(hit?.element.id).toBe('save-btn');
  });

  it('matches glossary terms ending in punctuation, and not inside longer words', () => {
    const g = new Glossary([{ term: 'C++' }, { term: 'Node.js' }, { term: 'Tour' }]);
    const found = g.findMatches('Use C++ with Node.js on Tours').map((e) => e.term);
    expect(found.sort()).toEqual(['C++', 'Node.js']);
  });

  it('derives RTL from the target locale even when the source tour sets rtl: false', async () => {
    const translator = new TourTranslator(provider());
    const bundle = await translator.translateTour(
      { id: 't', locale: { language: 'en', rtl: false }, steps: [{ target: 'x', title: 'Hi' }] },
      ['ar', 'fr'],
    );
    expect(bundle.tours['ar']?.locale?.rtl).toBe(true);
    expect(bundle.tours['fr']?.locale?.rtl).toBe(false);
  });

  it('matches serialized elements by aria-label and tag+class selectors', () => {
    const el = { tag: 'button', ariaLabel: 'Save draft', classes: 'btn btn-primary' };
    expect(matchesSerializedElement(el, 'button[aria-label="Save draft"]')).toBe(true);
    expect(matchesSerializedElement(el, 'button.btn-primary')).toBe(true);
    expect(matchesSerializedElement(el, '.btn.btn-primary')).toBe(true);
    expect(matchesSerializedElement(el, 'a.btn-primary')).toBe(false);
    expect(matchesSerializedElement(el, '.missing')).toBe(false);
  });
});
