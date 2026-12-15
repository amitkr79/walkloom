import type { ProxyEscalationResponse, ProxyStreamEvent } from './types';

/** Content type of a streamed proxy reply: one JSON event per line. */
export const PROXY_STREAM_TYPE = 'application/x-ndjson';

/**
 * Server side: turns your model's events into a streamed proxy reply body.
 *
 * @example
 * return new Response(encodeProxyStream(answer(req)), {
 *   headers: { 'Content-Type': PROXY_STREAM_TYPE, 'Cache-Control': 'no-store' },
 * });
 * async function* answer(req) {
 *   for await (const delta of model.stream(req)) yield { type: 'text', delta };
 *   yield { type: 'result', response: { matched: true, confidence: 0.8, steps } };
 * }
 */
export function encodeProxyStream(
  events: AsyncIterable<ProxyStreamEvent>,
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const it = events[Symbol.asyncIterator]();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { value, done } = await it.next();
        if (done) controller.close();
        else controller.enqueue(encoder.encode(`${JSON.stringify(value)}\n`));
      } catch (err) {
        controller.error(err);
      }
    },
    async cancel(reason) {
      // The browser went away: stop the model instead of paying for unread tokens.
      await it.return?.(reason);
    },
  });
}

/**
 * Browser side: reads a streamed reply, forwarding text as it arrives, and
 * resolves with the final result. A stream that ends without one rejects.
 */
export async function readProxyStream(
  body: ReadableStream<Uint8Array>,
  onText?: (delta: string) => void,
): Promise<ProxyEscalationResponse> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let result: ProxyEscalationResponse | null = null;
  const handle = (line: string) => {
    if (!line.trim()) return;
    const event = JSON.parse(line) as ProxyStreamEvent;
    if (event.type === 'text' && typeof event.delta === 'string') onText?.(event.delta);
    else if (event.type === 'result') result = event.response;
  };
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buffer.indexOf('\n')) >= 0) {
        handle(buffer.slice(0, nl));
        buffer = buffer.slice(nl + 1);
      }
    }
    handle(buffer + decoder.decode());
  } finally {
    reader.releaseLock();
  }
  if (!result) throw new Error('[WalkLoom] Assistant proxy stream ended without a result.');
  return result;
}
