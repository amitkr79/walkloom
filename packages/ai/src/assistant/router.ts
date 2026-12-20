import { VectorIndex } from '../offline';
import { evaluateIntentAccess } from './access';
import { filterGroundedPrerequisites, sanitizeDOMContext, scrubPII } from './privacy';
import { PROXY_STREAM_TYPE, readProxyStream } from './stream';
import type {
  EmbedQueryFn,
  IntentsManifest,
  NavigatorMatchResult,
  NavigatorSuggestion,
  NavigatorUserContext,
  ProxyEscalationResponse,
  ProxyEscalator,
  ProxyStreamOptions,
  SiteAnchor,
  SiteIndex,
  SiteKnowledgeSnippet,
  VerifiedIntent,
} from './types';

export interface IntentRouterOptions {
  /** Author-verified workflows + optional pre-computed phrase vectors. */
  intents?: IntentsManifest | readonly VerifiedIntent[];
  /** Build-time crawled route/requirement/anchor index (`tour.site-index.json`). */
  siteIndex?: SiteIndex | null;
  /** Optional browser embedder (e.g. `workerEmbedder`) for Tier 1 vector matching. */
  embed?: EmbedQueryFn;
  /** Server proxy endpoint URL required for Tier 2 cloud escalation from the browser. */
  proxyBaseUrl?: string;
  /** Custom proxy escalation implementation (useful in custom backends or offline test mocks). */
  proxy?: ProxyEscalator;
  /** Minimum normalized confidence score (default 0.52). */
  minConfidence?: number;
  /** Honest fallback message when neither Tier 1 nor Tier 2 meets `minConfidence`. */
  unverifiedMessage?: string;
  /** Maximum retrieved knowledge snippets sent to Tier 2 proxy (default 8). */
  maxTopSnippets?: number;
  /** Maximum Tier 2 proxy calls allowed per browser session (default 12). */
  maxProxyCallsPerSession?: number;
  /** Current user roles/permissions (or dynamic getter) for RBAC-aware guidance. */
  userContext?: NavigatorUserContext | (() => NavigatorUserContext | undefined);
}

const DIRECT_VENDOR_HOST =
  /(?:^|\.)(?:api\.openai\.com|api\.anthropic\.com|generativelanguage\.googleapis\.com)$/i;

const STOP = new Set([
  'the',
  'a',
  'an',
  'i',
  'to',
  'do',
  'for',
  'in',
  'on',
  'of',
  'and',
  'or',
  'is',
  'my',
  'me',
  'how',
  'can',
  'where',
  'what',
  'need',
  'want',
  'get',
]);

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1 && !STOP.has(w));
}

function lexicalScore(queryTokens: readonly string[], candidateText: string): number {
  const candTokens = tokenize(candidateText);
  if (queryTokens.length === 0 || candTokens.length === 0) return 0;

  const candSet = new Set(candTokens);
  let hits = 0;
  for (const t of queryTokens) {
    if (candSet.has(t)) hits++;
  }
  if (hits === 0) return 0;

  const recall = hits / queryTokens.length;
  const precision = hits / candSet.size;
  return Number((recall * 0.68 + precision * 0.32).toFixed(4));
}

function normalizeManifest(
  input: IntentsManifest | readonly VerifiedIntent[] | undefined,
): IntentsManifest {
  if (!input) return { version: 1, intents: [] };
  if (Array.isArray(input)) return { version: 1, intents: [...input] };
  return input as IntentsManifest;
}

/** Retrieves top-K knowledge snippets and anchors from `siteIndex` matching a query. */
export function retrieveSiteContext(
  siteIndex: SiteIndex | null | undefined,
  query: string,
  maxSnippets = 8,
): { snippets: SiteKnowledgeSnippet[]; anchors: SiteAnchor[] } {
  if (!siteIndex) return { snippets: [], anchors: [] };
  const qTokens = tokenize(query);
  const scoredSnippets: Array<{ s: SiteKnowledgeSnippet; score: number }> = [];
  const anchors: SiteAnchor[] = [];

  for (const entry of Object.values(siteIndex.routes)) {
    for (const s of entry.snippets) {
      const score = lexicalScore(qTokens, `${s.heading} ${s.text}`);
      if (score > 0 || scoredSnippets.length < maxSnippets) {
        scoredSnippets.push({ s, score });
      }
    }
    for (const a of entry.anchors) {
      if (anchors.length < 40) anchors.push(a);
    }
  }

  scoredSnippets.sort((a, b) => b.score - a.score);
  return {
    snippets: scoredSnippets.slice(0, maxSnippets).map((x) => x.s),
    anchors,
  };
}

/**
 * Two-tier hybrid intent router:
 * - Tier 1 (Offline / Zero-Cost First): pre-computed `VectorIndex` + `embed()` or lexical phrase matching
 * - Tier 2 (Grounded Proxy Escalation): PII-scrubbed DOM + retrieved site snippets via `proxyBaseUrl`/`proxy`
 */
export class IntentRouter {
  private readonly manifest: IntentsManifest;
  private readonly siteIndex: SiteIndex | null;
  private readonly vectorIndex: VectorIndex<{ intentId: string; phrase?: string }> | null;
  private readonly minConfidence: number;
  private readonly unverifiedMessage: string;
  private readonly maxTopSnippets: number;
  private readonly maxProxyCallsPerSession: number;
  private proxyCalls = 0;

  constructor(private readonly options: IntentRouterOptions = {}) {
    this.manifest = normalizeManifest(options.intents);
    this.siteIndex = options.siteIndex ?? null;
    this.minConfidence = options.minConfidence ?? 0.52;
    this.unverifiedMessage = options.unverifiedMessage ?? "Couldn't verify steps on this site";
    this.maxTopSnippets = options.maxTopSnippets ?? 8;
    this.maxProxyCallsPerSession = options.maxProxyCallsPerSession ?? 12;

    const vectors = this.manifest.embeddings?.vectors;
    if (vectors?.length) {
      this.vectorIndex = new VectorIndex<{ intentId: string; phrase?: string }>();
      for (const v of vectors) {
        this.vectorIndex.add(v.id, v.vector, { intentId: v.intentId, phrase: v.meta?.phrase });
      }
    } else {
      this.vectorIndex = null;
    }
  }

  private readUserContext(): NavigatorUserContext | undefined {
    return typeof this.options.userContext === 'function'
      ? this.options.userContext()
      : this.options.userContext;
  }

  getIntentById(id: string): VerifiedIntent | undefined {
    return this.manifest.intents.find((i) => i.id === id);
  }

  getAccessibleIntents(): VerifiedIntent[] {
    const user = this.readUserContext();
    return this.manifest.intents.filter((intent) => {
      const access = evaluateIntentAccess(intent, user);
      return access.allowed || Boolean(intent.fallbackIntentId);
    });
  }

  /** Resolves a verified intent directly by ID (used by deep links & WebMCP) with full RBAC checks. */
  resolveIntent(intentId: string, query = intentId): NavigatorMatchResult {
    const suggestions = this.getSuggestions();
    const intent = this.getIntentById(intentId);
    if (!intent) {
      return {
        status: 'unverified',
        confidence: 0,
        tier: 'none',
        query,
        title: "Couldn't verify steps on this site",
        prerequisites: [],
        steps: [],
        citations: [],
        suggestions,
        message: this.unverifiedMessage,
      };
    }
    return this.buildIntentResult(intent, 1, 'tier1-lexical', query, suggestions);
  }

  getSuggestions(limit = 4): NavigatorSuggestion[] {
    return this.getAccessibleIntents()
      .slice(0, limit)
      .map((i) => ({
        id: i.id,
        title: i.title,
        ...(i.summary ? { summary: i.summary } : {}),
      }));
  }

  /**
   * Matches a question to a verified guide. `stream.onText` receives Tier 2
   * answer text as it arrives when the proxy streams (see `encodeProxyStream`);
   * `stream.signal` aborts the escalation.
   */
  async match(
    rawQuery: string,
    currentRoute = typeof location !== 'undefined' ? location.pathname : '/',
    root?: HTMLElement,
    stream: ProxyStreamOptions = {},
  ): Promise<NavigatorMatchResult> {
    const query = scrubPII(rawQuery).trim();
    const suggestions = this.getSuggestions();

    if (!query) {
      return {
        status: 'unverified',
        confidence: 0,
        tier: 'none',
        query,
        title: 'No matching guide found',
        prerequisites: [],
        steps: [],
        citations: [],
        suggestions,
        message: this.unverifiedMessage,
      };
    }

    // 1. Tier 1 Vector Match (offline / Web Worker MiniLM)
    if (this.vectorIndex && this.options.embed) {
      try {
        const qVec = await this.options.embed(query);
        const hits = this.vectorIndex.search(qVec, 3, this.minConfidence);
        const bestHit = hits[0];
        if (bestHit?.meta?.intentId) {
          const intent = this.manifest.intents.find((i) => i.id === bestHit.meta!.intentId);
          if (intent) {
            return this.buildIntentResult(
              intent,
              bestHit.score,
              'tier1-vector',
              query,
              suggestions,
            );
          }
        }
      } catch {
        /* fall back cleanly to lexical matching */
      }
    }

    // 2. Tier 1 Lexical Intent Match (deterministic, zero-network)
    const lexicalBest = this.matchLexical(query);
    if (lexicalBest && lexicalBest.score >= this.minConfidence) {
      return this.buildIntentResult(
        lexicalBest.intent,
        lexicalBest.score,
        'tier1-lexical',
        query,
        suggestions,
      );
    }

    // 3. Tier 2 Proxy Escalation (requires explicit server proxy; never browser-direct keys)
    const proxy = this.resolveProxy();
    if (proxy && this.proxyCalls < this.maxProxyCallsPerSession) {
      this.proxyCalls++;
      try {
        const { snippets, anchors } = retrieveSiteContext(
          this.siteIndex,
          query,
          this.maxTopSnippets,
        );
        const domContext = sanitizeDOMContext({ root });
        const resp = await proxy(
          {
            query,
            currentRoute,
            domContext,
            retrievedSnippets: snippets,
            retrievedAnchors: anchors,
          },
          stream,
        );

        if (resp.matched && resp.confidence >= this.minConfidence && resp.steps?.length) {
          const { prerequisites, citations } = filterGroundedPrerequisites(
            resp.prerequisites,
            this.siteIndex,
          );
          return {
            status: 'matched',
            confidence: resp.confidence,
            tier: 'tier2-proxy',
            query,
            title: resp.title?.trim() || 'Guided Walkthrough',
            ...(resp.summary ? { summary: resp.summary } : {}),
            prerequisites,
            steps: resp.steps,
            citations,
            suggestions,
          };
        }
      } catch {
        /* proxy failures fall cleanly into safe refusal */
      }
    }

    return {
      status: 'unverified',
      confidence: lexicalBest?.score ?? 0,
      tier: 'none',
      query,
      title: "Couldn't verify steps on this site",
      prerequisites: [],
      steps: [],
      citations: [],
      suggestions,
      message: this.unverifiedMessage,
    };
  }

  private matchLexical(query: string): { intent: VerifiedIntent; score: number } | null {
    const qTokens = tokenize(query);
    if (qTokens.length === 0) return null;
    const lowerQ = query.toLowerCase();

    let best: { intent: VerifiedIntent; score: number } | null = null;
    for (const intent of this.manifest.intents) {
      let bestForIntent = lexicalScore(qTokens, `${intent.title} ${intent.summary ?? ''}`);
      for (const phrase of intent.phrases) {
        const s = lexicalScore(qTokens, phrase);
        if (s > bestForIntent) bestForIntent = s;
        if (lowerQ.includes(phrase.toLowerCase())) bestForIntent = Math.max(bestForIntent, 0.92);
      }
      if (
        intent.prerequisites?.length &&
        /\b(need|document|require|detail|fee|cost|id)\b/.test(lowerQ)
      ) {
        const prereqText = intent.prerequisites
          .map((p) => `${p.label} ${p.details ?? ''}`)
          .join(' ');
        const bonus = lexicalScore(qTokens, prereqText) * 0.25;
        bestForIntent = Math.min(1, Number((bestForIntent + bonus).toFixed(4)));
      }
      if (!best || bestForIntent > best.score) {
        best = { intent, score: bestForIntent };
      }
    }
    return best;
  }

  private buildIntentResult(
    intent: VerifiedIntent,
    confidence: number,
    tier: 'tier1-vector' | 'tier1-lexical',
    query: string,
    suggestions: NavigatorSuggestion[],
  ): NavigatorMatchResult {
    const access = evaluateIntentAccess(intent, this.readUserContext());
    if (!access.allowed) {
      if (intent.fallbackIntentId) {
        const fallback = this.getIntentById(intent.fallbackIntentId);
        if (fallback && fallback.id !== intent.id) {
          const fallbackResult = this.buildIntentResult(
            fallback,
            confidence,
            tier,
            query,
            suggestions,
          );
          return {
            ...fallbackResult,
            blockedIntentId: intent.id,
            missingPermissions: access.missingPermissions,
            requiredRoles: access.requiredRoles,
            message: intent.permissionDeniedMessage ?? fallbackResult.message,
          };
        }
      }

      return {
        status: 'permission-denied',
        confidence,
        tier,
        query,
        title: intent.title,
        ...(intent.summary ? { summary: intent.summary } : {}),
        intent,
        prerequisites: [],
        steps: [],
        citations: [],
        suggestions: suggestions.filter((s) => s.id !== intent.id),
        blockedIntentId: intent.id,
        missingPermissions: access.missingPermissions,
        requiredRoles: access.requiredRoles,
        message:
          intent.permissionDeniedMessage ??
          'You do not have permission to run this guided workflow.',
      };
    }

    const { prerequisites, citations } = filterGroundedPrerequisites(
      intent.prerequisites,
      this.siteIndex,
      intent,
    );
    return {
      status: 'matched',
      confidence,
      tier,
      query,
      title: intent.title,
      ...(intent.summary ? { summary: intent.summary } : {}),
      intent,
      prerequisites,
      steps: intent.steps,
      citations:
        citations.length > 0
          ? citations
          : intent.sourceRoute && intent.sourceHeading
            ? [{ sourceRoute: intent.sourceRoute, sourceHeading: intent.sourceHeading }]
            : [],
      suggestions: suggestions.filter((s) => s.id !== intent.id),
    };
  }

  private resolveProxy(): ProxyEscalator | null {
    if (this.options.proxy) return this.options.proxy;
    if (!this.options.proxyBaseUrl || typeof fetch !== 'function') return null;
    try {
      const host = new URL(this.options.proxyBaseUrl, 'https://localhost').hostname;
      if (DIRECT_VENDOR_HOST.test(host)) return null;
    } catch {
      return null;
    }
    const base = this.options.proxyBaseUrl.replace(/\/$/, '');
    return async (req, stream = {}) => {
      const res = await fetch(`${base}/ask`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: `${PROXY_STREAM_TYPE}, application/json`,
        },
        body: JSON.stringify(req),
        signal: stream.signal,
      });
      if (!res.ok) throw new Error(`[WalkLoom] Assistant proxy returned ${res.status}`);
      // Streaming is the server's choice: a plain JSON reply works the same.
      if (res.body && res.headers.get('content-type')?.includes(PROXY_STREAM_TYPE)) {
        return readProxyStream(res.body, stream.onText);
      }
      return (await res.json()) as ProxyEscalationResponse;
    };
  }
}
