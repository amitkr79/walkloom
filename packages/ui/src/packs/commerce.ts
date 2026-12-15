import { defaultTheme, type WalkLoomTheme } from '../styles/variables';
import type { WalkLoomPack } from './types';

/** Retail palette: crisp card surface, charcoal copy, ruby accent (#be123c, 6.28:1 with white). */
export const commerceTheme: WalkLoomTheme = /* @__PURE__ */ (() => ({
  ...defaultTheme,
  colors: {
    primary: '#be123c',
    primaryHover: '#9f1239',
    primaryText: '#ffffff',
    bg: '#ffffff',
    text: '#111827',
    textSecondary: '#4b5563',
    border: '#e5e7eb',
    shadow: 'rgba(17, 24, 39, 0.14)',
    overlayBg: 'rgba(17, 24, 39, 0.56)',
    bgHover: 'rgba(190, 18, 60, 0.06)',
  },
  spacing: {
    padding: '20px',
    gap: '12px',
    borderRadius: '14px',
  },
  transition: {
    duration: '220ms',
    easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
  },
}))();

const SWIPE_EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';

/** **Commerce** — fast retail & e-commerce stories, swipe cards, tap-edge nav, sticker pop. */
export const commercePack: WalkLoomPack = /* @__PURE__ */ (() => ({
  name: 'commerce',
  tokens: commerceTheme,
  components: {
    tooltip: {
      borderRadius: '16px',
      shadow: '0 14px 36px rgba(17, 24, 39, 0.16)',
    },
    beacon: { borderRadius: '999px' },
  },
  motion: {
    enter: {
      keyframes: [
        { opacity: 0, transform: 'translateX(20px) scale(0.97)' },
        { opacity: 1, transform: 'none' },
      ],
      duration: 240,
      easing: SWIPE_EASE,
    },
    exit: {
      keyframes: [
        { opacity: 1, transform: 'none' },
        { opacity: 0, transform: 'translateX(-20px) scale(0.97)' },
      ],
      duration: 160,
      easing: 'ease-in',
    },
    stagger: { delay: 35, from: 'start', maxDelay: 140 },
  },
  camera: {
    spotlightTransition: {
      duration: 240,
      spring: { stiffness: 360, damping: 24 },
    },
    pushIn: 16,
  },
  frame: {
    tooltipClass: 'walkloom-commerce__card',
    modalClass: 'walkloom-commerce__modal',
    progress: 'stories',
    progressLabel: (c, t) => `${c} of ${t}`,
    tapNavigation: true,
  },
  reducedMotion: {
    motion: {
      enter: { keyframes: [{ opacity: 0 }, { opacity: 1 }], duration: 120, easing: 'ease' },
      exit: { keyframes: [{ opacity: 1 }, { opacity: 0 }], duration: 90, easing: 'ease' },
    },
    camera: { spotlightTransition: { duration: 0 }, pushIn: 0 },
  },
  css: `
.walkloom-commerce__card[data-last-step="true"] .walkloom-btn--primary {
  box-shadow: 0 0 0 3px rgba(190, 18, 60, 0.22);
}
@media (prefers-reduced-motion: no-preference) {
  .walkloom-commerce__card[data-last-step="true"] .walkloom-tooltip__footer {
    animation: walkloom-commerce-celebrate 420ms ${SWIPE_EASE} both;
  }
  @keyframes walkloom-commerce-celebrate {
    from { transform: scale(0.96); opacity: 0.8; }
    to { transform: none; opacity: 1; }
  }
}
`,
}))();
