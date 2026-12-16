---
'@walkloom/ai': minor
'@walkloom/devtools': minor
---

SDK gap batch 2: Angular codegen, CustomProvider pricing, OpenAI fallback modes,
content streaming, Redis/KV SpendStore examples.

- `@walkloom/devtools`: the codegen button now emits Angular (`@walkloom/angular`)
  alongside React, Vue, Svelte and plain JS.
- `@walkloom/ai`: `CustomProvider` accepts `pricing: { input, output }` for automatic
  cost estimation from string lengths, and `addUsage(inputTokens, outputTokens)` for
  exact counts from the provider's API response.
- `@walkloom/ai`: `OpenAIProvider` now has `structuredOutput: 'strict' | 'json_object' | 'none'`
  for compatibility with Groq, Ollama, vLLM and older models that reject strict JSON schema.
- `@walkloom/ai`: `ContentGenerator.streamStepContent(config, onText)` and
  `StructuredProvider.askStream` enable live text delivery during content generation.
  Claude and OpenAI providers stream; all others fall back gracefully.
- `@walkloom/ai`: `redisSpendStore` and `kvSpendStore` are now exported from
  `@walkloom/ai` so spend caps hold across multiple server processes.
