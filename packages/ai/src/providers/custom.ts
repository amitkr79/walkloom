import type {
  AIProvider,
  AITargetResult,
  AIUsage,
  ContentContext,
  GeneratedContent,
  GeneratedTourStep,
  UserClassification,
  UserSignal,
} from './index';
import { SCHEMAS, SYSTEM, parseJSON, type JSONSchema, type Pricing } from './base';

export interface CustomProviderConfig {
  name?: string;
  /**
   * USD per million tokens. Used to estimate cost from string lengths when the
   * custom handlers don't report token counts. For exact tracking, call
   * `provider.addUsage(inputTokens, outputTokens)` from your handlers.
   */
  pricing?: Pricing;
  /** Generic structured/text completion fallback used when task-specific handlers are omitted. */
  complete?: (system: string, prompt: string, schema?: JSONSchema) => Promise<string>;
  findElement?: (description: string, domContext: string) => Promise<AITargetResult>;
  generateContent?: (context: ContentContext) => Promise<GeneratedContent>;
  classifyUser?: (signals: UserSignal[]) => Promise<UserClassification>;
  generateTour?: (prompt: string, domContext: string) => Promise<GeneratedTourStep[]>;
  embed?: (texts: string[]) => Promise<Float32Array[]>;
}

/**
 * Bring-your-own-LLM adapter. Supply either task-specific handlers or a single
 * `complete(system, prompt, schema)` function that returns JSON matching the prompt.
 */
export class CustomProvider implements AIProvider {
  readonly name: string;
  private readonly cfg: CustomProviderConfig;
  private usage: AIUsage = { inputTokens: 0, outputTokens: 0, totalCost: 0, callCount: 0 };

  constructor(config: CustomProviderConfig) {
    this.name = config.name ?? 'custom';
    this.cfg = config;
  }

  async findElement(description: string, domContext: string): Promise<AITargetResult> {
    this.usage.callCount++;
    if (this.cfg.findElement) return this.cfg.findElement(description, domContext);
    const raw = await this.invoke(
      SYSTEM.target,
      `<dom>\n${domContext}\n</dom>\n\nFind: ${JSON.stringify(description)}`,
      SCHEMAS.target,
    );
    return parseJSON<AITargetResult>(raw);
  }

  async generateContent(context: ContentContext): Promise<GeneratedContent> {
    this.usage.callCount++;
    if (this.cfg.generateContent) return this.cfg.generateContent(context);
    const lines = Object.entries(context)
      .filter(([, v]) => v !== undefined && v !== '')
      .map(([k, v]) => `${k}: ${JSON.stringify(v)}`);
    const raw = await this.invoke(SYSTEM.content, lines.join('\n'), SCHEMAS.content);
    return parseJSON<GeneratedContent>(raw);
  }

  async classifyUser(signals: UserSignal[]): Promise<UserClassification> {
    this.usage.callCount++;
    if (this.cfg.classifyUser) return this.cfg.classifyUser(signals);
    const summary = signals
      .map(
        (s) =>
          `[${s.type}] step=${s.stepIndex ?? '?'} value=${JSON.stringify(s.value)} t=${s.timestamp}`,
      )
      .join('\n');
    const raw = await this.invoke(SYSTEM.classify, `Signals:\n${summary}`, SCHEMAS.classify);
    return parseJSON<UserClassification>(raw);
  }

  async generateTour(prompt: string, domContext: string): Promise<GeneratedTourStep[]> {
    this.usage.callCount++;
    if (this.cfg.generateTour) return this.cfg.generateTour(prompt, domContext);
    const raw = await this.invoke(
      SYSTEM.tour,
      `<dom>\n${domContext}\n</dom>\n\nRequest: ${JSON.stringify(prompt)}`,
      SCHEMAS.tour,
    );
    const parsed = parseJSON<{ steps: GeneratedTourStep[] }>(raw);
    return parsed.steps;
  }

  embed(texts: string[]): Promise<Float32Array[]> {
    if (!this.cfg.embed) {
      return Promise.reject(new Error(`[WalkLoom AI] "${this.name}" does not support embed().`));
    }
    this.usage.callCount++;
    return this.cfg.embed(texts);
  }

  /**
   * Report actual token counts from a custom handler (e.g. from the provider
   * API's usage object). Call this inside your `complete`, `findElement`, etc.
   * handlers to get accurate cost tracking and spend-limiter enforcement.
   */
  addUsage(inputTokens: number, outputTokens: number): void {
    this.usage.inputTokens += inputTokens;
    this.usage.outputTokens += outputTokens;
    if (this.cfg.pricing) {
      this.usage.totalCost +=
        (inputTokens * this.cfg.pricing.input + outputTokens * this.cfg.pricing.output) / 1_000_000;
    }
  }

  getUsage(): AIUsage {
    return { ...this.usage };
  }

  resetUsage(): void {
    this.usage = { inputTokens: 0, outputTokens: 0, totalCost: 0, callCount: 0 };
  }

  private async invoke(system: string, prompt: string, schema: JSONSchema): Promise<string> {
    if (!this.cfg.complete) {
      throw new Error(
        `[WalkLoom AI] CustomProvider "${this.name}" requires either complete() or task handlers.`,
      );
    }
    const result = await this.cfg.complete(system, prompt, schema);
    // Estimate cost from string lengths when pricing is configured (4 chars ≈ 1 token).
    if (this.cfg.pricing) {
      const inTokens = Math.round((system.length + prompt.length) / 4);
      const outTokens = Math.round(result.length / 4);
      this.usage.inputTokens += inTokens;
      this.usage.outputTokens += outTokens;
      this.usage.totalCost +=
        (inTokens * this.cfg.pricing.input + outTokens * this.cfg.pricing.output) / 1_000_000;
    }
    return result;
  }
}
