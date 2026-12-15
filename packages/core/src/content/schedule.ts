/** When a tour is live: from `start` (inclusive) until `end` (exclusive). ISO strings or epoch ms. */
export interface ContentSchedule {
  start?: string | number;
  end?: string | number;
}

export interface ParsedSchedule {
  start: number;
  end: number;
}

/** Parses a schedule; returns null when a bound is unparseable or the window is empty. */
export function parseSchedule(s: ContentSchedule | undefined): ParsedSchedule | null {
  if (!s) return { start: -Infinity, end: Infinity };
  const at = (v: string | number | undefined, fallback: number) =>
    v === undefined || v === null || v === ''
      ? fallback
      : typeof v === 'number'
        ? v
        : Date.parse(v);
  const start = at(s.start, -Infinity);
  const end = at(s.end, Infinity);
  if (Number.isNaN(start) || Number.isNaN(end) || start >= end) return null;
  return { start, end };
}

export const isLive = (s: ParsedSchedule, now: number): boolean => s.start <= now && now < s.end;

/** setTimeout's delay is a signed 32-bit int; longer delays fire immediately. */
const MAX_DELAY = 0x7fffffff; // 2 ** 31 - 1

interface Entry {
  at: number;
  key: string;
  gen: number;
}

/**
 * Fires `onDue(keys)` when schedule boundaries pass, using a binary min-heap of boundary times and
 * one timer for the earliest. Rescheduling a key bumps its generation; stale heap entries are
 * skipped when they surface (lazy deletion), so every update is O(log n) and nothing polls.
 */
export class BoundaryScheduler {
  private heap: Entry[] = [];
  private readonly gens = new Map<string, number>();
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly onDue: (keys: Set<string>) => void,
    private readonly now: () => number = Date.now,
  ) {}

  /** Replaces `key`'s boundaries with those of `schedule` that are still ahead. */
  set(key: string, schedule: ParsedSchedule | null): void {
    const gen = (this.gens.get(key) ?? 0) + 1;
    this.gens.set(key, gen);
    if (schedule) {
      const now = this.now();
      for (const at of [schedule.start, schedule.end]) {
        if (Number.isFinite(at) && at > now) this.push({ at, key, gen });
      }
    }
    this.arm();
  }

  delete(key: string): void {
    if (!this.gens.has(key)) return;
    this.gens.set(key, (this.gens.get(key) ?? 0) + 1);
    this.arm();
  }

  /** Fires everything that is due. Call it after the page wakes up; timers drift during sleep. */
  check(): void {
    const now = this.now();
    const due = new Set<string>();
    while (this.heap.length && this.heap[0]!.at <= now) {
      const e = this.pop()!;
      if (this.gens.get(e.key) === e.gen) due.add(e.key);
    }
    this.arm();
    if (due.size) this.onDue(due);
  }

  destroy(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.heap = [];
    this.gens.clear();
  }

  /** Number of heap entries, live or stale (for tests and diagnostics). */
  get size(): number {
    return this.heap.length;
  }

  private arm(): void {
    // Drop stale entries at the top so the timer targets a live boundary.
    while (this.heap.length && this.gens.get(this.heap[0]!.key) !== this.heap[0]!.gen) this.pop();
    // Compact when stale entries dominate, keeping memory O(live boundaries).
    if (this.heap.length > 64 && this.heap.length > 4 * this.gens.size) {
      this.heap = this.heap.filter((e) => this.gens.get(e.key) === e.gen);
      for (let i = (this.heap.length >> 1) - 1; i >= 0; i--) this.down(i);
    }
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    const head = this.heap[0];
    if (!head) return;
    const delay = Math.min(Math.max(0, head.at - this.now()), MAX_DELAY);
    // A long delay that is clamped simply re-arms when it fires.
    this.timer = setTimeout(() => this.check(), delay);
  }

  private push(e: Entry): void {
    const h = this.heap;
    h.push(e);
    let i = h.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (h[p]!.at <= h[i]!.at) break;
      [h[p], h[i]] = [h[i]!, h[p]!];
      i = p;
    }
  }

  private pop(): Entry | undefined {
    const h = this.heap;
    const top = h[0];
    const last = h.pop();
    if (h.length && last) {
      h[0] = last;
      this.down(0);
    }
    return top;
  }

  private down(i: number): void {
    const h = this.heap;
    for (;;) {
      const l = 2 * i + 1;
      const r = l + 1;
      let m = i;
      if (l < h.length && h[l]!.at < h[m]!.at) m = l;
      if (r < h.length && h[r]!.at < h[m]!.at) m = r;
      if (m === i) return;
      [h[m], h[i]] = [h[i]!, h[m]!];
      i = m;
    }
  }
}
