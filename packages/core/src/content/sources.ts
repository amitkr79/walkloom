/**
 * A content source fetches raw tour documents; the runtime validates them, so a source only maps
 * its CMS's shape. Sources hold their own ETag and return `null` when nothing changed.
 */
export interface ContentSource {
  readonly name: string;
  fetch(signal: AbortSignal): Promise<unknown[] | null>;
  /** Push channel: call `onChange` when content may have changed. Returns an unsubscribe function. */
  subscribe?(onChange: () => void): () => void;
}

export class ContentFetchError extends Error {
  override name = 'ContentFetchError';
  constructor(
    message: string,
    readonly status: number,
    /** False for errors that retrying can't fix (bad token, wrong URL). */
    readonly retryable: boolean,
  ) {
    super(message);
  }
}

interface FetchOptions {
  headers?: Record<string, string>;
  signal: AbortSignal;
  /** Holds the ETag between calls; omit to always fetch in full. */
  cache?: { etag?: string };
  timeout?: number;
}

const NOT_MODIFIED = Symbol('not-modified');

/** GET JSON with conditional requests, a timeout and retry classification. */
async function getJSON(url: string, o: FetchOptions): Promise<unknown> {
  const controller = new AbortController();
  const abort = () => controller.abort(o.signal.reason);
  if (o.signal.aborted) abort();
  else o.signal.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(
    () => controller.abort(new ContentFetchError(`Timed out: ${url}`, 0, true)),
    o.timeout ?? 15000,
  );
  try {
    const headers: Record<string, string> = { Accept: 'application/json', ...o.headers };
    if (o.cache?.etag) headers['If-None-Match'] = o.cache.etag;
    let res: Response;
    try {
      res = await fetch(url, { headers, signal: controller.signal });
    } catch (e) {
      if (o.signal.aborted) throw e;
      if (e instanceof ContentFetchError) throw e;
      throw new ContentFetchError(`Network error: ${(e as Error).message}`, 0, true);
    }
    if (res.status === 304) return NOT_MODIFIED;
    if (!res.ok) {
      const retryable = res.status >= 500 || res.status === 408 || res.status === 429;
      throw new ContentFetchError(
        `${res.status} ${res.statusText} from ${url}`,
        res.status,
        retryable,
      );
    }
    const body: unknown = await res.json();
    if (o.cache) o.cache.etag = res.headers.get('ETag') ?? undefined;
    return body;
  } finally {
    clearTimeout(timer);
    o.signal.removeEventListener('abort', abort);
  }
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

const CMS_META = new Set([
  'createdAt',
  'updatedAt',
  'publishedAt',
  'documentId',
  'localizations',
  'locale',
]);

/** Maps CMS fields to a document, accepting `startAt`/`endAt` fields as a schedule shorthand. */
function fromFields(
  fields: Record<string, unknown>,
  fallbackId: unknown,
  revision: unknown,
): unknown {
  const { tourId, startAt, endAt, ...rest } = fields;
  const doc: Record<string, unknown> = {};
  // CMS bookkeeping (`_id`, `_rev`, `createdAt`, …) is not tour config.
  for (const [k, v] of Object.entries(rest)) if (k[0] !== '_' && !CMS_META.has(k)) doc[k] = v;
  doc.id = tourId ?? (typeof rest.id === 'string' ? rest.id : undefined) ?? fallbackId;
  if (revision !== undefined && doc.revision === undefined) doc.revision = revision;
  if (doc.schedule === undefined && (startAt || endAt)) {
    doc.schedule = { ...(startAt ? { start: startAt } : {}), ...(endAt ? { end: endAt } : {}) };
  }
  return doc;
}

export interface HttpSourceOptions {
  url: string;
  headers?: Record<string, string>;
  /** Turns the response body into raw documents. Default: the body itself, or `body.tours`. */
  map?: (body: unknown) => unknown[];
  timeout?: number;
}

/** Any JSON endpoint (your API, a static file on a CDN, an S3 object). */
export function httpSource(o: HttpSourceOptions): ContentSource {
  const cache: { etag?: string } = {};
  return {
    name: 'http',
    async fetch(signal) {
      const body = await getJSON(o.url, { headers: o.headers, signal, cache, timeout: o.timeout });
      if (body === NOT_MODIFIED) return null;
      if (o.map) return o.map(body);
      if (Array.isArray(body)) return body;
      if (isObject(body) && Array.isArray(body.tours)) return body.tours;
      throw new ContentFetchError(
        `${o.url} returned neither an array nor { tours: [] }`,
        200,
        false,
      );
    },
  };
}

export interface ContentfulSourceOptions {
  space: string;
  /** Delivery token, or a Preview token with `preview: true`. */
  accessToken: string;
  environment?: string;
  /** Content type id of tour entries (default `tour`). */
  contentType?: string;
  /** Read drafts from the Preview API, for editors checking unpublished changes. */
  preview?: boolean;
  /** `eu` reads from Contentful's EU data-residency hosts (for spaces hosted in the EU). */
  region?: 'us' | 'eu';
  locale?: string;
  timeout?: number;
}

interface ContentfulEntry {
  sys: { id: string; revision?: number; type?: string; linkType?: string };
  fields?: Record<string, unknown>;
}

/** Contentful Content Delivery / Preview API. Steps may be a JSON field or linked entries. */
export function contentfulSource(o: ContentfulSourceOptions): ContentSource {
  const host = `${o.preview ? 'preview' : 'cdn'}.${o.region === 'eu' ? 'eu.' : ''}contentful.com`;
  const base = `https://${host}/spaces/${encodeURIComponent(o.space)}/environments/${encodeURIComponent(o.environment ?? 'master')}/entries`;
  const cache: { etag?: string } = {};
  const headers = { Authorization: `Bearer ${o.accessToken}` };
  const LIMIT = 1000;
  return {
    name: 'contentful',
    async fetch(signal) {
      const items: ContentfulEntry[] = [];
      const linked = new Map<string, ContentfulEntry>();
      for (let skip = 0; ; skip += LIMIT) {
        const params = new URLSearchParams({
          content_type: o.contentType ?? 'tour',
          include: '2',
          limit: String(LIMIT),
          skip: String(skip),
        });
        if (o.locale) params.set('locale', o.locale);
        const body = await getJSON(`${base}?${params}`, {
          headers,
          signal,
          cache: skip === 0 ? cache : undefined,
          timeout: o.timeout,
        });
        if (body === NOT_MODIFIED) return null;
        const page = body as {
          items?: ContentfulEntry[];
          total?: number;
          includes?: { Entry?: ContentfulEntry[] };
        };
        items.push(...(page.items ?? []));
        for (const e of page.includes?.Entry ?? []) linked.set(e.sys.id, e);
        if (skip + LIMIT >= (page.total ?? 0)) break;
        cache.etag = undefined; // an ETag only describes one page
      }
      return items.map((item) => {
        const fields = { ...item.fields };
        if (Array.isArray(fields.steps)) {
          // Resolve linked step entries through an id → entry map: O(1) per link.
          fields.steps = fields.steps.map((s: unknown) => {
            const sys = (s as ContentfulEntry | null)?.sys;
            return sys?.type === 'Link' ? (linked.get(sys.id)?.fields ?? null) : s;
          });
        }
        return fromFields(fields, item.sys.id, item.sys.revision);
      });
    },
  };
}

export interface SanitySourceOptions {
  projectId: string;
  dataset: string;
  apiVersion?: string;
  /** GROQ query returning tour documents. */
  query?: string;
  /** Needed for private datasets and drafts. Never ship a write token to browsers. */
  token?: string;
  perspective?: 'published' | 'drafts' | 'previewDrafts';
  /** Refetch on every change via Sanity's listener (public datasets; needs EventSource). */
  live?: boolean;
  timeout?: number;
}

export const SANITY_DEFAULT_QUERY =
  '*[_type == "tour"]{..., "id": coalesce(tourId, _id), "revision": _rev}';

/** Sanity Content Lake via GROQ. */
export function sanitySource(o: SanitySourceOptions): ContentSource {
  const apiVersion = o.apiVersion ?? '2025-02-19';
  const query = o.query ?? SANITY_DEFAULT_QUERY;
  const fresh = !!o.token || (o.perspective && o.perspective !== 'published');
  // The CDN serves published content fast; tokens and drafts must go to the live API.
  const host = `${encodeURIComponent(o.projectId)}.${fresh ? 'api' : 'apicdn'}.sanity.io`;
  const dataset = encodeURIComponent(o.dataset);
  const cache: { etag?: string } = {};
  const source: ContentSource = {
    name: 'sanity',
    async fetch(signal) {
      const params = new URLSearchParams({ query });
      if (o.perspective) params.set('perspective', o.perspective);
      const body = await getJSON(`https://${host}/v${apiVersion}/data/query/${dataset}?${params}`, {
        headers: o.token ? { Authorization: `Bearer ${o.token}` } : {},
        signal,
        cache,
        timeout: o.timeout,
      });
      if (body === NOT_MODIFIED) return null;
      const result = (body as { result?: unknown }).result;
      if (!Array.isArray(result))
        throw new ContentFetchError('The GROQ query must return an array', 200, false);
      return result.map((d) => (isObject(d) ? fromFields(d, d._id, d._rev) : d));
    },
  };
  if (o.live && typeof EventSource === 'function') {
    source.subscribe = (onChange) => {
      const params = new URLSearchParams({ query, includeResult: 'false' });
      const es = new EventSource(
        `https://${encodeURIComponent(o.projectId)}.api.sanity.io/v${apiVersion}/data/listen/${dataset}?${params}`,
      );
      es.addEventListener('mutation', onChange);
      // After a reconnect we may have missed mutations.
      es.addEventListener('welcome', onChange);
      return () => es.close();
    };
  }
  return source;
}

export interface StrapiSourceOptions {
  /** Strapi base URL, e.g. `https://cms.example.com`. */
  url: string;
  /** Read-only API token. */
  token?: string;
  /** Collection's plural API id (default `tours`). */
  collection?: string;
  /** Strapi major version (default 5). */
  version?: 4 | 5;
  /** `draft` reads unpublished changes (needs a token allowed to). */
  status?: 'draft' | 'published';
  locale?: string;
  timeout?: number;
}

/** Strapi REST API, v4 (`attributes`) and v5 (flat) responses. */
export function strapiSource(o: StrapiSourceOptions): ContentSource {
  const base = `${o.url.replace(/\/+$/, '')}/api/${encodeURIComponent(o.collection ?? 'tours')}`;
  const headers: Record<string, string> = o.token ? { Authorization: `Bearer ${o.token}` } : {};
  return {
    name: 'strapi',
    async fetch(signal) {
      const docs: unknown[] = [];
      for (let page = 1; ; page++) {
        const params = new URLSearchParams({
          populate: '*',
          'pagination[page]': String(page),
          'pagination[pageSize]': '100',
        });
        if (o.status) {
          if ((o.version ?? 5) === 5) params.set('status', o.status);
          else params.set('publicationState', o.status === 'draft' ? 'preview' : 'live');
        }
        if (o.locale) params.set('locale', o.locale);
        const body = (await getJSON(`${base}?${params}`, {
          headers,
          signal,
          timeout: o.timeout,
        })) as {
          data?: Record<string, unknown>[];
          meta?: { pagination?: { pageCount?: number } };
        };
        for (const item of body.data ?? []) {
          const fields = isObject(item.attributes) ? item.attributes : item;
          docs.push(fromFields(fields, item.documentId ?? item.id, fields.updatedAt));
        }
        if (page >= (body.meta?.pagination?.pageCount ?? 1)) break;
      }
      return docs;
    },
  };
}
