import { readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { extname, join } from 'node:path';
import type TS from 'typescript';

/**
 * Framework-specific codemods: rewrite the *call sites* a config migration
 * cannot touch (`walkloom migrate` converts the tour data; this converts the
 * code around it).
 *
 * Edits are driven by the TypeScript AST, not by text matching, and a method
 * is only renamed when its receiver can be traced back to the migrated
 * constructor — so an unrelated `queue.next()` is left alone. Anything that
 * has no mechanical equivalent is reported with its line number instead of
 * being rewritten into something that merely compiles.
 */

export type CodemodSource = 'driver.js' | 'intro.js' | 'shepherd.js' | 'react-joyride';

export const CODEMOD_SOURCES: readonly CodemodSource[] = [
  'driver.js',
  'intro.js',
  'shepherd.js',
  'react-joyride',
];

const EXTENSIONS = new Set(['.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.mts', '.cts']);
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage', '.git', '.next', 'out']);

export interface CodemodFile {
  file: string;
  /** Source after the edits (identical to the input when nothing applied). */
  output: string;
  changed: boolean;
  /** One line per applied edit, with the line number. */
  notes: string[];
  /** Things a codemod must not guess at, with line numbers. */
  manual: string[];
}

export interface CodemodReport {
  source: CodemodSource;
  files: CodemodFile[];
  filesScanned: number;
  filesChanged: number;
  edits: number;
  manual: number;
  /** False for a dry run (the default). */
  written: boolean;
}

interface Edit {
  start: number;
  end: number;
  text: string;
  note: string;
}

/** The repo's own TypeScript, or the host project's; required for parsing. */
function loadTypeScript(): typeof TS {
  for (const from of [import.meta.url, `file://${process.cwd()}/`]) {
    try {
      return createRequire(from)('typescript') as typeof TS;
    } catch {
      // try the next location
    }
  }
  throw new Error(
    'Codemods need TypeScript to parse your source. Install it with `npm i -D typescript`.',
  );
}

/** What each library's entry points and methods become. */
interface Recipe {
  /** Module specifiers that identify the library. */
  modules: (spec: string) => boolean;
  /** Stylesheet imports the library needed and WalkLoom does not. */
  styles: (spec: string) => boolean;
  /** Replacement import block. */
  imports: string;
  /** Names imported from the library that become a WalkLoom constructor. */
  entry: (text: string) => boolean;
  /** `expr` → replacement text for a recognised constructor call. */
  construct: string;
  /** Method renames on a traced receiver. */
  rename: Record<string, string>;
  /** Methods with no mechanical equivalent → reported. */
  manual: Record<string, string>;
}

const RECIPES: Record<CodemodSource, Recipe> = {
  'driver.js': {
    modules: (s) =>
      s === 'driver.js' || s === 'driver.js/dist/driver.js.css' || s.startsWith('driver.js/'),
    styles: (s) => s.includes('.css'),
    imports:
      "import { WalkLoomEngine } from '@walkloom/core';\nimport { WalkLoomUI } from '@walkloom/ui';",
    entry: (t) => t === 'driver' || t === 'Driver',
    construct: 'new WalkLoomEngine',
    rename: {
      drive: 'start',
      moveNext: 'next',
      movePrevious: 'prev',
      moveTo: 'goTo',
      destroy: 'destroy',
    },
    manual: {
      highlight: 'one-off highlight() is not in WalkLoom yet — use a one-step tour',
      refresh: 'refresh() has no equivalent yet; the spotlight already tracks its target',
      hasNextStep: 'check `engine.progress` instead',
      hasPreviousStep: 'check `engine.progress` instead',
      isActive: 'use `engine.isActive`',
      getActiveStep: 'use `engine.currentStep`',
    },
  },
  'intro.js': {
    modules: (s) => s === 'intro.js' || s.startsWith('intro.js/'),
    styles: (s) => s.includes('.css'),
    imports:
      "import { WalkLoomEngine } from '@walkloom/core';\nimport { WalkLoomUI } from '@walkloom/ui';",
    entry: (t) => t === 'introJs' || t === 'IntroJs',
    construct: 'new WalkLoomEngine',
    rename: {
      nextStep: 'next',
      previousStep: 'prev',
      goToStep: 'goTo',
      goToStepNumber: 'goTo',
      exit: 'skip',
    },
    manual: {
      setOptions: 'move setOptions({...}) into the WalkLoomEngine constructor config',
      setOption: 'move setOption() into the WalkLoomEngine constructor config',
      addStep: 'move addStep()/addSteps() into the `steps` array of the config',
      addSteps: 'move addStep()/addSteps() into the `steps` array of the config',
      onchange: 'use engine.on("step:show", …)',
      oncomplete: 'use engine.on("tour:complete", …)',
      onexit: 'use engine.on("tour:skip", …)',
      onbeforechange: 'use onBeforeStepChange in the config',
      refresh: 'not needed: positioning updates on scroll, resize and mutation',
    },
  },
  'shepherd.js': {
    modules: (s) => s === 'shepherd.js' || s.startsWith('shepherd.js/'),
    styles: (s) => s.includes('.css'),
    imports:
      "import { WalkLoomEngine } from '@walkloom/core';\nimport { WalkLoomUI } from '@walkloom/ui';",
    entry: (t) => t === 'Shepherd' || t === 'Shepherd.Tour',
    construct: 'new WalkLoomEngine',
    rename: {
      back: 'prev',
      cancel: 'skip',
      show: 'goTo',
      start: 'start',
      next: 'next',
      complete: 'complete',
    },
    manual: {
      addStep: 'move addStep({...}) into the `steps` array of the config',
      addSteps: 'move addSteps([...]) into the `steps` array of the config',
      removeStep: 'build the step list conditionally, or use a step `when` condition',
      getById: 'use engine.getState().steps',
      getCurrentStep: 'use engine.currentStep',
    },
  },
  'react-joyride': {
    modules: (s) => s === 'react-joyride',
    styles: () => false,
    imports: "import { Tour, useTour } from '@walkloom/react';",
    entry: () => false,
    construct: '',
    rename: {},
    manual: {},
  },
};

/** `<Joyride>` props that do not carry over as-is. */
const JOYRIDE_PROPS: Record<string, string> = {
  run: 'drop `run` and start the tour with `useTour(id).start()`',
  continuous: 'drop `continuous`: WalkLoom tours are continuous by default',
  callback: 'replace `callback` with `useTourEvent()` or the `onStepChange` prop',
  styles: 'replace `styles` with a WalkLoom theme or experience pack',
  stepIndex: 'drive the step with `useTour(id).goTo(index)`',
  showProgress: 'set `showProgress` on each step instead',
  showSkipButton: 'set `canSkip` on each step instead',
  disableOverlay: 'set `spotlight: false` / `overlay` options on the tour',
  disableOverlayClose: 'set `behavior.overlayClickBehavior` on the tour',
  spotlightClicks: 'set `behavior.allowInteractionWithHighlighted`',
  scrollToFirstStep: 'set `behavior.scrollBehavior`',
  locale: 'use the tour `locale.strings` config',
  tooltipComponent: 'use a step `render` function or `WalkLoomUIConfig.render`',
  beaconComponent: 'use a `beacon` step type',
  floaterProps: 'use the step `position` config',
};

/** Applies edits back-to-front so earlier offsets stay valid. */
function applyEdits(code: string, edits: Edit[]): string {
  const sorted = [...edits].sort((a, b) => b.start - a.start);
  let out = code;
  let lastStart = Infinity;
  for (const e of sorted) {
    if (e.end > lastStart) continue; // overlapping edit: keep the outer one
    out = out.slice(0, e.start) + e.text + out.slice(e.end);
    lastStart = e.start;
  }
  return out;
}

/** Transforms one file's source. Pure, so it is unit-testable without disk IO. */
export function codemodSource(
  source: CodemodSource,
  code: string,
  file = 'input.tsx',
): CodemodFile {
  const ts = loadTypeScript();
  const recipe = RECIPES[source];
  const sf = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const importEdits: Edit[] = [];
  const edits: Edit[] = [];
  const manual: string[] = [];
  /** The first walk only traces receivers; the second produces the edits. */
  let collecting = false;
  const addEdit = (edit: Edit) => {
    if (collecting) edits.push(edit);
  };
  const addManual = (message: string) => {
    if (collecting) manual.push(message);
  };
  const line = (pos: number) => sf.getLineAndCharacterOfPosition(pos).line + 1;
  const at = (pos: number, message: string) => `${file}:${line(pos)} ${message}`;

  /** Receivers traced to the migrated constructor, by source text. */
  const traced = new Set<string>();
  /** Local names bound to the library's entry point. */
  const entryNames = new Set<string>();
  /** Local name of the react-joyride default import. */
  let joyrideName: string | null = null;
  let importedStyles = 0;

  // ── Pass 1: imports ──────────────────────────────────
  for (const stmt of sf.statements) {
    if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
    const spec = stmt.moduleSpecifier.text;
    if (!recipe.modules(spec)) continue;

    if (recipe.styles(spec)) {
      importedStyles++;
      importEdits.push({
        start: stmt.getStart(sf),
        end: stmt.end,
        text: '',
        note: at(stmt.getStart(sf), `removed stylesheet import "${spec}"`),
      });
      continue;
    }

    const clause = stmt.importClause;
    if (clause?.name) {
      const local = clause.name.text;
      if (source === 'react-joyride') joyrideName = local;
      else entryNames.add(local);
    }
    if (clause?.namedBindings && ts.isNamedImports(clause.namedBindings)) {
      for (const el of clause.namedBindings.elements) {
        const imported = (el.propertyName ?? el.name).text;
        if (recipe.entry(imported)) entryNames.add(el.name.text);
        else if (source === 'react-joyride' && /^(STATUS|ACTIONS|EVENTS|LIFECYCLE)$/.test(imported))
          manual.push(
            at(
              el.getStart(sf),
              `\`${imported}\` has no equivalent: compare WalkLoom event names instead`,
            ),
          );
        else if (!/^(CallBackProps|Step|Props|Styles|TooltipRenderProps)$/.test(imported))
          manual.push(
            at(el.getStart(sf), `\`${imported}\` imported from ${spec} — no direct equivalent`),
          );
      }
    }
    if (clause?.namedBindings && ts.isNamespaceImport(clause.namedBindings)) {
      entryNames.add(clause.namedBindings.name.text);
    }
    importEdits.push({
      start: stmt.getStart(sf),
      end: stmt.end,
      text: recipe.imports,
      note: at(stmt.getStart(sf), `rewrote import from "${spec}"`),
    });
  }
  if (importedStyles) {
    manual.push(`${file} WalkLoom injects its own styles; no stylesheet import is needed`);
  }

  // ── Pass 2: call sites ───────────────────────────────
  const isEntryCall = (expr: TS.Expression): boolean => {
    if (ts.isIdentifier(expr)) return entryNames.has(expr.text);
    if (ts.isPropertyAccessExpression(expr)) {
      // Shepherd.Tour, introJs.something
      const root = expr.expression;
      return ts.isIdentifier(root) && entryNames.has(root.text);
    }
    return false;
  };
  /** True when this expression evaluates to a migrated engine. */
  const isTraced = (expr: TS.Expression): boolean => {
    const text = expr.getText(sf);
    if (traced.has(text)) return true;
    if (ts.isNewExpression(expr) || ts.isCallExpression(expr)) return isEntryCall(expr.expression);
    // Chained: engine.start().then(...) / introJs().setOptions({}).start()
    if (ts.isCallExpression(expr) && ts.isPropertyAccessExpression(expr.expression))
      return isTraced(expr.expression.expression);
    if (ts.isPropertyAccessExpression(expr)) return isTraced(expr.expression);
    return false;
  };

  const visit = (node: TS.Node): void => {
    // const d = new Driver(...) / introJs() → trace the binding
    if (ts.isVariableDeclaration(node) && node.initializer && node.name) {
      if (isTraced(node.initializer)) traced.add(node.name.getText(sf));
    }
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      isTraced(node.right)
    ) {
      traced.add(node.left.getText(sf));
    }

    // Constructor calls
    if (
      (ts.isNewExpression(node) || ts.isCallExpression(node)) &&
      recipe.construct &&
      isEntryCall(node.expression)
    ) {
      const start = node.getStart(sf);
      // Replace the callee only, so the argument list carries over untouched.
      const end = node.expression.end;
      addEdit({
        start,
        end,
        text: recipe.construct,
        note: at(start, `${node.expression.getText(sf)}(…) → ${recipe.construct}(…)`),
      });
      if (ts.isCallExpression(node) && node.arguments.length === 0) {
        addManual(at(start, 'WalkLoomEngine needs a config with `steps`'));
      }
    }

    // Method calls on a traced receiver
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const method = node.expression.name.text;
      const receiver = node.expression.expression;
      if (isTraced(receiver)) {
        const to = recipe.rename[method];
        if (to && to !== method) {
          const nameNode = node.expression.name;
          addEdit({
            start: nameNode.getStart(sf),
            end: nameNode.end,
            text: to,
            note: at(nameNode.getStart(sf), `.${method}() → .${to}()`),
          });
        } else if (recipe.manual[method]) {
          addManual(at(node.getStart(sf), `.${method}(): ${recipe.manual[method]}`));
        }
      }
    }

    // Property reads that need a hand (driver.js `driver.isActive`)
    if (ts.isPropertyAccessExpression(node) && !ts.isCallExpression(node.parent)) {
      const name = node.name.text;
      if (recipe.manual[name] && isTraced(node.expression)) {
        addManual(at(node.getStart(sf), `.${name}: ${recipe.manual[name]}`));
      }
    }

    // ── react-joyride JSX ──
    if (joyrideName && (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node))) {
      const tag = node.tagName.getText(sf);
      if (tag === joyrideName) {
        addEdit({
          start: node.tagName.getStart(sf),
          end: node.tagName.end,
          text: 'Tour',
          note: at(node.tagName.getStart(sf), `<${tag}> → <Tour>`),
        });
        let hasId = false;
        for (const attr of node.attributes.properties) {
          if (!ts.isJsxAttribute(attr)) {
            addManual(at(attr.getStart(sf), 'spread props on <Tour> — check each one by hand'));
            continue;
          }
          const name = attr.name.getText(sf);
          if (name === 'id') hasId = true;
          const advice = JOYRIDE_PROPS[name];
          if (!advice) continue;
          // Drop the prop and say what to do instead, rather than silently keeping
          // a prop <Tour> does not understand.
          const start = attr.getStart(sf);
          addEdit({ start, end: attr.end, text: '', note: at(start, `removed \`${name}\``) });
          addManual(at(start, `\`${name}\`: ${advice}`));
        }
        if (!hasId) {
          const pos = node.tagName.end;
          addEdit({
            start: pos,
            end: pos,
            text: ' id="migrated-tour"',
            note: at(pos, 'added the required `id` prop'),
          });
        }
      }
    }
    if (joyrideName && ts.isJsxClosingElement(node) && node.tagName.getText(sf) === joyrideName) {
      addEdit({
        start: node.tagName.getStart(sf),
        end: node.tagName.end,
        text: 'Tour',
        note: at(node.tagName.getStart(sf), '</Joyride> → </Tour>'),
      });
    }

    ts.forEachChild(node, visit);
  };
  // Two walks: the first only traces receivers, so a variable assigned further
  // down the file is still recognised; the second produces the edits.
  ts.forEachChild(sf, visit);
  collecting = true;
  ts.forEachChild(sf, visit);

  const all = [...importEdits, ...edits];
  const output = applyEdits(code, all);
  return {
    file,
    output,
    changed: output !== code,
    notes: [...new Set(all.map((e) => e.note))],
    manual: [...new Set(manual)],
  };
}

/** Collects source files from explicit paths and directories. */
export async function collectSourceFiles(paths: string[]): Promise<string[]> {
  const out: string[] = [];
  const walk = async (path: string, depth: number): Promise<void> => {
    let info;
    try {
      info = await stat(path);
    } catch {
      throw new Error(`Cannot read ${path}`);
    }
    if (info.isFile()) {
      if (EXTENSIONS.has(extname(path))) out.push(path);
      return;
    }
    if (!info.isDirectory() || depth > 12) return;
    for (const entry of await readdir(path, { withFileTypes: true })) {
      if (entry.isDirectory() && SKIP_DIRS.has(entry.name)) continue;
      if (entry.name.startsWith('.') && entry.isDirectory()) continue;
      await walk(join(path, entry.name), depth + 1);
    }
  };
  for (const p of paths) await walk(p, 0);
  return [...new Set(out)].sort();
}

export async function runCodemod(options: {
  source: CodemodSource;
  paths: string[];
  /** Write the changes back. Default false: report only. */
  write?: boolean;
}): Promise<CodemodReport> {
  const files = await collectSourceFiles(options.paths);
  const results: CodemodFile[] = [];
  for (const file of files) {
    const code = await readFile(file, 'utf8');
    const result = codemodSource(options.source, code, file);
    if (!result.changed && !result.manual.length) continue;
    if (result.changed && options.write) await writeFile(file, result.output);
    results.push(result);
  }
  return {
    source: options.source,
    files: results,
    filesScanned: files.length,
    filesChanged: results.filter((r) => r.changed).length,
    edits: results.reduce((n, r) => n + r.notes.length, 0),
    manual: results.reduce((n, r) => n + r.manual.length, 0),
    written: !!options.write,
  };
}

export function formatCodemodReport(report: CodemodReport): string {
  const lines = [
    `Codemod from ${report.source}: ${report.filesChanged} of ${report.filesScanned} file(s) ` +
      `${report.written ? 'changed' : 'would change'}, ${report.edits} edit(s)`,
    '',
  ];
  for (const file of report.files) {
    lines.push(file.changed ? `${file.file}` : `${file.file} (no automatic change)`);
    for (const note of file.notes) lines.push(`  EDIT  ${note}`);
    for (const m of file.manual) lines.push(`  TODO  ${m}`);
    lines.push('');
  }
  if (!report.files.length) lines.push(`No ${report.source} usage found.`, '');
  if (!report.written && report.filesChanged) {
    lines.push('This was a dry run. Re-run with --write to apply the edits.');
  }
  if (report.manual) {
    lines.push(`${report.manual} item(s) need a hand — see the TODO lines above.`);
  }
  return lines.join('\n');
}
