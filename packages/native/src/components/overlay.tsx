/**
 * Dimmed overlay with a spotlight cutout around the current step's target.
 *
 * By default it renders inside a transparent `Modal`, so it sits above
 * navigation chrome — a bottom tab bar, a stack header, or any parent with
 * `overflow: hidden` would otherwise paint over a plain absolutely-positioned
 * view.
 *
 * Android API 35 (target SDK 35) note: edge-to-edge layouts can place even a
 * `Modal` host at a non-zero window offset. We measure the host container's
 * origin on both `inline` hosts and Android `modal` hosts and shift the target
 * rect into host-local coordinates.
 *
 * For a step whose target lives inside the host app's own Modal or bottom
 * sheet, use `hostMode="inline"` (or `"auto"` with the provider's `modalOpen`
 * flag), which renders the overlay in the normal view tree instead.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Dimensions,
  Modal,
  Platform,
  Pressable,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import type { WalkLoomEngine } from '@walkloom/core';
import { useOptionalNativeContext } from '../provider';
import { useTargetRect } from '../hooks/use-target-rect';
import { useBackHandler } from '../hooks/use-back-handler';
import { Spotlight, type SpotlightShape } from './spotlight';
import { defaultNativeTheme } from '../theme';
import {
  applyRectOffset,
  getNativeStepMeta,
  toHostRelativeRect,
  type OverlayTransitionMode,
} from '../types';
import { useMorphingRect, type SpotlightMorphDriver } from '../morph';

/**
 * Where the overlay mounts.
 *
 * - `modal` (default): inside a transparent `Modal`. Covers tab bars and stack
 *   headers. Do not use for a target inside the app's own Modal or sheet.
 * - `inline`: in the normal view tree, as an absolutely-positioned fill. Use
 *   inside a Modal or bottom sheet; mount it as the sheet's own child.
 * - `auto`: `inline` while the provider's `modalOpen` is true, else `modal`.
 */
export type OverlayHostMode = 'modal' | 'inline' | 'auto';

/** The only thing the overlay asks of its host view. */
interface HostHandle {
  measureInWindow?(cb: (x: number, y: number, w: number, h: number) => void): void;
}

export interface TourOverlayProps {
  engine: WalkLoomEngine;
  /** Dim colour. Defaults to the theme's overlay colour. */
  color?: string;
  /** Peak dim opacity. Default 1, since `color` already carries its own alpha. */
  opacity?: number;
  /** Cutout corner radius. Default 12. */
  radius?: number;
  /** Cutout shape. Use `circle` for avatars and FABs. Default `rect`. */
  shape?: SpotlightShape;
  /** Gap between the target and the cutout edge. Default 6. */
  padding?: number;
  /** Highlight border ring colour (e.g. primary brand accent). Disabled if omitted. */
  highlightBorderColor?: string;
  /** Highlight border ring width (px). Default 3. */
  highlightBorderWidth?: number;
  /**
   * Smoothly morph the spotlight cutout between step targets using
   * `requestAnimationFrame` (or an injected `morphDriver` backed by
   * `react-native-reanimated`). Default `false`.
   */
  morph?: boolean;
  /** Spotlight morph duration in ms. Default `260`. */
  morphDuration?: number;
  /** Optional custom morph driver (e.g. `react-native-reanimated`). */
  morphDriver?: SpotlightMorphDriver;
  /** Fade duration in ms. Default 220, matching the web theme. */
  duration?: number;
  /**
   * Animation cadence:
   * - `'always'` (default): fade on open/close.
   * - `'first-step'`: smooth entrance on tour start, instant between steps.
   * - `'none'`: no backdrop animation.
   */
  transitionMode?: OverlayTransitionMode;
  /**
   * Show a transparent touch-blocking layer while `isPreparing` is true or
   * while a step is active/measuring so users cannot accidentally scroll the
   * underlying screen. Default `true`.
   */
  blockTouches?: boolean;
  /**
   * True while {@link useTourPreparation} is scrolling to top before step 0.
   * Renders only the invisible touch-blocker until the tour turns active.
   */
  isPreparing?: boolean;
  /** Called when the dimmed area is tapped. */
  onPress?: () => void;
  /** Dismiss the tour on Android back. Default true. */
  dismissOnBack?: boolean;
  /** Where to mount. Default `modal`. See {@link OverlayHostMode}. */
  hostMode?: OverlayHostMode;
  children?: ReactNode;
}

export function TourOverlay({
  engine,
  color,
  opacity = 1,
  radius = 12,
  shape = 'rect',
  padding = 6,
  highlightBorderColor,
  highlightBorderWidth = 3,
  morph = false,
  morphDuration = 260,
  morphDriver,
  duration = 220,
  transitionMode = 'always',
  blockTouches = true,
  isPreparing = false,
  onPress,
  dismissOnBack = true,
  hostMode = 'modal',
  children,
}: TourOverlayProps) {
  const ctx = useOptionalNativeContext();
  const theme = ctx?.theme ?? defaultNativeTheme;
  const svg = ctx?.svg ?? null;

  // `auto` follows the host app: while it has a Modal or sheet open, a second
  // Modal would have no defined z-order against it, so render inline instead.
  const inline = hostMode === 'inline' || (hostMode === 'auto' && (ctx?.modalOpen ?? false));

  const { state, rect, remeasure } = useTargetRect(engine);
  const visible = state.status === 'active';
  const stepMeta = getNativeStepMeta(state.currentStep);

  const [size, setSize] = useState(() => {
    const w = Dimensions.get('window');
    return { width: w.width, height: w.height };
  });

  const fade = useRef(new Animated.Value(0)).current;
  const [reduceMotion, setReduceMotion] = useState(false);
  const hasEnteredRef = useRef(false);

  // Measure host origin for inline hosts AND Android API 35+ edge-to-edge modals.
  const needsOriginCalibration = inline || Platform.OS === 'android';
  const hostRef = useRef<HostHandle | null>(null);
  const [origin, setOrigin] = useState({ x: 0, y: 0 });

  const calibrateOrigin = useCallback(() => {
    if (!needsOriginCalibration) return;
    hostRef.current?.measureInWindow?.((x: number, y: number) => {
      if (typeof x === 'number' && typeof y === 'number') {
        setOrigin((prev) => (prev.x === x && prev.y === y ? prev : { x, y }));
      }
    });
  }, [needsOriginCalibration]);

  useEffect(() => {
    let alive = true;
    void AccessibilityInfo.isReduceMotionEnabled?.()
      .then((on) => alive && setReduceMotion(!!on))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!visible) {
      hasEnteredRef.current = false;
      fade.setValue(0);
      return;
    }

    const skipAnim =
      reduceMotion ||
      transitionMode === 'none' ||
      (transitionMode === 'first-step' && hasEnteredRef.current);

    if (skipAnim) {
      fade.setValue(opacity);
      hasEnteredRef.current = true;
      return;
    }

    hasEnteredRef.current = true;
    Animated.timing(fade, {
      toValue: opacity,
      duration,
      useNativeDriver: true,
    }).start();
  }, [visible, opacity, duration, reduceMotion, transitionMode, fade]);

  // Re-calibrate host origin on step transitions in case system bars or layout shifted.
  useEffect(() => {
    if (visible) calibrateOrigin();
  }, [visible, state.currentStepIndex, calibrateOrigin]);

  // The host is its own layout root; use its measured size, not the window's,
  // so rotation and split-screen stay correct.
  const onLayout = useCallback(
    (e: LayoutChangeEvent) => {
      const { width, height } = e.nativeEvent.layout;
      setSize((prev) =>
        prev.width === width && prev.height === height ? prev : { width, height },
      );
      calibrateOrigin();
      remeasure();
    },
    [remeasure, calibrateOrigin],
  );

  const dismiss = useCallback(() => engine.skip(), [engine]);
  useBackHandler(visible && dismissOnBack, dismiss);

  const effectivePadding = stepMeta.highlightPadding ?? padding;
  const effectiveRadius = stepMeta.borderRadius ?? radius;
  const effectiveShape = stepMeta.shape ?? shape;
  const effectiveBorderColor = stepMeta.spotlightBorderColor ?? highlightBorderColor;
  const effectiveBorderWidth = stepMeta.spotlightBorderWidth ?? highlightBorderWidth;

  const offsetRect = rect
    ? applyRectOffset(rect, stepMeta.highlightOffsetX, stepMeta.highlightOffsetY)
    : null;
  const rawLocalRect = offsetRect ? toHostRelativeRect(offsetRect, origin) : null;
  // Keep hook unconditionally above early returns.
  const localRect = useMorphingRect(visible ? rawLocalRect : null, {
    enabled: morph && visible,
    duration: morphDuration,
    reduceMotion,
    driver: morphDriver,
  });

  // Phase 1 preparation: block touches invisibly while scrolling to top.
  if (isPreparing && !visible) {
    if (!blockTouches) return null;
    const blocker = (
      <View
        ref={hostRef as Ref<never>}
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'transparent',
          zIndex: 999998,
          elevation: 999,
        }}
        pointerEvents="auto"
      />
    );
    if (inline) return blocker;
    return (
      <Modal
        visible
        transparent
        animationType="none"
        statusBarTranslucent
        presentationStyle="overFullScreen"
      >
        {blocker}
      </Modal>
    );
  }

  if (!visible) return null;

  const body = (
    <Animated.View
      ref={hostRef as Ref<never>}
      style={
        inline
          ? {
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              zIndex: 999999,
              elevation: 1000,
              opacity: fade,
            }
          : { flex: 1, opacity: fade }
      }
      onLayout={onLayout}
      pointerEvents="box-none"
    >
      {blockTouches ? (
        <View
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: 'transparent',
          }}
          pointerEvents="auto"
        />
      ) : null}

      <Pressable
        style={{ position: 'absolute', top: 0, left: 0, width: size.width, height: size.height }}
        onPress={onPress}
        accessibilityRole="none"
        // The cutout is decorative; the tooltip carries the announcement.
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        pointerEvents={blockTouches || onPress ? 'auto' : 'none'}
      >
        <Spotlight
          rect={localRect}
          width={size.width}
          height={size.height}
          color={color ?? theme.overlay}
          radius={effectiveRadius}
          shape={effectiveShape}
          padding={effectivePadding}
          svg={svg}
          borderColor={effectiveBorderColor}
          borderWidth={effectiveBorderWidth}
        />
      </Pressable>

      <View style={{ flex: 1 }} pointerEvents="box-none">
        {children}
      </View>
    </Animated.View>
  );

  // Inline: no Modal of our own, so it can live inside the host app's sheet
  // without two native windows fighting over z-order. It fills its parent, so
  // mount it as a direct child of the sheet's content view.
  if (inline) return body;

  return (
    <Modal
      visible
      transparent
      animationType="none"
      statusBarTranslucent
      presentationStyle="overFullScreen"
      onRequestClose={dismissOnBack ? dismiss : undefined}
    >
      {body}
    </Modal>
  );
}
