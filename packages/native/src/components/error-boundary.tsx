import { Component, type ErrorInfo, type ReactNode } from 'react';

export interface TourErrorBoundaryProps {
  children: ReactNode;
  /** Rendered instead of the tour when an error is thrown. Defaults to `null`. */
  fallback?: ReactNode;
  /** Optional error logger / telemetry callback. */
  onError?: (error: Error, errorInfo: ErrorInfo) => void;
}

interface TourErrorBoundaryState {
  hasError: boolean;
  error?: Error;
}

/**
 * Error boundary wrapping tour overlays/tooltips so a measurement or rendering
 * failure degrades silently instead of crashing the host app.
 *
 * Extracted from Rahi Seva's battle-tested `TourErrorBoundary`.
 */
export class TourErrorBoundary extends Component<TourErrorBoundaryProps, TourErrorBoundaryState> {
  constructor(props: TourErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(error: Error): TourErrorBoundaryState {
    return { hasError: true, error };
  }

  override componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    this.props.onError?.(error, errorInfo);
  }

  override render(): ReactNode {
    if (this.state.hasError) {
      return this.props.fallback ?? null;
    }
    return this.props.children;
  }
}
