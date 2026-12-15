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
import { AIBudgetExceededError, AIRateLimitError, AIRefusalError } from './base';

export interface ProviderGuardConfig {
  /** Maximum calls allowed per minute (token bucket). Omit for unlimited. */
  maxCallsPerMinute?: number;
  /** Max time (ms) to wait for a rate-limit token before failing (default 10_000). */
  rateLimitTimeoutMs?: number;
  /** Max retries on transient 429/5xx/network errors (default 2). */
  maxRetries?: number;
  /** Initial retry delay in ms (default 250). */
  baseRetryDelayMs?: number;
  /** Upper bound for retry backoff in ms (default 8_000). */
  maxRetryDelayMs?: number;
  /** Hard cap on estimated spend in USD. */
  maxCostUsd?: number;
  /** Hard cap on total provider invocations. */
  maxCalls?: number;
  /** Fired whenever provider usage changes. */
  onUsageUpdate?: (usage: AIUsage) => void;
  /** Fired when a budget cap blocks a call. */
  onBudgetExceeded?: (usage: AIUsage) => void;
}

function isRetryable(err: unknown): boolean {
  if (err instanceof AIRefusalError || err instanceof AIBudgetExceededError) return false;
  if (!err || typeof err !== 'object') return true;

  const status =
    (err as { status?: number; statusCode?: number }).status ??
    (err as { statusCode?: number }).statusCode;
  if (typeof status === 'number') {
    return status === 429 || status >= 500;
  }
  const msg = err instanceof Error ? err.message.toLowerCase() : '';
  if (msg.includes('api key') || msg.includes('unauthorized') || msg.includes('forbidden')) {
    return false;
  }
  // Match specific phrases: a bare 'rate' would also match "generate", "separate", ...
  return (
    msg.includes('429') ||
    msg.includes('rate limit') ||
    msg.includes('rate-limit') ||
    msg.includes('too many requests') ||
    msg.includes('timeout') ||
    msg.includes('network') ||
    msg.includes('503') ||
    msg.includes('502')
  );
}

/**
 * Token-bucket rate limiter + jittered exponential backoff + cost/call budget
 * decorator around any `AIProvider`.
 */
export class GuardedProvider implements AIProvider {
  readonly name: string;
  private readonly cfg: Required<
    Pick<
      ProviderGuardConfig,
      'rateLimitTimeoutMs' | 'maxRetries' | 'baseRetryDelayMs' | 'maxRetryDelayMs'
    >
  > &
    ProviderGuardConfig;

  private tokens: number;
  private lastRefill: number;
  private localCalls = 0;

  constructor(
    private readonly inner: AIProvider,
    config: ProviderGuardConfig = {},
  ) {
    this.name = inner.name;
    this.cfg = {
      rateLimitTimeoutMs: 10_000,
      maxRetries: 2,
      baseRetryDelayMs: 250,
      maxRetryDelayMs: 8_000,
      ...config,
    };
    this.tokens = config.maxCallsPerMinute ?? Infinity;
    this.lastRefill = Date.now();
  }

  findElement(description: string, domContext: string): Promise<AITargetResult> {
    return this.execute(() => this.inner.findElement(description, domContext));
  }

  generateContent(context: ContentContext): Promise<GeneratedContent> {
    return this.execute(() => this.inner.generateContent(context));
  }

  classifyUser(signals: UserSignal[]): Promise<UserClassification> {
    return this.execute(() => this.inner.classifyUser(signals));
  }

  generateTour(prompt: string, domContext: string): Promise<GeneratedTourStep[]> {
    if (!this.inner.generateTour) {
      return Promise.reject(
        new Error(`[WalkLoom AI] Provider "${this.inner.name}" does not support generateTour().`),
      );
    }
    return this.execute(() => this.inner.generateTour!(prompt, domContext));
  }

  getUsage(): AIUsage {
    return this.inner.getUsage();
  }

  resetUsage(): void {
    this.localCalls = 0;
    this.inner.resetUsage();
  }

  private checkBudget(): void {
    const usage = this.inner.getUsage();
    const calls = Math.max(usage.callCount, this.localCalls);
    if (
      (this.cfg.maxCostUsd !== undefined && usage.totalCost >= this.cfg.maxCostUsd) ||
      (this.cfg.maxCalls !== undefined && calls >= this.cfg.maxCalls)
    ) {
      this.cfg.onBudgetExceeded?.(usage);
      throw new AIBudgetExceededError(
        usage.totalCost,
        this.cfg.maxCostUsd ?? Infinity,
        calls,
        this.cfg.maxCalls,
      );
    }
  }

  private async acquireToken(): Promise<void> {
    const rpm = this.cfg.maxCallsPerMinute;
    if (!rpm || !Number.isFinite(rpm)) return;

    const ratePerMs = rpm / 60_000;
    const deadline = Date.now() + this.cfg.rateLimitTimeoutMs;

    while (true) {
      const now = Date.now();
      const elapsed = now - this.lastRefill;
      if (elapsed > 0) {
        this.tokens = Math.min(rpm, this.tokens + elapsed * ratePerMs);
        this.lastRefill = now;
      }
      if (this.tokens >= 1) {
        this.tokens -= 1;
        return;
      }
      const waitMs = Math.ceil((1 - this.tokens) / ratePerMs);
      if (now + waitMs > deadline) {
        throw new AIRateLimitError(`Timed out waiting for rate-limit slot (${rpm} req/min).`);
      }
      await new Promise((r) => setTimeout(r, Math.min(waitMs, 250)));
    }
  }

  private async execute<T>(fn: () => Promise<T>): Promise<T> {
    this.checkBudget();
    await this.acquireToken();

    let attempt = 0;
    while (true) {
      try {
        this.localCalls++;
        const out = await fn();
        this.cfg.onUsageUpdate?.(this.inner.getUsage());
        return out;
      } catch (err) {
        if (attempt >= this.cfg.maxRetries || !isRetryable(err)) {
          throw err;
        }
        const cap = Math.min(this.cfg.maxRetryDelayMs, this.cfg.baseRetryDelayMs * 2 ** attempt);
        const delay = Math.floor(Math.random() * cap);
        attempt++;
        await new Promise((r) => setTimeout(r, delay));
      }
    }
  }
}

export function guardProvider(provider: AIProvider, config?: ProviderGuardConfig): GuardedProvider {
  return new GuardedProvider(provider, config);
}
