import { afterEach, describe, expect, it } from 'vitest';
import { setGlobalNonce } from '@walkloom/core';
import { injectBaseStyles, removeBaseStyles } from '../styles/base';

describe('global CSP nonce', () => {
  afterEach(() => {
    setGlobalNonce(undefined);
    removeBaseStyles();
  });

  it('applies setGlobalNonce to injected styles when no nonce option is given', () => {
    setGlobalNonce('n-global');
    expect(injectBaseStyles().nonce).toBe('n-global');
  });

  it('prefers an explicit nonce option over the global one', () => {
    setGlobalNonce('n-global');
    expect(injectBaseStyles(document.head, 'n-local').nonce).toBe('n-local');
  });
});
