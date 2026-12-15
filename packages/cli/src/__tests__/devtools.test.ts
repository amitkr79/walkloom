import { describe, it, expect, afterEach } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  launchDevTools,
  normalizeAppUrl,
  resolveExtensionPath,
  waitForServer,
  formatDevToolsBanner,
  DevToolsLaunchError,
  type DevToolsContext,
  type PersistentLaunchOptions,
} from '../devtools';
import { run } from '../cli';

// ─── Helpers ─────────────────────────────────────────────────────────────────

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(r))));
});

async function serve(status = 200): Promise<string> {
  const server = createServer((_req, res) => {
    res.statusCode = status;
    res.end('app');
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
}

/** A port nothing is listening on. */
async function closedPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/** Records what the CLI asks of the browser, and lets a test "close the window". */
function fakeBrowser(options: { gotoFails?: boolean } = {}) {
  const listeners: Array<() => void> = [];
  const visits: string[] = [];
  const launches: Array<{ dir: string; options: PersistentLaunchOptions }> = [];
  let closes = 0;
  const fire = () => {
    for (const l of listeners.splice(0)) l();
  };
  const page = {
    goto: async (url: string) => {
      if (options.gotoFails) throw new Error('net::ERR_CONNECTION_REFUSED');
      visits.push(url);
    },
  };
  const context: DevToolsContext = {
    pages: () => [page],
    newPage: async () => page,
    close: async () => {
      closes++;
      fire();
    },
    on: (_event, listener) => listeners.push(listener),
  };
  return {
    launch: async (dir: string, launchOptions: PersistentLaunchOptions) => {
      launches.push({ dir, options: launchOptions });
      return context;
    },
    launches,
    visits,
    get closes() {
      return closes;
    },
    /** The developer closes the window. */
    closeWindow: fire,
  };
}

// ─── URL handling ────────────────────────────────────────────────────────────

describe('normalizeAppUrl', () => {
  it('accepts what people type', () => {
    expect(normalizeAppUrl('3000')).toBe('http://localhost:3000/');
    expect(normalizeAppUrl('localhost:5173')).toBe('http://localhost:5173/');
    expect(normalizeAppUrl('127.0.0.1:8080/app')).toBe('http://127.0.0.1:8080/app');
    expect(normalizeAppUrl('myapp.test')).toBe('http://myapp.test/');
    expect(normalizeAppUrl(' https://staging.example.com/a?b=1 ')).toBe(
      'https://staging.example.com/a?b=1',
    );
    expect(normalizeAppUrl('file:///C:/site/index.html')).toBe('file:///C:/site/index.html');
  });

  it('rejects anything that is not a web page, saying why', () => {
    expect(() => normalizeAppUrl('')).toThrow(DevToolsLaunchError);
    expect(() => normalizeAppUrl('ftp://example.com')).toThrow(/http, https or file/);
    expect(() => normalizeAppUrl('javascript:alert(1)')).toThrow(/http, https or file/);
  });
});

// ─── Extension ───────────────────────────────────────────────────────────────

describe('resolveExtensionPath', () => {
  it('finds a loadable extension', () => {
    expect(existsSync(join(resolveExtensionPath(), 'manifest.json'))).toBe(true);
  });
});

// ─── Waiting for the dev server ──────────────────────────────────────────────

describe('waitForServer', () => {
  it('returns at once when the server answers, whatever the status', async () => {
    await expect(waitForServer(await serve(500), { timeoutMs: 1000 })).resolves.toBeUndefined();
  });

  it('waits for a server that is still starting', async () => {
    const port = await closedPort();
    let waited = false;
    const pending = waitForServer(`http://127.0.0.1:${port}/`, {
      timeoutMs: 5000,
      intervalMs: 50,
      onWaiting: () => (waited = true),
    });
    setTimeout(() => {
      const late = createServer((_q, s) => s.end('up'));
      servers.push(late);
      late.listen(port, '127.0.0.1');
    }, 300);
    await expect(pending).resolves.toBeUndefined();
    expect(waited).toBe(true);
  });

  it('gives up with an instruction when nothing ever answers', async () => {
    const port = await closedPort();
    await expect(
      waitForServer(`http://127.0.0.1:${port}/`, { timeoutMs: 200, intervalMs: 50 }),
    ).rejects.toThrow(/Start your dev server/);
  });

  it('does not wait for file URLs', async () => {
    await expect(waitForServer('file:///x.html', { timeoutMs: 0 })).resolves.toBeUndefined();
  });
});

// ─── Launching ───────────────────────────────────────────────────────────────

describe('launchDevTools', () => {
  it('opens the app in Chromium with the extension loaded and DevTools open', async () => {
    const url = await serve();
    const browser = fakeBrowser();
    const session = await launchDevTools({ url, profile: 'fresh', launch: browser.launch });

    const { options } = browser.launches[0]!;
    const ext = session.extensionPath;
    expect(options.args).toEqual([
      `--disable-extensions-except=${ext}`,
      `--load-extension=${ext}`,
      '--auto-open-devtools-for-tabs',
    ]);
    // A real window at the real size: this is for a person, not a test run.
    expect(options).toMatchObject({ channel: 'chromium', headless: false, viewport: null });
    expect(browser.visits).toEqual([url]);
    await session.stop();
  });

  it('leaves DevTools closed when asked', async () => {
    const browser = fakeBrowser();
    const session = await launchDevTools({
      url: await serve(),
      profile: 'fresh',
      autoOpenDevTools: false,
      launch: browser.launch,
    });
    expect(browser.launches[0]!.options.args).not.toContain('--auto-open-devtools-for-tabs');
    await session.stop();
  });

  it('deletes a fresh profile on exit, and stop() is safe to call twice', async () => {
    const browser = fakeBrowser();
    const session = await launchDevTools({
      url: await serve(),
      profile: 'fresh',
      launch: browser.launch,
    });
    expect(existsSync(session.profile)).toBe(true);
    await Promise.all([session.stop(), session.stop()]);
    expect(existsSync(session.profile)).toBe(false);
    expect(browser.closes).toBe(1);
  });

  it('ends the session when the developer closes the window', async () => {
    const browser = fakeBrowser();
    const session = await launchDevTools({
      url: await serve(),
      profile: 'fresh',
      launch: browser.launch,
    });
    browser.closeWindow();
    await session.closed;
    await session.stop();
    expect(existsSync(session.profile)).toBe(false);
  });

  it('keeps a named profile between runs', async () => {
    const browser = fakeBrowser();
    const dir = join(
      (await import('node:os')).tmpdir(),
      `wl-devtools-keep-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    );
    const session = await launchDevTools({
      url: await serve(),
      profile: dir,
      launch: browser.launch,
    });
    expect(browser.launches[0]!.dir).toBe(dir);
    await session.stop();
    expect(existsSync(dir)).toBe(true);
    (await import('node:fs')).rmSync(dir, { recursive: true, force: true });
  });

  it('starts the browser while waiting for the server, and cleans up if it never comes', async () => {
    const browser = fakeBrowser();
    const port = await closedPort();
    const messages: string[] = [];
    await expect(
      launchDevTools({
        url: `127.0.0.1:${port}`,
        profile: 'fresh',
        waitMs: 300,
        launch: browser.launch,
        log: (m) => messages.push(m),
      }),
    ).rejects.toThrow(/Start your dev server/);
    expect(browser.launches).toHaveLength(1); // launched in parallel…
    expect(browser.closes).toBe(1); // …and not left running
    expect(messages.some((m) => m.startsWith('Waiting for'))).toBe(true);
  });

  it('explains a missing browser download', async () => {
    await expect(
      launchDevTools({
        url: await serve(),
        profile: 'fresh',
        launch: async () => {
          throw new Error("browserType.launchPersistentContext: Executable doesn't exist at /x");
        },
      }),
    ).rejects.toThrow(/npx playwright install chromium/);
  });

  it('explains a profile that another window is using', async () => {
    await expect(
      launchDevTools({
        url: await serve(),
        profile: 'fresh',
        launch: async () => {
          throw new Error('Failed to create a ProcessSingleton for your profile directory');
        },
      }),
    ).rejects.toThrow(/--fresh/);
  });

  it('reports a page that cannot be opened, and closes the browser', async () => {
    const browser = fakeBrowser({ gotoFails: true });
    await expect(
      launchDevTools({ url: await serve(), profile: 'fresh', launch: browser.launch }),
    ).rejects.toThrow(/Could not open/);
    expect(browser.closes).toBe(1);
  });

  it('refuses an extension directory without a manifest', async () => {
    await expect(
      launchDevTools({
        url: await serve(),
        extensionPath: (await import('node:os')).tmpdir(),
        launch: fakeBrowser().launch,
      }),
    ).rejects.toThrow(/manifest\.json/);
  });

  it('prints where things are and what to do next', () => {
    const text = formatDevToolsBanner(
      { url: 'http://localhost:3000/', profile: '/p' },
      { fresh: false },
    );
    expect(text).toContain('http://localhost:3000/');
    expect(text).toContain('--fresh');
    expect(text).toContain('WalkLoom tab');
  });
});

// ─── Command line ────────────────────────────────────────────────────────────

describe('walkloom devtools (arguments)', () => {
  const runCli = async (args: string[]) => {
    const out: string[] = [];
    const err: string[] = [];
    const code = await run(
      [...args, '--no-config'],
      (m) => out.push(m),
      (m) => err.push(m),
      null,
    );
    return { code, out: out.join('\n'), err: err.join('\n') };
  };

  it('needs a URL when nobody is there to ask', async () => {
    const { code, err } = await runCli(['devtools']);
    expect(code).toBe(1);
    expect(err).toContain('walkloom devtools localhost:3000');
  });

  it('rejects conflicting or malformed options before opening anything', async () => {
    expect((await runCli(['devtools', '3000', '--fresh', '--profile', 'x'])).err).toMatch(
      /cannot be used together/,
    );
    expect((await runCli(['devtools', '3000', '--wait', 'soon'])).err).toMatch(/--wait/);
    expect((await runCli(['devtools', '3000', '4000'])).err).toMatch(/one app URL/);
  });

  it('is listed in --help', async () => {
    const { out } = await runCli(['--help']);
    expect(out).toContain('walkloom devtools [app-url]');
  });
});
