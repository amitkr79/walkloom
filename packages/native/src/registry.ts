import type { RefObject } from 'react';

/**
 * Registry of React Native view refs keyed by tour-target name.
 *
 * The native platform adapter uses this to resolve step targets: when the
 * engine asks "is there a view called 'submit-button'?", the registry checks
 * whether a ref is registered under that name and whether it is still mounted.
 */
export class ViewRegistry {
  private views = new Map<string, RefObject<unknown>>();
  private listeners = new Set<() => void>();

  register(name: string, ref: RefObject<unknown>): void {
    this.views.set(name, ref);
    this.emit();
  }

  unregister(name: string, ref: RefObject<unknown>): void {
    if (this.views.get(name) !== ref) return;
    this.views.delete(name);
    this.emit();
  }

  get(name: string): RefObject<unknown> | undefined {
    return this.views.get(name);
  }

  has(name: string): boolean {
    const ref = this.views.get(name);
    return ref != null && ref.current != null;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    for (const l of this.listeners) l();
  }
}
