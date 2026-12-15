import { deleteUserData } from '@walkloom/core/privacy';

import { hash32 } from './hash';

/** Every storage key WalkLoom packages write starts with one of these. */
export const WALKLOOM_PREFIXES = ['walkloom', '__walkloom'];
const ANON_KEY = 'walkloom_anon_id';
let memoryAnonId: string | undefined;

const stores = (): Storage[] => {
  const out: Storage[] = [];
  for (const name of ['localStorage', 'sessionStorage'] as const) {
    try {
      if (typeof window !== 'undefined' && window[name]) out.push(window[name]);
    } catch {
      // access denied (sandboxed iframe, privacy mode)
    }
  }
  return out;
};

export function randomId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

/**
 * Stable per-browser anonymous id (persisted in localStorage, or in memory when
 * storage is unavailable). Used for consistent A/B bucketing and unique users.
 */
export function getAnonymousId(): string {
  try {
    let id = localStorage.getItem(ANON_KEY);
    if (!id) localStorage.setItem(ANON_KEY, (id = randomId()));
    return id;
  } catch {
    return (memoryAnonId ??= randomId());
  }
}

/** Issues a fresh anonymous id (e.g. on logout or after erasure). */
export function resetAnonymousId(): string {
  memoryAnonId = undefined;
  try {
    localStorage.removeItem(ANON_KEY);
  } catch {
    // storage unavailable
  }
  return getAnonymousId();
}

/** True when the browser sends Global Privacy Control or Do Not Track. */
export function browserOptedOut(): boolean {
  if (typeof navigator === 'undefined') return false;
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean; msDoNotTrack?: string };
  return (
    nav.globalPrivacyControl === true ||
    nav.doNotTrack === '1' ||
    nav.msDoNotTrack === '1' ||
    (typeof window !== 'undefined' && (window as { doNotTrack?: string }).doNotTrack === '1')
  );
}

/**
 * One-way pseudonymous id (hex, 64 bits from two salted hashes). Not a
 * cryptographic hash: use a secret `salt` so ids can't be brute-forced from
 * known user ids.
 */
export function pseudonymize(id: string, salt = ''): string {
  const a = hash32(`${salt}\u0000${id}`);
  const b = hash32(`${id}\u0000${salt}\u0001`);
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
}

const matches = (key: string, prefixes: string[]) => prefixes.some((p) => key.startsWith(p));

/** GDPR right of access: every WalkLoom value stored in this browser. */
export function exportLocalData(prefixes = WALKLOOM_PREFIXES): Record<string, string> {
  const out: Record<string, string> = {};
  for (const store of stores()) {
    for (let i = 0; i < store.length; i++) {
      const key = store.key(i);
      if (key && matches(key, prefixes)) out[key] = store.getItem(key) ?? '';
    }
  }
  return out;
}

/**
 * GDPR right to erasure (local part): removes every WalkLoom key, cookies and custom-named keys
 * included (via `@walkloom/core/privacy`). Returns the count.
 */
export function deleteLocalData(prefixes = WALKLOOM_PREFIXES): number {
  const extra = prefixes.filter((p) => !WALKLOOM_PREFIXES.includes(p));
  const removed = deleteUserData({ prefixes: extra }).removed.length;
  memoryAnonId = undefined;
  return removed;
}
