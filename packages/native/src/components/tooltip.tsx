/**
 * Tooltip positioned against the current step's target.
 *
 * Its height is measured from the rendered view rather than assumed, so the
 * flip-and-clamp logic knows the real box and the card can't run off-screen.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Animated,
  Dimensions,
  Text,
  TouchableOpacity,
  View,
  AccessibilityInfo,
  type LayoutChangeEvent,
} from 'react-native';
import type { WalkLoomEngine, PlatformRect, Placement } from '@walkloom/core';
import { useOptionalNativeContext } from '../provider';
import { useTargetRect } from '../hooks/use-target-rect';
import { useKeyboardHeight } from '../hooks/use-keyboard';
import { defaultNativeTheme, type NativeTheme } from '../theme';

export interface TourTooltipProps {
  engine: WalkLoomEngine;
  renderContent?: (ctx: TooltipContext) => ReactNode;
  /** Gap between the target and the card. Default 10. */
  offset?: number;
  /** Slide/fade duration in ms. Default 220. */
  duration?: number;
}

export interface TooltipContext {
  title: string | undefined;
  content: string | undefined;
  index: number;
  total: number;
  isFirst: boolean;
  isLast: boolean;
  next: () => void;
  prev: () => void;
  skip: () => void;
  theme: NativeTheme;
}

export interface TooltipInsets {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

interface Box {
  width: number;
  height: number;
}

/**
 * Chooses a position for the card. Prefers the requested side, flips to the
 * other when it doesn't fit, and clamps into the safe area as a last resort.
 */
export function computeTooltipPosition(
  target: PlatformRect | null,
  card: Box,
  screen: Box,
  insets: TooltipInsets,
  placement: Placement = 'bottom',
  offset = 10,
  keyboard = 0,
): { top: number; left: number; maxWidth: number } {
  const minX = insets.left + 16;
  const minY = insets.top + 16;
  const maxWidth = Math.min(screen.width - minX - insets.right - 16, 340);
  const bottomLimit = screen.height - insets.bottom - keyboard - 16;

  if (!target) {
    return {
      top: Math.max(minY, (bottomLimit - card.height) / 2),
      left: minX,
      maxWidth,
    };
  }

  const above = target.y - offset - card.height;
  const below = target.y + target.height + offset;
  const wantsTop = placement.startsWith('top');

  let top: number;
  if (wantsTop) {
    top = above >= minY ? above : below;
  } else {
    top = below + card.height <= bottomLimit ? below : above;
  }

  // Neither side fits: clamp into view rather than hang off an edge.
  if (top < minY || top + card.height > bottomLimit) {
    top = Math.max(minY, Math.min(top, bottomLimit - card.height));
  }

  const left = Math.max(
    minX,
    Math.min(
      target.x,
      screen.width - insets.right - 16 - Math.min(card.width || maxWidth, maxWidth),
    ),
  );

  return { top, left, maxWidth };
}

export function TourTooltip({
  engine,
  renderContent,
  offset = 10,
  duration = 220,
}: TourTooltipProps) {
  const ctx = useOptionalNativeContext();
  const theme = ctx?.theme ?? defaultNativeTheme;
  const insets = ctx?.insets ?? { top: 0, bottom: 0, left: 0, right: 0 };

  const { state, rect } = useTargetRect(engine);
  const keyboard = useKeyboardHeight();

  const [card, setCard] = useState<Box>({ width: 0, height: 0 });
  const [screen, setScreen] = useState(() => {
    const w = Dimensions.get('window');
    return { width: w.width, height: w.height };
  });

  const anim = useRef(new Animated.Value(0)).current;
  const [reduceMotion, setReduceMotion] = useState(false);

  useEffect(() => {
    const sub = Dimensions.addEventListener(
      'change',
      ({ window: win }: { window: { width: number; height: number } }) =>
        setScreen({ width: win.width, height: win.height }),
    );
    return () => sub?.remove?.();
  }, []);

  useEffect(() => {
    let alive = true;
    void AccessibilityInfo.isReduceMotionEnabled?.()
      .then((on) => alive && setReduceMotion(!!on))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const stepKey = `${state.currentStepIndex}`;
  useEffect(() => {
    // Re-run the entrance on each step so the card settles into its new spot.
    anim.setValue(0);
    Animated.timing(anim, {
      toValue: 1,
      duration: reduceMotion ? 0 : duration,
      useNativeDriver: true,
    }).start();
  }, [stepKey, duration, reduceMotion, anim]);

  const onLayout = useCallback((e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setCard((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
  }, []);

  if (state.status !== 'active' || !state.currentStep) return null;

  const step = state.currentStep;
  const placement = step.config.placement ?? 'bottom';
  const pos = computeTooltipPosition(rect, card, screen, insets, placement, offset, keyboard);

  const tooltipCtx: TooltipContext = {
    title: step.config.title,
    content: step.config.content,
    index: state.currentStepIndex,
    total: state.steps.length,
    isFirst: state.currentStepIndex <= 0,
    isLast: state.currentStepIndex >= state.steps.length - 1,
    next: () => engine.next(),
    prev: () => engine.prev(),
    skip: () => engine.skip(),
    theme,
  };

  // Hidden until measured, so the first frame doesn't flash at the wrong spot.
  const ready = card.height > 0;

  const animatedStyle = {
    opacity: ready ? anim : 0,
    transform: [
      {
        translateY: anim.interpolate({
          inputRange: [0, 1],
          outputRange: [placement.startsWith('top') ? -8 : 8, 0],
        }),
      },
    ],
  };

  return (
    <Animated.View
      onLayout={onLayout}
      style={[
        {
          position: 'absolute',
          top: pos.top,
          left: pos.left,
          maxWidth: pos.maxWidth,
        },
        animatedStyle,
      ]}
      accessible
      accessibilityRole="alert"
      accessibilityLabel={[step.config.title, step.config.content].filter(Boolean).join('. ')}
      accessibilityViewIsModal
    >
      {renderContent ? renderContent(tooltipCtx) : <DefaultCard ctx={tooltipCtx} engine={engine} />}
    </Animated.View>
  );
}

function DefaultCard({ ctx, engine }: { ctx: TooltipContext; engine: WalkLoomEngine }) {
  const t = ctx.theme;
  return (
    <View
      style={{
        backgroundColor: t.bg,
        borderRadius: t.radius,
        borderWidth: 1,
        borderColor: t.border,
        padding: t.padding,
        // Layered soft shadow, matching the web default theme.
        shadowColor: '#09090b',
        shadowOffset: { width: 0, height: 8 },
        shadowOpacity: 0.12,
        shadowRadius: 24,
        elevation: 8,
      }}
    >
      {ctx.title ? (
        <Text
          style={{
            fontSize: t.fontSizeLg,
            fontWeight: '600',
            color: t.text,
            marginBottom: 6,
            letterSpacing: -0.2,
          }}
          accessibilityRole="header"
        >
          {ctx.title}
        </Text>
      ) : null}

      {ctx.content ? (
        <Text style={{ fontSize: t.fontSizeBase, lineHeight: 20, color: t.textSecondary }}>
          {ctx.content}
        </Text>
      ) : null}

      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginTop: t.padding - 2,
        }}
      >
        <Text style={{ fontSize: t.fontSizeSm, color: t.textSecondary }}>
          {ctx.index + 1} of {ctx.total}
        </Text>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.gap }}>
          {!ctx.isFirst && (
            <TouchableOpacity
              onPress={ctx.prev}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Previous step"
            >
              <Text style={{ fontSize: t.fontSizeBase, color: t.textSecondary, fontWeight: '500' }}>
                Back
              </Text>
            </TouchableOpacity>
          )}

          <TouchableOpacity
            onPress={ctx.isLast ? () => engine.complete() : ctx.next}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={ctx.isLast ? 'Finish tour' : 'Next step'}
            style={{
              backgroundColor: t.primary,
              borderRadius: Math.max(8, t.radius - 6),
              paddingHorizontal: 14,
              paddingVertical: 8,
            }}
          >
            <Text style={{ fontSize: t.fontSizeBase, color: t.primaryText, fontWeight: '600' }}>
              {ctx.isLast ? 'Done' : 'Next'}
            </Text>
          </TouchableOpacity>
        </View>
      </View>
    </View>
  );
}
