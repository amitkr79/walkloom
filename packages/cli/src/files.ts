import { readdir, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';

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

/** True for a path containing `*` or `?`, which the CLI expands itself. */
export function isGlob(input: string): boolean {
  return /[*?]/.test(input);
}

/**
 * Expands glob entries (`tours/*.json`, `tours/**\/*.tour.json`) and keeps
 * every other entry as written, so each command still decides what a plain
 * path or directory means. Config files and Windows shells hand globs over
 * unexpanded; a pattern that matches nothing is an error, not a silent no-op.
 */
export async function expandTourGlobs(inputs: readonly string[]): Promise<string[]> {
  const out: string[] = [];
  for (const input of inputs) {
    if (!isGlob(input)) {
      out.push(input);
      continue;
    }
    const matches = (await scanTourFiles([input])).sort();
    if (matches.length === 0) throw new Error(`"${input}" matched no tour files`);
    // Overlapping patterns add a file once; explicit repeats stay for the command to judge.
    for (const file of matches) if (!out.includes(file)) out.push(file);
  }
  return out;
}
