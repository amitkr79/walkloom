import { getGlobalNonce } from '@walkloom/core';
const SHAPE_STYLE_ID = 'walkloom-shape-styles';

export const SHAPE_CSS = `
.walkloom-tooltip--shaped {
  background: transparent !important;
  border: none !important;
  box-shadow: none !important;
  -webkit-backdrop-filter: none !important;
  backdrop-filter: none !important;
  isolation: isolate;
}
.walkloom-tooltip--shaped[data-shape="ellipse"],
.walkloom-tooltip--shaped[data-shape="blob"] {
  padding: 24px 40px;
  max-width: min(448px, calc(100vw - 24px));
}
.walkloom-tooltip--shaped[data-shape="ellipse"] .walkloom-tooltip__close,
.walkloom-tooltip--shaped[data-shape="blob"] .walkloom-tooltip__close {
  top: 34px;
  inset-inline-end: 60px;
}
.walkloom-tooltip--shaped[data-shape="shield"] {
  padding: 16px 26px 32px;
  max-width: min(420px, calc(100vw - 24px));
}
.walkloom-tooltip--shaped[data-shape="shield"] .walkloom-tooltip__close {
  top: 24px;
  inset-inline-end: 34px;
}
.walkloom-tooltip--shaped .walkloom-tooltip__arrow {
  display: none;
}
.wl-shape {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  z-index: -1;
  overflow: visible;
  filter: drop-shadow(0 8px 20px var(--wl-color-shadow, rgba(0, 0, 0, 0.08)));
}
.wl-shape--morph .wl-shape__path {
  transition: d 0.3s ease, opacity 0.3s ease;
}
.wl-shape__path--secondary {
  opacity: 0.3;
}
@media (prefers-reduced-motion: reduce) {
  .wl-shape--morph .wl-shape__path {
    transition: none;
  }
}
@media (forced-colors: active) {
  .wl-shape {
    display: none;
  }
  .walkloom-tooltip--shaped {
    background: Canvas !important;
    border: 2px solid CanvasText !important;
  }
}
`;

/** Lazily and idempotently injects shape styles only when a shaped tooltip renders. */
export function injectShapeStyles(
  container: HTMLElement | ShadowRoot = document.head,
  nonce?: string,
): void {
  const root = container instanceof ShadowRoot ? container : document;
  if (root.getElementById(SHAPE_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = SHAPE_STYLE_ID;
  const cspNonce = nonce ?? getGlobalNonce();
  if (cspNonce) style.nonce = cspNonce;
  style.textContent = SHAPE_CSS;
  container.appendChild(style);
}
