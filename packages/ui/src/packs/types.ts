import type { WalkLoomTheme } from '../styles/variables';
import type { ProgressStyle } from '../components/progress';
import type { PackShape } from '../shapes/types';

/** Per-component design token overrides, scoped via CSS custom properties. */
export interface ComponentTokens {
  bg?: string;
  text?: string;
  textSecondary?: string;
  border?: string;
  borderRadius?: string;
  shadow?: string;
  backdropFilter?: string;
  padding?: string;
}

export interface PackComponentOverrides {
  tooltip?: ComponentTokens;
  modal?: ComponentTokens;
  slideout?: ComponentTokens;
  banner?: ComponentTokens;
  beacon?: ComponentTokens;
  hotspot?: ComponentTokens;
}

/** Analytical spring physics parameters (damped harmonic oscillator). */
export interface SpringConfig {
  /** Spring stiffness (default 260). */
  stiffness?: number;
  /** Damping coefficient (default 20). */
  damping?: number;
  /** Mass (default 1). */
  mass?: number;
  /** Initial normalized velocity (default 0). */
  velocity?: number;
}

/** Stagger configuration for sequential child entrances. */
export interface StaggerConfig {
  /** Delay between consecutive elements in ms. */
  delay: number;
  /** Order direction: `'start'` (default), `'end'`, or `'center'`. */
  from?: 'start' | 'end' | 'center';
  /** Cap on total stagger delay in ms. */
  maxDelay?: number;
}

/** Web Animations API / CSS-keyframe compatible animation definition. */
export interface AnimationSpec {
  keyframes: Keyframe[];
  duration?: number;
  easing?: string;
  fill?: FillMode;
  delay?: number;
  iterations?: number;
  /** Analytical spring physics; compiles to a CSS `linear()` curve and settled duration. */
  spring?: SpringConfig;
}

/** How components animate through enter → hold → exit (consumed by the motion runtime). */
export interface PackMotion {
  enter?: AnimationSpec | AnimationSpec[];
  hold?: AnimationSpec | AnimationSpec[];
  exit?: AnimationSpec | AnimationSpec[];
  stagger?: number | StaggerConfig;
}

/** How the spotlight/overlay transitions between targets. */
export interface PackCamera {
  spotlightTransition?: {
    duration?: number;
    easing?: string;
    spring?: SpringConfig;
  };
  /** Initial spotlight lock-on expansion (px) for push-in on first target. */
  pushIn?: number;
  /**
   * Feathers the spotlight edge by this many px for a soft vignette instead of
   * a hard cutout. Pairs badly with `overlay.blur`, whose layer stays hard-clipped.
   */
  vignette?: number;
  /** Depth-of-field backdrop blur (px) applied around the spotlight. */
  blur?: number;
  /** Backdrop dim opacity (0–1) applied when camera depth-of-field is active. */
  dim?: number;
}

/** Frame-level customization: extra classes, progress style, surrounding chrome. */
export interface PackFrame {
  tooltipClass?: string;
  modalClass?: string;
  slideoutClass?: string;
  /** Shared vocabulary with `WalkLoomUIConfig.progressStyle`. */
  progress?: ProgressStyle;
  /**
   * Overrides the progress / step label, e.g. `(c, t) => \`Chapter ${c} of ${t}\``.
   * An explicit `labels.stepOf` on the UI config still wins.
   */
  progressLabel?: (current: number, total: number) => string;
  /**
   * Cinematic letterbox bars across the top and bottom of the viewport while a
   * step is showing. `true` uses the default 6vh bar; a number sets the height
   * in vh.
   */
  letterbox?: boolean | number;
  /** Enable thumb-friendly left/right card edge tap navigation (commerce pack). */
  tapNavigation?: boolean;
}

/** Opt-in sound cues. Sound is off by default. */
export interface PackSound {
  enter?: string;
  complete?: string;
  enabled?: boolean;
}

/**
 * An experience pack controls six layers of a tour's presentation:
 *
 * | Layer      | What it controls                                    |
 * |------------|-----------------------------------------------------|
 * | **tokens** | Colors, spacing, typography, effects (the old theme) |
 * | **motion** | Enter/exit animations, stagger                       |
 * | **camera** | Spotlight morphing between targets                   |
 * | **frame**  | Component-level class additions, progress style      |
 * | **sound**  | Audio cues (opt-in)                                  |
 * | **shape**  | SVG decoration behind tooltip, spotlight cutouts     |
 *
 * A pack with only `tokens` is equivalent to the old `WalkLoomTheme`.
 */
export interface WalkLoomPack {
  name: string;
  tokens: WalkLoomTheme;
  components?: PackComponentOverrides;
  motion?: PackMotion;
  camera?: PackCamera;
  frame?: PackFrame;
  sound?: PackSound;
  shape?: PackShape;
  reducedMotion?: Pick<WalkLoomPack, 'motion' | 'camera'>;
  css?: string;
}
