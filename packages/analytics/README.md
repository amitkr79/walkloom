<p align="center"><img src="https://raw.githubusercontent.com/amitkr79/walkloom/main/.github/assets/walkloom-wordmark.png" alt="WalkLoom" height="56"></p>

# @walkloom/analytics

Tour analytics you own: a batching reporter that ships events to your backend or existing tools, consent and privacy controls, funnels, A/B tests with significance testing, activation lift, mergeable insight summaries and an embeddable dashboard.

## Install

```bash
npm install @walkloom/analytics @walkloom/core
```

No third-party dependencies. Nothing is sent anywhere until you configure a destination.

## Quick start

```ts
import { AnalyticsReporter } from '@walkloom/analytics';

const reporter = new AnalyticsReporter({ endpoint: '/api/tour-events' });
reporter.attach(tour); // tour: a WalkLoomEngine
```

`attach()` reports `tour_started`, `tour_completed`, `tour_skipped`, `step_viewed`, `step_completed`, `tour_error` and `target_not_found`, and returns a detach function. Add your own events with `reporter.report({ type, tourId, stepId?, data })`.

## Entry points

| Import                          | What it is for                                                                                                                                                                                                                      | When to import                                                             |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `@walkloom/analytics`           | `AnalyticsReporter`, exporters (`trackExporter`, `ga4Exporter`, `consoleExporter`, `eventsToCSV`), privacy helpers, `ABTestEngine` + assigners, `FunnelTracker`, `AnalyticsCollector`, `ActivationTracker`, `computeActivationLift` | In the app, to collect and send events                                     |
| `@walkloom/analytics/insights`  | `InsightsAggregator`, `aggregate`, `mergeSummaries`, queries (`tourOverview`, `stepMetrics`, `trend`, `segmentBreakdown`, `compareTours`, `topPaths`, `topUnmetQueries`), HyperLogLog and histogram sketches                        | Aggregating payloads, in the browser or on your server. DOM-free           |
| `@walkloom/analytics/dashboard` | `renderDashboard`, `createLiveDashboard`, `renderFunnelChart`                                                                                                                                                                       | Internal admin pages. Kept separate so app bundles do not carry chart code |

## Production setup

### Reporter wired to your backend, with consent

```ts
import { AnalyticsReporter, trackExporter, ga4Exporter } from '@walkloom/analytics';

const reporter = new AnalyticsReporter({
  endpoint: '/api/tour-events', // POST application/json, batched
  headers: { 'X-CSRF-Token': csrfToken },
  exporters: [
    trackExporter((name, props) => analytics.track(name, props)), // Segment / PostHog / Mixpanel / Amplitude
    ga4Exporter((cmd, name, params) => gtag(cmd, name, params)),
  ],
  batchSize: 20,
  flushInterval: 15_000,
  maxQueueSize: 1000, // bounded while a destination is down; oldest dropped
  maxEventAge: 7 * 864e5, // stale queued events are dropped, not sent
  metadata: { appVersion: APP_VERSION, env: 'production' },

  consent: false, // opt-in: nothing is sent until setConsent(true)
  consentVersion: '2026-01', // a stored decision for another policy version is ignored
  privacy: {
    respectDoNotTrack: true, // honours GPC / DNT (default true)
    pseudonymizeUserId: { salt: PSEUDONYM_SALT }, // ids hashed before leaving the browser
    redact: ['email', 'name'], // stripped from event data and traits
  },
  onForget: async ({ anonymousId, userId }) => {
    await fetch('/api/privacy/erase', {
      method: 'POST',
      body: JSON.stringify({ anonymousId, userId }),
    });
  },
});

reporter.attach(tour);
reporter.identify(user.id, { plan: user.plan, role: user.role }); // traits drive segmentation
cmp.onChange((granted) => reporter.setConsent(granted)); // your consent manager

// Sign-out: reporter.identify(null). Erasure request: await reporter.forget().
// Teardown (SPA route unmount): reporter.destroy().
```

Delivery semantics:

- At-least-once. A failing destination retries the whole batch for all destinations with exponential backoff (capped at 5 minutes); de-duplicate server-side on `sessionId` + event `timestamp`.
- Flushes on `pagehide` / tab hidden via `navigator.sendBeacon` as a plain-text JSON body. Beacons cannot carry custom `headers`, so your endpoint must accept `text/plain` and authenticate by cookie (or not require auth for ingestion).
- The regular `fetch` uses default credentials, so cookies are sent only to a same-origin endpoint.
- `reporter.getPendingCount()` and `reporter.flush(true)` are available for health checks and tests.

The payload your endpoint receives is `AnalyticsPayload`: `{ tourId, sessionId, timestamp, events[], anonymousId?, userId?, traits?, metadata? }`.

### Aggregating on your server

`@walkloom/analytics/insights` has no DOM dependency, so the same code runs in your ingestion service. Summaries are compact and mergeable (per tour, per UTC day, per segment), so you can store one per day or per shard and combine them later.

```ts
import {
  InsightsAggregator,
  mergeSummaries,
  tourOverview,
  stepMetrics,
} from '@walkloom/analytics/insights';
import type { AnalyticsPayload } from '@walkloom/analytics';

const aggregator = new InsightsAggregator({
  segmentBy: (p) => (p.traits?.plan as string) ?? 'unknown',
  retentionDays: 90,
  maxRuns: 50_000, // memory bound
});

app.post('/api/tour-events', express.text({ type: '*/*' }), (req, res) => {
  aggregator.add(JSON.parse(req.body) as AnalyticsPayload);
  res.sendStatus(204);
});

const summary = mergeSummaries(aggregator.summary(), ...storedSummaries);
const overview = tourOverview(summary, 'onboarding', { days: 30 }); // completionRate, skipRate, users, p90StepTime
const steps = stepMetrics(summary, 'onboarding', { days: 30, segment: 'pro' }); // drop-off per step
```

### Dashboard

```ts
import { renderDashboard, createLiveDashboard } from '@walkloom/analytics/dashboard';

const summary = await (await fetch('/api/tour-insights')).json();
const view = renderDashboard(document.getElementById('tour-analytics')!, summary, {
  days: 30,
  nonce: cspNonce,
});
// view.update(nextSummary); view.destroy();

// Development: watch events live from the reporter
const live = createLiveDashboard(document.getElementById('live')!);
const devReporter = new AnalyticsReporter({ exporters: [live.exporter] });
```

The dashboard includes overview, trend, funnel, segments, top paths, anonymized journey replay and CSV/JSON export.

### Funnels

```ts
import { FunnelTracker } from '@walkloom/analytics';

const funnel = new FunnelTracker();
funnel.attach(tour);
funnel.getDropOffStep(); // { stepId, stepIndex, dropOffRate } | null
```

`FunnelTracker` and `AnalyticsCollector` measure the current session in memory. For cross-user funnels use `stepMetrics` over aggregated summaries.

### A/B testing tours

```ts
import { ABTestEngine, launchDarklyAssigner } from '@walkloom/analytics';

const ab = new ABTestEngine({ assign: launchDarklyAssigner(ldClient) }); // or statsigAssigner / growthbookAssigner
ab.createTest({
  id: 'onboarding-length',
  variants: [
    { id: 'control', tourConfig: {} },
    { id: 'short', tourConfig: { steps: shortSteps } },
  ],
  rollout: 0.5, // 50% enrolled; the rest get control and are not counted
});

const variant = ab.getVariant('onboarding-length', user.id); // sticky; stable hash bucketing
const tour = new WalkLoomEngine({ ...baseConfig, ...variant.tourConfig });
reporter.report({
  type: 'ab_exposure',
  tourId: 'onboarding',
  data: { test: 'onboarding-length', variant: variant.id },
});
```

`getResults(testId)` returns per-variant rates, a two-sided p-value (`twoProportionPValue`) and a `winner` only when significant at `alpha`. Local counts describe only this browser. For a fleet-wide verdict, forward every exposure and conversion with `new ABTestEngine({ onExposure, onConversion })`, aggregate them on your server, and run the same statistics there with `computeABResults(test, counts)`. Or delegate assignment and analysis to your experimentation platform through an assigner.

### Activation lift

Completion rate is not the outcome. Measure whether the tour moved the product goal:

```ts
import { ActivationTracker, computeActivationLift } from '@walkloom/analytics';

const activation = new ActivationTracker({
  goal: 'project_created',
  window: '7d',
  onRecord: (record) =>
    reporter.report({ type: 'activation', tourId: record.tourId, data: { ...record } }),
});
activation.attach(tour); // records exposed / completed cohorts
if (inHoldout) activation.recordControl('onboarding'); // users deliberately not shown the tour

// where the product event really happens:
activation.recordGoal();

// on the server, over all users' records:
const lift = computeActivationLift(records, { alpha: 0.05 });
// lift.absoluteLift, lift.relativeLift, lift.pValue, lift.significant, lift.summary
```

### Privacy helpers

`getAnonymousId`, `resetAnonymousId`, `browserOptedOut`, `pseudonymize`, `exportLocalData` and `deleteLocalData` cover the browser side of access and erasure requests. Pair with `@walkloom/core/privacy` for tour progress keys.

## Documentation

- Analytics guide: https://walkloom-sdk.vercel.app/docs/analytics
- Security and privacy: https://walkloom-sdk.vercel.app/docs/security
- Best practices: https://walkloom-sdk.vercel.app/docs/best-practices
- API reference: https://walkloom-sdk.vercel.app/docs/api-reference
- Architecture: https://walkloom-sdk.vercel.app/docs/architecture

## Source and license

- Repository: https://github.com/amitkr79/walkloom (`packages/analytics`)
- License: MIT
