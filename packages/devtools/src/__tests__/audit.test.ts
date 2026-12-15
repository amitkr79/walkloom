import { describe, it, expect } from 'vitest';
import {
  addComment,
  approve,
  createReviewRecord,
  publish,
  recordVersion,
  resolveThread,
  submitForReview,
  verifyAudit,
  type ReviewRecord,
} from '../review';

const tour = { id: 't', steps: [{ id: 'a', target: '#a' }] };
const ctx = (actor: string) => ({ actor });

function published(): ReviewRecord {
  let r = recordVersion(createReviewRecord('t'), tour, ctx('ed'));
  r = submitForReview(r, ctx('ed'));
  r = addComment(r, { actor: 'rev', body: 'Tighten copy', stepId: 'a' });
  r = resolveThread(r, { actor: 'ed', id: r.comments[0]!.id });
  r = approve(r, ctx('rev'));
  return publish(r, ctx('rev'));
}

const clone = (r: ReviewRecord): ReviewRecord => JSON.parse(JSON.stringify(r)) as ReviewRecord;

describe('verifyAudit', () => {
  it('accepts an untouched record, with a stable head', () => {
    const r = published();
    const report = verifyAudit(r);
    expect(report).toMatchObject({ ok: true, problems: [], events: 6, unchained: 0 });
    expect(report.head).toMatch(/^[0-9a-f]{64}$/);
    expect(report.head).toBe(r.history.at(-1)!.hash);
    expect(r.history.every((e, i) => i === 0 || e.hash !== r.history[i - 1]!.hash)).toBe(true);
    expect(r.history[0]!.ref).toBe(r.versions[0]!.hash);
  });

  it('detects an edited event', () => {
    const r = clone(published());
    r.history[1]!.actor = 'mallory';
    expect(verifyAudit(r).problems[0]).toMatch(/event 2 \(submit by mallory\) was altered/);
  });

  it('detects a removed event, reporting the first broken link only', () => {
    const r = clone(published());
    r.history.splice(2, 1);
    const { problems } = verifyAudit(r);
    expect(problems.filter((p) => p.includes('was altered'))).toHaveLength(1);
  });

  it('detects state forged without a matching event', () => {
    const forgedApproval = clone(published());
    forgedApproval.approvals.push({ reviewer: 'cfo', version: 1, at: '' });
    expect(verifyAudit(forgedApproval).problems).toContain(
      'approvals do not match the approve events in the log',
    );

    let draft = recordVersion(createReviewRecord('t'), tour, ctx('ed'));
    draft = clone(draft);
    draft.status = 'published';
    draft.published = { version: 1, hash: draft.versions[0]!.hash, by: 'ed', at: '' };
    const { problems } = verifyAudit(draft);
    expect(problems).toContain('the published version does not match the last publish event');
    expect(problems).toContain('status is published, but the log leads to draft');

    const swapped = clone(published());
    swapped.versions[0]!.hash = 'different-content';
    expect(verifyAudit(swapped).problems).toContain(
      'version 1 does not match the event that recorded it',
    );

    const unresolved = clone(published());
    delete unresolved.comments[0]!.resolved;
    expect(verifyAudit(unresolved).problems[0]).toMatch(/resolved state does not match/);

    const deleted = clone(published());
    deleted.comments = [];
    expect(verifyAudit(deleted).problems).toContain('comments were removed from the record');
  });

  it('replays with the required approval count', () => {
    let r = submitForReview(recordVersion(createReviewRecord('t'), tour, ctx('ed')), ctx('ed'));
    const policy = {
      requiredApprovals: 2,
      rules: [{ tours: '*', editors: ['ed'], reviewers: ['a', 'b'] }],
    };
    r = approve(r, { actor: 'a', policy });
    expect(r.status).toBe('in-review');
    expect(verifyAudit(r, { requiredApprovals: 2 }).ok).toBe(true);
    expect(verifyAudit(r).ok).toBe(false); // with 1 required, one approval would mean "approved"
  });

  it('verifies records written before chaining and chains new events onto them', () => {
    const legacy = clone(published());
    for (const e of legacy.history) {
      delete e.hash;
      delete e.ref;
    }
    expect(verifyAudit(legacy)).toMatchObject({ ok: true, unchained: 6 });
    const next = addComment(legacy, { actor: 'rev', body: 'Ship it' });
    const report = verifyAudit(next);
    expect(report).toMatchObject({ ok: true, unchained: 6, events: 7 });
    // Rewriting a legacy event still breaks the chained event after it.
    const tampered = clone(next);
    tampered.history[0]!.actor = 'mallory';
    expect(verifyAudit(tampered).problems[0]).toMatch(/event 7 .* was altered/);
  });
});
