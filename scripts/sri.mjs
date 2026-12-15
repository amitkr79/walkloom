#!/usr/bin/env node
/**
 * Writes `<dir>/sri.json`: Subresource Integrity hashes (sha384) for the script-tag builds, so a
 * page can pin exactly the bytes we published:
 *
 *   <script src="https://cdn.jsdelivr.net/npm/@walkloom/ui@1.2.3/dist/walkloom.global.js"
 *           integrity="sha384-…" crossorigin="anonymous"></script>
 *
 * A directory argument covers every `.js` file in it (the code-split CDN build), keyed by its
 * path relative to `<dir>`, for `<link rel="modulepreload" integrity>` or an import map's
 * `integrity` field.
 *
 * Usage: node scripts/sri.mjs <dir> <file-or-directory>...
 */
import { createHash } from 'node:crypto';
import { readFile, writeFile, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';

export async function sriFor(path) {
  return `sha384-${createHash('sha384')
    .update(await readFile(path))
    .digest('base64')}`;
}

async function expand(dir, entry) {
  if (!(await stat(join(dir, entry))).isDirectory()) return [entry];
  const names = await readdir(join(dir, entry), { recursive: true });
  return names
    .filter((n) => n.endsWith('.js'))
    .map((n) => `${entry}/${n.split(/[\\/]/).join('/')}`)
    .sort();
}

export async function writeManifest(dir, entries) {
  const manifest = {};
  for (const entry of entries) {
    for (const file of await expand(dir, entry)) manifest[file] = await sriFor(join(dir, file));
  }
  await writeFile(join(dir, 'sri.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}

if (process.argv[1]?.endsWith('sri.mjs')) {
  const [dir, ...files] = process.argv.slice(2);
  if (!dir || files.length === 0) {
    console.error('Usage: node scripts/sri.mjs <dir> <file-or-directory>...');
    process.exit(1);
  }
  const manifest = await writeManifest(dir, files);
  for (const [file, hash] of Object.entries(manifest)) console.log(`${file}  ${hash}`);
}
