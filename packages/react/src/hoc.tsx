import type { ComponentType } from 'react';
import { useTour, type UseTourReturn } from './hooks/use-tour';

export interface WithTourProps {
  tour: UseTourReturn;
}

/**
 * Higher-order component that injects a `tour` prop with full tour control.
 * The wrapped component receives `UseTourReturn` as `props.tour`.
 */
export function withTour<OwnProps extends Record<string, unknown>>(
  Component: ComponentType<OwnProps & WithTourProps>,
  tourId: string,
): ComponentType<OwnProps> {
  function Wrapped(props: OwnProps) {
    const tour = useTour(tourId);
    return <Component {...props} tour={tour} />;
  }
  Wrapped.displayName = `withTour(${Component.displayName ?? Component.name ?? 'Component'})`;
  return Wrapped;
}
