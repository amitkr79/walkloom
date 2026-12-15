import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  createNavigator,
  encodeProxyStream,
  IntentRouter,
  PROXY_STREAM_TYPE,
  readProxyStream,
  type NavigatorState,
  type ProxyStreamEvent,
} from '../assistant';

const RESULT = {
  matched: true,
  confidence: 0.9,
  title: 'Renew',
  steps: [{ id: 's1', target: { selector: '#a' }, title: 'Go' }],
};

async function* events(...deltas: string[]): AsyncGenerator<ProxyStreamEvent> {
  for (const delta of deltas) yield { type: 'text', delta };
  yield { type: 'result', response: RESULT };
}

/** Re-chunks a stream at awkward byte offsets, as a network would. */
async function rechunk(stream: ReadableStream<Uint8Array>, size: number) {
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  return new ReadableStream<Uint8Array>({
    start(c) {
      for (let i = 0; i < bytes.length; i += size) c.enqueue(bytes.slice(i, i + size));
      c.close();
    },
  });
}

afterEach(() => vi.unstubAllGlobals());

describe('proxy streaming', () => {
  it('round-trips events across arbitrary chunk boundaries, multibyte text included', async () => {
    const seen: string[] = [];
    const body = await rechunk(encodeProxyStream(events('Héllo ', 'wörld ✓')), 3);
    const result = await readProxyStream(body, (d) => seen.push(d));
    expect(seen.join('')).toBe('Héllo wörld ✓');
    expect(result).toEqual(RESULT);
  });

  it('rejects a stream that ends without a result', async () => {
    async function* noResult(): AsyncGenerator<ProxyStreamEvent> {
      yield { type: 'text', delta: 'partial' };
    }
    await expect(readProxyStream(encodeProxyStream(noResult()))).rejects.toThrow(
      /without a result/,
    );
  });

  it('stops the source generator when the reader cancels', async () => {
    let finished = false;
    async function* endless(): AsyncGenerator<ProxyStreamEvent> {
      try {
        for (;;) yield { type: 'text', delta: 'x' };
      } finally {
        finished = true;
      }
    }
    const reader = encodeProxyStream(endless()).getReader();
    await reader.read();
    await reader.cancel();
    expect(finished).toBe(true);
  });

  it('the default proxy reads a streamed reply and still accepts plain JSON', async () => {
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      expect(String((init.headers as Record<string, string>).Accept)).toContain(PROXY_STREAM_TYPE);
      return fetchMock.mock.calls.length === 1
        ? new Response(encodeProxyStream(events('Checking ', 'the renewal page')), {
            headers: { 'Content-Type': PROXY_STREAM_TYPE },
          })
        : Response.json(RESULT);
    });
    vi.stubGlobal('fetch', fetchMock);
    const router = new IntentRouter({ intents: [], proxyBaseUrl: '/api/walkloom' });
    const text: string[] = [];
    const streamed = await router.match('renew it', '/', undefined, {
      onText: (d) => text.push(d),
    });
    expect(text.join('')).toBe('Checking the renewal page');
    expect(streamed.tier).toBe('tier2-proxy');
    const plain = await router.match('renew it');
    expect(plain.status).toBe('matched');
  });

  it('navigator exposes the draft while asking and aborts a superseded question', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const signals: AbortSignal[] = [];
    const nav = createNavigator({
      intents: [],
      persistKey: false,
      router: { getCurrentRoute: () => '/', navigate: () => undefined },
      proxy: async (req, stream) => {
        signals.push(stream!.signal!);
        stream!.onText!(`${req.query}…`);
        if (req.query === 'first') await gate;
        return RESULT;
      },
    });
    const states: NavigatorState[] = [];
    nav.subscribe((s) => states.push(s));
    const first = nav.ask('first');
    await vi.waitFor(() => expect(states.some((s) => s.draft === 'first…')).toBe(true));
    const second = await nav.ask('second');
    release();
    await first;
    expect(signals[0]!.aborted).toBe(true);
    expect(second.status).toBe('matched');
    // The stale first answer did not overwrite the second.
    expect(nav.getState().status).toBe('preparing');
    expect(nav.getState().match?.query).toBe('second');
    expect(nav.getState().draft).toBeUndefined();
    nav.destroy();
  });
});
