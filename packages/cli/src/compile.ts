import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import type { StepConfig, WalkLoomConfig } from '@walkloom/core';
import {
  compileThresholdsToTree,
  type AIProvider,
  type DecisionThresholds,
  type DecisionTreeNode,
  type GeneratedContent,
} from '@walkloom/ai';
import {
  Glossary,
  TourTranslator,
  TranslationMemory,
  type GlossaryEntry,
  type TranslationMemoryEntry,
} from '@walkloom/ai/localization';
import type { CheckBrowser } from './check';
import { CAPTURE_DOM_PROBE } from './generate';

export interface CompileOptions {
  files: string[];
  outDir: string;
  provider: AIProvider;
  /** Cache of generated content keyed by step input hash (default `<outDir>/.walkloom-cache.json`). */
  cacheFile?: string;
  tone?: 'friendly' | 'professional' | 'casual' | 'technical' | 'playful' | 'concise';
  language?: string;
  /** Optional target locales for build-time AI translation (e.g. `['es', 'fr']`). */
  locales?: string[];
  /** Optional glossary entries applied during translation. */
  glossary?: GlossaryEntry[];
  /** Optional translation memory JSON path (read and updated on compile). */
  translationMemoryFile?: string;
  /** Optional live app URL + Playwright launcher to resolve `aiTarget` at build time. */
  url?: string;
  launch?: () => Promise<CheckBrowser>;
  /** Minimum AI targeting confidence to bake a fallback selector (default 0.7). */
  minConfidence?: number;
  /** Max concurrent AI requests per tour file (default 4). */
  concurrency?: number;
  /** Emit `.map` Source Map v3 files linking compiled steps back to source configs. */
  sourcemap?: boolean;
  /** Embed compiled offline adaptive decision tree in compiled output. */
  compileAdaptive?: boolean;
  adaptiveThresholds?: DecisionThresholds;
}

export interface CompileReport {
  files: number;
  generated: number;
  cached: number;
  untouched: number;
}

export interface CompileStepEntry {
  file: string;
  stepIndex: number;
  stepId: string;
  copyAction: 'untouched' | 'generated' | 'cached';
  targetAction?: 'resolved' | 'skipped' | 'unresolved';
  confidence?: number;
  sourceLine?: number;
}

export interface DetailedCompileReport extends CompileReport {
  translated: number;
  targetsResolved: number;
  sourcemaps: string[];
  entries: CompileStepEntry[];
}

type Cache = Record<string, GeneratedContent>;

const IGNORE_DIRS = new Set(['node_modules', '.git', 'dist', '.turbo']);

function globToRegex(pattern: string): RegExp {
  const normalized = pattern.replace(/\\/g, '/');
  let re = '^';
  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i]!;
    if (ch === '*' && normalized[i + 1] === '*') {
      re += '.*';
      i += normalized[i + 2] === '/' ? 2 : 1;
    } else if (ch === '*') {
      re += '[^/]*';
    } else if (ch === '?') {
      re += '[^/]';
    } else {
      re += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`${re}$`);
}

async function walkDir(dir: string, out: string[]): Promise<void> {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (IGNORE_DIRS.has(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      await walkDir(full, out);
    } else if (
      entry.isFile() &&
      entry.name.endsWith('.json') &&
      !entry.name.startsWith('.') &&
      !entry.name.endsWith('.compiled.json')
    ) {
      out.push(full);
    }
  }
}

/**
 * Expands file paths, directories (recursive `*.json`), and simple globs
 * (`tours/*.json`, `**\/*.tour.json`) into deduplicated file paths.
 */
export async function scanTourFiles(inputs: string[]): Promise<string[]> {
  const found = new Set<string>();

  for (const input of inputs) {
    if (/[*?]/.test(input)) {
      const base = input.split(/[*?]/)[0]!.replace(/[\\/][^\\/]*$/, '') || '.';
      const all: string[] = [];
      try {
        await walkDir(resolve(base), all);
      } catch {
        continue;
      }
      const rx = globToRegex(resolve(input));
      for (const file of all) {
        if (rx.test(file.replace(/\\/g, '/'))) found.add(file);
      }
      continue;
    }

    try {
      const st = await stat(input);
      if (st.isDirectory()) {
        const all: string[] = [];
        await walkDir(input, all);
        for (const f of all) found.add(f);
      } else {
        found.add(input);
      }
    } catch {
      found.add(input); // preserve explicit path so read errors surface clearly
    }
  }

  return Array.from(found);
}

function isInside(path: string, dir: string): boolean {
  return path.startsWith(dir.endsWith(sep) ? dir : dir + sep);
}

/**
 * Scans inputs, then drops files compile itself owns (cache, translation memory,
 * and previous output when `--out` sits inside a scanned dir, e.g.
 * `compile tours --out tours/compiled`). Fails before any API spend if two
 * inputs would write the same output file.
 */
async function resolveInputs(options: CompileOptions, cacheFile: string): Promise<string[]> {
  const outRoot = resolve(options.outDir);
  const owned = new Set([resolve(cacheFile)]);
  if (options.translationMemoryFile) owned.add(resolve(options.translationMemoryFile));
  const outNested = options.files.some((input) => {
    const base = resolve(input.split(/[*?]/)[0] || '.');
    return outRoot !== base && isInside(outRoot, base);
  });

  const files = (await scanTourFiles(options.files)).filter((f) => {
    const abs = resolve(f);
    return !owned.has(abs) && !(outNested && isInside(abs, outRoot));
  });

  const outputs = new Map<string, string>();
  for (const f of files) {
    const out = join(options.outDir, basename(f));
    const prev = outputs.get(out);
    if (prev) {
      throw new Error(
        `${prev} and ${f} would both compile to ${out}. Rename one or compile them separately.`,
      );
    }
    outputs.set(out, f);
  }
  return files;
}

function stepKey(step: StepConfig, tone: string | undefined, language: string | undefined): string {
  const input = JSON.stringify({
    target: step.target,
    title: step.title,
    content: step.content,
    type: step.type,
    tone,
    language,
  });
  return createHash('sha256').update(input).digest('hex').slice(0, 16);
}

function describeTarget(target: StepConfig['target']): string | undefined {
  if (target === undefined) return undefined;
  if (typeof target === 'string') return `element marked data-tour="${target}"`;
  return target.aiTarget ?? target.text ?? target.selector ?? target.tour ?? target.testId;
}

/**
 * Ordered `map` with at most `limit` tasks in flight. Stops handing out new
 * items after the first failure so a bad step doesn't keep spending API calls.
 */
async function mapPool<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  let failed = false;
  const worker = async () => {
    while (!failed && next < items.length) {
      const i = next++;
      try {
        out[i] = await fn(items[i]!, i);
      } catch (e) {
        failed = true;
        throw e;
      }
    }
  };
  const n = Math.min(Math.max(1, limit), items.length);
  await Promise.all(Array.from({ length: n }, worker));
  return out;
}

async function readJSON<T>(file: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

const VLQ_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function encodeVLQ(value: number): string {
  let vlq = value < 0 ? (-value << 1) + 1 : value << 1;
  let out = '';
  do {
    let digit = vlq & 31;
    vlq >>>= 5;
    if (vlq > 0) digit |= 32;
    out += VLQ_CHARS[digit];
  } while (vlq > 0);
  return out;
}

function findStepLines(jsonText: string, stepCount: number): number[] {
  const lines = jsonText.split('\n');
  const startLine = lines.findIndex((l) => /"steps"\s*:/.test(l));
  const out: number[] = [];
  let depth = 0;
  let inArray = false;
  // Skip string contents: step copy like "Press }" must not shift brace depth.
  let inString = false;
  let escaped = false;

  for (let i = Math.max(0, startLine); i < lines.length && out.length < stepCount; i++) {
    const line = lines[i]!;
    for (const ch of line) {
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') {
        inString = true;
      } else if (ch === '[' && depth === 0) {
        inArray = true;
      } else if (inArray && ch === '{') {
        if (depth === 0) out.push(i + 1);
        depth++;
      } else if (inArray && ch === '}') {
        depth = Math.max(0, depth - 1);
      }
    }
  }
  return out;
}

function buildSourceMap(
  sourcePath: string,
  sourceText: string,
  compiledPath: string,
  compiledText: string,
  entries: CompileStepEntry[],
): string {
  const srcLines = findStepLines(sourceText, entries.length);
  const dstLines = findStepLines(compiledText, entries.length);

  const compiledLineCount = compiledText.split('\n').length;
  const lineMap = new Map<number, number>();
  const stepMeta: Array<{
    stepIndex: number;
    stepId: string;
    sourceLine: number;
    compiledLine: number;
    copyAction: string;
    confidence?: number;
  }> = [];

  entries.forEach((entry, idx) => {
    const srcLine = srcLines[idx] ?? 1;
    const dstLine = dstLines[idx] ?? 1;
    entry.sourceLine = srcLine;
    lineMap.set(dstLine - 1, srcLine - 1);
    stepMeta.push({
      stepIndex: entry.stepIndex,
      stepId: entry.stepId,
      sourceLine: srcLine,
      compiledLine: dstLine,
      copyAction: entry.copyAction,
      ...(entry.confidence !== undefined ? { confidence: entry.confidence } : {}),
    });
  });

  let prevSrcLine = 0;
  const mappings: string[] = [];
  for (let line = 0; line < compiledLineCount; line++) {
    const srcLine = lineMap.get(line);
    if (srcLine === undefined) {
      mappings.push('');
    } else {
      const dSrcLine = srcLine - prevSrcLine;
      prevSrcLine = srcLine;
      mappings.push(`${encodeVLQ(0)}${encodeVLQ(0)}${encodeVLQ(dSrcLine)}${encodeVLQ(0)}`);
    }
  }

  return (
    JSON.stringify(
      {
        version: 3,
        file: basename(compiledPath),
        sources: [relative(dirname(compiledPath), sourcePath).replace(/\\/g, '/')],
        sourcesContent: [sourceText],
        names: [],
        mappings: mappings.join(';'),
        x_walkloom_steps: stepMeta,
      },
      null,
      2,
    ) + '\n'
  );
}

/**
 * Full build-time AI compiler: fills missing step copy, optionally resolves
 * `aiTarget` selectors against a live URL, pre-translates locales, embeds an
 * offline adaptive decision tree, and writes Source Map v3 `.map` files.
 */
export async function compileToursWithReport(
  options: CompileOptions,
): Promise<DetailedCompileReport> {
  const cacheFile = options.cacheFile ?? join(options.outDir, '.walkloom-cache.json');
  const files = await resolveInputs(options, cacheFile);
  const cache = await readJSON<Cache>(cacheFile, {});
  const used: Cache = {};
  const report: DetailedCompileReport = {
    files: 0,
    generated: 0,
    cached: 0,
    untouched: 0,
    translated: 0,
    targetsResolved: 0,
    sourcemaps: [],
    entries: [],
  };

  let browser: CheckBrowser | null = null;
  let capturedDom: string | null = null;
  if (options.url && options.launch) {
    browser = await options.launch();
    try {
      const page = await browser.newPage();
      try {
        await page.goto(options.url, { waitUntil: 'load' });
        capturedDom = await page.evaluate(CAPTURE_DOM_PROBE, undefined as unknown as undefined);
      } finally {
        await page.close();
      }
    } finally {
      await browser.close();
    }
  }

  let translator: TourTranslator | null = null;
  let tm: TranslationMemory | null = null;
  if (options.locales && options.locales.length > 0) {
    const tmRows = options.translationMemoryFile
      ? await readJSON<TranslationMemoryEntry[]>(options.translationMemoryFile, [])
      : [];
    tm = TranslationMemory.importJSON(tmRows);
    const glossary = new Glossary(options.glossary ?? []);
    translator = new TourTranslator(options.provider, { tm, glossary });
  }

  const adaptiveTree: DecisionTreeNode | undefined = options.compileAdaptive
    ? compileThresholdsToTree(options.adaptiveThresholds)
    : undefined;
  const minConf = options.minConfidence ?? 0.7;
  const concurrency = options.concurrency ?? 4;
  const inFlight = new Map<string, Promise<GeneratedContent>>();

  for (const file of files) {
    const sourceText = await readFile(file, 'utf8');
    const tour = JSON.parse(sourceText) as WalkLoomConfig & {
      compiledAdaptiveTree?: DecisionTreeNode;
    };
    if (!Array.isArray(tour.steps)) throw new Error(`${file}: "steps" must be an array`);

    const fileEntries: CompileStepEntry[] = [];
    const steps: StepConfig[] = [];

    const processStep = async (step: StepConfig, stepIndex: number) => {
      const stepId = step.id ?? `step-${stepIndex}`;
      let nextStep = { ...step };
      let copyAction: CompileStepEntry['copyAction'] = 'untouched';

      if (nextStep.title && nextStep.content) {
        report.untouched++;
      } else {
        const key = stepKey(nextStep, options.tone, options.language);
        let generated = cache[key];
        if (generated) {
          report.cached++;
          copyAction = 'cached';
        } else {
          // Identical steps (common across tours) share one in-flight request.
          let request = inFlight.get(key);
          if (request) {
            report.cached++;
            copyAction = 'cached';
          } else {
            request = options.provider.generateContent({
              stepTitle: nextStep.title,
              elementDescription: describeTarget(nextStep.target),
              tone: options.tone,
              language: options.language,
            });
            inFlight.set(key, request);
            report.generated++;
            copyAction = 'generated';
          }
          generated = await request;
        }
        used[key] = generated;
        nextStep = {
          ...nextStep,
          title: nextStep.title ?? generated.title,
          content: nextStep.content ?? generated.content,
        };
      }

      let targetAction: CompileStepEntry['targetAction'];
      let confidence: number | undefined;
      if (
        capturedDom &&
        typeof nextStep.target === 'object' &&
        nextStep.target?.aiTarget &&
        !nextStep.target.selector
      ) {
        const match = await options.provider.findElement(nextStep.target.aiTarget, capturedDom);
        confidence = match.confidence;
        if (match.selector && match.confidence >= minConf) {
          nextStep = {
            ...nextStep,
            target: { ...nextStep.target, selector: match.selector },
          };
          targetAction = 'resolved';
          report.targetsResolved++;
        } else {
          targetAction = 'unresolved';
        }
      }

      const entry: CompileStepEntry = {
        file,
        stepIndex,
        stepId,
        copyAction,
        ...(targetAction ? { targetAction } : {}),
        ...(confidence !== undefined ? { confidence } : {}),
      };
      return { step: nextStep, entry };
    };

    // AI calls dominate compile time; run them concurrently, keeping step order.
    for (const r of await mapPool(tour.steps, concurrency, processStep)) {
      steps.push(r.step);
      fileEntries.push(r.entry);
      report.entries.push(r.entry);
    }

    const compiledConfig: WalkLoomConfig & { compiledAdaptiveTree?: DecisionTreeNode } = {
      ...tour,
      steps,
      ...(adaptiveTree ? { compiledAdaptiveTree: adaptiveTree } : {}),
    };

    const out = join(options.outDir, basename(file));
    const compiledText = `${JSON.stringify(compiledConfig, null, 2)}\n`;
    await mkdir(dirname(out), { recursive: true });
    await writeFile(out, compiledText);

    if (options.sourcemap) {
      const mapPath = `${out}.map`;
      await writeFile(mapPath, buildSourceMap(file, sourceText, out, compiledText, fileEntries));
      report.sourcemaps.push(mapPath);
    }

    if (translator && options.locales && options.locales.length > 0) {
      const bundle = await translator.translateTour(compiledConfig, options.locales);
      report.translated += bundle.stats.generated + bundle.stats.tmHits;
      for (const locale of options.locales) {
        const locOut = join(options.outDir, locale, basename(file));
        await mkdir(dirname(locOut), { recursive: true });
        await writeFile(locOut, `${JSON.stringify(bundle.tours[locale], null, 2)}\n`);
      }
    }

    report.files++;
  }

  await mkdir(dirname(cacheFile), { recursive: true });
  await writeFile(cacheFile, `${JSON.stringify(used, null, 2)}\n`);

  if (tm && options.translationMemoryFile) {
    await mkdir(dirname(options.translationMemoryFile), { recursive: true });
    await writeFile(options.translationMemoryFile, `${JSON.stringify(tm.exportJSON(), null, 2)}\n`);
  }

  return report;
}

/**
 * Build-time AI compiler returning the compact summary `{ files, generated, cached, untouched }`.
 * Use `compileToursWithReport()` for step-level confidence scores, translations, and sourcemaps.
 */
export async function compileTours(options: CompileOptions): Promise<CompileReport> {
  const full = await compileToursWithReport(options);
  return {
    files: full.files,
    generated: full.generated,
    cached: full.cached,
    untouched: full.untouched,
  };
}

export function formatCompileReport(report: DetailedCompileReport): string {
  const lines = [
    `Compiled ${report.files} file(s): ${report.generated} generated, ${report.cached} cached, ` +
      `${report.untouched} untouched` +
      (report.targetsResolved ? `, ${report.targetsResolved} target(s) resolved` : '') +
      (report.translated ? `, ${report.translated} translated string(s)` : '') +
      '.',
  ];

  for (const e of report.entries) {
    const conf = e.confidence !== undefined ? ` (confidence ${e.confidence.toFixed(2)})` : '';
    const targetNote = e.targetAction ? ` [target: ${e.targetAction}${conf}]` : '';
    lines.push(`  - ${basename(e.file)}#${e.stepId}: ${e.copyAction}${targetNote}`);
  }
  if (report.sourcemaps.length > 0) {
    lines.push(`Sourcemaps: ${report.sourcemaps.join(', ')}`);
  }
  return lines.join('\n');
}
