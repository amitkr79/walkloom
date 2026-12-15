import { access, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import type { WalkLoomConfig } from '@walkloom/core';
import type { PreviewPage } from './preview';

/**
 * `walkloom build`: the visual builder, driven against the real app.
 *
 * The builder is injected rather than hosted, because only the app's own
 * document can be clicked on. Saving goes back out to the file through an
 * exposed binding, so the browser never needs filesystem access.
 */

/** Where the draft is kept so edits survive navigating the app. */
export const BUILD_STORAGE_KEY = 'walkloom-build';

export interface BuildPage extends PreviewPage {
  exposeFunction(name: string, fn: (...args: never[]) => unknown): Promise<void>;
}

export interface BuildBrowser {
  newPage(): Promise<BuildPage>;
  close(): Promise<void>;
}

/** Path of the self-contained builder bundle that is injected into the page. */
export function builderBundlePath(): string {
  return createRequire(import.meta.url).resolve('@walkloom/devtools/builder/global');
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

export interface BuildSession {
  /** Resolves when the person closes the browser window. */
  closed: Promise<void>;
  /** Number of times Save has written the file. */
  readonly saves: number;
  stop(): Promise<void>;
}

export async function buildInApp(options: {
  /** Tour file to seed from and write back to. */
  file: string;
  url: string;
  browser: BuildBrowser;
  bundle?: string;
  log?: (message: string) => void;
}): Promise<BuildSession> {
  const log = options.log ?? (() => {});
  const bundle = await readFile(options.bundle ?? builderBundlePath(), 'utf8');

  let seed: WalkLoomConfig | undefined;
  if (await exists(options.file)) {
    try {
      seed = JSON.parse(await readFile(options.file, 'utf8')) as WalkLoomConfig;
      log(`Editing ${options.file} (${seed.steps?.length ?? 0} steps)`);
    } catch (e) {
      throw new Error(`${options.file} is not valid JSON: ${(e as Error).message}`);
    }
  } else {
    log(`${options.file} does not exist yet; it is written when you press Save.`);
  }

  const page = await options.browser.newPage();
  let saves = 0;

  // Exposed once: Playwright reinstalls bindings on every navigation, while an
  // injected script tag does not survive one.
  await page.exposeFunction('__tfBuilderSave', (async (json: string) => {
    await writeFile(options.file, `${json.trim()}\n`);
    saves++;
    log(`✓ Saved ${options.file}`);
  }) as (...args: never[]) => unknown);

  const inject = async (config: WalkLoomConfig | undefined) => {
    await page.addScriptTag({ content: bundle });
    await page.evaluate(
      async ({ config, key }: { config?: WalkLoomConfig; key: string }) => {
        const w = window as unknown as {
          WalkLoomBuilder: {
            openBuilder(o: Record<string, unknown>): Promise<unknown>;
          };
          __tfBuilder?: { close(): void };
          __tfBuilderSave(json: string): Promise<void>;
        };
        // A re-injection after navigation must not stack builders.
        w.__tfBuilder?.close();
        w.__tfBuilder = (await w.WalkLoomBuilder.openBuilder({
          config,
          storageKey: key,
          onSave: async (next: unknown) => {
            await w.__tfBuilderSave(JSON.stringify(next, null, 2));
          },
        })) as { close(): void };
      },
      { config, key: BUILD_STORAGE_KEY },
    );
  };

  await page.goto(options.url);
  await inject(seed);
  // Navigating the app drops the injected script. Put it back, and let the
  // builder restore its autosaved draft so in-progress edits are not lost.
  page.on('load', () => {
    void inject(undefined).catch((e: Error) => log(`  ✗ ${e.message}`));
  });

  return {
    closed: new Promise<void>((resolve) => page.on('close', resolve)),
    get saves() {
      return saves;
    },
    stop: () => options.browser.close(),
  };
}
