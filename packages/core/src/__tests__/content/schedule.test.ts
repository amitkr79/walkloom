import { describe, it, expect, vi, afterEach } from 'vitest';
import { BoundaryScheduler, parseSchedule, isLive } from '../../content';

afterEach(() => vi.useRealTimers());

describe('parseSchedule', () => {
  it('parses ISO and epoch bounds and rejects empty or invalid windows', () => {
    expect(parseSchedule(undefined)).toEqual({ start: -Infinity, end: Infinity });
    expect(parseSchedule({ start: '2026-01-01T00:00:00Z' })).toEqual({
      start: Date.UTC(2026, 0, 1),
      end: Infinity,
    });
    expect(parseSchedule({ start: 10, end: 5 })).toBeNull();
    expect(parseSchedule({ end: 'soon' })).toBeNull();
    const s = parseSchedule({ start: 10, end: 20 })!;
    expect([isLive(s, 9), isLive(s, 10), isLive(s, 19), isLive(s, 20)]).toEqual([
      false,
      true,
      true,
      false,
    ]);
  });
});

describe('BoundaryScheduler', () => {
  it('fires at each boundary with one timer, and ignores superseded boundaries', () => {
    vi.useFakeTimers({ now: 0 });
    const due: string[][] = [];
    const s = new BoundaryScheduler((keys) => due.push([...keys].sort()));
    s.set('a', { start: 100, end: 300 });
    s.set('b', { start: 100, end: Infinity });
    s.set('c', { start: 200, end: 400 });
    s.set('c', { start: 250, end: 400 }); // supersedes c's first schedule
    vi.advanceTimersByTime(100);
    expect(due).toEqual([['a', 'b']]);
    vi.advanceTimersByTime(100);
    expect(due).toHaveLength(1); // c's stale 200 did not fire
    vi.advanceTimersByTime(50);
    expect(due[1]).toEqual(['c']);
    s.delete('a');
    vi.advanceTimersByTime(1000);
    expect(due.slice(2)).toEqual([['c']]); // only c's end at 400
    expect(vi.getTimerCount()).toBe(0);
    s.destroy();
  });

  it('handles delays beyond setTimeout’s 24.8-day limit', () => {
    vi.useFakeTimers({ now: 0 });
    const fired = vi.fn();
    const day = 86_400_000;
    const s = new BoundaryScheduler(fired);
    s.set('x', { start: 40 * day, end: Infinity });
    vi.advanceTimersByTime(30 * day);
    expect(fired).not.toHaveBeenCalled();
    vi.advanceTimersByTime(10 * day);
    expect(fired).toHaveBeenCalledTimes(1);
  });

  it('catches up after a sleep when check() is called', () => {
    let now = 0;
    const fired = vi.fn();
    const s = new BoundaryScheduler(fired, () => now);
    s.set('x', { start: 50, end: 60 });
    now = 1000; // device slept through both boundaries
    s.check();
    expect(fired).toHaveBeenCalledTimes(1);
    expect(fired.mock.calls[0]![0]).toEqual(new Set(['x']));
    s.destroy();
  });

  it('compacts stale entries so memory tracks live boundaries', () => {
    const s = new BoundaryScheduler(
      () => {},
      () => 0,
    );
    for (let i = 0; i < 1000; i++) s.set('k', { start: 10 + i, end: 5000 });
    expect(s.size).toBeLessThan(80);
    s.destroy();
  });
});
