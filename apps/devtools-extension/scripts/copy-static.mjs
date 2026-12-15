import { copyFileSync, cpSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const out = fileURLToPath(new URL('../dist', import.meta.url));

// manifest.json and the HTML shells ship as-is next to the built scripts.
cpSync(fileURLToPath(new URL('../static', import.meta.url)), out, { recursive: true });

// The builder ships as the package's own prebuilt IIFE rather than a second
// copy compiled here: the page loads it on demand when a panel asks for it.
const require = createRequire(import.meta.url);
copyFileSync(require.resolve('@walkloom/devtools/builder/global'), `${out}/builder.global.js`);
