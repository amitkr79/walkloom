import { buildStableSelector } from '../semantic-targeting';
import type { SiteIndex, VerifiedCitation, VerifiedIntent, VerifiedPrerequisite } from './types';

export interface SanitizeDOMOptions {
  /** DOM root to sample from (default `document.body`). */
  root?: HTMLElement;
  /** Maximum total interactive elements returned (default 80). */
  maxElements?: number;
  /** `'labels-only'` strips general body copy and keeps structural tags/labels only. */
  mode?: 'redacted' | 'labels-only';
  /** Extra CSS selectors treated as private subtrees alongside `[data-tour-private],[data-tour-redact]`. */
  privateSelectors?: readonly string[];
}

const PRIVATE_SELECTOR = '[data-tour-private],[data-tour-redact]';

const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const SSN_OR_TAX_RE = /\b\d{3}[-\s]\d{2}[-\s]\d{4}\b/g;
const PHONE_RE = /(?:\+?\d{1,3}[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/g;
const JWT_OR_KEY_RE =
  /\b(?:eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}|(?:sk|pk|tok|key|bearer)[_-][A-Za-z0-9_-]{10,})\b/gi;
const LONG_DIGITS_RE = /\b\d{7,19}\b/g;

/** Scrubs common PII patterns (emails, SSN/tax IDs, phones, long account numbers, tokens). */
export function scrubPII(raw: string): string {
  return raw
    .replace(JWT_OR_KEY_RE, '[REDACTED_TOKEN]')
    .replace(EMAIL_RE, '[REDACTED_EMAIL]')
    .replace(SSN_OR_TAX_RE, '[REDACTED_ID]')
    .replace(PHONE_RE, '[REDACTED_PHONE]')
    .replace(LONG_DIGITS_RE, '[REDACTED_NUMBER]');
}

/** Strips common prompt-injection directives inside untrusted DOM labels before serialization. */
export function neutralizePromptInjection(raw: string): string {
  return raw
    .replace(/^\s*(?:system|assistant|developer|instruction)\s*:/gim, '')
    .replace(/ignore\s+(?:all\s+)?(?:previous|above)\s+instructions?/gi, '')
    .replace(/<\/?[a-z_]+>/gi, '')
    .trim();
}

export function isPrivateElement(el: Element, extraSelectors: readonly string[] = []): boolean {
  if (el.closest(PRIVATE_SELECTOR)) return true;
  if (el.tagName === 'INPUT') {
    const type = el.getAttribute('type')?.toLowerCase();
    if (type === 'password' || type === 'hidden') return true;
  }
  for (const sel of extraSelectors) {
    try {
      if (el.closest(sel)) return true;
    } catch {
      /* ignore invalid selector */
    }
  }
  return false;
}

function landmarkKey(el: Element): string {
  const landmark = el.closest(
    'form,main,nav,aside,header,footer,dialog,section,[role="main"],[role="navigation"]',
  );
  if (!landmark) return 'root';
  return `${landmark.tagName.toLowerCase()}#${landmark.id || landmark.getAttribute('role') || 'anon'}`;
}

const CANDIDATE_RE = /^(?:A|BUTTON|INPUT|SELECT|TEXTAREA|DETAILS|SUMMARY|H1|H2|H3)$/;

function isHiddenNode(el: Element): boolean {
  if (el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true') return true;
  if (typeof getComputedStyle !== 'function') return false;
  const s = getComputedStyle(el);
  return (
    s.display === 'none' ||
    s.visibility === 'hidden' ||
    s.visibility === 'collapse' ||
    parseFloat(s.opacity || '1') === 0
  );
}

function matchesExtraSelector(el: Element, extra: readonly string[]): boolean {
  for (const sel of extra) {
    try {
      if (el.matches(sel)) return true;
    } catch {
      /* ignore invalid selector */
    }
  }
  return false;
}

/**
 * Landmark-balanced, PII-redacted DOM serializer for Assistant context.
 * Uses single-pass O(n) subtree pruning instead of O(n * depth) ancestor checks,
 * never reads live form `.value` fields, and skips `[data-tour-private]` / `[data-tour-redact]`.
 */
export function sanitizeDOMContext(options: SanitizeDOMOptions = {}): string {
  if (typeof document === 'undefined') {
    return JSON.stringify({ untrustedPageData: true, elements: [] });
  }
  const root = options.root ?? document.body;
  const maxElements = options.maxElements ?? 80;
  const mode = options.mode ?? 'redacted';
  const extra = options.privateSelectors ?? [];
  if (!root || !root.isConnected || root.closest(PRIVATE_SELECTOR) || isHiddenNode(root)) {
    return JSON.stringify({ untrustedPageData: true, elements: [] });
  }

  const clean = (s: string | null | undefined, max = 64) => {
    if (!s) return undefined;
    const scrubbed = neutralizePromptInjection(scrubPII(s)).replace(/\s+/g, ' ').trim();
    return scrubbed ? scrubbed.slice(0, max) : undefined;
  };

  const buckets = new Map<string, Array<Record<string, unknown>>>();
  const maxNodes = maxElements * 12;
  let visited = 0;
  let el: Element | null = root.firstElementChild;

  while (el && visited < maxNodes) {
    visited++;
    const priv =
      el.hasAttribute('data-tour-private') ||
      el.hasAttribute('data-tour-redact') ||
      (extra.length > 0 && matchesExtraSelector(el, extra));
    const hidden = priv || isHiddenNode(el);

    if (!hidden) {
      const role = el.getAttribute('role');
      const isCand =
        CANDIDATE_RE.test(el.tagName) ||
        role === 'button' ||
        role === 'tab' ||
        el.hasAttribute('data-tour') ||
        el.hasAttribute('data-testid');
      const isFormValueHost =
        el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT';
      const skipInput =
        isFormValueHost &&
        (el.getAttribute('type')?.toLowerCase() === 'password' ||
          el.getAttribute('type')?.toLowerCase() === 'hidden');

      if (isCand && !skipInput && el instanceof HTMLElement) {
        const key = landmarkKey(el);
        const list = buckets.get(key) ?? [];
        if (list.length < maxElements) {
          const ariaLabel = clean(el.getAttribute('aria-label'));
          const rawText =
            isFormValueHost || mode === 'labels-only'
              ? undefined
              : el.tagName.startsWith('H') ||
                  el.tagName === 'BUTTON' ||
                  el.tagName === 'A' ||
                  el.tagName === 'SUMMARY' ||
                  !!role
                ? clean(el.textContent)
                : undefined;

          const item: Record<string, unknown> = {
            tag: el.tagName.toLowerCase(),
            selector: buildStableSelector(el),
          };
          if (ariaLabel) item.ariaLabel = ariaLabel;
          if (rawText) item.text = rawText;
          const tour = el.getAttribute('data-tour');
          if (tour) item.tour = tour;

          list.push(item);
          buckets.set(key, list);
        }
      }
      if (el.firstElementChild) {
        el = el.firstElementChild;
        continue;
      }
    }

    while (el && !el.nextElementSibling) {
      el = el.parentElement;
      if (el === root) el = null;
    }
    el = el?.nextElementSibling ?? null;
  }

  // Round-robin across landmarks so mega-menus never starve main forms beyond maxElements.
  const sampled: Array<Record<string, unknown>> = [];
  const queues = Array.from(buckets.values()).map((q) => [...q]);
  let progressed = true;
  while (sampled.length < maxElements && progressed) {
    progressed = false;
    for (const q of queues) {
      if (q.length === 0) continue;
      sampled.push(q.shift()!);
      progressed = true;
      if (sampled.length >= maxElements) break;
    }
  }

  return JSON.stringify({
    untrustedPageData: true,
    route: typeof location !== 'undefined' ? location.pathname : '/',
    title: cleanTitle(document.title),
    elements: sampled,
  });
}

function cleanTitle(title: string): string {
  return neutralizePromptInjection(scrubPII(title)).slice(0, 80);
}

/**
 * Ensures every prerequisite item cites a verified route/heading present in the
 * site index or matched verified intent (zero fabricated policy rules).
 */
export function filterGroundedPrerequisites(
  prerequisites: readonly VerifiedPrerequisite[] | undefined,
  siteIndex: SiteIndex | null,
  intent?: VerifiedIntent,
): { prerequisites: VerifiedPrerequisite[]; citations: VerifiedCitation[] } {
  if (!prerequisites?.length) return { prerequisites: [], citations: [] };

  const verifiedPrereqs: VerifiedPrerequisite[] = [];
  const citationKeys = new Set<string>();
  const citations: VerifiedCitation[] = [];

  for (const item of prerequisites) {
    if (!item.label?.trim() || !item.sourceRoute || !item.sourceHeading) continue;

    let grounded = false;
    if (siteIndex) {
      const routeEntry =
        siteIndex.routes[item.sourceRoute] ??
        Object.values(siteIndex.routes).find((r) => r.route === item.sourceRoute);
      if (routeEntry) {
        const headingLower = item.sourceHeading.toLowerCase();
        grounded =
          routeEntry.headings.some((h) => h.toLowerCase().includes(headingLower)) ||
          routeEntry.snippets.some((s) => s.heading.toLowerCase().includes(headingLower));
      }
    }

    if (!grounded && intent?.prerequisites?.some((p) => p.sourceRoute === item.sourceRoute)) {
      grounded = true;
    }

    if (!grounded) continue;

    verifiedPrereqs.push({
      ...item,
      label: scrubPII(item.label),
      ...(item.details ? { details: scrubPII(item.details) } : {}),
    });

    const key = `${item.sourceRoute}\u0000${item.sourceHeading}`;
    if (!citationKeys.has(key)) {
      citationKeys.add(key);
      citations.push({ sourceRoute: item.sourceRoute, sourceHeading: item.sourceHeading });
    }
  }

  return { prerequisites: verifiedPrereqs, citations };
}
