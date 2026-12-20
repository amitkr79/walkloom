/**
 * Tooltip positioned against the current step's target.
 *
 * Supports three native presentation variants:
 * - `card` (default): crisp elevated card matching the web Walkloom theme.
 * - `floating`: Rahi Seva's battle-tested minimal overlay — transparent backdrop,
 *   centered bold shadowed title, top-right Mute/Skip, pill navigation buttons.
 * - `sheet`: native bottom-sheet docked cleanly above safe-area bottom inset / keyboard.
 *
 * Both `standard` and `compact` (tab-bar-safe single-row controls) layouts are
 * supported. Height is measured from the rendered view rather than assumed, so
 * flip-and-clamp math always uses the real box.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Dimensions,
  I18nManager,
  Platform,
  Text,
  TouchableOpacity,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import type { WalkLoomEngine, PlatformRect, Placement } from '@walkloom/core';
import { useOptionalNativeContext } from '../provider';
import { useTargetRect } from '../hooks/use-target-rect';
import { useKeyboardHeight } from '../hooks/use-keyboard';
import { defaultNativeTheme, type NativeTheme } from '../theme';
import {
  getNativeStepMeta,
  type NativeTooltipLayout,
  type NativeTooltipVariant,
  type OverlayTransitionMode,
} from '../types';

export interface TooltipVoiceControl {
  isMuted: boolean;
  toggleMute: () => void;
}

export interface TourTooltipProps {
  engine: WalkLoomEngine;
  renderContent?: (ctx: TooltipContext) => ReactNode;
  /** Visual variant. Default `'card'`. */
  variant?: NativeTooltipVariant;
  /** Control layout mode. Default `'auto'` (honours step's `compactLayout`). */
  layout?: NativeTooltipLayout;
  /** Gap between the target and the card. Default 10 (24 for `floating`). */
  offset?: number;
  /** Slide/fade duration in ms. Default 220. */
  duration?: number;
  /** Animation cadence across steps. Default `'always'`. */
  transitionMode?: OverlayTransitionMode;
  /** Centre tooltip horizontally across the screen (always true for `floating`). */
  centerHorizontal?: boolean;
  /** Reserved bottom tab-bar height (px) in compact layout. Defaults to iOS 90 / Android 60. */
  tabBarHeight?: number;
  /** Optional voice controller binding for built-in Mute/Unmute button. */
  voice?: TooltipVoiceControl;
  /** Show top-right Skip action. Default `true` for `floating` / `sheet`, `false` for `card`. */
  showSkip?: boolean;
  /** Override RTL mirroring. Defaults to provider `isRTL` or `I18nManager.isRTL`. */
  isRTL?: boolean;
  /** Custom button labels. */
  nextLabel?: string;
  prevLabel?: string;
  skipLabel?: string;
  finishLabel?: string;
  /** Finish accent colour for `floating` variant. Default `'#0ABE75'`. */
  finishColor?: string;
}

export interface TooltipContext {
  title: string | undefined;
  content: string | undefined;
  index: number;
  total: number;
  isFirst: boolean;
  isLast: boolean;
  isCompact: boolean;
  isRTL: boolean;
  variant: NativeTooltipVariant;
  voice?: TooltipVoiceControl;
  next: () => void;
  prev: () => void;
  skip: () => void;
  complete: () => void;
  theme: NativeTheme;
}

export interface TooltipInsets {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export interface ComputeTooltipPositionOptions {
  /** Centre tooltip horizontally instead of aligning to `target.x`. */
  centerHorizontal?: boolean;
  /** Reserve bottom tab-bar space so controls never cover navigation tabs. */
  compact?: boolean;
  /** Bottom tab-bar clearance (px) when `compact` is true. */
  tabBarHeight?: number;
  /** Manual horizontal offset (px). */
  offsetX?: number;
  /** Manual vertical offset (px). */
  offsetY?: number;
  /** Dock the tooltip at the bottom as a sheet. */
  sheet?: boolean;
  /** Mirror horizontal anchoring and `offsetX` for right-to-left locales. */
  isRTL?: boolean;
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
  options: ComputeTooltipPositionOptions = {},
): { top: number; left: number; maxWidth: number; resolvedPlacement: 'top' | 'bottom' | 'center' } {
  const {
    centerHorizontal = false,
    compact = false,
    tabBarHeight = Platform.OS === 'ios' ? 90 : 60,
    offsetX = 0,
    offsetY = 0,
    sheet = false,
    isRTL = false,
  } = options;

  const minX = insets.left + 16;
  const minY = insets.top + (compact ? 8 : 16);
  const bottomReserved = compact ? insets.bottom + tabBarHeight : insets.bottom + 16;
  const bottomLimit = screen.height - bottomReserved - keyboard;

  const maxWidth = sheet
    ? screen.width - insets.left - insets.right
    : Math.min(screen.width - minX - insets.right - 16, centerHorizontal ? 320 : 340);

  if (sheet) {
    const top = Math.max(minY, screen.height - insets.bottom - keyboard - card.height);
    return {
      top: top + offsetY,
      left: insets.left,
      maxWidth,
      resolvedPlacement: 'bottom',
    };
  }

  const computeLeft = () => {
    const effectiveCardWidth = Math.min(card.width || maxWidth, maxWidth);
    const directionalOffsetX = isRTL ? -offsetX : offsetX;
    const rawLeft = centerHorizontal
      ? screen.width / 2 - effectiveCardWidth / 2
      : target
        ? isRTL
          ? target.x + target.width - effectiveCardWidth
          : target.x
        : isRTL
          ? screen.width - insets.right - 16 - effectiveCardWidth
          : minX;
    return Math.max(
      minX,
      Math.min(rawLeft + directionalOffsetX, screen.width - insets.right - 16 - effectiveCardWidth),
    );
  };

  if (!target) {
    return {
      top: Math.max(minY, (bottomLimit - card.height) / 2 + offsetY),
      left: computeLeft(),
      maxWidth,
      resolvedPlacement: 'center',
    };
  }

  const above = target.y - offset - card.height;
  const below = target.y + target.height + offset;
  const wantsTop = placement.startsWith('top');
  const spaceAbove = target.y - minY;
  const spaceBelow = bottomLimit - (target.y + target.height);

  let top: number;
  let resolvedPlacement: 'top' | 'bottom' = wantsTop ? 'top' : 'bottom';

  if (wantsTop) {
    if (above >= minY) {
      top = above;
      resolvedPlacement = 'top';
    } else if (below + card.height <= bottomLimit) {
      top = below;
      resolvedPlacement = 'bottom';
    } else {
      top = spaceAbove >= spaceBelow ? above : below;
      resolvedPlacement = spaceAbove >= spaceBelow ? 'top' : 'bottom';
    }
  } else {
    if (below + card.height <= bottomLimit) {
      top = below;
      resolvedPlacement = 'bottom';
    } else if (above >= minY) {
      top = above;
      resolvedPlacement = 'top';
    } else {
      top = spaceBelow >= spaceAbove ? below : above;
      resolvedPlacement = spaceBelow >= spaceAbove ? 'bottom' : 'top';
    }
  }

  top += offsetY;

  // Neither side fits cleanly: clamp into view rather than hang off an edge.
  if (top < minY || top + card.height > bottomLimit) {
    top = Math.max(minY, Math.min(top, bottomLimit - card.height));
  }

  return { top, left: computeLeft(), maxWidth, resolvedPlacement };
}

export function TourTooltip({
  engine,
  renderContent,
  variant = 'card',
  layout = 'auto',
  offset,
  duration = 220,
  transitionMode = 'always',
  centerHorizontal,
  tabBarHeight,
  voice,
  showSkip,
  isRTL: isRTLProp,
  nextLabel = 'Next',
  prevLabel,
  skipLabel = 'Skip',
  finishLabel,
  finishColor = '#0ABE75',
}: TourTooltipProps) {
  const ctx = useOptionalNativeContext();
  const theme = ctx?.theme ?? defaultNativeTheme;
  const insets = ctx?.insets ?? { top: 0, bottom: 0, left: 0, right: 0 };
  const isRTL = isRTLProp ?? ctx?.isRTL ?? Boolean(I18nManager?.isRTL);

  const { state, rect } = useTargetRect(engine);
  const keyboard = useKeyboardHeight();

  const [card, setCard] = useState<Box>({ width: 0, height: 0 });
  const [screen, setScreen] = useState(() => {
    const w = Dimensions.get('window');
    return { width: w.width, height: w.height };
  });

  const anim = useRef(new Animated.Value(0)).current;
  const hasEnteredRef = useRef(false);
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
  const isActive = state.status === 'active' && state.currentStep != null;

  useEffect(() => {
    if (!isActive) {
      hasEnteredRef.current = false;
      anim.setValue(0);
      return;
    }

    const skipAnim =
      reduceMotion ||
      transitionMode === 'none' ||
      (transitionMode === 'first-step' && hasEnteredRef.current);

    if (skipAnim) {
      anim.setValue(1);
      hasEnteredRef.current = true;
      return;
    }

    hasEnteredRef.current = true;
    anim.setValue(0);
    Animated.timing(anim, {
      toValue: 1,
      duration,
      useNativeDriver: true,
    }).start();
  }, [isActive, stepKey, duration, reduceMotion, transitionMode, anim]);

  const onLayout = useCallback((e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setCard((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
  }, []);

  if (!isActive || !state.currentStep) return null;

  const step = state.currentStep;
  const stepMeta = getNativeStepMeta(step);
  const effectiveVariant: NativeTooltipVariant = stepMeta.variant ?? variant;
  const isCompact = layout === 'compact' || (layout === 'auto' && Boolean(stepMeta.compactLayout));
  const isFloating = effectiveVariant === 'floating';
  const isSheet = effectiveVariant === 'sheet';

  const placement = step.config.placement ?? 'bottom';
  const effectiveOffset = offset ?? stepMeta.tooltipSpacing ?? (isFloating ? 24 : 10);
  const effectiveCenter = centerHorizontal ?? isFloating;
  const effectiveTabBarHeight = tabBarHeight ?? stepMeta.tabBarHeight;

  const pos = computeTooltipPosition(
    rect,
    card,
    screen,
    insets,
    placement,
    effectiveOffset,
    keyboard,
    {
      centerHorizontal: effectiveCenter,
      compact: isCompact,
      tabBarHeight: effectiveTabBarHeight,
      offsetX: stepMeta.tooltipOffsetX,
      offsetY: stepMeta.tooltipOffsetY,
      sheet: isSheet,
      isRTL,
    },
  );

  const tooltipCtx: TooltipContext = {
    title: step.config.title,
    content: step.config.content,
    index: state.currentStepIndex,
    total: state.steps.length,
    isFirst: state.currentStepIndex <= 0,
    isLast: state.currentStepIndex >= state.steps.length - 1,
    isCompact,
    variant: effectiveVariant,
    isRTL,
    voice,
    next: () => void engine.next(),
    prev: () => void engine.prev(),
    skip: () => void engine.skip(),
    complete: () => void engine.complete(),
    theme,
  };

  // Hidden until measured, so the first frame doesn't flash at the wrong spot.
  const ready = card.height > 0;
  const resolvedShowSkip = showSkip ?? (isFloating || isSheet);

  const animatedStyle = {
    opacity: ready ? anim : 0,
    transform: [
      {
        translateY: anim.interpolate({
          inputRange: [0, 1],
          outputRange: [isSheet ? 24 : pos.resolvedPlacement === 'top' ? -8 : 8, 0],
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
          width: isSheet || isFloating ? pos.maxWidth : undefined,
          maxWidth: pos.maxWidth,
          zIndex: 1000000,
          elevation: 1001,
        },
        animatedStyle,
      ]}
      accessible
      accessibilityRole="alert"
      accessibilityLabel={[step.config.title, step.config.content].filter(Boolean).join('. ')}
      accessibilityViewIsModal
    >
      {renderContent ? (
        renderContent(tooltipCtx)
      ) : isFloating ? (
        <FloatingCard
          ctx={tooltipCtx}
          showSkip={resolvedShowSkip}
          nextLabel={nextLabel}
          prevLabel={prevLabel ?? 'Previous'}
          skipLabel={skipLabel}
          finishLabel={finishLabel ?? 'Finish'}
          finishColor={finishColor}
        />
      ) : isSheet ? (
        <SheetCard
          ctx={tooltipCtx}
          bottomInset={insets.bottom}
          showSkip={resolvedShowSkip}
          nextLabel={nextLabel}
          prevLabel={prevLabel ?? 'Back'}
          skipLabel={skipLabel}
          finishLabel={finishLabel ?? 'Done'}
        />
      ) : (
        <DefaultCard
          ctx={tooltipCtx}
          showSkip={resolvedShowSkip}
          nextLabel={nextLabel}
          prevLabel={prevLabel ?? 'Back'}
          skipLabel={skipLabel}
          finishLabel={finishLabel ?? 'Done'}
        />
      )}
    </Animated.View>
  );
}

interface VariantCardProps {
  ctx: TooltipContext;
  showSkip: boolean;
  nextLabel: string;
  prevLabel: string;
  skipLabel: string;
  finishLabel: string;
  finishColor?: string;
  bottomInset?: number;
}

/**
 * Rahi Seva's battle-tested minimal floating overlay tooltip:
 * transparent background, bold white shadowed title, top-right Mute/Skip,
 * and optional compact single-row action bar.
 */
function FloatingCard({
  ctx,
  showSkip,
  nextLabel,
  prevLabel,
  skipLabel,
  finishLabel,
  finishColor = '#0ABE75',
}: VariantCardProps) {
  const t = ctx.theme;
  const rowDir = ctx.isRTL ? ('row-reverse' as const) : ('row' as const);
  const navButtons = (compact: boolean) => (
    <>
      {!ctx.isFirst ? (
        <TouchableOpacity
          onPress={ctx.prev}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel="Previous step"
          style={{
            paddingVertical: compact ? 8 : 11,
            paddingHorizontal: compact ? 12 : 22,
            backgroundColor: 'rgba(255, 255, 255, 0.22)',
            borderRadius: compact ? 6 : 8,
            minWidth: compact ? 74 : 96,
            alignItems: 'center',
          }}
        >
          <Text style={{ color: '#ffffff', fontSize: 14, fontWeight: '600' }}>{prevLabel}</Text>
        </TouchableOpacity>
      ) : null}

      <TouchableOpacity
        onPress={ctx.isLast ? ctx.complete : ctx.next}
        hitSlop={6}
        accessibilityRole="button"
        accessibilityLabel={ctx.isLast ? 'Finish tour' : 'Next step'}
        style={{
          paddingVertical: compact ? 8 : 11,
          paddingHorizontal: compact ? 18 : 28,
          backgroundColor: ctx.isLast ? finishColor : t.primary,
          borderRadius: compact ? 6 : 8,
          minWidth: compact ? 74 : 96,
          alignItems: 'center',
        }}
      >
        <Text
          style={{
            color: ctx.isLast ? '#ffffff' : t.primaryText,
            fontSize: 14,
            fontWeight: '700',
          }}
        >
          {ctx.isLast ? finishLabel : nextLabel}
        </Text>
      </TouchableOpacity>
    </>
  );

  return (
    <View style={{ padding: 12 }}>
      <View
        style={{
          flexDirection: rowDir,
          justifyContent: 'flex-end',
          alignItems: 'center',
          gap: 8,
          marginBottom: 6,
        }}
      >
        {ctx.voice ? (
          <TouchableOpacity
            onPress={ctx.voice.toggleMute}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={ctx.voice.isMuted ? 'Unmute narration' : 'Mute narration'}
            style={{
              paddingHorizontal: 10,
              height: 36,
              borderRadius: 18,
              backgroundColor: 'rgba(255, 255, 255, 0.2)',
              justifyContent: 'center',
              alignItems: 'center',
            }}
          >
            <Text style={{ color: t.primary, fontSize: 13, fontWeight: '700' }}>
              {ctx.voice.isMuted ? 'Muted' : 'Sound'}
            </Text>
          </TouchableOpacity>
        ) : null}

        {showSkip ? (
          <TouchableOpacity
            onPress={ctx.skip}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={skipLabel}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              paddingVertical: 6,
              paddingHorizontal: 10,
            }}
          >
            <Text style={{ color: t.primary, fontSize: 15, fontWeight: '600', marginRight: 3 }}>
              {skipLabel}
            </Text>
            <Text style={{ color: t.primary, fontSize: 19, fontWeight: '700' }}>›</Text>
          </TouchableOpacity>
        ) : null}

        {ctx.isCompact ? navButtons(true) : null}
      </View>

      {ctx.title ? (
        <Text
          accessibilityRole="header"
          style={{
            fontSize: 20,
            fontWeight: '700',
            color: '#ffffff',
            textAlign: 'center',
            lineHeight: 28,
            letterSpacing: 0.3,
            textShadowColor: 'rgba(0, 0, 0, 0.55)',
            textShadowOffset: { width: 0, height: 2 },
            textShadowRadius: 4,
          }}
        >
          {ctx.title}
        </Text>
      ) : null}

      {ctx.content && !ctx.isCompact ? (
        <Text
          style={{
            marginTop: 6,
            fontSize: 14,
            lineHeight: 20,
            color: 'rgba(255, 255, 255, 0.9)',
            textAlign: 'center',
            textShadowColor: 'rgba(0, 0, 0, 0.45)',
            textShadowOffset: { width: 0, height: 1 },
            textShadowRadius: 3,
          }}
        >
          {ctx.content}
        </Text>
      ) : null}

      {!ctx.isCompact ? (
        <View
          style={{
            flexDirection: rowDir,
            justifyContent: 'center',
            alignItems: 'center',
            gap: 12,
            marginTop: 14,
          }}
        >
          {navButtons(false)}
        </View>
      ) : null}
    </View>
  );
}

/** Native bottom-sheet card docked above the safe area and keyboard. */
function SheetCard({
  ctx,
  showSkip,
  nextLabel,
  prevLabel,
  skipLabel,
  finishLabel,
  bottomInset = 0,
}: VariantCardProps) {
  const t = ctx.theme;
  const rowDir = ctx.isRTL ? ('row-reverse' as const) : ('row' as const);
  const textAlign = ctx.isRTL ? ('right' as const) : ('left' as const);
  return (
    <View
      style={{
        backgroundColor: t.bg,
        borderTopLeftRadius: Math.max(18, t.radius + 4),
        borderTopRightRadius: Math.max(18, t.radius + 4),
        borderTopWidth: 1,
        borderColor: t.border,
        paddingHorizontal: t.padding + 2,
        paddingTop: 12,
        paddingBottom: Math.max(16, bottomInset + 12),
        shadowColor: '#09090b',
        shadowOffset: { width: 0, height: -4 },
        shadowOpacity: 0.14,
        shadowRadius: 18,
        elevation: 12,
      }}
    >
      <View
        style={{
          alignSelf: 'center',
          width: 36,
          height: 4,
          borderRadius: 2,
          backgroundColor: t.border,
          marginBottom: 12,
        }}
      />

      <View
        style={{
          flexDirection: rowDir,
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: 6,
        }}
      >
        <Text style={{ fontSize: t.fontSizeSm, color: t.textSecondary }}>
          {ctx.index + 1} of {ctx.total}
        </Text>

        <View style={{ flexDirection: rowDir, alignItems: 'center', gap: 10 }}>
          {ctx.voice ? (
            <TouchableOpacity
              onPress={ctx.voice.toggleMute}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={ctx.voice.isMuted ? 'Unmute narration' : 'Mute narration'}
            >
              <Text style={{ fontSize: t.fontSizeSm, color: t.textSecondary, fontWeight: '600' }}>
                {ctx.voice.isMuted ? 'Muted' : 'Sound'}
              </Text>
            </TouchableOpacity>
          ) : null}

          {showSkip ? (
            <TouchableOpacity
              onPress={ctx.skip}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={skipLabel}
            >
              <Text style={{ fontSize: t.fontSizeSm, color: t.textSecondary, fontWeight: '600' }}>
                {skipLabel}
              </Text>
            </TouchableOpacity>
          ) : null}
        </View>
      </View>

      {ctx.title ? (
        <Text
          style={{
            fontSize: t.fontSizeLg + 2,
            fontWeight: '700',
            color: t.text,
            marginBottom: 6,
            textAlign,
          }}
          accessibilityRole="header"
        >
          {ctx.title}
        </Text>
      ) : null}

      {ctx.content ? (
        <Text
          style={{ fontSize: t.fontSizeBase, lineHeight: 21, color: t.textSecondary, textAlign }}
        >
          {ctx.content}
        </Text>
      ) : null}

      <View
        style={{
          flexDirection: rowDir,
          alignItems: 'center',
          justifyContent: ctx.isFirst ? 'flex-end' : 'space-between',
          marginTop: 16,
          gap: t.gap,
        }}
      >
        {!ctx.isFirst ? (
          <TouchableOpacity
            onPress={ctx.prev}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Previous step"
            style={{
              paddingHorizontal: 16,
              paddingVertical: 11,
              borderRadius: Math.max(8, t.radius - 4),
              borderWidth: 1,
              borderColor: t.border,
            }}
          >
            <Text style={{ fontSize: t.fontSizeBase, color: t.text, fontWeight: '500' }}>
              {prevLabel}
            </Text>
          </TouchableOpacity>
        ) : null}

        <TouchableOpacity
          onPress={ctx.isLast ? ctx.complete : ctx.next}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={ctx.isLast ? 'Finish tour' : 'Next step'}
          style={{
            flex: ctx.isFirst ? 1 : undefined,
            backgroundColor: t.primary,
            borderRadius: Math.max(8, t.radius - 4),
            paddingHorizontal: 24,
            paddingVertical: 12,
            alignItems: 'center',
          }}
        >
          <Text style={{ fontSize: t.fontSizeBase, color: t.primaryText, fontWeight: '600' }}>
            {ctx.isLast ? finishLabel : nextLabel}
          </Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

function DefaultCard({
  ctx,
  showSkip,
  nextLabel,
  prevLabel,
  skipLabel,
  finishLabel,
}: VariantCardProps) {
  const t = ctx.theme;
  const rowDir = ctx.isRTL ? ('row-reverse' as const) : ('row' as const);
  const textAlign = ctx.isRTL ? ('right' as const) : ('left' as const);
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
      {ctx.voice || showSkip ? (
        <View
          style={{
            flexDirection: rowDir,
            justifyContent: 'flex-end',
            alignItems: 'center',
            gap: 10,
            marginBottom: 6,
          }}
        >
          {ctx.voice ? (
            <TouchableOpacity
              onPress={ctx.voice.toggleMute}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={ctx.voice.isMuted ? 'Unmute narration' : 'Mute narration'}
            >
              <Text style={{ fontSize: t.fontSizeSm, color: t.textSecondary, fontWeight: '600' }}>
                {ctx.voice.isMuted ? 'Muted' : 'Sound'}
              </Text>
            </TouchableOpacity>
          ) : null}
          {showSkip ? (
            <TouchableOpacity
              onPress={ctx.skip}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={skipLabel}
            >
              <Text style={{ fontSize: t.fontSizeSm, color: t.textSecondary, fontWeight: '600' }}>
                {skipLabel}
              </Text>
            </TouchableOpacity>
          ) : null}
        </View>
      ) : null}

      {ctx.title ? (
        <Text
          style={{
            fontSize: t.fontSizeLg,
            fontWeight: '600',
            color: t.text,
            marginBottom: 6,
            letterSpacing: -0.2,
            textAlign,
          }}
          accessibilityRole="header"
        >
          {ctx.title}
        </Text>
      ) : null}

      {ctx.content ? (
        <Text
          style={{ fontSize: t.fontSizeBase, lineHeight: 20, color: t.textSecondary, textAlign }}
        >
          {ctx.content}
        </Text>
      ) : null}

      <View
        style={{
          flexDirection: rowDir,
          alignItems: 'center',
          justifyContent: 'space-between',
          marginTop: t.padding - 2,
        }}
      >
        <Text style={{ fontSize: t.fontSizeSm, color: t.textSecondary }}>
          {ctx.index + 1} of {ctx.total}
        </Text>

        <View style={{ flexDirection: rowDir, alignItems: 'center', gap: t.gap }}>
          {!ctx.isFirst && (
            <TouchableOpacity
              onPress={ctx.prev}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Previous step"
            >
              <Text style={{ fontSize: t.fontSizeBase, color: t.textSecondary, fontWeight: '500' }}>
                {prevLabel}
              </Text>
            </TouchableOpacity>
          )}

          <TouchableOpacity
            onPress={ctx.isLast ? ctx.complete : ctx.next}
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
              {ctx.isLast ? finishLabel : nextLabel}
            </Text>
          </TouchableOpacity>
        </View>
      </View>
    </View>
  );
}
