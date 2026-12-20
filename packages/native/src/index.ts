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
 * (overlay, spotlight, multi-variant tooltip, welcome modal, error boundary,
 * voice narration controller, measurement, scrolling, and preparation lifecycle).
 *
 * Safe-area insets, `react-native-svg`, audio playback (`expo-av` / `expo-audio`),
 * and persistent storage (`AsyncStorage` / `MMKV`) are injected rather than
 * imported, so the package adds zero required native dependencies.
 */

// Provider
export { WalkLoomNativeProvider, useNativeEngine } from './provider';
export type { WalkLoomNativeProviderProps } from './provider';

// Native step metadata & helpers
export { getNativeStepMeta, applyRectOffset, toHostRelativeRect } from './types';
export type {
  NativeStepMeta,
  NativeTooltipVariant,
  NativeTooltipLayout,
  OverlayTransitionMode,
} from './types';

// Localized multi-language step builder
export { buildLocalizedNativeSteps } from './config/localized';
export type {
  LocalizedStepTranslation,
  LocalizedNativeStepConfig,
  BuildLocalizedStepsOptions,
} from './config/localized';

// Theme
export { defaultNativeTheme, darkNativeTheme } from './theme';
export type { NativeTheme } from './theme';

// Platform adapter
export { createNativePlatform } from './platform';
export type { NativePlatformConfig, NativeMeasureFn, NativeScrollFn } from './platform';

// Registry
export { ViewRegistry, scopedTargetKey, parseScopedTargetKey } from './registry';

// Navigation adapters (React Navigation / Expo Router)
export {
  createReactNavigationAdapter,
  createExpoRouterAdapter,
  attachStepNavigation,
} from './navigation';
export type {
  NavigationAdapter,
  ReactNavigationRefLike,
  ExpoRouterLike,
  StepWithScreen,
} from './navigation';

// Smooth spotlight morphing (zero-dep rAF default, Reanimated-optional driver)
export { easeOutCubic, interpolateRect, useMorphingRect } from './morph';
export type { SpotlightMorphDriver, UseMorphingRectOptions } from './morph';

// Measurement
export {
  measureTarget,
  measureRelativeTo,
  measureTargetWithRetry,
  waitForRectSettle,
  isUsableRect,
} from './measure';
export type { MeasureRetryOptions, WaitForSettleOptions } from './measure';

// Scrolling
export { createScrollIntoView, scrollToTop } from './scroll';
export type { ScrollSource, ScrollIntoViewOptions } from './scroll';

// Preparation & route-aware lifecycle
export {
  useTourPreparation,
  createTourPreparationController,
  cancelGlobalTourPreparation,
} from './lifecycle';
export type { TourPreparationOptions, UseTourPreparationReturn } from './lifecycle';

// Voice narration (zero-dependency controller + Google Cloud TTS helper)
export {
  NativeVoiceController,
  stopAllNativeVoice,
  VoiceAudioCache,
  buildVoiceCacheKey,
  detectLanguageFromText,
  createGoogleTTSFetcher,
  DEFAULT_GOOGLE_TTS_VOICES,
  useNativeVoice,
} from './voice';
export type {
  UseNativeVoiceReturn,
  NativeAudioPlayer,
  NativePreparedSound,
  NativeVoiceCacheStore,
  NativeVoiceOptions,
  VoiceGender,
  VoiceSynthesizeFn,
  VoiceSynthesisRequest,
  GoogleTTSFetcherConfig,
  GoogleTTSVoiceEntry,
} from './voice';

// Hooks
export { useNativeTour } from './hooks/use-tour';
export type { UseNativeTourReturn } from './hooks/use-tour';
export { useNativeStep } from './hooks/use-step';
export type { UseNativeStepReturn } from './hooks/use-step';
export { useTourTarget } from './hooks/use-tour-target';
export type { UseTourTargetOptions } from './hooks/use-tour-target';
export { useMeasure } from './hooks/use-measure';
export { useTargetRect } from './hooks/use-target-rect';
export type { TargetRectState } from './hooks/use-target-rect';
export { useKeyboardHeight } from './hooks/use-keyboard';
export { useBackHandler } from './hooks/use-back-handler';

// Components
export { TourOverlay } from './components/overlay';
export type { TourOverlayProps, OverlayHostMode } from './components/overlay';
export { TourTooltip, computeTooltipPosition } from './components/tooltip';
export type {
  TourTooltipProps,
  TooltipContext,
  TooltipInsets,
  TooltipVoiceControl,
  ComputeTooltipPositionOptions,
} from './components/tooltip';
export { TourTarget } from './components/tour-target';
export type { TourTargetProps } from './components/tour-target';
export { TourScreen, useOptionalScreenScope } from './components/tour-screen';
export type { TourScreenProps } from './components/tour-screen';
export { Spotlight, computeSpotlightHole } from './components/spotlight';
export type { SpotlightProps, SpotlightShape, SvgModule } from './components/spotlight';
export { TourWelcomeModal } from './components/welcome-modal';
export type { TourWelcomeModalProps } from './components/welcome-modal';
export { TourErrorBoundary } from './components/error-boundary';
export type { TourErrorBoundaryProps } from './components/error-boundary';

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
