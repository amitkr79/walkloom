/**
 * Fixed-capacity FIFO over a preallocated array.
 *
 * `push` is O(1) with no allocation once full (the oldest entry is
 * overwritten), so a chatty tour can log forever in bounded memory. Every
 * entry gets a monotonically increasing sequence number, which lets a remote
 * reader (the DevTools panel) ask for "everything after seq N" and receive
 * only the delta instead of re-sending the whole log on each update.
 */
export class RingBuffer<T> {
  private readonly items: Array<T | undefined>;
  private head = 0; // index of the oldest entry
  private count = 0;
  private nextSeq = 1;

  constructor(readonly capacity: number) {
    if (!Number.isInteger(capacity) || capacity < 1) {
      throw new RangeError('RingBuffer capacity must be a positive integer');
    }
    this.items = new Array<T | undefined>(capacity);
  }

  get size(): number {
    return this.count;
  }

  /** Sequence number the next pushed entry will get. */
  get seq(): number {
    return this.nextSeq;
  }

  /** Sequence number of the oldest entry still held (or `seq` when empty). */
  get firstSeq(): number {
    return this.nextSeq - this.count;
  }

  /** Appends `item` and returns its sequence number. */
  push(item: T): number {
    const tail = (this.head + this.count) % this.capacity;
    this.items[tail] = item;
    if (this.count < this.capacity) this.count++;
    else this.head = (this.head + 1) % this.capacity;
    return this.nextSeq++;
  }

  /** Entry by sequence number, or undefined if never pushed or already evicted. */
  get(seq: number): T | undefined {
    const offset = seq - this.firstSeq;
    if (offset < 0 || offset >= this.count) return undefined;
    return this.items[(this.head + offset) % this.capacity];
  }

  /** Oldest to newest, with their sequence numbers. */
  *entries(fromSeq = this.firstSeq): IterableIterator<[number, T]> {
    const start = Math.max(fromSeq, this.firstSeq);
    for (let seq = start; seq < this.nextSeq; seq++) {
      yield [seq, this.items[(this.head + (seq - this.firstSeq)) % this.capacity]!];
    }
  }

  /** Entries with seq greater than `afterSeq`, oldest first; O(k) for k results. */
  since(afterSeq: number): T[] {
    const out: T[] = [];
    for (const [, item] of this.entries(afterSeq + 1)) out.push(item);
    return out;
  }

  toArray(): T[] {
    return this.since(0);
  }

  clear(): void {
    this.items.fill(undefined); // release references for GC
    this.head = 0;
    this.count = 0;
  }
}
