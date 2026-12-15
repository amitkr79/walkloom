/**
 * Connects the coordinator to an app router. Supply one for SPAs so page
 * transitions use client-side navigation instead of full reloads:
 *
 * ```ts
 * router: { currentPath: () => location.pathname, navigate: (url) => routerNavigate(url) }
 * ```
 */
export interface RouterAdapter {
  /** Current path (+ search/hash if your page patterns use them). */
  currentPath(): string;
  navigate(url: string): void;
  /** Calls `onChange` after each navigation; returns an unsubscribe function. */
  subscribe?(onChange: () => void): () => void;
  /** Warms `url` before the tour navigates to it (used when `prefetchNextPage` is on). */
  prefetch?(url: string): void | Promise<unknown>;
}

type HistoryMethod = typeof history.pushState;

/**
 * Default adapter for the browser. Uses the Navigation API when available
 * (no patching); otherwise wraps history.pushState/replaceState and, on
 * cleanup, restores them only if no other code has wrapped them since.
 */
export function browserRouter(): RouterAdapter {
  return {
    currentPath: () => location.pathname + location.search + location.hash,
    navigate: (url) => {
      location.href = url;
    },
    prefetch(url) {
      const link = document.createElement('link');
      link.rel = 'prefetch';
      link.href = url;
      document.head.appendChild(link);
    },
    subscribe(onChange) {
      const nav = (globalThis as { navigation?: EventTarget }).navigation;
      if (nav && typeof nav.addEventListener === 'function') {
        nav.addEventListener('currententrychange', onChange);
        return () => nav.removeEventListener('currententrychange', onChange);
      }

      window.addEventListener('popstate', onChange);
      const wrap = (original: HistoryMethod): HistoryMethod =>
        function (this: History, ...args: Parameters<HistoryMethod>) {
          original.apply(this, args);
          onChange();
        };
      const originalPush = history.pushState;
      const originalReplace = history.replaceState;
      const push = wrap(originalPush);
      const replace = wrap(originalReplace);
      history.pushState = push;
      history.replaceState = replace;
      return () => {
        window.removeEventListener('popstate', onChange);
        // Don't clobber wrappers installed by other libraries after ours.
        if (history.pushState === push) history.pushState = originalPush;
        if (history.replaceState === replace) history.replaceState = originalReplace;
      };
    },
  };
}
