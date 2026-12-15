import type { VirtualElement } from '../types';

/**
 * Searching past the boundaries that defeat every other tour library:
 * open shadow roots and same-origin iframes.
 *
 * Two separate problems hide behind "it's in a shadow root / an iframe":
 *
 *  1. **Finding it.** `document.querySelector` does not descend into either,
 *     so the target simply never resolves.
 *  2. **Pointing at it.** An element inside an iframe reports coordinates in
 *     *its own* viewport. Spotlighting that rect in the top document draws
 *     the hole in the wrong place — usually near the top-left corner.
 *
 * `deepQuerySelector` solves the first; `crossFrameAnchor` solves the second
 * by mapping the rect up through the frame chain, live, so the spotlight and
 * tooltip track the element through scrolling in both documents.
 */

export type SearchRoot = Document | ShadowRoot | Element;

/** A same-origin iframe we are allowed to look inside, or null. */
function reachableDocument(frame: HTMLIFrameElement): Document | null {
  try {
    // Cross-origin access throws; a not-yet-loaded frame returns null.
    return frame.contentDocument;
  } catch {
    return null;
  }
}

function rootsUnder(root: SearchRoot): SearchRoot[] {
  const nested: SearchRoot[] = [];
  const scope: ParentNode = root;
  for (const el of scope.querySelectorAll<HTMLElement>('*')) {
    // `shadowRoot` is only non-null for open roots; closed ones stay private
    // by design and we do not try to defeat that.
    if (el.shadowRoot) nested.push(el.shadowRoot);
    if (el instanceof HTMLIFrameElement) {
      const doc = reachableDocument(el);
      if (doc) nested.push(doc);
    }
  }
  return nested;
}

/**
 * Depth-first search for the first match, descending into open shadow roots
 * and same-origin iframes. Invalid selectors return null rather than throwing.
 */
export function deepQuerySelector(
  selector: string,
  root: SearchRoot = document,
): HTMLElement | null {
  const queue: SearchRoot[] = [root];
  const seen = new Set<SearchRoot>();

  while (queue.length > 0) {
    const current = queue.shift()!;
    // Frames can reference each other; a visited set keeps that from looping.
    if (seen.has(current)) continue;
    seen.add(current);

    try {
      const hit = (current as ParentNode).querySelector<HTMLElement>(selector);
      if (hit) return hit;
    } catch {
      return null; // invalid selector: no point descending
    }
    queue.push(...rootsUnder(current));
  }
  return null;
}

/** Every match across the same tree, in document order per root. */
export function deepQuerySelectorAll(selector: string, root: SearchRoot = document): HTMLElement[] {
  const out: HTMLElement[] = [];
  const queue: SearchRoot[] = [root];
  const seen = new Set<SearchRoot>();

  while (queue.length > 0) {
    const current = queue.shift()!;
    if (seen.has(current)) continue;
    seen.add(current);

    try {
      out.push(...(current as ParentNode).querySelectorAll<HTMLElement>(selector));
    } catch {
      return out;
    }
    queue.push(...rootsUnder(current));
  }
  return out;
}

/**
 * The iframe hosting `doc`, found by asking its parent which frame owns it.
 * Used when `window.frameElement` is unavailable, which happens in some
 * sandboxed contexts and in DOM emulators. Same-origin only: a cross-origin
 * frame's `contentDocument` is null, so it can never match.
 */
function findHostFrame(doc: Document): HTMLIFrameElement | null {
  const parentDoc = doc.defaultView?.parent?.document;
  if (!parentDoc || parentDoc === doc) return null;
  for (const frame of parentDoc.querySelectorAll('iframe')) {
    try {
      if (frame.contentDocument === doc) return frame;
    } catch {
      // cross-origin frame: not ours
    }
  }
  return null;
}

/** Walks the frame chain from `el` up to the top document. */
function frameChain(el: Element): HTMLIFrameElement[] {
  const frames: HTMLIFrameElement[] = [];
  let doc = el.ownerDocument ?? null;

  while (doc && doc !== document) {
    const view = doc.defaultView;
    if (!view) break;

    let frame: Element | null = null;
    try {
      frame = view.frameElement;
    } catch {
      break; // cross-origin parent: we cannot map any further
    }
    if (!(frame instanceof HTMLIFrameElement)) frame = findHostFrame(doc);
    if (!(frame instanceof HTMLIFrameElement)) break;

    frames.push(frame);
    doc = frame.ownerDocument ?? null;
  }
  return frames;
}

/** A CSS length in px, or 0 when it is missing or not a number. */
function px(value: string | undefined): number {
  const n = parseFloat(value ?? '');
  return Number.isFinite(n) ? n : 0;
}

/** True when the element lives inside a nested browsing context. */
export function isCrossFrame(el: Element): boolean {
  return el.ownerDocument !== document;
}

/**
 * The element's rect expressed in the *top* document's viewport, by adding
 * each ancestor frame's own position (and its border, which offsets the
 * frame's content box).
 */
export function getDeepBoundingClientRect(el: Element): DOMRect {
  const rect = el.getBoundingClientRect();
  let x = rect.left;
  let y = rect.top;

  for (const frame of frameChain(el)) {
    const frameRect = frame.getBoundingClientRect();
    const style = frame.ownerDocument.defaultView?.getComputedStyle(frame);
    // The frame's border offsets its content box. An unresolved computed
    // value parses to NaN, which would poison the whole coordinate.
    x += frameRect.left + px(style?.borderLeftWidth);
    y += frameRect.top + px(style?.borderTopWidth);
  }

  return new DOMRect(x, y, rect.width, rect.height);
}

/**
 * A live anchor for an element inside an iframe: reports top-document
 * coordinates on every read, so the spotlight and tooltip follow it as either
 * document scrolls. `contextElement` is the frame, so Floating UI's
 * auto-update watches the right ancestors.
 */
export function crossFrameAnchor(el: Element): VirtualElement {
  const [frame] = frameChain(el);
  return {
    contextElement: frame ?? undefined,
    getBoundingClientRect: () => getDeepBoundingClientRect(el),
  };
}

/**
 * Scrolls a possibly-nested element into view: first inside its own document,
 * then the frame that contains it, outwards to the top.
 */
export function scrollDeepIntoView(el: Element, behavior: ScrollBehavior = 'smooth'): void {
  el.scrollIntoView({ behavior, block: 'center', inline: 'nearest' });
  for (const frame of frameChain(el)) {
    frame.scrollIntoView({ behavior, block: 'center', inline: 'nearest' });
  }
}
