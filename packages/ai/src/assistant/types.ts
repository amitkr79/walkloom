import type { StepConfig } from '@walkloom/core';

export interface SiteKnowledgeSnippet {
  id: string;
  route: string;
  heading: string;
  text: string;
  selector?: string;
  landmark?: string;
  kind?: 'requirement' | 'eligibility' | 'fee' | 'faq' | 'section';
}

export interface SiteAnchor {
  selector: string;
  tag: string;
  label?: string;
  landmark?: string;
  route: string;
  tour?: string;
  testId?: string;
}

export interface SiteRouteEntry {
  route: string;
  title: string;
  headings: string[];
  snippets: SiteKnowledgeSnippet[];
  anchors: SiteAnchor[];
}

export interface SiteIndex {
  version: 1;
  generatedAt: string;
  routes: Record<string, SiteRouteEntry>;
}

export interface VerifiedCitation {
  sourceRoute: string;
  sourceHeading: string;
}

export interface VerifiedPrerequisite {
  label: string;
  required?: boolean;
  details?: string;
  sourceRoute: string;
  sourceHeading: string;
}

export interface NavigatorStep extends StepConfig {
  /** Target route pathname or hash where this step lives. */
  route?: string;
  /** Semantic fallback description if primary selector drifts. */
  fallbackQuery?: string;
}

export interface NavigatorUserContext {
  roles?: string[];
  permissions?: string[];
}

export interface IntentAccessResult {
  allowed: boolean;
  missingPermissions: string[];
  requiredRoles: string[];
}

export interface VerifiedIntent {
  id: string;
  title: string;
  summary?: string;
  phrases: string[];
  prerequisites?: VerifiedPrerequisite[];
  startRoute?: string;
  estimatedMinutes?: number;
  steps: NavigatorStep[];
  sourceRoute?: string;
  sourceHeading?: string;
  /** RBAC permissions required to execute this workflow (all must be present). */
  requiredPermissions?: string[];
  /** Allowed roles (at least one must match when provided). */
  roles?: string[];
  /** Optional safe alternative intent when access is denied (e.g. "Request Approval"). */
  fallbackIntentId?: string;
  /** Honest explanation shown when the user lacks role/permission. */
  permissionDeniedMessage?: string;
  /** Marks high-impact workflows (submit/pay/delete/approve) for confirmation badges & WebMCP hints. */
  consequential?: boolean;
}

export interface SerializedIntentVector {
  id: string;
  intentId: string;
  vector: number[];
  meta?: { phrase?: string };
}

export interface IntentsManifest {
  version: 1;
  intents: VerifiedIntent[];
  embeddings?: {
    model?: string;
    vectors: SerializedIntentVector[];
  };
}

export interface NavigatorSuggestion {
  id: string;
  title: string;
  summary?: string;
  reason?: string;
}

export type NavigatorMatchTier = 'tier1-vector' | 'tier1-lexical' | 'tier2-proxy' | 'none';

export interface NavigatorMatchResult {
  status: 'matched' | 'unverified' | 'permission-denied';
  confidence: number;
  tier: NavigatorMatchTier;
  query: string;
  title: string;
  summary?: string;
  intent?: VerifiedIntent;
  prerequisites: VerifiedPrerequisite[];
  steps: NavigatorStep[];
  citations: VerifiedCitation[];
  suggestions: NavigatorSuggestion[];
  message?: string;
  /** Set when access check blocked an intent (even if redirected to `fallbackIntentId`). */
  blockedIntentId?: string;
  /** Missing permissions when `status === 'permission-denied'` or redirected via fallback. */
  missingPermissions?: string[];
  /** Required roles when `status === 'permission-denied'` or redirected via fallback. */
  requiredRoles?: string[];
}

export interface ProxyEscalationRequest {
  query: string;
  currentRoute: string;
  domContext: string;
  retrievedSnippets: SiteKnowledgeSnippet[];
  retrievedAnchors: SiteAnchor[];
}

export interface ProxyEscalationResponse {
  matched: boolean;
  confidence: number;
  title?: string;
  summary?: string;
  prerequisites?: VerifiedPrerequisite[];
  steps?: NavigatorStep[];
  message?: string;
}

/** Streaming hooks for one escalation. */
export interface ProxyStreamOptions {
  /** Receives answer text as the model writes it, before the final result. */
  onText?: (delta: string) => void;
  /** Aborts the request (a newer question, or the user cancelled). */
  signal?: AbortSignal;
}

/**
 * One line of a streamed proxy reply (`application/x-ndjson`): any number of
 * `text` events, then exactly one `result`. See `encodeProxyStream`.
 */
export type ProxyStreamEvent =
  { type: 'text'; delta: string } | { type: 'result'; response: ProxyEscalationResponse };

export type ProxyEscalator = (
  req: ProxyEscalationRequest,
  stream?: ProxyStreamOptions,
) => Promise<ProxyEscalationResponse>;

export type EmbedQueryFn = (text: string) => Promise<Float32Array | number[]>;
