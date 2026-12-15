import { estimateWordTimings, parseWebVTT } from './sentences';
import type {
  VoiceAdapter,
  VoiceCaptionCue,
  VoiceManifest,
  VoiceManifestClip,
  VoiceSpeakRequest,
} from './types';

function joinUrl(base: string | undefined, path: string): string {
  if (!base || /^https?:|^data:|^blob:|^\//i.test(path)) return path;
  return `${base.replace(/\/$/, '')}/${path.replace(/^\//, '')}`;
}

export function resolveManifestClip(
  manifest: VoiceManifest | null,
  tourId: string,
  stepId: string,
  lang: string,
): VoiceManifestClip | null {
  if (!manifest) return null;
  const exact = `${tourId}:${stepId}:${lang}`;
  if (manifest.clips[exact]) return manifest.clips[exact]!;

  const baseLang = lang.split('-')[0]!;
  for (const clip of Object.values(manifest.clips)) {
    if (
      clip.tourId === tourId &&
      clip.stepId === stepId &&
      (clip.lang === lang || clip.lang === baseLang || clip.lang.startsWith(`${baseLang}-`))
    ) {
      return clip;
    }
  }
  return (
    Object.values(manifest.clips).find((c) => c.tourId === tourId && c.stepId === stepId) ?? null
  );
}

/**
 * Provider B & C audio element player: plays build-time pre-generated clips or
 * live cloud TTS proxy audio, drives synced VTT/estimated captions, and reports
 * autoplay blocking (`NotAllowedError`).
 */
export class AudioElementVoiceAdapter implements VoiceAdapter {
  readonly name: 'audio' | 'live';
  private readonly fetcher?: VoiceSpeakRequest['callbacks'] extends never
    ? never
    : (req: Pick<VoiceSpeakRequest, 'tourId' | 'stepId' | 'text' | 'lang'>) => Promise<string>;

  private audio: HTMLAudioElement | null = null;
  private objectUrl: string | null = null;
  private muted = false;
  private rate = 1;
  private fallbackTimer: ReturnType<typeof setInterval> | null = null;

  constructor(
    mode: 'audio' | 'live' = 'audio',
    fetcher?: (
      req: Pick<VoiceSpeakRequest, 'tourId' | 'stepId' | 'text' | 'lang'>,
    ) => Promise<string>,
  ) {
    this.name = mode;
    this.fetcher = fetcher;
  }

  setRate(rate: number): void {
    this.rate = rate;
    if (this.audio) this.audio.playbackRate = rate;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.audio) this.audio.muted = muted;
  }

  pause(): void {
    this.audio?.pause();
  }

  resume(): void {
    if (!this.audio) return;
    void this.audio.play().catch((err) => {
      if ((err as { name?: string })?.name === 'NotAllowedError') {
        // Ignore; VoiceController handles click-to-resume when needed.
      }
    });
  }

  stop(): void {
    if (this.fallbackTimer !== null) {
      clearInterval(this.fallbackTimer);
      this.fallbackTimer = null;
    }
    if (this.audio) {
      this.audio.pause();
      this.audio.removeAttribute('src');
      this.audio = null;
    }
    if (this.objectUrl) {
      URL.revokeObjectURL?.(this.objectUrl);
      this.objectUrl = null;
    }
  }

  async speak(request: VoiceSpeakRequest): Promise<void> {
    this.stop();
    let src = request.audioUrl;
    if (!src && this.fetcher) {
      src = await this.fetcher({
        tourId: request.tourId,
        stepId: request.stepId,
        text: request.text,
        lang: request.lang,
      });
      if (src.startsWith('blob:')) this.objectUrl = src;
    }

    if (!src || request.signal.aborted) {
      throw new Error('[WalkLoom] No audio URL resolved for voice step.');
    }

    const audio = new Audio(src);
    audio.playbackRate = request.rate || this.rate;
    audio.muted = this.muted;
    audio.volume = request.volume;
    this.audio = audio;

    const cues = request.cues?.length ? request.cues : null;
    const words = estimateWordTimings(request.text, 165, audio.playbackRate);

    const syncCaptions = () => {
      const ms = audio.currentTime * 1000;
      if (cues) {
        const active = cues.find((c) => ms >= c.startMs && ms <= c.endMs) ?? cues[0];
        if (active) request.callbacks.onCaption?.(active.text);
        return;
      }
      let idx = 0;
      for (let i = 0; i < words.length; i++) {
        if (ms >= words[i]!.startMs) idx = i;
      }
      request.callbacks.onCaption?.(request.text, idx);
    };

    request.callbacks.onCaption?.(cues?.[0]?.text ?? request.text, cues ? undefined : 0);

    await new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        if (this.fallbackTimer !== null) {
          clearInterval(this.fallbackTimer);
          this.fallbackTimer = null;
        }
      };

      request.signal.addEventListener(
        'abort',
        () => {
          cleanup();
          this.stop();
          resolve();
        },
        { once: true },
      );

      audio.addEventListener('timeupdate', syncCaptions);
      audio.addEventListener('play', () => request.callbacks.onStart?.());
      audio.addEventListener('pause', () => {
        if (!audio.ended) request.callbacks.onPause?.();
      });
      audio.addEventListener('ended', () => {
        cleanup();
        request.callbacks.onEnd?.();
        resolve();
      });
      audio.addEventListener('error', () => {
        cleanup();
        const err = new Error(`[WalkLoom] Failed to load audio: ${src}`);
        request.callbacks.onError?.(err);
        reject(err);
      });

      this.fallbackTimer = setInterval(syncCaptions, 180);

      void audio.play().catch((err: unknown) => {
        cleanup();
        const name = (err as { name?: string })?.name;
        if (name === 'NotAllowedError') {
          request.callbacks.onAutoplayBlocked?.();
          resolve();
          return;
        }
        const e = err instanceof Error ? err : new Error(String(err));
        request.callbacks.onError?.(e);
        reject(e);
      });
    });
  }
}

export async function loadManifestFromSource(
  source: VoiceManifest | string | undefined,
): Promise<VoiceManifest | null> {
  if (!source) return null;
  if (typeof source !== 'string') return source;
  const res = await fetch(source);
  if (!res.ok) throw new Error(`[WalkLoom] Failed to load voice manifest (${res.status}).`);
  return (await res.json()) as VoiceManifest;
}

export async function resolveCuesForClip(
  clip: VoiceManifestClip,
  baseUrl?: string,
): Promise<VoiceCaptionCue[] | undefined> {
  if (clip.cues?.length) return clip.cues;
  if (!clip.vttUrl) return undefined;
  const res = await fetch(joinUrl(baseUrl, clip.vttUrl));
  if (!res.ok) return undefined;
  return parseWebVTT(await res.text());
}

export function resolveClipAudioUrl(clip: VoiceManifestClip, baseUrl?: string): string {
  return joinUrl(baseUrl, clip.audioUrl);
}
