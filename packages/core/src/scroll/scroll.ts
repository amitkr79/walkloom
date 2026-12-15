import type { ScrollBehavior as WLScrollBehavior } from '../types';

export interface ScrollOptions {
  behavior?: WLScrollBehavior;
  /** Space kept between the target and the edges of every scroll container. */
  padding?: number;
  block?: ScrollLogicalPosition;
  inline?: ScrollLogicalPosition;
}

const SCROLLABLE = /auto|scroll|overlay/;
const TOUR_UI = '[data-walkloom-overlay], [class^="walkloom-"], [class*=" walkloom-"]';

function getScrollParent(element: HTMLElement): HTMLElement | null {
  let current: HTMLElement | null = element.parentElement;
  while (current && current !== document.body && current !== document.documentElement) {
    const style = getComputedStyle(current);
    if (SCROLLABLE.test(style.overflow + style.overflowY + style.overflowX)) return current;
    current = current.parentElement;
  }
  return null;
}

/**
 * True when the element is fully visible within the viewport *and* within
 * every scrollable ancestor (a target clipped by an overflowing panel is not
 * visible even if it lies inside the window).
 */
function isInViewport(element: HTMLElement, padding = 0): boolean {
  const rect = element.getBoundingClientRect();
  const inside = (clip: { top: number; left: number; bottom: number; right: number }) =>
    rect.top >= clip.top + padding &&
    rect.left >= clip.left + padding &&
    rect.bottom <= clip.bottom - padding &&
    rect.right <= clip.right - padding;

  if (!inside({ top: 0, left: 0, bottom: window.innerHeight, right: window.innerWidth })) {
    return false;
  }
  for (let parent = getScrollParent(element); parent; parent = getScrollParent(parent)) {
    // Padding is applied once against the viewport; containers only need the target fully inside.
    const clip = parent.getBoundingClientRect();
    if (
      rect.top < clip.top ||
      rect.left < clip.left ||
      rect.bottom > clip.bottom ||
      rect.right > clip.right
    ) {
      return false;
    }
  }
  return true;
}

function prefersReducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Resolves once the element's position has been stable for a few frames (any scroller). */
function waitForSettledPosition(element: HTMLElement, maxMs = 1000): Promise<void> {
  return new Promise((resolve) => {
    const deadline = performance.now() + maxMs;
    let last = '';
    let stableFrames = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      resolve();
    };
    // A frame is not guaranteed to arrive: a background tab or an offscreen
    // iframe stops animation callbacks entirely. The deadline therefore also
    // runs on a timer, so a tour started there still shows its first step
    // instead of waiting forever.
    timer = setTimeout(finish, maxMs);
    const check = () => {
      if (done) return;
      const r = element.getBoundingClientRect();
      const key = `${Math.round(r.top)},${Math.round(r.left)}`;
      stableFrames = key === last ? stableFrames + 1 : 0;
      last = key;
      if (stableFrames >= 3 || performance.now() > deadline) finish();
      else requestAnimationFrame(check);
    };
    requestAnimationFrame(check);
  });
}

function isFixedOrSticky(node: Element | null): boolean {
  for (let el = node; el && el !== document.documentElement; el = el.parentElement) {
    const position = getComputedStyle(el).position;
    if (position === 'fixed' || position === 'sticky') return true;
  }
  return false;
}

/**
 * Finds fixed/sticky page chrome (headers, footers, toolbars) covering the
 * element by hit-testing a few points across it. Returns how far it must
 * move down (positive) or up (negative) to be uncovered, or 0.
 */
function occlusionOffset(element: HTMLElement, padding: number): number {
  const rect = element.getBoundingClientRect();
  const xs = [rect.left + 2, rect.left + rect.width / 2, rect.right - 2];
  const ys = [rect.top + 2, rect.top + rect.height / 2, rect.bottom - 2];
  let push = 0;
  for (const y of ys) {
    for (const x of xs) {
      if (x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight) continue;
      const hit = document.elementFromPoint(x, y);
      if (!hit || element === hit || element.contains(hit) || hit.contains(element)) continue;
      // The tour's own overlay and UI are fixed too; they are not page chrome.
      if (hit.closest(TOUR_UI)) continue;
      if (!isFixedOrSticky(hit)) continue;
      const cover = hit.getBoundingClientRect();
      // Covered from above: move the target below the cover; from below: above it.
      const midpoint = window.innerHeight / 2;
      if (cover.top < midpoint) push = Math.max(push, cover.bottom - rect.top + padding);
      else push = Math.min(push, cover.top - rect.bottom - padding);
    }
  }
  return push;
}

/**
 * Brings the element into view inside every scroll container (vertical and
 * horizontal), keeping `padding` around it and clearing fixed/sticky headers.
 * Honors `prefers-reduced-motion` and the site's own `scroll-padding`.
 */
export async function scrollToElement(
  element: HTMLElement,
  options: ScrollOptions = {},
): Promise<void> {
  const { padding = 80, block = 'center', inline = 'nearest' } = options;
  let behavior = options.behavior ?? 'smooth';
  if (behavior === 'none') return;
  if (behavior === 'smooth' && prefersReducedMotion()) behavior = 'instant';

  if (!isInViewport(element, padding)) {
    // scroll-margin makes the browser's own scrollIntoView apply the padding
    // to every ancestor scroller, so nested and horizontal containers work.
    const previous = element.style.scrollMargin;
    element.style.scrollMargin = `${padding}px`;
    element.scrollIntoView({ behavior, block, inline });
    element.style.scrollMargin = previous;
    if (behavior === 'smooth') await waitForSettledPosition(element);
  }

  // Sticky/fixed chrome can still cover the target (e.g. a header taller than
  // the page's scroll-padding). Nudge the window by the covered amount.
  const offset = occlusionOffset(element, Math.min(padding, 16));
  if (offset !== 0) {
    window.scrollBy({ top: -offset, behavior: 'instant' });
  }
}

export function lockScroll(): () => void {
  const scrollY = window.scrollY;
  const originalStyle = document.body.style.cssText;

  document.body.style.position = 'fixed';
  document.body.style.top = `-${scrollY}px`;
  document.body.style.left = '0';
  document.body.style.right = '0';
  document.body.style.overflow = 'hidden';

  return () => {
    document.body.style.cssText = originalStyle;
    // 'instant' so a page-level `scroll-behavior: smooth` doesn't animate the restore.
    window.scrollTo({ top: scrollY, behavior: 'instant' });
  };
}

export { getScrollParent, isInViewport };
