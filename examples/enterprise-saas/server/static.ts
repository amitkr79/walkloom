import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIST = fileURLToPath(new URL('../dist/', import.meta.url));
const TYPES: Record<string, string> = {
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.map': 'application/json',
};

/**
 * The CSP this app ships with. No 'unsafe-inline' and no 'unsafe-eval':
 * WalkLoom's injected <style> tags carry the per-request nonce (passed to
 * `WalkLoomProvider ui={{ nonce }}`), and its positioning uses CSSOM
 * (`el.style.left = …`), which CSP does not restrict.
 */
export const csp = (nonce: string) =>
  [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}'`,
    `style-src 'self' 'nonce-${nonce}'`,
    "img-src 'self' data:",
    "connect-src 'self'",
    "font-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');

let indexTemplate: string | null = null;

/** Serves the Vite build (production). index.html gets a fresh nonce per request. */
export async function serveStatic(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://x');
  const rel = normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, '');
  const file = join(DIST, rel);
  const isAsset = rel !== '' && file.startsWith(DIST) && !rel.split(sep).includes('..');

  if (isAsset && extname(file) && extname(file) !== '.html') {
    try {
      const body = await readFile(file);
      res.writeHead(200, {
        'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream',
        'X-Content-Type-Options': 'nosniff',
        // Vite fingerprints everything under /assets.
        'Cache-Control': rel.startsWith('assets')
          ? 'public, max-age=31536000, immutable'
          : 'no-cache',
      });
      res.end(body);
      return;
    } catch {
      res.writeHead(404).end();
      return;
    }
  }

  // SPA fallback: every other GET renders index.html with a new nonce.
  indexTemplate ??= await readFile(join(DIST, 'index.html'), 'utf8').catch(() => null);
  if (!indexTemplate) {
    res.writeHead(503, { 'Content-Type': 'text/plain' }).end('Run `pnpm build` first.');
    return;
  }
  const nonce = randomBytes(16).toString('base64');
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': csp(nonce),
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'Cache-Control': 'no-store',
  });
  res.end(indexTemplate.replaceAll('__CSP_NONCE__', nonce));
}
