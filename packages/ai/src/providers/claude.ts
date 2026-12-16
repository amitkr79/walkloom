import type Anthropic from '@anthropic-ai/sdk';
import type { AIProviderConfig } from './index';
import {
  StructuredProvider,
  AIRefusalError,
  AIResponseError,
  isBrowser,
  parseJSON,
  type JSONSchema,
  type Pricing,
} from './base';

/** Default model. Override with `config.model`. */
const DEFAULT_MODEL = 'claude-opus-5-5';

/** USD per million tokens, for cost estimates. Unknown models report tokens only. */
const PRICING: Record<string, Pricing> = {
  'claude-opus-5-5': { input: 4, output: 20 },
  'claude-sonnet-5-5': { input: 2, output: 10 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5 },
};

export interface ClaudeProviderConfig extends Omit<AIProviderConfig, 'apiKey'> {
  /**
   * API key. Omit on the server to use the SDK's standard credential lookup
   * (`ANTHROPIC_API_KEY`, `ant auth login`, …). Never ship a real key to browsers.
   */
  apiKey?: string;
  /**
   * Opt in to calling Anthropic directly from a browser with `apiKey`. This
   * exposes the key to every visitor; prefer `baseUrl` pointing at your own
   * proxy, which keeps the key server-side.
   */
  dangerouslyAllowBrowser?: boolean;
  /** Reasoning depth; tour copy and targeting are simple, so `low` is the default. */
  effort?: 'low' | 'medium' | 'high';
}

// Minimal shapes for the streaming events we consume.
interface AnthropicStreamEvent {
  type: string;
  delta?: { type?: string; text?: string };
  message?: { usage?: { input_tokens?: number } };
  usage?: { output_tokens?: number };
}

/**
 * Claude provider. Uses structured outputs, so every response is schema-valid
 * JSON, and server-side refusal fallback. Retries on 429/5xx are handled by
 * the SDK (`maxRetries`, default 2).
 */
export class ClaudeProvider extends StructuredProvider {
  readonly name = 'claude';
  private readonly config: ClaudeProviderConfig;
  private client: Promise<Anthropic> | null = null;

  constructor(config: ClaudeProviderConfig = {}) {
    super();
    this.config = { model: DEFAULT_MODEL, maxTokens: 16_000, effort: 'low', ...config };
  }

  protected async ask<T>(system: string, prompt: string, schema: JSONSchema): Promise<T> {
    const client = await this.getClient();
    const response = await client.beta.messages.create({
      model: this.config.model!,
      max_tokens: this.config.maxTokens!,
      system,
      messages: [{ role: 'user', content: prompt }],
      output_config: {
        effort: this.config.effort,
        format: { type: 'json_schema', schema },
      },
      // On a policy decline, the API re-runs the request on a suitable fallback model.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    } as Parameters<typeof client.beta.messages.create>[0]);

    // Estimated at the requested model's list price; fallback turns may bill differently.
    this.track(
      (response as { usage?: { input_tokens?: number } }).usage?.input_tokens ?? 0,
      (response as { usage?: { output_tokens?: number } }).usage?.output_tokens ?? 0,
      this.config.pricing ?? PRICING[this.config.model!],
    );

    if ((response as { stop_reason?: string }).stop_reason === 'refusal') {
      throw new AIRefusalError(
        (response as { stop_details?: { category?: string | null } }).stop_details?.category ??
          null,
      );
    }
    if ((response as { stop_reason?: string }).stop_reason === 'max_tokens') {
      throw new AIResponseError('Response hit max_tokens before completing; raise `maxTokens`.');
    }
    return parseJSON<T>(
      (response as { content: Array<{ type: string; text?: string }> }).content
        .flatMap((block) => (block.type === 'text' ? [block.text ?? ''] : []))
        .join(''),
    );
  }

  protected async askStream(
    system: string,
    prompt: string,
    schema: JSONSchema,
    onText: (delta: string) => void,
  ): Promise<string> {
    const client = await this.getClient();
    // Use the streaming variant: pass stream:true and iterate events.
    const stream = await (
      client.beta.messages as unknown as {
        create(params: Record<string, unknown>): Promise<AsyncIterable<AnthropicStreamEvent>>;
      }
    ).create({
      model: this.config.model!,
      max_tokens: this.config.maxTokens!,
      system,
      messages: [{ role: 'user', content: prompt }],
      output_config: {
        effort: this.config.effort,
        format: { type: 'json_schema', schema },
      },
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      stream: true,
    });

    let text = '';
    let inputTokens = 0;
    let outputTokens = 0;

    for await (const event of stream) {
      if (
        event.type === 'content_block_delta' &&
        event.delta?.type === 'text_delta' &&
        event.delta.text
      ) {
        onText(event.delta.text);
        text += event.delta.text;
      } else if (event.type === 'message_start') {
        inputTokens = event.message?.usage?.input_tokens ?? 0;
      } else if (event.type === 'message_delta') {
        outputTokens = event.usage?.output_tokens ?? 0;
      }
    }

    this.track(inputTokens, outputTokens, this.config.pricing ?? PRICING[this.config.model!]);
    return text;
  }

  private getClient(): Promise<Anthropic> {
    this.client ??= (async () => {
      const inBrowser = isBrowser();
      if (inBrowser && !this.config.baseUrl && !this.config.dangerouslyAllowBrowser) {
        throw new Error(
          '[WalkLoom AI] Refusing to call Anthropic directly from the browser: it would expose your API key.\n' +
            'Set `baseUrl` to your own proxy endpoint (recommended), or run AI at build time with `walkloom compile`.',
        );
      }

      let mod: { default: typeof Anthropic };
      try {
        mod = await import('@anthropic-ai/sdk');
      } catch {
        throw new Error(
          '[WalkLoom AI] The Claude provider needs @anthropic-ai/sdk: npm install @anthropic-ai/sdk',
        );
      }
      return new mod.default({
        ...(this.config.apiKey ? { apiKey: this.config.apiKey } : {}),
        ...(this.config.baseUrl ? { baseURL: this.config.baseUrl } : {}),
        // A proxy holds the key server-side, so the browser carries no secret.
        dangerouslyAllowBrowser: inBrowser,
      });
    })();
    // Let a failed initialization be retried on the next call.
    this.client.catch(() => (this.client = null));
    return this.client;
  }
}
