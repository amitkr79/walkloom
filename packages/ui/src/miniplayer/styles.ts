import { getGlobalNonce } from '@walkloom/core';
const STYLE_ID = 'walkloom-miniplayer-styles';

export const MINIPLAYER_CSS = `
.walkloom-miniplayer {
  position: fixed;
  z-index: var(--wl-z-tooltip, 99999);
  font-family: var(--wl-font-family, system-ui, -apple-system, sans-serif);
  font-size: var(--wl-font-size-sm, 12px);
  color: var(--wl-color-text, #16181d);
  max-width: min(380px, calc(100vw - 24px));
  pointer-events: auto;
}
.walkloom-miniplayer--bottom-left { bottom: 16px; left: 16px; }
.walkloom-miniplayer--bottom-right { bottom: 16px; right: 16px; }
.walkloom-miniplayer--top-left { top: 16px; left: 16px; }
.walkloom-miniplayer--top-right { top: 16px; right: 16px; }
.walkloom-miniplayer--bottom-center { bottom: 16px; left: 50%; transform: translateX(-50%); }

.walkloom-miniplayer__bar {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 14px;
  background: var(--wl-color-bg, #ffffff);
  border: 1px solid var(--wl-color-border, #e2e8f0);
  border-radius: var(--wl-spacing-radius, 12px);
  box-shadow: 0 12px 32px var(--wl-color-shadow, rgba(0, 0, 0, 0.14));
}

.walkloom-miniplayer__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.walkloom-miniplayer__title-group {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.walkloom-miniplayer__title {
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.walkloom-miniplayer__meta {
  font-size: 11px;
  color: var(--wl-color-text-secondary, #64748b);
  font-variant-numeric: tabular-nums;
}

.walkloom-miniplayer__controls {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.walkloom-miniplayer__btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 28px;
  padding: 0 9px;
  border: 1px solid var(--wl-color-border, #e2e8f0);
  border-radius: 6px;
  background: transparent;
  color: var(--wl-color-text, #16181d);
  font: inherit;
  font-weight: 500;
  cursor: pointer;
}
.walkloom-miniplayer__btn:hover:not(:disabled) {
  background: var(--wl-color-bg-hover, rgba(0, 0, 0, 0.05));
}
.walkloom-miniplayer__btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.walkloom-miniplayer__btn--primary {
  background: var(--wl-color-primary, #4f46e5);
  border-color: var(--wl-color-primary, #4f46e5);
  color: var(--wl-color-primary-text, #ffffff);
}
.walkloom-miniplayer__btn--primary:hover:not(:disabled) {
  background: var(--wl-color-primary-hover, #4338ca);
}

.walkloom-miniplayer__chapters {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.walkloom-miniplayer__chapter {
  padding: 3px 8px;
  border-radius: 999px;
  border: 1px solid var(--wl-color-border, #e2e8f0);
  background: transparent;
  color: var(--wl-color-text-secondary, #64748b);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}
.walkloom-miniplayer__chapter[aria-current="step"] {
  background: var(--wl-color-primary, #4f46e5);
  border-color: var(--wl-color-primary, #4f46e5);
  color: var(--wl-color-primary-text, #ffffff);
  font-weight: 600;
}

.walkloom-miniplayer__scrubber {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.walkloom-miniplayer__range {
  width: 100%;
  margin: 0;
  accent-color: var(--wl-color-primary, #4f46e5);
  cursor: pointer;
}

.walkloom-miniplayer__ticks {
  display: flex;
  gap: 3px;
}

.walkloom-miniplayer__tick {
  flex: 1;
  height: 4px;
  padding: 0;
  border: 0;
  border-radius: 2px;
  background: var(--wl-color-border, #e2e8f0);
  cursor: pointer;
}
.walkloom-miniplayer__tick--done {
  background: var(--wl-color-primary, #4f46e5);
  opacity: 0.55;
}
.walkloom-miniplayer__tick--active {
  background: var(--wl-color-primary, #4f46e5);
}

.walkloom-miniplayer__chip {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px 6px 8px;
  border-radius: 999px;
  background: var(--wl-color-bg, #ffffff);
  border: 1px solid var(--wl-color-border, #e2e8f0);
  box-shadow: 0 8px 24px var(--wl-color-shadow, rgba(0, 0, 0, 0.14));
}

.walkloom-miniplayer__chip-trigger {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  border: 0;
  background: transparent;
  color: var(--wl-color-text, #16181d);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
  padding: 0;
}

.walkloom-miniplayer__ring {
  width: 28px;
  height: 28px;
  flex: none;
  transform: rotate(-90deg);
}
.walkloom-miniplayer__ring-bg {
  fill: none;
  stroke: var(--wl-color-border, #e2e8f0);
  stroke-width: 3;
}
.walkloom-miniplayer__ring-fg {
  fill: none;
  stroke: var(--wl-color-primary, #4f46e5);
  stroke-width: 3;
  stroke-linecap: round;
  transition: stroke-dashoffset 220ms ease;
}

.walkloom-miniplayer__dismiss {
  width: 22px;
  height: 22px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--wl-color-text-secondary, #64748b);
  cursor: pointer;
  font: inherit;
  line-height: 1;
}
.walkloom-miniplayer__dismiss:hover {
  background: var(--wl-color-bg-hover, rgba(0, 0, 0, 0.06));
  color: var(--wl-color-text, #16181d);
}

@media (prefers-reduced-motion: reduce) {
  .walkloom-miniplayer__ring-fg { transition: none; }
}
@media (forced-colors: active) {
  .walkloom-miniplayer__bar, .walkloom-miniplayer__chip { border: 2px solid CanvasText; }
  .walkloom-miniplayer__btn--primary, .walkloom-miniplayer__chapter[aria-current="step"] {
    border: 2px solid ButtonText;
  }
}
`;

export function injectMiniPlayerStyles(nonce?: string): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  const cspNonce = nonce ?? getGlobalNonce();
  if (cspNonce) style.nonce = cspNonce;
  style.textContent = MINIPLAYER_CSS;
  document.head.appendChild(style);
}
