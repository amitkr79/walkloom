/**
 * Zero-dependency Voice-In adapter (`Mic -> NavigatorRuntime.ask()`).
 *
 * Provides a native browser `SpeechRecognition` / `webkitSpeechRecognition`
 * adapter plus a small `VoiceInputAdapter` contract so React Native apps can
 * plug in `@react-native-voice/voice`, `expo-speech-recognition`, or Whisper.
 */

export interface VoiceInputResult {
  transcript: string;
  isFinal: boolean;
  /** Detected script language code (`'hi'`, `'bn'`, `'ta'`, `'ar'`, etc.) or `null`. */
  detectedLang: string | null;
}

export interface VoiceInputCallbacks {
  onResult: (result: VoiceInputResult) => void;
  onError?: (error: Error) => void;
  onEnd?: () => void;
}

export interface VoiceInputAdapter {
  isSupported(): boolean;
  start(callbacks: VoiceInputCallbacks, options?: { lang?: string }): void | Promise<void>;
  stop(): void | Promise<void>;
  cancel(): void | Promise<void>;
}

const SCRIPT_PATTERNS: ReadonlyArray<[RegExp, string]> = [
  [/[\u0900-\u097F]/, 'hi'],
  [/[\u0980-\u09FF]/, 'bn'],
  [/[\u0B80-\u0BFF]/, 'ta'],
  [/[\u0C00-\u0C7F]/, 'te'],
  [/[\u0C80-\u0CFF]/, 'kn'],
  [/[\u0A80-\u0AFF]/, 'gu'],
  [/[\u0A00-\u0A7F]/, 'pa'],
  [/[\u0D00-\u0D7F]/, 'ml'],
  [/[\u0600-\u06FF]/, 'ar'],
];

/** Infers language code from Unicode script ranges in a spoken transcript. */
export function detectInputLanguage(text: string): string | null {
  for (const [re, code] of SCRIPT_PATTERNS) {
    if (re.test(text)) return code;
  }
  return null;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0?: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex?: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionInstanceLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onerror: ((e: { error?: string; message?: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstanceLike;

export interface BrowserVoiceInputOptions {
  /** Default BCP-47 locale (e.g. `'en-IN'`, `'hi-IN'`, `'es-ES'`). */
  lang?: string;
  /** Emit interim partial transcripts while speaking. Default `true`. */
  interimResults?: boolean;
  /** Optional constructor override (for tests or custom polyfills). */
  SpeechRecognition?: SpeechRecognitionCtor | null;
}

function resolveSpeechRecognitionCtor(
  override?: SpeechRecognitionCtor | null,
): SpeechRecognitionCtor | null {
  if (override !== undefined) return override;
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/**
 * Browser Web Speech API voice-input adapter. Safely reports
 * `isSupported() === false` in SSR, React Native, or unsupported browsers.
 */
export function createBrowserVoiceInput(options: BrowserVoiceInputOptions = {}): VoiceInputAdapter {
  const { lang = 'en-US', interimResults = true } = options;
  let active: SpeechRecognitionInstanceLike | null = null;

  return {
    isSupported() {
      return resolveSpeechRecognitionCtor(options.SpeechRecognition) !== null;
    },

    start(callbacks, startOpts) {
      const Ctor = resolveSpeechRecognitionCtor(options.SpeechRecognition);
      if (!Ctor) {
        callbacks.onError?.(new Error('[WalkLoom] SpeechRecognition is not supported here.'));
        return;
      }

      if (active) {
        try {
          active.abort();
        } catch {
          // Ignore abort errors on already-stopped sessions.
        }
      }

      const rec = new Ctor();
      rec.lang = startOpts?.lang ?? lang;
      rec.interimResults = interimResults;
      rec.continuous = false;

      rec.onresult = (event) => {
        const idx = event.resultIndex ?? 0;
        const result = event.results[idx];
        const transcript = result?.[0]?.transcript?.trim() ?? '';
        if (!transcript) return;
        callbacks.onResult({
          transcript,
          isFinal: Boolean(result?.isFinal),
          detectedLang: detectInputLanguage(transcript),
        });
      };

      rec.onerror = (err) => {
        callbacks.onError?.(
          new Error(`[WalkLoom] Voice input error: ${err.error ?? err.message ?? 'unknown'}`),
        );
      };

      rec.onend = () => {
        if (active === rec) active = null;
        callbacks.onEnd?.();
      };

      active = rec;
      rec.start();
    },

    stop() {
      active?.stop();
    },

    cancel() {
      const rec = active;
      active = null;
      rec?.abort();
    },
  };
}

export interface VoiceInputNavigatorLike {
  ask(query: string): Promise<unknown>;
}

/**
 * Connects a `VoiceInputAdapter` directly to a `NavigatorRuntime`: final
 * spoken transcripts automatically call `navigator.ask(transcript)`.
 */
export function wireVoiceInputToNavigator(
  adapter: VoiceInputAdapter,
  navigator: VoiceInputNavigatorLike,
  options: {
    lang?: string;
    onPartial?: (transcript: string, detectedLang: string | null) => void;
    onFinal?: (transcript: string, detectedLang: string | null) => void;
    onError?: (error: Error) => void;
    onEnd?: () => void;
  } = {},
) {
  return {
    isSupported: () => adapter.isSupported(),
    start: () =>
      adapter.start(
        {
          onResult: ({ transcript, isFinal, detectedLang }) => {
            if (isFinal) {
              options.onFinal?.(transcript, detectedLang);
              void navigator.ask(transcript);
            } else {
              options.onPartial?.(transcript, detectedLang);
            }
          },
          onError: options.onError,
          onEnd: options.onEnd,
        },
        options.lang ? { lang: options.lang } : undefined,
      ),
    stop: () => adapter.stop(),
    cancel: () => adapter.cancel(),
  };
}
