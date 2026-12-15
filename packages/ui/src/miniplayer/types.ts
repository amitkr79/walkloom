export type MiniPlayerPosition =
  'bottom-left' | 'bottom-right' | 'top-left' | 'top-right' | 'bottom-center';

export interface ChapterGroup {
  id: string;
  title: string;
  startIndex: number;
  endIndex: number;
  steps: number[];
}

export interface MiniPlayerLabels {
  rewind?: string;
  next?: string;
  minimize?: string;
  resume?: string;
  dismiss?: string;
  play?: string;
  pause?: string;
  skipIntro?: string;
  scrubberAria?: string;
}

export interface MiniPlayerOptions {
  /** Host element (default `document.body`). */
  container?: HTMLElement;
  /** Floating dock/chip screen corner (default `'bottom-left'`). */
  position?: MiniPlayerPosition;
  /** Display title on the player & resume chip (defaults to tour id). */
  title?: string;
  /** Default seconds assumed per step when `estimatedSeconds` isn't set (default 24). */
  secondsPerStep?: number;
  /** Show the upfront expected duration badge (default `true`, e.g. `"2 min · 5 steps"`). */
  showExpectedTime?: boolean;
  /** Collapse to the floating PiP resume chip if skipped via close/escape/overlay (default `true`). */
  collapseOnSkip?: boolean;
  /** Restore an existing uncompleted persistence record as a floating chip on mount (default `true`). */
  restorePersisted?: boolean;
  /** Right-to-left text direction. */
  isRtl?: boolean;
  /** CSP nonce applied to the injected style element. */
  nonce?: string;
  labels?: MiniPlayerLabels;
  /**
   * Show a Next button in the dock (default `false`). The step tooltip already
   * owns navigation; enable this only for a headless or caption-only UI.
   */
  showNext?: boolean;
  onCollapse?: (stepIndex: number) => void;
  onResume?: (stepIndex: number) => void;
  onSeek?: (stepIndex: number) => void;
  onDismiss?: () => void;
}
