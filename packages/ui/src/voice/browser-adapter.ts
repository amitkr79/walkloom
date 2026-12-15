import { estimateWordTimings, splitIntoSentences } from './sentences';
import type { VoiceAdapter, VoiceSpeakRequest } from './types';

function isAndroidUA(): boolean {
  return typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);
}

/**
 * Picks the best matching SpeechSynthesisVoice for a BCP-47 locale (`es-MX` → `es` → default)
 * and optional explicit `voiceName`.
 */
export function selectSpeechVoice(
  voices: readonly SpeechSynthesisVoice[],
  lang: string,
  voiceName?: string,
): SpeechSynthesisVoice | null {
  if (voices.length === 0) return null;
  if (voiceName) {
    const byName = voices.find((v) => v.name.toLowerCase() === voiceName.toLowerCase());
    if (byName) return byName;
  }
  const normalized = lang.toLowerCase();
  const base = normalized.split('-')[0]!;
  return (
    voices.find((v) => v.lang.toLowerCase() === normalized) ??
    voices.find(
      (v) => v.lang.toLowerCase().startsWith(`${base}-`) || v.lang.toLowerCase() === base,
    ) ??
    voices.find((v) => v.default) ??
    voices[0] ??
    null
  );
}

/**
 * Provider A: Browser Web Speech API adapter handling the five known engine quirks:
 * 1. Chrome ~15s cutoff -> sentence-by-sentence chaining
 * 2. Autoplay policy -> surfaces `onAutoplayBlocked` when blocked/unactivated
 * 3. Async `voiceschanged` -> resolves matching voice dynamically
 * 4. Unreliable `boundary` events -> fallback word-timing caption estimator
 * 5. Android pause/resume bug -> restarts cleanly at current sentence index
 */
export class BrowserVoiceAdapter implements VoiceAdapter {
  readonly name = 'browser' as const;

  private readonly restartOnResumeOption?: boolean;
  private readonly wordsPerMinute: number;

  private activeRequest: VoiceSpeakRequest | null = null;
  private sentences: string[] = [];
  private sentenceIndex = 0;
  private paused = false;
  private rate = 1;
  private muted = false;
  private runToken = 0;
  private captionTimers: Array<ReturnType<typeof setTimeout>> = [];
  private boundarySeen = false;
  private currentUtteranceResolve: ((outcome: 'next' | 'abort' | 'blocked') => void) | null = null;
  private finishSpeakPromise: (() => void) | null = null;

  constructor(options: { restartOnResume?: boolean; wordsPerMinute?: number } = {}) {
    this.restartOnResumeOption = options.restartOnResume;
    this.wordsPerMinute = options.wordsPerMinute ?? 165;
  }

  private get synth(): SpeechSynthesis | null {
    return typeof window !== 'undefined' && 'speechSynthesis' in window
      ? window.speechSynthesis
      : null;
  }

  setRate(rate: number): void {
    this.rate = rate;
    if (this.activeRequest) {
      this.activeRequest.rate = rate;
      if (!this.paused) this.restartFromCurrentSentence();
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted && this.activeRequest) {
      this.clearTimers();
      this.synth?.cancel();
    }
  }

  async speak(request: VoiceSpeakRequest): Promise<void> {
    this.stop();
    const synth = this.synth;
    if (!synth || typeof SpeechSynthesisUtterance === 'undefined') {
      request.callbacks.onCaption?.(request.text);
      request.callbacks.onError?.(
        new Error('[WalkLoom] Web Speech API is unavailable in this environment.'),
      );
      return;
    }

    this.activeRequest = request;
    this.rate = request.rate;
    this.sentences = splitIntoSentences(request.text);
    this.sentenceIndex = 0;
    this.paused = false;

    if (this.sentences.length === 0) {
      request.callbacks.onEnd?.();
      return;
    }

    if (request.signal.aborted) return;
    request.signal.addEventListener('abort', () => this.stop(), { once: true });

    await this.waitForVoicesReady(synth);
    if (request.signal.aborted || this.activeRequest !== request) return;

    request.callbacks.onStart?.();
    await new Promise<void>((resolve) => {
      this.finishSpeakPromise = resolve;
      void this.playQueue(++this.runToken);
    });
  }

  pause(): void {
    if (!this.activeRequest || this.paused) return;
    this.paused = true;
    this.clearTimers();
    const restartMode = this.restartOnResumeOption ?? isAndroidUA();
    if (restartMode) {
      this.runToken++;
      this.currentUtteranceResolve?.('abort');
      this.currentUtteranceResolve = null;
      this.synth?.cancel();
    } else {
      this.synth?.pause();
    }
    this.activeRequest.callbacks.onPause?.();
  }

  resume(): void {
    if (!this.activeRequest || !this.paused) return;
    this.paused = false;
    const restartMode = this.restartOnResumeOption ?? isAndroidUA();
    if (restartMode) {
      this.restartFromCurrentSentence();
    } else {
      this.synth?.resume();
    }
    this.activeRequest.callbacks.onStart?.();
  }

  stop(): void {
    this.runToken++;
    this.clearTimers();
    this.paused = false;
    this.currentUtteranceResolve?.('abort');
    this.currentUtteranceResolve = null;
    this.activeRequest = null;
    this.sentences = [];
    this.sentenceIndex = 0;
    this.synth?.cancel();
    this.finishSpeakPromise?.();
    this.finishSpeakPromise = null;
  }

  private restartFromCurrentSentence(): void {
    this.clearTimers();
    this.currentUtteranceResolve?.('abort');
    this.currentUtteranceResolve = null;
    this.synth?.cancel();
    void this.playQueue(++this.runToken);
  }

  private clearTimers(): void {
    for (const id of this.captionTimers.splice(0)) clearTimeout(id);
  }

  private waitForVoicesReady(synth: SpeechSynthesis): Promise<void> {
    if (synth.getVoices().length > 0) return Promise.resolve();
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        synth.removeEventListener?.('voiceschanged', finish);
        resolve();
      };
      synth.addEventListener?.('voiceschanged', finish, { once: true });
      const timer = setTimeout(finish, 300);
    });
  }

  private scheduleEstimatedCaptions(sentence: string, req: VoiceSpeakRequest, token: number): void {
    this.clearTimers();
    this.boundarySeen = false;
    const timings = estimateWordTimings(sentence, this.wordsPerMinute, this.rate);
    if (timings.length === 0) return;

    req.callbacks.onCaption?.(sentence, 0);
    for (let i = 1; i < timings.length; i++) {
      const t = setTimeout(() => {
        if (token !== this.runToken || this.boundarySeen || this.paused) return;
        req.callbacks.onCaption?.(sentence, i);
      }, timings[i]!.startMs);
      this.captionTimers.push(t);
    }
  }

  private async playQueue(token: number): Promise<void> {
    const synth = this.synth;
    const req = this.activeRequest;
    if (!synth || !req) return;

    while (this.sentenceIndex < this.sentences.length) {
      if (token !== this.runToken || req.signal.aborted || this.paused) return;
      const sentence = this.sentences[this.sentenceIndex]!;

      const finished = await new Promise<'next' | 'abort' | 'blocked'>((resolve) => {
        let settled = false;
        const finishUtt = (outcome: 'next' | 'abort' | 'blocked') => {
          if (settled) return;
          settled = true;
          if (this.currentUtteranceResolve === finishUtt) {
            this.currentUtteranceResolve = null;
          }
          resolve(outcome);
        };
        this.currentUtteranceResolve = finishUtt;

        const utt = new SpeechSynthesisUtterance(sentence);
        utt.lang = req.lang;
        utt.rate = this.rate;
        utt.pitch = req.pitch;
        utt.volume = this.muted ? 0 : req.volume;

        const chosen = selectSpeechVoice(synth.getVoices(), req.lang, req.voiceName);
        if (chosen) utt.voice = chosen;

        this.scheduleEstimatedCaptions(sentence, req, token);

        utt.onboundary = (e) => {
          if (token !== this.runToken) return;
          if (e.name === 'word') {
            this.boundarySeen = true;
            const prefix = sentence.slice(0, e.charIndex).trim();
            const wordIndex = prefix ? prefix.split(/\s+/).length : 0;
            req.callbacks.onCaption?.(sentence, wordIndex);
          }
        };

        utt.onend = () => {
          this.clearTimers();
          finishUtt(token === this.runToken ? 'next' : 'abort');
        };

        utt.onerror = (ev) => {
          this.clearTimers();
          const code = (ev as SpeechSynthesisErrorEvent).error;
          if (code === 'not-allowed' || code === 'audio-busy') {
            req.callbacks.onAutoplayBlocked?.();
            finishUtt('blocked');
            return;
          }
          if (code === 'interrupted' || code === 'canceled') {
            finishUtt('abort');
            return;
          }
          req.callbacks.onError?.(
            new Error(`[WalkLoom] Speech synthesis error: ${code ?? 'unknown'}`),
          );
          finishUtt('abort');
        };

        try {
          synth.speak(utt);
        } catch (err) {
          this.clearTimers();
          req.callbacks.onError?.(err instanceof Error ? err : new Error(String(err)));
          finishUtt('abort');
        }
      });

      if (finished === 'blocked') {
        this.finishSpeakPromise?.();
        this.finishSpeakPromise = null;
        return;
      }
      if (finished === 'abort') {
        if (token === this.runToken) {
          this.finishSpeakPromise?.();
          this.finishSpeakPromise = null;
        }
        return;
      }
      if (token !== this.runToken) {
        return;
      }
      this.sentenceIndex++;
    }

    if (token === this.runToken && !req.signal.aborted) {
      req.callbacks.onEnd?.();
      this.finishSpeakPromise?.();
      this.finishSpeakPromise = null;
    }
  }
}
