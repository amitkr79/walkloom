<p align="center"><img src="https://raw.githubusercontent.com/amitkr79/walkloom/main/.github/assets/walkloom-wordmark.png" alt="WalkLoom" height="56"></p>

# @walkloom/core

Framework-agnostic product tour engine: step state machine, async DOM / Shadow DOM targeting, triggers, multi-page flows, CMS delivery, persistence and privacy helpers. Renders nothing by itself; pair it with `@walkloom/ui` (or a framework binding) or drive it headless.

## Install

```bash
npm install @walkloom/core
# default tooltip/popover renderer (optional, recommended)
npm install @walkloom/ui
```

One runtime dependency (`@floating-ui/dom`). ESM and CJS builds, full type definitions, `sideEffects: false`.

## Quick start

```ts
import { WalkLoomEngine } from '@walkloom/core';
import { WalkLoomUI } from '@walkloom/ui';

const tour = new WalkLoomEngine({
  id: 'onboarding',
  steps: [
    // 'new-project' tries [data-tour="new-project"] first, then selector, role, text, testId
    { target: 'new-project', title: 'Start here', content: 'Every project begins here.' },
    {
      target: '#activity',
      title: 'Activity',
      content: 'Team activity shows up here.',
      placement: 'left',
    },
    { type: 'modal', title: 'Done', content: 'You are ready to go.' },
  ],
});

await new WalkLoomUI(tour).init();
await tour.start();
```

No UI package and only need a spotlight + popover? Use the dependency-free `@walkloom/core/lite` entry instead (see below).

## Entry points

Optional subsystems ship as subpath entries so the main bundle carries only the engine. Import a subpath only when you use it.

| Import                       | What it is for                                                                                                                                                                                                                        | When to import                                                                              |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `@walkloom/core`             | `WalkLoomEngine` (alias `WalkLoom`), `EventEmitter`, targeting (`resolveTarget`, `waitForTarget`, `setDeepTargeting`, `virtualElement`), `PersistenceManager`, `OverlayManager`, `KeyboardManager`, a11y announcers, all config types | Always                                                                                      |
| `@walkloom/core/triggers`    | `TourManager` (one tour at a time, priority queue, cross-tab sync, deep links), `TriggerEngine`, route matching, intent signals, `browserRouter`                                                                                      | Tours that start themselves (route, element, intent, schedule) or several tours on one page |
| `@walkloom/core/multipage`   | `MultiPageCoordinator` for tours spanning routes / full page loads                                                                                                                                                                    | Flows that cross pages                                                                      |
| `@walkloom/core/content`     | `createContent`, CMS sources (`httpSource`, `contentfulSource`, `sanitySource`, `strapiSource`), audience rules, schedules, feature-flag adapters, `syncWithManager`                                                                  | Tours authored outside the codebase and shipped without a deploy                            |
| `@walkloom/core/privacy`     | `exportUserData`, `deleteUserData`, `registerStorageKey`                                                                                                                                                                              | GDPR / CCPA access and erasure requests                                                     |
| `@walkloom/core/i18n`        | `I18nManager` (fallback locale, interpolation, plurals, `Intl` formatting, RTL detection)                                                                                                                                             | Localized UI strings                                                                        |
| `@walkloom/core/ssr`         | `SSRSafeEngine`, `DeferredEngine`, `isServer`/`safeWindow` guards, `NonceManager`, `setGlobalNonce`, `waitForHydration`                                                                                                               | Next.js / Nuxt / SvelteKit / Astro, strict CSP                                              |
| `@walkloom/core/a11y`        | `A11yAuditor` (contrast, focusability, ARIA, keyboard, reduced motion)                                                                                                                                                                | Dev-time and CI accessibility audits of tours                                               |
| `@walkloom/core/lazy`        | `lazy`, `lazyPlugin`, `lazyAITargetResolver`                                                                                                                                                                                          | Keep analytics / AI out of the initial bundle without losing early events                   |
| `@walkloom/core/lite`        | `createLiteTour`, `highlightLite` (self-contained spotlight + popover, inline CSS, nonce support)                                                                                                                                     | Marketing pages, embeds, size-critical bundles                                              |
| `@walkloom/core/schema.json` | JSON Schema for tour files                                                                                                                                                                                                            | Editor validation, CI validation of tour JSON                                               |

## Production setup

A realistic integration: per-user persistence in your backend, route- and flag-gated triggers, observability, and a lazily loaded analytics reporter.

### Persistence keyed per user

Progress is stored under `` `${persistence.key}:${tourId}` `` (default key `walkloom`). Include the user id in `key` so shared machines never leak progress between accounts, and use `storage: 'custom'` to keep it in your backend so it follows the user across devices.

```ts
import { WalkLoomEngine, type WalkLoomConfig } from '@walkloom/core';

export function createTour(config: WalkLoomConfig, userId: string) {
  return new WalkLoomEngine({
    ...config,
    persistence: {
      enabled: true,
      key: `walkloom:${userId}`,
      resumeOnReturn: true, // resume at the saved step on the next start()
      expiresAfter: '30d', // s | m | h | d
      storage: 'custom',
      customStorage: {
        get: async (key) => {
          const res = await fetch(`/api/tour-state/${encodeURIComponent(key)}`, {
            credentials: 'include',
          });
          return res.ok ? res.text() : null;
        },
        set: async (key, value) => {
          await fetch(`/api/tour-state/${encodeURIComponent(key)}`, {
            method: 'PUT',
            body: value,
            credentials: 'include',
          });
        },
        remove: async (key) => {
          await fetch(`/api/tour-state/${encodeURIComponent(key)}`, {
            method: 'DELETE',
            credentials: 'include',
          });
        },
      },
    },
  });
}

// Don't re-show a tour the user already finished on another device:
const tour = createTour(onboardingConfig, user.id);
const saved = await tour.getSavedProgress();
if (!saved?.completed && !saved?.dismissed) await tour.start();
```

Set `version` on the tour config and bump it when steps change: unfinished progress saved by another version is discarded, so nobody resumes on a step index that now means something else. Completed and dismissed records are kept (change the tour `id` to re-show a tour).

Built-in alternatives: `storage: 'localStorage' | 'sessionStorage' | 'cookie'`. On non-DOM platforms set `headless: true`, `platform` (a `PlatformAdapter`) and `customStorage`.

### Error handling and observability

The engine never throws into your app for runtime problems (missing targets, failed hooks). They surface as `tour:error` / `onError` and the `target:*` events.

```ts
const tour = new WalkLoomEngine({
  ...config,
  behavior: {
    targetTimeout: 8000, // how long to wait for an async target
    onTargetMissing: 'skip', // 'skip' | 'stay' | 'previous' | (ctx) => policy
    onWaitingForTarget: (step, signal) => {
      const t = setTimeout(() => showSkeletonHint(step.id), 1500);
      signal.addEventListener('abort', () => clearTimeout(t)); // found, timed out, or navigated away
    },
  },
  onError: (error, context) => logger.error('tour_error', { error, ...context }),
  onBeforeStepChange: async (from, to) => (from.id === 'billing-form' ? await formIsValid() : true),
  onBeforeEnd: (reason) => reason !== 'overlay' || confirm('Leave the tour?'),
});

tour.on('target:not-found', ({ stepId }) => metrics.increment('tour.target_missing', { stepId }));
tour.on('tour:complete', ({ tourId, duration }) =>
  metrics.timing('tour.duration', duration, { tourId }),
);
tour.onAny((event, data) => debugLog(event, data)); // every event, e.g. for a log drain
```

Lifecycle hooks that can veto: `onBeforeStart`, `onBeforeStepChange`, `onBeforeEnd` (return `false`), and per-step `onBeforeShow`. `TourEndReason` tells you why a tour ended (`'done' | 'close' | 'escape' | 'overlay' | 'replaced' | 'api'`).

A tour that could not show a single step (every target missing) ends with status `'errored'` and reports `onError(error, { reason: 'no-step-shown' })` instead of completing, so completion metrics stay honest. Exceptions thrown by your `on()` / `onAny()` listeners are reported through `onError` and `tour:error` too (`{ source: 'listener', event }`).

### Triggers, routing and multiple tours

```ts
import { TourManager } from '@walkloom/core/triggers';

const manager = new TourManager({
  sync: true, // BroadcastChannel: finishing in one tab ends it in the others
  deepLinks: { cleanUrl: true }, // ?tour=billing&step=2 opens a tour at a step (support links)
  // router: { currentPath, navigate, subscribe }  // plug in your SPA router
});

const billing = createTour(
  {
    id: 'billing',
    steps: billingSteps,
    triggers: {
      type: 'auto',
      route: '/settings/billing/*',
      auto: {
        condition: 'custom', // per-user, server-side decision
        custom: async () => (await fetchUserFlags()).showBillingTour,
        delay: 800,
        maxShows: 1,
        cooldown: '7d',
      },
    },
  },
  user.id,
);

const exportHelp = createTour(
  {
    id: 'export-help',
    steps: exportSteps,
    // fire when the user hovers near Export without clicking: help when it is needed
    triggers: {
      type: 'intent',
      intent: { signal: 'hesitation', target: '[data-tour="export"]', duration: 1500 },
    },
  },
  user.id,
);

manager.register(billing, { priority: 10 });
manager.register(exportHelp);
```

Trigger types: `manual`, `auto` (`first-visit` | `page-load` | `idle` | `custom`), `event`, `schedule`, `element` (fires once a target is rendered and visible), `intent` (`exit-intent`, `rage-click`, `hesitation`, `dwell`, `scroll-depth`, `repeat-visit`). The highest `priority` wins when several tours want to start together.

Show counts, cooldowns and visit counts default to `localStorage`, shared by everyone on the browser. Make them per user with `triggers: { ..., state: { scope: user.id } }`, or follow the user across devices with `state: { scope: user.id, storage: { get, set } }` backed by your API (sync or async; the trigger arms once state has loaded).

### Multi-page flows

```ts
import { MultiPageCoordinator } from '@walkloom/core/multipage';

const flow = new MultiPageCoordinator({
  tourId: 'first-invoice',
  pages: [
    { url: '/customers', stepIds: ['add-customer'] },
    { url: /^\/invoices\/new/, stepIds: ['line-items', 'send'] },
  ],
  steps: [
    { id: 'add-customer', target: 'add-customer', title: 'Add a customer' },
    { id: 'line-items', target: 'line-items', title: 'Add line items' },
    { id: 'send', target: 'send-invoice', title: 'Send it' },
  ],
  navigateOnPageComplete: true, // string urls match by prefix (urlMatching: 'startsWith')
  prefetchNextPage: true,
  onTourComplete: () => analytics.track('first_invoice_tour_done'),
});

flow.onPageLoad(); // every page load: restores an active flow (flow.start() begins one)

// The coordinator owns pages and progress; render the current page's steps with an engine.
const pageTour = createTour(
  {
    id: 'first-invoice',
    steps: flow
      .getCurrentPageSteps()
      .map(({ id, target, title, content }) => ({ id, target, title, content })),
  },
  user.id,
);
pageTour.on('step:complete', ({ stepId }) => flow.markStepCompleted(stepId));
```

For per-user, cross-device flows pass `persistence: { storage: myStore, key: `${user.id}:checkout` }`, where `myStore` is a synchronous `MultiPageStorage` (`getItem` / `setItem` / `removeItem`), for example a cache hydrated from your API at login that writes through to it.

### CMS-delivered tours (no deploy)

```ts
import {
  createContent,
  httpSource,
  launchDarklyFlags,
  syncWithManager,
} from '@walkloom/core/content';

const content = createContent({
  source: httpSource({ url: '/api/tours', headers: { Authorization: `Bearer ${token}` } }),
  context: { user: { id: user.id, plan: user.plan, signedUpAt: user.createdAt } },
  flags: launchDarklyFlags(ldClient),
  pollInterval: 5 * 60_000, // revalidate while visible; ETag-aware, cached in localStorage
  onError: (e) => logger.warn('tour_content', e),
});
await content.ready;

const stopSync = syncWithManager(content, manager, (config) => createTour(config, user.id));
```

Each `TourDocument` can carry `schedule`, `audience` (JSON rules incl. stable percentage `rollout`), `flag` (`"key"` or `"!key"`), `priority` and `revision`. Edits are hot-swapped, but never under a user who is mid-tour. Also available: `contentfulSource` (incl. `preview` and EU region), `sanitySource`, `strapiSource`, `statsigFlags`, `flagsmithFlags`, `staticFlags`.

### Privacy (GDPR / CCPA)

WalkLoom sends nothing anywhere by itself. For browser-side access and erasure:

```ts
import { exportUserData, deleteUserData } from '@walkloom/core/privacy';

const dump = exportUserData(); // right of access; pass { prefixes, keys } for custom storage keys
deleteUserData(); // right to erasure
```

Data held by your `customStorage` backend is yours to export or erase server-side.

### i18n, SSR and CSP

```ts
import { I18nManager } from '@walkloom/core/i18n';

const i18n = new I18nManager({
  defaultLocale: 'en',
  fallbackLocale: 'en',
  detectLocale: true,
  translations,
});
const tour = new WalkLoomEngine({
  ...config,
  locale: {
    language: i18n.locale,
    rtl: i18n.dir() === 'rtl',
    strings: {
      next: i18n.t('buttons.next'),
      prev: i18n.t('buttons.prev'),
      skip: i18n.t('buttons.skip'),
    },
  },
});
```

```ts
import { DeferredEngine, setGlobalNonce } from '@walkloom/core/ssr';

setGlobalNonce(cspNonce); // every style WalkLoom injects (core and @walkloom/ui) uses it
const tour = new DeferredEngine(config); // safe to construct on the server; engine loads on first call
tour.on('tour:complete', onDone); // handlers and calls are queued until it loads
```

`@walkloom/ui` and `@walkloom/core/lite` take their own `nonce` option for strict `style-src`.

### Bundle size

```ts
import { lazyPlugin } from '@walkloom/core/lazy';

lazyPlugin(
  tour,
  async () => {
    const { AnalyticsReporter } = await import('@walkloom/analytics');
    const reporter = new AnalyticsReporter({ endpoint: '/api/tour-events' });
    return (engine) => reporter.attach(engine); // receives every event buffered before it loaded
  },
  { when: 'idle' },
);
```

### Accessibility audit in CI

```ts
import { A11yAuditor } from '@walkloom/core/a11y';

const auditor = new A11yAuditor();
const issues = auditor.auditTour(
  config.steps.map(({ target, title, content, type }) => ({
    target: typeof target === 'string' ? target : target?.selector,
    title,
    content,
    type,
  })),
);
if (issues.some((i) => i.severity === 'error')) throw new Error(auditor.generateReport(issues));
```

At runtime the engine manages focus, `aria-live` announcements, keyboard navigation (`behavior.keyboardShortcuts`) and `prefers-reduced-motion` (`animation.respectReducedMotion`).

### Lite tours

```ts
import { createLiteTour } from '@walkloom/core/lite';

createLiteTour({
  steps: [{ target: '#new-project', title: 'Create a project', content: 'Start here.' }],
  nonce: cspNonce,
  onComplete: () => analytics.track('lite_tour_done'),
}).start();
```

## Documentation

- Getting started: https://walkloom-sdk.vercel.app/docs/getting-started
- Core concepts: https://walkloom-sdk.vercel.app/docs/core-concepts
- Configuration: https://walkloom-sdk.vercel.app/docs/configuration
- API reference: https://walkloom-sdk.vercel.app/docs/api-reference
- Async DOM and targeting: https://walkloom-sdk.vercel.app/docs/async-dom
- SPA navigation and multi-page: https://walkloom-sdk.vercel.app/docs/spa-navigation
- Content management (CMS): https://walkloom-sdk.vercel.app/docs/content-management
- Error handling: https://walkloom-sdk.vercel.app/docs/error-handling
- SSR: https://walkloom-sdk.vercel.app/docs/ssr
- i18n: https://walkloom-sdk.vercel.app/docs/i18n
- Accessibility: https://walkloom-sdk.vercel.app/docs/accessibility
- Security: https://walkloom-sdk.vercel.app/docs/security
- Architecture: https://walkloom-sdk.vercel.app/docs/architecture

## Source and license

- Repository: https://github.com/amitkr79/walkloom (`packages/core`)
- Issues: https://github.com/amitkr79/walkloom/issues
- License: MIT
