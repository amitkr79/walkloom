import type { IncomingMessage, ServerResponse } from 'node:http';

export class HttpError extends Error {
  // A plain field, not a parameter property: Node's type stripping can't run those.
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'Cross-Origin-Opener-Policy': 'same-origin',
} as const;

export function send(
  res: ServerResponse,
  status: number,
  body?: unknown,
  headers: Record<string, string> = {},
): void {
  const payload = body === undefined ? '' : JSON.stringify(body);
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Cache-Control': 'no-store',
    ...(payload ? { 'Content-Type': 'application/json; charset=utf-8' } : {}),
    ...headers,
  });
  res.end(payload);
}

/**
 * Reads a JSON body with a hard size cap. `text/plain` is accepted too because
 * `navigator.sendBeacon` (analytics unload flush) cannot set a JSON content type.
 */
export async function readJson(req: IncomingMessage, maxBytes: number): Promise<unknown> {
  const type = (req.headers['content-type'] ?? '').split(';')[0]!.trim();
  if (type !== 'application/json' && type !== 'text/plain') {
    throw new HttpError(415, 'expected application/json');
  }
  const declared = Number(req.headers['content-length'] ?? 0);
  if (declared > maxBytes) throw new HttpError(413, 'body too large');

  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > maxBytes) throw new HttpError(413, 'body too large');
    chunks.push(chunk as Buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'invalid JSON');
  }
}

/**
 * CSRF guard for state-changing requests: the session cookie is SameSite=Lax and
 * we additionally require the browser's Origin (always sent on cross-site POSTs,
 * including beacons) to match our own host.
 */
export function assertSameOrigin(req: IncomingMessage): void {
  const origin = req.headers.origin;
  if (!origin) return; // non-browser clients (curl, server-to-server) carry no ambient cookies
  let host: string;
  try {
    host = new URL(origin).host;
  } catch {
    throw new HttpError(403, 'bad origin');
  }
  const forwarded = req.headers['x-forwarded-host'];
  const expected = (Array.isArray(forwarded) ? forwarded[0] : forwarded) ?? req.headers.host;
  if (host !== expected) throw new HttpError(403, 'cross-origin request refused');
}

export const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

export const str = (v: unknown, max: number): v is string =>
  typeof v === 'string' && v.length > 0 && v.length <= max;
