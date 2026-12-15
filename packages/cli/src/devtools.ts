import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * `walkloom devtools`: WalkLoom DevTools without the Chrome Web Store.
 *
 * Opens a Chromium window with the DevTools extension already loaded and the
 * app already open. Everything stays on the developer's machine and nothing is
 * added to the app, so the people using a product built with WalkLoom never
 * get these tools.
 *
 * Branded Chrome no longer honours `--load-extension`, so this runs the
 * Chromium build that Playwright installs: the same browser the test suite uses.
 */

// ─── Structural Playwright types (so Playwright stays an optional peer) ──────

export interface DevToolsPage {
  goto(url: string, options?: { waitUntil?: 'commit' | 'load' }): Promise<unknown>;
}

export interface DevToolsContext {
  pages(): DevToolsPage[];
  newPage(): Promise<DevToolsPage>;
  close(): Promise<void>;
  on(event: 'close', listener: () => void): unknown;
}

export interface PersistentLaunchOptions {
  channel: 'chromium';
  headless: boolean;
  viewport: null;
  args: string[];
}

/** Playwright's `chromium.launchPersistentContext`, or a stand-in for tests. */
export type PersistentLauncher = (
  userDataDir: string,
  options: PersistentLaunchOptions,
) => Promise<DevToolsContext>;

// ─── Errors ──────────────────────────────────────────────────────────────────

/** A failure the developer can fix; the message says how. */
export class DevToolsLaunchError extends Error {
  override name = 'DevToolsLaunchError';
}

// ─── URL handling ────────────────────────────────────────────────────────────

/**
 * Accepts what people actually type: `3000`, `localhost:3000`, `myapp.test`,
 * or a full URL. Bare hosts get `http://`, which is what a dev server speaks.
 */
export function normalizeAppUrl(input: string): string {
  const raw = input.trim();
  if (!raw) throw new DevToolsLaunchError('The app URL is empty.');
  let candidate = raw;
  if (/^\d{1,5}$/.test(raw)) candidate = `http://localhost:${raw}`;
  else if (!/^[a-z][a-z\d+.-]*:/i.test(raw) || /^[^/:]+:\d{1,5}(\/|$)/.test(raw)) {
    candidate = `http://${raw}`;
  }
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    throw new DevToolsLaunchError(`"${raw}" is not a URL. Try http://localhost:3000.`);
  }
  if (!['http:', 'https:', 'file:'].includes(url.protocol)) {
    throw new DevToolsLaunchError(
      `"${raw}" uses ${url.protocol} — the app URL must be http, https or file.`,
    );
  }
  return url.href;
}

// ─── Extension and profile locations ────────────────────────────────────────

const MANIFEST = 'manifest.json';

/**
 * The unpacked extension. The published CLI carries it in `dist/extension`;
 * inside this repository the workspace build is used instead.
 */
export function resolveExtensionPath(): string {
  const candidates = [fileURLToPath(new URL('./extension', import.meta.url))];
  try {
    const pkg = createRequire(import.meta.url).resolve('@walkloom/devtools-extension/package.json');
    candidates.push(join(dirname(pkg), 'dist'));
  } catch {
    // Not in the workspace: only the bundled copy can exist.
  }
  const found = candidates.find((dir) => existsSync(join(dir, MANIFEST)));
  if (!found) {
    throw new DevToolsLaunchError(
      'The DevTools extension is missing from this install. Reinstall @walkloom/cli ' +
        '(in the WalkLoom repository, run `pnpm build`).',
    );
  }
  return found;
}

/** Kept between runs so the app login and the chosen DevTools tab survive. */
export function defaultProfileDir(): string {
  return join(homedir(), '.walkloom', 'devtools-profile');
}

// ─── Waiting for the dev server ──────────────────────────────────────────────

/**
 * Resolves once anything answers at `url`. Any HTTP status counts — a 404 or
 * a 500 is still a running server, and the page itself will say what is wrong.
 */
export async function waitForServer(
  url: string,
  options: { timeoutMs: number; intervalMs?: number; onWaiting?: () => void } = {
    timeoutMs: 60_000,
  },
): Promise<void> {
  if (!/^https?:/.test(url)) return;
  const interval = options.intervalMs ?? 500;
  const deadline = Date.now() + options.timeoutMs;
  let announced = false;
  for (;;) {
    const attempt = new AbortController();
    const timer = setTimeout(() => attempt.abort(), 2_000);
    try {
      await fetch(url, { method: 'GET', redirect: 'manual', signal: attempt.signal });
      return;
    } catch {
      // Refused, reset or timed out: not up yet.
    } finally {
      clearTimeout(timer);
    }
    if (!announced) {
      announced = true;
      options.onWaiting?.();
    }
    if (Date.now() + interval > deadline) {
      throw new DevToolsLaunchError(
        `Nothing answered at ${url} after ${Math.round(options.timeoutMs / 1000)}s. ` +
          'Start your dev server, or pass --wait <seconds> to wait longer.',
      );
    }
    await new Promise((resolve) => setTimeout(resolve, interval));
  }
}

// ─── Launching ───────────────────────────────────────────────────────────────

/** Loads Playwright lazily, so every other command works without it. */
export async function playwrightLauncher(): Promise<PersistentLauncher> {
  let chromium: { launchPersistentContext: PersistentLauncher };
  try {
    const name = 'playwright';
    ({ chromium } = (await import(/* @vite-ignore */ name)) as {
      chromium: { launchPersistentContext: PersistentLauncher };
    });
  } catch {
    throw new DevToolsLaunchError(
      'walkloom devtools needs Playwright. Install it with:\n' +
        '    npm i -D playwright\n' +
        '    npx playwright install chromium',
    );
  }
  return (dir, options) => chromium.launchPersistentContext(dir, options);
}

/** Turns Playwright's launch failures into an instruction. */
function explainLaunchFailure(error: unknown, profile: string): Error {
  const message = error instanceof Error ? error.message : String(error);
  if (/Executable doesn't exist|browserType\.launch.*install/i.test(message)) {
    return new DevToolsLaunchError(
      "Playwright's Chromium is not installed. Run:\n    npx playwright install chromium",
    );
  }
  if (/ProcessSingleton|profile.*(in use|locked)|SingletonLock/i.test(message)) {
    return new DevToolsLaunchError(
      `Another window is already using the profile at ${profile}. ` +
        'Close it, or pass --fresh to open a separate one.',
    );
  }
  return error instanceof Error ? error : new Error(message);
}

export interface DevToolsOptions {
  /** App URL, as typed: `3000`, `localhost:3000` and full URLs all work. */
  url: string;
  /**
   * Browser profile directory, or `'fresh'` for a throwaway one deleted on
   * exit. Defaults to {@link defaultProfileDir}.
   */
  profile?: string | 'fresh';
  /** Open DevTools in every tab automatically. Default true. */
  autoOpenDevTools?: boolean;
  /** How long to wait for the dev server to answer. Default 60 s. */
  waitMs?: number;
  /** Unpacked extension directory. Defaults to {@link resolveExtensionPath}. */
  extensionPath?: string;
  /** Defaults to Playwright's `chromium.launchPersistentContext`. */
  launch?: PersistentLauncher;
  /** For automated tests only: a person needs a window. */
  headless?: boolean;
  log?: (message: string) => void;
}

export interface DevToolsSession {
  url: string;
  profile: string;
  extensionPath: string;
  /** Resolves when the browser closes, by the developer or by {@link stop}. */
  closed: Promise<void>;
  /** Closes the browser and removes a fresh profile. Safe to call twice. */
  stop(): Promise<void>;
}

export async function launchDevTools(options: DevToolsOptions): Promise<DevToolsSession> {
  const log = options.log ?? (() => {});
  const url = normalizeAppUrl(options.url);
  const extensionPath = options.extensionPath ?? resolveExtensionPath();
  if (!existsSync(join(extensionPath, MANIFEST))) {
    throw new DevToolsLaunchError(`No ${MANIFEST} in ${extensionPath}.`);
  }

  const fresh = options.profile === 'fresh';
  const profile = fresh
    ? await mkdtemp(join(tmpdir(), 'walkloom-devtools-'))
    : (options.profile ?? defaultProfileDir());
  if (!fresh) await mkdir(profile, { recursive: true });
  // Retries: on Windows the browser can hold profile files for a moment after
  // it exits.
  const removeProfile = () =>
    fresh
      ? rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(
          () => {},
        )
      : Promise.resolve();

  const args = [
    `--disable-extensions-except=${extensionPath}`,
    `--load-extension=${extensionPath}`,
  ];
  if (options.autoOpenDevTools !== false) args.push('--auto-open-devtools-for-tabs');

  // Start the browser while the dev server is still coming up: whichever is
  // slower sets the pace, not both added together.
  const launching = (async () => {
    const launch = options.launch ?? (await playwrightLauncher());
    try {
      return await launch(profile, {
        channel: 'chromium',
        headless: options.headless ?? false,
        viewport: null,
        args,
      });
    } catch (error) {
      throw explainLaunchFailure(error, profile);
    }
  })();
  const serving = waitForServer(url, {
    timeoutMs: options.waitMs ?? 60_000,
    onWaiting: () => log(`Waiting for ${url} to answer…`),
  });

  let context: DevToolsContext;
  try {
    [context] = await Promise.all([launching, serving]);
  } catch (error) {
    // Whichever side failed, do not leave a browser or a temp profile behind.
    await launching.then((c) => c.close()).catch(() => {});
    await removeProfile();
    throw error;
  }

  let stopped: Promise<void> | null = null;
  const closed = new Promise<void>((resolve) => context.on('close', resolve));
  const stop = () =>
    (stopped ??= (async () => {
      await context.close().catch(() => {});
      await removeProfile();
    })());
  // Closing the window ends the session the same way as stop().
  void closed.then(stop);

  try {
    const page = context.pages()[0] ?? (await context.newPage());
    // `commit` returns as soon as the app starts loading: a slow page must not
    // hold up the prompt, and the developer can already see it in the window.
    await page.goto(url, { waitUntil: 'commit' });
  } catch (error) {
    await stop();
    throw new DevToolsLaunchError(
      `Could not open ${url}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  if (url.startsWith('file:')) {
    log(
      'Note: for file:// pages, enable "Allow access to file URLs" for WalkLoom DevTools ' +
        'in chrome://extensions.',
    );
  }
  return { url, profile, extensionPath, closed, stop };
}

/** The lines printed once the window is open. */
export function formatDevToolsBanner(
  session: Pick<DevToolsSession, 'url' | 'profile'>,
  options: { fresh?: boolean; autoOpenDevTools?: boolean } = {},
): string {
  const open =
    options.autoOpenDevTools === false
      ? 'Press F12 and choose the WalkLoom tab.'
      : 'DevTools is open: choose the WalkLoom tab.';
  const profile = options.fresh
    ? `${session.profile} (deleted when you close the window)`
    : `${session.profile} (keeps logins; --fresh for a clean one)`;
  return [
    'WalkLoom DevTools',
    `  App      ${session.url}`,
    `  Profile  ${profile}`,
    '',
    `  ${open} Close the window or press Ctrl+C to stop.`,
  ].join('\n');
}
