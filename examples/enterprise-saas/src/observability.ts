import type { WalkLoomEngine } from '@walkloom/core';
import { api } from './api.ts';

type Level = 'warn' | 'error';
const sent = new Map<string, number>();
const DEDUPE_MS = 60_000;

function emit(level: Level, message: string, context: Record<string, unknown> = {}): void {
  const ctx = Object.fromEntries(
    Object.entries(context).map(([k, v]) => [k, v instanceof Error ? v.message : v]),
  );
  console[level](`[app] ${message}`, ctx);
  // Forward to the backend (→ your log pipeline / Sentry), deduped so a broken
  // selector on a hot page can't flood it.
  const key = `${level}:${message}:${JSON.stringify(ctx)}`;
  const now = Date.now();
  if ((sent.get(key) ?? 0) > now - DEDUPE_MS) return;
  if (sent.size > 500) sent.clear();
  sent.set(key, now);
  void api.log(level, message, ctx).catch(() => {});
}

export const logger = {
  warn: (message: string, context?: Record<string, unknown>) => emit('warn', message, context),
  error: (message: string, context?: Record<string, unknown>) => emit('error', message, context),
};

/** Forwards a tour's failures to the logger. Returns an unsubscribe function. */
export function observe(engine: WalkLoomEngine): () => void {
  const tourId = engine.getState().id;
  const offs = [
    engine.on('tour:error', ({ error, context }) =>
      logger.error('tour error', { tourId, error, ...context }),
    ),
    // The usual production failure: a deploy renamed or removed an anchor.
    engine.on('target:not-found', ({ stepId, config }) =>
      logger.warn('tour target missing', {
        tourId,
        stepId,
        target: typeof config === 'string' ? config : JSON.stringify(config),
      }),
    ),
    engine.on('step:action-timeout', ({ stepId }) =>
      logger.warn('step action timed out', { tourId, stepId }),
    ),
  ];
  return () => offs.forEach((off) => off());
}
