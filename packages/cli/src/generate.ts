import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { StepConfig } from '@walkloom/core';
import { buildTourFromPrompt, type AIProvider } from '@walkloom/ai';
import {
  buildMultiPageTour,
  exportTourConfig,
  matchesSerializedElement,
  refineTourFromPrompt,
  type MultiPageTourDraft,
  type PageSnapshot,
} from '@walkloom/ai/build';
import type { CheckBrowser } from './check';

export interface GenerateOptions {
  prompt: string;
  provider: AIProvider;
  url?: string;
  routes?: string[];
  /** Optional pre-captured DOM JSON file instead of launching Playwright. */
  domFile?: string;
  launch?: () => Promise<CheckBrowser>;
  outFile?: string;
  format?: 'json' | 'ts';
  id?: string;
  /** Optional interactive refinement callback; return feedback string or `null` to accept. */
  promptRefinement?: (steps: StepConfig[], preview: string) => Promise<string | null>;
}

export interface GenerateResult {
  steps: StepConfig[];
  multiPage?: MultiPageTourDraft;
  output: string;
  outFile?: string;
}

/**
 * Self-contained DOM capture script injected into Playwright pages; mirrors
 * `@walkloom/ai`'s `serializeDOM()` schema without importing `@walkloom/ai` inside the browser.
 */
/* c8 ignore start -- executes inside Playwright page */
export function CAPTURE_DOM_PROBE(): string {
  const MAX_ELEMENTS = 150;
  const tags = new Set(['A', 'BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'DETAILS', 'SUMMARY']);
  const elements: Array<Record<string, unknown>> = [];

  const isVisible = (el: HTMLElement) =>
    typeof el.checkVisibility === 'function'
      ? el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
      : el.getClientRects().length > 0;

  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT, {
    acceptNode(node) {
      const el = node as HTMLElement;
      if (!isVisible(el)) return NodeFilter.FILTER_REJECT;
      if (
        tags.has(el.tagName) ||
        el.hasAttribute('role') ||
        el.hasAttribute('tabindex') ||
        el.hasAttribute('data-tour') ||
        el.hasAttribute('data-testid') ||
        el.id
      ) {
        return NodeFilter.FILTER_ACCEPT;
      }
      return NodeFilter.FILTER_SKIP;
    },
  });

  while (walker.nextNode() && elements.length < MAX_ELEMENTS) {
    const el = walker.currentNode as HTMLElement;
    const entry: Record<string, unknown> = { tag: el.tagName.toLowerCase() };
    if (el.id) entry.id = el.id;
    const text = el.textContent?.trim();
    if (text) entry.text = text.replace(/\s+/g, ' ').slice(0, 80);
    if (el.className && typeof el.className === 'string') {
      const cls = el.className.split(/\s+/).slice(0, 5).join(' ');
      if (cls) entry.classes = cls;
    }
    const aria = el.getAttribute('aria-label');
    if (aria) entry.ariaLabel = aria.slice(0, 60);
    const role = el.getAttribute('role');
    if (role) entry.role = role;
    const dataAttrs: Record<string, string> = {};
    for (const attr of el.attributes) {
      if (attr.name.startsWith('data-')) dataAttrs[attr.name] = attr.value.slice(0, 40);
    }
    if (Object.keys(dataAttrs).length > 0) entry.dataAttrs = dataAttrs;
    const ph = el.getAttribute('placeholder');
    if (ph) entry.placeholder = ph.slice(0, 40);
    elements.push(entry);
  }

  return JSON.stringify({
    page: { title: document.title, url: location.pathname, elementCount: elements.length },
    elements,
  });
}
/* c8 ignore stop */

export function formatGeneratedPreview(steps: StepConfig[]): string {
  if (steps.length === 0) return 'No steps generated.';
  return steps
    .map((s, i) => {
      const target =
        typeof s.target === 'string'
          ? s.target
          : (s.target?.selector ?? s.target?.tour ?? '(modal)');
      return `  ${i + 1}. [${target}] ${s.title ?? '(untitled)'}\n     ${s.content ?? ''}`;
    })
    .join('\n');
}

function parseElements(domJson: string): Array<Record<string, unknown>> | null {
  try {
    return (JSON.parse(domJson) as { elements?: Array<Record<string, unknown>> }).elements ?? [];
  } catch {
    return null; // unparseable capture: don't filter
  }
}

function multiPageSteps(draft: MultiPageTourDraft): StepConfig[] {
  return draft.steps.map((s) => ({
    id: s.id,
    target: { selector: s.target },
    title: s.title,
    content: s.content,
    data: { route: s['route'] },
  }));
}

/**
 * Generates a runnable tour from a natural-language prompt, optionally crawling
 * routes with Playwright, entering an interactive refinement loop, and writing static config.
 */
export async function generateTour(options: GenerateOptions): Promise<GenerateResult> {
  const snapshots: PageSnapshot[] = [];

  if (options.domFile) {
    snapshots.push({ route: '/', dom: await readFile(options.domFile, 'utf8') });
  } else if (options.url && options.launch) {
    const routes = options.routes && options.routes.length > 0 ? options.routes : ['/'];
    const browser = await options.launch();
    try {
      const page = await browser.newPage();
      try {
        for (const route of routes) {
          const targetUrl = new URL(route, options.url).toString();
          await page.goto(targetUrl, { waitUntil: 'load' });
          const dom = await page.evaluate(CAPTURE_DOM_PROBE, undefined as unknown as undefined);
          snapshots.push({ route, dom });
        }
      } finally {
        await page.close();
      }
    } finally {
      await browser.close();
    }
  } else {
    snapshots.push({
      route: '/',
      dom: JSON.stringify({ page: { title: 'App', url: '/' }, elements: [] }),
    });
  }

  let steps: StepConfig[];
  let multiPage: MultiPageTourDraft | undefined;

  if (snapshots.length > 1) {
    multiPage = await buildMultiPageTour(options.provider, options.prompt, snapshots, {
      tourId: options.id,
    });
    steps = multiPageSteps(multiPage);
  } else {
    const dom = snapshots[0]!.dom;
    if (typeof document !== 'undefined' && !options.url && !options.domFile) {
      steps = await buildTourFromPrompt(options.provider, options.prompt);
    } else {
      if (!options.provider.generateTour) {
        throw new Error(
          `[WalkLoom AI] The "${options.provider.name}" provider does not support tour generation.`,
        );
      }
      const drafted = await options.provider.generateTour(options.prompt, dom);
      const elements = options.url || options.domFile ? parseElements(dom) : null;
      steps = drafted.flatMap((s): StepConfig[] => {
        if (!s.selector) return [{ type: 'modal', title: s.title, content: s.content }];
        if (elements && !elements.some((el) => matchesSerializedElement(el, s.selector))) {
          return [];
        }
        return [
          {
            target: { selector: s.selector },
            title: s.title,
            content: s.content,
            ...(s.placement ? { placement: s.placement } : {}),
          },
        ];
      });
    }
  }

  if (options.promptRefinement) {
    while (true) {
      const feedback = await options.promptRefinement(steps, formatGeneratedPreview(steps));
      if (!feedback || feedback.trim() === '' || feedback.trim().toLowerCase() === 'accept') {
        break;
      }
      if (multiPage) {
        // Refine across all routes so the output keeps its page structure.
        const refinePrompt =
          `${options.prompt}\n\nCurrent steps: ${JSON.stringify(multiPage.steps)}\n` +
          `Refinement feedback: ${JSON.stringify(feedback)}`;
        multiPage = await buildMultiPageTour(options.provider, refinePrompt, snapshots, {
          tourId: options.id,
        });
        steps = multiPageSteps(multiPage);
        continue;
      }
      const refined = await refineTourFromPrompt(options.provider, steps, feedback, {
        domContext: snapshots[0]!.dom,
      });
      steps = refined.steps;
    }
  }

  const output = multiPage
    ? `${JSON.stringify(multiPage.config, null, 2)}\n`
    : exportTourConfig(steps, { id: options.id, format: options.format });

  if (options.outFile) {
    await mkdir(dirname(options.outFile), { recursive: true });
    await writeFile(options.outFile, output);
  }

  return { steps, multiPage, output, outFile: options.outFile };
}
