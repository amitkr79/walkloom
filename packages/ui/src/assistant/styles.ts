import { getGlobalNonce } from '@walkloom/core';
const STYLE_ID = 'walkloom-assistant-styles';

export const ASSISTANT_CSS = `
.walkloom-ask {
  position: fixed;
  z-index: var(--wl-z-tooltip, 99999);
  font-family: var(--wl-font-family, system-ui, -apple-system, sans-serif);
  font-size: var(--wl-font-size-base, 14px);
  color: var(--wl-color-text, #16181d);
}
.walkloom-ask--bottom-right { bottom: 16px; right: 16px; }
.walkloom-ask--bottom-left { bottom: 16px; left: 16px; }
.walkloom-ask--top-right { top: 16px; right: 16px; }
.walkloom-ask--top-left { top: 16px; left: 16px; }

.walkloom-ask__trigger, .walkloom-ask__goal {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 40px;
  padding: 0 14px;
  border-radius: 999px;
  border: 1px solid var(--wl-color-border, #e2e8f0);
  background: var(--wl-color-primary, #4f46e5);
  color: var(--wl-color-primary-text, #ffffff);
  font: inherit;
  font-weight: 600;
  box-shadow: 0 8px 24px var(--wl-color-shadow, rgba(0, 0, 0, 0.16));
  cursor: pointer;
}
.walkloom-ask__goal {
  background: var(--wl-color-bg, #ffffff);
  color: var(--wl-color-text, #16181d);
}
.walkloom-ask__goal-cancel {
  border: 0;
  background: transparent;
  color: var(--wl-color-text-secondary, #475569);
  font: inherit;
  cursor: pointer;
  padding: 2px 6px;
  border-radius: 6px;
}

.walkloom-ask__backdrop {
  position: fixed;
  inset: 0;
  z-index: var(--wl-z-tooltip, 99999);
  background: var(--wl-color-overlay-bg, rgba(15, 23, 42, 0.45));
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
}

.walkloom-ask__panel {
  width: min(500px, 100%);
  max-height: 85vh;
  overflow-y: auto;
  padding: var(--wl-spacing-padding, 20px);
  background: var(--wl-color-bg, #ffffff);
  color: var(--wl-color-text, #16181d);
  border: 1px solid var(--wl-color-border, #e2e8f0);
  border-radius: var(--wl-spacing-radius, 12px);
  box-shadow: 0 20px 48px var(--wl-color-shadow, rgba(0, 0, 0, 0.22));
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.walkloom-ask__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.walkloom-ask__title {
  margin: 0;
  font-size: var(--wl-font-size-lg, 16px);
  font-weight: 700;
}
.walkloom-ask__close {
  width: 32px;
  height: 32px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--wl-color-text-secondary, #64748b);
  cursor: pointer;
  font-size: 16px;
}

.walkloom-ask__form {
  display: flex;
  gap: 8px;
}
.walkloom-ask__body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.walkloom-ask__input {
  flex: 1;
  min-height: 38px;
  padding: 6px 10px;
  border: 1px solid var(--wl-color-border, #cbd5e1);
  border-radius: 8px;
  background: var(--wl-color-bg, #ffffff);
  color: var(--wl-color-text, #16181d);
  font: inherit;
}
.walkloom-ask__btn {
  min-height: 38px;
  padding: 0 14px;
  border-radius: 8px;
  border: 1px solid var(--wl-color-border, #cbd5e1);
  background: transparent;
  color: var(--wl-color-text, #16181d);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}
.walkloom-ask__btn--primary {
  background: var(--wl-color-primary, #4f46e5);
  border-color: var(--wl-color-primary, #4f46e5);
  color: var(--wl-color-primary-text, #ffffff);
}

.walkloom-ask__chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.walkloom-ask__chip {
  padding: 4px 10px;
  border-radius: 999px;
  border: 1px solid var(--wl-color-border, #cbd5e1);
  background: var(--wl-color-bg-hover, rgba(15, 23, 42, 0.04));
  color: var(--wl-color-text, #16181d);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.walkloom-ask__draft {
  margin: 0;
  padding: 12px 14px;
  font-size: 14px;
  line-height: 1.55;
  white-space: pre-wrap;
  color: var(--wl-color-text-secondary, #52525b);
}
.walkloom-ask__draft::after {
  content: '';
  display: inline-block;
  width: 6px;
  height: 1em;
  margin-inline-start: 2px;
  vertical-align: text-bottom;
  background: currentColor;
  animation: walkloom-ask-caret 1s steps(2) infinite;
}
@keyframes walkloom-ask-caret { 50% { opacity: 0; } }
@media (prefers-reduced-motion: reduce) { .walkloom-ask__draft::after { animation: none; } }
.walkloom-ask__card {
  padding: 12px 14px;
  border-radius: 10px;
  border: 1px solid var(--wl-color-border, #e2e8f0);
  background: var(--wl-color-bg-hover, rgba(15, 23, 42, 0.03));
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.walkloom-ask__list {
  margin: 0;
  padding-inline-start: 18px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.walkloom-ask__cite {
  display: block;
  font-size: 11px;
  color: var(--wl-color-text-secondary, #475569);
}
.walkloom-ask__actions {
  display: flex;
  gap: 8px;
  justify-content: flex-end;
  margin-top: 4px;
}

.walkloom-ask__mic {
  min-width: 38px;
  min-height: 38px;
  padding: 0 10px;
  border-radius: 8px;
  border: 1px solid var(--wl-color-border, #cbd5e1);
  background: transparent;
  color: var(--wl-color-text, #16181d);
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}
.walkloom-ask__mic[aria-pressed="true"] {
  background: var(--wl-color-primary, #4f46e5);
  border-color: var(--wl-color-primary, #4f46e5);
  color: var(--wl-color-primary-text, #ffffff);
  animation: walkloom-ask-pulse 1.2s ease-in-out infinite;
}
@keyframes walkloom-ask-pulse {
  50% { opacity: 0.72; }
}
@media (prefers-reduced-motion: reduce) {
  .walkloom-ask__mic[aria-pressed="true"] { animation: none; }
}

.walkloom-ask__badge {
  align-self: flex-start;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid #d97706;
  background: #fef3c7;
  color: #92400e;
  font-size: 11px;
  font-weight: 700;
}
.walkloom-ask__card--warn {
  border-color: #d97706;
  background: #fffbeb;
  color: #78350f;
}
.walkloom-ask__turn {
  font-size: 12px;
  color: var(--wl-color-text-secondary, #475569);
}

.walkloom-ask__rescue {
  position: fixed;
  z-index: var(--wl-z-tooltip, 99999);
  bottom: 66px;
  right: 16px;
  width: min(340px, calc(100vw - 32px));
  padding: 12px 14px;
  border-radius: var(--wl-spacing-radius, 12px);
  border: 1px solid var(--wl-color-border, #e2e8f0);
  background: var(--wl-color-bg, #ffffff);
  color: var(--wl-color-text, #16181d);
  box-shadow: 0 12px 32px var(--wl-color-shadow, rgba(0, 0, 0, 0.18));
  font-family: var(--wl-font-family, system-ui, -apple-system, sans-serif);
  font-size: 13px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.walkloom-ask__rescue[data-pos="bottom-left"],
.walkloom-ask__rescue[data-pos="top-left"] {
  right: auto;
  left: 16px;
}
.walkloom-ask__rescue[data-pos="top-right"],
.walkloom-ask__rescue[data-pos="top-left"] {
  bottom: auto;
  top: 66px;
}
.walkloom-ask__rescue-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.walkloom-ask__rescue-actions {
  display: flex;
  gap: 6px;
  justify-content: flex-end;
  margin-top: 2px;
}

@media (max-width: 640px) {
  .walkloom-ask__backdrop[data-sheet="true"] {
    align-items: flex-end;
    padding: 0;
  }
  .walkloom-ask__backdrop[data-sheet="true"] .walkloom-ask__panel {
    width: 100%;
    border-radius: 16px 16px 0 0;
    max-height: 80vh;
  }
}

@media (forced-colors: active) {
  .walkloom-ask__panel, .walkloom-ask__trigger, .walkloom-ask__goal {
    border: 2px solid CanvasText;
  }
  .walkloom-ask__btn--primary { border: 2px solid ButtonText; }
}
`;

export function injectAssistantStyles(nonce?: string): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  const cspNonce = nonce ?? getGlobalNonce();
  if (cspNonce) style.nonce = cspNonce;
  style.textContent = ASSISTANT_CSS;
  document.head.appendChild(style);
}
