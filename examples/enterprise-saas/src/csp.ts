/**
 * The per-request CSP nonce. In production the server stamps it on
 * `<meta property="csp-nonce">` (Vite's `html.cspNonce`); browsers hide nonce
 * attributes from getAttribute, so read the `.nonce` property. Undefined in dev,
 * where the Vite dev server sends no CSP.
 */
export const cspNonce: string | undefined =
  document.querySelector<HTMLMetaElement>('meta[property="csp-nonce"]')?.nonce || undefined;
