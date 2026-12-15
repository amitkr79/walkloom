import type { StepConfig, WalkLoomConfig } from '@walkloom/core';

/**
 * Builder document and its history.
 *
 * The document is immutable: every edit returns a new object that shares all
 * untouched steps with the previous one (structural sharing). An undo entry is
 * therefore just a reference to an earlier document — O(1) memory per edit
 * beyond what actually changed — and undo/redo are O(1) pointer moves. Rapid
 * edits to the same field (typing) coalesce into one entry so undo jumps
 * between meaningful states instead of single characters.
 */
export interface BuilderStep extends StepConfig {
  id: string;
}

export interface BuilderDoc {
  id: string;
  steps: BuilderStep[];
  /** Everything else from the tour config, carried through untouched. */
  rest: Omit<WalkLoomConfig, 'id' | 'steps'>;
}

let counter = 0;
/** Short, collision-resistant step id: counter + random suffix. */
export function newStepId(): string {
  counter = (counter + 1) % 1_000_000;
  return `step-${counter.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export function docFromConfig(config: WalkLoomConfig): BuilderDoc {
  const { id, steps, ...rest } = config;
  const seen = new Set<string>();
  return {
    id: id ?? 'tour',
    rest,
    steps: (steps ?? []).map((s) => {
      // Ids must be unique for selection, breakpoints and branching.
      let stepId = s.id && !seen.has(s.id) ? s.id : newStepId();
      while (seen.has(stepId)) stepId = newStepId();
      seen.add(stepId);
      return { ...s, id: stepId };
    }),
  };
}

export function configFromDoc(doc: BuilderDoc): WalkLoomConfig {
  return { id: doc.id, steps: doc.steps, ...doc.rest };
}

// ─── Pure edits (each returns a new doc, sharing unchanged steps) ───

export function updateStep(doc: BuilderDoc, id: string, patch: Partial<StepConfig>): BuilderDoc {
  let changed = false;
  const steps = doc.steps.map((s) => {
    if (s.id !== id) return s;
    changed = true;
    const next = { ...s, ...patch, id };
    // `undefined` in a patch removes the key, so exports stay clean.
    for (const k of Object.keys(patch) as Array<keyof StepConfig>) {
      if (patch[k] === undefined) delete next[k];
    }
    return next;
  });
  return changed ? { ...doc, steps } : doc;
}

export function insertStep(
  doc: BuilderDoc,
  step: Partial<StepConfig>,
  index = doc.steps.length,
): BuilderDoc {
  const steps = doc.steps.slice();
  steps.splice(Math.max(0, Math.min(index, steps.length)), 0, {
    title: 'New step',
    ...step,
    id: newStepId(),
  });
  return { ...doc, steps };
}

export function removeStep(doc: BuilderDoc, id: string): BuilderDoc {
  const steps = doc.steps.filter((s) => s.id !== id);
  return steps.length === doc.steps.length ? doc : { ...doc, steps };
}

export function moveStep(doc: BuilderDoc, id: string, toIndex: number): BuilderDoc {
  const from = doc.steps.findIndex((s) => s.id === id);
  if (from < 0) return doc;
  const to = Math.max(0, Math.min(toIndex, doc.steps.length - 1));
  if (from === to) return doc;
  const steps = doc.steps.slice();
  const [step] = steps.splice(from, 1);
  steps.splice(to, 0, step!);
  return { ...doc, steps };
}

export function renameTour(doc: BuilderDoc, id: string): BuilderDoc {
  return id === doc.id ? doc : { ...doc, id };
}

// ─── Store with history ─────────────────────────────────

export interface BuilderStore {
  readonly doc: BuilderDoc;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  /**
   * Applies an edit. Edits sharing a `coalesceKey` within `coalesceMs` merge
   * into one undo entry (e.g. keystrokes in one field).
   */
  apply(edit: (doc: BuilderDoc) => BuilderDoc, coalesceKey?: string): void;
  /** Replaces the document (import); undoable. */
  replace(doc: BuilderDoc): void;
  undo(): void;
  redo(): void;
  subscribe(listener: (doc: BuilderDoc) => void): () => void;
}

export function createStore(
  initial: BuilderDoc,
  options: { limit?: number; coalesceMs?: number; now?: () => number } = {},
): BuilderStore {
  const limit = options.limit ?? 200;
  const coalesceMs = options.coalesceMs ?? 800;
  const now = options.now ?? Date.now;
  let doc = initial;
  let past: BuilderDoc[] = [];
  let future: BuilderDoc[] = [];
  let lastKey: string | undefined;
  let lastAt = 0;
  const listeners = new Set<(d: BuilderDoc) => void>();
  const emit = () => {
    for (const l of listeners) l(doc);
  };

  const commit = (next: BuilderDoc, key?: string) => {
    if (next === doc) return; // no-op edits never create history
    const t = now();
    const coalesce = key !== undefined && key === lastKey && t - lastAt < coalesceMs;
    if (!coalesce) {
      past.push(doc);
      // Drop the oldest entries past the limit; structural sharing keeps the rest cheap.
      if (past.length > limit) past = past.slice(past.length - limit);
    }
    future = [];
    doc = next;
    lastKey = key;
    lastAt = t;
    emit();
  };

  return {
    get doc() {
      return doc;
    },
    get canUndo() {
      return past.length > 0;
    },
    get canRedo() {
      return future.length > 0;
    },
    apply: (edit, key) => commit(edit(doc), key),
    replace: (next) => commit(next),
    undo() {
      const prev = past.pop();
      if (!prev) return;
      future.push(doc);
      doc = prev;
      lastKey = undefined;
      emit();
    },
    redo() {
      const next = future.pop();
      if (!next) return;
      past.push(doc);
      doc = next;
      lastKey = undefined;
      emit();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
