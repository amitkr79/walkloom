import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  createContent,
  ContentFetchError,
  staticFlags,
  type ContentChange,
  type ContentSource,
  type FlagProvider,
} from '../../content';

const step = { target: '#x', title: 'Hi' };
const tour = (id: string, extra: object = {}) => ({ id, steps: [step], ...extra });

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
    map,
  };
}

/** A source whose responses the test controls. */
function fakeSource(initial: unknown[] | null = []) {
  let next: unknown[] | null | Error = initial;
  const source: ContentSource & {
    set(v: unknown[] | null | Error): void;
    calls: number;
    push?: () => void;
  } = {
    name: 'fake',
    calls: 0,
    set(v) {
      next = v;
    },
    async fetch() {
      source.calls++;
      if (next instanceof Error) throw next;
      return next;
    },
  };
  return source;
}

const flush = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => vi.useFakeTimers({ now: 1_000_000 }));
afterEach(() => vi.useRealTimers());

describe('createContent', () => {
  it('loads, validates and orders tours by priority', async () => {
    const errors: string[] = [];
    const source = fakeSource([
      tour('b'),
      tour('a', { priority: 5 }),
      tour('c'),
      { id: 'no-steps', steps: [] },
      { steps: [step] },
      tour('a'),
      tour('bad-audience', { audience: { attr: 'x', op: 'nope' } }),
    ]);
    const content = createContent({ source, cache: false, onError: (e) => errors.push(e.message) });
    await content.ready;
    expect(content.eligible().map((t) => t.id)).toEqual(['a', 'b', 'c']);
    expect(errors).toHaveLength(4);
    expect(errors.join('\n')).toMatch(
      /no steps[\s\S]*invalid "id"[\s\S]*Duplicate tour id "a"[\s\S]*audience/,
    );
    // The same bad documents on the next poll are not reported again.
    await content.refresh();
    expect(errors).toHaveLength(4);
    expect(content.getTour('a')).toEqual({ id: 'a', steps: [step] }); // content metadata stripped
    expect(content.getTour('nope')).toBeNull();
    content.destroy();
  });

  it('serves the cached snapshot synchronously, then revalidates (stale-while-revalidate)', async () => {
    const storage = memoryStorage();
    const first = createContent({ source: fakeSource([tour('old')]), cache: { storage } });
    await first.ready;
    first.destroy();

    let release!: (v: unknown[]) => void;
    const slow: ContentSource = { name: 'fake', fetch: () => new Promise((r) => (release = r)) };
    const second = createContent({ source: slow, cache: { storage } });
    expect(second.eligible().map((t) => t.id)).toEqual(['old']); // before any network
    const changes: ContentChange[] = [];
    second.onChange((c) => changes.push(c));
    release([tour('new')]);
    await flush();
    expect(second.eligible().map((t) => t.id)).toEqual(['new']);
    expect(changes).toEqual([{ added: [tour('new')], updated: [], removed: ['old'] }]);
    second.destroy();
  });

  it('ignores an expired or corrupt cache', async () => {
    const storage = memoryStorage();
    storage.setItem(
      'walkloom:content:fake',
      JSON.stringify({ v: 1, at: 0, docs: [tour('ancient')] }),
    );
    const a = createContent({ source: fakeSource(null), cache: { storage, maxAge: 1000 } });
    expect(a.eligible()).toEqual([]);
    a.destroy();
    storage.setItem('walkloom:content:fake', '{not json');
    const b = createContent({ source: fakeSource([tour('x')]), cache: { storage } });
    await b.ready;
    expect(b.eligible().map((t) => t.id)).toEqual(['x']);
    b.destroy();
  });

  it('retries transient failures with backoff, gives up on permanent ones, and keeps the last good content', async () => {
    const errors: Error[] = [];
    const source = fakeSource([tour('a')]);
    const content = createContent({ source, cache: false, onError: (e) => errors.push(e) });
    await content.ready;

    source.set(new ContentFetchError('503', 503, true));
    const done = content.refresh();
    await vi.advanceTimersByTimeAsync(60_000);
    await done;
    expect(source.calls).toBe(1 + 4);
    expect(content.eligible().map((t) => t.id)).toEqual(['a']);

    source.set(new ContentFetchError('401', 401, false));
    await content.refresh();
    expect(source.calls).toBe(6); // no retry
    expect(errors.map((e) => e.message)).toEqual(['503', '401']);
    content.destroy();
  });

  it('shares one request between concurrent refreshes', async () => {
    const source = fakeSource([tour('a')]);
    const content = createContent({ source, cache: false });
    await content.ready;
    await Promise.all([content.refresh(), content.refresh(), content.refresh()]);
    expect(source.calls).toBe(2);
    content.destroy();
  });

  it('announces only real changes, and keeps content on "not modified"', async () => {
    const source = fakeSource([tour('a'), tour('b')]);
    const content = createContent({ source, cache: false });
    await content.ready;
    const changes: ContentChange[] = [];
    content.onChange((c) => changes.push(c));
    source.set([{ steps: [step], id: 'a' }, tour('b')]); // same content, different key order
    await content.refresh();
    expect(changes).toEqual([]);
    source.set(null);
    await content.refresh();
    expect(content.eligible()).toHaveLength(2);
    source.set([tour('a', { title: 'new' }), tour('c')]);
    await content.refresh();
    expect(changes).toEqual([
      { added: [tour('c')], updated: [tour('a', { title: 'new' })], removed: ['b'] },
    ]);
    content.destroy();
  });

  it('shows and hides scheduled tours exactly at their boundaries', async () => {
    const t0 = Date.now();
    const source = fakeSource([
      tour('promo', { schedule: { start: t0 + 1000, end: new Date(t0 + 5000).toISOString() } }),
    ]);
    const content = createContent({ source, cache: false, pollInterval: 0 });
    await content.ready;
    const ids = () => content.eligible().map((t) => t.id);
    expect(ids()).toEqual([]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(ids()).toEqual(['promo']);
    await vi.advanceTimersByTimeAsync(4000);
    expect(ids()).toEqual([]);
    expect(vi.getTimerCount()).toBe(0); // nothing left polling
    content.destroy();
  });

  it('re-evaluates audiences on context change and flags on flag change', async () => {
    let on = false;
    const listeners = new Set<() => void>();
    const flags: FlagProvider = {
      isEnabled: () => on,
      subscribe: (l) => (listeners.add(l), () => listeners.delete(l)),
    };
    const source = fakeSource([
      tour('pro', { audience: { attr: 'user.plan', op: 'eq', value: 'pro' } }),
      tour('beta', { flag: 'beta' }),
      tour('legacy', { flag: '!beta' }),
    ]);
    const content = createContent({
      source,
      cache: false,
      flags,
      context: { user: { plan: 'free' } },
    });
    await content.ready;
    const ids = () =>
      content
        .eligible()
        .map((t) => t.id)
        .sort();
    expect(ids()).toEqual(['legacy']);
    content.setContext({ user: { plan: 'pro' } });
    expect(ids()).toEqual(['legacy', 'pro']);
    on = true;
    listeners.forEach((l) => l());
    expect(ids()).toEqual(['beta', 'pro']);
    content.destroy();
    expect(listeners.size).toBe(0);
  });

  it('treats an unknown flag provider as all flags off', async () => {
    const content = createContent({ source: fakeSource([tour('x', { flag: 'f' })]), cache: false });
    await content.ready;
    expect(content.eligible()).toEqual([]);
    content.destroy();
    const withFlags = createContent({
      source: fakeSource([tour('x', { flag: 'f' })]),
      cache: false,
      flags: staticFlags({ f: true }),
    });
    await withFlags.ready;
    expect(withFlags.eligible()).toHaveLength(1);
    withFlags.destroy();
  });

  it('takes newer content from another tab without fetching, and ignores older', async () => {
    const storage = memoryStorage();
    const source = fakeSource([tour('a')]);
    const content = createContent({ source, cache: { storage } });
    await content.ready;
    const key = 'walkloom:content:fake';
    const send = (at: number, docs: unknown[]) =>
      window.dispatchEvent(
        new StorageEvent('storage', { key, newValue: JSON.stringify({ v: 1, at, docs }) }),
      );
    send(Date.now() + 10, [tour('from-other-tab')]);
    expect(content.eligible().map((t) => t.id)).toEqual(['from-other-tab']);
    send(Date.now() - 10_000, [tour('stale')]);
    expect(content.eligible().map((t) => t.id)).toEqual(['from-other-tab']);
    expect(source.calls).toBe(1);
    content.destroy();
  });

  it('polls with jitter and coalesces bursts of push events into one fetch', async () => {
    let push!: () => void;
    const source = fakeSource([tour('a')]);
    source.subscribe = (cb) => ((push = cb), () => {});
    const content = createContent({ source, cache: false, pollInterval: 60_000 });
    await content.ready;
    expect(source.calls).toBe(1);
    await vi.advanceTimersByTimeAsync(66_000);
    expect(source.calls).toBe(2);
    push();
    push();
    push();
    await vi.advanceTimersByTimeAsync(300);
    expect(source.calls).toBe(3);
    content.destroy();
    await vi.advanceTimersByTimeAsync(200_000);
    expect(source.calls).toBe(3);
  });

  it('survives a throwing listener and a throwing error handler', async () => {
    const source = fakeSource([tour('a')]);
    const content = createContent({
      source,
      cache: false,
      onError: () => {
        throw new Error('handler');
      },
    });
    content.onChange(() => {
      throw new Error('listener');
    });
    await content.ready;
    expect(content.eligible()).toHaveLength(1);
    content.destroy();
  });
});
