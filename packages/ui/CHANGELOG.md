# @walkloom/ui

## 0.5.0

### Minor Changes

- 7fb8378: Release AI Website GPS (Phases 1–3) and production-hardened React Native support:

  - **@walkloom/core**: Add `behavior.concurrency: 'replace' | 'drop'` modes on the global tour lock, release the lock after `overlay.hide()`, and guard `document` access in `OverlayManager` and `KeyboardManager` for Hermes/React Native and SSR runtimes.
  - **@walkloom/native**: Add `floating`/`compact`/`sheet` tooltip variants, `TourWelcomeModal`, `TourErrorBoundary`, Android API 35 host-origin calibration, `measureLayout` + `waitForRectSettle()` scroll upgrades, global exclusive `useTourPreparation` lock with `focused` tab-switch guard, screen-scoped `ViewRegistry` / `<TourScreen>` + React Navigation & Expo Router adapters, RTL mirroring, zero-dep spotlight morphing, voice narration controller with Google Cloud TTS fetcher + LRU/L2 caching, and optional subpath adapters (`/expo-av`, `/react-native-sound`, `/async-storage`).
  - **@walkloom/ai**: Add `@walkloom/ai/webmcp` W3C `document.modelContext` bridge, RBAC permission-aware intents with fallback redirection, shareable deep-link goal recipes (`wl_goal`), 2–3 turn deterministic `ClarificationThread`, browser/RN `Voice-In` adapter, consequential action safety badges, and `attachFormErrorRescue()` watcher.
  - **@walkloom/ui**: Wire clarifying micro-thread chips, Voice-In mic button, consequential safety badge, RBAC `permission-denied` card, and dismissible form error rescue toast into `@walkloom/ui/assistant`.
  - **@walkloom/cli**: Add `walkloom heal`, `walkloom eval`, and `walkloom ingest` (XML sitemaps & Markdown SOPs/FAQs).

### Patch Changes

- Updated dependencies [7fb8378]
  - @walkloom/core@0.5.0
  - @walkloom/ai@0.5.0
  - @walkloom/analytics@0.5.0

## 0.4.3

### Patch Changes

- c70699e: Improve mobile responsiveness and viewport edge-case handling:

  - Use `dvh` sizing with `vh` fallback on tooltips and bottom sheets for mobile browser chrome.
  - Clamp floating tooltip `min-width` to viewport width and add horizontal safe-area insets on notched landscape devices.
  - Track `window.visualViewport` so open bottom sheets lift cleanly above the on-screen keyboard.
  - Live-switch between floating tooltip and bottom sheet on `resize` / `orientationchange` when `mobileSheet` is enabled, and re-check overlap via `ResizeObserver` when media grows the sheet.
  - Auto-fallback `left`/`right` placements to `bottom` on viewports `<= 640px`.

## 0.4.2

### Patch Changes

- 0437909: Add configurable checklist FAB and chip launcher variants (`auto`, `ring`, `pill`, `chip`, `progress-pill`, `icon-badge`, `dock`, `split`, `minimal-dot`) with built-in icons, shape overrides, progress overlays, corner badges, pulse indicator, mobile collapse, and runtime `setLauncher()` switching; automatically promote multi-word `launcherText` under `auto`/`ring` to a clean pill and hide circular SVG rings on pill theme triggers to eliminate text-ring overlap.

## 0.4.1

### Patch Changes

- 9555ba7: Refactor all 15 built-in checklist themes to style the opened checklist modal/panel layout directly (persistent step numbering in `numbered`, modal header ring in `progress-ring`, condensed modal header pill + single-line rows in `compact`), add header ring/pill hooks in `ChecklistWidget`, omit empty tooltip footers when only `close` is shown, and add `@walkloom/ui/form-guide` (`createFormGuide`) for non-blocking, focus-preserving form field guidance on input/focus.

## 0.4.0

### Minor Changes

- Add extended ChecklistWidget capabilities (`href`, `tour` launcher, `banner`, `badge`, `{{remaining}}`/`{{percent}}`/`{{completed}}`/`{{total}}` template tokens, `--wl-checklist-progress`, completion copy) and 15 built-in checklist themes under `@walkloom/ui/checklist-themes`; add interactive Feature Hints (`@walkloom/ui/hints` and `HotspotManager` click/dismiss/CTA UX), `onPopoverRender`, `popoverClass`, `showButtons`, async `step:transition-pending`/`settled` loading states, and `@walkloom/core/headless`.

### Patch Changes

- Updated dependencies
  - @walkloom/core@0.4.0
  - @walkloom/ai@0.4.0
  - @walkloom/analytics@0.4.0

## 0.3.1

### Patch Changes

- Fix tooltip arrow cross-axis edge positioning, `PositionConfig` `{ x, y }` offsets and `autoPlacement`, `HotspotManager` rendering for `hotspot` steps, and `step.data` option forwarding for `slideout`, `banner`, and `beacon` steps; fix progress indicator CSS and CI size budgets.
- Updated dependencies
  - @walkloom/core@0.3.1
  - @walkloom/ai@0.3.1
  - @walkloom/analytics@0.3.1

## 0.3.0

### Patch Changes

- Updated dependencies [1b44d7c]
  - @walkloom/ai@0.3.0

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

- 946e9b4: Close the enterprise gaps.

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

### Patch Changes

- Updated dependencies [946e9b4]
- Updated dependencies [946e9b4]
  - @walkloom/core@0.2.0
  - @walkloom/analytics@0.2.0
  - @walkloom/ai@0.2.0

## 0.1.1

### Patch Changes

- 691bfae: Include `@walkloom/ai` and `@walkloom/analytics` automatically alongside `@walkloom/core` and `@walkloom/ui` when installing `@walkloom/ui` or any framework package (`react`, `vue`, `svelte`, `angular`, `native`), and document `-D` dev-dependency install in `@walkloom/devtools` and `@walkloom/cli`.

## 0.1.0

### Minor Changes

- 45d41c8: Initial public release (v0.1.0) of the WalkLoom SDK packages: core engine, UI renderer & 12 WCAG AA packs, React/Vue/Svelte/Angular/Native bindings, AI navigator & rescue, analytics dashboard, DevTools & visual builder, and CLI.

### Patch Changes

- Updated dependencies [45d41c8]
  - @walkloom/core@0.1.0
