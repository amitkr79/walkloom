/**
 * Self-healing selector analyzer & patcher (`walkloom heal`).
 *
 * Compares a tour config's step targets against a candidate anchor snapshot
 * (from `tour.site-index.json`, `serializeDOM()`, or a Playwright crawl) and
 * proposes confidence-scored replacement selectors when CSS/IDs drift.
 */
import type { StepConfig, WalkLoomConfig } from '@walkloom/core';

export interface HealCandidate {
  selector: string;
  tag?: string;
  label?: string;
  text?: string;
  tour?: string;
  testId?: string;
  route?: string;
}

export interface HealPatch {
  stepIndex: number;
  stepId: string;
  from: string;
  to: string;
  confidence: number;
  reason: string;
}

export interface HealUnresolved {
  stepIndex: number;
  stepId: string;
  from: string;
  reason: string;
}

export interface HealReport {
  tourId: string;
  totalSteps: number;
  healthyCount: number;
  healed: HealPatch[];
  unresolved: HealUnresolved[];
  ok: boolean;
}

export interface HealOptions {
  /** Minimum similarity score (0..1) to emit a patch. Default `0.45`. */
  minConfidence?: number;
}

const STOP = new Set([
  'the',
  'a',
  'an',
  'to',
  'for',
  'in',
  'on',
  'of',
  'and',
  'or',
  'your',
  'this',
  'click',
  'tap',
  'here',
]);

function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 1 && !STOP.has(t));
}

function stepSelector(step: StepConfig): string | null {
  if (!step.target) return null;
  if (typeof step.target === 'string') return step.target;
  return step.target.selector ?? step.target.tour ?? step.target.testId ?? null;
}

function scoreCandidate(
  step: StepConfig,
  orig: string,
  c: HealCandidate,
): { score: number; reason: string } {
  // Exact attribute equivalence (e.g. selector moved from #old-id to [data-testid="..."]).
  const cleanOrig = orig.replace(/^[#.]|\[data-(?:tour|testid)=["']?|["']?\]$/g, '').toLowerCase();
  if (c.tour && cleanOrig && c.tour.toLowerCase() === cleanOrig) {
    return { score: 0.96, reason: 'exact data-tour match' };
  }
  if (c.testId && cleanOrig && c.testId.toLowerCase() === cleanOrig) {
    return { score: 0.94, reason: 'exact data-testid match' };
  }

  const queryText = [
    cleanOrig.replace(/[-_]/g, ' '),
    step.title ?? '',
    step.content ?? '',
    typeof step.target === 'object' ? (step.target.aiTarget ?? '') : '',
  ].join(' ');
  const qTokens = tokens(queryText);
  const cTokens = new Set(
    tokens(
      `${c.selector} ${c.label ?? ''} ${c.text ?? ''} ${c.tour ?? ''} ${c.testId ?? ''}`.replace(
        /[-_]/g,
        ' ',
      ),
    ),
  );

  if (qTokens.length === 0 || cTokens.size === 0) return { score: 0, reason: '' };

  let hits = 0;
  for (const t of qTokens) {
    if (cTokens.has(t)) hits++;
  }
  if (hits === 0) return { score: 0, reason: '' };

  const recall = hits / qTokens.length;
  const overlapBonus = Math.min(0.25, hits * 0.08);
  const score = Math.min(0.92, Number((recall * 0.7 + overlapBonus).toFixed(3)));
  return { score, reason: `semantic match (${hits}/${qTokens.length} tokens)` };
}

/** Analyses a tour against candidate DOM anchors and emits proposed patches. */
export function healTourSelectors(
  tour: WalkLoomConfig,
  candidates: readonly HealCandidate[],
  options: HealOptions = {},
): HealReport {
  const minConfidence = options.minConfidence ?? 0.45;
  const selectorSet = new Set(candidates.map((c) => c.selector));

  let healthyCount = 0;
  const healed: HealPatch[] = [];
  const unresolved: HealUnresolved[] = [];

  for (let i = 0; i < tour.steps.length; i++) {
    const step = tour.steps[i]!;
    const stepId = step.id ?? `step-${i + 1}`;
    const orig = stepSelector(step);
    if (!orig || step.type === 'modal' || step.type === 'banner') {
      healthyCount++;
      continue;
    }

    if (selectorSet.has(orig)) {
      healthyCount++;
      continue;
    }

    let best: { candidate: HealCandidate; score: number; reason: string } | null = null;
    for (const c of candidates) {
      const { score, reason } = scoreCandidate(step, orig, c);
      if (score > 0 && (!best || score > best.score)) {
        best = { candidate: c, score, reason };
      }
    }

    if (best && best.score >= minConfidence) {
      healed.push({
        stepIndex: i,
        stepId,
        from: orig,
        to: best.candidate.selector,
        confidence: best.score,
        reason: best.reason,
      });
    } else {
      unresolved.push({
        stepIndex: i,
        stepId,
        from: orig,
        reason: best
          ? `best candidate "${best.candidate.selector}" scored ${best.score} (< ${minConfidence})`
          : 'no matching candidate found in snapshot',
      });
    }
  }

  return {
    tourId: tour.id ?? 'untitled-tour',
    totalSteps: tour.steps.length,
    healthyCount,
    healed,
    unresolved,
    ok: unresolved.length === 0,
  };
}

/** Returns a cloned tour config with high-confidence selector patches applied. */
export function applyHealPatches(
  tour: WalkLoomConfig,
  report: HealReport,
  options: { minConfidence?: number } = {},
): WalkLoomConfig {
  const minConfidence = options.minConfidence ?? 0.6;
  const patchByIndex = new Map(
    report.healed.filter((p) => p.confidence >= minConfidence).map((p) => [p.stepIndex, p]),
  );

  return {
    ...tour,
    steps: tour.steps.map((step, i) => {
      const patch = patchByIndex.get(i);
      if (!patch) return step;
      if (typeof step.target === 'string' || !step.target) {
        return { ...step, target: patch.to };
      }
      return { ...step, target: { ...step.target, selector: patch.to } };
    }),
  };
}

/** Formats a human-readable CLI report for `walkloom heal`. */
export function formatHealReport(report: HealReport): string {
  const lines: string[] = [
    `walkloom heal — ${report.tourId} (${report.healthyCount}/${report.totalSteps} healthy, ${report.healed.length} healed, ${report.unresolved.length} unresolved)`,
  ];
  for (const p of report.healed) {
    lines.push(
      `  PATCH [${p.stepId}] "${p.from}" -> "${p.to}" (${Math.round(p.confidence * 100)}% — ${p.reason})`,
    );
  }
  for (const u of report.unresolved) {
    lines.push(`  FAIL  [${u.stepId}] "${u.from}" (${u.reason})`);
  }
  return lines.join('\n');
}
