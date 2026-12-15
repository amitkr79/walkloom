// Test fixture: an embedding worker for e2e/perf.spec.ts. A bag-of-letters
// "model" stands in for MiniLM so no weights are downloaded; the real worker
// is the same one call to serveEmbeddings().
import { serveEmbeddings } from '@walkloom/ai/worker';

serveEmbeddings({
  async embed(texts) {
    return texts.map((text) => {
      const v = new Float32Array(27);
      for (const ch of text.toLowerCase()) {
        const i = ch.charCodeAt(0) - 97;
        if (i >= 0 && i < 26) v[i]!++;
      }
      // Last slot: 1 when this really runs in a worker, with no DOM.
      v[26] = typeof document === 'undefined' ? 1 : 0;
      return v;
    });
  },
});
