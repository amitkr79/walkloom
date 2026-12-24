# @walkloom/core

## 0.5.0

### Minor Changes

- 7fb8378: Release AI Website GPS (Phases 1–3) and production-hardened React Native support:

  - **@walkloom/core**: Add `behavior.concurrency: 'replace' | 'drop'` modes on the global tour lock, release the lock after `overlay.hide()`, and guard `document` access in `OverlayManager` and `KeyboardManager` for Hermes/React Native and SSR runtimes.
  - **@walkloom/native**: Add `floating`/`compact`/`sheet` tooltip variants, `TourWelcomeModal`, `TourErrorBoundary`, Android API 35 host-origin calibration, `measureLayout` + `waitForRectSettle()` scroll upgrades, global exclusive `useTourPreparation` lock with `focused` tab-switch guard, screen-scoped `ViewRegistry` / `<TourScreen>` + React Navigation & Expo Router adapters, RTL mirroring, zero-dep spotlight morphing, voice narration controller with Google Cloud TTS fetcher + LRU/L2 caching, and optional subpath adapters (`/expo-av`, `/react-native-sound`, `/async-storage`).
  - **@walkloom/ai**: Add `@walkloom/ai/webmcp` W3C `document.modelContext` bridge, RBAC permission-aware intents with fallback redirection, shareable deep-link goal recipes (`wl_goal`), 2–3 turn deterministic `ClarificationThread`, browser/RN `Voice-In` adapter, consequential action safety badges, and `attachFormErrorRescue()` watcher.
  - **@walkloom/ui**: Wire clarifying micro-thread chips, Voice-In mic button, consequential safety badge, RBAC `permission-denied` card, and dismissible form error rescue toast into `@walkloom/ui/assistant`.
  - **@walkloom/cli**: Add `walkloom heal`, `walkloom eval`, and `walkloom ingest` (XML sitemaps & Markdown SOPs/FAQs).

## 0.4.0

### Minor Changes

- Add extended ChecklistWidget capabilities (`href`, `tour` launcher, `banner`, `badge`, `{{remaining}}`/`{{percent}}`/`{{completed}}`/`{{total}}` template tokens, `--wl-checklist-progress`, completion copy) and 15 built-in checklist themes under `@walkloom/ui/checklist-themes`; add interactive Feature Hints (`@walkloom/ui/hints` and `HotspotManager` click/dismiss/CTA UX), `onPopoverRender`, `popoverClass`, `showButtons`, async `step:transition-pending`/`settled` loading states, and `@walkloom/core/headless`.

## 0.3.1

### Patch Changes

- Fix tooltip arrow cross-axis edge positioning, `PositionConfig` `{ x, y }` offsets and `autoPlacement`, `HotspotManager` rendering for `hotspot` steps, and `step.data` option forwarding for `slideout`, `banner`, and `beacon` steps; fix progress indicator CSS and CI size budgets.

## 0.2.0

### Minor Changes

- 946e9b4: Enterprise hardening.

  **Behavior changes**

  - `@walkloom/analytics`: `AnalyticsReporter` is now opt-in by default (`consent: false`). Nothing is tracked until
    `setConsent(true)`. To keep the old behavior where your legal basis allows it, pass `consent: true`.
  - `@walkloom/core`: a tour that cannot show a single step (every target missing) now ends with status `'errored'` and
    `onError(error, { reason: 'no-step-shown' })` instead of reporting `tour:complete`.
  - `@walkloom/core`: with `version` set, unfinished progress saved by a different tour version is discarded on load
    (completed and dismissed records are kept).
  - `@walkloom/ui`: refreshed default and dark themes: ink primary instead of indigo, zinc neutrals, hairline borders,
    layered shadows, and a pill for the current progress step. Pass `theme` or a pack to keep a brand color.
  - `@walkloom/core`: only one tour shows at a time. A tour started while another is running now waits in a queue
    (`tour:queued` event) and starts when that one ends; `behavior.concurrency: 'parallel'` restores the old behavior.
  - `@walkloom/core`: `start()` on a tour with no steps no longer reports `tour:complete`; `goTo()` with an index outside
    the tour is reported (`step-out-of-range`) instead of clamped; duplicate step ids are reported (`duplicate-step-id`).
  - `@walkloom/core`: zero-size targets count as not visible, so the tour waits for them (or treats them as missing).
  - `@walkloom/ui`: long steps scroll their text inside the tooltip; the title and buttons always stay on screen.
  - `@walkloom/ui/miniplayer`: the dock no longer shows its own Next button, because the step tooltip already has one.
    Pass `showNext: true` for a headless or caption-only UI.

  **Fixes and additions**

  - core: exceptions thrown by event listeners are reported through `onError` / `tour:error`.
  - core: trigger state can be scoped per user (`triggers.state.scope`) or stored in your backend
    (`triggers.state.storage`); `MultiPageCoordinator` accepts a custom synchronous store.
  - core: platform adapters' `resolveTarget` is retried until `targetTimeout`; platform targets are never given web scrolling.
  - core: `PersistenceManager.clearAll()` clears the configured storage area and only keys under the exact prefix.
  - core/ui: `setGlobalNonce` (now also exported from `@walkloom/core`) applies to every style WalkLoom injects.
  - ui: engine `locale.strings` and `locale.rtl` are used as defaults for UI labels and direction.
  - analytics: `credentials` option; unload flushes with `headers` use a keepalive fetch instead of a header-less beacon;
    `ABTestEngine` `onExposure` / `onConversion` hooks and `computeABResults` for server-side aggregation.
  - ui/cursor: the click ripple fades out instead of staying on screen, and the cursor carries a "Demo" tag
    (`demo.cursorLabel`, `false` to hide) so users can tell it from their own pointer.
  - native: `useNativeEngine` is StrictMode-safe; the provider's `measure` is used by `TourOverlay` and `TourTooltip`.
  - react: the published build keeps its `'use client'` directive for the Next.js App Router.
  - cli: `walkloom check --no-strict` is accepted and `--version` reports the package version.
  - All packages: production-grade READMEs with the WalkLoom logo.

## 0.1.0

### Minor Changes

- 45d41c8: Initial public release (v0.1.0) of the WalkLoom SDK packages: core engine, UI renderer & 12 WCAG AA packs, React/Vue/Svelte/Angular/Native bindings, AI navigator & rescue, analytics dashboard, DevTools & visual builder, and CLI.
