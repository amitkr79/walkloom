/**
 * Sitemap XML & Markdown knowledge ingestion (`walkloom ingest`).
 *
 * Turns official SOP docs, FAQ markdown, and XML sitemaps into cited
 * `SiteKnowledgeSnippet[]` entries inside `tour.site-index.json` without
 * needing a headless browser crawl.
 */
import type { SiteIndex, SiteKnowledgeSnippet } from '@walkloom/ai/assistant';

export interface ParseSitemapOptions {
  /** Only keep paths starting with one of these prefixes. */
  include?: readonly string[];
  /** Drop paths starting with one of these prefixes. */
  exclude?: readonly string[];
  /** Maximum number of routes returned. Default `100`. */
  maxRoutes?: number;
}

/** Extracts normalized URL pathnames from standard XML sitemaps. */
export function parseSitemapXml(xml: string, options: ParseSitemapOptions = {}): string[] {
  const { include, exclude, maxRoutes = 100 } = options;
  const routes: string[] = [];
  const seen = new Set<string>();
  const locRe = /<loc>\s*([^<\s]+)\s*<\/loc>/gi;

  let match: RegExpExecArray | null;
  while ((match = locRe.exec(xml)) !== null) {
    const raw = match[1]!.trim();
    let pathname = raw;
    try {
      pathname = new URL(raw).pathname;
    } catch {
      // Allow relative paths in sitemap fixtures.
    }
    if (!pathname.startsWith('/')) pathname = `/${pathname}`;
    if (seen.has(pathname)) continue;
    if (include?.length && !include.some((p) => pathname.startsWith(p))) continue;
    if (exclude?.length && exclude.some((p) => pathname.startsWith(p))) continue;
    seen.add(pathname);
    routes.push(pathname);
    if (routes.length >= maxRoutes) break;
  }

  return routes;
}

function classifyKind(heading: string, text: string): SiteKnowledgeSnippet['kind'] {
  const hay = `${heading} ${text}`.toLowerCase();
  if (/\b(fee|cost|price|charge|payment|rs\.?|inr|usd|\$)\b/.test(hay)) return 'fee';
  if (/\b(eligib|who can|criteria|age limit|qualify)\b/.test(hay)) return 'eligibility';
  if (/\b(document|proof|require|must bring|checklist|upload|id\b)\b/.test(hay)) {
    return 'requirement';
  }
  if (/\b(faq|question|how do i|can i)\b/.test(hay)) return 'faq';
  return 'section';
}

function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48) || 'section'
  );
}

/**
 * Splits a Markdown/SOP/FAQ document by `#`–`####` headings into cited
 * `SiteKnowledgeSnippet[]` entries ready for `tour.site-index.json`.
 */
export function ingestMarkdownToSnippets(
  markdown: string,
  options: { route: string; defaultHeading?: string },
): SiteKnowledgeSnippet[] {
  const route = options.route.startsWith('/') ? options.route : `/${options.route}`;
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const snippets: SiteKnowledgeSnippet[] = [];

  let currentHeading = options.defaultHeading ?? 'Overview';
  let buffer: string[] = [];

  const flush = () => {
    const text = buffer.join(' ').replace(/\s+/g, ' ').trim();
    buffer = [];
    if (!text) return;
    const id = `${slugify(route)}:${slugify(currentHeading)}:${snippets.length}`;
    snippets.push({
      id,
      route,
      heading: currentHeading,
      text,
      kind: classifyKind(currentHeading, text),
    });
  };

  for (const line of lines) {
    const headingMatch = /^#{1,4}\s+(.+?)\s*$/.exec(line);
    if (headingMatch) {
      flush();
      currentHeading = headingMatch[1]!;
      continue;
    }
    const stripped = line.replace(/^[-*+]\s+/, '').trim();
    if (stripped) buffer.push(stripped);
  }
  flush();

  return snippets;
}

/** Merges ingested snippets into a `SiteIndex` without duplicating snippet IDs. */
export function mergeSnippetsIntoSiteIndex(
  existing: SiteIndex | null | undefined,
  snippets: readonly SiteKnowledgeSnippet[],
): SiteIndex {
  const index: SiteIndex = existing
    ? {
        version: 1,
        generatedAt: new Date().toISOString(),
        routes: { ...existing.routes },
      }
    : {
        version: 1,
        generatedAt: new Date().toISOString(),
        routes: {},
      };

  for (const s of snippets) {
    const entry = index.routes[s.route] ?? {
      route: s.route,
      title: s.heading,
      headings: [],
      snippets: [],
      anchors: [],
    };
    const nextHeadings = entry.headings.includes(s.heading)
      ? entry.headings
      : [...entry.headings, s.heading];
    const nextSnippets = entry.snippets.some((x) => x.id === s.id)
      ? entry.snippets
      : [...entry.snippets, s];

    index.routes[s.route] = {
      ...entry,
      headings: nextHeadings,
      snippets: nextSnippets,
    };
  }

  return index;
}
