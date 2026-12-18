import { getGlobalNonce } from '@walkloom/core';

export const CHECKLIST_THEME_NAMES = [
  'default',
  'gradient-header',
  'cards',
  'numbered',
  'progress-ring',
  'compact',
  'gif-banner',
  'midnight',
  'celebration',
  'brutalist',
  'minimal',
  'glass',
  'sketch',
  'neon',
  'cinematic',
] as const;

export type ChecklistThemeName = (typeof CHECKLIST_THEME_NAMES)[number];

export interface ChecklistThemeTokens {
  bg?: string;
  text?: string;
  textSecondary?: string;
  border?: string;
  accent?: string;
  accentText?: string;
  headerBg?: string;
  headerText?: string;
  cardBg?: string;
  shadow?: string;
  radius?: string;
  gradientFrom?: string;
  gradientTo?: string;
}

const CHECKLIST_THEME_STYLE_ID = 'walkloom-checklist-themes';

export const CHECKLIST_THEMES_CSS = `
.walkloom-checklist[data-checklist-theme] {
  --wl-cl-bg: var(--wl-color-bg, #ffffff);
  --wl-cl-text: var(--wl-color-text, #1e293b);
  --wl-cl-muted: var(--wl-color-text-secondary, #64748b);
  --wl-cl-border: var(--wl-color-border, rgba(15, 23, 42, 0.1));
  --wl-cl-accent: var(--wl-color-primary, #4f46e5);
  --wl-cl-accent-text: #ffffff;
  --wl-cl-header-bg: transparent;
  --wl-cl-header-text: var(--wl-cl-text);
  --wl-cl-card-bg: transparent;
  --wl-cl-shadow: 0 20px 60px rgba(0, 0, 0, 0.12), 0 4px 16px rgba(0, 0, 0, 0.08);
  --wl-cl-radius: 12px;
}

.walkloom-checklist[data-checklist-theme] .walkloom-checklist__panel {
  background: var(--wl-cl-bg);
  border-color: var(--wl-cl-border);
  border-radius: var(--wl-cl-radius);
  box-shadow: var(--wl-cl-shadow);
  color: var(--wl-cl-text);
}

.walkloom-checklist[data-checklist-theme] .walkloom-checklist__header {
  background: var(--wl-cl-header-bg);
  color: var(--wl-cl-header-text);
  border-bottom-color: var(--wl-cl-border);
}

.walkloom-checklist[data-checklist-theme] .walkloom-checklist__title {
  color: var(--wl-cl-header-text);
}

.walkloom-checklist[data-checklist-theme] .walkloom-checklist__trigger:not(.walkloom-checklist__split-toggle),
.walkloom-checklist[data-checklist-theme] .walkloom-checklist__split,
.walkloom-checklist[data-checklist-theme] .walkloom-checklist__progress-fill,
.walkloom-checklist[data-checklist-theme]:not([data-checklist-theme="numbered"]) .walkloom-checklist__item--completed .walkloom-checklist__item-check {
  background: var(--wl-cl-accent);
  border-color: var(--wl-cl-accent);
  color: var(--wl-cl-accent-text);
}

/* 1. Gradient Header (panel header + clean row hierarchy) */
.walkloom-checklist[data-checklist-theme="gradient-header"] {
  --wl-cl-grad-from: #4f46e5;
  --wl-cl-grad-to: #7c3aed;
  --wl-cl-header-bg: linear-gradient(135deg, var(--wl-cl-grad-from), var(--wl-cl-grad-to));
  --wl-cl-header-text: #ffffff;
  --wl-cl-radius: 14px;
}
.walkloom-checklist[data-checklist-theme="gradient-header"] .walkloom-checklist__panel {
  overflow: hidden;
}
.walkloom-checklist[data-checklist-theme="gradient-header"] .walkloom-checklist__subtitle,
.walkloom-checklist[data-checklist-theme="gradient-header"] .walkloom-checklist__progress-info,
.walkloom-checklist[data-checklist-theme="gradient-header"] .walkloom-checklist__close,
.walkloom-checklist[data-checklist-theme="gradient-header"] .walkloom-checklist__icon-btn {
  color: rgba(255, 255, 255, 0.9);
}
.walkloom-checklist[data-checklist-theme="gradient-header"] .walkloom-checklist__progress-bar {
  background: rgba(255, 255, 255, 0.25);
}
.walkloom-checklist[data-checklist-theme="gradient-header"] .walkloom-checklist__progress-fill {
  background: #ffffff;
}
.walkloom-checklist[data-checklist-theme="gradient-header"] .walkloom-checklist__item + .walkloom-checklist__item {
  border-top: 1px solid rgba(15, 23, 42, 0.06);
}
.walkloom-checklist[data-checklist-theme="gradient-header"] .walkloom-checklist__trigger:not(.walkloom-checklist__split-toggle),
.walkloom-checklist[data-checklist-theme="gradient-header"] .walkloom-checklist__split {
  background: linear-gradient(135deg, var(--wl-cl-grad-from), var(--wl-cl-grad-to));
}
.walkloom-checklist[data-checklist-theme="gradient-header"]:not([data-launcher-custom]) .walkloom-checklist__trigger {
  width: auto;
  min-width: 56px;
  height: 44px;
  padding: 0 18px;
  border-radius: 999px;
}
.walkloom-checklist[data-checklist-theme="gradient-header"]:not([data-launcher-custom]) .walkloom-checklist__ring,
.walkloom-checklist[data-checklist-theme="compact"]:not([data-launcher-custom]) .walkloom-checklist__ring,
.walkloom-checklist[data-checklist-theme="celebration"].walkloom-checklist--done:not([data-launcher-custom]) .walkloom-checklist__ring {
  display: none;
}

/* 2. Cards (each step is a framed card inside a tinted panel tray) */
.walkloom-checklist[data-checklist-theme="cards"] .walkloom-checklist__items {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  background: #f8fafc;
}
.walkloom-checklist[data-checklist-theme="cards"] .walkloom-checklist__item {
  border: 1px solid var(--wl-cl-border);
  border-radius: 10px;
  padding: 10px 12px;
  background: var(--wl-cl-card-bg, #ffffff);
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.05);
}
.walkloom-checklist[data-checklist-theme="cards"] .walkloom-checklist__item:hover {
  border-color: var(--wl-cl-accent);
  transform: translateY(-1px);
}
.walkloom-checklist[data-checklist-theme="cards"] .walkloom-checklist__item--completed {
  background: #ecfdf5;
  border-color: #86efac;
}
.walkloom-checklist[data-checklist-theme="cards"] .walkloom-checklist__item--completed .walkloom-checklist__item-check {
  background: #10b981;
  border-color: #10b981;
}
.walkloom-checklist[data-checklist-theme="cards"] .walkloom-checklist__item--completed .walkloom-checklist__item-title {
  color: #065f46;
  text-decoration: none;
}

/* 3. Numbered Steps (true ordered list layout: persistent 1, 2, 3... counters on every row) */
.walkloom-checklist[data-checklist-theme="numbered"] .walkloom-checklist__items {
  counter-reset: wl-cl-step;
  padding: 6px 0;
}
.walkloom-checklist[data-checklist-theme="numbered"] .walkloom-checklist__item {
  counter-increment: wl-cl-step;
  align-items: center;
  padding: 11px 16px;
}
.walkloom-checklist[data-checklist-theme="numbered"] .walkloom-checklist__item + .walkloom-checklist__item {
  border-top: 1px solid rgba(15, 23, 42, 0.06);
}
.walkloom-checklist[data-checklist-theme="numbered"] .walkloom-checklist__item-check {
  width: 24px;
  height: 24px;
  min-width: 24px;
  margin-top: 0;
  border-radius: 7px;
  border: 1.5px solid var(--wl-cl-accent);
  background: rgba(79, 70, 229, 0.08);
  color: var(--wl-cl-accent);
  font-size: 12px;
  font-weight: 700;
}
.walkloom-checklist[data-checklist-theme="numbered"] .walkloom-checklist__item-check svg {
  display: none;
}
.walkloom-checklist[data-checklist-theme="numbered"] .walkloom-checklist__item-check::before {
  content: counter(wl-cl-step);
}
.walkloom-checklist[data-checklist-theme="numbered"] .walkloom-checklist__item--completed .walkloom-checklist__item-check {
  border-color: #16a34a;
  background: #dcfce7;
  color: #15803d;
}
.walkloom-checklist[data-checklist-theme="numbered"] .walkloom-checklist__item--completed .walkloom-checklist__item-title {
  text-decoration: none;
  color: #15803d;
}
.walkloom-checklist[data-checklist-theme="numbered"] .walkloom-checklist__item--skipped .walkloom-checklist__item-check {
  border-color: #cbd5e1;
  background: #f1f5f9;
  color: #64748b;
}

/* 4. Progress Ring (conic circular progress ring directly inside the modal header) */
.walkloom-checklist[data-checklist-theme="progress-ring"] .walkloom-checklist__header-ring {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  flex-shrink: 0;
  border-radius: 50%;
  padding: 4px;
  background: conic-gradient(var(--wl-cl-accent) var(--wl-checklist-progress, 0%), rgba(148, 163, 184, 0.24) 0);
}
.walkloom-checklist[data-checklist-theme="progress-ring"] .walkloom-checklist__header-ring-text {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  border-radius: 50%;
  background: var(--wl-cl-bg);
  color: var(--wl-cl-text);
  font-size: 10px;
  font-weight: 800;
  line-height: 1;
}
.walkloom-checklist[data-checklist-theme="progress-ring"] .walkloom-checklist__progress-bar {
  display: none;
}
.walkloom-checklist[data-checklist-theme="progress-ring"][data-launcher="ring"] .walkloom-checklist__trigger {
  background: conic-gradient(var(--wl-cl-accent) var(--wl-checklist-progress, 0%), rgba(148, 163, 184, 0.25) 0);
  color: var(--wl-cl-text);
  padding: 4px;
}
.walkloom-checklist[data-checklist-theme="progress-ring"][data-launcher="ring"] .walkloom-checklist__ring {
  display: none;
}
.walkloom-checklist[data-checklist-theme="progress-ring"][data-launcher="ring"] .walkloom-checklist__count {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  border-radius: 50%;
  background: var(--wl-cl-bg);
  color: var(--wl-cl-text);
  font-weight: 800;
}

/* 5. Compact (dense modal layout with slim header pill + single-line rows) */
.walkloom-checklist[data-checklist-theme="compact"] .walkloom-checklist__panel {
  width: 268px;
}
.walkloom-checklist[data-checklist-theme="compact"] .walkloom-checklist__header {
  padding: 10px 12px 9px;
}
.walkloom-checklist[data-checklist-theme="compact"] .walkloom-checklist__title-row {
  margin-bottom: 6px;
}
.walkloom-checklist[data-checklist-theme="compact"] .walkloom-checklist__header-pill {
  display: inline-flex;
  align-items: center;
  padding: 1px 7px;
  border-radius: 999px;
  background: rgba(79, 70, 229, 0.1);
  color: var(--wl-cl-accent);
  font-size: 11px;
  font-weight: 700;
  flex-shrink: 0;
}
.walkloom-checklist[data-checklist-theme="compact"] .walkloom-checklist__progress-bar {
  height: 3px;
}
.walkloom-checklist[data-checklist-theme="compact"] .walkloom-checklist__items {
  padding: 4px 0;
}
.walkloom-checklist[data-checklist-theme="compact"] .walkloom-checklist__item {
  padding: 7px 12px;
  gap: 9px;
}
.walkloom-checklist[data-checklist-theme="compact"] .walkloom-checklist__item-title {
  font-size: 13px;
}
.walkloom-checklist[data-checklist-theme="compact"] .walkloom-checklist__item-description,
.walkloom-checklist[data-checklist-theme="compact"] .walkloom-checklist__subtitle,
.walkloom-checklist[data-checklist-theme="compact"] .walkloom-checklist__progress-info {
  display: none;
}
.walkloom-checklist[data-checklist-theme="compact"]:not([data-launcher-custom]) .walkloom-checklist__trigger {
  width: auto;
  min-width: 44px;
  height: 40px;
  padding: 0 14px;
  border-radius: 999px;
}

/* 6. GIF Banner (full-bleed banner media above header title) */
.walkloom-checklist[data-checklist-theme="gif-banner"] .walkloom-checklist__panel {
  overflow: hidden;
}
.walkloom-checklist[data-checklist-theme="gif-banner"] .walkloom-checklist__header {
  padding-top: 0;
}
.walkloom-checklist[data-checklist-theme="gif-banner"] .walkloom-checklist__banner {
  margin: 0 -16px 12px;
  overflow: hidden;
  border-bottom: 1px solid var(--wl-cl-border);
}
.walkloom-checklist[data-checklist-theme="gif-banner"] .walkloom-checklist__subtitle {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.walkloom-checklist[data-checklist-theme="gif-banner"] .walkloom-checklist__subtitle img,
.walkloom-checklist[data-checklist-theme="gif-banner"] .walkloom-checklist__subtitle video {
  order: -1;
  width: 100%;
  border-radius: 8px;
  object-fit: cover;
}

/* 7. Midnight */
.walkloom-checklist[data-checklist-theme="midnight"] {
  --wl-cl-bg: #0f172a;
  --wl-cl-text: #f8fafc;
  --wl-cl-muted: #94a3b8;
  --wl-cl-border: #1e293b;
  --wl-cl-accent: #8b5cf6;
  --wl-cl-header-bg: #111827;
  --wl-cl-header-text: #f8fafc;
  --wl-cl-card-bg: #1e293b;
  --wl-cl-shadow: 0 24px 64px rgba(0, 0, 0, 0.55);
}
.walkloom-checklist[data-checklist-theme="midnight"] .walkloom-checklist__subtitle,
.walkloom-checklist[data-checklist-theme="midnight"] .walkloom-checklist__progress-info,
.walkloom-checklist[data-checklist-theme="midnight"] .walkloom-checklist__item-description {
  color: #94a3b8;
}
.walkloom-checklist[data-checklist-theme="midnight"] .walkloom-checklist__item-title {
  color: #f8fafc;
}
.walkloom-checklist[data-checklist-theme="midnight"] .walkloom-checklist__item:hover {
  background: rgba(139, 92, 246, 0.14);
}
.walkloom-checklist[data-checklist-theme="midnight"] .walkloom-checklist__progress-bar {
  background: #1e293b;
}

/* 8. Celebration */
.walkloom-checklist[data-checklist-theme="celebration"].walkloom-checklist--done {
  --wl-cl-accent: #10b981;
  --wl-cl-border: #86efac;
  --wl-cl-header-bg: #ecfdf5;
  --wl-cl-header-text: #065f46;
}
.walkloom-checklist[data-checklist-theme="celebration"].walkloom-checklist--done .walkloom-checklist__panel {
  border-color: #10b981;
  box-shadow: 0 20px 50px rgba(16, 185, 129, 0.2);
}
.walkloom-checklist[data-checklist-theme="celebration"].walkloom-checklist--done:not([data-launcher-custom]) .walkloom-checklist__trigger {
  width: auto;
  min-width: 56px;
  height: 44px;
  padding: 0 16px;
  border-radius: 999px;
  background: #10b981;
}
.walkloom-checklist[data-checklist-theme="celebration"].walkloom-checklist--done .walkloom-checklist__footer {
  background: #ecfdf5;
  color: #065f46;
  font-weight: 700;
}

/* 9. Brutalist */
.walkloom-checklist[data-checklist-theme="brutalist"] {
  --wl-cl-bg: #ffffff;
  --wl-cl-text: #1a1a1a;
  --wl-cl-muted: #52525b;
  --wl-cl-border: #1a1a1a;
  --wl-cl-accent: #1a1a1a;
  --wl-cl-header-bg: #fde047;
  --wl-cl-header-text: #1a1a1a;
  --wl-cl-shadow: 4px 4px 0 #1a1a1a;
  --wl-cl-radius: 10px;
}
.walkloom-checklist[data-checklist-theme="brutalist"] .walkloom-checklist__panel,
.walkloom-checklist[data-checklist-theme="brutalist"] .walkloom-checklist__trigger:not(.walkloom-checklist__split-toggle),
.walkloom-checklist[data-checklist-theme="brutalist"] .walkloom-checklist__split,
.walkloom-checklist[data-checklist-theme="brutalist"] .walkloom-checklist__pill {
  border: 2.5px solid #1a1a1a;
  box-shadow: 4px 4px 0 #1a1a1a;
}
.walkloom-checklist[data-checklist-theme="brutalist"] .walkloom-checklist__trigger,
.walkloom-checklist[data-checklist-theme="brutalist"] .walkloom-checklist__split {
  background: #fde047;
  color: #1a1a1a;
}
.walkloom-checklist[data-checklist-theme="brutalist"] .walkloom-checklist__split-toggle {
  border: 0;
  border-inline-start: 2px solid #1a1a1a;
  box-shadow: none;
}
.walkloom-checklist[data-checklist-theme="brutalist"] .walkloom-checklist__header {
  border-bottom: 2.5px solid #1a1a1a;
}
.walkloom-checklist[data-checklist-theme="brutalist"] .walkloom-checklist__item:hover {
  background: #fef9c3;
}

/* 10. Minimal (WalkLoom) */
.walkloom-checklist[data-checklist-theme="minimal"] {
  --wl-cl-border: #e2e8f0;
  --wl-cl-accent: #0f172a;
  --wl-cl-shadow: 0 8px 24px rgba(15, 23, 42, 0.08);
  --wl-cl-radius: 8px;
}

/* 11. Glass (WalkLoom) */
.walkloom-checklist[data-checklist-theme="glass"] {
  --wl-cl-bg: rgba(255, 255, 255, 0.78);
  --wl-cl-border: rgba(255, 255, 255, 0.55);
  --wl-cl-accent: #2563eb;
  --wl-cl-shadow: 0 20px 50px rgba(15, 23, 42, 0.16);
  --wl-cl-radius: 16px;
}
.walkloom-checklist[data-checklist-theme="glass"] .walkloom-checklist__panel {
  backdrop-filter: blur(16px);
  -webkit-backdrop-filter: blur(16px);
}

/* 12. Sketch (WalkLoom) */
.walkloom-checklist[data-checklist-theme="sketch"] {
  --wl-cl-bg: #fffdf7;
  --wl-cl-text: #1c1917;
  --wl-cl-muted: #57534e;
  --wl-cl-border: #292524;
  --wl-cl-accent: #ea580c;
  --wl-cl-header-bg: #fffbeb;
  --wl-cl-shadow: 3px 3px 0 rgba(28, 25, 23, 0.85);
  --wl-cl-radius: 14px 10px 16px 12px;
}
.walkloom-checklist[data-checklist-theme="sketch"] .walkloom-checklist__panel {
  border-width: 2px;
}
.walkloom-checklist[data-checklist-theme="sketch"] .walkloom-checklist__header {
  border-bottom-style: dashed;
}

/* 13. Neon (WalkLoom) */
.walkloom-checklist[data-checklist-theme="neon"] {
  --wl-cl-bg: #09090b;
  --wl-cl-text: #fafafa;
  --wl-cl-muted: #a1a1aa;
  --wl-cl-border: #06b6d4;
  --wl-cl-accent: #06b6d4;
  --wl-cl-accent-text: #09090b;
  --wl-cl-header-bg: #09090b;
  --wl-cl-header-text: #67e8f9;
  --wl-cl-shadow: 0 0 28px rgba(6, 182, 212, 0.28);
}
.walkloom-checklist[data-checklist-theme="neon"] .walkloom-checklist__item-title {
  color: #fafafa;
}
.walkloom-checklist[data-checklist-theme="neon"] .walkloom-checklist__progress-fill {
  background: linear-gradient(90deg, #06b6d4, #ec4899);
}

/* 14. Cinematic (WalkLoom) */
.walkloom-checklist[data-checklist-theme="cinematic"] {
  --wl-cl-bg: #111827;
  --wl-cl-text: #f9fafb;
  --wl-cl-muted: #9ca3af;
  --wl-cl-border: rgba(245, 158, 11, 0.35);
  --wl-cl-accent: #f59e0b;
  --wl-cl-accent-text: #111827;
  --wl-cl-header-bg: #0b0f19;
  --wl-cl-header-text: #fde68a;
  --wl-cl-shadow: 0 24px 64px rgba(0, 0, 0, 0.6);
}
.walkloom-checklist[data-checklist-theme="cinematic"] .walkloom-checklist__item-title {
  color: #f9fafb;
}
`;

function rootOf(container: HTMLElement | ShadowRoot): Document | ShadowRoot {
  return container instanceof ShadowRoot ? container : document;
}

/** Idempotently injects the built-in checklist theme preset CSS. */
export function injectChecklistThemes(
  container: HTMLElement | ShadowRoot = document.head,
  nonce?: string,
): HTMLStyleElement {
  const existing = rootOf(container).getElementById(CHECKLIST_THEME_STYLE_ID);
  if (existing instanceof HTMLStyleElement) return existing;
  const style = document.createElement('style');
  style.id = CHECKLIST_THEME_STYLE_ID;
  const cspNonce = nonce ?? getGlobalNonce();
  if (cspNonce) style.nonce = cspNonce;
  style.textContent = CHECKLIST_THEMES_CSS;
  container.appendChild(style);
  return style;
}

export function removeChecklistThemes(container: Document | ShadowRoot = document): void {
  container.getElementById(CHECKLIST_THEME_STYLE_ID)?.remove();
}
