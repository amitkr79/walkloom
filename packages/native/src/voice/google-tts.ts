import type { VoiceGender, VoiceSynthesizeFn } from './types';

export interface GoogleTTSVoiceEntry {
  languageCode: string;
  voiceName: string;
  defaultSpeakingRate?: number;
}

export interface GoogleTTSFetcherConfig {
  /** Backend proxy endpoint accepting Google Cloud TTS synthesis payloads. */
  endpoint: string;
  /** Optional bearer token provider attached as `Authorization: Bearer <token>`. */
  getAuthToken?: () => string | null | Promise<string | null>;
  /** Extra HTTP headers. */
  headers?: Record<string, string>;
  /** Sample rate in Hz. Default 24000. */
  sampleRateHertz?: number;
  /** Audio encoding. Default `'MP3'`. */
  audioEncoding?: 'MP3' | 'LINEAR16' | 'OGG_OPUS';
  /** Custom voice map keyed by short language code (`'en'`, `'hi'`, etc.). */
  voiceMap?: Record<string, Partial<Record<VoiceGender, GoogleTTSVoiceEntry>>>;
  /** Custom response parser; default reads `json.data` or `json.audioContent`. */
  extractAudio?: (json: unknown) => string | null;
  /** Custom fetch implementation (useful for tests or axios wrappers). */
  fetchImpl?: typeof fetch;
}

/**
 * Default Neural2 voice profiles proven in Rahi Seva production:
 * - Hindi (`hi-IN`): Neural2-A (female), Neural2-C (male)
 * - Indian English (`en-IN`): Neural2-A (female), Neural2-B (male), rate 0.85
 */
export const DEFAULT_GOOGLE_TTS_VOICES: Record<
  string,
  Partial<Record<VoiceGender, GoogleTTSVoiceEntry>>
> = {
  hi: {
    FEMALE: { languageCode: 'hi-IN', voiceName: 'hi-IN-Neural2-A', defaultSpeakingRate: 1.0 },
    MALE: { languageCode: 'hi-IN', voiceName: 'hi-IN-Neural2-C', defaultSpeakingRate: 1.0 },
    NEUTRAL: { languageCode: 'hi-IN', voiceName: 'hi-IN-Neural2-C', defaultSpeakingRate: 1.0 },
  },
  en: {
    FEMALE: { languageCode: 'en-IN', voiceName: 'en-IN-Neural2-A', defaultSpeakingRate: 0.85 },
    MALE: { languageCode: 'en-IN', voiceName: 'en-IN-Neural2-B', defaultSpeakingRate: 0.85 },
    NEUTRAL: { languageCode: 'en-IN', voiceName: 'en-IN-Neural2-B', defaultSpeakingRate: 0.85 },
  },
};

function resolveVoiceEntry(
  languageCode: string,
  gender: VoiceGender,
  voiceMap: GoogleTTSFetcherConfig['voiceMap'],
): GoogleTTSVoiceEntry {
  const short = languageCode.split('-')[0]!.toLowerCase();
  const custom = voiceMap?.[languageCode] ?? voiceMap?.[short];
  const fallback = DEFAULT_GOOGLE_TTS_VOICES[short] ?? DEFAULT_GOOGLE_TTS_VOICES['en']!;
  const chosen = custom?.[gender] ?? custom?.['MALE'] ?? fallback[gender] ?? fallback['MALE']!;
  return chosen;
}

/**
 * Creates a `VoiceSynthesizeFn` backed by a Google Cloud Text-to-Speech proxy
 * endpoint (matching the Rahi Seva `/users/tts/` contract while staying generic).
 */
export function createGoogleTTSFetcher(config: GoogleTTSFetcherConfig): VoiceSynthesizeFn {
  const fetchFn = config.fetchImpl ?? fetch;
  const sampleRateHertz = config.sampleRateHertz ?? 24000;
  const audioEncoding = config.audioEncoding ?? 'MP3';

  return async (request) => {
    const gender: VoiceGender = request.voiceGender ?? 'MALE';
    const voice = resolveVoiceEntry(request.languageCode, gender, config.voiceMap);
    const speakingRate = request.speakingRate ?? voice.defaultSpeakingRate ?? 1.0;

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...config.headers,
    };
    if (config.getAuthToken) {
      const token = await config.getAuthToken();
      if (token) headers['Authorization'] = `Bearer ${token}`;
    }

    const body = {
      text: request.text,
      language_code: voice.languageCode,
      voice_name: voice.voiceName,
      sample_rate_hertz: sampleRateHertz,
      speaking_rate: speakingRate,
      pitch: request.pitch ?? 0,
      volume_gain_db: request.volumeGainDb ?? 0,
      audio_encoding: audioEncoding,
    };

    const res = await fetchFn(config.endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: request.signal,
    });

    if (!res.ok) {
      throw new Error(`[WalkLoom] Google TTS request failed (${res.status}).`);
    }

    const json = (await res.json()) as Record<string, unknown>;
    const audio = config.extractAudio
      ? config.extractAudio(json)
      : typeof json['data'] === 'string'
        ? (json['data'] as string)
        : typeof json['audioContent'] === 'string'
          ? (json['audioContent'] as string)
          : null;

    if (!audio) {
      throw new Error('[WalkLoom] No audio content returned from TTS endpoint.');
    }
    return audio;
  };
}
