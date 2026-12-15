#!/usr/bin/env node
/**
 * Tree-shaking verification for every published ESM entry (`pnpm treeshake`,
 * after `pnpm build`). For each entry point, with esbuild:
 *
 * 1. **Importing it for nothing keeps nothing**, even for a bundler that
 *    ignores `"sideEffects": false`. Each dist folder is copied somewhere
 *    without its package.json, so esbuild cannot see the flag and has to prove
 *    every top-level statement pure (or trust a `@__PURE__` hint). Anything
 *    kept is a real side effect on import, or code bundlers can't drop.
 * 2. **Every named export bundles on its own**, and an entry with several
 *    exports is not one inseparable blob (its smallest export keeps less than
 *    the whole entry). Per-export sizes are printed; `--json` for all of them.
 *
 * Dependencies, including other @walkloom packages, stay external: each
 * package is judged on its own code.
 */
import { build } from 'esbuild';
import { gzipSync } from 'node:zlib';
import { readFileSync, readdirSync, existsSync, cpSync, mkdtempSync, rmSync } from 'node:fs';
import { join, resolve, dirname, relative } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const asJson = process.argv.includes('--json');

/** ESM entry files from a package.json `exports` map (skips JSON and IIFE builds). */
function entries(pkgDir) {
  const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
  const out = [];
  for (const [sub, target] of Object.entries(pkg.exports ?? {})) {
    const file = typeof target === 'string' ? target : target?.import?.default;
    // Script-tag and CDN builds are for browsers, not bundlers.
    if (!file || !file.endsWith('.js') || file.includes('.global.') || file.includes('/cdn/')) continue;
    out.push({ id: sub === '.' ? pkg.name : `${pkg.name}/${sub.slice(2)}`, file });
  }
  return { name: pkg.name, bin: Boolean(pkg.bin), list: out };
}

/**
 * `import()` targets stay external, as an app bundler splits them into a chunk
 * fetched only when called: they don't count toward the importer, and they
 * vanish with the code that calls them.
 */
const lazyChunks = {
  name: 'lazy-chunks',
  setup(b) {
    b.onResolve({ filter: /.*/ }, (args) =>
      args.kind === 'dynamic-import' ? { path: args.path, external: true } : undefined,
    );
  },
};

async function bundle(contents, resolveDir) {
  const r = await build({
    stdin: { contents, resolveDir, loader: 'js' },
    bundle: true,
    write: false,
    minify: true,
    format: 'esm',
    platform: 'neutral',
    packages: 'external',
    plugins: [lazyChunks],
    logLevel: 'silent',
  });
  return r.outputFiles[0].contents;
}

async function exportNames(file) {
  const r = await build({
    entryPoints: [file],
    bundle: true,
    write: false,
    metafile: true,
    format: 'esm',
    platform: 'neutral',
    packages: 'external',
    logLevel: 'silent',
    outdir: 'out',
  });
  return Object.values(r.metafile.outputs).find((o) => o.entryPoint)?.exports ?? [];
}

/**
 * esbuild keeps `import … from "dep"` for external dependencies, since only
 * the dependency's own bundle can drop it. Those lines are not this package's
 * code; what is left after them is.
 */
const ownCode = (bytes) =>
  Buffer.from(bytes)
    .toString()
    .replace(/import\s*(?:[\w$]+\s*,?\s*)?(?:\{[^}]*\}|\*\s*as\s*[\w$]+)?\s*(?:from\s*)?"[^"]+";?/g, '')
    .trim();

const gz = (bytes) => gzipSync(bytes, { level: 9 }).length;
const spec = (file) => JSON.stringify(file.replaceAll('\\', '/'));

const problems = [];
const report = [];
const scratch = mkdtempSync(join(tmpdir(), 'wl-treeshake-'));
try {
  const pkgsDir = join(root, 'packages');
  for (const dirName of readdirSync(pkgsDir)) {
    const dir = join(pkgsDir, dirName);
    if (!existsSync(join(dir, 'package.json'))) continue;
    const { list, bin } = entries(dir);
    // A CLI's entry is a program, not a library: running on import is its job.
    if (bin) continue;
    // The same files, minus the package.json that carries "sideEffects": false.
    const bareDist = join(scratch, dirName);
    if (existsSync(join(dir, 'dist'))) cpSync(join(dir, 'dist'), join(bareDist, 'dist'), { recursive: true });
    for (const { id, file } of list) {
      const path = join(dir, file);
      if (!existsSync(path)) {
        problems.push(`${id}: ${relative(root, path)} is missing (run pnpm build first)`);
        continue;
      }
      const copy = join(bareDist, file);
      const bare = ownCode(await bundle(`import ${spec(copy)};`, dirname(copy)));
      if (bare.length > 0) {
        problems.push(`${id}: importing it for nothing keeps ${bare.length} B:\n    ${bare.slice(0, 240)}`);
      }
      const names = await exportNames(path);
      const full = gz(await bundle(`export * from ${spec(path)};`, dirname(path)));
      const sizes = {};
      for (const n of names) {
        sizes[n] = gz(await bundle(`export { ${n} } from ${spec(path)};`, dirname(path)));
      }
      const values = Object.values(sizes);
      if (values.length > 1 && Math.min(...values) >= full) {
        problems.push(`${id}: every export keeps the whole entry (${full} B) — nothing tree-shakes`);
      }
      report.push({ id, exports: names.length, full, sizes });
    }
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}

if (asJson) console.log(JSON.stringify(report, null, 2));
else {
  for (const r of report) {
    const values = Object.values(r.sizes);
    const max = values.length ? Math.max(...values) : 0;
    const min = values.length ? Math.min(...values) : 0;
    console.log(
      `${r.id.padEnd(32)} ${String(r.exports).padStart(3)} exports  all ${String(r.full).padStart(6)} B  smallest ${String(min).padStart(6)} B  largest ${String(max).padStart(6)} B`,
    );
  }
}
if (problems.length) {
  console.error(`\nTree-shaking problems (${problems.length}):\n- ${problems.join('\n- ')}`);
  process.exit(1);
}
console.error(
  `\nTree-shaking verified: ${report.length} entries, ${report.reduce((n, r) => n + r.exports, 0)} exports (gzipped sizes).`,
);
