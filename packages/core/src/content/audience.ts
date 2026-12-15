import { cyrb53 } from './hash';

/**
 * Audience rules are JSON, so non-developers can edit them in a CMS. They are compiled once into
 * closures (no interpretation per evaluation), with membership lists turned into Sets, regexes
 * built once and cheap tests reordered ahead of expensive ones.
 */
export type AudienceRule =
  | { all: AudienceRule[] }
  | { any: AudienceRule[] }
  | { not: AudienceRule }
  | { attr: string; op: AudienceOp; value?: unknown }
  | {
      /** Percentage of users (0–100), chosen by a stable hash: raising it only ever adds users. */
      rollout: number;
      /** Attribute that identifies a user (default `user.id`). */
      by?: string;
      /** Bucketing seed (default: the tour id), so tours roll out to independent groups. */
      seed?: string;
    };

export type AudienceOp =
  | 'eq'
  | 'neq'
  | 'in'
  | 'nin'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'contains'
  | 'startsWith'
  | 'endsWith'
  | 'matches'
  | 'exists'
  | 'before'
  | 'after';

/** Whatever you know about the viewer, e.g. `{ user: { id, plan, signedUpAt }, app: { version } }`. */
export type AudienceContext = Record<string, unknown>;
export type AudiencePredicate = (context: AudienceContext) => boolean;

export class AudienceRuleError extends Error {
  override name = 'AudienceRuleError';
}

const MAX_DEPTH = 32;
const MAX_NODES = 2000;
const MAX_PATTERN = 256;

interface Compiled {
  test: AudiencePredicate;
  /** Rough relative cost, used to evaluate cheap children first. */
  cost: number;
}

function getter(path: string): (ctx: AudienceContext) => unknown {
  if (typeof path !== 'string' || !path) throw new AudienceRuleError('"attr" must be a path');
  const parts = path.split('.');
  return (ctx) => {
    let v: unknown = ctx;
    for (const p of parts) {
      if (v === null || typeof v !== 'object') return undefined;
      v = (v as Record<string, unknown>)[p];
    }
    return v;
  };
}

const toTime = (v: unknown): number =>
  v instanceof Date
    ? v.getTime()
    : typeof v === 'number'
      ? v
      : typeof v === 'string'
        ? Date.parse(v)
        : NaN;

function compare(op: AudienceOp, value: unknown): (actual: unknown) => boolean {
  switch (op) {
    case 'eq':
      return (a) => a === value;
    case 'neq':
      return (a) => a !== value;
    case 'in':
    case 'nin': {
      if (!Array.isArray(value)) throw new AudienceRuleError(`"${op}" needs an array value`);
      const set = new Set(value);
      return op === 'in' ? (a) => set.has(a) : (a) => !set.has(a);
    }
    case 'gt':
    case 'gte':
    case 'lt':
    case 'lte': {
      if (typeof value !== 'number' || Number.isNaN(value))
        throw new AudienceRuleError(`"${op}" needs a number value`);
      const n = value;
      if (op === 'gt') return (a) => typeof a === 'number' && a > n;
      if (op === 'gte') return (a) => typeof a === 'number' && a >= n;
      if (op === 'lt') return (a) => typeof a === 'number' && a < n;
      return (a) => typeof a === 'number' && a <= n;
    }
    case 'before':
    case 'after': {
      const t = toTime(value);
      if (Number.isNaN(t)) throw new AudienceRuleError(`"${op}" needs a date value`);
      return op === 'before' ? (a) => toTime(a) < t : (a) => toTime(a) > t;
    }
    case 'contains':
      return (a) =>
        typeof a === 'string'
          ? typeof value === 'string' && a.includes(value)
          : Array.isArray(a) && a.includes(value);
    case 'startsWith':
    case 'endsWith': {
      if (typeof value !== 'string') throw new AudienceRuleError(`"${op}" needs a string value`);
      return op === 'startsWith'
        ? (a) => typeof a === 'string' && a.startsWith(value)
        : (a) => typeof a === 'string' && a.endsWith(value);
    }
    case 'matches': {
      if (typeof value !== 'string' || value.length > MAX_PATTERN)
        throw new AudienceRuleError(
          `"matches" needs a pattern of at most ${MAX_PATTERN} characters`,
        );
      let re: RegExp;
      try {
        re = new RegExp(value);
      } catch {
        throw new AudienceRuleError(`Invalid pattern ${JSON.stringify(value)}`);
      }
      // Bound the input too: long strings are where catastrophic backtracking hurts.
      return (a) => typeof a === 'string' && a.length <= 4096 && re.test(a);
    }
    case 'exists':
      return (a) => a !== undefined && a !== null;
    default:
      throw new AudienceRuleError(`Unknown operator "${String(op)}"`);
  }
}

/** Compiles an audience rule. Throws `AudienceRuleError` on malformed rules. */
export function compileAudience(rule: AudienceRule, tourId = ''): AudiencePredicate {
  let nodes = 0;
  const visit = (r: AudienceRule, depth: number): Compiled => {
    if (++nodes > MAX_NODES) throw new AudienceRuleError(`Rule has more than ${MAX_NODES} nodes`);
    if (depth > MAX_DEPTH) throw new AudienceRuleError(`Rule is nested deeper than ${MAX_DEPTH}`);
    if (!r || typeof r !== 'object' || Array.isArray(r))
      throw new AudienceRuleError('Rule must be an object');

    if ('all' in r || 'any' in r) {
      const list = 'all' in r ? r.all : r.any;
      if (!Array.isArray(list)) throw new AudienceRuleError('"all"/"any" need an array');
      // Pure predicates commute, so evaluating cheap ones first only changes speed, not results.
      const kids = list.map((k) => visit(k, depth + 1)).sort((a, b) => a.cost - b.cost);
      const tests = kids.map((k) => k.test);
      const cost = kids.reduce((s, k) => s + k.cost, 0) || 1;
      return 'all' in r
        ? { cost, test: (ctx) => tests.every((t) => t(ctx)) }
        : { cost, test: (ctx) => tests.some((t) => t(ctx)) };
    }
    if ('not' in r) {
      const inner = visit(r.not, depth + 1);
      return { cost: inner.cost, test: (ctx) => !inner.test(ctx) };
    }
    if ('rollout' in r) {
      const pct = r.rollout;
      if (typeof pct !== 'number' || !(pct >= 0 && pct <= 100))
        throw new AudienceRuleError('"rollout" must be a number from 0 to 100');
      const get = getter(r.by ?? 'user.id');
      const threshold = Math.round(pct * 100); // basis points over 10,000 buckets
      const seed = `${r.seed ?? tourId}:`;
      return {
        cost: 4,
        test: (ctx) => {
          const id = get(ctx);
          if (typeof id !== 'string' && typeof id !== 'number') return false;
          return cyrb53(seed + String(id)) % 10000 < threshold;
        },
      };
    }
    if ('attr' in r) {
      const get = getter(r.attr);
      const test = compare(r.op, r.value);
      return { cost: r.op === 'matches' ? 8 : 1, test: (ctx) => test(get(ctx)) };
    }
    throw new AudienceRuleError('Rule needs one of all, any, not, attr or rollout');
  };
  return visit(rule, 0).test;
}
