import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { I18nManager } from 'react-native';
import { WalkLoomEngine, type WalkLoomConfig } from '@walkloom/core';
import { ViewRegistry } from './registry';
import { createNativePlatform, type NativeMeasureFn, type NativeScrollFn } from './platform';
import { defaultNativeTheme, type NativeTheme } from './theme';
import type { SvgModule } from './components/spotlight';
import type { TooltipInsets } from './components/tooltip';

interface WalkLoomNativeContextValue {
  registry: ViewRegistry;
  measure?: NativeMeasureFn;
  scrollTo?: NativeScrollFn;
  theme: NativeTheme;
  insets: TooltipInsets;
  svg: SvgModule | null;
  modalOpen: boolean;
  isRTL: boolean;
  engines: Map<string, WalkLoomEngine>;
  registerEngine(id: string, engine: WalkLoomEngine): void;
  unregisterEngine(id: string, engine: WalkLoomEngine): void;
}

const WalkLoomNativeContext = /* @__PURE__ */ createContext<WalkLoomNativeContextValue | null>(
  null,
);

const NO_INSETS: TooltipInsets = { top: 0, bottom: 0, left: 0, right: 0 };

export interface WalkLoomNativeProviderProps {
  children: ReactNode;
  measure?: NativeMeasureFn;
  scrollTo?: NativeScrollFn;
  /** Overrides for the default ink/zinc theme. */
  theme?: Partial<NativeTheme>;
  /**
   * Safe-area insets, so the tooltip clears notches and home indicators. Pass
   * `useSafeAreaInsets()` from `react-native-safe-area-context`; it is injected
   * rather than imported so this package needs no native dependency.
   */
  insets?: Partial<TooltipInsets>;
  /**
   * `react-native-svg`, enabling a properly masked spotlight with rounded
   * corners. Pass the module: `import * as Svg from 'react-native-svg'`.
   * Without it the cutout falls back to square corners.
   */
  svg?: SvgModule | null;
  /**
   * Whether the app currently has its own `Modal` or bottom sheet open.
   *
   * Two React Native modals are separate native windows with no defined
   * z-order between them, so a `TourOverlay` with `hostMode="auto"` reads this
   * and renders inline instead of presenting a second modal. Set it from
   * whatever state opens your sheet.
   */
  modalOpen?: boolean;
  /**
   * Override right-to-left layout mirroring. Defaults to `I18nManager.isRTL`.
   * Useful for live in-app language switching (Arabic, Urdu, Hebrew) without
   * restarting the native binary.
   */
  isRTL?: boolean;
}

export function WalkLoomNativeProvider({
  children,
  measure,
  scrollTo,
  theme,
  insets,
  svg = null,
  modalOpen = false,
  isRTL,
}: WalkLoomNativeProviderProps) {
  const resolvedRTL = isRTL ?? Boolean(I18nManager?.isRTL);
  const [registry] = useState(() => new ViewRegistry());
  const [engines] = useState(() => new Map<string, WalkLoomEngine>());

  const mergedTheme = useMemo<NativeTheme>(
    () => (theme ? { ...defaultNativeTheme, ...theme } : defaultNativeTheme),
    [theme],
  );
  const mergedInsets = useMemo<TooltipInsets>(
    () => (insets ? { ...NO_INSETS, ...insets } : NO_INSETS),
    [insets],
  );

  const value = useMemo<WalkLoomNativeContextValue>(
    () => ({
      registry,
      measure,
      scrollTo,
      theme: mergedTheme,
      insets: mergedInsets,
      svg,
      modalOpen,
      isRTL: resolvedRTL,
      engines,
      registerEngine(id, engine) {
        engines.set(id, engine);
      },
      unregisterEngine(id, engine) {
        if (engines.get(id) === engine) engines.delete(id);
      },
    }),
    [registry, engines, measure, scrollTo, mergedTheme, mergedInsets, svg, modalOpen, resolvedRTL],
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

export interface UseNativeEngineOptions {
  /**
   * Scroll handler for this screen, overriding the provider's. Each screen
   * owns its own ScrollView or FlatList, so the provider usually can't supply
   * one. Build it with {@link createScrollIntoView}.
   */
  scrollTo?: NativeScrollFn;
  /** Measure override for this screen (custom or nested layouts). */
  measure?: NativeMeasureFn;
}

/**
 * Creates a headless WalkLoomEngine wired to the native platform adapter.
 * The engine is `headless: true` and uses the view-ref registry for target
 * resolution.
 */
export function useNativeEngine(
  config: Omit<WalkLoomConfig, 'headless' | 'platform'>,
  options: UseNativeEngineOptions = {},
): WalkLoomEngine {
  const {
    registry,
    measure: ctxMeasure,
    scrollTo: ctxScrollTo,
    registerEngine,
    unregisterEngine,
  } = useWalkLoomNativeContext();

  const configRef = useRef(config);
  configRef.current = config;
  // Read through a ref so a new inline handler each render doesn't rebuild
  // the engine and restart the tour.
  const optionsRef = useRef(options);
  optionsRef.current = options;

  // Presence is fixed when the engine is built, but the body reads through the
  // ref, so a handler recreated on a later render is still honoured. Leaving
  // `measure` undefined is meaningful: it selects the view's own
  // `measureInWindow`.
  const hasMeasure = (options.measure ?? ctxMeasure) != null;
  const hasScrollTo = (options.scrollTo ?? ctxScrollTo) != null;

  const create = () =>
    new WalkLoomEngine({
      ...configRef.current,
      headless: true,
      platform: createNativePlatform({
        registry,
        measure: hasMeasure
          ? (el) => {
              const fn = optionsRef.current.measure ?? ctxMeasure;
              return fn ? fn(el) : Promise.reject(new Error('[WalkLoom] no measure'));
            }
          : undefined,
        scrollTo: hasScrollTo
          ? (el, o) => (optionsRef.current.scrollTo ?? ctxScrollTo)?.(el, o)
          : undefined,
      }),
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
