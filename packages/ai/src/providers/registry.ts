import type { AIProvider } from './index';
import { ClaudeProvider, type ClaudeProviderConfig } from './claude';
import { GeminiProvider, type GeminiProviderConfig } from './gemini';
import { OpenAIProvider, type OpenAIProviderConfig } from './openai';
import { GuardedProvider, type ProviderGuardConfig } from './guard';

export type BuiltinProviderName = 'claude' | 'gemini' | 'openai';

export interface KeyValidationResult {
  valid: boolean;
  reason?: string;
}

export interface DetectedProvider {
  name: BuiltinProviderName;
  apiKey: string;
  envVar: string;
}

export interface ResolveProviderOptions {
  /** Explicit provider name; auto-detects from environment when omitted. */
  provider?: BuiltinProviderName;
  apiKey?: string;
  model?: string;
  baseUrl?: string;
  /** Detection preference order (default `['claude', 'gemini', 'openai']`). */
  order?: BuiltinProviderName[];
  /** Override environment variables (defaults to `process.env`). */
  env?: Record<string, string | undefined>;
  /** Optional rate-limit, retry, and cost/call budget wrapper. */
  guard?: ProviderGuardConfig;
}

export interface ProviderHealth {
  ok: boolean;
  provider: string;
  latencyMs: number;
  error?: string;
}

const ENV_MAP: Record<BuiltinProviderName, string[]> = {
  claude: ['ANTHROPIC_API_KEY'],
  gemini: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'],
  openai: ['OPENAI_API_KEY'],
};

const PLACEHOLDERS = new Set(['your-api-key', 'changeme', 'test', 'xxx', 'placeholder']);

/** Validates API key structure without hitting the network. */
export function validateProviderKey(
  provider: BuiltinProviderName,
  apiKey: string | undefined,
): KeyValidationResult {
  if (!apiKey) return { valid: false, reason: 'API key is empty.' };
  const trimmed = apiKey.trim();
  if (trimmed !== apiKey || /\s/.test(trimmed)) {
    return { valid: false, reason: 'API key must not contain whitespace.' };
  }
  if (trimmed.length < 12 || PLACEHOLDERS.has(trimmed.toLowerCase())) {
    return { valid: false, reason: 'API key appears to be a placeholder or too short.' };
  }
  if (provider === 'claude' && !trimmed.startsWith('sk-ant-')) {
    return { valid: false, reason: 'Anthropic keys usually start with "sk-ant-".' };
  }
  if (provider === 'openai' && !trimmed.startsWith('sk-')) {
    return { valid: false, reason: 'OpenAI keys usually start with "sk-".' };
  }
  if (provider === 'gemini' && !trimmed.startsWith('AIza')) {
    return { valid: false, reason: 'Gemini API keys usually start with "AIza".' };
  }
  return { valid: true };
}

/** Auto-detects the first configured built-in provider from environment variables. */
export function detectProviderConfig(
  env: Record<string, string | undefined> | undefined = typeof process !== 'undefined'
    ? process.env
    : undefined,
  order: BuiltinProviderName[] = ['claude', 'gemini', 'openai'],
): DetectedProvider | null {
  if (!env) return null;
  for (const name of order) {
    for (const envVar of ENV_MAP[name]) {
      const val = env[envVar]?.trim();
      if (val) return { name, apiKey: val, envVar };
    }
  }
  return null;
}

/**
 * Instantiates a built-in provider (explicitly or via environment detection),
 * optionally wrapped with rate limits, retries, and budget limits.
 */
export function resolveProvider(options: ResolveProviderOptions = {}): AIProvider {
  const detected = options.provider ? null : detectProviderConfig(options.env, options.order);
  const name = options.provider ?? detected?.name;
  if (!name) {
    throw new Error(
      '[WalkLoom AI] No AI provider configured. Pass `provider` or set ANTHROPIC_API_KEY, GEMINI_API_KEY, or OPENAI_API_KEY.',
    );
  }

  const envKey = (() => {
    const source = options.env ?? (typeof process !== 'undefined' ? process.env : undefined);
    if (!source) return undefined;
    for (const v of ENV_MAP[name]) {
      if (source[v]) return source[v];
    }
    return undefined;
  })();

  const apiKey = options.apiKey ?? detected?.apiKey ?? envKey;
  const shared = {
    ...(apiKey ? { apiKey } : {}),
    ...(options.model ? { model: options.model } : {}),
    ...(options.baseUrl ? { baseUrl: options.baseUrl } : {}),
  };

  let instance: AIProvider;
  switch (name) {
    case 'claude':
      instance = new ClaudeProvider(shared as ClaudeProviderConfig);
      break;
    case 'gemini':
      instance = new GeminiProvider(shared as GeminiProviderConfig);
      break;
    case 'openai':
      instance = new OpenAIProvider(shared as OpenAIProviderConfig);
      break;
  }

  return options.guard ? new GuardedProvider(instance, options.guard) : instance;
}

/** Runs a minimal live probe to check provider reachability and schema output. */
export async function checkProviderHealth(
  provider: AIProvider,
  options: { timeoutMs?: number } = {},
): Promise<ProviderHealth> {
  const started = Date.now();
  const timeoutMs = options.timeoutMs ?? 15_000;

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const probe = provider.generateContent({
      stepTitle: 'Health check',
      elementDescription: 'button labeled "Save"',
      tone: 'concise',
    });
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`Health check timed out after ${timeoutMs}ms`)),
        timeoutMs,
      );
    });
    const res = await Promise.race([probe, timeout]);
    if (!res?.title && !res?.content) {
      return {
        ok: false,
        provider: provider.name,
        latencyMs: Date.now() - started,
        error: 'Empty structured response',
      };
    }
    return { ok: true, provider: provider.name, latencyMs: Date.now() - started };
  } catch (err) {
    return {
      ok: false,
      provider: provider.name,
      latencyMs: Date.now() - started,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
