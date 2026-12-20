/**
 * Optional `@react-native-async-storage/async-storage` adapters for
 * `@walkloom/native`.
 *
 * Pass your imported `AsyncStorage` instance so this package never imports
 * the native module directly:
 * ```ts
 * import AsyncStorage from '@react-native-async-storage/async-storage';
 * import {
 *   createAsyncStoragePersistence,
 *   createAsyncStorageVoiceCache,
 * } from '@walkloom/native/async-storage';
 *
 * const engine = useNativeEngine({
 *   id: 'onboarding',
 *   steps,
 *   persistence: {
 *     enabled: true,
 *     storage: 'custom',
 *     customStorage: createAsyncStoragePersistence(AsyncStorage),
 *   },
 * });
 *
 * const voice = useNativeVoice(engine, {
 *   player,
 *   synthesize,
 *   cacheStore: createAsyncStorageVoiceCache(AsyncStorage),
 * });
 * ```
 */
import type { NativeVoiceCacheStore } from '../voice/types';

export interface AsyncStorageLike {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
  getAllKeys?(): Promise<readonly string[]>;
  multiRemove?(keys: readonly string[]): Promise<void>;
}

/** Shape expected by `WalkLoomConfig.persistence.customStorage`. */
export interface PersistenceCustomStorage {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

/**
 * Adapts `AsyncStorage` for `WalkLoomEngine` progress persistence
 * (`persistence.customStorage`).
 */
export function createAsyncStoragePersistence(
  storage: AsyncStorageLike,
  prefix = '',
): PersistenceCustomStorage {
  const k = (key: string) => (prefix ? `${prefix}${key}` : key);
  return {
    get: (key) => storage.getItem(k(key)),
    set: (key, value) => storage.setItem(k(key), value),
    remove: (key) => storage.removeItem(k(key)),
  };
}

/**
 * Adapts `AsyncStorage` as the persistent L2 audio cache store for
 * `NativeVoiceController` / `useNativeVoice`.
 */
export function createAsyncStorageVoiceCache(storage: AsyncStorageLike): NativeVoiceCacheStore {
  return {
    getItem: (key) => storage.getItem(key),
    setItem: (key, value) => storage.setItem(key, value),
    getAllKeys: storage.getAllKeys ? () => storage.getAllKeys!() : undefined,
    multiRemove: storage.multiRemove ? (keys) => storage.multiRemove!(keys) : undefined,
  };
}
