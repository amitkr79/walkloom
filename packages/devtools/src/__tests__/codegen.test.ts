import { describe, it, expect } from 'vitest';
import ts from 'typescript';
import type { WalkLoomConfig } from '@walkloom/core';
import { serialize, generateTourCode, pascalCase, CODEGEN_TARGETS } from '../codegen';

/** Evaluates a serialized literal back into a value. */
const evaluate = (code: string): unknown => new Function(`return (${code});`)();

/** Syntax errors only (no type checking): does the generated file parse? */
function syntaxErrors(code: string, fileName: string): string[] {
  const out = ts.transpileModule(code, {
    fileName,
    reportDiagnostics: true,
    compilerOptions: { jsx: ts.JsxEmit.Preserve, module: ts.ModuleKind.ESNext },
  });
  return (out.diagnostics ?? []).map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'));
}

/** The contents of the first `<script>` block of an SFC. */
function scriptBlock(code: string): string {
  return /<script[^>]*>([\s\S]*?)<\/script>/.exec(code)![1]!;
}

const HOSTILE = `He said "hi" & it's \`${'${'}x}\` </script><script>alert(1)</script> <!--   end`;

const tour: WalkLoomConfig = {
  id: 'new-user onboarding',
  steps: [
    { target: 'nav', title: HOSTILE, content: 'Line 1\nLine 2', placement: 'bottom' },
    {
      target: { selector: '[data-x="1"]', deep: true },
      title: 'Second',
      waitForRemoved: Infinity,
      onShow: () => {},
    },
    { type: 'modal', title: 'Done', data: { 'kebab-key': 1, __proto__: 2, ok: [1, 2, 3] } },
  ],
  behavior: { targetTimeout: 3000 },
};

describe('serialize', () => {
  it('round-trips through evaluation, including JS-only literals', () => {
    const value = {
      s: HOSTILE,
      n: [1, -0, NaN, Infinity, -Infinity, 1e21],
      big: 10n,
      re: /a\/b/gi,
      date: new Date('2026-01-02T03:04:05.000Z'),
      nested: { 'a-b': { c: [null, true, false, ''] } },
    };
    const { code, skipped } = serialize(value);
    expect(skipped).toEqual([]);
    const back = evaluate(code) as typeof value;
    expect(back.s).toBe(HOSTILE);
    expect(Object.is(back.n[1], -0)).toBe(true);
    expect(back.n[2]).toBeNaN();
    expect(back.n.slice(3)).toEqual([Infinity, -Infinity, 1e21]);
    expect(back.big).toBe(10n);
    expect(back.re.source).toBe(value.re.source);
    expect(back.re.flags).toBe('gi');
    expect(back.date.getTime()).toBe(value.date.getTime());
    expect(back.nested).toEqual(value.nested);
  });

  it('never lets a string end a <script> block', () => {
    const { code } = serialize({ t: '</script><SCRIPT>x</Script>' });
    expect(code).not.toMatch(/<\/script/i);
    expect((evaluate(code) as { t: string }).t).toBe('</script><SCRIPT>x</Script>');
  });

  it('reports what it cannot write, with paths, instead of dropping it silently', () => {
    const cyclic: Record<string, unknown> = { a: 1 };
    cyclic.self = cyclic;
    const { code, skipped } = serialize({
      steps: [{ onShow: () => {} }],
      el: typeof document !== 'undefined' ? document.createElement('div') : undefined,
      cyclic,
      cls: new (class Foo {})(),
      'odd key': Symbol('x'),
    });
    expect(skipped).toEqual(
      expect.arrayContaining([
        'steps[0].onShow: function',
        'cyclic.self: circular reference',
        'cls: Foo instance',
        '["odd key"]: symbol',
      ]),
    );
    expect(evaluate(code)).toMatchObject({ steps: [{}], cyclic: { a: 1 } });
  });

  it('keeps key order and quotes only keys that need it', () => {
    const { code } = serialize({ b: 1, a: 2, 'x-y': 3, constructor: 4 });
    expect(code).toBe(`{ b: 1, a: 2, "x-y": 3, "constructor": 4 }`);
  });

  it('breaks long structures across lines with stable indentation', () => {
    const { code } = serialize({ list: Array.from({ length: 30 }, (_, i) => `item-${i}`) });
    expect(code.split('\n')[1]).toMatch(/^ {2}list: \[$/);
    expect(evaluate(code)).toEqual({ list: Array.from({ length: 30 }, (_, i) => `item-${i}`) });
  });
});

describe('generateTourCode', () => {
  it('turns ids into valid component names', () => {
    expect(pascalCase('new-user onboarding')).toBe('NewUserOnboarding');
    expect(pascalCase('2fa setup')).toBe('Tour2faSetup');
    expect(pascalCase('!!!')).toBe('Tour');
  });

  for (const target of CODEGEN_TARGETS) {
    for (const typescript of [true, false]) {
      it(`${target} (${typescript ? 'ts' : 'js'}) output parses and carries hostile text safely`, () => {
        const { code, filename, warnings } = generateTourCode(tour, target, { typescript });
        expect(warnings).toContain('steps[1].onShow: function');

        if (target === 'json') {
          const parsed = JSON.parse(code) as WalkLoomConfig;
          expect(parsed.steps[0]!.title).toBe(HOSTILE);
          expect(Object.keys(parsed)[0]).toBe('id');
          return;
        }
        const source = target === 'vue' || target === 'svelte' ? scriptBlock(code) : code;
        // Only one script block: hostile text did not close it early.
        expect(code.match(/<\/script>/g)?.length ?? 0).toBe(source === code ? 0 : 1);
        const parseName = filename.replace(/\.(vue|svelte)$/, typescript ? '.ts' : '.js');
        expect(syntaxErrors(source, parseName)).toEqual([]);
      });
    }
  }

  it('react output names the component after the tour and exports a hook', () => {
    const { code, filename } = generateTourCode(tour, 'react');
    expect(filename).toBe('NewUserOnboardingTour.tsx');
    expect(code).toContain('export function NewUserOnboardingTour()');
    expect(code).toContain(
      'export const useNewUserOnboardingTour = () => useTour("new-user onboarding");',
    );
  });

  it('vanilla config evaluates back to the original data', () => {
    const { code } = generateTourCode(tour, 'vanilla', { typescript: false });
    const literal = /export const config = ([\s\S]*?);\n\nexport const tour/.exec(code)![1]!;
    const back = evaluate(literal) as WalkLoomConfig;
    expect(back.steps[0]!.title).toBe(HOSTILE);
    expect(back.steps[1]!.waitForRemoved).toBe(Infinity);
    expect(back.steps[2]!.data).toEqual({ 'kebab-key': 1, ok: [1, 2, 3] });
  });

  it('json reports values JSON cannot hold', () => {
    const { warnings } = generateTourCode(tour, 'json');
    expect(warnings.some((w) => w.includes('Infinity is not valid JSON'))).toBe(true);
  });
});
