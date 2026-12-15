/**
 * @walkloom/native — React Native bindings for WalkLoom.
 *
 * **NOT VERIFIED ON DEVICE.** There is no Metro/device toolchain in this
 * build environment, so this package has only been tested via mocked unit
 * tests. Do not treat it as production-ready until it has been run on a real
 * iOS Simulator and/or Android Emulator.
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
 */

// Provider
export { WalkLoomNativeProvider, useNativeEngine } from './provider';
export type { WalkLoomNativeProviderProps } from './provider';

// Platform adapter
export { createNativePlatform } from './platform';
export type { NativePlatformConfig, NativeMeasureFn, NativeScrollFn } from './platform';

// Registry
export { ViewRegistry } from './registry';

// Hooks
export { useNativeTour } from './hooks/use-tour';
export type { UseNativeTourReturn } from './hooks/use-tour';
export { useNativeStep } from './hooks/use-step';
export type { UseNativeStepReturn } from './hooks/use-step';
export { useTourTarget } from './hooks/use-tour-target';
export { useMeasure } from './hooks/use-measure';

// Components
export { TourOverlay } from './components/overlay';
export type { TourOverlayProps } from './components/overlay';
export { TourTooltip } from './components/tooltip';
export type { TourTooltipProps, TooltipContext } from './components/tooltip';
export { TourTarget } from './components/tour-target';
export type { TourTargetProps } from './components/tour-target';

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
