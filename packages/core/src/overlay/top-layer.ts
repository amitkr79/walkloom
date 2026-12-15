/**
 * Detects and handles the browser top layer. Modal dialogs (showModal()) and
 * popovers (showPopover()) render above all z-indexed content. When a tour
 * target lives inside one, the overlay and tooltip must be promoted too.
 */

/**
 * Walks from `element` up the DOM and returns the nearest ancestor that is
 * currently in the browser's top layer, or `null`.
 *
 * Top-layer surfaces checked:
 * - `<dialog>` opened with `.showModal()` (matches `:modal`)
 * - Elements with the `popover` attribute shown via `.showPopover()` (matches `:popover-open`)
 */
export function getTopLayerAncestor(element: Element): HTMLElement | null {
  let current: Element | null = element;
  while (current && current !== document.documentElement) {
    if (current instanceof HTMLElement) {
      if (current instanceof HTMLDialogElement && current.open) {
        try {
          if (current.matches(':modal')) return current;
        } catch {
          // :modal pseudo-class not supported — skip
        }
      }
      if (current.popover) {
        try {
          if (current.matches(':popover-open')) return current;
        } catch {
          // :popover-open not supported
        }
      }
    }
    current = current.parentElement;
  }
  return null;
}

/** True when the Popover API is available in this browser. */
export const supportsPopover: boolean = /* @__PURE__ */ (() =>
  typeof HTMLElement !== 'undefined' && 'popover' in HTMLElement.prototype)();

const TL_ATTR = 'data-walkloom-top-layer';

/**
 * Returns or creates a wrapper element that lives in the browser's top layer
 * via the Popover API. Tour UI appended to this container renders above modal
 * dialogs and popovers. The wrapper is transparent, full-viewport, and
 * pointer-events:none — children set their own pointer-events.
 *
 * Returns `null` when the Popover API is unavailable (the caller must fall
 * back to rendering inside the top-layer ancestor directly).
 */
export function acquireTopLayerContainer(): HTMLElement | null {
  if (!supportsPopover) return null;

  const existing = document.querySelector<HTMLElement>(`[${TL_ATTR}]`);
  if (existing) {
    try {
      if (existing.matches(':popover-open')) return existing;
    } catch {
      // already open or :popover-open not supported
    }
    // Not open — reuse the element and show it
    try {
      existing.showPopover();
      return existing;
    } catch {
      existing.remove();
    }
  }

  const el = document.createElement('div');
  el.setAttribute(TL_ATTR, '');
  el.popover = 'manual';
  el.setAttribute('aria-hidden', 'true');
  Object.assign(el.style, {
    position: 'fixed',
    inset: '0',
    padding: '0',
    margin: '0',
    border: '0',
    background: 'none',
    overflow: 'visible',
    width: '100vw',
    height: '100vh',
    pointerEvents: 'none',
    // Reset UA popover defaults
    color: 'inherit',
  });
  document.body.appendChild(el);
  el.showPopover();
  return el;
}

/** Hides and removes the top-layer container if it exists. */
export function releaseTopLayerContainer(): void {
  const el = document.querySelector<HTMLElement>(`[${TL_ATTR}]`);
  if (!el) return;
  try {
    el.hidePopover();
  } catch {
    // already hidden
  }
  el.remove();
}
