import { useEffect, useRef, type RefObject } from 'react';
import { useWalkLoomNativeContext } from '../provider';
import { useOptionalScreenScope } from '../components/tour-screen';

export interface UseTourTargetOptions {
  /** Optional screen scope overriding any enclosing `<TourScreen>`. */
  scope?: string;
}

/**
 * Registers a React Native view ref in the tour-target registry so the
 * engine's platform adapter can find it during target resolution.
 * Automatically inherits the enclosing `<TourScreen name>` scope when present.
 */
export function useTourTarget<T>(
  name: string,
  options: UseTourTargetOptions = {},
): RefObject<T | null> {
  const { registry } = useWalkLoomNativeContext();
  const inheritedScope = useOptionalScreenScope();
  const effectiveScope = options.scope ?? inheritedScope;
  const ref = useRef<T | null>(null);

  useEffect(() => {
    registry.register(name, ref as RefObject<unknown>, effectiveScope);
    return () => registry.unregister(name, ref as RefObject<unknown>, effectiveScope);
  }, [name, registry, effectiveScope]);

  return ref;
}
