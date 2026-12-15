import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { checkSiteIndex, formatIndexReport, indexSite } from '../index-site';
import type { CheckBrowser, CheckPage } from '../check';

const dirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'walkloom-index-'));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('§10.1 walkloom index & CI drift gate', () => {
  it('crawls configured routes, generates VectorIndex phrases, and detects drift in --check', async () => {
    const dir = makeTempDir();
    const outFile = join(dir, 'tour.site-index.json');
    const intentsFile = join(dir, 'tour.intents.json');

    writeFileSync(
      intentsFile,
      JSON.stringify({
        version: 1,
        intents: [
          {
            id: 'renew',
            title: 'Renew License',
            phrases: ['renew license', 'how to renew driver license'],
            prerequisites: [
              { label: 'ID Card', sourceRoute: '/requirements', sourceHeading: 'Required' },
            ],
            steps: [
              { id: 's1', route: '/apply', target: { selector: '#submit-btn' }, title: 'Submit' },
            ],
          },
        ],
      }),
    );

    let brokenAnchor = false;
    const makeBrowser = (): CheckBrowser => {
      let currentRoute = '/';
      const page: CheckPage = {
        goto: async (url) => {
          currentRoute = new URL(url).pathname;
        },
        evaluate: (async (_fn: unknown, arg?: unknown) => {
          if (Array.isArray(arg)) {
            return arg.filter(() => brokenAnchor);
          }
          if (typeof arg === 'string' && arg.startsWith('#')) {
            return !brokenAnchor;
          }
          return {
            route: currentRoute,
            title: `Page ${currentRoute}`,
            headings: ['Required'],
            snippets: [
              {
                id: `${currentRoute}#1`,
                route: currentRoute,
                heading: 'Required',
                text: 'Bring valid government photo ID.',
                kind: 'requirement',
              },
            ],
            anchors: [
              {
                selector: '#submit-btn',
                tag: 'button',
                label: 'Submit',
                route: currentRoute,
              },
            ],
            links: ['/apply'],
          };
        }) as CheckPage['evaluate'],
        close: async () => {},
      };
      return { newPage: async () => page, close: async () => {} };
    };

    const report = await indexSite({
      url: 'http://localhost:3000',
      routes: ['/requirements', '/apply'],
      outFile,
      intentsFile,
      embed: async (text) => [text.length / 10, 0.5, 0.2],
      launch: async () => makeBrowser(),
    });

    expect(report.routesIndexed).toBe(2);
    expect(report.vectorsGenerated).toBe(2);
    expect(formatIndexReport(report)).toContain('Indexed 2 routes');

    const manifest = JSON.parse(readFileSync(intentsFile, 'utf8'));
    expect(manifest.embeddings.vectors).toHaveLength(2);

    const passCheck = await checkSiteIndex({
      url: 'http://localhost:3000',
      siteIndexFile: outFile,
      intentsFile,
      launch: async () => makeBrowser(),
    });
    expect(passCheck.ok).toBe(true);

    brokenAnchor = true;
    const failCheck = await checkSiteIndex({
      url: 'http://localhost:3000',
      siteIndexFile: outFile,
      intentsFile,
      launch: async () => makeBrowser(),
    });
    expect(failCheck.ok).toBe(false);
    expect(failCheck.issues.length).toBeGreaterThan(0);
  });
});
