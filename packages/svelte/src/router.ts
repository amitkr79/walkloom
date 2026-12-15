import type { RouterAdapter } from '@walkloom/core/multipage';
import type { Readable } from './index';

export interface SvelteKitRouterOptions {
  /** `page` from `$app/stores`. */
  page: Readable<{ url: URL }>;
  /** `goto` from `$app/navigation`. */
  goto: (url: string) => unknown;
  /** `preloadData` from `$app/navigation`, used when `prefetchNextPage` is on. */
  preloadData?: (url: string) => unknown;
}

/**
 * Router adapter for SvelteKit. SvelteKit's stores can only be subscribed to while a component
 * initialises, so create it in a component's `<script>` (usually the root `+layout.svelte`) and
 * call `destroy()` from `onDestroy` if that component can unmount.
 */
export function svelteKitRouter(
  options: SvelteKitRouterOptions,
): RouterAdapter & { destroy(): void } {
  const listeners = new Set<() => void>();
  let path: string | undefined;
  const unsubscribe = options.page.subscribe(({ url }) => {
    const next = url.pathname + url.search + url.hash;
    const changed = path !== undefined && next !== path;
    path = next;
    if (changed) for (const listener of [...listeners]) listener();
  });
  const { goto, preloadData } = options;
  return {
    currentPath: () => path ?? '',
    navigate: (url) => void goto(url),
    prefetch: preloadData && ((url) => void preloadData(url)),
    subscribe(onChange) {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
    destroy() {
      unsubscribe();
      listeners.clear();
    },
  };
}
