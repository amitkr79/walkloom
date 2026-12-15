<p align="center"><img src=".github/assets/walkloom-wordmark.png" alt="WalkLoom" height="56"></p>

# WalkLoom SDK

> Framework-agnostic, AI-assisted product tour SDK for modern web apps.

## Packages

| Package               | Description                                                                                                                         |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `@walkloom/core`      | Core tour engine, async/Shadow DOM targeting, triggers, multipage, CMS content, privacy (`@walkloom/core/lite` 2.53 kB brotli)      |
| `@walkloom/ui`        | Accessible UI renderer, 12 WCAG AA experience packs, SVG shapes, voice narration, mini-player, ghost cursor, and assistant launcher |
| `@walkloom/react`     | React hooks (`useTour`, `useTourProgress`, `useTourEvent`), `<Tour>` / `<Step>` components, and router adapters                     |
| `@walkloom/vue`       | Vue 3 plugin, `v-tour-target` directive, composables, and Nuxt/Pinia helpers                                                        |
| `@walkloom/svelte`    | Svelte 4 stores, Svelte 5 runes (`createTourState`), `use:tourTarget` action, and SvelteKit adapter                                 |
| `@walkloom/angular`   | `provideWalkLoom()`, signal/RxJS `WalkLoomService`, and Angular Router adapter                                                      |
| `@walkloom/ai`        | Semantic targeting, offline MiniLM `VectorIndex`, Guided AI Navigator, adaptive rescue, and XLIFF localization                      |
| `@walkloom/analytics` | Privacy-first reporter, funnels, A/B testing, activation lift, exporters, and embeddable dashboard                                  |
| `@walkloom/devtools`  | Live inspector, visual step builder, codegen, and git-native review/audit workflow                                                  |
| `@walkloom/cli`       | CLI toolchain (`init`, `generate`, `compile`, `validate`, `voice`, `devtools`, `build`, `index`, `review`, `migrate`, `codemod`)    |
| `@walkloom/native`    | Experimental React Native bindings (`PlatformAdapter`, mock-tested; verify on device before production use)                         |

## Quick Start

Installing `@walkloom/ui` or any framework package (`@walkloom/react`, `@walkloom/vue`, `@walkloom/svelte`, `@walkloom/angular`, `@walkloom/native`) automatically includes `@walkloom/core`, `@walkloom/ai`, and `@walkloom/analytics` (all tree-shakable with `sideEffects: false`, zero bloat if unused):

```bash
npm install @walkloom/react        # or @walkloom/vue, @walkloom/svelte, @walkloom/angular, @walkloom/ui
npm install -D @walkloom/devtools @walkloom/cli   # optional dev tooling
```

```ts
import { WalkLoomEngine } from '@walkloom/core';
import { WalkLoomUI } from '@walkloom/ui';

const tour = new WalkLoomEngine({
  id: 'onboarding',
  steps: [
    { target: 'new-project', title: 'Start here', content: 'Create your first project.' },
    { target: 'settings', title: 'Settings', content: 'Configure workspace defaults.' },
  ],
});

const ui = new WalkLoomUI(tour);
await ui.init();
await tour.start();
```

## Development

```bash
pnpm install
pnpm build && pnpm test      # unit tests across all packages
pnpm test:e2e                # Playwright E2E + visual regression suite (apps/playground)
pnpm lint && pnpm typecheck && pnpm size
```

## Contributing & Security

- [CONTRIBUTING.md](CONTRIBUTING.md) — development workflow and pull request guidelines
- [SECURITY.md](SECURITY.md) — vulnerability disclosure policy
- [LICENSE](LICENSE) — MIT
