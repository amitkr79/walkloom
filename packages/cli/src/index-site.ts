import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import type {
  EmbedQueryFn,
  IntentsManifest,
  SerializedIntentVector,
  SiteAnchor,
  SiteIndex,
  SiteKnowledgeSnippet,
  SiteRouteEntry,
} from '@walkloom/ai/assistant';
import type { CheckBrowser } from './check';

export interface IndexSiteOptions {
  url: string;
  routes?: string[];
  maxPages?: number;
  outFile?: string;
  intentsFile?: string;
  /** Optional build-time embedding generator for precomputing Tier 1 Intent vectors. */
  embed?: EmbedQueryFn;
  embedModel?: string;
  launch?: () => Promise<CheckBrowser>;
}

export interface IndexSiteReport {
  routesIndexed: number;
  snippets: number;
  anchors: number;
  vectorsGenerated: number;
  outFile: string;
  intentsFile?: string;
}

export interface IndexCheckIssue {
  kind: 'missing-route' | 'missing-anchor' | 'missing-citation';
  route: string;
  detail: string;
}

export interface IndexCheckReport {
  ok: boolean;
  checkedRoutes: number;
  issues: IndexCheckIssue[];
}

interface ProbeSnapshot {
  route: string;
  title: string;
  headings: string[];
  snippets: SiteKnowledgeSnippet[];
  anchors: SiteAnchor[];
  links: string[];
}

/**
 * Browser-injected extractor run by Playwright on each route.
 * Skips `[data-tour-private]` / `[data-tour-redact]` subtrees and balances
 * anchors across landmarks so mega-menus don't crowd out form inputs.
 */
/* c8 ignore start -- executes inside Playwright page */
export function SITE_INDEX_PROBE(routePath: string): ProbeSnapshot {
  const PRIVATE = '[data-tour-private],[data-tour-redact]';
  const clean = (s: string | null | undefined, max = 180) =>
    (s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

  const headings: string[] = [];
  const headingEls = Array.from(document.querySelectorAll<HTMLElement>('h1,h2,h3,h4'));
  for (const h of headingEls) {
    if (h.closest(PRIVATE)) continue;
    const t = clean(h.textContent, 80);
    if (t && !headings.includes(t)) headings.push(t);
  }

  const nearestHeading = (el: Element): string => {
    const sec = el.closest('section,article,main,dialog,form');
    const localH = sec?.querySelector('h1,h2,h3,h4');
    if (localH && !localH.closest(PRIVATE)) return clean(localH.textContent, 80) || document.title;
    return headings[0] ?? document.title ?? 'Overview';
  };

  const classifySnippet = (text: string, heading: string): SiteKnowledgeSnippet['kind'] => {
    const hay = `${heading} ${text}`.toLowerCase();
    if (/fee|cost|price|\$\d+/.test(hay)) return 'fee';
    if (/eligib|qualif|age|resident/.test(hay)) return 'eligibility';
    if (/require|document|bring|upload|must|need/.test(hay)) return 'requirement';
    if (/faq|question|\?/.test(hay)) return 'faq';
    return 'section';
  };

  const snippets: SiteKnowledgeSnippet[] = [];
  const seenText = new Set<string>();
  for (const node of document.querySelectorAll<HTMLElement>(
    'main p, main li, main dt, main dd, section p, section li',
  )) {
    if (snippets.length >= 40) break;
    if (node.closest(PRIVATE)) continue;
    const text = clean(node.textContent, 200);
    if (text.length < 15 || seenText.has(text)) continue;
    seenText.add(text);
    const heading = nearestHeading(node);
    snippets.push({
      id: `${routePath}#s${snippets.length + 1}`,
      route: routePath,
      heading,
      text,
      kind: classifySnippet(text, heading),
    });
  }

  // Group anchors by landmark so large navigation headers don't drown form controls.
  const buckets = new Map<string, SiteAnchor[]>();
  const controls = document.querySelectorAll<HTMLElement>(
    'a,button,input,select,textarea,details,summary,[role="button"],[data-tour],[data-testid]',
  );
  for (const el of controls) {
    if (el.closest(PRIVATE)) continue;
    const lm = el.closest('form,main,nav,dialog,aside,section,header,footer');
    const lmName = lm
      ? `${lm.tagName.toLowerCase()}#${lm.id || lm.getAttribute('role') || 'anon'}`
      : 'root';
    let selector = '';
    if (el.getAttribute('data-tour')) selector = `[data-tour="${el.getAttribute('data-tour')}"]`;
    else if (el.id) selector = `#${el.id}`;
    else if (el.getAttribute('data-testid'))
      selector = `[data-testid="${el.getAttribute('data-testid')}"]`;
    else {
      selector = el.tagName.toLowerCase();
      if (el.getAttribute('name')) selector += `[name="${el.getAttribute('name')}"]`;
    }

    const label =
      clean(el.getAttribute('aria-label'), 60) ||
      clean(el.getAttribute('placeholder'), 60) ||
      (el.tagName !== 'INPUT' ? clean(el.textContent, 60) : '');

    const anchor: SiteAnchor = {
      selector,
      tag: el.tagName.toLowerCase(),
      route: routePath,
      landmark: lmName,
      ...(label ? { label } : {}),
      ...(el.getAttribute('data-tour') ? { tour: el.getAttribute('data-tour')! } : {}),
      ...(el.getAttribute('data-testid') ? { testId: el.getAttribute('data-testid')! } : {}),
    };
    const arr = buckets.get(lmName) ?? [];
    if (arr.length < 25) {
      arr.push(anchor);
      buckets.set(lmName, arr);
    }
  }

  const anchors: SiteAnchor[] = [];
  const queues = Array.from(buckets.values()).map((q) => [...q]);
  while (anchors.length < 120) {
    let added = false;
    for (const q of queues) {
      if (q.length === 0) continue;
      anchors.push(q.shift()!);
      added = true;
      if (anchors.length >= 120) break;
    }
    if (!added) break;
  }

  const links: string[] = [];
  for (const a of document.querySelectorAll<HTMLAnchorElement>('a[href]')) {
    if (a.closest(PRIVATE)) continue;
    try {
      const u = new URL(a.href, location.origin);
      if (u.origin === location.origin) {
        const rel = `${u.pathname}${u.hash}`;
        if (!links.includes(rel)) links.push(rel);
      }
    } catch {
      /* ignore invalid href */
    }
  }

  return {
    route: routePath,
    title: clean(document.title, 100),
    headings,
    snippets,
    anchors,
    links,
  };
}
/* c8 ignore stop */

function normalizeRoutePath(baseUrl: string, route: string): { fullUrl: string; routeKey: string } {
  const u = new URL(route, baseUrl);
  return { fullUrl: u.toString(), routeKey: `${u.pathname}${u.hash}` };
}

/** Crawls routes with Playwright to emit `tour.site-index.json` + optional Intent vectors. */
export async function indexSite(options: IndexSiteOptions): Promise<IndexSiteReport> {
  if (!options.launch) {
    throw new Error('Playwright browser launcher is required for `walkloom index`.');
  }
  const outFile = resolve(options.outFile ?? 'tour.site-index.json');
  const maxPages = Math.max(1, options.maxPages ?? 15);
  const seeds = options.routes?.length ? options.routes : ['/'];
  const queue = [...seeds];
  const visited = new Set<string>();
  const routes: Record<string, SiteRouteEntry> = {};

  const browser = await options.launch();
  try {
    const page = await browser.newPage();
    try {
      while (queue.length > 0 && Object.keys(routes).length < maxPages) {
        const rawRoute = queue.shift()!;
        const { fullUrl, routeKey } = normalizeRoutePath(options.url, rawRoute);
        if (visited.has(routeKey)) continue;
        visited.add(routeKey);

        await page.goto(fullUrl, { waitUntil: 'load' });
        const snap = await page.evaluate(SITE_INDEX_PROBE, routeKey);
        routes[routeKey] = {
          route: routeKey,
          title: snap.title,
          headings: snap.headings,
          snippets: snap.snippets,
          anchors: snap.anchors,
        };

        if (!options.routes?.length) {
          for (const link of snap.links) {
            if (!visited.has(link) && !queue.includes(link)) queue.push(link);
          }
        }
      }
    } finally {
      await page.close();
    }
  } finally {
    await browser.close();
  }

  const siteIndex: SiteIndex = {
    version: 1,
    generatedAt: new Date().toISOString(),
    routes,
  };
  await mkdir(dirname(outFile), { recursive: true });
  await writeFile(outFile, `${JSON.stringify(siteIndex, null, 2)}\n`);

  let vectorsGenerated = 0;
  if (options.intentsFile && options.embed) {
    const manifestPath = resolve(options.intentsFile);
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as IntentsManifest;
    const vectors: SerializedIntentVector[] = [];
    for (const intent of manifest.intents) {
      for (let i = 0; i < intent.phrases.length; i++) {
        const phrase = intent.phrases[i]!;
        const rawVec = await options.embed(phrase);
        vectors.push({
          id: `${intent.id}#${i}`,
          intentId: intent.id,
          vector: Array.from(rawVec),
          meta: { phrase },
        });
        vectorsGenerated++;
      }
    }
    manifest.embeddings = { model: options.embedModel ?? 'minilm-l6-v2', vectors };
    await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  }

  let snippets = 0;
  let anchors = 0;
  for (const r of Object.values(routes)) {
    snippets += r.snippets.length;
    anchors += r.anchors.length;
  }

  return {
    routesIndexed: Object.keys(routes).length,
    snippets,
    anchors,
    vectorsGenerated,
    outFile,
    ...(options.intentsFile ? { intentsFile: resolve(options.intentsFile) } : {}),
  };
}

/**
 * CI freshness check (`walkloom index --check`): verifies recorded routes,
 * citations, and intent step selectors still resolve against the running app.
 */
export async function checkSiteIndex(options: {
  url: string;
  siteIndexFile: string;
  intentsFile?: string;
  launch: () => Promise<CheckBrowser>;
}): Promise<IndexCheckReport> {
  const siteIndex = JSON.parse(await readFile(resolve(options.siteIndexFile), 'utf8')) as SiteIndex;
  const manifest = options.intentsFile
    ? (JSON.parse(await readFile(resolve(options.intentsFile), 'utf8')) as IntentsManifest)
    : null;

  const issues: IndexCheckIssue[] = [];
  const routeEntries = Object.values(siteIndex.routes);

  const browser = await options.launch();
  try {
    const page = await browser.newPage();
    try {
      for (const entry of routeEntries) {
        const { fullUrl } = normalizeRoutePath(options.url, entry.route);
        await page.goto(fullUrl, { waitUntil: 'load' });
        const selectors = entry.anchors.slice(0, 25).map((a) => a.selector);
        const missing = await page.evaluate(
          (sels: string[]) =>
            sels.filter((sel) => {
              try {
                return !document.querySelector(sel);
              } catch {
                return true;
              }
            }),
          selectors,
        );
        for (const m of missing) {
          issues.push({
            kind: 'missing-anchor',
            route: entry.route,
            detail: `Indexed anchor "${m}" no longer exists on route ${entry.route}.`,
          });
        }
      }

      if (manifest) {
        for (const intent of manifest.intents) {
          for (const prereq of intent.prerequisites ?? []) {
            if (!siteIndex.routes[prereq.sourceRoute]) {
              issues.push({
                kind: 'missing-citation',
                route: prereq.sourceRoute,
                detail: `Intent "${intent.id}" cites missing route "${prereq.sourceRoute}".`,
              });
            }
          }
          for (const step of intent.steps) {
            const stepRoute = step.route ?? intent.startRoute ?? '/';
            const sel =
              typeof step.target === 'string'
                ? `[data-tour="${step.target}"]`
                : (step.target?.selector ??
                  (step.target?.tour ? `[data-tour="${step.target.tour}"]` : ''));
            if (!sel) continue;
            const { fullUrl } = normalizeRoutePath(options.url, stepRoute);
            await page.goto(fullUrl, { waitUntil: 'load' });
            const found = await page.evaluate((s: string) => {
              try {
                return Boolean(document.querySelector(s));
              } catch {
                return false;
              }
            }, sel);
            if (!found) {
              issues.push({
                kind: 'missing-anchor',
                route: stepRoute,
                detail: `Intent "${intent.id}" step target "${sel}" missing on route ${stepRoute}.`,
              });
            }
          }
        }
      }
    } finally {
      await page.close();
    }
  } finally {
    await browser.close();
  }

  return { ok: issues.length === 0, checkedRoutes: routeEntries.length, issues };
}

export function formatIndexReport(report: IndexSiteReport): string {
  return [
    `Indexed ${report.routesIndexed} route${report.routesIndexed === 1 ? '' : 's'}`,
    `  snippets: ${report.snippets}`,
    `  anchors:  ${report.anchors}`,
    ...(report.vectorsGenerated > 0 ? [`  vectors:  ${report.vectorsGenerated}`] : []),
    `Site index written to ${report.outFile}`,
  ].join('\n');
}

export function formatIndexCheckReport(report: IndexCheckReport): string {
  if (report.ok) {
    return `Index check passed (${report.checkedRoutes} routes verified, 0 issues).`;
  }
  return [
    `Index check failed (${report.issues.length} issue${report.issues.length === 1 ? '' : 's'} across ${report.checkedRoutes} routes):`,
    ...report.issues.map((i) => `  [${i.kind}] ${i.route}: ${i.detail}`),
  ].join('\n');
}
