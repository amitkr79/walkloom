/**
 * Runs text embedding (MiniLM-L6-v2, or any embedder) in a Web Worker, so
 * model inference never blocks the page's main thread.
 *
 * ```ts
 * // embed.worker.ts
 * import { serveEmbeddings } from '@walkloom/ai/worker';
 * serveEmbeddings();
 *
 * // app
 * import { workerEmbedder } from '@walkloom/ai/worker';
 * import { EmbeddingTargeter } from '@walkloom/ai/offline';
 * const worker = new Worker(new URL('./embed.worker.ts', import.meta.url), { type: 'module' });
 * new EmbeddingTargeter(workerEmbedder(worker)).register();
 * ```
 *
 * Calls made in the same tick travel as one message, duplicate texts are
 * embedded once, and each batch of vectors comes back as a single
 * transferred `Float32Array` (no copy, no per-vector serialization).
 */
import { TransformersEmbeddingProvider } from './offline/embedding';

export interface Embedder {
  embed(texts: string[]): Promise<Float32Array[]>;
}

/** What both ends talk over: a `Worker`, the worker's `self`, or a `MessagePort`. */
export interface MessageEndpoint {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  addEventListener(type: 'message' | 'error', listener: (event: MessageEvent) => void): void;
  removeEventListener(type: 'message' | 'error', listener: (event: MessageEvent) => void): void;
  start?(): void;
  terminate?(): void;
  close?(): void;
}

interface EmbedRequest {
  wlEmbed: number;
  texts: string[];
}
type EmbedResponse =
  { wlEmbed: number; dim: number; data: Float32Array } | { wlEmbed: number; error: string };

/**
 * Worker side: answers embedding requests with `embedder` (by default local
 * MiniLM-L6-v2 through `@huggingface/transformers`). Returns a function that
 * stops serving.
 */
export function serveEmbeddings(
  embedder: Embedder = new TransformersEmbeddingProvider(),
  endpoint: MessageEndpoint = globalThis as unknown as MessageEndpoint,
): () => void {
  const onMessage = (event: MessageEvent) => {
    const request = event.data as EmbedRequest | undefined;
    if (typeof request?.wlEmbed !== 'number') return;
    const { wlEmbed } = request;
    embedder.embed(request.texts).then(
      (vectors) => {
        const dim = vectors[0]?.length ?? 0;
        const data = new Float32Array(vectors.length * dim);
        vectors.forEach((v, i) => data.set(v, i * dim));
        endpoint.postMessage({ wlEmbed, dim, data } satisfies EmbedResponse, [data.buffer]);
      },
      (error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        endpoint.postMessage({ wlEmbed, error: message } satisfies EmbedResponse);
      },
    );
  };
  endpoint.addEventListener('message', onMessage);
  endpoint.start?.();
  return () => endpoint.removeEventListener('message', onMessage);
}

export interface WorkerEmbedderOptions {
  /** Most texts sent in one message (default 64); larger requests are split. */
  maxBatch?: number;
}

export interface WorkerEmbedder extends Embedder {
  /** Rejects pending requests and terminates the worker. */
  terminate(): void;
}

/**
 * Main-thread side: an `Embedder` (for `EmbeddingTargeter`, or as
 * `TransformersEmbeddingProvider`'s `embed`) backed by a worker that runs
 * `serveEmbeddings()`.
 */
export function workerEmbedder(
  endpoint: MessageEndpoint,
  options: WorkerEmbedderOptions = {},
): WorkerEmbedder {
  const maxBatch = Math.max(1, options.maxBatch ?? 64);
  const inflight = new Map<number, { resolve(r: Float32Array[]): void; reject(e: Error): void }>();
  let nextId = 0;
  let queue: Array<{ texts: string[]; resolve(r: Float32Array[]): void; reject(e: Error): void }> =
    [];
  let terminated: Error | null = null;

  const onMessage = (event: MessageEvent) => {
    const response = event.data as EmbedResponse | undefined;
    const pending = typeof response?.wlEmbed === 'number' && inflight.get(response.wlEmbed);
    if (!pending) return;
    inflight.delete(response.wlEmbed);
    if ('error' in response) return pending.reject(new Error(response.error));
    const { data, dim } = response;
    const out: Float32Array[] = [];
    for (let i = 0; i < data.length / (dim || 1); i++)
      out.push(data.subarray(i * dim, (i + 1) * dim));
    pending.resolve(out);
  };
  const failAll = (error: Error) => {
    for (const p of inflight.values()) p.reject(error);
    inflight.clear();
    for (const q of queue) q.reject(error);
    queue = [];
  };
  const onError = (event: MessageEvent | Event) => {
    const message = (event as ErrorEvent).message || 'the embedding worker failed';
    failAll(new Error(`[WalkLoom AI] ${message}`));
  };
  endpoint.addEventListener('message', onMessage);
  endpoint.addEventListener('error', onError);
  endpoint.start?.();

  const send = (texts: string[]) =>
    new Promise<Float32Array[]>((resolve, reject) => {
      const wlEmbed = nextId++;
      inflight.set(wlEmbed, { resolve, reject });
      endpoint.postMessage({ wlEmbed, texts } satisfies EmbedRequest);
    });

  // Everything queued in this tick: unique texts only, in chunks of maxBatch.
  const flush = () => {
    const batch = queue;
    queue = [];
    const index = new Map<string, number>();
    for (const { texts } of batch)
      for (const t of texts) if (!index.has(t)) index.set(t, index.size);
    const unique = [...index.keys()];
    const chunks: Array<Promise<Float32Array[]>> = [];
    for (let i = 0; i < unique.length; i += maxBatch)
      chunks.push(send(unique.slice(i, i + maxBatch)));
    Promise.all(chunks).then(
      (parts) => {
        const vectors = parts.flat();
        for (const { texts, resolve } of batch) resolve(texts.map((t) => vectors[index.get(t)!]!));
      },
      (error: Error) => batch.forEach((b) => b.reject(error)),
    );
  };

  return {
    embed(texts) {
      if (terminated) return Promise.reject(terminated);
      if (texts.length === 0) return Promise.resolve([]);
      return new Promise((resolve, reject) => {
        if (queue.length === 0) queueMicrotask(flush);
        queue.push({ texts, resolve, reject });
      });
    },
    terminate() {
      terminated = new Error('[WalkLoom AI] The embedding worker was terminated.');
      failAll(terminated);
      endpoint.removeEventListener('message', onMessage);
      endpoint.removeEventListener('error', onError);
      endpoint.terminate?.();
      endpoint.close?.();
    },
  };
}
