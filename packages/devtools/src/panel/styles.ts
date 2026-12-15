export const PANEL_CSS = `
:host { all: initial; display: block; height: 100%; }
* { box-sizing: border-box; }
.bar, .tabs, .body { font: 12px/1.45 system-ui, -apple-system, 'Segoe UI', sans-serif; }
:host {
  --bg: #ffffff; --bg2: #f5f6f8; --fg: #1d2330; --muted: #6b7385; --line: #e3e6eb;
  --accent: #2563eb; --warn: #b45309; --err: #b91c1c; --ok: #15803d; --cur: #eef4ff;
  color: var(--fg); background: var(--bg);
}
@media (prefers-color-scheme: dark) {
  :host { --bg: #1b1d23; --bg2: #23262e; --fg: #e6e8ee; --muted: #9aa3b5; --line: #343844;
          --accent: #7aa2ff; --warn: #f0b35a; --err: #ff8a8a; --ok: #6fd68f; --cur: #263049; }
}
:host { display: flex; flex-direction: column; }
.bar { display: flex; gap: 10px; align-items: center; padding: 6px 10px; border-bottom: 1px solid var(--line); background: var(--bg2); }
.bar strong { font-size: 13px; }
.status { margin-left: auto; color: var(--muted); }
.builder-btn { margin-left: 4px; border: 1px solid var(--accent); background: var(--bg); color: var(--accent); border-radius: 4px; padding: 2px 8px; cursor: pointer; font: inherit; font-size: 11px; white-space: nowrap; }
.builder-btn:hover { background: var(--accent); color: #fff; }
.tabs { display: flex; gap: 2px; padding: 0 6px; border-bottom: 1px solid var(--line); background: var(--bg2); overflow-x: auto; }
.tab { border: 0; background: none; color: var(--muted); padding: 7px 10px; cursor: pointer; font: inherit; border-bottom: 2px solid transparent; }
.tab[aria-selected="true"] { color: var(--fg); border-bottom-color: var(--accent); }
.body { flex: 1; overflow: auto; padding: 10px; min-height: 0; }
button, select, input, textarea { font: inherit; color: var(--fg); background: var(--bg); border: 1px solid var(--line); border-radius: 5px; padding: 3px 8px; }
button { cursor: pointer; }
button:hover { border-color: var(--accent); }
button.link { border: 0; padding: 0; background: none; color: var(--accent); text-align: left; }
textarea { width: 100%; resize: vertical; }
.controls { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin: 6px 0 10px; }
.meta { color: var(--muted); margin: 4px 0; }
.empty { color: var(--muted); }
.mono, code, pre { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11.5px; }
table { width: 100%; border-collapse: collapse; }
th, td { text-align: left; padding: 4px 6px; border-bottom: 1px solid var(--line); vertical-align: top; }
th { color: var(--muted); font-weight: 600; }
tr.current td { background: var(--cur); }
.st-active { color: var(--accent); } .st-completed { color: var(--ok); } .st-skipped { color: var(--warn); }
.warn { color: var(--warn); } .error { color: var(--err); }
.events { display: flex; flex-direction: column; height: 100%; }
.viewport { position: relative; flex: 1; min-height: 240px; overflow: auto; border: 1px solid var(--line); border-radius: 5px; }
.spacer { width: 1px; }
.rows { position: absolute; top: 0; left: 0; right: 0; will-change: transform; }
.row { height: 22px; line-height: 22px; display: flex; gap: 8px; padding: 0 8px; white-space: nowrap; overflow: hidden; font-family: ui-monospace, monospace; font-size: 11.5px; }
.row .time { color: var(--muted); flex: none; }
.row .ev { flex: none; min-width: 130px; }
.row .data { color: var(--muted); overflow: hidden; text-overflow: ellipsis; }
.ev-tour .ev { color: var(--accent); } .ev-target .ev { color: var(--warn); }
.theme { display: grid; gap: 6px; }
.var { display: grid; grid-template-columns: minmax(160px, 1fr) auto minmax(120px, 1fr) auto; gap: 6px; align-items: center; }
.var input[type="color"] { padding: 0; width: 28px; height: 22px; }
pre.code { background: var(--bg2); border: 1px solid var(--line); border-radius: 5px; padding: 10px; overflow: auto; max-height: 60vh; white-space: pre; }
`;
