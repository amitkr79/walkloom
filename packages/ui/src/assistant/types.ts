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
  status: 'matched' | 'unverified' | 'permission-denied';
  title: string;
  summary?: string;
  prerequisites: AssistantPrerequisite[];
  steps: unknown[];
  citations: AssistantCitation[];
  suggestions: AssistantSuggestion[];
  message?: string;
  blockedIntentId?: string;
  missingPermissions?: string[];
  requiredRoles?: string[];
  intent?: {
    id?: string;
    estimatedMinutes?: number;
    consequential?: boolean;
  };
}

export interface AssistantStateLike {
  status:
    | 'idle'
    | 'asking'
    | 'preparing'
    | 'navigating'
    | 'completed'
    | 'unverified'
    | 'permission-denied'
    | 'errored';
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
  startIntentById?(
    intentId: string,
    options?: { fromStep?: number; autoStart?: boolean },
  ): Promise<AssistantMatchLike>;
  startGoal(match?: AssistantMatchLike | null, fromStep?: number): Promise<void>;
  cancel(): Promise<void>;
  getSuggestions?(limit?: number): AssistantSuggestion[];
}

/** Structural contract satisfied by `@walkloom/ai/assistant`'s `ClarificationThread`. */
export interface ClarificationOptionLike {
  label: string;
  value: string;
}

export interface ClarificationStateLike {
  status: 'idle' | 'clarifying' | 'resolved' | 'exhausted';
  activeRule: { question: string; options: ClarificationOptionLike[] } | null;
  turns: Array<{ question: string; answer: string }>;
  resolvedIntentId?: string;
  maxTurns: number;
}

export interface ClarificationLike {
  begin(query: string): ClarificationStateLike;
  answer(input: string): ClarificationStateLike;
  reset(): void;
}

/** Structural contract satisfied by `@walkloom/ai/assistant`'s `VoiceInputAdapter`. */
export interface VoiceInputLike {
  isSupported(): boolean;
  start(callbacks: {
    onResult: (result: { transcript: string; isFinal: boolean }) => void;
    onError?: (error: Error) => void;
    onEnd?: () => void;
  }): void | Promise<void>;
  stop(): void | Promise<void>;
  cancel(): void | Promise<void>;
}

/** Structural contract satisfied by `@walkloom/ai/rescue`'s `FormErrorOffer`. */
export interface FormErrorOfferLike {
  fieldLabel: string;
  message: string;
  hint: string;
  guideId?: string;
  severity?: 'info' | 'warning' | 'error';
  dismiss(): void;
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
  /** Optional 2–3 turn deterministic clarifying micro-thread (`ClarificationThread`). */
  clarification?: ClarificationLike;
  /** Optional Voice-In mic adapter (`createBrowserVoiceInput()` or custom STT). */
  voiceInput?: VoiceInputLike;
  /** Custom label for consequential-action confirmation badge. */
  safetyBadgeLabel?: string;
  isRtl?: boolean;
  nonce?: string;
}
