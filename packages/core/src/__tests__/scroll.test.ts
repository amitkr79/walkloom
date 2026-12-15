import { describe, it, expect, afterEach, vi } from 'vitest';
import { scrollToElement } from '../scroll';

/**
 * Bringing a target into view waits for its position to settle. That wait used
 * to depend on animation frames arriving, which a background tab or an
 * offscreen iframe never delivers — the tour then never showed its first step.
 */
describe('scrollToElement', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  function target(): HTMLElement {
    const node = document.createElement('div');
    document.body.appendChild(node);
    // happy-dom reports a zero rect, so the element counts as out of view and
    // the scroll path (and its settle wait) actually runs.
    node.scrollIntoView = vi.fn();
    return node;
  }

  it('settles on its deadline when no animation frame ever arrives', async () => {
    vi.useFakeTimers();
    vi.spyOn(globalThis, 'requestAnimationFrame').mockReturnValue(0);
    vi.spyOn(globalThis, 'matchMedia').mockReturnValue({
      matches: false,
    } as unknown as MediaQueryList);

    const node = target();
    let settled = false;
    const done = scrollToElement(node, { behavior: 'smooth' }).then(() => {
      settled = true;
    });

    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(false); // still waiting, as it should be

    await vi.advanceTimersByTimeAsync(1000);
    await done;
    expect(settled).toBe(true);
    expect(node.scrollIntoView).toHaveBeenCalled();
  });

  it('resolves as soon as the position stops moving, without waiting it out', async () => {
    // Frames arrive normally here: three stable ones are enough.
    vi.spyOn(globalThis, 'matchMedia').mockReturnValue({
      matches: false,
    } as unknown as MediaQueryList);
    const node = target();
    const started = Date.now();
    await scrollToElement(node, { behavior: 'smooth' });
    expect(Date.now() - started).toBeLessThan(900);
  });
});
