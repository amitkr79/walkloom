import type { PersistenceConfig, StorageType } from '../types';
import { registerStorageKey } from '../privacy/registry';

export interface TourProgressData {
  tourId: string;
  currentStepIndex: number;
  completedSteps: number[];
  skippedSteps: number[];
  startedAt: number;
  lastActiveAt: number;
  completed: boolean;
  /** The user dismissed (skipped) the tour before finishing it. */
  dismissed?: boolean;
  version?: string;
}

export interface StorageAdapter {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

class LocalStorageAdapter implements StorageAdapter {
  async get(key: string): Promise<string | null> {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  }

  async set(key: string, value: string): Promise<void> {
    try {
      registerStorageKey(key, 'localStorage');
      localStorage.setItem(key, value);
    } catch {
      console.warn('[WalkLoom] Failed to write to localStorage');
    }
  }

  async remove(key: string): Promise<void> {
    try {
      localStorage.removeItem(key);
    } catch {
      // ignore
    }
  }
}

class SessionStorageAdapter implements StorageAdapter {
  async get(key: string): Promise<string | null> {
    try {
      return sessionStorage.getItem(key);
    } catch {
      return null;
    }
  }

  async set(key: string, value: string): Promise<void> {
    try {
      registerStorageKey(key, 'sessionStorage');
      sessionStorage.setItem(key, value);
    } catch {
      console.warn('[WalkLoom] Failed to write to sessionStorage');
    }
  }

  async remove(key: string): Promise<void> {
    try {
      sessionStorage.removeItem(key);
    } catch {
      // ignore
    }
  }
}

class CookieAdapter implements StorageAdapter {
  async get(key: string): Promise<string | null> {
    // Exact name match. Building a RegExp from the key would treat `.`, `+` or `(` in tour ids
    // as pattern syntax and read the wrong cookie.
    const name = `${encodeURIComponent(key)}=`;
    for (const part of document.cookie.split('; ')) {
      if (!part.startsWith(name)) continue;
      try {
        return decodeURIComponent(part.slice(name.length));
      } catch {
        return null;
      }
    }
    return null;
  }

  async set(key: string, value: string): Promise<void> {
    const maxAge = 365 * 24 * 60 * 60; // 1 year
    registerStorageKey(key, 'cookie');
    document.cookie = `${encodeURIComponent(key)}=${encodeURIComponent(value)};max-age=${maxAge};path=/;SameSite=Lax`;
  }

  async remove(key: string): Promise<void> {
    document.cookie = `${encodeURIComponent(key)}=;max-age=-1;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/;SameSite=Lax`;
  }
}

function createAdapter(
  type: StorageType,
  custom?: PersistenceConfig['customStorage'],
): StorageAdapter {
  switch (type) {
    case 'localStorage':
      return new LocalStorageAdapter();
    case 'sessionStorage':
      return new SessionStorageAdapter();
    case 'cookie':
      return new CookieAdapter();
    case 'custom':
      if (!custom) {
        throw new Error(
          '[WalkLoom] Custom storage selected but no customStorage adapter provided.\n\n' +
            'Provide a customStorage object with get, set, and remove methods:\n' +
            '  persistence: { storage: "custom", customStorage: { get, set, remove } }',
        );
      }
      return custom;
    default:
      return new LocalStorageAdapter();
  }
}

function parseExpiry(expiresAfter: string): number {
  const match = expiresAfter.match(/^(\d+)(s|m|h|d)$/);
  if (!match) return Infinity;

  const value = parseInt(match[1]!, 10);
  const unit = match[2];

  switch (unit) {
    case 's':
      return value * 1000;
    case 'm':
      return value * 60 * 1000;
    case 'h':
      return value * 60 * 60 * 1000;
    case 'd':
      return value * 24 * 60 * 60 * 1000;
    default:
      return Infinity;
  }
}

export class PersistenceManager {
  private adapter: StorageAdapter;
  private prefix: string;
  private expiryMs: number;

  /**
   * `version` is the tour's `WalkLoomConfig.version`. It is stamped on saved progress;
   * an unfinished record from a different version is discarded (step indices may no
   * longer line up), while completed/dismissed records are kept so a version bump never
   * re-shows a tour the user already finished. Change the tour id to re-show it.
   */
  constructor(
    private config: PersistenceConfig = {},
    private readonly version?: string,
  ) {
    this.adapter = createAdapter(config.storage ?? 'localStorage', config.customStorage);
    this.prefix = config.key ?? 'walkloom';
    this.expiryMs = config.expiresAfter ? parseExpiry(config.expiresAfter) : Infinity;
  }

  private key(tourId: string): string {
    return `${this.prefix}:${tourId}`;
  }

  async saveProgress(data: TourProgressData): Promise<void> {
    if (!this.config.enabled) return;

    const payload = {
      ...data,
      ...(this.version !== undefined && { version: this.version }),
      lastActiveAt: Date.now(),
    };
    await this.adapter.set(this.key(data.tourId), JSON.stringify(payload));
  }

  async getProgress(tourId: string): Promise<TourProgressData | null> {
    if (!this.config.enabled) return null;

    const raw = await this.adapter.get(this.key(tourId));
    if (!raw) return null;

    try {
      const data = JSON.parse(raw) as TourProgressData;

      if (this.expiryMs !== Infinity) {
        const elapsed = Date.now() - data.lastActiveAt;
        if (elapsed > this.expiryMs) {
          await this.clearProgress(tourId);
          return null;
        }
      }

      const stale =
        this.version !== undefined &&
        data.version !== undefined &&
        data.version !== this.version &&
        !data.completed &&
        !data.dismissed;
      if (stale) {
        await this.clearProgress(tourId);
        return null;
      }

      return data;
    } catch {
      return null;
    }
  }

  async clearProgress(tourId: string): Promise<void> {
    await this.adapter.remove(this.key(tourId));
  }

  async isCompleted(tourId: string): Promise<boolean> {
    const data = await this.getProgress(tourId);
    return data?.completed ?? false;
  }

  /**
   * Removes every record under this prefix from the Web Storage area in use
   * (localStorage or sessionStorage). A custom adapter cannot be enumerated: erase
   * those records server-side (e.g. on account deletion).
   */
  async clearAll(): Promise<void> {
    const kind = this.config.storage ?? 'localStorage';
    if (kind !== 'localStorage' && kind !== 'sessionStorage') return;
    let area: Storage;
    try {
      area = kind === 'localStorage' ? localStorage : sessionStorage;
    } catch {
      return; // unavailable (SSR, privacy mode)
    }
    const prefix = `${this.prefix}:`;
    const keys: string[] = [];
    for (let i = 0; i < area.length; i++) {
      const key = area.key(i);
      if (key?.startsWith(prefix)) keys.push(key);
    }
    for (const key of keys) area.removeItem(key);
  }
}
