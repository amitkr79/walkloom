import type { WalkLoomEngine } from '@walkloom/core';

export interface FunnelStep {
  stepId: string;
  stepIndex: number;
  reached: number;
  completed: number;
  dropOff: number;
}

export interface FunnelData {
  tourId: string;
  steps: FunnelStep[];
}

export interface DropOffInfo {
  stepId: string;
  stepIndex: number;
  dropOffRate: number;
}

export class FunnelTracker {
  private tourId = '';
  private stepReached = new Map<string, number>();
  private stepCompleted = new Map<string, number>();
  private stepOrder: Array<{ stepId: string; stepIndex: number }> = [];
  private unsubscribers: Array<() => void> = [];

  attach(engine: WalkLoomEngine): void {
    this.detach();
    this.tourId = engine.getState().id;

    const steps = engine.getState().steps;
    this.stepOrder = steps.map((s) => ({ stepId: s.id, stepIndex: s.index }));
    for (const step of steps) {
      if (!this.stepReached.has(step.id)) this.stepReached.set(step.id, 0);
      if (!this.stepCompleted.has(step.id)) this.stepCompleted.set(step.id, 0);
    }

    this.unsubscribers.push(
      engine.on('step:show', (data) => {
        const current = this.stepReached.get(data.stepId) ?? 0;
        this.stepReached.set(data.stepId, current + 1);
      }),

      engine.on('step:complete', (data) => {
        const current = this.stepCompleted.get(data.stepId) ?? 0;
        this.stepCompleted.set(data.stepId, current + 1);
      }),
    );
  }

  detach(): void {
    for (const unsub of this.unsubscribers) {
      unsub();
    }
    this.unsubscribers = [];
  }

  getFunnelData(): FunnelData {
    const steps: FunnelStep[] = this.stepOrder.map(({ stepId, stepIndex }) => {
      const reached = this.stepReached.get(stepId) ?? 0;
      const completed = this.stepCompleted.get(stepId) ?? 0;
      return {
        stepId,
        stepIndex,
        reached,
        completed,
        dropOff: reached - completed,
      };
    });

    return { tourId: this.tourId, steps };
  }

  getDropOffStep(): DropOffInfo | null {
    const funnel = this.getFunnelData();
    if (funnel.steps.length === 0) return null;

    let maxDropOff = 0;
    let dropOffStep: FunnelStep | null = null;

    for (const step of funnel.steps) {
      if (step.reached === 0) continue;

      const dropOffRate = step.dropOff / step.reached;
      if (dropOffRate > maxDropOff) {
        maxDropOff = dropOffRate;
        dropOffStep = step;
      }
    }

    if (!dropOffStep) return null;

    return {
      stepId: dropOffStep.stepId,
      stepIndex: dropOffStep.stepIndex,
      dropOffRate: maxDropOff,
    };
  }

  getCompletionFunnel(): Array<{ stepIndex: number; reachRate: number }> {
    const funnel = this.getFunnelData();
    if (funnel.steps.length === 0) return [];

    const firstReached = funnel.steps[0]?.reached ?? 0;
    if (firstReached === 0)
      return funnel.steps.map((s) => ({ stepIndex: s.stepIndex, reachRate: 0 }));

    return funnel.steps.map((step) => ({
      stepIndex: step.stepIndex,
      reachRate: step.reached / firstReached,
    }));
  }

  reset(): void {
    this.stepReached.clear();
    this.stepCompleted.clear();
  }
}
