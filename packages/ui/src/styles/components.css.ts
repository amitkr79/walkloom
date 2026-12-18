/**
 * Component stylesheet. Every visual value flows from the `--wl-*` custom
 * properties emitted by `injectThemeStyles`, so switching theme is a single
 * style-element update with no per-component work.
 */
export const COMPONENT_STYLES = /* css */ `
.walkloom-tooltip, .walkloom-modal, .walkloom-slideout, .walkloom-banner, .walkloom-hotspot__card {
  --wl-radius-sm: calc(var(--wl-spacing-radius, 12px) * 0.66);
  font-family: var(--wl-font-family, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif);
  font-size: var(--wl-font-size-base, 14px);
  line-height: 1.5;
  color: var(--wl-color-text, #09090b);
  box-sizing: border-box;
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
}
.walkloom-tooltip *, .walkloom-modal *, .walkloom-slideout *, .walkloom-banner *, .walkloom-hotspot__card *,
.walkloom-tooltip *::before, .walkloom-tooltip *::after { box-sizing: border-box; }

.walkloom-surface, .walkloom-tooltip, .walkloom-modal__content, .walkloom-slideout, .walkloom-hotspot__card {
  background: var(--wl-color-bg, #fff);
  border: 1px solid var(--wl-color-border, #e2e8f0);
  border-radius: var(--wl-spacing-radius, 12px);
  box-shadow:
    0 1px 2px var(--wl-color-shadow, rgba(9,9,11,.1)),
    0 6px 16px -4px var(--wl-color-shadow, rgba(9,9,11,.1)),
    0 24px 48px -12px var(--wl-color-shadow, rgba(9,9,11,.1));
  -webkit-backdrop-filter: var(--wl-backdrop-filter, none);
  backdrop-filter: var(--wl-backdrop-filter, none);
}

/* ─── Tooltip ─────────────────────────────── */

.walkloom-tooltip {
  position: absolute;
  top: 0;
  left: 0;
  z-index: var(--wl-z-tooltip, 99999);
  width: max-content;
  min-width: min(248px, calc(100vw - 24px));
  max-width: min(360px, calc(100vw - 24px));
  /* Long content scrolls inside; title, progress and buttons stay reachable. */
  display: flex;
  flex-direction: column;
  max-height: min(var(--wl-available-height, 100vh), calc(100vh - 16px));
  max-height: min(var(--wl-available-height, 100dvh), calc(100dvh - 16px));
  pointer-events: auto;
}
.walkloom-tooltip > * { flex-shrink: 0; }
.walkloom-tooltip > .walkloom-tooltip__content { flex: 0 1 auto; min-height: 48px; overflow-y: auto; overscroll-behavior: contain; }
.walkloom-tooltip--compact { min-width: 0; max-width: min(280px, calc(100vw - 24px)); }
.walkloom-tooltip--compact .walkloom-tooltip__header, .walkloom-tooltip--compact .walkloom-tooltip__content:first-child { padding: 12px 40px 0 14px; }
.walkloom-tooltip--compact .walkloom-tooltip__content { padding: 4px 14px 0; }
.walkloom-tooltip--compact .walkloom-tooltip__footer { padding: 10px 14px 12px; }
.walkloom-tooltip--entering { opacity: 0; transform: translateY(6px) scale(.97); }
.walkloom-tooltip--visible {
  opacity: 1;
  transform: none;
  transition: opacity var(--wl-transition-duration, 200ms) var(--wl-transition-easing, ease),
              transform var(--wl-transition-duration, 200ms) var(--wl-transition-easing, ease);
}
.walkloom-tooltip--exiting { opacity: 0; transform: scale(.98); transition: opacity 120ms ease-in, transform 120ms ease-in; pointer-events: none; }
[data-motion-phase] { transition: none !important; }

.walkloom-tooltip__close, .walkloom-modal__close, .walkloom-slideout__close, .walkloom-banner__close {
  position: absolute;
  top: 10px;
  inset-inline-end: 10px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--wl-color-text-secondary, #52525b);
  opacity: .7;
  font-size: 18px;
  line-height: 1;
  cursor: pointer;
}
.walkloom-tooltip__close:hover, .walkloom-modal__close:hover, .walkloom-slideout__close:hover, .walkloom-banner__close:hover {
  opacity: 1;
  background: var(--wl-color-bg-hover, rgba(0,0,0,.06));
  color: var(--wl-color-text, #1e1e2e);
}

.walkloom-tooltip__header { padding: var(--wl-spacing-padding, 20px) var(--wl-spacing-padding, 20px) 0; padding-inline-end: 44px; }
.walkloom-tooltip__title, .walkloom-modal__title, .walkloom-slideout__title {
  margin: 0;
  font-size: var(--wl-font-size-lg, 15px);
  font-weight: 600;
  line-height: 1.35;
  letter-spacing: -0.011em;
  color: var(--wl-color-text, #09090b);
}
.walkloom-tooltip__content { padding: 6px var(--wl-spacing-padding, 18px) 0; }
.walkloom-tooltip__content:first-child { padding-top: var(--wl-spacing-padding, 20px); padding-inline-end: 44px; }
.walkloom-tooltip__body, .walkloom-modal__body, .walkloom-slideout__body { color: var(--wl-color-text-secondary, #52525b); line-height: 1.55; }

.walkloom-tooltip__media, .walkloom-modal__media { margin-bottom: 12px; border-radius: var(--wl-radius-sm); overflow: hidden; }
.walkloom-tooltip__media img, .walkloom-tooltip__media video,
.walkloom-modal__media img, .walkloom-modal__media video { display: block; width: 100%; height: auto; object-fit: cover; }

.walkloom-tooltip__progress { display: flex; align-items: center; gap: 5px; padding: 14px var(--wl-spacing-padding, 18px) 0; }
.walkloom-tooltip__progress.walkloom-progress--bar { margin: 14px var(--wl-spacing-padding, 18px) 0; padding: 0; }
.walkloom-tooltip__progress.walkloom-progress--chapters, .walkloom-tooltip__progress.walkloom-progress--stories { display: flex; flex-direction: column; align-items: stretch; gap: 6px; }
.walkloom-tooltip__dot { width: 6px; height: 6px; border-radius: 999px; background: var(--wl-color-text-secondary, #52525b); opacity: .22; transition: width var(--wl-transition-duration, 220ms) var(--wl-transition-easing, ease), opacity var(--wl-transition-duration, 220ms); }
.walkloom-tooltip__dot--completed { background: var(--wl-color-primary, #18181b); opacity: .45; }
.walkloom-tooltip__dot--current { width: 18px; background: var(--wl-color-primary, #18181b); opacity: 1; }

.walkloom-tooltip__footer {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 14px var(--wl-spacing-padding, 18px) var(--wl-spacing-padding, 18px);
}
.walkloom-tooltip__nav { display: flex; gap: 8px; margin-inline-start: auto; }

.walkloom-tooltip__arrow {
  position: absolute;
  width: 10px;
  height: 10px;
  background: var(--wl-color-bg, #fff);
  border: 1px solid var(--wl-color-border, #e2e8f0);
  transform: rotate(45deg);
  pointer-events: none;
}
.walkloom-tooltip__arrow[data-side="top"] { border-bottom: 0; border-right: 0; }
.walkloom-tooltip__arrow[data-side="bottom"] { border-top: 0; border-left: 0; }
.walkloom-tooltip__arrow[data-side="left"] { border-bottom: 0; border-left: 0; }
.walkloom-tooltip__arrow[data-side="right"] { border-top: 0; border-right: 0; }

/* ─── Mobile bottom sheet ─────────────────── */

.walkloom-tooltip--sheet {
  position: fixed;
  left: 0;
  right: 0;
  bottom: var(--wl-vv-bottom, 0px);
  top: auto;
  width: 100%;
  min-width: 0;
  max-width: 100%;
  max-height: 60vh;
  max-height: 60dvh;
  transform: none;
  border-radius: var(--wl-spacing-radius, 12px) var(--wl-spacing-radius, 12px) 0 0;
  /* Clear home indicator / gesture bar and landscape notches. */
  padding-bottom: env(safe-area-inset-bottom, 0px);
  padding-left: env(safe-area-inset-left, 0px);
  padding-right: env(safe-area-inset-right, 0px);
  box-shadow: 0 -8px 40px var(--wl-color-shadow, rgba(0,0,0,.18));
}
.walkloom-tooltip--sheet.walkloom-tooltip--entering { transform: translateY(100%); opacity: 1; }
.walkloom-tooltip--sheet.walkloom-tooltip--visible { transform: translateY(0); opacity: 1; }
.walkloom-tooltip--sheet.walkloom-tooltip--exiting { transform: translateY(100%); opacity: 1; }
.walkloom-tooltip__handle {
  width: 36px;
  height: 4px;
  margin: 8px auto 0;
  border-radius: 2px;
  background: var(--wl-color-border, #e2e8f0);
}
/* Controls sit on one row and stay thumb-sized. */
.walkloom-tooltip--sheet .walkloom-tooltip__footer { padding-bottom: 16px; }
.walkloom-tooltip--sheet .walkloom-btn { min-height: 44px; }

/* ─── Action steps ────────────────────────── */

.walkloom-tooltip__instruction {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 12px var(--wl-spacing-padding, 20px) 0;
  padding: 8px 10px;
  border-radius: var(--wl-radius-sm, 8px);
  background: var(--wl-color-bg-hover, rgba(0,0,0,.05));
  font-size: var(--wl-font-size-sm, 12px);
  color: var(--wl-color-text, #1e1e2e);
}
.walkloom-tooltip__instruction-dot {
  flex: none;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--wl-color-primary, #4f46e5);
  animation: walkloom-action-pulse 1.4s ease-in-out infinite;
}
@keyframes walkloom-action-pulse {
  0%, 100% { opacity: 1; transform: scale(1); }
  50% { opacity: .45; transform: scale(.7); }
}
.walkloom-btn--primary[disabled], .walkloom-modal__btn--primary[disabled] {
  opacity: .5;
  cursor: not-allowed;
}
.walkloom-btn--loading { position: relative; pointer-events: none; gap: 6px; }
.walkloom-btn--loading::before {
  content: "";
  width: 12px;
  height: 12px;
  border-radius: 50%;
  border: 2px solid currentColor;
  border-right-color: transparent;
  animation: walkloom-spin .7s linear infinite;
}
@keyframes walkloom-spin { to { transform: rotate(360deg); } }
/* Nudge: the user did the wrong thing. */
.walkloom-tooltip[data-nudge] { animation: walkloom-nudge 420ms cubic-bezier(.36,.07,.19,.97); }
@keyframes walkloom-nudge {
  10%, 90% { transform: translateX(-2px); }
  20%, 80% { transform: translateX(3px); }
  30%, 50%, 70% { transform: translateX(-5px); }
  40%, 60% { transform: translateX(5px); }
}

/* ─── Buttons ─────────────────────────────── */

.walkloom-btn, .walkloom-modal__btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 32px;
  padding: 0 14px;
  font: inherit;
  font-size: var(--wl-font-size-sm, 13px);
  font-weight: 500;
  line-height: 1;
  letter-spacing: -0.005em;
  border: 1px solid transparent;
  border-radius: calc(var(--wl-radius-sm) + 1px);
  cursor: pointer;
  white-space: nowrap;
  transition: background 150ms ease, color 150ms ease, box-shadow 150ms ease, transform 80ms ease;
}
.walkloom-btn:active, .walkloom-modal__btn:active { transform: translateY(.5px); }
.walkloom-btn--primary, .walkloom-modal__btn--primary {
  background: var(--wl-color-primary, #18181b);
  color: var(--wl-color-primary-text, #fff);
  box-shadow: inset 0 1px 0 rgba(255,255,255,.12), 0 1px 2px rgba(9,9,11,.18);
}
.walkloom-btn--primary:hover, .walkloom-modal__btn--primary:hover { background: var(--wl-color-primary-hover, #4f46e5); }
.walkloom-btn--secondary, .walkloom-modal__btn--secondary { background: var(--wl-color-bg, #fff); color: var(--wl-color-text, #09090b); border-color: var(--wl-color-border, rgba(9,9,11,.09)); box-shadow: 0 1px 2px rgba(9,9,11,.05); }
.walkloom-btn--secondary:hover, .walkloom-modal__btn--secondary:hover { background: var(--wl-color-bg-hover, rgba(0,0,0,.04)); }
.walkloom-btn--ghost { background: transparent; color: var(--wl-color-text-secondary, #52525b); padding: 0 8px; margin-inline-start: -8px; }
.walkloom-btn--ghost:hover { color: var(--wl-color-text, #1e1e2e); }
.walkloom-btn--demo { color: var(--wl-color-primary, #4f46e5); font-weight: 600; }

.walkloom-tooltip :focus-visible, .walkloom-modal :focus-visible, .walkloom-slideout :focus-visible,
.walkloom-banner :focus-visible, .walkloom-beacon:focus-visible, .walkloom-hotspot :focus-visible {
  outline: 2px solid var(--wl-color-primary, #4f46e5);
  outline-offset: 2px;
}

/* ─── Modal ───────────────────────────────── */

.walkloom-modal {
  position: fixed;
  inset: 0;
  z-index: var(--wl-z-tooltip, 99999);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background: var(--wl-color-overlay-bg, rgba(0,0,0,.5));
  opacity: 0;
  transition: opacity var(--wl-transition-duration, 200ms) var(--wl-transition-easing, ease);
}
.walkloom-modal--visible { opacity: 1; }
.walkloom-modal__content {
  position: relative;
  width: 100%;
  max-width: 520px;
  max-height: calc(100vh - 32px);
  overflow: auto;
  padding: calc(var(--wl-spacing-padding, 20px) * 1.4);
  transform: scale(.96);
  transition: transform var(--wl-transition-duration, 200ms) var(--wl-transition-easing, ease);
}
.walkloom-modal--visible .walkloom-modal__content { transform: none; }
.walkloom-modal__header { margin-bottom: 8px; padding-inline-end: 32px; }
.walkloom-modal__title { font-size: calc(var(--wl-font-size-lg, 16px) * 1.25); }
.walkloom-modal__footer { display: flex; justify-content: flex-end; gap: 8px; margin-top: 24px; }

/* Positioned variant: the panel docks to a viewport edge and the backdrop is
   transparent and click-through, so the page underneath stays usable. */
.walkloom-modal[data-variant="positioned"] { background: transparent; pointer-events: none; padding: 24px; }
.walkloom-modal[data-variant="positioned"] .walkloom-modal__content { pointer-events: auto; max-width: 420px; width: auto; min-width: min(360px, calc(100vw - 48px)); }
.walkloom-modal[data-variant="positioned"][data-anchor="top"] { align-items: flex-start; justify-content: center; }
.walkloom-modal[data-variant="positioned"][data-anchor="bottom"] { align-items: flex-end; justify-content: center; }
.walkloom-modal[data-variant="positioned"][data-anchor="left"] { align-items: center; justify-content: flex-start; }
.walkloom-modal[data-variant="positioned"][data-anchor="right"] { align-items: center; justify-content: flex-end; }
.walkloom-modal[data-variant="positioned"][data-anchor="top-start"] { align-items: flex-start; justify-content: flex-start; }
.walkloom-modal[data-variant="positioned"][data-anchor="top-end"] { align-items: flex-start; justify-content: flex-end; }
.walkloom-modal[data-variant="positioned"][data-anchor="bottom-start"] { align-items: flex-end; justify-content: flex-start; }
.walkloom-modal[data-variant="positioned"][data-anchor="bottom-end"] { align-items: flex-end; justify-content: flex-end; }
/* start/end follow the writing direction, so RTL mirrors for free. */
.walkloom-modal[dir="rtl"][data-anchor$="-start"] { justify-content: flex-end; }
.walkloom-modal[dir="rtl"][data-anchor$="-end"] { justify-content: flex-start; }
.walkloom-modal[dir="rtl"][data-anchor="left"] { justify-content: flex-end; }
.walkloom-modal[dir="rtl"][data-anchor="right"] { justify-content: flex-start; }

/* Sub-step progress inside a single modal. */
.walkloom-modal__progress { display: flex; justify-content: center; gap: 6px; margin-top: 20px; }
.walkloom-progress--bar { display: block; gap: 0; }
.walkloom-progress--fraction { display: block; text-align: center; }
.walkloom-modal__dot { width: 6px; height: 6px; border-radius: 50%; background: var(--wl-color-border, #e2e8f0); transition: transform var(--wl-transition-duration, 200ms); }
.walkloom-modal__dot--completed { background: var(--wl-color-primary, #4f46e5); opacity: .5; }
.walkloom-modal__dot--current { background: var(--wl-color-primary, #4f46e5); transform: scale(1.35); }

/* ─── Modal form fields ───────────────────── */

.walkloom-modal__form { display: flex; flex-direction: column; gap: 14px; margin-top: 18px; }
.walkloom-modal__field { display: flex; flex-direction: column; gap: 6px; }
.walkloom-modal__field:has(> .walkloom-modal__checkbox) { flex-direction: row; align-items: center; gap: 8px; flex-wrap: wrap; }
.walkloom-modal__label { font-size: var(--wl-font-size-sm, 12px); font-weight: 600; color: var(--wl-color-text, #1e1e2e); }
.walkloom-modal__input {
  width: 100%;
  min-height: 38px;
  padding: 8px 10px;
  font: inherit;
  font-size: var(--wl-font-size-base, 14px);
  color: var(--wl-color-text, #1e1e2e);
  background: var(--wl-color-bg, #fff);
  border: 1px solid var(--wl-color-border, #e2e8f0);
  border-radius: var(--wl-radius-sm, 8px);
  transition: border-color var(--wl-transition-duration, 200ms) var(--wl-transition-easing, ease);
}
.walkloom-modal__input:focus { border-color: var(--wl-color-primary, #4f46e5); outline: none; }
.walkloom-modal__checkbox { width: 18px; height: 18px; min-height: 0; flex: none; accent-color: var(--wl-color-primary, #4f46e5); }
.walkloom-modal__field:has(> .walkloom-modal__checkbox) .walkloom-modal__label { font-weight: 500; }
.walkloom-modal__field:has(> .walkloom-modal__checkbox) .walkloom-modal__error { flex-basis: 100%; }
.walkloom-modal__field--invalid .walkloom-modal__input { border-color: var(--wl-color-danger, #dc2626); }
.walkloom-modal__error:empty { display: none; }
.walkloom-modal__error { font-size: var(--wl-font-size-sm, 12px); color: var(--wl-color-danger, #dc2626); }

/* ─── Letterbox chrome ────────────────────── */

.walkloom-letterbox { position: fixed; inset: 0; z-index: var(--wl-z-overlay, 99990); pointer-events: none; }
.walkloom-letterbox__bar {
  position: absolute;
  left: 0; right: 0;
  height: var(--wl-letterbox-size, 6vh);
  background: #0a0a0c;
  transition: transform 420ms var(--wl-transition-easing, ease);
}
.walkloom-letterbox__bar--top { top: 0; transform: translateY(-100%); }
.walkloom-letterbox__bar--bottom { bottom: 0; transform: translateY(100%); }
.walkloom-letterbox--visible .walkloom-letterbox__bar { transform: none; }

/* ─── Slideout ────────────────────────────── */

.walkloom-slideout {
  position: fixed;
  z-index: var(--wl-z-tooltip, 99999);
  display: flex;
  flex-direction: column;
  max-height: 100vh;
  border-radius: 0;
  transition: transform calc(var(--wl-transition-duration, 200ms) * 1.5) var(--wl-transition-easing, ease);
}
.walkloom-slideout--right { top: 0; right: 0; bottom: 0; width: var(--wl-slideout-width, 380px); max-width: 100vw; transform: translateX(100%); border-width: 0 0 0 1px; }
.walkloom-slideout--left { top: 0; left: 0; bottom: 0; width: var(--wl-slideout-width, 380px); max-width: 100vw; transform: translateX(-100%); border-width: 0 1px 0 0; }
.walkloom-slideout--bottom { left: 0; right: 0; bottom: 0; max-height: 70vh; transform: translateY(100%); border-width: 1px 0 0; border-radius: var(--wl-spacing-radius, 12px) var(--wl-spacing-radius, 12px) 0 0; }
.walkloom-slideout--visible { transform: none; }
.walkloom-slideout--collapsed .walkloom-slideout__body, .walkloom-slideout--collapsed .walkloom-slideout__footer { display: none; }
.walkloom-slideout__header { position: relative; display: flex; align-items: center; gap: 8px; padding: var(--wl-spacing-padding, 20px); padding-inline-end: 84px; border-bottom: 1px solid var(--wl-color-border, #e2e8f0); }
.walkloom-slideout__toggle { position: absolute; top: 8px; inset-inline-end: 44px; width: 32px; height: 32px; border: 0; border-radius: var(--wl-radius-sm); background: transparent; color: var(--wl-color-text-secondary, #64748b); cursor: pointer; }
.walkloom-slideout__body { flex: 1; overflow-y: auto; overscroll-behavior: contain; padding: var(--wl-spacing-padding, 20px); }
.walkloom-slideout__footer { display: flex; justify-content: flex-end; gap: 8px; padding: 12px var(--wl-spacing-padding, 20px); border-top: 1px solid var(--wl-color-border, #e2e8f0); }

/* ─── Banner ──────────────────────────────── */

.walkloom-banner-stack { position: fixed; left: 0; right: 0; z-index: var(--wl-z-tooltip, 99999); display: flex; flex-direction: column; pointer-events: none; }
.walkloom-banner-stack--top { top: 0; }
.walkloom-banner-stack--bottom { bottom: 0; flex-direction: column-reverse; }
.walkloom-banner {
  position: relative;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 56px 12px var(--wl-spacing-padding, 20px);
  background: var(--wl-color-primary, #4f46e5);
  color: var(--wl-color-primary-text, #fff);
  pointer-events: auto;
  animation: walkloom-banner-in var(--wl-transition-duration, 200ms) var(--wl-transition-easing, ease) both;
}
.walkloom-banner--inline { border-radius: var(--wl-spacing-radius, 12px); animation: none; }
.walkloom-banner__icon { flex: none; font-size: 18px; line-height: 1; }
.walkloom-banner__text { flex: 1; min-width: 0; }
.walkloom-banner__title { font-weight: 600; margin-inline-end: 6px; }
.walkloom-banner__cta { flex: none; min-height: 32px; padding: 0 14px; border: 1px solid currentColor; border-radius: var(--wl-radius-sm); background: transparent; color: inherit; font: inherit; font-weight: 600; cursor: pointer; }
.walkloom-banner__close { color: inherit; top: 50%; transform: translateY(-50%); }
.walkloom-banner__close:hover { background: rgba(255,255,255,.15); color: inherit; }
@keyframes walkloom-banner-in { from { opacity: 0; transform: translateY(-8px); } to { opacity: 1; transform: none; } }

/* ─── Beacon & Hotspot ────────────────────── */

.walkloom-beacon {
  position: fixed;
  top: 0;
  left: 0;
  z-index: var(--wl-z-tooltip, 99999);
  width: var(--wl-beacon-size, 16px);
  height: var(--wl-beacon-size, 16px);
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  cursor: pointer;
  pointer-events: auto;
}
/* Invisible 44px hit area keeps touch targets accessible without enlarging the dot. */
.walkloom-beacon::after { content: ""; position: absolute; inset: calc((44px - var(--wl-beacon-size, 16px)) / -2); border-radius: 50%; }
.walkloom-beacon__dot, .walkloom-beacon__pulse { position: absolute; inset: 0; border-radius: 50%; background: var(--wl-beacon-color, var(--wl-color-primary, #4f46e5)); }
.walkloom-beacon__pulse { opacity: .4; animation: walkloom-beacon-pulse var(--wl-beacon-speed, 1.5s) ease-out infinite; }
.walkloom-beacon--badge .walkloom-beacon__pulse { display: none; }
@keyframes walkloom-beacon-pulse { from { transform: scale(1); opacity: .45; } to { transform: scale(var(--wl-beacon-scale, 2.5)); opacity: 0; } }

.walkloom-hotspot__card {
  position: absolute;
  top: 0;
  left: 0;
  z-index: var(--wl-z-tooltip, 99999);
  max-width: min(300px, calc(100vw - 24px));
  padding: 12px 14px;
  opacity: 0;
  visibility: hidden;
  transition: opacity var(--wl-transition-duration, 200ms), visibility var(--wl-transition-duration, 200ms);
}
.walkloom-hotspot__card--visible { opacity: 1; visibility: visible; }
.walkloom-hotspot__card-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; margin-bottom: 2px; }
.walkloom-hotspot__card-title { font-weight: 600; margin-bottom: 2px; }
.walkloom-hotspot__card-dismiss {
  border: none; background: transparent; color: var(--wl-color-text-secondary, #64748b);
  cursor: pointer; font-size: 16px; line-height: 1; padding: 0 2px; border-radius: 4px;
}
.walkloom-hotspot__card-dismiss:hover { color: var(--wl-color-text, #09090b); }
.walkloom-hotspot__card-body { color: var(--wl-color-text-secondary, #64748b); }
.walkloom-hotspot__card-actions { margin-top: 8px; display: flex; justify-content: flex-end; }
.walkloom-hotspot__card-cta { padding: 5px 10px; font-size: 12px; }

/* ─── Progress bar ────────────────────────── */

.walkloom-progress-bar { height: 4px; border-radius: 2px; background: var(--wl-color-border, #e2e8f0); overflow: hidden; }
.walkloom-progress-bar__fill { height: 100%; background: var(--wl-color-primary, #4f46e5); transition: width var(--wl-transition-duration, 200ms) var(--wl-transition-easing, ease); }
.walkloom-progress-text { font-size: var(--wl-font-size-sm, 12px); color: var(--wl-color-text-secondary, #64748b); font-variant-numeric: tabular-nums; }

.walkloom-progress-chapters { display: flex; flex-direction: column; gap: 6px; padding: 12px var(--wl-spacing-padding, 20px) 0; }
.walkloom-progress-chapters__track { display: flex; width: 100%; gap: 4px; }
.walkloom-progress-chapters__marker {
  flex: 1;
  height: 2px;
  background: var(--wl-color-border, #e2e8f0);
  transition: background var(--wl-transition-duration, 200ms) var(--wl-transition-easing, ease);
}
.walkloom-progress-chapters__marker--completed { background: var(--wl-color-primary, #4f46e5); opacity: .55; }
.walkloom-progress-chapters__marker--current { background: var(--wl-color-primary, #4f46e5); }
.walkloom-progress-chapters__label {
  font-size: var(--wl-font-size-sm, 12px);
  letter-spacing: .14em;
  text-transform: uppercase;
  color: var(--wl-color-text-secondary, #64748b);
  font-variant-numeric: tabular-nums;
}

.walkloom-progress-stories { padding: 8px var(--wl-spacing-padding, 20px) 0; }
.walkloom-progress-stories__track { display: flex; width: 100%; gap: 4px; }
.walkloom-progress-stories__segment {
  flex: 1;
  height: 3px;
  border-radius: 999px;
  background: var(--wl-color-border, #e2e8f0);
}
.walkloom-progress-stories__segment--completed { background: var(--wl-color-primary, #4f46e5); opacity: .65; }
.walkloom-progress-stories__segment--current { background: var(--wl-color-primary, #4f46e5); }

.walkloom-sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0,0,0,0); white-space: nowrap; border: 0; }

/* ─── Accessibility & environment ─────────── */

@media (max-width: 480px) {
  .walkloom-tooltip { min-width: 0; }
  .walkloom-slideout--left, .walkloom-slideout--right { width: 100vw; }
}

@media (pointer: coarse) {
  .walkloom-btn, .walkloom-modal__btn, .walkloom-banner__cta { min-height: 44px; }
  .walkloom-tooltip__close, .walkloom-modal__close, .walkloom-slideout__close, .walkloom-banner__close { width: 44px; height: 44px; }
}

@media (prefers-reduced-motion: reduce) {
  .walkloom-tooltip, .walkloom-modal, .walkloom-modal__content, .walkloom-slideout,
  .walkloom-banner, .walkloom-hotspot__card, .walkloom-beacon__pulse, .walkloom-progress-bar__fill,
  .walkloom-letterbox__bar, .walkloom-progress-chapters__marker,
  .walkloom-tooltip__instruction-dot {
    transition: none !important;
    animation: none !important;
  }
  /* Shaking is exactly what reduced motion asks us not to do; flash instead. */
  .walkloom-tooltip[data-nudge] {
    animation: walkloom-nudge-flash 420ms ease !important;
  }
  @keyframes walkloom-nudge-flash {
    0%, 100% { opacity: 1; }
    50% { opacity: .55; }
  }
  /* Bars still frame the step, they just do not slide in. */
  .walkloom-letterbox__bar--top, .walkloom-letterbox__bar--bottom { transform: none; }
}

@media (forced-colors: active) {
  .walkloom-tooltip, .walkloom-modal__content, .walkloom-slideout, .walkloom-hotspot__card, .walkloom-banner { border: 2px solid CanvasText; }
  .walkloom-btn--primary, .walkloom-modal__btn--primary { border: 2px solid ButtonText; }
  .walkloom-modal__input { border: 2px solid CanvasText; }
  .walkloom-letterbox { display: none; }
  .walkloom-beacon__dot { background: Highlight; forced-color-adjust: none; }
}
`;
