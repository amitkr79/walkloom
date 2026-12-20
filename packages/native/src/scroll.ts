import type { RefObject } from 'react';
import { Dimensions } from 'react-native';
import { measureRelativeTo, measureTarget, waitForRectSettle } from './measure';
import type { NativeScrollFn } from './platform';

interface ScrollableView {
  scrollTo(options: { x?: number; y?: number; animated?: boolean }): void;
}

interface RawScrollable {
  scrollTo?: unknown;
  scrollToOffset?: unknown;
  scrollToIndex?: unknown;
  getScrollResponder?: unknown;
}

/** A ScrollView/FlatList ref, or a getter for the currently active one. */
export type ScrollSource = RefObject<unknown> | (() => RawScrollable | null | undefined);

function resolveRawScrollNode(source: ScrollSource): unknown {
  return typeof source === 'function' ? source() : (source as RefObject<unknown> | null)?.current;
}

/**
 * Resolves a single scroll dispatch method for a ScrollView, FlatList,
 * SectionList, or Animated.ScrollView. Using strictly ONE method avoids
 * conflicting scroll animations (FlatList can expose both `scrollToOffset`
 * and `scrollTo`).
 */
function resolveScrollable(source: ScrollSource): ScrollableView | null {
  const raw = resolveRawScrollNode(source);
  if (!raw) return null;

  const node = raw as RawScrollable;
  if (typeof node.scrollToOffset === 'function') {
    const list = node as { scrollToOffset(o: { offset: number; animated?: boolean }): void };
    return {
      scrollTo: ({ y = 0, animated }) => list.scrollToOffset({ offset: y, animated }),
    };
  }
  if (typeof node.scrollTo === 'function') {
    return raw as ScrollableView;
  }
  if (typeof node.getScrollResponder === 'function') {
    const responder = (node.getScrollResponder as () => unknown).call(raw);
    if (responder && typeof (responder as RawScrollable).scrollTo === 'function') {
      return responder as ScrollableView;
    }
  }
  return null;
}

/**
 * Scrolls a ScrollView / FlatList / SectionList back to the top using a single
 * non-conflicting scroll method. Used during tour preparation before measuring
 * the first step.
 */
export function scrollToTop(source: ScrollSource, options: { animated?: boolean } = {}): boolean {
  const raw = resolveRawScrollNode(source);
  if (!raw) return false;
  const animated = options.animated ?? true;
  const node = raw as RawScrollable;

  try {
    if (typeof node.scrollToOffset === 'function') {
      (node as { scrollToOffset(o: { offset: number; animated?: boolean }): void }).scrollToOffset({
        offset: 0,
        animated,
      });
      return true;
    }
    if (typeof node.scrollTo === 'function') {
      (node as ScrollableView).scrollTo({ y: 0, animated });
      return true;
    }
    if (typeof node.scrollToIndex === 'function') {
      (
        node as {
          scrollToIndex(o: { index: number; animated?: boolean; viewPosition?: number }): void;
        }
      ).scrollToIndex({ index: 0, animated, viewPosition: 0 });
      return true;
    }
    if (typeof node.getScrollResponder === 'function') {
      const responder = (node.getScrollResponder as () => unknown).call(raw);
      if (responder && typeof (responder as RawScrollable).scrollTo === 'function') {
        (responder as ScrollableView).scrollTo({ y: 0, animated });
        return true;
      }
    }
  } catch {
    // Empty lists throw from scrollToIndex; fail softly.
  }
  return false;
}

export interface ScrollIntoViewOptions {
  /** Gap kept between the target and the screen edge. Default 120. */
  padding?: number;
  /** Extra padding reserved below bottom elements (e.g. submit buttons). Default 0. */
  bottomPadding?: number;
  /** Current scroll offset, if you track it. Improves window-relative fallback accuracy. */
  getOffset?: () => number;
  /**
   * Alignment strategy:
   * - `'nearest'` (default): only scroll when outside the padded viewport.
   * - `'center'`: centre the target inside the scroll viewport (great for long forms).
   */
  align?: 'nearest' | 'center';
  /**
   * Set for a list rendered with `inverted` (chat transcripts, including
   * `GiftedChat`). Offsets grow downward on an inverted list, so moving the
   * target up the screen means increasing the offset, not decreasing it.
   */
  inverted?: boolean;
  /**
   * Wait until the target stops moving after scrolling before resolving, so
   * the spotlight measures the final position instead of a mid-scroll frame.
   * Default `false` (returns immediately after issuing `scrollTo`).
   */
  waitForSettle?: boolean;
  /** Max settle wait in ms when `waitForSettle` is enabled. Default 600. */
  settleTimeoutMs?: number;
  /** Poll interval in ms when `waitForSettle` is enabled. Default 48. */
  settleIntervalMs?: number;
}

/**
 * Builds a `scrollTo` for {@link createNativePlatform} that brings an
 * off-screen target into view before the step is shown.
 *
 * Strategy:
 * 1. For non-inverted views, tries `measureLayout(scrollNode)` first to obtain
 *    exact content-relative coordinates without needing `getOffset`.
 * 2. Falls back to `measureInWindow` + `getOffset` (always used for `inverted`
 *    lists where the content axis runs opposite to the screen axis).
 * 3. Uses strictly one scroll dispatch method (`scrollToOffset` for FlatList,
 *    `scrollTo` for ScrollView).
 * 4. Optionally polls until the target's rect settles across two frames.
 *
 * @example
 * ```tsx
 * const listRef = useRef<ScrollView>(null);
 * const engine = useNativeEngine(config, {
 *   scrollTo: createScrollIntoView(listRef, { align: 'center' }),
 * });
 * ```
 */
export function createScrollIntoView(
  source: ScrollSource,
  options: ScrollIntoViewOptions = {},
): NativeScrollFn {
  const {
    padding = 120,
    bottomPadding = 0,
    getOffset,
    align = 'nearest',
    inverted = false,
    waitForSettle = false,
    settleTimeoutMs = 600,
    settleIntervalMs = 48,
  } = options;

  return async (ref, scrollOptions) => {
    const raw = resolveRawScrollNode(source);
    const scrollable = resolveScrollable(source);
    if (!raw || !scrollable) return;

    const screen = Dimensions.get('window');
    const pad = scrollOptions?.padding ?? padding;
    const animated = scrollOptions?.behavior !== 'instant';

    // Check window bounds first so targets already comfortably on screen don't jump.
    const windowRect = await measureTarget(ref);
    if (
      windowRect &&
      align === 'nearest' &&
      windowRect.y >= pad &&
      windowRect.y + windowRect.height <= screen.height - pad - bottomPadding
    ) {
      return;
    }

    let targetY: number | null = null;

    // Strategy 1: true content-relative offset via measureLayout (non-inverted only).
    if (!inverted) {
      const contentRect = await measureRelativeTo(ref, raw);
      if (contentRect) {
        const scrollBounds = await measureTarget(raw);
        const viewportH = scrollBounds?.height || screen.height;
        if (align === 'center') {
          targetY = Math.max(
            0,
            contentRect.y + contentRect.height / 2 - viewportH / 2 + bottomPadding,
          );
        } else {
          targetY = Math.max(0, contentRect.y - pad + bottomPadding);
        }
      }
    }

    // Strategy 2: window-relative delta + tracked offset (handles inverted lists & fallback).
    if (targetY === null) {
      if (!windowRect) return;
      const current = getOffset?.() ?? 0;
      const desiredY =
        align === 'center'
          ? screen.height / 2 - windowRect.height / 2 - bottomPadding
          : pad - bottomPadding;
      const delta = windowRect.y - desiredY;
      targetY = Math.max(0, inverted ? current - delta : current + delta);
    }

    scrollable.scrollTo({ y: targetY, animated });

    if (waitForSettle && animated) {
      await waitForRectSettle(ref, undefined, {
        timeoutMs: settleTimeoutMs,
        intervalMs: settleIntervalMs,
      });
    }
  };
}
