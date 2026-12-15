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

const DEFAULT_MODEL = 'gpt-4o-mini';

/** USD per million tokens, for cost estimates. */
const PRICING: Record<string, Pricing> = {
  'gpt-4o-mini': { input: 0.15, output: 0.6 },
  'gpt-4o': { input: 2.5, output: 10 },
  'gpt-4.1-mini': { input: 0.4, output: 1.6 },
  'gpt-4.1': { input: 2, output: 8 },
};

export interface OpenAIProviderConfig extends Omit<AIProviderConfig, 'apiKey'> {
  /** API key. Omit on the server to read `OPENAI_API_KEY` from the environment. */
  apiKey?: string;
  /** Opt in to calling OpenAI directly from a browser (exposes the key). Prefer `baseUrl`. */
  dangerouslyAllowBrowser?: boolean;
  /** Request timeout in ms (default 60s). */
  timeout?: number;
}

interface OpenAIClient {
  chat: {
    completions: {
      create(params: Record<string, unknown>): Promise<{
        choices: Array<{
          finish_reason?: string | null;
          message: { content?: string | null; refusal?: string | null };
        }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      }>;
    };
  };
}

/**
 * OpenAI strict JSON schemas require every property key to appear in
 * `required`; optional properties become nullable (`[type, 'null']`) and are
 * stripped back to `undefined` after parsing.
 */
function toStrictOpenAISchema(schema: JSONSchema): JSONSchema {
  if (schema['type'] === 'object' && schema['properties']) {
    const props = schema['properties'] as Record<string, JSONSchema>;
    const req = new Set((schema['required'] as string[] | undefined) ?? []);
    const nextProps: Record<string, JSONSchema> = {};

    for (const [k, raw] of Object.entries(props)) {
      const child = toStrictOpenAISchema(raw);
      if (req.has(k)) {
        nextProps[k] = child;
      } else {
        const t = child['type'];
        const en = child['enum'] as unknown[] | undefined;
        // A nullable enum must list `null` itself, or strict mode can never emit it.
        nextProps[k] =
          typeof t === 'string'
            ? { ...child, type: [t, 'null'], ...(en ? { enum: [...en, null] } : {}) }
            : { anyOf: [child, { type: 'null' }] };
      }
    }

    return {
      ...schema,
      properties: nextProps,
      required: Object.keys(props),
      additionalProperties: false,
    };
  }
  if (schema['type'] === 'array' && schema['items']) {
    return { ...schema, items: toStrictOpenAISchema(schema['items'] as JSONSchema) };
  }
  return schema;
}

// Schemas are static (SCHEMAS), so convert each once instead of on every request.
const strictCache = new WeakMap<JSONSchema, JSONSchema>();
function strictSchema(schema: JSONSchema): JSONSchema {
  let out = strictCache.get(schema);
  if (!out) strictCache.set(schema, (out = toStrictOpenAISchema(schema)));
  return out;
}

function stripNulls<T>(value: T): T {
  if (Array.isArray(value)) return value.map(stripNulls) as unknown as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== null) out[k] = stripNulls(v);
    }
    return out as T;
  }
  return value;
}

/**
 * OpenAI provider using JSON-schema structured outputs (`strict: true`).
 * Refuses direct browser calls without a proxy `baseUrl`.
 */
export class OpenAIProvider extends StructuredProvider {
  readonly name = 'openai';
  private readonly config: OpenAIProviderConfig;
  private client: Promise<OpenAIClient> | null = null;

  constructor(config: OpenAIProviderConfig = {}) {
    super();
    this.config = { model: DEFAULT_MODEL, maxTokens: 4_096, timeout: 60_000, ...config };
  }

  protected async ask<T>(system: string, prompt: string, schema: JSONSchema): Promise<T> {
    const client = await this.getClient();
    const completion = await client.chat.completions.create({
      model: this.config.model!,
      max_tokens: this.config.maxTokens!,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: prompt },
      ],
      response_format: {
        type: 'json_schema',
        json_schema: {
          name: 'walkloom_response',
          strict: true,
          schema: strictSchema(schema),
        },
      },
    });

    this.track(
      completion.usage?.prompt_tokens ?? 0,
      completion.usage?.completion_tokens ?? 0,
      this.config.pricing ?? PRICING[this.config.model!],
    );

    const choice = completion.choices[0];
    if (!choice) throw new AIResponseError('OpenAI returned no choices.');
    if (choice.message.refusal) throw new AIRefusalError(choice.message.refusal);
    if (choice.finish_reason === 'length') {
      throw new AIResponseError('Response hit max_tokens before completing; raise `maxTokens`.');
    }

    return stripNulls(parseJSON<T>(choice.message.content ?? undefined));
  }

  private getClient(): Promise<OpenAIClient> {
    this.client ??= (async () => {
      const inBrowser = isBrowser();
      if (inBrowser && !this.config.baseUrl && !this.config.dangerouslyAllowBrowser) {
        throw new Error(
          '[WalkLoom AI] Refusing to call OpenAI directly from the browser: it would expose your API key.\n' +
            'Set `baseUrl` to your own proxy endpoint (recommended), or run AI at build time with `walkloom compile`.',
        );
      }

      let OpenAICtor: new (opts: Record<string, unknown>) => OpenAIClient;
      try {
        const mod = (await import('openai')) as unknown as {
          default?: new (opts: Record<string, unknown>) => OpenAIClient;
        };
        OpenAICtor = (mod.default ?? mod) as new (opts: Record<string, unknown>) => OpenAIClient;
      } catch {
        throw new Error(
          '[WalkLoom AI] openai package is required for the OpenAI provider.\n' +
            'Install it: npm install openai',
        );
      }

      const apiKey =
        this.config.apiKey ??
        (typeof process !== 'undefined' ? process.env.OPENAI_API_KEY : undefined);

      return new OpenAICtor({
        ...(apiKey ? { apiKey } : {}),
        ...(this.config.baseUrl ? { baseURL: this.config.baseUrl } : {}),
        timeout: this.config.timeout,
        dangerouslyAllowBrowser: inBrowser,
      });
    })();
    this.client.catch(() => (this.client = null));
    return this.client;
  }
}
