import {
  resolveTarget,
  type Placement,
  type PositionConfig,
  type TargetConfig,
} from '@walkloom/core';
import { TooltipRenderer, type TooltipOptions } from '../components/tooltip';
import type { ContentOptions } from '../dom';
import { injectPackStyles } from '../packs/inject';
import { resolvePackAsync } from '../packs/load';
import type { PackInput } from '../packs/resolve';
import { injectBaseStyles } from '../styles/base';
import { injectThemeStyles, type WalkLoomTheme } from '../styles/variables';

export type FormGuideTrigger = 'input' | 'focus' | 'both';

export interface FormGuideField {
  /** Target selector, `data-tour` value, or HTMLElement for the form field. */
  target: string | TargetConfig | HTMLElement;
  /** Short field heading displayed in the floating guide. */
  title: string;
  /** Guidance text or dynamic formatter receiving the field's current value. */
  content: string | ((value: string, element: HTMLElement) => string);
  /**
   * Optional live validator run as the user types. Return `true` when valid,
   * `false` for pending/invalid, or a custom message string for inline feedback.
   */
  validate?: (value: string, element: HTMLElement) => boolean | string;
  /** Status message displayed when `validate` returns `true` (default `'Looks good'`). */
  validMessage?: string;
  /** Status message displayed when `validate` returns `false`. */
  invalidMessage?: string;
  /** Per-field placement override. */
  placement?: Placement;
  /** Per-field trigger override (`'input'`, `'focus'`, or `'both'`). */
  trigger?: FormGuideTrigger;
}

export interface FormGuideOptions extends ContentOptions {
  /** Delegation root (defaults to `document`). Pass a `<form>` element to scope listeners. */
  container?: HTMLElement | Document;
  /** Mount host for the floating guide tooltip (defaults to `document.body`). */
  tooltipContainer?: HTMLElement;
  /** When the guide opens: `'input'` (default, when user starts typing), `'focus'`, or `'both'`. */
  trigger?: FormGuideTrigger;
  /** Default tooltip placement relative to the active field (default `'right'`). */
  placement?: Placement;
  /** Positioning overrides forwarded to Floating UI. */
  position?: PositionConfig;
  /** Hide the guide when focus moves outside configured fields (default `true`). */
  hideOnBlur?: boolean;
  /** Optional experience pack for visual styling without mounting an overlay. */
  pack?: PackInput;
  /** Optional custom theme tokens. */
  theme?: WalkLoomTheme;
  closeLabel?: string;
  nonce?: string;
  /** Called when a field's guide opens or updates live. */
  onFieldGuide?: (
    field: FormGuideField,
    state: { element: HTMLElement; value: string; valid: boolean | null; status?: string },
  ) => void;
  /** Called when a validated field transitions to valid (`true`). */
  onFieldValid?: (field: FormGuideField, value: string, element: HTMLElement) => void;
}

export interface FormGuideHandle {
  /** Programmatically open the guide on a matching field index or target element. */
  show(indexOrTarget: number | string | HTMLElement): boolean;
  /** Hide the currently open guide popover without detaching form listeners. */
  hide(): void;
  /** Cleanly remove all delegated listeners, style tags, and popover DOM. */
  destroy(): void;
}

function readFieldValue(el: HTMLElement): string {
  if (
    el instanceof HTMLInputElement ||
    el instanceof HTMLTextAreaElement ||
    el instanceof HTMLSelectElement
  ) {
    return el.value;
  }
  return el.textContent ?? '';
}

function resolveFieldElement(
  target: FormGuideField['target'],
  root: ParentNode,
): HTMLElement | null {
  if (typeof target === 'string') {
    const query = /^[#.\[]/.test(target) ? target : `[data-tour="${target}"]`;
    try {
      const hit = root.querySelector<HTMLElement>(query);
      if (hit) return hit;
    } catch {
      // fall through to core resolver for escaped data-tour attributes
    }
    return resolveTarget({ tour: target, selector: target })?.element ?? null;
  }
  if (typeof target === 'object' && target !== null && 'nodeType' in target) {
    return target.isConnected ? target : null;
  }
  return resolveTarget(target)?.element ?? null;
}

/**
 * Non-blocking contextual guide for forms. Anchors a floating helper tooltip to
 * whichever field the user starts typing in (or focuses), updates validation status
 * in place without stealing focus, and leaves every other control interactive.
 */
export function createFormGuide(
  fields: readonly FormGuideField[],
  options: FormGuideOptions = {},
): FormGuideHandle {
  if (typeof document === 'undefined') {
    return { show: () => false, hide: () => {}, destroy: () => {} };
  }

  const listenerRoot = options.container ?? document;
  const mountHost = options.tooltipContainer ?? document.body;
  const defaultTrigger = options.trigger ?? 'input';
  const defaultPlacement = options.placement ?? 'right';
  const hideOnBlur = options.hideOnBlur ?? true;

  injectBaseStyles(document.head, options.nonce);
  if (options.pack) {
    void resolvePackAsync(options.pack)
      .then((pack) => {
        if (!destroyed) injectPackStyles(pack, document.head, options.nonce);
      })
      .catch(() => {});
  }
  if (options.theme) {
    injectThemeStyles(options.theme, document.head, options.nonce);
  }

  const tooltip = new TooltipRenderer(mountHost);
  let activeField: FormGuideField | null = null;
  let activeElement: HTMLElement | null = null;
  let dismissedForElement: HTMLElement | null = null;
  const wasValid = new WeakMap<FormGuideField, boolean>();
  let destroyed = false;

  const findMatch = (
    eventTarget: EventTarget | null,
  ): { field: FormGuideField; element: HTMLElement } | null => {
    if (!(eventTarget instanceof HTMLElement)) return null;
    for (const field of fields) {
      const resolved = resolveFieldElement(field.target, listenerRoot);
      if (!resolved) continue;
      if (resolved === eventTarget || resolved.contains(eventTarget)) {
        return { field, element: resolved };
      }
    }
    return null;
  };

  const renderFor = (field: FormGuideField, element: HTMLElement) => {
    const value = readFieldValue(element);
    const body =
      typeof field.content === 'function' ? field.content(value, element) : field.content;

    let valid: boolean | null = null;
    let status: string | undefined;
    if (field.validate) {
      const result = field.validate(value, element);
      if (result === true) {
        valid = true;
        status = field.validMessage ?? 'Looks good';
        if (!wasValid.get(field)) {
          wasValid.set(field, true);
          options.onFieldValid?.(field, value, element);
        }
      } else {
        valid = false;
        wasValid.set(field, false);
        status = typeof result === 'string' ? result : field.invalidMessage;
      }
    }

    const tooltipOpts: TooltipOptions = {
      title: field.title,
      content: body,
      placement: field.placement ?? defaultPlacement,
      position: options.position,
      stepIndex: 0,
      totalSteps: 1,
      canGoBack: false,
      canSkip: false,
      showProgress: false,
      nextLabel: '',
      prevLabel: '',
      skipLabel: '',
      finishLabel: '',
      closeLabel: options.closeLabel ?? 'Close',
      isFirst: true,
      isLast: true,
      compact: true,
      autoFocus: false,
      focusTarget: 'none',
      targetElement: element,
      instruction: status,
      popoverClass:
        valid === true ? 'walkloom-form-guide walkloom-form-guide--valid' : 'walkloom-form-guide',
      showButtons: ['close'],
      allowHTML: options.allowHTML,
      sanitize: options.sanitize,
      nonce: options.nonce,
      onNext: () => {},
      onPrev: () => {},
      onSkip: hide,
      onClose: () => {
        dismissedForElement = element;
        hide();
      },
    };

    if (activeField === field && activeElement === element && tooltip.getElement()) {
      tooltip.update(tooltipOpts);
    } else {
      if (tooltip.getElement()) tooltip.hide(true);
      activeField = field;
      activeElement = element;
      tooltip.show(element, tooltipOpts);
    }

    options.onFieldGuide?.(field, { element, value, valid, status });
  };

  const hide = () => {
    activeField = null;
    activeElement = null;
    tooltip.hide(true);
  };

  const shouldHandle = (field: FormGuideField, eventType: 'input' | 'focus'): boolean => {
    const mode = field.trigger ?? defaultTrigger;
    return mode === 'both' || mode === eventType;
  };

  const onInput = (e: Event) => {
    if (destroyed) return;
    const match = findMatch(e.target);
    if (!match) return;
    if (!shouldHandle(match.field, 'input')) {
      // Even when trigger is `'focus'`, live input updates existing open guides.
      if (activeField === match.field && activeElement === match.element) {
        renderFor(match.field, match.element);
      }
      return;
    }
    if (dismissedForElement === match.element) return;
    renderFor(match.field, match.element);
  };

  const onFocusIn = (e: Event) => {
    if (destroyed) return;
    const match = findMatch(e.target);
    if (!match) {
      dismissedForElement = null;
      return;
    }
    if (dismissedForElement === match.element) return;
    dismissedForElement = null;
    if (!shouldHandle(match.field, 'focus')) return;
    renderFor(match.field, match.element);
  };

  const onFocusOut = (e: Event) => {
    if (destroyed) return;
    const nextTarget = 'relatedTarget' in e ? (e as FocusEvent).relatedTarget : null;
    if (nextTarget instanceof Node) {
      const tipEl = tooltip.getElement();
      if (tipEl && tipEl.contains(nextTarget)) return;
      const nextMatch = findMatch(nextTarget);
      if (nextMatch) {
        if (nextMatch.element !== dismissedForElement) dismissedForElement = null;
        return;
      }
    }
    dismissedForElement = null;
    if (hideOnBlur && activeElement) hide();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (destroyed || e.key !== 'Escape' || !activeElement) return;
    hide();
  };

  listenerRoot.addEventListener('input', onInput);
  listenerRoot.addEventListener('change', onInput);
  listenerRoot.addEventListener('focusin', onFocusIn);
  listenerRoot.addEventListener('focusout', onFocusOut);
  document.addEventListener('keydown', onKeyDown);

  return {
    show(indexOrTarget) {
      if (destroyed) return false;
      if (typeof indexOrTarget === 'number') {
        const field = fields[indexOrTarget];
        if (!field) return false;
        const el = resolveFieldElement(field.target, listenerRoot);
        if (!el) return false;
        renderFor(field, el);
        return true;
      }
      const match =
        typeof indexOrTarget === 'string'
          ? fields.find((f) => f.target === indexOrTarget)
          : fields.find((f) => resolveFieldElement(f.target, listenerRoot) === indexOrTarget);
      if (!match) return false;
      const el = resolveFieldElement(match.target, listenerRoot);
      if (!el) return false;
      renderFor(match, el);
      return true;
    },
    hide,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      listenerRoot.removeEventListener('input', onInput);
      listenerRoot.removeEventListener('change', onInput);
      listenerRoot.removeEventListener('focusin', onFocusIn);
      listenerRoot.removeEventListener('focusout', onFocusOut);
      document.removeEventListener('keydown', onKeyDown);
      hide();
      tooltip.destroy();
    },
  };
}
