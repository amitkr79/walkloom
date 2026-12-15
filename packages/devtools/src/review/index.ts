import { sha256 } from './sha256';

/**
 * Team review for tour configs: versions, roles, comment threads and an approval workflow
 * (`draft → in-review → approved → published`). Everything lives in a plain JSON record that is
 * meant to be committed next to the tour (`tour.review.json`), so git keeps the full history and
 * pull-request review provides the real enforcement; `toCodeowners()` wires the two together.
 *
 * Every function is pure: it returns a new record and never mutates its input.
 */

export type ReviewStatus = 'draft' | 'in-review' | 'changes-requested' | 'approved' | 'published';
export type ReviewAction =
  'record' | 'submit' | 'approve' | 'request-changes' | 'publish' | 'comment' | 'resolve';
export type ReviewRole = 'editor' | 'reviewer' | 'publisher';

/** A tour config as stored on disk; only `id` and `steps` are read. */
export interface ReviewableTour {
  id?: string;
  steps: readonly unknown[];
  [key: string]: unknown;
}

export interface TourVersion {
  version: number;
  /** Hash of the whole tour config. */
  hash: string;
  /** `[stepKey, stepHash]` in order: enough for step-level diffs without copying the tour. */
  steps: [string, string][];
  author: string;
  at: string;
  message?: string;
}

export interface ReviewComment {
  id: string;
  author: string;
  at: string;
  body: string;
  /** The step the thread is about; omitted for comments on the whole tour. */
  stepId?: string;
  /** The thread's first comment; replies are kept one level deep. */
  parent?: string;
  /** Set on a thread's first comment once it is resolved. */
  resolved?: { by: string; at: string };
}

export interface Approval {
  reviewer: string;
  version: number;
  at: string;
  note?: string;
}

export interface ReviewEvent {
  at: string;
  actor: string;
  action: ReviewAction;
  version: number;
  note?: string;
  /** For `record`: the content hash of the version it created. */
  ref?: string;
  /**
   * SHA-256 of the previous event's link and this event: a hash chain, so editing or deleting an
   * earlier event breaks every later link. Absent on events written before chaining existed.
   */
  hash?: string;
}

export interface ReviewRecord {
  /** Format version of this record. */
  schema: 1;
  tourId: string;
  status: ReviewStatus;
  versions: TourVersion[];
  /** Approvals of the latest version; cleared whenever a new version is recorded. */
  approvals: Approval[];
  /** The version users see. Stays put while a newer draft is in review. */
  published?: { version: number; hash: string; by: string; at: string };
  comments: ReviewComment[];
  /** Append-only log of every action. Its length is the record's revision. */
  history: ReviewEvent[];
}

export interface ReviewRule {
  /** Tour id pattern; `*` matches any run of characters. */
  tours: string;
  editors?: string[];
  reviewers?: string[];
  /** Who may publish; defaults to the reviewers. */
  publishers?: string[];
}

export interface ReviewPolicy {
  /**
   * Who may do what, per tour. The last rule that matches a tour applies, as in CODEOWNERS.
   * Identities compare case-insensitively; `*` means anyone. With no rules everyone may do
   * everything; with rules, a tour no rule matches can't be changed by anyone.
   */
  rules?: ReviewRule[];
  /** Approvals a version needs before it can be published (default 1). */
  requiredApprovals?: number;
  /** May the author of a version approve it? Default: only when there are no rules. */
  allowSelfApproval?: boolean;
}

export type ReviewErrorCode =
  'forbidden' | 'invalid-transition' | 'self-approval' | 'not-found' | 'invalid-input' | 'conflict';

export class ReviewError extends Error {
  constructor(
    readonly code: ReviewErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ReviewError';
  }
}

// ─── Hashing ──────────────────────────────────────────────

/** JSON with object keys sorted, so equal configs hash equally whatever their key order. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((v) => canonical(v ?? null)).join(',')}]`;
  if (value && typeof value === 'object') {
    const keys = Object.keys(value)
      .filter((k) => {
        const v = (value as Record<string, unknown>)[k];
        return v !== undefined && typeof v !== 'function';
      })
      .sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/** cyrb53: a fast 53-bit string hash, ample for detecting edits (not for security). */
function cyrb53(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0');
}

/** Hash of a tour config, independent of key order. */
export function hashTour(tour: ReviewableTour): string {
  return cyrb53(canonical(tour));
}

/** Step keys are the step's `id`, or `#<index>` for steps without one; duplicates get `~n`. */
function fingerprint(tour: ReviewableTour): [string, string][] {
  const seen = new Map<string, number>();
  return tour.steps.map((step, i) => {
    const id = (step as { id?: unknown } | null)?.id;
    let key = typeof id === 'string' && id ? id : `#${i}`;
    const n = seen.get(key) ?? 0;
    seen.set(key, n + 1);
    if (n) key = `${key}~${n}`;
    return [key, cyrb53(canonical(step))];
  });
}

// ─── Diffs ────────────────────────────────────────────────

export interface VersionDiff {
  added: string[];
  removed: string[];
  changed: string[];
  /** The fewest steps whose move explains the new order. */
  moved: string[];
}

/** Indices (into `seq`) of one longest strictly increasing subsequence; O(n log n). */
function longestIncreasing(seq: number[]): Set<number> {
  const tails: number[] = []; // tails[k] = index of the smallest tail of an LIS of length k+1
  const prev = new Array<number>(seq.length).fill(-1);
  for (let i = 0; i < seq.length; i++) {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (seq[tails[mid]!]! < seq[i]!) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) prev[i] = tails[lo - 1]!;
    tails[lo] = i;
  }
  const keep = new Set<number>();
  for (let i = tails.length ? tails[tails.length - 1]! : -1; i >= 0; i = prev[i]!) keep.add(i);
  return keep;
}

/** Step-level difference between two versions. */
export function diffVersions(from: TourVersion, to: TourVersion): VersionDiff {
  const before = new Map(from.steps.map(([key, hash], i) => [key, { hash, i }]));
  const after = new Set(to.steps.map(([key]) => key));
  const added: string[] = [];
  const changed: string[] = [];
  const common: string[] = [];
  const positions: number[] = [];
  for (const [key, hash] of to.steps) {
    const old = before.get(key);
    if (!old) {
      added.push(key);
      continue;
    }
    if (old.hash !== hash) changed.push(key);
    common.push(key);
    positions.push(old.i);
  }
  const inOrder = longestIncreasing(positions);
  return {
    added,
    removed: from.steps.map(([key]) => key).filter((key) => !after.has(key)),
    changed,
    moved: common.filter((_, i) => !inOrder.has(i)),
  };
}

// ─── Policy ───────────────────────────────────────────────

function globToRegExp(pattern: string): RegExp {
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp(`^${escaped}$`);
}

/** The rule that governs `tourId` (last match wins), or null. */
export function ruleFor(policy: ReviewPolicy, tourId: string): ReviewRule | null {
  const rules = policy.rules ?? [];
  for (let i = rules.length - 1; i >= 0; i--) {
    if (globToRegExp(rules[i]!.tours).test(tourId)) return rules[i]!;
  }
  return null;
}

const listed = (list: string[] | undefined, actor: string) =>
  !!list?.some((who) => who === '*' || who.toLowerCase() === actor.toLowerCase());

/** Does `actor` hold `role` for `tourId`? */
export function hasRole(
  policy: ReviewPolicy,
  actor: string,
  role: ReviewRole,
  tourId: string,
): boolean {
  if (!policy.rules?.length) return true;
  const rule = ruleFor(policy, tourId);
  if (!rule) return false;
  if (role === 'editor') return listed(rule.editors, actor);
  if (role === 'reviewer') return listed(rule.reviewers, actor);
  return listed(rule.publishers ?? rule.reviewers, actor);
}

const ACTION_ROLES: Record<ReviewAction, ReviewRole[]> = {
  record: ['editor'],
  submit: ['editor'],
  approve: ['reviewer'],
  'request-changes': ['reviewer'],
  publish: ['publisher'],
  comment: ['editor', 'reviewer', 'publisher'],
  resolve: ['editor', 'reviewer', 'publisher'],
};

/** May `actor` take `action` on `tourId`? (Workflow state is checked separately.) */
export function can(
  policy: ReviewPolicy,
  actor: string,
  action: ReviewAction,
  tourId: string,
): boolean {
  return ACTION_ROLES[action].some((role) => hasRole(policy, actor, role, tourId));
}

// ─── Workflow ─────────────────────────────────────────────

export interface ActionContext {
  actor: string;
  policy?: ReviewPolicy;
  /** Note, reason or commit-style message attached to the action. */
  note?: string;
  /** Clock override, for tests and replays. */
  now?: Date;
}

export function createReviewRecord(tourId: string): ReviewRecord {
  return {
    schema: 1,
    tourId,
    status: 'draft',
    versions: [],
    approvals: [],
    comments: [],
    history: [],
  };
}

/** The record's revision, for optimistic concurrency in a `ReviewStore`. */
export const revisionOf = (record: ReviewRecord): number => record.history.length;

export const latestVersion = (record: ReviewRecord): TourVersion | undefined =>
  record.versions[record.versions.length - 1];

function guard(record: ReviewRecord, ctx: ActionContext, action: ReviewAction): string {
  const actor = ctx.actor.trim();
  if (!actor) throw new ReviewError('invalid-input', 'An actor is required.');
  if (!can(ctx.policy ?? {}, actor, action, record.tourId)) {
    throw new ReviewError('forbidden', `${actor} may not ${action} tour "${record.tourId}".`);
  }
  return actor;
}

function expectStatus(record: ReviewRecord, action: ReviewAction, allowed: ReviewStatus[]): void {
  if (!allowed.includes(record.status)) {
    throw new ReviewError(
      'invalid-transition',
      `Cannot ${action} tour "${record.tourId}" while it is ${record.status}.`,
    );
  }
}

function withEvent(
  record: ReviewRecord,
  ctx: ActionContext,
  actor: string,
  action: ReviewAction,
  changes: Partial<ReviewRecord>,
): ReviewRecord {
  const next = { ...record, ...changes };
  const event: ReviewEvent = {
    at: (ctx.now ?? new Date()).toISOString(),
    actor,
    action,
    version: latestVersion(next)?.version ?? 0,
    ...(ctx.note ? { note: ctx.note } : {}),
    ...(action === 'record' ? { ref: latestVersion(next)!.hash } : {}),
  };
  event.hash = link(headOf(record.history), event);
  return { ...next, history: [...record.history, event] };
}

// ─── Audit chain ──────────────────────────────────────────

const GENESIS = '0000000000000000000000000000000000000000000000000000000000000000'; // 64 zeros

/** The chain link of `event` after `prev`: SHA-256 over the previous link and the event. */
function link(prev: string, event: ReviewEvent): string {
  const { hash: _ignored, ...body } = event;
  return sha256(`${prev}\n${canonical(body)}`);
}

/** The last link of a history: O(1) when the last event is chained, O(n) for older records. */
function headOf(history: ReviewEvent[]): string {
  const last = history[history.length - 1];
  if (!last) return GENESIS;
  if (last.hash) return last.hash;
  let prev = GENESIS;
  for (const e of history) prev = e.hash ?? link(prev, e);
  return prev;
}

export interface AuditReport {
  ok: boolean;
  problems: string[];
  /** The chain's head. Record it somewhere you trust (a signed tag, CI logs) to detect truncation. */
  head: string;
  events: number;
  /** Events written before chaining existed (their links are computed, not verified). */
  unchained: number;
}

/**
 * Checks a record end to end: every stored link matches the chain recomputed from the start,
 * and replaying the log reproduces the record's versions, approvals, published version, status
 * and comments, so state edited without a matching event is caught too.
 */
export function verifyAudit(
  record: ReviewRecord,
  options: { requiredApprovals?: number } = {},
): AuditReport {
  const problems: string[] = [];
  let prev = GENESIS;
  let unchained = 0;
  let broken = false;
  record.history.forEach((e, i) => {
    const expected = link(prev, e);
    if (!e.hash) unchained++;
    else if (e.hash !== expected && !broken) {
      broken = true; // later links all differ once one does; report the first
      problems.push(
        `event ${i + 1} (${e.action} by ${e.actor}) was altered, or an event before it was removed`,
      );
    }
    prev = e.hash ?? expected;
  });

  // Replay: the record's state must follow from its log alone.
  const required = Math.max(1, options.requiredApprovals ?? 1);
  let status: ReviewStatus = 'draft';
  const versions: { version: number; author: string; ref?: string }[] = [];
  let approvals: string[] = [];
  let published: { version: number; by: string } | undefined;
  const commentAuthors = new Map<string, string>();
  const resolved = new Set<string>();
  for (const e of record.history) {
    switch (e.action) {
      case 'record':
        versions.push({ version: e.version, author: e.actor, ...(e.ref ? { ref: e.ref } : {}) });
        status = 'draft';
        approvals = [];
        break;
      case 'submit':
        status = 'in-review';
        break;
      case 'approve':
        approvals.push(e.actor.toLowerCase());
        status = approvals.length >= required ? 'approved' : 'in-review';
        break;
      case 'request-changes':
        status = 'changes-requested';
        approvals = [];
        break;
      case 'publish':
        status = 'published';
        published = { version: e.version, by: e.actor };
        break;
      case 'comment':
        if (e.note) commentAuthors.set(e.note, e.actor);
        break;
      case 'resolve':
        if (e.note) resolved.add(e.note);
        break;
    }
  }
  if (versions.length !== record.versions.length) {
    problems.push(
      `${record.versions.length} versions stored, ${versions.length} recorded in the log`,
    );
  } else {
    record.versions.forEach((v, i) => {
      const r = versions[i]!;
      if (v.version !== r.version || v.author !== r.author || (r.ref && r.ref !== v.hash)) {
        problems.push(`version ${v.version} does not match the event that recorded it`);
      }
    });
  }
  const stored = record.approvals.map((a) => a.reviewer.toLowerCase()).sort();
  if (stored.join('\n') !== [...approvals].sort().join('\n')) {
    problems.push('approvals do not match the approve events in the log');
  }
  if (
    (record.published?.version ?? null) !== (published?.version ?? null) ||
    (record.published && record.published.by !== published?.by)
  ) {
    problems.push('the published version does not match the last publish event');
  }
  if (record.status !== status)
    problems.push(`status is ${record.status}, but the log leads to ${status}`);
  for (const c of record.comments) {
    if (commentAuthors.get(c.id) !== c.author)
      problems.push(`comment ${c.id} has no matching comment event`);
    if (!!c.resolved !== resolved.has(c.id))
      problems.push(`comment ${c.id}'s resolved state does not match the log`);
  }
  if (commentAuthors.size !== record.comments.length)
    problems.push('comments were removed from the record');
  return {
    ok: problems.length === 0,
    problems,
    head: prev,
    events: record.history.length,
    unchained,
  };
}

/**
 * Records `tour` as a new version. Returns the record unchanged when the content matches the
 * latest version. A new version goes back to `draft` and drops earlier approvals.
 */
export function recordVersion(
  record: ReviewRecord,
  tour: ReviewableTour,
  ctx: ActionContext,
): ReviewRecord {
  const actor = guard(record, ctx, 'record');
  const hash = hashTour(tour);
  const latest = latestVersion(record);
  if (latest?.hash === hash) return record;
  const version: TourVersion = {
    version: (latest?.version ?? 0) + 1,
    hash,
    steps: fingerprint(tour),
    author: actor,
    at: (ctx.now ?? new Date()).toISOString(),
    ...(ctx.note ? { message: ctx.note } : {}),
  };
  return withEvent(record, ctx, actor, 'record', {
    versions: [...record.versions, version],
    status: 'draft',
    approvals: [],
  });
}

export function submitForReview(record: ReviewRecord, ctx: ActionContext): ReviewRecord {
  const actor = guard(record, ctx, 'submit');
  expectStatus(record, 'submit', ['draft', 'changes-requested']);
  if (!latestVersion(record)) {
    throw new ReviewError('invalid-transition', 'Record a version before submitting it.');
  }
  return withEvent(record, ctx, actor, 'submit', { status: 'in-review' });
}

export function approve(record: ReviewRecord, ctx: ActionContext): ReviewRecord {
  const actor = guard(record, ctx, 'approve');
  expectStatus(record, 'approve', ['in-review']);
  const policy = ctx.policy ?? {};
  const latest = latestVersion(record)!;
  const selfAllowed = policy.allowSelfApproval ?? !policy.rules?.length;
  if (!selfAllowed && latest.author.toLowerCase() === actor.toLowerCase()) {
    throw new ReviewError(
      'self-approval',
      `${actor} wrote version ${latest.version} and cannot approve it.`,
    );
  }
  if (record.approvals.some((a) => a.reviewer.toLowerCase() === actor.toLowerCase())) {
    throw new ReviewError(
      'invalid-transition',
      `${actor} has already approved version ${latest.version}.`,
    );
  }
  const approvals = [
    ...record.approvals,
    {
      reviewer: actor,
      version: latest.version,
      at: (ctx.now ?? new Date()).toISOString(),
      ...(ctx.note ? { note: ctx.note } : {}),
    },
  ];
  const required = Math.max(1, policy.requiredApprovals ?? 1);
  return withEvent(record, ctx, actor, 'approve', {
    approvals,
    status: approvals.length >= required ? 'approved' : 'in-review',
  });
}

export function requestChanges(record: ReviewRecord, ctx: ActionContext): ReviewRecord {
  const actor = guard(record, ctx, 'request-changes');
  expectStatus(record, 'request-changes', ['in-review', 'approved']);
  if (!ctx.note?.trim()) throw new ReviewError('invalid-input', 'Say what needs to change.');
  return withEvent(record, ctx, actor, 'request-changes', {
    status: 'changes-requested',
    approvals: [],
  });
}

export function publish(record: ReviewRecord, ctx: ActionContext): ReviewRecord {
  const actor = guard(record, ctx, 'publish');
  expectStatus(record, 'publish', ['approved']);
  const latest = latestVersion(record)!;
  return withEvent(record, ctx, actor, 'publish', {
    status: 'published',
    published: {
      version: latest.version,
      hash: latest.hash,
      by: actor,
      at: (ctx.now ?? new Date()).toISOString(),
    },
  });
}

/** Starts a thread, or replies to one when `parent` is given. */
export function addComment(
  record: ReviewRecord,
  ctx: ActionContext & { body: string; stepId?: string; parent?: string },
): ReviewRecord {
  const actor = guard(record, ctx, 'comment');
  const body = ctx.body.trim();
  if (!body) throw new ReviewError('invalid-input', 'A comment needs some text.');
  let root: ReviewComment | undefined;
  if (ctx.parent) {
    const parent = record.comments.find((c) => c.id === ctx.parent);
    if (!parent) throw new ReviewError('not-found', `No comment "${ctx.parent}".`);
    root = parent.parent ? record.comments.find((c) => c.id === parent.parent) : parent;
  }
  const at = (ctx.now ?? new Date()).toISOString();
  // Content-derived ids don't collide when two branches add comments independently.
  let id = `c${cyrb53(`${actor}\n${at}\n${body}\n${root?.id ?? ''}`).slice(-8)}`;
  while (record.comments.some((c) => c.id === id)) id = `c${cyrb53(id).slice(-8)}`;
  const stepId = root ? root.stepId : ctx.stepId;
  const comment: ReviewComment = {
    id,
    author: actor,
    at,
    body,
    ...(stepId ? { stepId } : {}),
    ...(root ? { parent: root.id } : {}),
  };
  return withEvent(record, { ...ctx, note: id }, actor, 'comment', {
    comments: [...record.comments, comment],
  });
}

export function resolveThread(
  record: ReviewRecord,
  ctx: ActionContext & { id: string },
): ReviewRecord {
  const actor = guard(record, ctx, 'resolve');
  const index = record.comments.findIndex((c) => c.id === ctx.id);
  const thread = record.comments[index];
  if (!thread) throw new ReviewError('not-found', `No comment "${ctx.id}".`);
  if (thread.parent)
    throw new ReviewError('invalid-input', `Resolve the thread "${thread.parent}", not a reply.`);
  if (thread.resolved) return record;
  const comments = record.comments.slice();
  comments[index] = {
    ...thread,
    resolved: { by: actor, at: (ctx.now ?? new Date()).toISOString() },
  };
  return withEvent(record, { ...ctx, note: ctx.id }, actor, 'resolve', { comments });
}

/** Threads in order, each with its replies. */
export function threads(record: ReviewRecord): { root: ReviewComment; replies: ReviewComment[] }[] {
  const byRoot = new Map<string, { root: ReviewComment; replies: ReviewComment[] }>();
  for (const c of record.comments) {
    if (!c.parent) byRoot.set(c.id, { root: c, replies: [] });
    else byRoot.get(c.parent)?.replies.push(c);
  }
  return [...byRoot.values()];
}

// ─── Release gate ─────────────────────────────────────────

export interface ReleaseCheck {
  ok: boolean;
  problems: string[];
}

/**
 * Is this exact tour content cleared to ship? By default it must be the published version;
 * with `acceptApproved`, an approved (not yet published) latest version also passes.
 */
export function checkRelease(
  record: ReviewRecord | null,
  tour: ReviewableTour,
  options: { acceptApproved?: boolean; policy?: ReviewPolicy } = {},
): ReleaseCheck {
  const problems: string[] = [];
  if (!record) return { ok: false, problems: ['has never been reviewed'] };
  const hash = hashTour(tour);
  const latest = latestVersion(record);
  const approvedNow =
    options.acceptApproved &&
    latest?.hash === hash &&
    (record.status === 'approved' || record.status === 'published');
  if (record.published?.hash === hash || approvedNow) {
    const required = Math.max(1, options.policy?.requiredApprovals ?? 1);
    if (approvedNow && record.status === 'approved' && record.approvals.length < required) {
      problems.push(`has ${record.approvals.length} of ${required} required approvals`);
    }
  } else if (latest?.hash !== hash) {
    problems.push(
      latest ? `changed since version ${latest.version} was recorded` : 'has no recorded version',
    );
  } else if (record.published) {
    problems.push(
      `version ${latest.version} is ${record.status}; version ${record.published.version} is published`,
    );
  } else {
    problems.push(`version ${latest.version} is ${record.status} and has never been published`);
  }
  return { ok: problems.length === 0, problems };
}

// ─── Storage ──────────────────────────────────────────────

/** Where review records live: files in git (CLI), a database behind your API, or memory. */
export interface ReviewStore {
  load(tourId: string): Promise<ReviewRecord | null>;
  /**
   * Saves `record` only if the stored record is still at `baseRevision` (0 when new);
   * otherwise rejects with `ReviewError('conflict')`.
   */
  save(record: ReviewRecord, baseRevision: number): Promise<void>;
}

export function memoryReviewStore(): ReviewStore {
  const records = new Map<string, string>();
  return {
    load: async (tourId) => {
      const raw = records.get(tourId);
      return raw ? parseReviewRecord(raw) : null;
    },
    save: async (record, baseRevision) => {
      const raw = records.get(record.tourId);
      const current = raw ? revisionOf(parseReviewRecord(raw)) : 0;
      if (current !== baseRevision) throw conflict(record.tourId, current, baseRevision);
      records.set(record.tourId, JSON.stringify(record));
    },
  };
}

export function conflict(tourId: string, current: number, base: number): ReviewError {
  return new ReviewError(
    'conflict',
    `The review record for "${tourId}" changed (revision ${current}, expected ${base}); reload and retry.`,
  );
}

/** Loads (or creates) a record, applies `change` and saves it with a concurrency check. */
export async function updateReview(
  store: ReviewStore,
  tourId: string,
  change: (record: ReviewRecord) => ReviewRecord,
): Promise<ReviewRecord> {
  const record = (await store.load(tourId)) ?? createReviewRecord(tourId);
  const next = change(record);
  if (next !== record) await store.save(next, revisionOf(record));
  return next;
}

const STATUSES: ReviewStatus[] = [
  'draft',
  'in-review',
  'changes-requested',
  'approved',
  'published',
];

/** Parses and sanity-checks a stored record (JSON text or an already-parsed value). */
export function parseReviewRecord(input: string | unknown): ReviewRecord {
  const value = typeof input === 'string' ? (JSON.parse(input) as unknown) : input;
  const r = value as Partial<ReviewRecord> | null;
  const ok =
    !!r &&
    typeof r === 'object' &&
    r.schema === 1 &&
    typeof r.tourId === 'string' &&
    STATUSES.includes(r.status as ReviewStatus) &&
    Array.isArray(r.versions) &&
    Array.isArray(r.approvals) &&
    Array.isArray(r.comments) &&
    Array.isArray(r.history);
  if (!ok) throw new ReviewError('invalid-input', 'Not a WalkLoom review record (schema 1).');
  return r as ReviewRecord;
}

// ─── CODEOWNERS ───────────────────────────────────────────

const owner = (who: string) => (who.includes('@') ? who : `@${who}`);

/**
 * CODEOWNERS lines that make each tour's reviewers (and publishers) required reviewers of any
 * pull request touching the tour or its review record: git hosting then enforces the policy.
 * `files` paths are repository-relative with forward slashes.
 */
export function toCodeowners(
  policy: ReviewPolicy,
  files: { tourId: string; path: string; reviewPath?: string }[],
): string {
  const lines = [
    '# Generated by `walkloom review codeowners`. Edit the review rules, not this block.',
  ];
  for (const file of files) {
    const rule = ruleFor(policy, file.tourId);
    const owners = [...new Set([...(rule?.reviewers ?? []), ...(rule?.publishers ?? [])])]
      .filter((who) => who !== '*')
      .map(owner);
    if (!owners.length) continue;
    for (const path of [file.path, file.reviewPath]) {
      if (path) lines.push(`/${path.replace(/^\/+/, '').replace(/ /g, '\\ ')} ${owners.join(' ')}`);
    }
  }
  return `${lines.join('\n')}\n`;
}
