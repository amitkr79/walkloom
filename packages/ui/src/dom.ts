/** Shared DOM helpers for UI components. Internal — not part of the public API. */

export const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

const INTERNAL_PREFIX = 'walkloom-';
let classPrefix: string | null = null;

/**
 * Adds a second, custom-prefixed class next to every built-in one, so a host
 * app can style and target tour UI under its own BEM namespace
 * (`setClassPrefix('acme')` → `class="walkloom-tooltip acme-tooltip"`).
 *
 * The built-in `walkloom-*` names are kept rather than replaced: they are the
 * hooks our own stylesheet, the pack CSS (including user-authored `pack.css`)
 * and existing integrations bind to, so renaming them would silently unstyle
 * the UI. Pass `null` to clear.
 */
export function setClassPrefix(prefix: string | null): void {
  const trimmed = prefix?.replace(/-+$/, '').trim();
  classPrefix = trimmed ? `${trimmed}-` : null;
}

export function getClassPrefix(): string | null {
  return classPrefix ? classPrefix.slice(0, -1) : null;
}

/** Mirrors every `walkloom-*` token in `className` under the custom prefix. */
export function mirrorClasses(className: string): string {
  if (!classPrefix || !className) return className;
  const tokens = className.split(/\s+/).filter(Boolean);
  const mirrored = tokens.map((t) =>
    t.startsWith(INTERNAL_PREFIX) ? `${classPrefix}${t.slice(INTERNAL_PREFIX.length)}` : null,
  );
  return [...tokens, ...mirrored.filter((t): t is string => t !== null)].join(' ');
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  attrs?: Record<string, string>,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = mirrorClasses(className);
  if (attrs) {
    for (const key in attrs) node.setAttribute(key, attrs[key]!);
  }
  return node;
}

/** `classList.add` that also adds the custom-prefixed mirror of each class. */
export function addClass(node: Element, ...classNames: string[]): void {
  for (const name of classNames) {
    if (!name) continue;
    node.classList.add(...mirrorClasses(name).split(/\s+/).filter(Boolean));
  }
}

/** `classList.remove` that also removes the custom-prefixed mirror of each class. */
export function removeClass(node: Element, ...classNames: string[]): void {
  for (const name of classNames) {
    if (!name) continue;
    node.classList.remove(...mirrorClasses(name).split(/\s+/).filter(Boolean));
  }
}

/** `classList.toggle` that keeps the custom-prefixed mirror in sync. */
export function toggleClass(node: Element, className: string, on: boolean): void {
  if (on) addClass(node, className);
  else removeClass(node, className);
}

/** Direct element children excluding any matching `skipClasses` (used for stagger). */
export function staggerTargets(root: HTMLElement, ...skipClasses: string[]): HTMLElement[] {
  return Array.from(root.children).filter(
    (c): c is HTMLElement =>
      c instanceof HTMLElement && !skipClasses.some((cls) => c.classList.contains(cls)),
  );
}

export function button(
  className: string,
  label: string,
  onClick: () => void,
  attrs?: Record<string, string>,
): HTMLButtonElement {
  const btn = el('button', className, { type: 'button', ...attrs });
  btn.textContent = label;
  btn.addEventListener('click', onClick);
  return btn;
}

/**
 * Converts untrusted HTML into safe markup. Supply one (e.g. DOMPurify's
 * `sanitize`) to render rich content; without it content is plain text.
 */
export type HTMLSanitizer = (html: string) => string;

export interface ContentOptions {
  /** Render `content` as HTML. Requires `sanitize` — raw HTML is never trusted. */
  allowHTML?: boolean;
  sanitize?: HTMLSanitizer;
}

/**
 * Writes content safely. Plain text by default; HTML only when explicitly
 * allowed *and* a sanitizer is provided, so CMS- or AI-sourced copy can never
 * inject script.
 */
export function setContent(
  target: HTMLElement,
  content: string | Node | undefined,
  options: ContentOptions = {},
): void {
  if (content === undefined) {
    target.textContent = '';
    return;
  }
  if (typeof content !== 'string') {
    target.replaceChildren(content);
    return;
  }
  if (options.allowHTML) {
    if (!options.sanitize) {
      throw new Error(
        '[WalkLoom] allowHTML requires a sanitize function, e.g. { allowHTML: true, sanitize: DOMPurify.sanitize }.',
      );
    }
    target.innerHTML = options.sanitize(content);
    return;
  }
  target.textContent = content;
}

export function getFocusable(root: ParentNode): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
}

/** Keeps Tab / Shift+Tab cycling within `root`. Returns true if it handled the event. */
export function trapTab(event: KeyboardEvent, root: ParentNode): boolean {
  if (event.key !== 'Tab') return false;
  const focusable = getFocusable(root);
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (!first || !last) return false;

  const active = document.activeElement;
  if (event.shiftKey && active === first) {
    event.preventDefault();
    last.focus();
    return true;
  }
  if (!event.shiftKey && active === last) {
    event.preventDefault();
    first.focus();
    return true;
  }
  return false;
}

/**
 * Focuses `'popover'`, `'target'`, or `'none'` for a step surface. Adds a temporary
 * `tabindex="-1"` when targeting a non-focusable element and returns a cleanup callback.
 */
export function focusStepSurface(
  mode: 'popover' | 'target' | 'none' = 'popover',
  surface: HTMLElement,
  targetElement?: HTMLElement | null,
): (() => void) | undefined {
  if (mode === 'none') return undefined;
  if (mode === 'target' && targetElement) {
    let cleanup: (() => void) | undefined;
    if (targetElement.tabIndex < 0 && !targetElement.hasAttribute('tabindex')) {
      targetElement.setAttribute('tabindex', '-1');
      cleanup = () => {
        if (targetElement.getAttribute('tabindex') === '-1')
          targetElement.removeAttribute('tabindex');
      };
    }
    targetElement.focus({ preventScroll: true });
    return cleanup;
  }
  const primary =
    surface.querySelector<HTMLElement>('.walkloom-btn--primary, .walkloom-modal__btn--primary') ??
    getFocusable(surface)[0];
  primary?.focus({ preventScroll: true });
  return undefined;
}

/**
 * Removes an element after its exit transition, with a timeout fallback.
 * The element is made inert immediately so a fading-out control can't be
 * focused, clicked or announced.
 */
export function removeAfterTransition(node: HTMLElement, fallbackMs = 400): void {
  node.inert = true;
  node.setAttribute('aria-hidden', 'true');
  let done = false;
  const onEnd = (e: Event) => {
    if (e.target === node) finish();
  };
  const finish = () => {
    if (done) return;
    done = true;
    node.removeEventListener('transitionend', onEnd);
    node.removeEventListener('animationend', onEnd);
    node.remove();
  };
  node.addEventListener('transitionend', onEnd);
  node.addEventListener('animationend', onEnd);
  setTimeout(finish, fallbackMs);
}

interface TrackedAnchor {
  target: Element;
  update: (rect: DOMRect, visible: boolean) => void;
  /** Intersects the viewport (and isn't clipped away by a scroll container). */
  visible: boolean;
  /** Needs measuring at the next frame even if it isn't visible. */
  dirty: boolean;
}

const anchors = new Set<TrackedAnchor>();
const byTarget = new Map<Element, Set<TrackedAnchor>>();
let frame = 0;
let io: IntersectionObserver | null = null;
let ro: ResizeObserver | null = null;
const listen: AddEventListenerOptions = { capture: true, passive: true };

/**
 * One pass for every tracked anchor: all rects are read first, then every
 * update writes, so N anchors cost one style/layout flush per frame instead of
 * one each. Anchors out of view are skipped until they come back.
 */
function flush(): void {
  frame = 0;
  const due: TrackedAnchor[] = [];
  for (const a of anchors) if (a.visible || a.dirty) due.push(a);
  const rects = due.map((a) => a.target.getBoundingClientRect());
  due.forEach((a, i) => {
    a.dirty = false;
    a.update(rects[i]!, a.visible);
  });
}

function schedule(): void {
  frame ||= requestAnimationFrame(flush);
}

function markDirty(entries: ReadonlyArray<{ target: Element; isIntersecting?: boolean }>): void {
  for (const entry of entries) {
    for (const a of byTarget.get(entry.target) ?? []) {
      if (entry.isIntersecting !== undefined) a.visible = entry.isIntersecting;
      a.dirty = true;
    }
  }
  schedule();
}

/**
 * Calls `update` (at most once per frame) with the target's rect whenever it
 * may have moved: scrolling in any container, viewport resize, or the target
 * resizing. Every anchor on the page shares one set of listeners and
 * observers, and an IntersectionObserver keeps anchors that are out of view
 * (scrolled away, or clipped by a scroll container) out of the per-frame work:
 * they get one last update with `visible: false` and are skipped until they
 * return.
 */
export function trackAnchor(
  target: Element,
  update: (rect: DOMRect, visible: boolean) => void,
): () => void {
  const anchor: TrackedAnchor = { target, update, visible: true, dirty: true };
  if (anchors.size === 0) {
    window.addEventListener('scroll', schedule, listen);
    window.addEventListener('resize', schedule, { passive: true });
    if (typeof IntersectionObserver === 'function') io = new IntersectionObserver(markDirty);
    if (typeof ResizeObserver === 'function') ro = new ResizeObserver(markDirty);
  }
  anchors.add(anchor);
  let shared = byTarget.get(target);
  if (!shared) {
    byTarget.set(target, (shared = new Set()));
    io?.observe(target);
    ro?.observe(target);
  }
  shared.add(anchor);
  schedule();

  return () => {
    if (!anchors.delete(anchor)) return;
    shared.delete(anchor);
    if (shared.size === 0) {
      byTarget.delete(target);
      io?.unobserve(target);
      ro?.unobserve(target);
    }
    if (anchors.size === 0) {
      window.removeEventListener('scroll', schedule, listen);
      window.removeEventListener('resize', schedule);
      io?.disconnect();
      ro?.disconnect();
      io = ro = null;
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
    }
  };
}

export const CLOSE_ICON =
  '<svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true"><path d="M1 1L13 13M1 13L13 1" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';

export function closeButton(
  className: string,
  label: string,
  onClick: () => void,
): HTMLButtonElement {
  const btn = el('button', className, { type: 'button', 'aria-label': label });
  btn.innerHTML = CLOSE_ICON; // static, trusted markup
  btn.addEventListener('click', onClick);
  return btn;
}

function isTabbable(node: HTMLElement): boolean {
  if (node.closest('[inert]') || node.tabIndex < 0) return false;
  return typeof node.checkVisibility === 'function'
    ? node.checkVisibility({ visibilityProperty: true })
    : node.getClientRects().length > 0;
}

/**
 * Keeps keyboard focus inside `roots()` while it returns any: Tab and
 * Shift+Tab cycle through their focusable elements (in root order), and focus
 * that escapes some other way (a click, a screen reader's cursor, script) is
 * pulled back. Returns a function that removes the guard.
 */
export function guardFocus(roots: () => HTMLElement[]): () => void {
  const tabbables = () =>
    roots()
      .flatMap((root) => [
        ...(root.matches(FOCUSABLE_SELECTOR) ? [root] : []),
        ...getFocusable(root),
      ])
      .filter(isTabbable);

  const onKeydown = (e: KeyboardEvent) => {
    if (e.key !== 'Tab' || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    const list = tabbables();
    if (list.length === 0) return;
    const i = list.indexOf(document.activeElement as HTMLElement);
    const step = e.shiftKey ? -1 : 1;
    const next = i === -1 ? list[0]! : list[(i + step + list.length) % list.length]!;
    e.preventDefault();
    next.focus();
  };

  const onFocusIn = (e: FocusEvent) => {
    const current = roots();
    if (current.length === 0) return;
    if (e.target instanceof Node && current.some((r) => r.contains(e.target as Node))) return;
    tabbables()[0]?.focus({ preventScroll: true });
  };

  document.addEventListener('keydown', onKeydown, true);
  document.addEventListener('focusin', onFocusIn, true);
  return () => {
    document.removeEventListener('keydown', onKeydown, true);
    document.removeEventListener('focusin', onFocusIn, true);
  };
}
