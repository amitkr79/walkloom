/**
 * @walkloom/native — React Native bindings for WalkLoom.
 *
 * Architecture:
 *
 *   WalkLoomNativeProvider
 *     └─ ViewRegistry (target refs)
 *     └─ createNativePlatform → PlatformAdapter
 *     └─ WalkLoomEngine (headless: true)
 *
 * The engine runs headless; this package provides the native UI layer
 * (overlay, tooltip, measurement, scrolling).
 *
 * The overlay renders inside a transparent `Modal`, so it sits above bottom
 * tab bars and stack headers. Safe-area insets and `react-native-svg` are
 * injected through the provider rather than imported, so the package adds no
 * native dependency of its own.
 */

// Provider
export { WalkLoomNativeProvider, useNativeEngine } from './provider';
export type { WalkLoomNativeProviderProps } from './provider';

// Theme
export { defaultNativeTheme, darkNativeTheme } from './theme';
export type { NativeTheme } from './theme';

// Platform adapter
export { createNativePlatform } from './platform';
export type { NativePlatformConfig, NativeMeasureFn, NativeScrollFn } from './platform';

// Registry
export { ViewRegistry } from './registry';

// Measurement
export { measureTarget, measureTargetWithRetry, isUsableRect } from './measure';
export type { MeasureRetryOptions } from './measure';

// Scrolling
export { createScrollIntoView } from './scroll';
export type { ScrollSource, ScrollIntoViewOptions } from './scroll';

// Hooks
export { useNativeTour } from './hooks/use-tour';
export type { UseNativeTourReturn } from './hooks/use-tour';
export { useNativeStep } from './hooks/use-step';
export type { UseNativeStepReturn } from './hooks/use-step';
export { useTourTarget } from './hooks/use-tour-target';
export { useMeasure } from './hooks/use-measure';
export { useTargetRect } from './hooks/use-target-rect';
export type { TargetRectState } from './hooks/use-target-rect';
export { useKeyboardHeight } from './hooks/use-keyboard';
export { useBackHandler } from './hooks/use-back-handler';

// Components
export { TourOverlay } from './components/overlay';
export type { TourOverlayProps, OverlayHostMode } from './components/overlay';
export { TourTooltip, computeTooltipPosition } from './components/tooltip';
export type { TourTooltipProps, TooltipContext, TooltipInsets } from './components/tooltip';
export { TourTarget } from './components/tour-target';
export type { TourTargetProps } from './components/tour-target';
export { Spotlight } from './components/spotlight';
export type { SpotlightProps, SpotlightShape, SvgModule } from './components/spotlight';

// Re-export core types consumers need
export type {
  WalkLoomConfig,
  TourState,
  TourProgress,
  ResolvedStep,
  StepConfig,
  Placement,
  StepType,
  TourStatus,
  PlatformAdapter,
  PlatformRect,
} from '@walkloom/core';
