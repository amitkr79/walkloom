import { describe, it, expect } from 'vitest';
import {
  isServer,
  isBrowser,
  safeWindow,
  safeDocument,
  safeLocalStorage,
  safeSessionStorage,
  createNoopStorage,
  ssrSafeRef,
  onBrowserReady,
  waitForHydration,
} from '../ssr';

describe('SSR utilities', () => {
  it('detects browser environment', () => {
    expect(isBrowser()).toBe(true);
    expect(isServer()).toBe(false);
  });

  it('returns window and document safely', () => {
    expect(safeWindow()).toBe(window);
    expect(safeDocument()).toBe(document);
  });

  it('returns storage instances', () => {
    expect(safeLocalStorage()).toBe(localStorage);
    expect(safeSessionStorage()).toBe(sessionStorage);
  });

  it('creates working noop storage', () => {
    const store = createNoopStorage();
    expect(store.length).toBe(0);

    store.setItem('key', 'value');
    expect(store.getItem('key')).toBe('value');
    expect(store.length).toBe(1);
    expect(store.key(0)).toBe('key');

    store.removeItem('key');
    expect(store.getItem('key')).toBeNull();
    expect(store.length).toBe(0);

    store.setItem('a', '1');
    store.setItem('b', '2');
    store.clear();
    expect(store.length).toBe(0);
  });

  it('ssrSafeRef lazily creates instance', () => {
    const factory = () => ({ value: 42 });
    const ref = ssrSafeRef(factory);
    expect(ref.current).toBeNull();

    const instance = ref.ensure();
    expect(instance.value).toBe(42);
    expect(ref.current).toBe(instance);

    // Same instance on second call
    expect(ref.ensure()).toBe(instance);
  });

  it('onBrowserReady calls callback immediately when DOM ready', () => {
    let called = false;
    onBrowserReady(() => {
      called = true;
    });
    expect(called).toBe(true);
  });

  it('finishes hydration even where no animation frame ever arrives', async () => {
    // A background tab or an offscreen iframe delivers no frames at all.
    const raf = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = (() => 0) as typeof raf;
    try {
      await expect(waitForHydration()).resolves.toBeUndefined();
    } finally {
      globalThis.requestAnimationFrame = raf;
    }
  });
});
