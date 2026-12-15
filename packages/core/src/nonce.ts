/**
 * Process-wide CSP nonce for every `<style>` WalkLoom injects. Kept on `globalThis`
 * under a registered symbol so core, its subpath entries, @walkloom/ui and the
 * standalone IIFE bundle (which carries its own copy of core) all read one value.
 */
const KEY = Symbol.for('walkloom.cspNonce');
type NonceHost = { [KEY]?: string };

export function setGlobalNonce(nonce: string | undefined): void {
  (globalThis as NonceHost)[KEY] = nonce;
}

export function getGlobalNonce(): string | undefined {
  return (globalThis as NonceHost)[KEY];
}
