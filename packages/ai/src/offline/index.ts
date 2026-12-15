import { isVisible, setAITargetResolver, type TargetConfig } from '@walkloom/core';
import {
  buildStableSelector,
  rankElements,
  serializeDOM,
  walkCandidates,
  pushTopK,
} from '../semantic-targeting';
import type { AIProvider } from '../providers';
import { normalizeL2 } from './embedding';

export {
  normalizeL2,
  TransformersEmbeddingProvider,
  type EmbedFn,
  type LocalEmbeddingConfig,
} from './embedding';

export interface VectorEntry<T = unknown> {
  id: string;
  vec: Float32Array;
  meta?: T;
}

export interface VectorMatch<T = unknown> {
  id: string;
  score: number;
  meta?: T;
}

/** Dot product of two unit vectors equals cosine similarity in O(dim). */
export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  const len = Math.min(a.length, b.length);
  let dot = 0;
  for (let i = 0; i < len; i++) dot += a[i]! * b[i]!;
  return dot;
}

/**
 * In-memory dense vector index using L2-normalized Float32Arrays for fast
 * zero-allocation cosine similarity search.
 */
export class VectorIndex<T = unknown> {
  private entries: Array<VectorEntry<T>> = [];

  add(id: string, vector: Float32Array | number[], meta?: T): void {
    const vec = normalizeL2(vector instanceof Float32Array ? vector : Float32Array.from(vector));
    this.entries.push({ id, vec, meta });
  }

  search(queryVector: Float32Array | number[], topK = 5, minScore = 0): Array<VectorMatch<T>> {
    const q = normalizeL2(
      queryVector instanceof Float32Array ? queryVector : Float32Array.from(queryVector),
    );
    const matches: Array<VectorMatch<T>> = [];
    for (const entry of this.entries) {
      const score = cosineSimilarity(q, entry.vec);
      if (score >= minScore) pushTopK(matches, { id: entry.id, score, meta: entry.meta }, topK);
    }
    return matches;
  }

  clear(): void {
    this.entries = [];
  }

  get size(): number {
    return this.entries.length;
  }

  serialize(): Array<{ id: string; vector: number[]; meta?: T }> {
    return this.entries.map((e) => ({
      id: e.id,
      vector: Array.from(e.vec),
      ...(e.meta !== undefined ? { meta: e.meta } : {}),
    }));
  }

  static deserialize<U = unknown>(
    rows: Array<{ id: string; vector: number[]; meta?: U }>,
  ): VectorIndex<U> {
    const index = new VectorIndex<U>();
    for (const row of rows) index.add(row.id, row.vector, row.meta);
    return index;
  }
}

export interface EmbeddingTargeterOptions {
  minSimilarity?: number;
  maxElements?: number;
  /** Pre-computed query or element descriptor embeddings (keyed by text). */
  precomputed?: Record<string, number[]>;
}

function describeElementForEmbedding(el: HTMLElement): string {
  const parts = [
    el.tagName.toLowerCase(),
    el.getAttribute('role'),
    el.getAttribute('aria-label'),
    el.getAttribute('placeholder'),
    el.getAttribute('data-tour'),
    el.getAttribute('data-testid'),
    el.id,
    typeof el.className === 'string' ? el.className : '',
    el.textContent?.slice(0, 160).trim().slice(0, 80),
  ].filter(Boolean);
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

function collectCandidateElements(root: HTMLElement, maxElements: number): HTMLElement[] {
  const out: HTMLElement[] = [];
  walkCandidates(root, (el) => out.push(el) >= maxElements);
  return out;
}

/**
 * Offline semantic element matcher using MiniLM-L6-v2 embeddings and cosine
 * similarity. Element embeddings are cached per DOM node (`WeakMap`) so stable
 * UI regions avoid repeated inference.
 */
export class EmbeddingTargeter {
  private readonly minSimilarity: number;
  private readonly maxElements: number;
  private readonly elementCache = new WeakMap<HTMLElement, { sig: string; vec: Float32Array }>();
  private readonly textVectors = new Map<string, Float32Array>();
  /** Bounds the text->vector cache so long-lived SPAs don't grow it forever. */
  private static readonly MAX_TEXT_VECTORS = 2_000;

  private remember(text: string, vec: Float32Array): void {
    this.textVectors.delete(text);
    if (this.textVectors.size >= EmbeddingTargeter.MAX_TEXT_VECTORS) {
      const oldest = this.textVectors.keys().next().value;
      if (oldest !== undefined) this.textVectors.delete(oldest);
    }
    this.textVectors.set(text, vec);
  }

  constructor(
    private readonly embedder: { embed(texts: string[]): Promise<Float32Array[]> },
    options: EmbeddingTargeterOptions = {},
  ) {
    this.minSimilarity = options.minSimilarity ?? 0.55;
    this.maxElements = options.maxElements ?? 150;
    if (options.precomputed) {
      this.importEmbeddings(options.precomputed);
    }
  }

  importEmbeddings(dict: Record<string, number[]>): void {
    for (const [text, vec] of Object.entries(dict)) {
      this.remember(text, normalizeL2(Float32Array.from(vec)));
    }
  }

  exportEmbeddings(): Record<string, number[]> {
    const out: Record<string, number[]> = {};
    for (const [text, vec] of this.textVectors) out[text] = Array.from(vec);
    return out;
  }

  async findMatches(
    description: string,
    root: HTMLElement = document.body,
    topK = 3,
  ): Promise<Array<{ element: HTMLElement; score: number; selector: string }>> {
    const elements = collectCandidateElements(root, this.maxElements);
    if (elements.length === 0) return [];

    const missingTexts: string[] = [];
    const descriptors = elements.map((el) => describeElementForEmbedding(el));

    let queryVec = this.textVectors.get(description);
    if (!queryVec) missingTexts.push(description);

    const missingElementIndices: number[] = [];
    elements.forEach((el, idx) => {
      const sig = descriptors[idx]!;
      const cached = this.elementCache.get(el);
      if (cached && cached.sig === sig) return;
      if (this.textVectors.has(sig)) {
        this.elementCache.set(el, { sig, vec: this.textVectors.get(sig)! });
        return;
      }
      missingElementIndices.push(idx);
      missingTexts.push(sig);
    });

    if (missingTexts.length > 0) {
      const embedded = await this.embedder.embed(missingTexts);
      let cursor = 0;
      if (!queryVec) {
        queryVec = embedded[cursor++];
        if (queryVec) this.remember(description, queryVec);
      }
      for (const idx of missingElementIndices) {
        const vec = embedded[cursor++];
        if (vec) {
          const sig = descriptors[idx]!;
          this.remember(sig, vec);
          this.elementCache.set(elements[idx]!, { sig, vec });
        }
      }
    }

    if (!queryVec) return [];

    // All cached vectors are already unit length, so a dot product is the cosine:
    // score in place instead of copying and re-normalizing into a fresh index.
    const top: Array<{ element: HTMLElement; score: number }> = [];
    for (const element of elements) {
      const vec = this.elementCache.get(element)?.vec;
      if (!vec) continue;
      const score = cosineSimilarity(queryVec, vec);
      if (score >= this.minSimilarity) pushTopK(top, { element, score }, topK);
    }
    return top.map(({ element, score }) => ({
      element,
      score: Number(score.toFixed(4)),
      selector: buildStableSelector(element),
    }));
  }

  async findElement(description: string, root?: HTMLElement): Promise<HTMLElement | null> {
    const hits = await this.findMatches(description, root, 1);
    return hits[0]?.element ?? null;
  }

  register(): () => void {
    setAITargetResolver((q) => this.findElement(q));
    return () => setAITargetResolver(null);
  }
}

export type FallbackLayer = 'ai' | 'embedding' | 'selector';

type TargeterLike = {
  findElement(description: string, root?: HTMLElement): Promise<HTMLElement | null>;
  register(): () => void;
};

function isTargeter(x: TargeterLike | AIProvider): x is TargeterLike {
  return 'register' in x;
}

export interface FallbackChainOptions {
  /** Cloud AI targeter or provider. */
  ai?: TargeterLike | AIProvider;
  /** Offline embedding targeter. */
  embedding?: EmbeddingTargeter;
  /** Explicit CSS selector or heuristic fallback order (default `['ai', 'embedding', 'selector']`). */
  order?: FallbackLayer[];
  /** Minimum deterministic heuristic score for `'selector'` fallback (default 0.35). */
  minHeuristicScore?: number;
}

/**
 * Resilient multi-stage target resolver implementing `ai -> embedding -> selector -> null`
 * fallback so tours resolve gracefully offline or when cloud budgets run out.
 */
export class TargetFallbackChain {
  private readonly order: FallbackLayer[];
  private readonly minHeuristicScore: number;

  constructor(private readonly options: FallbackChainOptions) {
    this.order = options.order ?? ['ai', 'embedding', 'selector'];
    this.minHeuristicScore = options.minHeuristicScore ?? 0.35;
  }

  async resolve(
    query: string,
    options: { selector?: string; root?: HTMLElement } = {},
  ): Promise<{ element: HTMLElement; layer: FallbackLayer } | null> {
    const root = options.root ?? document.body;

    for (const layer of this.order) {
      if (layer === 'ai' && this.options.ai) {
        try {
          let el: HTMLElement | null = null;
          if (isTargeter(this.options.ai)) {
            el = await this.options.ai.findElement(query, root);
          } else {
            const res = await this.options.ai.findElement(query, serializeDOM(root));
            if (res.selector) {
              let hit: HTMLElement | null = null;
              try {
                hit = root.querySelector<HTMLElement>(res.selector);
              } catch {
                /* invalid selector from the model */
              }
              el = hit && isVisible(hit) ? hit : null;
            }
          }
          if (el) return { element: el, layer: 'ai' };
        } catch {
          /* try next layer */
        }
      }

      if (layer === 'embedding' && this.options.embedding) {
        try {
          const el = await this.options.embedding.findElement(query, root);
          if (el) return { element: el, layer: 'embedding' };
        } catch {
          /* try next layer */
        }
      }

      if (layer === 'selector') {
        if (options.selector) {
          try {
            const hit = root.querySelector<HTMLElement>(options.selector);
            if (hit && isVisible(hit)) return { element: hit, layer: 'selector' };
          } catch {
            /* invalid selector */
          }
        }
        const ranked = rankElements(query, root, 1);
        if (ranked[0] && ranked[0].score >= this.minHeuristicScore) {
          return { element: ranked[0].element, layer: 'selector' };
        }
      }
    }

    return null;
  }

  /** Registers this chain with `@walkloom/core` for `aiTarget` step resolution. */
  register(targetLookup?: (query: string) => TargetConfig | undefined): () => void {
    setAITargetResolver(async (q) => {
      const hit = await this.resolve(q, { selector: targetLookup?.(q)?.selector });
      return hit?.element ?? null;
    });
    return () => setAITargetResolver(null);
  }
}
