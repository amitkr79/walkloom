import type { WalkLoomEngine, TourState, ResolvedStep } from '@walkloom/core';
import { RingBuffer } from './ring-buffer';

export interface DevToolsConfig {
  enabled?: boolean;
  logLevel?: 'none' | 'error' | 'warn' | 'info' | 'debug';
  logToConsole?: boolean;
  exposeGlobal?: boolean;
  globalName?: string;
}

export interface TourSnapshot {
  tourId: string;
  state: TourState;
  timestamp: number;
}

export interface DevToolsEventLog {
  event: string;
  data: unknown;
  timestamp: number;
  tourId: string;
}

export class WalkLoomDevTools {
  private config: DevToolsConfig;
  private engines = new Map<string, WalkLoomEngine>();
  // Ring buffers: O(1) append with bounded memory (was array + slice per overflow).
  private eventLog = new RingBuffer<DevToolsEventLog>(500);
  private snapshots = new RingBuffer<TourSnapshot>(50);
  /** Listener cleanups per tour, so detach() fully releases one tour. */
  private cleanups = new Map<string, Array<() => void>>();

  constructor(config: DevToolsConfig = {}) {
    this.config = {
      enabled:
        config.enabled ??
        (typeof process !== 'undefined' ? process.env?.NODE_ENV !== 'production' : true),
      logLevel: config.logLevel ?? 'info',
      logToConsole: config.logToConsole ?? true,
      exposeGlobal: config.exposeGlobal ?? true,
      globalName: config.globalName ?? '__WALKLOOM__',
    };

    if (this.config.enabled && this.config.exposeGlobal) {
      this.exposeGlobals();
    }
  }

  attach(engine: WalkLoomEngine): void {
    if (!this.config.enabled) return;

    const state = engine.getState();
    this.detach(state.id); // re-attaching must not duplicate listeners
    this.engines.set(state.id, engine);
    const cleanupFns: Array<() => void> = [];
    this.cleanups.set(state.id, cleanupFns);

    const events = [
      'tour:start',
      'tour:complete',
      'tour:skip',
      'tour:pause',
      'tour:resume',
      'tour:destroy',
      'tour:error',
      'step:before-show',
      'step:show',
      'step:hide',
      'step:interact',
      'step:complete',
      'target:found',
      'target:not-found',
      'state:change',
    ] as const;

    for (const event of events) {
      const unsub = engine.on(event, (data: unknown) => {
        this.logEvent(state.id, event, data);
      });
      cleanupFns.push(unsub);
    }

    const unsubState = engine.subscribe((tourState) => {
      this.takeSnapshot(tourState);
    });
    cleanupFns.push(unsubState);

    this.log('info', `[WalkLoom DevTools] Attached to tour "${state.id}"`);
  }

  detach(tourId: string): void {
    for (const cleanup of this.cleanups.get(tourId) ?? []) cleanup();
    this.cleanups.delete(tourId);
    this.engines.delete(tourId);
  }

  getEventLog(): DevToolsEventLog[] {
    return this.eventLog.toArray();
  }

  getSnapshots(): TourSnapshot[] {
    return this.snapshots.toArray();
  }

  getEngines(): Map<string, WalkLoomEngine> {
    return new Map(this.engines);
  }

  inspectTour(tourId: string): {
    state: TourState;
    events: DevToolsEventLog[];
    snapshots: TourSnapshot[];
  } | null {
    const engine = this.engines.get(tourId);
    if (!engine) return null;

    return {
      state: engine.getState(),
      events: this.eventLog.toArray().filter((e) => e.tourId === tourId),
      snapshots: this.snapshots.toArray().filter((s) => s.tourId === tourId),
    };
  }

  inspectStep(tourId: string, stepIndex: number): ResolvedStep | null {
    const engine = this.engines.get(tourId);
    if (!engine) return null;

    const state = engine.getState();
    return state.steps[stepIndex] ?? null;
  }

  getTimeline(tourId: string): Array<{
    event: string;
    stepId?: string;
    timestamp: number;
    duration?: number;
  }> {
    return this.eventLog
      .toArray()
      .filter((e) => e.tourId === tourId)
      .map((e) => ({
        event: e.event,
        stepId: (e.data as Record<string, unknown>)?.stepId as string | undefined,
        timestamp: e.timestamp,
        duration: (e.data as Record<string, unknown>)?.duration as number | undefined,
      }));
  }

  clearLogs(): void {
    this.eventLog.clear();
    this.snapshots.clear();
  }

  destroy(): void {
    for (const tourId of [...this.cleanups.keys()]) this.detach(tourId);
    this.clearLogs();

    if (this.config.exposeGlobal && typeof globalThis !== 'undefined') {
      delete (globalThis as Record<string, unknown>)[this.config.globalName ?? '__WALKLOOM__'];
    }
  }

  private logEvent(tourId: string, event: string, data: unknown): void {
    const entry: DevToolsEventLog = {
      event,
      data,
      timestamp: Date.now(),
      tourId,
    };

    this.eventLog.push(entry);

    if (this.config.logToConsole) {
      const level = this.getLogLevelForEvent(event);
      this.log(level, `[WalkLoom] ${event}`, data);
    }
  }

  private takeSnapshot(state: TourState): void {
    this.snapshots.push({ tourId: state.id, state: { ...state }, timestamp: Date.now() });
  }

  private getLogLevelForEvent(event: string): 'error' | 'warn' | 'info' | 'debug' {
    if (event.includes('error')) return 'error';
    if (event.includes('not-found')) return 'warn';
    if (event.startsWith('tour:')) return 'info';
    return 'debug';
  }

  private log(level: 'error' | 'warn' | 'info' | 'debug', ...args: unknown[]): void {
    if (!this.config.logToConsole) return;

    const levels = ['none', 'error', 'warn', 'info', 'debug'];
    const configLevel = levels.indexOf(this.config.logLevel ?? 'info');
    const msgLevel = levels.indexOf(level);

    if (msgLevel > configLevel) return;

    switch (level) {
      case 'error':
        console.error(...args);
        break;
      case 'warn':
        console.warn(...args);
        break;
      case 'info':
        console.info(...args);
        break;
      case 'debug':
        console.debug(...args);
        break;
    }
  }

  private exposeGlobals(): void {
    if (typeof globalThis === 'undefined') return;

    const name = this.config.globalName ?? '__WALKLOOM__';
    (globalThis as Record<string, unknown>)[name] = {
      devtools: this,
      getEngines: () => this.getEngines(),
      inspectTour: (id: string) => this.inspectTour(id),
      getTimeline: (id: string) => this.getTimeline(id),
      getEventLog: () => this.getEventLog(),
    };
  }
}

// ─── DevTools protocol (extension panel + in-page inspector) ───
export { DevToolsAgent, readThemeVars, setThemeVar } from './agent';
export type { AgentOptions, AgentBuilderOptions, BuilderModule } from './agent';
export type { PanelOptions } from './panel/index';
export { installHook, getHook, HOOK_NAME } from './hook';
export type { DevToolsHook } from './hook';
export { createChannel, windowTransport, DevToolsClient } from './transport';
export type { Transport } from './transport';
export * from './protocol';
export { RingBuffer } from './ring-buffer';
export { LogHistogram } from './histogram';
export { uniqueSelector, describeElement, isUnstableToken } from './selector';
export { toWire, wireElement } from './wire';
