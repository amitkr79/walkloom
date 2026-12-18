import {
  announceStepChange,
  announceTourComplete,
  announceTourSkipped,
  getTopLayerAncestor,
  acquireTopLayerContainer,
  releaseTopLayerContainer,
  normalizeAction,
  type WalkLoomEngine,
  type ResolvedStep,
  type StepRenderContext,
  type StepRenderer,
  type VirtualElement,
} from '@walkloom/core';
import { addClass, guardFocus, setClassPrefix, type ContentOptions } from './dom';
import { TooltipRenderer } from './components/tooltip';
import {
  ModalRenderer,
  resolveModalAnchor,
  type ModalField,
  type ModalFormValues,
  type ModalSubStep,
} from './components/modal';
import { LetterboxChrome } from './components/chrome';
import { CustomRenderer } from './components/custom';
import { BeaconRenderer } from './components/beacon';
import { HotspotManager } from './components/hotspot';
import { SlideoutRenderer, type SlideoutSide } from './components/slideout';
import { BannerManager } from './components/banner';
import { formatStepLabel, type ProgressStyle, type StepOfFormatter } from './components/progress';
import {
  darkTheme,
  defaultTheme,
  injectThemeStyles,
  mergeTheme,
  type ThemeInput,
  type WalkLoomTheme,
} from './styles/variables';
import { injectBaseStyles } from './styles/base';
import type { PackInput } from './packs/resolve';
import { resolveMotionLayers, REDUCED_MOTION_FALLBACK } from './packs/layers';
import { loadPack, loadedPack } from './packs/load';
import { injectPackStyles, removePackStyles } from './packs/inject';
import type { PackCamera, PackMotion, WalkLoomPack } from './packs/types';
import {
  prefersReducedMotion,
  removeMotionStyles,
  solveSpring,
  type ResolvedMotion,
} from './motion';
import type { AnnotationConfig, StepHighlight, TooltipShapeConfig } from './shapes/types';
import type { AnnotationManager } from './shapes/annotations';
import type * as ShapeDecoMod from './shapes/decoration';
import type * as ShapeAnnoMod from './shapes/annotations';
import type * as CursorMod from './cursor';
import type { DemoStepConfig } from './cursor/types';
import type { GhostCursor } from './cursor/cursor';

export interface WalkLoomUILabels {
  next: string;
  prev: string;
  skip: string;
  finish: string;
  close: string;
  stepOf: (current: number, total: number) => string;
}

export interface WalkLoomUIConfig extends ContentOptions {
  /** Theme name, partial override, or `'auto'` to follow the OS color scheme. */
  theme?: ThemeInput | 'auto';
  /** Use the dark theme as the base for overrides. Ignored when `theme` is a name. */
  darkMode?: boolean;
  /**
   * Experience pack: controls tokens, motion, camera, frame, and sound.
   * When set, overrides `theme` and `darkMode`. A built-in pack named here is
   * loaded on demand (its own chunk); steps wait for it.
   */
  pack?: PackInput;
  /** Custom motion overrides (used directly or layered over `pack.motion`). */
  motion?: PackMotion;
  /** Custom spotlight camera transition (used directly or layered over `pack.camera`). */
  camera?: PackCamera;
  container?: HTMLElement;
  labels?: Partial<Omit<WalkLoomUILabels, 'stepOf'>> & { stepOf?: StepOfFormatter };
  progressStyle?: ProgressStyle;
  /** Announce step changes to screen readers (default true). */
  announce?: boolean;
  isRtl?: boolean;
  /** CSP nonce applied to injected style elements. */
  nonce?: string;
  /**
   * Bottom-sheet layout for tooltip steps on narrow viewports. A floating
   * tooltip on a phone is the single most common mobile complaint — wider
   * than the screen, or pointing off it — and a docked sheet avoids both
   * while the spotlight keeps marking the target.
   *
   * Opt-in for now so existing layouts do not change under you; it is
   * intended to become the default in 1.0.
   */
  mobileSheet?: boolean | { breakpoint?: number };
  /**
   * Adds a second, custom-prefixed class beside every built-in one
   * (`'acme'` → `class="walkloom-tooltip acme-tooltip"`), so the UI can be
   * styled under your own BEM namespace. The `walkloom-*` classes stay as
   * the hooks our stylesheet and pack CSS bind to.
   */
  classPrefix?: string;
  /** Called with a modal step's collected field values when the step advances. */
  onFormSubmit?: (values: ModalFormValues, step: ResolvedStep) => boolean | void;
  /**
   * Draw every step yourself. WalkLoom still resolves the target, spotlights
   * it and keeps a container glued to it through scroll/flip/shift; the
   * container's contents are entirely yours. A step's own `render` wins over
   * this. Set `components: false` as well for a fully headless UI.
   */
  render?: StepRenderer;
  /**
   * `false` disables the built-in tooltip/modal/slideout/banner/beacon
   * entirely: steps without a renderer draw nothing. Useful when the host app
   * owns all presentation and only wants the engine, overlay and positioning.
   */
  components?: boolean;
  /**
   * Keep keyboard focus inside the tooltip/slideout (and the highlighted
   * target) while a step is showing. Default false: the page stays reachable.
   */
  trapFocus?: boolean;
  /**
   * Hook invoked after any built-in tooltip/modal renders, letting you augment
   * the DOM without replacing the component. A step's own `onPopoverRender` wins.
   */
  onPopoverRender?: (popover: HTMLElement, ctx: StepRenderContext) => void | (() => void);
}

const DEFAULT_LABELS: WalkLoomUILabels = {
  next: 'Next',
  prev: 'Back',
  skip: 'Skip',
  finish: 'Done',
  close: 'Close',
  stepOf: (current, total) => `${current} of ${total}`,
};

/**
 * Default UI for a tour: subscribes to engine events and renders each step
 * with the component that matches its `type`.
 */
export class WalkLoomUI {
  private readonly engine: WalkLoomEngine;
  private readonly config: WalkLoomUIConfig;
  private readonly container: HTMLElement;
  private readonly labels: WalkLoomUILabels;
  /** `config.isRtl`, falling back to the engine's `locale.rtl`. */
  private readonly isRtl: boolean | undefined;

  private tooltip: TooltipRenderer | null = null;
  private modal: ModalRenderer | null = null;
  private beacon: BeaconRenderer | null = null;
  private hotspots: HotspotManager | null = null;
  private slideout: SlideoutRenderer | null = null;
  private banners: BannerManager | null = null;
  private letterbox: LetterboxChrome | null = null;
  private custom: CustomRenderer | null = null;
  private activeBannerId: string | null = null;
  /** What focus is kept inside while `trapFocus` is on. */
  private focusRoots: HTMLElement[] = [];
  private popoverCleanup: (() => void) | null = null;
  private transitionLoading = false;

  private readonly disposers: Array<() => void> = [];
  private disposeColorSchemeListener: (() => void) | null = null;
  private initialized = false;
  /** True while tour UI renders inside a popover-promoted top-layer container. */
  private inTopLayer = false;
  /** Resolved experience pack (null when using legacy theme-only mode). */
  private resolvedPack: WalkLoomPack | null = null;
  /** Bumped by every pack or theme change, so only the latest one applies. */
  private lookRequest = 0;
  /** Pending while a requested pack or theme loads; steps render once it settles. */
  private lookReady: Promise<void> | null = null;
  /** The tokens last written, re-applied when the UI moves to the top layer. */
  private tokens: WalkLoomTheme = defaultTheme;
  /** Lazily loaded shape, annotation, and cursor modules (zero bytes unless used). */
  private shapeMod: typeof ShapeDecoMod | null = null;
  private annoMod: typeof ShapeAnnoMod | null = null;
  private annoMgr: AnnotationManager | null = null;
  private cursorMod: typeof CursorMod | null = null;
  private cursor: GhostCursor | null = null;
  private demoPlaying = false;
  private demoStatus: string | undefined = undefined;
  private demoStep: ResolvedStep | null = null;
  private activeTooltipStep: { step: ResolvedStep; anchor: HTMLElement | VirtualElement } | null =
    null;
  private lastSheetMode: boolean | null = null;
  private sheetOverlayCleanup: (() => void) | null = null;
  private resizeRaf: number | null = null;

  constructor(engine: WalkLoomEngine, config: WalkLoomUIConfig = {}) {
    this.engine = engine;
    this.config = config;
    this.container = config.container ?? document.body;
    const rawStepOf = config.labels?.stepOf;
    // Precedence: explicit UI labels > engine `locale.strings` > defaults.
    const locale = engine.getConfig().locale;
    const localeLabels = Object.fromEntries(
      (['next', 'prev', 'skip', 'finish', 'close'] as const)
        .map((k) => [k, locale?.strings?.[k]] as const)
        .filter(([, v]) => v !== undefined),
    );
    this.isRtl = config.isRtl ?? locale?.rtl;
    this.labels = {
      ...DEFAULT_LABELS,
      ...localeLabels,
      ...config.labels,
      stepOf:
        rawStepOf !== undefined
          ? (c: number, t: number) => formatStepLabel(rawStepOf, c, t)
          : DEFAULT_LABELS.stepOf,
    };
  }

  /** Injects styles and starts listening to the engine. Idempotent. */
  async init(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;

    if (this.config.classPrefix) setClassPrefix(this.config.classPrefix);

    injectBaseStyles(document.head, this.config.nonce);
    // A pack or theme that fails to load (unknown name, dropped connection)
    // falls back to the theme, then the default look, instead of stopping the tour.
    const fallback = (next: () => Promise<void>) => (error: unknown) => {
      console.error(error);
      return next();
    };
    const themed = () =>
      this.applyTheme(this.config.theme).catch(fallback(() => this.applyTheme(undefined)));
    const lookApplied = this.config.pack
      ? this.setPack(this.config.pack).catch(fallback(themed))
      : themed();
    this.syncCamera();
    this.syncSpotlightShape();
    // Preload shape/annotation chunks in background if any step configures them.
    const steps = this.engine.getState().steps;
    const needsShapes = steps.some((s) => s.config.data?.shape !== undefined);
    const needsAnnos = steps.some((s) => s.config.data?.highlight !== undefined);
    const needsDemo = steps.some((s) => s.config.data?.demo !== undefined);
    const preload: Array<Promise<unknown>> = [lookApplied];
    if (needsShapes) preload.push(this.loadShapeMod());
    if (needsAnnos) preload.push(this.loadAnnoMod());
    if (needsDemo) preload.push(this.loadCursorMod());

    this.tooltip = new TooltipRenderer(this.container);
    this.modal = new ModalRenderer(this.container);
    this.beacon = new BeaconRenderer(this.container);
    this.hotspots = new HotspotManager({ container: this.container });
    this.slideout = new SlideoutRenderer(this.container);
    this.banners = new BannerManager(this.container);
    this.letterbox = new LetterboxChrome(this.container);
    this.custom = new CustomRenderer(this.container);

    if (this.config.trapFocus) this.disposers.push(guardFocus(() => this.focusRoots));

    if (typeof window !== 'undefined') {
      const onResize = () => {
        if (this.resizeRaf !== null) cancelAnimationFrame(this.resizeRaf);
        this.resizeRaf = requestAnimationFrame(() => {
          this.resizeRaf = null;
          if (!this.activeTooltipStep || this.lastSheetMode === null) return;
          const nextMode = this.useSheet();
          if (nextMode !== this.lastSheetMode) {
            const { step, anchor } = this.activeTooltipStep;
            this.renderTooltip(step, anchor);
          }
        });
      };
      window.addEventListener('resize', onResize, { passive: true });
      window.addEventListener('orientationchange', onResize, { passive: true });
      this.disposers.push(() => {
        window.removeEventListener('resize', onResize);
        window.removeEventListener('orientationchange', onResize);
        if (this.resizeRaf !== null) {
          cancelAnimationFrame(this.resizeRaf);
          this.resizeRaf = null;
        }
      });
    }

    const announce = this.config.announce !== false;
    this.disposers.push(
      this.engine.on('step:show', ({ step, element }) => {
        const show = () => {
          this.renderStep(step, element);
          if (announce)
            announceStepChange(step.config.title, step.index, this.engine.getState().steps.length);
        };
        // Never draw a step in the wrong look: wait for a loading pack, then
        // draw it only if the tour is still on that step.
        if (!this.lookReady) show();
        else void this.lookReady.then(() => this.engine.currentStep === step && show());
      }),
      this.engine.on('step:hide', () => this.hideAll()),
      this.engine.on('step:update', ({ step }) => this.refreshStepUI(step)),
      // The action was performed: re-enable Next and drop the instruction.
      this.engine.on('step:action', () => {
        this.tooltip?.update({ actionPending: false, instruction: undefined });
      }),
      this.engine.on('step:transition-pending', () => this.setTransitionLoading(true)),
      this.engine.on('step:transition-settled', () => this.setTransitionLoading(false)),
      this.engine.on('step:nudge', () => this.tooltip?.nudge()),
      // The framework re-rendered the target: follow the new node in place.
      this.engine.on('target:changed', ({ oldElement, newElement }) => {
        const anchor = this.engine.currentStep?.anchor ?? newElement;
        this.tooltip?.retarget(anchor);
        this.custom?.retarget(anchor);
        if (this.engine.currentStep) this.syncAnnotations(this.engine.currentStep, newElement);
        this.focusRoots = this.focusRoots.map((n) => (n === oldElement ? newElement : n));
      }),
      this.engine.on('tour:complete', () => {
        this.playPackSound('complete');
        this.hideAll();
        if (announce) announceTourComplete();
      }),
      this.engine.on('tour:skip', () => {
        this.hideAll();
        if (announce) announceTourSkipped();
      }),
      this.engine.on('tour:stop', () => {
        this.hideAll();
      }),
    );
    await Promise.all(preload);
  }

  /**
   * Switches theme at runtime (single style-element write). `default`,
   * `dark`, `auto` and token objects apply at once; other named themes load
   * on demand, like packs. When calls overlap, the latest wins.
   */
  setTheme(theme: ThemeInput | 'auto'): Promise<void> {
    this.resolvedPack = null;
    removePackStyles();
    removeMotionStyles();
    const applied = this.applyTheme(theme);
    this.syncCamera();
    this.syncSpotlightShape();
    return applied;
  }

  /**
   * Switches experience pack at runtime. A pack object, or a built-in one that
   * has loaded before, applies at once; a built-in name loads first, and steps
   * wait for it. When calls overlap, the latest wins.
   */
  setPack(pack: PackInput): Promise<void> {
    const loadInput = typeof pack === 'string' ? (loadedPack(pack) ?? loadPack(pack)) : pack;
    const needsShapeModule = (p: WalkLoomPack) => !!(p.shape?.tooltip || p.shape?.wobble);
    const ready: WalkLoomPack | Promise<WalkLoomPack> =
      loadInput instanceof Promise
        ? loadInput.then(async (p) => {
            if (needsShapeModule(p)) await this.loadShapeMod();
            return p;
          })
        : needsShapeModule(loadInput) && !this.shapeMod
          ? this.loadShapeMod().then(() => loadInput)
          : loadInput;

    return this.changeLook(ready, (p) => {
      this.resolvedPack = p;
      this.writeTokens(p.tokens);
      this.syncCamera();
      this.syncSpotlightShape();
      injectPackStyles(p, document.head, this.config.nonce);
    });
  }

  /**
   * Applies a look change: at once when `ready` is a value; otherwise steps
   * wait until it settles. Each call supersedes the ones before it, so a slow
   * load can never overwrite a newer choice.
   */
  private changeLook<T>(ready: T | Promise<T>, apply: (value: T) => void): Promise<void> {
    const request = ++this.lookRequest;
    this.disposeColorSchemeListener?.();
    this.disposeColorSchemeListener = null;
    if (!(ready instanceof Promise)) {
      this.lookReady = null;
      apply(ready);
      return Promise.resolve();
    }
    const applied = ready.then((value) => {
      if (request === this.lookRequest) apply(value);
    });
    const gate: Promise<void> = applied
      .catch(() => {})
      .then(() => {
        if (this.lookReady === gate) this.lookReady = null;
      });
    this.lookReady = gate;
    return applied;
  }

  private writeTokens(tokens: WalkLoomTheme): void {
    this.tokens = tokens;
    injectThemeStyles(tokens, document.head, this.config.nonce);
  }

  /** Returns the active pack, or null when in legacy theme-only mode. */
  getPack(): WalkLoomPack | null {
    return this.resolvedPack;
  }

  destroy(): void {
    this.clearPopoverCleanup();
    this.sheetOverlayCleanup?.();
    this.sheetOverlayCleanup = null;
    this.activeTooltipStep = null;
    this.lastSheetMode = null;
    this.lookRequest++;
    this.lookReady = null;
    for (const dispose of this.disposers.splice(0)) dispose();
    this.tooltip?.destroy();
    this.modal?.destroy();
    this.beacon?.destroy();
    this.hotspots?.destroy();
    this.slideout?.destroy();
    this.banners?.destroy();
    this.letterbox?.destroy();
    this.custom?.destroy();
    this.annoMgr?.destroy();
    this.annoMgr = null;
    this.cursor?.destroy();
    this.cursor = null;
    this.demoStep = null;
    this.demoPlaying = false;
    this.engine.getOverlay().setDefaultSpotlight({});
    this.disposeColorSchemeListener?.();
    this.disposeColorSchemeListener = null;
    removeMotionStyles();
    if (this.resolvedPack) {
      removePackStyles();
      this.resolvedPack = null;
    }
    if (this.inTopLayer) {
      this.inTopLayer = false;
      releaseTopLayerContainer();
    }
    this.initialized = false;
  }

  // ─── Theme ─────────────────────────────────────────────

  private applyTheme(theme: ThemeInput | 'auto' | undefined): Promise<void> {
    const write = (t: WalkLoomTheme) => this.writeTokens(t);
    if (theme === 'auto' && typeof matchMedia === 'function') {
      return this.changeLook(matchMedia('(prefers-color-scheme: dark)'), (query) => {
        const sync = () => write(query.matches ? darkTheme : defaultTheme);
        sync();
        query.addEventListener('change', sync);
        this.disposeColorSchemeListener = () => query.removeEventListener('change', sync);
      });
    }
    const base: WalkLoomTheme = this.config.darkMode ? darkTheme : defaultTheme;
    if (typeof theme !== 'string' || theme === 'auto') {
      return this.changeLook(mergeTheme(theme === 'auto' ? undefined : theme, base), write);
    }
    if (theme === 'default' || theme === 'dark') {
      return this.changeLook(theme === 'dark' ? darkTheme : defaultTheme, write);
    }
    // The other named themes are their packs' tokens, loaded on demand.
    return this.changeLook(loadedPack(theme) ?? loadPack(theme, 'theme'), (p) => write(p.tokens));
  }

  // ─── Top-layer handling ────────────────────────────────

  /**
   * Checks whether `element` lives inside a browser top-layer surface (a modal
   * dialog or a popover). When it does, promotes the overlay and all UI
   * component containers into the top layer via the Popover API so they render
   * above the dialog. When the target is back in normal flow, demotes
   * everything to the original container.
   */
  private syncTopLayer(element: HTMLElement | null): void {
    const needsTopLayer = element ? !!getTopLayerAncestor(element) : false;

    if (needsTopLayer === this.inTopLayer) return;

    if (needsTopLayer) {
      const topContainer = acquireTopLayerContainer();
      if (!topContainer) return; // popover API unavailable; overlay stays at z-index
      this.inTopLayer = true;
      this.engine.getOverlay().setContainer(topContainer);
      this.tooltip!.setContainer(topContainer);
      this.modal!.setContainer(topContainer);
      this.slideout!.setContainer(topContainer);
      this.beacon!.setContainer(topContainer);
      this.hotspots!.setContainer(topContainer);
      this.banners!.setContainer(topContainer);
      this.letterbox!.setContainer(topContainer);
      this.custom!.setContainer(topContainer);
      injectBaseStyles(topContainer, this.config.nonce);
      this.writeTokens(this.tokens);
      if (this.resolvedPack) {
        injectPackStyles(this.resolvedPack, topContainer, this.config.nonce);
      }
    } else {
      this.inTopLayer = false;
      this.engine.getOverlay().setContainer(this.container);
      this.tooltip!.setContainer(this.container);
      this.modal!.setContainer(this.container);
      this.slideout!.setContainer(this.container);
      this.beacon!.setContainer(this.container);
      this.hotspots!.setContainer(this.container);
      this.banners!.setContainer(this.container);
      this.letterbox!.setContainer(this.container);
      this.custom!.setContainer(this.container);
      releaseTopLayerContainer();
    }
  }

  // ─── Rendering ─────────────────────────────────────────

  private renderStep(step: ResolvedStep, element: HTMLElement | null): void {
    const type = step.config.type ?? 'tooltip';
    // Virtual (coordinate) anchors position a tooltip but have no element.
    const anchor = element ?? step.anchor;

    this.syncTopLayer(element);
    this.syncLetterbox();
    this.syncCamera(step);
    this.syncAnnotations(step, element);
    // Reset per-step overlay behaviour; renderModal re-enables it when needed.
    this.engine.getOverlay().setPassThrough(false);

    const renderer = step.config.render ?? this.config.render;
    if (renderer) {
      this.renderCustom(step, renderer, anchor);
      return;
    }
    // Headless: the host owns every pixel, so no built-in component renders.
    if (this.config.components === false) {
      this.focusRoots = step.element ? [step.element] : [];
      return;
    }

    if (type === 'modal' || (!anchor && type !== 'banner' && type !== 'slideout')) {
      this.renderModal(step);
      return;
    }
    switch (type) {
      case 'banner':
        this.renderBanner(step);
        break;
      case 'slideout':
        this.renderSlideout(step);
        break;
      case 'hotspot': {
        if (!element) {
          this.renderTooltip(step, anchor!);
          break;
        }
        const hData = step.config.data ?? {};
        this.hotspots!.add({
          id: `${this.engine.getState().id}:${step.id}`,
          target: { element },
          title: step.config.title,
          content: step.config.content,
          placement: step.config.placement ?? step.config.position?.placement ?? 'top',
          allowHTML: this.config.allowHTML,
          sanitize: this.config.sanitize,
          beacon: {
            ...(hData.color ? { color: hData.color as string } : {}),
            ...(hData.size ? { size: hData.size as number } : {}),
            ...(hData.pulseScale ? { pulseScale: hData.pulseScale as number } : {}),
            ...(hData.speed ? { speed: hData.speed as number } : {}),
            ...(hData.variant ? { variant: hData.variant as 'pulse' | 'badge' } : {}),
            ...(hData.corner
              ? {
                  corner: hData.corner as
                    'top-right' | 'top-left' | 'bottom-right' | 'bottom-left' | 'center',
                }
              : {}),
          },
          onClick: () => {
            if (hData.tooltipOnClick) {
              this.renderTooltip(step, element);
            } else {
              void this.engine.next();
            }
          },
        });
        break;
      }
      case 'beacon': {
        if (!element) {
          this.renderTooltip(step, anchor!);
          break;
        }
        const bData = step.config.data ?? {};
        // Beacon steps wait for the user: activating the beacon reveals the tooltip.
        this.beacon!.show(element, {
          label: step.config.title,
          ...(bData.color ? { color: bData.color as string } : {}),
          ...(bData.size ? { size: bData.size as number } : {}),
          ...(bData.pulseScale ? { pulseScale: bData.pulseScale as number } : {}),
          ...(bData.speed ? { speed: bData.speed as number } : {}),
          ...(bData.variant ? { variant: bData.variant as 'pulse' | 'badge' } : {}),
          ...(bData.corner
            ? {
                corner: bData.corner as
                  'top-right' | 'top-left' | 'bottom-right' | 'bottom-left' | 'center',
              }
            : {}),
          onClick: () => {
            this.beacon!.hide();
            this.renderTooltip(step, element);
          },
        });
        break;
      }
      default:
        this.renderTooltip(step, anchor!);
    }
  }

  /** Shows or hides the pack's letterbox bars for the step being rendered. */
  private syncLetterbox(): void {
    const size = this.resolvedPack?.frame?.letterbox;
    if (size) this.letterbox!.show(size);
    else this.letterbox!.hide();
  }

  /**
   * Builds the contract handed to a custom renderer. Nothing here is
   * DOM-specific beyond the resolved element, so the same shape is what a
   * React Native renderer receives.
   */
  private renderContext(
    step: ResolvedStep,
    anchor: HTMLElement | VirtualElement | null,
  ): StepRenderContext {
    const { total, isFirst, isLast } = this.navState(step);
    const c = step.config;
    return {
      step,
      element: step.element,
      anchor,
      index: step.index,
      total,
      isFirst,
      isLast,
      placement: c.placement ?? c.position?.placement ?? 'bottom',
      next: () => void this.engine.next(),
      prev: () => void this.engine.prev(),
      skip: () => void this.engine.skip('close'),
      close: () => void this.engine.skip('close'),
      goTo: (index: number) => void this.engine.goTo(index),
    };
  }

  private renderCustom(
    step: ResolvedStep,
    render: StepRenderer,
    anchor: HTMLElement | VirtualElement | null,
  ): void {
    const ctx = this.renderContext(step, anchor);
    const root = this.custom!.show({
      render,
      ctx,
      position: step.config.position,
      motion: this.resolveStepMotion(step),
      nonce: this.config.nonce,
    });
    this.focusRoots = step.element ? [root, step.element] : [root];
  }

  private navState(step: ResolvedStep) {
    const total = this.engine.getState().steps.length;
    return {
      total,
      isFirst: step.index === 0,
      isLast: step.index === total - 1,
    };
  }

  private frameProgress(): ProgressStyle | undefined {
    // An explicit config wins; otherwise the pack's frame decides.
    return this.config.progressStyle ?? this.resolvedPack?.frame?.progress;
  }

  /** Step/progress label: explicit labels win over pack frame and engine locale. */
  private stepOfLabel(): StepOfFormatter {
    return (
      this.config.labels?.stepOf ??
      this.resolvedPack?.frame?.progressLabel ??
      this.engine.getConfig().locale?.strings?.stepOf ??
      this.labels.stepOf
    );
  }

  private async loadShapeMod(): Promise<typeof ShapeDecoMod> {
    return (this.shapeMod ??= await import('./shapes/decoration'));
  }

  private async loadAnnoMod(): Promise<typeof ShapeAnnoMod> {
    return (this.annoMod ??= await import('./shapes/annotations'));
  }

  private async loadCursorMod(): Promise<typeof CursorMod> {
    return (this.cursorMod ??= await import('./cursor'));
  }

  private demoConfigFor(step: ResolvedStep): DemoStepConfig | null {
    const raw = step.config.data?.demo;
    if (!raw) return null;
    return raw === true ? {} : (raw as DemoStepConfig);
  }

  private toggleDemo(step: ResolvedStep): void {
    const cfg = this.demoConfigFor(step);
    if (!cfg) return;
    if (this.demoPlaying) {
      this.cursor?.stop();
      return;
    }
    this.demoStep = step;
    this.demoPlaying = true;
    this.demoStatus = undefined;
    this.tooltip?.update({
      demoLabel: 'Stop demo',
      demoStatus: undefined,
    });

    const run = async () => {
      const mod = await this.loadCursorMod();
      if (this.engine.currentStep !== step || !this.demoPlaying) return;
      const host = this.inTopLayer ? this.tooltipContainer() : document.body;
      if (!this.cursor) {
        this.cursor = new mod.GhostCursor({ container: host, nonce: this.config.nonce });
      } else {
        this.cursor.setContainer(host);
      }
      const actions =
        cfg.actions ??
        mod.inferDemoActions(step.element, normalizeAction(step.config.action)?.type);
      const status = await this.cursor.play(actions, step.element, cfg);
      if (this.demoStep !== step) return;
      this.demoPlaying = false;
      this.demoStatus = status === 'stopped' ? undefined : (cfg.handoffLabel ?? 'Your turn');
      this.tooltip?.update({
        demoLabel: cfg.label ?? 'Show me',
        demoStatus: this.demoStatus,
      });
    };
    void run();
  }

  private refreshStepUI(step: ResolvedStep): void {
    if (this.engine.currentStep !== step) return;
    const anchor = step.element ?? step.anchor;
    this.syncAnnotations(step, step.element);
    if (this.tooltip?.getElement()) {
      this.tooltip.update(this.buildTooltipOptions(step));
      if (anchor) this.tooltip.retarget(anchor);
      return;
    }
    if (this.modal?.getElement()) {
      this.modal.update(this.buildModalOptions(step).options);
      return;
    }
    this.renderStep(step, step.element);
  }

  private syncSpotlightShape(): void {
    const shape = this.resolvedPack?.shape;
    if (!shape?.spotlight) {
      this.engine.getOverlay().setDefaultSpotlight({});
      return;
    }
    const wobble =
      shape.spotlight.wobble === false
        ? false
        : shape.wobble || shape.spotlight.wobble
          ? { ...shape.wobble, ...shape.spotlight.wobble }
          : undefined;
    this.engine.getOverlay().setDefaultSpotlight({
      ...shape.spotlight,
      ...(wobble !== undefined ? { wobble } : {}),
    });
  }

  private syncAnnotations(step: ResolvedStep, element: HTMLElement | null): void {
    this.annoMgr?.hide();
    const raw = step.config.data?.highlight as StepHighlight | StepHighlight[] | undefined;
    if (!raw) return;
    const items = Array.isArray(raw) ? raw : [raw];
    if (items.length === 0) return;

    const packWobble = this.resolvedPack?.shape?.wobble;
    const configs: AnnotationConfig[] = items.map((h) => ({
      text: h.text,
      style: h.style,
      ...(h.color ? { color: h.color } : {}),
      ...(packWobble ? { wobble: packWobble } : {}),
    }));
    const targetContainer = element ?? document.body;
    const host = this.inTopLayer ? this.tooltipContainer() : document.body;

    const apply = (mod: typeof ShapeAnnoMod) => {
      if (this.engine.currentStep !== step) return;
      this.annoMgr ??= new mod.AnnotationManager();
      this.annoMgr.show(targetContainer, configs, host);
    };

    if (this.annoMod) apply(this.annoMod);
    else void this.loadAnnoMod().then(apply);
  }

  private tooltipContainer(): HTMLElement {
    return this.engine.getOverlay().getContainer();
  }

  private syncCamera(step?: ResolvedStep): void {
    const baseCamera = this.resolvedPack
      ? resolveMotionLayers(this.resolvedPack).camera
      : this.config.camera;
    const stepCamera = step?.config.data?.camera as PackCamera | undefined;
    const merged =
      this.resolvedPack && this.config.camera && !prefersReducedMotion()
        ? { ...baseCamera, ...this.config.camera }
        : baseCamera;
    const camera = stepCamera && !prefersReducedMotion() ? { ...merged, ...stepCamera } : merged;

    if (!camera) {
      this.engine.getOverlay().setCamera({});
      return;
    }
    if (prefersReducedMotion() && !this.resolvedPack) {
      this.engine.getOverlay().setCamera({ duration: 0, pushIn: 0 });
      return;
    }
    const st = camera.spotlightTransition;
    const spring = st?.spring ? solveSpring(st.spring) : null;
    this.engine.getOverlay().setCamera({
      duration: st?.duration ?? spring?.duration,
      easing: st?.easing ?? spring?.easing,
      pushIn: camera.pushIn,
      vignette: camera.vignette,
      blur: camera.blur,
      dim: camera.dim,
    });
  }

  private resolveStepMotion(step: ResolvedStep): ResolvedMotion | undefined {
    const reduced = prefersReducedMotion();
    const packMotion = this.resolvedPack
      ? resolveMotionLayers(this.resolvedPack).motion
      : undefined;
    const customMotion = this.config.motion;
    const stepMotion = step.config.data?.motion as PackMotion | undefined;

    if (!packMotion && !customMotion && !stepMotion) return undefined;
    if (reduced && !packMotion) {
      return { ...REDUCED_MOTION_FALLBACK.motion, reducedMotion: true };
    }

    return {
      ...packMotion,
      ...(!reduced ? customMotion : undefined),
      ...(!reduced ? stepMotion : undefined),
      reducedMotion: reduced,
    };
  }

  /** True when this viewport should get the bottom-sheet layout. */
  private useSheet(): boolean {
    const option = this.config.mobileSheet;
    if (!option) return false;
    const breakpoint = (typeof option === 'object' ? option.breakpoint : undefined) ?? 640;
    return typeof window !== 'undefined' && window.innerWidth <= breakpoint;
  }

  /**
   * A docked sheet covers the bottom of the viewport, so a target that was
   * scrolled to the centre can end up behind it. Nudges the page just enough
   * to clear the overlap, keeps the sheet above the mobile virtual keyboard
   * via `visualViewport`, and re-checks when late media grows the sheet.
   */
  private clearSheetOverlap(element: HTMLElement | null, sheet: HTMLElement): void {
    this.sheetOverlayCleanup?.();
    const cleanups: Array<() => void> = [];

    const nudge = () => {
      if (!element || !element.isConnected || !sheet.isConnected) return;
      const target = element.getBoundingClientRect();
      const panel = sheet.getBoundingClientRect();
      const overlap = target.bottom - panel.top;
      if (overlap <= 0) return;
      window.scrollBy({ top: overlap + 16, behavior: 'smooth' });
    };

    const rafId = requestAnimationFrame(nudge);
    cleanups.push(() => cancelAnimationFrame(rafId));

    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(() => nudge());
      ro.observe(sheet);
      cleanups.push(() => ro.disconnect());
    }

    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    if (vv) {
      const syncKeyboard = () => {
        if (!sheet.isConnected) return;
        const offset = Math.max(0, window.innerHeight - (vv.height + vv.offsetTop));
        sheet.style.setProperty('--wl-vv-bottom', `${Math.round(offset)}px`);
      };
      syncKeyboard();
      vv.addEventListener('resize', syncKeyboard, { passive: true });
      vv.addEventListener('scroll', syncKeyboard, { passive: true });
      cleanups.push(() => {
        vv.removeEventListener('resize', syncKeyboard);
        vv.removeEventListener('scroll', syncKeyboard);
        sheet.style.removeProperty('--wl-vv-bottom');
      });
    }

    this.sheetOverlayCleanup = () => {
      for (const fn of cleanups.splice(0)) fn();
    };
  }

  private buildTooltipOptions(step: ResolvedStep) {
    const { total, isFirst, isLast } = this.navState(step);
    const c = step.config;
    const action = normalizeAction(c.action);
    const sheet = this.useSheet();
    const demo = this.demoConfigFor(step);
    const stepShape = c.data?.shape as TooltipShapeConfig | string | undefined;
    const packShape = this.resolvedPack?.shape;
    let shapeConfig: TooltipShapeConfig | null = null;
    let shapeDecoration = null;
    if ((packShape?.tooltip || stepShape !== undefined) && this.shapeMod) {
      shapeConfig = this.shapeMod.resolveShapeConfig(packShape, stepShape);
      if (shapeConfig) shapeDecoration = new this.shapeMod.ShapeDecoration(shapeConfig);
    } else if (stepShape !== undefined) {
      // Shape module wasn't preloaded yet; TooltipRenderer loads it lazily.
      shapeConfig = typeof stepShape === 'string' ? { shape: stepShape } : stepShape;
    }
    const requestedPlacement = c.placement ?? c.position?.placement ?? 'bottom';
    const isNarrow = typeof window !== 'undefined' && window.innerWidth <= 640;
    const isSidePlacement =
      requestedPlacement.startsWith('left') || requestedPlacement.startsWith('right');
    const placement = !sheet && isNarrow && isSidePlacement ? 'bottom' : requestedPlacement;
    return {
      title: c.title,
      content: c.content,
      placement,
      position: c.position,
      stepIndex: step.index,
      totalSteps: total,
      canGoBack: c.canGoBack !== false,
      canSkip: c.canSkip !== false,
      showProgress: c.showProgress !== false,
      progressStyle: this.frameProgress(),
      nextLabel: c.nextLabel ?? this.labels.next,
      prevLabel: c.prevLabel ?? this.labels.prev,
      skipLabel: c.skipLabel ?? this.labels.skip,
      finishLabel: this.labels.finish,
      closeLabel: this.labels.close,
      stepOfLabel: this.stepOfLabel(),
      media: c.media,
      instruction: action?.hint,
      actionPending: action ? action.blockNext !== false : false,
      focusTarget: c.focus,
      targetElement: step.element,
      tapNavigation: this.resolvedPack?.frame?.tapNavigation,
      ...(demo
        ? {
            demoLabel:
              this.demoPlaying && this.demoStep === step ? 'Stop demo' : (demo.label ?? 'Show me'),
            demoStatus: this.demoStep === step ? this.demoStatus : undefined,
            onDemo: () => this.toggleDemo(step),
          }
        : {}),
      sheet,
      shapeConfig,
      shapeDecoration,
      compact: Boolean(c.data?.compact),
      popoverClass: c.popoverClass,
      showButtons: c.showButtons,
      loading: this.transitionLoading,
      isFirst,
      isLast,
      isRtl: this.isRtl,
      allowHTML: this.config.allowHTML,
      sanitize: this.config.sanitize,
      motion: this.resolveStepMotion(step),
      nonce: this.config.nonce,
      onNext: () => void this.engine.next(),
      onPrev: () => void this.engine.prev(),
      onSkip: () => void this.engine.skip('close'),
      onClose: () => void this.engine.skip('close'),
    };
  }

  private renderTooltip(step: ResolvedStep, anchor: HTMLElement | VirtualElement): void {
    this.playPackSound('enter');
    const demo = this.demoConfigFor(step);
    this.demoStep = step;
    this.demoPlaying = false;
    this.demoStatus = undefined;

    const opts = this.buildTooltipOptions(step);
    this.sheetOverlayCleanup?.();
    this.sheetOverlayCleanup = null;
    this.activeTooltipStep = { step, anchor };
    this.lastSheetMode = !!opts.sheet;
    const root = this.tooltip!.show(anchor, opts);
    if (this.resolvedPack?.frame?.tooltipClass) {
      addClass(root, this.resolvedPack.frame.tooltipClass);
    }
    if (opts.sheet) this.clearSheetOverlap(step.element, root);
    this.runPopoverRender(step, root, anchor);
    this.focusRoots = step.element ? [root, step.element] : [root];
    if (demo?.autoPlay) this.toggleDemo(step);
  }

  private buildModalOptions(step: ResolvedStep) {
    const { isFirst, isLast } = this.navState(step);
    const c = step.config;
    const data = c.data ?? {};
    const subSteps = Array.isArray(data.subSteps) ? (data.subSteps as ModalSubStep[]) : undefined;
    const fields = Array.isArray(data.fields) ? (data.fields as ModalField[]) : undefined;
    const anchor = resolveModalAnchor(data.anchor);
    const positioned = data.variant === 'positioned' || (!!anchor && anchor !== 'center');
    const panelClass = [this.resolvedPack?.frame?.modalClass, c.popoverClass]
      .filter(Boolean)
      .join(' ');
    return {
      positioned,
      options: {
        title: c.title,
        content: c.content,
        media: c.media,
        showCloseButton: c.canSkip !== false,
        closeLabel: this.labels.close,
        onClose: () => void this.engine.skip('close'),
        actionLabel: isLast ? this.labels.finish : (c.nextLabel ?? this.labels.next),
        onAction: () => void this.engine.next(),
        ...(c.canGoBack !== false && !isFirst
          ? {
              secondaryActionLabel: c.prevLabel ?? this.labels.prev,
              onSecondaryAction: () => void this.engine.prev(),
            }
          : {}),
        variant: positioned ? ('positioned' as const) : ('centered' as const),
        anchor,
        panelClass: panelClass || undefined,
        showButtons: c.showButtons,
        loading: this.transitionLoading,
        subSteps,
        subStepProgress: this.frameProgress(),
        subStepLabel: this.stepOfLabel(),
        fields,
        ...(this.config.onFormSubmit
          ? { onSubmit: (values: ModalFormValues) => this.config.onFormSubmit!(values, step) }
          : {}),
        focusTarget: c.focus,
        isRtl: this.isRtl,
        allowHTML: this.config.allowHTML,
        sanitize: this.config.sanitize,
        motion: this.resolveStepMotion(step),
        nonce: this.config.nonce,
      },
    };
  }

  private playPackSound(cue: 'enter' | 'complete'): void {
    const sound = this.resolvedPack?.sound;
    if (!sound?.enabled || !sound[cue]) return;
    if (typeof window === 'undefined') return;
    const AudioCtx =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    try {
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = cue === 'complete' ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(cue === 'complete' ? 587 : 440, ctx.currentTime);
      if (cue === 'complete') {
        osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.14);
      }
      gain.gain.setValueAtTime(0.05, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.16);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.17);
      osc.onended = () => void ctx.close();
    } catch {
      /* AudioContext unavailable or blocked prior to user gesture */
    }
  }

  private renderModal(step: ResolvedStep): void {
    const { positioned, options } = this.buildModalOptions(step);
    // The backdrop would otherwise swallow every click, making "the page stays
    // usable" false in practice.
    this.engine.getOverlay().setPassThrough(positioned);
    const panel = this.modal!.show(options);
    this.runPopoverRender(step, panel, step.anchor);
  }

  private runPopoverRender(
    step: ResolvedStep,
    popover: HTMLElement,
    anchor: HTMLElement | VirtualElement | null,
  ): void {
    this.clearPopoverCleanup();
    const hook = step.config.onPopoverRender ?? this.config.onPopoverRender;
    if (!hook) return;
    const cleanup = hook(popover, this.renderContext(step, anchor));
    if (typeof cleanup === 'function') this.popoverCleanup = cleanup;
  }

  private clearPopoverCleanup(): void {
    const cleanup = this.popoverCleanup;
    this.popoverCleanup = null;
    cleanup?.();
  }

  private setTransitionLoading(loading: boolean): void {
    this.transitionLoading = loading;
    const step = this.engine.currentStep;
    if (!step) return;
    if (this.tooltip?.getElement()) {
      this.tooltip.update({ loading });
    } else if (this.modal?.getElement()) {
      this.modal.update(this.buildModalOptions(step).options);
    }
  }

  /** Field values collected by the modal currently on screen. */
  getFormValues(): Readonly<ModalFormValues> {
    return this.modal?.getFormValues() ?? {};
  }

  private renderSlideout(step: ResolvedStep): void {
    const { isFirst, isLast } = this.navState(step);
    const c = step.config;
    const data = c.data ?? {};
    const side = data.side as SlideoutSide | undefined;
    const root = this.slideout!.show({
      title: c.title,
      content: c.content,
      media: c.media,
      side,
      width: data.width as string | undefined,
      collapsible: data.collapsible as boolean | undefined,
      startCollapsed: data.startCollapsed as boolean | undefined,
      trapFocus: (data.trapFocus as boolean | undefined) ?? this.config.trapFocus,
      persistent: c.canSkip === false,
      closeLabel: this.labels.close,
      onClose: () => void this.engine.skip('close'),
      actionLabel: isLast ? this.labels.finish : (c.nextLabel ?? this.labels.next),
      onAction: () => void this.engine.next(),
      ...(c.canGoBack !== false && !isFirst
        ? {
            secondaryActionLabel: c.prevLabel ?? this.labels.prev,
            onSecondaryAction: () => void this.engine.prev(),
          }
        : {}),
      focusTarget: c.focus,
      targetElement: step.element,
      isRtl: this.isRtl,
      allowHTML: this.config.allowHTML,
      sanitize: this.config.sanitize,
      motion: this.resolveStepMotion(step),
      nonce: this.config.nonce,
    });
    if (this.resolvedPack?.frame?.slideoutClass) {
      addClass(root, this.resolvedPack.frame.slideoutClass);
    }
    this.focusRoots = [root];
  }

  private renderBanner(step: ResolvedStep): void {
    const { isLast } = this.navState(step);
    const c = step.config;
    const data = c.data ?? {};
    const id = `${this.engine.getState().id}:${step.id}`;
    this.activeBannerId = id;
    this.banners!.show({
      id,
      title: c.title,
      content: c.content,
      icon: data.icon as string | undefined,
      position: (data.position as 'top' | 'bottom' | 'inline' | undefined) ?? 'top',
      container: data.container as HTMLElement | undefined,
      autoDismiss: data.autoDismiss as number | undefined,
      persistDismissal: data.persistDismissal as boolean | undefined,
      politeness: data.politeness as 'polite' | 'assertive' | undefined,
      ctaLabel: isLast ? this.labels.finish : (c.nextLabel ?? this.labels.next),
      onCta: () => void this.engine.next(),
      dismissible: c.canSkip !== false,
      onDismiss: () => void this.engine.skip('close'),
      closeLabel: this.labels.close,
      allowHTML: this.config.allowHTML,
      sanitize: this.config.sanitize,
      motion: this.resolveStepMotion(step),
      nonce: this.config.nonce,
    });
  }

  private hideAll(): void {
    this.clearPopoverCleanup();
    this.transitionLoading = false;
    this.focusRoots = [];
    this.demoStep = null;
    this.demoPlaying = false;
    this.demoStatus = undefined;
    this.cursor?.stop();
    this.annoMgr?.hide();
    this.engine.getOverlay().setPassThrough(false);
    this.letterbox?.hide();
    this.custom?.hide();
    this.tooltip?.hide();
    this.modal?.hide();
    this.beacon?.hide();
    this.hotspots?.clear();
    this.slideout?.hide();
    if (this.activeBannerId) {
      this.banners?.remove(this.activeBannerId);
      this.activeBannerId = null;
    }
    if (this.inTopLayer) {
      this.inTopLayer = false;
      this.engine.getOverlay().setContainer(this.container);
      this.tooltip!.setContainer(this.container);
      this.modal!.setContainer(this.container);
      this.slideout!.setContainer(this.container);
      this.beacon!.setContainer(this.container);
      this.hotspots!.setContainer(this.container);
      this.banners!.setContainer(this.container);
      this.letterbox!.setContainer(this.container);
      this.custom!.setContainer(this.container);
      releaseTopLayerContainer();
    }
  }
}
