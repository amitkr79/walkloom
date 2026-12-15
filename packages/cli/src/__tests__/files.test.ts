import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expandTourGlobs } from '../files';
import { run } from '../cli';

let dir: string;
const tour = (id: string) => JSON.stringify({ id, steps: [{ target: 'a', title: 'A' }] });

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'walkloom-globs-'));
  await mkdir(join(dir, 'tours', 'nested'), { recursive: true });
  await writeFile(join(dir, 'tours', 'a.json'), tour('a'));
  await writeFile(join(dir, 'tours', 'b.json'), tour('b'));
  await writeFile(join(dir, 'tours', 'nested', 'c.json'), tour('c'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('expandTourGlobs', () => {
  it('expands * within one folder and ** across folders, sorted', async () => {
    const one = await expandTourGlobs([join(dir, 'tours', '*.json')]);
    expect(one.map((f) => f.slice(-6))).toEqual(['a.json', 'b.json']);
    const deep = await expandTourGlobs([join(dir, 'tours', '**', '*.json')]);
    expect(deep).toHaveLength(3);
  });

  it('keeps plain paths as written and dedupes overlaps', async () => {
    const plain = join(dir, 'tours', 'a.json');
    const out = await expandTourGlobs([plain, join(dir, 'tours', 'missing.json')]);
    expect(out).toEqual([plain, join(dir, 'tours', 'missing.json')]);
    const both = await expandTourGlobs([
      join(dir, 'tours', '*.json'),
      join(dir, 'tours', '?.json'),
    ]);
    expect(both).toHaveLength(2);
  });

  it('rejects a pattern that matches nothing', async () => {
    await expect(expandTourGlobs([join(dir, 'tours', '*.tour.json')])).rejects.toThrow(
      /matched no tour files/,
    );
  });
});

describe('CLI glob handling', () => {
  it('expands globs in config tours and in arguments', async () => {
    const out: string[] = [];
    const err: string[] = [];
    const cfg = join(dir, 'walkloom.config.json');
    await writeFile(cfg, JSON.stringify({ tours: [join(dir, 'tours', '**', '*.json')] }));
    expect(
      await run(
        ['validate', '--config', cfg],
        (m) => out.push(m),
        (m) => err.push(m),
      ),
    ).toBe(0);
    expect(out.join('\n')).toMatch(/c\.json/);
    expect(
      await run(
        ['validate', '--no-config', join(dir, 'tours', '*.json')],
        () => {},
        () => {},
      ),
    ).toBe(0);
  });

  it('fails with a usage error naming an empty pattern', async () => {
    const err: string[] = [];
    const pattern = join(dir, 'nope', '*.json');
    expect(
      await run(
        ['validate', '--no-config', pattern],
        () => {},
        (m) => err.push(m),
      ),
    ).toBe(1);
    expect(err.join('\n')).toContain('matched no tour files');
  });
});
