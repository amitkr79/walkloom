import { setAITargetResolver, isVisible } from '@walkloom/core';
import type { AIProvider } from './providers';

const MAX_ELEMENTS = 150;
const MAX_TEXT_LENGTH = 80;
const MAX_DOM_DEPTH = 8;
/** Label text cap for scoring: a container's `textContent` can span the whole page. */
const MAX_SCORE_TEXT = 200;

// Space-separated word lists minify far smaller than array literals. `@__PURE__`
// lets bundlers drop them (and this module) when unused.
const words = (s: string): Set<string> => new Set(s.split(' '));
const STOP_WORDS = /* @__PURE__ */ words(
  'the a an in on at of to for with by from that this and or',
);
const INTERACTIVE_TAGS = /* @__PURE__ */ words('A BUTTON INPUT SELECT TEXTAREA DETAILS SUMMARY');
const LANDMARK_TAGS = /* @__PURE__ */ words('FORM NAV HEADER ASIDE FOOTER MAIN DIALOG SECTION');
const LANDMARK_ROLES = /* @__PURE__ */ words('navigation dialog main');

/** Inverted index: query word -> UI role it asks for. One O(1) lookup per query token. */
const ROLE_WORDS = /* @__PURE__ */ (() => {
  const m = new Map<string, string>();
  for (const group of (
    'button:button btn submit cta|link:a link href|input:input field textbox textarea|' +
    'search:search searchbox find filter|checkbox:checkbox check toggle switch|' +
    'select:select dropdown combobox picker|tab:tab|dialog:dialog modal|' +
    'navigation:nav navigation menu sidebar'
  ).split('|')) {
    const [role, list] = group.split(':') as [string, string];
    for (const w of list.split(' ')) m.set(w, role);
  }
  return m;
})();

type RGB = [number, number, number];
/** Color word -> score bonus for a computed background. Key order is match priority. */
const COLOR_HINTS: Record<string, (c: RGB) => number> = {
  blue: ([r, g, b]) => (b > r + 30 && b > g ? 0.15 : 0),
  red: ([r, g, b]) => (r > g + 30 && r > b + 30 ? 0.15 : 0),
  green: ([r, g, b]) => (g > r + 20 && g > b + 20 ? 0.15 : 0),
  yellow: ([r, g, b]) => (r > 180 && g > 180 && b < 90 ? 0.15 : 0),
  orange: ([r, g, b]) => (r > 180 && g > 80 && b < 80 ? 0.15 : 0),
  purple: ([r, g, b]) => (r > 100 && b > 120 && g < 100 ? 0.15 : 0),
  dark: ([r, g, b]) => (r + g + b < 180 ? 0.1 : 0),
  white: ([r, g, b]) => (r > 230 && g > 230 && b > 230 ? 0.1 : 0),
};

interface SerializedElement {
  tag: string;
  id?: string;
  text?: string;
  classes?: string;
  ariaLabel?: string;
  role?: string;
  dataAttrs?: Record<string, string>;
  placeholder?: string;
  type?: string;
  href?: string;
  parent?: string;
  landmark?: string;
  disabled?: boolean;
  visual?: {
    rect?: { x: number; y: number; w: number; h: number };
    bg?: string;
    color?: string;
  };
}

export interface TargetCandidate {
  element: HTMLElement;
  score: number;
  selector: string;
}

export interface SemanticTargeterOptions {
  cacheSize?: number;
  cacheTtl?: number;
  minConfidence?: number;
  /** Minimum score gap to auto-pick among multiple matches (default 0.15). */
  disambiguationMargin?: number;
  /** Called when multiple candidates score closely; return chosen element or null. */
  onAmbiguous?: (candidates: TargetCandidate[]) => HTMLElement | null | Promise<HTMLElement | null>;
  /** Optional secondary resolver invoked when cloud AI misses or fails (e.g. offline embedder). */
  fallback?: (description: string, root?: HTMLElement) => Promise<HTMLElement | null>;
}

/** Fast 32-bit FNV-1a hex hash for DOM snapshots and cache keys. */
export function fnv1aHash(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16);
}

/** Possible tour target: interactive, or carrying a stable hook (id / data-tour / data-testid). */
function isCandidate(el: Element): boolean {
  return (
    INTERACTIVE_TAGS.has(el.tagName) ||
    !!el.id ||
    el.hasAttribute('role') ||
    el.hasAttribute('tabindex') ||
    el.hasAttribute('onclick') ||
    el.hasAttribute('data-tour') ||
    el.hasAttribute('data-testid')
  );
}

const HIDDEN = 0;
const SHOWN = 1;
/** Element renders but its descendants don't (`content-visibility: hidden`). */
const SHOWN_LEAF = 2;

/**
 * Visibility of `el` from its own computed style only. In a top-down walk every
 * ancestor is already known visible (hidden subtrees are pruned), so this is an
 * O(1) style read per node. `checkVisibility()` / `isVisible()` re-check the whole
 * ancestor chain per call: O(depth) per node, O(n·depth) per walk.
 */
function selfVisibility(el: Element): number {
  if (el.hasAttribute('data-tour-private') || el.hasAttribute('data-tour-redact')) {
    return HIDDEN;
  }
  const s = getComputedStyle(el);
  if (
    s.display === 'none' ||
    s.visibility === 'hidden' ||
    s.visibility === 'collapse' ||
    parseFloat(s.opacity || '1') === 0
  ) {
    return HIDDEN;
  }
  return s.contentVisibility === 'hidden' ? SHOWN_LEAF : SHOWN;
}

/**
 * Iterative pre-order DFS over `root`'s descendants: O(n), no allocations, no
 * TreeWalker. Prunes hidden subtrees and nodes deeper than `maxDepth` (direct
 * children are depth 0), calling `visit` on each candidate until it returns `true`.
 */
export function walkCandidates(
  root: Element,
  visit: (el: HTMLElement) => boolean | void,
  maxDepth = Infinity,
): void {
  // One full ancestor check for the root; descendants then only need their own style.
  if (
    !root.isConnected ||
    root.closest?.('[data-tour-private],[data-tour-redact]') ||
    (root !== document.body && !isVisible(root as HTMLElement))
  ) {
    return;
  }
  let el: Element | null = root.firstElementChild;
  let depth = 0;
  while (el) {
    const vis = depth <= maxDepth ? selfVisibility(el) : HIDDEN;
    if (vis !== HIDDEN && isCandidate(el) && visit(el as HTMLElement)) return;
    if (vis === SHOWN && el.firstElementChild) {
      el = el.firstElementChild;
      depth++;
      continue;
    }
    while (!el.nextElementSibling) {
      el = el.parentElement;
      depth--;
      if (!el || el === root) return;
    }
    el = el.nextElementSibling;
  }
}

function truncate(text: string, max: number): string {
  // Slice before normalizing: `textContent` of a container can be the whole page.
  const cleaned = text
    .slice(0, max * 4)
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= max) return cleaned;
  return cleaned.slice(0, max - 1) + '…';
}

function getParentContext(el: HTMLElement): string | undefined {
  const parent = el.parentElement;
  if (!parent || parent === document.body) return undefined;
  let out = parent.tagName.toLowerCase();
  if (parent.id) out += `#${parent.id}`;
  if (typeof parent.className === 'string') {
    const cls = parent.className.split(/\s+/).slice(0, 3).join('.');
    if (cls) out += `.${cls}`;
  }
  return out;
}

type LandmarkMemo = Map<Element, string | undefined>;

function describeLandmark(cur: Element): string {
  const role = cur.getAttribute('role');
  const label = cur.getAttribute('aria-label') || cur.id || cur.className?.split?.(/\s+/)?.[0];
  const heading = cur.querySelector('h1,h2,h3,h4,legend')?.textContent?.trim();
  let out = role || cur.tagName.toLowerCase();
  if (label) out += ` (${truncate(String(label), 30)})`;
  if (heading) out += ` "${truncate(heading, 40)}"`;
  return out;
}

/**
 * Context string of `el`'s nearest landmark ancestor. With a per-pass `memo`,
 * every ancestor visited is cached (path compression), so siblings and cousins
 * resolve in O(1) amortized instead of re-walking and re-querying headings.
 */
function landmarkOf(el: Element, memo?: LandmarkMemo): string | undefined {
  const path: Element[] = [];
  let found: string | undefined;
  for (let cur = el.parentElement; cur && cur !== document.body; cur = cur.parentElement) {
    if (memo?.has(cur)) {
      found = memo.get(cur);
      break;
    }
    if (memo) path.push(cur);
    if (LANDMARK_TAGS.has(cur.tagName) || LANDMARK_ROLES.has(cur.getAttribute('role') ?? '')) {
      found = describeLandmark(cur);
      break;
    }
  }
  for (const p of path) memo!.set(p, found);
  return found;
}

function collectDataAttributes(el: HTMLElement): Record<string, string> | undefined {
  let attrs: Record<string, string> | undefined;
  for (const attr of el.attributes) {
    if (attr.name.startsWith('data-')) (attrs ??= {})[attr.name] = truncate(attr.value, 40);
  }
  return attrs;
}

function getVisualHint(el: HTMLElement, rect: DOMRect): SerializedElement['visual'] | undefined {
  const visual: NonNullable<SerializedElement['visual']> = {};
  if (rect.width > 0 || rect.height > 0) {
    visual.rect = {
      x: Math.round(rect.left),
      y: Math.round(rect.top),
      w: Math.round(rect.width),
      h: Math.round(rect.height),
    };
  }
  if (typeof getComputedStyle === 'function') {
    const { backgroundColor: bg, color } = getComputedStyle(el);
    if (bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') visual.bg = bg;
    if (color) visual.color = color;
  }
  return visual.rect || visual.bg ? visual : undefined;
}

function serializeElement(el: HTMLElement, rect: DOMRect, memo: LandmarkMemo): SerializedElement {
  const entry: SerializedElement = { tag: el.tagName.toLowerCase() };
  const attr = (name: string) => el.getAttribute(name);

  if (el.id) entry.id = el.id;
  const text = el.textContent ? truncate(el.textContent, MAX_TEXT_LENGTH) : '';
  if (text) entry.text = text;
  if (typeof el.className === 'string') {
    const cls = el.className.split(/\s+/).slice(0, 5).join(' ');
    if (cls) entry.classes = cls;
  }
  const ariaLabel = attr('aria-label');
  if (ariaLabel) entry.ariaLabel = truncate(ariaLabel, 60);
  const role = attr('role');
  if (role) entry.role = role;
  const dataAttrs = collectDataAttributes(el);
  if (dataAttrs) entry.dataAttrs = dataAttrs;

  if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
    const placeholder = attr('placeholder');
    if (placeholder) entry.placeholder = truncate(placeholder, 40);
    const type = attr('type');
    if (type) entry.type = type;
  } else if (el.tagName === 'A') {
    const href = attr('href');
    if (href) entry.href = truncate(href, 60);
  }
  if ((el as HTMLButtonElement).disabled || attr('aria-disabled') === 'true') entry.disabled = true;

  entry.parent = getParentContext(el);
  const landmark = landmarkOf(el, memo);
  if (landmark) entry.landmark = landmark;
  const visual = getVisualHint(el, rect);
  if (visual) entry.visual = visual;
  return entry;
}

export function serializeDOM(root?: HTMLElement): string {
  const container = root ?? document.body;
  const containerRect = container.getBoundingClientRect();
  const hasLayout = containerRect.width > 0 || containerRect.height > 0;
  const elements: SerializedElement[] = [];
  const memo: LandmarkMemo = new Map();

  walkCandidates(
    container,
    (el) => {
      // One layout read per element, shared by the rendered check and visual hint.
      const rect = el.getBoundingClientRect();
      if (hasLayout && el.tagName !== 'BODY' && rect.width === 0 && rect.height === 0) return;
      elements.push(serializeElement(el, rect, memo));
      return elements.length >= MAX_ELEMENTS;
    },
    MAX_DOM_DEPTH,
  );

  return JSON.stringify({
    page: { title: document.title, url: location.pathname, elementCount: elements.length },
    elements,
  });
}

const TOKEN_RE = /[a-z0-9]+/g;

/**
 * A query compiled once per search: unique tokens with multiplicity, a
 * token->slot index, requested roles/colors, and a reusable match buffer.
 */
interface PreparedQuery {
  index: Map<string, number>;
  counts: number[];
  total: number;
  lower: string;
  roles: Set<string>;
  colors: string[];
  positional: boolean;
  has: (t: string) => boolean;
  /** Per-slot bit flags (1 label, 2 attribute, 4 landmark), reused per element. */
  marks: Uint8Array;
}

function prepareQuery(query: string): PreparedQuery {
  const lower = query.toLowerCase().trim();
  const index = new Map<string, number>();
  const counts: number[] = [];
  const roles = new Set<string>();
  let total = 0;
  for (const [tok] of lower.matchAll(TOKEN_RE)) {
    if (STOP_WORDS.has(tok)) continue;
    total++;
    const slot = index.get(tok);
    if (slot === undefined) {
      index.set(tok, counts.push(1) - 1);
      const role = ROLE_WORDS.get(tok);
      if (role) roles.add(role);
    } else {
      counts[slot]!++;
    }
  }
  const has = (t: string) => index.has(t);
  return {
    index,
    counts,
    total,
    lower,
    roles,
    colors: Object.keys(COLOR_HINTS).filter(has),
    positional: has('top') || has('bottom') || has('left') || has('right'),
    has,
    marks: new Uint8Array(counts.length),
  };
}

/** ORs `bit` into the slot of every query token found in `text` (no per-element Sets). */
function mark(text: string, q: PreparedQuery, bit: number): void {
  if (!text) return;
  for (const [tok] of text.toLowerCase().matchAll(TOKEN_RE)) {
    const slot = q.index.get(tok);
    if (slot !== undefined) q.marks[slot]! |= bit;
  }
}

function parseRgb(color: string): RGB | null {
  const m = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(color);
  if (m) return [+m[1]!, +m[2]!, +m[3]!];
  const hex = /^#([0-9a-f]{6})$/i.exec(color.trim());
  if (!hex) return null;
  const v = parseInt(hex[1]!, 16);
  return [v >> 16, (v >> 8) & 255, v & 255];
}

function scorePrepared(el: HTMLElement, q: PreparedQuery, memo?: LandmarkMemo): number {
  if (q.total === 0) return 0;
  const attr = (name: string) => el.getAttribute(name);

  const labelText = [
    attr('aria-label'),
    el.textContent?.slice(0, MAX_SCORE_TEXT),
    attr('placeholder'),
    attr('title'),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  q.marks.fill(0);
  mark(labelText, q, 1);
  mark(
    [attr('data-tour'), attr('data-testid'), el.id, attr('name'), el.className]
      .filter((v) => typeof v === 'string' && v)
      .join(' '),
    q,
    2,
  );
  mark(landmarkOf(el, memo) ?? '', q, 4);

  // Best bucket per token: label 1.0 > attribute 0.8 > landmark 0.65.
  let matched = 0;
  for (let i = 0; i < q.counts.length; i++) {
    const m = q.marks[i]!;
    matched += q.counts[i]! * (m & 1 ? 1 : m & 2 ? 0.8 : m & 4 ? 0.65 : 0);
  }
  let score = (matched / q.total) * 0.7;

  // Exact phrase containment (a tiny label like "x" would otherwise match anything).
  const label = labelText.trim();
  if (label && (label.includes(q.lower) || (label.length >= 3 && q.lower.includes(label)))) {
    score += 0.15;
  }

  if (q.roles.size > 0) {
    const tag = el.tagName.toLowerCase();
    const role = (attr('role') ?? '').toLowerCase();
    if (q.roles.has(role) || q.roles.has(tag) || (tag === 'a' && q.roles.has('link'))) {
      score += 0.15;
    }
  }

  if (q.colors.length > 0 && typeof getComputedStyle === 'function') {
    const rgb = parseRgb(getComputedStyle(el).backgroundColor);
    if (rgb) {
      for (const c of q.colors) {
        const bonus = COLOR_HINTS[c]!(rgb);
        if (bonus) {
          score += bonus;
          break;
        }
      }
    }
  }

  // Layout reads are costly; only take one when the query names a position.
  if (q.positional && typeof window !== 'undefined') {
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      const vh = window.innerHeight || 900;
      const vw = window.innerWidth || 1280;
      if (q.has('top') && rect.top < vh * 0.3) score += 0.08;
      if (q.has('bottom') && rect.bottom > vh * 0.7) score += 0.08;
      if (q.has('left') && rect.left < vw * 0.35) score += 0.08;
      if (q.has('right') && rect.right > vw * 0.65) score += 0.08;
    }
  }

  return Math.min(1, Number(score.toFixed(4)));
}

/**
 * Deterministic composite element scorer combining lexical overlap, ARIA/tag
 * alignment, landmark context, and visual color/position cues. Returns `[0, 1]`.
 */
export function scoreElement(el: HTMLElement, query: string): number {
  return scorePrepared(el, prepareQuery(query));
}

/** Builds a concise, valid CSS selector for `el` when one isn't supplied. */
export function buildStableSelector(el: HTMLElement): string {
  const ok = (v: string | null): v is string => !!v && !/["\\]/.test(v);
  const tour = el.getAttribute('data-tour');
  if (ok(tour)) return `[data-tour="${tour}"]`;
  const testId = el.getAttribute('data-testid');
  if (ok(testId)) return `[data-testid="${testId}"]`;
  if (el.id && /^[a-zA-Z_-][\w-]*$/.test(el.id)) return `#${el.id}`;
  const tag = el.tagName.toLowerCase();
  const aria = el.getAttribute('aria-label');
  return ok(aria) ? `${tag}[aria-label="${aria}"]` : tag;
}

/**
 * Bounded sorted insert keeping the best `k` items by `score`, descending:
 * O(n·k) for n inserts with no full sort or n-sized buffer. Ties keep insertion order.
 */
export function pushTopK<T extends { score: number }>(top: T[], item: T, k: number): void {
  if (k <= 0 || (top.length >= k && item.score <= top[k - 1]!.score)) return;
  let i = top.length;
  while (i > 0 && top[i - 1]!.score < item.score) i--;
  top.splice(i, 0, item);
  if (top.length > k) top.pop();
}

/**
 * Top-`limit` visible candidates inside `root` for `query`. One O(n) walk with
 * a bounded sorted insert (O(n·k), no full sort); selectors are built for the
 * winners only.
 */
export function rankElements(
  query: string,
  root: HTMLElement = document.body,
  limit = 5,
): TargetCandidate[] {
  const q = prepareQuery(query);
  const top: TargetCandidate[] = [];
  if (q.total === 0 || limit <= 0) return top;
  const memo: LandmarkMemo = new Map();

  walkCandidates(root, (element) => {
    const score = scorePrepared(element, q, memo);
    if (score > 0) pushTopK(top, { element, score, selector: '' }, limit);
  });

  for (const c of top) c.selector = buildStableSelector(c.element);
  return top;
}

interface CacheEntry {
  selector: string;
  confidence: number;
  timestamp: number;
  domHash?: string;
}

/** LRU cache with TTL and optional DOM-fingerprint validation. */
export class TargetCache {
  private readonly cache = new Map<string, CacheEntry>();

  constructor(
    private readonly maxSize = 100,
    private readonly ttl = 5 * 60 * 1000,
  ) {}

  get(description: string, domHash?: string): { selector: string; confidence: number } | null {
    const entry = this.cache.get(description);
    if (!entry) return null;
    if (Date.now() - entry.timestamp > this.ttl) {
      this.cache.delete(description);
      return null;
    }
    if (domHash !== undefined && entry.domHash !== undefined && entry.domHash !== domHash) {
      return null;
    }
    this.cache.delete(description);
    this.cache.set(description, entry);
    return { selector: entry.selector, confidence: entry.confidence };
  }

  set(description: string, selector: string, confidence: number, domHash?: string): void {
    this.cache.delete(description);
    if (this.cache.size >= this.maxSize) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(description, { selector, confidence, timestamp: Date.now(), domHash });
  }

  delete(description: string): void {
    this.cache.delete(description);
  }

  clear(): void {
    this.cache.clear();
  }

  get size(): number {
    return this.cache.size;
  }
}

function safeQueryAll(selector: string, root: ParentNode = document): HTMLElement[] {
  try {
    return Array.from(root.querySelectorAll<HTMLElement>(selector));
  } catch {
    return [];
  }
}

function isValidSelector(selector: string): boolean {
  if (!selector) return false;
  try {
    document.createDocumentFragment().querySelector(selector);
    return true;
  } catch {
    return false;
  }
}

function visibleMatches(selector: string, root: ParentNode = document): HTMLElement[] {
  return safeQueryAll(selector, root).filter((el) => isVisible(el));
}

/**
 * Resolves natural-language target descriptions to elements via an AI
 * provider. Ranks multi-match results, caches hits, and dedupes in-flight queries.
 */
export class SemanticTargeter {
  private readonly cache: TargetCache;
  private readonly minConfidence: number;
  private readonly disambiguationMargin: number;
  private readonly onAmbiguous?: SemanticTargeterOptions['onAmbiguous'];
  private readonly fallback?: SemanticTargeterOptions['fallback'];
  private readonly inFlight = new Map<string, Promise<HTMLElement | null>>();

  constructor(
    private readonly provider: AIProvider,
    options: SemanticTargeterOptions = {},
  ) {
    this.cache = new TargetCache(options.cacheSize, options.cacheTtl);
    this.minConfidence = options.minConfidence ?? 0.7;
    this.disambiguationMargin = options.disambiguationMargin ?? 0.15;
    this.onAmbiguous = options.onAmbiguous;
    this.fallback = options.fallback;
  }

  findElement(description: string, root?: HTMLElement): Promise<HTMLElement | null> {
    const cached = this.cache.get(description);
    if (cached) {
      const hits = visibleMatches(cached.selector, root ?? document);
      if (hits.length === 1) return Promise.resolve(hits[0]!);
      if (hits.length > 1) {
        return this.disambiguate(description, hits, cached.selector);
      }
      this.cache.delete(description);
    }

    const pending = this.inFlight.get(description);
    if (pending) return pending;

    const request = this.query(description, root).finally(() => this.inFlight.delete(description));
    this.inFlight.set(description, request);
    return request;
  }

  async warmCache(descriptions: string[], root?: HTMLElement): Promise<void> {
    const domContext = serializeDOM(root);
    const domHash = fnv1aHash(domContext);
    const results = await Promise.allSettled(
      descriptions.map(async (desc) => {
        const result = await this.provider.findElement(desc, domContext);
        if (result.confidence >= this.minConfidence && isValidSelector(result.selector)) {
          this.cache.set(desc, result.selector, result.confidence, domHash);
        }
      }),
    );
    const failed = results.filter((r) => r.status === 'rejected').length;
    if (failed > 0) {
      console.warn(`[WalkLoom AI] ${failed}/${descriptions.length} cache warm-up queries failed`);
    }
  }

  register(): () => void {
    setAITargetResolver((query) => this.findElement(query));
    return () => setAITargetResolver(null);
  }

  getCache(): TargetCache {
    return this.cache;
  }

  getLastResult(description: string): { selector: string; confidence: number } | null {
    return this.cache.get(description);
  }

  private async disambiguate(
    description: string,
    elements: HTMLElement[],
    selector: string,
  ): Promise<HTMLElement | null> {
    const q = prepareQuery(description);
    const memo: LandmarkMemo = new Map();
    const ranked: TargetCandidate[] = elements
      .map((element) => ({ element, score: scorePrepared(element, q, memo), selector }))
      .sort((a, b) => b.score - a.score);

    const first = ranked[0];
    const second = ranked[1];
    if (!first) return null;

    if (second && first.score - second.score < this.disambiguationMargin && this.onAmbiguous) {
      const chosen = await this.onAmbiguous(ranked);
      if (chosen) return chosen;
    }
    return first.element;
  }

  private async query(description: string, root?: HTMLElement): Promise<HTMLElement | null> {
    try {
      const domContext = serializeDOM(root);
      const result = await this.provider.findElement(description, domContext);
      if (result.confidence >= this.minConfidence && result.selector) {
        const hits = visibleMatches(result.selector, root ?? document);
        if (hits.length > 0) {
          const chosen =
            hits.length === 1
              ? hits[0]!
              : await this.disambiguate(description, hits, result.selector);
          if (chosen) {
            this.cache.set(description, result.selector, result.confidence, fnv1aHash(domContext));
            return chosen;
          }
        }
      }
    } catch {
      // Fall through to offline/deterministic fallback when provider fails.
    }

    if (this.fallback) {
      return this.fallback(description, root);
    }
    return null;
  }
}
