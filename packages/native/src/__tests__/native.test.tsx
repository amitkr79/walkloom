/**
 * Unit tests for @walkloom/native with react-native mocked.
 *
 * These verify the platform adapter, registry, provider and hooks logic.
 * They do NOT test actual React Native rendering — there is no Metro/device
 * toolchain in this environment. The package is not verified on device.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock react-native before any imports that use it
vi.mock('react-native', () => import('../__mocks__/react-native'));

import { createRef } from 'react';
import { ViewRegistry } from '../registry';
import { createNativePlatform } from '../platform';
import type { PlatformAdapter } from '@walkloom/core';

describe('ViewRegistry', () => {
  let registry: ViewRegistry;

  beforeEach(() => {
    registry = new ViewRegistry();
  });

  it('registers and retrieves a ref', () => {
    const ref = createRef<unknown>();
    (ref as { current: unknown }).current = { nativeTag: 1 };
    registry.register('btn', ref);

    expect(registry.has('btn')).toBe(true);
    expect(registry.get('btn')).toBe(ref);
  });

  it('reports missing targets', () => {
    expect(registry.has('nope')).toBe(false);
    expect(registry.get('nope')).toBeUndefined();
  });

  it('reports unmounted refs (current is null)', () => {
    const ref = createRef<unknown>();
    registry.register('btn', ref);
    expect(registry.has('btn')).toBe(false);
  });

  it('unregisters a ref', () => {
    const ref = createRef<unknown>();
    (ref as { current: unknown }).current = {};
    registry.register('btn', ref);
    registry.unregister('btn', ref);
    expect(registry.has('btn')).toBe(false);
  });

  it('does not unregister if the ref does not match', () => {
    const ref1 = createRef<unknown>();
    const ref2 = createRef<unknown>();
    (ref1 as { current: unknown }).current = {};
    (ref2 as { current: unknown }).current = {};
    registry.register('btn', ref1);
    registry.unregister('btn', ref2);
    expect(registry.has('btn')).toBe(true);
  });

  it('notifies listeners on register/unregister', () => {
    const listener = vi.fn();
    registry.subscribe(listener);
    const ref = createRef<unknown>();
    registry.register('x', ref);
    expect(listener).toHaveBeenCalledTimes(1);
    registry.unregister('x', ref);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('removes listener on unsubscribe', () => {
    const listener = vi.fn();
    const unsub = registry.subscribe(listener);
    unsub();
    registry.register('x', createRef<unknown>());
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('createNativePlatform', () => {
  let registry: ViewRegistry;

  beforeEach(() => {
    registry = new ViewRegistry();
  });

  it('resolves a registered target by tour name (string)', () => {
    const viewRef = createRef<unknown>();
    const viewInstance = { nativeTag: 42 };
    (viewRef as { current: unknown }).current = viewInstance;
    registry.register('my-btn', viewRef);

    const platform = createNativePlatform({ registry });
    const result = platform.resolveTarget!('my-btn');
    expect(result).toBe(viewInstance);
  });

  it('resolves a registered target by TargetConfig.tour', () => {
    const viewRef = createRef<unknown>();
    (viewRef as { current: unknown }).current = { nativeTag: 1 };
    registry.register('btn', viewRef);

    const platform = createNativePlatform({ registry });
    const result = platform.resolveTarget!({ tour: 'btn' });
    expect(result).toBeTruthy();
  });

  it('resolves by testId', () => {
    const viewRef = createRef<unknown>();
    (viewRef as { current: unknown }).current = {};
    registry.register('submit', viewRef);

    const platform = createNativePlatform({ registry });
    const result = platform.resolveTarget!({ testId: 'submit' });
    expect(result).toBeTruthy();
  });

  it('returns null for unregistered targets', () => {
    const platform = createNativePlatform({ registry });
    expect(platform.resolveTarget!('missing')).toBeNull();
  });

  it('returns null for unmounted refs', () => {
    const viewRef = createRef<unknown>();
    registry.register('btn', viewRef);

    const platform = createNativePlatform({ registry });
    expect(platform.resolveTarget!('btn')).toBeNull();
  });

  it('delegates measure to the config', async () => {
    const measure = vi.fn().mockResolvedValue({ x: 10, y: 20, width: 100, height: 40 });
    const platform = createNativePlatform({ registry, measure });

    const result = await platform.measure!({ nativeTag: 1 });
    expect(result).toEqual({ x: 10, y: 20, width: 100, height: 40 });
    expect(measure).toHaveBeenCalledWith({ nativeTag: 1 });
  });

  it('delegates scrollTo to the config', async () => {
    const scrollTo = vi.fn();
    const platform = createNativePlatform({ registry, scrollTo });

    await platform.scrollTo!({ nativeTag: 1 }, { behavior: 'smooth', padding: 20 });
    expect(scrollTo).toHaveBeenCalledWith({ nativeTag: 1 }, { behavior: 'smooth', padding: 20 });
  });

  it('omits scrollTo/measure when not provided', () => {
    const platform = createNativePlatform({ registry });
    expect(platform.scrollTo).toBeUndefined();
    expect(platform.measure).toBeUndefined();
  });

  it('satisfies PlatformAdapter type', () => {
    const platform: PlatformAdapter = createNativePlatform({ registry });
    expect(platform.resolveTarget).toBeDefined();
  });
});
