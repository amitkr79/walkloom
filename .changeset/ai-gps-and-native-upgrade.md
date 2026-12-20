---
'@walkloom/core': minor
'@walkloom/native': minor
'@walkloom/ai': minor
'@walkloom/ui': minor
'@walkloom/cli': minor
'@walkloom/analytics': patch
---

Release AI Website GPS (Phases 1–3) and production-hardened React Native support:

- **@walkloom/core**: Add `behavior.concurrency: 'replace' | 'drop'` modes on the global tour lock, release the lock after `overlay.hide()`, and guard `document` access in `OverlayManager` and `KeyboardManager` for Hermes/React Native and SSR runtimes.
- **@walkloom/native**: Add `floating`/`compact`/`sheet` tooltip variants, `TourWelcomeModal`, `TourErrorBoundary`, Android API 35 host-origin calibration, `measureLayout` + `waitForRectSettle()` scroll upgrades, global exclusive `useTourPreparation` lock with `focused` tab-switch guard, screen-scoped `ViewRegistry` / `<TourScreen>` + React Navigation & Expo Router adapters, RTL mirroring, zero-dep spotlight morphing, voice narration controller with Google Cloud TTS fetcher + LRU/L2 caching, and optional subpath adapters (`/expo-av`, `/react-native-sound`, `/async-storage`).
- **@walkloom/ai**: Add `@walkloom/ai/webmcp` W3C `document.modelContext` bridge, RBAC permission-aware intents with fallback redirection, shareable deep-link goal recipes (`wl_goal`), 2–3 turn deterministic `ClarificationThread`, browser/RN `Voice-In` adapter, consequential action safety badges, and `attachFormErrorRescue()` watcher.
- **@walkloom/ui**: Wire clarifying micro-thread chips, Voice-In mic button, consequential safety badge, RBAC `permission-denied` card, and dismissible form error rescue toast into `@walkloom/ui/assistant`.
- **@walkloom/cli**: Add `walkloom heal`, `walkloom eval`, and `walkloom ingest` (XML sitemaps & Markdown SOPs/FAQs).
