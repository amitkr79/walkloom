import type { NavigatorMatchResult } from './types';

export interface GoalDeepLinkParams {
  goal: string;
  step?: number;
  lang?: string;
  autoStart?: boolean;
}

export interface GoalDeepLinkOptions {
  /** Query parameter key for the goal/intent ID. Default `'wl_goal'`. */
  goalParam?: string;
  /** Query parameter key for the starting step index. Default `'wl_step'`. */
  stepParam?: string;
  /** Query parameter key for preferred language code. Default `'wl_lang'`. */
  langParam?: string;
  /** Query parameter key to skip Step-0 checklist and start immediately. Default `'wl_start'`. */
  autoStartParam?: string;
}

function extractQueryString(raw: string): string {
  // Supports full HTTPS URLs, custom RN schemes (`app://tour?wl_goal=...`),
  // bare query strings (`?wl_goal=...`), and hash routes (`#/home?wl_goal=...`).
  const qIdx = raw.indexOf('?');
  if (qIdx === -1) return '';
  const afterQ = raw.slice(qIdx + 1);
  // Trim trailing fragment only when `?` appeared before `#`.
  const hashIdx = afterQ.indexOf('#');
  return hashIdx === -1 ? afterQ : afterQ.slice(0, hashIdx);
}

/**
 * Parses a shareable guided-recipe deep link from a Web URL, hash route,
 * query string, or React Native deep link (`scheme://path?wl_goal=...`).
 */
export function parseGoalDeepLink(
  input?: string,
  options: GoalDeepLinkOptions = {},
): GoalDeepLinkParams | null {
  const raw = input ?? (typeof location !== 'undefined' ? `${location.href}` : '');
  if (!raw) return null;

  const qs = extractQueryString(raw);
  if (!qs) return null;

  const params = new URLSearchParams(qs);
  const goal = params.get(options.goalParam ?? 'wl_goal')?.trim();
  if (!goal) return null;

  const stepRaw = params.get(options.stepParam ?? 'wl_step');
  const parsedStep = stepRaw !== null ? Number.parseInt(stepRaw, 10) : NaN;
  const step = Number.isFinite(parsedStep) && parsedStep >= 0 ? parsedStep : undefined;

  const lang = params.get(options.langParam ?? 'wl_lang')?.trim() || undefined;
  const startRaw = params.get(options.autoStartParam ?? 'wl_start')?.toLowerCase();
  const autoStart = startRaw === '1' || startRaw === 'true' ? true : undefined;

  return {
    goal,
    ...(step !== undefined ? { step } : {}),
    ...(lang ? { lang } : {}),
    ...(autoStart !== undefined ? { autoStart } : {}),
  };
}

/**
 * Builds a shareable URL or deep link that launches directly into a verified
 * WalkLoom guided recipe (great for support tickets, emails, and docs).
 */
export function buildGoalDeepLink(
  baseUrl: string,
  link: GoalDeepLinkParams,
  options: GoalDeepLinkOptions = {},
): string {
  const goalParam = options.goalParam ?? 'wl_goal';
  const stepParam = options.stepParam ?? 'wl_step';
  const langParam = options.langParam ?? 'wl_lang';
  const autoStartParam = options.autoStartParam ?? 'wl_start';

  const params = new URLSearchParams();
  params.set(goalParam, link.goal);
  if (link.step !== undefined && link.step >= 0) params.set(stepParam, String(link.step));
  if (link.lang) params.set(langParam, link.lang);
  if (link.autoStart) params.set(autoStartParam, '1');

  const query = params.toString();
  const hashIdx = baseUrl.indexOf('#');
  if (hashIdx !== -1) {
    const beforeHash = baseUrl.slice(0, hashIdx);
    const hash = baseUrl.slice(hashIdx);
    const sep = hash.includes('?') ? '&' : '?';
    return `${beforeHash}${hash}${sep}${query}`;
  }
  const sep = baseUrl.includes('?') ? '&' : '?';
  return `${baseUrl}${sep}${query}`;
}

export interface GoalDeepLinkRunner {
  startIntentById(
    intentId: string,
    options?: { fromStep?: number; autoStart?: boolean },
  ): Promise<NavigatorMatchResult>;
}

/**
 * Parses a deep link and launches the corresponding verified intent on a
 * `NavigatorRuntime` (returns `null` when no deep link goal is present).
 */
export async function runGoalDeepLink(
  runner: GoalDeepLinkRunner,
  input?: string,
  options?: GoalDeepLinkOptions,
): Promise<{ params: GoalDeepLinkParams; result: NavigatorMatchResult } | null> {
  const params = parseGoalDeepLink(input, options);
  if (!params) return null;
  const result = await runner.startIntentById(params.goal, {
    fromStep: params.step,
    autoStart: params.autoStart,
  });
  return { params, result };
}
