import type { WalkLoomConfig } from '@walkloom/core';
import { generateTourCode } from '@walkloom/devtools/codegen';

export type SourceLibrary = 'driver.js' | 'intro.js' | 'react-joyride' | 'shepherd.js' | 'appcues';

export interface MigrationResult {
  source: SourceLibrary;
  output: string;
  stepsConverted: number;
  warnings: string[];
  manualReviewNeeded: string[];
}

interface DriverJSStep {
  element?: string;
  popover?: {
    title?: string;
    description?: string;
    side?: string;
    align?: string;
    showButtons?: string[];
    disableButtons?: string[];
    nextBtnText?: string;
    prevBtnText?: string;
    doneBtnText?: string;
    showProgress?: boolean;
    popoverClass?: string;
    onNextClick?: unknown;
    onPrevClick?: unknown;
    onCloseClick?: unknown;
  };
}

interface IntroJSStep {
  element?: string;
  intro?: string;
  title?: string;
  position?: string;
  tooltipClass?: string;
  highlightClass?: string;
  scrollTo?: string;
  disableInteraction?: boolean;
}

interface JoyrideStep {
  target: string;
  content: string | unknown;
  title?: string;
  placement?: string;
  disableBeacon?: boolean;
  disableOverlay?: boolean;
  disableOverlayClose?: boolean;
  disableScrolling?: boolean;
  event?: string;
  hideBackButton?: boolean;
  hideCloseButton?: boolean;
  hideFooter?: boolean;
  isFixed?: boolean;
  offset?: number;
  spotlightClicks?: boolean;
  spotlightPadding?: number;
  styles?: unknown;
  locale?: Record<string, string>;
}

interface ShepherdStep {
  id?: string;
  text?: string | string[];
  title?: string;
  attachTo?: { element?: string; on?: string };
  buttons?: Array<{ text?: string; action?: unknown; classes?: string; type?: string }>;
  classes?: string;
  scrollTo?: boolean;
  canClickTarget?: boolean;
  cancelIcon?: { enabled?: boolean };
  highlightClass?: string;
  modalOverlayOpeningPadding?: number;
  when?: Record<string, unknown>;
}

function mapDriverPlacement(side?: string, align?: string): string {
  if (!side) return 'bottom';
  const placements: Record<string, string> = {
    top: 'top',
    bottom: 'bottom',
    left: 'left',
    right: 'right',
  };
  const base = placements[side] ?? 'bottom';
  if (align === 'start') return `${base}-start`;
  if (align === 'end') return `${base}-end`;
  return base;
}

function mapIntroPlacement(position?: string): string {
  const placements: Record<string, string> = {
    top: 'top',
    bottom: 'bottom',
    left: 'left',
    right: 'right',
    'top-left-aligned': 'top-start',
    'top-right-aligned': 'top-end',
    'bottom-left-aligned': 'bottom-start',
    'bottom-right-aligned': 'bottom-end',
    auto: 'auto',
    floating: 'auto',
  };
  return placements[position ?? ''] ?? 'bottom';
}

function mapShepherdPlacement(on?: string): string {
  const placements: Record<string, string> = {
    top: 'top',
    'top-start': 'top-start',
    'top-end': 'top-end',
    bottom: 'bottom',
    'bottom-start': 'bottom-start',
    'bottom-end': 'bottom-end',
    left: 'left',
    'left-start': 'left-start',
    'left-end': 'left-end',
    right: 'right',
    'right-start': 'right-start',
    'right-end': 'right-end',
  };
  return placements[on ?? ''] ?? 'bottom';
}

export function migrateFromDriverJS(config: {
  steps?: DriverJSStep[];
  showProgress?: boolean;
  animate?: boolean;
  overlayColor?: string;
  allowClose?: boolean;
  stagePadding?: number;
  stageRadius?: number;
  popoverClass?: string;
  showButtons?: string[];
  [key: string]: unknown;
}): MigrationResult {
  const warnings: string[] = [];
  const manualReviewNeeded: string[] = [];
  const steps = config.steps ?? [];

  const convertedSteps = steps.map((step, i) => {
    const converted: Record<string, unknown> = {};

    if (step.element) {
      converted.target = { selector: step.element };
    } else {
      converted.type = 'modal';
      warnings.push(`Step ${i}: No element — converted to modal type`);
    }

    if (step.popover) {
      if (step.popover.title) converted.title = step.popover.title;
      if (step.popover.description) converted.content = step.popover.description;
      converted.placement = mapDriverPlacement(step.popover.side, step.popover.align);

      if (step.popover.onNextClick || step.popover.onPrevClick || step.popover.onCloseClick) {
        manualReviewNeeded.push(
          `Step ${i}: Has custom click handlers — migrate to onBeforeShow/onShow/onHide hooks`,
        );
      }

      if (step.popover.popoverClass) {
        warnings.push(
          `Step ${i}: popoverClass "${step.popover.popoverClass}" — use WalkLoom theme system instead`,
        );
      }
    }

    return converted;
  });

  const tourConfig: Record<string, unknown> = {
    steps: convertedSteps,
  };

  if (config.showProgress !== undefined) {
    tourConfig.showProgress = config.showProgress;
  }
  if (config.allowClose === false) {
    tourConfig.behavior = { escapeToClose: false };
  }
  if (config.stagePadding) {
    warnings.push(`stagePadding: ${config.stagePadding} — use spotlight.padding in step config`);
  }

  const output = `import { WalkLoom } from '@walkloom/core';
import { WalkLoomUI } from '@walkloom/ui';

const engine = new WalkLoom(${JSON.stringify(tourConfig, null, 2)});
const ui = new WalkLoomUI(engine);

engine.start();
`;

  return {
    source: 'driver.js',
    output,
    stepsConverted: steps.length,
    warnings,
    manualReviewNeeded,
  };
}

export function migrateFromIntroJS(config: {
  steps?: IntroJSStep[];
  showProgress?: boolean;
  showBullets?: boolean;
  showStepNumbers?: boolean;
  exitOnOverlayClick?: boolean;
  exitOnEsc?: boolean;
  scrollToElement?: boolean;
  overlayOpacity?: number;
  tooltipClass?: string;
  [key: string]: unknown;
}): MigrationResult {
  const warnings: string[] = [];
  const manualReviewNeeded: string[] = [];
  const steps = config.steps ?? [];

  const convertedSteps = steps.map((step, i) => {
    const converted: Record<string, unknown> = {};

    if (step.element) {
      converted.target = { selector: step.element };
    } else {
      converted.type = 'modal';
    }

    if (step.title) converted.title = step.title;
    if (step.intro) converted.content = step.intro;
    if (step.position) converted.placement = mapIntroPlacement(step.position);

    if (step.disableInteraction) {
      converted.spotlight = { interactive: false };
    }

    if (step.tooltipClass) {
      warnings.push(`Step ${i}: tooltipClass "${step.tooltipClass}" — use WalkLoom theme system`);
    }

    return converted;
  });

  const behavior: Record<string, unknown> = {};
  if (config.exitOnOverlayClick !== undefined) {
    behavior.overlayClickBehavior = config.exitOnOverlayClick ? 'close' : 'none';
  }
  if (config.exitOnEsc !== undefined) {
    behavior.escapeToClose = config.exitOnEsc;
  }

  const tourConfig: Record<string, unknown> = {
    steps: convertedSteps,
  };
  if (Object.keys(behavior).length > 0) {
    tourConfig.behavior = behavior;
  }

  const output = `import { WalkLoom } from '@walkloom/core';
import { WalkLoomUI } from '@walkloom/ui';

const engine = new WalkLoom(${JSON.stringify(tourConfig, null, 2)});
const ui = new WalkLoomUI(engine);

engine.start();
`;

  return {
    source: 'intro.js',
    output,
    stepsConverted: steps.length,
    warnings,
    manualReviewNeeded,
  };
}

export function migrateFromJoyride(config: {
  steps?: JoyrideStep[];
  continuous?: boolean;
  showProgress?: boolean;
  showSkipButton?: boolean;
  disableOverlay?: boolean;
  disableOverlayClose?: boolean;
  disableScrolling?: boolean;
  spotlightClicks?: boolean;
  spotlightPadding?: number;
  locale?: Record<string, string>;
  callback?: unknown;
  [key: string]: unknown;
}): MigrationResult {
  const warnings: string[] = [];
  const manualReviewNeeded: string[] = [];
  const steps = config.steps ?? [];

  const convertedSteps = steps.map((step, i) => {
    const converted: Record<string, unknown> = {};
    converted.target = { selector: step.target };

    if (step.title) converted.title = step.title;
    if (typeof step.content === 'string') {
      converted.content = step.content;
    } else if (step.content) {
      manualReviewNeeded.push(
        `Step ${i}: JSX content — convert to HTML string or use custom render function`,
      );
      converted.content = '[MIGRATE: JSX content — needs manual conversion]';
    }

    if (step.placement) converted.placement = step.placement;

    if (step.disableBeacon === false) {
      converted.type = 'beacon';
      warnings.push(`Step ${i}: Has beacon — WalkLoom uses BeaconRenderer component`);
    }

    if (step.hideBackButton) converted.canGoBack = false;
    if (step.spotlightClicks !== undefined) {
      converted.spotlight = { interactive: step.spotlightClicks };
    }
    if (step.spotlightPadding) {
      const existing = (converted.spotlight as Record<string, unknown>) ?? {};
      existing.padding = step.spotlightPadding;
      converted.spotlight = existing;
    }
    if (step.offset) {
      converted.position = { offset: step.offset };
    }

    if (step.styles) {
      warnings.push(`Step ${i}: Custom styles object — use WalkLoom theme system`);
    }

    return converted;
  });

  const behavior: Record<string, unknown> = {};
  if (config.disableOverlayClose) {
    behavior.overlayClickBehavior = 'none';
  }
  if (config.disableScrolling) {
    behavior.scrollBehavior = 'none';
  }

  const tourConfig: Record<string, unknown> = {
    steps: convertedSteps,
  };
  if (Object.keys(behavior).length > 0) {
    tourConfig.behavior = behavior;
  }

  if (config.callback) {
    manualReviewNeeded.push(
      'Tour callback function — migrate to WalkLoom event system (engine.on(...))',
    );
  }

  const output = `import { WalkLoom } from '@walkloom/core';
import { WalkLoomUI } from '@walkloom/ui';

const engine = new WalkLoom(${JSON.stringify(tourConfig, null, 2)});
const ui = new WalkLoomUI(engine);

engine.start();
`;

  return {
    source: 'react-joyride',
    output,
    stepsConverted: steps.length,
    warnings,
    manualReviewNeeded,
  };
}

export function migrateFromShepherd(config: {
  steps?: ShepherdStep[];
  defaultStepOptions?: Partial<ShepherdStep>;
  useModalOverlay?: boolean;
  confirmCancel?: boolean;
  exitOnEsc?: boolean;
  [key: string]: unknown;
}): MigrationResult {
  const warnings: string[] = [];
  const manualReviewNeeded: string[] = [];
  const steps = config.steps ?? [];

  const convertedSteps = steps.map((step, i) => {
    const converted: Record<string, unknown> = {};

    if (step.id) converted.id = step.id;

    if (step.attachTo?.element) {
      converted.target = { selector: step.attachTo.element };
      if (step.attachTo.on) {
        converted.placement = mapShepherdPlacement(step.attachTo.on);
      }
    } else {
      converted.type = 'modal';
      warnings.push(`Step ${i}: No attachTo element — converted to modal`);
    }

    if (step.title) converted.title = step.title;
    if (step.text) {
      converted.content = Array.isArray(step.text) ? step.text.join('\n') : step.text;
    }

    if (step.canClickTarget !== undefined) {
      converted.spotlight = { interactive: step.canClickTarget };
    }
    if (step.modalOverlayOpeningPadding) {
      const existing = (converted.spotlight as Record<string, unknown>) ?? {};
      existing.padding = step.modalOverlayOpeningPadding;
      converted.spotlight = existing;
    }

    if (step.buttons && step.buttons.length > 0) {
      manualReviewNeeded.push(
        `Step ${i}: Custom buttons — migrate to WalkLoom action system or custom labels`,
      );
    }

    if (step.when) {
      manualReviewNeeded.push(
        `Step ${i}: "when" lifecycle hooks — migrate to onBeforeShow/onShow/onHide`,
      );
    }

    if (step.classes) {
      warnings.push(`Step ${i}: Custom CSS classes — use WalkLoom theme system`);
    }

    return converted;
  });

  const behavior: Record<string, unknown> = {};
  if (config.exitOnEsc !== undefined) {
    behavior.escapeToClose = config.exitOnEsc;
  }

  const tourConfig: Record<string, unknown> = {
    steps: convertedSteps,
  };
  if (Object.keys(behavior).length > 0) {
    tourConfig.behavior = behavior;
  }

  const output = `import { WalkLoom } from '@walkloom/core';
import { WalkLoomUI } from '@walkloom/ui';

const engine = new WalkLoom(${JSON.stringify(tourConfig, null, 2)});
const ui = new WalkLoomUI(engine);

engine.start();
`;

  return {
    source: 'shepherd.js',
    output,
    stepsConverted: steps.length,
    warnings,
    manualReviewNeeded,
  };
}

export function migrate(source: SourceLibrary, config: Record<string, unknown>): MigrationResult {
  switch (source) {
    case 'appcues':
      return migrateFromAppcues(config);
    case 'driver.js':
      return migrateFromDriverJS(config);
    case 'intro.js':
      return migrateFromIntroJS(config);
    case 'react-joyride':
      return migrateFromJoyride(config);
    case 'shepherd.js':
      return migrateFromShepherd(config);
    default:
      throw new Error(`Unsupported source library: ${source}`);
  }
}

export function formatMigrationResult(result: MigrationResult): string {
  const lines: string[] = [
    `Migration from ${result.source}: ${result.stepsConverted} step(s) converted`,
    '',
  ];

  if (result.warnings.length > 0) {
    lines.push('Warnings:');
    for (const w of result.warnings) {
      lines.push(`  WARN  ${w}`);
    }
    lines.push('');
  }

  if (result.manualReviewNeeded.length > 0) {
    lines.push('Manual review needed:');
    for (const m of result.manualReviewNeeded) {
      lines.push(`  TODO  ${m}`);
    }
    lines.push('');
  }

  lines.push('Generated code:');
  lines.push(result.output);

  return lines.join('\n');
}

// ─── Appcues ─────────────────────────────────────────────

/**
 * Appcues flow exports, rather than a library config.
 *
 * The shape differs between Studio exports and the accounts/flows API, and
 * between flow versions, so this reads tolerantly: it looks for the step list
 * wherever it sits, flattens step groups, and pulls title, body and target out
 * of whichever fields are present. Anything it cannot place is reported rather
 * than dropped — notably audience and trigger rules, which live outside the
 * flow in Appcues and become WalkLoom `triggers`/`when` by hand.
 */
interface AppcuesNode {
  id?: string;
  name?: string;
  type?: string;
  stepType?: string;
  patternType?: string;
  title?: string;
  heading?: string;
  text?: string;
  value?: string;
  selector?: string;
  element?: string;
  url?: string;
  attributes?: Record<string, unknown>;
  target?: unknown;
  steps?: unknown;
  children?: unknown;
  content?: unknown;
  contentList?: unknown;
  blocks?: unknown;
  buttons?: unknown;
  [key: string]: unknown;
}

const APPCUES_PATTERNS: Record<string, string> = {
  modal: 'modal',
  dialog: 'modal',
  'modal-dialog': 'modal',
  tooltip: 'tooltip',
  pin: 'tooltip',
  hotspot: 'hotspot',
  'hotspot-group': 'hotspot',
  shorty: 'slideout',
  slideout: 'slideout',
  'slide-out': 'slideout',
  banner: 'banner',
  tip: 'tooltip',
};

/** Steps that do something other than show a message; WalkLoom models these differently. */
const APPCUES_NON_VISUAL = new Set(['redirect', 'action', 'end-user-action', 'survey', 'nps']);

function asArray(value: unknown): AppcuesNode[] {
  if (Array.isArray(value))
    return value.filter((v): v is AppcuesNode => !!v && typeof v === 'object');
  return [];
}

/** Collects text out of Appcues' nested content blocks, in document order. */
function appcuesText(node: unknown, depth = 0, out: string[] = []): string[] {
  if (depth > 8 || !node) return out;
  if (typeof node === 'string') {
    const text = node.trim();
    if (text) out.push(text);
    return out;
  }
  if (Array.isArray(node)) {
    for (const item of node) appcuesText(item, depth + 1, out);
    return out;
  }
  if (typeof node !== 'object') return out;
  const n = node as AppcuesNode;
  // Prefer explicit text carriers; otherwise walk the block tree.
  for (const key of ['text', 'value'] as const) {
    const v = n[key];
    if (typeof v === 'string' && v.trim()) out.push(v.trim());
  }
  for (const key of ['content', 'contentList', 'blocks', 'children', 'items']) {
    if (key in n) appcuesText(n[key], depth + 1, out);
  }
  return out;
}

/** Strips the HTML Appcues stores in rich-text blocks down to readable text. */
function stripHTML(text: string): string {
  return text
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+\n/g, '\n')
    .trim();
}

function appcuesTarget(step: AppcuesNode): string | undefined {
  const attrs = (step.attributes ?? {}) as Record<string, unknown>;
  const candidates: unknown[] = [
    step.selector,
    step.element,
    attrs.selector,
    attrs.element,
    attrs.target,
    typeof step.target === 'string'
      ? step.target
      : (step.target as AppcuesNode | undefined)?.selector,
  ];
  for (const c of candidates) {
    if (typeof c === 'string' && c.trim()) return c.trim();
  }
  return undefined;
}

/** Flattens Appcues step groups into the flat step list WalkLoom uses. */
function appcuesSteps(flow: AppcuesNode): { steps: AppcuesNode[]; groups: number } {
  const steps: AppcuesNode[] = [];
  let groups = 0;
  const walk = (nodes: AppcuesNode[], depth: number) => {
    for (const node of nodes) {
      const children = [...asArray(node.steps), ...asArray(node.children)];
      const isGroup =
        children.length > 0 && (node.type === 'group' || node.stepType === 'group' || depth === 0);
      if (isGroup && depth < 4) {
        groups++;
        walk(children, depth + 1);
      } else {
        steps.push(node);
      }
    }
  };
  walk([...asArray(flow.steps), ...asArray(flow.children)], 0);
  return { steps, groups };
}

export function migrateFromAppcues(config: Record<string, unknown>): MigrationResult {
  const warnings: string[] = [];
  const manualReviewNeeded: string[] = [];

  // A single flow, a list of flows, or an export that wraps them.
  const root = config as AppcuesNode;
  const flows = Array.isArray(config)
    ? asArray(config)
    : asArray(root.flows ?? root.data).length
      ? asArray(root.flows ?? root.data)
      : [root];
  if (flows.length > 1) {
    warnings.push(
      `Export holds ${flows.length} flows; only the first ("${flows[0]?.name ?? flows[0]?.id ?? 'unnamed'}") was converted — run migrate once per flow`,
    );
  }
  const flow = flows[0] ?? {};
  const { steps: rawSteps, groups } = appcuesSteps(flow);
  if (groups > 1) {
    warnings.push(
      `${groups} step groups were flattened into one sequential tour; re-order or split if the groups were shown conditionally`,
    );
  }

  const convertedSteps: Array<Record<string, unknown>> = [];
  rawSteps.forEach((step, i) => {
    const kind = String(step.stepType ?? step.type ?? step.patternType ?? '').toLowerCase();
    const label = step.name ?? step.id ?? `step ${i + 1}`;

    if (APPCUES_NON_VISUAL.has(kind)) {
      manualReviewNeeded.push(
        `"${label}" is an Appcues ${kind} step — WalkLoom models this as an action step, a route change or an analytics event, not a tour step`,
      );
      return;
    }

    const converted: Record<string, unknown> = {};
    if (step.id) converted.id = String(step.id);

    const target = appcuesTarget(step);
    const type = APPCUES_PATTERNS[kind];
    if (target) {
      converted.target = { selector: target };
      converted.type = type && type !== 'modal' ? type : 'tooltip';
      if (/:has\(|:contains\(|\s>>\s/.test(target)) {
        manualReviewNeeded.push(
          `"${label}": selector "${target}" uses non-standard syntax — rewrite it as a CSS selector or a data-tour attribute`,
        );
      }
    } else {
      converted.type = type && type !== 'tooltip' ? type : 'modal';
      if (type === 'tooltip' || kind === 'tooltip') {
        manualReviewNeeded.push(
          `"${label}" is a ${kind} with no selector — give it a target or it will render as a modal`,
        );
      }
    }

    const texts = appcuesText(step.content ?? step.contentList ?? step.blocks ?? step).map(
      stripHTML,
    );
    const headline =
      (typeof step.title === 'string' && step.title) ||
      (typeof step.heading === 'string' && step.heading) ||
      (typeof (step.attributes as Record<string, unknown> | undefined)?.title === 'string'
        ? ((step.attributes as Record<string, unknown>).title as string)
        : '');
    const body = texts.filter((t) => t && t !== headline);
    if (headline) converted.title = headline;
    else if (body.length > 1) converted.title = body.shift();
    if (body.length) converted.content = body.join('\n\n');
    if (!converted.title && !converted.content) {
      warnings.push(`"${label}": no text found — add title/content by hand`);
    }

    const buttons = asArray(step.buttons);
    if (buttons.length) {
      const labels = buttons.map((b) => b.text ?? b.value).filter(Boolean);
      if (labels.length) converted.nextLabel = String(labels[labels.length - 1]);
      if (buttons.some((b) => b.url ?? b.action))
        manualReviewNeeded.push(
          `"${label}": buttons with custom actions/links — use an action step or onShow/onHide hooks`,
        );
    }

    convertedSteps.push(converted);
  });

  const tourConfig: Record<string, unknown> = {
    id:
      String(flow.name ?? flow.id ?? 'appcues-flow')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'appcues-flow',
    steps: convertedSteps,
  };

  // Everything Appcues keeps beside the flow content.
  for (const [key, message] of [
    ['audience', 'audience rules'],
    ['conditions', 'audience conditions'],
    ['trigger', 'trigger rules'],
    ['triggers', 'trigger rules'],
    ['rules', 'targeting rules'],
    ['publishedAt', 'publish state'],
    ['theme', 'theme/custom CSS'],
    ['styles', 'theme/custom CSS'],
    ['translations', 'translations'],
    ['localization', 'translations'],
  ] as const) {
    if (flow[key] !== undefined || root[key] !== undefined) {
      manualReviewNeeded.push(
        `Flow ${message} ("${key}") are not part of a WalkLoom tour — express them with triggers, step \`when\` conditions, a theme, or @walkloom/ai/localization`,
      );
    }
  }
  if (!convertedSteps.length) {
    warnings.push('No convertible steps were found — check that this is an Appcues flow export');
  }

  // Generated through the shared code generator, so the output matches
  // `walkloom export` and `walkloom init` exactly.
  const output = generateTourCode(tourConfig as unknown as WalkLoomConfig, 'vanilla').code;

  return {
    source: 'appcues',
    output,
    stepsConverted: convertedSteps.length,
    warnings: [...new Set(warnings)],
    manualReviewNeeded: [...new Set(manualReviewNeeded)],
  };
}
