import type { RefObject } from 'react';
import { Dimensions } from 'react-native';
import { measureTarget } from './measure';
import type { NativeScrollFn } from './platform';

interface ScrollableView {
  scrollTo(options: { x?: number; y?: number; animated?: boolean }): void;
}

/** A ScrollView/FlatList ref, or a getter for the currently active one. */
export type ScrollSource =
  RefObject<unknown> | (() => { scrollTo?: unknown; scrollToOffset?: unknown } | null | undefined);

function resolveScrollable(source: ScrollSource): ScrollableView | null {
  const raw =
    typeof source === 'function' ? source() : (source as RefObject<unknown> | null)?.current;
  if (!raw) return null;

  const node = raw as Record<string, unknown>;
  // ScrollView exposes scrollTo; FlatList/SectionList expose scrollToOffset.
  if (typeof node['scrollTo'] === 'function') return raw as ScrollableView;
  if (typeof node['scrollToOffset'] === 'function') {
    const list = node as unknown as {
      scrollToOffset(o: { offset: number; animated?: boolean }): void;
    };
    return {
      scrollTo: ({ y = 0, animated }) => list.scrollToOffset({ offset: y, animated }),
    };
  }
  // Animated.ScrollView and others hide the node one level down.
  const inner = node['getScrollResponder'];
  if (typeof inner === 'function') {
    const responder = (inner as () => unknown).call(raw);
    if (responder && typeof (responder as Record<string, unknown>)['scrollTo'] === 'function') {
      return responder as ScrollableView;
    }
  }
  return null;
}

export interface ScrollIntoViewOptions {
  /** Gap kept between the target and the screen edge. Default 120. */
  padding?: number;
  /** Current scroll offset, if you track it. Improves accuracy. */
  getOffset?: () => number;
}

/**
 * Builds a `scrollTo` for {@link createNativePlatform} that brings an
 * off-screen target into view before the step is shown.
 *
 * Measurement is in window coordinates, so the target's distance from the
 * viewport centre is added to the scroll view's current offset.
 *
 * @example
 * ```tsx
 * const listRef = useRef<ScrollView>(null);
 * <WalkLoomNativeProvider scrollTo={createScrollIntoView(listRef)}>
 * ```
 */
export function createScrollIntoView(
  source: ScrollSource,
  options: ScrollIntoViewOptions = {},
): NativeScrollFn {
  const { padding = 120, getOffset } = options;

  return async (ref, scrollOptions) => {
    const scrollable = resolveScrollable(source);
    if (!scrollable) return;

    const rect = await measureTarget(ref);
    if (!rect) return;

    const screen = Dimensions.get('window');
    const pad = scrollOptions?.padding ?? padding;

    // Already comfortably inside the viewport: leave the scroll position alone.
    if (rect.y >= pad && rect.y + rect.height <= screen.height - pad) return;

    const current = getOffset?.() ?? 0;
    const delta = rect.y - pad;

    scrollable.scrollTo({
      y: Math.max(0, current + delta),
      animated: scrollOptions?.behavior !== 'instant',
    });
  };
}
