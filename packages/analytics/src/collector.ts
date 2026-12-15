import type { WalkLoomEngine } from '@walkloom/core';

export interface NavigationEntry {
  from: number;
  to: number;
  timestamp: number;
}

export interface StepAnalytics {
  stepId: string;
  stepIndex: number;
  viewCount: number;
  averageDwellTime: number;
  skipCount: number;
  interactionCount: number;
  completionRate: number;
  missingTargetCount: number;
}

export interface TourAnalytics {
  tourId: string;
  startedAt: number | null;
  completedAt: number | null;
  duration: number;
  stepsViewed: number;
  stepsSkipped: number;
  stepsCompleted: number;
  dropOffStep: number | null;
  averageDwellTime: number;
  navigationPattern: NavigationEntry[];
  completionRate: number;
  missingTargetCount: number;
}

interface StepData {
  stepId: string;
  stepIndex: number;
  views: number;
  totalDwellTime: number;
  skips: number;
  interactions: number;
  completions: number;
  missingTargets: number;
  lastShowTimestamp: number;
}

export class AnalyticsCollector {
  private engine: WalkLoomEngine | null = null;
  private tourId = '';
  private startedAt: number | null = null;
  private completedAt: number | null = null;
  private completed = false;
  private skipped = false;
  private stepDataMap = new Map<string, StepData>();
  private navigationPattern: NavigationEntry[] = [];
  private lastStepIndex = -1;
  private unsubscribers: Array<() => void> = [];

  attach(engine: WalkLoomEngine): void {
    this.detach();
    this.engine = engine;
    this.tourId = engine.getState().id;

    this.unsubscribers.push(
      engine.on('tour:start', (data) => {
        this.startedAt = Date.now();
        this.tourId = data.tourId;
        this.completed = false;
        this.skipped = false;
        this.completedAt = null;
      }),

      engine.on('tour:complete', () => {
        this.completedAt = Date.now();
        this.completed = true;
      }),

      engine.on('tour:skip', () => {
        this.completedAt = Date.now();
        this.skipped = true;
      }),

      engine.on('step:show', (data) => {
        const sd = this.getOrCreateStepData(data.stepId, data.stepIndex);
        sd.views++;
        sd.lastShowTimestamp = Date.now();

        if (this.lastStepIndex >= 0 && this.lastStepIndex !== data.stepIndex) {
          this.navigationPattern.push({
            from: this.lastStepIndex,
            to: data.stepIndex,
            timestamp: Date.now(),
          });
        }
        this.lastStepIndex = data.stepIndex;
      }),

      engine.on('step:hide', (data) => {
        const sd = this.stepDataMap.get(data.stepId);
        if (sd && sd.lastShowTimestamp > 0) {
          sd.totalDwellTime += Date.now() - sd.lastShowTimestamp;
          sd.lastShowTimestamp = 0;
        }
      }),

      engine.on(
        'step:complete',
        (data: { stepId: string; stepIndex: number; dwellTime: number }) => {
          const sd = this.stepDataMap.get(data.stepId);
          if (sd) {
            sd.completions++;
          }
        },
      ),

      engine.on('step:interact', (data: { stepId: string; stepIndex: number; event: Event }) => {
        const sd = this.stepDataMap.get(data.stepId);
        if (sd) {
          sd.interactions++;
        }
      }),

      engine.on('target:not-found', (data: { stepId: string; config: unknown }) => {
        const idx = engine.getState().steps.findIndex((s) => s.id === data.stepId);
        const sd = this.getOrCreateStepData(data.stepId, idx >= 0 ? idx : -1);
        sd.missingTargets++;
      }),
    );
  }

  detach(): void {
    for (const unsub of this.unsubscribers) {
      unsub();
    }
    this.unsubscribers = [];
    this.engine = null;
  }

  getAnalytics(): TourAnalytics {
    const steps = Array.from(this.stepDataMap.values());
    const viewed = steps.filter((s) => s.views > 0).length;
    const skippedSteps = steps.filter((s) => s.skips > 0).length;
    const completedSteps = steps.filter((s) => s.completions > 0).length;
    const totalSteps = this.engine?.getState().steps.length ?? steps.length;

    let totalDwell = 0;
    let dwellCount = 0;
    let missingTargetCount = 0;
    for (const s of steps) {
      missingTargetCount += s.missingTargets;
      if (s.totalDwellTime > 0) {
        totalDwell += s.totalDwellTime;
        dwellCount++;
      }
    }

    const duration =
      this.startedAt && this.completedAt
        ? this.completedAt - this.startedAt
        : this.startedAt
          ? Date.now() - this.startedAt
          : 0;

    return {
      tourId: this.tourId,
      startedAt: this.startedAt,
      completedAt: this.completedAt,
      duration,
      stepsViewed: viewed,
      stepsSkipped: skippedSteps,
      stepsCompleted: completedSteps,
      dropOffStep: this.findDropOffStep(),
      averageDwellTime: dwellCount > 0 ? Math.round(totalDwell / dwellCount) : 0,
      navigationPattern: [...this.navigationPattern],
      completionRate: totalSteps > 0 ? completedSteps / totalSteps : 0,
      missingTargetCount,
    };
  }

  getStepAnalytics(stepId: string): StepAnalytics | null {
    const sd = this.stepDataMap.get(stepId);
    if (!sd) return null;

    return {
      stepId: sd.stepId,
      stepIndex: sd.stepIndex,
      viewCount: sd.views,
      averageDwellTime: sd.views > 0 ? Math.round(sd.totalDwellTime / sd.views) : 0,
      skipCount: sd.skips,
      interactionCount: sd.interactions,
      completionRate: sd.views > 0 ? sd.completions / sd.views : 0,
      missingTargetCount: sd.missingTargets,
    };
  }

  getAllStepAnalytics(): StepAnalytics[] {
    return Array.from(this.stepDataMap.values())
      .sort((a, b) => a.stepIndex - b.stepIndex)
      .map((sd) => ({
        stepId: sd.stepId,
        stepIndex: sd.stepIndex,
        viewCount: sd.views,
        averageDwellTime: sd.views > 0 ? Math.round(sd.totalDwellTime / sd.views) : 0,
        skipCount: sd.skips,
        interactionCount: sd.interactions,
        completionRate: sd.views > 0 ? sd.completions / sd.views : 0,
        missingTargetCount: sd.missingTargets,
      }));
  }

  reset(): void {
    this.startedAt = null;
    this.completedAt = null;
    this.completed = false;
    this.skipped = false;
    this.stepDataMap.clear();
    this.navigationPattern = [];
    this.lastStepIndex = -1;
  }

  private getOrCreateStepData(stepId: string, stepIndex: number): StepData {
    let sd = this.stepDataMap.get(stepId);
    if (!sd) {
      sd = {
        stepId,
        stepIndex,
        views: 0,
        totalDwellTime: 0,
        skips: 0,
        interactions: 0,
        completions: 0,
        missingTargets: 0,
        lastShowTimestamp: 0,
      };
      this.stepDataMap.set(stepId, sd);
    }
    return sd;
  }

  private findDropOffStep(): number | null {
    if (this.completed) return null;
    if (!this.skipped && !this.completedAt)
      return this.lastStepIndex >= 0 ? this.lastStepIndex : null;

    const steps = Array.from(this.stepDataMap.values()).sort((a, b) => a.stepIndex - b.stepIndex);

    for (let i = 0; i < steps.length; i++) {
      const current = steps[i];
      const next = steps[i + 1];
      if (current && current.views > 0 && (!next || next.views === 0)) {
        return current.stepIndex;
      }
    }

    return this.lastStepIndex >= 0 ? this.lastStepIndex : null;
  }
}
