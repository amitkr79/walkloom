import type { NativeVoiceCacheStore } from './types';

/**
 * Bounded two-tier voice cache with in-flight request deduplication:
 *   L1: In-memory LRU Map (instant, bounded so long sessions don't leak RAM)
 *   L2: Optional async persistent store (`AsyncStorage`, `MMKV`, etc.)
 *   Dedupe: Concurrent requests for the same key share one network call.
 */
export class VoiceAudioCache {
  private readonly memory = new Map<string, string>();
  private readonly inflight = new Map<string, Promise<string>>();
  private readonly maxEntries: number;
  private readonly store?: NativeVoiceCacheStore;
  private readonly prefix: string;

  constructor(options: { maxEntries?: number; store?: NativeVoiceCacheStore; prefix?: string }) {
    this.maxEntries = Math.max(1, options.maxEntries ?? 64);
    this.store = options.store;
    this.prefix = options.prefix ?? '@walkloom_tts_cache:';
  }

  private storageKey(key: string): string {
    return `${this.prefix}${key}`;
  }

  private setMemory(key: string, value: string): void {
    if (this.memory.has(key)) this.memory.delete(key);
    this.memory.set(key, value);
    if (this.memory.size > this.maxEntries) {
      const oldest = this.memory.keys().next().value;
      if (oldest !== undefined) this.memory.delete(oldest);
    }
  }

  async get(key: string): Promise<string | null> {
    const hit = this.memory.get(key);
    if (hit !== undefined) {
      // Refresh LRU recency.
      this.memory.delete(key);
      this.memory.set(key, hit);
      return hit;
    }

    if (!this.store) return null;
    try {
      const persisted = await this.store.getItem(this.storageKey(key));
      if (persisted) {
        this.setMemory(key, persisted);
        return persisted;
      }
    } catch {
      // Persistent cache failure must never break narration.
    }
    return null;
  }

  async set(key: string, value: string): Promise<void> {
    this.setMemory(key, value);
    if (!this.store) return;
    try {
      await this.store.setItem(this.storageKey(key), value);
    } catch {
      // Keep L1 cache populated even if disk write fails.
    }
  }

  /**
   * Resolves audio from L1 → L2 → `loader()`, deduplicating concurrent calls
   * for the same key so duplicate renders never double-bill cloud TTS.
   */
  async getOrLoad(key: string, loader: () => Promise<string>): Promise<string> {
    const cached = await this.get(key);
    if (cached !== null) return cached;

    const existing = this.inflight.get(key);
    if (existing) return existing;

    const promise = loader()
      .then(async (audio) => {
        await this.set(key, audio);
        return audio;
      })
      .finally(() => {
        this.inflight.delete(key);
      });

    this.inflight.set(key, promise);
    return promise;
  }

  async clear(): Promise<void> {
    this.memory.clear();
    if (!this.store?.getAllKeys || !this.store.multiRemove) return;
    try {
      const keys = await this.store.getAllKeys();
      const own = keys.filter((k) => k.startsWith(this.prefix));
      if (own.length > 0) await this.store.multiRemove(own);
    } catch {
      // Ignore storage clear errors.
    }
  }

  getStats(): { memorySize: number; maxEntries: number; inflightCount: number } {
    return {
      memorySize: this.memory.size,
      maxEntries: this.maxEntries,
      inflightCount: this.inflight.size,
    };
  }
}

/** Builds a deterministic cache key from synthesis parameters. */
export function buildVoiceCacheKey(params: {
  languageCode: string;
  text: string;
  voiceGender: string;
  speakingRate?: number;
  pitch: number;
  volumeGainDb: number;
}): string {
  // Compact FNV-1a hash keeps AsyncStorage keys short and safe for long descriptions.
  let hash = 0x811c9dc5;
  const raw = `${params.languageCode}|${params.voiceGender}|${params.speakingRate ?? 'auto'}|${params.pitch}|${params.volumeGainDb}|${params.text}`;
  for (let i = 0; i < raw.length; i++) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `${params.languageCode}_${(hash >>> 0).toString(36)}_${raw.length}`;
}
