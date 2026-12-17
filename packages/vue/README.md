<p align="center"><img src="https://raw.githubusercontent.com/amitkr79/walkloom/main/.github/assets/walkloom-wordmark.png" alt="WalkLoom" height="56"></p>

# @walkloom/vue

Vue 3 bindings for WalkLoom: a plugin, a `v-tour-target` directive, `<WalkLoomTour>` / `<TourStep>` components, composables, a Vue Router adapter, and Nuxt / Pinia helpers. Engines are created in `onMounted`, so server rendering never touches the DOM.

## Install

```bash
npm install @walkloom/vue
```

Peer dependency: `vue` `^3.3.0`.
`@walkloom/core` and `@walkloom/ui` are installed as dependencies. If you import their subpaths directly (for example `@walkloom/core/multipage` or `@walkloom/core/privacy`), add `@walkloom/core` to your own `package.json` so strict package managers (pnpm) resolve it.

## Quick start

```ts
// main.ts
import { createApp } from 'vue';
import { WalkLoomPlugin } from '@walkloom/vue';
import App from './App.vue';

createApp(App).use(WalkLoomPlugin).mount('#app');
```

```vue
<!-- App.vue -->
<script setup lang="ts">
import { WalkLoomTour, TourStep, useTour } from '@walkloom/vue';

const { isReady, start } = useTour('onboarding');
</script>

<template>
  <button v-tour-target="'new-project'">New project</button>
  <button :disabled="!isReady" @click="start()">Take the tour</button>

  <WalkLoomTour id="onboarding">
    <TourStep target="new-project" title="Create a project" content="Everything starts here." />
  </WalkLoomTour>
</template>
```

`v-tour-target="'name'"` is equivalent to `data-tour="name"` and is also rendered during SSR, so targets exist before hydration.

## Entry points

| Import          | Purpose                                            |
| --------------- | -------------------------------------------------- |
| `@walkloom/vue` | Everything below. ESM + CJS, `sideEffects: false`. |

## API

| Export                                | Kind           | Notes                                                                                                                                                                                                                                |
| ------------------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `WalkLoomPlugin`                      | plugin         | `app.use(WalkLoomPlugin, { ui })`. Provides the tour registry and registers `v-tour-target`. `ui` is the default `WalkLoomUIConfig`, or `false` for headless.                                                                        |
| `WalkLoomTour`                        | component      | Props: `id`, `steps`, `options` (any `WalkLoomConfig` except `id` / `steps`), `ui`, `autoStart`, `trigger` (`'manual' \| 'first-visit' \| 'page-load'`), `autoStartDelay`, `container`. Read once on mount; change `key` to rebuild. |
| `TourStep`                            | component      | Slot child of `WalkLoomTour`: `target`, `title`, `content`, `placement`, `type`, `canGoBack`, `canSkip`, `data`.                                                                                                                     |
| `useCreateTour(id, config, options?)` | composable     | Creates a tour bound to the component scope; returns `ShallowRef<WalkLoomEngine \| null>`. Options: `ui`, `autoStart`, `trigger`, `autoStartDelay`, `container`. `'first-visit'` skips a tour already completed or dismissed.        |
| `useTour(id)`                         | composable     | Controls (`start`, `next`, `prev`, `goTo`, `skip`, `complete`, `pause`, `resume`) and computed state (`isReady`, `isActive`, `currentStep`, `progress`, `state`, ...).                                                               |
| `useStep(id)`                         | composable     | Current step refs: `step`, `index`, `isFirst`, `isLast`, `hasNext`, `hasPrev`, `title`, `content`.                                                                                                                                   |
| `useTourPiniaStore(id)`               | composable     | The same state and actions as a Pinia-shaped store (`$id`, `$subscribe`). Works without Pinia installed.                                                                                                                             |
| `createWalkLoomNuxtPlugin(options?)`  | Nuxt           | Returns a Nuxt plugin that installs `WalkLoomPlugin`.                                                                                                                                                                                |
| `vueRouter(router, { prefetch? })`    | router adapter | `RouterAdapter` for `MultiPageCoordinator` (`@walkloom/core/multipage`). Works with Vue Router 4 and Nuxt's `useRouter()`.                                                                                                           |
| `vTourTarget`, `WalkLoomKey`          | advanced       | The directive and injection key, for manual registration.                                                                                                                                                                            |

`useTour`, `useStep`, `useCreateTour` and `useTourPiniaStore` throw if the plugin is not installed in the current app.

## Production setup

### Plugin defaults: brand, CSP, mobile

```ts
// main.ts
import { createApp } from 'vue';
import { WalkLoomPlugin } from '@walkloom/vue';
import App from './App.vue';

const nonce = document.querySelector<HTMLMetaElement>('meta[name="csp-nonce"]')?.content;

createApp(App)
  .use(WalkLoomPlugin, {
    ui: {
      nonce, // CSP nonce for injected <style> elements
      mobileSheet: true,
      classPrefix: 'acme',
      theme: {
        // Written verbatim into --wl-* custom properties: design-system variables work directly.
        colors: { primary: 'var(--ds-color-brand)', primaryHover: 'var(--ds-color-brand-hover)' },
        typography: { fontFamily: 'var(--ds-font-sans)' },
      },
    },
  })
  .mount('#app');
```

Use `pack: 'corporate'` (or any of the 12 built-in packs) instead of `theme` for a complete look; see `@walkloom/ui`.

### Nuxt 3

```ts
// plugins/walkloom.ts
import { createWalkLoomNuxtPlugin } from '@walkloom/vue';

export default createWalkLoomNuxtPlugin({ ui: { mobileSheet: true } });
```

Installing the plugin on both server and client is safe: it only provides a registry and the directive, and tours are created in `onMounted`. If you register it as `plugins/walkloom.client.ts` instead, wrap every component that calls `useTour` / `useCreateTour` in `<ClientOnly>`, because those composables throw when the plugin is missing during server rendering.

### User-scoped tour with first-visit behavior and telemetry

```vue
<script setup lang="ts">
import { watch } from 'vue';
import { useCreateTour } from '@walkloom/vue';
import { track } from './analytics'; // your analytics client

const props = defineProps<{ userId: string }>();

const engine = useCreateTour('onboarding', {
  steps: [
    { target: 'new-project', title: 'Create a project' },
    { target: 'invite', title: 'Invite your team', canSkip: true },
  ],
  persistence: { enabled: true, key: `walkloom:${props.userId}`, expiresAfter: '90d' },
  behavior: { targetTimeout: 5000 },
  onComplete: (state) => track('tour_completed', { tourId: state.id }),
});

// Start once per user: skip if a previous session finished or dismissed it.
watch(engine, async (e) => {
  if (!e) return;
  e.on('step:show', ({ stepId, stepIndex }) => track('tour_step_viewed', { stepId, stepIndex }));
  const saved = await e.getSavedProgress();
  if (!saved?.completed && !saved?.dismissed) void e.start();
});
</script>
```

On logout or an erasure request, `deleteUserData()` from `@walkloom/core/privacy` clears everything WalkLoom stored in the browser, custom `persistence.key` values included.

### Route-aware tours

```vue
<!-- layouts/default.vue (or your root layout component) -->
<script setup lang="ts">
import { onMounted, onBeforeUnmount } from 'vue';
import { useRouter } from 'vue-router';
import { MultiPageCoordinator } from '@walkloom/core/multipage';
import { vueRouter } from '@walkloom/vue';

// In Nuxt: vueRouter(useRouter(), { prefetch: preloadRouteComponents })
const adapter = vueRouter(useRouter());
let mp: MultiPageCoordinator | null = null;

onMounted(() => {
  mp = new MultiPageCoordinator({
    tourId: 'setup',
    router: adapter,
    pages: [
      { url: '/dashboard', stepIds: ['welcome'] },
      { url: '/projects', stepIds: ['new-project'] },
    ],
    steps: [
      { id: 'welcome', target: 'welcome-header', title: 'Welcome' },
      { id: 'new-project', target: 'new-project', title: 'Create a project' },
    ],
    navigateOnPageComplete: true,
  });
  mp.onPageLoad(); // resumes an in-progress tour after reloads
});
onBeforeUnmount(() => mp?.destroy());
</script>
```

Feed `mp.getCurrentPageSteps()` to the tour for the current page, call `mp.markStepCompleted(stepId)` from the engine's `step:complete` event, and `mp.start()` from the action that begins the tour. See [SPA navigation](https://walkloom-sdk.vercel.app/docs/spa-navigation).

### Testing

With `@vue/test-utils`, install the plugin through the mounting options and disable scrolling:

```ts
import { mount, flushPromises } from '@vue/test-utils';
import { WalkLoomPlugin } from '@walkloom/vue';
import Onboarding from './Onboarding.vue';

const wrapper = mount(Onboarding, {
  attachTo: document.body, // targets must be in the document
  global: { plugins: [[WalkLoomPlugin, { ui: false }]] }, // headless: assert on state only
});
await flushPromises();
```

Pass `behavior: { scrollBehavior: 'none', targetTimeout: 200 }` in the tour config for fast, deterministic runs, and clear `localStorage` between tests when persistence is on.

## Documentation

- Vue guide: https://walkloom-sdk.vercel.app/docs/vue
- SPA and multi-page tours: https://walkloom-sdk.vercel.app/docs/spa-navigation
- SSR: https://walkloom-sdk.vercel.app/docs/ssr
- Configuration: https://walkloom-sdk.vercel.app/docs/configuration
- Theming and packs: https://walkloom-sdk.vercel.app/docs/theming
- Security (CSP, SRI, GDPR): https://walkloom-sdk.vercel.app/docs/security

## License and source

MIT. Source: https://github.com/amitkr79/walkloom (`packages/vue`).
