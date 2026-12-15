import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AIProvider } from '@walkloom/ai';
import {
  compileToursWithReport,
  formatCompileReport,
  generateTour,
  scanTourFiles,
  type CheckBrowser,
  type CheckPage,
} from '../index';
import { run } from '../cli';

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'walkloom-p4-cli-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('scanTourFiles', () => {
  it('recursively finds tour JSONs and ignores node_modules and compiled files', async () => {
    await mkdir(join(dir, 'tours', 'nested'), { recursive: true });
    await mkdir(join(dir, 'node_modules', 'pkg'), { recursive: true });
    await writeFile(join(dir, 'tours', 'a.json'), '{}');
    await writeFile(join(dir, 'tours', 'nested', 'b.json'), '{}');
    await writeFile(join(dir, 'tours', 'a.compiled.json'), '{}');
    await writeFile(join(dir, 'node_modules', 'pkg', 'x.json'), '{}');

    const files = await scanTourFiles([dir]);
    expect(files.map((f) => f.replace(/\\/g, '/'))).toEqual(
      expect.arrayContaining([
        join(dir, 'tours', 'a.json').replace(/\\/g, '/'),
        join(dir, 'tours', 'nested', 'b.json').replace(/\\/g, '/'),
      ]),
    );
    expect(files.some((f) => f.includes('node_modules') || f.includes('.compiled.json'))).toBe(
      false,
    );
  });
});

describe('compileToursWithReport', () => {
  it('resolves targets, translates locales, compiles adaptive tree, and emits Source Map v3', async () => {
    const src = join(dir, 'onboarding.json');
    const outDir = join(dir, 'dist');
    const tmFile = join(dir, 'tm.json');

    await writeFile(
      src,
      JSON.stringify(
        {
          id: 'onboarding',
          steps: [
            { id: 's1', target: { aiTarget: 'create button' } },
            { id: 's2', target: 'done', title: 'Done', content: 'All set' },
          ],
        },
        null,
        2,
      ),
    );

    const provider: AIProvider = {
      name: 'mock',
      findElement: vi.fn(async () => ({
        selector: '#create-btn',
        confidence: 0.94,
        reasoning: 'id',
      })),
      generateContent: vi.fn(async (c) => ({
        title: c.language === 'es' ? `ES:${c.elementDescription}` : 'Create',
        content: c.language === 'es' ? `ES:${c.elementDescription}` : 'Start a project.',
      })),
      classifyUser: vi.fn(async () => ({ level: 'beginner' as const, confidence: 1, traits: [] })),
      getUsage: () => ({ inputTokens: 0, outputTokens: 0, totalCost: 0, callCount: 0 }),
      resetUsage: () => {},
    };

    const launch = async (): Promise<CheckBrowser> => ({
      newPage: async (): Promise<CheckPage> => ({
        goto: async () => {},
        evaluate: (async () =>
          JSON.stringify({
            elements: [{ tag: 'button', id: 'create-btn', text: 'Create' }],
          })) as CheckPage['evaluate'],
        close: async () => {},
      }),
      close: async () => {},
    });

    const report = await compileToursWithReport({
      files: [src],
      outDir,
      provider,
      url: 'https://app.example.com',
      launch,
      locales: ['es'],
      translationMemoryFile: tmFile,
      sourcemap: true,
      compileAdaptive: true,
    });

    expect(report.files).toBe(1);
    expect(report.generated).toBe(1);
    expect(report.untouched).toBe(1);
    expect(report.targetsResolved).toBe(1);
    expect(report.translated).toBe(4);
    expect(report.sourcemaps).toHaveLength(1);
    expect(formatCompileReport(report)).toContain('confidence 0.94');

    const compiled = JSON.parse(await readFile(join(outDir, 'onboarding.json'), 'utf8'));
    expect(compiled.steps[0].target.selector).toBe('#create-btn');
    expect(compiled.compiledAdaptiveTree).toBeDefined();

    const map = JSON.parse(await readFile(join(outDir, 'onboarding.json.map'), 'utf8'));
    expect(map.version).toBe(3);
    expect(map.x_walkloom_steps).toHaveLength(2);

    const esTour = JSON.parse(await readFile(join(outDir, 'es', 'onboarding.json'), 'utf8'));
    expect(esTour.locale.language).toBe('es');
    expect(JSON.parse(await readFile(tmFile, 'utf8')).length).toBeGreaterThan(0);
  });
});

describe('generateTour', () => {
  it('captures live routes, runs interactive refinement, and writes static TS config', async () => {
    const outFile = join(dir, 'generated.tour.ts');
    const generateTourMock = vi
      .fn()
      .mockResolvedValueOnce([
        { selector: '#new-btn', title: 'New Project', content: 'Click to create.' },
        { selector: '#ghost', title: 'Missing', content: 'Should be filtered out' },
      ])
      .mockResolvedValueOnce([
        { selector: '#new-btn', title: 'Create Project', content: 'Short!' },
      ]);

    const provider: AIProvider = {
      name: 'mock',
      findElement: vi.fn(async () => ({ selector: '', confidence: 0, reasoning: '' })),
      generateContent: vi.fn(async () => ({ title: '', content: '' })),
      classifyUser: vi.fn(async () => ({ level: 'beginner' as const, confidence: 1, traits: [] })),
      generateTour: generateTourMock,
      getUsage: () => ({ inputTokens: 0, outputTokens: 0, totalCost: 0, callCount: 0 }),
      resetUsage: () => {},
    };

    const launch = async (): Promise<CheckBrowser> => ({
      newPage: async (): Promise<CheckPage> => ({
        goto: async () => {},
        evaluate: (async () =>
          JSON.stringify({
            elements: [{ tag: 'button', id: 'new-btn', text: 'New' }],
          })) as CheckPage['evaluate'],
        close: async () => {},
      }),
      close: async () => {},
    });

    const promptRefinement = vi
      .fn()
      .mockResolvedValueOnce('Make step 1 shorter')
      .mockResolvedValueOnce(null);

    const res = await generateTour({
      prompt: 'Show how to create a project',
      provider,
      url: 'https://app.example.com',
      launch,
      outFile,
      format: 'ts',
      id: 'proj-tour',
      promptRefinement,
    });

    expect(res.steps).toHaveLength(1);
    expect(res.steps[0]?.title).toBe('Create Project');
    const written = await readFile(outFile, 'utf8');
    expect(written).toContain("import type { WalkLoomConfig } from '@walkloom/core'");
    expect(written).toContain('"id": "proj-tour"');
  });

  it('reports helpful CLI usage errors when generate has no prompt or no provider', async () => {
    const out: string[] = [];
    const err: string[] = [];
    expect(
      await run(
        ['generate'],
        (m) => out.push(m),
        (m) => err.push(m),
      ),
    ).toBe(1);
    expect(err.join('\n')).toContain('generate needs a prompt');
  });
});
