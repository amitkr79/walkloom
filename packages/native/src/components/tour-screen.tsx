import { createContext, useContext, useEffect, type ReactNode } from 'react';
import { useOptionalNativeContext } from '../provider';

const ScreenScopeContext = /* @__PURE__ */ createContext<string | undefined>(undefined);

export function useOptionalScreenScope(): string | undefined {
  return useContext(ScreenScopeContext);
}

export interface TourScreenProps {
  /** Logical screen scope name (e.g. `'home'`, `'bookings'`, `'profile'`). */
  name: string;
  /**
   * Automatically mark this screen as the registry's active scope while
   * mounted/focused. Set to `false` if a navigation adapter manages
   * `registry.setActiveScope()` explicitly. Default `true`.
   */
  syncActiveScope?: boolean;
  /**
   * Optional focus flag (e.g. from React Navigation `useIsFocused()`). When
   * provided, active scope updates only while `focused` is `true`.
   */
  focused?: boolean;
  children: ReactNode;
}

/**
 * Declares a screen scope for nested `<TourTarget>` and `useTourTarget()` calls
 * so different screens can reuse target names (e.g. `"save"`) without colliding.
 */
export function TourScreen({
  name,
  syncActiveScope = true,
  focused = true,
  children,
}: TourScreenProps) {
  const ctx = useOptionalNativeContext();
  const registry = ctx?.registry;

  useEffect(() => {
    if (!registry || !syncActiveScope || !focused) return;
    registry.setActiveScope(name);
    return () => {
      if (registry.getActiveScope() === name) {
        registry.setActiveScope(undefined);
      }
    };
  }, [registry, name, syncActiveScope, focused]);

  return <ScreenScopeContext.Provider value={name}>{children}</ScreenScopeContext.Provider>;
}
