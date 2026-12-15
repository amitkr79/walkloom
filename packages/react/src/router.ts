import { useEffect, useMemo, useRef } from 'react';
import type { RouterAdapter } from '@walkloom/core/multipage';

/** The parts of a React Router data router (`createBrowserRouter`, v6.4+ / v7) the adapter reads. */
export interface ReactRouterLike {
  state: { location: { pathname: string; search: string; hash: string } };
  navigate(to: string): unknown;
  subscribe(listener: () => void): () => void;
}

/** Router adapter for a React Router data router. */
export function reactRouter(router: ReactRouterLike): RouterAdapter {
  const currentPath = () => {
    const { pathname, search, hash } = router.state.location;
    return pathname + search + hash;
  };
  return {
    currentPath,
    navigate: (url) => void router.navigate(url),
    subscribe(onChange) {
      // The router notifies on every state change (loaders, fetchers); report path changes only.
      let last = currentPath();
      return router.subscribe(() => {
        const next = currentPath();
        if (next === last) return;
        last = next;
        onChange();
      });
    },
  };
}

/** The parts of the Next.js Pages Router (`next/router`) the adapter reads. */
export interface NextPagesRouterLike {
  asPath: string;
  push(url: string): unknown;
  prefetch(url: string): Promise<void>;
  events: {
    on(event: 'routeChangeComplete' | 'hashChangeComplete', handler: () => void): void;
    off(event: 'routeChangeComplete' | 'hashChangeComplete', handler: () => void): void;
  };
}

/** Router adapter for the Next.js Pages Router: `nextPagesRouter(Router)` with `import Router from 'next/router'`. */
export function nextPagesRouter(router: NextPagesRouterLike): RouterAdapter {
  return {
    currentPath: () => router.asPath,
    navigate: (url) => void router.push(url),
    prefetch: (url) => router.prefetch(url),
    subscribe(onChange) {
      const handler = () => onChange();
      router.events.on('routeChangeComplete', handler);
      router.events.on('hashChangeComplete', handler);
      return () => {
        router.events.off('routeChangeComplete', handler);
        router.events.off('hashChangeComplete', handler);
      };
    },
  };
}

/**
 * A stable router adapter built from hook values, for routers without a subscribe API:
 * the Next.js App Router, React Router's `<BrowserRouter>`, or any other.
 *
 * ```tsx
 * // Next.js App Router
 * const router = useRouter();
 * const query = useSearchParams().toString();
 * const adapter = useRouterAdapter(usePathname() + (query ? `?${query}` : ''), router.push, router.prefetch);
 * ```
 */
export function useRouterAdapter(
  path: string,
  navigate: (url: string) => unknown,
  prefetch?: (url: string) => unknown,
): RouterAdapter {
  const latest = useRef({ path, navigate, prefetch });
  const listeners = useRef(new Set<() => void>());

  useEffect(() => {
    const changed = latest.current.path !== path;
    latest.current = { path, navigate, prefetch };
    if (changed) for (const listener of [...listeners.current]) listener();
  }, [path, navigate, prefetch]);

  return useMemo<RouterAdapter>(
    () => ({
      currentPath: () => latest.current.path,
      navigate: (url) => void latest.current.navigate(url),
      prefetch: (url) => void latest.current.prefetch?.(url),
      subscribe(onChange) {
        const set = listeners.current;
        set.add(onChange);
        return () => set.delete(onChange);
      },
    }),
    [],
  );
}
