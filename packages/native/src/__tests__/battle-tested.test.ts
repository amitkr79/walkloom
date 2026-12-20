import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => import('../__mocks__/react-native'));

import {
  applyRectOffset,
  buildLocalizedNativeSteps,
  computeSpotlightHole,
  computeTooltipPosition,
  createGoogleTTSFetcher,
  createScrollIntoView,
  detectLanguageFromText,
  getNativeStepMeta,
  NativeVoiceController,
  scrollToTop,
  stopAllNativeVoice,
  toHostRelativeRect,
  VoiceAudioCache,
  waitForRectSettle,
  type NativeAudioPlayer,
  type NativePreparedSound,
  type NativeVoiceCacheStore,
} from '../index';

const SCREEN = { width: 390, height: 844 };
const PHONE_INSETS = { top: 47, bottom: 34, left: 0, right: 0 };

describe('Android API 35 host-relative geometry', () => {
  it('shifts window-space rects into non-zero host coordinates', () => {
    expect(toHostRelativeRect({ x: 100, y: 240, width: 120, height: 48 }, { x: 0, y: 38 })).toEqual(
      { x: 100, y: 202, width: 120, height: 48 },
    );
  });

  it('returns the original rect reference when origin is (0, 0)', () => {
    const r = { x: 10, y: 20, width: 30, height: 40 };
    expect(toHostRelativeRect(r, { x: 0, y: 0 })).toBe(r);
  });

  it('applies manual highlight offsets', () => {
    expect(applyRectOffset({ x: 10, y: 20, width: 100, height: 40 }, -4, 6)).toEqual({
      x: 6,
      y: 26,
      width: 100,
      height: 40,
    });
  });

  it('computes rect and circle spotlight holes', () => {
    expect(computeSpotlightHole({ x: 50, y: 100, width: 40, height: 60 }, 8, 'rect')).toEqual({
      x: 42,
      y: 92,
      width: 56,
      height: 76,
      rx: undefined,
    });

    const circle = computeSpotlightHole({ x: 50, y: 100, width: 40, height: 60 }, 10, 'circle');
    expect(circle).toEqual({
      x: 30,
      y: 90,
      width: 80,
      height: 80,
      rx: 40,
    });
  });
});

describe('computeTooltipPosition extended layouts', () => {
  it('centres floating tooltip horizontally and respects manual offsets', () => {
    const pos = computeTooltipPosition(
      { x: 20, y: 150, width: 100, height: 40 },
      { width: 300, height: 120 },
      SCREEN,
      PHONE_INSETS,
      'bottom',
      24,
      0,
      { centerHorizontal: true, offsetX: -10, offsetY: 5 },
    );
    // Centered: (390 - 300) / 2 = 45, minus 10 = 35
    expect(pos.left).toBe(35);
    expect(pos.top).toBe(150 + 40 + 24 + 5);
    expect(pos.resolvedPlacement).toBe('bottom');
  });

  it('reserves bottom tab-bar clearance in compact layout', () => {
    const pos = computeTooltipPosition(
      { x: 40, y: 650, width: 120, height: 44 },
      { width: 300, height: 115 },
      SCREEN,
      PHONE_INSETS,
      'bottom',
      16,
      0,
      { centerHorizontal: true, compact: true, tabBarHeight: 90 },
    );
    // Below would overlap tab bar (844 - 34 - 90 = 720), so it flips above.
    expect(pos.resolvedPlacement).toBe('top');
    expect(pos.top + 115).toBeLessThanOrEqual(720);
  });

  it('docks sheet variant above bottom safe area and keyboard', () => {
    const pos = computeTooltipPosition(
      { x: 40, y: 200, width: 100, height: 40 },
      { width: 390, height: 220 },
      SCREEN,
      PHONE_INSETS,
      'bottom',
      10,
      280,
      { sheet: true },
    );
    expect(pos.left).toBe(0);
    expect(pos.maxWidth).toBe(390);
    expect(pos.top + 220).toBe(844 - 34 - 280);
  });
});

describe('buildLocalizedNativeSteps & getNativeStepMeta', () => {
  it('builds localized Walkloom steps with native metadata and voice script', () => {
    const steps = buildLocalizedNativeSteps(
      [
        {
          name: 'welcome',
          position: 'center',
          translations: {
            en: { title: 'Welcome', description: 'Book easily' },
            hi: { title: 'स्वागत है', description: 'आसानी से बुक करें' },
          },
          borderRadius: 16,
          highlightPadding: 8,
        },
        {
          name: 'tabs',
          position: 'bottom',
          translations: {
            en: { title: 'Trip Types', description: 'Pick one way or round trip' },
            hi: { title: 'यात्रा प्रकार', description: 'वन वे या राउंड ट्रिप चुनें' },
          },
          compactLayout: true,
          tabBarHeight: 72,
          tooltipOffsetX: -12,
        },
        {
          name: 'missing',
          translations: {
            en: { title: 'Skipped', description: 'No target' },
            hi: { title: 'छोड़ा गया', description: 'कोई लक्ष्य नहीं' },
          },
        },
      ],
      { language: 'hi', fallbackLanguage: 'en', availableTargets: ['welcome', 'tabs'] },
    );

    expect(steps).toHaveLength(2);
    expect(steps[0]?.type).toBe('modal');
    expect(steps[0]?.title).toBe('स्वागत है');
    expect(steps[0]?.voice?.script).toBe('स्वागत है. आसानी से बुक करें');
    expect(steps[1]?.placement).toBe('bottom');

    const meta = getNativeStepMeta(steps[1]);
    expect(meta.compactLayout).toBe(true);
    expect(meta.tabBarHeight).toBe(72);
    expect(meta.tooltipOffsetX).toBe(-12);
  });
});

describe('waitForRectSettle & upgraded scroll helpers', () => {
  it('resolves as soon as two consecutive rects stabilise', async () => {
    const frames = [
      { x: 0, y: 500, width: 100, height: 40 },
      { x: 0, y: 310, width: 100, height: 40 },
      { x: 0, y: 200, width: 100, height: 40 },
      { x: 0, y: 200.4, width: 100, height: 40 },
    ];
    let i = 0;
    const view = {
      measureInWindow(cb: (x: number, y: number, w: number, h: number) => void) {
        const f = frames[Math.min(i++, frames.length - 1)]!;
        cb(f.x, f.y, f.width, f.height);
      },
    };

    const settled = await waitForRectSettle(view, undefined, {
      intervalMs: 1,
      timeoutMs: 200,
    });
    expect(settled?.y).toBeCloseTo(200.4, 1);
    expect(i).toBe(4);
  });

  it('uses measureLayout without getOffset and centres when align=center', async () => {
    const calls: Array<{ y?: number; animated?: boolean }> = [];
    const scrollView = {
      scrollTo: (o: { y?: number; animated?: boolean }) => calls.push(o),
      measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) =>
        cb(0, 0, 390, 600),
    };
    const target = {
      measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) =>
        cb(20, 900, 200, 80),
      measureLayout: (
        _ancestor: unknown,
        onSuccess: (x: number, y: number, w: number, h: number) => void,
      ) => onSuccess(20, 1000, 200, 80),
    };

    const scroll = createScrollIntoView(() => scrollView, { align: 'center' });
    await scroll(target);

    // centerY = 1000 + 40 = 1040, viewportH/2 = 300 => targetY = 740
    expect(calls).toEqual([{ y: 740, animated: true }]);
  });

  it('scrollToTop picks strictly one method (prefers scrollToOffset)', () => {
    const scrollToOffset = vi.fn();
    const scrollTo = vi.fn();
    const flatList = { scrollToOffset, scrollTo };

    expect(scrollToTop(() => flatList, { animated: false })).toBe(true);
    expect(scrollToOffset).toHaveBeenCalledWith({ offset: 0, animated: false });
    expect(scrollTo).not.toHaveBeenCalled();

    const scrollToIndex = vi.fn();
    expect(scrollToTop(() => ({ scrollToIndex }))).toBe(true);
    expect(scrollToIndex).toHaveBeenCalledWith({ index: 0, animated: true, viewPosition: 0 });
  });
});

describe('VoiceAudioCache & script detection', () => {
  it('enforces LRU bound and deduplicates concurrent in-flight loads', async () => {
    const disk = new Map<string, string>();
    const store: NativeVoiceCacheStore = {
      getItem: async (k) => disk.get(k) ?? null,
      setItem: async (k, v) => {
        disk.set(k, v);
      },
      getAllKeys: async () => Array.from(disk.keys()),
      multiRemove: async (keys) => {
        for (const k of keys) disk.delete(k);
      },
    };
    const cache = new VoiceAudioCache({ maxEntries: 2, store, prefix: 'tts:' });

    let calls = 0;
    const loader = async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 10));
      return 'BASE64_MP3';
    };

    const [a, b] = await Promise.all([
      cache.getOrLoad('k1', loader),
      cache.getOrLoad('k1', loader),
    ]);
    expect(a).toBe('BASE64_MP3');
    expect(b).toBe('BASE64_MP3');
    expect(calls).toBe(1);

    await cache.set('k2', 'v2');
    await cache.set('k3', 'v3');
    expect(cache.getStats().memorySize).toBe(2);

    await cache.clear();
    expect(cache.getStats().memorySize).toBe(0);
    expect(disk.size).toBe(0);
  });

  it('detects Indic and Arabic scripts accurately', () => {
    expect(detectLanguageFromText('राहिसेवा में आपका स्वागत है')).toBe('hi');
    expect(detectLanguageFromText('Book your cab now')).toBeNull();
    expect(detectLanguageFromText('আপনার ক্যাব বুক করুন')).toBe('bn');
    expect(detectLanguageFromText('உங்கள் கேப் முன்பதிவு')).toBe('ta');
    expect(detectLanguageFromText('مرحبا بك')).toBe('ar');
  });

  it('createGoogleTTSFetcher sends Neural2 config and attaches auth token', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, data: 'AUDIO_DATA' }),
    }) as unknown as typeof fetch;

    const fetcher = createGoogleTTSFetcher({
      endpoint: 'https://api.example.com/users/tts/',
      getAuthToken: async () => 'secret-token',
      fetchImpl,
    });

    const controller = new AbortController();
    const audio = await fetcher({
      text: 'Hello driver',
      languageCode: 'en',
      voiceGender: 'MALE',
      signal: controller.signal,
    });

    expect(audio).toBe('AUDIO_DATA');
    const [, init] = (fetchImpl as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(init.headers['Authorization']).toBe('Bearer secret-token');
    expect(JSON.parse(init.body)).toMatchObject({
      language_code: 'en-IN',
      voice_name: 'en-IN-Neural2-B',
      speaking_rate: 0.85,
      audio_encoding: 'MP3',
    });
  });
});

describe('NativeVoiceController', () => {
  afterEach(async () => {
    await stopAllNativeVoice();
  });

  function makeMockPlayer() {
    const events: string[] = [];
    let onFinishCb: (() => void) | undefined;

    const sound: NativePreparedSound = {
      play: async () => {
        events.push('play');
      },
      stop: async () => {
        events.push('stop');
      },
      unload: async () => {
        events.push('unload');
      },
    };

    const player: NativeAudioPlayer = {
      prepare: async (_source, opts) => {
        events.push('prepare');
        onFinishCb = opts.onFinish;
        return sound;
      },
    };

    return { player, events, triggerFinish: () => onFinishCb?.() };
  }

  it('does not play audio when stopped mid-prepare (two-stage cancel gate)', async () => {
    const events: string[] = [];
    let resolvePrepare!: (s: NativePreparedSound) => void;
    let notifyPrepareStarted!: () => void;
    const prepareStarted = new Promise<void>((r) => {
      notifyPrepareStarted = r;
    });
    const player: NativeAudioPlayer = {
      prepare: () =>
        new Promise((r) => {
          events.push('prepare-start');
          resolvePrepare = r;
          notifyPrepareStarted();
        }),
    };
    const sound: NativePreparedSound = {
      play: async () => void events.push('play'),
      stop: async () => void events.push('stop'),
      unload: async () => void events.push('unload'),
    };

    const ctrl = new NativeVoiceController({
      player,
      synthesize: async () => 'BASE64_AUDIO',
      stopDelayMs: 0,
    });

    const p = ctrl.speak('Hello world', { stepKey: 's1' });
    await prepareStarted;
    await ctrl.stop();
    resolvePrepare(sound);
    await p;

    expect(events).toContain('unload');
    expect(events).not.toContain('play');
  });

  it('retries fallback language (en) when primary synthesis fails', async () => {
    const { player, events } = makeMockPlayer();
    const langs: string[] = [];

    const ctrl = new NativeVoiceController({
      player,
      stopDelayMs: 0,
      fallbackLanguage: 'en',
      synthesize: async (req) => {
        langs.push(req.languageCode);
        if (req.languageCode === 'hi') throw new Error('hi unavailable');
        return 'EN_AUDIO';
      },
    });

    await ctrl.speak('राहिसेवा में स्वागत है', { stepKey: 's-hi' });
    expect(langs).toEqual(['hi', 'en']);
    expect(events).toEqual(['prepare', 'play']);
  });

  it('prevents overlapping playback across two controller instances', async () => {
    const p1 = makeMockPlayer();
    const p2 = makeMockPlayer();

    const c1 = new NativeVoiceController({
      player: p1.player,
      synthesize: async () => 'A1',
      stopDelayMs: 0,
    });
    const c2 = new NativeVoiceController({
      player: p2.player,
      synthesize: async () => 'A2',
      stopDelayMs: 0,
    });

    await c1.speak('First', { stepKey: '1' });
    await c2.speak('Second', { stepKey: '2' });

    expect(p1.events).toContain('play');
    expect(p2.events).not.toContain('play');

    p1.triggerFinish();
    await c2.speak('Second', { stepKey: '2' });
    expect(p2.events).toContain('play');
  });
});
