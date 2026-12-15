import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run } from '../cli';
import { compileTours } from '../compile';
import type { AIProvider } from '@walkloom/ai';

let dir: string;
let out: string[];
let err: string[];
const cli = (...args: string[]) =>
  run(
    args,
    (m) => out.push(m),
    (m) => err.push(m),
  );

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'walkloom-cli-'));
  out = [];
  err = [];
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('walkloom CLI', () => {
  it('prints help and version', async () => {
    expect(await cli('--help')).toBe(0);
    expect(out.join()).toContain('Usage:');
    expect(await cli('--version')).toBe(0);
  });

  it('reports unknown commands and flags without crashing', async () => {
    expect(await cli('bogus')).toBe(1);
    expect(await cli('init', '--nope')).toBe(1);
    expect(err.join('\n')).toMatch(/Unknown command|Run walkloom --help/);
  });

  it('init writes a template with data-tour targets and refuses to overwrite', async () => {
    const file = join(dir, 'tour.tsx');
    expect(await cli('init', '--framework', 'react', '--out', file)).toBe(0);
    const text = await readFile(file, 'utf8');
    expect(text).toContain('target: "step-1"');
    expect(text).not.toContain('[data-tour=');
    expect(await cli('init', '--framework', 'react', '--out', file)).toBe(1);
    expect(await cli('init', '--framework', 'react', '--out', file, '--force')).toBe(0);
  });

  it('validate exits non-zero on invalid configs', async () => {
    const good = join(dir, 'good.json');
    const bad = join(dir, 'bad.json');
    await writeFile(good, JSON.stringify({ steps: [{ target: 'a', title: 'A' }] }));
    await writeFile(bad, JSON.stringify({ steps: [{ placement: 'sideways' }] }));
    expect(await cli('validate', good)).toBe(0);
    expect(await cli('validate', good, bad)).toBe(1);
    await writeFile(bad, '{ not json');
    expect(await cli('validate', bad)).toBe(1);
    expect(err.join()).toContain('not valid JSON');
  });

  it('migrates a driver.js config', async () => {
    const file = join(dir, 'driver.json');
    await writeFile(
      file,
      JSON.stringify({
        steps: [{ element: '#a', popover: { title: 'Hi', description: 'There' } }],
      }),
    );
    const code = await cli('migrate', '--from', 'driver.js', file);
    expect([0, 2]).toContain(code);
    expect(out.join()).toContain('1 step(s) converted');
    expect(await cli('migrate', '--from', 'nope.js', file)).toBe(1);
  });
});

describe('compileTours', () => {
  it('generates missing copy and reuses the cache on re-run', async () => {
    const tour = join(dir, 'onboarding.json');
    const outDir = join(dir, 'dist');
    await writeFile(
      tour,
      JSON.stringify({
        id: 'o',
        steps: [{ target: 'save' }, { target: 'done', title: 'Done', content: 'All set' }],
      }),
    );
    const generateContent = vi.fn(async () => ({
      title: 'Save work',
      content: 'Saves your changes.',
    }));
    const provider = { name: 'fake', generateContent } as unknown as AIProvider;

    const first = await compileTours({ files: [tour], outDir, provider });
    expect(first).toEqual({ files: 1, generated: 1, cached: 0, untouched: 1 });
    const compiled = JSON.parse(await readFile(join(outDir, 'onboarding.json'), 'utf8'));
    expect(compiled.steps[0]).toMatchObject({
      target: 'save',
      title: 'Save work',
      content: 'Saves your changes.',
    });

    const second = await compileTours({ files: [tour], outDir, provider });
    expect(second.cached).toBe(1);
    expect(generateContent).toHaveBeenCalledOnce();
  });
});

describe('validateTourConfig', () => {
  it('requires a target except for modal and banner steps', async () => {
    const { validateTourConfig } = await import('../index');
    expect(
      validateTourConfig({
        steps: [
          { type: 'modal', title: 'M' },
          { type: 'banner', title: 'B' },
        ],
      }).valid,
    ).toBe(true);
    expect(validateTourConfig({ steps: [{ type: 'tooltip', title: 'T' }] }).valid).toBe(false);
  });

  it('emits author warnings for >5 steps, untitled steps, and delay auto-start', async () => {
    const { validateTourConfig } = await import('../index');
    const res = validateTourConfig({
      triggers: { type: 'auto', auto: { delay: 1500 } },
      steps: [
        { type: 'modal', content: 'No title here' },
        { type: 'modal', title: '2' },
        { type: 'modal', title: '3' },
        { type: 'modal', title: '4' },
        { type: 'modal', title: '5' },
        { type: 'modal', title: '6' },
      ],
    });
    expect(res.valid).toBe(true);
    expect(res.warnings.map((w) => w.path)).toEqual(
      expect.arrayContaining(['steps', 'steps[0].title', 'triggers.auto.delay']),
    );
  });
});
