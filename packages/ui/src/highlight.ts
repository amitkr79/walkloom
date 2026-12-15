import {
  WalkLoomEngine,
  type StepConfig,
  type TargetConfig,
  type WalkLoomConfig,
} from '@walkloom/core';
import { WalkLoomUI, type WalkLoomUIConfig } from './renderer';

export interface HighlightOptions
  extends
    Partial<Omit<StepConfig, 'target'>>,
    Pick<
      WalkLoomUIConfig,
      | 'theme'
      | 'darkMode'
      | 'pack'
      | 'motion'
      | 'camera'
      | 'container'
      | 'labels'
      | 'progressStyle'
      | 'announce'
      | 'isRtl'
      | 'nonce'
      | 'mobileSheet'
      | 'classPrefix'
      | 'allowHTML'
      | 'sanitize'
      | 'trapFocus'
    > {
  overlay?: WalkLoomConfig['overlay'];
  onDismiss?: () => void;
}

export interface HighlightHandle {
  /** Resolves once styles/pack are loaded and the single-step highlight is shown. */
  readonly ready: Promise<void>;
  readonly engine: WalkLoomEngine;
  readonly ui: WalkLoomUI;
  update(patch: Partial<StepConfig>): boolean;
  refresh(): void;
  destroy(): void;
}

/**
 * Highlights a single element with a styled popover without authoring a full
 * tour configuration.
 *
 * ```ts
 * const h = highlight('#save-btn', {
 *   title: 'Save changes',
 *   content: 'Click here to keep your edits.',
 *   pack: 'sketch',
 * });
 * ```
 */
export function highlight(
  target: string | TargetConfig | HTMLElement,
  options: HighlightOptions = {},
): HighlightHandle {
  const {
    theme,
    darkMode,
    pack,
    motion,
    camera,
    container,
    labels,
    progressStyle,
    announce,
    isRtl,
    nonce,
    mobileSheet,
    classPrefix,
    allowHTML,
    sanitize,
    trapFocus,
    overlay,
    onDismiss,
    ...stepOptions
  } = options;

  const engine = new WalkLoomEngine({ steps: [], overlay });
  const ui = new WalkLoomUI(engine, {
    theme,
    darkMode,
    pack,
    motion,
    camera,
    container,
    labels,
    progressStyle,
    announce,
    isRtl,
    nonce,
    mobileSheet,
    classPrefix,
    allowHTML,
    sanitize,
    trapFocus,
  });

  let destroyed = false;
  const destroy = () => {
    if (destroyed) return;
    destroyed = true;
    ui.destroy();
    engine.destroy();
  };

  engine.on('tour:skip', () => {
    onDismiss?.();
    destroy();
  });
  engine.on('tour:complete', () => {
    onDismiss?.();
    destroy();
  });

  const ready = (async () => {
    await ui.init();
    if (destroyed) return;
    await engine.highlight(target, { showProgress: false, ...stepOptions });
  })();

  return {
    ready,
    engine,
    ui,
    update: (patch) => engine.updateStep(patch),
    refresh: () => engine.refresh(),
    destroy,
  };
}
