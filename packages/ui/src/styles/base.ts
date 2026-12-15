import { getGlobalNonce } from '@walkloom/core';
import { COMPONENT_STYLES } from './components.css';
import { checklistStyles } from './checklist.css';

const BASE_STYLE_ID = 'walkloom-base-styles';
const CHECKLIST_STYLE_ID = 'walkloom-checklist-styles';

/** Every built-in component's CSS, the checklist widget's included. */
export function getBaseStyles(): string {
  return COMPONENT_STYLES + checklistStyles;
}

function rootOf(container: HTMLElement | ShadowRoot): Document | ShadowRoot {
  return container instanceof ShadowRoot ? container : document;
}

function inject(
  id: string,
  css: string,
  container: HTMLElement | ShadowRoot,
  nonce?: string,
): HTMLStyleElement {
  const existing = rootOf(container).getElementById(id);
  if (existing instanceof HTMLStyleElement) return existing;
  const style = document.createElement('style');
  style.id = id;
  const cspNonce = nonce ?? getGlobalNonce();
  if (cspNonce) style.nonce = cspNonce;
  style.textContent = css;
  container.appendChild(style);
  return style;
}

/**
 * Idempotently injects the tour components' stylesheet into `container`.
 * The checklist widget brings its own (`injectChecklistStyles`), so tours
 * that never show one don't ship or parse its CSS.
 */
export function injectBaseStyles(
  container: HTMLElement | ShadowRoot = document.head,
  nonce?: string,
): HTMLStyleElement {
  return inject(BASE_STYLE_ID, COMPONENT_STYLES, container, nonce);
}

/** Idempotently injects the checklist widget's stylesheet. */
export function injectChecklistStyles(
  container: HTMLElement | ShadowRoot = document.head,
  nonce?: string,
): HTMLStyleElement {
  return inject(CHECKLIST_STYLE_ID, checklistStyles, container, nonce);
}

export function removeBaseStyles(container: Document | ShadowRoot = document): void {
  container.getElementById(BASE_STYLE_ID)?.remove();
  container.getElementById(CHECKLIST_STYLE_ID)?.remove();
}
