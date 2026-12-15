import type { AnalyticsExporter, AnalyticsPayload } from '../reporter';
import {
  InsightsAggregator,
  segmentBreakdown,
  stepMetrics,
  topPaths,
  tourIds,
  tourOverview,
  trend,
  type InsightsOptions,
  type InsightsSummary,
  type Journey,
  type QueryOptions,
  type StepMetrics,
  type TourOverview,
} from '../insights';
import { renderFunnelChart } from './funnel';

export { renderFunnelChart } from './funnel';
export type { FunnelChartOptions } from './funnel';

export interface DashboardOptions {
  /** Initial tour (default: the first in the summary). */
  tourId?: string;
  /** Initial range in days: 7, 30 or 90 (default 30). */
  days?: number;
  segment?: string;
  title?: string;
  /** Step label; defaults to `Step N`. */
  stepLabel?: (index: number, id?: string) => string;
  /** Anonymized runs to list for replay (`aggregator.journeys()`). */
  journeys?: Journey[];
  /** Shows a "Live" badge (set by `createLiveDashboard`). */
  live?: boolean;
  /** CSP nonce for the injected style element. */
  nonce?: string;
  now?: () => number;
}

export interface DashboardHandle {
  update(summary: InsightsSummary, journeys?: Journey[]): void;
  destroy(): void;
}

const STYLE_ID = 'walkloom-dashboard-styles';
const PRIMARY = 'var(--wl-color-primary,#4f46e5)';
const DANGER = 'var(--wl-color-danger,#dc2626)';
const MUTED = 'var(--wl-color-text-secondary,#64748b)';
const BORDER = 'var(--wl-color-border,#e2e8f0)';

const STYLES = /* @__PURE__ */ (() => `
.wl-dash{font:13px/1.45 var(--wl-font-family,system-ui,sans-serif);color:var(--wl-color-text,#1e1e2e);display:grid;grid-template-columns:minmax(0,1fr);gap:20px;min-width:0;position:relative}
.wl-dash *{box-sizing:border-box}
.wl-dash :is(section,figure,div){min-width:0}
.wl-dash__head{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.wl-dash__title{font-size:16px;font-weight:600;margin:0;margin-inline-end:auto}
.wl-dash__live{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:${MUTED}}
.wl-dash__live::before{content:"";width:8px;height:8px;border-radius:50%;background:var(--wl-color-success,#16a34a);animation:wl-dash-pulse 1.6s ease-in-out infinite}
@keyframes wl-dash-pulse{50%{opacity:.3}}
@media (prefers-reduced-motion:reduce){.wl-dash__live::before{animation:none}}
.wl-dash select,.wl-dash button{font:inherit;color:inherit;background:var(--wl-color-bg,#fff);border:1px solid ${BORDER};border-radius:6px;padding:4px 10px;min-height:32px}
.wl-dash button{cursor:pointer}
.wl-dash :is(button,select):focus-visible{outline:2px solid ${PRIMARY};outline-offset:1px}
.wl-dash__kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px;margin:0}
.wl-dash__kpi{border:1px solid ${BORDER};border-radius:8px;padding:10px 12px;min-width:0}
.wl-dash__kpi dt{color:${MUTED};font-size:12px}
.wl-dash__kpi dd{margin:2px 0 0;font-size:20px;font-weight:600;font-variant-numeric:tabular-nums}
.wl-dash__delta{display:block;font-size:12px;font-weight:400;color:${MUTED}}
.wl-dash__h{font-size:14px;font-weight:600;margin:0 0 8px}
.wl-dash__scroll{overflow-x:auto}
.wl-dash table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}
.wl-dash :is(th,td){padding:6px 8px;text-align:right;border-bottom:1px solid ${BORDER};white-space:nowrap}
.wl-dash :is(th,td):first-child{text-align:left}
.wl-dash th{font-weight:500;color:${MUTED}}
.wl-dash__trend{width:100%;height:120px;display:block;overflow:visible}
.wl-dash__trend path{fill:none;stroke:${PRIMARY};stroke-width:2;vector-effect:non-scaling-stroke}
.wl-dash__trend line{stroke:${BORDER};vector-effect:non-scaling-stroke}
.wl-dash__axis{display:flex;justify-content:space-between;color:${MUTED};font-size:12px}
.wl-dash__sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.wl-dash__list{list-style:none;margin:0;padding:0;display:grid;gap:8px}
.wl-dash__path{display:grid;grid-template-columns:1fr max-content;gap:2px 8px}
.wl-dash__bar{grid-column:1/-1;height:4px;border-radius:2px;background:${PRIMARY}}
.wl-dash__journey{display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding-bottom:8px;border-bottom:1px solid ${BORDER}}
.wl-dash__meta{color:${MUTED};margin-inline-end:auto}
.wl-dash__dot{min-width:24px;height:24px;padding:0 6px;border-radius:12px;display:inline-grid;place-items:center;font-size:11px;border:1px solid ${BORDER}}
.wl-dash__dot[data-on]{background:${PRIMARY};color:var(--wl-color-primary-contrast,#fff);border-color:transparent}
.wl-dash__empty{color:${MUTED};margin:0}
@media (forced-colors:active){.wl-dash__bar,.wl-dash__dot[data-on]{background:CanvasText;color:Canvas}}
`)();

function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

const pct = (n: number) => `${(n * 100).toFixed(n > 0 && n < 0.1 ? 1 : 0)}%`;
const int = (n: number) => n.toLocaleString();
function dur(ms: number | null): string {
  if (ms === null) return '—';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  return `${(ms / 60_000).toFixed(1)} min`;
}
const tint = (color: string, share: number) =>
  share > 0
    ? `color-mix(in srgb, ${color} ${Math.round(Math.min(1, share) * 32)}%, transparent)`
    : '';

function download(name: string, type: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = h('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

function csvOf(rows: StepMetrics[], label: (i: number, id?: string) => string): string {
  const esc = (v: unknown) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head =
    'step,step_id,reached,reach_rate,completion_rate,skip_rate,drop_off_rate,median_ms,p90_ms';
  const body = rows.map((m) =>
    [
      label(m.index, m.id),
      m.id ?? '',
      m.reached,
      m.reachRate,
      m.completionRate,
      m.skipRate,
      m.dropOffRate,
      m.medianTime,
      m.p90Time,
    ]
      .map(esc)
      .join(','),
  );
  return [head, ...body].join('\r\n');
}

function select(label: string, onChange: (v: string) => void): HTMLSelectElement {
  const s = h('select');
  s.setAttribute('aria-label', label);
  s.addEventListener('change', () => onChange(s.value));
  return s;
}

function setOptions(s: HTMLSelectElement, opts: Array<[string, string]>, value: string): void {
  s.replaceChildren(
    ...opts.map(([v, text]) => {
      const o = h('option', undefined, text);
      o.value = v;
      return o;
    }),
  );
  s.value = value;
}

/**
 * Embeddable analytics dashboard: KPIs with period-over-period deltas,
 * completion trend, step heatmap (reach, completion, skip, drop-off, time),
 * funnel, segments, top paths, journey replay, and CSV/JSON export.
 * Controls persist across `update()` so keyboard focus is kept.
 */
export function renderDashboard(
  container: HTMLElement,
  summary: InsightsSummary,
  options: DashboardOptions = {},
): DashboardHandle {
  if (!document.getElementById(STYLE_ID)) {
    const style = h('style');
    style.id = STYLE_ID;
    if (options.nonce) style.nonce = options.nonce;
    style.textContent = STYLES;
    document.head.appendChild(style);
  }

  const label = options.stepLabel ?? ((i: number) => `Step ${i + 1}`);
  const now = options.now ?? Date.now;
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let data = summary;
  let journeys = options.journeys;
  let tourId = options.tourId ?? tourIds(summary)[0] ?? '';
  let days = options.days ?? 30;
  let segment = options.segment ?? '';
  /** Step index -> step id for the current tour, so labels can key on ids everywhere. */
  let stepIds = new Map<number, string | undefined>();
  const labelAt = (i: number) => label(i, stepIds.get(i));

  const root = h('section', 'wl-dash');
  const head = h('div', 'wl-dash__head');
  const title = h('h2', 'wl-dash__title', options.title ?? 'Tour analytics');
  root.setAttribute('aria-label', title.textContent!);
  head.appendChild(title);
  if (options.live) head.appendChild(h('span', 'wl-dash__live', 'Live'));

  const tourSel = select('Tour', (v) => ((tourId = v), render()));
  const rangeSel = select('Date range', (v) => ((days = Number(v)), render()));
  const segSel = select('Segment', (v) => ((segment = v), render()));
  setOptions(
    rangeSel,
    [7, 30, 90].map((d) => [String(d), `Last ${d} days`]),
    String(days),
  );
  const csvBtn = h('button', undefined, 'Export CSV');
  const jsonBtn = h('button', undefined, 'Export JSON');
  csvBtn.type = jsonBtn.type = 'button';
  csvBtn.addEventListener('click', () =>
    download(`${tourId}-steps.csv`, 'text/csv', csvOf(stepMetrics(data, tourId, query()), label)),
  );
  jsonBtn.addEventListener('click', () =>
    download(`walkloom-insights.json`, 'application/json', JSON.stringify(data)),
  );
  head.append(tourSel, rangeSel, segSel, csvBtn, jsonBtn);

  if (typeof navigator !== 'undefined' && 'share' in navigator) {
    const share = h('button', undefined, 'Share');
    share.type = 'button';
    share.addEventListener('click', () => {
      const o = tourOverview(data, tourId, query());
      const text = `${tourId}: ${int(o.runs)} runs, ${pct(o.completionRate)} completed, ${pct(o.skipRate)} skipped (last ${days} days)`;
      const file = new File([csvOf(stepMetrics(data, tourId, query()), label)], `${tourId}.csv`, {
        type: 'text/csv',
      });
      const payload = navigator.canShare?.({ files: [file] }) ? { text, files: [file] } : { text };
      navigator.share(payload).catch(() => {});
    });
    head.appendChild(share);
  }

  const body = h('div');
  body.style.display = 'contents';
  const live = h('div', 'wl-dash__sr');
  live.setAttribute('aria-live', 'polite');
  root.append(head, body, live);
  container.replaceChildren(root);

  function query(offsetDays = 0): QueryOptions {
    const end = now() - offsetDays * 864e5;
    return { days, to: end, ...(segment ? { segment } : {}) };
  }

  function section(heading: string, ...children: Node[]): HTMLElement {
    const s = h('section');
    s.append(h('h3', 'wl-dash__h', heading), ...children);
    return s;
  }

  function kpis(cur: TourOverview, prev: TourOverview): HTMLElement {
    const dl = h('dl', 'wl-dash__kpis');
    const tile = (name: string, value: string, delta: string) => {
      const box = h('div', 'wl-dash__kpi');
      const dd = h('dd', undefined, value);
      dd.appendChild(h('span', 'wl-dash__delta', delta));
      box.append(h('dt', undefined, name), dd);
      dl.appendChild(box);
    };
    const countDelta = (a: number, b: number) =>
      b > 0 ? `${a >= b ? '▲' : '▼'} ${Math.abs(Math.round(((a - b) / b) * 100))}%` : '—';
    const rateDelta = (a: number, b: number, n: number) =>
      n > 0 ? `${a >= b ? '▲' : '▼'} ${Math.abs((a - b) * 100).toFixed(1)} pts` : '—';
    tile('Tour runs', int(cur.runs), countDelta(cur.runs, prev.runs));
    tile(
      'Completion',
      pct(cur.completionRate),
      rateDelta(cur.completionRate, prev.completionRate, prev.runs),
    );
    tile('Skip rate', pct(cur.skipRate), rateDelta(cur.skipRate, prev.skipRate, prev.runs));
    tile('Unique users', `≈${int(cur.users)}`, countDelta(cur.users, prev.users));
    tile('Median step time', dur(cur.medianStepTime), `p90 ${dur(cur.p90StepTime)}`);
    return dl;
  }

  function trendChart(): HTMLElement {
    const q = query();
    const rates = trend(data, tourId, 'completionRate', q);
    const runs = trend(data, tourId, 'runs', q);
    const wrap = h('div');
    if (runs.every((r) => r.value === 0)) {
      wrap.appendChild(h('p', 'wl-dash__empty', 'No runs in this range.'));
      return wrap;
    }
    const n = Math.max(1, rates.length - 1);
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'wl-dash__trend');
    svg.setAttribute('viewBox', `0 0 ${n} 100`);
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('aria-hidden', 'true');
    for (const y of [0, 50, 100]) {
      const line = document.createElementNS(NS, 'line');
      line.setAttribute('x1', '0');
      line.setAttribute('x2', String(n));
      line.setAttribute('y1', String(y));
      line.setAttribute('y2', String(y));
      svg.appendChild(line);
    }
    // Days without runs break the line instead of dropping to 0%.
    let d = '';
    rates.forEach((r, i) => {
      if (runs[i]!.value === 0) return;
      d += `${d && runs[i - 1]?.value ? 'L' : 'M'}${i} ${100 - r.value * 100}`;
    });
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d', d);
    svg.appendChild(path);
    const axis = h('div', 'wl-dash__axis');
    axis.append(h('span', undefined, rates[0]!.date), h('span', undefined, rates.at(-1)!.date));

    const srWrap = h('div', 'wl-dash__sr'); // tables ignore width:1px; hide the wrapper instead
    const table = srWrap.appendChild(h('table'));
    table.createCaption().textContent = 'Daily completion rate';
    const hr = table.createTHead().insertRow();
    for (const c of ['Date', 'Runs', 'Completion']) hr.appendChild(h('th', undefined, c));
    const tb = table.createTBody();
    rates.forEach((r, i) => {
      const row = tb.insertRow();
      for (const c of [r.date, int(runs[i]!.value), pct(r.value)]) row.insertCell().textContent = c;
    });
    wrap.append(svg, axis, srWrap);
    return wrap;
  }

  function heatmap(rows: StepMetrics[]): HTMLElement {
    const scroll = h('div', 'wl-dash__scroll');
    const table = h('table');
    table.createCaption().className = 'wl-dash__sr';
    table.caption!.textContent = 'Per-step metrics';
    const hr = table.createTHead().insertRow();
    for (const c of [
      'Step',
      'Reached',
      'Completion',
      'Skip',
      'Drop-off',
      'Median time',
      'p90 time',
    ]) {
      const th = h('th', undefined, c);
      th.scope = 'col';
      hr.appendChild(th);
    }
    const maxTime = Math.max(1, ...rows.map((r) => r.medianTime ?? 0));
    const tb = table.createTBody();
    for (const m of rows) {
      const row = tb.insertRow();
      const cells: Array<[string, string]> = [
        [label(m.index, m.id), ''],
        [`${int(m.reached)} (${pct(m.reachRate)})`, ''],
        [pct(m.completionRate), tint(PRIMARY, m.completionRate)],
        [pct(m.skipRate), tint(DANGER, m.skipRate * 2)],
        [pct(m.dropOffRate), tint(DANGER, m.dropOffRate * 2)],
        [dur(m.medianTime), tint(PRIMARY, (m.medianTime ?? 0) / maxTime)],
        [dur(m.p90Time), ''],
      ];
      cells.forEach(([text, bg], i) => {
        const cell = i === 0 ? h('th', undefined, text) : row.insertCell();
        if (i === 0) {
          (cell as HTMLTableCellElement).scope = 'row';
          row.appendChild(cell);
        } else cell.textContent = text;
        if (bg) cell.style.background = bg;
      });
    }
    scroll.appendChild(table);
    return scroll;
  }

  function segments(): HTMLElement | null {
    const rows = segmentBreakdown(data, tourId, { days, to: now() });
    if (rows.length < 2) return null;
    const scroll = h('div', 'wl-dash__scroll');
    const table = h('table');
    const hr = table.createTHead().insertRow();
    for (const c of ['Segment', 'Runs', 'Users', 'Completion', 'Skip rate'])
      hr.appendChild(h('th', undefined, c));
    const tb = table.createTBody();
    for (const r of rows) {
      const row = tb.insertRow();
      for (const c of [
        r.segment,
        int(r.runs),
        `≈${int(r.users)}`,
        pct(r.completionRate),
        pct(r.skipRate),
      ])
        row.insertCell().textContent = c;
    }
    scroll.appendChild(table);
    return scroll;
  }

  const token = (t: string) =>
    t === '✓' ? 'done' : t === '×' ? 'skipped' : t === '…' ? 'left' : labelAt(Number(t));

  function paths(): HTMLElement {
    const list = h('ol', 'wl-dash__list');
    const top = topPaths(data, tourId, query(), 5);
    if (top.length === 0) return h('p', 'wl-dash__empty', 'No finished runs yet.');
    for (const p of top) {
      const li = h('li', 'wl-dash__path');
      li.append(
        h('span', undefined, p.path.map(token).join(' → ')),
        h('span', undefined, `${int(p.count)} · ${pct(p.share)}`),
      );
      const bar = h('span', 'wl-dash__bar');
      bar.style.width = `${Math.max(2, p.share * 100)}%`;
      li.appendChild(bar);
      list.appendChild(li);
    }
    return list;
  }

  function replay(dots: HTMLElement[], j: Journey): void {
    for (const t of timers) clearTimeout(t);
    timers.clear();
    dots.forEach((d) => d.removeAttribute('data-on'));
    const instant = matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const scale = Math.min(1, 6000 / Math.max(1, j.duration));
    j.events.forEach((e, i) => {
      const on = () => {
        dots[i]!.setAttribute('data-on', '');
        live.textContent =
          e.kind === 'view'
            ? `${labelAt(e.step ?? 0)} shown`
            : e.kind === 'done'
              ? 'Tour completed'
              : 'Tour skipped';
      };
      if (instant) on();
      else timers.add(setTimeout(on, e.at * scale));
    });
  }

  function journeyList(): HTMLElement {
    const list = h('ul', 'wl-dash__list');
    for (const j of (journeys ?? []).filter((x) => x.tourId === tourId).slice(0, 10)) {
      const li = h('li', 'wl-dash__journey');
      li.appendChild(h('span', 'wl-dash__meta', `${j.outcome} · ${dur(j.duration)}`));
      const dots = j.events.map((e) => {
        const text = e.kind === 'view' ? String((e.step ?? 0) + 1) : e.kind === 'done' ? '✓' : '×';
        const dot = h('span', 'wl-dash__dot', text);
        dot.setAttribute('aria-hidden', 'true');
        return dot;
      });
      const btn = h('button', undefined, 'Replay');
      btn.type = 'button';
      btn.setAttribute('aria-label', `Replay ${j.outcome} run`);
      btn.addEventListener('click', () => replay(dots, j));
      li.append(...dots, btn);
      list.appendChild(li);
    }
    return list;
  }

  function render(): void {
    const ids = tourIds(data);
    if (!ids.includes(tourId)) tourId = ids[0] ?? '';
    setOptions(
      tourSel,
      ids.map((id) => [id, id]),
      tourId,
    );
    tourSel.hidden = ids.length < 2;
    const segs = segmentBreakdown(data, tourId, { days, to: now() }).map((s) => s.segment);
    if (segment && !segs.includes(segment)) segment = '';
    setOptions(
      segSel,
      [['', 'All segments'], ...segs.map((s): [string, string] => [s, s])],
      segment,
    );
    segSel.hidden = segs.length < 2;

    if (!tourId) {
      body.replaceChildren(h('p', 'wl-dash__empty', 'No tour activity yet.'));
      return;
    }
    const rows = stepMetrics(data, tourId, query());
    stepIds = new Map(rows.map((r) => [r.index, r.id]));
    const funnel = h('div');
    renderFunnelChart(
      funnel,
      {
        tourId,
        steps: rows.map((m) => ({
          stepId: m.id ?? String(m.index),
          stepIndex: m.index,
          reached: m.reached,
          completed: Math.round(m.reached * m.completionRate),
          dropOff: Math.round(m.reached * m.dropOffRate),
        })),
      },
      {
        title: 'Funnel',
        stepLabel: (_id, i) => label(rows[i]!.index, rows[i]!.id),
        ...(options.nonce ? { nonce: options.nonce } : {}),
      },
    );
    const parts: HTMLElement[] = [
      kpis(tourOverview(data, tourId, query()), tourOverview(data, tourId, query(days))),
      section('Completion trend', trendChart()),
      section('Steps', rows.length ? heatmap(rows) : h('p', 'wl-dash__empty', 'No steps viewed.')),
      funnel,
    ];
    const seg = segments();
    if (seg) parts.push(section('Segments', seg));
    parts.push(section('Top paths', paths()));
    if (journeys?.length) parts.push(section('Recent journeys', journeyList()));
    body.replaceChildren(...parts);
  }

  render();
  return {
    update(next, nextJourneys) {
      data = next;
      if (nextJourneys) journeys = nextJourneys;
      render();
    },
    destroy() {
      for (const t of timers) clearTimeout(t);
      root.remove();
    },
  };
}

export interface LiveDashboard {
  /** Add to `AnalyticsReporter({ exporters: [live.exporter] })`. */
  exporter: AnalyticsExporter;
  push(payload: AnalyticsPayload): void;
  aggregator: InsightsAggregator;
  destroy(): void;
}

/**
 * Real-time dashboard fed straight from the reporter's batches. Re-renders at
 * most once per `throttleMs` (default 1 s) and re-evaluates idle runs every 30 s.
 */
export function createLiveDashboard(
  container: HTMLElement,
  options: DashboardOptions & InsightsOptions & { throttleMs?: number } = {},
): LiveDashboard {
  const aggregator = new InsightsAggregator(options);
  const now = options.now ?? Date.now;
  const view = renderDashboard(container, aggregator.summary(now()), { ...options, live: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const refresh = () => {
    timer = undefined;
    view.update(aggregator.summary(now()), aggregator.journeys({ now: now() }));
  };
  const schedule = () => {
    timer ??= setTimeout(refresh, options.throttleMs ?? 1000);
  };
  const tick = setInterval(refresh, 30_000);
  const push = (payload: AnalyticsPayload) => {
    aggregator.add(payload);
    schedule();
  };
  return {
    exporter: push,
    push,
    aggregator,
    destroy() {
      clearTimeout(timer);
      clearInterval(tick);
      view.destroy();
    },
  };
}
