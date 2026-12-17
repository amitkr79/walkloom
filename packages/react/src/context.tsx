import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import type { WalkLoomEngine } from '@walkloom/core';
import type { WalkLoomUIConfig } from '@walkloom/ui';

/** Tiny external store of live engines, keyed by tour id. */
export class TourRegistry {
  private readonly engines = new Map<string, WalkLoomEngine>();
  private readonly listeners = new Set<() => void>();

  register(id: string, engine: WalkLoomEngine): void {
    this.engines.set(id, engine);
    this.emit();
  }

  /** Removes `id` only if it still maps to `engine` (guards against remount races). */
  unregister(id: string, engine: WalkLoomEngine): void {
    if (this.engines.get(id) !== engine) return;
    this.engines.delete(id);
    this.emit();
  }

  get(id: string): WalkLoomEngine | undefined {
    return this.engines.get(id);
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private emit(): void {
    for (const l of this.listeners) l();
  }
}

interface WalkLoomContextValue {
  registry: TourRegistry;
  /** Default UI config for tours; `false` means headless by default. */
  ui: WalkLoomUIConfig | false;
}

const getUndefined = () => undefined;
const DEFAULT_UI: WalkLoomUIConfig = {};

const WalkLoomContext = /* @__PURE__ */ createContext<WalkLoomContextValue | null>(null);

export interface WalkLoomProviderProps {
  children: ReactNode;
  /** Default UI options for every tour, or `false` to render nothing (headless). */
  ui?: WalkLoomUIConfig | false;
}

export function WalkLoomProvider({ children, ui = DEFAULT_UI }: WalkLoomProviderProps) {
  const [registry] = useState(() => new TourRegistry());
  const value = useMemo(() => ({ registry, ui }), [registry, ui]);
  return <WalkLoomContext.Provider value={value}>{children}</WalkLoomContext.Provider>;
}

export function useWalkLoomContext(): WalkLoomContextValue {
  const ctx = useContext(WalkLoomContext);
  if (!ctx) {
    throw new Error(
      '[WalkLoom] Tour hooks and components must be used within <WalkLoomProvider>.\n\n' +
        '  <WalkLoomProvider>\n    <App />\n  </WalkLoomProvider>\n\n' +
        'Docs: https://walkloom-sdk.vercel.app/docs/react',
    );
  }
  return ctx;
}

/** The engine registered under `id`, re-rendering when it appears or goes away. */
export function useTourEngine(id: string): WalkLoomEngine | undefined {
  const { registry } = useWalkLoomContext();
  const get = useCallback(() => registry.get(id), [registry, id]);
  return useSyncExternalStore(registry.subscribe, get, getUndefined);
}
