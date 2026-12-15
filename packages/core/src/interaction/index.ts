import type { ElementsInput, ResolvedStep, StepBehaviorOptions } from '../types';

/** Turns `allowedElements`-style input into the elements on the page right now. */
export function resolveElements(input: ElementsInput | undefined): Element[] {
  if (!input) return [];
  const value = typeof input === 'function' ? input() : input;
  const list = Array.isArray(value) ? value : value ? [value] : [];
  const out: Element[] = [];
  for (const item of list) {
    if (typeof item !== 'string') {
      if (item) out.push(item);
      continue;
    }
    try {
      out.push(...Array.from(document.querySelectorAll(item)));
    } catch {
      // Invalid selector: nothing matches.
    }
  }
  return out;
}

const POINTER_EVENTS = [
  'pointerdown',
  'mousedown',
  'touchstart',
  'pointerup',
  'mouseup',
  'touchend',
  'click',
  'dblclick',
  'auxclick',
  'contextmenu',
];
const KEY_EVENTS = ['keydown', 'keyup'];

/** True when the event happened on WalkLoom's own UI (tooltip, overlay, beacon…). */
function isTourUI(path: EventTarget[]): boolean {
  for (const node of path) {
    if (!(node instanceof Element)) continue;
    if (node.hasAttribute('data-walkloom-overlay') || node.localName === 'walk-loom') return true;
    if (/(^|\s)walkloom-/.test(node.getAttribute('class') ?? '')) return true;
  }
  return false;
}

/**
 * Enforces `blockTargetInteraction` and `onInteraction` for one step.
 *
 * Listeners sit on `window` in the capture phase, the earliest point an event
 * can be stopped, so a vetoed event never reaches app listeners on `document`,
 * `body` or the element itself. Returns the cleanup function.
 */
export function guardInteractions(
  step: ResolvedStep,
  options: Pick<StepBehaviorOptions, 'blockTargetInteraction' | 'onInteraction'>,
): () => void {
  const { blockTargetInteraction: block, onInteraction } = options;
  if (!block && !onInteraction) return () => {};

  const handler = (event: Event) => {
    const isKey = event.type.startsWith('key');
    if (isKey) {
      const key = (event as KeyboardEvent).key;
      if (key !== 'Enter' && key !== ' ') return;
    }
    const path = event.composedPath();
    if (isTourUI(path)) return;

    let blocked = false;
    if (block && step.element && path.includes(step.element)) {
      // 'clicks' leaves keyboard activation alone: its click has detail 0.
      blocked =
        block === true ||
        (!isKey && !(event.type === 'click' && (event as MouseEvent).detail === 0));
    }
    if (!blocked && onInteraction?.(event, step) === false) blocked = true;
    if (blocked) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  };

  const types = [...POINTER_EVENTS, ...KEY_EVENTS];
  // `passive: false` so preventDefault works on touch events.
  for (const type of types)
    window.addEventListener(type, handler, { capture: true, passive: false });
  return () => {
    for (const type of types) window.removeEventListener(type, handler, { capture: true });
  };
}
