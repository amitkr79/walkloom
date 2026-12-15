import type { WireElement } from './protocol';
import { describeElement, uniqueSelector } from './selector';

/**
 * Converts arbitrary event payloads into structured-clone-safe data.
 *
 * Payloads carry DOM nodes, functions, errors and cycles, none of which
 * survive `postMessage` (or would leak the page into the panel). Bounded by
 * depth, array length and string length so one huge payload cannot stall the
 * bridge.
 */
export interface WireLimits {
  depth?: number;
  arrayLength?: number;
  stringLength?: number;
}

export function wireElement(el: Element, withSelector = true): WireElement {
  const r = el.isConnected ? el.getBoundingClientRect() : null;
  return {
    $el: describeElement(el),
    selector: withSelector ? uniqueSelector(el) : null,
    rect: r ? { x: r.x, y: r.y, width: r.width, height: r.height } : null,
  };
}

export function toWire(value: unknown, limits: WireLimits = {}): unknown {
  const maxDepth = limits.depth ?? 6;
  const maxArray = limits.arrayLength ?? 200;
  const maxString = limits.stringLength ?? 2000;
  const seen = new WeakSet<object>();

  const walk = (v: unknown, depth: number): unknown => {
    if (v === null || typeof v === 'boolean' || typeof v === 'number') return v;
    if (typeof v === 'string') return v.length > maxString ? `${v.slice(0, maxString)}…` : v;
    if (typeof v === 'undefined') return undefined;
    if (typeof v === 'bigint') return `${v}n`;
    if (typeof v === 'function') return `[Function ${v.name || 'anonymous'}]`;
    if (typeof v === 'symbol') return v.toString();
    const obj = v as object;
    // Selectors are computed lazily by the panel when needed: building one
    // per element in every event would cost querySelectorAll calls per log line.
    if (typeof Element !== 'undefined' && obj instanceof Element) return wireElement(obj, false);
    if (typeof Node !== 'undefined' && obj instanceof Node) return `[${obj.nodeName}]`;
    if (typeof Event !== 'undefined' && obj instanceof Event) return `[Event ${obj.type}]`;
    if (obj instanceof Error) return { name: obj.name, message: obj.message };
    if (obj instanceof Date) return obj.toISOString();
    if (obj instanceof RegExp) return obj.toString();
    if (seen.has(obj)) return '[Circular]';
    if (depth >= maxDepth) return Array.isArray(obj) ? `[Array(${obj.length})]` : '[Object]';
    seen.add(obj);
    try {
      if (Array.isArray(obj)) {
        const out = obj.slice(0, maxArray).map((x) => walk(x, depth + 1));
        if (obj.length > maxArray) out.push(`… ${obj.length - maxArray} more`);
        return out;
      }
      if (obj instanceof Map) return walk(Object.fromEntries(obj), depth);
      if (obj instanceof Set) return walk([...obj], depth);
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(obj)) {
        const item = walk((obj as Record<string, unknown>)[key], depth + 1);
        if (item !== undefined) out[key] = item;
      }
      return out;
    } finally {
      seen.delete(obj);
    }
  };
  return walk(value, 0);
}
