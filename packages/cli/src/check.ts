import type { StepConfig, TargetConfig, WalkLoomConfig } from '@walkloom/core';

/**
 * Tour health check.
 *
 * The single most-reported developer pain with every tour library is that
 * tours break silently: someone renames a class in a redesign, the target
 * stops resolving, and the tour just stops appearing. There is no error, no
 * alert, and usually no one notices until a customer mentions it.
 *
 * This opens the real app in a headless browser, visits each tour's route and
 * tries to resolve every step's target the way the engine would — then fails
 * CI if anything is missing, ambiguous or invisible.
 */

export type CheckStatus = 'ok' | 'missing' | 'ambiguous' | 'hidden' | 'skipped';

export interface StepCheck {
  tourId: string;
  stepIndex: number;
  stepId: string;
  /** What the step asked for, as written in the config. */
  target: string | null;
  status: CheckStatus;
  /** How many elements matched (0 = missing, >1 = ambiguous). */
  matches: number;
  message: string;
  /** Route the step was checked on. */
  url: string;
}

export interface TourCheck {
  tourId: string;
  url: string;
  steps: StepCheck[];
  /** Tour-level problem (page failed to load), if any. */
  error?: string;
}

export interface CheckReport {
  ok: boolean;
  checked: number;
  failures: number;
  tours: TourCheck[];
}

export interface CheckOptions {
  /** Base URL of the running app. */
  url: string;
  /** Tour configs to check. */
  tours: WalkLoomConfig[];
  /** Milliseconds to wait for a target before calling it missing. */
  timeout?: number;
  /** Treat an ambiguous target (several matches) as a failure. Default true. */
  strict?: boolean;
  /** Search open shadow roots and same-origin iframes. */
  deep?: boolean;
  /** Supplies a Playwright-like browser. Injected so the CLI can stay light. */
  launch?: () => Promise<CheckBrowser>;
}

/** The slice of Playwright's API the checker needs. */
export interface CheckPage {
  goto(url: string, options?: { waitUntil?: 'load' | 'domcontentloaded' }): Promise<unknown>;
  evaluate<R, A>(fn: (arg: A) => R, arg: A): Promise<R>;
  close(): Promise<void>;
}

export interface CheckBrowser {
  newPage(): Promise<CheckPage>;
  close(): Promise<void>;
}

/** What `resolveProbe` is handed, and gives back, inside the page. */
interface ProbeInput {
  target: Record<string, unknown> | string;
  timeout: number;
  deep: boolean;
}

interface ProbeResult {
  matches: number;
  visible: number;
}

/**
 * Runs inside the page. Deliberately self-contained — it is serialized and
 * injected, so it cannot import anything — and mirrors the engine's
 * resolution order, with one difference that is the whole point of the
 * checker: it counts *all* matches rather than stopping at the first, so an
 * ambiguous selector can be reported instead of silently picking one.
 */
/* c8 ignore start -- executes in the browser, covered by the CLI's own tests via a fake page */
export function resolveProbe(input: ProbeInput): Promise<ProbeResult> {
  const { target, timeout, deep } = input;

  const roots = (): Array<Document | ShadowRoot> => {
    const out: Array<Document | ShadowRoot> = [document];
    if (!deep) return out;
    const seen = new Set<Document | ShadowRoot>();
    for (let i = 0; i < out.length; i++) {
      const root = out[i]!;
      if (seen.has(root)) continue;
      seen.add(root);
      for (const el of root.querySelectorAll<HTMLElement>('*')) {
        if (el.shadowRoot) out.push(el.shadowRoot);
        if (el instanceof HTMLIFrameElement) {
          try {
            if (el.contentDocument) out.push(el.contentDocument);
          } catch {
            /* cross-origin */
          }
        }
      }
    }
    return out;
  };

  const queryAll = (selector: string): HTMLElement[] => {
    const out: HTMLElement[] = [];
    for (const root of roots()) {
      try {
        out.push(...root.querySelectorAll<HTMLElement>(selector));
      } catch {
        return [];
      }
    }
    return out;
  };

  const config: Record<string, unknown> =
    typeof target === 'string' ? { tour: target } : (target ?? {});

  const byAttr = (attr: string, value: string) =>
    queryAll(`[${attr}]`).filter((el) => el.getAttribute(attr) === value);

  const byText = (text: string) => {
    const needle = text.toLowerCase();
    return queryAll('*').filter((el) =>
      Array.from(el.childNodes)
        .filter((n) => n.nodeType === Node.TEXT_NODE)
        .map((n) => n.textContent?.trim() ?? '')
        .join(' ')
        .toLowerCase()
        .includes(needle),
    );
  };

  const find = (): HTMLElement[] => {
    if (typeof config.tour === 'string') {
      const hit = byAttr('data-tour', config.tour);
      if (hit.length > 0) return hit;
    }
    if (typeof config.selector === 'string') {
      const hit = queryAll(config.selector);
      if (hit.length > 0) return hit;
    }
    if (typeof config.role === 'string') {
      const hit = byAttr('role', config.role);
      if (hit.length > 0) return hit;
    }
    if (typeof config.text === 'string') {
      const hit = byText(config.text);
      if (hit.length > 0) return hit;
    }
    if (typeof config.testId === 'string') {
      const hit = byAttr('data-testid', config.testId);
      if (hit.length > 0) return hit;
    }
    return [];
  };

  const visible = (el: HTMLElement) =>
    typeof el.checkVisibility === 'function'
      ? el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
      : el.getClientRects().length > 0;

  const deadline = Date.now() + timeout;
  return new Promise<ProbeResult>((resolve) => {
    const attempt = () => {
      const found = find();
      const seen = found.filter(visible);
      if (seen.length > 0 || Date.now() > deadline) {
        resolve({ matches: found.length, visible: seen.length });
        return;
      }
      setTimeout(attempt, 100);
    };
    attempt();
  });
}
/* c8 ignore stop */

/** The route a step should be checked on, if the config names one. */
function stepUrl(base: string, tour: WalkLoomConfig, step: StepConfig): string {
  const route = (step.data as Record<string, unknown> | undefined)?.route ?? routeOf(tour);
  if (typeof route !== 'string') return base;
  try {
    return new URL(route, base).toString();
  } catch {
    return base;
  }
}

function routeOf(tour: WalkLoomConfig): string | undefined {
  const route = tour.triggers?.route;
  const first = Array.isArray(route) ? route[0] : route;
  // Only literal paths can be visited; patterns and RegExps are skipped.
  return typeof first === 'string' && !first.includes('*') && !first.includes(':')
    ? first
    : undefined;
}

function describeTarget(target: StepConfig['target']): string | null {
  if (!target) return null;
  if (typeof target === 'string') return target;
  const config = target as TargetConfig;
  return (
    config.tour ??
    config.selector ??
    config.testId ??
    config.role ??
    config.text ??
    (config.virtual ? 'virtual anchor' : null) ??
    (config.element ? 'element reference' : null)
  );
}

/** Steps that legitimately have no DOM target. */
const ANCHORLESS = new Set(['modal', 'banner', 'slideout']);

/**
 * Opens the app and resolves every step's target. Pure orchestration: the
 * browser is injected, so this is testable without launching anything.
 */
export async function checkTours(options: CheckOptions): Promise<CheckReport> {
  const { url, tours, timeout = 5000, strict = true, deep = false } = options;
  if (!options.launch) {
    throw new Error(
      '[WalkLoom] `walkloom check` needs Playwright. Install it with `npm i -D playwright` and run `npx playwright install chromium`.',
    );
  }

  const browser = await options.launch();
  const report: CheckReport = { ok: true, checked: 0, failures: 0, tours: [] };

  try {
    for (const tour of tours) {
      const tourId = tour.id ?? 'tour';
      const tourUrl = stepUrl(url, tour, {} as StepConfig);
      const result: TourCheck = { tourId, url: tourUrl, steps: [] };
      report.tours.push(result);

      const page = await browser.newPage();
      try {
        let currentUrl = '';
        for (const [index, step] of tour.steps.entries()) {
          const stepId = step.id ?? `step-${index}`;
          const target = describeTarget(step.target);
          const pageUrl = stepUrl(url, tour, step);

          const push = (status: CheckStatus, matches: number, message: string) => {
            result.steps.push({
              tourId,
              stepIndex: index,
              stepId,
              target,
              status,
              matches,
              message,
              url: pageUrl,
            });
            report.checked++;
            if (status !== 'ok' && status !== 'skipped') report.failures++;
          };

          if (!step.target) {
            const type = step.type ?? 'tooltip';
            if (ANCHORLESS.has(type)) {
              push('skipped', 0, `${type} step needs no target`);
            } else {
              push('missing', 0, `a ${type} step must have a target`);
            }
            continue;
          }
          if (typeof step.target === 'object' && (step.target.virtual || step.target.element)) {
            // Coordinates and live element references cannot be checked from
            // a cold page load; they only exist at runtime.
            push('skipped', 0, 'runtime anchor (virtual or element reference)');
            continue;
          }

          if (pageUrl !== currentUrl) {
            await page.goto(pageUrl, { waitUntil: 'load' });
            currentUrl = pageUrl;
          }

          const probe = await page.evaluate(resolveProbe, {
            target: step.target as Record<string, unknown> | string,
            timeout,
            deep,
          });

          if (probe.matches === 0) {
            push('missing', 0, `no element matches "${target}"`);
          } else if (probe.visible === 0) {
            push('hidden', probe.matches, `"${target}" exists but is not visible`);
          } else if (strict && probe.matches > 1) {
            push(
              'ambiguous',
              probe.matches,
              `"${target}" matches ${probe.matches} elements; the tour will pick the first`,
            );
          } else {
            push('ok', probe.matches, 'resolved');
          }
        }
      } catch (err) {
        result.error = err instanceof Error ? err.message : String(err);
        report.failures++;
      } finally {
        await page.close();
      }
    }
  } finally {
    await browser.close();
  }

  report.ok = report.failures === 0;
  return report;
}

const ICONS: Record<CheckStatus, string> = {
  ok: '✓',
  missing: '✗',
  ambiguous: '!',
  hidden: '○',
  skipped: '-',
};

/** Human-readable report. */
export function formatCheckReport(report: CheckReport): string {
  const lines: string[] = [];

  for (const tour of report.tours) {
    lines.push(`\n${tour.tourId}  ${tour.url}`);
    if (tour.error) {
      lines.push(`  ! could not check: ${tour.error}`);
      continue;
    }
    for (const step of tour.steps) {
      const label = step.target ? `"${step.target}"` : '(no target)';
      const suffix = step.status === 'ok' ? '' : `  - ${step.message}`;
      lines.push(`  ${ICONS[step.status]} step ${step.stepIndex + 1} ${label}${suffix}`);
    }
  }

  lines.push('');
  lines.push(
    report.ok
      ? `All ${report.checked} step targets resolved.`
      : `${report.failures} of ${report.checked} step targets need attention.`,
  );
  return lines.join('\n');
}
