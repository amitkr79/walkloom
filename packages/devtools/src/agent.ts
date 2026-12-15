import {
  resolveTarget,
  type WalkLoomConfig,
  type WalkLoomEngine,
  type TargetConfig,
} from '@walkloom/core';
import { styleEl } from './dom';
import { generateTourCode, lintTourConfig } from './codegen';
import { LogHistogram } from './histogram';
import { installHook, type DevToolsHook } from './hook';
import {
  PROTOCOL_VERSION,
  type CommandName,
  type Commands,
  type ControlAction,
  type Message,
  type StepProfile,
  type TargetReport,
  type TourSummary,
  type WireEvent,
  type WireTourState,
} from './protocol';
import { RingBuffer } from './ring-buffer';
import { push, response, type Transport } from './transport';
import { toWire, wireElement } from './wire';

interface StepStats {
  show: LogHistogram;
  dwell: LogHistogram;
  misses: number;
}

interface Tracked {
  engine: WalkLoomEngine;
  breakpoints: Set<string>;
  pausedAt: string | null;
  stats: Map<string, StepStats>;
  showStartedAt: Map<string, number>;
  cleanup: () => void;
}

/**
 * Just enough of `@walkloom/devtools/builder` for the agent to drive it.
 * Kept structural so the agent never imports the builder: a page that never
 * opens one pays nothing, and the panel bundle stays free of it entirely.
 */
export interface BuilderModule {
  openBuilder(
    options: {
      config?: WalkLoomConfig;
      storageKey?: string | false;
      onClose?: () => void;
      nonce?: string;
    } & AgentBuilderOptions,
  ): Promise<{ close(): void }>;
}

/** Host hooks forwarded to the builder the agent opens (see `BuilderOptions`). */
export interface AgentBuilderOptions {
  user?: { id: string; name?: string };
  authorize?: (action: 'open' | 'save' | 'share' | 'import') => boolean | Promise<boolean>;
  onSave?: (
    config: WalkLoomConfig,
    context: { user?: { id: string; name?: string } },
  ) => void | Promise<void>;
}

export interface AgentOptions {
  /** Hook to read engines from (default: installs/reuses the global hook). */
  hook?: DevToolsHook;
  /**
   * Loads the visual builder on demand, in this page. Omitted, the
   * `openBuilder` command is unavailable and `hello` reports `builder: false`,
   * so a panel knows not to offer it.
   */
  loadBuilder?: () => Promise<BuilderModule>;
  /** Events kept for the panel (default 2000; oldest dropped first). */
  capacity?: number;
  /** Coalescing window for "new events" notifications, ms (default 50). */
  notifyInterval?: number;
  /** CSP nonce for injected style elements (default: `setGlobalNonce`). */
  nonce?: string;
  /** Who is editing and what they may do, for the builder this agent opens. */
  builder?: AgentBuilderOptions;
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/**
 * Page-side half of DevTools. Tracks every engine the hook reports, keeps a
 * bounded event log, profiles step timing, enforces breakpoints and answers
 * panel commands over any `Transport`.
 *
 * Events are not streamed one message each: the agent pushes a tiny "events
 * up to seq N" notice at most once per `notifyInterval`, and the panel pulls
 * the delta with `getEvents(afterSeq)`. A tour emitting thousands of events
 * therefore costs the bridge a bounded number of messages, and a panel that
 * falls behind simply reads `dropped: true` instead of stalling the page.
 */
export class DevToolsAgent {
  private readonly tours = new Map<string, Tracked>();
  private readonly log: RingBuffer<WireEvent>;
  private readonly hook: DevToolsHook;
  private readonly offHook: () => void;
  private readonly offTransport: () => void;
  private notifyTimer: ReturnType<typeof setTimeout> | null = null;
  private highlighter: Highlighter | null = null;
  private builder: { close(): void } | null = null;
  private disposed = false;
  /** Guards against two `openBuilder` calls racing on a slow first load. */
  private builderLoading: Promise<void> | null = null;

  constructor(
    private readonly transport: Transport,
    private readonly options: AgentOptions = {},
  ) {
    this.log = new RingBuffer(options.capacity ?? 2000);
    this.hook = options.hook ?? installHook();
    this.offTransport = transport.onMessage((m) => void this.handle(m));
    this.offHook = this.hook.subscribe((engine, added) =>
      added ? this.track(engine) : this.untrack(engine),
    );
  }

  dispose(): void {
    this.disposed = true;
    this.closeBuilder();
    this.offHook();
    this.offTransport();
    for (const t of this.tours.values()) t.cleanup();
    this.tours.clear();
    this.highlighter?.destroy();
    if (this.notifyTimer) clearTimeout(this.notifyTimer);
  }

  // ─── Tracking ──────────────────────────────────────────

  private track(engine: WalkLoomEngine): void {
    const id = engine.getState().id;
    this.tours.get(id)?.cleanup(); // same id re-created (HMR): replace
    const t: Tracked = {
      engine,
      breakpoints: new Set(),
      pausedAt: null,
      stats: new Map(),
      showStartedAt: new Map(),
      cleanup: () => {},
    };
    const offAny = engine.onAny((event, data) => this.record(t, id, event, data));
    t.cleanup = () => offAny();
    this.tours.set(id, t);
    this.transport.send(push('tours', this.summaries()));
  }

  private untrack(engine: WalkLoomEngine): void {
    for (const [id, t] of this.tours) {
      if (t.engine !== engine) continue;
      t.cleanup();
      this.tours.delete(id);
      this.transport.send(push('tours', this.summaries()));
    }
  }

  private statsFor(t: Tracked, stepId: string): StepStats {
    let s = t.stats.get(stepId);
    if (!s)
      t.stats.set(stepId, (s = { show: new LogHistogram(), dwell: new LogHistogram(), misses: 0 }));
    return s;
  }

  private record(t: Tracked, tourId: string, event: string, data: unknown): void {
    const d = (data ?? {}) as { stepId?: string; duration?: number };
    switch (event) {
      case 'step:before-show':
        if (d.stepId) t.showStartedAt.set(d.stepId, now());
        break;
      case 'step:show': {
        const started = d.stepId ? t.showStartedAt.get(d.stepId) : undefined;
        if (d.stepId && started !== undefined) {
          this.statsFor(t, d.stepId).show.record(now() - started);
          t.showStartedAt.delete(d.stepId);
        }
        if (d.stepId && t.breakpoints.has(d.stepId)) {
          t.pausedAt = d.stepId;
          t.engine.pause();
          this.transport.send(push('paused', { tourId, stepId: d.stepId }));
        }
        break;
      }
      case 'step:hide':
        if (d.stepId && typeof d.duration === 'number')
          this.statsFor(t, d.stepId).dwell.record(d.duration);
        break;
      case 'target:not-found':
        if (d.stepId) this.statsFor(t, d.stepId).misses++;
        break;
      case 'tour:resume':
        t.pausedAt = null;
        break;
    }
    // `state:change` carries the whole state; the panel asks for state itself.
    const payload = event === 'state:change' ? undefined : toWire(data);
    this.log.push({ seq: this.log.seq, tourId, event, data: payload, time: Date.now() });
    this.scheduleNotify();
  }

  private scheduleNotify(): void {
    if (this.notifyTimer) return;
    this.notifyTimer = setTimeout(() => {
      this.notifyTimer = null;
      this.transport.send(push('events', { seq: this.log.seq - 1, tours: this.summaries() }));
    }, this.options.notifyInterval ?? 50);
  }

  // ─── Commands ──────────────────────────────────────────

  private async handle(message: Message): Promise<void> {
    if (message.kind !== 'request') return;
    if (message.v !== PROTOCOL_VERSION) {
      this.transport.send(
        response(
          message.id,
          false,
          `Protocol mismatch: page v${PROTOCOL_VERSION}, panel v${message.v}`,
        ),
      );
      return;
    }
    try {
      const result = await this.run(message.cmd, message.args as never);
      this.transport.send(response(message.id, true, result));
    } catch (err) {
      this.transport.send(response(message.id, false, (err as Error).message ?? err));
    }
  }

  /** Executes one command. Public so in-process callers and tests skip the transport. */
  async run<K extends CommandName>(
    cmd: K,
    args: Commands[K]['args'],
  ): Promise<Commands[K]['result']> {
    const a = args as Record<string, unknown>;
    const result = await (async (): Promise<unknown> => {
      switch (cmd) {
        case 'hello':
          return {
            version: PROTOCOL_VERSION,
            tours: this.summaries(),
            builder: !!this.options.loadBuilder,
          };
        case 'listTours':
          return this.summaries();
        case 'getState':
          return this.state(a.tourId as string);
        case 'getEvents':
          return this.events(a.afterSeq as number, a.limit as number | undefined);
        case 'control':
          return this.control(
            a.tourId as string,
            a.action as ControlAction,
            a.index as number | undefined,
          );
        case 'setBreakpoints': {
          const t = this.require(a.tourId as string);
          t.breakpoints = new Set(a.stepIds as string[]);
          return [...t.breakpoints];
        }
        case 'inspectTarget':
          return this.inspectTarget(a.target, a.highlight !== false);
        case 'clearHighlight':
          this.highlighter?.clear();
          return true;
        case 'getTheme':
          return readThemeVars();
        case 'setThemeVar':
          setThemeVar(a.name as string, a.value as string | null);
          return true;
        case 'getProfile':
          return this.profile(a.tourId as string);
        case 'exportConfig': {
          const t = this.tours.get(a.tourId as string);
          if (!t) return null;
          return generateTourCode(t.engine.getConfig() as never, a.to as never, {
            typescript: a.typescript !== false,
          });
        }
        case 'openBuilder':
          return this.openBuilder(a.tourId as string | undefined);
        case 'closeBuilder':
          this.closeBuilder();
          return { open: false };
        default:
          throw new Error(`Unknown command "${String(cmd)}"`);
      }
    })();
    return result as Commands[K]['result'];
  }

  /**
   * Opens the builder in this page, seeded with `tourId`'s config. Closing it
   * from its own UI pushes `builder` so a remote panel's label stays in step.
   */
  private async openBuilder(tourId?: string): Promise<{ open: boolean }> {
    const load = this.options.loadBuilder;
    if (!load) throw new Error('The visual builder is not available on this page.');
    if (this.builder) return { open: true };
    // A second call while the first is still loading must not open two.
    if (this.builderLoading) {
      await this.builderLoading;
      return { open: !!this.builder };
    }
    const tour = tourId ? this.tours.get(tourId) : undefined;
    const open = (async () => {
      const { openBuilder } = await load();
      const handle = await openBuilder({
        ...this.options.builder,
        nonce: this.options.nonce,
        config: tour?.engine.getConfig() ?? { id: tourId ?? 'new-tour', steps: [] },
        storageKey: `devtools:${tourId ?? 'new'}`,
        onClose: () => {
          this.builder = null;
          this.transport.send(push('builder', { open: false }));
        },
      });
      // Closed again before it finished loading: do not leave it mounted.
      if (this.disposed) handle.close();
      else this.builder = handle;
    })();
    this.builderLoading = open.then(
      () => undefined,
      () => undefined,
    );
    try {
      await open;
    } finally {
      this.builderLoading = null;
    }
    return { open: !!this.builder };
  }

  private closeBuilder(): void {
    const handle = this.builder;
    this.builder = null;
    handle?.close();
  }

  private require(tourId: string): Tracked {
    const t = this.tours.get(tourId);
    if (!t) throw new Error(`No tour "${tourId}" on this page`);
    return t;
  }

  private summaries(): TourSummary[] {
    return [...this.tours.entries()].map(([id, t]) => {
      const s = t.engine.getState();
      return {
        id,
        status: s.status,
        currentStepIndex: s.currentStepIndex,
        totalSteps: s.steps.length,
      };
    });
  }

  private state(tourId: string): WireTourState | null {
    const t = this.tours.get(tourId);
    if (!t) return null;
    const s = t.engine.getState();
    return {
      id: tourId,
      status: s.status,
      currentStepIndex: s.currentStepIndex,
      totalSteps: s.steps.length,
      startedAt: s.startedAt,
      completedAt: s.completedAt,
      breakpoints: [...t.breakpoints],
      pausedAtBreakpoint: t.pausedAt,
      warnings: lintTourConfig(t.engine.getConfig() as unknown as Record<string, unknown>).map(
        (w) => w.message,
      ),
      steps: s.steps.map((step) => ({
        id: step.id,
        index: step.index,
        status: step.status,
        title: step.config.title,
        type: step.config.type,
        target: toWire(step.config.target, { depth: 3 }),
        targetMethod: step.targetMethod,
        element: step.element ? wireElement(step.element) : null,
      })),
    };
  }

  private events(afterSeq: number, limit = 500) {
    const all = this.log.since(afterSeq);
    const events = all.length > limit ? all.slice(-limit) : all;
    return {
      events,
      seq: this.log.seq - 1,
      // The reader asked from before the oldest retained entry: it missed some.
      dropped: afterSeq + 1 < this.log.firstSeq || all.length > limit,
    };
  }

  private async control(tourId: string, action: ControlAction, index?: number): Promise<boolean> {
    const e = this.require(tourId).engine;
    switch (action) {
      case 'start':
        await e.start(index ?? 0);
        break;
      case 'next':
        await e.next({ force: true });
        break;
      case 'prev':
        await e.prev();
        break;
      case 'goTo':
        await e.goTo(index ?? 0);
        break;
      case 'pause':
        e.pause();
        break;
      case 'resume':
        await e.resume();
        break;
      case 'stepOver':
        // Leave a breakpoint and move one step, like a debugger's "step over".
        if (e.isPaused) await e.resume();
        await e.next({ force: true });
        break;
      case 'skip':
        await e.skip('devtools');
        break;
      case 'stop':
        await e.stop('devtools');
        break;
    }
    return true;
  }

  private inspectTarget(target: unknown, highlight: boolean): TargetReport {
    const config: TargetConfig =
      typeof target === 'string' ? { tour: target } : ((target ?? {}) as TargetConfig);
    const candidates: Array<{ method: string; count: number }> = [];
    const all: Element[] = [];
    const count = (method: string, selector: string | undefined) => {
      if (!selector) return;
      let found: Element[] = [];
      try {
        found = Array.from(document.querySelectorAll(selector));
      } catch {
        // invalid selector: zero matches
      }
      candidates.push({ method, count: found.length });
      all.push(...found);
    };
    const attr = (name: string, v?: string) =>
      v === undefined ? undefined : `[${name}="${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"]`;
    count('tour', attr('data-tour', config.tour));
    count('selector', config.selector);
    count('role', attr('role', config.role));
    count('testId', attr('data-testid', config.testId));

    const won = resolveTarget(config);
    let highlighted = 0;
    if (highlight) {
      this.highlighter ??= new Highlighter(this.options.nonce);
      highlighted = this.highlighter.show([...new Set(all)], won?.element ?? null);
    }
    return {
      winner: won ? { method: won.method, element: wireElement(won.element) } : null,
      candidates,
      highlighted,
    };
  }

  private profile(tourId: string) {
    const t = this.tours.get(tourId);
    if (!t) return null;
    const steps: StepProfile[] = t.engine.getState().steps.map((step) => {
      const s = t.stats.get(step.id);
      const empty = new LogHistogram().summary();
      return {
        stepId: step.id,
        show: s ? s.show.summary() : empty,
        dwell: s ? s.dwell.summary() : empty,
        targetMisses: s?.misses ?? 0,
      };
    });
    const mem = (performance as { memory?: { usedJSHeapSize: number; totalJSHeapSize: number } })
      .memory;
    return {
      tourId,
      steps,
      memory: mem
        ? { usedJSHeapSize: mem.usedJSHeapSize, totalJSHeapSize: mem.totalJSHeapSize }
        : null,
    };
  }
}

// ─── Theme ───────────────────────────────────────────────

/** `--wl-*` variables the theme declares, with their live values. */
export function readThemeVars(): Array<{ name: string; value: string }> {
  const css = document.getElementById('walkloom-theme')?.textContent ?? '';
  const names = new Set<string>();
  for (const m of css.matchAll(/(--wl-[\w-]+)\s*:/g)) names.add(m[1]!);
  for (let i = 0; i < document.documentElement.style.length; i++) {
    const n = document.documentElement.style[i]!;
    if (n.startsWith('--wl-')) names.add(n);
  }
  const computed = getComputedStyle(document.documentElement);
  return [...names].sort().map((name) => ({ name, value: computed.getPropertyValue(name).trim() }));
}

/** Overrides a theme variable live (`null` restores the theme's value). */
export function setThemeVar(name: string, value: string | null): void {
  // Only WalkLoom variables: the panel must not become a general style injector.
  if (!/^--wl-[\w-]+$/.test(name)) throw new Error(`"${name}" is not a WalkLoom theme variable`);
  const style = document.documentElement.style;
  if (value === null) style.removeProperty(name);
  else style.setProperty(name, value);
}

// ─── Highlighter ─────────────────────────────────────────

/** Outlines elements on the page; isolated in a shadow root and inert to input. */
class Highlighter {
  private host: HTMLElement | null = null;
  private root: ShadowRoot | null = null;
  private targets: Array<{ el: Element; box: HTMLElement }> = [];
  private frame: number | null = null;

  constructor(private readonly nonce?: string) {}

  show(elements: Element[], winner: Element | null): number {
    this.clear();
    if (!this.host) {
      this.host = document.createElement('div');
      this.host.setAttribute('data-walkloom-devtools', '');
      this.root = this.host.attachShadow({ mode: 'open' });
      this.root.append(
        styleEl(
          `
        .box { position: fixed; pointer-events: none; z-index: 2147483647; box-sizing: border-box;
               border: 2px dashed #f59e0b; background: rgba(245, 158, 11, .12); border-radius: 3px; }
        .win { border: 2px solid #2563eb; background: rgba(37, 99, 235, .15); }
        .tag { position: absolute; top: -20px; left: -2px; font: 11px/16px ui-monospace, monospace;
               padding: 1px 5px; color: #fff; background: #2563eb; border-radius: 3px; white-space: nowrap; }
      `,
          this.nonce,
        ),
      );
    }
    if (!this.host.isConnected) document.documentElement.appendChild(this.host);
    const list = winner && !elements.includes(winner) ? [...elements, winner] : elements;
    for (const el of list) {
      const box = document.createElement('div');
      box.className = el === winner ? 'box win' : 'box';
      if (el === winner) {
        const tag = document.createElement('span');
        tag.className = 'tag';
        tag.textContent = 'resolved';
        box.appendChild(tag);
      }
      this.root!.appendChild(box);
      this.targets.push({ el, box });
    }
    this.layout();
    addEventListener('scroll', this.schedule, { capture: true, passive: true });
    addEventListener('resize', this.schedule, { passive: true });
    return list.length;
  }

  private schedule = () => {
    this.frame ??= requestAnimationFrame(() => {
      this.frame = null;
      this.layout();
    });
  };

  private layout(): void {
    for (const { el, box } of this.targets) {
      const r = el.getBoundingClientRect();
      Object.assign(box.style, {
        left: `${r.left}px`,
        top: `${r.top}px`,
        width: `${r.width}px`,
        height: `${r.height}px`,
        display: el.isConnected ? '' : 'none',
      });
    }
  }

  clear(): void {
    for (const { box } of this.targets) box.remove();
    this.targets = [];
    removeEventListener('scroll', this.schedule, { capture: true });
    removeEventListener('resize', this.schedule);
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.frame = null;
  }

  destroy(): void {
    this.clear();
    this.host?.remove();
    this.host = null;
  }
}
