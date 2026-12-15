import type { StepConfig } from '@walkloom/core';
import type { MultiPageConfig, MultiPageStepConfig, PageConfig } from '@walkloom/core/multipage';
import type { AIProvider } from '../providers';
import { serializeDOM } from '../semantic-targeting';
import { toStepConfig } from '../tour-builder';

export interface RefineTourResult {
  steps: StepConfig[];
  diff: {
    added: number;
    removed: number;
    modified: number;
    unchanged: number;
  };
}

export interface PageSnapshot {
  route: string;
  title?: string;
  /** Output of `serializeDOM()` for that route. */
  dom: string;
}

export interface MultiPageTourDraft {
  config: MultiPageConfig;
  pages: PageConfig[];
  steps: MultiPageStepConfig[];
}

function selectorKey(step: StepConfig): string {
  if (!step.target) return '';
  if (typeof step.target === 'string') return step.target;
  return step.target.selector ?? step.target.tour ?? step.target.testId ?? '';
}

function computeDiff(prev: StepConfig[], next: StepConfig[]): RefineTourResult['diff'] {
  const prevBySel = new Map<string, StepConfig>();
  for (const s of prev) prevBySel.set(selectorKey(s), s);
  const nextBySel = new Map<string, StepConfig>();
  for (const s of next) nextBySel.set(selectorKey(s), s);

  let added = 0;
  let removed = 0;
  let modified = 0;
  let unchanged = 0;

  for (const [key, s] of nextBySel) {
    const old = prevBySel.get(key);
    if (!old) {
      added++;
    } else if (
      old.title !== s.title ||
      old.content !== s.content ||
      old.placement !== s.placement
    ) {
      modified++;
    } else {
      unchanged++;
    }
  }
  for (const key of prevBySel.keys()) {
    if (!nextBySel.has(key)) removed++;
  }
  return { added, removed, modified, unchanged };
}

/**
 * Iteratively refines an existing tour using natural-language feedback
 * (e.g. "make step 3 shorter", "add a step for settings").
 */
export async function refineTourFromPrompt(
  provider: AIProvider,
  currentSteps: StepConfig[],
  feedback: string,
  options: { root?: HTMLElement; domContext?: string } = {},
): Promise<RefineTourResult> {
  if (!provider.generateTour) {
    throw new Error(
      `[WalkLoom AI] The "${provider.name}" provider does not support tour generation.`,
    );
  }
  const root = options.root ?? (typeof document !== 'undefined' ? document.body : undefined);
  const dom = options.domContext ?? (root ? serializeDOM(root) : JSON.stringify({ elements: [] }));

  const compactSteps = currentSteps.map((s, i) => ({
    index: i,
    selector: selectorKey(s),
    title: s.title ?? '',
    content: s.content ?? '',
    placement: s.placement,
  }));

  const prompt =
    `Refine this existing tour according to the feedback. Keep existing valid selectors unless changing targets.\n` +
    `Current steps: ${JSON.stringify(compactSteps)}\n` +
    `Feedback: ${JSON.stringify(feedback)}`;

  const drafted = await provider.generateTour(prompt, dom);
  const steps = drafted.flatMap((step): StepConfig[] => {
    const built = toStepConfig(step, root);
    return built ? [built] : [];
  });

  return { steps, diff: computeDiff(currentSteps, steps) };
}

/**
 * Builds a multi-page tour across multiple crawled/captured route snapshots.
 * Groups generated steps by route and outputs a `MultiPageConfig` ready for
 * `MultiPageCoordinator`.
 */
export async function buildMultiPageTour(
  provider: AIProvider,
  prompt: string,
  snapshots: PageSnapshot[],
  options: { tourId?: string } = {},
): Promise<MultiPageTourDraft> {
  if (!provider.generateTour) {
    throw new Error(
      `[WalkLoom AI] The "${provider.name}" provider does not support tour generation.`,
    );
  }

  const parsedSnapshots = snapshots.map((snap) => {
    let parsed: { elements?: Array<Record<string, unknown>> } = {};
    try {
      parsed = JSON.parse(snap.dom) as { elements?: Array<Record<string, unknown>> };
    } catch {
      parsed = {};
    }
    return {
      route: snap.route,
      title: snap.title,
      elements: (parsed.elements ?? []).slice(0, 60),
    };
  });

  const combinedDom = JSON.stringify({ pages: parsedSnapshots });
  const multiPrompt = `${prompt}\n\nThis is a multi-page application. For every step, return a selector matching an element from one of the pages in the JSON above, ordered by workflow across pages.`;

  const drafted = await provider.generateTour(multiPrompt, combinedDom);

  const pageStepsMap = new Map<string, string[]>();
  const steps: MultiPageStepConfig[] = [];

  drafted.forEach((step, idx) => {
    const id = `mp-step-${idx + 1}`;
    const route =
      findRouteForSelector(parsedSnapshots, step.selector) ?? snapshots[0]?.route ?? '/';
    if (!pageStepsMap.has(route)) pageStepsMap.set(route, []);
    pageStepsMap.get(route)!.push(id);
    steps.push({
      id,
      target: step.selector || 'body',
      title: step.title,
      content: step.content,
      ...(step.placement ? { placement: step.placement } : {}),
      route,
    });
  });

  const pages: PageConfig[] = [];
  for (const snap of snapshots) {
    const stepIds = pageStepsMap.get(snap.route);
    if (stepIds && stepIds.length > 0) {
      pages.push({ url: snap.route, stepIds });
    }
  }

  const config: MultiPageConfig = {
    tourId: options.tourId ?? 'ai-multipage-tour',
    pages,
    steps,
    navigateOnPageComplete: true,
    autoResume: true,
  };

  return { config, pages, steps };
}

/**
 * Heuristic check that `selector` targets an element entry from `serializeDOM()`
 * output (no live DOM needed, e.g. in the CLI). Matches id, `data-tour`,
 * `data-testid`, `aria-label`, or tag + every listed class.
 */
export function matchesSerializedElement(el: Record<string, unknown>, selector: string): boolean {
  const attrs = (el['dataAttrs'] as Record<string, string> | undefined) ?? {};
  const id = /#([a-zA-Z0-9_-]+)/.exec(selector)?.[1];
  if (id && el['id'] === id) return true;
  const tour = /data-tour=["']([^"']+)["']/.exec(selector)?.[1];
  if (tour && attrs['data-tour'] === tour) return true;
  const testId = /data-testid=["']([^"']+)["']/.exec(selector)?.[1];
  if (testId && attrs['data-testid'] === testId) return true;
  const aria = /aria-label=["']([^"']+)["']/.exec(selector)?.[1];
  if (aria && el['ariaLabel'] === aria) return true;

  const tag = /^[a-z][a-z0-9-]*/i.exec(selector)?.[0]?.toLowerCase();
  if (tag && tag !== el['tag']) return false;
  const classes = Array.from(selector.matchAll(/\.([a-zA-Z_-][\w-]*)/g), (m) => m[1]!);
  if (classes.length > 0) {
    const have = new Set(String(el['classes'] ?? '').split(/\s+/));
    return classes.every((c) => have.has(c));
  }
  return selector === el['tag'];
}

function findRouteForSelector(
  pages: Array<{ route: string; elements: Array<Record<string, unknown>> }>,
  selector: string,
): string | undefined {
  if (!selector) return pages[0]?.route;
  for (const page of pages) {
    if (page.elements.some((el) => matchesSerializedElement(el, selector))) return page.route;
  }
  return undefined;
}

/** Exports drafted steps to static JSON or TypeScript config (zero runtime AI). */
export function exportTourConfig(
  steps: StepConfig[],
  options: { id?: string; format?: 'json' | 'ts' } = {},
): string {
  const id = options.id ?? 'generated-tour';
  const format = options.format ?? 'json';
  const config = { id, steps };

  if (format === 'ts') {
    return (
      `import type { WalkLoomConfig } from '@walkloom/core';\n\n` +
      `export const tourConfig: WalkLoomConfig = ${JSON.stringify(config, null, 2)};\n`
    );
  }
  return `${JSON.stringify(config, null, 2)}\n`;
}
