import { getGlobalNonce } from '@walkloom/core';
const STYLE_ID = 'walkloom-voice-styles';

export const VOICE_CSS = `
.walkloom-voice {
  position: fixed;
  z-index: var(--wl-z-tooltip, 99999);
  font-family: var(--wl-font-family, system-ui, -apple-system, sans-serif);
  font-size: var(--wl-font-size-sm, 12px);
  color: var(--wl-color-text, #16181d);
  max-width: min(520px, calc(100vw - 24px));
  pointer-events: auto;
}
.walkloom-voice--bottom-center { bottom: 16px; left: 50%; transform: translateX(-50%); }
.walkloom-voice--bottom-left { bottom: 16px; left: 16px; }
.walkloom-voice--bottom-right { bottom: 16px; right: 16px; }
.walkloom-voice--top-center { top: 16px; left: 50%; transform: translateX(-50%); }

.walkloom-voice__bar {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 14px;
  background: var(--wl-color-bg, #ffffff);
  border: 1px solid var(--wl-color-border, #e2e8f0);
  border-radius: var(--wl-spacing-radius, 12px);
  box-shadow: 0 12px 32px var(--wl-color-shadow, rgba(0, 0, 0, 0.16));
}

.walkloom-voice__controls {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.walkloom-voice__btn {
  min-height: 28px;
  padding: 0 10px;
  border: 1px solid var(--wl-color-border, #e2e8f0);
  border-radius: 6px;
  background: transparent;
  color: var(--wl-color-text, #16181d);
  font: inherit;
  font-weight: 500;
  cursor: pointer;
}
.walkloom-voice__btn:hover { background: var(--wl-color-bg-hover, rgba(0, 0, 0, 0.05)); }
.walkloom-voice__btn--primary {
  background: var(--wl-color-primary, #4f46e5);
  border-color: var(--wl-color-primary, #4f46e5);
  color: var(--wl-color-primary-text, #ffffff);
}

.walkloom-voice__status {
  margin-inline-start: auto;
  font-size: 11px;
  color: var(--wl-color-text-secondary, #64748b);
}

.walkloom-voice__captions {
  padding: 6px 10px;
  border-radius: 8px;
  background: var(--wl-color-bg-hover, rgba(15, 23, 42, 0.04));
  color: var(--wl-color-text, #16181d);
  line-height: 1.5;
  font-size: 13px;
}

.walkloom-voice__word--active {
  background: var(--wl-color-primary, #4f46e5);
  color: var(--wl-color-primary-text, #ffffff);
  border-radius: 3px;
  padding: 0 2px;
}

@media (forced-colors: active) {
  .walkloom-voice__bar { border: 2px solid CanvasText; }
  .walkloom-voice__word--active { background: Highlight; color: HighlightText; }
}
`;

export function injectVoiceStyles(nonce?: string): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  const cspNonce = nonce ?? getGlobalNonce();
  if (cspNonce) style.nonce = cspNonce;
  style.textContent = VOICE_CSS;
  document.head.appendChild(style);
}
