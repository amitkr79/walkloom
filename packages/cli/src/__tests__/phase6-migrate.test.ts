import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ts from 'typescript';
import { migrate, migrateFromAppcues } from '../migrate';
import { codemodSource, collectSourceFiles, runCodemod, formatCodemodReport } from '../codemod';
import { run } from '../cli';

/** Phase 6.4: the Appcues flow importer and the framework codemods. */

/** Generated code must at least parse; a codemod that emits junk is worse than none. */
function syntaxErrors(code: string, file = 'out.tsx'): string[] {
  const out = ts.transpileModule(code, {
    fileName: file,
    reportDiagnostics: true,
    compilerOptions: { jsx: ts.JsxEmit.Preserve, module: ts.ModuleKind.ESNext },
  });
  return (out.diagnostics ?? []).map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'));
}

/** Reads the config literal back out of generated vanilla output. */
function readGeneratedConfig(output: string): {
  id: string;
  steps: Array<Record<string, unknown>>;
} {
  const literal = /= (\{[\s\S]*?\});\n\nexport const tour/.exec(output)?.[1];
  expect(literal).toBeTruthy();
  return new Function(`return (${literal});`)() as {
    id: string;
    steps: Array<Record<string, unknown>>;
  };
}

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'walkloom-64-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

// ═════════════════════════════════════════════════════════
//  Appcues
// ═════════════════════════════════════════════════════════

/** Shaped after an Appcues flow export: step groups wrapping pattern steps. */
const APPCUES_FLOW = {
  id: 'f1e2d3',
  name: 'New User Onboarding',
  audience: { rules: [{ attribute: 'plan', value: 'pro' }] },
  steps: [
    {
      id: 'group-1',
      type: 'group',
      steps: [
        {
          id: 'step-modal',
          stepType: 'modal',
          content: [
            { type: 'block', content: { text: 'Welcome aboard' } },
            { type: 'block', content: { text: '<p>Let us show you <b>around</b>.</p>' } },
          ],
        },
        {
          id: 'step-tip',
          stepType: 'tooltip',
          attributes: { selector: '#billing-tab', title: 'Billing lives here' },
          content: [{ type: 'block', content: { text: 'Manage plans &amp; invoices.' } }],
          buttons: [{ text: 'Got it' }],
        },
      ],
    },
    {
      id: 'group-2',
      type: 'group',
      steps: [
        { id: 'step-redirect', stepType: 'redirect', url: '/dashboard' },
        {
          id: 'step-slide',
          stepType: 'shorty',
          selector: '.sidebar',
          title: 'Your projects',
          content: 'Pinned projects show up here.',
        },
      ],
    },
  ],
};

describe('migrate --from appcues', () => {
  it('flattens step groups and maps each pattern to a step type', () => {
    const r = migrateFromAppcues(APPCUES_FLOW);
    expect(r.source).toBe('appcues');
    // 4 raw steps, but the redirect is not a tour step.
    expect(r.stepsConverted).toBe(3);

    const config = readGeneratedConfig(r.output);
    expect(config.id).toBe('new-user-onboarding'); // slugified from the flow name
    expect(config.steps[0]).toMatchObject({
      id: 'step-modal',
      type: 'modal',
      title: 'Welcome aboard',
    });
    expect(config.steps[1]).toMatchObject({
      id: 'step-tip',
      type: 'tooltip',
      target: { selector: '#billing-tab' },
      title: 'Billing lives here',
      nextLabel: 'Got it',
    });
    expect(config.steps[2]).toMatchObject({ id: 'step-slide', type: 'slideout' });
  });

  it('turns rich-text blocks into plain title and content', () => {
    const r = migrateFromAppcues(APPCUES_FLOW);
    expect(r.output).toContain('Let us show you around.'); // HTML stripped
    expect(r.output).toContain('Manage plans & invoices.'); // entities decoded
    expect(r.output).not.toContain('<b>');
  });

  it('reports what lives outside a WalkLoom tour instead of dropping it', () => {
    const r = migrateFromAppcues(APPCUES_FLOW);
    const todo = r.manualReviewNeeded.join('\n');
    expect(todo).toMatch(/redirect step/);
    expect(todo).toMatch(/audience rules/);
    expect(r.warnings.join('\n')).toMatch(/step groups were flattened/);
  });

  it('emits code that parses', () => {
    expect(syntaxErrors(migrateFromAppcues(APPCUES_FLOW).output, 'tour.ts')).toEqual([]);
  });

  it('accepts a bare step list, a wrapper and a list of flows', () => {
    expect(migrateFromAppcues({ steps: [{ stepType: 'modal', title: 'Hi' }] }).stepsConverted).toBe(
      1,
    );
    expect(
      migrateFromAppcues({ flows: [{ name: 'A', steps: [{ stepType: 'modal', title: 'Hi' }] }] })
        .stepsConverted,
    ).toBe(1);
    const many = migrateFromAppcues({
      flows: [
        { name: 'First', steps: [{ stepType: 'modal', title: 'One' }] },
        { name: 'Second', steps: [{ stepType: 'modal', title: 'Two' }] },
      ],
    });
    expect(many.warnings.join()).toMatch(/2 flows/);
    expect(many.output).toContain('One');
    expect(many.output).not.toContain('Two');
  });

  it('flags a tooltip with no selector and an empty export', () => {
    const noTarget = migrateFromAppcues({ steps: [{ stepType: 'tooltip', title: 'Floating' }] });
    expect(noTarget.manualReviewNeeded.join()).toMatch(/no selector/);
    const empty = migrateFromAppcues({ name: 'Nothing' });
    expect(empty.stepsConverted).toBe(0);
    expect(empty.warnings.join()).toMatch(/No convertible steps/);
  });

  it('is reachable through the migrate dispatcher', () => {
    expect(migrate('appcues', APPCUES_FLOW).source).toBe('appcues');
  });
});

// ═════════════════════════════════════════════════════════
//  Codemods
// ═════════════════════════════════════════════════════════

describe('codemod --from driver.js', () => {
  const code = `import { driver } from 'driver.js';
import 'driver.js/dist/driver.css';

const queue = { next: () => {} };
const tour = driver({ showProgress: true, steps: [{ element: '#a' }] });
tour.drive();
tour.moveNext();
tour.movePrevious();
tour.moveTo(2);
tour.highlight({ element: '#b' });
queue.next();
`;

  it('rewrites imports, the constructor and the methods', () => {
    const r = codemodSource('driver.js', code, 'app.ts');
    expect(r.changed).toBe(true);
    expect(r.output).toContain("import { WalkLoomEngine } from '@walkloom/core'");
    expect(r.output).toContain("import { WalkLoomUI } from '@walkloom/ui'");
    expect(r.output).toContain('new WalkLoomEngine({ showProgress: true');
    expect(r.output).toContain('tour.start();');
    expect(r.output).toContain('tour.next();');
    expect(r.output).toContain('tour.prev();');
    expect(r.output).toContain('tour.goTo(2);');
    expect(syntaxErrors(r.output, 'app.ts')).toEqual([]);
  });

  it('leaves an unrelated object with the same method name alone', () => {
    const r = codemodSource('driver.js', code, 'app.ts');
    // The safety property: only receivers traced to the migrated constructor.
    expect(r.output).toContain('queue.next();');
    expect(r.output).toContain('const queue = { next: () => {} };');
  });

  it('drops the stylesheet import and reports what it cannot convert', () => {
    const r = codemodSource('driver.js', code, 'app.ts');
    expect(r.output).not.toContain('driver.css');
    expect(r.manual.join('\n')).toMatch(/highlight\(\)/);
    expect(r.notes.some((n) => n.startsWith('app.ts:'))).toBe(true);
  });
});

describe('codemod --from intro.js', () => {
  it('maps the entry call and flags the options chain', () => {
    const r = codemodSource(
      'intro.js',
      `import introJs from 'intro.js';
const intro = introJs();
intro.setOptions({ steps: [{ intro: 'Hi' }] });
intro.start();
intro.nextStep();
intro.exit();
`,
      'intro-app.ts',
    );
    expect(r.output).toContain('new WalkLoomEngine()');
    expect(r.output).toContain('intro.next();');
    expect(r.output).toContain('intro.skip();');
    expect(r.manual.join('\n')).toMatch(/setOptions/);
    expect(r.manual.join('\n')).toMatch(/needs a config with `steps`/);
    expect(syntaxErrors(r.output, 'intro-app.ts')).toEqual([]);
  });
});

describe('codemod --from shepherd.js', () => {
  it('maps the tour constructor and reports addStep', () => {
    const r = codemodSource(
      'shepherd.js',
      `import Shepherd from 'shepherd.js';
import 'shepherd.js/dist/css/shepherd.css';
const tour = new Shepherd.Tour({ useModalOverlay: true });
tour.addStep({ id: 'one', text: 'Hello' });
tour.start();
tour.back();
tour.cancel();
`,
      'shep.ts',
    );
    expect(r.output).toContain('new WalkLoomEngine({ useModalOverlay: true })');
    expect(r.output).toContain('tour.prev();');
    expect(r.output).toContain('tour.skip();');
    expect(r.manual.join('\n')).toMatch(/addStep/);
    expect(syntaxErrors(r.output, 'shep.ts')).toEqual([]);
  });
});

describe('codemod --from react-joyride', () => {
  const jsx = `import Joyride, { STATUS } from 'react-joyride';

export function App() {
  return (
    <div>
      <Joyride
        steps={steps}
        run={running}
        continuous
        showProgress
        callback={handle}
        styles={{ options: { zIndex: 10 } }}
      />
    </div>
  );
}
`;

  it('renames the element, adds the required id and drops props that do not carry over', () => {
    const r = codemodSource('react-joyride', jsx, 'App.tsx');
    expect(r.output).toContain("import { Tour, useTour } from '@walkloom/react'");
    expect(r.output).toContain('<Tour id="migrated-tour"');
    expect(r.output).toContain('steps={steps}');
    for (const gone of ['run={running}', 'continuous', 'callback={handle}', 'styles={{']) {
      expect(r.output).not.toContain(gone);
    }
    const todo = r.manual.join('\n');
    expect(todo).toMatch(/`run`.*start the tour/);
    expect(todo).toMatch(/`callback`.*useTourEvent/);
    expect(todo).toMatch(/`styles`.*theme/);
    expect(todo).toMatch(/STATUS/);
    expect(syntaxErrors(r.output, 'App.tsx')).toEqual([]);
  });

  it('keeps an id the author already set, and rewrites a closing tag', () => {
    const r = codemodSource(
      'react-joyride',
      `import Joyride from 'react-joyride';
const el = <Joyride id="billing" steps={s}>{child}</Joyride>;
`,
      'B.tsx',
    );
    expect(r.output).toContain('<Tour id="billing"');
    expect(r.output).not.toContain('id="migrated-tour"');
    expect(r.output).toContain('</Tour>');
    expect(syntaxErrors(r.output, 'B.tsx')).toEqual([]);
  });
});

describe('codemod files and report', () => {
  it('skips build output and dependencies when walking a directory', async () => {
    await mkdir(join(dir, 'src'), { recursive: true });
    await mkdir(join(dir, 'node_modules', 'x'), { recursive: true });
    await mkdir(join(dir, 'dist'), { recursive: true });
    await writeFile(join(dir, 'src', 'a.ts'), '// a');
    await writeFile(join(dir, 'src', 'b.tsx'), '// b');
    await writeFile(join(dir, 'src', 'notes.md'), '# no');
    await writeFile(join(dir, 'node_modules', 'x', 'c.js'), '// dep');
    await writeFile(join(dir, 'dist', 'd.js'), '// built');

    const files = await collectSourceFiles([dir]);
    expect(files.map((f) => f.replace(dir, '').replace(/\\/g, '/'))).toEqual([
      '/src/a.ts',
      '/src/b.tsx',
    ]);
    await expect(collectSourceFiles([join(dir, 'missing.ts')])).rejects.toThrow(/Cannot read/);
  });

  it('is a dry run by default and writes only with write: true', async () => {
    const file = join(dir, 'app.ts');
    const before = `import { driver } from 'driver.js';\nconst t = driver({});\nt.drive();\n`;
    await writeFile(file, before);

    const dry = await runCodemod({ source: 'driver.js', paths: [file] });
    expect(dry.written).toBe(false);
    expect(dry.filesChanged).toBe(1);
    expect(await readFile(file, 'utf8')).toBe(before); // untouched
    expect(formatCodemodReport(dry)).toMatch(/dry run/);

    const applied = await runCodemod({ source: 'driver.js', paths: [file], write: true });
    expect(applied.written).toBe(true);
    const after = await readFile(file, 'utf8');
    expect(after).toContain('new WalkLoomEngine({})');
    expect(after).toContain('t.start();');

    // Running it again on converted code finds nothing left to do.
    const again = await runCodemod({ source: 'driver.js', paths: [file], write: true });
    expect(again.filesChanged).toBe(0);
  });

  it('says so plainly when the library is not used', async () => {
    await writeFile(join(dir, 'clean.ts'), 'export const x = 1;\n');
    const report = await runCodemod({ source: 'shepherd.js', paths: [dir] });
    expect(report.filesChanged).toBe(0);
    expect(formatCodemodReport(report)).toMatch(/No shepherd\.js usage found/);
  });
});

// ═════════════════════════════════════════════════════════
//  Through the CLI
// ═════════════════════════════════════════════════════════

describe('CLI wiring', () => {
  const out: string[] = [];
  const err: string[] = [];
  const cli = (...args: string[]) => {
    out.length = 0;
    err.length = 0;
    return run(
      args,
      (m) => out.push(m),
      (m) => err.push(m),
    );
  };

  it('migrate --from appcues writes a tour file', async () => {
    const input = join(dir, 'flow.json');
    const output = join(dir, 'tour.ts');
    await writeFile(input, JSON.stringify(APPCUES_FLOW));
    // Exit 2: the flow had audience rules and a redirect step to deal with.
    expect(await cli('migrate', '--from', 'appcues', input, '--out', output, '--no-config')).toBe(
      2,
    );
    const code = await readFile(output, 'utf8');
    expect(code).toContain('new-user-onboarding');
    expect(out.join(String.fromCharCode(10))).toMatch(/TODO/);
  });

  it('codemod reports a dry run, then applies with --write', async () => {
    const file = join(dir, 'app.ts');
    await writeFile(
      file,
      ["import { driver } from 'driver.js';", 'const t = driver({});', 't.drive();', ''].join('\n'),
    );
    expect(await cli('codemod', '--from', 'driver.js', file, '--no-config')).toBe(2);
    expect(out.join(String.fromCharCode(10))).toMatch(/would change/);
    expect(await readFile(file, 'utf8')).toContain("from 'driver.js'");

    await cli('codemod', '--from', 'driver.js', file, '--write', '--no-config');
    expect(await readFile(file, 'utf8')).toContain('new WalkLoomEngine({})');
  });

  it('codemod needs a known --from and lists both commands in help', async () => {
    expect(await cli('codemod', '--no-config')).toBe(1);
    expect(err.join(' ')).toMatch(/codemod needs --from/);
    expect(await cli('codemod', '--from', 'nope', '--no-config')).toBe(1);
    await cli('--help');
    expect(out.join(' ')).toContain('walkloom codemod --from');
    expect(out.join(' ')).toContain('appcues');
  });
});
