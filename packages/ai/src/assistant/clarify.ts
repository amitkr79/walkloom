/**
 * Lightweight 2–3 turn clarifying micro-thread.
 *
 * Designed as the opposite of a bloated chatbot: when a user's goal is
 * ambiguous ("renew license", "set up tax"), ask at most 1–3 quick clickable
 * questions, collect the slots, and immediately hand off to a verified
 * WalkLoom checklist + spotlight tour.
 */

export interface ClarificationOption {
  /** Short button label shown to the user (e.g. "Personal"). */
  label: string;
  /** Canonical slot value (e.g. "personal"). */
  value: string;
  /** Optional target intent ID to launch immediately when picked. */
  intentId?: string;
  /** Optional follow-up clarification rule ID (for turn 2 or 3). */
  nextRuleId?: string;
  /** Optional extra slots merged when picked. */
  slots?: Record<string, string>;
}

export interface ClarificationRule {
  id: string;
  /** Slot key stored under `state.slots` (e.g. "licenseType"). */
  slot: string;
  /** Short, direct question (e.g. "Personal or commercial license?"). */
  question: string;
  /** Phrases that trigger this clarification when matched against a query. */
  triggerPhrases?: string[];
  /** Custom trigger predicate (evaluated only when `triggerPhrases` aren't matched). */
  match?: (query: string) => boolean;
  /** Clickable choices (also used to match short free-text answers). */
  options: ClarificationOption[];
  /** Optional rule-level resolver once all slots are collected. */
  resolveIntentId?: (slots: Record<string, string>) => string | undefined;
}

export type ClarificationStatus = 'idle' | 'clarifying' | 'resolved' | 'exhausted';

export interface ClarificationTurn {
  ruleId: string;
  question: string;
  answer: string;
  value: string;
}

export interface ClarificationState {
  status: ClarificationStatus;
  originalQuery: string;
  activeRule: ClarificationRule | null;
  slots: Record<string, string>;
  turns: ClarificationTurn[];
  resolvedIntentId?: string;
  maxTurns: number;
}

export interface ClarificationThreadOptions {
  rules: readonly ClarificationRule[];
  /** Hard cap on clarifying questions before collapsing out (default `3`, max `3`). */
  maxTurns?: number;
  /** Optional global resolver called if a rule doesn't specify `intentId` directly. */
  resolveIntentId?: (slots: Record<string, string>, originalQuery: string) => string | undefined;
}

function normalize(text: string): string {
  return text.trim().toLowerCase();
}

function findMatchingOption(
  rule: ClarificationRule,
  answer: string,
): ClarificationOption | undefined {
  const clean = normalize(answer);
  if (!clean) return undefined;
  return (
    rule.options.find((o) => normalize(o.value) === clean || normalize(o.label) === clean) ??
    rule.options.find(
      (o) => clean.includes(normalize(o.label)) || clean.includes(normalize(o.value)),
    )
  );
}

/**
 * Deterministic 2–3 turn slot-clarification state machine.
 */
export class ClarificationThread {
  private readonly rules: readonly ClarificationRule[];
  private readonly maxTurns: number;
  private readonly resolveGlobal?: ClarificationThreadOptions['resolveIntentId'];
  private state: ClarificationState;

  constructor(options: ClarificationThreadOptions) {
    this.rules = options.rules;
    this.maxTurns = Math.max(1, Math.min(3, options.maxTurns ?? 3));
    this.resolveGlobal = options.resolveIntentId;
    this.state = {
      status: 'idle',
      originalQuery: '',
      activeRule: null,
      slots: {},
      turns: [],
      maxTurns: this.maxTurns,
    };
  }

  getState(): ClarificationState {
    return {
      ...this.state,
      slots: { ...this.state.slots },
      turns: [...this.state.turns],
    };
  }

  /**
   * Checks whether `query` needs clarification. Returns a `clarifying` state
   * with the first question if ambiguous, or `idle` if no rule matches.
   */
  begin(query: string): ClarificationState {
    const clean = normalize(query);
    const rule = this.rules.find((r) => {
      if (r.triggerPhrases?.some((p) => clean.includes(normalize(p)))) return true;
      return r.match ? r.match(query) : false;
    });

    if (!rule) {
      this.reset();
      return this.getState();
    }

    this.state = {
      status: 'clarifying',
      originalQuery: query,
      activeRule: rule,
      slots: {},
      turns: [],
      maxTurns: this.maxTurns,
    };
    return this.getState();
  }

  /**
   * Records a user answer (either an option `value` or short free text),
   * advances to the next rule if needed, or resolves directly to an `intentId`.
   */
  answer(input: string): ClarificationState {
    if (this.state.status !== 'clarifying' || !this.state.activeRule) {
      return this.getState();
    }

    const rule = this.state.activeRule;
    const option = findMatchingOption(rule, input);
    const value = option?.value ?? input.trim();

    const slots: Record<string, string> = {
      ...this.state.slots,
      [rule.slot]: value,
      ...(option?.slots ?? {}),
    };
    const turns: ClarificationTurn[] = [
      ...this.state.turns,
      { ruleId: rule.id, question: rule.question, answer: option?.label ?? input.trim(), value },
    ];

    // Direct intent match ends the micro-thread immediately.
    if (option?.intentId) {
      this.state = {
        status: 'resolved',
        originalQuery: this.state.originalQuery,
        activeRule: null,
        slots,
        turns,
        resolvedIntentId: option.intentId,
        maxTurns: this.maxTurns,
      };
      return this.getState();
    }

    // Check rule-level or global resolver.
    const resolvedId =
      rule.resolveIntentId?.(slots) ?? this.resolveGlobal?.(slots, this.state.originalQuery);

    if (option?.nextRuleId && turns.length < this.maxTurns) {
      const nextRule = this.rules.find((r) => r.id === option.nextRuleId);
      if (nextRule) {
        this.state = {
          status: 'clarifying',
          originalQuery: this.state.originalQuery,
          activeRule: nextRule,
          slots,
          turns,
          maxTurns: this.maxTurns,
        };
        return this.getState();
      }
    }

    if (resolvedId) {
      this.state = {
        status: 'resolved',
        originalQuery: this.state.originalQuery,
        activeRule: null,
        slots,
        turns,
        resolvedIntentId: resolvedId,
        maxTurns: this.maxTurns,
      };
      return this.getState();
    }

    // Turn cap hit without resolving — exit honestly rather than looping like a bad bot.
    this.state = {
      status: 'exhausted',
      originalQuery: this.state.originalQuery,
      activeRule: null,
      slots,
      turns,
      maxTurns: this.maxTurns,
    };
    return this.getState();
  }

  reset(): void {
    this.state = {
      status: 'idle',
      originalQuery: '',
      activeRule: null,
      slots: {},
      turns: [],
      maxTurns: this.maxTurns,
    };
  }
}
