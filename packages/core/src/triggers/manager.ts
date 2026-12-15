import type { WalkLoomEngine } from '../engine/engine';
import type { TriggerConfig } from '../types';
import type { RouterAdapter } from '../router';
import { TriggerEngine } from './trigger';
import {
  cleanDeepLinkUrl,
  parseTourLink,
  resolveDeepLinkStep,
  type DeepLinkOptions,
} from './deep-link';

export interface TourManagerOptions {
  /**
   * Keep tabs in sync via BroadcastChannel: finishing or dismissing a tour in
   * one tab ends it in the others, and a tour already showing elsewhere is not
   * started again. `true` uses the channel name `'walkloom'`.
   */
  sync?: boolean | string;
  /** Router for route-gated triggers; defaults to `browserRouter()`. */
  router?: RouterAdapter;
  /**
   * Support `?tour=<id>&step=<1-based-index-or-id>` deep links. When set, any
   * registered matching tour launches directly at that step ahead of auto triggers.
   */
  deepLinks?: boolean | DeepLinkOptions;
}

export interface ManagedTourOptions {
  /** Overrides the engine config's `triggers`. */
  triggers?: TriggerConfig;
  /** Overrides `triggers.priority` (default 0). Higher starts first. */
  priority?: number;
}

interface StartOverride {
  fromStep?: number;
  ignorePersistence?: boolean;
  priorityOverride?: number;
  onLaunch?: () => void;
}

interface Entry {
  engine: WalkLoomEngine;
  priority: number;
  trigger: TriggerEngine | null;
  pendingStart?: StartOverride;
  dispose: () => void;
}

type SyncMessage = { v: 1; type: 'start' | 'end'; tourId: string };

function isSyncMessage(data: unknown): data is SyncMessage {
  const m = data as SyncMessage | null;
  return (
    !!m && m.v === 1 && (m.type === 'start' || m.type === 'end') && typeof m.tourId === 'string'
  );
}

/**
 * Coordinates several tours on one page: runs their triggers, shows one tour
 * at a time, and queues the rest. When several want to start together (same
 * task), the highest `priority` goes first; ties keep request order.
 *
 * ```ts
 * const manager = new TourManager({ sync: true });
 * manager.register(onboarding, { priority: 10 });
 * manager.register(whatsNew);
 * ```
 */
export class TourManager {
  private readonly tours = new Map<string, Entry>();
  private readonly queue: string[] = [];
  private active: string | null = null;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly channel: BroadcastChannel | null = null;
  private readonly options: TourManagerOptions;
  private readonly deepLinkConfig: DeepLinkOptions | null;
  private offRouteDeepLink: (() => void) | null = null;
  private consumedDeepLinks = new Set<string>();

  constructor(options: TourManagerOptions = {}) {
    this.options = options;
    this.deepLinkConfig =
      options.deepLinks === true ? {} : options.deepLinks ? options.deepLinks : null;
    if (this.deepLinkConfig && options.router?.subscribe) {
      this.offRouteDeepLink = options.router.subscribe(() => this.checkDeepLink());
    }
    if (options.sync && typeof BroadcastChannel === 'function') {
      this.channel = new BroadcastChannel(
        typeof options.sync === 'string' ? options.sync : 'walkloom',
      );
      this.channel.onmessage = (e: MessageEvent) => {
        if (isSyncMessage(e.data)) void this.onRemote(e.data);
      };
    }
  }

  /** Adds a tour and arms its triggers. Returns an unregister function. */
  register(engine: WalkLoomEngine, options: ManagedTourOptions = {}): () => void {
    const id = engine.getState().id;
    this.unregister(id);

    const config = options.triggers ?? engine.getConfig().triggers;
    const trigger = config
      ? new TriggerEngine(
          id,
          config,
          { onFire: () => this.start(id), onCancel: () => void this.stopTour(id) },
          { router: this.options.router },
        )
      : null;

    const ended = () => this.onEnded(id);
    const offs = [
      engine.on('tour:start', () => this.onStarted(id)),
      engine.on('tour:complete', () => {
        this.broadcast('end', id);
        ended();
      }),
      engine.on('tour:skip', () => {
        this.broadcast('end', id);
        ended();
      }),
      engine.on('tour:stop', ended),
      engine.on('tour:destroy', () => this.unregister(id)),
    ];

    this.tours.set(id, {
      engine,
      priority: options.priority ?? config?.priority ?? 0,
      trigger,
      dispose: () => {
        for (const off of offs) off();
        trigger?.teardown();
      },
    });
    trigger?.setup();
    if (this.deepLinkConfig) this.checkDeepLink(id);
    return () => this.unregister(id);
  }

  /**
   * Inspects the URL (or `deepLinks.url`) for `?tour=...&step=...` and schedules
   * the matching registered tour at the linked step.
   */
  checkDeepLink(onlyTourId?: string, urlOverride?: string): boolean {
    if (!this.deepLinkConfig) return false;
    const dl = this.deepLinkConfig;
    const link = parseTourLink(urlOverride ?? dl.url, dl);
    if (!link) return false;
    if (onlyTourId && link.tourId !== onlyTourId) return false;

    const entry = this.tours.get(link.tourId);
    if (!entry) return false;

    const key = `${link.tourId}\u0000${link.stepId ?? link.stepIndex ?? ''}`;
    if (!urlOverride && this.consumedDeepLinks.has(key)) return false;
    this.consumedDeepLinks.add(key);

    const stepIndex = resolveDeepLinkStep(entry.engine, link);
    this.start(link.tourId, {
      fromStep: stepIndex,
      ignorePersistence: true,
      priorityOverride: dl.priority ?? 1e9,
      onLaunch: () => {
        if (dl.cleanUrl) cleanDeepLinkUrl(dl);
        dl.onDeepLink?.({ tourId: link.tourId, stepIndex });
      },
    });
    return true;
  }

  unregister(id: string): void {
    const entry = this.tours.get(id);
    if (!entry) return;
    entry.dispose();
    this.tours.delete(id);
    this.dequeue(id);
    if (this.active === id) {
      this.active = null;
      this.scheduleFlush();
    }
  }

  /** Requests a tour. It starts now if nothing is showing, otherwise it waits its turn. */
  start(id: string, options?: StartOverride): void {
    const entry = this.tours.get(id);
    if (!entry) return;
    if (options) entry.pendingStart = options;
    if (this.active === id || this.queue.includes(id)) return;
    this.queue.push(id);
    this.scheduleFlush();
  }

  /** Removes a tour from the queue without affecting a running one. */
  dequeue(id: string): void {
    const i = this.queue.indexOf(id);
    if (i !== -1) this.queue.splice(i, 1);
  }

  get activeTourId(): string | null {
    return this.active;
  }

  get queued(): readonly string[] {
    return [...this.queue];
  }

  destroy(): void {
    this.offRouteDeepLink?.();
    this.offRouteDeepLink = null;
    if (this.flushTimer !== null) clearTimeout(this.flushTimer);
    this.flushTimer = null;
    for (const id of [...this.tours.keys()]) this.unregister(id);
    this.channel?.close();
  }

  // ─── Scheduling ────────────────────────────────────────

  /**
   * Defers the pick by one task so requests made together (several page-load
   * triggers, a burst of events) are compared by priority, not arrival order.
   */
  private scheduleFlush(): void {
    if (this.flushTimer !== null) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      void this.flush();
    }, 0);
  }

  private async flush(): Promise<void> {
    if (this.active !== null || this.queue.length === 0) return;

    // Stable sort: equal priorities keep request order (FIFO).
    this.queue.sort((a, b) => this.priorityOf(b) - this.priorityOf(a));
    const id = this.queue.shift()!;
    const entry = this.tours.get(id);
    if (!entry) return this.flush();

    this.active = id;
    const pending = entry.pendingStart;
    entry.pendingStart = undefined;
    try {
      pending?.onLaunch?.();
      await entry.engine.start(
        pending?.fromStep ?? 0,
        pending?.ignorePersistence ? { ignorePersistence: true } : undefined,
      );
    } catch (err) {
      console.error(`[WalkLoom] Tour "${id}" failed to start:`, err);
    }
    // Vetoed by onBeforeStart, already finished, or never started: move on.
    const { status } = entry.engine.getState();
    if (this.active === id && status !== 'active' && status !== 'paused') this.onEnded(id);
  }

  private priorityOf(id: string): number {
    const entry = this.tours.get(id);
    return entry?.pendingStart?.priorityOverride ?? entry?.priority ?? 0;
  }

  private onStarted(id: string): void {
    // Covers tours started directly via engine.start(), bypassing the queue.
    this.active ??= id;
    this.dequeue(id);
    if (this.active === id) this.broadcast('start', id);
  }

  private onEnded(id: string): void {
    if (this.active !== id) return;
    this.active = null;
    this.scheduleFlush();
  }

  private async stopTour(id: string): Promise<void> {
    this.dequeue(id);
    await this.tours.get(id)?.engine.stop('trigger-cancel');
  }

  // ─── Cross-tab sync ────────────────────────────────────

  private broadcast(type: SyncMessage['type'], tourId: string): void {
    try {
      this.channel?.postMessage({ v: 1, type, tourId } satisfies SyncMessage);
    } catch {
      // Channel closed (page unloading): nothing to sync.
    }
  }

  private async onRemote({ type, tourId }: SyncMessage): Promise<void> {
    const entry = this.tours.get(tourId);
    if (!entry) return;
    // Either way this tab should not (re)show it now.
    this.dequeue(tourId);
    if (type === 'end') await entry.engine.stop('other-tab');
  }
}
