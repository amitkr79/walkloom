import { getGlobalNonce } from '@walkloom/core';
import type { AnimationSpec } from '../packs/types';
import { solveSpring } from './spring';

const MOTION_STYLE_ID = 'walkloom-motion';
const DEFAULT_DURATION = 250;
const DEFAULT_EASING = 'cubic-bezier(0.4, 0, 0.2, 1)';

/** Compositor-only properties: guarantees zero layout reads or paint thrashing. */
export const COMPOSITOR_PROPS = new Set(['opacity', 'transform', 'translate', 'scale', 'rotate']);

interface SheetRecord {
  style: HTMLStyleElement;
  rules: Set<string>;
}

const SHEETS = new WeakMap<Node, SheetRecord>();

export function prefersReducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Sanitizes a CSS property value against structural injection. */
function cleanValue(val: unknown): string {
  return String(val)
    .replace(/[;{}<>]/g, '')
    .trim();
}

/** Deterministic FNV-1a 32-bit hash for deduplicating identical `@keyframes`. */
function hashKeyframes(body: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < body.length; i++) {
    h ^= body.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `wl-kf-${(h >>> 0).toString(36)}`;
}

/** Filters a WAAPI `Keyframe[]` down to compositor-only declarations. */
export function sanitizeKeyframes(keyframes: Keyframe[]): Keyframe[] {
  return keyframes.map((kf) => {
    const next: Keyframe = {};
    if (kf.offset !== undefined && kf.offset !== null) next.offset = kf.offset;
    if (kf.easing) next.easing = kf.easing;
    for (const [prop, val] of Object.entries(kf)) {
      if (COMPOSITOR_PROPS.has(prop) && val !== undefined && val !== null) {
        (next as Record<string, unknown>)[prop] = val;
      }
    }
    return next;
  });
}

function buildKeyframeBody(keyframes: Keyframe[]): string {
  const n = keyframes.length;
  if (n === 0) return '';

  const stops: string[] = [];
  for (let i = 0; i < n; i++) {
    const kf = keyframes[i]!;
    const pct =
      typeof kf.offset === 'number'
        ? Math.round(kf.offset * 1000) / 10
        : n === 1
          ? 100
          : Math.round((i / (n - 1)) * 1000) / 10;

    const decls: string[] = [];
    for (const [prop, val] of Object.entries(kf)) {
      if (!COMPOSITOR_PROPS.has(prop) || val === undefined || val === null) continue;
      decls.push(`${prop}:${cleanValue(val)}`);
    }
    if (kf.easing) decls.push(`animation-timing-function:${cleanValue(kf.easing)}`);
    if (decls.length > 0) stops.push(`${pct}%{${decls.join(';')}}`);
  }
  return stops.join('');
}

function targetRoot(node: Document | ShadowRoot): HTMLElement | ShadowRoot {
  return node instanceof ShadowRoot ? node : node.head;
}

/** Ensures a `@keyframes` rule exists in the single `<style id="walkloom-motion">` element. */
export function ensureKeyframes(
  keyframes: Keyframe[],
  root: Document | ShadowRoot = document,
  nonce?: string,
): string | null {
  const body = buildKeyframeBody(keyframes);
  if (!body) return null;

  const name = hashKeyframes(body);
  let record = SHEETS.get(root);
  if (record && !record.style.isConnected) {
    SHEETS.delete(root);
    record = undefined;
  }

  if (!record) {
    const existing = root.getElementById(MOTION_STYLE_ID);
    if (existing instanceof HTMLStyleElement) {
      // Re-adopting a sheet another UI instance (or a previous session) left
      // behind: seed the rule set from it, or identical names would be appended
      // again on every step.
      const names = existing.textContent?.match(/@keyframes\s+([\w-]+)/g) ?? [];
      record = {
        style: existing,
        rules: new Set(names.map((m) => m.replace(/@keyframes\s+/, ''))),
      };
    } else {
      // An element with our id that is not a <style> (a host-page collision)
      // would otherwise receive rules while detached, silently killing motion.
      existing?.remove();
      const style = document.createElement('style');
      style.id = MOTION_STYLE_ID;
      const cspNonce = nonce ?? getGlobalNonce();
      if (cspNonce) style.nonce = cspNonce;
      targetRoot(root).appendChild(style);
      record = { style, rules: new Set() };
    }
    SHEETS.set(root, record);
  }

  if (!record.rules.has(name)) {
    record.rules.add(name);
    const rule = `@keyframes ${name}{${body}}`;
    record.style.textContent = record.style.textContent
      ? `${record.style.textContent}\n${rule}`
      : rule;
  }

  return name;
}

export function removeMotionStyles(root: Document | ShadowRoot = document): void {
  root.getElementById(MOTION_STYLE_ID)?.remove();
  SHEETS.delete(root);
}

export interface ResolvedTiming {
  duration: number;
  easing: string;
  delay: number;
  iterations: number;
  fill: FillMode;
}

export function resolveTiming(spec: AnimationSpec): ResolvedTiming {
  const spring = spec.spring ? solveSpring(spec.spring) : null;
  return {
    duration: spec.duration ?? spring?.duration ?? DEFAULT_DURATION,
    easing: spec.easing ?? spring?.easing ?? DEFAULT_EASING,
    delay: spec.delay ?? 0,
    iterations: spec.iterations ?? 1,
    fill: spec.fill ?? 'both',
  };
}

export interface CompiledAnimation {
  animation: string;
  maxDuration: number;
  finite: boolean;
}

/** Compiles one or more `AnimationSpec`s into a CSS `animation` shorthand list. */
export function compileAnimation(
  specs: AnimationSpec | AnimationSpec[],
  root: Document | ShadowRoot = document,
  nonce?: string,
  forceFill?: FillMode,
): CompiledAnimation {
  const list = Array.isArray(specs) ? specs : [specs];
  const segments: string[] = [];
  let maxDuration = 0;
  let finite = true;

  for (const spec of list) {
    const name = ensureKeyframes(spec.keyframes, root, nonce);
    if (!name) continue;
    const t = resolveTiming(spec);
    const iter = t.iterations === Infinity ? 'infinite' : String(t.iterations);
    if (t.iterations === Infinity) finite = false;
    else maxDuration = Math.max(maxDuration, t.delay + t.duration * t.iterations);
    const fill = forceFill ?? t.fill;
    segments.push(`${name} ${t.duration}ms ${t.easing} ${t.delay}ms ${iter} ${fill}`);
  }

  return { animation: segments.join(', '), maxDuration, finite };
}
