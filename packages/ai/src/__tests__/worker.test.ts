import { describe, it, expect, vi } from 'vitest';
import { MessageChannel } from 'node:worker_threads';
import { serveEmbeddings, workerEmbedder, type MessageEndpoint } from '../worker';
import { EmbeddingTargeter } from '../offline';

/** A deterministic 3-d "embedding" so results can be checked exactly. */
const vectorOf = (t: string) =>
  Float32Array.from([
    t.length,
    t.charCodeAt(0) || 0,
    [...t].reduce((n, c) => n + c.charCodeAt(0), 0),
  ]);

/** A worker and the page, joined by a real MessageChannel (structured clone, transfer). */
type EmbedMock = ReturnType<typeof vi.fn<(texts: string[]) => Promise<Float32Array[]>>>;

function pair(
  embed: EmbedMock = vi.fn(async (texts: string[]) => texts.map(vectorOf) as Float32Array[]),
) {
  const { port1, port2 } = new MessageChannel();
  const page = port1 as unknown as MessageEndpoint;
  const worker = port2 as unknown as MessageEndpoint;
  const stop = serveEmbeddings({ embed }, worker);
  const posted = vi.spyOn(page, 'postMessage');
  return { embedder: workerEmbedder(page), embed, posted, stop, close: () => port1.close() };
}

describe('workerEmbedder ⇄ serveEmbeddings', () => {
  it('returns the vectors the worker computes, in order', async () => {
    const { embedder, close } = pair();
    const out = await embedder.embed(['save', 'open file']);
    expect(out.map((v) => [...v])).toEqual([[...vectorOf('save')], [...vectorOf('open file')]]);
    embedder.terminate();
    close();
  });

  it('sends calls made in the same tick as one message, embedding each text once', async () => {
    const { embedder, embed, posted, close } = pair();
    const [a, b, c] = await Promise.all([
      embedder.embed(['save', 'open']),
      embedder.embed(['open', 'close']),
      embedder.embed(['save']),
    ]);
    expect(posted).toHaveBeenCalledOnce();
    expect(embed).toHaveBeenCalledOnce();
    expect(embed.mock.calls[0]![0]).toEqual(['save', 'open', 'close']);
    expect([...a![1]!]).toEqual([...b![0]!]);
    expect([...c![0]!]).toEqual([...vectorOf('save')]);
    embedder.terminate();
    close();
  });

  it('splits large requests into batches of maxBatch', async () => {
    const { port1, port2 } = new MessageChannel();
    const embed = vi.fn(async (texts: string[]) => texts.map(vectorOf));
    serveEmbeddings({ embed }, port2 as unknown as MessageEndpoint);
    const embedder = workerEmbedder(port1 as unknown as MessageEndpoint, { maxBatch: 2 });
    const texts = ['a', 'bb', 'ccc', 'dddd', 'eeeee'];
    const out = await embedder.embed(texts);
    expect(embed.mock.calls.map((c) => c[0].length)).toEqual([2, 2, 1]);
    expect(out.map((v) => v[0])).toEqual([1, 2, 3, 4, 5]);
    embedder.terminate();
    port1.close();
  });

  it('passes a worker-side failure to every caller of that batch', async () => {
    const { embedder, close } = pair(
      vi.fn<(texts: string[]) => Promise<Float32Array[]>>(() =>
        Promise.reject(new Error('model not loaded')),
      ),
    );
    await expect(Promise.all([embedder.embed(['x']), embedder.embed(['y'])])).rejects.toThrow(
      'model not loaded',
    );
    embedder.terminate();
    close();
  });

  it('rejects pending and later calls once terminated', async () => {
    const { embedder, close } = pair(
      vi.fn<(texts: string[]) => Promise<Float32Array[]>>(() => new Promise(() => {})),
    );
    const pending = embedder.embed(['never answered']);
    await Promise.resolve();
    embedder.terminate();
    await expect(pending).rejects.toThrow(/terminated/);
    await expect(embedder.embed(['late'])).rejects.toThrow(/terminated/);
    close();
  });

  it('drives EmbeddingTargeter, which finds the best match through the worker', async () => {
    document.body.innerHTML = '<button>Cancel</button><button data-tour="save">Save draft</button>';
    // Similar texts get similar vectors: bag of letters.
    const letters = (t: string) => {
      const v = new Float32Array(26);
      for (const ch of t.toLowerCase()) if (ch >= 'a' && ch <= 'z') v[ch.charCodeAt(0) - 97]!++;
      return v;
    };
    const { embedder, close } = pair(
      vi.fn(async (texts: string[]) => texts.map(letters) as Float32Array[]),
    );
    const targeter = new EmbeddingTargeter(embedder, { minSimilarity: 0.1 });
    const found = await targeter.findElement('save draft');
    expect(found?.getAttribute('data-tour')).toBe('save');
    embedder.terminate();
    close();
  });
});

// Type-level: a real Worker and MessagePort are valid endpoints.
export function _endpoints(worker: Worker, port: MessagePort) {
  workerEmbedder(worker);
  serveEmbeddings(undefined, port);
}
