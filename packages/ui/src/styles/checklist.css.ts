export const checklistStyles = `
.walkloom-checklist {
  position: fixed;
  z-index: var(--wl-z-index, 10000);
  font-family: var(--wl-font-family, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif);
}

.walkloom-checklist[data-position="bottom-right"] {
  bottom: 20px;
  right: 20px;
}

.walkloom-checklist[data-position="bottom-left"] {
  bottom: 20px;
  left: 20px;
}

.walkloom-checklist[data-position="top-right"] {
  top: 20px;
  right: 20px;
}

.walkloom-checklist[data-position="top-left"] {
  top: 20px;
  left: 20px;
}

/* Always-open layouts: no floating trigger, the panel is the widget. */
.walkloom-checklist[data-position="inline"] {
  position: static;
  display: block;
}

.walkloom-checklist[data-position="sidebar"] {
  top: 0;
  bottom: 0;
  inset-inline-end: 0;
}

/* A dragged widget is offset from wherever its corner put it. */
.walkloom-checklist--dragged {
  transform: translate(var(--wl-checklist-x, 0), var(--wl-checklist-y, 0));
}

/* ─── Trigger Button ────────────────────── */

.walkloom-checklist__trigger {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 56px;
  height: 56px;
  border-radius: 50%;
  border: none;
  background: var(--wl-color-primary, #4f46e5);
  color: #fff;
  cursor: pointer;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15), 0 1px 3px rgba(0, 0, 0, 0.1);
  transition: transform 0.2s ease, box-shadow 0.2s ease;
  position: relative;
  padding: 0;
}

.walkloom-checklist__trigger:hover {
  transform: scale(1.08);
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.2), 0 2px 6px rgba(0, 0, 0, 0.12);
}

.walkloom-checklist__trigger:active {
  transform: scale(0.96);
}

.walkloom-checklist__trigger:focus-visible {
  outline: 2px solid var(--wl-color-primary, #4f46e5);
  outline-offset: 3px;
}

.walkloom-checklist__ring {
  width: 44px;
  height: 44px;
  transform: rotate(-90deg);
  position: absolute;
}

.walkloom-checklist__ring-progress {
  transition: stroke-dashoffset 0.6s cubic-bezier(0.4, 0, 0.2, 1);
}

.walkloom-checklist__count{font-size:12px;font-weight:700;letter-spacing:-0.02em;position:relative;z-index:1;white-space:nowrap}
.walkloom-checklist__launcher-icon,.walkloom-checklist__mini-ring{display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;position:relative;z-index:1}
.walkloom-checklist__mini-ring{width:18px;height:18px;transform:rotate(-90deg)}
.walkloom-checklist__mini-ring-progress,.walkloom-checklist__launcher-bar-fill{transition:stroke-dashoffset .45s ease,width .45s ease}
.walkloom-checklist__trigger--pill,.walkloom-checklist__trigger--chip,.walkloom-checklist__trigger--progress-pill,.walkloom-checklist__trigger--dock,.walkloom-checklist__trigger--minimal-dot{width:auto;min-width:44px;gap:8px;border-radius:999px}
.walkloom-checklist__trigger--pill,.walkloom-checklist__trigger--progress-pill{height:42px;padding:0 16px}
.walkloom-checklist__trigger--chip{height:34px;padding:0 12px;border-radius:10px}
.walkloom-checklist__trigger--progress-pill{overflow:hidden}
.walkloom-checklist__trigger--fill::before,.walkloom-checklist__split--fill .walkloom-checklist__split-action::before{content:'';position:absolute;inset:0;width:var(--wl-checklist-progress,0%);background:rgba(255,255,255,.22);pointer-events:none;transition:width .45s ease}
.walkloom-checklist__trigger--icon-badge{width:48px;height:48px;border-radius:14px}
.walkloom-checklist__trigger--dock{height:38px;padding:0 16px;border-radius:10px 10px 0 0;border-bottom-width:0}
.walkloom-checklist[data-launcher="dock"][data-position^="bottom-"]{bottom:0}
.walkloom-checklist[data-launcher="dock"][data-position^="top-"]{top:0}
.walkloom-checklist[data-launcher="dock"][data-position^="top-"] .walkloom-checklist__trigger--dock{border-radius:0 0 10px 10px;border-bottom-width:1px;border-top-width:0}
.walkloom-checklist[data-launcher="dock"][data-position^="bottom-"] .walkloom-checklist__panel{bottom:50px}
.walkloom-checklist[data-launcher="dock"][data-position^="top-"] .walkloom-checklist__panel{top:50px}
.walkloom-checklist__trigger--minimal-dot{height:36px;padding:0 12px;gap:0}
.walkloom-checklist__trigger--minimal-dot .walkloom-checklist__count{max-width:0;opacity:0;overflow:hidden;transition:max-width .25s ease,opacity .2s ease,margin-inline-start .2s ease}
.walkloom-checklist__trigger--minimal-dot:hover .walkloom-checklist__count,.walkloom-checklist__trigger--minimal-dot:focus-visible .walkloom-checklist__count,.walkloom-checklist__trigger--minimal-dot[aria-expanded="true"] .walkloom-checklist__count{max-width:180px;opacity:1;margin-inline-start:7px}
.walkloom-checklist__split{position:relative;display:inline-flex;align-items:stretch;height:42px;border-radius:999px;background:var(--wl-color-primary,#4f46e5);color:#fff;box-shadow:0 4px 12px rgba(0,0,0,.15),0 1px 3px rgba(0,0,0,.1)}
.walkloom-checklist__split-action,.walkloom-checklist__split-toggle{position:relative;display:inline-flex;align-items:center;justify-content:center;gap:7px;border:0;background:transparent;color:inherit;font:inherit;cursor:pointer;padding:0}
.walkloom-checklist__split-action{padding:0 12px 0 14px;border-start-start-radius:inherit;border-end-start-radius:inherit;max-width:220px}
.walkloom-checklist__split-action .walkloom-checklist__count{overflow:hidden;text-overflow:ellipsis}
.walkloom-checklist__split-toggle{width:36px;height:auto;border-radius:0;border-start-end-radius:inherit;border-end-end-radius:inherit;border-inline-start:1px solid rgba(255,255,255,.28);box-shadow:none}
.walkloom-checklist__split-toggle:hover,.walkloom-checklist__split-action:hover{transform:none;box-shadow:none;background:rgba(0,0,0,.08)}
.walkloom-checklist__split-toggle[aria-expanded="true"] .walkloom-checklist__split-caret{transform:rotate(180deg)}
.walkloom-checklist__launcher-bar{position:absolute;inset-inline:10px;bottom:4px;height:2.5px;border-radius:2px;background:rgba(255,255,255,.28);overflow:hidden;pointer-events:none}
.walkloom-checklist__launcher-bar-fill{display:block;height:100%;background:currentColor}
.walkloom-checklist__launcher-badge{position:absolute;top:-6px;inset-inline-end:-6px;min-width:20px;height:20px;padding:0 5px;border-radius:999px;border:2px solid var(--wl-color-bg,#fff);background:#ef4444;color:#fff;font-size:11px;font-weight:800;line-height:16px;text-align:center;z-index:2;pointer-events:none}
.walkloom-checklist__launcher-pulse{position:absolute;top:-3px;inset-inline-start:-3px;width:10px;height:10px;border-radius:50%;background:#22c55e;box-shadow:0 0 0 2px var(--wl-color-bg,#fff);animation:walkloom-pulse 1.8s ease-out infinite;pointer-events:none}
@keyframes walkloom-pulse{0%{box-shadow:0 0 0 0 rgba(34,197,94,.65)}70%{box-shadow:0 0 0 8px rgba(34,197,94,0)}100%{box-shadow:0 0 0 0 rgba(34,197,94,0)}}
.walkloom-checklist[data-launcher-shape] .walkloom-checklist__trigger,.walkloom-checklist[data-launcher-shape] .walkloom-checklist__split{border-radius:var(--wl-cl-lr)}
@media (max-width:640px){.walkloom-checklist[data-launcher-collapse="true"] .walkloom-checklist__split-action{display:none}.walkloom-checklist[data-launcher-collapse="true"] .walkloom-checklist__split-toggle{width:44px;height:44px;border-inline-start:0;border-radius:999px}.walkloom-checklist[data-launcher-collapse="true"] .walkloom-checklist__trigger:not(.walkloom-checklist__trigger--ring){width:46px;height:46px;padding:0}.walkloom-checklist[data-launcher-collapse="true"] .walkloom-checklist__trigger:not(.walkloom-checklist__trigger--ring) .walkloom-checklist__count{display:none}}

/* ─── Panel ─────────────────────────────── */

.walkloom-checklist__panel {
  position: absolute;
  width: 320px;
  max-height: 480px;
  overflow-y: auto;
  background: var(--wl-color-bg, #ffffff);
  border-radius: 12px;
  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.12), 0 4px 16px rgba(0, 0, 0, 0.08);
  border: 1px solid var(--wl-color-border, rgba(0, 0, 0, 0.08));
  animation: walkloom-checklist-in 0.25s cubic-bezier(0.4, 0, 0.2, 1);
}

.walkloom-checklist[data-position="bottom-right"] .walkloom-checklist__panel,
.walkloom-checklist[data-position="bottom-left"] .walkloom-checklist__panel {
  bottom: 68px;
}

.walkloom-checklist[data-position="top-right"] .walkloom-checklist__panel,
.walkloom-checklist[data-position="top-left"] .walkloom-checklist__panel {
  top: 68px;
}

.walkloom-checklist[data-position="bottom-right"] .walkloom-checklist__panel,
.walkloom-checklist[data-position="top-right"] .walkloom-checklist__panel {
  right: 0;
}

.walkloom-checklist[data-position="bottom-left"] .walkloom-checklist__panel,
.walkloom-checklist[data-position="top-left"] .walkloom-checklist__panel {
  left: 0;
}

.walkloom-checklist[data-position="inline"] .walkloom-checklist__panel {
  position: static;
  width: 100%;
  max-width: 420px;
  animation: none;
}

.walkloom-checklist[data-position="sidebar"] .walkloom-checklist__panel {
  position: absolute;
  inset: 0;
  width: min(340px, 100vw);
  max-height: none;
  border-radius: 0;
  border-width: 0;
  border-inline-start-width: 1px;
}

@keyframes walkloom-checklist-in {
  from {
    opacity: 0;
    transform: translateY(8px) scale(0.96);
  }
  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}

/* ─── Header ────────────────────────────── */

.walkloom-checklist__header {
  padding: 16px 16px 12px;
  border-bottom: 1px solid var(--wl-color-border, rgba(0, 0, 0, 0.08));
}

.walkloom-checklist__title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
}

.walkloom-checklist__title-group {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  flex: 1;
}

.walkloom-checklist__header-ring,
.walkloom-checklist__header-pill {
  display: none;
}

.walkloom-checklist__title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  color: var(--wl-color-text, #1e293b);
  line-height: 1.3;
}

.walkloom-checklist__close {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border: none;
  background: transparent;
  color: var(--wl-color-text-secondary, #64748b);
  border-radius: 6px;
  cursor: pointer;
  padding: 0;
  flex-shrink: 0;
  transition: background 0.15s ease, color 0.15s ease;
}

.walkloom-checklist__close:hover {
  background: var(--wl-color-bg-hover, rgba(0, 0, 0, 0.05));
  color: var(--wl-color-text, #1e293b);
}

.walkloom-checklist__close:focus-visible {
  outline: 2px solid var(--wl-color-primary, #4f46e5);
  outline-offset: 1px;
}

.walkloom-checklist__subtitle {
  margin: 0 0 8px;
  font-size: 12.5px;
  line-height: 1.45;
  color: var(--wl-color-text-secondary, #64748b);
}

.walkloom-checklist__banner {
  margin-bottom: 10px;
}

.walkloom-checklist__banner img {
  display: block;
  width: 100%;
  object-fit: cover;
}

.walkloom-checklist__progress-info {
  font-size: 12px;
  color: var(--wl-color-text-secondary, #64748b);
  margin-bottom: 8px;
}

.walkloom-checklist__progress-bar {
  height: 4px;
  background: var(--wl-color-bg-hover, rgba(0, 0, 0, 0.06));
  border-radius: 2px;
  overflow: hidden;
}

.walkloom-checklist__progress-fill {
  height: 100%;
  background: var(--wl-color-primary, #4f46e5);
  border-radius: 2px;
  transition: width 0.4s cubic-bezier(0.4, 0, 0.2, 1);
}

/* ─── Items ─────────────────────────────── */

.walkloom-checklist__items {
  padding: 8px 0;
}

.walkloom-checklist__item {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 10px 16px;
  color: inherit;
  text-decoration: none;
  cursor: pointer;
  transition: background 0.15s ease;
}

.walkloom-checklist__item-chevron {
  align-self: center;
  flex-shrink: 0;
  color: var(--wl-color-text-secondary, #64748b);
  opacity: 0.7;
}

.walkloom-checklist__item-badge {
  font-size: 10px;
  font-weight: 700;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--wl-color-bg-hover, rgba(0, 0, 0, 0.06));
  color: var(--wl-color-text-secondary, #64748b);
}

.walkloom-checklist__complete-desc {
  margin: 4px 0 0;
  font-size: 12px;
  font-weight: 400;
  color: var(--wl-color-text-secondary, #64748b);
}

.walkloom-checklist__item:hover {
  background: var(--wl-color-bg-hover, rgba(0, 0, 0, 0.03));
}

.walkloom-checklist__item:focus-visible {
  outline: 2px solid var(--wl-color-primary, #4f46e5);
  outline-offset: -2px;
  border-radius: 4px;
}

.walkloom-checklist__item--completed {
  cursor: default;
}

.walkloom-checklist__item--completed .walkloom-checklist__item-title {
  text-decoration: line-through;
  color: var(--wl-color-text-secondary, #64748b);
}

.walkloom-checklist__item-check {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  min-width: 20px;
  border-radius: 50%;
  border: 2px solid var(--wl-color-border, rgba(0, 0, 0, 0.2));
  margin-top: 1px;
  transition: all 0.2s ease;
}

.walkloom-checklist__item--completed .walkloom-checklist__item-check {
  background: var(--wl-color-primary, #4f46e5);
  border-color: var(--wl-color-primary, #4f46e5);
  color: #fff;
}

.walkloom-checklist__item-content {
  flex: 1;
  min-width: 0;
}

.walkloom-checklist__item-title {
  font-size: 14px;
  font-weight: 500;
  color: var(--wl-color-text, #1e293b);
  line-height: 1.4;
  display: flex;
  align-items: center;
  gap: 6px;
}

.walkloom-checklist__item-icon {
  font-size: 16px;
  line-height: 1;
  flex-shrink: 0;
}

.walkloom-checklist__item-description {
  font-size: 12px;
  color: var(--wl-color-text-secondary, #64748b);
  margin-top: 2px;
  line-height: 1.4;
}

/* ─── Footer (completion) ───────────────── */

.walkloom-checklist__footer {
  padding: 14px 16px;
  text-align: center;
  font-size: 14px;
  font-weight: 500;
  color: var(--wl-color-primary, #4f46e5);
  border-top: 1px solid var(--wl-color-border, rgba(0, 0, 0, 0.08));
  animation: walkloom-checklist-in 0.3s ease;
}

.walkloom-checklist__badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border-radius: 50%;
  background: var(--wl-color-bg-hover, rgba(0, 0, 0, 0.05));
  font-size: 15px;
  line-height: 1;
}

.walkloom-checklist__footer-text {
  margin-inline-start: 8px;
}

/* ─── Header actions & minimize ──────────── */

.walkloom-checklist__actions {
  display: flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
}

.walkloom-checklist__icon-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border: none;
  background: transparent;
  color: var(--wl-color-text-secondary, #64748b);
  border-radius: 6px;
  cursor: pointer;
  padding: 0;
  font: inherit;
  font-size: 18px;
  line-height: 1;
  transition: background 0.15s ease, color 0.15s ease;
}

.walkloom-checklist__icon-btn:hover {
  background: var(--wl-color-bg-hover, rgba(0, 0, 0, 0.05));
  color: var(--wl-color-text, #1e293b);
}

.walkloom-checklist__icon-btn:focus-visible {
  outline: 2px solid var(--wl-color-primary, #4f46e5);
  outline-offset: 1px;
}

.walkloom-checklist__pill {
  display: inline-flex;
  align-items: center;
  min-height: 36px;
  padding: 0 14px;
  border: 1px solid var(--wl-color-border, rgba(0, 0, 0, 0.08));
  border-radius: 999px;
  background: var(--wl-color-bg, #fff);
  color: var(--wl-color-text, #1e293b);
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.12);
}

.walkloom-checklist__pill:focus-visible {
  outline: 2px solid var(--wl-color-primary, #4f46e5);
  outline-offset: 2px;
}

/* ─── Task states ───────────────────────── */

.walkloom-checklist__item--skipped .walkloom-checklist__item-title {
  text-decoration: line-through;
  opacity: 0.7;
}

.walkloom-checklist__item--in-progress .walkloom-checklist__item-check--active {
  border-color: var(--wl-color-primary, #4f46e5);
  border-style: dashed;
}

.walkloom-checklist__item--in-progress .walkloom-checklist__item-title {
  color: var(--wl-color-primary, #4f46e5);
}

.walkloom-checklist__item--skipped .walkloom-checklist__item-check {
  background: var(--wl-color-bg-hover, rgba(0, 0, 0, 0.06));
  color: var(--wl-color-text-secondary, #64748b);
}

/* ─── Completion confetti ───────────────── */

.walkloom-checklist__confetti {
  position: absolute;
  inset-inline-end: 28px;
  bottom: 28px;
  width: 0;
  height: 0;
  pointer-events: none;
}

.walkloom-checklist__confetti-piece {
  position: absolute;
  width: 7px;
  height: 7px;
  border-radius: 1px;
  background: var(--wl-color-primary, #4f46e5);
  opacity: 0;
  animation: walkloom-confetti 1.1s cubic-bezier(0.2, 0.7, 0.3, 1) var(--wl-confetti-delay, 0ms) both;
}

.walkloom-checklist__confetti-piece:nth-child(3n) { background: #f59e0b; }
.walkloom-checklist__confetti-piece:nth-child(3n + 1) { background: #10b981; }

@keyframes walkloom-confetti {
  0% { opacity: 1; transform: rotate(var(--wl-confetti-angle, 0deg)) translateY(0) scale(0.6); }
  70% { opacity: 1; }
  100% {
    opacity: 0;
    transform: rotate(var(--wl-confetti-angle, 0deg)) translateY(calc(var(--wl-confetti-distance, 60px) * -1)) scale(1);
  }
}

/* ─── Scrollbar ─────────────────────────── */

.walkloom-checklist__panel::-webkit-scrollbar {
  width: 6px;
}

.walkloom-checklist__panel::-webkit-scrollbar-track {
  background: transparent;
}

.walkloom-checklist__panel::-webkit-scrollbar-thumb {
  background: rgba(0, 0, 0, 0.12);
  border-radius: 3px;
}

.walkloom-checklist__panel::-webkit-scrollbar-thumb:hover {
  background: rgba(0, 0, 0, 0.2);
}

/* ─── Reduced Motion ────────────────────── */

@media (prefers-reduced-motion: reduce) {
  .walkloom-checklist__panel {
    animation: none;
  }
  .walkloom-checklist__trigger {
    transition: none;
  }
  .walkloom-checklist__ring-progress,
  .walkloom-checklist__mini-ring-progress,
  .walkloom-checklist__launcher-bar-fill,
  .walkloom-checklist__trigger--minimal-dot .walkloom-checklist__count {
    transition: none;
  }
  .walkloom-checklist__launcher-pulse {
    animation: none;
  }
  .walkloom-checklist__progress-fill {
    transition: none;
  }
  /* The widget never emits confetti under reduced motion, but belt and braces. */
  .walkloom-checklist__confetti {
    display: none;
  }
  .walkloom-checklist__icon-btn {
    transition: none;
  }
}
`;
