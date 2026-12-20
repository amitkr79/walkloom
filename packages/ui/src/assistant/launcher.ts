import { announce } from '@walkloom/core';
import { injectAssistantStyles } from './styles';
import type {
  AskLauncherOptions,
  AssistantStateLike,
  ClarificationStateLike,
  FormErrorOfferLike,
  NavigatorLike,
} from './types';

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
 * renders Step 0 verified prerequisites + citations, consequential safety
 * badges, RBAC permission-denied fallbacks, optional 2–3 turn clarification
 * chips, optional Voice-In mic button, and dismissible form error rescue toast.
 */
export class AskLauncher {
  private readonly navigator: NavigatorLike;
  private readonly options: AskLauncherOptions;
  private readonly disposers: Array<() => void> = [];

  private root: HTMLElement | null = null;
  private rescueEl: HTMLElement | null = null;
  private modalBackdrop: HTMLElement | null = null;
  private bodyHost: HTMLElement | null = null;
  private inputEl: HTMLInputElement | null = null;
  private submitBtn: HTMLButtonElement | null = null;
  private micBtn: HTMLButtonElement | null = null;
  private draftEl: HTMLElement | null = null;
  private dialogOpen = false;
  private listening = false;
  private clarifyState: ClarificationStateLike | null = null;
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
    this.stopListening();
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

  /** Shows a dismissible floating rescue toast (wired to `attachFormErrorRescue`). */
  showErrorRescue(offer: FormErrorOfferLike): void {
    if (this.destroyed || typeof document === 'undefined') return;
    this.clearErrorRescue();

    const host = this.options.container ?? document.body;
    const pos = this.options.position ?? 'bottom-right';
    const toast = document.createElement('aside');
    toast.className = 'walkloom-ask__rescue';
    toast.dataset.pos = pos;
    toast.dataset.assistantRescue = 'toast';
    toast.setAttribute('role', 'status');
    if (this.options.isRtl) toast.dir = 'rtl';

    const head = document.createElement('div');
    head.className = 'walkloom-ask__rescue-head';
    const title = document.createElement('strong');
    title.textContent = `Need help with ${offer.fieldLabel}?`;
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'walkloom-ask__close';
    closeBtn.dataset.assistantAction = 'dismiss-rescue';
    closeBtn.textContent = '×';
    closeBtn.setAttribute('aria-label', 'Dismiss form help');
    closeBtn.addEventListener('click', () => {
      offer.dismiss();
      this.clearErrorRescue();
    });
    head.append(title, closeBtn);

    const hint = document.createElement('div');
    hint.textContent = offer.hint;
    toast.append(head, hint);

    if (offer.guideId) {
      const actions = document.createElement('div');
      actions.className = 'walkloom-ask__rescue-actions';
      const guideBtn = document.createElement('button');
      guideBtn.type = 'button';
      guideBtn.className = 'walkloom-ask__btn walkloom-ask__btn--primary';
      guideBtn.dataset.assistantAction = 'rescue-guide';
      guideBtn.textContent = 'Show me';
      guideBtn.addEventListener('click', () => {
        const gid = offer.guideId!;
        this.clearErrorRescue();
        this.open();
        void this.launchIntent(gid);
      });
      actions.appendChild(guideBtn);
      toast.appendChild(actions);
    }

    host.appendChild(toast);
    this.rescueEl = toast;
  }

  /** Removes any currently visible form error rescue toast. */
  clearErrorRescue(): void {
    this.rescueEl?.remove();
    this.rescueEl = null;
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.stopListening();
    this.clearErrorRescue();
    for (const off of this.disposers.splice(0)) off();
    this.clearModal();
    this.root?.remove();
    this.root = null;
  }

  private stopListening(): void {
    if (!this.listening) return;
    this.listening = false;
    void this.options.voiceInput?.cancel();
    if (this.micBtn) {
      this.micBtn.setAttribute('aria-pressed', 'false');
      this.micBtn.textContent = 'Mic';
    }
  }

  private clearModal(): void {
    this.modalBackdrop?.remove();
    this.modalBackdrop = null;
    this.bodyHost = null;
    this.inputEl = null;
    this.submitBtn = null;
    this.micBtn = null;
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

  private async launchIntent(intentId: string): Promise<void> {
    if (this.navigator.startIntentById) {
      await this.navigator.startIntentById(intentId);
    } else {
      await this.navigator.ask(intentId);
    }
  }

  private async submitQuery(raw: string): Promise<void> {
    const q = raw.trim();
    if (!q) return;

    // 1. Check optional 2–3 turn deterministic clarifying micro-thread first (0 API calls).
    const clarifier = this.options.clarification;
    if (clarifier) {
      const next =
        this.clarifyState?.status === 'clarifying' ? clarifier.answer(q) : clarifier.begin(q);

      if (next.status === 'clarifying') {
        this.clarifyState = next;
        this.render();
        return;
      }
      if (next.status === 'resolved' && next.resolvedIntentId) {
        this.clarifyState = null;
        clarifier.reset();
        await this.launchIntent(next.resolvedIntentId);
        return;
      }
      this.clarifyState = null;
      clarifier.reset();
    }

    await this.navigator.ask(q);
  }

  private async answerClarification(value: string): Promise<void> {
    const clarifier = this.options.clarification;
    if (!clarifier) return;
    const next = clarifier.answer(value);
    if (next.status === 'clarifying') {
      this.clarifyState = next;
      this.render();
      return;
    }
    this.clarifyState = null;
    clarifier.reset();
    if (next.status === 'resolved' && next.resolvedIntentId) {
      await this.launchIntent(next.resolvedIntentId);
    } else {
      this.render();
    }
  }

  private toggleMic(): void {
    const voice = this.options.voiceInput;
    if (!voice || !voice.isSupported()) return;

    if (this.listening) {
      this.stopListening();
      return;
    }

    this.listening = true;
    if (this.micBtn) {
      this.micBtn.setAttribute('aria-pressed', 'true');
      this.micBtn.textContent = 'Stop';
    }

    void voice.start({
      onResult: ({ transcript, isFinal }) => {
        if (this.inputEl) this.inputEl.value = transcript;
        if (isFinal) {
          this.listening = false;
          if (this.micBtn) {
            this.micBtn.setAttribute('aria-pressed', 'false');
            this.micBtn.textContent = 'Mic';
          }
          void this.submitQuery(transcript);
        }
      },
      onError: () => {
        this.listening = false;
        if (this.micBtn) {
          this.micBtn.setAttribute('aria-pressed', 'false');
          this.micBtn.textContent = 'Mic';
        }
      },
      onEnd: () => {
        this.listening = false;
        if (this.micBtn) {
          this.micBtn.setAttribute('aria-pressed', 'false');
          this.micBtn.textContent = 'Mic';
        }
      },
    });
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

      let mic: HTMLButtonElement | null = null;
      if (this.options.voiceInput?.isSupported()) {
        mic = document.createElement('button');
        mic.type = 'button';
        mic.className = 'walkloom-ask__mic';
        mic.dataset.assistantAction = 'mic';
        mic.textContent = 'Mic';
        mic.setAttribute('aria-label', 'Speak your question');
        mic.setAttribute('aria-pressed', String(this.listening));
        mic.addEventListener('click', () => this.toggleMic());
      }

      const submit = document.createElement('button');
      submit.type = 'submit';
      submit.className = 'walkloom-ask__btn walkloom-ask__btn--primary';
      submit.dataset.assistantAction = 'submit';
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        void this.submitQuery(input.value);
      });
      form.append(input);
      if (mic) form.append(mic);
      form.append(submit);

      const body = document.createElement('div');
      body.className = 'walkloom-ask__body';
      panel.append(head, form, body);
      backdrop.appendChild(panel);
      host.appendChild(backdrop);

      this.modalBackdrop = backdrop;
      this.bodyHost = body;
      this.inputEl = input;
      this.submitBtn = submit;
      this.micBtn = mic;
    }

    if (this.submitBtn) {
      this.submitBtn.textContent = state.status === 'asking' ? 'Checking…' : 'Ask';
      this.submitBtn.disabled = state.status === 'asking';
    }

    const body = this.bodyHost!;
    body.innerHTML = '';
    this.draftEl = null;

    if (state.status === 'asking' && state.draft !== undefined) {
      const draft = document.createElement('p');
      draft.className = 'walkloom-ask__draft';
      draft.setAttribute('aria-busy', 'true');
      draft.textContent = state.draft;
      body.appendChild(draft);
      this.draftEl = draft;
      return;
    }

    // Active 2–3 turn clarifying micro-thread card
    if (this.clarifyState?.status === 'clarifying' && this.clarifyState.activeRule) {
      const card = document.createElement('section');
      card.className = 'walkloom-ask__card';
      card.dataset.assistantClarify = 'card';
      card.setAttribute('aria-label', 'Clarifying question');

      for (const t of this.clarifyState.turns) {
        const prev = document.createElement('div');
        prev.className = 'walkloom-ask__turn';
        prev.textContent = `${t.question} → ${t.answer}`;
        card.appendChild(prev);
      }

      const q = document.createElement('strong');
      q.textContent = this.clarifyState.activeRule.question;
      card.appendChild(q);

      const chips = document.createElement('div');
      chips.className = 'walkloom-ask__chips';
      for (const opt of this.clarifyState.activeRule.options) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'walkloom-ask__chip';
        chip.dataset.assistantClarifyOption = opt.value;
        chip.textContent = opt.label;
        chip.addEventListener('click', () => void this.answerClarification(opt.value));
        chips.appendChild(chip);
      }
      card.appendChild(chips);
      body.appendChild(card);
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

      if (m.intent?.consequential) {
        const badge = document.createElement('span');
        badge.className = 'walkloom-ask__badge';
        badge.dataset.assistantBadge = 'consequential';
        badge.textContent = this.options.safetyBadgeLabel ?? 'Manual confirmation required';
        card.appendChild(badge);
      }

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
    } else if (state.status === 'permission-denied' && state.match) {
      const card = document.createElement('section');
      card.className = 'walkloom-ask__card walkloom-ask__card--warn';
      card.dataset.assistantPermission = 'denied';
      card.setAttribute('role', 'status');

      const heading = document.createElement('strong');
      heading.textContent = 'Access required';
      const msg = document.createElement('div');
      msg.textContent =
        state.match.message ?? 'You do not have permission to run this guided workflow.';
      card.append(heading, msg);

      const missing = state.match.missingPermissions ?? [];
      if (missing.length > 0) {
        const meta = document.createElement('span');
        meta.className = 'walkloom-ask__cite';
        meta.textContent = `Missing permission: ${missing.join(', ')}`;
        card.appendChild(meta);
      }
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
