<p align="center"><img src="https://raw.githubusercontent.com/amitkr79/walkloom/main/.github/assets/walkloom-wordmark.png" alt="WalkLoom" height="56"></p>

# @walkloom/cli

The `walkloom` command: scaffold, validate, export, preview and migrate tours; generate, compile and translate copy with AI at build time; verify every tour target against your running app in CI; and run a git-based review and approval workflow.

## Install

```bash
npm install -D @walkloom/cli
# only for commands that drive a browser (check, build, devtools, index, and --url on generate/compile/preview)
npm install -D playwright && npx playwright install chromium
```

`playwright` (>= 1.40) is an optional peer dependency. Commands that need it fail with an install hint if it is missing.

## Quick start

```bash
npx walkloom init --framework react --id onboarding   # writes a starter tour
npx walkloom validate tour.json                       # exits 1 on errors
npx walkloom preview tour.json --url http://localhost:3000
```

Run `walkloom` with no arguments in a terminal for an interactive menu; pass `-y` to never prompt (CI).

## Commands

| Command                          | What it does                                                                                                                                                         | Key flags                                                                                                                                                             |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `init`                           | Write a starter tour for your framework                                                                                                                              | `--framework vanilla\|react\|vue\|svelte`, `--id`, `--steps <1-50>`, `--out`, `--js`, `--force`                                                                       |
| `validate <tour.json>...`        | Check tour configs; exits 1 on errors (CI-friendly)                                                                                                                  |                                                                                                                                                                       |
| `export <tour.json>...`          | Turn a tour config into framework code                                                                                                                               | `--to json\|vanilla\|react\|vue\|svelte`, `--out <file\|dir>`, `--js`                                                                                                 |
| `preview <tour.json>`            | Sandbox preview, or inside your running app; reloads on save and keeps your place                                                                                    | `--url`, `--port`, `--no-open`                                                                                                                                        |
| `migrate <config.json>`          | Convert another library's tour config or an Appcues flow export                                                                                                      | `--from driver.js\|intro.js\|react-joyride\|shepherd.js\|appcues`, `--out`                                                                                            |
| `codemod <file\|dir>...`         | Rewrite another library's calls in your source; dry run unless `--write`                                                                                             | `--from driver.js\|intro.js\|shepherd.js\|react-joyride`, `--write`, `--json`                                                                                         |
| `generate "<prompt>"`            | Draft a tour from natural language against your DOM                                                                                                                  | `--url`, `--routes /a,/b`, `--dom <file>`, `--provider claude\|gemini\|openai`, `--format json\|ts`, `--id`, `--out`, `--interactive`                                 |
| `compile <tour.json\|dir>...`    | Build-time AI: fill missing copy, translate, resolve `aiTarget` to selectors, emit source maps. Cached by step hash, so unchanged steps cost nothing and need no key | `--out <dir>` (required), `--provider`, `--tone`, `--language`, `--locales es,fr`, `--glossary <file>`, `--tm <file>`, `--url`, `--sourcemap`, `--adaptive`, `--json` |
| `voice <tour.json\|dir>...`      | Synthesize step audio, WebVTT captions and `voice.manifest.json`                                                                                                     | `--out <dir>` (default `public/tour-voice`), `--provider openai\|gemini\|elevenlabs`, `--voice`, `--language`, `--format mp3\|wav`, `--force`, `--json`               |
| `index`                          | Crawl routes into `tour.site-index.json` (knowledge + anchors for `@walkloom/ai/assistant`); `--check` verifies it in CI                                             | `--url` (required), `--routes`, `--out`, `--intents <file>`, `--max-pages <n>` (default 15), `--check`, `--json`                                                      |
| `check <tour.json>...`           | Open the app and verify every step target resolves (and is unambiguous); exits 1 on failures                                                                         | `--url` (required), `--timeout <ms>` (default 5000), `--deep` (shadow DOM / iframes), `--json`                                                                        |
| `build [tour.json]`              | Open the visual builder on your running app; Save writes the file                                                                                                    | `--url` (required)                                                                                                                                                    |
| `devtools [app-url]`             | Launch your app with WalkLoom DevTools preloaded (no extension install, nothing added to your app); waits for the dev server                                         | `--fresh`, `--profile <dir>`, `--wait <seconds>`, `--no-auto-open`                                                                                                    |
| `review <action> <tour.json>...` | Versioned review in git (`draft -> in-review -> approved -> published`), stored in `<tour>.review.json` next to each tour                                            | see below                                                                                                                                                             |

Global options: `-c, --config <file>`, `--no-config`, `-y, --yes`, `-h, --help`, `-v, --version`.

### Review workflow

```bash
walkloom review submit tours/onboarding.json -m "Shorter step 3" --as alice
walkloom review comment tours/onboarding.json -m "Wording?" --step step-3
walkloom review approve tours/onboarding.json --as bob
walkloom review publish tours/onboarding.json --as bob
walkloom review check tours/*.json                  # CI gate: exits 1 unless published and the log verifies
walkloom review check tours/*.json --approved       # also accept approved-but-unpublished versions
walkloom review audit tours/*.json --csv > audit.csv # export the hash-chained review log
walkloom review codeowners tours/*.json --out .github/CODEOWNERS
```

Other actions: `status`, `log`, `record`, `request-changes`, `resolve --id <comment id>`, `comment --reply <comment id>`.

## Configuration

`walkloom.config.{ts,mts,js,mjs,json}` is discovered by walking up from the working directory. Command-line flags always win.

```ts
// walkloom.config.ts
import { defineConfig } from '@walkloom/cli';

export default defineConfig({
  tours: ['tours/*.json', 'src/**/*.tour.json'], // used when a command gets no files; globs expanded by the CLI
  framework: 'react',
  url: 'http://localhost:4173',
  provider: 'claude',
  compile: {
    outDir: 'src/tours/compiled',
    tone: 'professional',
    locales: ['de', 'fr'],
    tm: 'i18n/tm.json',
    sourcemap: true,
  },
  check: { timeout: 8000, deep: true, strict: true },
  review: {
    requiredApprovals: 2,
    allowSelfApproval: false,
    rules: [{ tours: 'billing-*', editors: ['alice'], reviewers: ['bob', 'carol'] }],
  },
});
```

The CLI expands globs in `tours` and in arguments itself, so they behave the same in cmd and PowerShell. A glob that matches no files is an error. Requires Node 18+.

`strict` (default `true`) fails `check` when a target matches more than one element. To relax it, set `check.strict: false` in the config.

## Production setup

### Keys and AI in CI

AI commands (`generate`, `compile`) read `ANTHROPIC_API_KEY`, `GEMINI_API_KEY` / `GOOGLE_API_KEY` or `OPENAI_API_KEY` (first found, in that order, unless `--provider` is given). `voice` reads `OPENAI_API_KEY`, `GEMINI_API_KEY` / `GOOGLE_API_KEY` or `ELEVENLABS_API_KEY`. Keep them in CI secrets. Because `compile` resolves the provider lazily and caches by step hash, a CI run over already-compiled tours needs no key at all. Commit the compiled output and review it like code.

### CI: fail the build when a redesign breaks a tour

`check` loads each tour against a real build and reports every step whose target no longer resolves. Template: [`examples/ci/tour-health-check.yml`](https://github.com/amitkr79/walkloom/blob/main/examples/ci/tour-health-check.yml).

```yaml
# .github/workflows/tours.yml
jobs:
  tours:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 20, cache: npm }
      - run: npm ci && npm run build
      - run: npx playwright install --with-deps chromium
      - run: |
          npm run preview -- --port 4173 &
          npx wait-on http://localhost:4173 --timeout 60000
      - run: npx walkloom validate tours/*.json
      - run: npx walkloom check --url http://localhost:4173 tours/*.json --timeout 5000
      - run: npx walkloom review check tours/*.json
      - run: npx walkloom index --url http://localhost:4173 --check # if you ship the assistant
```

Use `--json` on `check`, `compile`, `index`, `voice` and `review` for machine-readable reports (upload as a build artifact).

### Programmatic API

Every command is also exported for custom scripts and build plugins:

```ts
import { validateTourConfig, checkTours, compileToursWithReport, migrate } from '@walkloom/cli';
```

## Documentation

- CLI reference: https://walkloom-sdk.vercel.app/docs/cli
- Team review: https://walkloom-sdk.vercel.app/docs/team-review
- DevTools: https://walkloom-sdk.vercel.app/docs/devtools
- Voice: https://walkloom-sdk.vercel.app/docs/voice
- AI navigator (`index`): https://walkloom-sdk.vercel.app/docs/ai-navigator
- Troubleshooting: https://walkloom-sdk.vercel.app/docs/troubleshooting

## Source and license

- Repository: https://github.com/amitkr79/walkloom (`packages/cli`)
- License: MIT
