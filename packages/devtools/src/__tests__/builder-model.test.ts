import { describe, it, expect } from 'vitest';
import {
  createStore,
  docFromConfig,
  configFromDoc,
  updateStep,
  insertStep,
  removeStep,
  moveStep,
} from '../builder/model';
import { placementFromPoint, layoutFlow } from '../builder/geometry';
import { encodeShare, decodeShare, shareUrl, readShareFromHash } from '../builder/share';

const config = {
  id: 'demo',
  behavior: { targetTimeout: 2000 },
  steps: [
    { id: 'a', target: 'a', title: 'A' },
    { id: 'a', target: 'b', title: 'Duplicate id' },
    { target: 'c', title: 'No id' },
  ],
};

describe('builder document', () => {
  it('assigns unique ids and round-trips the rest of the config', () => {
    const doc = docFromConfig(config);
    const ids = doc.steps.map((s) => s.id);
    expect(new Set(ids).size).toBe(3);
    expect(ids[0]).toBe('a');
    expect(configFromDoc(doc)).toMatchObject({ id: 'demo', behavior: { targetTimeout: 2000 } });
  });

  it('edits share every untouched step (structural sharing)', () => {
    const doc = docFromConfig(config);
    const next = updateStep(doc, 'a', { title: 'Changed' });
    expect(next).not.toBe(doc);
    expect(next.steps[0]!.title).toBe('Changed');
    expect(next.steps[1]).toBe(doc.steps[1]);
    expect(next.steps[2]).toBe(doc.steps[2]);
    // No-op edits return the same document.
    expect(updateStep(doc, 'missing', { title: 'x' })).toBe(doc);
    expect(moveStep(doc, 'a', 0)).toBe(doc);
  });

  it('undefined in a patch removes the key', () => {
    const doc = updateStep(docFromConfig(config), 'a', { placement: 'top' });
    const cleared = updateStep(doc, 'a', { placement: undefined });
    expect('placement' in cleared.steps[0]!).toBe(false);
  });

  it('insert, remove and move keep order right', () => {
    let doc = docFromConfig(config);
    doc = insertStep(doc, { title: 'Inserted' }, 1);
    expect(doc.steps.map((s) => s.title)).toEqual(['A', 'Inserted', 'Duplicate id', 'No id']);
    doc = moveStep(doc, doc.steps[0]!.id, 3);
    expect(doc.steps.map((s) => s.title)).toEqual(['Inserted', 'Duplicate id', 'No id', 'A']);
    doc = removeStep(doc, doc.steps[0]!.id);
    expect(doc.steps).toHaveLength(3);
  });
});

describe('builder store history', () => {
  it('undo/redo restores exact previous documents', () => {
    const store = createStore(docFromConfig(config));
    const original = store.doc;
    store.apply((d) => updateStep(d, 'a', { title: 'One' }));
    store.apply((d) => removeStep(d, d.steps[2]!.id));
    expect(store.doc.steps).toHaveLength(2);
    store.undo();
    expect(store.doc.steps).toHaveLength(3);
    store.undo();
    expect(store.doc).toBe(original);
    expect(store.canUndo).toBe(false);
    store.redo();
    expect(store.doc.steps[0]!.title).toBe('One');
    // A new edit clears the redo stack.
    store.apply((d) => updateStep(d, 'a', { title: 'Two' }));
    expect(store.canRedo).toBe(false);
  });

  it('coalesces rapid edits to one field into a single undo step', () => {
    let t = 0;
    const store = createStore(docFromConfig(config), { now: () => t, coalesceMs: 500 });
    for (const title of ['H', 'He', 'Hel', 'Hell', 'Hello']) {
      t += 100;
      store.apply((d) => updateStep(d, 'a', { title }), 'a.title');
    }
    t += 1000; // pause, then a separate edit
    store.apply((d) => updateStep(d, 'a', { title: 'Hello!' }), 'a.title');
    store.undo();
    expect(store.doc.steps[0]!.title).toBe('Hello');
    store.undo();
    expect(store.doc.steps[0]!.title).toBe('A');
  });

  it('caps history at the limit and ignores no-op edits', () => {
    const store = createStore(docFromConfig(config), { limit: 3 });
    for (let i = 0; i < 10; i++) store.apply((d) => updateStep(d, 'a', { title: `t${i}` }));
    store.apply((d) => d);
    let undos = 0;
    while (store.canUndo) {
      store.undo();
      undos++;
    }
    expect(undos).toBe(3);
  });
});

describe('placementFromPoint', () => {
  const target = { left: 100, top: 100, width: 200, height: 40 };
  it.each([
    [{ x: 200, y: 50 }, 'top'],
    [{ x: 110, y: 50 }, 'top-start'],
    [{ x: 290, y: 50 }, 'top-end'],
    [{ x: 200, y: 200 }, 'bottom'],
    [{ x: 40, y: 120 }, 'left'],
    [{ x: 360, y: 105 }, 'right-start'],
    // A wide target: a point well off to the side but only slightly above is still "left".
    [{ x: 20, y: 90 }, 'left-start'],
  ] as const)('%o → %s', (point, expected) => {
    expect(placementFromPoint(target, point)).toBe(expected);
  });
});

describe('layoutFlow', () => {
  it('groups consecutive conditional steps into a fork layer', () => {
    const flow = layoutFlow([
      { id: 'intro' },
      { id: 'admin', when: { userRole: ['admin'] } },
      { id: 'member', when: { userRole: ['member'] } },
      { id: 'outro' },
    ]);
    expect(flow.layers).toBe(3);
    expect(flow.lanes).toBe(2);
    expect(flow.nodes.map((n) => [n.id, n.layer, n.lane])).toEqual([
      ['intro', 0, 0],
      ['admin', 1, 0],
      ['member', 1, 1],
      ['outro', 2, 0],
    ]);
    expect(flow.edges).toEqual([
      { from: 'intro', to: 'admin' },
      { from: 'intro', to: 'member' },
      { from: 'admin', to: 'outro' },
      { from: 'member', to: 'outro' },
    ]);
  });

  it('an empty condition object is not a branch', () => {
    expect(layoutFlow([{ id: 'a' }, { id: 'b', when: {} }]).layers).toBe(2);
  });
});

describe('share links', () => {
  it('round-trips through compression and stays URL-safe', async () => {
    const big = {
      id: 'share',
      steps: Array.from({ length: 40 }, (_, i) => ({
        id: `s${i}`,
        target: `t${i}`,
        title: `Step ${i} — “quoted” & <tags>`,
      })),
    };
    const token = await encodeShare(big);
    expect(token).toMatch(/^z1\.[\w-]+$/);
    expect(token.length).toBeLessThan(JSON.stringify(big).length / 2);
    expect(await decodeShare(token)).toEqual(big);
  });

  it('builds and reads links on the current page', async () => {
    const href = await shareUrl({ id: 'x', steps: [{ target: 'a' }] }, 'https://app.test/p?q=1');
    expect(href.startsWith('https://app.test/p?q=1#wl-builder=z1.')).toBe(true);
    expect(await readShareFromHash(new URL(href).hash)).toEqual({
      id: 'x',
      steps: [{ target: 'a' }],
    });
    expect(await readShareFromHash('#other')).toBeNull();
  });

  it('rejects unknown versions and non-tours', async () => {
    await expect(decodeShare('q9.abc')).rejects.toThrow(/version/);
    const notTour = `j1.${btoa(JSON.stringify({ hello: 1 })).replace(/=+$/, '')}`;
    await expect(decodeShare(notTour)).rejects.toThrow(/does not contain a tour/);
  });
});
