import { defaultTheme, type WalkLoomTheme } from '../styles/variables';
import type { WalkLoomPack } from './types';

/** Tactical HUD palette: slate #0b1120 with neon emerald CTA (#10b981) and #022c22 ink (>7.5:1 AA). */
export const gamingTheme: WalkLoomTheme = /* @__PURE__ */ (() => ({
  ...defaultTheme,
  colors: {
    primary: '#10b981',
    primaryHover: '#34d399',
    primaryText: '#022c22',
    bg: '#0b1120',
    text: '#ecfdf5',
    textSecondary: '#94a3b8',
    border: 'rgba(16, 185, 129, 0.35)',
    shadow: 'rgba(0, 0, 0, 0.65)',
    overlayBg: 'rgba(4, 7, 15, 0.78)',
    bgHover: 'rgba(16, 185, 129, 0.12)',
  },
  spacing: {
    padding: '18px',
    gap: '12px',
    borderRadius: '2px',
  },
  typography: {
    ...defaultTheme.typography,
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
  },
  transition: {
    duration: '150ms',
    easing: 'cubic-bezier(0.2, 0.9, 0.3, 1)',
  },
}))();

/** **Gaming** — angled HUD frame, scanlines, XP bar progress, glitch enter, reticle lock-on. */
export const gamingPack: WalkLoomPack = /* @__PURE__ */ (() => ({
  name: 'gaming',
  tokens: gamingTheme,
  components: {
    tooltip: {
      bg: '#0b1120',
      border: 'rgba(16, 185, 129, 0.5)',
      borderRadius: '2px',
    },
    modal: {
      bg: '#0b1120',
      borderRadius: '2px',
    },
  },
  motion: {
    enter: {
      keyframes: [
        { opacity: 0, transform: 'translateX(-4px) scale(0.98)' },
        { opacity: 1, transform: 'translateX(3px)' },
        { opacity: 1, transform: 'none' },
      ],
      duration: 180,
      easing: 'steps(4, end)',
    },
    exit: {
      keyframes: [
        { opacity: 1, transform: 'none' },
        { opacity: 0, transform: 'translateX(4px)' },
      ],
      duration: 110,
      easing: 'ease-out',
    },
    stagger: { delay: 25, from: 'start', maxDelay: 100 },
  },
  camera: {
    spotlightTransition: { duration: 180, easing: 'cubic-bezier(0.2, 0.9, 0.3, 1)' },
    pushIn: 24,
  },
  frame: {
    tooltipClass: 'walkloom-gaming__hud',
    modalClass: 'walkloom-gaming__modal',
    progress: 'bar',
    progressLabel: (c, t) => `QUEST ${c}/${t} · ${Math.round((c / Math.max(1, t)) * 100)} XP`,
  },
  sound: { enabled: false, enter: 'blip', complete: 'levelup' },
  reducedMotion: {
    motion: {
      enter: { keyframes: [{ opacity: 0 }, { opacity: 1 }], duration: 120, easing: 'ease' },
      exit: { keyframes: [{ opacity: 1 }, { opacity: 0 }], duration: 80, easing: 'ease' },
    },
    camera: { spotlightTransition: { duration: 0 }, pushIn: 0 },
  },
  css: `
.walkloom-gaming__hud, .walkloom-gaming__modal {
  position: relative;
  border: 1px solid rgba(16, 185, 129, 0.55);
  background-image: repeating-linear-gradient(
    0deg,
    rgba(16, 185, 129, 0.04) 0px,
    rgba(16, 185, 129, 0.04) 1px,
    transparent 1px,
    transparent 4px
  );
  clip-path: polygon(10px 0, 100% 0, 100% calc(100% - 10px), calc(100% - 10px) 100%, 0 100%, 0 10px);
}
.walkloom-gaming__hud .walkloom-btn--primary::after {
  content: " [->]";
  font-size: 11px;
  opacity: 0.78;
}
.walkloom-gaming__hud .walkloom-btn--ghost::after {
  content: " [Esc]";
  font-size: 11px;
  opacity: 0.72;
}
.walkloom-gaming__hud[data-last-step="true"] .walkloom-tooltip__title::before {
  content: "ACHIEVEMENT UNLOCKED · ";
  color: #34d399;
}
.walkloom-checklist {
  border-color: rgba(16, 185, 129, 0.5);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}
`,
}))();
