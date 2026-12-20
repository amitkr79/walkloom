import { createElement, type ComponentType } from 'react';
import { View } from 'react-native';
import type { PlatformRect } from '@walkloom/core';

/** Any SVG primitive, accepting the attribute props we pass it. */
type SvgPart = ComponentType<Record<string, unknown>>;

/**
 * The slice of `react-native-svg` the spotlight needs. Pass the module itself:
 * `import * as Svg from 'react-native-svg'`. Injected rather than imported so
 * the package has no required native dependency and Metro never has to resolve
 * `react-native-svg` for apps that don't use it.
 */
export interface SvgModule {
  default?: unknown;
  Svg?: unknown;
  Defs: unknown;
  Mask: unknown;
  Rect: unknown;
}

export type SpotlightShape = 'rect' | 'circle';

export interface SpotlightProps {
  /** Target bounds in host-local coordinates, or null for a full dim. */
  rect: PlatformRect | null;
  width: number;
  height: number;
  color: string;
  /** Corner radius of the cutout. Ignored when `shape` is `circle`. */
  radius?: number;
  shape?: SpotlightShape;
  /** Gap between the target's bounds and the cutout edge. */
  padding?: number;
  svg?: SvgModule | null;
  /** Optional glowing/accent border ring colour drawn around the cutout. */
  borderColor?: string;
  /** Border ring width (px). Default 3 when `borderColor` is provided. */
  borderWidth?: number;
}

/** Cutout geometry. */
export function computeSpotlightHole(
  rect: PlatformRect,
  padding: number,
  shape: SpotlightShape,
): { x: number; y: number; width: number; height: number; rx?: number } {
  if (shape === 'circle') {
    const cx = rect.x + rect.width / 2;
    const cy = rect.y + rect.height / 2;
    const r = Math.max(rect.width, rect.height) / 2 + padding;
    return { x: cx - r, y: cy - r, width: r * 2, height: r * 2, rx: r };
  }
  return {
    x: rect.x - padding,
    y: rect.y - padding,
    width: rect.width + padding * 2,
    height: rect.height + padding * 2,
    rx: undefined,
  };
}

/**
 * Dims the screen with a hole punched over the target.
 *
 * With `svg` injected this is a single masked rect, so the cutout gets real
 * rounded corners (or a circle) and there are no seams. Without it, it falls
 * back to four butted rectangles — correct, but square-cornered.
 */
export function Spotlight({
  rect,
  width,
  height,
  color,
  radius = 12,
  shape = 'rect',
  padding = 6,
  svg,
  borderColor,
  borderWidth = 3,
}: SpotlightProps) {
  const full = { position: 'absolute' as const, top: 0, left: 0, width, height };

  if (!rect) {
    return <View style={{ ...full, backgroundColor: color }} pointerEvents="none" />;
  }

  const hole = computeSpotlightHole(rect, padding, shape);
  const borderRadius = hole.rx ?? radius;

  const ring = borderColor ? (
    <View
      pointerEvents="none"
      style={{
        position: 'absolute',
        left: hole.x,
        top: hole.y,
        width: hole.width,
        height: hole.height,
        borderRadius,
        borderWidth,
        borderColor,
        backgroundColor: 'transparent',
      }}
    />
  ) : null;

  if (svg) {
    const Root = (svg.default ?? svg.Svg) as SvgPart;
    const DefsEl = svg.Defs as SvgPart;
    const MaskEl = svg.Mask as SvgPart;
    const RectEl = svg.Rect as SvgPart;

    // White keeps the dim, black punches the hole through it.
    return (
      <View style={full} pointerEvents="none">
        {createElement(
          Root,
          { style: full, width, height, pointerEvents: 'none' },
          createElement(
            DefsEl,
            { key: 'defs' },
            createElement(
              MaskEl,
              { id: 'walkloom-spotlight' },
              createElement(RectEl, { key: 'all', x: 0, y: 0, width, height, fill: 'white' }),
              createElement(RectEl, {
                key: 'hole',
                x: hole.x,
                y: hole.y,
                width: hole.width,
                height: hole.height,
                rx: borderRadius,
                ry: borderRadius,
                fill: 'black',
              }),
            ),
          ),
          createElement(RectEl, {
            key: 'dim',
            x: 0,
            y: 0,
            width,
            height,
            fill: color,
            mask: 'url(#walkloom-spotlight)',
          }),
        )}
        {ring}
      </View>
    );
  }

  // Fallback: four rects butted against the cutout. Rounded corners aren't
  // possible this way, so the hole is square.
  const right = hole.x + hole.width;
  const bottom = hole.y + hole.height;
  const regions = [
    { top: 0, left: 0, width, height: Math.max(0, hole.y) },
    { top: hole.y, left: 0, width: Math.max(0, hole.x), height: hole.height },
    { top: hole.y, left: right, width: Math.max(0, width - right), height: hole.height },
    { top: bottom, left: 0, width, height: Math.max(0, height - bottom) },
  ];

  return (
    <View style={full} pointerEvents="none">
      {regions.map((r, i) => (
        <View key={i} style={{ position: 'absolute', backgroundColor: color, ...r }} />
      ))}
      {ring}
    </View>
  );
}
