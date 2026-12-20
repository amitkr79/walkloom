import { cloneElement, useRef, useEffect, isValidElement, type ReactElement } from 'react';
import { useWalkLoomNativeContext } from '../provider';
import { useOptionalScreenScope } from './tour-screen';

export interface TourTargetProps {
  name: string;
  /** Optional screen scope overriding any enclosing `<TourScreen>`. */
  scope?: string;
  children: ReactElement;
}

/**
 * Wrapper component that registers its child's ref in the view registry.
 * Automatically inherits the enclosing `<TourScreen name>` scope when present.
 */
export function TourTarget({ name, scope, children }: TourTargetProps) {
  const { registry } = useWalkLoomNativeContext();
  const inheritedScope = useOptionalScreenScope();
  const effectiveScope = scope ?? inheritedScope;
  const ref = useRef<unknown>(null);

  useEffect(() => {
    registry.register(name, ref, effectiveScope);
    return () => registry.unregister(name, ref, effectiveScope);
  }, [name, registry, effectiveScope]);

  if (!isValidElement(children)) return children;
  return cloneElement(children as ReactElement<{ ref?: unknown }>, { ref });
}
