import { describe, it, expect, vi, afterEach } from 'vitest';
import { KeyboardManager, type KeyboardConfig } from '../keyboard/keyboard';

function press(target: EventTarget, key: string, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}

describe('KeyboardManager', () => {
  const kb = new KeyboardManager({ escapeToClose: true, arrowNavigation: true });
  const callbacks = { onNext: vi.fn(), onPrev: vi.fn(), onClose: vi.fn() };

  afterEach(() => {
    kb.detach();
    document.body.innerHTML = '';
    vi.clearAllMocks();
  });

  it('maps arrows and Escape to navigation', () => {
    kb.attach(callbacks);
    press(document.body, 'ArrowRight');
    press(document.body, 'ArrowLeft');
    press(document.body, 'Escape');
    expect(callbacks.onNext).toHaveBeenCalledOnce();
    expect(callbacks.onPrev).toHaveBeenCalledOnce();
    expect(callbacks.onClose).toHaveBeenCalledOnce();
  });

  it('does not hijack arrow keys while typing', () => {
    kb.attach(callbacks);
    const input = document.createElement('input');
    document.body.appendChild(input);
    const event = press(input, 'ArrowLeft');
    expect(callbacks.onPrev).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
    press(input, 'Escape');
    expect(callbacks.onClose).toHaveBeenCalledOnce();
  });

  it('ignores modified keys and IME composition', () => {
    kb.attach(callbacks);
    press(document.body, 'ArrowRight', { ctrlKey: true });
    press(document.body, 'ArrowRight', { isComposing: true });
    expect(callbacks.onNext).not.toHaveBeenCalled();
  });

  it('stops listening after detach', () => {
    kb.attach(callbacks);
    kb.detach();
    press(document.body, 'ArrowRight');
    expect(callbacks.onNext).not.toHaveBeenCalled();
  });
});

describe('custom keyboard shortcuts', () => {
  const callbacks = { onNext: vi.fn(), onPrev: vi.fn(), onClose: vi.fn() };
  let kb: KeyboardManager;

  afterEach(() => {
    kb.detach();
    document.body.innerHTML = '';
    vi.clearAllMocks();
  });

  function attach(shortcuts: KeyboardConfig['shortcuts']) {
    kb = new KeyboardManager({ shortcuts });
    kb.attach(callbacks);
  }

  it('replaces the defaults per action and keeps the others', () => {
    attach({ next: ['n'] });
    press(document.body, 'ArrowRight');
    press(document.body, 'n');
    press(document.body, 'ArrowLeft');
    expect(callbacks.onNext).toHaveBeenCalledOnce();
    expect(callbacks.onPrev).toHaveBeenCalledOnce();
  });

  it('matches modifiers exactly', () => {
    attach({ close: ['Shift+Q'], next: ['Ctrl+ArrowRight'] });
    press(document.body, 'q');
    press(document.body, 'ArrowRight');
    expect(callbacks.onClose).not.toHaveBeenCalled();
    expect(callbacks.onNext).not.toHaveBeenCalled();
    press(document.body, 'Q', { shiftKey: true });
    press(document.body, 'ArrowRight', { ctrlKey: true });
    expect(callbacks.onClose).toHaveBeenCalledOnce();
    expect(callbacks.onNext).toHaveBeenCalledOnce();
  });

  it('does not require Shift for symbols that need it, and parses "+" as a key', () => {
    attach({ next: ['?'], prev: ['Shift++'] });
    press(document.body, '?', { shiftKey: true });
    press(document.body, '+', { shiftKey: true });
    expect(callbacks.onNext).toHaveBeenCalledOnce();
    expect(callbacks.onPrev).toHaveBeenCalledOnce();
  });

  it('falls back to the physical key on non-Latin layouts', () => {
    attach({ next: ['n'] });
    press(document.body, 'т', { code: 'KeyN' });
    expect(callbacks.onNext).toHaveBeenCalledOnce();
  });

  it('ignores auto-repeat for navigation and an empty list disables the action', () => {
    attach({ prev: [] });
    press(document.body, 'ArrowRight', { repeat: true });
    press(document.body, 'ArrowLeft');
    expect(callbacks.onNext).not.toHaveBeenCalled();
    expect(callbacks.onPrev).not.toHaveBeenCalled();
  });

  it('never fires single-key shortcuts while typing', () => {
    attach({ next: ['n'] });
    const input = document.createElement('input');
    document.body.appendChild(input);
    press(input, 'n');
    press(input, 'Escape');
    expect(callbacks.onNext).not.toHaveBeenCalled();
    expect(callbacks.onClose).toHaveBeenCalledOnce();
  });

  it('ignores Safari IME keydowns (keyCode 229)', () => {
    attach({});
    press(document.body, 'ArrowRight', { keyCode: 229 } as KeyboardEventInit);
    expect(callbacks.onNext).not.toHaveBeenCalled();
  });
});
