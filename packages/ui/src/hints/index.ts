import {
  HotspotManager,
  type HotspotConfig,
  type HotspotManagerOptions,
} from '../components/hotspot';
import { injectBaseStyles } from '../styles/base';

export type HintConfig = HotspotConfig;
export type HintsOptions = HotspotManagerOptions & { nonce?: string };

export interface HintsHandle {
  readonly manager: HotspotManager;
  add(hint: HintConfig): boolean;
  remove(id: string): void;
  dismiss(id: string): void;
  reset(): void;
  destroy(): void;
}

/**
 * Attaches non-intrusive pulsing feature hints to DOM elements without blocking
 * the page. Defaults each hint to `'both'` (hover + click toggle) and an
 * in-card dismiss button (`showDismiss: true`).
 */
export function createHints(hints: readonly HintConfig[], options: HintsOptions = {}): HintsHandle {
  if (typeof document !== 'undefined') {
    injectBaseStyles(document.head, options.nonce);
  }
  const manager = new HotspotManager(options);
  const add = (hint: HintConfig) =>
    manager.add({
      trigger: 'both',
      showDismiss: true,
      dismissOnClick: false,
      ...hint,
    });
  for (const hint of hints) add(hint);

  return {
    manager,
    add,
    remove: (id) => manager.remove(id),
    dismiss: (id) => manager.dismiss(id),
    reset: () => {
      manager.resetDismissed();
      for (const hint of hints) add(hint);
    },
    destroy: () => manager.destroy(),
  };
}
