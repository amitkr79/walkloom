import type { MediaConfig, StepFocusTarget } from '@walkloom/core';
import {
  addClass,
  removeClass,
  el,
  button,
  focusStepSurface,
  setContent,
  trapTab,
  removeAfterTransition,
  staggerTargets,
  type ContentOptions,
} from '../dom';
import { startEnterMotion, startExitMotion, type ResolvedMotion } from '../motion/runtime';
import { renderMedia } from './media';
import { ProgressIndicator, type ProgressStyle, type StepOfFormatter } from './progress';

/** Where a `positioned` modal docks inside the viewport. */
export type ModalAnchor =
  | 'center'
  | 'top'
  | 'bottom'
  | 'left'
  | 'right'
  | 'top-start'
  | 'top-end'
  | 'bottom-start'
  | 'bottom-end';

const ANCHORS = new Set<ModalAnchor>([
  'center',
  'top',
  'bottom',
  'left',
  'right',
  'top-start',
  'top-end',
  'bottom-start',
  'bottom-end',
]);

/** Narrows arbitrary step data to a known anchor. */
export function resolveModalAnchor(value: unknown): ModalAnchor | undefined {
  return typeof value === 'string' && ANCHORS.has(value as ModalAnchor)
    ? (value as ModalAnchor)
    : undefined;
}

export type ModalFieldType = 'text' | 'email' | 'number' | 'textarea' | 'select' | 'checkbox';

/** One input collected during the tour. */
export interface ModalField {
  name: string;
  label: string;
  type?: ModalFieldType;
  placeholder?: string;
  required?: boolean;
  /** Initial value; for `checkbox` any truthy value checks it. */
  value?: string | boolean;
  /** `select` options. */
  options?: Array<{ value: string; label: string }>;
  /** Message shown when the value is rejected. Return `null` when valid. */
  validate?: (value: string | boolean) => string | null;
}

export type ModalFormValues = Record<string, string | boolean>;

/** One pane of a multi-pane ("sub-step") modal. */
export interface ModalSubStep {
  title?: string;
  content?: string;
  media?: MediaConfig;
  fields?: ModalField[];
  /** Overrides the primary button label for this pane. */
  nextLabel?: string;
}

export interface ModalOptions extends ContentOptions {
  title?: string;
  content?: string;
  media?: MediaConfig;
  showCloseButton?: boolean;
  closeOnBackdrop?: boolean;
  closeOnEscape?: boolean;
  onClose?: () => void;
  onAction?: () => void;
  actionLabel?: string;
  secondaryActionLabel?: string;
  onSecondaryAction?: () => void;
  /** Custom body node (e.g. a form). Takes precedence over `content`. */
  customContent?: HTMLElement;
  closeLabel?: string;
  isRtl?: boolean;
  focusTarget?: StepFocusTarget;
  motion?: ResolvedMotion;
  nonce?: string;

  /**
   * `'centered'` (default) floats the panel in the middle of a dimmed
   * backdrop; `'positioned'` docks it to `anchor` with a transparent,
   * click-through backdrop so the page stays usable.
   */
  variant?: 'centered' | 'positioned';
  anchor?: ModalAnchor;
  /** Extra class on the panel (used by pack `frame.modalClass` or step `popoverClass`). */
  panelClass?: string;
  /** Restrict which navigation/close buttons appear (`['next', 'prev', 'close']`). */
  showButtons?: Array<'next' | 'prev' | 'close' | 'skip'>;
  /** Disables navigation while an async `onBeforeStepChange` transition is pending. */
  loading?: boolean;

  /**
   * Panes shown one after another inside a single modal. The primary button
   * walks forward through them and only calls `onAction` on the last one;
   * `onSecondaryAction` is reached only from the first pane.
   */
  subSteps?: ModalSubStep[];
  /** Progress indicator shown while walking sub-steps (default `'dots'`). */
  subStepProgress?: ProgressStyle;
  /** Formats the sub-step progress label (`'{{current}} of {{total}}'` or function). */
  subStepLabel?: StepOfFormatter;

  /** Inputs collected on the modal itself (ignored when `subSteps` is set). */
  fields?: ModalField[];
  /**
   * Called with the collected values when a pane with fields is left forwards.
   * Returning `false` keeps the modal open (e.g. a server rejected the input).
   */
  onSubmit?: (values: ModalFormValues) => boolean | void;
}

/**
 * Dialog with backdrop, focus trap, Escape handling and focus restore.
 * Supports a centered or viewport-docked panel, sequential sub-step panes and
 * form fields whose validation blocks forward navigation.
 */
export class ModalRenderer {
  private container: HTMLElement;
  private root: HTMLElement | null = null;
  private options: ModalOptions = {};
  private previousFocus: HTMLElement | null = null;
  private keydownAttached = false;
  private enterFrame: number | null = null;
  /** Index into `options.subSteps`; 0 when the modal has none. */
  private subStep = 0;
  /** Values collected so far, merged across panes. */
  private formValues: ModalFormValues = {};
  private titleId = '';
  /** Live inputs of the pane on screen, in declaration order. */
  private fieldInputs: Array<{
    field: ModalField;
    row: HTMLElement;
    input: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
  }> = [];

  constructor(container: HTMLElement) {
    this.container = container;
  }

  setContainer(container: HTMLElement): void {
    this.container = container;
  }

  show(options: ModalOptions): HTMLElement {
    this.options = options;
    this.subStep = 0;
    this.formValues = {};
    this.titleId = `walkloom-modal-title-${Math.random().toString(36).slice(2, 8)}`;

    if (this.root) {
      const content = this.render(this.root, options);
      this.runEnterMotion(content, options);
      this.focusPrimary();
      return content;
    }

    this.previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const root = el('div', 'walkloom-modal');
    root.addEventListener('click', (e) => {
      if (e.target === root && this.options.closeOnBackdrop !== false) this.close();
    });
    const content = this.render(root, options);
    this.root = root;
    this.container.appendChild(root);

    this.enterFrame = requestAnimationFrame(() => {
      this.enterFrame = null;
      if (this.root !== root) return;
      addClass(root, 'walkloom-modal--visible');
      this.runEnterMotion(content, options);
    });
    if (!this.keydownAttached) {
      document.addEventListener('keydown', this.onKeydown);
      this.keydownAttached = true;
    }
    this.focusPrimary();
    return content;
  }

  update(options: ModalOptions): void {
    this.options = options;
    if (this.root) this.render(this.root, options);
  }

  hide(): void {
    if (this.enterFrame !== null) {
      cancelAnimationFrame(this.enterFrame);
      this.enterFrame = null;
    }
    this.detachKeyboard();
    const root = this.root;
    if (!root) return;
    const motion = this.options.motion;
    const nonce = this.options.nonce;
    this.root = null;
    this.subStep = 0;
    root.inert = true;
    root.setAttribute('aria-hidden', 'true');
    removeClass(root, 'walkloom-modal--visible');

    const content = root.querySelector<HTMLElement>('.walkloom-modal__content');
    if (!content || !startExitMotion(content, motion, () => root.remove(), nonce)) {
      removeAfterTransition(root);
    }

    const restore = this.previousFocus;
    this.previousFocus = null;
    if (restore?.isConnected) restore.focus({ preventScroll: true });
  }

  destroy(): void {
    if (this.enterFrame !== null) {
      cancelAnimationFrame(this.enterFrame);
      this.enterFrame = null;
    }
    this.detachKeyboard();
    this.root?.remove();
    this.root = null;
    this.previousFocus = null;
  }

  getElement(): HTMLElement | null {
    return this.root;
  }

  /** Values collected from the modal's fields so far. */
  getFormValues(): Readonly<ModalFormValues> {
    return { ...this.formValues };
  }

  // ─── Rendering ─────────────────────────────────────────

  private runEnterMotion(content: HTMLElement, o: ModalOptions): void {
    if (!o.motion) return;
    startEnterMotion(content, o.motion, {
      staggerTargets: staggerTargets(content, 'walkloom-modal__close'),
      nonce: o.nonce,
    });
  }

  /** The pane currently on screen: a sub-step, or the modal itself. */
  private pane(o: ModalOptions): ModalSubStep {
    const panes = o.subSteps;
    if (panes?.length) return panes[Math.min(this.subStep, panes.length - 1)]!;
    return { title: o.title, content: o.content, media: o.media, fields: o.fields };
  }

  private render(root: HTMLElement, o: ModalOptions): HTMLElement {
    const pane = this.pane(o);
    const panes = o.subSteps?.length ?? 0;
    // Dropped on every render: a pane without fields must not keep the
    // previous pane's inputs alive in `fieldInputs`.
    this.fieldInputs = [];

    const positioned = o.variant === 'positioned';
    root.dataset.variant = positioned ? 'positioned' : 'centered';
    root.dataset.anchor = o.anchor ?? 'center';
    if (o.isRtl) root.setAttribute('dir', 'rtl');
    else root.removeAttribute('dir');

    // Dialog semantics belong on the panel, not the full-viewport backdrop:
    // `aria-modal` on the backdrop would scope the whole screen as the dialog.
    // A positioned modal leaves the page interactive, so it is a non-modal
    // dialog and must not claim `aria-modal`.
    const content = el('div', 'walkloom-modal__content', {
      role: 'dialog',
      'aria-modal': positioned ? 'false' : 'true',
    });
    if (o.panelClass) addClass(content, ...o.panelClass.split(/\s+/).filter(Boolean));
    if (pane.title) content.setAttribute('aria-labelledby', this.titleId);
    else content.setAttribute('aria-label', o.title ?? 'Tour step');

    const allow = (btn: 'next' | 'prev' | 'close' | 'skip') =>
      !o.showButtons || o.showButtons.includes(btn);

    if (o.showCloseButton !== false && allow('close')) {
      const close = el('button', 'walkloom-modal__close', {
        type: 'button',
        'aria-label': o.closeLabel ?? 'Close',
      });
      close.textContent = '×';
      close.addEventListener('click', () => this.close());
      content.appendChild(close);
    }

    if (pane.media) content.appendChild(renderMedia(pane.media, 'walkloom-modal__media'));

    if (pane.title) {
      const header = el('div', 'walkloom-modal__header');
      const title = el('h2', 'walkloom-modal__title', { id: this.titleId });
      title.textContent = pane.title;
      header.appendChild(title);
      content.appendChild(header);
    }

    const body = el('div', 'walkloom-modal__body');
    // `customContent` is only meaningful for a single-pane modal.
    setContent(body, (panes ? undefined : o.customContent) ?? pane.content, o);
    content.appendChild(body);

    const form = pane.fields?.length ? this.buildForm(pane.fields) : null;
    if (form) content.appendChild(form);

    if (panes > 1) {
      const progress = new ProgressIndicator({
        style: o.subStepProgress ?? 'dots',
        className: 'walkloom-modal__progress',
        dotClassName: 'walkloom-modal__dot',
        ariaLabel: 'Modal progress',
        label: o.subStepLabel,
      });
      progress.update(this.subStep, panes);
      content.appendChild(progress.element);
    }

    // A modal with no actions at all must not keep the footer's top margin.
    const footer = this.buildFooter(o, pane, panes);
    if (footer.childElementCount > 0) content.appendChild(footer);

    root.replaceChildren(content);
    return content;
  }

  private buildFooter(o: ModalOptions, pane: ModalSubStep, panes: number): HTMLElement {
    const allow = (btn: 'next' | 'prev' | 'close' | 'skip') =>
      !o.showButtons || o.showButtons.includes(btn);
    const footer = el('div', 'walkloom-modal__footer');
    const onFirstPane = this.subStep === 0;
    const onLastPane = panes === 0 || this.subStep >= panes - 1;

    // Back goes to the previous pane first, and only leaves the modal from the
    // first pane — otherwise the user would jump over panes they have not seen.
    if (!onFirstPane && allow('prev')) {
      const btn = button(
        'walkloom-modal__btn walkloom-modal__btn--secondary',
        o.secondaryActionLabel ?? 'Back',
        () => this.goToPane(this.subStep - 1),
      );
      if (o.loading) btn.disabled = true;
      footer.appendChild(btn);
    } else if (o.onSecondaryAction && allow('prev')) {
      const btn = button(
        'walkloom-modal__btn walkloom-modal__btn--secondary',
        o.secondaryActionLabel ?? 'Cancel',
        () => this.options.onSecondaryAction?.(),
      );
      if (o.loading) btn.disabled = true;
      footer.appendChild(btn);
    }

    if ((o.onAction || !onLastPane) && allow('next')) {
      const label = onLastPane
        ? (o.actionLabel ?? 'Continue')
        : (pane.nextLabel ?? o.actionLabel ?? 'Continue');
      const next = button(
        o.loading
          ? 'walkloom-modal__btn walkloom-modal__btn--primary walkloom-btn--loading'
          : 'walkloom-modal__btn walkloom-modal__btn--primary',
        label,
        () => this.advance(onLastPane),
      );
      if (o.loading) {
        next.setAttribute('aria-disabled', 'true');
        next.setAttribute('aria-busy', 'true');
        next.disabled = true;
      }
      footer.appendChild(next);
    }
    return footer;
  }

  /** Validates the open pane, then either moves to the next pane or hands off. */
  private advance(onLastPane: boolean): void {
    if (!this.collectAndValidate()) return;
    if (onLastPane) {
      this.options.onAction?.();
      return;
    }
    this.goToPane(this.subStep + 1);
  }

  private goToPane(index: number): void {
    const panes = this.options.subSteps?.length ?? 0;
    if (!this.root || panes === 0) return;
    this.subStep = Math.max(0, Math.min(index, panes - 1));
    const content = this.render(this.root, this.options);
    this.runEnterMotion(content, this.options);
    this.focusPrimary();
  }

  // ─── Forms ─────────────────────────────────────────────

  private buildForm(fields: ModalField[]): HTMLElement {
    // A real <form> would submit and reload the host page, so this is a plain
    // group: Enter is handled by the modal's keydown handler instead.
    const group = el('div', 'walkloom-modal__form', { role: 'group' });
    this.fieldInputs = [];
    for (const field of fields) {
      group.appendChild(this.buildField(field));
    }
    return group;
  }

  private buildField(field: ModalField): HTMLElement {
    const id = `walkloom-field-${field.name}`;
    const errorId = `${id}-error`;
    const row = el('div', 'walkloom-modal__field');
    row.dataset.field = field.name;

    const type = field.type ?? 'text';
    const stored = this.formValues[field.name];
    const initial =
      stored !== undefined ? stored : (field.value ?? (type === 'checkbox' ? false : ''));

    const label = el('label', 'walkloom-modal__label', { for: id });
    label.textContent = field.label;

    let input: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
    if (type === 'textarea') {
      input = el('textarea', 'walkloom-modal__input', { id, rows: '3' });
      input.value = String(initial);
    } else if (type === 'select') {
      const select = el('select', 'walkloom-modal__input', { id });
      for (const opt of field.options ?? []) {
        const option = el('option');
        option.value = opt.value;
        option.textContent = opt.label;
        select.appendChild(option);
      }
      select.value = String(initial);
      input = select;
    } else {
      const field_ = el('input', 'walkloom-modal__input', { id, type });
      if (type === 'checkbox') {
        addClass(field_, 'walkloom-modal__checkbox');
        field_.checked = Boolean(initial);
      } else {
        field_.value = String(initial);
        if (field.placeholder) field_.placeholder = field.placeholder;
      }
      input = field_;
    }
    if (field.required) input.setAttribute('aria-required', 'true');

    const error = el('div', 'walkloom-modal__error', { id: errorId, role: 'alert' });
    // Clearing the error as soon as the user edits avoids a stale alert.
    const clear = () => this.clearFieldError(row, input, error);
    input.addEventListener('input', clear);
    input.addEventListener('change', clear);

    if (type === 'checkbox') row.append(input, label, error);
    else row.append(label, input, error);
    this.fieldInputs.push({ field, row, input });
    return row;
  }

  private clearFieldError(row: HTMLElement, input: HTMLElement, error: HTMLElement): void {
    removeClass(row, 'walkloom-modal__field--invalid');
    error.textContent = '';
    input.removeAttribute('aria-invalid');
    input.removeAttribute('aria-describedby');
  }

  /**
   * Reads the open pane's inputs into `formValues`, showing validation errors
   * and focusing the first invalid field. Returns false when the pane must stay.
   */
  private collectAndValidate(): boolean {
    if (!this.root || this.fieldInputs.length === 0) return true;

    const values: ModalFormValues = {};
    let firstInvalid: HTMLElement | null = null;

    for (const { field, row, input } of this.fieldInputs) {
      const value =
        input instanceof HTMLInputElement && input.type === 'checkbox'
          ? input.checked
          : input.value;
      values[field.name] = value;

      const empty = typeof value === 'boolean' ? !value : value.trim() === '';
      const message =
        field.required && empty ? `${field.label} is required.` : (field.validate?.(value) ?? null);
      const error = row.querySelector<HTMLElement>('.walkloom-modal__error');

      if (message) {
        if (error) {
          error.textContent = message;
          input.setAttribute('aria-describedby', error.id);
        }
        input.setAttribute('aria-invalid', 'true');
        addClass(row, 'walkloom-modal__field--invalid');
        firstInvalid ??= input;
      } else if (error) {
        this.clearFieldError(row, input, error);
      }
    }

    if (firstInvalid) {
      firstInvalid.focus({ preventScroll: true });
      return false;
    }

    this.formValues = { ...this.formValues, ...values };
    return this.options.onSubmit?.(this.getFormValues()) !== false;
  }

  // ─── Focus & keyboard ──────────────────────────────────

  private focusPrimary(): void {
    if (this.options.focusTarget === 'none') return;
    requestAnimationFrame(() => {
      const content = this.root?.querySelector<HTMLElement>('.walkloom-modal__content');
      if (!content) return;
      // A form pane should land on its first input, not the Continue button.
      const inputTarget = content.querySelector<HTMLElement>(
        '.walkloom-modal__input, .walkloom-modal__checkbox',
      );
      if (inputTarget) {
        inputTarget.focus({ preventScroll: true });
        return;
      }
      focusStepSurface(this.options.focusTarget ?? 'popover', content);
    });
  }

  private onKeydown = (e: KeyboardEvent): void => {
    if (!this.root) return;
    if (e.key === 'Escape' && this.options.closeOnEscape !== false) {
      e.preventDefault();
      this.close();
      return;
    }
    const content = this.root.querySelector<HTMLElement>('.walkloom-modal__content');
    if (!content) return;

    // Enter inside a single-line field submits the pane, as a <form> would.
    if (
      e.key === 'Enter' &&
      e.target instanceof HTMLInputElement &&
      e.target.type !== 'checkbox' &&
      content.contains(e.target)
    ) {
      e.preventDefault();
      content.querySelector<HTMLElement>('.walkloom-modal__btn--primary')?.click();
      return;
    }
    // A positioned modal leaves the page usable, so it must not trap Tab.
    if (this.options.variant !== 'positioned') trapTab(e, content);
  };

  private detachKeyboard(): void {
    if (!this.keydownAttached) return;
    document.removeEventListener('keydown', this.onKeydown);
    this.keydownAttached = false;
  }

  private close(): void {
    this.options.onClose?.();
    this.hide();
  }
}
