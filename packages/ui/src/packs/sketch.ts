import { defaultTheme } from '../styles/variables';
import type { WalkLoomTheme } from '../styles/variables';
import type { WalkLoomPack } from './types';

export const sketchTheme: WalkLoomTheme = /* @__PURE__ */ (() => ({
  ...defaultTheme,
  colors: {
    primary: '#1c1917',
    primaryHover: '#292524',
    primaryText: '#faf9f6',
    bg: '#faf9f6',
    text: '#1c1917',
    textSecondary: '#78716c',
    border: '#78716c',
    shadow: 'rgba(0, 0, 0, 0.08)',
    overlayBg: 'rgba(250, 249, 246, 0.6)',
    bgHover: 'rgba(28, 25, 23, 0.06)',
  },
  spacing: {
    padding: '24px',
    gap: '14px',
    borderRadius: '4px',
  },
  typography: {
    ...defaultTheme.typography,
    fontFamily: "'Segoe Print', 'Comic Neue', 'Caveat', cursive, system-ui, sans-serif",
    fontSizeBase: '15px',
    fontSizeLg: '17px',
    fontSizeSm: '12px',
  },
  transition: {
    duration: '350ms',
    easing: 'cubic-bezier(0.34, 1.56, 0.64, 1)',
  },
}))();

const SPRING_EASE = 'cubic-bezier(0.34, 1.56, 0.64, 1)';

export const sketchPack: WalkLoomPack = /* @__PURE__ */ (() => ({
  name: 'sketch',
  tokens: sketchTheme,
  components: {
    tooltip: {
      bg: '#faf9f6',
      text: '#1c1917',
      textSecondary: '#78716c',
      border: '#78716c',
      borderRadius: '4px',
      shadow: 'rgba(0, 0, 0, 0.06)',
    },
    modal: {
      bg: '#faf9f6',
      border: '#78716c',
      borderRadius: '4px',
    },
  },
  motion: {
    enter: {
      keyframes: [
        { opacity: 0, transform: 'scale(0.92) rotate(-1deg)' },
        { opacity: 1, transform: 'scale(1.02) rotate(0.3deg)' },
        { opacity: 1, transform: 'none' },
      ],
      duration: 400,
      easing: SPRING_EASE,
    },
    exit: {
      keyframes: [
        { opacity: 1, transform: 'none' },
        { opacity: 0, transform: 'scale(0.95) rotate(0.5deg)' },
      ],
      duration: 200,
      easing: 'ease-in',
    },
    stagger: { delay: 50, from: 'start', maxDelay: 200 },
  },
  camera: {
    spotlightTransition: { duration: 350, easing: SPRING_EASE },
    pushIn: 8,
  },
  frame: {
    tooltipClass: 'walkloom-sketch__tooltip',
    modalClass: 'walkloom-sketch__modal',
    progress: 'dots',
  },
  shape: {
    tooltip: {
      shape: 'handDrawnRect',
      wobble: { intensity: 0.7, seed: 42, doubleStroke: true },
      fill: '#faf9f6',
      stroke: '#78716c',
      strokeWidth: 2.5,
    },
    spotlight: {
      shape: 'handDrawnRect',
      wobble: { intensity: 0.5, seed: 123 },
    },
    wobble: { intensity: 0.7, seed: 42 },
  },
  reducedMotion: {
    motion: {
      enter: { keyframes: [{ opacity: 0 }, { opacity: 1 }], duration: 150, easing: 'ease' },
      exit: { keyframes: [{ opacity: 1 }, { opacity: 0 }], duration: 100, easing: 'ease' },
    },
    camera: { spotlightTransition: { duration: 0 }, pushIn: 0 },
  },
  css: `
.walkloom-sketch__tooltip {
  background: transparent !important;
  border: none !important;
  box-shadow: none !important;
  font-family: 'Segoe Print', 'Comic Neue', 'Caveat', cursive, system-ui, sans-serif;
}
.walkloom-sketch__tooltip .walkloom-tooltip__arrow {
  display: none;
}
.walkloom-sketch__tooltip .walkloom-tooltip__title {
  font-family: 'Segoe Print', 'Comic Neue', cursive;
  font-weight: 600;
}
.walkloom-sketch__tooltip .walkloom-tooltip__body {
  font-family: 'Segoe Print', 'Comic Neue', cursive;
  line-height: 1.7;
}
.walkloom-sketch__tooltip .walkloom-btn--primary {
  background: #1c1917;
  color: #faf9f6;
  border-radius: 4px;
  font-family: 'Segoe Print', cursive;
}
.walkloom-sketch__tooltip .walkloom-btn--ghost {
  color: #78716c;
  font-family: 'Segoe Print', cursive;
}
.walkloom-sketch__tooltip .walkloom-tooltip__dot--current {
  background: #1c1917;
}
.walkloom-sketch__modal {
  font-family: 'Segoe Print', 'Comic Neue', cursive;
  background: #faf9f6;
  border: 2.5px solid #78716c;
  border-radius: 4px;
}
.walkloom-sketch__tooltip .walkloom-progress-text,
.walkloom-sketch__tooltip .walkloom-progress-chapters__label {
  background: transparent;
  color: #78716c;
  border: 1.5px dashed #d6d3d1;
  font-family: 'Segoe Print', cursive;
  border-radius: 4px;
}
@media (prefers-reduced-motion: reduce) {
  .walkloom-sketch__tooltip .wl-shape__path {
    transition: none;
  }
}
`,
}))();
