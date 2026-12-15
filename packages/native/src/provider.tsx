import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { WalkLoomEngine, type WalkLoomConfig } from '@walkloom/core';
import { ViewRegistry } from './registry';
import { createNativePlatform, type NativeMeasureFn, type NativeScrollFn } from './platform';

interface WalkLoomNativeContextValue {
  registry: ViewRegistry;
  measure?: NativeMeasureFn;
  scrollTo?: NativeScrollFn;
  engines: Map<string, WalkLoomEngine>;
  registerEngine(id: string, engine: WalkLoomEngine): void;
  unregisterEngine(id: string, engine: WalkLoomEngine): void;
}

const WalkLoomNativeContext = /* @__PURE__ */ createContext<WalkLoomNativeContextValue | null>(
  null,
);

export interface WalkLoomNativeProviderProps {
  children: ReactNode;
  measure?: NativeMeasureFn;
  scrollTo?: NativeScrollFn;
}

export function WalkLoomNativeProvider({
  children,
  measure,
  scrollTo,
}: WalkLoomNativeProviderProps) {
  const [registry] = useState(() => new ViewRegistry());
  const [engines] = useState(() => new Map<string, WalkLoomEngine>());
  const value = useMemo<WalkLoomNativeContextValue>(
    () => ({
      registry,
      measure,
      scrollTo,
      engines,
      registerEngine(id, engine) {
        engines.set(id, engine);
      },
      unregisterEngine(id, engine) {
        if (engines.get(id) === engine) engines.delete(id);
      },
    }),
    [registry, engines, measure, scrollTo],
  );
  return <WalkLoomNativeContext.Provider value={value}>{children}</WalkLoomNativeContext.Provider>;
}

export function useWalkLoomNativeContext(): WalkLoomNativeContextValue {
  const ctx = useContext(WalkLoomNativeContext);
  if (!ctx) {
    throw new Error('[WalkLoom] Native hooks must be used within <WalkLoomNativeProvider>.');
  }
  return ctx;
}

/**
 * Creates a headless WalkLoomEngine wired to the native platform adapter.
 * The engine is `headless: true` and uses the view-ref registry for target
 * resolution.
 */
export function useNativeEngine(
  config: Omit<WalkLoomConfig, 'headless' | 'platform'>,
): WalkLoomEngine {
  const { registry, measure, scrollTo, registerEngine, unregisterEngine } =
    useWalkLoomNativeContext();
  const configRef = useRef(config);
  configRef.current = config;

  const [engine] = useState(() => {
    const platform = createNativePlatform({ registry, measure, scrollTo });
    const e = new WalkLoomEngine({
      ...configRef.current,
      headless: true,
      platform,
    });
    if (e.getState().id) registerEngine(e.getState().id, e);
    return e;
  });

  useEffect(() => {
    return () => {
      unregisterEngine(engine.getState().id, engine);
      engine.destroy();
    };
  }, [engine, unregisterEngine]);

  return engine;
}
