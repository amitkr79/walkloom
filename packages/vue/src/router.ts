import type { RouterAdapter } from '@walkloom/core/multipage';

/** The parts of a Vue Router 4 instance (also Nuxt's `useRouter()`) the adapter reads. */
export interface VueRouterLike {
  currentRoute: { value: { fullPath: string } };
  push(to: string): unknown;
  afterEach(guard: (to: unknown, from: unknown, failure?: unknown) => void): () => void;
}

export interface VueRouterAdapterOptions {
  /** Warms a route before the tour navigates to it, e.g. Nuxt's `preloadRouteComponents`. */
  prefetch?: (url: string) => unknown;
}

/** Router adapter for Vue Router and Nuxt: `vueRouter(useRouter())`. */
export function vueRouter(
  router: VueRouterLike,
  options: VueRouterAdapterOptions = {},
): RouterAdapter {
  const { prefetch } = options;
  return {
    currentPath: () => router.currentRoute.value.fullPath,
    navigate: (url) => void router.push(url),
    prefetch: prefetch && ((url) => void prefetch(url)),
    // A failed or aborted navigation leaves the route unchanged.
    subscribe: (onChange) => router.afterEach((_to, _from, failure) => failure || onChange()),
  };
}
