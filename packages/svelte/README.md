<p align="center"><img src="https://raw.githubusercontent.com/amitkr79/walkloom/main/.github/assets/walkloom-wordmark.png" alt="WalkLoom" height="56"></p>

# @walkloom/svelte

Svelte bindings for WalkLoom: tours as Svelte stores (Svelte 4 and 5), a `use:tourTarget` action, context helpers, a runes-friendly state object, and a SvelteKit router adapter. Store creation is SSR-safe; the UI initializes in the browser on the first `start()`.

## Install

```bash
npm install @walkloom/svelte
```

Peer dependency: `svelte` `^4.0.0 || ^5.0.0`.
`@walkloom/core` and `@walkloom/ui` are installed as dependencies. If you import their subpaths directly (for example `@walkloom/core/multipage` or `@walkloom/core/privacy`), add `@walkloom/core` to your own `package.json` so strict package managers (pnpm) resolve it.

## Quick start

```svelte
<script lang="ts">
  import { onDestroy } from 'svelte';
  import { createTourStore, tourTarget } from '@walkloom/svelte';

  const tour = createTourStore({
    id: 'onboarding',
    steps: [{ target: 'new-project', title: 'Create a project', content: 'Everything starts here.' }],
  });
  onDestroy(() => tour.destroy());
</script>

<button use:tourTarget={'new-project'}>New project</button>
<button on:click={() => tour.start()} disabled={$tour.status === 'active'}>Take the tour</button>
```

`use:tourTarget={'name'}` sets `data-tour="name"`; a plain `data-tour` attribute works as well. In Svelte 5 use `onclick` instead of `on:click`; the store contract (`$tour`) is the same.

## Entry points

| Import             | Purpose                                            |
| ------------------ | -------------------------------------------------- |
| `@walkloom/svelte` | Everything below. ESM + CJS, `sideEffects: false`. |

## API

| Export                                                           | Kind           | Notes                                                                                                                                                                                                                                                                              |
| ---------------------------------------------------------------- | -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `createTourStore(config, { ui?, trigger?, autoStartDelay? })`    | store          | `trigger: 'first-visit' \| 'page-load'` auto-starts in the browser (first-visit skips completed or dismissed tours). `Readable<TourState>` plus `start`, `next`, `prev`, `goTo`, `skip`, `complete`, `pause`, `resume`, `destroy`, `getEngine`. Call `destroy()` from `onDestroy`. |
| `initTour(config, { ui?, trigger?, autoStartDelay? })`           | context        | Creates a store, puts it in Svelte context and destroys it on unmount. Call in a component `<script>`.                                                                                                                                                                             |
| `getTourContext()`                                               | context        | The store set by `initTour` in an ancestor.                                                                                                                                                                                                                                        |
| `createTourState(config, { ui? })`                               | runes          | `{ state, store }`: `state` is a getter object (`status`, `isActive`, `currentStepIndex`, `progress`, `currentStep`, ...).                                                                                                                                                         |
| `isActive`, `isPaused`, `isCompleted`, `currentStep`, `progress` | derived stores | `isActive(tour)` etc. Notify only when the selected value changes.                                                                                                                                                                                                                 |
| `createDerivedStore(store, select)`                              | derived store  | Custom selector with `Object.is` change detection.                                                                                                                                                                                                                                 |
| `tourTarget`                                                     | action         | `use:tourTarget={'name'}`.                                                                                                                                                                                                                                                         |
| `defineStep(def)`                                                | helper         | Typed identity helper for step definitions.                                                                                                                                                                                                                                        |
| `browser`                                                        | constant       | `true` only in the browser.                                                                                                                                                                                                                                                        |
| `svelteKitRouter({ page, goto, preloadData? })`                  | router adapter | `RouterAdapter` for `MultiPageCoordinator` (`@walkloom/core/multipage`), with `destroy()`.                                                                                                                                                                                         |

`ui` is a `WalkLoomUIConfig` (from `@walkloom/ui`) or `false` for headless.

## Production setup

### SvelteKit root layout

```svelte
<!-- src/routes/+layout.svelte -->
<script lang="ts">
  import { onMount } from 'svelte';
  import { page } from '$app/stores';
  import { goto, preloadData } from '$app/navigation';
  import { initTour, svelteKitRouter } from '@walkloom/svelte';

  export let data: { userId: string; cspNonce?: string };

  const tour = initTour(
    {
      id: 'onboarding',
      steps: [
        { target: 'new-project', title: 'Create a project' },
        { target: 'invite', title: 'Invite your team', canSkip: true },
      ],
      // One record per user, not per browser.
      persistence: { enabled: true, key: `walkloom:${data.userId}`, expiresAfter: '90d' },
      behavior: { targetTimeout: 5000 },
    },
    {
      ui: {
        nonce: data.cspNonce, // CSP nonce for injected <style> elements
        mobileSheet: true,
        theme: { colors: { primary: 'var(--ds-color-brand)' } }, // values land in --wl-* variables
      },
    },
  );

  // SvelteKit stores can only be subscribed to during component init, so create the adapter here.
  const router = svelteKitRouter({ page, goto, preloadData });

  // onMount never runs during SSR: start (or resume) only in the browser.
  onMount(async () => {
    const saved = await tour.getEngine().getSavedProgress();
    if (!saved?.completed && !saved?.dismissed) void tour.start();
    return () => router.destroy();
  });
</script>

<slot />
```

Child components read the same tour with `getTourContext()`. Use the `browser` export to guard any other tour work that might run during SSR (for example in `load` functions).

`router` is a `RouterAdapter`; pass it as `router` to `MultiPageCoordinator` from `@walkloom/core/multipage` for tours that span routes, then feed `getCurrentPageSteps()` into a store per page. See [SPA navigation](https://walkloom-sdk.vercel.app/docs/spa-navigation).

### Telemetry and derived state

```ts
import { isActive, progress } from '@walkloom/svelte';
import { track } from './analytics'; // your analytics client

const active = isActive(tour); // Readable<boolean>
const pct = progress(tour); // Readable<TourProgress>

const engine = tour.getEngine();
engine.on('step:show', ({ stepId, stepIndex }) => track('tour_step_viewed', { stepId, stepIndex }));
engine.on('tour:complete', ({ tourId, duration }) => track('tour_completed', { tourId, duration }));
```

On logout or an erasure request, `deleteUserData()` from `@walkloom/core/privacy` clears everything WalkLoom stored in the browser, custom `persistence.key` values included.

### Testing

Stores are plain objects, so they can be tested without rendering a component:

```ts
import { get } from 'svelte/store';
import { createTourStore } from '@walkloom/svelte';

document.body.innerHTML = '<button data-tour="a">A</button>';
const tour = createTourStore(
  {
    id: 't',
    steps: [{ target: 'a', title: 'One' }],
    behavior: { scrollBehavior: 'none', targetTimeout: 200 },
  },
  { ui: false }, // headless: assert on state only
);
await tour.start();
expect(get(tour).status).toBe('active');
tour.destroy();
```

## Documentation

- Svelte guide: https://walkloom-sdk.vercel.app/docs/svelte
- SPA and multi-page tours: https://walkloom-sdk.vercel.app/docs/spa-navigation
- SSR: https://walkloom-sdk.vercel.app/docs/ssr
- Configuration: https://walkloom-sdk.vercel.app/docs/configuration
- Theming and packs: https://walkloom-sdk.vercel.app/docs/theming
- Security (CSP, SRI, GDPR): https://walkloom-sdk.vercel.app/docs/security

## License and source

MIT. Source: https://github.com/amitkr79/walkloom (`packages/svelte`).
