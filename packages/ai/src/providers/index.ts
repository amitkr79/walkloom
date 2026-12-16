export interface AITargetResult {
  selector: string;
  confidence: number;
  reasoning: string;
  alternatives?: Array<{ selector: string; confidence: number }>;
}

export interface ContentContext {
  stepTitle?: string;
  elementDescription?: string;
  elementTag?: string;
  elementText?: string;
  pageTitle?: string;
  pageUrl?: string;
  userRole?: string;
  tone?: 'friendly' | 'professional' | 'casual' | 'technical' | 'playful' | 'concise';
  language?: string;
}

export interface GeneratedContent {
  title: string;
  content: string;
  cta?: string;
}

export interface UserSignal {
  type:
    | 'dwell'
    | 'skip'
    | 'back'
    | 'click'
    | 'rage-click'
    | 'hesitation'
    | 'idle'
    | 'tab-hidden'
    | 'scroll'
    | 'complete'
    | 'custom';
  value: unknown;
  timestamp: number;
  stepIndex?: number;
}

export type UserLevel = 'beginner' | 'intermediate' | 'advanced';

export interface UserClassification {
  level: UserLevel;
  confidence: number;
  traits: string[];
  behavior?: 'engaged' | 'confused' | 'rushing' | 'stuck' | 'expert' | 'distracted';
}

export interface GeneratedTourStep {
  /** CSS selector for the step's anchor; empty for a modal step. */
  selector: string;
  title: string;
  content: string;
  placement?: 'top' | 'bottom' | 'left' | 'right';
}

export interface AIProviderConfig {
  apiKey: string;
  model?: string;
  maxTokens?: number;
  baseUrl?: string;
  /**
   * USD per million tokens. Needed for cost tracking and `maxCostUsd` caps on
   * models the built-in table does not know (e.g. Llama or Mistral behind an
   * OpenAI-compatible `baseUrl`); without it their calls are recorded at $0.
   */
  pricing?: { input: number; output: number };
}

export interface AIUsage {
  inputTokens: number;
  outputTokens: number;
  totalCost: number;
  callCount: number;
}

export interface AIProvider {
  readonly name: string;

  findElement(description: string, domContext: string): Promise<AITargetResult>;

  generateContent(context: ContentContext): Promise<GeneratedContent>;

  /**
   * Streaming variant of `generateContent`. Called by `ContentGenerator.streamStepContent`.
   * `onText` receives partial text deltas as the model produces them (useful for
   * showing a live preview in tour-builder UIs). Falls back to `generateContent`
   * when the provider does not implement this method.
   */
  generateContentStream?(
    context: ContentContext,
    onText: (delta: string) => void,
  ): Promise<GeneratedContent>;

  classifyUser(signals: UserSignal[]): Promise<UserClassification>;

  /** Optional: drafts tour steps from a plain-language request and the page DOM. */
  generateTour?(prompt: string, domContext: string): Promise<GeneratedTourStep[]>;

  getUsage(): AIUsage;
  resetUsage(): void;
}

export { ClaudeProvider } from './claude';
export { GeminiProvider } from './gemini';
export { OpenAIProvider } from './openai';
export type { OpenAIProviderConfig } from './openai';
export { CustomProvider } from './custom';
export type { CustomProviderConfig } from './custom';
export { GuardedProvider, guardProvider } from './guard';
export type { ProviderGuardConfig } from './guard';
// Provider registry (resolveProvider, …) is exported from `@walkloom/ai/build`.
