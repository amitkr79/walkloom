import { describe, it, expect, vi } from 'vitest';
import { vueRouter } from '../router';

function fakeRouter() {
  const guards = new Set<(to: unknown, from: unknown, failure?: unknown) => void>();
  return {
    currentRoute: { value: { fullPath: '/a?x=1' } },
    push: vi.fn(() => Promise.resolve()),
    afterEach: (g: (to: unknown, from: unknown, failure?: unknown) => void) => (
      guards.add(g),
      () => guards.delete(g)
    ),
    finish: (failure?: unknown) => guards.forEach((g) => g({}, {}, failure)),
    guards,
  };
}

describe('vueRouter', () => {
  it('reads fullPath, pushes, and ignores failed navigations', () => {
    const router = fakeRouter();
    const adapter = vueRouter(router);
    expect(adapter.currentPath()).toBe('/a?x=1');
    adapter.navigate('/b');
    expect(router.push).toHaveBeenCalledWith('/b');
    expect(adapter.prefetch).toBeUndefined();

    const onChange = vi.fn();
    const off = adapter.subscribe!(onChange);
    router.finish();
    router.finish(new Error('aborted'));
    expect(onChange).toHaveBeenCalledTimes(1);
    off();
    expect(router.guards.size).toBe(0);
  });

  it('passes prefetch through (e.g. Nuxt preloadRouteComponents)', () => {
    const prefetch = vi.fn(() => Promise.resolve());
    vueRouter(fakeRouter(), { prefetch }).prefetch!('/c');
    expect(prefetch).toHaveBeenCalledWith('/c');
  });
});
