import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildInApp, BUILD_STORAGE_KEY, builderBundlePath, type BuildPage } from '../build';

/**
 * `walkloom build` drives the real builder in a real browser, so these tests
 * stand a fake page in for Playwright: it records what was injected and lets
 * the test fire `load` (navigation) and `close`, and call Save as the page would.
 */

let dir: string;
let bundle: string;

interface Fake {
  page: BuildPage;
  browser: { newPage(): Promise<BuildPage>; close(): Promise<void> };
  /** Each `openBuilder` call's options, in order. */
  opens: Array<{ config?: { id?: string }; key: string }>;
  scripts: string[];
  exposed: Map<string, (...args: never[]) => unknown>;
  closes: number;
  emit(event: 'load' | 'close'): void;
  /** What the page does when the person presses Save. */
  save(config: unknown): Promise<void>;
}

function fakeBrowser(): Fake {
  const handlers: Record<string, Array<() => void>> = { load: [], close: [] };
  const f: Fake = {
    opens: [],
    scripts: [],
    exposed: new Map(),
    closes: 0,
    emit: (event) => handlers[event]!.forEach((h) => h()),
    save: async (config) => {
      const fn = f.exposed.get('__tfBuilderSave') as ((json: string) => Promise<void>) | undefined;
      if (!fn) throw new Error('page never exposed __tfBuilderSave');
      await fn(JSON.stringify(config, null, 2));
    },
    page: {
      goto: () => Promise.resolve(),
      addScriptTag: ({ content }) => (f.scripts.push(content), Promise.resolve()),
      // The real evaluate runs in the page; here we just record the argument,
      // which is what the builder would be opened with.
      evaluate: ((_fn: unknown, arg: { config?: { id?: string }; key: string }) => {
        f.opens.push(arg);
        return Promise.resolve(undefined as never);
      }) as BuildPage['evaluate'],
      exposeFunction: (name, fn) => (f.exposed.set(name, fn), Promise.resolve()),
      on: (event, handler) => handlers[event]!.push(handler),
    },
    browser: {
      newPage: () => Promise.resolve(f.page),
      close: () => (f.closes++, Promise.resolve()),
    },
  };
  return f;
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'walkloom-build-'));
  // A stand-in for the 190 KB builder bundle; only its delivery is under test.
  bundle = join(dir, 'builder.global.js');
  await writeFile(bundle, 'window.WalkLoomBuilder = {};');
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('buildInApp', () => {
  it('seeds the builder from an existing tour file', async () => {
    const file = join(dir, 'tour.json');
    await writeFile(file, JSON.stringify({ id: 'billing', steps: [{ target: 'a' }] }));
    const fake = fakeBrowser();
    const logs: string[] = [];
    await buildInApp({
      file,
      url: 'http://app.test',
      browser: fake.browser,
      bundle,
      log: (m) => logs.push(m),
    });

    expect(fake.scripts).toEqual(['window.WalkLoomBuilder = {};']);
    expect(fake.opens).toHaveLength(1);
    expect(fake.opens[0]!.config).toMatchObject({ id: 'billing' });
    expect(fake.opens[0]!.key).toBe(BUILD_STORAGE_KEY);
    expect(logs.join('\n')).toContain('1 steps');
  });

  it('starts empty, and says so, when the file does not exist yet', async () => {
    const fake = fakeBrowser();
    const logs: string[] = [];
    await buildInApp({
      file: join(dir, 'new.json'),
      url: 'http://app.test',
      browser: fake.browser,
      bundle,
      log: (m) => logs.push(m),
    });
    expect(fake.opens[0]!.config).toBeUndefined();
    expect(logs.join('\n')).toMatch(/does not exist yet/);
  });

  it('Save writes the tour as formatted JSON that round-trips', async () => {
    const file = join(dir, 'tour.json');
    const fake = fakeBrowser();
    const session = await buildInApp({
      file,
      url: 'http://app.test',
      browser: fake.browser,
      bundle,
    });
    expect(session.saves).toBe(0);

    const tour = { id: 'saved', steps: [{ target: 'cta', title: 'Hi' }] };
    await fake.save(tour);
    const written = await readFile(file, 'utf8');
    expect(JSON.parse(written)).toEqual(tour);
    expect(written.endsWith('\n')).toBe(true);
    expect(written).toContain('\n  "steps"'); // indented, not one line
    expect(session.saves).toBe(1);

    await fake.save({ id: 'saved', steps: [] });
    expect(session.saves).toBe(2);
    expect(JSON.parse(await readFile(file, 'utf8')).steps).toEqual([]);
  });

  it('re-injects after the app navigates, restoring the draft rather than the file', async () => {
    const file = join(dir, 'tour.json');
    await writeFile(file, JSON.stringify({ id: 'multi', steps: [] }));
    const fake = fakeBrowser();
    await buildInApp({ file, url: 'http://app.test', browser: fake.browser, bundle });
    expect(fake.opens).toHaveLength(1);

    fake.emit('load'); // the person clicked through to another page
    await new Promise((r) => setTimeout(r, 0));
    expect(fake.scripts).toHaveLength(2); // the script tag is gone after a navigation
    expect(fake.opens).toHaveLength(2);
    // No config this time: the builder reloads its autosaved draft, so edits
    // made before navigating are not overwritten by the file on disk.
    expect(fake.opens[1]!.config).toBeUndefined();
    expect(fake.opens[1]!.key).toBe(BUILD_STORAGE_KEY);
  });

  it('exposes the save binding once, so navigation does not re-register it', async () => {
    const fake = fakeBrowser();
    await buildInApp({
      file: join(dir, 't.json'),
      url: 'http://app.test',
      browser: fake.browser,
      bundle,
    });
    fake.emit('load');
    fake.emit('load');
    await new Promise((r) => setTimeout(r, 0));
    expect(fake.exposed.size).toBe(1);
    expect([...fake.exposed.keys()]).toEqual(['__tfBuilderSave']);
  });

  it('reports a re-injection failure instead of throwing into the page', async () => {
    const fake = fakeBrowser();
    const logs: string[] = [];
    await buildInApp({
      file: join(dir, 't.json'),
      url: 'http://app.test',
      browser: fake.browser,
      bundle,
      log: (m) => logs.push(m),
    });
    fake.page.addScriptTag = () => Promise.reject(new Error('page closed'));
    fake.emit('load');
    await new Promise((r) => setTimeout(r, 0));
    expect(logs.join('\n')).toContain('page closed');
  });

  it('closed resolves when the window closes, and stop closes the browser', async () => {
    const fake = fakeBrowser();
    const session = await buildInApp({
      file: join(dir, 't.json'),
      url: 'http://app.test',
      browser: fake.browser,
      bundle,
    });
    let done = false;
    void session.closed.then(() => (done = true));
    fake.emit('close');
    await session.closed;
    expect(done).toBe(true);
    await session.stop();
    expect(fake.closes).toBe(1);
  });

  it('refuses a malformed tour file with a clear message', async () => {
    const file = join(dir, 'bad.json');
    await writeFile(file, '{ not json');
    const fake = fakeBrowser();
    await expect(
      buildInApp({ file, url: 'http://app.test', browser: fake.browser, bundle }),
    ).rejects.toThrow(/bad\.json is not valid JSON/);
  });

  it('ships a real builder bundle that defines window.WalkLoomBuilder', async () => {
    // Guards the wiring the fake cannot: the resolved bundle really is the IIFE
    // whose global the injected code calls.
    const real = await readFile(builderBundlePath(), 'utf8');
    expect(real).toContain('WalkLoomBuilder');
    expect(real.length).toBeGreaterThan(1000);
  });
});
