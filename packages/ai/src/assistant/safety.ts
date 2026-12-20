import type { StepConfig } from '@walkloom/core';
import type { VerifiedIntent } from './types';

export interface ActionSafetyBadge {
  consequential: boolean;
  level: 'high' | 'normal';
  /** Detected verb/reason when inferred (e.g. `'submit'`, `'pay'`, `'delete'`). */
  reason?: string;
  /** Short badge label (e.g. `"Confirm before submitting"`). */
  label: string;
  /** Human-in-the-loop reassurance message. */
  message: string;
}

const CONSEQUENTIAL_RE =
  /\b(submit|pay|payment|checkout|delete|remove|destroy|approve|reject|transfer|publish|file\s+(?:return|claim)|irreversible|terminate)\b/i;

/**
 * Evaluates whether an intent or step represents a high-impact action so Web
 * and React Native UIs can show a clear human-in-the-loop confirmation badge
 * (never silently auto-submitting forms).
 */
export function getActionSafetyBadge(
  input: Partial<Pick<VerifiedIntent, 'title' | 'summary' | 'consequential'>> | Partial<StepConfig>,
): ActionSafetyBadge {
  const explicit =
    'consequential' in input
      ? input.consequential
      : ((input as Partial<StepConfig>).data as { consequential?: boolean } | undefined)
          ?.consequential;

  if (explicit === false) {
    return {
      consequential: false,
      level: 'normal',
      label: 'Guided step',
      message: 'WalkLoom only highlights controls — it never submits forms for you.',
    };
  }

  const title = input.title ?? '';
  const body =
    'summary' in input ? (input.summary ?? '') : ((input as Partial<StepConfig>).content ?? '');
  const hit = CONSEQUENTIAL_RE.exec(`${title} ${body}`);

  if (explicit === true || hit) {
    const verb = hit?.[1]?.toLowerCase();
    return {
      consequential: true,
      level: 'high',
      ...(verb ? { reason: verb } : {}),
      label: 'Manual confirmation required',
      message:
        'Review details carefully before continuing. WalkLoom never performs this action automatically.',
    };
  }

  return {
    consequential: false,
    level: 'normal',
    label: 'Guided step',
    message: 'Safe read/navigation guidance.',
  };
}
