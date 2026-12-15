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

/** The provider's context, or null outside `<WalkLoomNativeProvider>` (components work standalone). */
export function useOptionalNativeContext(): WalkLoomNativeContextValue | null {
  return useContext(WalkLoomNativeContext);
}

export function useWalkLoomNativeContext(): WalkLoomNativeContextValue {
  const ctx = useContext(WalkLoomNativeContext);
  if (!ctx) {
    throw new Error('[WalkLoom] Native hooks must be used within <WalkLoomNativeProvider>.');
  }
  return ctx;
}

const destroyedEngines = new WeakSet<WalkLoomEngine>();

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

  const create = () =>
    new WalkLoomEngine({
      ...configRef.current,
      headless: true,
      platform: createNativePlatform({ registry, measure, scrollTo }),
    });
  const [engine, setEngine] = useState(create);

  useEffect(() => {
    // StrictMode (dev) unmounts and remounts effects: the first cleanup destroyed
    // this engine, so replace it instead of handing out a dead one.
    if (destroyedEngines.has(engine)) {
      setEngine(create());
      return;
    }
    const id = engine.getState().id;
    if (id) registerEngine(id, engine);
    return () => {
      unregisterEngine(id, engine);
      engine.destroy();
      destroyedEngines.add(engine);
    };
  }, [engine, registerEngine, unregisterEngine]);

  return engine;
}
