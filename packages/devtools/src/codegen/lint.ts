export interface AuthorWarning {
  path: string;
  message: string;
}

export const MAX_RECOMMENDED_STEPS = 5;

/**
 * Checks a tour configuration for common author pitfalls (tours longer than
 * 5 steps, steps missing a title, or auto-start on a fixed delay). Shared by
 * `@walkloom/cli` and `@walkloom/devtools`.
 */
export function lintTourConfig(config: Record<string, unknown>): AuthorWarning[] {
  const warnings: AuthorWarning[] = [];
  const steps = Array.isArray(config.steps) ? config.steps : [];

  if (steps.length > MAX_RECOMMENDED_STEPS) {
    warnings.push({
      path: 'steps',
      message: `Tour has ${steps.length} steps (> ${MAX_RECOMMENDED_STEPS}); consider splitting into focused chapters.`,
    });
  }

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i] as Record<string, unknown> | null;
    if (!step || typeof step !== 'object') continue;
    if (!step.title) {
      warnings.push({
        path: `steps[${i}].title`,
        message: step.content ? `Step ${i} has no title` : `Step ${i} has no title or content`,
      });
    }
    if (step.autoAdvance && !step.autoAdvanceDelay) {
      warnings.push({
        path: `steps[${i}].autoAdvance`,
        message: 'autoAdvance is set but no autoAdvanceDelay specified',
      });
    }
  }

  const triggers = config.triggers as Record<string, unknown> | undefined;
  if (triggers?.type === 'auto') {
    const auto = triggers.auto as Record<string, unknown> | undefined;
    const delay = typeof auto?.delay === 'number' ? auto.delay : 0;
    if (delay > 0) {
      warnings.push({
        path: 'triggers.auto.delay',
        message: `Auto-starting on a ${delay}ms delay interrupts users; consider click or intent triggers instead.`,
      });
    }
  }

  return warnings;
}
