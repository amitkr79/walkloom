import { describe, it, expect, afterEach } from 'vitest';
import {
  resolveTarget,
  waitForTarget,
  setAITargetResolver,
  WalkLoomTargetError,
} from '../targeting/resolver';

afterEach(() => {
  document.body.innerHTML = '';
  setAITargetResolver(null);
});

describe('resolveTarget', () => {
  it('treats a string as a data-tour value', () => {
    document.body.innerHTML = '<button data-tour="save">Save</button>';
    expect(resolveTarget('save')?.method).toBe('tour');
  });

  it('follows the default order and falls through missing methods', () => {
    document.body.innerHTML = '<button data-testid="go">Go</button>';
    const r = resolveTarget({ tour: 'absent', testId: 'go' });
    expect(r?.method).toBe('testId');
  });

  it('respects a custom resolution order', () => {
    document.body.innerHTML = '<div data-tour="x" id="x">X</div>';
    expect(
      resolveTarget({ tour: 'x', selector: '#x', resolutionOrder: ['selector', 'tour'] })?.method,
    ).toBe('selector');
  });

  it('matches direct text content case-insensitively', () => {
    document.body.innerHTML = '<section><button>Create Project</button></section>';
    expect(resolveTarget({ text: 'create project' })?.element.tagName).toBe('BUTTON');
  });

  it('ignores hidden elements', () => {
    document.body.innerHTML = '<div data-tour="h" style="display:none">h</div>';
    expect(resolveTarget('h')).toBeNull();
  });
});

describe('waitForTarget', () => {
  it('resolves when the element is added later', async () => {
    const pending = waitForTarget('late', { timeout: 1000, interval: 20 });
    setTimeout(() => {
      document.body.innerHTML = '<div data-tour="late">late</div>';
    }, 30);
    await expect(pending).resolves.toMatchObject({ method: 'tour' });
  });

  it('rejects with a helpful error after the timeout', async () => {
    const err = await waitForTarget('never', { timeout: 50, interval: 10 }).catch((e) => e);
    expect(err).toBeInstanceOf(WalkLoomTargetError);
    expect(err.message).toContain('data-tour="never"');
  });

  it('uses the registered AI resolver for aiTarget queries', async () => {
    const el = document.createElement('button');
    document.body.appendChild(el);
    let seen = '';
    setAITargetResolver(async (query) => {
      seen = query;
      return el;
    });
    const r = await waitForTarget({ aiTarget: 'the save button' }, { timeout: 500 });
    expect(seen).toBe('the save button');
    expect(r).toEqual({ element: el, method: 'ai' });
  });

  it('aborts the AI request once the DOM resolves first', async () => {
    let signal: AbortSignal | undefined;
    setAITargetResolver((_q, s) => {
      signal = s;
      return new Promise(() => {});
    });
    const pending = waitForTarget({ tour: 'dom', aiTarget: 'x' }, { timeout: 1000, interval: 10 });
    document.body.innerHTML = '<div data-tour="dom">d</div>';
    await pending;
    expect(signal?.aborted).toBe(true);
  });
});

describe('resolveTarget robustness', () => {
  it('handles quotes and special characters in attribute values', () => {
    const el = document.createElement('div');
    el.setAttribute('data-tour', 'say "hi" [now]');
    document.body.appendChild(el);
    expect(resolveTarget('say "hi" [now]')?.element).toBe(el);
  });

  it('returns null for an invalid selector instead of throwing', () => {
    expect(() => resolveTarget({ selector: 'div[[' })).not.toThrow();
    expect(resolveTarget({ selector: 'div[[' })).toBeNull();
  });
});
