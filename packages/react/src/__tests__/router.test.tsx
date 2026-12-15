import { describe, it, expect, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { reactRouter, nextPagesRouter, useRouterAdapter } from '../router';

function fakeDataRouter(pathname: string) {
  const listeners = new Set<() => void>();
  const router = {
    state: { location: { pathname, search: '', hash: '' } },
    navigate: vi.fn((to: string) => {
      const url = new URL(to, 'http://x');
      router.state = { location: { pathname: url.pathname, search: url.search, hash: url.hash } };
      listeners.forEach((l) => l());
      return Promise.resolve();
    }),
    subscribe: (l: () => void) => (listeners.add(l), () => listeners.delete(l)),
    emit: () => listeners.forEach((l) => l()),
  };
  return router;
}

describe('reactRouter', () => {
  it('reads, navigates and reports path changes only', () => {
    const router = fakeDataRouter('/a');
    const adapter = reactRouter(router);
    const onChange = vi.fn();
    const off = adapter.subscribe!(onChange);
    expect(adapter.currentPath()).toBe('/a');
    router.emit(); // loader/fetcher state change, same path
    expect(onChange).not.toHaveBeenCalled();
    adapter.navigate('/b?x=1#h');
    expect(router.navigate).toHaveBeenCalledWith('/b?x=1#h');
    expect(adapter.currentPath()).toBe('/b?x=1#h');
    expect(onChange).toHaveBeenCalledTimes(1);
    off();
    adapter.navigate('/c');
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});

describe('nextPagesRouter', () => {
  it('maps asPath, push, prefetch and route events', async () => {
    const handlers = new Map<string, Set<() => void>>();
    const router = {
      asPath: '/a',
      push: vi.fn(),
      prefetch: vi.fn(() => Promise.resolve()),
      events: {
        on: (e: string, h: () => void) => handlers.set(e, (handlers.get(e) ?? new Set()).add(h)),
        off: (e: string, h: () => void) => handlers.get(e)?.delete(h),
      },
    };
    const adapter = nextPagesRouter(router);
    const onChange = vi.fn();
    const off = adapter.subscribe!(onChange);
    adapter.navigate('/b');
    expect(router.push).toHaveBeenCalledWith('/b');
    await adapter.prefetch!('/c');
    expect(router.prefetch).toHaveBeenCalledWith('/c');
    handlers.get('routeChangeComplete')!.forEach((h) => h());
    handlers.get('hashChangeComplete')!.forEach((h) => h());
    expect(onChange).toHaveBeenCalledTimes(2);
    off();
    expect(handlers.get('routeChangeComplete')!.size).toBe(0);
    expect(handlers.get('hashChangeComplete')!.size).toBe(0);
  });
});

describe('useRouterAdapter', () => {
  it('keeps one adapter, follows the latest path and notifies on change', () => {
    const navigate = vi.fn();
    const prefetch = vi.fn();
    const { result, rerender } = renderHook(
      ({ path }) => useRouterAdapter(path, navigate, prefetch),
      {
        initialProps: { path: '/a' },
      },
    );
    const adapter = result.current;
    const onChange = vi.fn();
    adapter.subscribe!(onChange);
    expect(adapter.currentPath()).toBe('/a');

    rerender({ path: '/a' });
    expect(onChange).not.toHaveBeenCalled();
    act(() => rerender({ path: '/b' }));
    expect(result.current).toBe(adapter);
    expect(adapter.currentPath()).toBe('/b');
    expect(onChange).toHaveBeenCalledTimes(1);

    adapter.navigate('/c');
    adapter.prefetch!('/d');
    expect(navigate).toHaveBeenCalledWith('/c');
    expect(prefetch).toHaveBeenCalledWith('/d');
  });
});
