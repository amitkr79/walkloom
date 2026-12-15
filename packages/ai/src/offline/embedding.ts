/*
 * Text embeddings, with no DOM or core dependency, so the same module runs in
 * a Web Worker (see `@walkloom/ai/worker`).
 */

export type EmbedFn = (texts: string[]) => Promise<Float32Array[]>;

/** Normalizes `v` in place (or returns a normalized copy) to unit L2 length. */
export function normalizeL2(v: Float32Array): Float32Array {
  let sumSq = 0;
  for (let i = 0; i < v.length; i++) sumSq += v[i]! * v[i]!;
  const norm = Math.sqrt(sumSq);
  if (norm === 0) return v;
  const out = new Float32Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = v[i]! / norm;
  return out;
}

export interface LocalEmbeddingConfig {
  /** Model id for `@huggingface/transformers` (default `Xenova/all-MiniLM-L6-v2`). */
  model?: string;
  /** Execution backend passed to transformers.js (`wasm` | `webgpu` | `cpu`). */
  device?: 'wasm' | 'webgpu' | 'cpu';
  /** Custom embedding function (used in tests or Web Worker bridges). */
  embed?: EmbedFn;
}

interface TransformersExtractor {
  (
    input: string | string[],
    options?: { pooling?: string; normalize?: boolean },
  ): Promise<{ data: Float32Array; dims: number[] }>;
}

/**
 * Browser/Node offline embedding provider powered by `MiniLM-L6-v2` via
 * `@huggingface/transformers` (optional peer), or a custom worker `embed` fn.
 */
export class TransformersEmbeddingProvider {
  readonly model: string;
  private readonly device: string;
  private readonly customEmbed?: EmbedFn;
  private extractorPromise: Promise<TransformersExtractor> | null = null;

  constructor(config: LocalEmbeddingConfig = {}) {
    this.model = config.model ?? 'Xenova/all-MiniLM-L6-v2';
    this.device = config.device ?? 'wasm';
    this.customEmbed = config.embed;
  }

  async embed(texts: string[]): Promise<Float32Array[]> {
    if (texts.length === 0) return [];
    if (this.customEmbed) {
      const vecs = await this.customEmbed(texts);
      return vecs.map(normalizeL2);
    }

    const extract = await this.loadPipeline();
    const tensor = await extract(texts, { pooling: 'mean', normalize: true });
    const dim = tensor.dims[1] ?? 384;
    const out: Float32Array[] = [];
    for (let i = 0; i < texts.length; i++) {
      out.push(normalizeL2(tensor.data.subarray(i * dim, (i + 1) * dim)));
    }
    return out;
  }

  private loadPipeline(): Promise<TransformersExtractor> {
    this.extractorPromise ??= (async () => {
      const pkg = '@huggingface/transformers';
      try {
        const mod = (await import(/* @vite-ignore */ pkg)) as unknown as {
          pipeline: (
            task: string,
            model: string,
            opts?: Record<string, unknown>,
          ) => Promise<TransformersExtractor>;
        };
        return await mod.pipeline('feature-extraction', this.model, {
          device: this.device,
          dtype: 'q8',
        });
      } catch {
        throw new Error(
          '[WalkLoom AI] @huggingface/transformers is required for local MiniLM-L6-v2 embeddings.\n' +
            'Install it: npm install @huggingface/transformers',
        );
      }
    })();
    this.extractorPromise.catch(() => (this.extractorPromise = null));
    return this.extractorPromise;
  }
}
