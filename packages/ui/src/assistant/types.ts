export type AssistantPosition = 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left';

export interface AssistantCitation {
  sourceRoute: string;
  sourceHeading: string;
}

export interface AssistantPrerequisite {
  label: string;
  required?: boolean;
  details?: string;
  sourceRoute: string;
  sourceHeading: string;
}

export interface AssistantSuggestion {
  id: string;
  title: string;
  summary?: string;
  reason?: string;
}

export interface AssistantMatchLike {
  status: 'matched' | 'unverified';
  title: string;
  summary?: string;
  prerequisites: AssistantPrerequisite[];
  steps: unknown[];
  citations: AssistantCitation[];
  suggestions: AssistantSuggestion[];
  message?: string;
  intent?: { estimatedMinutes?: number };
}

export interface AssistantStateLike {
  status: 'idle' | 'asking' | 'preparing' | 'navigating' | 'completed' | 'unverified' | 'errored';
  match: AssistantMatchLike | null;
  currentStepIndex: number;
  totalSteps: number;
  /** Answer text streamed so far while `status` is `asking`. */
  draft?: string;
}

/** Structural contract satisfied by `@walkloom/ai/assistant`'s `NavigatorRuntime` without runtime coupling. */
export interface NavigatorLike {
  getState(): AssistantStateLike;
  subscribe(listener: (state: AssistantStateLike) => void): () => void;
  ask(query: string): Promise<AssistantMatchLike>;
  startGoal(match?: AssistantMatchLike | null, fromStep?: number): Promise<void>;
  cancel(): Promise<void>;
  getSuggestions?(limit?: number): AssistantSuggestion[];
}

export interface AskLauncherOptions {
  /** Mount host (default `document.body`). */
  container?: HTMLElement;
  /** Floating trigger/goal bar screen corner (default `'bottom-right'`). */
  position?: AssistantPosition;
  /** Floating button label (default `'Guide me'`). */
  buttonLabel?: string;
  /** Dialog heading (default `'Ask Anywhere'`). */
  heading?: string;
  /** Input placeholder text. */
  placeholder?: string;
  /** Enable keyboard shortcut (`?` or `Cmd/Ctrl+K`, default true). */
  hotkey?: boolean;
  /** Render dialog as bottom sheet on narrow viewports (default true). */
  mobileSheet?: boolean;
  isRtl?: boolean;
  nonce?: string;
}
