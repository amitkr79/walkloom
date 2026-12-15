import { WalkLoomPlugin, type WalkLoomPluginOptions } from './plugin';

/**
 * Creates a Nuxt 3 plugin that installs WalkLoom on the client.
 *
 * Usage in `plugins/walkloom.client.ts`:
 * ```ts
 * import { createWalkLoomNuxtPlugin } from '@walkloom/vue'
 * export default createWalkLoomNuxtPlugin()
 * ```
 */
export function createWalkLoomNuxtPlugin(options?: WalkLoomPluginOptions) {
  return (nuxtApp: {
    vueApp: { use: (plugin: typeof WalkLoomPlugin, opts?: WalkLoomPluginOptions) => void };
  }) => {
    nuxtApp.vueApp.use(WalkLoomPlugin, options);
  };
}
