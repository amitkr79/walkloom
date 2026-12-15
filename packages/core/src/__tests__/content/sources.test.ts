import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  httpSource,
  contentfulSource,
  sanitySource,
  strapiSource,
  ContentFetchError,
} from '../../content';

type Reply = { status?: number; body?: unknown; etag?: string };

function mockFetch(replies: Reply[] | ((url: string) => Reply)) {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const fn = vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, headers: init.headers as Record<string, string> });
    const r = typeof replies === 'function' ? replies(url) : (replies.shift() ?? { status: 500 });
    const status = r.status ?? 200;
    return new Response(status === 304 ? null : JSON.stringify(r.body ?? {}), {
      status,
      statusText: String(status),
      headers: r.etag ? { ETag: r.etag } : {},
    });
  });
  vi.stubGlobal('fetch', fn);
  return calls;
}

const signal = new AbortController().signal;
afterEach(() => vi.unstubAllGlobals());

describe('httpSource', () => {
  it('sends If-None-Match and returns null on 304', async () => {
    const calls = mockFetch([{ body: { tours: [{ id: 'a' }] }, etag: '"v1"' }, { status: 304 }]);
    const src = httpSource({ url: 'https://x/tours.json', headers: { 'X-Key': 'k' } });
    expect(await src.fetch(signal)).toEqual([{ id: 'a' }]);
    expect(await src.fetch(signal)).toBeNull();
    expect(calls[1]!.headers).toMatchObject({ 'If-None-Match': '"v1"', 'X-Key': 'k' });
  });

  it('classifies errors for retrying', async () => {
    mockFetch([{ status: 401 }, { status: 503 }, { status: 429 }]);
    const src = httpSource({ url: 'https://x' });
    for (const retryable of [false, true, true]) {
      const e = (await src.fetch(signal).catch((x: unknown) => x)) as ContentFetchError;
      expect(e).toBeInstanceOf(ContentFetchError);
      expect(e.retryable).toBe(retryable);
    }
  });

  it('times out', async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'fetch',
      (_: string, init: RequestInit) =>
        new Promise((_r, reject) =>
          init.signal!.addEventListener('abort', () => reject(init.signal!.reason)),
        ),
    );
    const p = httpSource({ url: 'https://x', timeout: 100 })
      .fetch(signal)
      .catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(100);
    expect(await p).toMatchObject({ name: 'ContentFetchError', retryable: true });
    vi.useRealTimers();
  });
});

describe('contentfulSource', () => {
  it('reads entries with a bearer token, resolves linked steps and pages', async () => {
    const calls = mockFetch((url) => {
      const skip = Number(new URL(url).searchParams.get('skip'));
      return skip === 0
        ? {
            body: {
              total: 1001,
              items: [
                {
                  sys: { id: 'e1', revision: 3 },
                  fields: {
                    tourId: 'onboarding',
                    steps: [{ sys: { type: 'Link', linkType: 'Entry', id: 's1' } }],
                    startAt: '2026-01-01',
                  },
                },
              ],
              includes: { Entry: [{ sys: { id: 's1' }, fields: { target: '#a', title: 'A' } }] },
            },
          }
        : {
            body: {
              total: 1001,
              items: [{ sys: { id: 'e2' }, fields: { steps: [{ target: '#b' }] } }],
            },
          };
    });
    const src = contentfulSource({ space: 'sp', accessToken: 'tok', preview: true, locale: 'de' });
    const docs = await src.fetch(signal);
    expect(docs).toEqual([
      {
        id: 'onboarding',
        steps: [{ target: '#a', title: 'A' }],
        revision: 3,
        schedule: { start: '2026-01-01' },
      },
      { id: 'e2', steps: [{ target: '#b' }] },
    ]);
    expect(calls[0]!.url).toMatch(
      /^https:\/\/preview\.contentful\.com\/spaces\/sp\/environments\/master\/entries\?/,
    );
    expect(calls[0]!.url).toContain('content_type=tour');
    expect(calls[0]!.url).toContain('locale=de');
    expect(calls[0]!.headers.Authorization).toBe('Bearer tok');
    expect(calls).toHaveLength(2);
  });

  it('reads from the EU data-residency hosts', async () => {
    const calls = mockFetch(() => ({ body: { total: 0, items: [] } }));
    await contentfulSource({ space: 'sp', accessToken: 't', region: 'eu' }).fetch(signal);
    await contentfulSource({ space: 'sp', accessToken: 't', region: 'eu', preview: true }).fetch(
      signal,
    );
    expect(calls.map((c) => new URL(c.url).host)).toEqual([
      'cdn.eu.contentful.com',
      'preview.eu.contentful.com',
    ]);
  });
});

describe('sanitySource', () => {
  it('queries the CDN for published content and the API for drafts', async () => {
    const calls = mockFetch(() => ({
      body: {
        result: [{ _id: 'abc', _rev: 'r1', _type: 'tour', id: 'abc', steps: [{ target: '#a' }] }],
      },
    }));
    expect(await sanitySource({ projectId: 'p', dataset: 'prod' }).fetch(signal)).toEqual([
      { id: 'abc', steps: [{ target: '#a' }], revision: 'r1' },
    ]);
    expect(calls[0]!.url).toMatch(
      /^https:\/\/p\.apicdn\.sanity\.io\/v2025-02-19\/data\/query\/prod\?query=/,
    );
    await sanitySource({
      projectId: 'p',
      dataset: 'prod',
      token: 't',
      perspective: 'drafts',
    }).fetch(signal);
    expect(calls[1]!.url).toMatch(/^https:\/\/p\.api\.sanity\.io\/.*perspective=drafts/);
    expect(calls[1]!.headers.Authorization).toBe('Bearer t');
  });

  it('subscribes to the listener when live', () => {
    const instances: { url: string; listeners: Record<string, () => void>; closed: boolean }[] = [];
    vi.stubGlobal(
      'EventSource',
      class {
        listeners: Record<string, () => void> = {};
        closed = false;
        constructor(readonly url: string) {
          instances.push(this);
        }
        addEventListener(type: string, fn: () => void) {
          this.listeners[type] = fn;
        }
        close() {
          this.closed = true;
        }
      },
    );
    const onChange = vi.fn();
    const off = sanitySource({ projectId: 'p', dataset: 'd', live: true }).subscribe!(onChange);
    expect(instances[0]!.url).toMatch(/\/data\/listen\/d\?query=.*includeResult=false/);
    instances[0]!.listeners.mutation!();
    expect(onChange).toHaveBeenCalledTimes(1);
    off();
    expect(instances[0]!.closed).toBe(true);
  });
});

describe('strapiSource', () => {
  it('reads v5 flat and v4 attribute responses across pages', async () => {
    const calls = mockFetch((url) => {
      const page = Number(new URL(url).searchParams.get('pagination[page]'));
      return page === 1
        ? {
            body: {
              data: [
                {
                  id: 7,
                  documentId: 'doc7',
                  steps: [{ target: '#a' }],
                  updatedAt: 'u1',
                  publishedAt: 'p',
                },
              ],
              meta: { pagination: { pageCount: 2 } },
            },
          }
        : {
            body: {
              data: [{ id: 8, attributes: { tourId: 'eight', steps: [{ target: '#b' }] } }],
              meta: { pagination: { pageCount: 2 } },
            },
          };
    });
    const docs = await strapiSource({ url: 'https://cms.x/', token: 't', status: 'draft' }).fetch(
      signal,
    );
    expect(docs).toEqual([
      { id: 'doc7', steps: [{ target: '#a' }], revision: 'u1' },
      { id: 'eight', steps: [{ target: '#b' }] },
    ]);
    expect(calls[0]!.url).toMatch(/^https:\/\/cms\.x\/api\/tours\?/);
    expect(calls[0]!.url).toContain('status=draft');
    expect(calls[0]!.headers.Authorization).toBe('Bearer t');
    mockFetch(() => ({ body: { data: [] } }));
    const v4 = mockFetch(() => ({ body: { data: [] } }));
    await strapiSource({ url: 'https://cms.x', version: 4, status: 'draft' }).fetch(signal);
    expect(v4[0]!.url).toContain('publicationState=preview');
  });
});
