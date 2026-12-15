import type { WalkLoomTheme } from '../styles/variables';
import { defaultTheme } from '../styles/variables';
import type { WalkLoomPack } from './types';

/**
 * Screening-room palette: a near-black warm charcoal surface, warm off-white
 * type and an amber accent. `#b45309` with white label text measures 5.0:1, so
 * the primary button clears WCAG AA at every size.
 */
export const cinematicTheme: WalkLoomTheme = /* @__PURE__ */ (() => ({
  ...defaultTheme,
  colors: {
    primary: '#b45309',
    primaryHover: '#92400e',
    primaryText: '#ffffff',
    bg: '#15161a',
    text: '#f6f2ea',
    textSecondary: '#b6afa3',
    border: 'rgba(246, 242, 234, 0.14)',
    shadow: 'rgba(0, 0, 0, 0.6)',
    overlayBg: 'rgba(6, 6, 8, 0.74)',
    bgHover: 'rgba(246, 242, 234, 0.08)',
  },
  spacing: {
    padding: '22px',
    gap: '14px',
    borderRadius: '6px',
  },
  typography: {
    ...defaultTheme.typography,
    fontSizeBase: '15px',
    fontSizeLg: '17px',
  },
  transition: {
    duration: '420ms',
    easing: 'cubic-bezier(0.22, 0.61, 0.36, 1)',
  },
}))();

/** Slow, settling ease used for the push-in and title cards. */
const CINEMA_EASE = 'cubic-bezier(0.22, 0.61, 0.36, 1)';

/**
 * **Cinematic** — for entertainment, streaming and media products.
 *
 * Letterbox bars slide in while a step is showing, the spotlight is a soft
 * vignette with a slow push-in, each step arrives as a dissolving title card
 * whose rows settle in sequence, the tooltip reads as a lower-third caption,
 * and progress is chapter markers ("Chapter 2 of 5").
 *
 * All motion is `transform`/`opacity` only, so it stays on the compositor,
 * including the title's tracking-in: a horizontal settle (`scaleX`) rather
 * than animated `letter-spacing`, which would re-lay out the text every frame.
 * It is dropped entirely under `prefers-reduced-motion`.
 */
export const cinematicPack: WalkLoomPack = /* @__PURE__ */ (() => ({
  name: 'cinematic',
  tokens: cinematicTheme,
  components: {
    tooltip: {
      bg: 'rgba(14, 15, 18, 0.94)',
      backdropFilter: 'blur(10px) saturate(140%)',
      borderRadius: '4px',
    },
    modal: {
      bg: 'rgba(14, 15, 18, 0.96)',
      backdropFilter: 'blur(14px)',
    },
    banner: { borderRadius: '0px' },
  },
  motion: {
    // Dissolve + settle: the shot resolves rather than pops in.
    enter: {
      keyframes: [
        { opacity: 0, transform: 'scale(1.035) translateY(8px)' },
        { opacity: 1, transform: 'none' },
      ],
      duration: 520,
      easing: CINEMA_EASE,
    },
    exit: {
      keyframes: [
        { opacity: 1, transform: 'none' },
        { opacity: 0, transform: 'scale(0.99) translateY(-6px)' },
      ],
      duration: 260,
      easing: 'ease-in',
    },
    // Rows arrive like credits: title, then body, then controls.
    stagger: { delay: 70, from: 'start', maxDelay: 280 },
  },
  camera: {
    spotlightTransition: { duration: 720, easing: CINEMA_EASE },
    pushIn: 26,
    vignette: 14,
  },
  frame: {
    tooltipClass: 'walkloom-cinematic__caption',
    modalClass: 'walkloom-cinematic__card',
    progress: 'chapters',
    progressLabel: (current, total) => `Chapter ${current} of ${total}`,
    letterbox: true,
  },
  reducedMotion: {
    // The look is kept; only the movement goes. Bars appear without sliding,
    // steps cross-fade, and the spotlight cuts straight to the next target.
    motion: {
      enter: { keyframes: [{ opacity: 0 }, { opacity: 1 }], duration: 160, easing: 'ease' },
      exit: { keyframes: [{ opacity: 1 }, { opacity: 0 }], duration: 120, easing: 'ease' },
    },
    camera: { spotlightTransition: { duration: 0 }, pushIn: 0, vignette: 14 },
  },
  css: `
.walkloom-cinematic__caption {
  --wl-caption-rule: rgba(180, 83, 9, 0.9);
  border-inline-start: 3px solid var(--wl-caption-rule);
  box-shadow: 0 18px 50px rgba(0, 0, 0, 0.55);
}
.walkloom-cinematic__caption .walkloom-tooltip__title,
.walkloom-cinematic__card .walkloom-modal__title {
  font-family: ui-serif, Georgia, "Times New Roman", serif;
  font-weight: 600;
  letter-spacing: 0.01em;
  text-transform: none;
}
.walkloom-cinematic__caption .walkloom-tooltip__body {
  font-size: var(--wl-font-size-base, 15px);
  line-height: 1.65;
}
/* Lower-third rule under the caption's controls. */
.walkloom-cinematic__caption .walkloom-tooltip__footer {
  border-top: 1px solid rgba(246, 242, 234, 0.1);
}
/* Title card tracking-in. Decorative, and only when motion is welcome. */
@media (prefers-reduced-motion: no-preference) {
  .walkloom-cinematic__caption[data-motion-phase="enter"] .walkloom-tooltip__title,
  .walkloom-cinematic__card[data-motion-phase="enter"] .walkloom-modal__title {
    animation: walkloom-cinematic-track 620ms ${CINEMA_EASE} both;
  }
  .walkloom-cinematic__caption .walkloom-tooltip__title { transform-origin: left center; }
  .walkloom-cinematic__card .walkloom-modal__title { transform-origin: center; }
  @keyframes walkloom-cinematic-track {
    from { transform: scaleX(1.16); opacity: 0; }
    to { transform: none; opacity: 1; }
  }
}
/* Chapter markers take the pack's amber. */
.walkloom-progress-chapters__marker--completed { background: rgba(180, 83, 9, 0.55); }
.walkloom-progress-chapters__marker--current { background: #d97706; }
/* Letterbox bars get the pack's slow, filmic slide. */
.walkloom-letterbox__bar { background: #06060a; }
.walkloom-letterbox--visible .walkloom-letterbox__bar {
  transition-duration: 700ms;
  transition-timing-function: ${CINEMA_EASE};
}
`,
}))();
