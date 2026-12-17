<p align="center"><img src="https://raw.githubusercontent.com/amitkr79/walkloom/main/.github/assets/walkloom-wordmark.png" alt="WalkLoom" height="56"></p>

# @walkloom/ui

The default renderer for WalkLoom tours: accessible tooltip, modal, slideout, banner, beacon, hotspot and checklist components; 12 WCAG AA experience packs; spring motion; SVG shapes; ghost-cursor demos; voice narration; a mini-player; and an AI "Ask" launcher. Each optional feature is a separate entry point or a lazily loaded chunk.

Framework bindings (`@walkloom/react`, `@walkloom/vue`, `@walkloom/svelte`, `@walkloom/angular`) create `WalkLoomUI` for you and accept the same `WalkLoomUIConfig` through their `ui` option. Use this package directly for vanilla JS, script-tag installs, or the optional feature entry points.

## Install

```bash
npm install @walkloom/ui @walkloom/core
```

`@walkloom/core` is a dependency of this package; install it explicitly because you import `WalkLoomEngine` from it. No peer dependencies.

## Quick start

```ts
import { WalkLoomEngine } from '@walkloom/core';
import { WalkLoomUI } from '@walkloom/ui';

const tour = new WalkLoomEngine({
  id: 'onboarding',
  steps: [
    { target: 'new-project', title: 'Create a project', content: 'Everything starts here.' },
    { target: 'invite', title: 'Invite your team' },
  ],
});

const ui = new WalkLoomUI(tour, { pack: 'corporate' });
await ui.init(); // injects styles and subscribes to the engine; call before start()
await tour.start();
```

A string `target` matches `[data-tour="..."]`; CSS selectors also work. Call `ui.destroy()` and `tour.destroy()` on teardown.

## Entry points

| Import                    | Purpose                                                                                                                                                                           | When to import                                                                                                               |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `@walkloom/ui`            | `WalkLoomUI`, components (`TooltipRenderer`, `ModalRenderer`, `ChecklistWidget`, `HotspotManager`, ...), themes, `highlight()`, `defineWalkLoomElements()`, class-prefix helpers. | Always.                                                                                                                      |
| `@walkloom/ui/packs`      | Pack objects (`corporatePack`, `cinematicPack`, ...), `packs`, `resolvePack`, `resolvePackAsync`, `loadPack`, `buildPackCss`, `injectPackStyles`.                                 | Building a custom pack from a built-in one, or preloading. Naming a pack (`pack: 'neon'`) already lazy-loads just that pack. |
| `@walkloom/ui/motion`     | `animations` presets (`fade`, `slide`, `scale`, `flip`, `springPop`, `bounce`, `pulse`, `float`), `solveSpring`, `defineAnimation`, `composeAnimations`, `prefersReducedMotion`.  | Custom enter / exit motion via the `motion` option or a step's `data.motion`.                                                |
| `@walkloom/ui/shapes`     | SVG path generators (`blobPath`, `wobblePath`, `handDrawnRectPath`, ...), `ShapeDecoration`, `AnnotationManager`.                                                                 | Drawing shapes yourself. Step-level `data.shape` / `data.highlight` and `spotlight.shape` load this chunk automatically.     |
| `@walkloom/ui/cursor`     | `GhostCursor`, `inferDemoActions`.                                                                                                                                                | Standalone "show me" demos. Inside tours, a step's `data.demo` loads it automatically.                                       |
| `@walkloom/ui/miniplayer` | `attachMiniPlayer` (chapters, scrubber, resume chip), `createTrailer` (auto-playing launch teaser).                                                                               | Long tours or "what's new" teasers.                                                                                          |
| `@walkloom/ui/voice`      | `attachVoice` (narration + synced captions: Web Speech, pre-generated audio manifest, or your TTS endpoint).                                                                      | Narrated tours.                                                                                                              |
| `@walkloom/ui/assistant`  | `attachAssistant` / `AskLauncher`: the floating "Guide me" launcher for `@walkloom/ai/assistant`'s navigator.                                                                     | AI-guided navigation.                                                                                                        |
| `@walkloom/ui/global`     | `dist/walkloom.global.js`: IIFE exposing `window.WalkLoom` (core + UI, every pack bundled).                                                                                       | Script tag without a bundler.                                                                                                |
| `@walkloom/ui/cdn`        | `dist/cdn/index.js`: ES-module build with core included; packs are separate chunks fetched on demand.                                                                             | `<script type="module">` from a CDN.                                                                                         |

The npm entry points are ESM + CJS with `sideEffects: false`.

## Production setup

### Mapping a design system onto WalkLoom

Theme tokens are written verbatim into `--wl-*` custom properties on `:root` (or `:host` inside a shadow root), so design-system variables can be referenced directly and follow your light / dark switching:

```ts
const ui = new WalkLoomUI(tour, {
  theme: {
    colors: {
      primary: 'var(--ds-color-brand)',
      primaryHover: 'var(--ds-color-brand-hover)',
      primaryText: 'var(--ds-color-on-brand)',
      bg: 'var(--ds-surface)',
      text: 'var(--ds-text)',
      textSecondary: 'var(--ds-text-muted)',
      border: 'var(--ds-border)',
      overlayBg: 'rgba(15, 23, 42, 0.5)',
    },
    typography: { fontFamily: 'var(--ds-font-sans)', fontSizeBase: 'var(--ds-text-sm)' },
    spacing: { borderRadius: 'var(--ds-radius-md)', padding: 'var(--ds-space-4)' },
    zIndex: { overlay: 9000, tooltip: 9001 }, // fit your app's stacking scale
  },
  classPrefix: 'acme', // also emit acme-tooltip, acme-tooltip__title, ... for your own CSS
});
```

Token groups are shallow-merged onto the base theme, so only the values you change are needed. `theme` also accepts a built-in name (`'default'`, `'dark'`, `'glass'`, `'minimal'`, `'playful'`, `'corporate'`, `'neon'`) or `'auto'` to follow the OS color scheme; `ui.setTheme(...)` switches at runtime with one style write.

Variables: `--wl-color-primary`, `--wl-color-primary-hover`, `--wl-color-primary-text`, `--wl-color-bg`, `--wl-color-bg-hover`, `--wl-color-text`, `--wl-color-text-secondary`, `--wl-color-border`, `--wl-color-shadow`, `--wl-color-overlay-bg`, `--wl-backdrop-filter`, `--wl-spacing-padding`, `--wl-spacing-gap`, `--wl-spacing-radius`, `--wl-font-family`, `--wl-font-size-sm`, `--wl-font-size-base`, `--wl-font-size-lg`, `--wl-transition-duration`, `--wl-transition-easing`, `--wl-z-overlay`, `--wl-z-tooltip`. Prefer setting them through `theme`; a stylesheet override needs higher specificity than `:root` (e.g. `html:root { ... }`) because WalkLoom's style element is appended last.

### Experience packs

A pack bundles tokens, motion, spotlight camera, frame, sound and shapes. Built-ins: `default`, `dark`, `glass`, `minimal`, `playful`, `corporate`, `neon`, `cinematic`, `sketch`, `commerce`, `trailer`, `gaming`. Naming one loads only its chunk; steps wait for it.

```ts
import { WalkLoomUI, type WalkLoomPack } from '@walkloom/ui';
import { corporatePack } from '@walkloom/ui/packs';

// A brand pack: corporate motion and frame, your colors.
const acmePack: WalkLoomPack = {
  ...corporatePack,
  name: 'acme',
  tokens: {
    ...corporatePack.tokens,
    colors: { ...corporatePack.tokens.colors, primary: 'var(--ds-color-brand)' },
  },
};

const ui = new WalkLoomUI(tour, { pack: acmePack, mobileSheet: true });
await ui.init();
await ui.setPack('cinematic'); // runtime switch; the latest call wins
```

`pack` overrides `theme` and `darkMode`. Pack motion is replaced by a reduced-motion variant under `prefers-reduced-motion`.

### Motion

```ts
import { animations } from '@walkloom/ui/motion';

const ui = new WalkLoomUI(tour, {
  motion: animations.slide('up', { spring: { stiffness: 260, damping: 22 } }),
});
```

Animations are validated to compositor-only properties (`transform`, `opacity`) and are skipped under reduced motion. A single step can override with `data: { motion: animations.fade() }`.

### Shapes, annotations and demos (per step, lazy-loaded)

```ts
const steps = [
  {
    target: 'pricing-card',
    title: 'Plans',
    spotlight: { shape: 'handDrawnRect', wobble: { intensity: 0.4, seed: 7 } },
    data: { highlight: { text: 'Annual', style: 'circle' } },
  },
  {
    target: 'export',
    title: 'Export a report',
    data: { demo: true }, // adds a "Show me" ghost-cursor demo; no side effects by default
  },
];
```

### Voice, mini-player, assistant

```ts
import { attachVoice } from '@walkloom/ui/voice';
import { attachMiniPlayer } from '@walkloom/ui/miniplayer';
import { attachAssistant } from '@walkloom/ui/assistant';
import { createNavigator } from '@walkloom/ai/assistant';

// `nonce`: your per-request CSP nonce. `siteIndex`: the JSON produced by `walkloom index`.
const voice = attachVoice(tour, {
  provider: 'auto', // audio manifest -> live endpoint -> Web Speech
  manifest: '/voice/voice.manifest.json', // built with `walkloom voice`
  captions: true,
  nonce,
});

const player = attachMiniPlayer(tour, { position: 'bottom-left', showExpectedTime: true, nonce });

const navigator = createNavigator({ siteIndex, proxyBaseUrl: '/api/walkloom-ai' });
const launcher = attachAssistant(navigator, { position: 'bottom-right', nonce });

// Teardown
voice.destroy();
player.destroy();
launcher.destroy();
```

`attachAssistant` takes any object matching `NavigatorLike`; `@walkloom/ai` is only needed for the real navigator.

### Content Security Policy

The builds need neither `unsafe-eval` nor inline scripts, and inline styling goes through the CSSOM (allowed by CSP). WalkLoom does inject `<style>` elements, so under a strict `style-src` pass your per-request nonce to every feature that injects styles:

```ts
const ui = new WalkLoomUI(tour, { nonce });
// also: attachVoice(..., { nonce }), attachMiniPlayer(..., { nonce }),
// new GhostCursor({ nonce }), attachAssistant(..., { nonce }), createTrailer(..., { nonce })
```

Content is rendered as text. To render step `content` as HTML, set `allowHTML: true` together with a `sanitize` function (for example DOMPurify's `sanitize`); raw HTML is never trusted without one.

### Script tag with Subresource Integrity

Every release writes SHA-384 hashes for the browser builds to `dist/sri.json` (`walkloom.global.js` and every file under `cdn/`). Read the hash for your exact version from `https://cdn.jsdelivr.net/npm/@walkloom/ui@<version>/dist/sri.json` and pin both:

```html
<script
  src="https://cdn.jsdelivr.net/npm/@walkloom/ui@<version>/dist/walkloom.global.js"
  integrity="sha384-<hash from dist/sri.json>"
  crossorigin="anonymous"
  nonce="<request nonce>"
></script>
<script nonce="<request nonce>">
  const { WalkLoomEngine, WalkLoomUI } = window.WalkLoom;
  const tour = new WalkLoomEngine({
    id: 'onboarding',
    steps: [{ target: 'new-project', title: 'Create a project' }],
  });
  const ui = new WalkLoomUI(tour, { nonce: '<request nonce>' });
  ui.init().then(() => tour.start());
</script>
```

The ES-module CDN build (`dist/cdn/index.js`) is smaller because packs load on demand; pin its chunks with an import map `integrity` field using the `cdn/...` entries in the same `sri.json`.

For HTML-first pages, `defineWalkLoomElements()` registers `<walk-loom tour-id auto-start>` and `<tour-step target title placement>` custom elements.

### Mobile and accessibility

- `mobileSheet: true` (or `{ breakpoint: 768 }`) docks tooltips as a bottom sheet on narrow viewports.
- Step changes are announced to screen readers (`announce`, default `true`); `trapFocus: true` keeps focus inside the step.
- `labels` and `isRtl` localize built-in strings and layout.

## Documentation

- Theming, packs and shapes: https://walkloom-sdk.vercel.app/docs/theming
- Voice: https://walkloom-sdk.vercel.app/docs/voice
- AI navigator: https://walkloom-sdk.vercel.app/docs/ai-navigator
- Accessibility: https://walkloom-sdk.vercel.app/docs/accessibility
- Security (CSP, SRI, GDPR): https://walkloom-sdk.vercel.app/docs/security
- Configuration: https://walkloom-sdk.vercel.app/docs/configuration
- API reference: https://walkloom-sdk.vercel.app/docs/api-reference

## License and source

MIT. Source: https://github.com/amitkr79/walkloom (`packages/ui`).
