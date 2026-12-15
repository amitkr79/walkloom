import { CODEGEN_TARGETS, type CodegenTarget } from '../codegen';
import type { TourSummary, WireEvent, WireTourState, TargetReport, TourProfile } from '../protocol';
import { RingBuffer } from '../ring-buffer';
import { DevToolsClient, type Transport } from '../transport';
import { PANEL_CSS } from './styles';
import { h, styleEl } from '../dom';

/**
 * The DevTools panel. Pure DOM, no framework, and it only talks to a
 * `Transport`, so the identical UI is the Chrome extension panel and the
 * in-page inspector (`openInspector`).
 */
export interface PanelHandle {
  client: DevToolsClient;
  destroy(): void;
}

type Tab = 'tours' | 'events' | 'targets' | 'theme' | 'profiler' | 'export';
const TABS: Array<[Tab, string]> = [
  ['tours', 'Tours'],
  ['events', 'Events'],
  ['targets', 'Targets'],
  ['theme', 'Theme'],
  ['profiler', 'Profiler'],
  ['export', 'Export'],
];

const ROW_HEIGHT = 22;

const fmt = (ms: number) => (ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${ms.toFixed(1)} ms`);

export interface PanelOptions {
  /** CSP nonce for the panel's style element (default: `setGlobalNonce`). */
  nonce?: string;
}

export function mountPanel(
  container: HTMLElement,
  transport: Transport,
  options: PanelOptions = {},
): PanelHandle {
  const client = new DevToolsClient(transport);
  const host = h('div', { class: 'tfd-host' });
  const root = host.attachShadow({ mode: 'open' });
  root.append(styleEl(PANEL_CSS, options.nonce));
  container.append(host);

  const events = new RingBuffer<WireEvent>(5000);
  let lastSeq = 0;
  let tours: TourSummary[] = [];
  let selected: string | null = null;
  let state: WireTourState | null = null;
  let tab: Tab = 'tours';
  let eventFilter = '';
  let followEvents = true;
  let pulling = false;
  let disposed = false;

  const status = h('span', { class: 'status' }, 'Connecting…');
  const tourSelect = h('select', {
    'aria-label': 'Tour',
    onchange: () => {
      selected = tourSelect.value || null;
      void refreshState();
    },
  });
  const tabButtons = TABS.map(([id, label]) =>
    h(
      'button',
      {
        class: 'tab',
        role: 'tab',
        'data-tab': id,
        onclick: () => {
          tab = id;
          render();
        },
      },
      label,
    ),
  );
  // The builder always runs in the inspected page, opened by the agent: this
  // panel may live in a DevTools pane, whose `document` is not the app's.
  let builderOpen = false;
  const setBuilderLabel = (open: boolean) => {
    builderOpen = open;
    builderBtn.textContent = open ? '✕ Close builder' : '⚡ Builder';
  };
  const builderBtn = h(
    'button',
    {
      class: 'builder-btn',
      title: 'Open the visual builder on the page',
      hidden: true, // shown only once the page reports it can open one
      onclick: () => {
        const wanted = !builderOpen;
        builderBtn.disabled = true;
        const call = wanted
          ? client.call('openBuilder', { tourId: selected ?? undefined })
          : client.call('closeBuilder', {});
        void call
          .then((state) => setBuilderLabel(state.open))
          .catch((e: Error) => status.replaceChildren(e.message))
          .finally(() => (builderBtn.disabled = false));
      },
    },
    '⚡ Builder',
  );
  const body = h('main', { class: 'body' });
  root.append(
    h('header', { class: 'bar' }, h('strong', {}, 'WalkLoom'), tourSelect, status, builderBtn),
    h('nav', { class: 'tabs', role: 'tablist' }, ...tabButtons),
    body,
  );

  // ─── Data ───────────────────────────────────────────

  const setTours = (list: TourSummary[]) => {
    tours = list;
    if (!selected || !tours.some((t) => t.id === selected)) selected = tours[0]?.id ?? null;
    tourSelect.replaceChildren(
      ...(tours.length
        ? tours.map((t) => h('option', { value: t.id, selected: t.id === selected }, t.id))
        : [h('option', { value: '' }, 'No tours')]),
    );
    status.textContent = tours.length
      ? `${tours.length} tour${tours.length > 1 ? 's' : ''}`
      : 'No tours on this page';
  };

  const refreshState = async () => {
    state = selected ? await client.call('getState', { tourId: selected }).catch(() => null) : null;
    if (tab === 'tours') render();
  };

  /** Pulls the event delta; overlapping notices collapse into one in-flight pull. */
  const pullEvents = async () => {
    if (pulling) return;
    pulling = true;
    try {
      const res = await client.call('getEvents', { afterSeq: lastSeq });
      if (res.dropped)
        events.push({
          seq: -1,
          tourId: '',
          event: '… events dropped (log overflow)',
          data: null,
          time: Date.now(),
        });
      for (const e of res.events) events.push(e);
      lastSeq = res.seq;
      if (tab === 'events') renderEventRows();
    } finally {
      pulling = false;
    }
  };

  const offs = [
    client.on('tours', (list) => {
      setTours(list as TourSummary[]);
      void refreshState();
    }),
    client.on('events', (data) => {
      setTours((data as { tours: TourSummary[] }).tours);
      void pullEvents();
      void refreshState();
    }),
    client.on('paused', () => void refreshState()),
    client.on('builder', (data) => setBuilderLabel(!!(data as { open?: boolean }).open)),
  ];

  // ─── Views ──────────────────────────────────────────

  const control = (action: string, index?: number) =>
    selected
      ? client
          .call('control', { tourId: selected, action: action as never, index })
          .then(refreshState)
      : undefined;

  const viewTours = () => {
    if (!state)
      return h(
        'p',
        { class: 'empty' },
        'Select a tour. Tours register automatically when the page creates them.',
      );
    const s = state;
    const bp = new Set(s.breakpoints);
    const controls = h(
      'div',
      { class: 'controls' },
      ...(
        [
          ['start', 'Start'],
          ['prev', '◀ Prev'],
          ['next', 'Next ▶'],
          [s.status === 'paused' ? 'resume' : 'pause', s.status === 'paused' ? 'Resume' : 'Pause'],
          ['stepOver', 'Step over'],
          ['stop', 'Stop'],
        ] as const
      ).map(([a, label]) => h('button', { onclick: () => control(a) }, label)),
    );
    const rows = s.steps.map((step) =>
      h(
        'tr',
        { class: step.index === s.currentStepIndex ? 'current' : '' },
        h(
          'td',
          {},
          h('input', {
            type: 'checkbox',
            title: 'Breakpoint',
            'aria-label': `Breakpoint on ${step.id}`,
            checked: bp.has(step.id),
            onchange: (e: Event) => {
              if ((e.target as HTMLInputElement).checked) bp.add(step.id);
              else bp.delete(step.id);
              void client
                .call('setBreakpoints', { tourId: s.id, stepIds: [...bp] })
                .then(refreshState);
            },
          }),
        ),
        h('td', {}, String(step.index + 1)),
        h(
          'td',
          {},
          h(
            'button',
            { class: 'link', onclick: () => control('goTo', step.index) },
            step.title ?? step.id,
          ),
        ),
        h('td', { class: `st st-${step.status}` }, step.status),
        h(
          'td',
          {},
          h(
            'button',
            {
              class: 'link mono',
              title: 'Highlight on page',
              onclick: () => {
                tab = 'targets';
                render();
                void inspect(step.target);
              },
            },
            step.element?.$el ?? JSON.stringify(step.target ?? null),
          ),
        ),
      ),
    );
    return h(
      'div',
      {},
      h(
        'p',
        { class: 'meta' },
        `Status: `,
        h('b', {}, s.status),
        s.pausedAtBreakpoint ? ` · paused at breakpoint "${s.pausedAtBreakpoint}"` : '',
        ` · step ${s.currentStepIndex + 1} of ${s.totalSteps}`,
      ),
      ...(s.warnings?.length
        ? [h('ul', { class: 'warn' }, ...s.warnings.map((w) => h('li', {}, w)))]
        : []),
      controls,
      h(
        'table',
        {},
        h(
          'thead',
          {},
          h('tr', {}, ...['●', '#', 'Step', 'Status', 'Target'].map((c) => h('th', {}, c))),
        ),
        h('tbody', {}, ...rows),
      ),
    );
  };

  // Events: windowed list, so 5000 entries cost ~30 rows of DOM.
  const eventViewport = h('div', { class: 'viewport', onscroll: () => renderEventRows() });
  const eventSpacer = h('div', { class: 'spacer' });
  const eventRows = h('div', { class: 'rows' });
  eventViewport.append(eventSpacer, eventRows);
  const filtered = () => {
    const all = events.toArray();
    const f = eventFilter.toLowerCase();
    return f
      ? all.filter((e) => e.event.toLowerCase().includes(f) || e.tourId.toLowerCase().includes(f))
      : all;
  };
  function renderEventRows(): void {
    const list = filtered();
    eventSpacer.style.height = `${list.length * ROW_HEIGHT}px`;
    if (followEvents) eventViewport.scrollTop = eventViewport.scrollHeight;
    const first = Math.max(0, Math.floor(eventViewport.scrollTop / ROW_HEIGHT) - 10);
    const visible = Math.ceil((eventViewport.clientHeight || 400) / ROW_HEIGHT) + 20;
    eventRows.style.transform = `translateY(${first * ROW_HEIGHT}px)`;
    eventRows.replaceChildren(
      ...list
        .slice(first, first + visible)
        .map((e) =>
          h(
            'div',
            { class: `row ev-${e.event.split(':')[0]}`, title: JSON.stringify(e.data ?? null) },
            h('span', { class: 'time' }, new Date(e.time).toLocaleTimeString()),
            h('span', { class: 'ev' }, e.event),
            h('span', { class: 'data' }, e.data === undefined ? '' : JSON.stringify(e.data)),
          ),
        ),
    );
  }
  const viewEvents = () => {
    const filter = h('input', {
      type: 'search',
      placeholder: 'Filter events…',
      value: eventFilter,
      oninput: (e: Event) => {
        eventFilter = (e.target as HTMLInputElement).value;
        renderEventRows();
      },
    });
    const follow = h(
      'label',
      {},
      h('input', {
        type: 'checkbox',
        checked: followEvents,
        onchange: (e: Event) => (followEvents = (e.target as HTMLInputElement).checked),
      }),
      ' Follow',
    );
    const clear = h('button', { onclick: () => (events.clear(), renderEventRows()) }, 'Clear');
    queueMicrotask(renderEventRows);
    return h(
      'div',
      { class: 'events' },
      h('div', { class: 'controls' }, filter, follow, clear),
      eventViewport,
    );
  };

  const targetInput = h('textarea', {
    class: 'mono',
    rows: 3,
    placeholder: 'data-tour value, or JSON like {"selector": ".save"}',
  });
  const targetResult = h('div', { class: 'result' });
  async function inspect(target: unknown): Promise<void> {
    targetInput.value = typeof target === 'string' ? target : JSON.stringify(target);
    let report: TargetReport;
    try {
      report = await client.call('inspectTarget', { target });
    } catch (e) {
      targetResult.replaceChildren(h('p', { class: 'error' }, (e as Error).message));
      return;
    }
    const ambiguous = report.candidates.some((c) => c.count > 1);
    targetResult.replaceChildren(
      report.winner
        ? h(
            'p',
            {},
            'Resolves via ',
            h('b', {}, report.winner.method),
            ' to ',
            h('code', {}, report.winner.element.$el),
            report.winner.element.selector
              ? h(
                  'span',
                  { class: 'meta' },
                  ` · unique selector: ${report.winner.element.selector}`,
                )
              : '',
          )
        : h('p', { class: 'error' }, 'No visible element matches this target.'),
      h(
        'ul',
        {},
        ...report.candidates.map((c) =>
          h('li', {}, `${c.method}: ${c.count} match${c.count === 1 ? '' : 'es'}`),
        ),
      ),
      ambiguous
        ? h(
            'p',
            { class: 'warn' },
            'More than one element matches: the first visible one wins. Make the target unique.',
          )
        : '',
    );
  }
  const viewTargets = () =>
    h(
      'div',
      {},
      targetInput,
      h(
        'div',
        { class: 'controls' },
        h(
          'button',
          {
            onclick: () => {
              const raw = targetInput.value.trim();
              let target: unknown = raw;
              if (raw.startsWith('{')) {
                try {
                  target = JSON.parse(raw);
                } catch {
                  targetResult.replaceChildren(h('p', { class: 'error' }, 'Invalid JSON.'));
                  return;
                }
              }
              void inspect(target);
            },
          },
          'Highlight',
        ),
        h('button', { onclick: () => void client.call('clearHighlight', {}) }, 'Clear'),
      ),
      targetResult,
    );

  const viewTheme = () => {
    const list = h('div', { class: 'theme' }, h('p', { class: 'empty' }, 'Loading…'));
    void client.call('getTheme', {}).then((vars) => {
      if (!vars.length) {
        list.replaceChildren(
          h(
            'p',
            { class: 'empty' },
            'No WalkLoom theme on this page yet (start a tour with the default UI).',
          ),
        );
        return;
      }
      list.replaceChildren(
        ...vars.map(({ name, value }) => {
          const isColor = /^#[0-9a-f]{3,8}$/i.test(value);
          const apply = (v: string) => void client.call('setThemeVar', { name, value: v });
          return h(
            'label',
            { class: 'var' },
            h('span', { class: 'mono' }, name),
            isColor
              ? h('input', {
                  type: 'color',
                  value:
                    value.length === 4
                      ? `#${[...value.slice(1)].map((c) => c + c).join('')}`
                      : value.slice(0, 7),
                  oninput: (e: Event) => apply((e.target as HTMLInputElement).value),
                })
              : '',
            h('input', {
              type: 'text',
              value,
              onchange: (e: Event) => apply((e.target as HTMLInputElement).value),
            }),
            h(
              'button',
              {
                class: 'link',
                title: 'Reset',
                onclick: () => void client.call('setThemeVar', { name, value: null }).then(render),
              },
              '↺',
            ),
          );
        }),
      );
    });
    return list;
  };

  const viewProfiler = () => {
    const out = h('div', {}, h('p', { class: 'empty' }, 'Loading…'));
    if (!selected) return h('p', { class: 'empty' }, 'Select a tour.');
    void client.call('getProfile', { tourId: selected }).then((p: TourProfile | null) => {
      if (!p) return;
      out.replaceChildren(
        p.memory
          ? h(
              'p',
              { class: 'meta' },
              `JS heap: ${(p.memory.usedJSHeapSize / 1048576).toFixed(1)} MB used of ${(p.memory.totalJSHeapSize / 1048576).toFixed(1)} MB`,
            )
          : '',
        h(
          'table',
          {},
          h(
            'thead',
            {},
            h(
              'tr',
              {},
              ...[
                'Step',
                'Shows',
                'Show p50',
                'Show p95',
                'Dwell p50',
                'Dwell p95',
                'Target misses',
              ].map((c) => h('th', {}, c)),
            ),
          ),
          h(
            'tbody',
            {},
            ...p.steps.map((s) =>
              h(
                'tr',
                {},
                h('td', {}, s.stepId),
                h('td', {}, String(s.show.count)),
                h('td', {}, s.show.count ? fmt(s.show.p50) : '–'),
                h(
                  'td',
                  { class: s.show.p95 > 300 ? 'warn' : '' },
                  s.show.count ? fmt(s.show.p95) : '–',
                ),
                h('td', {}, s.dwell.count ? fmt(s.dwell.p50) : '–'),
                h('td', {}, s.dwell.count ? fmt(s.dwell.p95) : '–'),
                h('td', { class: s.targetMisses ? 'warn' : '' }, String(s.targetMisses)),
              ),
            ),
          ),
        ),
        h(
          'p',
          { class: 'meta' },
          'Show = before-show to show (target lookup, scroll, render). Over 300 ms is flagged.',
        ),
      );
    });
    return out;
  };

  let exportTarget: CodegenTarget = 'react';
  const viewExport = () => {
    const code = h('pre', { class: 'code mono' });
    const warnings = h('div', {});
    const run = () => {
      if (!selected) return;
      void client.call('exportConfig', { tourId: selected, to: exportTarget }).then((r) => {
        if (!r) return;
        code.textContent = r.code;
        warnings.replaceChildren(
          ...r.warnings.map((w) => h('p', { class: 'warn' }, `Not exported: ${w}`)),
        );
      });
    };
    const select = h(
      'select',
      {
        'aria-label': 'Export format',
        onchange: () => {
          exportTarget = select.value as CodegenTarget;
          run();
        },
      },
      ...CODEGEN_TARGETS.map((t) => h('option', { value: t, selected: t === exportTarget }, t)),
    );
    const copy = h(
      'button',
      {
        onclick: () =>
          void navigator.clipboard?.writeText(code.textContent ?? '').then(
            () => (copy.textContent = 'Copied'),
            () => {},
          ),
      },
      'Copy',
    );
    queueMicrotask(run);
    return h('div', {}, h('div', { class: 'controls' }, select, copy), warnings, code);
  };

  function render(): void {
    if (disposed) return;
    for (const b of tabButtons) b.setAttribute('aria-selected', String(b.dataset.tab === tab));
    const view = {
      tours: viewTours,
      events: viewEvents,
      targets: viewTargets,
      theme: viewTheme,
      profiler: viewProfiler,
      export: viewExport,
    }[tab];
    body.replaceChildren(view());
  }

  render();
  void client
    .call('hello', {})
    .then((hello) => {
      builderBtn.hidden = !hello.builder;
      setTours(hello.tours);
      return Promise.all([refreshState(), pullEvents()]);
    })
    .catch((e: Error) => (status.textContent = e.message));

  return {
    client,
    destroy() {
      disposed = true;
      for (const off of offs) off();
      client.dispose();
      host.remove();
    },
  };
}
