<p align="center"><img src="https://raw.githubusercontent.com/amitkr79/walkloom/main/.github/assets/walkloom-wordmark.png" alt="WalkLoom" height="56"></p>

# @walkloom/devtools

Authoring and debugging tools for WalkLoom: an in-page inspector, a no-code visual builder, code generation, and a git-native review / approval workflow with a hash-chained audit log. Development and staging tooling: keep it out of production bundles (see [Keeping it out of production](#keeping-it-out-of-production)).

## Install

```bash
npm install -D @walkloom/devtools
```

No peer dependencies. `@walkloom/core` and `@walkloom/ui` are installed as dependencies. Install it as a regular dependency instead of `-D` only if a deployed environment (for example a staging admin console) ships the builder or the review API.

## Quick start

```ts
import { installHook } from '@walkloom/devtools/hook';

if (import.meta.env.DEV) {
  installHook(); // before any WalkLoomEngine is created, so every tour is found
  const { openInspector } = await import('@walkloom/devtools/inspector');
  openInspector({ position: 'bottom-right' });
}
```

The inspector is the DevTools panel in a floating, draggable window: live tour state, event timeline, target reports, per-step timing, and a button that opens the visual builder. It needs no browser extension. `walkloom devtools [app-url]` (from `@walkloom/cli`) launches Chrome with the extension panel instead.

## Entry points

| Import                              | Purpose                                                                                                                                                                                                                                                                                                                                                    | Where it runs                                             |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| `@walkloom/devtools/hook`           | `installHook()`, `getHook()`, `HOOK_NAME`: the global hook every `WalkLoomEngine` registers with on construction. Tiny.                                                                                                                                                                                                                                    | Dev builds, as early as possible.                         |
| `@walkloom/devtools/inspector`      | `openInspector({ engines?, position?, width?, height? })` returns `{ panel, agent, close() }`.                                                                                                                                                                                                                                                             | Dev / staging.                                            |
| `@walkloom/devtools/builder`        | `openBuilder({ config?, onSave?, storageKey?, onClose?, user?, authorize?, nonce? })`: point-and-click step authoring with undo / redo, autosave, flow layout, and share links (`shareUrl`, `readShareFromHash`). Pure helpers (`createStore`, `docFromConfig`, `configFromDoc`, `insertStep`, `moveStep`, `targetFor`, ...) for building your own editor. | Dev / staging / internal admin.                           |
| `@walkloom/devtools/builder/global` | `dist/builder.global.js`: self-contained IIFE exposing `window.WalkLoomBuilder.openBuilder`. SHA-384 hash in `dist/sri.json`.                                                                                                                                                                                                                              | Script tag or bookmarklet on any environment you control. |
| `@walkloom/devtools/codegen`        | `generateTourCode(config, target, { typescript? })` for `json`, `vanilla`, `react`, `vue`, `svelte`; `lintTourConfig(config)` authoring warnings; `serialize`.                                                                                                                                                                                             | Build scripts, CI, editors.                               |
| `@walkloom/devtools/review`         | Review state machine (`recordVersion`, `submitForReview`, `approve`, `requestChanges`, `publish`, `addComment`, `resolveThread`), role policy (`can`, `hasRole`), release gate (`checkRelease`), audit (`verifyAudit`), storage (`ReviewStore`, `updateReview`, `memoryReviewStore`), `toCodeowners`. Framework- and DOM-free.                             | Node (CI, server) or browser.                             |
| `@walkloom/devtools/panel`          | `mountPanel(container, transport)`: the panel UI on any `Transport`.                                                                                                                                                                                                                                                                                       | Custom hosts (iframe, admin console).                     |
| `@walkloom/devtools`                | `WalkLoomDevTools` (attach engines, event log, snapshots, timeline), `DevToolsAgent`, transports (`createChannel`, `windowTransport`), selector utilities (`uniqueSelector`), plus re-exports of the hook.                                                                                                                                                 | Custom tooling.                                           |

## Production setup

### Keeping it out of production

Every entry point is ESM + CJS with `sideEffects: false`. Gate usage on a build-time constant so the bundler removes the branch and the dynamically imported chunk:

```ts
// Vite: import.meta.env.DEV. webpack / Next.js: process.env.NODE_ENV !== 'production'.
import { installHook } from '@walkloom/devtools/hook';

if (import.meta.env.DEV) {
  installHook();
  void import('@walkloom/devtools/inspector').then(({ openInspector }) => openInspector());
}
```

`installHook` is only referenced inside the dead branch, so it is tree-shaken from production output. For a staging-only build, gate on your own flag (for example `import.meta.env.VITE_WALKLOOM_TOOLS === 'true'`) instead of `DEV`. Engines created before `installHook()` runs are not seen; pass them explicitly with `openInspector({ engines: [engine] })`.

### Visual builder for non-engineers

Product managers and content designers author steps by clicking elements in the running app. Point `onSave` at your own API so tours live in your content store, not in a developer's working copy:

```ts
import type { WalkLoomConfig } from '@walkloom/core';

export async function openTourEditor(tourId: string, current?: WalkLoomConfig) {
  const { openBuilder } = await import('@walkloom/devtools/builder');
  return openBuilder({
    config: current,
    storageKey: `walkloom:builder:${tourId}`, // crash-safe local autosave; false disables
    user: { id: me.id, name: me.name }, // shown in the header, passed to authorize and onSave
    authorize: (action) => action === 'open' || me.roles.includes('tour-editor'), // open | save | share | import
    nonce: cspNonce, // strict style-src CSP (or setGlobalNonce once)
    onSave: async (config, { user }) => {
      const res = await fetch(`/api/tours/${encodeURIComponent(tourId)}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(config),
      });
      if (!res.ok) throw new Error(`Save failed: ${res.status}`);
    },
  });
}
```

The builder uses your app's login: `authorize` runs before each action (a denied `open` rejects before anything mounts), but it is a UX check. Enforce the same rule in the endpoint behind `onSave`. `openInspector({ nonce, builder: { user, authorize, onSave } })` passes these through to the builder it opens. Targets are generated from the most stable signal available (`data-tour` > `data-testid` > hand-written id > `aria-label` / `name` > meaningful classes), skipping hashed and CSS-in-JS class names.

Without code changes, `walkloom build --url <app-url> [tour.json]` opens the builder on a running app and writes the file on Save. For environments where you can only add a script tag:

```html
<script
  src="https://cdn.jsdelivr.net/npm/@walkloom/devtools@<version>/dist/builder.global.js"
  integrity="sha384-<hash from dist/sri.json>"
  crossorigin="anonymous"
></script>
<script>
  WalkLoomBuilder.openBuilder({ onSave: (config) => console.log(JSON.stringify(config)) });
</script>
```

### Team review and approval

Tours are reviewed like code: each change is a hashed version, reviewers approve a specific version, and only the published hash may ship. The CLI keeps the record in `tour.review.json` next to each tour, with roles from the `review` key of `walkloom.config.*`:

```bash
walkloom review record tours/onboarding.json -m "Add invite step" --as alice
walkloom review submit tours/onboarding.json --as alice
walkloom review approve tours/onboarding.json --as bob
walkloom review publish tours/onboarding.json --as carol
walkloom review check tours/*.json                  # CI gate: exits 1 unless published + log verifies
walkloom review codeowners tours/*.json --out .github/CODEOWNERS
walkloom review audit tours/*.json --csv            # export the hash-chained log
```

The same state machine runs in your backend. Implement `ReviewStore` over your database; `updateReview` applies optimistic concurrency through `save(record, baseRevision)`:

```ts
import {
  approve,
  checkRelease,
  recordVersion,
  updateReview,
  ReviewError,
  type ReviewPolicy,
  type ReviewStore,
} from '@walkloom/devtools/review';

const policy: ReviewPolicy = {
  rules: [
    { tours: '*', editors: ['*'], reviewers: ['bob'], publishers: ['carol'] },
    // Later rules win, so the specific rule goes last.
    { tours: 'billing-*', editors: ['alice'], reviewers: ['bob', 'dana'], publishers: ['carol'] },
  ],
  requiredApprovals: 2,
  allowSelfApproval: false,
};

declare const store: ReviewStore; // load(tourId) / save(record, baseRevision), throwing conflict() on mismatch

export async function saveDraft(tour: { id: string; steps: unknown[] }, actor: string) {
  return updateReview(store, tour.id, (r) => recordVersion(r, tour, { actor, policy }));
}

export async function approveTour(tourId: string, actor: string, note?: string) {
  try {
    return await updateReview(store, tourId, (r) => approve(r, { actor, policy, note }));
  } catch (e) {
    // e.code: 'forbidden' | 'invalid-transition' | 'self-approval' | 'conflict' | ...
    if (e instanceof ReviewError && e.code === 'conflict') return null; // reload and let the user retry
    throw e;
  }
}

// Release gate before serving a tour to end users:
export async function canServe(tour: { id: string; steps: unknown[] }) {
  return checkRelease(await store.load(tour.id), tour, { policy }).ok;
}
```

Later rules win when several match a tour id. `verifyAudit(record)` re-checks the hash chain and approval count for compliance exports.

### Code generation and linting in CI

```ts
import { generateTourCode, lintTourConfig } from '@walkloom/devtools/codegen';

const warnings = lintTourConfig(config); // e.g. more than MAX_RECOMMENDED_STEPS steps
const { code, filename } = generateTourCode(config, 'react', { typescript: true });
```

## Documentation

- DevTools: https://walkloom-sdk.vercel.app/docs/devtools
- Team review: https://walkloom-sdk.vercel.app/docs/team-review
- CLI: https://walkloom-sdk.vercel.app/docs/cli
- Content management: https://walkloom-sdk.vercel.app/docs/content-management
- Security (CSP, SRI): https://walkloom-sdk.vercel.app/docs/security

## License and source

MIT. Source: https://github.com/amitkr79/walkloom (`packages/devtools`).
