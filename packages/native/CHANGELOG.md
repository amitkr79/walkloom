# @walkloom/native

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

## 0.4.0

### Patch Changes

- Updated dependencies
  - @walkloom/core@0.4.0
  - @walkloom/ai@0.4.0
  - @walkloom/analytics@0.4.0

## 0.3.1

### Patch Changes

- Updated dependencies
  - @walkloom/core@0.3.1
  - @walkloom/ai@0.3.1
  - @walkloom/analytics@0.3.1

## 0.3.0

### Minor Changes

- 5fb3ae2: Make the React Native layer work in a real app: Modal-hosted overlay, measured
  tooltip, measurement retry, safe-area and keyboard awareness, Android back,
  scroll-into-view, masked spotlight and the premium theme.

  Fixes that change observable behaviour:

  - **The overlay is no longer painted over by navigation chrome.** `TourOverlay`
    renders inside a transparent `Modal` (`statusBarTranslucent`,
    `presentationStyle="overFullScreen"`), so it covers bottom tab bars, stack
    headers and any ancestor with `overflow: hidden`. Render `TourTooltip` as a
    _child_ of `TourOverlay` so it shares that Modal.
  - **The tooltip measures its own height** via `onLayout` instead of assuming 80 px,
    so the flip-and-clamp logic uses the real box and a tall card can no longer run
    off the bottom of the screen. It stays hidden until measured, so there is no
    first-frame flash at the wrong position.
  - **Measurement retries while a view reports 0×0**, which is what a freshly
    navigated or just-mounted view does on its first frame. Previously that parked
    the spotlight in the top-left corner. The overlay also re-measures on layout, so
    rotation and split-screen follow the target.
  - **Safe-area insets and keyboard height are respected**, so the card clears
    notches, Dynamic Island, home indicators and the on-screen keyboard.
  - **Android back dismisses the tour** instead of navigating the screen away and
    leaving an orphaned overlay (`dismissOnBack`, default true).

  - **Steps inside your own Modal or bottom sheet now have a path.** Because two
    React Native modals are separate native windows with no defined z-order,
    `TourOverlay` takes `hostMode: 'modal' | 'inline' | 'auto'`. `modal` (default) is
    what covers tab bars and headers; `inline` drops the Modal and renders into the
    normal view tree, measuring its host's window offset so the cutout still lands on
    the target; `auto` switches on the provider's new `modalOpen` flag.
  - **`createScrollIntoView` handles inverted lists** via `inverted: true`. Offsets run
    opposite to the screen axis on an inverted list (chat transcripts, `GiftedChat`),
    so without it the list scrolled the wrong way.

  New API:

  - `createScrollIntoView(source, options)` builds the `scrollTo` handler, accepting a
    `ScrollView`, `FlatList`/`SectionList` or `Animated.ScrollView`. Pass it per
    screen via the new second argument to `useNativeEngine(config, { scrollTo, measure })`,
    since each screen owns its own scroll view.
  - `Spotlight` with `shape: 'rect' | 'circle'` and a corner `radius`. Inject
    `react-native-svg` through the provider's `svg` prop for a properly masked
    cutout; without it the previous four-rectangle fallback is used, with square
    corners.
  - Provider accepts `insets` (pass `useSafeAreaInsets()`), `svg`, and `theme`.
    Both integrations are injected rather than imported, so the package still has no
    required native dependency and Metro never resolves them for apps that don't
    use them.
  - `defaultNativeTheme` and `darkNativeTheme`, matching the web SDK's ink/zinc
    default. `TourTooltip`'s `renderContent` now receives the resolved theme.
  - `measureTargetWithRetry`, `isUsableRect`, `useTargetRect`, `useKeyboardHeight`,
    `useBackHandler` and `computeTooltipPosition` are exported for custom UI layers.

  Fade and slide transitions honour the system Reduce Motion setting.

  A runnable Expo harness is added at `examples/native-expo` (bottom tabs, stack
  header, a long list, a form and a bottom sheet) so the package can be verified on a
  device. It sits outside the pnpm workspace so CI's frozen-lockfile install stays
  fast.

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
