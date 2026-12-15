import type { CodegenTarget } from './codegen';

/**
 * DevTools wire protocol. Versioned so an older extension and a newer page
 * (or the reverse) detect the mismatch instead of misreading messages.
 */
export const PROTOCOL_VERSION = 1;
export const AGENT_SOURCE = 'walkloom-devtools-agent';
export const PANEL_SOURCE = 'walkloom-devtools-panel';

/** A DOM element as it crosses the wire: never the node itself. */
export interface WireElement {
  $el: string; // short description, e.g. `button#save.primary`
  selector: string | null; // a unique CSS selector, when one can be built
  rect: { x: number; y: number; width: number; height: number } | null;
}

export interface TourSummary {
  id: string;
  status: string;
  currentStepIndex: number;
  totalSteps: number;
}

export interface WireStep {
  id: string;
  index: number;
  status: string;
  title?: string;
  type?: string;
  target: unknown;
  targetMethod: string | null;
  element: WireElement | null;
}

export interface WireTourState extends TourSummary {
  steps: WireStep[];
  startedAt: number | null;
  completedAt: number | null;
  breakpoints: string[];
  pausedAtBreakpoint: string | null;
  warnings?: string[];
}

export interface WireEvent {
  seq: number;
  tourId: string;
  event: string;
  data: unknown;
  time: number;
}

export interface TargetReport {
  /** Which resolution method won, and the element it found. */
  winner: { method: string; element: WireElement } | null;
  /** How many elements each method matches (more than one means ambiguity). */
  candidates: Array<{ method: string; count: number }>;
  /** Highlight boxes drawn on the page. */
  highlighted: number;
}

export interface StepProfile {
  stepId: string;
  /** Time from `step:before-show` to `step:show` (resolve + scroll + render), ms. */
  show: { count: number; mean: number; min: number; p50: number; p95: number; max: number };
  /** Time the user spent on the step, ms. */
  dwell: { count: number; mean: number; min: number; p50: number; p95: number; max: number };
  targetMisses: number;
}

export interface TourProfile {
  tourId: string;
  steps: StepProfile[];
  memory: { usedJSHeapSize: number; totalJSHeapSize: number } | null;
}

export type ControlAction =
  'start' | 'next' | 'prev' | 'goTo' | 'pause' | 'resume' | 'skip' | 'stop' | 'stepOver';

/** Every command the panel can send, with its arguments and result. */
export interface Commands {
  hello: {
    args: Record<string, never>;
    /** `builder`: this page can open the visual builder (see AgentOptions.loadBuilder). */
    result: { version: number; tours: TourSummary[]; builder: boolean };
  };
  listTours: { args: Record<string, never>; result: TourSummary[] };
  getState: { args: { tourId: string }; result: WireTourState | null };
  getEvents: {
    args: { afterSeq: number; limit?: number };
    result: { events: WireEvent[]; seq: number; dropped: boolean };
  };
  control: { args: { tourId: string; action: ControlAction; index?: number }; result: boolean };
  setBreakpoints: { args: { tourId: string; stepIds: string[] }; result: string[] };
  inspectTarget: { args: { target: unknown; highlight?: boolean }; result: TargetReport };
  clearHighlight: { args: Record<string, never>; result: true };
  getTheme: { args: Record<string, never>; result: Array<{ name: string; value: string }> };
  setThemeVar: { args: { name: string; value: string | null }; result: true };
  getProfile: { args: { tourId: string }; result: TourProfile | null };
  exportConfig: {
    args: { tourId: string; to: CodegenTarget; typescript?: boolean };
    result: { code: string; filename: string; warnings: string[] } | null;
  };
  /**
   * Opens the visual builder *in the inspected page*, seeded with that tour.
   * The agent owns it, so a panel that lives elsewhere (the extension's
   * DevTools pane) still edits the real page rather than its own document.
   */
  openBuilder: { args: { tourId?: string }; result: BuilderState };
  closeBuilder: { args: Record<string, never>; result: BuilderState };
}

export interface BuilderState {
  open: boolean;
}

export type CommandName = keyof Commands;

export type Topic = 'tours' | 'events' | 'paused' | 'builder';

interface Envelope {
  source: typeof AGENT_SOURCE | typeof PANEL_SOURCE;
  v: number;
}

export interface RequestMessage extends Envelope {
  kind: 'request';
  id: number;
  cmd: CommandName;
  args: unknown;
}

export interface ResponseMessage extends Envelope {
  kind: 'response';
  id: number;
  ok: boolean;
  result?: unknown;
  error?: string;
}

export interface PushMessage extends Envelope {
  kind: 'push';
  topic: Topic;
  data: unknown;
}

export type Message = RequestMessage | ResponseMessage | PushMessage;

export function isMessage(value: unknown, from: Envelope['source']): value is Message {
  if (!value || typeof value !== 'object') return false;
  const m = value as Partial<Message>;
  return m.source === from && typeof m.v === 'number' && typeof m.kind === 'string';
}
