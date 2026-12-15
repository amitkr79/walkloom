/** Every key WalkLoom writes by default starts with one of these. */
export const STORAGE_PREFIXES = ['walkloom', '__walkloom'] as const;

export type StorageKind = 'localStorage' | 'sessionStorage' | 'cookie';

/** Where custom (unprefixed) key names are remembered, so erasure can find them in later sessions. */
export const REGISTRY_KEY = 'walkloom:storage-keys';

export const hasPrefix = (key: string): boolean => STORAGE_PREFIXES.some((p) => key.startsWith(p));

let known: Set<string> | null = null;

/** `"<kind> <key>"` entries; the registry is small, so a Set of strings is the simplest exact index. */
export function readRegistry(): Set<string> {
  if (known) return known;
  known = new Set();
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(REGISTRY_KEY) : null;
    const list: unknown = raw ? JSON.parse(raw) : [];
    if (Array.isArray(list)) for (const e of list) if (typeof e === 'string') known.add(e);
  } catch {
    /* unreadable registry: start empty */
  }
  return known;
}

/**
 * Records a storage key that does not start with `walkloom`, so `deleteUserData()` and
 * `exportUserData()` can find it, even in a later session. Prefixed keys need no registration.
 */
export function registerStorageKey(key: string, kind: StorageKind = 'localStorage'): void {
  if (!key || hasPrefix(key)) return;
  const entries = readRegistry();
  const entry = `${kind} ${key}`;
  if (entries.has(entry)) return;
  entries.add(entry);
  try {
    localStorage.setItem(REGISTRY_KEY, JSON.stringify([...entries]));
  } catch {
    /* storage unavailable: the in-memory registry still covers this session */
  }
}

/** For tests: forget the in-memory copy. */
export function resetRegistryCache(): void {
  known = null;
}
