import type { PackInput, PackName } from './resolve';
import type { WalkLoomPack } from './types';

/**
 * Resolves either a custom pack object or a built-in pack name asynchronously,
 * fetching only the requested pack chunk instead of bundling every pack statically.
 */
export function resolvePackAsync(input: PackInput): Promise<WalkLoomPack> {
  return typeof input === 'string' ? loadPack(input) : Promise.resolve(input);
}

/**
 * One dynamic import per pack, so `WalkLoomUI` ships none of them: a pack
 * named in config is fetched (as its own chunk, from npm builds and the CDN
 * build alike) only when a page actually uses it.
 */
const loaders: Record<PackName, () => Promise<WalkLoomPack>> = {
  default: () => import('./default').then((m) => m.defaultPack),
  dark: () => import('./dark').then((m) => m.darkPack),
  glass: () => import('./glass').then((m) => m.glassPack),
  minimal: () => import('./minimal').then((m) => m.minimalPack),
  playful: () => import('./playful').then((m) => m.playfulPack),
  corporate: () => import('./corporate').then((m) => m.corporatePack),
  neon: () => import('./neon').then((m) => m.neonPack),
  cinematic: () => import('./cinematic').then((m) => m.cinematicPack),
  sketch: () => import('./sketch').then((m) => m.sketchPack),
  commerce: () => import('./commerce').then((m) => m.commercePack),
  trailer: () => import('./trailer').then((m) => m.trailerPack),
  gaming: () => import('./gaming').then((m) => m.gamingPack),
};

const loaded = new Map<string, WalkLoomPack>();
const inflight = new Map<string, Promise<WalkLoomPack>>();

/** The pack if it has already loaded, so switching back to it is synchronous. */
export function loadedPack(name: string): WalkLoomPack | undefined {
  return loaded.get(name);
}

/**
 * Loads a built-in pack by name. Concurrent calls share one request, a loaded
 * pack is cached, and a failed load (say, a dropped connection to the CDN) is
 * forgotten so the next call retries it.
 */
export function loadPack(name: string, kind = 'pack'): Promise<WalkLoomPack> {
  const hit = loaded.get(name);
  if (hit) return Promise.resolve(hit);
  let pending = inflight.get(name);
  if (!pending) {
    const load = Object.prototype.hasOwnProperty.call(loaders, name)
      ? loaders[name as PackName]
      : undefined;
    if (!load) {
      return Promise.reject(
        new Error(
          `[WalkLoom] Unknown ${kind} "${name}". Available: ${Object.keys(loaders).join(', ')}.`,
        ),
      );
    }
    pending = load().then(
      (pack) => {
        loaded.set(name, pack);
        inflight.delete(name);
        return pack;
      },
      (error: unknown) => {
        inflight.delete(name);
        throw error;
      },
    );
    inflight.set(name, pending);
  }
  return pending;
}
