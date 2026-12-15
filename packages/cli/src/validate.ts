import type { WalkLoomConfig } from '@walkloom/core';
import { generateTourCode, lintTourConfig } from '@walkloom/devtools/codegen';

export interface ValidateResult {
  valid: boolean;
  errors: Array<{ path: string; message: string }>;
  warnings: Array<{ path: string; message: string }>;
}

export function validateTourConfig(config: unknown): ValidateResult {
  const errors: ValidateResult['errors'] = [];
  const warnings: ValidateResult['warnings'] = [];

  if (!config || typeof config !== 'object') {
    return { valid: false, errors: [{ path: '', message: 'Config must be an object' }], warnings };
  }

  const c = config as Record<string, unknown>;

  if (!Array.isArray(c.steps)) {
    errors.push({ path: 'steps', message: 'steps must be an array' });
  } else {
    if (c.steps.length === 0) {
      warnings.push({ path: 'steps', message: 'Tour has no steps' });
    }

    for (let i = 0; i < c.steps.length; i++) {
      const step = c.steps[i] as Record<string, unknown>;
      if (!step.target && !['modal', 'banner', 'slideout'].includes(step.type as string)) {
        errors.push({
          path: `steps[${i}]`,
          message: `Step ${i} requires a "target" (only "modal", "banner" and "slideout" steps may omit it)`,
        });
      }

      if (step.placement) {
        const validPlacements = [
          'top',
          'top-start',
          'top-end',
          'bottom',
          'bottom-start',
          'bottom-end',
          'left',
          'left-start',
          'left-end',
          'right',
          'right-start',
          'right-end',
          'auto',
        ];
        if (!validPlacements.includes(step.placement as string)) {
          errors.push({
            path: `steps[${i}].placement`,
            message: `Invalid placement "${step.placement}". Use: ${validPlacements.join(', ')}`,
          });
        }
      }
    }
  }

  warnings.push(...lintTourConfig(c));

  if (c.persistence) {
    const p = c.persistence as Record<string, unknown>;
    if (p.storage === 'custom' && !p.customStorage) {
      errors.push({
        path: 'persistence.customStorage',
        message: 'Custom storage adapter required when storage is "custom"',
      });
    }
  }

  return { valid: errors.length === 0, errors, warnings };
}

/** A starter tour: `n` tooltip steps targeting `data-tour="step-1"` … `step-n`. */
export function starterTour(id: string, stepCount: number): WalkLoomConfig {
  return {
    id,
    steps: Array.from({ length: stepCount }, (_, i) => ({
      id: `step-${i + 1}`,
      // A string target is a data-tour value: <button data-tour="step-1">.
      target: `step-${i + 1}`,
      title: `Step ${i + 1}`,
      content: `Description for step ${i + 1}`,
    })),
  };
}

/** Starter tour source for a framework (same generator as `walkloom export`). */
export function generateTourTemplate(options: {
  id: string;
  stepCount: number;
  framework?: 'vanilla' | 'react' | 'vue' | 'svelte';
}): string {
  return generateTourCode(
    starterTour(options.id, options.stepCount),
    options.framework ?? 'vanilla',
  ).code;
}

export function formatValidationOutput(result: ValidateResult): string {
  const lines: string[] = [];

  if (result.valid) {
    lines.push('Tour configuration is valid.');
  } else {
    lines.push('Tour configuration has errors:');
  }

  for (const error of result.errors) {
    lines.push(`  ERROR ${error.path}: ${error.message}`);
  }

  for (const warning of result.warnings) {
    lines.push(`  WARN  ${warning.path}: ${warning.message}`);
  }

  lines.push(`\n${result.errors.length} error(s), ${result.warnings.length} warning(s)`);
  return lines.join('\n');
}
