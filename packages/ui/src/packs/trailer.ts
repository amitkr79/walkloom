import { defaultTheme, type WalkLoomTheme } from '../styles/variables';
import type { WalkLoomPack } from './types';

/** Launch teaser palette: obsidian card (#0b0c14) with electric violet CTA (#7c3aed, 5.73:1 white). */
export const trailerTheme: WalkLoomTheme = /* @__PURE__ */ (() => ({
  ...defaultTheme,
  colors: {
    primary: '#7c3aed',
    primaryHover: '#6d28d9',
    primaryText: '#ffffff',
    bg: '#0b0c14',
    text: '#f8fafc',
    textSecondary: '#cbd5e1',
    border: 'rgba(248, 250, 252, 0.16)',
    shadow: 'rgba(0, 0, 0, 0.58)',
    overlayBg: 'rgba(5, 6, 12, 0.78)',
    bgHover: 'rgba(124, 58, 237, 0.16)',
  },
  spacing: {
    padding: '20px',
    gap: '12px',
    borderRadius: '10px',
  },
  transition: {
    duration: '170ms',
    easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
  },
}))();

const CUT_EASE = 'cubic-bezier(0.16, 1, 0.3, 1)';

/** **Trailer** — fast-cut launch / "what's new" teaser presentation pack. */
export const trailerPack: WalkLoomPack = /* @__PURE__ */ (() => ({
  name: 'trailer',
  tokens: trailerTheme,
  components: {
    tooltip: {
      bg: 'rgba(11, 12, 20, 0.96)',
      backdropFilter: 'blur(10px)',
      borderRadius: '10px',
    },
  },
  motion: {
    enter: {
      keyframes: [
        { opacity: 0, transform: 'translateY(10px) scale(0.95)' },
        { opacity: 1, transform: 'none' },
      ],
      duration: 180,
      easing: CUT_EASE,
    },
    exit: {
      keyframes: [
        { opacity: 1, transform: 'none' },
        { opacity: 0, transform: 'translateY(-8px) scale(0.97)' },
      ],
      duration: 110,
      easing: 'ease-in',
    },
    stagger: { delay: 30, from: 'start', maxDelay: 120 },
  },
  camera: {
    spotlightTransition: { duration: 160, easing: CUT_EASE },
    pushIn: 20,
  },
  frame: {
    tooltipClass: 'walkloom-trailer__scene',
    modalClass: 'walkloom-trailer__card',
    progress: 'bar',
    progressLabel: (c, t) => `WHAT'S NEW · ${c}/${t}`,
  },
  reducedMotion: {
    motion: {
      enter: { keyframes: [{ opacity: 0 }, { opacity: 1 }], duration: 110, easing: 'ease' },
      exit: { keyframes: [{ opacity: 1 }, { opacity: 0 }], duration: 80, easing: 'ease' },
    },
    camera: { spotlightTransition: { duration: 0 }, pushIn: 0 },
  },
  css: `
.walkloom-trailer__scene, .walkloom-trailer__card {
  border-top: 2px solid #8b5cf6;
}
.walkloom-trailer__scene .walkloom-tooltip__title,
.walkloom-trailer__card .walkloom-modal__title {
  font-weight: 700;
  letter-spacing: -0.015em;
}
@media (prefers-reduced-motion: no-preference) {
  .walkloom-trailer__scene[data-motion-phase="enter"] .walkloom-tooltip__title {
    animation: walkloom-trailer-kinetic 260ms ${CUT_EASE} both;
  }
  @keyframes walkloom-trailer-kinetic {
    from { transform: translateY(6px) scaleX(1.06); opacity: 0; }
    to { transform: none; opacity: 1; }
  }
}
`,
}))();
