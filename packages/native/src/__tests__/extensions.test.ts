import { createRef } from 'react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => import('../__mocks__/react-native'));

import { createExpoAvPlayer, type ExpoAvAudioModule } from '../adapters/expo-av';
import {
  createReactNativeSoundPlayer,
  type ReactNativeSoundConstructor,
} from '../adapters/react-native-sound';
import {
  createAsyncStoragePersistence,
  createAsyncStorageVoiceCache,
  type AsyncStorageLike,
} from '../adapters/async-storage';
import { WalkLoomEngine } from '@walkloom/core';
import {
  attachStepNavigation,
  cancelGlobalTourPreparation,
  computeTooltipPosition,
  createExpoRouterAdapter,
  createReactNavigationAdapter,
  createTourPreparationController,
  easeOutCubic,
  interpolateRect,
  parseScopedTargetKey,
  scopedTargetKey,
  ViewRegistry,
} from '../index';

describe('expo-av adapter', () => {
  it('prepares sound with shouldPlay=false, wraps base64 URI, and wires onFinish', async () => {
    const playAsync = vi.fn().mockResolvedValue(undefined);
    const stopAsync = vi.fn().mockResolvedValue(undefined);
    const unloadAsync = vi.fn().mockResolvedValue(undefined);
    const setAudioModeAsync = vi.fn().mockResolvedValue(undefined);
    let capturedStatusCb:
      ((s: { isLoaded?: boolean; didJustFinish?: boolean }) => void) | undefined;
    let capturedSource: { uri: string } | undefined;
    let capturedInitial: { shouldPlay?: boolean; volume?: number } | undefined;

    const audioModule: ExpoAvAudioModule = {
      setAudioModeAsync,
      Sound: {
        createAsync: async (source, initial, onStatus) => {
          capturedSource = source;
          capturedInitial = initial;
          capturedStatusCb = onStatus;
          return { sound: { playAsync, stopAsync, unloadAsync } };
        },
      },
    };

    const player = createExpoAvPlayer(audioModule, { mimeType: 'audio/mp3' });
    await player.configureAudioMode?.();
    expect(setAudioModeAsync).toHaveBeenCalledWith({
      allowsRecordingIOS: false,
      playsInSilentModeIOS: true,
      staysActiveInBackground: false,
      shouldDuckAndroid: true,
    });

    const onFinish = vi.fn();
    const prepared = await player.prepare('QUJD', { isBase64: true, volume: 0.8, onFinish });
    expect(capturedSource).toEqual({ uri: 'data:audio/mp3;base64,QUJD' });
    expect(capturedInitial).toEqual({ shouldPlay: false, volume: 0.8 });

    await prepared.play();
    expect(playAsync).toHaveBeenCalledTimes(1);

    capturedStatusCb?.({ isLoaded: true, didJustFinish: true });
    expect(onFinish).toHaveBeenCalledTimes(1);

    await prepared.stop();
    await prepared.unload();
    expect(stopAsync).toHaveBeenCalledTimes(1);
    expect(unloadAsync).toHaveBeenCalledTimes(1);
  });
});

describe('react-native-sound adapter (bare RN CLI)', () => {
  it('writes base64 to temp file, configures category, plays, and cleans up temp file', async () => {
    const events: string[] = [];
    const setCategory = vi.fn();

    class FakeSound {
      static setCategory = setCategory;
      constructor(path: string, _base: string, cb: (err: unknown) => void) {
        events.push(`load:${path}`);
        cb(null);
      }
      setVolume(v: number) {
        events.push(`vol:${v}`);
      }
      play(onEnd?: (ok: boolean) => void) {
        events.push('play');
        onEnd?.(true);
      }
      stop(cb?: () => void) {
        events.push('stop');
        cb?.();
      }
      release() {
        events.push('release');
      }
    }

    const writeTempFile = vi.fn().mockResolvedValue('/cache/tour-1.mp3');
    const deleteTempFile = vi.fn().mockResolvedValue(undefined);
    const onFinish = vi.fn();

    const player = createReactNativeSoundPlayer(
      FakeSound as unknown as ReactNativeSoundConstructor,
      {
        writeTempFile,
        deleteTempFile,
      },
    );

    await player.configureAudioMode?.();
    expect(setCategory).toHaveBeenCalledWith('Playback', false);

    const prepared = await player.prepare('QUJD', { isBase64: true, volume: 0.9, onFinish });
    expect(writeTempFile).toHaveBeenCalledWith('QUJD', 'mp3');
    await prepared.play();
    expect(onFinish).toHaveBeenCalledTimes(1);
    await prepared.stop();
    await prepared.unload();
    expect(deleteTempFile).toHaveBeenCalledWith('/cache/tour-1.mp3');
    expect(events).toEqual(['load:/cache/tour-1.mp3', 'vol:0.9', 'play', 'stop', 'release']);
  });

  it('throws a clear error when base64 audio is passed without writeTempFile', async () => {
    class FakeSound {
      constructor(_p: string, _b: string, cb: (err: unknown) => void) {
        cb(null);
      }
      setVolume() {}
      play() {}
      stop() {}
      release() {}
    }

    const player = createReactNativeSoundPlayer(
      FakeSound as unknown as ReactNativeSoundConstructor,
    );
    await expect(player.prepare('QUJD', { isBase64: true })).rejects.toThrow(/writeTempFile/);
  });
});

describe('async-storage adapters', () => {
  function makeStorage(): AsyncStorageLike {
    const map = new Map<string, string>();
    return {
      getItem: async (k) => map.get(k) ?? null,
      setItem: async (k, v) => {
        map.set(k, v);
      },
      removeItem: async (k) => {
        map.delete(k);
      },
      getAllKeys: async () => Array.from(map.keys()),
      multiRemove: async (keys) => {
        for (const k of keys) map.delete(k);
      },
    };
  }

  it('adapts persistence with optional prefix', async () => {
    const storage = makeStorage();
    const persistence = createAsyncStoragePersistence(storage, 'wl:');

    await persistence.set('tour1', '{"done":true}');
    expect(await persistence.get('tour1')).toBe('{"done":true}');
    expect(await storage.getItem('wl:tour1')).toBe('{"done":true}');
    await persistence.remove('tour1');
    expect(await persistence.get('tour1')).toBeNull();
  });

  it('adapts voice L2 cache store including clear helpers', async () => {
    const storage = makeStorage();
    const cache = createAsyncStorageVoiceCache(storage);

    await cache.setItem('@walkloom_tts_cache:a', 'AUDIO_A');
    expect(await cache.getItem('@walkloom_tts_cache:a')).toBe('AUDIO_A');
    expect(await cache.getAllKeys?.()).toEqual(['@walkloom_tts_cache:a']);
    await cache.multiRemove?.(['@walkloom_tts_cache:a']);
    expect(await cache.getItem('@walkloom_tts_cache:a')).toBeNull();
  });
});

describe('screen-scoped ViewRegistry', () => {
  it('isolates same target names across screens and supports explicit scope keys', () => {
    const registry = new ViewRegistry();
    const homeSave = createRef<unknown>();
    const profileSave = createRef<unknown>();
    const globalHelp = createRef<unknown>();

    (homeSave as { current: unknown }).current = { screen: 'home' };
    (profileSave as { current: unknown }).current = { screen: 'profile' };
    (globalHelp as { current: unknown }).current = { screen: 'global' };

    registry.register('save', homeSave, 'home');
    registry.register('save', profileSave, 'profile');
    registry.register('help', globalHelp);

    expect(registry.getScopes().sort()).toEqual(['home', 'profile']);

    registry.setActiveScope('home');
    expect(registry.get('save')?.current).toEqual({ screen: 'home' });
    expect(registry.get('help')?.current).toEqual({ screen: 'global' });

    registry.setActiveScope('profile');
    expect(registry.get('save')?.current).toEqual({ screen: 'profile' });

    // Explicit "scope::name" overrides active scope.
    expect(parseScopedTargetKey(scopedTargetKey('home', 'save'))).toEqual({
      scope: 'home',
      name: 'save',
    });
    expect(registry.get(scopedTargetKey('home', 'save'))?.current).toEqual({ screen: 'home' });

    registry.clearScope('home');
    expect(registry.has('save', 'home')).toBe(false);
    expect(registry.has('save', 'profile')).toBe(true);
  });
});

describe('navigation adapters & attachStepNavigation', () => {
  it('adapts React Navigation ref safely', () => {
    const navigate = vi.fn();
    let ready = false;
    const nav = createReactNavigationAdapter({
      isReady: () => ready,
      navigate,
      getCurrentRoute: () => ({ name: 'Home' }),
    });

    nav.navigate('Profile', { tab: 'edit' });
    expect(navigate).not.toHaveBeenCalled();
    expect(nav.getCurrentRoute?.()).toBeUndefined();

    ready = true;
    nav.navigate('Profile', { tab: 'edit' });
    expect(navigate).toHaveBeenCalledWith('Profile', { tab: 'edit' });
    expect(nav.getCurrentRoute?.()).toBe('Home');
  });

  it('adapts Expo Router preferring navigate over push', () => {
    const navigate = vi.fn();
    const push = vi.fn();
    const routerAdapter = createExpoRouterAdapter({ navigate, push }, () => '/home');

    routerAdapter.navigate('/profile', { id: '1' });
    expect(navigate).toHaveBeenCalledWith({ pathname: '/profile', params: { id: '1' } });
    expect(push).not.toHaveBeenCalled();

    const pushOnly = createExpoRouterAdapter({ push });
    pushOnly.navigate('/details');
    expect(push).toHaveBeenCalledWith('/details');
  });

  it('switches registry active scope and navigates in attachStepNavigation', async () => {
    const registry = new ViewRegistry();
    const navigate = vi.fn();
    const originalHook = vi.fn().mockReturnValue(true);
    let route = 'home';

    const wired = attachStepNavigation(
      [
        {
          target: 'save',
          screen: 'profile',
          title: 'Save',
          onBeforeShow: originalHook,
        },
      ],
      {
        navigate: (s) => {
          route = s;
          navigate(s);
        },
        getCurrentRoute: () => route,
      },
      registry,
    );

    const res = await wired[0]?.onBeforeShow?.({} as never);
    expect(registry.getActiveScope()).toBe('profile');
    expect(navigate).toHaveBeenCalledWith('profile');
    expect(originalHook).toHaveBeenCalledTimes(1);
    expect(res).toBe(true);
  });
});

describe('RTL mirroring & spotlight morph math', () => {
  it('mirrors horizontal card anchoring and offsetX in RTL mode', () => {
    const screen = { width: 390, height: 844 };
    const insets = { top: 0, bottom: 0, left: 0, right: 0 };
    const target = { x: 240, y: 200, width: 100, height: 40 };
    const card = { width: 220, height: 100 };

    const ltr = computeTooltipPosition(target, card, screen, insets, 'bottom', 10, 0, {
      isRTL: false,
      offsetX: 10,
    });
    const rtl = computeTooltipPosition(target, card, screen, insets, 'bottom', 10, 0, {
      isRTL: true,
      offsetX: 10,
    });

    // LTR anchors left edge (240 + 10 = 250), clamped to 390 - 16 - 220 = 154.
    expect(ltr.left).toBe(154);
    // RTL anchors right edge (240 + 100 - 220 = 120), offsetX mirrored (-10) => 110.
    expect(rtl.left).toBe(110);
  });

  it('interpolates spotlight rects cleanly with easeOutCubic', () => {
    const from = { x: 0, y: 100, width: 100, height: 50 };
    const to = { x: 200, y: 300, width: 200, height: 100 };

    expect(easeOutCubic(0)).toBe(0);
    expect(easeOutCubic(1)).toBe(1);
    expect(easeOutCubic(0.5)).toBeCloseTo(0.875, 5);
    expect(interpolateRect(from, to, 0.5)).toEqual({
      x: 100,
      y: 200,
      width: 150,
      height: 75,
    });
  });
});

describe('global tour preparation lock (rapid tab switching)', () => {
  const makeEngine = (id: string) =>
    new WalkLoomEngine({
      id,
      headless: true,
      persistence: { enabled: false },
      behavior: { concurrency: 'replace' },
      steps: [{ id: `${id}-1`, type: 'modal', title: id }],
    });

  it('cancels earlier tab preparations and only starts the latest tab', async () => {
    const engA = makeEngine('tab-a');
    const engB = makeEngine('tab-b');
    const engC = makeEngine('tab-c');

    const prepA = createTourPreparationController(engA, {
      overlayRenderDelayMs: 30,
      scrollSettleDelayMs: 0,
    });
    const prepB = createTourPreparationController(engB, {
      overlayRenderDelayMs: 30,
      scrollSettleDelayMs: 0,
    });
    const prepC = createTourPreparationController(engC, {
      overlayRenderDelayMs: 30,
      scrollSettleDelayMs: 0,
    });

    prepA.prepareAndStart();
    expect(prepA.isPreparing).toBe(true);

    prepB.prepareAndStart();
    expect(prepA.isPreparing).toBe(false);
    expect(prepB.isPreparing).toBe(true);

    prepC.prepareAndStart();
    expect(prepB.isPreparing).toBe(false);
    expect(prepC.isPreparing).toBe(true);

    await new Promise((r) => setTimeout(r, 80));

    expect(engA.getState().status).toBe('idle');
    expect(engB.getState().status).toBe('idle');
    expect(engC.getState().status).toBe('active');

    // Starting Tab B later stops active Tab C.
    prepB.prepareAndStart();
    await new Promise((r) => setTimeout(r, 80));
    expect(engC.getState().status).toBe('idle');
    expect(engB.getState().status).toBe('active');

    cancelGlobalTourPreparation();
    expect(engB.getState().status).toBe('idle');

    prepA.destroy();
    prepB.destroy();
    prepC.destroy();
    engA.destroy();
    engB.destroy();
    engC.destroy();
  });
});
