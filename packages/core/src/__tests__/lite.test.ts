import { describe, it, expect, afterEach, vi } from 'vitest';
import { createLiteTour, highlightLite } from '../lite';

afterEach(() => {
  document.body.innerHTML = '';
  document.head.innerHTML = '';
  vi.restoreAllMocks();
});

describe('§2.7 @walkloom/core/lite minimal runner', () => {
  it('runs a multi-step tour without Floating UI, supports keyboard nav, and restores focus', () => {
    const a = document.createElement('button');
    a.id = 'btn-a';
    a.textContent = 'Alpha';
    const b = document.createElement('button');
    b.dataset.tour = 'btn-b';
    b.textContent = 'Beta';
    const opener = document.createElement('button');
    opener.textContent = 'Start';
    document.body.append(opener, a, b);
    opener.focus();

    const onComplete = vi.fn();
    const tour = createLiteTour({
      steps: [
        { target: '#btn-a', title: 'First', content: 'Click Alpha' },
        { target: 'btn-b', title: 'Second', content: 'Click Beta' },
      ],
      onComplete,
    });

    tour.start();
    expect(tour.isActive()).toBe(true);
    expect(document.querySelector('.wl-lite-title')?.textContent).toBe('First');
    expect(document.querySelector('.wl-lite-prog')?.textContent).toBe('1 / 2');

    // Keyboard ArrowRight advances to step 2 (resolved via data-tour fallback)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    expect(tour.getIndex()).toBe(1);
    expect(document.querySelector('.wl-lite-title')?.textContent).toBe('Second');

    // Primary button finishes tour and calls onComplete + restores focus
    document.querySelector<HTMLButtonElement>('[data-lite-action="next"]')?.click();
    expect(tour.isActive()).toBe(false);
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(opener);
  });

  it('supports highlightLite convenience and Escape close callback', () => {
    const target = document.createElement('div');
    target.id = 'hero';
    document.body.appendChild(target);

    const onSkip = vi.fn();
    const dispose = highlightLite(
      { target: '#hero', title: 'New', content: 'Check this out' },
      { onSkip },
    );
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(onSkip).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    dispose();
  });
});
