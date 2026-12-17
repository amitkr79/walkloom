<p align="center"><img src="https://raw.githubusercontent.com/amitkr79/walkloom/main/.github/assets/walkloom-wordmark.png" alt="WalkLoom" height="56"></p>

# @walkloom/angular

Angular bindings for WalkLoom: `provideWalkLoom()`, an injectable `WalkLoomService` with Signals and RxJS observables, and an Angular Router adapter. SSR-aware: on the server, tours are created headless and never started. Works with or without Zone.js.

## Install

```bash
npm install @walkloom/angular
```

Peer dependency: `@angular/core` `^17 || ^18 || ^19 || ^20 || ^21 || ^22`. Also a peer: `rxjs` `^6.5.3 || ^7.4.0` (already in every Angular CLI app), used by `WalkLoomService.state$()`. `state(id)` returns a signal you can read before `createTour()` resolves: it is `undefined` until the tour exists, then updates live.
`@walkloom/core` and `@walkloom/ui` are installed as dependencies. If you import their subpaths directly (for example `@walkloom/core/multipage` or `@walkloom/core/privacy`), add `@walkloom/core` to your own `package.json` so strict package managers (pnpm) resolve it.

## Quick start

```ts
// main.ts
import { bootstrapApplication } from '@angular/platform-browser';
import { provideWalkLoom } from '@walkloom/angular';
import { AppComponent } from './app/app.component';

bootstrapApplication(AppComponent, { providers: [provideWalkLoom()] });
```

```ts
// app.component.ts
import { Component, inject, type AfterViewInit } from '@angular/core';
import { WalkLoomService } from '@walkloom/angular';

@Component({
  selector: 'app-root',
  standalone: true,
  template: `
    <button data-tour="new-project">New project</button>
    <button (click)="startTour()">Take the tour</button>
  `,
})
export class AppComponent implements AfterViewInit {
  private readonly walkloom = inject(WalkLoomService);

  async ngAfterViewInit() {
    await this.walkloom.createTour({
      id: 'onboarding',
      steps: [
        { target: 'new-project', title: 'Create a project', content: 'Everything starts here.' },
      ],
    });
  }

  startTour() {
    void this.walkloom.start('onboarding');
  }
}
```

Mark targets with the plain attribute `data-tour="name"` in templates, or call `setTourTarget(element, name)` for elements you only reach through `ElementRef`.

## Entry points

| Import              | Purpose                                            |
| ------------------- | -------------------------------------------------- |
| `@walkloom/angular` | Everything below. ESM + CJS, `sideEffects: false`. |

## API

| Export                                           | Kind           | Notes                                                                                                                                                                   |
| ------------------------------------------------ | -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `provideWalkLoom({ ui? })`                       | provider       | Registers `WalkLoomService` in an environment injector; all tours are destroyed with the injector. `ui` is the default `WalkLoomUIConfig`, or `false` for headless.     |
| `WalkLoomService`                                | service        | `createTour(config)` (async, returns the engine; replaces an existing tour with the same id), `getTour(id)`, `start(id, fromStep?)`, `destroyTour(id)`, `destroyAll()`. |
| `WalkLoomService.state(id)`                      | Signal         | `Signal<TourState \| undefined>`: readable any time; `undefined` until the tour exists, then live.                                                                      |
| `WalkLoomService.state$(id)`                     | Observable     | Emits the tour's state on every change.                                                                                                                                 |
| `WalkLoomService.subscribe(id, cb)`              | callback       | Emits the current state immediately; returns an unsubscribe function.                                                                                                   |
| `WALKLOOM_OPTIONS`                               | token          | The options passed to `provideWalkLoom`.                                                                                                                                |
| `setTourTarget(el, name)`, `clearTourTarget(el)` | helpers        | Set or remove `data-tour`.                                                                                                                                              |
| `angularRouter(router)`                          | router adapter | `RouterAdapter` for `MultiPageCoordinator` (`@walkloom/core/multipage`).                                                                                                |

The service exposes the engine (`getTour(id)`) for everything else: `next`, `prev`, `skip`, `pause`, `resume`, `on(event, handler)`, `getSavedProgress()`.

## Production setup

### Application config: brand, CSP, SSR

```ts
// app.config.ts
import type { ApplicationConfig } from '@angular/core';
import { provideRouter } from '@angular/router';
import { provideWalkLoom } from '@walkloom/angular';
import { routes } from './app.routes';

export const appConfig: ApplicationConfig = {
  providers: [
    provideRouter(routes),
    provideWalkLoom({
      ui: {
        nonce: document.querySelector<HTMLMetaElement>('meta[name="csp-nonce"]')?.content,
        mobileSheet: true,
        classPrefix: 'acme',
        theme: {
          // Written verbatim into --wl-* custom properties: design-system variables work directly.
          colors: { primary: 'var(--ds-color-brand)', primaryHover: 'var(--ds-color-brand-hover)' },
          typography: { fontFamily: 'var(--ds-font-sans)' },
        },
      },
    }),
  ],
};
```

`document` is not available in a server bundle. With `@angular/ssr`, provide the nonce from a browser-only config (or read Angular's `CSP_NONCE` token in your own factory) and keep the shared config free of DOM access. `WalkLoomService` checks `PLATFORM_ID` itself: `createTour` on the server returns a headless engine that is never started, so components can call it unconditionally.

### User-scoped tour with signals and telemetry

```ts
import {
  Component,
  computed,
  inject,
  input,
  type AfterViewInit,
  type OnDestroy,
} from '@angular/core';
import { WalkLoomService } from '@walkloom/angular';
import { Analytics } from './analytics.service'; // your analytics client

@Component({
  selector: 'app-onboarding',
  standalone: true,
  template: `@if (active()) {
    <span>Step {{ step() }}</span>
  }`,
})
export class OnboardingComponent implements AfterViewInit, OnDestroy {
  readonly userId = input.required<string>();
  private readonly walkloom = inject(WalkLoomService);
  private readonly analytics = inject(Analytics);
  private unsubscribe?: () => void;

  // Readable before createTour() resolves: undefined until the tour exists.
  private readonly tour = this.walkloom.state('onboarding');
  readonly active = computed(() => this.tour()?.status === 'active');
  readonly step = computed(() => (this.tour()?.currentStepIndex ?? 0) + 1);

  async ngAfterViewInit() {
    const engine = await this.walkloom.createTour({
      id: 'onboarding',
      steps: [
        { target: 'new-project', title: 'Create a project' },
        { target: 'invite', title: 'Invite your team', canSkip: true },
      ],
      // One record per user, not per browser.
      persistence: { enabled: true, key: `walkloom:${this.userId()}`, expiresAfter: '90d' },
      behavior: { targetTimeout: 5000 },
      onComplete: (state) => this.analytics.track('tour_completed', { tourId: state.id }),
    });
    this.unsubscribe = this.walkloom.subscribe('onboarding', (s) =>
      this.analytics.track('tour_state', { status: s.status, step: s.currentStepIndex }),
    );

    const saved = await engine.getSavedProgress();
    if (!saved?.completed && !saved?.dismissed) await this.walkloom.start('onboarding');
  }

  ngOnDestroy() {
    this.unsubscribe?.();
    this.walkloom.destroyTour('onboarding');
  }
}
```

On logout or an erasure request, `deleteUserData()` from `@walkloom/core/privacy` clears everything WalkLoom stored in the browser, custom `persistence.key` values included.

### Route-aware tours

```ts
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { MultiPageCoordinator } from '@walkloom/core/multipage';
import { angularRouter } from '@walkloom/angular';

// Inside an injection context (constructor, field initializer or a factory provider):
const mp = new MultiPageCoordinator({
  tourId: 'setup',
  router: angularRouter(inject(Router)),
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
```

Feed `mp.getCurrentPageSteps()` into `createTour` for the current page, call `mp.markStepCompleted(stepId)` from the engine's `step:complete` event, and `mp.destroy()` with the owning component or service. Construct it only in the browser (`isPlatformBrowser(inject(PLATFORM_ID))`). See [SPA navigation](https://walkloom-sdk.vercel.app/docs/spa-navigation).

### Testing

`WalkLoomService` has a public constructor, so unit tests can skip `TestBed`:

```ts
import { WalkLoomService } from '@walkloom/angular';

document.body.innerHTML = '<button data-tour="a">A</button>';
const service = new WalkLoomService({ ui: false }, true); // headless, browser
await service.createTour({
  id: 't',
  steps: [{ target: 'a', title: 'One' }],
  behavior: { scrollBehavior: 'none', targetTimeout: 200 },
});
await service.start('t');
expect(service.state('t')()?.status).toBe('active');
service.destroyAll();
```

In `TestBed`, add `provideWalkLoom({ ui: false })` to `providers`.

## Documentation

- Angular guide: https://walkloom-sdk.vercel.app/docs/angular
- SPA and multi-page tours: https://walkloom-sdk.vercel.app/docs/spa-navigation
- SSR: https://walkloom-sdk.vercel.app/docs/ssr
- Configuration: https://walkloom-sdk.vercel.app/docs/configuration
- Theming and packs: https://walkloom-sdk.vercel.app/docs/theming
- Security (CSP, SRI, GDPR): https://walkloom-sdk.vercel.app/docs/security

## License and source

MIT. Source: https://github.com/amitkr79/walkloom (`packages/angular`).
