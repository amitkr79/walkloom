import { buildVoiceCacheKey, VoiceAudioCache } from './cache';
import { detectLanguageFromText } from './language';
import type { NativePreparedSound, NativeVoiceOptions } from './types';

// Global singleton lock so multiple mounted TourTooltip / screen instances
// never play overlapping audio simultaneously.
let globalSpeakingOwner: string | null = null;
let globalCurrentSound: NativePreparedSound | null = null;

async function stopGlobalSound(): Promise<void> {
  const sound = globalCurrentSound;
  globalCurrentSound = null;
  if (!sound) return;
  try {
    await sound.stop();
  } catch {
    // Ignore stop errors on already-finished sounds.
  }
  try {
    await sound.unload();
  } catch {
    // Ignore unload errors on detached sounds.
  }
}

/** Stops any audio currently playing across all `NativeVoiceController` instances. */
export async function stopAllNativeVoice(): Promise<void> {
  globalSpeakingOwner = null;
  await stopGlobalSound();
}

function isBase64Payload(value: string): boolean {
  return !/^(https?:|file:|content:|data:)/i.test(value);
}

/**
 * Production-hardened React Native voice narration controller.
 *
 * Battle-tested safeguards extracted from Rahi Seva and upgraded:
 * 1. Global speaking lock prevents overlapping narration across screens.
 * 2. Monotonic generation token + `AbortController` eliminates stale-flag races.
 * 3. Two-stage `prepare()` → cancel check → `play()` guarantees skipped/finished
 *    steps never leak a split-second of audio.
 * 4. Bounded L1 LRU memory cache + optional L2 persistent store + in-flight
 *    request deduplication.
 * 5. Automatic script language detection (`en`, `hi`, Indic, Arabic) with
 *    fallback language retry when the primary locale fails.
 */
export class NativeVoiceController {
  private readonly id = `wl-voice-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  private readonly options: NativeVoiceOptions;
  private readonly cache: VoiceAudioCache;

  private generation = 0;
  private abortController: AbortController | null = null;
  private startTimer: ReturnType<typeof setTimeout> | null = null;
  private lastSpokenKey: string | null = null;
  private muted: boolean;
  private speaking = false;
  private loading = false;
  private listeners = new Set<() => void>();

  constructor(options: NativeVoiceOptions) {
    this.options = options;
    this.muted = options.initialMuted ?? false;
    this.cache = new VoiceAudioCache({
      maxEntries: options.memoryCacheSize,
      store: options.cacheStore,
      prefix: options.cacheKeyPrefix,
    });
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    for (const l of this.listeners) l();
  }

  get isMuted(): boolean {
    return this.muted;
  }

  get isSpeaking(): boolean {
    return this.speaking;
  }

  get isLoading(): boolean {
    return this.loading;
  }

  setMuted(muted: boolean): void {
    if (this.muted === muted) return;
    this.muted = muted;
    if (muted) void this.stop();
    this.emit();
  }

  toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  resetSpoken(): void {
    this.lastSpokenKey = null;
  }

  /** Schedules narration after `startDelayMs` (deduplicated per `stepKey`). */
  scheduleSpeak(stepKey: string, text: string, languageOverride?: string): void {
    if (this.muted || !text.trim()) return;
    if (this.lastSpokenKey === stepKey) return;

    this.clearStartTimer();
    const delay = this.options.startDelayMs ?? 350;
    const gen = this.generation;

    if (delay <= 0) {
      void this.speak(text, { stepKey, language: languageOverride });
      return;
    }

    this.startTimer = setTimeout(() => {
      this.startTimer = null;
      if (this.muted || this.generation !== gen) return;
      void this.speak(text, { stepKey, language: languageOverride });
    }, delay);
  }

  /** Speaks `text` immediately with cancellation, caching, and fallback retry. */
  async speak(
    text: string,
    opts: { stepKey?: string; language?: string; force?: boolean } = {},
  ): Promise<void> {
    const trimmed = text.trim();
    if (!trimmed || this.muted) return;
    if (this.options.isAvailable && !this.options.isAvailable()) return;

    const stepKey = opts.stepKey;
    if (stepKey && !opts.force && this.lastSpokenKey === stepKey) return;

    // Another instance currently owns playback; avoid overlapping speech.
    if (globalSpeakingOwner && globalSpeakingOwner !== this.id && !opts.force) {
      return;
    }

    this.clearStartTimer();
    const myGen = ++this.generation;
    this.abortController?.abort();
    const controller = new AbortController();
    this.abortController = controller;

    globalSpeakingOwner = this.id;
    if (stepKey) this.lastSpokenKey = stepKey;

    const isStale = () => myGen !== this.generation || controller.signal.aborted || this.muted;

    const primaryLang =
      opts.language ??
      this.options.detectLanguage?.(trimmed) ??
      detectLanguageFromText(trimmed) ??
      this.options.language ??
      'en';
    const fallbackLang = this.options.fallbackLanguage ?? 'en';

    const trySpeak = async (lang: string): Promise<void> => {
      this.loading = true;
      this.emit();

      const voiceGender = this.options.voiceGender ?? 'MALE';
      const pitch = this.options.pitch ?? 0;
      const volumeGainDb = this.options.volumeGainDb ?? 0;

      const cacheKey = buildVoiceCacheKey({
        languageCode: lang,
        text: trimmed,
        voiceGender,
        speakingRate: this.options.speakingRate,
        pitch,
        volumeGainDb,
      });

      const audio = await this.cache.getOrLoad(cacheKey, () =>
        this.options.synthesize({
          text: trimmed,
          languageCode: lang,
          voiceGender,
          speakingRate: this.options.speakingRate,
          pitch,
          volumeGainDb,
          signal: controller.signal,
        }),
      );

      this.loading = false;
      if (isStale()) return;

      await this.options.player.configureAudioMode?.();
      if (isStale()) return;

      let prepared: NativePreparedSound | null = null;
      try {
        prepared = await this.options.player.prepare(audio, {
          isBase64: isBase64Payload(audio),
          volume: this.options.volume ?? 1,
          onFinish: () => {
            if (globalCurrentSound === prepared) {
              globalCurrentSound = null;
            }
            if (myGen === this.generation) {
              this.speaking = false;
              this.emit();
            }
            if (globalSpeakingOwner === this.id) {
              globalSpeakingOwner = null;
            }
            void prepared?.unload().catch(() => {});
          },
        });
      } catch (err) {
        this.loading = false;
        throw err;
      }

      // CRITICAL: final cancellation gate AFTER async decode, BEFORE play().
      if (isStale()) {
        await prepared.unload().catch(() => {});
        return;
      }

      globalCurrentSound = prepared;
      this.speaking = true;
      this.emit();
      await prepared.play();
    };

    try {
      await stopGlobalSound();
      if (isStale()) return;

      const stopDelay = this.options.stopDelayMs ?? 50;
      if (stopDelay > 0) {
        await new Promise<void>((r) => setTimeout(r, stopDelay));
        if (isStale()) return;
      }

      try {
        await trySpeak(primaryLang);
      } catch (primaryErr) {
        if (isStale()) return;
        if (primaryLang !== fallbackLang) {
          await trySpeak(fallbackLang);
        } else {
          throw primaryErr;
        }
      }
    } catch (err) {
      if (isStale()) return;
      if (stepKey && this.lastSpokenKey === stepKey) {
        this.lastSpokenKey = null;
      }
      this.speaking = false;
      this.loading = false;
      this.emit();
      this.options.onError?.(err instanceof Error ? err : new Error(String(err)));
    } finally {
      if (myGen === this.generation) {
        this.loading = false;
        if (!this.speaking && globalSpeakingOwner === this.id) {
          globalSpeakingOwner = null;
        }
        this.emit();
      }
    }
  }

  /** Immediately cancels pending timers, aborts in-flight synthesis, and stops playback. */
  async stop(): Promise<void> {
    this.generation++;
    this.clearStartTimer();
    this.abortController?.abort();
    this.abortController = null;
    this.speaking = false;
    this.loading = false;
    if (globalSpeakingOwner === this.id) {
      globalSpeakingOwner = null;
    }
    await stopGlobalSound();
    this.emit();
  }

  async clearCache(): Promise<void> {
    await this.cache.clear();
  }

  getCacheStats() {
    return this.cache.getStats();
  }

  destroy(): void {
    void this.stop();
    this.listeners.clear();
  }

  private clearStartTimer(): void {
    if (this.startTimer !== null) {
      clearTimeout(this.startTimer);
      this.startTimer = null;
    }
  }
}
