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

  constructor(private config: PersistenceConfig = {}) {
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

  async clearAll(): Promise<void> {
    // For standard storage, we look for keys with our prefix
    if (typeof localStorage !== 'undefined') {
      const keysToRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key?.startsWith(this.prefix)) {
          keysToRemove.push(key);
        }
      }
      for (const key of keysToRemove) {
        localStorage.removeItem(key);
      }
    }
  }
}
