import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { PROGRESS_KEY_RE } from '../shared/model.ts';
import { aiEnabled, ask } from './ai.ts';
import { HttpError, assertSameOrigin, isObject, readJson, send, str } from './http.ts';
import { USERS, clearCookie, currentUser, requireUser, sessionCookie } from './session.ts';
import { serveStatic } from './static.ts';
import { MAX_VALUE_BYTES, deleteProgress, getProgress, rateLimiter, setProgress } from './store.ts';
import { toursFor } from './tours.ts';

const PORT = Number(process.env.PORT ?? 8787);
const HOST = process.env.HOST ?? '127.0.0.1'; // put a TLS-terminating proxy in front in production
const PROD = process.env.NODE_ENV === 'production';
const aiLimit = rateLimiter(20, 60_000);

/** Structured JSON logs: one line per event, ready for any log pipeline. */
const log = (level: 'info' | 'warn' | 'error', msg: string, ctx: Record<string, unknown> = {}) =>
  console[level](JSON.stringify({ t: new Date().toISOString(), level, msg, ...ctx }));

async function api(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
  const method = req.method ?? 'GET';
  if (method !== 'GET' && method !== 'HEAD') assertSameOrigin(req);

  if (path === '/api/health') return send(res, 200, { ok: true });

  // ── Session (demo login; replace with your auth) ──
  if (path === '/api/session') {
    if (method === 'GET') return send(res, 200, { user: currentUser(req), users: USERS });
    if (method === 'POST') {
      const body = await readJson(req, 1024);
      const user = isObject(body) ? USERS.find((u) => u.id === body.userId) : undefined;
      if (!user) throw new HttpError(400, 'unknown userId');
      return send(res, 200, { user }, { 'Set-Cookie': sessionCookie(user.id) });
    }
    if (method === 'DELETE') return send(res, 204, undefined, { 'Set-Cookie': clearCookie });
  }

  const user = requireUser(req);

  // ── Tour content, scoped to the tenant (ETag lets httpSource revalidate cheaply) ──
  if (path === '/api/tours' && method === 'GET') {
    const { body, etag } = toursFor(user);
    if (req.headers['if-none-match'] === etag) return send(res, 304, undefined, { ETag: etag });
    return send(res, 200, body, { ETag: etag });
  }

  // ── Per-user progress: backs PersistenceConfig.customStorage ──
  if (path.startsWith('/api/progress/')) {
    const key = decodeURIComponent(path.slice('/api/progress/'.length));
    if (!PROGRESS_KEY_RE.test(key)) throw new HttpError(400, 'invalid key');
    if (method === 'GET') return send(res, 200, { value: getProgress(user, key) });
    if (method === 'DELETE') return (deleteProgress(user, key), send(res, 204));
    if (method === 'PUT') {
      const body = await readJson(req, MAX_VALUE_BYTES + 256);
      if (!isObject(body) || !str(body.value, MAX_VALUE_BYTES))
        throw new HttpError(400, 'expected { value }');
      JSON.parse(body.value); // the engine only ever writes JSON; reject anything else
      if (!setProgress(user, key, body.value)) throw new HttpError(429, 'too many keys');
      return send(res, 204);
    }
  }

  // ── GDPR erasure (AnalyticsReporter.forget → onForget) ──
  if (path === '/api/privacy' && method === 'DELETE') {
    deleteProgress(user);
    log('info', 'privacy.erase', { tenant: user.tenantId, user: user.id });
    return send(res, 204);
  }

  // ── Analytics sink (AnalyticsReporter endpoint; only called after consent) ──
  if (path === '/api/events' && method === 'POST') {
    const body = await readJson(req, 64 * 1024);
    if (!isObject(body) || !Array.isArray(body.events) || body.events.length > 200) {
      throw new HttpError(400, 'expected AnalyticsPayload');
    }
    for (const e of body.events) {
      if (!isObject(e) || !str(e.type, 64) || typeof e.tourId !== 'string') continue;
      // Identity comes from the session, not from the payload.
      log('info', 'analytics', {
        tenant: user.tenantId,
        user: user.id,
        session: typeof body.sessionId === 'string' ? body.sessionId.slice(0, 64) : null,
        type: e.type,
        tour: e.tourId.slice(0, 200),
        step: typeof e.stepId === 'string' ? e.stepId.slice(0, 200) : undefined,
        data: e.data,
      });
    }
    return send(res, 204);
  }

  // ── Client error reports (src/observability.ts) ──
  if (path === '/api/logs' && method === 'POST') {
    const body = await readJson(req, 16 * 1024);
    if (!isObject(body) || !str(body.message, 2000))
      throw new HttpError(400, 'expected { message }');
    const level = body.level === 'error' ? 'error' : 'warn';
    log(level, 'client', {
      tenant: user.tenantId,
      user: user.id,
      message: body.message,
      context: body.context,
    });
    return send(res, 204);
  }

  // ── AI navigator escalation (key stays server-side) ──
  if (path === '/api/ai/status' && method === 'GET') return send(res, 200, { enabled: aiEnabled });
  if (path === '/api/ai/ask' && method === 'POST') {
    if (!aiLimit(user)) throw new HttpError(429, 'slow down');
    return send(res, 200, await ask(await readJson(req, 32 * 1024), user));
  }

  throw new HttpError(404, 'not found');
}

const server = createServer((req, res) => {
  const path = new URL(req.url ?? '/', 'http://x').pathname;
  const handle = path.startsWith('/api/')
    ? api(req, res, path)
    : PROD
      ? serveStatic(req, res)
      : Promise.resolve(send(res, 404, { error: 'use the Vite dev server (pnpm dev)' }));

  handle.catch((err: unknown) => {
    if (res.headersSent) return res.destroy();
    if (err instanceof HttpError) return send(res, err.status, { error: err.message });
    if (err instanceof SyntaxError) return send(res, 400, { error: 'invalid JSON' });
    log('error', 'unhandled', { path, error: err instanceof Error ? err.message : String(err) });
    send(res, 500, { error: 'internal error' });
  });
});

server.requestTimeout = 30_000;
server.headersTimeout = 10_000;
server.listen(PORT, HOST, () =>
  log('info', 'listening', { url: `http://${HOST}:${PORT}`, prod: PROD, ai: aiEnabled }),
);

const shutdown = () => server.close(() => process.exit(0));
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
