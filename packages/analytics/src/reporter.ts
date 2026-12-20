import type { WalkLoomEngine } from '@walkloom/core';
import {
  browserOptedOut,
  deleteLocalData,
  getAnonymousId,
  pseudonymize,
  randomId,
  resetAnonymousId,
} from './privacy';

export interface AnalyticsEvent {
  type: string;
  tourId: string;
  stepId?: string;
  data: Record<string, unknown>;
  timestamp: number;
}

export type AssistantTelemetryEvent =
  | { type: 'assistant:query'; query: string }
  | {
      type: 'assistant:matched';
      query: string;
      intentId?: string;
      tier: string;
      confidence: number;
    }
  | {
      type: 'assistant:permission-denied';
      query: string;
      intentId?: string;
      missingPermissions: string[];
      requiredRoles: string[];
    }
  | { type: 'assistant:unanswered'; query: string }
  | { type: 'assistant:goal-completed'; intentId?: string; title: string; stepsCompleted: number };

export interface AnalyticsPayload {
  tourId: string;
  sessionId: string;
  timestamp: number;
  events: AnalyticsEvent[];
  /** Stable per-browser id (see `getAnonymousId`). */
  anonymousId?: string;
  /** Set by `identify()`; pseudonymized when `privacy.pseudonymizeUserId` is on. */
  userId?: string;
  /** Traits from `identify()` (e.g. `{ plan: 'pro', role: 'admin' }`) for segmentation. */
  traits?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
}

export interface PrivacyOptions {
  /** Collect nothing when the browser sends Global Privacy Control / Do Not Track (default true). */
  respectDoNotTrack?: boolean;
  /** Replace `identify()` ids with a salted one-way pseudonym before they leave the browser. */
  pseudonymizeUserId?: boolean | { salt: string };
  /** Keys removed from every event's `data` and from traits (e.g. `['email', 'name']`). */
  redact?: string[];
}

/** Persisted consent decision (proof of when, and for which policy version). */
export interface ConsentRecord {
  granted: boolean;
  updatedAt: number | null;
  version?: string;
}

/** Receives batches of events. Throw (or reject) to have the batch retried. */
export type AnalyticsExporter = (payload: AnalyticsPayload) => void | Promise<void>;

export interface ReporterConfig {
  /** POST batches here as JSON (unload flushes use `navigator.sendBeacon`). */
  endpoint?: string;
  /** Additional destinations (Segment, PostHog, …). See `exporters`. */
  exporters?: AnalyticsExporter[];
  /** @deprecated Use `exporters`. */
  onReport?: (data: AnalyticsPayload) => void;
  batchSize?: number;
  flushInterval?: number;
  /** Max queued events while a destination is failing or offline; oldest are dropped (default 1000). */
  maxQueueSize?: number;
  /** Sent with every endpoint request, including unload flushes (which then use a keepalive fetch instead of a beacon). */
  headers?: Record<string, string>;
  /** `fetch` credentials mode for `endpoint` (default `'same-origin'`; `'include'` for a cross-origin collector using cookies). */
  credentials?: RequestCredentials;
  metadata?: Record<string, unknown>;
  /**
   * Consent assumed when no decision is stored (default `false`: opt-in, nothing is
   * tracked until `setConsent(true)`). Set `true` only where your legal basis allows
   * tracking without consent.
   */
  consent?: boolean;
  /** Consent policy version; a stored decision for another version is ignored. */
  consentVersion?: string;
  privacy?: PrivacyOptions;
  /** Queued events older than this (ms) are dropped instead of sent (default 7 days). */
  maxEventAge?: number;
  /** Called by `forget()` so you can forward the erasure request to your backend. */
  onForget?: (ids: { anonymousId: string; userId?: string }) => void | Promise<void>;
}

function describeTarget(config: unknown): string | Record<string, string> | null {
  if (typeof config === 'string') return config;
  if (!config || typeof config !== 'object') return null;
  const out: Record<string, string> = {};
  const src = config as Record<string, unknown>;
  for (const k of ['tour', 'selector', 'testId', 'role', 'text', 'aiTarget']) {
    if (typeof src[k] === 'string') out[k] = src[k] as string;
  }
  return Object.keys(out).length > 0 ? out : null;
}

const CONSENT_KEY = 'walkloom_consent';

const MAX_BACKOFF_MS = 300_000; // 5 minutes

const generateSessionId = () => `tf_${Date.now().toString(36)}_${randomId().slice(0, 8)}`;

function loadConsent(version: string | undefined): ConsentRecord | null {
  try {
    const rec = JSON.parse(localStorage.getItem(CONSENT_KEY) ?? 'null') as ConsentRecord | null;
    return rec && rec.version === version ? rec : null;
  } catch {
    return null;
  }
}

function strip(obj: Record<string, unknown>, keys: string[]): Record<string, unknown> {
  if (keys.length === 0) return obj;
  const out: Record<string, unknown> = {};
  for (const k in obj) if (!keys.includes(k)) out[k] = obj[k];
  return out;
}

/**
 * Batches analytics events and delivers them to an endpoint and/or exporters.
 * Failed batches are retried with exponential backoff; the queue is bounded so
 * an outage can't grow memory without limit. Nothing is sent without consent.
 *
 * Delivery is at-least-once: if any destination fails, the whole batch is
 * retried for all of them, so destinations should tolerate duplicates
 * (events carry `sessionId` + `timestamp` for de-duplication).
 */
export class AnalyticsReporter {
  private readonly config: ReporterConfig & {
    batchSize: number;
    flushInterval: number;
    maxQueueSize: number;
    maxEventAge: number;
  };
  private readonly exporters: AnalyticsExporter[];
  private buffer: AnalyticsEvent[] = [];
  private sessionId = generateSessionId();
  private consent: ConsentRecord;
  private anonymousId = getAnonymousId();
  private userId: string | undefined;
  private traits: Record<string, unknown> | undefined;
  private readonly redact: string[];
  private flushing: Promise<void> | null = null;
  private failures = 0;
  private retryAt = 0;
  private flushTimer: ReturnType<typeof setInterval> | null = null;
  private readonly disposers: Array<() => void> = [];

  constructor(config: ReporterConfig = {}) {
    this.config = {
      batchSize: 10,
      flushInterval: 30_000,
      maxQueueSize: 1000,
      maxEventAge: 7 * 864e5,
      ...config,
    };
    this.exporters = [...(config.exporters ?? []), ...(config.onReport ? [config.onReport] : [])];
    this.redact = config.privacy?.redact ?? [];
    this.consent = loadConsent(config.consentVersion) ?? {
      granted: config.consent ?? false,
      updatedAt: null,
      version: config.consentVersion,
    };

    if (this.config.flushInterval > 0) {
      this.flushTimer = setInterval(() => void this.flush(), this.config.flushInterval);
    }

    if (typeof window !== 'undefined') {
      const onHidden = () => {
        if (document.visibilityState === 'hidden') this.flushOnUnload();
      };
      const onOnline = () => void this.flush(true);
      window.addEventListener('pagehide', this.flushOnUnload);
      document.addEventListener('visibilitychange', onHidden);
      window.addEventListener('online', onOnline);
      this.disposers.push(
        () => window.removeEventListener('pagehide', this.flushOnUnload),
        () => document.removeEventListener('visibilitychange', onHidden),
        () => window.removeEventListener('online', onOnline),
      );
    }
  }

  report(event: Omit<AnalyticsEvent, 'timestamp'>): void {
    if (!this.canTrack()) return;
    this.enqueue([{ ...event, data: strip(event.data, this.redact), timestamp: Date.now() }]);
    if (this.buffer.length >= this.config.batchSize) void this.flush();
  }

  /** Reports an assistant navigator event (enforcing consent, GPC/DNT, and privacy redaction). */
  reportAssistant(event: AssistantTelemetryEvent): void {
    const { type, ...data } = event as AssistantTelemetryEvent & Record<string, unknown>;
    if (typeof data['query'] === 'string') data['query'] = data['query'].slice(0, 160);
    this.report({
      type,
      tourId:
        typeof data['intentId'] === 'string' && data['intentId']
          ? `assistant:${data['intentId']}`
          : 'assistant',
      data,
    });
  }

  /** Reports the standard tour lifecycle events of `engine`. Returns a detach function. */
  attach(engine: WalkLoomEngine): () => void {
    const offs = [
      engine.on('tour:start', (d) =>
        this.report({ type: 'tour_started', tourId: d.tourId, data: { totalSteps: d.totalSteps } }),
      ),
      engine.on('tour:complete', (d) =>
        this.report({
          type: 'tour_completed',
          tourId: d.tourId,
          data: { duration: d.duration, stepsCompleted: d.stepsCompleted },
        }),
      ),
      engine.on('tour:skip', (d) =>
        this.report({
          type: 'tour_skipped',
          tourId: d.tourId,
          data: { atStep: d.atStep, reason: d.reason ?? null },
        }),
      ),
      engine.on('step:show', (d) =>
        this.report({
          type: 'step_viewed',
          tourId: engine.getState().id,
          stepId: d.stepId,
          data: { stepIndex: d.stepIndex },
        }),
      ),
      engine.on('step:complete', (d) =>
        this.report({
          type: 'step_completed',
          tourId: engine.getState().id,
          stepId: d.stepId,
          data: { stepIndex: d.stepIndex, dwellTime: d.dwellTime },
        }),
      ),
      engine.on('tour:error', (d) =>
        this.report({
          type: 'tour_error',
          tourId: d.tourId,
          data: { message: d.error.message, ...d.context },
        }),
      ),
      engine.on('target:not-found', (d) => {
        const idx = engine.getState().steps.findIndex((s) => s.id === d.stepId);
        this.report({
          type: 'target_not_found',
          tourId: engine.getState().id,
          stepId: d.stepId,
          data: {
            ...(idx >= 0 ? { stepIndex: idx } : {}),
            target: describeTarget(d.config),
          },
        });
      }),
    ];
    return () => offs.forEach((off) => off());
  }

  /**
   * Associates later events with a user. `traits` (plan, role, cohort, ...)
   * drive segmentation in `@walkloom/analytics/insights`. Pass `null` to log out.
   */
  identify(userId: string | null, traits?: Record<string, unknown>): void {
    if (userId === null) {
      this.userId = this.traits = undefined;
      this.anonymousId = resetAnonymousId();
      return;
    }
    const pseudo = this.config.privacy?.pseudonymizeUserId;
    this.userId = pseudo
      ? pseudonymize(userId, typeof pseudo === 'object' ? pseudo.salt : '')
      : userId;
    this.traits = traits && strip(traits, this.redact);
  }

  /** Grants or revokes consent and persists the decision. Revoking discards everything queued. */
  setConsent(granted: boolean): void {
    this.consent = { granted, updatedAt: Date.now(), version: this.config.consentVersion };
    try {
      localStorage.setItem(CONSENT_KEY, JSON.stringify(this.consent));
    } catch {
      // storage unavailable: the decision lasts for this page
    }
    if (!granted) this.buffer = [];
  }

  getConsent(): ConsentRecord {
    return { ...this.consent };
  }

  /**
   * GDPR erasure: drops queued events, deletes all WalkLoom data stored in
   * this browser, rotates ids, and calls `onForget` so the request can reach
   * your backend and analytics vendors.
   */
  async forget(): Promise<void> {
    const ids = { anonymousId: this.anonymousId, ...(this.userId ? { userId: this.userId } : {}) };
    this.buffer = [];
    deleteLocalData();
    this.anonymousId = getAnonymousId();
    this.sessionId = generateSessionId();
    this.userId = this.traits = undefined;
    await this.config.onForget?.(ids);
  }

  /**
   * Delivers queued events. Concurrent calls share one in-flight delivery.
   * During backoff it does nothing unless `force` is set.
   */
  flush(force = false): Promise<void> {
    if (this.flushing) return this.flushing;
    this.dropStale();
    if (this.buffer.length === 0 || !this.canTrack()) return Promise.resolve();
    if (!force && Date.now() < this.retryAt) return Promise.resolve();
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return Promise.resolve();

    const events = this.buffer.splice(0);
    this.flushing = this.deliver(this.payload(events))
      .then(() => {
        this.failures = 0;
        this.retryAt = 0;
      })
      .catch(() => {
        // Put the batch back in front of anything queued meanwhile, then back off.
        this.buffer = events.concat(this.buffer);
        this.trim();
        this.failures++;
        this.retryAt = Date.now() + Math.min(MAX_BACKOFF_MS, 1000 * 2 ** this.failures);
      })
      .finally(() => {
        this.flushing = null;
      });
    return this.flushing;
  }

  getSessionId(): string {
    return this.sessionId;
  }

  getPendingCount(): number {
    return this.buffer.length;
  }

  destroy(): void {
    this.flushOnUnload();
    if (this.flushTimer) clearInterval(this.flushTimer);
    this.flushTimer = null;
    for (const dispose of this.disposers.splice(0)) dispose();
  }

  private canTrack(): boolean {
    return (
      this.consent.granted &&
      !(this.config.privacy?.respectDoNotTrack !== false && browserOptedOut())
    );
  }

  private dropStale(): void {
    const cutoff = Date.now() - this.config.maxEventAge;
    if (this.buffer[0] && this.buffer[0].timestamp < cutoff) {
      this.buffer = this.buffer.filter((e) => e.timestamp >= cutoff);
    }
  }

  private payload(events: AnalyticsEvent[]): AnalyticsPayload {
    return {
      tourId: events[0]?.tourId ?? '',
      sessionId: this.sessionId,
      timestamp: Date.now(),
      events,
      anonymousId: this.anonymousId,
      ...(this.userId ? { userId: this.userId } : {}),
      ...(this.traits ? { traits: this.traits } : {}),
      metadata: this.config.metadata,
    };
  }

  private async deliver(payload: AnalyticsPayload): Promise<void> {
    const jobs: Array<Promise<unknown>> = this.exporters.map(async (exporter) => exporter(payload));
    if (this.config.endpoint) {
      jobs.push(
        fetch(this.config.endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...this.config.headers },
          body: JSON.stringify(payload),
          credentials: this.config.credentials ?? 'same-origin',
          keepalive: true,
        }).then((res) => {
          if (!res.ok) throw new Error(`Analytics endpoint responded ${res.status}`);
        }),
      );
    }
    const results = await Promise.allSettled(jobs);
    if (results.some((r) => r.status === 'rejected')) throw new Error('delivery failed');
  }

  private enqueue(events: AnalyticsEvent[]): void {
    this.buffer.push(...events);
    this.trim();
  }

  private trim(): void {
    const overflow = this.buffer.length - this.config.maxQueueSize;
    if (overflow > 0) this.buffer.splice(0, overflow);
  }

  /** Best-effort delivery while the page is going away (no retries possible). */
  private flushOnUnload = (): void => {
    this.dropStale();
    if (this.buffer.length === 0 || !this.canTrack()) return;
    const payload = this.payload(this.buffer.splice(0));
    for (const exporter of this.exporters) {
      // Page is unloading: swallow sync throws and async rejections alike.
      Promise.resolve()
        .then(() => exporter(payload))
        .catch(() => {});
    }
    if (!this.config.endpoint) return;
    const body = JSON.stringify(payload);
    if (this.config.headers && Object.keys(this.config.headers).length > 0) {
      // Beacons cannot carry headers (e.g. auth); a keepalive fetch survives unload and can.
      if (typeof fetch === 'function') {
        void fetch(this.config.endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...this.config.headers },
          body,
          credentials: this.config.credentials ?? 'same-origin',
          keepalive: true,
        }).catch(() => {});
      }
    } else if (typeof navigator !== 'undefined' && navigator.sendBeacon) {
      // A plain-text body keeps the beacon a "simple" request (no CORS preflight).
      navigator.sendBeacon(this.config.endpoint, body);
    }
  };
}
