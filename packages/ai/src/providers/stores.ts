import type { SpendStore, SpendTotals } from './spend';

// ---------------------------------------------------------------------------
// Redis spend store
// ---------------------------------------------------------------------------

/**
 * Minimal Redis client interface. Compatible with ioredis, node-redis (`redis`),
 * Upstash `@upstash/redis`, and any other client that exposes `eval`.
 */
export interface RedisLike {
  eval(script: string, numkeys: number, ...args: (string | number)[]): Promise<unknown>;
}

/**
 * Lua: atomically HINCRBYFLOAT cost and HINCRBY calls, then PEXPIRE.
 * Returns [newCost (string), newCalls (integer)].
 *
 * Built on first use so importing this module costs nothing.
 */
let redisScript: string | undefined;
function getRedisScript(): string {
  return (redisScript ??= [
    'local key = KEYS[1]',
    'local cost = tonumber(ARGV[1])',
    'local calls = tonumber(ARGV[2])',
    'local ttl = tonumber(ARGV[3])',
    "local newCost = tonumber(redis.call('HINCRBYFLOAT', key, 'cost', cost))",
    "local newCalls = tonumber(redis.call('HINCRBY', key, 'calls', calls))",
    "redis.call('PEXPIRE', key, ttl)",
    'return {tostring(newCost), newCalls}',
  ].join('\n'));
}

/**
 * Shared `SpendStore` backed by Redis. All increments are atomic via a Lua
 * script, so it is safe across multiple server processes and regions.
 *
 * @example
 * ```ts
 * import Redis from 'ioredis';
 * import { createSpendLimiter } from '@walkloom/ai';
 * import { redisSpendStore } from '@walkloom/ai/providers/stores';
 *
 * const redis = new Redis(process.env.REDIS_URL);
 * const limiter = createSpendLimiter({
 *   limits: { tenant: { maxCostUsd: 5, windowMs: 86_400_000 } },
 *   store: redisSpendStore(redis),
 * });
 * ```
 */
export function redisSpendStore(client: RedisLike, prefix = 'walkloom:spend:'): SpendStore {
  return {
    async add(key: string, delta: SpendTotals, ttlMs: number): Promise<SpendTotals> {
      const result = (await client.eval(
        getRedisScript(),
        1,
        prefix + key,
        delta.costUsd,
        delta.calls,
        ttlMs,
      )) as [string, number];

      return {
        costUsd: parseFloat(result[0]) || 0,
        calls: Number(result[1]) || 0,
      };
    },
  };
}

// ---------------------------------------------------------------------------
// Cloudflare KV spend store
// ---------------------------------------------------------------------------

/**
 * Minimal Cloudflare KV namespace interface. Compatible with the global
 * `KVNamespace` type in `@cloudflare/workers-types`.
 */
export interface KVNamespaceLike {
  get(key: string, type: 'json'): Promise<unknown>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
}

/**
 * Shared `SpendStore` backed by Cloudflare KV. Use this in Workers / Pages
 * Functions where Redis is not available.
 *
 * **Note:** Cloudflare KV does not support atomic compare-and-swap, so
 * concurrent requests within the same millisecond window may under-count.
 * For strict enforcement pair this with a Durable Object mutex, or accept
 * ~1–2 % over-spend at the boundary.
 *
 * @example
 * ```ts
 * // wrangler.toml: [[kv_namespaces]] binding = "SPEND_KV" ...
 * import { createSpendLimiter } from '@walkloom/ai';
 * import { kvSpendStore } from '@walkloom/ai/providers/stores';
 *
 * export default {
 *   async fetch(req, env) {
 *     const limiter = createSpendLimiter({
 *       limits: { tenant: { maxCostUsd: 5 } },
 *       store: kvSpendStore(env.SPEND_KV),
 *     });
 *     // ...
 *   },
 * };
 * ```
 */
export function kvSpendStore(namespace: KVNamespaceLike): SpendStore {
  return {
    async add(key: string, delta: SpendTotals, ttlMs: number): Promise<SpendTotals> {
      const existing = (await namespace.get(key, 'json')) as SpendTotals | null;
      const next: SpendTotals = {
        costUsd: (existing?.costUsd ?? 0) + delta.costUsd,
        calls: (existing?.calls ?? 0) + delta.calls,
      };
      await namespace.put(key, JSON.stringify(next), {
        expirationTtl: Math.max(1, Math.ceil(ttlMs / 1000)),
      });
      return next;
    },
  };
}
