import { readFile, rename, writeFile, rm } from 'node:fs/promises';
import { basename, extname, relative, sep } from 'node:path';
import {
  addComment,
  approve,
  checkRelease,
  conflict,
  createReviewRecord,
  diffVersions,
  hashTour,
  latestVersion,
  parseReviewRecord,
  publish,
  recordVersion,
  requestChanges,
  resolveThread,
  revisionOf,
  submitForReview,
  threads,
  toCodeowners,
  verifyAudit,
  type ReviewPolicy,
  type ReviewRecord,
  type ReviewableTour,
} from '@walkloom/devtools/review';

export const REVIEW_ACTIONS = [
  'status',
  'log',
  'record',
  'submit',
  'approve',
  'request-changes',
  'publish',
  'comment',
  'resolve',
  'check',
  'codeowners',
  'audit',
] as const;
export type ReviewCommand = (typeof REVIEW_ACTIONS)[number];

/** `tours/onboarding.json` → `tours/onboarding.review.json`. */
export function reviewPathFor(tourFile: string): string {
  const ext = extname(tourFile);
  return `${ext ? tourFile.slice(0, -ext.length) : tourFile}.review.json`;
}

export async function readReviewFile(path: string): Promise<ReviewRecord | null> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
  try {
    return parseReviewRecord(text);
  } catch (e) {
    throw new Error(`${path}: ${(e as Error).message}`);
  }
}

/**
 * Writes a review record if the file is still at `baseRevision`. The write goes to a temp file
 * that is then renamed over the target, so a crash never leaves half a record behind.
 */
export async function writeReviewFile(
  path: string,
  record: ReviewRecord,
  baseRevision: number,
): Promise<void> {
  const current = await readReviewFile(path);
  const revision = current ? revisionOf(current) : 0;
  if (revision !== baseRevision) throw conflict(record.tourId, revision, baseRevision);
  const temp = `${path}.${process.pid}.tmp`;
  try {
    await writeFile(temp, `${JSON.stringify(record, null, 2)}\n`);
    await rename(temp, path);
  } catch (e) {
    await rm(temp, { force: true });
    throw e;
  }
}

/** Who is acting: `--as`, then `WALKLOOM_ACTOR`, then `git config user.email`. */
export async function resolveActor(flag: string | undefined): Promise<string | null> {
  const explicit = flag?.trim() || process.env.WALKLOOM_ACTOR?.trim();
  if (explicit) return explicit;
  const { execFile } = await import('node:child_process');
  return new Promise((resolve) => {
    execFile('git', ['config', 'user.email'], { timeout: 5000 }, (error, stdout) =>
      resolve(error ? null : stdout.trim() || null),
    );
  });
}

export interface ReviewRunOptions {
  action: ReviewCommand;
  files: string[];
  tours: ReviewableTour[];
  policy: ReviewPolicy;
  actor: () => Promise<string | null>;
  message?: string;
  step?: string;
  reply?: string;
  commentId?: string;
  acceptApproved?: boolean;
  json?: boolean;
  csv?: boolean;
  /** Repository root, for CODEOWNERS paths. */
  root: string;
  log: (line: string) => void;
}

export const tourIdOf = (tour: ReviewableTour, file: string): string =>
  typeof tour.id === 'string' && tour.id ? tour.id : basename(file, extname(file));

function formatStatus(record: ReviewRecord | null, tourId: string): string {
  if (!record) return `${tourId}: not reviewed yet (run \`walkloom review record\`)`;
  const latest = latestVersion(record);
  const lines = [
    `${tourId}: ${record.status}${latest ? ` · v${latest.version} by ${latest.author}` : ''}` +
      (record.published ? ` · v${record.published.version} published` : ''),
  ];
  if (record.approvals.length) {
    lines.push(`  approved by ${record.approvals.map((a) => a.reviewer).join(', ')}`);
  }
  for (const { root, replies } of threads(record)) {
    if (root.resolved) continue;
    lines.push(
      `  [${root.id}] ${root.stepId ? `step ${root.stepId} · ` : ''}${root.author}: ${root.body}`,
    );
    for (const reply of replies) lines.push(`      ${reply.author}: ${reply.body}`);
  }
  return lines.join('\n');
}

function formatLog(record: ReviewRecord | null, tourId: string): string {
  if (!record?.versions.length) return `${tourId}: no versions`;
  const lines = [`${tourId}`];
  record.versions.forEach((v, i) => {
    lines.push(`  v${v.version} ${v.at} ${v.author}${v.message ? ` — ${v.message}` : ''}`);
    const prev = record.versions[i - 1];
    if (!prev) return lines.push(`      ${v.steps.length} steps`);
    const d = diffVersions(prev, v);
    const parts = [
      d.added.length && `+${d.added.join(', +')}`,
      d.removed.length && `-${d.removed.join(', -')}`,
      d.changed.length && `~${d.changed.join(', ~')}`,
      d.moved.length && `moved ${d.moved.join(', ')}`,
    ].filter(Boolean);
    lines.push(`      ${parts.join('  ') || 'tour settings changed'}`);
  });
  return lines.join('\n');
}

/** RFC 4180 cell, defused against spreadsheet formula injection (`=`, `+`, `-`, `@`, tab, CR). */
function csvCell(value: unknown): string {
  let text = value === undefined || value === null ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) || text !== text.trim() ? `"${text.replace(/"/g, '""')}"` : text;
}

export function auditCsv(record: ReviewRecord, header = true): string {
  const rows = record.history.map((e) =>
    [record.tourId, e.at, e.actor, e.action, e.version, e.note, e.hash ?? '']
      .map(csvCell)
      .join(','),
  );
  return [...(header ? ['tour,at,actor,action,version,note,hash'] : []), ...rows].join('\n');
}

/** Runs one `walkloom review` action over the given tours. Returns the exit code. */
export async function runReview(o: ReviewRunOptions): Promise<number> {
  if (o.action === 'codeowners') {
    const files = o.files.map((file, i) => ({
      tourId: tourIdOf(o.tours[i]!, file),
      path: relative(o.root, file).split(sep).join('/'),
      reviewPath: relative(o.root, reviewPathFor(file)).split(sep).join('/'),
    }));
    o.log(toCodeowners(o.policy, files).trimEnd());
    return 0;
  }

  let failed = false;
  const report: unknown[] = [];
  let actor: string | null = null;
  const needsActor = !['status', 'log', 'check', 'audit'].includes(o.action);
  if (needsActor) {
    actor = await o.actor();
    if (!actor) {
      throw new Error('Who is acting? Pass --as <you>, set WALKLOOM_ACTOR, or set git user.email.');
    }
  }

  for (const [i, file] of o.files.entries()) {
    const tour = o.tours[i]!;
    const tourId = tourIdOf(tour, file);
    const path = reviewPathFor(file);
    const record = await readReviewFile(path);

    if (o.action === 'status' || o.action === 'log') {
      if (o.json) report.push({ file, review: record });
      else o.log(o.action === 'status' ? formatStatus(record, tourId) : formatLog(record, tourId));
      continue;
    }
    if (o.action === 'check') {
      const result = checkRelease(record, tour, {
        acceptApproved: o.acceptApproved,
        policy: o.policy,
      });
      // A record whose log doesn't hold up can't vouch for anything.
      if (record) {
        const audit = verifyAudit(record, { requiredApprovals: o.policy.requiredApprovals });
        if (!audit.ok) {
          result.problems.push(...audit.problems.map((p) => `review record: ${p}`));
          result.ok = false;
        }
      }
      failed ||= !result.ok;
      if (o.json) report.push({ file, tourId, ...result });
      else o.log(result.ok ? `✓ ${file}` : `✗ ${file}: ${result.problems.join('; ')}`);
      continue;
    }

    if (o.action === 'audit') {
      if (!record) {
        o.log(`${tourId}: no review record`);
        continue;
      }
      const audit = verifyAudit(record, { requiredApprovals: o.policy.requiredApprovals });
      failed ||= !audit.ok;
      if (o.json) report.push({ file, tourId, ...audit, events: record.history });
      else if (o.csv) o.log(auditCsv(record, i === 0));
      else {
        o.log(
          `${tourId}: ${audit.ok ? 'verified' : 'FAILED'} · ${audit.events} events · head ${audit.head.slice(0, 16)}`,
        );
        if (audit.unchained) o.log(`  ${audit.unchained} early events predate the hash chain`);
        for (const p of audit.problems) o.log(`  ✗ ${p}`);
        for (const e of record.history) {
          o.log(`  ${e.at}  ${e.actor}  ${e.action} v${e.version}${e.note ? `  ${e.note}` : ''}`);
        }
      }
      continue;
    }

    const ctx = { actor: actor!, policy: o.policy, ...(o.message ? { note: o.message } : {}) };
    const before = record ?? createReviewRecord(tourId);
    if (before.tourId !== tourId) {
      throw new Error(`${path} belongs to tour "${before.tourId}", but ${file} is "${tourId}".`);
    }
    let next = before;
    if (o.action === 'record' || o.action === 'submit') {
      next = recordVersion(before, tour, ctx);
    } else if (o.action !== 'comment' && o.action !== 'resolve') {
      // Reviewers act only on the content that was recorded, never on unrecorded edits.
      const latest = latestVersion(before);
      if (!latest)
        throw new Error(`${file} has no recorded version; run \`walkloom review submit\` first.`);
      if (latest.hash !== hashTour(tour)) {
        throw new Error(
          `${file} changed since v${latest.version} was recorded; run \`walkloom review submit\` again.`,
        );
      }
    }
    switch (o.action) {
      case 'record':
        break;
      case 'submit':
        next = submitForReview(next, ctx);
        break;
      case 'approve':
        next = approve(next, ctx);
        break;
      case 'request-changes':
        next = requestChanges(next, ctx);
        break;
      case 'publish':
        next = publish(next, ctx);
        break;
      case 'comment':
        next = addComment(next, {
          ...ctx,
          body: o.message ?? '',
          ...(o.step ? { stepId: o.step } : {}),
          ...(o.reply ? { parent: o.reply } : {}),
        });
        break;
      case 'resolve':
        if (!o.commentId) throw new Error('resolve needs --id <comment id>');
        next = resolveThread(next, { ...ctx, id: o.commentId });
        break;
    }
    if (next !== before) await writeReviewFile(path, next, record ? revisionOf(record) : 0);
    if (o.json) report.push({ file, review: next });
    else o.log(next === before ? `${tourId}: nothing to record` : formatStatus(next, tourId));
  }
  if (o.json) o.log(JSON.stringify(report, null, 2));
  return failed ? 1 : 0;
}
