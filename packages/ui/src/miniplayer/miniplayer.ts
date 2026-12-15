import {
  PersistenceManager,
  type StepConfig,
  type TourEndReason,
  type WalkLoomEngine,
  type TourProgressData,
} from '@walkloom/core';
import { injectMiniPlayerStyles } from './styles';
import type { ChapterGroup, MiniPlayerOptions } from './types';

const RING_RADIUS = 11;
const RING_CIRCUMFERENCE = 69.11503837897544; // 2 * Math.PI * RING_RADIUS
const DEFAULT_SECONDS_PER_STEP = 24;

function stepChapter(step: StepConfig): string | undefined {
  if (typeof step.chapter === 'string' && step.chapter.trim()) return step.chapter.trim();
  const dataChapter = step.data?.chapter;
  return typeof dataChapter === 'string' && dataChapter.trim() ? dataChapter.trim() : undefined;
}

function stepSeconds(step: StepConfig, fallback: number): number {
  if (typeof step.estimatedSeconds === 'number' && step.estimatedSeconds >= 0) {
    return step.estimatedSeconds;
  }
  const fromData = step.data?.estimatedSeconds;
  return typeof fromData === 'number' && fromData >= 0 ? fromData : fallback;
}

/** Groups contiguous steps with matching `chapter` labels into timeline chapters. */
export function deriveChapters(steps: readonly StepConfig[]): ChapterGroup[] {
  const groups: ChapterGroup[] = [];
  let current: ChapterGroup | null = null;
  let unlabelledCount = 0;

  for (let i = 0; i < steps.length; i++) {
    const title = stepChapter(steps[i]!);
    if (!title) {
      if (current) {
        current.endIndex = i;
        current.steps.push(i);
      } else {
        unlabelledCount++;
        current = {
          id: `chapter-${unlabelledCount}`,
          title: 'Overview',
          startIndex: i,
          endIndex: i,
          steps: [i],
        };
        groups.push(current);
      }
      continue;
    }

    if (current && current.title === title) {
      current.endIndex = i;
      current.steps.push(i);
    } else {
      current = {
        id: `chapter-${groups.length + 1}`,
        title,
        startIndex: i,
        endIndex: i,
        steps: [i],
      };
      groups.push(current);
    }
  }

  return groups;
}

/** Formats total/remaining duration upfront, e.g. `"2 min · 5 steps"`. */
export function formatExpectedTime(
  steps: readonly StepConfig[],
  secondsPerStep = DEFAULT_SECONDS_PER_STEP,
  fromIndex = 0,
): string {
  const remaining = steps.slice(Math.max(0, fromIndex));
  const totalSec = remaining.reduce((sum, s) => sum + stepSeconds(s, secondsPerStep), 0);
  const timePart =
    totalSec < 60
      ? `${Math.max(5, Math.round(totalSec))} sec`
      : `${Math.max(1, Math.round(totalSec / 60))} min`;
  const count = remaining.length;
  return `${timePart} · ${count} ${count === 1 ? 'step' : 'steps'}`;
}

export type MiniPlayerMode = 'hidden' | 'bar' | 'chip';

/**
 * Picture-in-Picture mini-player for `@walkloom/core`:
 * - Displays upfront duration estimate (`"2 min · 5 steps"`)
 * - Renders chapters + interactive timeline scrubber
 * - Provides 1-step rewind and collapse-to-chip with circular SVG progress ring
 * - Uses WalkLoom persistence so users can tap the floating chip to resume
 */
export class MiniPlayer {
  private readonly engine: WalkLoomEngine;
  private readonly options: MiniPlayerOptions;
  private readonly persistence: PersistenceManager | null;
  private readonly disposers: Array<() => void> = [];

  private root: HTMLElement | null = null;
  private mode: MiniPlayerMode = 'hidden';
  private resumeStepIndex = 0;
  private visitedSteps = new Set<number>();
  private collapsing = false;
  private destroyed = false;

  constructor(engine: WalkLoomEngine, options: MiniPlayerOptions = {}) {
    this.engine = engine;
    this.options = options;

    const persistCfg = engine.getConfig().persistence;
    this.persistence = persistCfg?.enabled ? new PersistenceManager(persistCfg) : null;

    if (typeof document !== 'undefined') {
      injectMiniPlayerStyles(options.nonce);
      this.bindEngine();
      if (options.restorePersisted !== false) {
        void this.restoreFromPersistence();
      }
    }
  }

  getMode(): MiniPlayerMode {
    return this.mode;
  }

  getElement(): HTMLElement | null {
    return this.root;
  }

  getChapters(): ChapterGroup[] {
    return deriveChapters(this.engine.getConfig().steps);
  }

  getExpectedTimeLabel(fromIndex = 0): string {
    return formatExpectedTime(
      this.engine.getConfig().steps,
      this.options.secondsPerStep ?? DEFAULT_SECONDS_PER_STEP,
      fromIndex,
    );
  }

  async restoreFromPersistence(): Promise<boolean> {
    if (!this.persistence || this.destroyed) return false;
    const saved = await this.persistence.getProgress(this.engine.getState().id);
    if (
      !saved ||
      saved.completed ||
      this.destroyed ||
      this.engine.isActive ||
      this.engine.getConfig().steps.length === 0
    ) {
      return false;
    }

    this.resumeStepIndex = Math.max(
      0,
      Math.min(saved.currentStepIndex, this.engine.getConfig().steps.length - 1),
    );
    this.visitedSteps = new Set([
      ...(saved.completedSteps ?? []),
      ...(saved.skippedSteps ?? []),
      this.resumeStepIndex,
    ]);
    this.renderChip();
    return true;
  }

  async collapse(): Promise<void> {
    if (this.destroyed || !this.engine.isActive) return;
    const state = this.engine.getState();
    const index = Math.max(0, state.currentStepIndex);
    this.resumeStepIndex = index;
    this.collapsing = true;

    try {
      await this.saveResumeProgress(index);
      await this.engine.stop('minimize');
    } finally {
      this.collapsing = false;
    }

    if (this.destroyed) return;
    this.renderChip();
    this.options.onCollapse?.(index);
  }

  async resume(): Promise<void> {
    if (this.destroyed) return;
    const total = this.engine.getConfig().steps.length;
    if (total === 0) return;

    const index = Math.max(0, Math.min(this.resumeStepIndex, total - 1));
    if (this.engine.isPaused) {
      await this.engine.resume();
    } else if (!this.engine.isActive) {
      await this.engine.start(index, { ignorePersistence: true });
    }
    this.options.onResume?.(index);
  }

  async seek(stepIndex: number): Promise<void> {
    if (this.destroyed || !this.engine.isActive) return;
    const total = this.engine.getState().steps.length;
    if (total === 0) return;
    const clamped = Math.max(0, Math.min(stepIndex, total - 1));
    await this.engine.goTo(clamped);
    this.options.onSeek?.(clamped);
  }

  async rewindOneStep(): Promise<void> {
    if (this.destroyed || !this.engine.isActive) return;
    await this.engine.prev();
  }

  async dismiss(): Promise<void> {
    this.mode = 'hidden';
    this.removeRoot();
    await this.persistence?.clearProgress(this.engine.getState().id);
    this.options.onDismiss?.();
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    for (const off of this.disposers.splice(0)) off();
    this.removeRoot();
  }

  private bindEngine(): void {
    this.disposers.push(
      this.engine.on('tour:start', () => {
        if (!this.destroyed) this.renderBar();
      }),
      this.engine.on('step:show', ({ stepIndex }) => {
        this.resumeStepIndex = stepIndex;
        this.visitedSteps.add(stepIndex);
        if (!this.destroyed) this.renderBar();
      }),
      this.engine.on('step:update', () => {
        if (!this.destroyed && this.mode === 'bar') this.renderBar();
      }),
      this.engine.on('tour:complete', () => {
        this.mode = 'hidden';
        this.visitedSteps.clear();
        this.removeRoot();
      }),
      this.engine.on('tour:skip', ({ atStep, reason }) => {
        if (this.destroyed) return;
        const collapseOnSkip = this.options.collapseOnSkip !== false;
        const collapsibleReason =
          reason === undefined ||
          reason === 'close' ||
          reason === 'escape' ||
          reason === 'overlay' ||
          reason === 'minimize';
        if (collapseOnSkip && collapsibleReason && atStep >= 0) {
          this.resumeStepIndex = atStep;
          void this.saveResumeProgress(atStep);
          this.renderChip();
        } else {
          this.mode = 'hidden';
          this.removeRoot();
        }
      }),
      this.engine.on('tour:stop', ({ reason }: { reason?: TourEndReason }) => {
        if (this.destroyed || this.collapsing) return;
        if (reason !== 'minimize') {
          this.mode = 'hidden';
          this.removeRoot();
        }
      }),
      this.engine.on('tour:destroy', () => this.destroy()),
    );
  }

  private async saveResumeProgress(stepIndex: number): Promise<void> {
    if (!this.persistence) return;
    const state = this.engine.getState();
    const payload: TourProgressData = {
      tourId: state.id,
      currentStepIndex: stepIndex,
      completedSteps: state.steps.filter((s) => s.status === 'completed').map((s) => s.index),
      skippedSteps: state.steps.filter((s) => s.status === 'skipped').map((s) => s.index),
      startedAt: state.startedAt ?? Date.now(),
      lastActiveAt: Date.now(),
      completed: false,
      dismissed: false,
    };
    await this.persistence.saveProgress(payload);
  }

  private ensureRoot(): HTMLElement {
    const pos = this.options.position ?? 'bottom-left';
    if (!this.root) {
      this.root = document.createElement('div');
      this.root.className = `walkloom-miniplayer walkloom-miniplayer--${pos}`;
      this.root.setAttribute('role', 'region');
      this.root.setAttribute('aria-label', 'Tour mini-player');
      if (this.options.isRtl) this.root.dir = 'rtl';
      (this.options.container ?? document.body).appendChild(this.root);
    }
    return this.root;
  }

  private removeRoot(): void {
    this.root?.remove();
    this.root = null;
  }

  private renderBar(): void {
    const state = this.engine.getState();
    const steps = this.engine.getConfig().steps;
    const total = steps.length;
    if (total === 0) return;

    this.mode = 'bar';
    const currentIndex = Math.max(0, Math.min(state.currentStepIndex, total - 1));
    const currentStep = steps[currentIndex];
    const labels = this.options.labels ?? {};
    const title = this.options.title ?? state.id;
    const expected = this.options.showExpectedTime !== false ? this.getExpectedTimeLabel(0) : '';
    const chapters = deriveChapters(steps);
    const hasNamedChapters =
      chapters.length > 1 || (chapters.length === 1 && stepChapter(steps[0]!) !== undefined);

    const root = this.ensureRoot();
    root.innerHTML = '';

    const bar = document.createElement('div');
    bar.className = 'walkloom-miniplayer__bar';

    const head = document.createElement('div');
    head.className = 'walkloom-miniplayer__head';

    const titleGroup = document.createElement('div');
    titleGroup.className = 'walkloom-miniplayer__title-group';

    const titleEl = document.createElement('div');
    titleEl.className = 'walkloom-miniplayer__title';
    titleEl.textContent = currentStep?.title ? `${title} · ${currentStep.title}` : title;

    const meta = document.createElement('div');
    meta.className = 'walkloom-miniplayer__meta';
    meta.textContent = expected
      ? `${currentIndex + 1}/${total} · ${expected}`
      : `${currentIndex + 1}/${total}`;

    titleGroup.append(titleEl, meta);

    const controls = document.createElement('div');
    controls.className = 'walkloom-miniplayer__controls';

    const rewindBtn = document.createElement('button');
    rewindBtn.type = 'button';
    rewindBtn.className = 'walkloom-miniplayer__btn';
    rewindBtn.dataset.action = 'rewind';
    rewindBtn.textContent = labels.rewind ?? '↩ Rewind';
    rewindBtn.title = 'Rewind one step';
    rewindBtn.disabled = currentIndex === 0 || currentStep?.canGoBack === false;
    rewindBtn.addEventListener('click', () => void this.rewindOneStep());

    const minBtn = document.createElement('button');
    minBtn.type = 'button';
    minBtn.className = 'walkloom-miniplayer__btn';
    minBtn.dataset.action = 'collapse';
    minBtn.textContent = labels.minimize ?? 'Minimize';
    minBtn.setAttribute('aria-label', labels.minimize ?? 'Minimize tour to floating chip');
    minBtn.addEventListener('click', () => void this.collapse());

    controls.append(rewindBtn);
    // Navigation lives in the step tooltip; a second Next here duplicated it.
    if (this.options.showNext) {
      const nextBtn = document.createElement('button');
      nextBtn.type = 'button';
      nextBtn.className = 'walkloom-miniplayer__btn walkloom-miniplayer__btn--primary';
      nextBtn.dataset.action = 'next';
      nextBtn.textContent = currentIndex === total - 1 ? 'Finish' : (labels.next ?? 'Next');
      nextBtn.addEventListener('click', () => void this.engine.next());
      controls.append(nextBtn);
    }
    controls.append(minBtn);
    head.append(titleGroup, controls);
    bar.appendChild(head);

    if (hasNamedChapters) {
      const chapRow = document.createElement('div');
      chapRow.className = 'walkloom-miniplayer__chapters';
      for (const chap of chapters) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'walkloom-miniplayer__chapter';
        btn.textContent = chap.title;
        if (currentIndex >= chap.startIndex && currentIndex <= chap.endIndex) {
          btn.setAttribute('aria-current', 'step');
        }
        btn.addEventListener('click', () => void this.seek(chap.startIndex));
        chapRow.appendChild(btn);
      }
      bar.appendChild(chapRow);
    }

    const scrubber = document.createElement('div');
    scrubber.className = 'walkloom-miniplayer__scrubber';

    const range = document.createElement('input');
    range.type = 'range';
    range.className = 'walkloom-miniplayer__range';
    range.min = '0';
    range.max = String(Math.max(0, total - 1));
    range.step = '1';
    range.value = String(currentIndex);
    range.setAttribute('aria-label', labels.scrubberAria ?? 'Tour step timeline');
    range.setAttribute(
      'aria-valuetext',
      `${currentIndex + 1} of ${total}${currentStep?.title ? `: ${currentStep.title}` : ''}`,
    );
    range.addEventListener('input', () => {
      const targetIdx = Number(range.value);
      if (Number.isFinite(targetIdx) && targetIdx !== this.engine.getState().currentStepIndex) {
        void this.seek(targetIdx);
      }
    });

    const ticks = document.createElement('div');
    ticks.className = 'walkloom-miniplayer__ticks';
    for (let i = 0; i < total; i++) {
      const tick = document.createElement('button');
      tick.type = 'button';
      tick.className = 'walkloom-miniplayer__tick';
      if (i < currentIndex) tick.classList.add('walkloom-miniplayer__tick--done');
      if (i === currentIndex) tick.classList.add('walkloom-miniplayer__tick--active');
      tick.setAttribute('aria-label', steps[i]?.title ?? `Step ${i + 1}`);
      tick.addEventListener('click', () => void this.seek(i));
      ticks.appendChild(tick);
    }

    scrubber.append(range, ticks);
    bar.appendChild(scrubber);
    root.appendChild(bar);
  }

  private renderChip(): void {
    const steps = this.engine.getConfig().steps;
    const total = steps.length;
    if (total === 0) return;

    this.mode = 'chip';
    const current = Math.max(0, Math.min(this.resumeStepIndex, total - 1));
    const ratio = (current + 1) / total;
    const dashOffset = RING_CIRCUMFERENCE * (1 - ratio);
    const labels = this.options.labels ?? {};
    const title = this.options.title ?? this.engine.getState().id;

    const root = this.ensureRoot();
    root.innerHTML = '';

    const chip = document.createElement('div');
    chip.className = 'walkloom-miniplayer__chip';

    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'walkloom-miniplayer__chip-trigger';
    trigger.dataset.action = 'resume';
    trigger.addEventListener('click', () => void this.resume());

    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('class', 'walkloom-miniplayer__ring');
    svg.setAttribute('viewBox', '0 0 28 28');
    svg.setAttribute('aria-hidden', 'true');

    const bg = document.createElementNS(svgNS, 'circle');
    bg.setAttribute('class', 'walkloom-miniplayer__ring-bg');
    bg.setAttribute('cx', '14');
    bg.setAttribute('cy', '14');
    bg.setAttribute('r', String(RING_RADIUS));

    const fg = document.createElementNS(svgNS, 'circle');
    fg.setAttribute('class', 'walkloom-miniplayer__ring-fg');
    fg.setAttribute('cx', '14');
    fg.setAttribute('cy', '14');
    fg.setAttribute('r', String(RING_RADIUS));
    fg.setAttribute('stroke-dasharray', RING_CIRCUMFERENCE.toFixed(2));
    fg.setAttribute('stroke-dashoffset', dashOffset.toFixed(2));

    svg.append(bg, fg);

    const textWrap = document.createElement('span');
    const remaining = formatExpectedTime(
      steps,
      this.options.secondsPerStep ?? DEFAULT_SECONDS_PER_STEP,
      current,
    );
    textWrap.textContent = `${labels.resume ?? 'Resume'} · ${title} (${current + 1}/${total} · ${remaining})`;

    trigger.append(svg, textWrap);

    const dismiss = document.createElement('button');
    dismiss.type = 'button';
    dismiss.className = 'walkloom-miniplayer__dismiss';
    dismiss.dataset.action = 'dismiss';
    dismiss.textContent = '×';
    dismiss.setAttribute('aria-label', labels.dismiss ?? 'Dismiss tour resume chip');
    dismiss.addEventListener('click', () => void this.dismiss());

    chip.append(trigger, dismiss);
    root.appendChild(chip);
  }
}

export function attachMiniPlayer(
  engine: WalkLoomEngine,
  options: MiniPlayerOptions = {},
): MiniPlayer {
  return new MiniPlayer(engine, options);
}
