import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'dist');
const sri = (file: string) =>
  `sha384-${createHash('sha384')
    .update(readFileSync(join(dist, file)))
    .digest('base64')}`;

describe('SRI manifest', () => {
  // `pnpm build` writes dist/sri.json (scripts/sri.mjs); turbo runs tests after the build.
  it.skipIf(!existsSync(join(dist, 'sri.json')))(
    'pins the script-tag build and every file of the CDN build',
    () => {
      const manifest = JSON.parse(readFileSync(join(dist, 'sri.json'), 'utf8')) as Record<
        string,
        string
      >;
      const cdn = readdirSync(join(dist, 'cdn'))
        .filter((f) => f.endsWith('.js'))
        .map((f) => `cdn/${f}`);
      expect(cdn).toContain('cdn/index.js');
      expect(Object.keys(manifest).sort()).toEqual(['walkloom.global.js', ...cdn].sort());
      for (const [file, hash] of Object.entries(manifest)) {
        expect(hash).toMatch(/^sha384-[A-Za-z0-9+/]{64}$/);
        expect(hash).toBe(sri(file));
      }
    },
  );
});
