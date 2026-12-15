import type { FunnelData } from '../funnel';

export interface FunnelChartOptions {
  title?: string;
  /** Label for each step; defaults to `Step N`. */
  stepLabel?: (stepId: string, index: number) => string;
  /** CSP nonce for the injected style element. */
  nonce?: string;
}

const STYLE_ID = 'walkloom-funnel-styles';

// Single series, so one sequential hue (the theme primary). Text uses text
// tokens, never the bar color. Every value has a fallback so the chart works
// without @walkloom/ui themes.
const STYLES = /* css */ `
.wl-funnel { font: 13px/1.4 var(--wl-font-family, system-ui, sans-serif); color: var(--wl-color-text, #1e1e2e); position: relative; }
.wl-funnel__title { font-size: 14px; font-weight: 600; margin: 0 0 12px; }
.wl-funnel__rows { display: grid; grid-template-columns: max-content 1fr max-content; gap: 2px 12px; align-items: center; margin: 0; padding: 0; list-style: none; }
.wl-funnel__row { display: contents; }
.wl-funnel__label { color: var(--wl-color-text-secondary, #64748b); white-space: nowrap; }
.wl-funnel__track { height: 20px; display: flex; align-items: center; }
.wl-funnel__bar { height: 14px; min-width: 2px; background: var(--wl-color-primary, #4f46e5); border-radius: 0 4px 4px 0; outline: none; }
.wl-funnel__bar:hover { box-shadow: 0 0 0 2px var(--wl-color-bg, #fff), 0 0 0 4px var(--wl-color-text-secondary, #64748b); }
.wl-funnel__value { font-variant-numeric: tabular-nums; text-align: right; }
.wl-funnel__drop { color: var(--wl-color-text-secondary, #64748b); margin-inline-start: 6px; }
.wl-funnel__tip { position: absolute; pointer-events: none; z-index: 1; padding: 6px 8px; border-radius: 6px; background: var(--wl-color-bg, #fff); color: var(--wl-color-text, #1e1e2e); border: 1px solid var(--wl-color-border, #e2e8f0); box-shadow: 0 4px 12px var(--wl-color-shadow, rgba(0,0,0,.12)); white-space: nowrap; }
.wl-funnel__tip[hidden] { display: none; }
.wl-funnel__table { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
.wl-funnel__empty { color: var(--wl-color-text-secondary, #64748b); }
@media (forced-colors: active) { .wl-funnel__bar { background: CanvasText; } }
`;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const pct = (n: number) => `${Math.round(n * 100)}%`;

/**
 * Renders a tour funnel (users reaching each step, with drop-off from the
 * previous step) into `container`. Re-render by calling again; returns a
 * cleanup function. Bars show a hover tooltip; keyboard and screen-reader
 * users get the equivalent data table.
 */
export function renderFunnelChart(
  container: HTMLElement,
  data: FunnelData,
  options: FunnelChartOptions = {},
): () => void {
  if (!document.getElementById(STYLE_ID)) {
    const style = document.createElement('style');
    style.id = STYLE_ID;
    if (options.nonce) style.nonce = options.nonce;
    style.textContent = STYLES;
    document.head.appendChild(style);
  }

  const label = options.stepLabel ?? ((_id: string, i: number) => `Step ${i + 1}`);
  const root = el('figure', 'wl-funnel');
  root.style.margin = '0';
  const title = el('figcaption', 'wl-funnel__title', options.title ?? 'Tour funnel');
  root.appendChild(title);

  const steps = [...data.steps].sort((a, b) => a.stepIndex - b.stepIndex);
  const top = steps[0]?.reached ?? 0;
  if (top === 0) {
    root.appendChild(el('p', 'wl-funnel__empty', 'No tour activity yet.'));
    container.replaceChildren(root);
    return () => root.remove();
  }

  const rows = el('ol', 'wl-funnel__rows');
  rows.setAttribute('aria-hidden', 'true'); // the table below is the accessible view
  const tip = el('div', 'wl-funnel__tip');
  tip.hidden = true;

  // Hide via a wrapper: tables ignore `width: 1px`, so a hidden table would still widen the page.
  const srWrap = el('div', 'wl-funnel__table');
  const table = srWrap.appendChild(document.createElement('table'));
  table.createCaption().textContent = title.textContent;
  const head = table.createTHead().insertRow();
  for (const h of ['Step', 'Reached', 'Of starters', 'Drop-off from previous']) {
    const th = document.createElement('th');
    th.scope = 'col';
    th.textContent = h;
    head.appendChild(th);
  }
  const body = table.createTBody();

  steps.forEach((step, i) => {
    const name = label(step.stepId, i);
    const share = step.reached / top;
    const prev = steps[i - 1]?.reached;
    const drop = prev ? Math.max(0, 1 - step.reached / prev) : 0;
    const detail =
      `${name}: ${step.reached.toLocaleString()} reached (${pct(share)} of starters)` +
      (i > 0 ? `, ${pct(drop)} drop-off` : '');

    const row = el('li', 'wl-funnel__row');
    const track = el('div', 'wl-funnel__track');
    const bar = el('div', 'wl-funnel__bar');
    bar.style.width = `${share * 100}%`;
    bar.dataset.detail = detail;
    track.appendChild(bar);

    const value = el('span', 'wl-funnel__value', step.reached.toLocaleString());
    // Direct label only where it matters: the drop-off between steps.
    if (i > 0 && drop > 0) value.appendChild(el('span', 'wl-funnel__drop', `−${pct(drop)}`));
    row.append(el('span', 'wl-funnel__label', name), track, value);
    rows.appendChild(row);

    const tr = body.insertRow();
    for (const cell of [name, step.reached.toLocaleString(), pct(share), i > 0 ? pct(drop) : '—']) {
      tr.insertCell().textContent = cell;
    }
  });

  // One delegated listener pair serves every bar.
  const show = (e: Event) => {
    const bar = e.target as HTMLElement;
    if (!bar.classList?.contains('wl-funnel__bar')) return;
    tip.textContent = bar.dataset.detail ?? '';
    tip.hidden = false;
    const r = bar.getBoundingClientRect();
    const host = root.getBoundingClientRect();
    tip.style.left = `${Math.max(0, r.right - host.left + 8)}px`;
    tip.style.top = `${r.top - host.top - 4}px`;
  };
  const hide = () => (tip.hidden = true);
  rows.addEventListener('pointerover', show);
  rows.addEventListener('pointerleave', hide);

  root.append(rows, tip, srWrap);
  container.replaceChildren(root);
  return () => root.remove();
}
