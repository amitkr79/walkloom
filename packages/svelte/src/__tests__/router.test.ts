import { describe, it, expect, vi } from 'vitest';
import { svelteKitRouter } from '../router';

function writablePage(href: string) {
  let value = { url: new URL(href) };
  const subs = new Set<(v: { url: URL }) => void>();
  return {
    subscribe(run: (v: { url: URL }) => void) {
      subs.add(run);
      run(value);
      return () => subs.delete(run);
    },
    set(next: string) {
      value = { url: new URL(next) };
      subs.forEach((s) => s(value));
    },
    subs,
  };
}

describe('svelteKitRouter', () => {
  it('tracks the page store, navigates with goto and preloads', () => {
    const page = writablePage('http://x/a?q=1#h');
    const goto = vi.fn();
    const preloadData = vi.fn();
    const adapter = svelteKitRouter({ page, goto, preloadData });
    expect(adapter.currentPath()).toBe('/a?q=1#h');

    const onChange = vi.fn();
    adapter.subscribe!(onChange);
    page.set('http://x/a?q=1#h'); // same URL, e.g. page data refresh
    expect(onChange).not.toHaveBeenCalled();
    page.set('http://x/b');
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(adapter.currentPath()).toBe('/b');

    adapter.navigate('/c');
    adapter.prefetch!('/d');
    expect(goto).toHaveBeenCalledWith('/c');
    expect(preloadData).toHaveBeenCalledWith('/d');

    adapter.destroy();
    expect(page.subs.size).toBe(0);
    page.set('http://x/e');
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});
