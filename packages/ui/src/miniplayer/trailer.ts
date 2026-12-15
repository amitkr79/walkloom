import type { WalkLoomEngine } from '@walkloom/core';
import { injectMiniPlayerStyles } from './styles';

export interface TrailerOptions {
  /** Beat duration when a step doesn't specify `autoAdvanceDelay` or `estimatedSeconds` (default 3500ms). */
  defaultBeatMs?: number;
  /** Target total cap in ms (default 20000ms); per-beat delays stay compact. */
  maxTotalMs?: number;
  /** Label for the prominent skip button (default `'Skip intro'`). */
  skipLabel?: string;
  /** Host container for the trailer bar (default `document.body`). */
  container?: HTMLElement;
  /** Optional interactive tour to start right after skipping or finishing the trailer. */
  handoffTo?: WalkLoomEngine;
  /** Callback invoked when handing off after trailer finish or `'Skip intro'`. */
  onHandoff?: (reason: 'finished' | 'skipped') => void | Promise<void>;
  /** CSP nonce applied to injected styles. */
  nonce?: string;
}

/**
 * Orchestrates a 10–20s auto-playing launch teaser (designed for `pack: 'trailer'`)
 * with play/pause control, scrubber readout, prominent "Skip intro" button, and
 * seamless handoff into the interactive tour.
 */
export class TrailerPlayer {
  private readonly engine: WalkLoomEngine;
  private readonly options: TrailerOptions;
  private readonly disposers: Array<() => void> = [];

  private bar: HTMLElement | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private playing = false;
  private paused = false;
  private handedOff = false;
  private destroyed = false;

  constructor(engine: WalkLoomEngine, options: TrailerOptions = {}) {
    this.engine = engine;
    this.options = options;
    if (typeof document !== 'undefined') {
      injectMiniPlayerStyles(options.nonce);
      this.bind();
    }
  }

  async start(): Promise<void> {
    if (this.destroyed) return;
    this.handedOff = false;
    this.paused = false;
    this.playing = true;
    await this.engine.start();
  }

  pause(): void {
    this.paused = true;
    this.clearTimer();
    this.renderBar();
  }

  resume(): void {
    if (!this.playing || !this.paused || this.destroyed) return;
    this.paused = false;
    this.scheduleNextBeat();
    this.renderBar();
  }

  async skipIntro(): Promise<void> {
    if (this.destroyed || this.handedOff) return;
    this.clearTimer();
    this.playing = false;
    await this.engine.skip('close');
    await this.handoff('skipped');
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.clearTimer();
    for (const off of this.disposers.splice(0)) off();
    this.bar?.remove();
    this.bar = null;
  }

  private bind(): void {
    this.disposers.push(
      this.engine.on('step:show', () => {
        this.playing = true;
        this.renderBar();
        if (!this.paused) this.scheduleNextBeat();
      }),
      this.engine.on('tour:complete', () => {
        this.clearTimer();
        this.playing = false;
        this.bar?.remove();
        this.bar = null;
        void this.handoff('finished');
      }),
      this.engine.on('tour:skip', () => {
        this.clearTimer();
        this.playing = false;
        this.bar?.remove();
        this.bar = null;
        void this.handoff('skipped');
      }),
      this.engine.on('tour:stop', () => {
        this.clearTimer();
        this.playing = false;
        this.bar?.remove();
        this.bar = null;
      }),
      this.engine.on('tour:destroy', () => this.destroy()),
    );
  }

  private beatDurationMs(): number {
    const state = this.engine.getState();
    const step = state.currentStep?.config;
    if (step?.autoAdvanceDelay !== undefined) return step.autoAdvanceDelay;
    if (step?.estimatedSeconds !== undefined) return step.estimatedSeconds * 1000;

    const total = Math.max(1, state.steps.length);
    const maxTotal = this.options.maxTotalMs ?? 20_000;
    const defaultBeat = this.options.defaultBeatMs ?? 3_500;
    return Math.min(defaultBeat, Math.max(800, Math.floor(maxTotal / total)));
  }

  private scheduleNextBeat(): void {
    this.clearTimer();
    if (!this.engine.isActive || this.paused || this.destroyed) return;
    const ms = this.beatDurationMs();
    this.timer = setTimeout(() => {
      if (!this.engine.isActive || this.paused || this.destroyed) return;
      void this.engine.next({ force: true });
    }, ms);
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private async handoff(reason: 'finished' | 'skipped'): Promise<void> {
    if (this.handedOff || this.destroyed) return;
    this.handedOff = true;
    await this.options.onHandoff?.(reason);
    if (this.options.handoffTo && !this.options.handoffTo.isActive) {
      await this.options.handoffTo.start(0, { ignorePersistence: true });
    }
  }

  private renderBar(): void {
    if (!this.engine.isActive || this.destroyed) return;
    const state = this.engine.getState();
    const total = Math.max(1, state.steps.length);
    const current = Math.max(0, state.currentStepIndex);

    if (!this.bar) {
      this.bar = document.createElement('div');
      this.bar.className =
        'walkloom-miniplayer walkloom-miniplayer--bottom-center walkloom-trailer-controls';
      this.bar.setAttribute('role', 'region');
      this.bar.setAttribute('aria-label', 'Product trailer controls');
      (this.options.container ?? document.body).appendChild(this.bar);
    }

    this.bar.innerHTML = '';
    const card = document.createElement('div');
    card.className = 'walkloom-miniplayer__bar';

    const head = document.createElement('div');
    head.className = 'walkloom-miniplayer__head';

    const meta = document.createElement('span');
    meta.className = 'walkloom-miniplayer__meta';
    meta.textContent = `Preview ${current + 1}/${total}`;

    const controls = document.createElement('div');
    controls.className = 'walkloom-miniplayer__controls';

    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'walkloom-miniplayer__btn';
    toggleBtn.dataset.action = this.paused ? 'play' : 'pause';
    toggleBtn.textContent = this.paused ? 'Play' : 'Pause';
    toggleBtn.addEventListener('click', () => (this.paused ? this.resume() : this.pause()));

    const skipBtn = document.createElement('button');
    skipBtn.type = 'button';
    skipBtn.className = 'walkloom-miniplayer__btn walkloom-miniplayer__btn--primary';
    skipBtn.dataset.action = 'skip-intro';
    skipBtn.textContent = this.options.skipLabel ?? 'Skip intro';
    skipBtn.addEventListener('click', () => void this.skipIntro());

    controls.append(toggleBtn, skipBtn);
    head.append(meta, controls);

    const ticks = document.createElement('div');
    ticks.className = 'walkloom-miniplayer__ticks';
    for (let i = 0; i < total; i++) {
      const tick = document.createElement('button');
      tick.type = 'button';
      tick.className = 'walkloom-miniplayer__tick';
      if (i < current) tick.classList.add('walkloom-miniplayer__tick--done');
      if (i === current) tick.classList.add('walkloom-miniplayer__tick--active');
      tick.setAttribute('aria-label', state.steps[i]?.config.title ?? `Scene ${i + 1}`);
      tick.addEventListener('click', () => {
        void this.engine.goTo(i);
      });
      ticks.appendChild(tick);
    }

    card.append(head, ticks);
    this.bar.appendChild(card);
  }
}

export function createTrailer(engine: WalkLoomEngine, options: TrailerOptions = {}): TrailerPlayer {
  return new TrailerPlayer(engine, options);
}
