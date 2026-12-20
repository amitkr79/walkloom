import { describe, it, expect, afterEach, vi } from 'vitest';
import { attachAssistant } from '../assistant';
import type { AssistantMatchLike, AssistantStateLike, NavigatorLike } from '../assistant';

const cleanups: Array<() => void> = [];

function createMockNavigator(): NavigatorLike & {
  emit(next: Partial<AssistantStateLike>): void;
  started: Array<{ title: string; fromStep: number }>;
} {
  let state: AssistantStateLike = {
    status: 'idle',
    match: null,
    currentStepIndex: 0,
    totalSteps: 0,
  };
  const listeners = new Set<(s: AssistantStateLike) => void>();
  const started: Array<{ title: string; fromStep: number }> = [];

  const emit = (next: Partial<AssistantStateLike>) => {
    state = { ...state, ...next };
    for (const l of listeners) l(state);
  };

  return {
    started,
    emit,
    getState: () => state,
    subscribe: (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    getSuggestions: () => [{ id: 'renew', title: 'Renew License' }],
    ask: async (query: string) => {
      if (query.toLowerCase().includes('unknown')) {
        const match: AssistantMatchLike = {
          status: 'unverified',
          title: 'Not found',
          prerequisites: [],
          steps: [],
          citations: [],
          suggestions: [{ id: 'renew', title: 'Renew License' }],
          message: "Couldn't verify steps on this site",
        };
        emit({ status: 'unverified', match });
        return match;
      }
      const match: AssistantMatchLike = {
        status: 'matched',
        title: 'Renew License',
        summary: 'Complete license renewal',
        intent: { estimatedMinutes: 3 },
        prerequisites: [
          {
            label: 'Valid ID card',
            sourceRoute: '/requirements',
            sourceHeading: 'Required Documents',
          },
        ],
        steps: [{}, {}],
        citations: [{ sourceRoute: '/requirements', sourceHeading: 'Required Documents' }],
        suggestions: [],
      };
      emit({ status: 'preparing', match, totalSteps: 2, currentStepIndex: 0 });
      return match;
    },
    startGoal: async (match, fromStep = 0) => {
      started.push({ title: match?.title ?? '', fromStep });
      emit({
        status: 'navigating',
        match: match ?? state.match,
        currentStepIndex: fromStep,
        totalSteps: 2,
      });
    },
    cancel: async () => {
      emit({ status: 'idle', match: null, currentStepIndex: 0, totalSteps: 0 });
    },
  };
}

afterEach(() => {
  for (const fn of cleanups.splice(0)) fn();
  document.body.innerHTML = '';
});

describe('§10.4 @walkloom/ui/assistant AskLauncher UI', () => {
  it('opens on click or ?, restores focus on Esc, displays Step 0 citations, and transitions to goal pill', async () => {
    const outsideBtn = document.createElement('button');
    outsideBtn.id = 'focus-origin';
    document.body.appendChild(outsideBtn);
    outsideBtn.focus();

    const nav = createMockNavigator();
    const ui = attachAssistant(nav);
    cleanups.push(() => ui.destroy());

    // Open via ? shortcut
    document.dispatchEvent(new KeyboardEvent('keydown', { key: '?' }));
    expect(ui.isOpen()).toBe(true);
    expect(document.querySelector('[data-sheet="true"]')).toBeTruthy();

    // Esc closes and returns focus to origin
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(ui.isOpen()).toBe(false);
    expect(document.activeElement).toBe(outsideBtn);

    // Click trigger -> Ask via suggestion chip -> Step 0 checklist renders
    document.querySelector<HTMLButtonElement>('[data-assistant-action="open"]')!.click();
    document.querySelector<HTMLButtonElement>('.walkloom-ask__chip')!.click();

    await vi.waitFor(() => {
      expect(document.querySelector('[aria-label="Preparation checklist"]')?.textContent).toContain(
        'Valid ID card',
      );
    });
    expect(document.querySelector('.walkloom-ask__cite')?.textContent).toContain(
      'Required Documents (/requirements)',
    );

    // Start Guided Steps -> closes modal & shows persistent goal status bar
    document.querySelector<HTMLButtonElement>('[data-assistant-action="start-goal"]')!.click();
    await vi.waitFor(() => expect(nav.started).toHaveLength(1));
    expect(ui.isOpen()).toBe(false);
    expect(document.querySelector('[data-assistant-goal="pill"]')?.textContent).toContain(
      'Renew License · Step 1/2',
    );
  });

  it('displays honest refusal state for unverified queries', async () => {
    const nav = createMockNavigator();
    const ui = attachAssistant(nav);
    cleanups.push(() => ui.destroy());

    ui.open();
    const input = document.querySelector<HTMLInputElement>('.walkloom-ask__input')!;
    input.value = 'unknown tax rule';
    document
      .querySelector('.walkloom-ask__form')!
      .dispatchEvent(new Event('submit', { cancelable: true }));

    await vi.waitFor(() => {
      expect(document.querySelector('[role="status"]')?.textContent).toContain(
        "Couldn't verify steps on this site",
      );
    });
  });
});

describe('streamed answers', () => {
  it('shows the draft while asking and updates it in place', () => {
    const nav = createMockNavigator();
    const ui = attachAssistant(nav);
    cleanups.push(() => ui.destroy());
    ui.open();
    const input = document.querySelector<HTMLInputElement>('.walkloom-ask__input')!;
    nav.emit({ status: 'asking', draft: '' });
    const draft = document.querySelector('.walkloom-ask__draft')!;
    expect(draft).toBeTruthy();
    input.focus();
    nav.emit({ draft: 'Checking the ' });
    nav.emit({ draft: 'Checking the renewal page' });
    // Same node, focus kept: token updates do not rebuild the dialog.
    expect(document.querySelector('.walkloom-ask__draft')).toBe(draft);
    expect(draft.textContent).toBe('Checking the renewal page');
    expect(document.activeElement).toBe(input);
    nav.emit({
      status: 'unverified',
      draft: undefined,
      match: {
        status: 'unverified',
        title: 'x',
        prerequisites: [],
        steps: [],
        citations: [],
        suggestions: [],
        message: 'No guide',
      },
    });
    expect(document.querySelector('.walkloom-ask__draft')).toBeNull();
    expect(document.querySelector('.walkloom-ask__card')!.textContent).toBe('No guide');
  });
});

describe('Phase 2 built-in assistant UI polish', () => {
  it('renders clarifying micro-thread chips and resolves straight to startIntentById', async () => {
    const startIntentById = vi.fn().mockResolvedValue({
      status: 'matched',
      title: 'Renew Personal License',
      prerequisites: [],
      steps: [{}],
      citations: [],
      suggestions: [],
    });
    const nav = createMockNavigator();
    nav.startIntentById = startIntentById;

    let step = 0;
    const clarification = {
      begin: () => ({
        status: 'clarifying' as const,
        activeRule: {
          question: 'Personal or commercial?',
          options: [
            { label: 'Personal', value: 'personal' },
            { label: 'Commercial', value: 'commercial' },
          ],
        },
        turns: [],
        maxTurns: 3,
      }),
      answer: (val: string) => {
        step++;
        return {
          status: 'resolved' as const,
          activeRule: null,
          turns: [{ question: 'Personal or commercial?', answer: val }],
          resolvedIntentId: `renew-${val}`,
          maxTurns: 3,
        };
      },
      reset: vi.fn(),
    };

    const ui = attachAssistant(nav, { clarification });
    cleanups.push(() => ui.destroy());

    ui.open();
    const input = document.querySelector<HTMLInputElement>('.walkloom-ask__input')!;
    input.value = 'renew license';
    document
      .querySelector('.walkloom-ask__form')!
      .dispatchEvent(new Event('submit', { cancelable: true }));

    await vi.waitFor(() => {
      expect(document.querySelector('[data-assistant-clarify="card"]')?.textContent).toContain(
        'Personal or commercial?',
      );
    });

    document
      .querySelector<HTMLButtonElement>('[data-assistant-clarify-option="personal"]')!
      .click();

    await vi.waitFor(() => {
      expect(step).toBe(1);
      expect(startIntentById).toHaveBeenCalledWith('renew-personal');
    });
  });

  it('wires Voice-In mic button, consequential safety badge, permission-denied card, and rescue toast', async () => {
    const startIntentById = vi.fn().mockResolvedValue({
      status: 'matched',
      title: 'Compress PDF',
      prerequisites: [],
      steps: [{}],
      citations: [],
      suggestions: [],
    });
    const nav = createMockNavigator();
    nav.startIntentById = startIntentById;

    let emitResult: ((r: { transcript: string; isFinal: boolean }) => void) | null = null;
    const voiceInput = {
      isSupported: () => true,
      start: (cb: { onResult: (r: { transcript: string; isFinal: boolean }) => void }) => {
        emitResult = cb.onResult;
      },
      stop: vi.fn(),
      cancel: vi.fn(),
    };

    const ui = attachAssistant(nav, { voiceInput });
    cleanups.push(() => ui.destroy());

    ui.open();
    const micBtn = document.querySelector<HTMLButtonElement>('[data-assistant-action="mic"]')!;
    expect(micBtn).toBeTruthy();
    micBtn.click();
    expect(micBtn.getAttribute('aria-pressed')).toBe('true');

    emitResult!({ transcript: 'Renew License', isFinal: true });
    await vi.waitFor(() => {
      expect(document.querySelector('.walkloom-ask__input')).toBeTruthy();
    });

    // Consequential safety badge on Step-0 card
    nav.emit({
      status: 'preparing',
      match: {
        status: 'matched',
        title: 'Approve Invoice',
        intent: { id: 'approve-invoice', consequential: true },
        prerequisites: [],
        steps: [{}],
        citations: [],
        suggestions: [],
      },
    });
    expect(document.querySelector('[data-assistant-badge="consequential"]')?.textContent).toBe(
      'Manual confirmation required',
    );

    // RBAC permission-denied warning card
    nav.emit({
      status: 'permission-denied',
      match: {
        status: 'permission-denied',
        title: 'Delete Workspace',
        prerequisites: [],
        steps: [],
        citations: [],
        suggestions: [],
        missingPermissions: ['workspace:delete'],
        message: 'Only Owners can delete workspaces.',
      },
    });
    expect(document.querySelector('[data-assistant-permission="denied"]')?.textContent).toContain(
      'Only Owners can delete workspaces.',
    );

    // Form Error Rescue toast -> launch guide
    const dismiss = vi.fn();
    ui.showErrorRescue({
      fieldLabel: 'Address Proof',
      message: 'File too large',
      hint: 'Upload a PDF under 2 MB.',
      guideId: 'compress-pdf',
      dismiss,
    });
    expect(document.querySelector('[data-assistant-rescue="toast"]')?.textContent).toContain(
      'Upload a PDF under 2 MB.',
    );
    document.querySelector<HTMLButtonElement>('[data-assistant-action="rescue-guide"]')!.click();
    await vi.waitFor(() => {
      expect(startIntentById).toHaveBeenCalledWith('compress-pdf');
    });
    expect(document.querySelector('[data-assistant-rescue="toast"]')).toBeNull();
  });
});
