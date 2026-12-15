import type { RouterAdapter } from '@walkloom/core/multipage';

/** The parts of Angular's `Router` the adapter reads. */
export interface AngularRouterLike {
  readonly url: string;
  navigateByUrl(url: string): Promise<boolean>;
  readonly events: { subscribe(next: (event: unknown) => void): { unsubscribe(): void } };
}

/** `EventType.NavigationEnd` in `@angular/router` (stable since Angular 14). */
const NAVIGATION_END = 1;

/** Router adapter for the Angular Router: `angularRouter(inject(Router))`. */
export function angularRouter(router: AngularRouterLike): RouterAdapter {
  return {
    currentPath: () => router.url,
    navigate: (url) => void router.navigateByUrl(url),
    subscribe(onChange) {
      const subscription = router.events.subscribe((event) => {
        if ((event as { type?: unknown } | null)?.type === NAVIGATION_END) onChange();
      });
      return () => subscription.unsubscribe();
    },
  };
}
