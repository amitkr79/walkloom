export type VoiceProviderMode = 'auto' | 'browser' | 'audio' | 'live';

export interface VoiceCaptionCue {
  startMs: number;
  endMs: number;
  text: string;
}

export interface VoiceManifestClip {
  key: string;
  tourId: string;
  stepId: string;
  lang: string;
  hash: string;
  audioUrl: string;
  vttUrl?: string;
  durationMs?: number;
  cues?: VoiceCaptionCue[];
}

export interface VoiceManifest {
  version: 1;
  generatedAt: string;
  provider: string;
  voice?: string;
  clips: Record<string, VoiceManifestClip>;
}

export interface VoiceSpeakCallbacks {
  onCaption?: (text: string, activeWordIndex?: number) => void;
  onStart?: () => void;
  onPause?: () => void;
  onEnd?: () => void;
  onAutoplayBlocked?: () => void;
  onError?: (err: Error) => void;
}

export interface VoiceSpeakRequest {
  tourId: string;
  stepId: string;
  text: string;
  lang: string;
  voiceName?: string;
  rate: number;
  pitch: number;
  volume: number;
  audioUrl?: string;
  cues?: VoiceCaptionCue[];
  signal: AbortSignal;
  callbacks: VoiceSpeakCallbacks;
}

export interface VoiceAdapter {
  readonly name: 'browser' | 'audio' | 'live';
  speak(request: VoiceSpeakRequest): Promise<void>;
  pause(): void;
  resume(): void;
  stop(): void;
  setRate?(rate: number): void;
  setMuted?(muted: boolean): void;
}

export interface VoiceOptions {
  /** Provider selection (default `'auto'`: audio manifest/step URL -> live endpoint -> browser Web Speech). */
  provider?: VoiceProviderMode | VoiceAdapter;
  /** Pre-generated build-time manifest (`walkloom voice`) or URL to `voice.manifest.json`. */
  manifest?: VoiceManifest | string;
  /** Base URL prepended to relative `audioUrl` / `vttUrl` entries in `manifest`. */
  baseUrl?: string;
  /** Opt-in Provider C live cloud TTS proxy endpoint or fetcher function. */
  endpoint?:
    | string
    | ((
        req: Pick<VoiceSpeakRequest, 'tourId' | 'stepId' | 'text' | 'lang'>,
      ) => Promise<string | Blob | ArrayBuffer>);
  /** Locale override (defaults to engine `locale.language` or document language). */
  lang?: string;
  /** Preferred voice name/id passed to Web Speech or custom providers. */
  voiceName?: string;
  /** Playback rate (default 1.0). */
  rate?: number;
  /** Speech pitch for browser TTS (default 1.0). */
  pitch?: number;
  /** Auto-start speaking on each step (default true; shows "Play narration" if blocked). */
  autoPlay?: boolean;
  /** Advance to the next step automatically after narration ends with a visible cancellable countdown. */
  autoAdvance?: boolean | { delayMs?: number };
  /** Show synced captions UI bar (default true). */
  captions?: boolean;
  /** Force sentence restart on resume instead of native `speechSynthesis.resume()`. */
  restartOnResume?: boolean;
  /** Estimated words per minute for fallback caption timing when boundary events omit (default 165). */
  wordsPerMinute?: number;
  /** Mount host for the caption bar (default `document.body`). */
  container?: HTMLElement;
  position?: 'bottom-center' | 'bottom-left' | 'bottom-right' | 'top-center';
  isRtl?: boolean;
  nonce?: string;
  onAutoplayBlocked?: () => void;
  onError?: (err: Error) => void;
}
