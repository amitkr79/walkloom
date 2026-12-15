import type { PersistenceConfig } from '@walkloom/core';
import { logger } from './observability.ts';

const url = (key: string) => `/api/progress/${encodeURIComponent(key)}`;

async function call(method: 'PUT' | 'DELETE', key: string, value?: string): Promise<void> {
  const res = await fetch(url(key), {
    method,
    credentials: 'same-origin',
    headers: value === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: value === undefined ? undefined : JSON.stringify({ value }),
  });
  if (!res.ok) throw new Error(`${method} progress → ${res.status}`);
}

/**
 * `PersistenceConfig.customStorage` backed by the API. The server scopes every key
 * to the signed-in tenant + user, so progress follows the user across devices and
 * never leaks between accounts sharing a browser.
 *
 * Failures never break a tour: reads fall back to "no saved progress", writes are
 * reported to the logger instead of rejecting into the engine.
 */
export const serverStorage: NonNullable<PersistenceConfig['customStorage']> = {
  async get(key) {
    try {
      const res = await fetch(url(key), { credentials: 'same-origin' });
      if (!res.ok) throw new Error(`GET progress → ${res.status}`);
      return ((await res.json()) as { value: string | null }).value;
    } catch (err) {
      logger.warn('progress read failed', { key, err });
      return null;
    }
  },
  async set(key, value) {
    await call('PUT', key, value).catch((err) =>
      logger.warn('progress write failed', { key, err }),
    );
  },
  async remove(key) {
    await call('DELETE', key).catch((err) => logger.warn('progress delete failed', { key, err }));
  },
};
