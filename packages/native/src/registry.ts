import type { RefObject } from 'react';

const SCOPE_SEP = '::';

/** Formats a scoped target identifier (`"screen::target"`). */
export function scopedTargetKey(scope: string, name: string): string {
  return `${scope}${SCOPE_SEP}${name}`;
}

/** Splits `"screen::target"` into `{ scope, name }`. Unscoped names return `scope: undefined`. */
export function parseScopedTargetKey(raw: string): { scope?: string; name: string } {
  const idx = raw.indexOf(SCOPE_SEP);
  if (idx === -1) return { name: raw };
  return { scope: raw.slice(0, idx), name: raw.slice(idx + SCOPE_SEP.length) };
}

/**
 * Registry of React Native view refs keyed by tour-target name, with optional
 * screen scoping so two screens can both register `"save-btn"` without colliding.
 *
 * Resolution order for `get(name, explicitScope)`:
 * 1. If `name` already contains `"scope::target"`, look up that exact scope.
 * 2. If `explicitScope` is given, look up that scope.
 * 3. Otherwise check `activeScope` (if set via `setActiveScope`).
 * 4. Finally fall back to the unscoped (global) bucket.
 */
export class ViewRegistry {
  private globalViews = new Map<string, RefObject<unknown>>();
  private scopedViews = new Map<string, Map<string, RefObject<unknown>>>();
  private activeScope: string | undefined;
  private listeners = new Set<() => void>();

  setActiveScope(scope: string | undefined): void {
    if (this.activeScope === scope) return;
    this.activeScope = scope;
    this.emit();
  }

  getActiveScope(): string | undefined {
    return this.activeScope;
  }

  getScopes(): string[] {
    return Array.from(this.scopedViews.keys());
  }

  register(name: string, ref: RefObject<unknown>, scope?: string): void {
    const targetScope = scope;
    if (targetScope) {
      let bucket = this.scopedViews.get(targetScope);
      if (!bucket) {
        bucket = new Map();
        this.scopedViews.set(targetScope, bucket);
      }
      bucket.set(name, ref);
    } else {
      this.globalViews.set(name, ref);
    }
    this.emit();
  }

  unregister(name: string, ref: RefObject<unknown>, scope?: string): void {
    if (scope) {
      const bucket = this.scopedViews.get(scope);
      if (!bucket || bucket.get(name) !== ref) return;
      bucket.delete(name);
      if (bucket.size === 0) this.scopedViews.delete(scope);
      this.emit();
      return;
    }

    if (this.globalViews.get(name) !== ref) return;
    this.globalViews.delete(name);
    this.emit();
  }

  clearScope(scope: string): void {
    if (this.scopedViews.delete(scope)) {
      this.emit();
    }
  }

  get(name: string, scope?: string): RefObject<unknown> | undefined {
    const parsed = parseScopedTargetKey(name);
    if (parsed.scope !== undefined) {
      return this.scopedViews.get(parsed.scope)?.get(parsed.name);
    }

    const effectiveScope = scope ?? this.activeScope;
    if (effectiveScope) {
      const scoped = this.scopedViews.get(effectiveScope)?.get(name);
      if (scoped) return scoped;
    }

    return this.globalViews.get(name);
  }

  has(name: string, scope?: string): boolean {
    const ref = this.get(name, scope);
    return ref != null && ref.current != null;
  }

  /** Returns all currently registered target names for a scope (or active + global). */
  getTargetNames(scope?: string): string[] {
    const names = new Set<string>(this.globalViews.keys());
    const effectiveScope = scope ?? this.activeScope;
    if (effectiveScope) {
      for (const key of this.scopedViews.get(effectiveScope)?.keys() ?? []) {
        names.add(key);
      }
    }
    return Array.from(names);
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    for (const l of this.listeners) l();
  }
}
