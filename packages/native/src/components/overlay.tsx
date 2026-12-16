/**
 * Dimmed overlay with a spotlight cutout around the current step's target.
 *
 * Renders inside a transparent `Modal` so it sits above navigation chrome —
 * a bottom tab bar, a stack header, or any parent with `overflow: hidden`
 * would otherwise paint over a plain absolutely-positioned view.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Animated,
  Dimensions,
  Modal,
  Pressable,
  View,
  AccessibilityInfo,
  type LayoutChangeEvent,
} from 'react-native';
import type { WalkLoomEngine } from '@walkloom/core';
import { useOptionalNativeContext } from '../provider';
import { useTargetRect } from '../hooks/use-target-rect';
import { useBackHandler } from '../hooks/use-back-handler';
import { Spotlight, type SpotlightShape } from './spotlight';
import { defaultNativeTheme } from '../theme';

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
  /** Fade duration in ms. Default 220, matching the web theme. */
  duration?: number;
  /** Called when the dimmed area is tapped. */
  onPress?: () => void;
  /** Dismiss the tour on Android back. Default true. */
  dismissOnBack?: boolean;
  children?: ReactNode;
}

export function TourOverlay({
  engine,
  color,
  opacity = 1,
  radius = 12,
  shape = 'rect',
  padding = 6,
  duration = 220,
  onPress,
  dismissOnBack = true,
  children,
}: TourOverlayProps) {
  const ctx = useOptionalNativeContext();
  const theme = ctx?.theme ?? defaultNativeTheme;
  const svg = ctx?.svg ?? null;

  const { state, rect, remeasure } = useTargetRect(engine);
  const visible = state.status === 'active';

  const [size, setSize] = useState(() => {
    const w = Dimensions.get('window');
    return { width: w.width, height: w.height };
  });

  const fade = useRef(new Animated.Value(0)).current;
  const [reduceMotion, setReduceMotion] = useState(false);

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
    Animated.timing(fade, {
      toValue: visible ? opacity : 0,
      duration: reduceMotion ? 0 : duration,
      useNativeDriver: true,
    }).start();
  }, [visible, opacity, duration, reduceMotion, fade]);

  // The modal is its own layout root; use its measured size, not the window's,
  // so rotation and split-screen stay correct.
  const onLayout = useCallback(
    (e: LayoutChangeEvent) => {
      const { width, height } = e.nativeEvent.layout;
      setSize((prev) =>
        prev.width === width && prev.height === height ? prev : { width, height },
      );
      remeasure();
    },
    [remeasure],
  );

  const dismiss = useCallback(() => engine.skip(), [engine]);
  useBackHandler(visible && dismissOnBack, dismiss);

  if (!visible) return null;

  return (
    <Modal
      visible
      transparent
      animationType="none"
      statusBarTranslucent
      presentationStyle="overFullScreen"
      onRequestClose={dismissOnBack ? dismiss : undefined}
    >
      <Animated.View style={{ flex: 1, opacity: fade }} onLayout={onLayout}>
        <Pressable
          style={{ position: 'absolute', top: 0, left: 0, width: size.width, height: size.height }}
          onPress={onPress}
          accessibilityRole="none"
          // The cutout is decorative; the tooltip carries the announcement.
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <Spotlight
            rect={rect}
            width={size.width}
            height={size.height}
            color={color ?? theme.overlay}
            radius={radius}
            shape={shape}
            padding={padding}
            svg={svg}
          />
        </Pressable>
        <View style={{ flex: 1 }} pointerEvents="box-none">
          {children}
        </View>
      </Animated.View>
    </Modal>
  );
}
