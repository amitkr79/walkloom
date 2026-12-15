import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile, watch } from 'node:fs/promises';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import type { WalkLoomConfig } from '@walkloom/core';
import type * as UI from '@walkloom/ui';
import type * as Core from '@walkloom/core';
import { validateTourConfig } from './validate';

/**
 * `walkloom preview`: see a tour without wiring it into the app.
 *
 * Sandbox mode serves a page that fabricates a stand-in element for every
 * target, so copy and flow can be reviewed before the UI exists. App mode
 * opens the real app and injects the SDK. Both reload on save and keep the
 * step you were on.
 */

/** Path of the self-contained `window.WalkLoom` bundle. */
export function globalBundlePath(): string {
  return createRequire(import.meta.url).resolve('@walkloom/ui/global');
}

/** JSON that is safe to embed inside an inline `<script>`. */
function inlineJSON(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');
}

/**
 * Runs in the browser (sandbox and app mode). Kept as a plain function so it
 * is type-checked here and shipped with `.toString()`; it must not close over
 * anything from this module.
 */
function pageRuntime(options: { stubs: boolean; startAt: number }) {
  type TF = typeof UI & typeof Core;
  const w = window as unknown as {
    WalkLoom: TF;
    __tfPreview?: { engine: InstanceType<TF['WalkLoomEngine']>; ui: { destroy(): void } };
  };

  /** Creates an element matching a target when the target is simple enough to invert. */
  const stubFor = (target: unknown, label: string): HTMLElement | null => {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'wl-stub';
    el.textContent = label;
    if (typeof target === 'string') {
      el.dataset.tour = target;
      return el;
    }
    if (!target || typeof target !== 'object') return null;
    const t = target as Record<string, string | undefined>;
    if (t.tour) el.dataset.tour = t.tour;
    else if (t.testId) el.dataset.testid = t.testId;
    else if (t.role) el.setAttribute('role', t.role);
    else if (t.text) el.textContent = t.text;
    else if (t.selector) {
      const s = t.selector.trim();
      let m: RegExpExecArray | null;
      if ((m = /^#([\w-]+)$/.exec(s))) el.id = m[1]!;
      else if ((m = /^\.([\w-]+)$/.exec(s))) el.classList.add(m[1]!);
      else if ((m = /^\[([\w-]+)(?:=["']?([^"'\]]*)["']?)?\]$/.exec(s)))
        el.setAttribute(m[1]!, m[2] ?? '');
      else return null;
    } else return null;
    return el;
  };

  const run = async (config: object, at: number) => {
    const tf = w.WalkLoom;
    const previous = w.__tfPreview;
    if (previous) {
      previous.ui.destroy();
      previous.engine.destroy();
    }
    const tour = config as { steps: Array<{ target?: unknown; title?: string }> };
    if (options.stubs) {
      const stage = document.getElementById('stage')!;
      stage.replaceChildren();
      tour.steps.forEach((step, i) => {
        if (step.target === undefined) return;
        const stub = stubFor(step.target, `${i + 1}. ${step.title ?? 'Step'}`);
        if (stub) stage.appendChild(stub);
        else {
          const note = document.createElement('p');
          note.className = 'wl-note';
          note.textContent = `Step ${i + 1}: target cannot be stubbed; it will be skipped here.`;
          stage.appendChild(note);
        }
      });
    }
    const engine = new tf.WalkLoomEngine({
      ...(config as object),
      steps: tour.steps as never,
      behavior: { targetTimeout: 1500, ...(config as { behavior?: object }).behavior },
    });
    const ui = new tf.WalkLoomUI(engine);
    await ui.init();
    w.__tfPreview = { engine, ui };
    await engine.start(Math.min(at, Math.max(0, tour.steps.length - 1)));
  };

  return {
    run,
    currentStep: () => w.__tfPreview?.engine.getState().currentStepIndex ?? options.startAt,
  };
}

/** The sandbox page: stage for stubs, the SDK, the tour and the live-reload client. */
export function buildPreviewPage(tour: WalkLoomConfig, errors: string[] = []): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>WalkLoom preview</title>
<style>
  body { margin: 0; font: 15px/1.5 system-ui, sans-serif; background: #f6f7f9; color: #1d2330; }
  header { padding: 12px 20px; background: #fff; border-bottom: 1px solid #e3e6eb; display: flex; gap: 12px; align-items: center; }
  header strong { font-size: 14px; }
  header button { margin-left: auto; }
  #errors { margin: 16px 20px 0; padding: 12px 16px; border-radius: 8px; background: #fdecec; color: #8a1c1c; white-space: pre-wrap; }
  #errors:empty { display: none; }
  #stage { display: flex; flex-wrap: wrap; gap: 24px; padding: 32px 20px 400px; }
  .wl-stub { padding: 14px 18px; border: 1px dashed #8a94a6; border-radius: 10px; background: #fff; font: inherit; cursor: pointer; }
  .wl-note { flex-basis: 100%; margin: 0; color: #6b7385; font-size: 13px; }
</style>
</head>
<body>
<header><strong>WalkLoom preview</strong><span id="status">Watching for changes…</span><button type="button" id="restart">Restart tour</button></header>
<div id="errors"></div>
<main id="stage"></main>
<script src="/walkloom.global.js"></script>
<script>
const initialTour = ${inlineJSON(tour)};
const initialErrors = ${inlineJSON(errors)};
const runtime = (${pageRuntime.toString()})({ stubs: true, startAt: 0 });
const showErrors = (list) => { document.getElementById('errors').textContent = list.join('\\n'); };
showErrors(initialErrors);
runtime.run(initialTour, 0);
document.getElementById('restart').onclick = () => runtime.run(initialTour, 0);
const events = new EventSource('/events');
events.addEventListener('tour', (e) => {
  const { tour, errors } = JSON.parse(e.data);
  showErrors(errors);
  document.getElementById('status').textContent = 'Reloaded ' + new Date().toLocaleTimeString();
  document.getElementById('restart').onclick = () => runtime.run(tour, 0);
  runtime.run(tour, runtime.currentStep());
});
</script>
</body>
</html>
`;
}

export interface LoadedTour {
  tour: WalkLoomConfig;
  errors: string[];
}

export async function loadTourFile(file: string): Promise<LoadedTour> {
  let tour: WalkLoomConfig;
  try {
    tour = JSON.parse(await readFile(file, 'utf8')) as WalkLoomConfig;
  } catch (e) {
    return { tour: { steps: [] }, errors: [`${file}: ${(e as Error).message}`] };
  }
  const result = validateTourConfig(tour as unknown as Record<string, unknown>);
  const errors = result.errors.map((e) => `${e.path}: ${e.message}`);
  return { tour: Array.isArray(tour.steps) ? tour : { ...tour, steps: [] }, errors };
}

export interface PreviewServer {
  url: string;
  /** Pushes the current file contents to every open page. */
  reload(): Promise<void>;
  close(): Promise<void>;
}

/**
 * Sandbox server. Binds to 127.0.0.1 only and serves a fixed route table —
 * never the filesystem — so it cannot leak files from the project.
 */
export async function startPreviewServer(options: {
  file: string;
  port?: number;
  bundle?: string;
}): Promise<PreviewServer> {
  const bundle = await readFile(options.bundle ?? globalBundlePath());
  const clients = new Set<ServerResponse>();
  let current = await loadTourFile(options.file);

  const send = (res: ServerResponse, status: number, type: string, body: string | Buffer) => {
    res.writeHead(status, {
      'content-type': type,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    });
    res.end(body);
  };

  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname;
    if (req.method !== 'GET') return send(res, 405, 'text/plain', 'Method not allowed');
    switch (path) {
      case '/':
        return send(
          res,
          200,
          'text/html; charset=utf-8',
          buildPreviewPage(current.tour, current.errors),
        );
      case '/walkloom.global.js':
        return send(res, 200, 'text/javascript; charset=utf-8', bundle);
      case '/tour.json':
        return send(res, 200, 'application/json', JSON.stringify(current));
      case '/events':
        res.writeHead(200, {
          'content-type': 'text/event-stream',
          'cache-control': 'no-store',
          connection: 'keep-alive',
        });
        res.write(': connected\n\n');
        clients.add(res);
        req.on('close', () => clients.delete(res));
        return;
      default:
        return send(res, 404, 'text/plain', 'Not found');
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port ?? 0, '127.0.0.1', resolve);
  });
  const { port } = server.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${port}/`,
    async reload() {
      current = await loadTourFile(options.file);
      const payload = `event: tour\ndata: ${JSON.stringify(current)}\n\n`;
      for (const client of clients) client.write(payload);
    },
    close: () =>
      new Promise<void>((resolve) => {
        for (const client of clients) client.end();
        clients.clear();
        server.close(() => resolve());
      }),
  };
}

/**
 * Calls `onChange` when `file` changes, debounced: editors often write a file
 * in several steps (truncate, write, rename), which would otherwise reload
 * against a half-written file.
 */
export function watchFile(file: string, onChange: () => void, delay = 120): () => void {
  const ac = new AbortController();
  let timer: ReturnType<typeof setTimeout> | null = null;
  void (async () => {
    try {
      for await (const _ of watch(file, { signal: ac.signal })) {
        void _;
        if (timer) clearTimeout(timer);
        timer = setTimeout(onChange, delay);
      }
    } catch (e) {
      if ((e as Error).name !== 'AbortError') throw e;
    }
  })();
  return () => {
    ac.abort();
    if (timer) clearTimeout(timer);
  };
}

/** Minimal Playwright surface used by app mode (kept structural for testing). */
export interface PreviewBrowser {
  newPage(): Promise<PreviewPage>;
  close(): Promise<void>;
}
export interface PreviewPage {
  goto(url: string): Promise<unknown>;
  addScriptTag(options: { content: string }): Promise<unknown>;
  evaluate<R, A>(fn: (arg: A) => R | Promise<R>, arg: A): Promise<R>;
  on(event: 'close' | 'load', handler: () => void): unknown;
}

/**
 * App mode: opens the real app, injects the SDK and runs the tour. Saving the
 * file re-runs it from the same step; navigating re-injects automatically.
 */
export async function previewInApp(options: {
  file: string;
  url: string;
  browser: PreviewBrowser;
  bundle?: string;
  log?: (message: string) => void;
}): Promise<{ stop(): Promise<void>; closed: Promise<void> }> {
  const log = options.log ?? (() => {});
  const bundle = await readFile(options.bundle ?? globalBundlePath(), 'utf8');
  const runtimeSource = pageRuntime.toString();
  const page = await options.browser.newPage();

  const inject = async (at: number) => {
    const { tour, errors } = await loadTourFile(options.file);
    for (const e of errors) log(`  ✗ ${e}`);
    await page.addScriptTag({ content: bundle });
    await page.evaluate(
      async ({ source, tour, at }) => {
        // Rebuilds the runtime from its source: the page has no access to Node.
        const make = new Function(`return (${source})`)() as (o: {
          stubs: boolean;
          startAt: number;
        }) => { run(t: object, at: number): Promise<void> };
        await make({ stubs: false, startAt: at }).run(tour, at);
      },
      { source: runtimeSource, tour, at },
    );
  };
  const step = () =>
    page
      .evaluate(
        () =>
          (
            window as unknown as {
              __tfPreview?: { engine: { getState(): { currentStepIndex: number } } };
            }
          ).__tfPreview?.engine.getState().currentStepIndex ?? 0,
        undefined,
      )
      .catch(() => 0);

  await page.goto(options.url);
  await inject(0);
  // A full navigation drops the injected script: put it back.
  page.on('load', () => void inject(0).catch(() => {}));

  const unwatch = watchFile(options.file, () => {
    void step()
      .then((at) => inject(at))
      .then(() => log(`↻ reloaded ${options.file}`))
      .catch((e: Error) => log(`  ✗ ${e.message}`));
  });
  const closed = new Promise<void>((resolve) => page.on('close', resolve));
  return {
    closed,
    async stop() {
      unwatch();
      await options.browser.close();
    },
  };
}
