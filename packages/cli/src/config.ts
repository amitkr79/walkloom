import { access, readFile, writeFile, rm, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve, basename } from 'node:path';
import { pathToFileURL } from 'node:url';
import type TS from 'typescript';
import type { ReviewPolicy } from '@walkloom/devtools/review';

/**
 * `walkloom.config.{ts,mts,js,mjs,json}`: project defaults for every command.
 * Command-line flags always win over the file.
 */
export interface WalkLoomCLIConfig {
  /** Tour files or directories used when a command is given none. */
  tours?: string[];
  /** Framework for `init` and default target for `export`. */
  framework?: 'vanilla' | 'react' | 'vue' | 'svelte';
  /** Emit TypeScript from `init`/`export` (default true). */
  typescript?: boolean;
  /** App URL for `check`, `preview`, `generate` and `compile`. */
  url?: string;
  /** AI provider for `generate`/`compile`. */
  provider?: 'claude' | 'gemini' | 'openai';
  compile?: {
    outDir?: string;
    tone?: 'friendly' | 'professional' | 'casual' | 'technical' | 'playful' | 'concise';
    language?: string;
    locales?: string[];
    glossary?: string;
    tm?: string;
    sourcemap?: boolean;
    adaptive?: boolean;
  };
  export?: { outDir?: string };
  check?: { timeout?: number; deep?: boolean; strict?: boolean };
  preview?: { port?: number };
  /** Roles and approval rules for `walkloom review`. */
  review?: ReviewPolicy;
}

/** Identity helper that gives `walkloom.config.ts` type checking and completion. */
export function defineConfig(config: WalkLoomCLIConfig): WalkLoomCLIConfig {
  return config;
}

export const CONFIG_FILES = [
  'walkloom.config.ts',
  'walkloom.config.mts',
  'walkloom.config.js',
  'walkloom.config.mjs',
  'walkloom.config.json',
] as const;

export class ConfigError extends Error {}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/** Walks up from `cwd` and returns the first config file found, or null. */
export async function findConfig(cwd = process.cwd()): Promise<string | null> {
  for (let dir = resolve(cwd); ;) {
    for (const name of CONFIG_FILES) {
      const file = join(dir, name);
      if (await exists(file)) return file;
    }
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/** Imports a TS config by transpiling it with the project's own TypeScript or esbuild. */
async function importTypeScript(file: string): Promise<unknown> {
  const source = await readFile(file, 'utf8');
  // The project's own copy first, then whatever sits next to the CLI.
  const requires = [createRequire(file), createRequire(import.meta.url)];
  const load = (name: string): unknown => {
    for (const r of requires) {
      try {
        return r(name);
      } catch {
        // try the next location
      }
    }
    throw new Error(`${name} not found`);
  };
  let js: string | null = null;
  try {
    const ts = load('typescript') as typeof TS;
    js = ts.transpileModule(source, {
      fileName: file,
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    }).outputText;
  } catch {
    try {
      const esbuild = load('esbuild') as {
        transform(s: string, o: object): Promise<{ code: string }>;
      };
      js = (await esbuild.transform(source, { loader: 'ts', format: 'esm' })).code;
    } catch {
      throw new ConfigError(
        `Cannot load ${basename(file)}: this Node version cannot import TypeScript directly, ` +
          `and neither "typescript" nor "esbuild" is installed. Install one of them, ` +
          `or rename the file to walkloom.config.mjs.`,
      );
    }
  }
  // Written next to the original so its relative imports still resolve.
  const temp = join(dirname(file), `.walkloom.config.${process.pid}.${Date.now()}.mjs`);
  await writeFile(temp, js);
  try {
    return await import(pathToFileURL(temp).href);
  } finally {
    await rm(temp, { force: true });
  }
}

async function importModule(file: string): Promise<unknown> {
  // The mtime query defeats the ESM cache when a watcher reloads an edited file.
  const { mtimeMs } = await stat(file);
  const url = `${pathToFileURL(file).href}?t=${mtimeMs}`;
  if (!/\.m?ts$/.test(file)) return import(url);
  // Node 22.10+ reports whether it can strip types itself; older or flagless
  // runtimes go through the project's TypeScript/esbuild instead.
  const native = (process.features as { typescript?: string | false }).typescript;
  if (native) {
    try {
      return await import(url);
    } catch {
      // Fall back to explicit transpilation if native import rejects the URL or syntax
      // (e.g. Vite/Vitest loader inference on `?t=<mtimeMs>` module URLs).
      return importTypeScript(file);
    }
  }
  return importTypeScript(file);
}

export interface LoadedConfig {
  config: WalkLoomCLIConfig;
  file: string;
  /** Unknown or ill-typed keys; the CLI prints these but keeps going. */
  warnings: string[];
}

export async function loadConfig(file: string): Promise<LoadedConfig> {
  let raw: unknown;
  try {
    raw = file.endsWith('.json')
      ? JSON.parse(await readFile(file, 'utf8'))
      : ((await importModule(file)) as { default?: unknown }).default;
  } catch (e) {
    if (e instanceof ConfigError) throw e;
    throw new ConfigError(`Cannot load ${basename(file)}: ${(e as Error).message}`);
  }
  if (typeof raw === 'function') raw = await (raw as () => unknown)();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ConfigError(`${basename(file)} must export an object (use defineConfig({...})).`);
  }
  return { config: raw as WalkLoomCLIConfig, file, warnings: checkConfig(raw) };
}

/** Expected type per known key; nested sections list their own keys. */
const SCHEMA: Record<string, string | Record<string, string>> = {
  tours: 'string[]',
  framework: 'string',
  typescript: 'boolean',
  url: 'string',
  provider: 'string',
  compile: {
    outDir: 'string',
    tone: 'string',
    language: 'string',
    locales: 'string[]',
    glossary: 'string',
    tm: 'string',
    sourcemap: 'boolean',
    adaptive: 'boolean',
  },
  export: { outDir: 'string' },
  check: { timeout: 'number', deep: 'boolean', strict: 'boolean' },
  preview: { port: 'number' },
  review: { rules: 'array', requiredApprovals: 'number', allowSelfApproval: 'boolean' },
};

function typeOf(v: unknown): string {
  if (Array.isArray(v)) return v.every((x) => typeof x === 'string') ? 'string[]' : 'array';
  return typeof v;
}

/** Levenshtein distance with a single rolling row: O(a·b) time, O(b) space. */
export function editDistance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const up = row[j]!;
      row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = up;
    }
  }
  return row[b.length]!;
}

function suggest(key: string, known: string[]): string {
  let best = '';
  let bestDist = Infinity;
  for (const k of known) {
    const d = editDistance(key.toLowerCase(), k.toLowerCase());
    if (d < bestDist) [best, bestDist] = [k, d];
  }
  return bestDist <= Math.max(2, Math.floor(key.length / 3)) ? ` Did you mean "${best}"?` : '';
}

function checkConfig(raw: object, schema = SCHEMA, prefix = ''): string[] {
  const warnings: string[] = [];
  const known = Object.keys(schema);
  for (const [key, value] of Object.entries(raw)) {
    const path = prefix + key;
    const expected = schema[key];
    if (expected === undefined) {
      warnings.push(`Unknown config key "${path}".${suggest(key, known)}`);
    } else if (typeof expected === 'object') {
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        warnings.push(...checkConfig(value, expected as typeof SCHEMA, `${path}.`));
      } else {
        warnings.push(`"${path}" should be an object.`);
      }
    } else if (value !== undefined && typeOf(value) !== expected) {
      warnings.push(`"${path}" should be ${expected}, got ${typeOf(value)}.`);
    }
  }
  return warnings;
}
