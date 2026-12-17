<p align="center"><img src="https://raw.githubusercontent.com/amitkr79/walkloom/main/.github/assets/walkloom-wordmark.png" alt="WalkLoom" height="56"></p>

# @walkloom/react

React bindings for WalkLoom: declarative `<Tour>` / `<Step>`, `useSyncExternalStore`-backed hooks, and router adapters. StrictMode- and SSR-safe: engines are created after mount and destroyed on unmount.

## Install

```bash
npm install @walkloom/react
```

Peer dependencies: `react` and `react-dom` `^18.0.0 || ^19.0.0`.
`@walkloom/core` and `@walkloom/ui` are installed as dependencies. If you import their subpaths directly (for example `@walkloom/core/multipage` or `@walkloom/core/privacy`), add `@walkloom/core` to your own `package.json` so strict package managers (pnpm) resolve it.

## Quick start

```tsx
import { WalkLoomProvider, Tour, Step, useTour } from '@walkloom/react';

function StartTour() {
  const tour = useTour('onboarding');
  return (
    <button disabled={!tour.isReady} onClick={() => void tour.start()}>
      Take the tour
    </button>
  );
}

export function App() {
  return (
    <WalkLoomProvider>
      <button data-tour="new-project">New project</button>
      <StartTour />

      <Tour id="onboarding">
        <Step target="new-project" title="Create a project">
          Everything starts with a project.
        </Step>
      </Tour>
    </WalkLoomProvider>
  );
}
```

A string `target` matches `[data-tour="..."]`; CSS selectors and `TargetConfig` objects are also accepted.

## Entry points

| Import            | Purpose                                                                               |
| ----------------- | ------------------------------------------------------------------------------------- |
| `@walkloom/react` | Everything below. ESM + CJS, `sideEffects: false`, so unused exports are tree-shaken. |

## API

| Export                                               | Kind            | Notes                                                                                                                                                                                                                                                                                                      |
| ---------------------------------------------------- | --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `WalkLoomProvider`                                   | component       | Wrap the app once. `ui` sets default `WalkLoomUIConfig` for every tour, or `false` for headless.                                                                                                                                                                                                           |
| `Tour`                                               | component       | `id`, `steps` or `<Step>` children, `trigger` (`'manual'` \| `'first-visit'` \| `'page-load'`), `autoStartDelay`, `ui`, `portalContainer`, lifecycle callbacks, plus every `WalkLoomConfig` option (`behavior`, `persistence`, `locale`, `context`, `onBeforeStepChange`, ...). Ref exposes `getEngine()`. |
| `Step`                                               | component       | Any `StepConfig` prop. String children become the body; a function child `(ctx: StepRenderContext) => ReactNode` takes over rendering via a portal, so your context providers and design-system components work inside it.                                                                                 |
| `useTour(id)`                                        | hook            | `isReady`, `start`, `next`, `prev`, `goTo`, `skip`, `complete`, `pause`, `resume`, status flags, `currentStep`, `progress`, `state`. Safe to call before the `<Tour>` mounts.                                                                                                                              |
| `useTourProgress(id)`                                | hook            | `{ current, total, percentage, isCompleted }`.                                                                                                                                                                                                                                                             |
| `useTourEvent(id, event, handler)`                   | hook            | Subscribes to a `TourEventMap` event; the latest handler is used without resubscribing.                                                                                                                                                                                                                    |
| `useStep(id)`                                        | hook            | Current step, index, `isFirst` / `isLast`, `hasNext` / `hasPrev`, title, content.                                                                                                                                                                                                                          |
| `useTourEngine(id)`                                  | hook            | The raw `WalkLoomEngine`, or `undefined` until mounted.                                                                                                                                                                                                                                                    |
| `withTour(Component, id)`                            | HOC             | Injects `props.tour: UseTourReturn` for class components.                                                                                                                                                                                                                                                  |
| `Checklist`, `Hotspot`                               | components      | Props are `ChecklistConfig` / `HotspotConfig` from `@walkloom/ui`.                                                                                                                                                                                                                                         |
| `reactRouter`, `nextPagesRouter`, `useRouterAdapter` | router adapters | Return a `RouterAdapter` for `MultiPageCoordinator` (`@walkloom/core/multipage`).                                                                                                                                                                                                                          |

## Production setup

### Next.js App Router

The package ships without a `'use client'` directive, so mount the provider from your own client component:

```tsx
// app/providers.tsx
'use client';
import type { ReactNode } from 'react';
import { WalkLoomProvider } from '@walkloom/react';

export function Providers({ children, nonce }: { children: ReactNode; nonce?: string }) {
  return (
    <WalkLoomProvider
      ui={{
        nonce, // CSP nonce for WalkLoom's injected <style> elements
        mobileSheet: true, // bottom-sheet tooltips on narrow viewports
        classPrefix: 'acme', // adds acme-* classes beside walkloom-*
        theme: {
          // Token values are written verbatim into --wl-* custom properties,
          // so design-system variables work directly.
          colors: { primary: 'var(--ds-color-brand)', primaryHover: 'var(--ds-color-brand-hover)' },
          typography: { fontFamily: 'var(--ds-font-sans)' },
          spacing: { borderRadius: 'var(--ds-radius-md)' },
        },
      }}
    >
      {children}
    </WalkLoomProvider>
  );
}
```

`app/layout.tsx` stays a server component and renders `<Providers nonce={nonce}>`. Any file that declares `<Tour>` or calls the hooks also needs `'use client'`. Pages Router and Vite apps need nothing extra: nothing touches the DOM during render.

### User-scoped persistence, guards and telemetry

```tsx
'use client';
import { Tour, Step, useTourEvent } from '@walkloom/react';

declare function track(event: string, props: Record<string, unknown>): void; // your analytics client
declare function reportError(error: Error, context: Record<string, unknown>): void; // your error reporter

function OnboardingTelemetry() {
  useTourEvent('onboarding', 'step:show', ({ stepId, stepIndex }) =>
    track('tour_step_viewed', { tourId: 'onboarding', stepId, stepIndex }),
  );
  useTourEvent('onboarding', 'tour:skip', ({ atStep, reason }) =>
    track('tour_skipped', { tourId: 'onboarding', atStep, reason }),
  );
  return null;
}

export function Onboarding({ userId }: { userId: string }) {
  return (
    <>
      <OnboardingTelemetry />
      <Tour
        id="onboarding"
        trigger="first-visit"
        // One record per user, not per browser; expires after 90 days.
        persistence={{ enabled: true, key: `walkloom:${userId}`, expiresAfter: '90d' }}
        behavior={{ targetTimeout: 5000 }}
        onComplete={(state) => track('tour_completed', { tourId: state.id })}
        onError={(error, context) => reportError(error, context)}
      >
        <Step target="new-project" title="Create a project" />
        <Step target="invite" title="Invite your team" canSkip />
      </Tour>
    </>
  );
}
```

On logout or an erasure request, `deleteUserData()` from `@walkloom/core/privacy` clears everything WalkLoom stored in the browser, custom `persistence.key` values included.

### Route-aware tours

Steps that live on other routes go through `MultiPageCoordinator`; the adapters below give it your router.

| Router                                               | Adapter                                                               |
| ---------------------------------------------------- | --------------------------------------------------------------------- |
| React Router data router (`createBrowserRouter`)     | `reactRouter(router)`                                                 |
| Next.js Pages Router                                 | `nextPagesRouter(Router)` with `import Router from 'next/router'`     |
| Next.js App Router, `<BrowserRouter>`, anything else | `useRouterAdapter(path, navigate, prefetch?)` (stable across renders) |

```tsx
'use client';
import { useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { MultiPageCoordinator, type MultiPageStepConfig } from '@walkloom/core/multipage';
import { Tour, useRouterAdapter, useTourEvent, type StepConfig } from '@walkloom/react';

const steps: MultiPageStepConfig[] = [
  { id: 'welcome', target: 'welcome-header', title: 'Welcome' },
  { id: 'new-project', target: 'new-project', title: 'Create a project' },
];

export function SetupTour() {
  const pathname = usePathname();
  const router = useRouter();
  const adapter = useRouterAdapter(pathname, router.push, router.prefetch);
  const [mp, setMp] = useState<MultiPageCoordinator | null>(null);

  useEffect(() => {
    const coordinator = new MultiPageCoordinator({
      tourId: 'setup',
      router: adapter,
      pages: [
        { url: '/dashboard', stepIds: ['welcome'] },
        { url: '/projects', stepIds: ['new-project'] },
      ],
      steps,
      navigateOnPageComplete: true,
      prefetchNextPage: true,
    });
    coordinator.onPageLoad(); // resumes an in-progress tour after reloads
    setMp(coordinator);
    return () => coordinator.destroy();
  }, [adapter]);

  useTourEvent('setup', 'step:complete', ({ stepId }) => mp?.markStepCompleted(stepId));

  const pageSteps = mp?.getCurrentPageSteps() ?? [];
  if (pageSteps.length === 0) return null;
  return <Tour key={pathname} id="setup" steps={pageSteps as StepConfig[]} trigger="page-load" />;
}
```

Call `mp.start()` from the action that begins the tour (button, first login). See [SPA navigation](https://walkloom-sdk.vercel.app/docs/spa-navigation) for the full coordinator API.

### Testing

The engine runs in jsdom. Disable scrolling and shorten target timeouts so tests stay fast and deterministic:

```tsx
import { render, screen, waitFor, act } from '@testing-library/react';
import { WalkLoomProvider, Tour, Step, useTour } from '@walkloom/react';

function Start() {
  const tour = useTour('t');
  return (
    <button disabled={!tour.isReady} onClick={() => void tour.start()}>
      start
    </button>
  );
}

it('shows the first step', async () => {
  render(
    <WalkLoomProvider>
      <button data-tour="a">A</button>
      <Start />
      <Tour id="t" behavior={{ scrollBehavior: 'none', targetTimeout: 200 }}>
        <Step target="a" title="One" />
      </Tour>
    </WalkLoomProvider>,
  );
  await waitFor(() => expect(screen.getByText('start')).toBeEnabled());
  await act(() => screen.getByText('start').click());
  await waitFor(() =>
    expect(document.querySelector('.walkloom-tooltip__title')?.textContent).toBe('One'),
  );
});
```

`toBeEnabled` comes from `@testing-library/jest-dom`. Clear `localStorage` between tests when tours use persistence, and use `<WalkLoomProvider ui={false}>` to assert on state alone without rendered UI.

## Documentation

- React guide: https://walkloom-sdk.vercel.app/docs/react
- SPA and multi-page tours: https://walkloom-sdk.vercel.app/docs/spa-navigation
- SSR: https://walkloom-sdk.vercel.app/docs/ssr
- Configuration: https://walkloom-sdk.vercel.app/docs/configuration
- Theming and packs: https://walkloom-sdk.vercel.app/docs/theming
- Security (CSP, SRI, GDPR): https://walkloom-sdk.vercel.app/docs/security
- API reference: https://walkloom-sdk.vercel.app/docs/api-reference

## License and source

MIT. Source: https://github.com/amitkr79/walkloom (`packages/react`).
