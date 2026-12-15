import type { User } from '../shared/model.ts';

/**
 * Per-tenant, per-user tour progress. In-memory for the demo: swap the three
 * functions for your database (one row per tenant/user/key, value as JSON text).
 * The key space is scoped by the *server-verified* user, so a browser can only
 * ever read or write its own progress.
 */
const progress = new Map<string, Map<string, string>>();
const MAX_KEYS_PER_USER = 200;
export const MAX_VALUE_BYTES = 8 * 1024;

const scope = (u: User) => `${u.tenantId}/${u.id}`;

export function getProgress(user: User, key: string): string | null {
  return progress.get(scope(user))?.get(key) ?? null;
}

export function setProgress(user: User, key: string, value: string): boolean {
  let bucket = progress.get(scope(user));
  if (!bucket) progress.set(scope(user), (bucket = new Map()));
  if (!bucket.has(key) && bucket.size >= MAX_KEYS_PER_USER) return false;
  bucket.set(key, value);
  return true;
}

export function deleteProgress(user: User, key?: string): void {
  if (key === undefined) progress.delete(scope(user));
  else progress.get(scope(user))?.delete(key);
}

/** Fixed-window per-user rate limiter (e.g. for the paid AI endpoint). */
export function rateLimiter(limit: number, windowMs: number) {
  const hits = new Map<string, { count: number; resetAt: number }>();
  return (user: User): boolean => {
    const now = Date.now();
    const k = scope(user);
    const entry = hits.get(k);
    if (!entry || entry.resetAt <= now) {
      if (hits.size > 10_000) hits.clear(); // bound memory under abuse
      hits.set(k, { count: 1, resetAt: now + windowMs });
      return true;
    }
    return ++entry.count <= limit;
  };
}
