import type { StepCondition, BranchConfig, TourContext, ResolvedStep } from '../types';

export interface ConditionResult {
  passed: boolean;
  reason?: string;
}

export interface BranchResult {
  branchId: string;
  stepIds: string[];
}

export class ConditionEngine {
  private context: TourContext;

  constructor(context: TourContext = {}) {
    this.context = context;
  }

  updateContext(context: Partial<TourContext>): void {
    this.context = { ...this.context, ...context };
  }

  getContext(): TourContext {
    return { ...this.context };
  }

  evaluate(condition: StepCondition): ConditionResult {
    if (condition.custom) {
      try {
        const passed = condition.custom(this.context);
        return { passed, reason: passed ? undefined : 'custom condition returned false' };
      } catch (err) {
        return {
          passed: false,
          reason: `custom condition threw: ${err instanceof Error ? err.message : String(err)}`,
        };
      }
    }

    if (condition.userRole) {
      const userRole = this.getUserProperty('role') as string | undefined;
      if (!userRole) {
        return {
          passed: false,
          reason: `no user role set, required: ${condition.userRole.join(', ')}`,
        };
      }
      if (!condition.userRole.includes(userRole)) {
        return {
          passed: false,
          reason: `user role "${userRole}" not in allowed: ${condition.userRole.join(', ')}`,
        };
      }
    }

    if (condition.plan) {
      const userPlan = this.getUserProperty('plan') as string | undefined;
      if (!userPlan) {
        return {
          passed: false,
          reason: `no user plan set, required: ${condition.plan.join(', ')}`,
        };
      }
      if (!condition.plan.includes(userPlan)) {
        return {
          passed: false,
          reason: `user plan "${userPlan}" not in allowed: ${condition.plan.join(', ')}`,
        };
      }
    }

    return { passed: true };
  }

  evaluateStep(step: ResolvedStep): ConditionResult {
    if (!step.config.when) return { passed: true };
    return this.evaluate(step.config.when);
  }

  filterSteps(steps: ResolvedStep[]): ResolvedStep[] {
    return steps.filter((step) => this.evaluateStep(step).passed);
  }

  // ─── Branching ─────────────────────────────────────────

  resolveBranch(config: BranchConfig): BranchResult | null {
    if (!config.enabled) return null;
    if (!config.branches) return null;

    for (const [branchId, branch] of Object.entries(config.branches)) {
      try {
        if (branch.condition(this.context)) {
          return { branchId, stepIds: branch.steps };
        }
      } catch {
        continue;
      }
    }

    if (config.defaultBranch) {
      const defaultBranch = config.branches[config.defaultBranch];
      if (defaultBranch) {
        return {
          branchId: config.defaultBranch,
          stepIds: defaultBranch.steps,
        };
      }
    }

    return null;
  }

  applyBranch(allSteps: ResolvedStep[], branchResult: BranchResult): ResolvedStep[] {
    const stepMap = new Map(allSteps.map((s) => [s.id, s]));
    const ordered: ResolvedStep[] = [];

    for (const stepId of branchResult.stepIds) {
      const step = stepMap.get(stepId);
      if (step) {
        ordered.push({ ...step, index: ordered.length });
      }
    }

    return ordered;
  }

  // ─── Composite Conditions ──────────────────────────────

  all(...conditions: StepCondition[]): StepCondition {
    return {
      custom: (ctx) =>
        conditions.every((c) => {
          const engine = new ConditionEngine(ctx);
          return engine.evaluate(c).passed;
        }),
    };
  }

  any(...conditions: StepCondition[]): StepCondition {
    return {
      custom: (ctx) =>
        conditions.some((c) => {
          const engine = new ConditionEngine(ctx);
          return engine.evaluate(c).passed;
        }),
    };
  }

  not(condition: StepCondition): StepCondition {
    return {
      custom: (ctx) => {
        const engine = new ConditionEngine(ctx);
        return !engine.evaluate(condition).passed;
      },
    };
  }

  // ─── Built-in Condition Helpers ────────────────────────

  static hasRole(...roles: string[]): StepCondition {
    return { userRole: roles };
  }

  static hasPlan(...plans: string[]): StepCondition {
    return { plan: plans };
  }

  static hasFeature(feature: string): StepCondition {
    return {
      custom: (ctx) => {
        const features = (ctx.app as Record<string, unknown> | undefined)?.features;
        if (Array.isArray(features)) return features.includes(feature);
        if (features && typeof features === 'object') {
          return !!(features as Record<string, unknown>)[feature];
        }
        return false;
      },
    };
  }

  static isNewUser(thresholdDays = 7): StepCondition {
    return {
      custom: (ctx) => {
        const createdAt = (ctx.user as Record<string, unknown> | undefined)?.createdAt;
        if (!createdAt) return true;
        const created =
          typeof createdAt === 'number' ? createdAt : new Date(createdAt as string).getTime();
        const daysOld = (Date.now() - created) / (1000 * 60 * 60 * 24);
        return daysOld <= thresholdDays;
      },
    };
  }

  static matchesContext(path: string, value: unknown): StepCondition {
    return {
      custom: (ctx) => {
        const parts = path.split('.');
        let current: unknown = ctx;
        for (const part of parts) {
          if (current === null || current === undefined) return false;
          current = (current as Record<string, unknown>)[part];
        }
        return current === value;
      },
    };
  }

  // ─── Internal ──────────────────────────────────────────

  private getUserProperty(key: string): unknown {
    return (this.context.user as Record<string, unknown> | undefined)?.[key];
  }
}
