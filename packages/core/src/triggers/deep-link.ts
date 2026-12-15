import type { WalkLoomEngine } from '../engine/engine';

export interface DeepLinkOptions {
  /** Query parameter carrying the tour id (default `'tour'`). */
  tourParam?: string;
  /** Query parameter carrying the step index or id (default `'step'`). */
  stepParam?: string;
  /** Whether numeric `step` values in URLs are 1-based or 0-based (default `1`). */
  stepBase?: 0 | 1;
  /** Strip tour query params via `history.replaceState` after opening (default `false`). */
  cleanUrl?: boolean;
  /** Queue priority when a deep link matches so it outranks auto triggers (default `1e9`). */
  priority?: number;
  /** Explicit URL or search string (defaults to `window.location.search`). */
  url?: string;
  /** Called when a registered tour matches and launches from a deep link. */
  onDeepLink?: (match: { tourId: string; stepIndex: number }) => void;
}

export interface ParsedTourLink {
  tourId: string;
  /** Zero-based step index when the link specified a numeric step. */
  stepIndex?: number;
  /** Step id when the link specified a non-numeric step identifier. */
  stepId?: string;
}

const DEFAULT_TOUR_PARAM = 'tour';
const DEFAULT_STEP_PARAM = 'step';

function toSearchParams(input?: string | URLSearchParams | Location): URLSearchParams | null {
  if (input instanceof URLSearchParams) return input;
  const raw =
    typeof input === 'string'
      ? input
      : input && typeof input === 'object' && 'search' in input
        ? input.search
        : typeof window !== 'undefined'
          ? window.location.search
          : '';
  if (!raw) return null;
  const qIndex = raw.indexOf('?');
  const search = qIndex >= 0 ? raw.slice(qIndex) : raw.includes('=') ? `?${raw}` : '';
  return search ? new URLSearchParams(search) : null;
}

/**
 * Extracts `{ tourId, stepIndex?, stepId? }` from a URL, search string, or
 * `URLSearchParams` (e.g. `?tour=billing&step=3` -> `{ tourId: 'billing', stepIndex: 2 }`).
 */
export function parseTourLink(
  input?: string | URLSearchParams | Location,
  options: Pick<DeepLinkOptions, 'tourParam' | 'stepParam' | 'stepBase'> = {},
): ParsedTourLink | null {
  const params = toSearchParams(input);
  if (!params) return null;

  const tourParam = options.tourParam ?? DEFAULT_TOUR_PARAM;
  const stepParam = options.stepParam ?? DEFAULT_STEP_PARAM;
  const stepBase = options.stepBase ?? 1;

  const tourId = params.get(tourParam)?.trim();
  if (!tourId) return null;

  const rawStep = params.get(stepParam)?.trim();
  if (!rawStep) return { tourId };

  if (/^-?\d+$/.test(rawStep)) {
    const n = Number(rawStep);
    return { tourId, stepIndex: Math.max(0, n - stepBase) };
  }
  return { tourId, stepId: rawStep };
}

/** Builds a shareable deep-link URL such as `https://app.example/billing?tour=billing&step=3`. */
export function buildTourLink(
  baseUrl: string | URL,
  tourId: string,
  step?: number | string,
  options: Pick<DeepLinkOptions, 'tourParam' | 'stepParam' | 'stepBase'> = {},
): string {
  const u = new URL(String(baseUrl), 'http://localhost');
  const tourParam = options.tourParam ?? DEFAULT_TOUR_PARAM;
  const stepParam = options.stepParam ?? DEFAULT_STEP_PARAM;
  const stepBase = options.stepBase ?? 1;

  u.searchParams.set(tourParam, tourId);
  if (step !== undefined) {
    const encoded = typeof step === 'number' ? String(Math.max(0, step) + stepBase) : step;
    u.searchParams.set(stepParam, encoded);
  }
  if (typeof baseUrl === 'string' && !/^[a-zA-Z][a-zA-Z\d+.-]*:/.test(baseUrl)) {
    return `${u.pathname}${u.search}${u.hash}`;
  }
  return u.toString();
}

/** Maps a parsed deep link to a valid 0-based step index for `engine`. */
export function resolveDeepLinkStep(engine: WalkLoomEngine, link: ParsedTourLink): number {
  const steps = engine.getState().steps;
  if (steps.length === 0) return 0;
  if (link.stepId) {
    const idx = steps.findIndex((s) => s.id === link.stepId);
    if (idx >= 0) return idx;
  }
  if (link.stepIndex !== undefined) {
    return Math.max(0, Math.min(link.stepIndex, steps.length - 1));
  }
  return 0;
}

/** Removes deep-link query params from the active browser URL via `history.replaceState`. */
export function cleanDeepLinkUrl(
  options: Pick<DeepLinkOptions, 'tourParam' | 'stepParam'> = {},
): void {
  if (typeof window === 'undefined' || typeof history?.replaceState !== 'function') return;
  const u = new URL(window.location.href);
  const tp = options.tourParam ?? DEFAULT_TOUR_PARAM;
  const sp = options.stepParam ?? DEFAULT_STEP_PARAM;
  if (!u.searchParams.has(tp) && !u.searchParams.has(sp)) return;
  u.searchParams.delete(tp);
  u.searchParams.delete(sp);
  history.replaceState(history.state, '', `${u.pathname}${u.search}${u.hash}`);
}
