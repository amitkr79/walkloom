/**
 * Dimmed overlay with a spotlight cutout around the current step's target.
 *
 * By default it renders inside a transparent `Modal`, so it sits above
 * navigation chrome — a bottom tab bar, a stack header, or any parent with
 * `overflow: hidden` would otherwise paint over a plain absolutely-positioned
 * view.
 *
 * That has one consequence: React Native modals are separate native windows,
 * so an overlay in a Modal and a host app's own Modal or bottom sheet have no
 * defined z-order between them. For a step whose target lives inside a sheet,
 * use `hostMode="inline"` (or `"auto"` with the provider's `modalOpen` flag),
 * which renders the overlay in the normal view tree instead.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode, type Ref } from 'react';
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
  /** Fade duration in ms. Default 220, matching the web theme. */
  duration?: number;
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
  duration = 220,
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

  const [size, setSize] = useState(() => {
    const w = Dimensions.get('window');
    return { width: w.width, height: w.height };
  });

  const fade = useRef(new Animated.Value(0)).current;
  const [reduceMotion, setReduceMotion] = useState(false);
  // Inline hosts are not at the window origin, but target rects are measured in
  // window coordinates, so the cutout has to be shifted by the host's offset.
  const hostRef = useRef<HostHandle | null>(null);
  const [origin, setOrigin] = useState({ x: 0, y: 0 });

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

  // The host is its own layout root; use its measured size, not the window's,
  // so rotation and split-screen stay correct.
  const onLayout = useCallback(
    (e: LayoutChangeEvent) => {
      const { width, height } = e.nativeEvent.layout;
      setSize((prev) =>
        prev.width === width && prev.height === height ? prev : { width, height },
      );
      if (inline) {
        hostRef.current?.measureInWindow?.((x: number, y: number) =>
          setOrigin((prev) => (prev.x === x && prev.y === y ? prev : { x, y })),
        );
      }
      remeasure();
    },
    [remeasure, inline],
  );

  const dismiss = useCallback(() => engine.skip(), [engine]);
  useBackHandler(visible && dismissOnBack, dismiss);

  if (!visible) return null;

  // Window-space rect → host-space, so an inline host draws the hole in the
  // right place. A Modal host sits at the window origin, so this is a no-op.
  const localRect =
    rect && (origin.x || origin.y) ? { ...rect, x: rect.x - origin.x, y: rect.y - origin.y } : rect;

  const body = (
    <Animated.View
      ref={hostRef as Ref<never>}
      style={
        inline
          ? { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, opacity: fade }
          : { flex: 1, opacity: fade }
      }
      onLayout={onLayout}
      pointerEvents="box-none"
    >
      <Pressable
        style={{ position: 'absolute', top: 0, left: 0, width: size.width, height: size.height }}
        onPress={onPress}
        accessibilityRole="none"
        // The cutout is decorative; the tooltip carries the announcement.
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <Spotlight
          rect={localRect}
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
