import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AIProvider } from '@walkloom/ai';
import { compileToursWithReport } from '../index';
import { run } from '../cli';

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'walkloom-fixes-'));
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});

function provider(generateContent: AIProvider['generateContent']): AIProvider {
  return {
    name: 'mock',
    findElement: vi.fn(async () => ({ selector: '', confidence: 0, reasoning: '' })),
    generateContent,
    classifyUser: vi.fn(async () => ({ level: 'beginner' as const, confidence: 1, traits: [] })),
    getUsage: () => ({ inputTokens: 0, outputTokens: 0, totalCost: 0, callCount: 0 }),
    resetUsage: () => {},
  };
}

describe('compile review fixes', () => {
  it('runs without any API key when no step needs AI', async () => {
    for (const k of ['ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'OPENAI_API_KEY']) {
      vi.stubEnv(k, '');
    }
    const src = join(dir, 'done.json');
    await writeFile(
      src,
      JSON.stringify({ id: 'd', steps: [{ target: 'a', title: 'T', content: 'C' }] }),
    );
    const err: string[] = [];
    const code = await run(
      ['compile', src, '--out', join(dir, 'out')],
      () => {},
      (m) => err.push(m),
    );
    expect(err).toEqual([]);
    expect(code).toBe(0);
  });

  it('dedupes identical in-flight generations and preserves step order', async () => {
    const gen = vi.fn(async (c: { elementDescription?: string }) => ({
      title: `T:${c.elementDescription}`,
      content: 'C',
    }));
    const src = join(dir, 'tour.json');
    await writeFile(
      src,
      JSON.stringify({ id: 't', steps: [{ target: 'a' }, { target: 'b' }, { target: 'a' }] }),
    );
    const report = await compileToursWithReport({
      files: [src],
      outDir: join(dir, 'out'),
      provider: provider(gen),
    });
    expect(gen).toHaveBeenCalledTimes(2);
    expect(report.generated).toBe(2);
    expect(report.cached).toBe(1);
    const out = JSON.parse(await readFile(join(dir, 'out', 'tour.json'), 'utf8'));
    expect(out.steps.map((s: { target: string }) => s.target)).toEqual(['a', 'b', 'a']);
  });

  it('fails before any AI call when two inputs would write the same output', async () => {
    await mkdir(join(dir, 'a'));
    await mkdir(join(dir, 'b'));
    const tour = JSON.stringify({ id: 'x', steps: [{ target: 'a' }] });
    await writeFile(join(dir, 'a', 'same.json'), tour);
    await writeFile(join(dir, 'b', 'same.json'), tour);
    const gen = vi.fn(async () => ({ title: 'T', content: 'C' }));
    await expect(
      compileToursWithReport({ files: [dir], outDir: join(dir, 'out'), provider: provider(gen) }),
    ).rejects.toThrow('would both compile to');
    expect(gen).not.toHaveBeenCalled();
  });

  it('does not re-scan its own output when --out is inside the input dir', async () => {
    const tours = join(dir, 'tours');
    await mkdir(tours);
    await writeFile(
      join(tours, 'one.json'),
      JSON.stringify({ id: 'o', steps: [{ target: 'a', title: 'T', content: 'C' }] }),
    );
    const opts = {
      files: [tours],
      outDir: join(tours, 'compiled'),
      provider: provider(vi.fn()),
      locales: [] as string[],
    };
    await compileToursWithReport(opts);
    const second = await compileToursWithReport(opts);
    expect(second.files).toBe(1);
  });

  it('maps step source lines correctly when copy contains braces', async () => {
    const src = join(dir, 'braces.json');
    await writeFile(
      src,
      JSON.stringify(
        {
          id: 'b',
          steps: [
            { target: 'a', title: 'Press }', content: 'Use {name} or [x' },
            { target: 'b', title: 'Two', content: 'Second' },
          ],
        },
        null,
        2,
      ),
    );
    const report = await compileToursWithReport({
      files: [src],
      outDir: join(dir, 'out'),
      provider: provider(vi.fn()),
      sourcemap: true,
    });
    const lines = report.entries.map((e) => e.sourceLine);
    const text = (await readFile(src, 'utf8')).split('\n');
    expect(text[lines[1]! - 1]).toContain('{');
    expect(text[lines[1]!]).toContain('"target": "b"');
  });
});
