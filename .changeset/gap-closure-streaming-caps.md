---
'@walkloom/ai': minor
'@walkloom/ui': minor
'@walkloom/devtools': minor
'@walkloom/angular': minor
'@walkloom/vue': minor
'@walkloom/svelte': minor
'@walkloom/cli': minor
---

Close the enterprise gaps.

- `@walkloom/ai`: the assistant's Tier 2 proxy can stream. Reply with `application/x-ndjson`
  (`encodeProxyStream` builds the body), and `IntentRouter.match(…, { onText, signal })` and
  `NavigatorState.draft` receive the text as it arrives. A newer question or `cancel()` aborts the
  request in flight. Plain JSON replies work as before.
- `@walkloom/ai`: `createSpendLimiter` adds per-tenant and per-user cost and call caps on your
  server, over fixed windows, with a pluggable `SpendStore` (for example Redis) so the caps hold
  across processes. `AIBudgetExceededError.scope` names the budget that ran out.
- `@walkloom/ai`: the Claude, Gemini and OpenAI providers accept `pricing` (USD per million tokens),
  so models behind an OpenAI-compatible `baseUrl` (Llama, Mistral and others) are costed instead of
  being recorded at $0.
- `@walkloom/ui`: the ask launcher shows streamed answer text while a question runs.
- `@walkloom/devtools`: a `nonce` option on `openBuilder`, `openInspector`, `DevToolsAgent` and
  `mountPanel` (default: `setGlobalNonce`) lets DevTools run under a strict `style-src` CSP. The
  builder gains `user` and `authorize(action)` hooks for `open`, `save`, `share` and `import`, and
  `onSave` now receives `{ user }`.
- `@walkloom/angular`: `state(id)` always returns a signal that updates when the tour is created
  later. `rxjs` is now a declared peer dependency.
- `@walkloom/vue`, `@walkloom/svelte`: tours accept `trigger: 'first-visit' | 'page-load'` and
  `autoStartDelay`. A first-visit tour that was completed or dismissed does not start again.
- `@walkloom/cli`: the CLI expands globs in the `tours` config field and in arguments, including on
  Windows shells that don't expand them. A pattern that matches nothing is an error. `walkloom
review` no longer reads a config tour path as its action. The package now declares
  `engines.node >= 18`.
