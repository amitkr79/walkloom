/**
 * FNV-1a 32-bit hash with a MurmurHash3 fmix32 finalizer. The finalizer
 * spreads entropy into every bit; without it, keys that differ only at the end
 * (user-1, user-2, ...) cluster in the high bits used for bucketing.
 */
export function hash32(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** Uniform point in [0, 1) derived from `str`. */
export const unitHash = (str: string): number => hash32(str) / 0x1_0000_0000;
