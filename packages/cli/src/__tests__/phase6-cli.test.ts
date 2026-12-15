import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, readFile, writeFile, rm, mkdir, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run } from '../cli';
import { findConfig, loadConfig, editDistance } from '../config';
import { buildPreviewPage, startPreviewServer, type PreviewServer } from '../preview';
import type { Prompter } from '../prompt';

let dir: string;
let out: string[];
let err: string[];
const cwd = process.cwd();

const cli = (args: string[], prompter: Prompter | null = null) =>
  run(
    args,
    (m) => out.push(m),
    (m) => err.push(m),
    prompter,
  );

/** A prompter that answers from a script and records the questions. */
function scripted(answers: string[]): Prompter & { asked: string[] } {
  const asked: string[] = [];
  const next = (q: string) => {
    asked.push(q);
    return answers.shift() ?? '';
  };
  return {
    asked,
    text: async (q, fallback) => next(q) || fallback || '',
    select: async (q, choices, fallback) => {
      const a = next(q);
      return (choices.find((c) => c === a) ?? fallback ?? choices[0]) as never;
    },
    confirm: async (q, fallback = true) => {
      const a = next(q);
      return a ? a.startsWith('y') : fallback;
    },
    close: () => {},
  };
}

const TOUR = {
  id: 'billing',
  steps: [
    { target: 'plan', title: 'Pick a "plan" </script>', content: 'Then pay' },
    { type: 'modal', title: 'Done' },
  ],
};

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'walkloom-p6-'));
  process.chdir(dir); // config discovery starts from cwd
  out = [];
  err = [];
});

afterEach(async () => {
  process.chdir(cwd);
  await rm(dir, { recursive: true, force: true });
});

describe('walkloom export', () => {
  it('prints code for each target and writes files into a directory', async () => {
    const file = join(dir, 'billing.json');
    await writeFile(file, JSON.stringify(TOUR));

    expect(await cli(['export', file, '--to', 'react', '--no-config'])).toBe(0);
    expect(out.join('\n')).toContain('export function BillingTour()');

    const outDir = join(dir, 'gen');
    for (const to of ['json', 'vanilla', 'react', 'vue', 'svelte']) {
      expect(await cli(['export', file, '--to', to, '--out', outDir, '--no-config'])).toBe(0);
    }
    expect((await readdir(outDir)).sort()).toEqual([
      'BillingTour.svelte',
      'BillingTour.tsx',
      'BillingTour.vue',
      'billing.tour.json',
      'billing.tour.ts',
    ]);
    const vue = await readFile(join(outDir, 'BillingTour.vue'), 'utf8');
    expect(vue.match(/<\/script>/g)).toHaveLength(1);
  });

  it('--js emits JavaScript and an explicit file path is honoured', async () => {
    const file = join(dir, 'billing.json');
    await writeFile(file, JSON.stringify(TOUR));
    const dest = join(dir, 'tour.jsx');
    expect(await cli(['export', file, '--to', 'react', '--js', '--out', dest, '--no-config'])).toBe(
      0,
    );
    const code = await readFile(dest, 'utf8');
    expect(code).not.toContain('StepConfig');
  });

  it('refuses invalid tours and exits 1', async () => {
    const file = join(dir, 'bad.json');
    await writeFile(file, JSON.stringify({ steps: [{ title: 'no target' }] }));
    expect(await cli(['export', file, '--to', 'json', '--no-config'])).toBe(1);
    expect(err.join('\n')).toContain('requires a "target"');
  });

  it('asks for the target when interactive and none was given', async () => {
    const file = join(dir, 'billing.json');
    await writeFile(file, JSON.stringify(TOUR));
    const p = scripted(['vue']);
    expect(await cli(['export', file, '--no-config'], p)).toBe(0);
    expect(p.asked).toEqual(['Export to']);
    expect(out.join('\n')).toContain('<script setup lang="ts">');
  });
});

describe('interactive mode', () => {
  it('a bare `walkloom` with a prompter runs a chosen command end to end', async () => {
    const p = scripted(['init', 'svelte', 'welcome', '2']);
    expect(await cli([], p)).toBe(0);
    const code = await readFile(join(dir, 'tour.svelte'), 'utf8');
    expect(code).toContain('initTour(config)');
    expect(code).toContain('"step-2"');
    expect(code).not.toContain('"step-3"');
  });

  it('without a prompter (CI) a bare `walkloom` prints help and exits 1', async () => {
    expect(await cli([])).toBe(1);
    expect(out.join()).toContain('Usage:');
  });

  it('init asks before overwriting instead of failing', async () => {
    await writeFile(join(dir, 'tour.ts'), 'old');
    expect(
      await cli(['init', '--framework', 'vanilla', '--id', 'x', '--steps', '1'], scripted(['y'])),
    ).toBe(0);
    expect(await readFile(join(dir, 'tour.ts'), 'utf8')).toContain('WalkLoomEngine');
  });
});

describe('walkloom build', () => {
  it('needs a URL, and says so before launching a browser', async () => {
    expect(await cli(['build', '--no-config'])).toBe(1);
    expect(err.join(' ')).toContain('build needs --url');
  });

  it('takes the URL from the config file', async () => {
    await writeFile(join(dir, 'walkloom.config.json'), JSON.stringify({ url: 'http://app.test' }));
    // Playwright is not installed in this test env, so the command gets as far
    // as launching and then reports that — proving the URL was accepted.
    expect(await cli(['build'])).toBe(1);
    expect(err.join(' ')).not.toContain('build needs --url');
  });

  it('is listed in help', async () => {
    expect(await cli(['--help'])).toBe(0);
    expect(out.join(' ')).toContain('walkloom build --url');
  });
});

describe('config files', () => {
  it('is found from a nested directory and supplies defaults that flags override', async () => {
    await writeFile(
      join(dir, 'walkloom.config.json'),
      JSON.stringify({ framework: 'vue', typescript: false, tours: ['billing.json'] }),
    );
    await writeFile(join(dir, 'billing.json'), JSON.stringify(TOUR));
    const nested = join(dir, 'a', 'b');
    await mkdir(nested, { recursive: true });
    expect(await findConfig(nested)).toBe(join(dir, 'walkloom.config.json'));

    // `tours` and `framework` come from the file.
    expect(await cli(['export'])).toBe(0);
    expect(out.join('\n')).toContain('<script setup>');
    out = [];
    // Flags win.
    expect(await cli(['export', '--to', 'react'])).toBe(0);
    expect(out.join('\n')).toContain('export function BillingTour()');
  });

  it('loads .mjs and .ts configs (TypeScript via the transpile fallback)', async () => {
    await writeFile(join(dir, 'a.mjs'), `export default { framework: 'svelte' };`);
    expect((await loadConfig(join(dir, 'a.mjs'))).config.framework).toBe('svelte');

    await writeFile(
      join(dir, 'b.ts'),
      `type C = { framework: 'react' | 'vue' };\nconst c: C = { framework: 'react' };\nexport default c;`,
    );
    const loaded = await loadConfig(join(dir, 'b.ts'));
    expect(loaded.config.framework).toBe('react');
    // The temporary transpiled file is cleaned up.
    expect((await readdir(dir)).some((f) => f.startsWith('.walkloom.config.'))).toBe(false);
  });

  it('warns about unknown or mistyped keys with a suggestion', async () => {
    await writeFile(
      join(dir, 'c.json'),
      JSON.stringify({ framwork: 'react', check: { timout: 5 }, url: 3 }),
    );
    const { warnings } = await loadConfig(join(dir, 'c.json'));
    expect(warnings).toEqual(
      expect.arrayContaining([
        'Unknown config key "framwork". Did you mean "framework"?',
        'Unknown config key "check.timout". Did you mean "timeout"?',
        '"url" should be string, got number.',
      ]),
    );
  });

  it('reports a broken config as a usage error, not a crash', async () => {
    await writeFile(join(dir, 'walkloom.config.json'), '{ nope');
    expect(await cli(['validate', 'x.json'])).toBe(1);
    expect(err.join('\n')).toMatch(/Cannot load walkloom\.config\.json/);
  });

  it('editDistance is the Levenshtein distance', () => {
    expect(editDistance('kitten', 'sitting')).toBe(3);
    expect(editDistance('', 'abc')).toBe(3);
    expect(editDistance('same', 'same')).toBe(0);
  });
});

describe('preview', () => {
  let server: PreviewServer | null = null;
  afterEach(async () => {
    await server?.close();
    server = null;
  });

  it('the sandbox page embeds the tour without letting its text close the script', () => {
    const html = buildPreviewPage(TOUR as never);
    expect(html.match(/<\/script>/g)).toHaveLength(2); // bundle tag + inline runtime
    expect(html).toContain('\\u003c/script\\u003e');
  });

  it('serves only its own routes on localhost and pushes reloads over SSE', async () => {
    const file = join(dir, 'billing.json');
    await writeFile(file, JSON.stringify(TOUR));
    const bundle = join(dir, 'bundle.js');
    await writeFile(bundle, 'window.WalkLoom = {};');
    server = await startPreviewServer({ file, bundle });
    expect(server.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/);

    const page = await fetch(server.url);
    expect(page.headers.get('content-type')).toContain('text/html');
    expect(await (await fetch(`${server.url}walkloom.global.js`)).text()).toBe(
      'window.WalkLoom = {};',
    );
    expect((await fetch(`${server.url}../package.json`)).status).toBe(404);
    expect((await fetch(`${server.url}billing.json`)).status).toBe(404);

    // Live reload: edit the file, the open page gets the new tour and its errors.
    const ac = new AbortController();
    const events = await fetch(`${server.url}events`, { signal: ac.signal });
    const reader = events.body!.getReader();
    await reader.read(); // ": connected"
    await writeFile(file, JSON.stringify({ steps: [{ title: 'missing target' }] }));
    await server.reload();
    let text = '';
    while (!text.includes('\n\n', text.indexOf('event: tour'))) {
      text += new TextDecoder().decode((await reader.read()).value);
    }
    ac.abort();
    const data = JSON.parse(/data: (.*)/.exec(text)![1]!) as { errors: string[] };
    expect(data.errors[0]).toContain('requires a "target"');
  });
});
