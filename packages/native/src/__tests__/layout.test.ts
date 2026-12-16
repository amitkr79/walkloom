/**
 * Positioning, measurement and spotlight geometry.
 *
 * These cover the maths that used to be wrong: a hardcoded tooltip height, a
 * single measurement attempt, and no safe-area awareness.
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('react-native', () => import('../__mocks__/react-native'));

import { computeTooltipPosition } from '../components/tooltip';
import { measureTargetWithRetry, isUsableRect } from '../measure';
import { createScrollIntoView } from '../scroll';
import type { PlatformRect } from '@walkloom/core';

const SCREEN = { width: 375, height: 812 };
const NO_INSETS = { top: 0, bottom: 0, left: 0, right: 0 };
// iPhone with a Dynamic Island and a home indicator.
const PHONE_INSETS = { top: 59, bottom: 34, left: 0, right: 0 };

const target = (over: Partial<PlatformRect> = {}): PlatformRect => ({
  x: 40,
  y: 300,
  width: 120,
  height: 44,
  ...over,
});

describe('computeTooltipPosition', () => {
  it('places the card below the target by default', () => {
    const pos = computeTooltipPosition(
      target(),
      { width: 300, height: 140 },
      SCREEN,
      NO_INSETS,
      'bottom',
    );
    // target bottom (344) + offset (10)
    expect(pos.top).toBe(354);
  });

  it('uses the real card height, so a tall card flips instead of overflowing', () => {
    // Same target, two card heights. Only the tall one has to move.
    const t = target({ y: 600, height: 44 });

    const short = computeTooltipPosition(
      t,
      { width: 300, height: 60 },
      SCREEN,
      NO_INSETS,
      'bottom',
    );
    const tall = computeTooltipPosition(
      t,
      { width: 300, height: 200 },
      SCREEN,
      NO_INSETS,
      'bottom',
    );

    // Short fits below: 600 + 44 + 10
    expect(short.top).toBe(654);
    // Tall would end at 854, past the screen, so it flips above: 600 - 10 - 200
    expect(tall.top).toBe(390);
    expect(tall.top + 200).toBeLessThanOrEqual(SCREEN.height);
  });

  it('would have overflowed under the old fixed-height assumption', () => {
    // The previous implementation assumed every card was 80px tall, so it kept
    // a 240px card below the target and let it run off the bottom.
    const t = target({ y: 640, height: 44 });
    const pos = computeTooltipPosition(t, { width: 300, height: 240 }, SCREEN, NO_INSETS, 'bottom');
    expect(pos.top + 240).toBeLessThanOrEqual(SCREEN.height);
  });

  it('respects safe-area insets at the top', () => {
    // Target at the very top; placement 'top' has nowhere to go above it.
    const t = target({ y: 20, height: 40 });
    const pos = computeTooltipPosition(t, { width: 300, height: 120 }, SCREEN, PHONE_INSETS, 'top');
    expect(pos.top).toBeGreaterThanOrEqual(PHONE_INSETS.top + 16);
  });

  it('never lets the card run under the home indicator', () => {
    const t = target({ y: 600, height: 44 });
    const pos = computeTooltipPosition(
      t,
      { width: 300, height: 260 },
      SCREEN,
      PHONE_INSETS,
      'bottom',
    );
    expect(pos.top + 260).toBeLessThanOrEqual(SCREEN.height - PHONE_INSETS.bottom - 16);
  });

  it('lifts the card above the keyboard', () => {
    const t = target({ y: 400, height: 44 });
    const keyboard = 320;
    const pos = computeTooltipPosition(
      t,
      { width: 300, height: 180 },
      SCREEN,
      PHONE_INSETS,
      'bottom',
      10,
      keyboard,
    );
    expect(pos.top + 180).toBeLessThanOrEqual(SCREEN.height - PHONE_INSETS.bottom - keyboard - 16);
  });

  it('clamps horizontally so a wide card stays on screen', () => {
    const t = target({ x: 340, width: 30 });
    const pos = computeTooltipPosition(t, { width: 340, height: 120 }, SCREEN, NO_INSETS, 'bottom');
    expect(pos.left).toBeGreaterThanOrEqual(16);
    expect(pos.left + pos.maxWidth).toBeLessThanOrEqual(SCREEN.width);
  });

  it('centres the card when there is no target yet', () => {
    const pos = computeTooltipPosition(null, { width: 300, height: 120 }, SCREEN, NO_INSETS);
    expect(pos.top).toBeGreaterThan(0);
    expect(pos.left).toBe(16);
  });
});

describe('isUsableRect', () => {
  it('rejects a zero-size rect from an unlaid-out view', () => {
    expect(isUsableRect({ x: 0, y: 0, width: 0, height: 0 })).toBe(false);
    expect(isUsableRect(null)).toBe(false);
    expect(isUsableRect({ x: 10, y: 10, width: 100, height: 40 })).toBe(true);
  });
});

describe('measureTargetWithRetry', () => {
  it('retries while the view reports no size, then returns the settled rect', async () => {
    let calls = 0;
    const view = {
      measureInWindow(cb: (x: number, y: number, w: number, h: number) => void) {
        calls++;
        // Not laid out for the first two frames.
        if (calls < 3) cb(0, 0, 0, 0);
        else cb(25, 120, 200, 48);
      },
    };

    const rect = await measureTargetWithRetry(view, undefined, { delayMs: 1 });
    expect(calls).toBe(3);
    expect(rect).toEqual({ x: 25, y: 120, width: 200, height: 48 });
  });

  it('gives up after the attempt budget rather than looping forever', async () => {
    let calls = 0;
    const view = {
      measureInWindow(cb: (x: number, y: number, w: number, h: number) => void) {
        calls++;
        cb(0, 0, 0, 0);
      },
    };

    const rect = await measureTargetWithRetry(view, undefined, { attempts: 4, delayMs: 1 });
    expect(calls).toBe(4);
    expect(isUsableRect(rect)).toBe(false);
  });

  it('aborts when the step changes mid-measure', async () => {
    let current = true;
    const view = {
      measureInWindow(cb: (x: number, y: number, w: number, h: number) => void) {
        current = false; // the engine moved on
        cb(0, 0, 0, 0);
      },
    };

    const rect = await measureTargetWithRetry(view, undefined, {
      delayMs: 1,
      isCurrent: () => current,
    });
    expect(rect).toBeNull();
  });

  it('prefers a provider-supplied measure function', async () => {
    const measure = vi.fn().mockResolvedValue({ x: 1, y: 2, width: 3, height: 4 });
    const rect = await measureTargetWithRetry({}, measure, { delayMs: 1 });
    expect(measure).toHaveBeenCalledTimes(1);
    expect(rect).toEqual({ x: 1, y: 2, width: 3, height: 4 });
  });
});

describe('createScrollIntoView', () => {
  /** A ScrollView-like ref that records what it was told to scroll to. */
  function fakeScrollView() {
    const calls: Array<{ y?: number; animated?: boolean }> = [];
    return {
      calls,
      current: { scrollTo: (o: { y?: number; animated?: boolean }) => calls.push(o) },
    };
  }

  /** A view that measures at a fixed window position. */
  const viewAt = (y: number, height = 44) => ({
    measureInWindow(cb: (x: number, y: number, w: number, h: number) => void) {
      cb(20, y, 200, height);
    },
  });

  it('leaves a target that is already comfortably on screen alone', async () => {
    const sv = fakeScrollView();
    const scroll = createScrollIntoView(() => sv.current, { padding: 120 });
    await scroll(viewAt(400));
    expect(sv.calls).toEqual([]);
  });

  it('scrolls down to reach a target below the fold', async () => {
    const sv = fakeScrollView();
    const scroll = createScrollIntoView(() => sv.current, {
      padding: 120,
      getOffset: () => 500,
    });
    // y 760 is within `padding` of the bottom, so it needs to move up.
    await scroll(viewAt(760));
    // current 500 + (760 - 120)
    expect(sv.calls[0]?.y).toBe(1140);
  });

  it('scrolls the opposite way on an inverted list', async () => {
    const normal = fakeScrollView();
    const inverted = fakeScrollView();

    await createScrollIntoView(() => normal.current, {
      padding: 120,
      getOffset: () => 500,
    })(viewAt(760));

    await createScrollIntoView(() => inverted.current, {
      padding: 120,
      getOffset: () => 500,
      inverted: true,
    })(viewAt(760));

    // Same on-screen correction, opposite offset change: 500+640 vs 500-640.
    expect(normal.calls[0]?.y).toBe(1140);
    expect(inverted.calls[0]?.y).toBe(0); // clamped at 0 from 500 - 640
  });

  it('never scrolls to a negative offset', async () => {
    const sv = fakeScrollView();
    const scroll = createScrollIntoView(() => sv.current, {
      padding: 120,
      getOffset: () => 10,
      inverted: true,
    });
    await scroll(viewAt(700));
    expect(sv.calls[0]?.y).toBeGreaterThanOrEqual(0);
  });

  it('drives a FlatList through scrollToOffset', async () => {
    const offsets: Array<{ offset: number; animated?: boolean }> = [];
    const list = { scrollToOffset: (o: { offset: number; animated?: boolean }) => offsets.push(o) };
    const scroll = createScrollIntoView(() => list, { padding: 120, getOffset: () => 0 });

    await scroll(viewAt(760));
    expect(offsets[0]?.offset).toBe(640);
  });

  it('does nothing when the scroll source is not mounted', async () => {
    const scroll = createScrollIntoView(() => null);
    await expect(scroll(viewAt(760))).resolves.toBeUndefined();
  });

  it('honours an instant scroll request', async () => {
    const sv = fakeScrollView();
    const scroll = createScrollIntoView(() => sv.current, { padding: 120, getOffset: () => 0 });
    await scroll(viewAt(760), { behavior: 'instant' });
    expect(sv.calls[0]?.animated).toBe(false);
  });
});
