import { parseArgs } from 'node:util';
import { createRequire } from 'node:module';
import { createInterface } from 'node:readline/promises';
import { access, readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, basename, extname, dirname } from 'node:path';
// AI-backed commands are imported on demand (see `generate`/`compile`), so
// init/validate/migrate/check and --help don't pay to load @walkloom/ai.
import type { AIProvider } from '@walkloom/ai';
import type { IntentsManifest, SiteIndex } from '@walkloom/ai/assistant';
import type { BuiltinProviderName } from '@walkloom/ai/build';
import type { GlossaryEntry } from '@walkloom/ai/localization';
import { generateTourCode, CODEGEN_TARGETS, type CodegenTarget } from '@walkloom/devtools/codegen';
import { validateTourConfig, formatValidationOutput, starterTour } from './validate';
import { findConfig, loadConfig, ConfigError, type WalkLoomCLIConfig } from './config';
import { terminalPrompter, type Prompter } from './prompt';
import type { PreviewBrowser } from './preview';
import type { BuildBrowser } from './build';
import type { DevToolsSession } from './devtools';
import { migrate, formatMigrationResult, type SourceLibrary } from './migrate';
import { runCodemod, formatCodemodReport, CODEMOD_SOURCES, type CodemodSource } from './codemod';
import { checkTours, formatCheckReport, type CheckBrowser } from './check';
import { expandTourGlobs } from './files';
import type { WalkLoomConfig } from '@walkloom/core';
import type { ReviewCommand } from './review';
import { buildVoiceAssets, formatVoiceBuildReport, type TTSProviderName } from './voice';
import { checkSiteIndex, formatIndexCheckReport, formatIndexReport, indexSite } from './index-site';
import { applyHealPatches, formatHealReport, healTourSelectors, type HealCandidate } from './heal';
import { evalIntents, formatEvalReport } from './eval';
import { ingestMarkdownToSnippets, mergeSnippetsIntoSiteIndex, parseSitemapXml } from './ingest';

// Read from package.json (one level up from both src/ and dist/) so it never drifts.
const VERSION = (createRequire(import.meta.url)('../package.json') as { version: string }).version;

const HELP = `walkloom ${VERSION}

Usage:
  walkloom                       Interactive menu (in a terminal)
  walkloom init [--framework vanilla|react|vue|svelte] [--id <id>] [--steps <n>] [--out <file>] [--js] [--force]
  walkloom validate <tour.json>...
  walkloom export <tour.json>... --to json|vanilla|react|vue|svelte [--out <file|dir>] [--js]
  walkloom preview <tour.json> [--url <app-url>] [--port <n>] [--no-open]
  walkloom migrate --from driver.js|intro.js|react-joyride|shepherd.js|appcues <config.json> [--out <file>]
  walkloom codemod --from driver.js|intro.js|shepherd.js|react-joyride <file|dir>... [--write] [--json]
  walkloom generate "<prompt>" [--url <app-url>] [--routes /a,/b] [--dom <file>] [--provider claude|gemini|openai] [--out <file>] [--format json|ts] [--id <id>] [--interactive]
  walkloom compile <tour.json|dir>... --out <dir> [--provider claude|gemini|openai] [--tone <tone>] [--language <code>] [--locales es,fr] [--glossary <file>] [--tm <file>] [--url <app-url>] [--sourcemap] [--adaptive] [--json]
  walkloom voice <tour.json|dir>... --out <dir> [--provider openai|gemini|elevenlabs] [--voice <id>] [--language <code>] [--format mp3|wav] [--force] [--json]
  walkloom index --url <app-url> [--routes /a,/b] [--out tour.site-index.json] [--intents tour.intents.json] [--max-pages <n>] [--check] [--json]
  walkloom heal <tour.json> --dom <snapshot.json> [--out <file>] [--json]
  walkloom eval <intents.json> [--dom <site-index.json>] [--json]
  walkloom ingest <file.md|sitemap.xml> [--out tour.site-index.json] [--routes /route] [--json]
  walkloom check --url <app-url> <tour.json>... [--timeout <ms>] [--deep] [--json] [--no-strict]
  walkloom build --url <app-url> [tour.json]
  walkloom devtools [app-url] [--fresh] [--profile <dir>] [--wait <seconds>] [--no-auto-open]
  walkloom review status|log|record|submit|approve|request-changes|publish <tour.json>... [-m <text>] [--as <you>] [--json]
  walkloom review comment <tour.json> -m <text> [--step <id>] [--reply <comment id>]
  walkloom review resolve <tour.json> --id <comment id>
  walkloom review check <tour.json>... [--approved] [--json]
  walkloom review codeowners <tour.json>... [--out .github/CODEOWNERS]
  walkloom review audit <tour.json>... [--json|--csv]

Commands:
  init      Write a starter tour for your framework
  validate  Check tour configs; exits 1 on errors (CI-friendly)
  export    Turn a tour config into ready-to-use code for your framework
  preview   Try a tour in a sandbox, or in your running app with --url;
            reloads on save and keeps your place
  migrate   Convert another library's tour config (or an Appcues flow export)
  codemod   Rewrite calls to another library in your source files; reports a
            dry run unless you pass --write
  generate  Draft a tour from natural language (auto-detects AI provider)
  compile   Fill copy, translate, resolve targets & emit sourcemaps at build time
  voice     Synthesize build-time step audio + WebVTT captions + voice.manifest.json
  index     Crawl routes for knowledge & anchors (tour.site-index.json) or verify --check in CI
  heal      Detect drifted selectors against a DOM/site-index snapshot and propose patches
  eval      Run CI trust scorecard: citation coverage, RBAC integrity, PII leaks & refusals
  ingest    Ingest Markdown SOPs/FAQs or XML sitemaps into tour.site-index.json
  check     Open the app and verify every step target still resolves; exits 1
            on failures (needs Playwright installed)
  build     Open the visual builder on your running app; Save writes the file
            (needs Playwright installed)
  devtools  Open your app in a browser with WalkLoom DevTools already loaded:
            no Chrome Web Store, nothing added to your app. The URL may be a
            port (3000), host:port or a full URL; waits for your dev server
            (needs Playwright installed)
  review    Team review in git: versions, comments, approvals
            (draft → in-review → approved → published), kept in
            tour.review.json next to each tour. \`review check\` exits 1 unless
            each tour is the published version and its review log verifies (CI
            gate); \`review audit\` verifies and exports the hash-chained log;
            \`review codeowners\` makes reviewers required on pull requests

Options:
  -c, --config <file>  Use this config file (default: nearest walkloom.config.*)
      --no-config      Ignore config files
  -y, --yes            Never prompt; use flags and defaults
  -h, --help           Show this help
  -v, --version        Show the version`;

const FRAMEWORKS = ['vanilla', 'react', 'vue', 'svelte'] as const;
const SOURCES: SourceLibrary[] = [
  'driver.js',
  'intro.js',
  'react-joyride',
  'shepherd.js',
  'appcues',
];
const PROVIDERS: BuiltinProviderName[] = ['claude', 'gemini', 'openai'];
const TTS_PROVIDERS: TTSProviderName[] = ['openai', 'gemini', 'elevenlabs'];

class UsageError extends Error {}

async function expandGlobs(files: string[]): Promise<string[]> {
  try {
    return await expandTourGlobs(files);
  } catch (err) {
    throw new UsageError((err as Error).message);
  }
}

function oneOf<T extends string>(
  value: string | undefined,
  allowed: readonly T[],
  flag: string,
): T | undefined {
  if (value === undefined) return undefined;
  if (!allowed.includes(value as T))
    throw new UsageError(`${flag} must be one of: ${allowed.join(', ')}`);
  return value as T;
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function readJSONFile<T = Record<string, unknown>>(file: string): Promise<T> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch {
    throw new UsageError(`Cannot read ${file}`);
  }
  try {
    return JSON.parse(text) as T;
  } catch (e) {
    throw new UsageError(`${file} is not valid JSON: ${(e as Error).message}`);
  }
}

/**
 * Defers provider resolution (and its API-key requirement) to the first AI call,
 * so `compile` runs keyless when every step is complete or cached (e.g. in CI).
 */
function lazyProvider(create: () => AIProvider): AIProvider {
  let inst: AIProvider | undefined;
  const get = () => (inst ??= create());
  return {
    get name() {
      return inst?.name ?? 'lazy';
    },
    findElement: (description, dom) => get().findElement(description, dom),
    generateContent: (context) => get().generateContent(context),
    classifyUser: (signals) => get().classifyUser(signals),
    generateTour: (prompt, dom) => {
      const p = get();
      return p.generateTour
        ? p.generateTour(prompt, dom)
        : Promise.reject(new Error(`Provider "${p.name}" does not support generateTour().`));
    },
    getUsage: () =>
      inst?.getUsage() ?? { inputTokens: 0, outputTokens: 0, totalCost: 0, callCount: 0 },
    resetUsage: () => inst?.resetUsage(),
  };
}

async function launchPlaywright(headless = true): Promise<CheckBrowser> {
  let chromium: { launch(options?: unknown): Promise<unknown> };
  try {
    const moduleName = 'playwright';
    ({ chromium } = (await import(/* @vite-ignore */ moduleName)) as unknown as {
      chromium: { launch(options?: unknown): Promise<unknown> };
    });
  } catch {
    throw new UsageError(
      'Playwright is required for live browser scanning. Install it with `npm i -D playwright` then `npx playwright install chromium`.',
    );
  }
  return (await chromium.launch({ headless })) as CheckBrowser;
}

/** Runs the CLI. Returns the process exit code (exported for testing). */
export async function run(
  argv: string[],
  log = console.log,
  error = console.error,
  prompter?: Prompter | null,
): Promise<number> {
  let ownPrompter: Prompter | null = null;
  try {
    const { values, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean', short: 'v' },
        framework: { type: 'string' },
        id: { type: 'string' },
        steps: { type: 'string' },
        out: { type: 'string', short: 'o' },
        force: { type: 'boolean' },
        write: { type: 'boolean' },
        from: { type: 'string' },
        tone: { type: 'string' },
        language: { type: 'string' },
        locales: { type: 'string' },
        glossary: { type: 'string' },
        tm: { type: 'string' },
        provider: { type: 'string' },
        voice: { type: 'string' },
        intents: { type: 'string' },
        'max-pages': { type: 'string' },
        check: { type: 'boolean' },
        format: { type: 'string' },
        routes: { type: 'string' },
        dom: { type: 'string' },
        interactive: { type: 'boolean' },
        sourcemap: { type: 'boolean' },
        adaptive: { type: 'boolean' },
        url: { type: 'string' },
        timeout: { type: 'string' },
        deep: { type: 'boolean' },
        json: { type: 'boolean' },
        strict: { type: 'boolean', default: true },
        'no-strict': { type: 'boolean' },
        config: { type: 'string', short: 'c' },
        'no-config': { type: 'boolean' },
        yes: { type: 'boolean', short: 'y' },
        to: { type: 'string' },
        js: { type: 'boolean' },
        port: { type: 'string' },
        'no-open': { type: 'boolean' },
        fresh: { type: 'boolean' },
        profile: { type: 'string' },
        wait: { type: 'string' },
        'no-auto-open': { type: 'boolean' },
        message: { type: 'string', short: 'm' },
        step: { type: 'string' },
        reply: { type: 'string' },
        as: { type: 'string' },
        approved: { type: 'boolean' },
        csv: { type: 'boolean' },
      },
    });
    let [command, ...files] = positionals;

    if (values.version) {
      log(VERSION);
      return 0;
    }
    if (values.help) {
      log(HELP);
      return 0;
    }

    // Prompts only when asked for, or when a person is at a terminal.
    const prompt =
      prompter !== undefined ? prompter : values.yes ? null : (ownPrompter = terminalPrompter());

    if (!command) {
      if (!prompt) {
        log(HELP);
        return 1;
      }
      command = await prompt.select('What do you want to do?', [
        'init',
        'export',
        'preview',
        'build',
        'devtools',
        'validate',
        'check',
      ] as const);
      if (command !== 'init' && command !== 'devtools') {
        files = [await prompt.text('Tour file', 'tour.json')];
      }
    }

    // Project defaults; flags always win.
    let cfg: WalkLoomCLIConfig = {};
    if (!values['no-config']) {
      const file = values.config ?? (await findConfig());
      if (file) {
        const loaded = await loadConfig(file);
        cfg = loaded.config;
        for (const w of loaded.warnings) error(`walkloom: ${basename(file)}: ${w}`);
      }
    }
    // Commands whose positionals are not tour files never take them from config;
    // review's first positional is its action, so it reads config after shifting it.
    const takesTours = !['init', 'generate', 'devtools', 'review'].includes(command);
    if (files.length === 0 && cfg.tours?.length && takesTours) {
      files = [...cfg.tours];
    }
    // Config globs and globs from shells that don't expand them (cmd, PowerShell).
    if (takesTours) files = await expandGlobs(files);
    const typescript = values.js ? false : (cfg.typescript ?? true);

    switch (command) {
      case 'init': {
        let framework = oneOf(values.framework, FRAMEWORKS, '--framework') ?? cfg.framework;
        let id = values.id;
        let stepCount = values.steps ? Number.parseInt(values.steps, 10) : undefined;
        if (prompt) {
          framework ??= await prompt.select('Framework', FRAMEWORKS, 'react');
          id ??= await prompt.text('Tour id', 'onboarding');
          stepCount ??= Number.parseInt(await prompt.text('Number of steps', '3'), 10);
        }
        framework ??= 'vanilla';
        stepCount ??= 3;
        if (!Number.isInteger(stepCount) || stepCount < 1 || stepCount > 50)
          throw new UsageError('--steps must be 1-50');
        const generated = generateTourCode(starterTour(id ?? 'onboarding', stepCount), framework, {
          typescript,
        });
        const out = values.out ?? `tour${extname(generated.filename)}`;
        if (!values.force && (await exists(out))) {
          if (!prompt || !(await prompt.confirm(`${out} exists. Overwrite?`, false)))
            throw new UsageError(`${out} already exists (use --force to overwrite)`);
        }
        await writeFile(out, generated.code);
        log(
          `Created ${out}. Mark your elements with data-tour="step-1" … data-tour="step-${stepCount}".`,
        );
        return 0;
      }

      case 'export': {
        if (files.length === 0) throw new UsageError('export needs at least one tour file');
        let to = oneOf(values.to, CODEGEN_TARGETS, '--to') ?? cfg.framework;
        if (!to && prompt) to = await prompt.select('Export to', CODEGEN_TARGETS, 'react');
        if (!to) throw new UsageError(`export needs --to (${CODEGEN_TARGETS.join(', ')})`);
        const target: CodegenTarget = to;
        const outArg = values.out ?? cfg.export?.outDir;
        // Several inputs, or an existing/explicit directory, write one file each.
        const toDir = files.length > 1 || (outArg !== undefined && extname(outArg) === '');
        if (toDir && outArg) await mkdir(outArg, { recursive: true });

        let failed = false;
        for (const file of files) {
          const tour = await readJSONFile(file);
          const check = validateTourConfig(tour);
          if (!check.valid) {
            error(`${file}\n${formatValidationOutput(check)}`);
            failed = true;
            continue;
          }
          const result = generateTourCode(tour as unknown as WalkLoomConfig, target, {
            typescript,
          });
          for (const w of result.warnings) error(`walkloom: ${file}: not exported: ${w}`);
          if (!outArg) {
            log(result.code);
            continue;
          }
          const dest = toDir ? join(outArg, result.filename) : outArg;
          await writeFile(dest, result.code);
          log(`${file} -> ${dest}`);
        }
        return failed ? 1 : 0;
      }

      case 'preview': {
        if (files.length !== 1) throw new UsageError('preview needs exactly one tour file');
        const file = files[0]!;
        await readJSONFile(file); // fail fast on a missing or broken file
        const url = values.url ?? cfg.url;
        const preview = await import('./preview');
        if (url) {
          const browser = await launchPlaywright(false);
          const session = await preview.previewInApp({
            file,
            url,
            browser: browser as unknown as PreviewBrowser,
            log,
          });
          log(`Previewing ${file} on ${url}. Edit the file to reload; close the browser to stop.`);
          await session.closed;
          await session.stop();
          return 0;
        }
        const port = values.port ? Number.parseInt(values.port, 10) : cfg.preview?.port;
        const server = await preview.startPreviewServer({ file, port });
        const unwatch = preview.watchFile(file, () => {
          void server.reload().then(() => log(`↻ reloaded ${file}`));
        });
        log(`Previewing ${file} at ${server.url} (Ctrl+C to stop)`);
        if (!values['no-open']) openBrowser(server.url);
        await new Promise<void>((resolve) => process.once('SIGINT', () => resolve()));
        unwatch();
        await server.close();
        return 0;
      }

      case 'validate': {
        if (files.length === 0) throw new UsageError('validate needs at least one file');
        let failed = false;
        for (const file of files) {
          const result = validateTourConfig(await readJSONFile(file));
          log(`${file}\n${formatValidationOutput(result)}\n`);
          failed ||= !result.valid;
        }
        return failed ? 1 : 0;
      }

      case 'migrate': {
        const from = oneOf(values.from, SOURCES, '--from');
        if (!from) throw new UsageError(`migrate needs --from (${SOURCES.join(', ')})`);
        if (files.length !== 1) throw new UsageError('migrate needs exactly one config file');
        const result = migrate(from, await readJSONFile(files[0]!));
        if (values.out) {
          await writeFile(values.out, result.output);
          log(formatMigrationResult({ ...result, output: `(written to ${values.out})` }));
        } else {
          log(formatMigrationResult(result));
        }
        return result.manualReviewNeeded.length > 0 ? 2 : 0;
      }

      case 'codemod': {
        const from = oneOf(values.from, CODEMOD_SOURCES, '--from');
        if (!from) throw new UsageError(`codemod needs --from (${CODEMOD_SOURCES.join(', ')})`);
        const targets = files.length ? files : ['.'];
        const report = await runCodemod({
          source: from as CodemodSource,
          paths: targets,
          write: values.write,
        });
        log(values.json ? JSON.stringify(report, null, 2) : formatCodemodReport(report));
        // Unapplied work left for the author: exit 2, as migrate does.
        return report.manual > 0 || (!report.written && report.filesChanged > 0) ? 2 : 0;
      }

      case 'generate': {
        const prompt = files.join(' ').trim();
        if (!prompt) throw new UsageError('generate needs a prompt description');
        const providerName = oneOf(values.provider, PROVIDERS, '--provider') ?? cfg.provider;
        const format = oneOf(values.format, ['json', 'ts'] as const, '--format') ?? 'json';
        const [{ resolveProvider }, { generateTour, formatGeneratedPreview }] = await Promise.all([
          import('@walkloom/ai/build'),
          import('./generate'),
        ]);
        const provider = resolveProvider({ provider: providerName });
        const routes = values.routes
          ? values.routes
              .split(',')
              .map((r) => r.trim())
              .filter(Boolean)
          : undefined;

        const rl = values.interactive
          ? createInterface({ input: process.stdin, output: process.stdout })
          : null;
        try {
          const res = await generateTour({
            prompt,
            provider,
            url: values.url ?? cfg.url,
            routes,
            domFile: values.dom,
            launch: (values.url ?? cfg.url) ? () => launchPlaywright() : undefined,
            outFile: values.out,
            format,
            id: values.id,
            promptRefinement: rl
              ? async (_steps, preview) => {
                  log(`\nPreview:\n${preview}\n`);
                  const answer = await rl.question(
                    'Enter refinement feedback, or press Enter / type "accept" to finish: ',
                  );
                  return answer.trim() && answer.trim().toLowerCase() !== 'accept'
                    ? answer.trim()
                    : null;
                }
              : undefined,
          });
          if (res.outFile) {
            log(`Generated ${res.steps.length} step(s) -> ${res.outFile}`);
          } else {
            log(values.json ? res.output : `${formatGeneratedPreview(res.steps)}\n\n${res.output}`);
          }
        } finally {
          rl?.close();
        }
        return 0;
      }

      case 'compile': {
        if (files.length === 0) throw new UsageError('compile needs at least one tour file or dir');
        const outDir = values.out ?? cfg.compile?.outDir;
        if (!outDir) throw new UsageError('compile needs --out <dir>');
        const cc = cfg.compile ?? {};
        const providerName = oneOf(values.provider, PROVIDERS, '--provider') ?? cfg.provider;
        const [{ resolveProvider }, { compileToursWithReport, formatCompileReport }] =
          await Promise.all([import('@walkloom/ai/build'), import('./compile')]);
        const provider = lazyProvider(() => resolveProvider({ provider: providerName }));
        const tone =
          oneOf(
            values.tone,
            ['friendly', 'professional', 'casual', 'technical', 'playful', 'concise'] as const,
            '--tone',
          ) ?? cc.tone;
        const locales = values.locales
          ? values.locales
              .split(',')
              .map((l) => l.trim())
              .filter(Boolean)
          : cc.locales;
        const glossaryFile = values.glossary ?? cc.glossary;
        const glossary = glossaryFile
          ? await readJSONFile<GlossaryEntry[]>(glossaryFile)
          : undefined;

        const report = await compileToursWithReport({
          files,
          outDir,
          provider,
          tone,
          language: values.language ?? cc.language,
          locales,
          glossary,
          translationMemoryFile: values.tm ?? cc.tm,
          url: values.url ?? cfg.url,
          launch: (values.url ?? cfg.url) ? () => launchPlaywright() : undefined,
          sourcemap: values.sourcemap ?? cc.sourcemap,
          compileAdaptive: values.adaptive ?? cc.adaptive,
        });
        log(values.json ? JSON.stringify(report, null, 2) : formatCompileReport(report));
        return 0;
      }

      case 'build': {
        const buildUrl = values.url ?? cfg.url;
        if (!buildUrl) throw new UsageError('build needs --url <app-url>');
        const outFile = files[0] ?? 'tour.json';
        const { buildInApp } = await import('./build');
        const browser = await launchPlaywright(false);
        const session = await buildInApp({
          file: outFile,
          url: buildUrl,
          browser: browser as unknown as BuildBrowser,
          log,
        });
        log(
          `Builder open on ${buildUrl}. Pick elements, edit the step, press Save to write ` +
            `${outFile}. Close the browser when you are done.`,
        );
        await session.closed;
        await session.stop();
        return 0;
      }

      case 'devtools': {
        if (files.length > 1) throw new UsageError('devtools takes one app URL');
        let appUrl = files[0] ?? values.url ?? cfg.url;
        if (!appUrl && prompt) appUrl = await prompt.text('App URL', 'http://localhost:3000');
        if (!appUrl) {
          throw new UsageError(
            'devtools needs your app URL, e.g. walkloom devtools localhost:3000',
          );
        }
        if (values.fresh && values.profile)
          throw new UsageError('--fresh and --profile cannot be used together');
        const waitSeconds = values.wait === undefined ? 60 : Number(values.wait);
        if (!Number.isFinite(waitSeconds) || waitSeconds < 0)
          throw new UsageError('--wait must be a number of seconds');

        const { launchDevTools, formatDevToolsBanner } = await import('./devtools');
        const autoOpenDevTools = !values['no-auto-open'];
        const session: DevToolsSession = await launchDevTools({
          url: appUrl,
          profile: values.fresh ? 'fresh' : values.profile,
          autoOpenDevTools,
          waitMs: waitSeconds * 1000,
          log,
        });
        log(formatDevToolsBanner(session, { fresh: values.fresh, autoOpenDevTools }));
        // Ctrl+C closes the browser cleanly (and removes a --fresh profile).
        const onInterrupt = () => void session.stop();
        process.once('SIGINT', onInterrupt);
        try {
          await session.closed;
          await session.stop();
        } finally {
          process.off('SIGINT', onInterrupt);
        }
        return 0;
      }

      case 'check': {
        const checkUrl = values.url ?? cfg.url;
        if (!checkUrl) throw new UsageError('check needs --url <app-url>');
        if (files.length === 0) throw new UsageError('check needs at least one tour file');

        const timeout = values.timeout
          ? Number.parseInt(values.timeout, 10)
          : (cfg.check?.timeout ?? 5000);
        if (!Number.isInteger(timeout) || timeout < 0)
          throw new UsageError('--timeout must be a positive number of milliseconds');

        const tours: WalkLoomConfig[] = [];
        for (const file of files) {
          tours.push((await readJSONFile(file)) as unknown as WalkLoomConfig);
        }

        const report = await checkTours({
          url: checkUrl,
          tours,
          timeout,
          strict: !values['no-strict'] && values.strict !== false && cfg.check?.strict !== false,
          deep: values.deep ?? cfg.check?.deep,
          launch: () => launchPlaywright(),
        });

        log(values.json ? JSON.stringify(report, null, 2) : formatCheckReport(report));
        return report.ok ? 0 : 1;
      }

      case 'voice': {
        if (files.length === 0 && cfg.tours?.length) files = [...cfg.tours];
        if (files.length === 0) throw new UsageError('voice needs at least one tour file or dir');
        const outDir = values.out ?? 'public/tour-voice';
        const ttsProvider = oneOf(values.provider ?? 'openai', TTS_PROVIDERS, '--provider');
        const audioFormat = oneOf(values.format, ['mp3', 'wav'] as const, '--format');
        const report = await buildVoiceAssets({
          files,
          outDir,
          provider: ttsProvider,
          voice: values.voice,
          language: values.language,
          format: audioFormat,
          force: values.force,
        });
        log(values.json ? JSON.stringify(report, null, 2) : formatVoiceBuildReport(report));
        return 0;
      }

      case 'index': {
        const indexUrl = values.url ?? cfg.url;
        if (!indexUrl) throw new UsageError('index needs --url <app-url>');
        const outFile = values.out ?? 'tour.site-index.json';
        if (values.check) {
          const checkReport = await checkSiteIndex({
            url: indexUrl,
            siteIndexFile: outFile,
            intentsFile: values.intents,
            launch: () => launchPlaywright(),
          });
          log(
            values.json
              ? JSON.stringify(checkReport, null, 2)
              : formatIndexCheckReport(checkReport),
          );
          return checkReport.ok ? 0 : 1;
        }
        const routes = values.routes
          ? values.routes
              .split(',')
              .map((r) => r.trim())
              .filter(Boolean)
          : undefined;
        const maxPages = values['max-pages'] ? Number.parseInt(values['max-pages'], 10) : 15;
        const report = await indexSite({
          url: indexUrl,
          routes,
          maxPages: Number.isFinite(maxPages) && maxPages > 0 ? maxPages : 15,
          outFile,
          intentsFile: values.intents,
          launch: () => launchPlaywright(),
        });
        log(values.json ? JSON.stringify(report, null, 2) : formatIndexReport(report));
        return 0;
      }

      case 'review': {
        const { REVIEW_ACTIONS, runReview, resolveActor } = await import('./review');
        const action = oneOf(
          files.shift() ?? 'status',
          REVIEW_ACTIONS,
          'review action',
        ) as ReviewCommand;
        if (files.length === 0 && cfg.tours?.length) files = [...cfg.tours];
        files = await expandGlobs(files);
        if (files.length === 0)
          throw new UsageError(`review ${action} needs at least one tour file`);
        if ((action === 'comment' || action === 'resolve') && files.length !== 1)
          throw new UsageError(`review ${action} takes exactly one tour file`);
        const tours = [];
        for (const file of files) {
          const tour = await readJSONFile(file);
          if (!Array.isArray(tour.steps))
            throw new UsageError(`${file} is not a tour (no steps array)`);
          tours.push(tour as { steps: unknown[] });
        }
        const lines: string[] = [];
        const code = await runReview({
          action,
          files,
          tours,
          policy: cfg.review ?? {},
          actor: () => resolveActor(values.as),
          message: values.message,
          step: values.step,
          reply: values.reply,
          commentId: values.id,
          acceptApproved: values.approved,
          json: values.json,
          csv: values.csv,
          root: process.cwd(),
          log: action === 'codeowners' && values.out ? (line) => lines.push(line) : log,
        });
        if (action === 'codeowners' && values.out) {
          await writeCodeowners(values.out, lines.join('\n'));
          log(`Updated ${values.out}`);
        }
        return code;
      }

      case 'heal': {
        const tourFile = files[0];
        if (!tourFile)
          throw new UsageError('Usage: walkloom heal <tour.json> --dom <snapshot.json>');
        if (!values.dom) throw new UsageError('walkloom heal requires --dom <snapshot.json>');
        const tour = await readJSONFile<WalkLoomConfig>(tourFile);
        const snap = await readJSONFile<Record<string, unknown>>(values.dom);
        let candidates: HealCandidate[] = [];
        if (Array.isArray(snap)) {
          candidates = snap as unknown as HealCandidate[];
        } else if (snap['routes'] && typeof snap['routes'] === 'object') {
          for (const entry of Object.values(
            snap['routes'] as Record<string, { anchors?: HealCandidate[] }>,
          )) {
            if (Array.isArray(entry.anchors)) candidates.push(...entry.anchors);
          }
        } else if (Array.isArray(snap['anchors'])) {
          candidates = snap['anchors'] as HealCandidate[];
        }
        const report = healTourSelectors(tour, candidates);
        if (values.out && report.healed.length > 0) {
          const patched = applyHealPatches(tour, report);
          await mkdir(dirname(values.out), { recursive: true });
          await writeFile(values.out, JSON.stringify(patched, null, 2) + '\n');
        }
        log(values.json ? JSON.stringify(report, null, 2) : formatHealReport(report));
        return report.ok ? 0 : 1;
      }

      case 'eval': {
        const intentsFile = files[0];
        if (!intentsFile)
          throw new UsageError('Usage: walkloom eval <intents.json> [--dom <site-index.json>]');
        const manifest = await readJSONFile<Record<string, unknown>>(intentsFile);
        const siteIndex = values.dom ? await readJSONFile<SiteIndex>(values.dom) : null;
        const report = await evalIntents(manifest as unknown as IntentsManifest, { siteIndex });
        log(values.json ? JSON.stringify(report, null, 2) : formatEvalReport(report));
        return report.ok ? 0 : 1;
      }

      case 'ingest': {
        const srcFile = files[0];
        if (!srcFile)
          throw new UsageError(
            'Usage: walkloom ingest <file.md|sitemap.xml> [--out tour.site-index.json]',
          );
        const content = await readFile(srcFile, 'utf8');
        if (extname(srcFile).toLowerCase() === '.xml') {
          const routes = parseSitemapXml(content);
          log(values.json ? JSON.stringify({ routes }, null, 2) : routes.join('\n'));
          return 0;
        }
        const outFile = values.out ?? 'tour.site-index.json';
        const route =
          values.routes?.split(',')[0]?.trim() || `/${basename(srcFile, extname(srcFile))}`;
        const existing = (await exists(outFile)) ? await readJSONFile<SiteIndex>(outFile) : null;
        const snippets = ingestMarkdownToSnippets(content, { route });
        const merged = mergeSnippetsIntoSiteIndex(existing, snippets);
        await mkdir(dirname(outFile), { recursive: true });
        await writeFile(outFile, JSON.stringify(merged, null, 2) + '\n');
        log(
          values.json
            ? JSON.stringify({ out: outFile, snippetsAdded: snippets.length, route }, null, 2)
            : `Ingested ${snippets.length} snippet(s) from ${srcFile} -> ${outFile} (${route})`,
        );
        return 0;
      }

      default:
        throw new UsageError(`Unknown command "${command}". Run walkloom --help.`);
    }
  } catch (e) {
    if (e instanceof UsageError || e instanceof ConfigError) {
      error(`walkloom: ${e.message}`);
      return 1;
    }
    if ((e as { code?: string }).code?.startsWith('ERR_PARSE_ARGS')) {
      error(`walkloom: ${(e as Error).message}. Run walkloom --help.`);
      return 1;
    }
    error(`walkloom: ${(e as Error).message ?? e}`);
    return 1;
  } finally {
    ownPrompter?.close();
  }
}

const OWNERS_BEGIN = '# >>> walkloom review';
const OWNERS_END = '# <<< walkloom review';

/** Replaces WalkLoom's block in a CODEOWNERS file (or appends one), keeping everything else. */
async function writeCodeowners(file: string, body: string): Promise<void> {
  let text = '';
  try {
    text = await readFile(file, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
  }
  const block = `${OWNERS_BEGIN}\n${body}\n${OWNERS_END}`;
  const start = text.indexOf(OWNERS_BEGIN);
  const end = start >= 0 ? text.indexOf(OWNERS_END, start) : -1;
  // Last match wins in CODEOWNERS, so a new block goes at the end where it takes precedence.
  const next =
    end > start
      ? text.slice(0, start) + block + text.slice(end + OWNERS_END.length)
      : `${text.trimEnd()}${text.trim() ? '\n\n' : ''}${block}\n`;
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, next);
}

/** Opens a URL in the default browser; failures are ignored (the URL is printed). */
function openBrowser(url: string): void {
  const [cmd, args] =
    process.platform === 'win32'
      ? ['cmd', ['/c', 'start', '""', url]]
      : process.platform === 'darwin'
        ? ['open', [url]]
        : ['xdg-open', [url]];
  void import('node:child_process').then(({ spawn }) => {
    spawn(cmd, args as string[], { stdio: 'ignore', detached: true })
      .on('error', () => {})
      .unref();
  });
}

if (
  process.argv[1] &&
  /(?:^|[\\/])(?:walkloom(?:\.(?:c|m)?js)?|cli\.(?:c|m)?js)$/.test(process.argv[1])
) {
  void run(process.argv.slice(2)).then((code) => process.exit(code));
}
