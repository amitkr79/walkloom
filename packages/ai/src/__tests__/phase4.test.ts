import { describe, it, expect, vi, afterEach } from 'vitest';
import { WalkLoomEngine, waitForTarget, setAITargetResolver } from '@walkloom/core';
import {
  SemanticTargeter,
  TargetCache,
  serializeDOM,
  scoreElement,
  rankElements,
  fnv1aHash,
  ContentGenerator,
  AdaptiveEngine,
  compileThresholdsToTree,
  evaluateDecisionTree,
  extractBehaviorFeatures,
  selectDecisionTreeVariant,
  attachAdaptive,
  type AIProvider,
  type UserSignal,
} from '../index';
import {
  ContentReviewWorkflow,
  buildMultiPageTour,
  refineTourFromPrompt,
  exportTourConfig,
} from '../build';
import {
  EmbeddingTargeter,
  TargetFallbackChain,
  TransformersEmbeddingProvider,
  VectorIndex,
} from '../offline';
import { Glossary, TourTranslator, TranslationMemory, isRtlLocale } from '../localization';

function fakeProvider(overrides: Partial<AIProvider> = {}): AIProvider {
  return {
    name: 'fake',
    findElement: vi.fn(async () => ({ selector: '#x', confidence: 0.9, reasoning: '' })),
    generateContent: vi.fn(async (c) => ({
      title: c.stepTitle ?? 'Title',
      content: c.elementDescription ?? 'Content body words',
    })),
    classifyUser: vi.fn(async () => ({ level: 'beginner' as const, confidence: 0.9, traits: [] })),
    generateTour: vi.fn(async () => []),
    getUsage: () => ({ inputTokens: 0, outputTokens: 0, totalCost: 0, callCount: 0 }),
    resetUsage: () => {},
    ...overrides,
  };
}

afterEach(() => {
  document.body.innerHTML = '';
  setAITargetResolver(null);
});

describe('Semantic Targeting: scoring, disambiguation, caching', () => {
  it('captures landmark context and disabled state in serializeDOM', () => {
    document.body.innerHTML = `
      <form id="checkout-form">
        <h2>Payment</h2>
        <button id="pay-btn" disabled style="background-color: rgb(37, 99, 235)">Place Order</button>
      </form>
    `;
    const serialized = JSON.parse(serializeDOM());
    const btn = serialized.elements.find((e: { id?: string }) => e.id === 'pay-btn');
    expect(btn.landmark).toContain('checkout-form');
    expect(btn.landmark).toContain('Payment');
    expect(btn.disabled).toBe(true);
  });

  it('scores and disambiguates multiple matching elements by text, role, and color', async () => {
    document.body.innerHTML = `
      <form id="cart"><button class="btn">Update Cart</button></form>
      <form id="checkout">
        <button class="btn" style="background-color: rgb(20, 80, 230)">Submit Order</button>
      </form>
    `;
    const buttons = document.querySelectorAll('button');
    expect(scoreElement(buttons[1]!, 'blue submit order button in checkout')).toBeGreaterThan(
      scoreElement(buttons[0]!, 'blue submit order button in checkout'),
    );

    const ranked = rankElements('submit order checkout', document.body);
    expect(ranked[0]?.element).toBe(buttons[1]);

    const onAmbiguous = vi.fn((cands) => cands[0]!.element);
    const targeter = new SemanticTargeter(
      fakeProvider({
        findElement: async () => ({ selector: 'button.btn', confidence: 0.95, reasoning: 'btn' }),
      }),
      { disambiguationMargin: 1.0, onAmbiguous },
    );
    const chosen = await targeter.findElement('submit order');
    expect(chosen).toBe(buttons[1]);
    expect(onAmbiguous).toHaveBeenCalledOnce();
  });

  it('invalidates cached entries when DOM hash changes', () => {
    const cache = new TargetCache(10);
    const h1 = fnv1aHash('v1');
    const h2 = fnv1aHash('v2');
    cache.set('save', '#save', 0.9, h1);
    expect(cache.get('save', h1)?.selector).toBe('#save');
    expect(cache.get('save', h2)).toBeNull();
  });
});

describe('Offline Embeddings & Fallback Chain', () => {
  function bagOfWordsEmbedder(texts: string[]): Promise<Float32Array[]> {
    const vocab = ['save', 'export', 'settings', 'billing', 'project', 'delete'];
    return Promise.resolve(
      texts.map((t) => {
        const lower = t.toLowerCase();
        return Float32Array.from(vocab.map((w) => (lower.includes(w) ? 1 : 0.05)));
      }),
    );
  }

  it('indexes and searches vectors with cosine similarity and serialization', () => {
    const index = new VectorIndex<string>();
    index.add('a', [1, 0, 0], 'first');
    index.add('b', [0, 1, 0], 'second');
    const restored = VectorIndex.deserialize(index.serialize());
    const hits = restored.search([0.9, 0.1, 0], 1);
    expect(hits[0]?.id).toBe('a');
    expect(hits[0]?.meta).toBe('first');
  });

  it('matches DOM elements offline via MiniLM interface and caches element embeddings', async () => {
    document.body.innerHTML = `
      <button id="b1">Billing</button>
      <button id="b2">Export CSV</button>
      <button id="b3">Settings</button>
    `;
    const spy = vi.fn(bagOfWordsEmbedder);
    const embedder = new TransformersEmbeddingProvider({ embed: spy });
    const targeter = new EmbeddingTargeter(embedder, { minSimilarity: 0.5 });

    const el = await targeter.findElement('export');
    expect(el?.id).toBe('b2');
    expect(spy).toHaveBeenCalledTimes(1);

    // Repeat query reuses both query and WeakMap element embeddings (0 calls).
    expect((await targeter.findElement('export'))?.id).toBe('b2');
    expect(spy).toHaveBeenCalledTimes(1);

    // Precomputed export/import round-trip.
    const precomputed = targeter.exportEmbeddings();
    const targeter2 = new EmbeddingTargeter(embedder, { precomputed });
    expect(Object.keys(targeter2.exportEmbeddings()).length).toBeGreaterThan(0);
  });

  it('executes ai -> embedding -> selector fallback chain and registers with core', async () => {
    document.body.innerHTML = `<button id="save-btn">Save Changes</button>`;
    const embedding = new EmbeddingTargeter(
      new TransformersEmbeddingProvider({ embed: bagOfWordsEmbedder }),
    );
    const chain = new TargetFallbackChain({
      ai: fakeProvider({
        findElement: async () => {
          throw new Error('offline');
        },
      }),
      embedding,
    });

    const hit = await chain.resolve('save');
    expect(hit?.element.id).toBe('save-btn');
    expect(hit?.layer).toBe('embedding');

    // Pure selector heuristic fallback when AI + embedding miss:
    const selectorChain = new TargetFallbackChain({});
    const unregister = selectorChain.register();
    const resolved = await waitForTarget({ aiTarget: 'save changes button' }, { timeout: 500 });
    expect(resolved.element.id).toBe('save-btn');
    unregister();
  });
});

describe('Content Generation & Review Workflow', () => {
  it('enforces length budgets, markdown/text formats, and templates', async () => {
    const provider = fakeProvider({
      generateContent: async () => ({
        title: '**One** Two Three Four Five Six',
        content:
          'Word1 **word2** `word3` word4 word5 word6 word7 word8 word9 word10 word11 word12 word13 word14',
        cta: 'Go',
      }),
    });
    const gen = new ContentGenerator(provider);
    const shortPlain = await gen.generateStepContent({ length: 'short', format: 'text' });
    expect(shortPlain.title).not.toContain('**');
    expect(shortPlain.title.split(/\s+/).length).toBeLessThanOrEqual(4);
    expect(shortPlain.content.split(/\s+/).length).toBeLessThanOrEqual(13);

    const slotProvider = fakeProvider({
      generateContent: async () => ({
        title: 'Ignored',
        content: JSON.stringify({ action: 'Export', benefit: 'share reports' }),
      }),
    });
    const templated = await new ContentGenerator(slotProvider).generateFromTemplate(
      {
        titleTemplate: 'Step: {{action}}',
        contentTemplate: 'Click **{{action}}** to {{benefit}}.',
      },
      {},
    );
    expect(templated).toEqual({
      title: 'Step: Export',
      content: 'Click **Export** to share reports.',
    });
  });

  it('tracks AI vs human edits, review states, diffs, and rollbacks', () => {
    const wf = new ContentReviewWorkflow();
    wf.proposeAI('s1', { title: 'AI Title', content: 'AI Body' }, 'claude');
    wf.editHuman('s1', { title: 'Human Title' }, 'alice', 'Clarified title');
    wf.submitForReview('s1');
    wf.reject('s1', 'bob', 'Too short');
    expect(wf.getItem('s1')?.status).toBe('rejected');

    wf.approve('s1', 'bob');
    expect(wf.exportApproved()['s1']).toEqual({ title: 'Human Title', content: 'AI Body' });

    const diff = wf.diff('s1', 1, 2);
    expect(diff.titleChanged).toBe(true);
    expect(diff.contentChanged).toBe(false);

    wf.rollback('s1', 1);
    expect(wf.getItem('s1')?.current.title).toBe('AI Title');

    const restored = ContentReviewWorkflow.deserialize(wf.serialize());
    expect(restored.getItem('s1')?.version).toBe(3);
  });
});

describe('Natural Language Refinement, Multi-Page Builder & Export', () => {
  it('refines tours with diff calculation and exports static TS/JSON', async () => {
    document.body.innerHTML = `<button id="a">A</button><button id="b">B</button>`;
    const initial = [{ target: { selector: '#a' }, title: 'Step A', content: 'Old' }];
    const provider = fakeProvider({
      generateTour: async () => [
        { selector: '#a', title: 'Step A', content: 'Shorter' },
        { selector: '#b', title: 'Step B', content: 'New step' },
      ],
    });
    const refined = await refineTourFromPrompt(provider, initial, 'Make A shorter and add B');
    expect(refined.steps).toHaveLength(2);
    expect(refined.diff).toEqual({ added: 1, removed: 0, modified: 1, unchanged: 0 });

    const ts = exportTourConfig(refined.steps, { id: 'onboard', format: 'ts' });
    expect(ts).toContain("import type { WalkLoomConfig } from '@walkloom/core'");
    expect(ts).toContain('"id": "onboard"');
  });

  it('generates multi-page tours across snapshots', async () => {
    const snapshots = [
      {
        route: '/dashboard',
        dom: JSON.stringify({ elements: [{ tag: 'button', id: 'new-proj' }] }),
      },
      {
        route: '/settings',
        dom: JSON.stringify({
          elements: [{ tag: 'input', dataAttrs: { 'data-tour': 'api-key' } }],
        }),
      },
    ];
    const provider = fakeProvider({
      generateTour: async () => [
        { selector: '#new-proj', title: 'Create Project', content: 'Start here' },
        { selector: '[data-tour="api-key"]', title: 'Add Key', content: 'Configure API' },
      ],
    });
    const draft = await buildMultiPageTour(provider, 'Create project then add key', snapshots);
    expect(draft.pages).toEqual([
      { url: '/dashboard', stepIds: ['mp-step-1'] },
      { url: '/settings', stepIds: ['mp-step-2'] },
    ]);
  });
});

describe('Adaptive Decision Tree, Signals & Live Flow Runtime', () => {
  it('evaluates compiled decision trees and deterministic A/B tree variants', () => {
    const tree = compileThresholdsToTree({ rageClickThreshold: 2 });
    const features = extractBehaviorFeatures(
      [
        { type: 'rage-click', value: 3, timestamp: 1 },
        { type: 'rage-click', value: 3, timestamp: 2 },
      ],
      0,
      10_000,
    );
    const leaf = evaluateDecisionTree(tree, features);
    expect(leaf.behavior).toBe('confused');
    expect(leaf.action).toBe('show_detailed_explanation');

    const variants = [
      { id: 'v1', weight: 50, tree },
      { id: 'v2', weight: 50, tree },
    ];
    expect(selectDecisionTreeVariant(variants, 'user-42').id).toBe(
      selectDecisionTreeVariant(variants, 'user-42').id,
    );
  });

  it('tracks hesitation and scroll reversals and wires attachAdaptive to live engine', async () => {
    vi.useFakeTimers();
    document.body.innerHTML = `
      <button data-tour="s1">One</button>
      <button data-tour="s2">Two</button>
      <button data-tour="s3">Three</button>
    `;
    const btn1 = document.querySelector('[data-tour="s1"]') as HTMLElement;
    vi.spyOn(btn1, 'getBoundingClientRect').mockReturnValue({
      left: 10,
      top: 10,
      right: 110,
      bottom: 50,
      width: 100,
      height: 40,
      x: 10,
      y: 10,
      toJSON: () => ({}),
    });

    const engine = new WalkLoomEngine({
      headless: true,
      steps: [
        { id: 's1', target: 's1', title: 'S1', content: 'C1' },
        { id: 's2', target: 's2', title: 'S2', content: 'C2', data: { difficulty: 'basic' } },
        { id: 's3', target: 's3', title: 'S3', content: 'C3', data: { important: true } },
      ],
      behavior: { scrollBehavior: 'none' },
    });

    const actions: string[] = [];
    const nudges: string[] = [];
    engine.on('step:nudge', (d) => nudges.push(d.message ?? ''));

    const { adaptive, dispose } = attachAdaptive(engine, {
      tracking: { hesitationDuration: 500 },
      onAction: (r) => actions.push(r.action),
    });

    await engine.start();

    // Hesitate near target s1:
    document.dispatchEvent(
      new MouseEvent('pointermove', { clientX: 20, clientY: 20, bubbles: true }),
    );
    await vi.advanceTimersByTimeAsync(600);
    expect(adaptive.getSignals().some((s) => s.type === 'hesitation')).toBe(true);

    // Trigger 2 rage-clicks -> should fire adaptive nudge action:
    for (let b = 0; b < 2; b++) {
      for (let i = 0; i < 3; i++) {
        document.body.dispatchEvent(
          new MouseEvent('click', { clientX: 5, clientY: 5, bubbles: true }),
        );
      }
    }
    expect(actions).toContain('show_detailed_explanation');
    expect(nudges.length).toBeGreaterThan(0);

    // Seed expert signals and verify basic step skipping & dependency-safe ranking:
    adaptive.reset();
    const expertSignals: UserSignal[] = [
      { type: 'dwell', value: 800, timestamp: 1 },
      { type: 'dwell', value: 900, timestamp: 2 },
      { type: 'dwell', value: 700, timestamp: 3 },
    ];
    expertSignals.forEach((s) => adaptive.recordSignal(s));
    expect(adaptive.classifyOffline().behavior).toBe('expert');

    const ranked = adaptive.rankRemainingSteps(engine.getState().steps, 0);
    expect(ranked[0]?.id).toBe('s3'); // basic step s2 moved behind important s3
    expect(adaptive.recommendedContentLength()).toBe('short');

    const directAdaptive = new AdaptiveEngine();
    directAdaptive.recordSignal({ type: 'dwell', value: 20_000, timestamp: 1 });
    directAdaptive.recordSignal({ type: 'dwell', value: 22_000, timestamp: 2 });
    expect(directAdaptive.recommendedContentLength()).toBe('detailed');

    await engine.next();
    expect(engine.currentStep?.id).toBe('s3'); // s2 skipped automatically

    dispose();
    engine.destroy();
    vi.useRealTimers();
  });
});

describe('AI Localization, Glossary & Translation Memory', () => {
  it('matches glossary terms on word boundaries and checks protected terms', () => {
    const glossary = new Glossary([
      { term: 'API', doNotTranslate: true },
      { term: 'Workspace', translations: { es: 'Espacio de trabajo' } },
    ]);
    expect(glossary.findMatches('Configure your rapid setup')).toHaveLength(0);
    expect(glossary.findMatches('Create an API Workspace').map((g) => g.term)).toEqual([
      'API',
      'Workspace',
    ]);
    expect(glossary.verify('Open API Workspace', 'Abrir API Espacio de trabajo', 'es')).toEqual([]);
    expect(glossary.verify('Open API', 'Abrir interfaz', 'es').length).toBe(1);
  });

  it('deduplicates via TM, finds fuzzy matches, and round-trips XLIFF 1.2', () => {
    const tm = new TranslationMemory();
    const e1 = tm.set({
      source: 'Create a new project in your workspace',
      target: 'Crea un nuevo proyecto en tu espacio de trabajo',
      locale: 'es',
      status: 'machine',
    });
    tm.approve(e1.key, 'maria');
    expect(tm.get('Create a new project in your workspace', 'es')?.status).toBe('approved');

    const fuzzy = tm.findFuzzy('Create a new project in your workspace now', 'es', 0.8);
    expect(fuzzy?.entry.key).toBe(e1.key);

    const xliff = tm.exportXLIFF('es', 'en');
    expect(xliff).toContain('state="final"');

    const tm2 = new TranslationMemory();
    expect(tm2.importXLIFF(xliff, 'carlos')).toBe(1);
    expect(tm2.get('Create a new project in your workspace', 'es')?.target).toBe(
      'Crea un nuevo proyecto en tu espacio de trabajo',
    );
  });

  it('translates tours with context, TM caching, and RTL detection', async () => {
    const provider = fakeProvider({
      generateContent: vi.fn(async (c) => ({
        title: '',
        content: `[${c.language}] ${c.elementDescription}`,
      })),
    });
    const glossary = new Glossary([{ term: 'WalkLoom', doNotTranslate: true }]);
    const translator = new TourTranslator(provider, { glossary });

    const bundle = await translator.translateTour(
      {
        id: 'demo',
        steps: [
          { id: 's1', target: 'btn', title: 'Welcome to WalkLoom', content: 'Click here' },
          { id: 's2', target: 'btn', title: 'Welcome to WalkLoom', content: 'Click here' },
        ],
      },
      ['es', 'ar'],
    );

    expect(isRtlLocale('ar')).toBe(true);
    expect(isRtlLocale('es')).toBe(false);
    expect(bundle.tours['ar']?.locale?.rtl).toBe(true);
    expect(bundle.tours['es']?.locale?.rtl).toBe(false);
    expect(bundle.translations['es']?.['s1']).toBeDefined();
    expect(bundle.stats.generated).toBeGreaterThan(0);
  });
});
