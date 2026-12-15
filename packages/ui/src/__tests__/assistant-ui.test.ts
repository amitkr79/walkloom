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
