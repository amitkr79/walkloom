/**
 * Robust CSS selector generation, shared by DevTools (describing elements)
 * and the visual builder (click an element → a target that survives deploys).
 *
 * Strategy: build the selector bottom-up, anchoring each level on the most
 * stable signal available — `data-tour` > `data-testid` > a hand-written id >
 * `aria-label`/`name` > meaningful classes > `:nth-of-type`. After each level
 * the candidate is checked with `querySelectorAll`; the first unique one wins,
 * so the result is as short as uniqueness allows. Auto-generated ids and
 * classes (hashes, CSS-in-JS, framework prefixes) are skipped because they
 * change on every build.
 */

const ATTR_PRIORITY = ['data-tour', 'data-testid', 'data-test', 'data-cy', 'data-qa'] as const;

/** Looks machine-generated: hashes, long digit runs, framework prefixes. */
export function isUnstableToken(token: string): boolean {
  return (
    /\d{3,}/.test(token) ||
    /^(css|sc|jsx|emotion|svelte|ng|v|_|tw)-[\w-]*[a-z0-9]{5,}$/i.test(token) ||
    /^[a-z]+_[a-zA-Z0-9]{5,}$/.test(token) || // CSS modules: button_x7Fq2
    /^[a-f0-9]{6,}$/i.test(token) ||
    /^(ember|react|radix|headlessui|mui)[-:]/i.test(token) ||
    token.includes(':')
  );
}

function escapeIdent(value: string): string {
  if (typeof CSS !== 'undefined' && CSS.escape) return CSS.escape(value);
  return value.replace(/[^\w-]/g, (c) => `\\${c}`);
}

function attrSelector(name: string, value: string): string {
  return `[${name}="${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"]`;
}

function isUnique(selector: string, root: ParentNode, el: Element): boolean {
  try {
    const found = root.querySelectorAll(selector);
    return found.length === 1 && found[0] === el;
  } catch {
    return false;
  }
}

/** Candidate selectors for one element, most stable first. */
function levelCandidates(el: Element): string[] {
  const tag = el.localName;
  const out: string[] = [];
  for (const attr of ATTR_PRIORITY) {
    const v = el.getAttribute(attr);
    if (v) out.push(attrSelector(attr, v));
  }
  if (el.id && !isUnstableToken(el.id)) out.push(`#${escapeIdent(el.id)}`);
  for (const attr of ['aria-label', 'name', 'placeholder', 'title']) {
    const v = el.getAttribute(attr);
    if (v && v.length <= 60) out.push(`${tag}${attrSelector(attr, v)}`);
  }
  const role = el.getAttribute('role');
  if (role) out.push(`${tag}${attrSelector('role', role)}`);
  const classes = Array.from(el.classList)
    .filter((c) => !isUnstableToken(c))
    .slice(0, 3);
  if (classes.length) out.push(`${tag}${classes.map((c) => `.${escapeIdent(c)}`).join('')}`);
  out.push(tag);
  return out;
}

function nthOfType(el: Element): string {
  return `${el.localName}:nth-of-type(${nthIndex(el)})`;
}

/**
 * The shortest unique selector found for `el` within its root (document or
 * shadow root), or null if the element is detached.
 */
export function uniqueSelector(el: Element, maxDepth = 6): string | null {
  if (!el.isConnected) return null;
  const root = el.getRootNode() as Document | ShadowRoot;

  // A single stable signal on the element itself is the best possible answer.
  // (A bare tag is never accepted: "the only <li> today" breaks tomorrow.)
  for (const c of levelCandidates(el)) {
    if (c !== el.localName && isUnique(c, root, el)) return c;
  }

  // Otherwise extend upward: element part, then `:nth-of-type` steps, trying
  // each ancestor's stable anchors as the left end. O(depth · candidates)
  // querySelectorAll calls, each bounded by the document size.
  const own = levelCandidates(el).find((c) => c !== el.localName) ?? nthOfType(el);
  // Purely positional paths are a last resort: prefer one anchored on a
  // stable ancestor, which survives siblings being added elsewhere.
  const stableOwn = own !== nthOfType(el);
  const chain = [own];
  for (let node: Element = el, depth = 0; depth < maxDepth; depth++) {
    const suffix = chain.join(' > ');
    if (stableOwn && isUnique(suffix, root, el)) return suffix;
    const parent = node.parentElement;
    if (!parent) break;
    for (const anchor of levelCandidates(parent)) {
      if (anchor === parent.localName) continue;
      const candidate = `${anchor} > ${suffix}`;
      if (isUnique(candidate, root, el)) return candidate;
    }
    // No anchor made it unique: pin this level by position and climb.
    if (depth === 0 && own !== nthOfType(el)) chain[0] = `${own}:nth-of-type(${nthIndex(el)})`;
    chain.unshift(nthOfType(parent));
    node = parent;
  }
  const full = chain.join(' > ');
  return isUnique(full, root, el) ? full : null;
}

function nthIndex(el: Element): number {
  let i = 1;
  for (let s = el.previousElementSibling; s; s = s.previousElementSibling) {
    if (s.localName === el.localName) i++;
  }
  return i;
}

/** Short human description: `button#save.primary` (not necessarily unique). */
export function describeElement(el: Element): string {
  const id = el.id ? `#${el.id}` : '';
  const cls = Array.from(el.classList)
    .slice(0, 2)
    .map((c) => `.${c}`)
    .join('');
  const tour = el.getAttribute('data-tour');
  return `${el.localName}${id}${cls}${tour ? `[data-tour="${tour}"]` : ''}`;
}
