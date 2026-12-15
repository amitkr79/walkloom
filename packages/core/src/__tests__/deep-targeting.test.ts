import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import {
  deepQuerySelector,
  deepQuerySelectorAll,
  getDeepBoundingClientRect,
  crossFrameAnchor,
  isCrossFrame,
} from '../targeting/deep';
import { resolveTarget, setDeepTargeting, isDeepTargeting } from '../targeting/resolver';

/**
 * Shadow DOM and same-origin iframes: finding the target, and then pointing
 * at the right place on screen.
 */

/** A host with an open shadow root containing `html`. */
function shadowHost(html: string, mode: ShadowRootMode = 'open'): HTMLElement {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = host.attachShadow({ mode });
  root.innerHTML = html;
  return host;
}

/**
 * A same-origin iframe with a live document. `srcdoc` is what makes the
 * environment populate `contentDocument`; a bare appended iframe stays null.
 */
async function sameOriginFrame(body = ''): Promise<{ frame: HTMLIFrameElement; doc: Document }> {
  const frame = document.createElement('iframe');
  frame.srcdoc = `<body>${body}</body>`;
  document.body.appendChild(frame);
  await new Promise((r) => setTimeout(r, 50));
  return { frame, doc: frame.contentDocument! };
}

function rect(el: Element, box: Partial<DOMRect>): void {
  el.getBoundingClientRect = () =>
    ({ left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0, ...box }) as DOMRect;
}

beforeEach(() => {
  setDeepTargeting(false);
});

afterEach(() => {
  setDeepTargeting(false);
  document.body.innerHTML = '';
});

describe('deepQuerySelector', () => {
  it('finds an element inside an open shadow root', () => {
    shadowHost('<button data-tour="save">Save</button>');
    expect(document.querySelector('[data-tour="save"]')).toBeNull();
    expect(deepQuerySelector('[data-tour="save"]')?.textContent).toBe('Save');
  });

  it('finds an element nested two shadow roots deep', () => {
    const outer = shadowHost('<div id="inner-host"></div>');
    const innerHost = outer.shadowRoot!.getElementById('inner-host')!;
    innerHost.attachShadow({ mode: 'open' }).innerHTML = '<span data-tour="deep">Deep</span>';

    expect(deepQuerySelector('[data-tour="deep"]')?.textContent).toBe('Deep');
  });

  it('leaves closed shadow roots alone', () => {
    shadowHost('<button data-tour="secret"></button>', 'closed');
    // Closed roots are private by design; we do not try to defeat that.
    expect(deepQuerySelector('[data-tour="secret"]')).toBeNull();
  });

  it('returns null for an invalid selector rather than throwing', () => {
    shadowHost('<button data-tour="save"></button>');
    expect(() => deepQuerySelector(':::nope')).not.toThrow();
    expect(deepQuerySelector(':::nope')).toBeNull();
  });

  it('collects matches across the light DOM and shadow roots', () => {
    const light = document.createElement('span');
    light.className = 'item';
    document.body.appendChild(light);
    shadowHost('<span class="item"></span><span class="item"></span>');

    expect(deepQuerySelectorAll('.item')).toHaveLength(3);
  });

  it('prefers a light-DOM match before descending', () => {
    const light = document.createElement('button');
    light.dataset.tour = 'save';
    light.textContent = 'light';
    document.body.appendChild(light);
    shadowHost('<button data-tour="save">shadow</button>');

    expect(deepQuerySelector('[data-tour="save"]')?.textContent).toBe('light');
  });
});

describe('resolveTarget with deep targeting', () => {
  it('does not pierce by default', () => {
    shadowHost('<button data-tour="save"></button>');
    expect(resolveTarget('save')).toBeNull();
  });

  it('pierces when enabled globally', () => {
    shadowHost('<button data-tour="save"></button>');
    setDeepTargeting(true);
    expect(isDeepTargeting()).toBe(true);
    expect(resolveTarget('save')?.method).toBe('tour');
  });

  it('pierces for a single target via `deep`', () => {
    shadowHost('<button data-tour="save"></button>');
    expect(resolveTarget({ tour: 'save', deep: true })?.element.dataset.tour).toBe('save');
    // The override must not leak into the next resolution.
    expect(isDeepTargeting()).toBe(false);
    expect(resolveTarget('save')).toBeNull();
  });

  it('can opt one target out while deep targeting is on globally', () => {
    shadowHost('<button data-tour="save"></button>');
    setDeepTargeting(true);
    expect(resolveTarget({ tour: 'save', deep: false })).toBeNull();
  });

  it('finds a selector target with quotes inside a shadow root', () => {
    shadowHost(`<button data-tour='say "hi"'></button>`);
    setDeepTargeting(true);
    // Values with quotes take the comparison path, which must pierce too.
    expect(resolveTarget('say "hi"')).not.toBeNull();
  });
});

describe('cross-frame coordinates', () => {
  it('maps an element rect up through the frame chain', async () => {
    const { frame, doc } = await sameOriginFrame();
    const inner = doc.createElement('button');
    doc.body.appendChild(inner);

    rect(frame, { left: 200, top: 100, width: 400, height: 300 });
    rect(inner, { left: 20, top: 30, width: 80, height: 40 });

    expect(isCrossFrame(inner)).toBe(true);
    const mapped = getDeepBoundingClientRect(inner);
    // The inner element's own coordinates are relative to the frame's
    // viewport; without the offset the spotlight lands near the top-left.
    expect(mapped.left).toBe(220);
    expect(mapped.top).toBe(130);
    expect(mapped.width).toBe(80);
    expect(mapped.height).toBe(40);
  });

  it('reports a live anchor that follows the frame', async () => {
    const { frame, doc } = await sameOriginFrame();
    const inner = doc.createElement('button');
    doc.body.appendChild(inner);

    rect(frame, { left: 100, top: 100, width: 300, height: 200 });
    rect(inner, { left: 10, top: 10, width: 50, height: 20 });

    const anchor = crossFrameAnchor(inner);
    expect(anchor.getBoundingClientRect().left).toBe(110);

    // The parent scrolls: the anchor must report the new position.
    rect(frame, { left: 100, top: 40, width: 300, height: 200 });
    expect(anchor.getBoundingClientRect().top).toBe(50);
    expect(anchor.contextElement).toBe(frame);
  });

  it('leaves a same-document element as its own anchor', () => {
    const el = document.createElement('div');
    document.body.appendChild(el);
    expect(isCrossFrame(el)).toBe(false);
  });

  it('finds a target inside a same-origin iframe', async () => {
    const { doc } = await sameOriginFrame();
    const inner = doc.createElement('button');
    inner.dataset.tour = 'framed';
    doc.body.appendChild(inner);

    expect(deepQuerySelector('[data-tour="framed"]')).toBe(inner);
  });
});
