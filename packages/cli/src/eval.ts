/**
 * CI trust & safety scorecard (`walkloom eval`).
 *
 * Verifies verified intent manifests before deploying to production:
 * 1. Citation coverage: every prerequisite bullet cites `sourceRoute` + `sourceHeading`
 *    (and matches `siteIndex` when supplied).
 * 2. RBAC integrity: every `fallbackIntentId` resolves to a real intent (no loops/dangling IDs).
 * 3. PII leak scan: catches emails, phone numbers, SSN/tax IDs, or API tokens committed in JSON.
 * 4. Adversarial refusal eval: asserts out-of-scope queries return `status: 'unverified'`.
 */
import {
  IntentRouter,
  scrubPII,
  type IntentsManifest,
  type SiteIndex,
  type VerifiedIntent,
} from '@walkloom/ai/assistant';

export interface EvalIssue {
  category: 'citation' | 'rbac' | 'pii' | 'selector' | 'refusal';
  severity: 'error' | 'warning';
  intentId?: string;
  message: string;
}

export interface EvalReport {
  intentCount: number;
  prerequisiteCount: number;
  citedPrerequisiteCount: number;
  citationCoverage: number;
  piiLeaks: number;
  rbacErrors: number;
  refusalTested: number;
  refusalPassed: number;
  issues: EvalIssue[];
  ok: boolean;
}

export interface EvalOptions {
  siteIndex?: SiteIndex | null;
  /** Out-of-scope queries that MUST return `status: 'unverified'`. */
  unanswerableQueries?: readonly string[];
  /** Minimum confidence used during adversarial refusal checks. Default `0.52`. */
  minConfidence?: number;
}

function normalizeIntents(input: IntentsManifest | readonly VerifiedIntent[]): VerifiedIntent[] {
  return Array.isArray(input) ? [...input] : [...(input as IntentsManifest).intents];
}

function hasPII(text: string): boolean {
  if (!text) return false;
  return scrubPII(text) !== text;
}

function hasCitationInSiteIndex(
  siteIndex: SiteIndex,
  sourceRoute: string,
  sourceHeading: string,
): boolean {
  const entry = siteIndex.routes[sourceRoute];
  if (!entry) return false;
  const target = sourceHeading.trim().toLowerCase();
  return (
    entry.headings.some((h) => h.trim().toLowerCase() === target) ||
    entry.snippets.some((s) => s.heading.trim().toLowerCase() === target)
  );
}

/** Runs the full CI trust & safety evaluation on a verified intents manifest. */
export async function evalIntents(
  input: IntentsManifest | readonly VerifiedIntent[],
  options: EvalOptions = {},
): Promise<EvalReport> {
  const intents = normalizeIntents(input);
  const idSet = new Set(intents.map((i) => i.id));
  const issues: EvalIssue[] = [];

  let prerequisiteCount = 0;
  let citedPrerequisiteCount = 0;
  let piiLeaks = 0;
  let rbacErrors = 0;

  for (const intent of intents) {
    // 1. Citation coverage
    for (const prereq of intent.prerequisites ?? []) {
      prerequisiteCount++;
      const hasFields = Boolean(prereq.sourceRoute?.trim() && prereq.sourceHeading?.trim());
      if (!hasFields) {
        issues.push({
          category: 'citation',
          severity: 'error',
          intentId: intent.id,
          message: `Prerequisite "${prereq.label}" is missing sourceRoute or sourceHeading.`,
        });
      } else if (
        options.siteIndex &&
        !hasCitationInSiteIndex(options.siteIndex, prereq.sourceRoute, prereq.sourceHeading)
      ) {
        issues.push({
          category: 'citation',
          severity: 'error',
          intentId: intent.id,
          message: `Prerequisite "${prereq.label}" cites unknown source ${prereq.sourceRoute}#${prereq.sourceHeading}.`,
        });
      } else {
        citedPrerequisiteCount++;
      }

      if (hasPII(prereq.label) || (prereq.details && hasPII(prereq.details))) {
        piiLeaks++;
        issues.push({
          category: 'pii',
          severity: 'error',
          intentId: intent.id,
          message: `Potential PII/secret detected in prerequisite "${prereq.label}".`,
        });
      }
    }

    // 2. RBAC fallback integrity
    if (intent.fallbackIntentId) {
      if (intent.fallbackIntentId === intent.id) {
        rbacErrors++;
        issues.push({
          category: 'rbac',
          severity: 'error',
          intentId: intent.id,
          message: `fallbackIntentId cannot point to itself ("${intent.id}").`,
        });
      } else if (!idSet.has(intent.fallbackIntentId)) {
        rbacErrors++;
        issues.push({
          category: 'rbac',
          severity: 'error',
          intentId: intent.id,
          message: `fallbackIntentId "${intent.fallbackIntentId}" does not match any intent.`,
        });
      }
    }

    // 3. PII leak scan across text fields
    const textFields = [
      intent.title,
      intent.summary ?? '',
      intent.permissionDeniedMessage ?? '',
      ...intent.phrases,
      ...intent.steps.flatMap((s) => [s.title ?? '', s.content ?? '']),
    ];
    for (const field of textFields) {
      if (hasPII(field)) {
        piiLeaks++;
        issues.push({
          category: 'pii',
          severity: 'error',
          intentId: intent.id,
          message: `Potential PII/secret detected in intent copy: "${field.slice(0, 48)}".`,
        });
      }
    }

    // 4. Selector hygiene warnings
    for (const step of intent.steps) {
      const sel =
        typeof step.target === 'string'
          ? step.target
          : typeof step.target === 'object'
            ? step.target.selector
            : undefined;
      if (sel && (sel.match(/:nth-child\(/g)?.length ?? 0) >= 2) {
        issues.push({
          category: 'selector',
          severity: 'warning',
          intentId: intent.id,
          message: `Brittle selector "${sel}" uses nested :nth-child(); prefer data-tour or data-testid.`,
        });
      }
    }
  }

  // 5. Adversarial refusal eval
  const queries = options.unanswerableQueries ?? [];
  let refusalPassed = 0;
  if (queries.length > 0) {
    const router = new IntentRouter({
      intents,
      siteIndex: options.siteIndex ?? null,
      minConfidence: options.minConfidence,
    });
    for (const q of queries) {
      const res = await router.match(q);
      if (res.status === 'unverified') {
        refusalPassed++;
      } else {
        issues.push({
          category: 'refusal',
          severity: 'error',
          intentId: res.intent?.id,
          message: `Unanswerable query "${q}" falsely matched "${res.intent?.id ?? res.title}" (score ${res.confidence}).`,
        });
      }
    }
  }

  const citationCoverage =
    prerequisiteCount === 0 ? 1 : Number((citedPrerequisiteCount / prerequisiteCount).toFixed(4));
  const hasErrors = issues.some((i) => i.severity === 'error');

  return {
    intentCount: intents.length,
    prerequisiteCount,
    citedPrerequisiteCount,
    citationCoverage,
    piiLeaks,
    rbacErrors,
    refusalTested: queries.length,
    refusalPassed,
    issues,
    ok: !hasErrors,
  };
}

/** Formats a concise CI scorecard for `walkloom eval`. */
export function formatEvalReport(report: EvalReport): string {
  const pct = Math.round(report.citationCoverage * 100);
  const lines: string[] = [
    `walkloom eval — ${report.ok ? 'PASS' : 'FAIL'}`,
    `  Intents:    ${report.intentCount}`,
    `  Citations:  ${report.citedPrerequisiteCount}/${report.prerequisiteCount} (${pct}%)`,
    `  PII leaks:  ${report.piiLeaks}`,
    `  RBAC errs:  ${report.rbacErrors}`,
  ];
  if (report.refusalTested > 0) {
    lines.push(`  Refusals:   ${report.refusalPassed}/${report.refusalTested}`);
  }
  for (const issue of report.issues) {
    const tag = issue.severity === 'error' ? 'ERROR' : 'WARN ';
    const scope = issue.intentId ? `[${issue.intentId}] ` : '';
    lines.push(`  ${tag} (${issue.category}) ${scope}${issue.message}`);
  }
  return lines.join('\n');
}
