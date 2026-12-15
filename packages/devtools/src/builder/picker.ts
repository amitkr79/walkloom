import { styleEl } from '../dom';
import type { TargetConfig } from '@walkloom/core';
import { uniqueSelector, describeElement } from '../selector';

export interface PickResult {
  element: Element;
  /** The target to store: a `data-tour` value when the element has one. */
  target: string | TargetConfig;
  /** How many elements the target matches right now (1 = unambiguous). */
  matches: number;
}

/**
 * The most durable target for an element: its `data-tour` value, then a test
 * id, then a generated unique selector. A `data-tour` on a close ancestor
 * (≤ 2 levels, e.g. an icon inside the button) is preferred over a selector
 * for the inner node, since that is what authors mark.
 */
export function targetFor(el: Element): { target: string | TargetConfig; matches: number } {
  const count = (selector: string) => {
    try {
      return document.querySelectorAll(selector).length;
    } catch {
      return 0;
    }
  };
  const attr = (v: string) => `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  for (
    let node: Element | null = el, depth = 0;
    node && depth <= 2;
    node = node.parentElement, depth++
  ) {
    const tour = node.getAttribute('data-tour');
    if (tour) return { target: tour, matches: count(`[data-tour=${attr(tour)}]`) };
  }
  const testId = el.getAttribute('data-testid');
  if (testId) return { target: { testId }, matches: count(`[data-testid=${attr(testId)}]`) };
  const selector = uniqueSelector(el) ?? describeElement(el);
  return { target: { selector }, matches: count(selector) };
}

/**
 * Lets the user click an element on the page. While active, pointer events
 * are captured on `window` before the app sees them, so picking never
 * triggers the app's own handlers. Resolves null on Escape or abort.
 */
export function pickElement(options: {
  /** Elements that are part of the builder itself and cannot be picked. */
  ignore: (el: Element) => boolean;
  signal?: AbortSignal;
  onHover?: (el: Element | null, info: { label: string; matches: number } | null) => void;
  /** CSP nonce for the picker's style element. */
  nonce?: string;
}): Promise<PickResult | null> {
  return new Promise((resolve) => {
    const host = document.createElement('div');
    host.setAttribute('data-walkloom-builder', 'picker');
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `<div class="box"><span class="tip"></span></div>`;
    root.prepend(
      styleEl(
        `
      .box { position: fixed; pointer-events: none; z-index: 2147483646; box-sizing: border-box;
             border: 2px solid #7c3aed; background: rgba(124, 58, 237, .12); border-radius: 3px; display: none; }
      .tip { position: absolute; left: -2px; top: 100%; margin-top: 4px; white-space: nowrap;
             font: 11px/16px ui-monospace, monospace; color: #fff; background: #7c3aed; padding: 1px 6px; border-radius: 3px; }
      .tip.warn { background: #b45309; }`,
        options.nonce,
      ),
    );
    const box = root.querySelector<HTMLElement>('.box')!;
    const tip = root.querySelector<HTMLElement>('.tip')!;
    document.documentElement.appendChild(host);
    const prevCursor = document.documentElement.style.cursor;
    document.documentElement.style.cursor = 'crosshair';

    const elementOf = (e: Event): Element | null => {
      const node = e.composedPath()[0];
      if (!(node instanceof Element) || node === host || options.ignore(node)) return null;
      return node;
    };
    const show = (el: Element | null) => {
      if (!el) {
        box.style.display = 'none';
        options.onHover?.(null, null);
        return;
      }
      const r = el.getBoundingClientRect();
      Object.assign(box.style, {
        display: 'block',
        left: `${r.left}px`,
        top: `${r.top}px`,
        width: `${r.width}px`,
        height: `${r.height}px`,
      });
      const { target, matches } = targetFor(el);
      const label = typeof target === 'string' ? `data-tour="${target}"` : JSON.stringify(target);
      tip.textContent = matches === 1 ? label : `${label} · ${matches} matches`;
      tip.classList.toggle('warn', matches !== 1);
      options.onHover?.(el, { label, matches });
    };

    const swallow = (e: Event) => {
      if (!elementOf(e)) return; // builder UI keeps working normally
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    const onMove = (e: PointerEvent) => show(elementOf(e));
    const onClick = (e: MouseEvent) => {
      const el = elementOf(e);
      if (!el) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      finish({ element: el, ...targetFor(el) });
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      finish(null);
    };
    const swallowed = [
      'pointerdown',
      'pointerup',
      'mousedown',
      'mouseup',
      'touchstart',
      'touchend',
      'dblclick',
      'contextmenu',
    ];

    function finish(result: PickResult | null): void {
      removeEventListener('pointermove', onMove, true);
      removeEventListener('click', onClick, true);
      removeEventListener('keydown', onKey, true);
      for (const t of swallowed) removeEventListener(t, swallow, true);
      options.signal?.removeEventListener('abort', abort);
      document.documentElement.style.cursor = prevCursor;
      host.remove();
      options.onHover?.(null, null);
      resolve(result);
    }
    const abort = () => finish(null);

    addEventListener('pointermove', onMove, true);
    addEventListener('click', onClick, true);
    addEventListener('keydown', onKey, true);
    for (const t of swallowed) addEventListener(t, swallow, { capture: true, passive: false });
    options.signal?.addEventListener('abort', abort);
  });
}
