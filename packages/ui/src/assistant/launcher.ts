import { announce } from '@walkloom/core';
import { injectAssistantStyles } from './styles';
import type { AskLauncherOptions, AssistantStateLike, NavigatorLike } from './types';

function isEditable(el: EventTarget | null): boolean {
  return (
    el instanceof HTMLElement &&
    (el.tagName === 'INPUT' ||
      el.tagName === 'TEXTAREA' ||
      el.tagName === 'SELECT' ||
      el.isContentEditable)
  );
}

/**
 * Floating `"?"` / "Guide me" Ask Launcher UI (`@walkloom/ui/assistant`):
 * Inherits active `WalkLoomPack` CSS vars, supports `?` / `Cmd+K` hotkeys,
 * renders Step 0 verified prerequisites + citations, safe unverified fallbacks,
 * and persistent multi-page goal status bar.
 */
export class AskLauncher {
  private readonly navigator: NavigatorLike;
  private readonly options: AskLauncherOptions;
  private readonly disposers: Array<() => void> = [];

  private root: HTMLElement | null = null;
  private modalBackdrop: HTMLElement | null = null;
  private bodyHost: HTMLElement | null = null;
  private inputEl: HTMLInputElement | null = null;
  private submitBtn: HTMLButtonElement | null = null;
  private draftEl: HTMLElement | null = null;
  private dialogOpen = false;
  private restoreFocus: HTMLElement | null = null;
  private restoreTriggerFocus = false;
  private destroyed = false;

  constructor(navigator: NavigatorLike, options: AskLauncherOptions = {}) {
    this.navigator = navigator;
    this.options = options;

    if (typeof document !== 'undefined') {
      injectAssistantStyles(options.nonce);
      this.bindEvents();
      this.render();
    }
  }

  isOpen(): boolean {
    return this.dialogOpen;
  }

  open(): void {
    if (this.destroyed || this.dialogOpen || typeof document === 'undefined') return;
    const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.restoreTriggerFocus = active?.dataset.assistantAction === 'open';
    this.restoreFocus = this.restoreTriggerFocus ? null : active;
    this.dialogOpen = true;
    this.render();
    const input = this.modalBackdrop?.querySelector<HTMLInputElement>('.walkloom-ask__input');
    input?.focus();
  }

  close(): void {
    if (!this.dialogOpen) return;
    this.dialogOpen = false;
    this.clearModal();
    const focusEl = this.restoreFocus;
    const focusTrigger = this.restoreTriggerFocus;
    this.restoreFocus = null;
    this.restoreTriggerFocus = false;
    this.render();
    if (focusEl?.isConnected) {
      focusEl.focus({ preventScroll: true });
    } else if (focusTrigger) {
      this.root
        ?.querySelector<HTMLElement>('[data-assistant-action="open"]')
        ?.focus({ preventScroll: true });
    }
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    for (const off of this.disposers.splice(0)) off();
    this.clearModal();
    this.root?.remove();
    this.root = null;
  }

  private clearModal(): void {
    this.modalBackdrop?.remove();
    this.modalBackdrop = null;
    this.bodyHost = null;
    this.inputEl = null;
    this.submitBtn = null;
  }

  private bindEvents(): void {
    this.disposers.push(
      this.navigator.subscribe((state) => {
        if (state.status === 'navigating' && this.dialogOpen) {
          this.dialogOpen = false;
          this.clearModal();
        }
        if (state.status === 'completed' && state.match) {
          announce(`Completed guided walkthrough: ${state.match.title}`, 'polite');
        }
        // Streamed tokens arrive many times a second: touch one text node,
        // not the whole dialog (which would also reset focus and chips).
        if (state.status === 'asking' && state.draft && this.draftEl?.isConnected) {
          this.draftEl.textContent = state.draft;
          return;
        }
        this.render();
      }),
    );

    if (this.options.hotkey !== false) {
      const onKey = (e: KeyboardEvent) => {
        if (this.destroyed) return;
        if (e.key === 'Escape' && this.dialogOpen) {
          e.preventDefault();
          this.close();
          return;
        }
        if (e.key === 'Tab' && this.dialogOpen && this.modalBackdrop) {
          const focusables = Array.from(
            this.modalBackdrop.querySelectorAll<HTMLElement>(
              'button:not([disabled]),input:not([disabled]),[href],[tabindex]:not([tabindex="-1"])',
            ),
          );
          if (focusables.length > 0) {
            const first = focusables[0]!;
            const last = focusables[focusables.length - 1]!;
            if (e.shiftKey && document.activeElement === first) {
              e.preventDefault();
              last.focus();
            } else if (!e.shiftKey && document.activeElement === last) {
              e.preventDefault();
              first.focus();
            }
          }
          return;
        }
        const isCmdK = (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k';
        const isQuestion = e.key === '?' && !isEditable(e.target);
        if (isCmdK || isQuestion) {
          e.preventDefault();
          if (this.dialogOpen) this.close();
          else this.open();
        }
      };
      document.addEventListener('keydown', onKey);
      this.disposers.push(() => document.removeEventListener('keydown', onKey));
    }
  }

  private async submitQuery(raw: string): Promise<void> {
    const q = raw.trim();
    if (!q) return;
    await this.navigator.ask(q);
  }

  private render(): void {
    if (this.destroyed || typeof document === 'undefined') return;
    const host = this.options.container ?? document.body;
    const pos = this.options.position ?? 'bottom-right';
    const state = this.navigator.getState();

    if (!this.root) {
      this.root = document.createElement('div');
      this.root.className = `walkloom-ask walkloom-ask--${pos}`;
      if (this.options.isRtl) this.root.dir = 'rtl';
      host.appendChild(this.root);
    }
    this.root.innerHTML = '';

    if (state.status === 'navigating' && state.match) {
      const goalPill = document.createElement('div');
      goalPill.className = 'walkloom-ask__goal';
      goalPill.dataset.assistantGoal = 'pill';

      const text = document.createElement('span');
      text.textContent = `${state.match.title} · Step ${state.currentStepIndex + 1}/${Math.max(1, state.totalSteps)}`;

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'walkloom-ask__goal-cancel';
      cancelBtn.dataset.assistantAction = 'cancel-goal';
      cancelBtn.textContent = '×';
      cancelBtn.setAttribute('aria-label', 'Stop guided walkthrough');
      cancelBtn.addEventListener('click', () => void this.navigator.cancel());

      goalPill.append(text, cancelBtn);
      this.root.appendChild(goalPill);
    } else {
      const trigger = document.createElement('button');
      trigger.type = 'button';
      trigger.className = 'walkloom-ask__trigger';
      trigger.dataset.assistantAction = 'open';
      trigger.textContent = `? ${this.options.buttonLabel ?? 'Guide me'}`;
      trigger.setAttribute('aria-haspopup', 'dialog');
      trigger.setAttribute('aria-expanded', String(this.dialogOpen));
      trigger.addEventListener('click', () => this.open());
      this.root.appendChild(trigger);
    }

    if (this.dialogOpen) {
      this.renderDialog(host, state);
    }
  }

  private renderDialog(host: HTMLElement, state: AssistantStateLike): void {
    if (!this.modalBackdrop || !this.bodyHost) {
      const backdrop = document.createElement('div');
      backdrop.className = 'walkloom-ask__backdrop';
      if (this.options.mobileSheet !== false) backdrop.dataset.sheet = 'true';
      if (this.options.isRtl) backdrop.dir = 'rtl';
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) this.close();
      });

      const panel = document.createElement('div');
      panel.className = 'walkloom-ask__panel';
      panel.setAttribute('role', 'dialog');
      panel.setAttribute('aria-modal', 'true');
      panel.setAttribute('aria-label', this.options.heading ?? 'Ask Anywhere');

      const head = document.createElement('div');
      head.className = 'walkloom-ask__head';
      const h2 = document.createElement('h2');
      h2.className = 'walkloom-ask__title';
      h2.textContent = this.options.heading ?? 'Ask Anywhere';
      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'walkloom-ask__close';
      closeBtn.dataset.assistantAction = 'close';
      closeBtn.textContent = '×';
      closeBtn.setAttribute('aria-label', 'Close assistant');
      closeBtn.addEventListener('click', () => this.close());
      head.append(h2, closeBtn);

      const form = document.createElement('form');
      form.className = 'walkloom-ask__form';
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'walkloom-ask__input';
      input.placeholder = this.options.placeholder ?? 'What do you need help doing today?';
      input.setAttribute('aria-label', 'Ask what you want to do');
      const submit = document.createElement('button');
      submit.type = 'submit';
      submit.className = 'walkloom-ask__btn walkloom-ask__btn--primary';
      submit.dataset.assistantAction = 'submit';
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        void this.submitQuery(input.value);
      });
      form.append(input, submit);

      const body = document.createElement('div');
      body.className = 'walkloom-ask__body';
      panel.append(head, form, body);
      backdrop.appendChild(panel);
      host.appendChild(backdrop);

      this.modalBackdrop = backdrop;
      this.bodyHost = body;
      this.inputEl = input;
      this.submitBtn = submit;
    }

    if (this.submitBtn) {
      this.submitBtn.textContent = state.status === 'asking' ? 'Checking…' : 'Ask';
      this.submitBtn.disabled = state.status === 'asking';
    }

    const body = this.bodyHost!;
    body.innerHTML = '';
    this.draftEl = null;

    if (state.status === 'asking' && state.draft !== undefined) {
      // Not a live region: a screen reader would read every token. The final
      // card is announced instead.
      const draft = document.createElement('p');
      draft.className = 'walkloom-ask__draft';
      draft.setAttribute('aria-busy', 'true');
      draft.textContent = state.draft;
      body.appendChild(draft);
      this.draftEl = draft;
      return;
    }

    const suggestions = state.match?.suggestions?.length
      ? state.match.suggestions
      : (this.navigator.getSuggestions?.(4) ?? []);
    if (suggestions.length > 0 && state.status !== 'preparing') {
      const chips = document.createElement('div');
      chips.className = 'walkloom-ask__chips';
      for (const s of suggestions) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'walkloom-ask__chip';
        chip.textContent = s.title;
        chip.addEventListener('click', () => {
          if (this.inputEl) this.inputEl.value = s.title;
          void this.submitQuery(s.title);
        });
        chips.appendChild(chip);
      }
      body.appendChild(chips);
    }

    if (state.status === 'preparing' && state.match) {
      const m = state.match;
      const card = document.createElement('section');
      card.className = 'walkloom-ask__card';
      card.setAttribute('aria-label', 'Preparation checklist');

      const title = document.createElement('strong');
      const mins = m.intent?.estimatedMinutes;
      title.textContent = `${m.title} · ${m.steps.length} step${m.steps.length === 1 ? '' : 's'}${mins ? ` (~${mins} min)` : ''}`;
      card.appendChild(title);

      if (m.summary) {
        const sum = document.createElement('div');
        sum.textContent = m.summary;
        card.appendChild(sum);
      }

      if (m.prerequisites.length > 0) {
        const sub = document.createElement('div');
        sub.textContent = 'What you need before starting:';
        const ul = document.createElement('ul');
        ul.className = 'walkloom-ask__list';
        for (const p of m.prerequisites) {
          const li = document.createElement('li');
          li.textContent = p.label;
          const cite = document.createElement('span');
          cite.className = 'walkloom-ask__cite';
          cite.textContent = `Source: ${p.sourceHeading} (${p.sourceRoute})`;
          li.appendChild(cite);
          ul.appendChild(li);
        }
        card.append(sub, ul);
      }

      const actions = document.createElement('div');
      actions.className = 'walkloom-ask__actions';
      const backBtn = document.createElement('button');
      backBtn.type = 'button';
      backBtn.className = 'walkloom-ask__btn';
      backBtn.dataset.assistantAction = 'cancel';
      backBtn.textContent = 'Back';
      backBtn.addEventListener('click', () => void this.navigator.cancel());

      const startBtn = document.createElement('button');
      startBtn.type = 'button';
      startBtn.className = 'walkloom-ask__btn walkloom-ask__btn--primary';
      startBtn.dataset.assistantAction = 'start-goal';
      startBtn.textContent = 'Start guide';
      startBtn.addEventListener('click', () => void this.navigator.startGoal(m, 0));

      actions.append(backBtn, startBtn);
      card.appendChild(actions);
      body.appendChild(card);
    } else if (state.status === 'unverified' && state.match) {
      const card = document.createElement('section');
      card.className = 'walkloom-ask__card';
      card.setAttribute('role', 'status');
      card.textContent = state.match.message ?? "Couldn't verify steps on this site";
      body.appendChild(card);
    }
  }
}

export function attachAssistant(
  navigator: NavigatorLike,
  options: AskLauncherOptions = {},
): AskLauncher {
  return new AskLauncher(navigator, options);
}
