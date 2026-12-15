import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run } from '../cli';
import { readReviewFile, reviewPathFor, writeReviewFile } from '../review';

let dir: string;
let out: string[];
let err: string[];
const cwd = process.cwd();
const cli = (...args: string[]) =>
  run(
    args,
    (m) => out.push(m),
    (m) => err.push(m),
    null,
  );

const tour = { id: 'onboarding', steps: [{ id: 'a', target: 'x', title: 'Hi' }] };
const policy = {
  review: {
    rules: [{ tours: '*', editors: ['ed'], reviewers: ['rev'] }],
  },
};

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'wl-review-'));
  process.chdir(dir);
  out = [];
  err = [];
  await writeFile('tour.json', JSON.stringify(tour));
  await writeFile('walkloom.config.json', JSON.stringify(policy));
});

afterEach(async () => {
  process.chdir(cwd);
  await rm(dir, { recursive: true, force: true });
});

describe('walkloom review', () => {
  it('runs the workflow end to end and gates CI on the published content', async () => {
    expect(await cli('review', 'check', 'tour.json')).toBe(1);
    expect(out.pop()).toMatch(/never been reviewed/);

    expect(await cli('review', 'submit', 'tour.json', '--as', 'ed', '-m', 'first cut')).toBe(0);
    expect(out.pop()).toMatch(/onboarding: in-review · v1 by ed/);

    expect(await cli('review', 'approve', 'tour.json', '--as', 'ed')).toBe(1);
    expect(err.pop()).toMatch(/ed may not approve/);
    expect(await cli('review', 'approve', 'tour.json', '--as', 'rev')).toBe(0);
    expect(await cli('review', 'check', 'tour.json')).toBe(1);
    expect(await cli('review', 'check', 'tour.json', '--approved')).toBe(0);
    expect(await cli('review', 'publish', 'tour.json', '--as', 'rev')).toBe(0);
    expect(await cli('review', 'check', 'tour.json')).toBe(0);
    expect(out.pop()).toBe('✓ tour.json');

    const record = await readReviewFile(join(dir, 'tour.review.json'));
    expect(record).toMatchObject({ status: 'published', published: { version: 1, by: 'rev' } });

    // An edit after publishing fails the gate until it is reviewed again.
    await writeFile(
      'tour.json',
      JSON.stringify({ ...tour, steps: [...tour.steps, { id: 'b', target: 'y' }] }),
    );
    expect(await cli('review', 'check', 'tour.json', '--json')).toBe(1);
    expect(JSON.parse(out.pop()!)[0]).toMatchObject({
      ok: false,
      problems: ['changed since version 1 was recorded'],
    });
    expect(await cli('review', 'publish', 'tour.json', '--as', 'rev')).toBe(1);
    expect(err.pop()).toMatch(/changed since v1 was recorded/);
    expect(await cli('review', 'record', 'tour.json', '--as', 'ed')).toBe(0);
    expect(await cli('review', 'log', 'tour.json')).toBe(0);
    expect(out.pop()).toMatch(/v2 .* ed\n\s+\+b/);
  });

  it('threads comments on steps and resolves them', async () => {
    expect(
      await cli('review', 'comment', 'tour.json', '--as', 'rev', '--step', 'a', '-m', 'Too long'),
    ).toBe(0);
    const { comments } = (await readReviewFile(reviewPathFor(join(dir, 'tour.json'))))!;
    const id = comments[0]!.id;
    expect(
      await cli('review', 'comment', 'tour.json', '--as', 'ed', '--reply', id, '-m', 'Fixed'),
    ).toBe(0);
    expect(out.pop()).toContain(`[${id}] step a · rev: Too long\n      ed: Fixed`);
    expect(await cli('review', 'resolve', 'tour.json', '--as', 'ed', '--id', id)).toBe(0);
    expect(out.pop()).not.toContain(id);
    expect(await cli('review', 'comment', 'tour.json', '--as', 'stranger', '-m', 'hi')).toBe(1);
    expect(await cli('review', 'comment', 'tour.json', 'tour.json', '--as', 'rev', '-m', 'x')).toBe(
      1,
    );
  });

  it('needs an actor for changes but not for reading', async () => {
    const saved = process.env.WALKLOOM_ACTOR;
    process.env.WALKLOOM_ACTOR = 'ed';
    try {
      expect(await cli('review', 'record', 'tour.json')).toBe(0);
      expect((await readReviewFile('tour.review.json'))?.versions[0]?.author).toBe('ed');
    } finally {
      if (saved === undefined) delete process.env.WALKLOOM_ACTOR;
      else process.env.WALKLOOM_ACTOR = saved;
    }
    expect(await cli('review', 'tour.json')).toBe(1); // "tour.json" is not an action
    expect(await cli('review', 'status', 'tour.json')).toBe(0);
    expect(out.pop()).toMatch(/onboarding: draft · v1 by ed/);
  });

  it('writes CODEOWNERS in its own block and keeps the rest', async () => {
    await writeFile('CODEOWNERS', '* @owner\n');
    expect(await cli('review', 'codeowners', 'tour.json', '--out', 'CODEOWNERS')).toBe(0);
    expect(await cli('review', 'codeowners', 'tour.json', '--out', 'CODEOWNERS')).toBe(0);
    const text = await readFile('CODEOWNERS', 'utf8');
    expect(text.startsWith('* @owner\n\n# >>> walkloom review\n')).toBe(true);
    expect(text.match(/>>> walkloom review/g)).toHaveLength(1);
    expect(text).toContain('/tour.json @rev\n/tour.review.json @rev\n# <<< walkloom review\n');
  });

  it('refuses a stale write and a record that belongs to another tour', async () => {
    expect(await cli('review', 'record', 'tour.json', '--as', 'ed')).toBe(0);
    const record = (await readReviewFile('tour.review.json'))!;
    await expect(writeReviewFile('tour.review.json', record, 0)).rejects.toMatchObject({
      code: 'conflict',
    });
    await writeFile('tour.json', JSON.stringify({ ...tour, id: 'other' }));
    expect(await cli('review', 'record', 'tour.json', '--as', 'ed')).toBe(1);
    expect(err.pop()).toMatch(/belongs to tour "onboarding"/);
  });

  it('warns about unknown review config keys', async () => {
    await writeFile('walkloom.config.json', JSON.stringify({ review: { requiredApprovls: 2 } }));
    expect(await cli('review', 'status', 'tour.json')).toBe(0);
    expect(err.join('\n')).toMatch(
      /Unknown config key "review.requiredApprovls".*requiredApprovals/,
    );
  });

  it('audit verifies the hash-chained log, and check fails on a tampered record', async () => {
    expect(await cli('review', 'submit', 'tour.json', '--as', 'ed')).toBe(0);
    expect(await cli('review', 'approve', 'tour.json', '--as', 'rev')).toBe(0);
    expect(await cli('review', 'publish', 'tour.json', '--as', 'rev')).toBe(0);
    expect(await cli('review', 'audit', 'tour.json')).toBe(0);
    expect(out.join('NL')).toMatch(/onboarding: verified · 4 events · head [0-9a-f]{16}/);

    // Someone edits the record by hand to add a second approval.
    const record = JSON.parse(await readFile('tour.review.json', 'utf8'));
    record.approvals.push({ reviewer: 'cfo', version: 1, at: '2026-12-04T00:00:00.000Z' });
    await writeFile('tour.review.json', JSON.stringify(record));
    out = [];
    expect(await cli('review', 'audit', 'tour.json')).toBe(1);
    expect(out.join('NL')).toContain('approvals do not match the approve events in the log');
    expect(await cli('review', 'check', 'tour.json')).toBe(1);
    expect(out.pop()).toMatch(/review record: approvals do not match/);
  });

  it('exports the log as CSV with formula injection defused', async () => {
    expect(
      await cli('review', 'comment', 'tour.json', '--as', 'rev', '-m', '=HYPERLINK("http://evil")'),
    ).toBe(0);
    out = [];
    expect(await cli('review', 'audit', 'tour.json', '--csv')).toBe(0);
    const [header, row] = out[0]!.split(String.fromCharCode(10));
    expect(header).toBe('tour,at,actor,action,version,note,hash');
    expect(row).toMatch(/^onboarding,[^,]+,rev,comment,0,c[0-9a-f]+,[0-9a-f]{64}$/);
    const { comments } = (await readReviewFile('tour.review.json'))!;
    expect(comments[0]!.body.startsWith('=')).toBe(true);
    const { auditCsv } = await import('../review');
    const evil = { ...(await readReviewFile('tour.review.json'))! };
    evil.history = [{ ...evil.history[0]!, note: '=cmd|"/c calc"!A1' }];
    expect(auditCsv(evil, false)).toContain(`"'=cmd|""/c calc""!A1"`);
  });
});
