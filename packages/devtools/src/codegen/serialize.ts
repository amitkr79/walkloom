/**
 * Deterministic, injection-safe JavaScript literal serializer.
 *
 * `JSON.stringify` is not enough for generated source: it cannot express
 * `Infinity`, `NaN` or RegExps, quotes every key, and a string containing
 * `</script` would close the surrounding `<script>` block of a Vue or Svelte
 * component. This walks the value once (O(n) in its size), keeps key order
 * stable, and reports — rather than silently drops — anything that cannot be
 * written as source (functions, DOM nodes, cycles).
 */

export interface SerializeOptions {
  /** Spaces per level (default 2). */
  indent?: number;
  /** Collapse arrays/objects onto one line when they fit (default 80 columns). */
  maxLineLength?: number;
  /** Path of `value` inside a larger structure, used in `skipped` reports. */
  path?: string;
}

export interface SerializeResult {
  code: string;
  /** Paths that were left out, with the reason, e.g. `steps[2].onShow: function`. */
  skipped: string[];
}

const IDENT = /^[A-Za-z_$][\w$]*$/;
/** Reserved words are valid unquoted property names in ES5+, but quoting is clearer. */
const RESERVED = new Set(['__proto__', 'constructor', 'prototype']);

/** U+2028/U+2029, written as escapes so no raw separator lives in this file. */
const LS = /\u2028/g;
const PS = /\u2029/g;

/** A JS string literal that is safe inside HTML `<script>` blocks. */
export function stringLiteral(value: string): string {
  return (
    JSON.stringify(value)
      // `</script` and `<!--` would end/alter an inline script block.
      .replace(/<\/(script)/gi, '<\\/$1')
      .replace(/<!-{2}/g, '<\\!--')
      // Valid in JSON and ES2019+, but older tooling chokes on raw separators.
      .replace(LS, '\\u2028')
      .replace(PS, '\\u2029')
  );
}

export function propertyKey(key: string): string {
  return IDENT.test(key) && !RESERVED.has(key) ? key : stringLiteral(key);
}

function pathJoin(path: string, key: string | number): string {
  if (typeof key === 'number') return `${path}[${key}]`;
  if (!IDENT.test(key)) return `${path}[${stringLiteral(key)}]`;
  return path ? `${path}.${key}` : key;
}

function isPlainObject(value: object): boolean {
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function serialize(value: unknown, options: SerializeOptions = {}): SerializeResult {
  const unit = ' '.repeat(options.indent ?? 2);
  const maxLine = options.maxLineLength ?? 80;
  const skipped: string[] = [];
  const stack = new Set<object>();

  /** Returns `undefined` when the value cannot be represented (caller omits it). */
  const write = (v: unknown, path: string, depth: number): string | undefined => {
    switch (typeof v) {
      case 'string':
        return stringLiteral(v);
      case 'number':
        if (Number.isNaN(v)) return 'NaN';
        if (!Number.isFinite(v)) return v > 0 ? 'Infinity' : '-Infinity';
        return Object.is(v, -0) ? '-0' : String(v);
      case 'boolean':
        return String(v);
      case 'bigint':
        return `${v}n`;
      case 'undefined':
        return undefined;
      case 'function':
      case 'symbol':
        skipped.push(`${path || '(root)'}: ${typeof v}`);
        return undefined;
    }
    if (v === null) return 'null';
    const obj = v as object;
    if (obj instanceof RegExp) return obj.toString();
    if (obj instanceof Date) return `new Date(${stringLiteral(obj.toISOString())})`;
    if (typeof Node !== 'undefined' && obj instanceof Node) {
      skipped.push(`${path || '(root)'}: DOM node`);
      return undefined;
    }
    if (stack.has(obj)) {
      skipped.push(`${path || '(root)'}: circular reference`);
      return undefined;
    }

    stack.add(obj);
    try {
      const pad = unit.repeat(depth + 1);
      const close = unit.repeat(depth);
      if (Array.isArray(obj)) {
        // Holes and unrepresentable items become `undefined` so indices are kept.
        const items = obj.map(
          (item, i) => write(item, pathJoin(path, i), depth + 1) ?? 'undefined',
        );
        return layout('[', ']', items, pad, close, depth);
      }
      if (!isPlainObject(obj) && !(obj instanceof Map)) {
        skipped.push(`${path || '(root)'}: ${obj.constructor?.name ?? 'object'} instance`);
        return undefined;
      }
      const entries = obj instanceof Map ? [...obj.entries()] : Object.entries(obj);
      const parts: string[] = [];
      for (const [key, item] of entries) {
        const k = String(key);
        const code = write(item, pathJoin(path, k), depth + 1);
        if (code !== undefined) parts.push(`${propertyKey(k)}: ${code}`);
      }
      return layout('{', '}', parts, pad, close, depth, true);
    } finally {
      stack.delete(obj);
    }
  };

  const layout = (
    open: string,
    end: string,
    parts: string[],
    pad: string,
    close: string,
    depth: number,
    spaced = false,
  ): string => {
    if (parts.length === 0) return open + end;
    const inline = spaced
      ? `${open} ${parts.join(', ')} ${end}`
      : `${open}${parts.join(', ')}${end}`;
    if (!inline.includes('\n') && inline.length + depth * unit.length <= maxLine) return inline;
    return `${open}\n${parts.map((p) => pad + p).join(',\n')},\n${close}${end}`;
  };

  return { code: write(value, options.path ?? '', 0) ?? 'undefined', skipped };
}
