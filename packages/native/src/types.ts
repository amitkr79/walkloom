import type { PlatformRect, ResolvedStep, StepConfig } from '@walkloom/core';

/**
 * React Native–specific visual and layout overrides carried on a step's
 * `data.native` field (or top-level `data` for convenience). Keeping these in
 * `StepConfig.data` lets consumers use the battle-tested Rahi Seva layout
 * options without bloating `@walkloom/core`.
 */
export interface NativeStepMeta {
  /** Horizontal offset (px) applied to the measured highlight rect. */
  highlightOffsetX?: number;
  /** Vertical offset (px) applied to the measured highlight rect. */
  highlightOffsetY?: number;
  /** Gap (px) between the target bounds and spotlight cutout edge. */
  highlightPadding?: number;
  /** Corner radius (px) for the spotlight cutout. */
  borderRadius?: number;
  /** Spotlight cutout shape. */
  shape?: 'rect' | 'circle';
  /** Spotlight highlight border ring colour. */
  spotlightBorderColor?: string;
  /** Spotlight highlight border ring width (px). */
  spotlightBorderWidth?: number;
  /** Gap (px) between the spotlight edge and tooltip card. */
  tooltipSpacing?: number;
  /** Manual horizontal offset (px) applied to the tooltip. */
  tooltipOffsetX?: number;
  /** Manual vertical offset (px) applied to the tooltip. */
  tooltipOffsetY?: number;
  /**
   * Compact single-row chrome: moves Mute, Skip, Prev/Next/Finish into a top
   * row above the title and reserves bottom tab-bar clearance so the tooltip
   * never covers navigation tabs.
   */
  compactLayout?: boolean;
  /** Override reserved bottom tab-bar height (px) when `compactLayout` is true. */
  tabBarHeight?: number;
  /** Extra bottom padding (px) when auto-scrolling to bottom elements. */
  bottomScrollPadding?: number;
  /** Disable auto-scrolling for this step. */
  enableAutoScroll?: boolean;
  /** Optional parent ref for `measureLayout` fallback (e.g. FlatList row card). */
  parentRef?: { current: unknown };
  /** Preferred visual variant override for this step. */
  variant?: NativeTooltipVariant;
}

export type NativeTooltipVariant = 'card' | 'floating' | 'sheet';

export type NativeTooltipLayout = 'auto' | 'standard' | 'compact';

export type OverlayTransitionMode = 'always' | 'first-step' | 'none';

/** Extracts `NativeStepMeta` from a `ResolvedStep` or `StepConfig`. */
export function getNativeStepMeta(
  step: ResolvedStep | StepConfig | null | undefined,
): NativeStepMeta {
  if (!step) return {};
  const config = 'config' in step ? step.config : step;
  const data = config.data as (Record<string, unknown> & { native?: NativeStepMeta }) | undefined;
  const raw: NativeStepMeta = data?.native ? data.native : ((data as NativeStepMeta) ?? {});

  const spotlight =
    config.spotlight && typeof config.spotlight === 'object' ? config.spotlight : undefined;

  return {
    ...raw,
    highlightPadding: raw.highlightPadding ?? spotlight?.padding,
    borderRadius: raw.borderRadius ?? spotlight?.borderRadius,
    shape:
      raw.shape ??
      (spotlight?.shape === 'circle' ? 'circle' : spotlight?.shape === 'rect' ? 'rect' : undefined),
    enableAutoScroll: raw.enableAutoScroll ?? (config.scrollIntoView === false ? false : undefined),
  };
}

/** Shifts a rect by optional highlight offsets. */
export function applyRectOffset(rect: PlatformRect, offsetX = 0, offsetY = 0): PlatformRect {
  if (!offsetX && !offsetY) return rect;
  return {
    x: rect.x + offsetX,
    y: rect.y + offsetY,
    width: rect.width,
    height: rect.height,
  };
}

/**
 * Converts a window-space rect into host-local coordinates.
 *
 * Needed for inline overlays AND for Android target SDK 35 (API 35)
 * edge-to-edge windows, where even a `Modal` host may not start at `(0, 0)`.
 */
export function toHostRelativeRect(
  rect: PlatformRect,
  origin: { x: number; y: number },
): PlatformRect {
  if (!origin.x && !origin.y) return rect;
  return {
    x: rect.x - origin.x,
    y: rect.y - origin.y,
    width: rect.width,
    height: rect.height,
  };
}
