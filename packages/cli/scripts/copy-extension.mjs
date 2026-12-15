import { cpSync, existsSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// `walkloom devtools` loads the unpacked DevTools extension, so the published
// CLI carries a copy of it: nothing is fetched at run time, and the extension
// always matches the CLI version it shipped with.
const require = createRequire(import.meta.url);
const source = join(dirname(require.resolve('@walkloom/devtools-extension/package.json')), 'dist');
const target = fileURLToPath(new URL('../dist/extension', import.meta.url));

if (!existsSync(join(source, 'manifest.json'))) {
  console.error(`copy-extension: ${source} has no manifest.json; build @walkloom/devtools-extension first`);
  process.exit(1);
}
rmSync(target, { recursive: true, force: true });
cpSync(source, target, { recursive: true });
console.log(`copy-extension: ${source} -> ${target}`);
