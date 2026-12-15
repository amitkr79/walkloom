/**
 * Builder styles. Every animated property is `transform` or `opacity`, so
 * motion runs on the compositor and never re-lays-out the page; `contain`
 * keeps the builder's own layout from leaking into the host document.
 */
const EASE = 'cubic-bezier(.2, .8, .2, 1)'; // quick out, soft landing (spring-like)

export const BUILDER_CSS = /* @__PURE__ */ (() => `
:host { all: initial; }
* { box-sizing: border-box; }
.app, .stage { font: 13px/1.45 system-ui, -apple-system, 'Segoe UI', sans-serif; }
:host {
  --bg: #ffffff; --bg2: #f5f6f8; --fg: #1d2330; --muted: #6b7385; --line: #e3e6eb;
  --accent: #7c3aed; --accent-fg: #fff; --warn: #b45309; --ok: #15803d; --shadow: 0 18px 50px rgba(15, 18, 30, .22);
  --ease: ${EASE};
}
@media (prefers-color-scheme: dark) {
  :host { --bg: #1b1d23; --bg2: #23262e; --fg: #e6e8ee; --muted: #9aa3b5; --line: #343844;
          --accent: #a78bfa; --accent-fg: #160b2e; --warn: #f0b35a; --ok: #6fd68f; }
}

/* ─── Sidebar ─── */
.sb {
  position: fixed; top: 0; right: 0; bottom: 0; width: min(380px, 100vw); z-index: 2147483645;
  display: flex; flex-direction: column; color: var(--fg); background: var(--bg);
  border-left: 1px solid var(--line); box-shadow: var(--shadow);
  transform: translate3d(100%, 0, 0); transition: transform .32s var(--ease), opacity .2s var(--ease);
  contain: layout paint style; will-change: transform;
}
.sb.open { transform: none; }
.sb.hidden { transform: translate3d(100%, 0, 0); opacity: 0; pointer-events: none; }
.head { display: flex; gap: 6px; align-items: center; padding: 10px; border-bottom: 1px solid var(--line); background: var(--bg2); }
.head input.tour-id { flex: 1; min-width: 0; font-weight: 600; }
.head .who { max-width: 10ch; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11px; color: var(--muted); }
.tabs { display: flex; gap: 2px; padding: 0 8px; border-bottom: 1px solid var(--line); background: var(--bg2); }
.tab { border: 0; background: none; color: var(--muted); padding: 8px 10px; cursor: pointer; font: inherit; position: relative; }
.tab[aria-selected="true"] { color: var(--fg); }
.tab[aria-selected="true"]::after { content: ''; position: absolute; left: 8px; right: 8px; bottom: -1px; height: 2px; background: var(--accent);
  animation: grow .25s var(--ease); transform-origin: center; }
@keyframes grow { from { transform: scaleX(0); } }
.body { flex: 1; overflow: auto; padding: 10px; min-height: 0; overscroll-behavior: contain; }
.view { animation: fade .22s var(--ease); }
@keyframes fade { from { opacity: 0; transform: translate3d(0, 6px, 0); } }
.foot { padding: 8px 10px; border-top: 1px solid var(--line); color: var(--muted); font-size: 12px; min-height: 34px; }

button, select, input, textarea { font: inherit; color: var(--fg); background: var(--bg); border: 1px solid var(--line); border-radius: 7px; padding: 5px 9px; }
button { cursor: pointer; transition: border-color .15s, background .15s, transform .12s var(--ease); }
button:hover:not(:disabled) { border-color: var(--accent); }
button:active:not(:disabled) { transform: scale(.97); }
button:disabled { opacity: .45; cursor: default; }
button.primary { background: var(--accent); color: var(--accent-fg); border-color: var(--accent); }
button.icon { padding: 5px 8px; }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
textarea { width: 100%; resize: vertical; }
label.field { display: grid; gap: 4px; margin-bottom: 10px; color: var(--muted); font-size: 12px; }
label.field > * { color: var(--fg); font-size: 13px; }
.row2 { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.target-row { display: flex; gap: 6px; }
.target-row input { flex: 1; min-width: 0; font-family: ui-monospace, monospace; font-size: 12px; }
.badge { display: inline-block; padding: 1px 7px; border-radius: 99px; font-size: 11px; background: var(--bg2); color: var(--muted); }
.badge.ok { color: var(--ok); } .badge.warn { color: var(--warn); }
.empty { color: var(--muted); }
.actions { display: flex; flex-wrap: wrap; gap: 6px; margin: 8px 0; }

/* Step list: rows lift while dragged and siblings slide (FLIP via WAAPI). */
.list { list-style: none; margin: 0 0 12px; padding: 0; position: relative; }
.item { display: flex; align-items: center; gap: 8px; padding: 7px 8px; margin-bottom: 4px; border: 1px solid var(--line);
  border-radius: 8px; background: var(--bg); cursor: pointer; user-select: none; touch-action: none;
  transition: box-shadow .18s var(--ease), border-color .15s; will-change: transform; }
.item.sel { border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent) inset; }
.item.drag { z-index: 2; box-shadow: var(--shadow); cursor: grabbing; transition: none; }
.item .grip { cursor: grab; color: var(--muted); padding: 0 2px; }
.item .n { color: var(--muted); font-variant-numeric: tabular-nums; width: 1.6em; }
.item .t { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.item .cond { font-size: 11px; color: var(--accent); }

/* Flow graph */
.flow { width: 100%; overflow: auto; border: 1px solid var(--line); border-radius: 8px; background: var(--bg2); }
.flow svg { display: block; }
.flow .node { cursor: grab; transition: transform .28s var(--ease); }
.flow .node.drag { transition: none; cursor: grabbing; }
.flow .node rect { fill: var(--bg); stroke: var(--line); stroke-width: 1.5; }
.flow .node.cond rect { stroke-dasharray: 4 3; stroke: var(--accent); }
.flow .node.sel rect { stroke: var(--accent); stroke-width: 2.5; }
.flow .node text { fill: var(--fg); font: 12px system-ui, sans-serif; pointer-events: none; }
.flow .node text.sub { fill: var(--muted); font-size: 10.5px; }
.flow path { fill: none; stroke: var(--muted); stroke-width: 1.4; opacity: .7; }
pre.code { background: var(--bg2); border: 1px solid var(--line); border-radius: 8px; padding: 10px; overflow: auto; max-height: 50vh;
  font: 11.5px/1.5 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; white-space: pre; }

/* ─── On-page stage ─── */
.stage { position: fixed; inset: 0; pointer-events: none; z-index: 2147483644; contain: strict; }
.hl { position: absolute; left: 0; top: 0; width: 0; height: 0; border: 2px solid var(--accent); border-radius: 6px;
  background: rgba(124, 58, 237, .08); opacity: 0; will-change: transform;
  transition: transform .3s var(--ease), width .3s var(--ease), height .3s var(--ease), opacity .2s; }
.hl.on { opacity: 1; }
.ghost { position: absolute; left: 0; top: 0; width: 300px; max-width: calc(100vw - 16px); pointer-events: auto; opacity: 0;
  color: var(--fg); background: var(--bg); border: 1px solid var(--line); border-radius: 12px; box-shadow: var(--shadow);
  transition: transform .3s var(--ease), opacity .2s var(--ease); will-change: transform; }
.ghost.on { opacity: 1; }
.ghost.drag { transition: opacity .2s; cursor: grabbing; }
.ghost .bar { display: flex; align-items: center; gap: 8px; padding: 6px 10px; cursor: grab; touch-action: none;
  border-bottom: 1px solid var(--line); color: var(--muted); font-size: 11px; }
.ghost .bar .where { margin-left: auto; color: var(--accent); }
.ghost [contenteditable] { outline: none; padding: 2px 4px; margin: -2px -4px; border-radius: 4px; }
.ghost [contenteditable]:hover { background: var(--bg2); }
.ghost [contenteditable]:focus { box-shadow: 0 0 0 2px var(--accent); }
.ghost .gt { font-weight: 650; font-size: 15px; margin: 10px 12px 4px; }
.ghost .gc { margin: 0 12px 12px; color: var(--muted); white-space: pre-wrap; }
.ghost [data-empty]:empty::before { content: attr(data-empty); color: var(--muted); opacity: .7; }
.pill { position: fixed; right: 16px; bottom: 16px; pointer-events: auto; z-index: 2147483647; animation: fade .25s var(--ease); }

@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation-duration: 1ms !important; transition-duration: 1ms !important; }
}
`)();
