import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { targetFor, pickElement } from '../builder/picker';

// openBuilder imports @walkloom/core (resolveTarget, WalkLoomEngine) and
// @walkloom/ui (WalkLoomUI) at runtime.  Mock them so the builder tests
// exercise the builder's own DOM logic without pulling in the full engine.
vi.mock('@walkloom/core', () => ({
  getGlobalNonce: () => undefined,
  WalkLoomEngine: class {
    on() {}
    start() {
      return Promise.resolve();
    }
    stop() {}
    destroy() {}
  },
  resolveTarget(target: string | Record<string, unknown>) {
    const sel =
      typeof target === 'string'
        ? `[data-tour="${target}"]`
        : ((target as { selector?: string }).selector ?? null);
    if (!sel) return null;
    try {
      const el = document.querySelector(sel);
      return el ? { element: el } : null;
    } catch {
      return null;
    }
  },
}));

vi.mock('@walkloom/ui', () => ({
  WalkLoomUI: class {
    init() {
      return Promise.resolve();
    }
    destroy() {}
  },
}));

// Lazy-import openBuilder *after* the mocks are installed.
const { openBuilder } = await import('../builder/index');

// ─── Helpers ────────────────────────────────────────────

function el(tag: string, attrs: Record<string, string> = {}): HTMLElement {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  document.body.append(e);
  return e;
}

afterEach(() => {
  document.querySelectorAll('[data-walkloom-builder]').forEach((n) => n.remove());
  document.body.replaceChildren();
});

// ═════════════════════════════════════════════════════════
//  targetFor
// ═════════════════════════════════════════════════════════

describe('targetFor', () => {
  it('returns data-tour value from the element', () => {
    const btn = el('button', { 'data-tour': 'save-btn' });
    const r = targetFor(btn);
    expect(r.target).toBe('save-btn');
    expect(r.matches).toBe(1);
  });

  it('finds data-tour on a parent (depth 1)', () => {
    const parent = el('div', { 'data-tour': 'card' });
    const icon = document.createElement('span');
    parent.append(icon);
    const r = targetFor(icon);
    expect(r.target).toBe('card');
  });

  it('finds data-tour on a grandparent (depth 2)', () => {
    const gp = el('div', { 'data-tour': 'card' });
    const mid = document.createElement('div');
    const inner = document.createElement('span');
    gp.append(mid);
    mid.append(inner);
    const r = targetFor(inner);
    expect(r.target).toBe('card');
  });

  it('does NOT look beyond 2 ancestor levels for data-tour', () => {
    const ggp = el('div', { 'data-tour': 'too-far' });
    const a = document.createElement('div');
    const b = document.createElement('div');
    const c = document.createElement('span');
    ggp.append(a);
    a.append(b);
    b.append(c);
    const r = targetFor(c);
    expect(r.target).not.toBe('too-far');
  });

  it('falls back to data-testid', () => {
    const btn = el('button', { 'data-testid': 'submit' });
    const r = targetFor(btn);
    expect(r.target).toEqual({ testId: 'submit' });
    expect(r.matches).toBe(1);
  });

  it('falls back to a selector when no stable attribute exists', () => {
    const btn = el('button');
    const r = targetFor(btn);
    expect(r.target).toBeDefined();
    expect(typeof r.target === 'object' && 'selector' in r.target).toBe(true);
  });

  it('reports correct match count for ambiguous data-tour', () => {
    el('div', { 'data-tour': 'dup' });
    const second = el('div', { 'data-tour': 'dup' });
    const r = targetFor(second);
    expect(r.target).toBe('dup');
    expect(r.matches).toBe(2);
  });

  it('escapes special characters in the data-tour value', () => {
    const btn = el('button', { 'data-tour': 'has"quotes' });
    const r = targetFor(btn);
    expect(r.target).toBe('has"quotes');
    // match count depends on the DOM engine handling escaped quotes in
    // attribute selectors; the important thing is it doesn't throw.
    expect(typeof r.matches).toBe('number');
  });
});

// ═════════════════════════════════════════════════════════
//  pickElement
// ═════════════════════════════════════════════════════════

describe('pickElement', () => {
  it('resolves null on Escape', async () => {
    const promise = pickElement({ ignore: () => false });
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(await promise).toBeNull();
  });

  it('resolves null on abort signal', async () => {
    const ac = new AbortController();
    const promise = pickElement({ ignore: () => false, signal: ac.signal });
    ac.abort();
    expect(await promise).toBeNull();
  });

  it('resolves a picked element on click', async () => {
    const btn = el('button', { 'data-tour': 'my-btn' });
    const promise = pickElement({ ignore: () => false });
    btn.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
    const result = await promise;
    expect(result).not.toBeNull();
    expect(result!.element).toBe(btn);
    expect(result!.target).toBe('my-btn');
    expect(result!.matches).toBe(1);
  });

  it('calls onHover during pointermove', async () => {
    const btn = el('button', { 'data-tour': 'x' });
    const hover = vi.fn();
    const promise = pickElement({ ignore: () => false, onHover: hover });
    btn.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, composed: true }));
    expect(hover).toHaveBeenCalled();
    // Finish the picker so the promise resolves.
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await promise;
    // onHover(null, null) on finish
    expect(hover).toHaveBeenLastCalledWith(null, null);
  });

  it('ignores builder elements', async () => {
    const builderEl = document.createElement('div');
    builderEl.setAttribute('data-walkloom-builder', 'panel');
    document.body.append(builderEl);
    const promise = pickElement({ ignore: (e) => !!e.closest('[data-walkloom-builder]') });
    // Click on builder element should NOT resolve.
    builderEl.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
    // Should still be pending — finish with Escape.
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(await promise).toBeNull();
  });

  it('removes the picker overlay and restores cursor on finish', async () => {
    const promise = pickElement({ ignore: () => false });
    expect(document.querySelector('[data-walkloom-builder="picker"]')).not.toBeNull();
    expect(document.documentElement.style.cursor).toBe('crosshair');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await promise;
    expect(document.querySelector('[data-walkloom-builder="picker"]')).toBeNull();
    expect(document.documentElement.style.cursor).toBe('');
  });
});

// ═════════════════════════════════════════════════════════
//  openBuilder
// ═════════════════════════════════════════════════════════

describe('openBuilder', () => {
  beforeEach(() => {
    el('div', { 'data-tour': 's1' });
    el('div', { 'data-tour': 's2' });
    el('div', { 'data-tour': 's3' });
  });

  it('mounts sidebar and stage into the document', async () => {
    const handle = await openBuilder({
      config: { id: 'test', steps: [{ target: 's1', title: 'A' }] },
      storageKey: false,
    });
    expect(document.querySelector('[data-walkloom-builder="app"]')).not.toBeNull();
    expect(document.querySelector('[data-walkloom-builder="stage"]')).not.toBeNull();
    const shadow = document.querySelector('[data-walkloom-builder="app"]')!.shadowRoot!;
    expect(shadow.querySelector('.sb')).not.toBeNull();
    handle.close();
  });

  it('renders the correct number of step rows', async () => {
    const handle = await openBuilder({
      config: {
        id: 'test',
        steps: [
          { target: 's1', title: 'First' },
          { target: 's2', title: 'Second' },
          { target: 's3', title: 'Third' },
        ],
      },
      storageKey: false,
    });
    const shadow = document.querySelector('[data-walkloom-builder="app"]')!.shadowRoot!;
    const items = shadow.querySelectorAll('.item');
    expect(items.length).toBe(3);
    expect(items[0]!.querySelector('.t')!.textContent).toBe('First');
    expect(items[1]!.querySelector('.t')!.textContent).toBe('Second');
    expect(items[2]!.querySelector('.t')!.textContent).toBe('Third');
    handle.close();
  });

  it('typing in one field updates only that step list row', async () => {
    const handle = await openBuilder({
      config: {
        id: 'test',
        steps: [
          { target: 's1', title: 'Alpha' },
          { target: 's2', title: 'Beta' },
          { target: 's3', title: 'Gamma' },
        ],
      },
      storageKey: false,
    });
    const shadow = document.querySelector('[data-walkloom-builder="app"]')!.shadowRoot!;

    // Capture child nodes of rows 2 and 3 (steps that must NOT re-render).
    const items = shadow.querySelectorAll('.item');
    const grip2 = items[1]!.querySelector('.grip')!;
    const grip3 = items[2]!.querySelector('.grip')!;
    const title2Text = items[1]!.querySelector('.t')!.textContent;
    const title3Text = items[2]!.querySelector('.t')!.textContent;

    // Find the title input in the editor (the first selected step is "Alpha").
    const labels = shadow.querySelectorAll('label.field');
    const titleLabel = Array.from(labels).find((l) => l.childNodes[0]?.textContent === 'Title');
    const titleInput = titleLabel!.querySelector('input')!;
    expect(titleInput.value).toBe('Alpha');

    // Type a new title.
    titleInput.value = 'Alpha Edited';
    titleInput.dispatchEvent(new Event('input', { bubbles: true }));

    // Step 1 row updated.
    expect(items[0]!.querySelector('.t')!.textContent).toBe('Alpha Edited');
    // Steps 2 and 3 rows have NOT been re-rendered: same grip node references.
    expect(items[1]!.querySelector('.grip')).toBe(grip2);
    expect(items[2]!.querySelector('.grip')).toBe(grip3);
    // Their titles are unchanged.
    expect(items[1]!.querySelector('.t')!.textContent).toBe(title2Text);
    expect(items[2]!.querySelector('.t')!.textContent).toBe(title3Text);

    handle.close();
  });

  it('store reflects edits from the title input', async () => {
    const handle = await openBuilder({
      config: { id: 'test', steps: [{ target: 's1', title: 'Original' }] },
      storageKey: false,
    });
    const shadow = document.querySelector('[data-walkloom-builder="app"]')!.shadowRoot!;
    const labels = shadow.querySelectorAll('label.field');
    const titleLabel = Array.from(labels).find((l) => l.childNodes[0]?.textContent === 'Title');
    const titleInput = titleLabel!.querySelector('input')!;

    titleInput.value = 'Changed';
    titleInput.dispatchEvent(new Event('input', { bubbles: true }));

    expect(handle.store.doc.steps[0]!.title).toBe('Changed');
    handle.close();
  });

  it('undo reverses edits through the store', async () => {
    const handle = await openBuilder({
      config: { id: 'test', steps: [{ target: 's1', title: 'Start' }] },
      storageKey: false,
    });
    const shadow = document.querySelector('[data-walkloom-builder="app"]')!.shadowRoot!;
    const labels = shadow.querySelectorAll('label.field');
    const titleLabel = Array.from(labels).find((l) => l.childNodes[0]?.textContent === 'Title');
    const titleInput = titleLabel!.querySelector('input')!;

    titleInput.value = 'Edit1';
    titleInput.dispatchEvent(new Event('input', { bubbles: true }));
    expect(handle.store.doc.steps[0]!.title).toBe('Edit1');

    handle.store.undo();
    expect(handle.store.doc.steps[0]!.title).toBe('Start');

    handle.close();
  });

  it('getConfig round-trips to a valid WalkLoomConfig', async () => {
    const handle = await openBuilder({
      config: { id: 'rt', steps: [{ target: 's1', title: 'X' }], behavior: { targetTimeout: 999 } },
      storageKey: false,
    });
    const cfg = handle.getConfig();
    expect(cfg.id).toBe('rt');
    expect(cfg.steps).toHaveLength(1);
    expect(cfg.behavior).toEqual({ targetTimeout: 999 });
    handle.close();
  });

  it('close removes builder DOM (synchronously with reduced-motion)', async () => {
    // Force reduced motion so the removal timeout is 0.
    const mq = vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true } as MediaQueryList);
    const handle = await openBuilder({
      config: { id: 'test', steps: [{ target: 's1', title: 'A' }] },
      storageKey: false,
    });
    expect(document.querySelector('[data-walkloom-builder="app"]')).not.toBeNull();
    handle.close();
    // setTimeout 0 fires on next microtask queue drain.
    await new Promise((r) => setTimeout(r, 0));
    expect(document.querySelector('[data-walkloom-builder="app"]')).toBeNull();
    expect(document.querySelector('[data-walkloom-builder="stage"]')).toBeNull();
    mq.mockRestore();
  });

  it('first step is selected by default', async () => {
    const handle = await openBuilder({
      config: {
        id: 'test',
        steps: [
          { target: 's1', title: 'First' },
          { target: 's2', title: 'Second' },
        ],
      },
      storageKey: false,
    });
    const shadow = document.querySelector('[data-walkloom-builder="app"]')!.shadowRoot!;
    const items = shadow.querySelectorAll('.item');
    expect(items[0]!.classList.contains('sel')).toBe(true);
    expect(items[1]!.classList.contains('sel')).toBe(false);
    handle.close();
  });
});

describe('openBuilder host hooks', () => {
  const config = { id: 'test', steps: [{ target: 's1', title: 'A' }] };
  const shadow = () => document.querySelector('[data-walkloom-builder="app"]')!.shadowRoot!;
  const clickSave = async () => {
    shadow().querySelector<HTMLElement>('[data-tab="export"]')!.click();
    const save = [...shadow().querySelectorAll('button')].find((b) => b.textContent === 'Save')!;
    save.click();
    await new Promise((r) => setTimeout(r, 0));
  };

  it('puts the CSP nonce on every style element it injects', async () => {
    const handle = await openBuilder({ config, storageKey: false, nonce: 'n0nce' });
    const styles = document.querySelectorAll('[data-walkloom-builder]');
    for (const host of styles) {
      const style = host.shadowRoot!.querySelector('style')!;
      expect(style.nonce).toBe('n0nce');
    }
    handle.close();
  });

  it('rejects before mounting when authorize denies open', async () => {
    const authorize = vi.fn((action: string) => action !== 'open');
    await expect(
      openBuilder({ config, storageKey: false, authorize, user: { id: 'u1' } }),
    ).rejects.toThrow(/Not allowed/);
    expect(authorize).toHaveBeenCalledWith('open', { user: { id: 'u1' } });
    expect(document.querySelector('[data-walkloom-builder]')).toBeNull();
  });

  it('gates Save and passes the signed-in user to onSave', async () => {
    const onSave = vi.fn();
    let canSave = false;
    const user = { id: 'u1', name: 'Ada' };
    const handle = await openBuilder({
      config,
      storageKey: false,
      user,
      onSave,
      authorize: (action) => action !== 'save' || canSave,
    });
    expect(shadow().querySelector('.who')!.textContent).toBe('Ada');
    await clickSave();
    expect(onSave).not.toHaveBeenCalled();
    expect(shadow().querySelector('.foot')!.textContent).toMatch(/not allowed to save/);
    canSave = true;
    await clickSave();
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ id: 'test' }), { user });
    handle.close();
  });
});
