import { getGlobalNonce } from '@walkloom/core';

/** Tiny element builder: `h('button', { class: 'x', onclick }, 'Label')`. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Record<string, unknown> = {},
  ...children: Array<Node | string | null | undefined | false>
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function')
      el.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'class') el.className = String(v);
    else if (k in el && typeof v !== 'string') (el as unknown as Record<string, unknown>)[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children) if (c !== null && c !== undefined && c !== false) el.append(c);
  return el;
}

/**
 * A `<style>` element carrying the CSP nonce (explicit, else `setGlobalNonce`),
 * so DevTools works under `style-src 'nonce-…'` without `'unsafe-inline'`.
 */
export function styleEl(css: string, nonce?: string): HTMLStyleElement {
  const style = document.createElement('style');
  const value = nonce ?? getGlobalNonce();
  if (value) style.nonce = value;
  style.textContent = css;
  return style;
}
