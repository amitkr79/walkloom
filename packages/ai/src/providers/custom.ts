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
import { SCHEMAS, SYSTEM, parseJSON, type JSONSchema } from './base';

export interface CustomProviderConfig {
  name?: string;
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
    return this.cfg.complete(system, prompt, schema);
  }
}
