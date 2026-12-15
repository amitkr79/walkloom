import { normalizeAction, type ResolvedStep, type WalkLoomEngine } from '@walkloom/core';
import {
  AudioElementVoiceAdapter,
  loadManifestFromSource,
  resolveClipAudioUrl,
  resolveCuesForClip,
  resolveManifestClip,
} from './audio-adapter';
import { BrowserVoiceAdapter } from './browser-adapter';
import { injectVoiceStyles } from './styles';
import type { VoiceAdapter, VoiceManifest, VoiceOptions, VoiceSpeakRequest } from './types';

export type VoiceStatus = 'idle' | 'speaking' | 'paused' | 'blocked';

function buildScript(step: ResolvedStep): string {
  const custom = step.config.voice?.script ?? step.config.data?.narration;
  if (typeof custom === 'string' && custom.trim()) return custom.trim();
  return [step.config.title, step.config.content].filter(Boolean).join('. ').trim();
}

/**
 * Attaches voice narration + live synced captions to any `WalkLoomEngine`.
 * Supports build-time pre-generated audio (`VoiceManifest`), live cloud TTS
 * proxy endpoints, and automatic fallback to Web Speech API (`BrowserVoiceAdapter`).
 */
export class VoiceController {
  private readonly engine: WalkLoomEngine;
  private readonly options: VoiceOptions;
  private readonly browserAdapter: BrowserVoiceAdapter;
  private readonly customAdapter: VoiceAdapter | null;
  private readonly disposers: Array<() => void> = [];

  private manifest: VoiceManifest | null = null;
  private manifestPromise: Promise<void> | null = null;
  private liveAdapter: AudioElementVoiceAdapter | null = null;
  private audioAdapter: AudioElementVoiceAdapter | null = null;
  private activeAdapter: VoiceAdapter | null = null;

  private root: HTMLElement | null = null;
  private captionText = '';
  private captionWordIndex: number | undefined = undefined;
  private captionsVisible: boolean;
  private status: VoiceStatus = 'idle';
  private muted = false;
  private rate: number;
  private currentStep: ResolvedStep | null = null;
  private stepAbort = new AbortController();
  private autoAdvanceTimer: ReturnType<typeof setInterval> | null = null;
  private autoAdvanceRemainingMs: number | null = null;
  private destroyed = false;

  constructor(engine: WalkLoomEngine, options: VoiceOptions = {}) {
    this.engine = engine;
    this.options = options;
    this.rate = options.rate ?? 1;
    this.captionsVisible = options.captions !== false;
    this.browserAdapter = new BrowserVoiceAdapter({
      restartOnResume: options.restartOnResume,
      wordsPerMinute: options.wordsPerMinute,
    });
    this.customAdapter =
      options.provider && typeof options.provider === 'object' ? options.provider : null;

    if (options.manifest && typeof options.manifest !== 'string') {
      this.manifest = options.manifest;
    } else if (typeof options.manifest === 'string' && typeof fetch === 'function') {
      this.manifestPromise = loadManifestFromSource(options.manifest)
        .then((m) => {
          this.manifest = m;
        })
        .catch(() => {
          this.manifest = null;
        });
    }

    if (options.endpoint) {
      const endpoint = options.endpoint;
      this.liveAdapter = new AudioElementVoiceAdapter('live', async (req) => {
        if (typeof endpoint === 'function') {
          const out = await endpoint(req);
          if (typeof out === 'string') return out;
          const blob = out instanceof Blob ? out : new Blob([out], { type: 'audio/mpeg' });
          return URL.createObjectURL(blob);
        }
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(req),
        });
        if (!res.ok) throw new Error(`[WalkLoom] Live TTS endpoint failed (${res.status}).`);
        const ct = res.headers.get('content-type') ?? '';
        if (ct.includes('application/json')) {
          const data = (await res.json()) as { url?: string };
          if (data.url) return data.url;
        }
        const blob = await res.blob();
        return URL.createObjectURL(blob);
      });
    }

    if (typeof document !== 'undefined') {
      injectVoiceStyles(options.nonce);
      this.bindEngine();
    }
  }

  getStatus(): VoiceStatus {
    return this.status;
  }

  getCaptionState(): { text: string; wordIndex?: number; visible: boolean } {
    return {
      text: this.captionText,
      wordIndex: this.captionWordIndex,
      visible: this.captionsVisible,
    };
  }

  getAutoAdvanceRemainingMs(): number | null {
    return this.autoAdvanceRemainingMs;
  }

  cancelAutoAdvance(): void {
    if (this.clearAutoAdvance()) {
      this.render();
    }
  }

  getElement(): HTMLElement | null {
    return this.root;
  }

  async speakStep(step: ResolvedStep = this.engine.currentStep!): Promise<void> {
    if (this.destroyed || !step) return;
    this.stopCurrent();
    this.currentStep = step;

    const text = buildScript(step);
    if (!text) return;

    if (this.manifestPromise) await this.manifestPromise;
    if (this.destroyed || this.engine.currentStep !== step) return;

    const controller = new AbortController();
    this.stepAbort = controller;

    const lang =
      step.config.voice?.lang ||
      this.options.lang ||
      this.engine.getConfig().locale?.language ||
      (typeof document !== 'undefined' ? document.documentElement.lang : '') ||
      'en-US';

    this.captionText = text;
    this.captionWordIndex = undefined;
    this.render();

    const mode = typeof this.options.provider === 'string' ? this.options.provider : 'auto';
    const tourId = this.engine.getState().id;
    const clip = resolveManifestClip(this.manifest, tourId, step.id, lang);
    const directAudioUrl = step.config.voice?.url;
    const audioUrl =
      directAudioUrl ?? (clip ? resolveClipAudioUrl(clip, this.options.baseUrl) : undefined);
    const cues = clip
      ? await resolveCuesForClip(clip, this.options.baseUrl).catch(() => undefined)
      : undefined;

    if (controller.signal.aborted || this.destroyed) return;

    const baseRequest: VoiceSpeakRequest = {
      tourId,
      stepId: step.id,
      text,
      lang,
      voiceName: step.config.voice?.voice ?? this.options.voiceName,
      rate: this.rate,
      pitch: this.options.pitch ?? 1,
      volume: this.muted ? 0 : 1,
      audioUrl,
      cues,
      signal: controller.signal,
      callbacks: {
        onStart: () => {
          if (controller.signal.aborted) return;
          this.status = 'speaking';
          this.render();
        },
        onPause: () => {
          if (controller.signal.aborted) return;
          this.status = 'paused';
          this.render();
        },
        onCaption: (caption, wordIdx) => {
          if (controller.signal.aborted) return;
          this.captionText = caption;
          this.captionWordIndex = wordIdx;
          this.renderCaptionOnly();
        },
        onAutoplayBlocked: () => {
          if (controller.signal.aborted) return;
          this.status = 'blocked';
          this.render();
          this.options.onAutoplayBlocked?.();
        },
        onEnd: () => {
          if (controller.signal.aborted) return;
          this.status = 'idle';
          this.startAutoAdvance(step);
          this.render();
        },
        onError: (err) => {
          if (controller.signal.aborted) return;
          this.options.onError?.(err);
        },
      },
    };

    if (this.customAdapter) {
      this.activeAdapter = this.customAdapter;
      await this.customAdapter.speak(baseRequest);
      return;
    }

    if ((mode === 'auto' || mode === 'audio') && audioUrl) {
      try {
        this.audioAdapter ??= new AudioElementVoiceAdapter('audio');
        this.activeAdapter = this.audioAdapter;
        await this.audioAdapter.speak(baseRequest);
        return;
      } catch (err) {
        if (mode === 'audio' || controller.signal.aborted) return;
        this.options.onError?.(err instanceof Error ? err : new Error(String(err)));
      }
    }

    if ((mode === 'auto' || mode === 'live') && this.liveAdapter) {
      try {
        this.activeAdapter = this.liveAdapter;
        await this.liveAdapter.speak(baseRequest);
        return;
      } catch (err) {
        if (mode === 'live' || controller.signal.aborted) return;
        this.options.onError?.(err instanceof Error ? err : new Error(String(err)));
      }
    }

    if (mode !== 'audio' && mode !== 'live') {
      this.activeAdapter = this.browserAdapter;
      await this.browserAdapter.speak(baseRequest);
    }
  }

  pause(): void {
    this.clearAutoAdvance();
    this.activeAdapter?.pause();
    if (this.status === 'speaking') {
      this.status = 'paused';
      this.render();
    }
  }

  resumeOrPlay(): void {
    if (this.status === 'paused') {
      this.activeAdapter?.resume();
      this.status = 'speaking';
      this.render();
      return;
    }
    const step = this.currentStep ?? this.engine.currentStep;
    if (step) void this.speakStep(step);
  }

  toggleMute(): void {
    this.muted = !this.muted;
    this.activeAdapter?.setMuted?.(this.muted);
    this.render();
  }

  toggleCaptions(): void {
    this.captionsVisible = !this.captionsVisible;
    this.render();
  }

  cycleRate(): void {
    const next = this.rate >= 1.5 ? 1 : Number((this.rate + 0.25).toFixed(2));
    this.rate = next;
    this.activeAdapter?.setRate?.(next);
    this.render();
  }

  stopCurrent(): void {
    this.clearAutoAdvance();
    this.stepAbort.abort();
    this.activeAdapter?.stop();
    this.activeAdapter = null;
    this.status = 'idle';
  }

  private clearAutoAdvance(): boolean {
    const hadCountdown = this.autoAdvanceTimer !== null || this.autoAdvanceRemainingMs !== null;
    if (this.autoAdvanceTimer !== null) {
      clearInterval(this.autoAdvanceTimer);
      this.autoAdvanceTimer = null;
    }
    this.autoAdvanceRemainingMs = null;
    return hadCountdown;
  }

  private startAutoAdvance(step: ResolvedStep): void {
    this.clearAutoAdvance();
    const cfg = this.options.autoAdvance;
    if (!cfg || this.destroyed || this.engine.currentStep !== step) return;
    if (normalizeAction(step.config.action)) return;

    const delayMs = typeof cfg === 'object' ? Math.max(0, cfg.delayMs ?? 2000) : 2000;
    if (delayMs === 0) {
      void this.engine.next();
      return;
    }

    this.autoAdvanceRemainingMs = delayMs;
    let lastShownSec = Math.ceil(delayMs / 1000);
    this.autoAdvanceTimer = setInterval(() => {
      if (this.destroyed || this.engine.currentStep !== step) {
        this.clearAutoAdvance();
        return;
      }
      const nextMs = Math.max(0, (this.autoAdvanceRemainingMs ?? 0) - 250);
      this.autoAdvanceRemainingMs = nextMs;
      const nextSec = Math.ceil(nextMs / 1000);
      if (nextMs <= 0) {
        this.clearAutoAdvance();
        void this.engine.next();
        return;
      }
      if (nextSec !== lastShownSec) {
        lastShownSec = nextSec;
        this.render();
      }
    }, 250);
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.stopCurrent();
    for (const off of this.disposers.splice(0)) off();
    this.removeRoot();
  }

  private bindEngine(): void {
    this.disposers.push(
      this.engine.on('step:show', ({ step }) => {
        this.currentStep = step;
        if (this.options.autoPlay === false) {
          this.captionText = buildScript(step);
          this.status = 'idle';
          this.render();
          return;
        }
        void this.speakStep(step);
      }),
      this.engine.on('step:update', ({ step }) => {
        if (this.currentStep === step) {
          void this.speakStep(step);
        }
      }),
      this.engine.on('step:hide', () => {
        this.stopCurrent();
      }),
      this.engine.on('tour:complete', () => {
        this.stopCurrent();
        this.removeRoot();
      }),
      this.engine.on('tour:skip', () => {
        this.stopCurrent();
        this.removeRoot();
      }),
      this.engine.on('tour:stop', () => {
        this.stopCurrent();
        this.removeRoot();
      }),
      this.engine.on('tour:destroy', () => this.destroy()),
    );

    const onVisibility = () => {
      if (document.hidden && this.status === 'speaking') this.pause();
    };
    document.addEventListener('visibilitychange', onVisibility);
    this.disposers.push(() => document.removeEventListener('visibilitychange', onVisibility));
  }

  private ensureRoot(): HTMLElement {
    const pos = this.options.position ?? 'bottom-center';
    if (!this.root) {
      this.root = document.createElement('div');
      this.root.className = `walkloom-voice walkloom-voice--${pos}`;
      this.root.setAttribute('role', 'region');
      this.root.setAttribute('aria-label', 'Tour voice narration');
      if (this.options.isRtl) this.root.dir = 'rtl';
      (this.options.container ?? document.body).appendChild(this.root);
    }
    return this.root;
  }

  private removeRoot(): void {
    this.root?.remove();
    this.root = null;
  }

  private renderCaptionOnly(): void {
    const box = this.root?.querySelector<HTMLElement>('.walkloom-voice__captions');
    if (!box) {
      this.render();
      return;
    }
    this.populateCaptions(box);
  }

  private populateCaptions(box: HTMLElement): void {
    box.innerHTML = '';
    const words = this.captionText.trim().split(/\s+/).filter(Boolean);
    if (this.captionWordIndex === undefined || words.length === 0) {
      box.textContent = this.captionText;
      return;
    }
    words.forEach((word, i) => {
      if (i > 0) box.appendChild(document.createTextNode(' '));
      const span = document.createElement('span');
      span.textContent = word;
      if (i === this.captionWordIndex) span.className = 'walkloom-voice__word--active';
      box.appendChild(span);
    });
  }

  private render(): void {
    if (this.destroyed || typeof document === 'undefined') return;
    if (!this.engine.isActive && !this.currentStep) return;

    const root = this.ensureRoot();
    root.innerHTML = '';

    const bar = document.createElement('div');
    bar.className = 'walkloom-voice__bar';

    const controls = document.createElement('div');
    controls.className = 'walkloom-voice__controls';

    const primaryBtn = document.createElement('button');
    primaryBtn.type = 'button';
    primaryBtn.dataset.voiceAction = 'toggle';
    if (this.status === 'speaking') {
      primaryBtn.className = 'walkloom-voice__btn';
      primaryBtn.textContent = 'Pause';
      primaryBtn.addEventListener('click', () => this.pause());
    } else {
      primaryBtn.className = 'walkloom-voice__btn walkloom-voice__btn--primary';
      primaryBtn.textContent =
        this.status === 'blocked' || this.status === 'idle' ? 'Play narration' : 'Resume';
      primaryBtn.addEventListener('click', () => this.resumeOrPlay());
    }

    const muteBtn = document.createElement('button');
    muteBtn.type = 'button';
    muteBtn.className = 'walkloom-voice__btn';
    muteBtn.dataset.voiceAction = 'mute';
    muteBtn.textContent = this.muted ? 'Unmute' : 'Mute';
    muteBtn.setAttribute('aria-pressed', String(this.muted));
    muteBtn.addEventListener('click', () => this.toggleMute());

    const capBtn = document.createElement('button');
    capBtn.type = 'button';
    capBtn.className = 'walkloom-voice__btn';
    capBtn.dataset.voiceAction = 'captions';
    capBtn.textContent = this.captionsVisible ? 'Hide captions' : 'Captions';
    capBtn.setAttribute('aria-pressed', String(this.captionsVisible));
    capBtn.addEventListener('click', () => this.toggleCaptions());

    const rateBtn = document.createElement('button');
    rateBtn.type = 'button';
    rateBtn.className = 'walkloom-voice__btn';
    rateBtn.dataset.voiceAction = 'rate';
    rateBtn.textContent = `${this.rate}x`;
    rateBtn.setAttribute('aria-label', 'Narration speed');
    rateBtn.addEventListener('click', () => this.cycleRate());

    const status = document.createElement('span');
    status.className = 'walkloom-voice__status';
    if (this.autoAdvanceRemainingMs !== null) {
      status.dataset.voiceCountdown = 'true';
      status.setAttribute('aria-live', 'polite');
      const sec = Math.max(1, Math.ceil(this.autoAdvanceRemainingMs / 1000));
      status.textContent = `Next in ${sec}s`;
    } else {
      status.textContent =
        this.status === 'blocked'
          ? 'Click Play narration to enable audio'
          : this.status === 'speaking'
            ? 'Speaking'
            : this.status === 'paused'
              ? 'Paused'
              : 'Ready';
    }

    controls.append(primaryBtn, muteBtn, capBtn, rateBtn, status);
    if (this.autoAdvanceRemainingMs !== null) {
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'walkloom-voice__btn walkloom-voice__cancel';
      cancelBtn.dataset.voiceAction = 'cancel-advance';
      cancelBtn.textContent = 'Cancel';
      cancelBtn.setAttribute('aria-label', 'Cancel auto-advance');
      cancelBtn.addEventListener('click', () => this.cancelAutoAdvance());
      controls.appendChild(cancelBtn);
    }
    bar.appendChild(controls);

    if (this.captionsVisible && this.captionText) {
      const capBox = document.createElement('div');
      capBox.className = 'walkloom-voice__captions';
      capBox.setAttribute('aria-live', 'off');
      this.populateCaptions(capBox);
      bar.appendChild(capBox);
    }

    root.appendChild(bar);
  }
}

export function attachVoice(engine: WalkLoomEngine, options: VoiceOptions = {}): VoiceController {
  return new VoiceController(engine, options);
}
