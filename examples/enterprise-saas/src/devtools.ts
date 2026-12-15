import type { WalkLoomEngine } from '@walkloom/core';
import type { WalkLoomDevTools } from '@walkloom/devtools';

/**
 * Dev-only tooling. Every import sits behind `import.meta.env.DEV`, which Vite
 * replaces with `false` in production builds, so none of it reaches the bundle
 * (and @walkloom/devtools is only a devDependency).
 */
let devtools: Promise<WalkLoomDevTools> | null = null;

export async function attachDevtools(engine: WalkLoomEngine): Promise<() => void> {
  if (!import.meta.env.DEV) return () => {};
  devtools ??= import('@walkloom/devtools').then(
    (m) => new m.WalkLoomDevTools({ logLevel: 'warn', exposeGlobal: true }),
  );
  const dt = await devtools;
  dt.attach(engine);
  return () => dt.detach(engine.getState().id);
}

/** Opens the visual tour builder; "Save" logs the config for pasting into server/tours.ts. */
export async function openBuilder(): Promise<void> {
  if (!import.meta.env.DEV) return;
  const { openBuilder } = await import('@walkloom/devtools/builder');
  await openBuilder({
    storageKey: 'northwind:builder-draft',
    onSave: (config) => console.info('[builder] tour config:\n', JSON.stringify(config, null, 2)),
  });
}
