export type CursorActionType = 'move' | 'hover' | 'click' | 'open' | 'type';

export interface CursorAction {
  type: CursorActionType;
  /** CSS selector or element for this leg; defaults to the step's target element. */
  target?: string | HTMLElement;
  /** Text typed (or previewed in the safe pill) for `'type'` actions. */
  text?: string;
  /** Pause after finishing this action before the next leg, ms (default 350). */
  delay?: number;
}

export interface DemoStepConfig {
  actions?: CursorAction[];
  /** Label for the step's trigger button (default `'Show me'`). */
  label?: string;
  /** Status shown once playback ends or is interrupted (default `'Your turn'`). */
  handoffLabel?: string;
  /**
   * Dispatch real clicks and input mutations during replay (default `false`:
   * shows a safe visual pulse / typing pill with zero app side effects).
   */
  allowSideEffects?: boolean;
  /** Automatically play when the step first renders (default `false`). */
  autoPlay?: boolean;
  /** Glide duration per cursor movement in ms (default 480; 0 under reduced motion). */
  duration?: number;
  /**
   * Tag shown beside the cursor so users can tell it is a demonstration,
   * not their own pointer (default `'Demo'`; `false` hides it).
   */
  cursorLabel?: string | false;
}

export type DemoReplayStatus = 'complete' | 'interrupted' | 'stopped';

export interface GhostCursorOptions {
  /** Mount host element (defaults to `document.body`). */
  container?: HTMLElement;
  /** CSP nonce applied to injected cursor styles. */
  nonce?: string;
  /** Invoked whenever playback completes or yields back to the user. */
  onHandoff?: (status: DemoReplayStatus) => void;
}
