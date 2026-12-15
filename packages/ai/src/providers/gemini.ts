import type { GoogleGenAI } from '@google/genai';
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

/**
 * Default model: the fast, low-cost stable Gemini model. Tour copy and
 * element targeting are short structured tasks. Override with `config.model`
 * (e.g. `gemini-4-hydrogen` for harder reasoning).
 */
const DEFAULT_MODEL = 'gemini-3.5-flash-lite';

/** USD per million tokens (paid Standard tier), for cost estimates. */
const PRICING: Record<string, Pricing> = {
  'gemini-3.5-flash-lite': { input: 0.3, output: 2.5 },
  'gemini-4-hydrogen': { input: 1.5, output: 7.5 },
};

export interface GeminiProviderConfig extends Omit<AIProviderConfig, 'apiKey'> {
  /** API key. Omit on the server to read `GEMINI_API_KEY` from the environment. */
  apiKey?: string;
  /** Opt in to calling Google directly from a browser with `apiKey` (exposes the key). Prefer `baseUrl`. */
  dangerouslyAllowBrowser?: boolean;
  /** Request timeout in ms (default 60s). */
  timeout?: number;
}

/**
 * Gemini provider using the Interactions API with JSON-schema structured
 * output. Requests are not stored (`store: false`), since prompts contain
 * page content.
 */
export class GeminiProvider extends StructuredProvider {
  readonly name = 'gemini';
  private readonly config: GeminiProviderConfig;
  private client: Promise<GoogleGenAI> | null = null;

  constructor(config: GeminiProviderConfig = {}) {
    super();
    this.config = { model: DEFAULT_MODEL, maxTokens: 8_192, timeout: 60_000, ...config };
  }

  protected async ask<T>(system: string, prompt: string, schema: JSONSchema): Promise<T> {
    const ai = await this.getClient();
    const interaction = await ai.interactions.create({
      model: this.config.model!,
      input: prompt,
      system_instruction: system,
      response_format: { type: 'text', mime_type: 'application/json', schema },
      generation_config: { max_output_tokens: this.config.maxTokens },
      store: false,
    });

    this.track(
      interaction.usage?.total_input_tokens ?? 0,
      interaction.usage?.total_output_tokens ?? 0,
      this.config.pricing ?? PRICING[this.config.model!],
    );

    switch (interaction.status) {
      case 'completed':
        return parseJSON<T>(interaction.output_text);
      case 'incomplete':
        throw new AIResponseError('Response was cut off before completing; raise `maxTokens`.');
      case 'failed':
        // Safety/policy blocks surface as a failed interaction without usable output.
        if (!interaction.output_text) throw new AIRefusalError(null);
        throw new AIResponseError('The interaction failed.');
      default:
        throw new AIResponseError(`Unexpected interaction status "${interaction.status}".`);
    }
  }

  private getClient(): Promise<GoogleGenAI> {
    this.client ??= (async () => {
      if (isBrowser() && !this.config.baseUrl && !this.config.dangerouslyAllowBrowser) {
        throw new Error(
          '[WalkLoom AI] Refusing to call Gemini directly from the browser: it would expose your API key.\n' +
            'Set `baseUrl` to your own proxy endpoint (recommended), or run AI at build time with `walkloom compile`.',
        );
      }

      let mod: { GoogleGenAI: typeof GoogleGenAI };
      try {
        mod = await import('@google/genai');
      } catch {
        throw new Error(
          '[WalkLoom AI] The Gemini provider needs @google/genai: npm install @google/genai',
        );
      }
      const apiKey =
        this.config.apiKey ??
        (typeof process !== 'undefined' ? process.env.GEMINI_API_KEY : undefined);
      return new mod.GoogleGenAI({
        ...(apiKey ? { apiKey } : {}),
        httpOptions: {
          timeout: this.config.timeout,
          ...(this.config.baseUrl ? { baseUrl: this.config.baseUrl } : {}),
        },
      });
    })();
    this.client.catch(() => (this.client = null));
    return this.client;
  }
}
