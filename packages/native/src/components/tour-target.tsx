/**
 * Wrapper component that registers its child's ref in the view registry.
 *
 * ```tsx
 * <TourTarget name="settings-gear">
 *   <TouchableOpacity onPress={openSettings}>
 *     <Icon name="gear" />
 *   </TouchableOpacity>
 * </TourTarget>
 * ```
 *
 * Alternatively, use the `useTourTarget` hook for direct ref control.
 */
import { cloneElement, useRef, useEffect, isValidElement, type ReactElement } from 'react';
import { useWalkLoomNativeContext } from '../provider';

export interface TourTargetProps {
  name: string;
  children: ReactElement;
}

export function TourTarget({ name, children }: TourTargetProps) {
  const { registry } = useWalkLoomNativeContext();
  const ref = useRef<unknown>(null);

  useEffect(() => {
    registry.register(name, ref);
    return () => registry.unregister(name, ref);
  }, [name, registry]);

  if (!isValidElement(children)) return children;
  return cloneElement(children as ReactElement<{ ref?: unknown }>, { ref });
}
