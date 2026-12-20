export type VoiceGender = 'MALE' | 'FEMALE' | 'NEUTRAL';

/**
 * Audio playback adapter injected by the host app (e.g. `expo-av`, `expo-audio`,
 * or `react-native-sound`). Keeping this an interface avoids adding any required
 * native dependency to `@walkloom/native`.
 */
export interface NativeAudioPlayer {
  /**
   * Loads audio (base64 MP3 or URI) WITHOUT starting playback yet.
   * Separating `prepare` from `play` lets the controller check cancellation
   * after async decoding so skipped steps never leak audio.
   */
  prepare(
    source: string,
    options: { isBase64?: boolean; volume?: number; onFinish?: () => void },
  ): Promise<NativePreparedSound>;
  /** Optional audio session setup (e.g. `Audio.setAudioModeAsync`). */
  configureAudioMode?(): Promise<void>;
}

export interface NativePreparedSound {
  play(): Promise<void>;
  stop(): Promise<void>;
  unload(): Promise<void>;
}

/**
 * Optional L2 persistent cache adapter (e.g. `AsyncStorage`, `MMKV`).
 */
export interface NativeVoiceCacheStore {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  getAllKeys?(): Promise<readonly string[]>;
  multiRemove?(keys: readonly string[]): Promise<void>;
}

export interface VoiceSynthesisRequest {
  text: string;
  languageCode: string;
  voiceGender?: VoiceGender;
  speakingRate?: number;
  pitch?: number;
  volumeGainDb?: number;
  signal: AbortSignal;
}

/**
 * Function that synthesizes speech and returns base64 MP3 data or a playable URI.
 */
export type VoiceSynthesizeFn = (request: VoiceSynthesisRequest) => Promise<string>;

export interface NativeVoiceOptions {
  /** Audio player adapter (wraps `expo-av`, `expo-audio`, etc.). */
  player: NativeAudioPlayer;
  /** Synthesizes speech from text (e.g. {@link createGoogleTTSFetcher}). */
  synthesize: VoiceSynthesizeFn;
  /** Optional persistent L2 cache (e.g. `AsyncStorage`). */
  cacheStore?: NativeVoiceCacheStore;
  /** Max entries kept in the L1 in-memory LRU cache. Default 64. */
  memoryCacheSize?: number;
  /** Prefix used in persistent cache keys. Default `'@walkloom_tts_cache:'`. */
  cacheKeyPrefix?: string;
  /** Preferred language code (e.g. `'en'`, `'hi'`). */
  language?: string;
  /** Fallback language retried when primary language fails. Default `'en'`. */
  fallbackLanguage?: string;
  /** Optional custom language detector; defaults to Unicode script detection. */
  detectLanguage?: (text: string) => string | null;
  /** Voice gender passed to `synthesize`. Default `'MALE'`. */
  voiceGender?: VoiceGender;
  /** Speaking rate override (default: language-aware via fetcher). */
  speakingRate?: number;
  /** Pitch override (default `0`). */
  pitch?: number;
  /** Volume gain in dB (default `0`). */
  volumeGainDb?: number;
  /** Playback volume `0..1`. Default `1`. */
  volume?: number;
  /** Delay (ms) after stopping previous speech before starting next. Default 50. */
  stopDelayMs?: number;
  /** Delay (ms) after a step renders before auto-speaking. Default 350. */
  startDelayMs?: number;
  /** Auto-speak when a step becomes active. Default `true`. */
  autoSpeak?: boolean;
  /** Initial muted state. Default `false`. */
  initialMuted?: boolean;
  /** Return `false` to temporarily disable narration (e.g. when API URL missing). */
  isAvailable?: () => boolean;
  /** Called on synthesis or playback errors. */
  onError?: (err: Error) => void;
}
