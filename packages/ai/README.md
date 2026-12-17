<p align="center"><img src="https://raw.githubusercontent.com/amitkr79/walkloom/main/.github/assets/walkloom-wordmark.png" alt="WalkLoom" height="56"></p>

# @walkloom/ai

AI layer for WalkLoom: semantic element targeting, generated and translated step copy, adaptive pacing, frustration rescue, and a grounded in-app assistant. Works with Claude, OpenAI, Gemini, any custom LLM, or fully offline with local MiniLM embeddings.

## Install

```bash
npm install @walkloom/ai @walkloom/core
```

Every model SDK is an optional peer dependency, loaded with a dynamic `import()` only when its provider is first used. Install only what you use:

| Peer                               | Needed for                                                                            |
| ---------------------------------- | ------------------------------------------------------------------------------------- |
| `@anthropic-ai/sdk` (>= 0.30)      | `ClaudeProvider`                                                                      |
| `openai` (>= 4)                    | `OpenAIProvider`                                                                      |
| `@google/genai` (>= 3)             | `GeminiProvider`                                                                      |
| `@huggingface/transformers` (>= 3) | Local embeddings: `TransformersEmbeddingProvider`, `serveEmbeddings()` (MiniLM-L6-v2) |

## Quick start

Let steps name their target in plain language, resolved at runtime when no selector matches:

```ts
import { WalkLoomEngine } from '@walkloom/core';
import { ClaudeProvider, SemanticTargeter } from '@walkloom/ai';

// baseUrl points at YOUR server, which holds the API key (see "Keys never reach the browser")
const provider = new ClaudeProvider({ baseUrl: '/api/ai/anthropic' });
new SemanticTargeter(provider, { minConfidence: 0.7 }).register();

const tour = new WalkLoomEngine({
  id: 'reports',
  steps: [
    {
      target: { aiTarget: 'the export to CSV button' },
      title: 'Export',
      content: 'Download any report.',
    },
  ],
});
```

## Entry points

| Import                      | What it is for                                                                                                                                                                                                                                                                                       | When to import                                                                                            |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `@walkloom/ai`              | Providers (`ClaudeProvider`, `OpenAIProvider`, `GeminiProvider`, `CustomProvider`, `GuardedProvider`/`guardProvider`, `createSpendLimiter`), `SemanticTargeter`, `ContentGenerator`, `AdaptiveEngine`, `attachAdaptive`, `trackBehavior`, `buildTourFromPrompt`, decision-tree helpers, typed errors | Runtime AI in the browser or on a server                                                                  |
| `@walkloom/ai/offline`      | `EmbeddingTargeter`, `VectorIndex`, `TargetFallbackChain` (`ai -> embedding -> selector`), `TransformersEmbeddingProvider`                                                                                                                                                                           | Targeting with no cloud calls, or as a fallback when the cloud fails or the budget runs out               |
| `@walkloom/ai/worker`       | `serveEmbeddings()` (worker side), `workerEmbedder()` (main thread): batched, zero-copy `Float32Array` transfer                                                                                                                                                                                      | Run MiniLM inference off the main thread                                                                  |
| `@walkloom/ai/build`        | `resolveProvider` (env detection + guard), `validateProviderKey`, `checkProviderHealth`, `refineTourFromPrompt`, `buildMultiPageTour`, `exportTourConfig`, `ContentReviewWorkflow`                                                                                                                   | Build scripts, CI, servers, editors. Kept out of the main entry so browser bundles carry only the runtime |
| `@walkloom/ai/rescue`       | `attachRescue`/`RescueWatcher` (rage-click, dead-click, route-bounce, form-abandon), `attachAdaptivePacing`, `trackCompletedActions`                                                                                                                                                                 | Offer a mini-tour when a user is visibly stuck; skip steps they already know                              |
| `@walkloom/ai/assistant`    | `createNavigator`/`NavigatorRuntime`, `IntentRouter`, PII and prompt-injection helpers (`scrubPII`, `sanitizeDOMContext`, `neutralizePromptInjection`)                                                                                                                                               | "How do I...?" assistant that answers only from author-verified workflows                                 |
| `@walkloom/ai/localization` | `TourTranslator`, `TranslationMemory` (XLIFF import/export, review status), `Glossary` (do-not-translate terms)                                                                                                                                                                                      | Translating tours with memory and terminology control                                                     |

## Production setup

### Keys never reach the browser

Built-in providers refuse to call a vendor API from a browser unless you set `baseUrl` (your proxy) or explicitly pass `dangerouslyAllowBrowser: true`. Two supported patterns:

**1. Vendor-compatible proxy via `baseUrl`.** The SDK sends standard API requests to your server, which adds the key and forwards them. Authenticate the user and rate-limit at the proxy.

```ts
const claude = new ClaudeProvider({ baseUrl: '/api/ai/anthropic', model: 'claude-sonnet-5-5' });
const openai = new OpenAIProvider({ baseUrl: '/api/ai/openai' });
const gemini = new GeminiProvider({ baseUrl: '/api/ai/gemini' });
```

**2. Your own endpoint via `CustomProvider`.** The browser only talks to your API; the server picks the model. `complete` receives the system prompt, user prompt and JSON schema and returns the model's JSON string.

```ts
import { CustomProvider } from '@walkloom/ai';

const provider = new CustomProvider({
  name: 'internal-llm',
  complete: async (system, prompt, schema) => {
    const res = await fetch('/api/ai/complete', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ system, prompt, schema }),
    });
    if (!res.ok) throw Object.assign(new Error(`AI proxy ${res.status}`), { status: res.status });
    return res.text();
  },
});
```

On the server (Node), the built-ins read `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY` / `GOOGLE_API_KEY`:

```ts
import { resolveProvider, checkProviderHealth } from '@walkloom/ai/build';

const provider = resolveProvider({
  provider: 'claude', // omit to auto-detect from env, in `order`
  guard: { maxCallsPerMinute: 60, maxCostUsd: 25, maxRetries: 2 },
});
const health = await checkProviderHealth(provider, { timeoutMs: 10_000 }); // readiness probe
```

### Cost, rate limits and failure handling

Wrap any provider (built-in or custom) in `GuardedProvider`: token-bucket rate limit, jittered exponential backoff on 429/5xx, and hard caps on calls and estimated spend.

```ts
import {
  guardProvider,
  AIBudgetExceededError,
  AIRateLimitError,
  AIRefusalError,
} from '@walkloom/ai';

const guarded = guardProvider(provider, {
  maxCallsPerMinute: 30,
  rateLimitTimeoutMs: 5_000,
  maxCalls: 500,
  maxCostUsd: 10,
  onUsageUpdate: (u) => metrics.gauge('ai.cost_usd', u.totalCost),
  onBudgetExceeded: (u) => logger.warn('ai_budget_exceeded', u),
});

try {
  await guarded.generateContent({ stepTitle: 'Invite your team', tone: 'professional' });
} catch (e) {
  if (e instanceof AIBudgetExceededError || e instanceof AIRateLimitError) {
    /* fall back to static copy */
  } else if (e instanceof AIRefusalError) {
    /* model declined; do not retry */
  } else throw e;
}
```

`provider.getUsage()` returns `{ inputTokens, outputTokens, totalCost, callCount }` for chargeback and dashboards.

### Resilient targeting: cloud, then offline, then heuristics

```ts
import { SemanticTargeter } from '@walkloom/ai';
import { EmbeddingTargeter, TargetFallbackChain } from '@walkloom/ai/offline';
import { workerEmbedder } from '@walkloom/ai/worker';

// embed.worker.ts:  import { serveEmbeddings } from '@walkloom/ai/worker'; serveEmbeddings();
const worker = new Worker(new URL('./embed.worker.ts', import.meta.url), { type: 'module' });
const embedder = workerEmbedder(worker);
const embedding = new EmbeddingTargeter(embedder, { minSimilarity: 0.55 });

const chain = new TargetFallbackChain({
  ai: new SemanticTargeter(guarded, { cacheSize: 200 }),
  embedding,
  order: ['ai', 'embedding', 'selector'],
});
chain.register(); // resolves every step `aiTarget` through the chain
```

For zero network calls, register only the offline layer: `embedding.register()`. Precompute vectors at build time and ship them with `new EmbeddingTargeter(embedder, { precomputed })` / `exportEmbeddings()`; `VectorIndex` (`add`, `search`, `serialize`, `VectorIndex.deserialize`) is the in-memory cosine index for your own retrieval.

To keep AI out of the initial bundle until a step actually needs it, use `lazyAITargetResolver` from `@walkloom/core/lazy`.

### Privacy and prompt-injection controls

DOM context sent to a model can contain user data. Mark sensitive regions with `data-tour-private` (or `data-tour-redact`); password and hidden inputs are always excluded.

```ts
import { sanitizeDOMContext, scrubPII, neutralizePromptInjection } from '@walkloom/ai/assistant';

const dom = sanitizeDOMContext({
  mode: 'labels-only', // drop body copy, keep structure and labels
  privateSelectors: ['.customer-record', '[data-pii]'],
  maxElements: 80,
});
const safe = neutralizePromptInjection(scrubPII(freeText)); // emails, phones, SSNs, tokens, long numbers
```

### Grounded assistant

The navigator answers only from author-verified intents (Tier 1, local vector/lexical match) and escalates to your server (Tier 2) when unsure. A `proxyBaseUrl` pointing directly at a vendor API host is ignored (no escalation), so the browser never needs a key.

```ts
import { createNavigator } from '@walkloom/ai/assistant';
import { WalkLoomUI } from '@walkloom/ui';

const navigator = createNavigator({
  intents, // IntentsManifest (tour.intents.json)
  siteIndex, // from `walkloom index`
  embed: async (text) => (await embedder.embed([text]))[0]!,
  proxyBaseUrl: '/api/assistant', // POST /api/assistant/ask
  maxProxyCallsPerSession: 12,
  minConfidence: 0.52,
  onAttachEngine: (engine) => new WalkLoomUI(engine).init(),
  onTelemetry: (event) => reporter.reportAssistant(event), // @walkloom/analytics
});

const match = await navigator.ask('How do I add a teammate?');
if (match.status === 'matched') await navigator.startGoal(match);
```

Your proxy may stream its answer: reply with `application/x-ndjson` built by `encodeProxyStream` (text deltas, then one `result`). `navigator.getState().draft` and the ask launcher then show text as it arrives, and a newer question aborts the old request. Plain JSON replies still work.

```ts
import { encodeProxyStream, PROXY_STREAM_TYPE } from '@walkloom/ai/assistant';

return new Response(encodeProxyStream(answer(req)), {
  headers: { 'Content-Type': PROXY_STREAM_TYPE },
});
// async function* answer(req) { yield { type: 'text', delta }; ... yield { type: 'result', response } }
```

### Per-tenant and per-user cost caps

`guardProvider` caps one provider instance. `createSpendLimiter` caps a customer across every request on your server, with a pluggable `SpendStore` (an atomic increment plus a TTL, e.g. Redis) when you run more than one process:

```ts
import { ClaudeProvider, createSpendLimiter } from '@walkloom/ai';

const spend = createSpendLimiter({
  limits: { tenant: { maxCostUsd: 20 }, user: { maxCalls: 200 } }, // per day by default; or (scope) => limits
});
const ai = spend.provider({ tenant: org.id, user: user.id }, () => new ClaudeProvider({ apiKey }));
// AIBudgetExceededError with err.scope === 'tenant:<id>' once a cap is reached
```

### Other models

Any OpenAI-compatible API works through `new OpenAIProvider({ baseUrl, model, apiKey, pricing })`: Meta Llama (Together, Groq, Fireworks), Mistral, DeepSeek, xAI, OpenRouter, Azure OpenAI, Ollama or vLLM. The model must support JSON-schema structured output. Pass `pricing` (USD per 1M tokens) for models outside the built-in price table, or cost caps will see $0. Wrap anything else with `CustomProvider({ complete })`.

### Adaptive pacing and rescue

```ts
import { attachAdaptivePacing, attachRescue } from '@walkloom/ai/rescue';

const pacing = attachAdaptivePacing(tour, {
  completedStepIds: await fetchCompletedSteps(user.id), // skip what this user already did
  compressForExperts: true,
  onStepSkipped: ({ step, reason }) => logger.info('step_skipped', { id: step.id, reason }),
});

const rescue = attachRescue({
  tours: [
    {
      id: 'invoice-help',
      title: 'Need help sending an invoice?',
      tour: () => createInvoiceTour(),
      route: '/invoices',
      keywords: ['invoice', 'send'],
    },
  ],
  cooldownMs: 60_000,
  isTourActive: () => tour.isActive,
  onSignal: (s) => metrics.increment(`frustration.${s.kind}`),
});
// later: pacing.dispose(); rescue.destroy();
```

### Build-time generation and localization

Prefer generating copy and translations at build time (`walkloom compile` in `@walkloom/cli`): no runtime AI cost, output is reviewable in a pull request.

```ts
import { TourTranslator, TranslationMemory, Glossary } from '@walkloom/ai/localization';

const translator = new TourTranslator(provider, {
  tm: new TranslationMemory(),
  glossary: new Glossary([{ term: 'WalkLoom', doNotTranslate: true }]),
});
const bundle = await translator.translateTour(tourConfig, ['de', 'fr', 'ar'], { concurrency: 4 });
// bundle.tours[locale], bundle.translations (for @walkloom/core/i18n), bundle.stats.glossaryViolations
```

`ContentReviewWorkflow` (`@walkloom/ai/build`) tracks AI-generated copy through `draft -> in-review -> approved | rejected` before it ships.

## Documentation

- AI navigator: https://walkloom-sdk.vercel.app/docs/ai-navigator
- Security: https://walkloom-sdk.vercel.app/docs/security
- Content management: https://walkloom-sdk.vercel.app/docs/content-management
- i18n: https://walkloom-sdk.vercel.app/docs/i18n
- CLI (`generate`, `compile`, `index`): https://walkloom-sdk.vercel.app/docs/cli
- Error handling: https://walkloom-sdk.vercel.app/docs/error-handling
- API reference: https://walkloom-sdk.vercel.app/docs/api-reference

## Source and license

- Repository: https://github.com/amitkr79/walkloom (`packages/ai`)
- License: MIT
