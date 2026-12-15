# WalkLoom enterprise reference app

A small multi-tenant SaaS dashboard ("Northwind") showing how a production app should integrate WalkLoom. It has a Vite + React frontend and a dependency-free `node:http` backend. Every pattern here uses public WalkLoom APIs; nothing is mocked inside the SDK.

## What it demonstrates

| Concern                               | How                                                                                                                                                                                           | Where                                                                    |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Per-user, cross-device progress       | `persistence.customStorage` backed by `/api/progress/:key`; the server scopes keys to tenant + user. Failed reads count as "no progress" and failed writes are logged, so a tour never breaks | [src/storage.ts](src/storage.ts), [server/store.ts](server/store.ts)     |
| Tenant-scoped, versioned tour content | `createContent` + `httpSource` with ETag revalidation; the server decides which tenant sees which tour                                                                                        | [src/tours.tsx](src/tours.tsx), [server/tours.ts](server/tours.ts)       |
| Role-aware steps                      | tour `audience` rules + step `when: { userRole }`                                                                                                                                             | [server/tours.ts](server/tours.ts)                                       |
| Consent-gated analytics               | `AnalyticsReporter({ consent: false, consentVersion })`, PII redaction, GDPR erasure via `onForget` → `DELETE /api/privacy`                                                                   | [src/analytics.ts](src/analytics.ts)                                     |
| AI navigator, key kept on the server  | `createNavigator({ proxyBaseUrl: '/api/ai' })`; the proxy validates input, rate-limits each user, constrains output to known anchors and treats page text as untrusted                        | [src/assistant.tsx](src/assistant.tsx), [server/ai.ts](server/ai.ts)     |
| Rescue on frustration                 | `attachRescue` offers the billing tour on rage clicks or dead clicks                                                                                                                          | [src/tours.tsx](src/tours.tsx)                                           |
| Strict CSP                            | A fresh nonce for each request goes in the CSP header and in `<meta property="csp-nonce">`, and is passed to `WalkLoomUI({ nonce })`                                                          | [server/static.ts](server/static.ts), [src/csp.ts](src/csp.ts)           |
| Observability                         | Engine errors and missing targets go to a deduplicated logger that forwards to `/api/logs`; the server writes structured JSON logs                                                            | [src/observability.ts](src/observability.ts)                             |
| Dev-only tooling                      | `@walkloom/devtools` and the visual builder sit behind `import.meta.env.DEV` (a devDependency, absent from prod bundles)                                                                      | [src/devtools.ts](src/devtools.ts)                                       |
| Session security                      | Signed `HttpOnly; SameSite=Lax` cookie (`Secure` in prod), same-origin check on mutating requests, request size limits and timeouts                                                           | [server/session.ts](server/session.ts), [server/http.ts](server/http.ts) |

## Run it

Requires Node >= 22.6 (the server runs TypeScript via `--experimental-strip-types`).

```bash
# from the sdk/ root
pnpm install
pnpm --filter "@walkloom/*" build      # the example consumes the built packages
pnpm --filter @walkloom/example-enterprise-saas dev
```

Open the Vite URL, pick a demo user (admin or member, in different tenants) and compare the tours each one sees.

Production mode:

```bash
pnpm --filter @walkloom/example-enterprise-saas build
NODE_ENV=production SESSION_SECRET=$(openssl rand -hex 32) \
  pnpm --filter @walkloom/example-enterprise-saas start
```

## Environment

| Variable            | Default              | Purpose                                                                    |
| ------------------- | -------------------- | -------------------------------------------------------------------------- |
| `PORT` / `HOST`     | `8787` / `127.0.0.1` | API server bind address                                                    |
| `NODE_ENV`          | —                    | `production` serves `dist/` with CSP headers and secure cookies            |
| `SESSION_SECRET`    | random in dev        | Cookie signing key; **required** in production                             |
| `ANTHROPIC_API_KEY` | unset                | Enables AI escalation; without it the navigator uses verified intents only |
| `WALKLOOM_AI_MODEL` | `claude-opus-5-5`    | Model for the AI proxy                                                     |

## Production CSP

```
default-src 'self'; script-src 'self' 'nonce-<per-request>'; style-src 'self' 'nonce-<per-request>';
img-src 'self' data:; connect-src 'self'; font-src 'self'; object-src 'none'; ...
```

There is no `unsafe-inline` and no `unsafe-eval`. WalkLoom's injected styles carry the nonce passed through `nonce`.

## Production checklist

- [ ] Replace the demo login ([server/session.ts](server/session.ts)) with your identity provider; derive tenant and user from the verified session only, never from request bodies.
- [ ] Back [server/store.ts](server/store.ts) with a real database (key on `tenantId + userId + key`), keeping the per-user key limit.
- [ ] Serve tour content from your CMS or release pipeline and bump `version` when steps change: unfinished progress from another version is discarded automatically (completed tours stay completed; change the tour id to re-show one).
- [ ] Keep `consent: false` explicit (it is also WalkLoom's default) and wire your consent banner to `reporter.setConsent`.
- [ ] Send `/api/events` and `/api/logs` to your warehouse and log pipeline (Sentry, Datadog, …).
- [ ] Put the AI proxy behind your own per-tenant quotas; the SDK's cost caps are per browser.
- [ ] Terminate TLS in front of the server and set `SESSION_SECRET`.
- [ ] Add `walkloom check` to CI against a preview deploy ([../ci/tour-health-check.yml](../ci/tour-health-check.yml)).
