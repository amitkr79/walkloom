import { inject, shallowReactive, type App, type InjectionKey, type Directive } from 'vue';
import type { WalkLoomEngine } from '@walkloom/core';
import type { WalkLoomUIConfig } from '@walkloom/ui';

export interface WalkLoomRegistry {
  /** Reactive map of live engines; reading `engines.get(id)` tracks registration. */
  readonly engines: Map<string, WalkLoomEngine>;
  /** Default UI config, or `false` for headless. */
  readonly ui: WalkLoomUIConfig | false;
}

export interface WalkLoomPluginOptions {
  ui?: WalkLoomUIConfig | false;
}

export const WalkLoomKey: InjectionKey<WalkLoomRegistry> = Symbol('WalkLoom');

/**
 * `v-tour-target="'save-button'"` marks an element as a tour target
 * (equivalent to `data-tour="save-button"`).
 */
export const vTourTarget: Directive<HTMLElement, string> = {
  mounted(el, { value }) {
    el.dataset.tour = value;
  },
  updated(el, { value }) {
    el.dataset.tour = value;
  },
  // SSR: render the attribute so targets exist before hydration.
  getSSRProps({ value }) {
    return { 'data-tour': value };
  },
};

export const WalkLoomPlugin = {
  install(app: App, options: WalkLoomPluginOptions = {}) {
    const registry: WalkLoomRegistry = {
      engines: shallowReactive(new Map()),
      ui: options.ui ?? {},
    };
    app.provide(WalkLoomKey, registry);
    app.directive('tour-target', vTourTarget);
  },
};

export function useRegistry(caller: string): WalkLoomRegistry {
  const registry = inject(WalkLoomKey, null);
  if (!registry) {
    throw new Error(
      `[WalkLoom] ${caller} requires the WalkLoom plugin.\n\n` +
        '  app.use(WalkLoomPlugin)\n\n' +
        'Docs: https://walkloom-sdk.vercel.app/docs/vue',
    );
  }
  return registry;
}
