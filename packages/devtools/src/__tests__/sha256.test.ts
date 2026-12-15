import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { sha256 } from '../review/sha256';

describe('sha256', () => {
  it('matches the FIPS test vectors and Node across block boundaries and Unicode', () => {
    expect(sha256('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    for (const n of [55, 56, 63, 64, 65, 119, 120, 1000]) {
      const s = 'é✓'.repeat(n).slice(0, n);
      expect(sha256(s), String(n)).toBe(createHash('sha256').update(s, 'utf8').digest('hex'));
    }
  });
});
