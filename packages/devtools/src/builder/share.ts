import type { WalkLoomConfig } from '@walkloom/core';

/**
 * Share links that need no server: the tour travels in the URL fragment.
 *
 * JSON is deflate-compressed with the platform `CompressionStream` (tour JSON
 * is highly repetitive, so it typically shrinks 3–6×) and base64url-encoded.
 * The fragment is never sent to any server, so a shared draft stays between
 * the people holding the link. A version prefix (`z1.` compressed, `j1.`
 * plain, for runtimes without CompressionStream) keeps old links readable.
 */
export const SHARE_PARAM = 'wl-builder';
/** Browsers and chat apps start truncating URLs around here. */
export const MAX_SHARE_LENGTH = 60_000;

function toBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function pipe(
  bytes: Uint8Array,
  stream: CompressionStream | DecompressionStream,
): Promise<Uint8Array> {
  const out = new Blob([bytes as BlobPart]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(out).arrayBuffer());
}

export async function encodeShare(config: WalkLoomConfig): Promise<string> {
  const json = new TextEncoder().encode(JSON.stringify(config));
  if (typeof CompressionStream === 'undefined') return `j1.${toBase64Url(json)}`;
  return `z1.${toBase64Url(await pipe(json, new CompressionStream('deflate-raw')))}`;
}

export async function decodeShare(token: string): Promise<WalkLoomConfig> {
  const dot = token.indexOf('.');
  const version = token.slice(0, dot);
  const bytes = fromBase64Url(token.slice(dot + 1));
  let json: Uint8Array;
  if (version === 'j1') json = bytes;
  else if (version === 'z1') json = await pipe(bytes, new DecompressionStream('deflate-raw'));
  else throw new Error(`Unsupported share link version "${version}"`);
  const config = JSON.parse(new TextDecoder().decode(json)) as WalkLoomConfig;
  if (!config || !Array.isArray(config.steps))
    throw new Error('Share link does not contain a tour');
  return config;
}

/** `https://app/page#wl-builder=z1.…`, keeping the page's own path and query. */
export async function shareUrl(
  config: WalkLoomConfig,
  base: string = location.href,
): Promise<string> {
  const url = new URL(base);
  url.hash = `${SHARE_PARAM}=${await encodeShare(config)}`;
  const href = url.toString();
  if (href.length > MAX_SHARE_LENGTH) {
    throw new Error('This tour is too large for a link; export it as JSON instead.');
  }
  return href;
}

/** The shared tour in `hash`, or null when there is none. */
export async function readShareFromHash(
  hash: string = location.hash,
): Promise<WalkLoomConfig | null> {
  const m = new RegExp(`[#&]${SHARE_PARAM}=([\\w.-]+)`).exec(hash);
  return m ? decodeShare(m[1]!) : null;
}
