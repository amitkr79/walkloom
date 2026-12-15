/**
 * `@walkloom/core/privacy`: the data WalkLoom keeps in the browser, for GDPR / CCPA access and
 * erasure requests. WalkLoom sends nothing anywhere by itself; anything your analytics endpoint
 * received is yours to export or erase server-side.
 */
import {
  REGISTRY_KEY,
  STORAGE_PREFIXES,
  hasPrefix,
  readRegistry,
  registerStorageKey,
  resetRegistryCache,
  type StorageKind,
} from './registry';

export { STORAGE_PREFIXES, registerStorageKey, type StorageKind };

export interface StoredItem {
  storage: StorageKind;
  key: string;
  /** Parsed JSON where the value is JSON, otherwise the raw string. */
  value: unknown;
}

export interface UserDataOptions {
  /** Extra prefixes to include (e.g. a custom `persistence.key`). */
  prefixes?: string[];
  /** Extra exact keys to include. */
  keys?: string[];
}

function webStore(kind: 'localStorage' | 'sessionStorage'): Storage | null {
  try {
    return typeof window !== 'undefined' ? window[kind] : null;
  } catch {
    return null; // access throws when storage is blocked
  }
}

function cookies(): Map<string, string> {
  const out = new Map<string, string>();
  if (typeof document === 'undefined' || !document.cookie) return out;
  for (const part of document.cookie.split('; ')) {
    const eq = part.indexOf('=');
    const rawName = eq === -1 ? part : part.slice(0, eq);
    try {
      out.set(decodeURIComponent(rawName), decodeURIComponent(part.slice(eq + 1)));
    } catch {
      out.set(rawName, part.slice(eq + 1));
    }
  }
  return out;
}

const parse = (raw: string): unknown => {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
};

/** One pass over each store: O(keys in storage), matching with a prefix list and a Set. */
function collect(options: UserDataOptions = {}): StoredItem[] {
  const prefixes = [...STORAGE_PREFIXES, ...(options.prefixes ?? [])];
  const exact = new Set(options.keys ?? []);
  const registered = readRegistry();
  const wanted = (kind: StorageKind, key: string) =>
    prefixes.some((p) => key.startsWith(p)) || exact.has(key) || registered.has(`${kind} ${key}`);

  const items: StoredItem[] = [];
  for (const kind of ['localStorage', 'sessionStorage'] as const) {
    const store = webStore(kind);
    if (!store) continue;
    for (let i = 0; i < store.length; i++) {
      const key = store.key(i);
      if (key !== null && wanted(kind, key))
        items.push({ storage: kind, key, value: parse(store.getItem(key) ?? '') });
    }
  }
  for (const [key, value] of cookies()) {
    if (wanted('cookie', key)) items.push({ storage: 'cookie', key, value: parse(value) });
  }
  return items;
}

/** Everything WalkLoom stored in this browser for the current user (right of access). */
export function exportUserData(options?: UserDataOptions): {
  exportedAt: string;
  items: StoredItem[];
} {
  return {
    exportedAt: new Date().toISOString(),
    items: collect(options).filter((i) => i.key !== REGISTRY_KEY),
  };
}

/**
 * Erases everything WalkLoom stored in this browser (right to erasure), the key registry
 * included. Returns what was removed. Tours that are running keep their in-memory state until
 * the page reloads.
 */
export function deleteUserData(options?: UserDataOptions): {
  removed: { storage: StorageKind; key: string }[];
} {
  const removed = collect(options).map(({ storage, key }) => ({ storage, key }));
  for (const { storage, key } of removed) {
    try {
      if (storage === 'cookie') {
        document.cookie = `${encodeURIComponent(key)}=;max-age=-1;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/;SameSite=Lax`;
      } else {
        webStore(storage)?.removeItem(key);
      }
    } catch {
      /* keep going: erase as much as possible */
    }
  }
  try {
    webStore('localStorage')?.removeItem(REGISTRY_KEY);
  } catch {
    /* ignore */
  }
  resetRegistryCache();
  return { removed: removed.filter((r) => r.key !== REGISTRY_KEY) };
}

/** Whether a key is one WalkLoom finds without registration. */
export const isWalkLoomKey = hasPrefix;
