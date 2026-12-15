import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { User } from '../shared/model.ts';
import { HttpError } from './http.ts';

/**
 * Demo identity provider. A real app gets the user from its own auth (OIDC/SAML
 * session, JWT); what matters for WalkLoom is that tenant and user come from the
 * server-verified session, never from the browser.
 */
export const USERS: readonly User[] = [
  { id: 'u_ada', name: 'Ada (admin, Acme)', role: 'admin', tenantId: 'acme', plan: 'enterprise' },
  { id: 'u_bob', name: 'Bob (member, Acme)', role: 'member', tenantId: 'acme', plan: 'enterprise' },
  { id: 'u_cy', name: 'Cy (admin, Globex)', role: 'admin', tenantId: 'globex', plan: 'team' },
];

const COOKIE = 'sid';
const MAX_AGE_S = 8 * 3600;

const secret = (() => {
  const env = process.env.SESSION_SECRET;
  if (env && env.length >= 32) return env;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('SESSION_SECRET (>= 32 chars) is required in production');
  }
  return randomBytes(32).toString('hex'); // dev: sessions reset on restart
})();

const sign = (value: string) => createHmac('sha256', secret).update(value).digest('base64url');

export function sessionCookie(userId: string): string {
  const exp = Math.floor(Date.now() / 1000) + MAX_AGE_S;
  const value = `${userId}.${exp}`;
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `${COOKIE}=${value}.${sign(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${MAX_AGE_S}${secure}`;
}

export const clearCookie = `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;

function readCookie(req: IncomingMessage): string | undefined {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === COOKIE) return v.join('=');
  }
  return undefined;
}

export function currentUser(req: IncomingMessage): User | null {
  const raw = readCookie(req);
  if (!raw) return null;
  const [id, exp, mac] = raw.split('.');
  if (!id || !exp || !mac) return null;
  const expected = Buffer.from(sign(`${id}.${exp}`));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  if (Number(exp) * 1000 < Date.now()) return null;
  return USERS.find((u) => u.id === id) ?? null;
}

export function requireUser(req: IncomingMessage): User {
  const user = currentUser(req);
  if (!user) throw new HttpError(401, 'not signed in');
  return user;
}
