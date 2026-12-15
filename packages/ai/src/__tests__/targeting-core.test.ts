import { describe, it, expect, afterEach } from 'vitest';
import { pushTopK, walkCandidates } from '../semantic-targeting';
import { rankElements, serializeDOM } from '../index';

afterEach(() => {
  document.body.innerHTML = '';
});

describe('walkCandidates', () => {
  it('visits candidates in document order and prunes hidden subtrees', () => {
    document.body.innerHTML = `
      <button id="a">A</button>
      <div style="display:none"><button id="hidden">H</button></div>
      <section><span><button id="b">B</button></span></section>
      <button id="c">C</button>`;
    const seen: string[] = [];
    walkCandidates(document.body, (el) => void seen.push(el.id));
    expect(seen).toEqual(['a', 'b', 'c']);
  });

  it('respects maxDepth (direct children are depth 0) and early exit', () => {
    document.body.innerHTML = `<div><div><button id="deep">x</button></div></div><button id="top">y</button>`;
    const shallow: string[] = [];
    walkCandidates(document.body, (el) => void shallow.push(el.id), 1);
    expect(shallow).toEqual(['top']);

    const first: string[] = [];
    walkCandidates(document.body, (el) => first.push(el.id) >= 1);
    expect(first).toEqual(['deep']);
  });

  it('never walks outside the root', () => {
    document.body.innerHTML = `<div id="root"><button id="in">in</button></div><button id="out">out</button>`;
    const seen: string[] = [];
    walkCandidates(document.getElementById('root')!, (el) => void seen.push(el.id));
    expect(seen).toEqual(['in']);
  });
});

describe('pushTopK', () => {
  it('matches a stable full sort for random inputs', () => {
    let seed = 7;
    const rand = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
    for (let trial = 0; trial < 50; trial++) {
      const items = Array.from({ length: 40 }, (_, id) => ({ id, score: Math.round(rand() * 10) }));
      const k = 1 + (trial % 7);
      const top: typeof items = [];
      for (const it of items) pushTopK(top, it, k);
      const expected = [...items].sort((a, b) => b.score - a.score).slice(0, k);
      expect(top).toEqual(expected);
    }
  });

  it('ignores k <= 0', () => {
    const top: Array<{ score: number }> = [];
    pushTopK(top, { score: 1 }, 0);
    expect(top).toEqual([]);
  });
});

describe('ranking with shared landmark memo', () => {
  it('uses each candidate’s own landmark context', () => {
    document.body.innerHTML = `
      <nav aria-label="Main"><button id="n">Open</button></nav>
      <form aria-label="Billing"><h2>Billing</h2><button id="f">Open</button></form>`;
    expect(rankElements('open billing', document.body, 1)[0]?.element.id).toBe('f');
    expect(rankElements('open main', document.body, 1)[0]?.element.id).toBe('n');
    const dom = JSON.parse(serializeDOM()) as {
      elements: Array<{ id?: string; landmark?: string }>;
    };
    expect(dom.elements.find((e) => e.id === 'n')?.landmark).toContain('Main');
    expect(dom.elements.find((e) => e.id === 'f')?.landmark).toContain('Billing');
  });
});
