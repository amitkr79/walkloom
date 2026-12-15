import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { TriggerEngine } from '../triggers';
import type { TriggerConfig } from '../types';

describe('TriggerEngine', () => {
  let onFire: ReturnType<typeof vi.fn<() => void>>;

  beforeEach(() => {
    onFire = vi.fn<() => void>();
    localStorage.clear();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function create(config: TriggerConfig) {
    return new TriggerEngine('test-tour', config, { onFire });
  }

  it('manual trigger does not auto-fire', () => {
    const trigger = create({ type: 'manual' });
    trigger.setup();
    vi.advanceTimersByTime(5000);
    expect(onFire).not.toHaveBeenCalled();
  });

  it('fires on demand', () => {
    const trigger = create({ type: 'manual' });
    trigger.fire();
    expect(onFire).toHaveBeenCalledOnce();
  });

  it('page-load auto trigger fires immediately', () => {
    vi.useRealTimers();
    const trigger = create({
      type: 'auto',
      auto: { condition: 'page-load', delay: 1 },
    });
    trigger.setup();
    return new Promise<void>((resolve) => {
      setTimeout(() => {
        expect(onFire).toHaveBeenCalledOnce();
        vi.useFakeTimers();
        resolve();
      }, 50);
    });
  });

  it('page-load with delay fires after delay', () => {
    const trigger = create({
      type: 'auto',
      auto: { condition: 'page-load', delay: 2000 },
    });
    trigger.setup();
    vi.advanceTimersByTime(1000);
    expect(onFire).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    expect(onFire).toHaveBeenCalledOnce();
  });

  it('first-visit trigger only fires once', () => {
    const trigger1 = create({
      type: 'auto',
      auto: { condition: 'first-visit' },
    });
    trigger1.setup();
    trigger1.fire();
    trigger1.teardown();

    const trigger2 = create({
      type: 'auto',
      auto: { condition: 'first-visit' },
    });
    trigger2.setup();
    vi.advanceTimersByTime(5000);
    expect(onFire).toHaveBeenCalledTimes(1);
  });

  it('respects maxShows', () => {
    const trigger = create({
      type: 'auto',
      auto: { condition: 'page-load', maxShows: 2 },
    });

    trigger.fire();
    trigger.fire();
    expect(onFire).toHaveBeenCalledTimes(2);

    trigger.fire();
    expect(onFire).toHaveBeenCalledTimes(2);
  });

  it('respects cooldown', () => {
    const trigger = create({
      type: 'auto',
      auto: { condition: 'page-load', cooldown: '5m' },
    });

    trigger.fire();
    expect(onFire).toHaveBeenCalledTimes(1);

    trigger.fire();
    expect(onFire).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(5 * 60 * 1000);
    trigger.fire();
    expect(onFire).toHaveBeenCalledTimes(2);
  });

  it('can be enabled and disabled', () => {
    const trigger = create({ type: 'manual' });
    trigger.disable();
    trigger.fire();
    expect(onFire).not.toHaveBeenCalled();

    trigger.enable();
    trigger.fire();
    expect(onFire).toHaveBeenCalledOnce();
  });

  it('reset clears state', () => {
    const trigger = create({
      type: 'auto',
      auto: { condition: 'page-load', maxShows: 1 },
    });

    trigger.fire();
    expect(trigger.canFire()).toBe(false);

    trigger.reset();
    expect(trigger.canFire()).toBe(true);
    expect(trigger.getState().showCount).toBe(0);
  });

  it('teardown cleans up timers', () => {
    const trigger = create({
      type: 'auto',
      auto: { condition: 'page-load', delay: 5000 },
    });
    trigger.setup();
    trigger.teardown();
    vi.advanceTimersByTime(10000);
    expect(onFire).not.toHaveBeenCalled();
  });

  it('event trigger listens on document events', () => {
    const trigger = create({
      type: 'event',
      events: { start: ['walkloom:start-onboarding'] },
    });
    trigger.setup();

    document.dispatchEvent(new CustomEvent('walkloom:start-onboarding'));
    expect(onFire).toHaveBeenCalledOnce();
    trigger.teardown();
  });

  it('persists state to localStorage', () => {
    const trigger = create({ type: 'manual' });
    trigger.fire();

    const raw = localStorage.getItem('walkloom_trigger_test-tour');
    expect(raw).toBeTruthy();
    const data = JSON.parse(raw!);
    expect(data.showCount).toBe(1);
  });
});
