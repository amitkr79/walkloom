import { describe, it, expect } from 'vitest';
import {
  addComment,
  approve,
  can,
  checkRelease,
  createReviewRecord,
  diffVersions,
  hashTour,
  memoryReviewStore,
  parseReviewRecord,
  publish,
  recordVersion,
  requestChanges,
  resolveThread,
  revisionOf,
  submitForReview,
  threads,
  toCodeowners,
  updateReview,
  ReviewError,
  type ReviewPolicy,
  type ReviewRecord,
  type ReviewableTour,
  type TourVersion,
} from '../review';

const tour = (steps: ReviewableTour['steps']): ReviewableTour => ({ id: 'onboarding', steps });
const base = tour([
  { id: 'a', target: 'x', title: 'A' },
  { id: 'b', target: 'y', title: 'B' },
]);
const policy: ReviewPolicy = {
  rules: [
    { tours: '*', editors: ['ed@x.io'], reviewers: ['rev@x.io', 'rev2@x.io'] },
    {
      tours: 'billing-*',
      editors: ['ed@x.io'],
      reviewers: ['@acme/billing'],
      publishers: ['lead'],
    },
  ],
};
const as = <T extends object = object>(actor: string, extra?: T) => ({
  actor,
  policy,
  ...(extra as T),
});

function code(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (e) {
    if (e instanceof ReviewError) return e.code;
    throw e;
  }
  return undefined;
}

describe('hashing and diffs', () => {
  it('hashes independently of key order and ignores undefined', () => {
    expect(hashTour({ steps: [{ a: 1, b: 2 }], id: 't' })).toBe(
      hashTour({ id: 't', steps: [{ b: 2, a: 1, c: undefined }] }),
    );
    expect(hashTour(base)).not.toBe(hashTour(tour([{ id: 'a', target: 'x', title: 'A!' }])));
  });

  it('reports added, removed, changed and the minimal set of moved steps', () => {
    const v = (steps: [string, string][]): TourVersion => ({
      version: 1,
      hash: '',
      steps,
      author: '',
      at: '',
    });
    const diff = diffVersions(
      v([
        ['a', '1'],
        ['b', '2'],
        ['c', '3'],
        ['d', '4'],
        ['e', '5'],
      ]),
      v([
        ['b', '2'],
        ['c', '3'],
        ['a', '1'],
        ['d', '9'],
        ['f', '6'],
      ]),
    );
    expect(diff).toEqual({ added: ['f'], removed: ['e'], changed: ['d'], moved: ['a'] });
  });

  it('keys steps without ids by index and disambiguates duplicate ids', () => {
    const r = recordVersion(
      createReviewRecord('t'),
      tour([{ title: 'x' }, { id: 'a' }, { id: 'a' }]),
      {
        actor: 'me',
      },
    );
    expect(r.versions[0]!.steps.map(([k]) => k)).toEqual(['#0', 'a', 'a~1']);
  });
});

describe('policy', () => {
  it('applies the last matching rule and denies uncovered tours', () => {
    expect(can(policy, 'REV@x.io', 'approve', 'onboarding')).toBe(true);
    expect(can(policy, 'rev@x.io', 'approve', 'billing-plans')).toBe(false);
    expect(can(policy, '@acme/billing', 'approve', 'billing-plans')).toBe(true);
    expect(can(policy, '@acme/billing', 'publish', 'billing-plans')).toBe(false);
    expect(can(policy, 'lead', 'publish', 'billing-plans')).toBe(true);
    expect(can(policy, 'ed@x.io', 'approve', 'onboarding')).toBe(false);
    expect(can({ rules: [{ tours: 'a', editors: ['*'] }] }, 'me', 'record', 'b')).toBe(false);
    expect(can({}, 'anyone', 'publish', 'anything')).toBe(true);
  });
});

describe('workflow', () => {
  const t0 = new Date('2026-12-04T10:00:00Z');

  it('runs draft → in-review → approved → published and keeps an audit trail', () => {
    let r = createReviewRecord('onboarding');
    r = recordVersion(r, base, as('ed@x.io', { note: 'first cut', now: t0 }));
    expect(recordVersion(r, { ...base }, as('ed@x.io'))).toBe(r); // unchanged content
    r = submitForReview(r, as('ed@x.io'));
    expect(code(() => approve(r, as('ed@x.io')))).toBe('forbidden');
    r = approve(r, as('rev@x.io', { note: 'lgtm' }));
    expect(r.status).toBe('approved');
    expect(code(() => publish(r, as('ed@x.io')))).toBe('forbidden');
    r = publish(r, as('rev@x.io'));
    expect(r.status).toBe('published');
    expect(r.published).toMatchObject({ version: 1, hash: hashTour(base), by: 'rev@x.io' });
    expect(r.history.map((e) => e.action)).toEqual(['record', 'submit', 'approve', 'publish']);
    expect(r.versions[0]).toMatchObject({
      author: 'ed@x.io',
      message: 'first cut',
      at: t0.toISOString(),
    });
    expect(revisionOf(r)).toBe(4);
  });

  it('a new version drops approvals but keeps the published pointer', () => {
    let r = recordVersion(createReviewRecord('onboarding'), base, as('ed@x.io'));
    r = publish(approve(submitForReview(r, as('ed@x.io')), as('rev@x.io')), as('rev@x.io'));
    const edited = tour([{ id: 'a', target: 'x', title: 'A2' }]);
    r = recordVersion(r, edited, as('ed@x.io'));
    expect(r).toMatchObject({ status: 'draft', approvals: [] });
    expect(r.published?.version).toBe(1);
    expect(diffVersions(r.versions[0]!, r.versions[1]!)).toMatchObject({
      changed: ['a'],
      removed: ['b'],
    });
  });

  it('enforces required approvals, no self-approval and no double approval', () => {
    const strict: ReviewPolicy = {
      ...policy,
      requiredApprovals: 2,
      rules: [
        { tours: '*', editors: ['ed@x.io', 'rev@x.io'], reviewers: ['rev@x.io', 'rev2@x.io'] },
      ],
    };
    let r = recordVersion(createReviewRecord('t'), base, { actor: 'rev@x.io', policy: strict });
    r = submitForReview(r, { actor: 'rev@x.io', policy: strict });
    expect(code(() => approve(r, { actor: 'rev@x.io', policy: strict }))).toBe('self-approval');
    r = approve(r, { actor: 'rev2@x.io', policy: strict });
    expect(r.status).toBe('in-review');
    expect(code(() => approve(r, { actor: 'REV2@x.io', policy: strict }))).toBe(
      'invalid-transition',
    );
    // Self-approval is allowed by default only without rules.
    const solo = submitForReview(recordVersion(createReviewRecord('t'), base, { actor: 'me' }), {
      actor: 'me',
    });
    expect(approve(solo, { actor: 'me' }).status).toBe('approved');
  });

  it('request-changes needs a reason and sends the tour back', () => {
    let r = submitForReview(
      recordVersion(createReviewRecord('t'), base, as('ed@x.io')),
      as('ed@x.io'),
    );
    expect(code(() => requestChanges(r, as('rev@x.io')))).toBe('invalid-input');
    r = requestChanges(r, as('rev@x.io', { note: 'Shorter copy' }));
    expect(r.status).toBe('changes-requested');
    expect(code(() => publish(r, as('rev@x.io')))).toBe('invalid-transition');
    expect(submitForReview(r, as('ed@x.io')).status).toBe('in-review');
  });

  it('rejects invalid transitions', () => {
    const r = createReviewRecord('t');
    expect(code(() => submitForReview(r, as('ed@x.io')))).toBe('invalid-transition');
    expect(code(() => approve(r, as('rev@x.io')))).toBe('invalid-transition');
    expect(code(() => recordVersion(r, base, { actor: '  ' }))).toBe('invalid-input');
  });

  it('does not mutate its input', () => {
    const r = recordVersion(createReviewRecord('t'), base, as('ed@x.io'));
    const snapshot = JSON.stringify(r);
    submitForReview(r, as('ed@x.io'));
    addComment(r, as('rev@x.io', { body: 'hi' }));
    expect(JSON.stringify(r)).toBe(snapshot);
  });
});

describe('comments', () => {
  it('threads replies one level deep, on a step, and resolves threads', () => {
    let r: ReviewRecord = createReviewRecord('onboarding');
    r = addComment(r, as('rev@x.io', { body: 'Too long', stepId: 'a' }));
    const root = r.comments[0]!;
    r = addComment(r, as('ed@x.io', { body: 'Trimmed', parent: root.id }));
    r = addComment(r, as('rev@x.io', { body: 'Thanks', parent: r.comments[1]!.id }));
    expect(r.comments.slice(1).every((c) => c.parent === root.id && c.stepId === 'a')).toBe(true);
    expect(code(() => resolveThread(r, as('rev@x.io', { id: r.comments[1]!.id })))).toBe(
      'invalid-input',
    );
    r = resolveThread(r, as('ed@x.io', { id: root.id }));
    expect(r.comments[0]!.resolved?.by).toBe('ed@x.io');
    expect(resolveThread(r, as('ed@x.io', { id: root.id }))).toBe(r);
    expect(threads(r)).toHaveLength(1);
    expect(threads(r)[0]!.replies).toHaveLength(2);
    expect(code(() => addComment(r, as('rev@x.io', { body: '  ' })))).toBe('invalid-input');
    expect(code(() => addComment(r, as('rev@x.io', { body: 'x', parent: 'nope' })))).toBe(
      'not-found',
    );
    expect(code(() => addComment(r, as('stranger', { body: 'x' })))).toBe('forbidden');
  });

  it('gives identical comments made at the same instant distinct ids', () => {
    const now = new Date(0);
    let r = addComment(createReviewRecord('t'), { actor: 'a', body: 'same', now });
    r = addComment(r, { actor: 'a', body: 'same', now });
    expect(new Set(r.comments.map((c) => c.id)).size).toBe(2);
  });
});

describe('release gate', () => {
  it('passes only the published content, or approved content when allowed', () => {
    expect(checkRelease(null, base)).toEqual({ ok: false, problems: ['has never been reviewed'] });
    let r = recordVersion(createReviewRecord('t'), base, { actor: 'me' });
    expect(checkRelease(r, base).problems[0]).toMatch(/draft and has never been published/);
    r = approve(submitForReview(r, { actor: 'me' }), { actor: 'me' });
    expect(checkRelease(r, base).ok).toBe(false);
    expect(checkRelease(r, base, { acceptApproved: true }).ok).toBe(true);
    r = publish(r, { actor: 'me' });
    expect(checkRelease(r, base).ok).toBe(true);
    const edited = tour([{ id: 'a' }]);
    expect(checkRelease(r, edited).problems[0]).toMatch(/changed since version 1/);
    r = recordVersion(r, edited, { actor: 'me' });
    expect(checkRelease(r, edited).problems[0]).toMatch(
      /version 2 is draft; version 1 is published/,
    );
    expect(checkRelease(r, base).ok).toBe(true); // the published content still ships
  });
});

describe('stores', () => {
  it('saves with an optimistic concurrency check', async () => {
    const store = memoryReviewStore();
    const a = await updateReview(store, 't', (r) => recordVersion(r, base, { actor: 'me' }));
    expect((await store.load('t'))?.versions).toHaveLength(1);
    const stale = createReviewRecord('t');
    await expect(store.save(stale, 0)).rejects.toMatchObject({ code: 'conflict' });
    await store.save(submitForReview(a, { actor: 'me' }), revisionOf(a));
    expect((await store.load('t'))?.status).toBe('in-review');
    // No change → no save.
    await updateReview(store, 't', (r) => r);
  });

  it('parses records and rejects anything else', () => {
    const r = createReviewRecord('t');
    expect(parseReviewRecord(JSON.stringify(r))).toEqual(r);
    expect(code(() => parseReviewRecord('{"schema":2}'))).toBe('invalid-input');
    expect(code(() => parseReviewRecord(null))).toBe('invalid-input');
  });
});

describe('toCodeowners', () => {
  it('makes reviewers and publishers owners of the tour and its review record', () => {
    const text = toCodeowners(policy, [
      {
        tourId: 'onboarding',
        path: 'tours/onboarding.json',
        reviewPath: 'tours/onboarding.review.json',
      },
      { tourId: 'billing-plans', path: '/tours/billing plans.json' },
      { tourId: 'open', path: 'x.json' },
    ]);
    expect(text).toContain('/tours/onboarding.json rev@x.io rev2@x.io');
    expect(text).toContain('/tours/onboarding.review.json rev@x.io rev2@x.io');
    expect(text).toContain('/tours/billing\\ plans.json @acme/billing @lead');
    expect(
      toCodeowners({ rules: [{ tours: '*', reviewers: ['*'] }] }, [{ tourId: 'a', path: 'a' }]),
    ).not.toContain('/a');
  });
});
