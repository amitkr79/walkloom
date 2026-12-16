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
  /**
   * How to request structured output.
   * - `'strict'` (default): `json_schema` with `strict: true`. Most reliable but
   *   requires the model to support it (gpt-4o, gpt-4.1, gpt-4o-mini and later).
   * - `'json_object'`: `response_format: { type: 'json_object' }`. Works on older
   *   models (gpt-3.5-turbo, many Ollama/Groq endpoints) but the schema is only
   *   embedded as a prompt hint, not enforced by the API.
   * - `'none'`: No `response_format` at all. Use for models that don't accept that
   *   parameter (some Ollama and vLLM endpoints). Schema is embedded as a prompt
   *   hint and the response is expected to be a bare JSON object.
   */
  structuredOutput?: 'strict' | 'json_object' | 'none';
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

// Minimal shape for a streaming chunk from the OpenAI SDK.
interface OpenAIStreamChunk {
  choices: Array<{ delta: { content?: string | null }; finish_reason?: string | null }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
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

/** Minimal JSON schema summary for embedding in a prompt hint. */
function schemaHint(schema: JSONSchema): string {
  try {
    return JSON.stringify(schema, null, 2);
  } catch {
    return '';
  }
}

function buildParams(
  config: OpenAIProviderConfig,
  system: string,
  prompt: string,
  schema: JSONSchema,
  extra?: Record<string, unknown>,
): Record<string, unknown> {
  const mode = config.structuredOutput ?? 'strict';
  const systemWithHint =
    mode !== 'strict'
      ? `${system}\n\nRespond with valid JSON matching this schema:\n${schemaHint(schema)}`
      : system;

  const params: Record<string, unknown> = {
    model: config.model!,
    max_tokens: config.maxTokens!,
    messages: [
      { role: 'system', content: systemWithHint },
      { role: 'user', content: prompt },
    ],
    ...extra,
  };

  if (mode === 'strict') {
    params['response_format'] = {
      type: 'json_schema',
      json_schema: {
        name: 'walkloom_response',
        strict: true,
        schema: strictSchema(schema),
      },
    };
  } else if (mode === 'json_object') {
    params['response_format'] = { type: 'json_object' };
  }

  return params;
}

/**
 * OpenAI provider. Defaults to strict JSON-schema structured outputs.
 * Set `structuredOutput: 'json_object'` or `'none'` for compatibility with
 * older models, Groq, Ollama, vLLM and other OpenAI-compatible endpoints.
 */
export class OpenAIProvider extends StructuredProvider {
  readonly name = 'openai';
  private readonly config: OpenAIProviderConfig;
  private client: Promise<OpenAIClient> | null = null;

  constructor(config: OpenAIProviderConfig = {}) {
    super();
    this.config = {
      model: DEFAULT_MODEL,
      maxTokens: 4_096,
      timeout: 60_000,
      structuredOutput: 'strict',
      ...config,
    };
  }

  protected async ask<T>(system: string, prompt: string, schema: JSONSchema): Promise<T> {
    const client = await this.getClient();
    const mode = this.config.structuredOutput ?? 'strict';
    const completion = await client.chat.completions.create(
      buildParams(this.config, system, prompt, schema),
    );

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

    const parsed = parseJSON<T>(choice.message.content ?? undefined);
    return mode === 'strict' ? stripNulls(parsed) : parsed;
  }

  protected async askStream(
    system: string,
    prompt: string,
    schema: JSONSchema,
    onText: (delta: string) => void,
  ): Promise<string> {
    const client = await this.getClient();
    const streamClient = client as unknown as {
      chat: {
        completions: {
          create(
            params: Record<string, unknown>,
          ): Promise<
            AsyncIterable<OpenAIStreamChunk> & {
              finalUsage?: () => Promise<{ prompt_tokens?: number; completion_tokens?: number }>;
            }
          >;
        };
      };
    };

    const stream = await streamClient.chat.completions.create(
      buildParams(this.config, system, prompt, schema, {
        stream: true,
        stream_options: { include_usage: true },
      }),
    );

    let text = '';
    let inputTokens = 0;
    let outputTokens = 0;

    for await (const chunk of stream) {
      const delta = chunk.choices[0]?.delta?.content;
      if (delta) {
        onText(delta);
        text += delta;
      }
      if (chunk.usage) {
        inputTokens = chunk.usage.prompt_tokens ?? 0;
        outputTokens = chunk.usage.completion_tokens ?? 0;
      }
    }

    this.track(inputTokens, outputTokens, this.config.pricing ?? PRICING[this.config.model!]);
    return text;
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
