import { useEffect, useRef, type RefObject } from 'react';
import { useWalkLoomNativeContext } from '../provider';

/**
 * Registers a React Native view ref in the tour-target registry so the
 * engine's platform adapter can find it during target resolution.
 *
 * ```tsx
 * function SubmitButton() {
 *   const ref = useTourTarget<View>('submit-button');
 *   return <View ref={ref}>…</View>;
 * }
 * ```
 *
 * The ref is unregistered automatically on unmount.
 */
export function useTourTarget<T>(name: string): RefObject<T | null> {
  const { registry } = useWalkLoomNativeContext();
  const ref = useRef<T | null>(null);

  useEffect(() => {
    registry.register(name, ref as RefObject<unknown>);
    return () => registry.unregister(name, ref as RefObject<unknown>);
  }, [name, registry]);

  return ref;
}
