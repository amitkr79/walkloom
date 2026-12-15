import { getGlobalNonce } from '@walkloom/core';
import type { WalkLoomPack, ComponentTokens } from './types';

const PACK_STYLE_ID = 'walkloom-pack';

const COMPONENT_SELECTORS: Record<string, string> = {
  tooltip: '.walkloom-tooltip',
  modal: '.walkloom-modal__content',
  slideout: '.walkloom-slideout',
  banner: '.walkloom-banner',
  beacon: '.walkloom-beacon',
  hotspot: '.walkloom-hotspot__card',
};

const TOKEN_TO_VAR: Record<keyof ComponentTokens, string> = {
  bg: '--wl-color-bg',
  text: '--wl-color-text',
  textSecondary: '--wl-color-text-secondary',
  border: '--wl-color-border',
  borderRadius: '--wl-spacing-radius',
  shadow: '--wl-color-shadow',
  backdropFilter: '--wl-backdrop-filter',
  padding: '--wl-spacing-padding',
};

function componentOverrideCss(pack: WalkLoomPack): string {
  if (!pack.components) return '';
  const rules: string[] = [];
  for (const [component, tokens] of Object.entries(pack.components)) {
    const selector = COMPONENT_SELECTORS[component];
    if (!selector || !tokens) continue;
    const vars: string[] = [];
    for (const [token, value] of Object.entries(tokens as ComponentTokens)) {
      const varName = TOKEN_TO_VAR[token as keyof ComponentTokens];
      if (varName && value) vars.push(`  ${varName}: ${value};`);
    }
    if (vars.length) rules.push(`${selector} {\n${vars.join('\n')}\n}`);
  }
  return rules.join('\n');
}

export function buildPackCss(pack: WalkLoomPack): string {
  return [componentOverrideCss(pack), pack.css ?? ''].filter(Boolean).join('\n');
}

export function injectPackStyles(
  pack: WalkLoomPack,
  container: HTMLElement | ShadowRoot = document.head,
  nonce?: string,
): void {
  const css = buildPackCss(pack);
  if (!css) {
    removePackStyles(container instanceof ShadowRoot ? container : document);
    return;
  }

  const root = container instanceof ShadowRoot ? container : document;
  const existing = root.getElementById(PACK_STYLE_ID);
  if (existing instanceof HTMLStyleElement) {
    if (existing.textContent !== css) existing.textContent = css;
    return;
  }

  const style = document.createElement('style');
  style.id = PACK_STYLE_ID;
  const cspNonce = nonce ?? getGlobalNonce();
  if (cspNonce) style.nonce = cspNonce;
  style.textContent = css;
  container.appendChild(style);
}

export function removePackStyles(root: Document | ShadowRoot = document): void {
  root.getElementById(PACK_STYLE_ID)?.remove();
}
