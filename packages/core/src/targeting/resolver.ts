import type { TargetConfig, TargetMethod } from '../types';
import type { EventEmitter } from '../events/emitter';
import { deepQuerySelector, deepQuerySelectorAll } from './deep';

/**
 * Whether target lookups descend into open shadow roots and same-origin
 * iframes. Off by default: piercing walks every element in every reachable
 * tree, which is wasted work for the overwhelming majority of apps that have
 * neither. `setDeepTargeting(true)`, or `deep: true` on a target, turns it on.
 */
let deepTargeting = false;

export function setDeepTargeting(enabled: boolean): void {
  deepTargeting = enabled;
}

export function isDeepTargeting(): boolean {
  return deepTargeting;
}

/** Per-resolution override, taken from `TargetConfig.deep`. */
let deepOverride: boolean | null = null;

function useDeep(): boolean {
  return deepOverride ?? deepTargeting;
}

export interface TargetResult {
  element: HTMLElement;
  method: TargetMethod;
}

/**
 * True when the user can actually see the element: it renders a box (no
 * `display: none` on it or any ancestor, not inside `content-visibility:
 * hidden`), and neither it nor an ancestor is `visibility: hidden` or
 * fully transparent. Being off-screen is fine; the engine scrolls to it.
 */
function isVisible(el: HTMLElement): boolean {
  if (!el.isConnected) return false;
  if (typeof el.checkVisibility === 'function') {
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    // A 0×0 box leaves the tooltip pointing at nothing; wait for it to get a size
    // (e.g. an expanding panel). `display: contents` wrappers have no box by design.
    const r = el.getBoundingClientRect();
    if (r.width > 0 || r.height > 0) return true;
    // Without a layout engine (jsdom, a display:none iframe) every box is 0×0,
    // so size says nothing there.
    if (el.ownerDocument.documentElement.getBoundingClientRect().width === 0) return true;
    return getComputedStyle(el).display === 'contents';
  }
  // Fallback for engines without checkVisibility (Safari < 17.4).
  const style = getComputedStyle(el);
  if (style.visibility === 'hidden' || style.visibility === 'collapse') return false;
  for (let node: HTMLElement | null = el; node; node = node.parentElement) {
    const s = node === el ? style : getComputedStyle(node);
    if (s.display === 'none' || parseFloat(s.opacity || '1') === 0) return false;
  }
  return true;
}

function normalizeTarget(target: string | TargetConfig): TargetConfig {
  if (typeof target === 'string') {
    return { tour: target };
  }
  return target;
}

/** querySelector that returns null (instead of throwing) for invalid selectors. */
function query(selector: string): HTMLElement | null {
  if (useDeep()) return deepQuerySelector(selector);
  try {
    return document.querySelector<HTMLElement>(selector);
  } catch {
    return null;
  }
}

/**
 * Finds the first element whose `attr` equals `value` exactly. Plain values
 * use a native selector; values containing quotes or backslashes are matched
 * by comparison, so no value can ever produce an invalid selector.
 */
function byAttribute(attr: string, value: string): HTMLElement | null {
  if (!/["\\\n]/.test(value)) return query(`[${attr}="${value}"]`);
  const candidates = useDeep()
    ? deepQuerySelectorAll(`[${attr}]`)
    : document.querySelectorAll<HTMLElement>(`[${attr}]`);
  for (const el of candidates) {
    if (el.getAttribute(attr) === value) return el;
  }
  return null;
}

function resolveByTourAttr(value: string): HTMLElement | null {
  return byAttribute('data-tour', value);
}

function resolveBySelector(selector: string): HTMLElement | null {
  return query(selector);
}

function resolveByRole(role: string): HTMLElement | null {
  return byAttribute('role', role);
}

function resolveByText(text: string): HTMLElement | null {
  const lowerText = text.toLowerCase();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT, {
    acceptNode(node) {
      const el = node as HTMLElement;
      if (!isVisible(el)) return NodeFilter.FILTER_REJECT;
      const directText = Array.from(el.childNodes)
        .filter((n) => n.nodeType === Node.TEXT_NODE)
        .map((n) => n.textContent?.trim() ?? '')
        .join(' ')
        .toLowerCase();
      return directText.includes(lowerText) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
    },
  });
  return walker.nextNode() as HTMLElement | null;
}

function resolveByTestId(testId: string): HTMLElement | null {
  return byAttribute('data-testid', testId);
}

function resolveByElement(ref: HTMLElement | (() => HTMLElement | null)): HTMLElement | null {
  return typeof ref === 'function' ? ref() : ref;
}

const METHOD_RESOLVERS: Record<TargetMethod, (config: TargetConfig) => HTMLElement | null> = {
  tour: (c) => (c.tour ? resolveByTourAttr(c.tour) : null),
  selector: (c) => (c.selector ? resolveBySelector(c.selector) : null),
  role: (c) => (c.role ? resolveByRole(c.role) : null),
  text: (c) => (c.text ? resolveByText(c.text) : null),
  testId: (c) => (c.testId ? resolveByTestId(c.testId) : null),
  ai: () => null, // AI targeting handled by @walkloom/ai
  virtual: () => null, // not an element: the engine anchors these directly
  element: (c) => (c.element ? resolveByElement(c.element) : null),
};

const DEFAULT_RESOLUTION_ORDER: TargetMethod[] = [
  'tour',
  'selector',
  'role',
  'text',
  'testId',
  'element',
  'ai',
];

export function resolveTarget(
  target: string | TargetConfig,
  emitter?: EventEmitter,
  stepId?: string,
): TargetResult | null {
  const config = normalizeTarget(target);
  const order = config.resolutionOrder ?? DEFAULT_RESOLUTION_ORDER;
  deepOverride = config.deep ?? null;

  try {
    return resolveWithOrder(config, order, emitter, stepId);
  } finally {
    deepOverride = null;
  }
}

function resolveWithOrder(
  config: TargetConfig,
  order: TargetMethod[],
  emitter?: EventEmitter,
  stepId?: string,
): TargetResult | null {
  for (const method of order) {
    const resolver = METHOD_RESOLVERS[method];
    if (!resolver) continue;

    const element = resolver(config);
    if (element && isVisible(element)) {
      emitter?.emit('target:found', {
        stepId: stepId ?? '',
        element,
        method,
      });
      return { element, method };
    }
  }

  emitter?.emit('target:not-found', {
    stepId: stepId ?? '',
    config,
  });
  return null;
}

/**
 * Async resolver used for `aiTarget` queries. Registered by `@walkloom/ai`
 * so core stays free of AI dependencies.
 */
export type AITargetResolver = (query: string, signal: AbortSignal) => Promise<HTMLElement | null>;

let aiTargetResolver: AITargetResolver | null = null;

export function setAITargetResolver(resolver: AITargetResolver | null): void {
  aiTargetResolver = resolver;
}

function describeTarget(config: TargetConfig): string {
  return (
    config.tour ??
    config.selector ??
    config.testId ??
    config.text ??
    config.role ??
    config.aiTarget ??
    'unknown'
  );
}

export function waitForTarget(
  target: string | TargetConfig,
  options: {
    timeout?: number;
    interval?: number;
    emitter?: EventEmitter;
    stepId?: string;
    /** Abandons the wait (rejects with an `AbortError`). */
    signal?: AbortSignal;
    /** Called once when the target is not there yet and waiting begins. */
    onWait?: () => void;
  } = {},
): Promise<TargetResult> {
  const { timeout = 5000, interval = 200, emitter, stepId, signal } = options;
  const config = normalizeTarget(target);

  const immediate = resolveTarget(config, emitter, stepId);
  if (immediate) return Promise.resolve(immediate);
  if (signal?.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'));
  options.onWait?.();

  return new Promise((resolve, reject) => {
    const abort = new AbortController();
    let frame: number | null = null;
    let settled = false;

    const finish = (result: TargetResult | null, error?: Error) => {
      if (settled) return;
      settled = true;
      observer.disconnect();
      clearInterval(poll);
      clearTimeout(deadline);
      if (frame !== null) cancelAnimationFrame(frame);
      signal?.removeEventListener('abort', onAbort);
      abort.abort();
      if (result) {
        emitter?.emit('target:found', {
          stepId: stepId ?? '',
          element: result.element,
          method: result.method,
        });
        resolve(result);
      } else {
        reject(error);
      }
    };

    const onAbort = () => finish(null, new DOMException('Aborted', 'AbortError'));
    signal?.addEventListener('abort', onAbort);

    const check = () => {
      frame = null;
      const r = resolveTarget(config, undefined, stepId);
      if (r) finish(r);
    };

    // Coalesce mutation bursts into at most one resolution pass per frame.
    const schedule = () => {
      if (frame === null && !settled) frame = requestAnimationFrame(check);
    };

    const observer = new MutationObserver(schedule);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-tour', 'data-testid', 'role', 'class', 'style', 'hidden'],
    });

    // Polling catches visibility changes that produce no mutation (e.g. media queries).
    const poll = setInterval(check, interval);

    const deadline = setTimeout(() => {
      finish(null, new WalkLoomTargetError(describeTarget(config), stepId ?? 'unknown', timeout));
    }, timeout);

    const order = config.resolutionOrder ?? DEFAULT_RESOLUTION_ORDER;
    if (config.aiTarget && aiTargetResolver && order.includes('ai')) {
      aiTargetResolver(config.aiTarget, abort.signal)
        .then((el) => {
          if (el && isVisible(el)) finish({ element: el, method: 'ai' });
        })
        .catch(() => {
          // AI failure is non-fatal: DOM resolution and the timeout still apply.
        });
    }
  });
}

export class WalkLoomTargetError extends Error {
  constructor(
    public readonly targetDescription: string,
    public readonly stepId: string,
    public readonly timeoutMs: number,
  ) {
    super(
      `[WalkLoom] Target not found: "${targetDescription}"\n\n` +
        `No element matching this target exists in the DOM after ${timeoutMs}ms.\n\n` +
        `To fix this, add the data attribute to your element:\n` +
        `  <button data-tour="${targetDescription}">...</button>\n\n` +
        `Or use a CSS selector instead:\n` +
        `  { target: { selector: '#${targetDescription}' } }\n\n` +
        `Docs: https://walkloom-sdk.vercel.app/docs/targeting`,
    );
    this.name = 'WalkLoomTargetError';
  }
}

export { normalizeTarget, isVisible };
