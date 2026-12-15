import {
  WalkLoomEngine,
  resolveTarget,
  type Placement,
  type StepConfig,
  type TargetConfig,
  type WalkLoomConfig,
} from '@walkloom/core';
import { WalkLoomUI } from '@walkloom/ui';
import { CODEGEN_TARGETS, generateTourCode, type CodegenTarget } from '../codegen';
import { h, styleEl } from '../dom';
import {
  configFromDoc,
  createStore,
  docFromConfig,
  insertStep,
  moveStep,
  removeStep,
  renameTour,
  updateStep,
  type BuilderDoc,
  type BuilderStep,
  type BuilderStore,
} from './model';
import { layoutFlow, placeBox, placementFromPoint, type Rect } from './geometry';
import { pickElement, targetFor } from './picker';
import { readShareFromHash, shareUrl } from './share';
import { BUILDER_CSS } from './styles';

export { placementFromPoint, layoutFlow, placeBox } from './geometry';
export { encodeShare, decodeShare, shareUrl, readShareFromHash } from './share';
export { pickElement, targetFor } from './picker';
export * from './model';

/** Builder actions a host can allow or deny through `authorize`. */
export type BuilderAction = 'open' | 'save' | 'share' | 'import';

/** The signed-in editor, as the host's own login knows them. */
export interface BuilderUser {
  id: string;
  name?: string;
}

export interface BuilderOptions {
  /** Tour to edit. Default: a shared link in the URL, then the autosaved draft, then empty. */
  config?: WalkLoomConfig;
  /**
   * Called by the Save button (e.g. `walkloom build` writes the file). Gets the
   * signed-in `user`, so the host's API can attribute and authorize the write.
   */
  onSave?: (config: WalkLoomConfig, context: { user?: BuilderUser }) => void | Promise<void>;
  /** The signed-in editor. Shown in the header and passed to `onSave` and `authorize`. */
  user?: BuilderUser;
  /**
   * Gate for each action, checked when it happens; return false to deny.
   * `open` is checked before anything mounts (a denial rejects `openBuilder`);
   * `import` also covers drafts opened from a share link. This is a UX gate:
   * enforce the same rule on the server that receives `onSave`.
   */
  authorize?: (
    action: BuilderAction,
    context: { user?: BuilderUser },
  ) => boolean | Promise<boolean>;
  /** CSP nonce for the builder's style elements (default: `setGlobalNonce`). */
  nonce?: string;
  /** localStorage key for crash-safe autosave; `false` disables it. */
  storageKey?: string | false;
  /**
   * Called once when the builder closes, however it was closed (its own ×, or
   * `handle.close()`), so a host can keep its own "builder open" state in step.
   */
  onClose?: () => void;
}

export interface BuilderHandle {
  store: BuilderStore;
  getConfig(): WalkLoomConfig;
  close(): void;
}

type Tab = 'steps' | 'flow' | 'export';
const PLACEMENTS: Placement[] = [
  'top',
  'top-start',
  'top-end',
  'bottom',
  'bottom-start',
  'bottom-end',
  'left',
  'left-start',
  'left-end',
  'right',
  'right-start',
  'right-end',
];
const TYPES = ['tooltip', 'modal', 'slideout', 'hotspot', 'beacon', 'banner'] as const;
const reducedMotion = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

const isOwn = (el: Element) =>
  !!el.closest('[data-walkloom-builder]') || !!el.closest('[data-walkloom-devtools]');

function resolveEl(target: StepConfig['target']): Element | null {
  if (target === undefined || target === '') return null;
  try {
    return resolveTarget(target as string | TargetConfig)?.element ?? null;
  } catch {
    return null;
  }
}

function targetText(target: StepConfig['target']): string {
  if (target === undefined) return '';
  return typeof target === 'string' ? target : JSON.stringify(target);
}

function parseTarget(text: string): StepConfig['target'] {
  const t = text.trim();
  if (!t) return undefined;
  if (t.startsWith('{')) {
    try {
      return JSON.parse(t) as TargetConfig;
    } catch {
      return t;
    }
  }
  return t;
}

const list = (v: string) =>
  v
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);

/**
 * Opens the visual builder on the current page.
 *
 * Performance model: nothing runs while the page is idle. Edits, scrolls and
 * resizes only mark the stage dirty; one `requestAnimationFrame` then does all
 * layout reads (target rect, viewport) before all writes (transforms), so the
 * builder never forces a synchronous reflow loop. Re-rendering is incremental:
 * structural sharing means an unchanged step keeps its object identity, so the
 * step list compares references (O(1) per row) and touches only rows that
 * actually changed — typing in a field rebuilds nothing else.
 */
export async function openBuilder(options: BuilderOptions = {}): Promise<BuilderHandle> {
  const allowed = async (action: BuilderAction): Promise<boolean> =>
    !options.authorize || (await options.authorize(action, { user: options.user })) !== false;
  if (!(await allowed('open'))) throw new Error('Not allowed to open the WalkLoom builder.');
  const key =
    options.storageKey === false
      ? null
      : `walkloom-builder:${options.storageKey ?? location.pathname}`;
  const loadDraft = (): WalkLoomConfig | null => {
    if (!key) return null;
    try {
      const raw = localStorage.getItem(key);
      return raw ? (JSON.parse(raw) as WalkLoomConfig) : null;
    } catch {
      return null;
    }
  };
  const shared = (await allowed('import')) ? await readShareFromHash().catch(() => null) : null;
  const initial = shared ?? options.config ?? loadDraft() ?? { id: 'new-tour', steps: [] };
  const store = createStore(docFromConfig(initial));

  let selected: string | null = store.doc.steps[0]?.id ?? null;
  let tab: Tab = 'steps';
  let exportTarget: CodegenTarget = 'react';
  let previewing: { engine: WalkLoomEngine; ui: WalkLoomUI } | null = null;
  let closed = false;
  const stepById = (id: string | null) => store.doc.steps.find((s) => s.id === id) ?? null;

  // ─── Shell ─────────────────────────────────────────────

  const appHost = h('div', { 'data-walkloom-builder': 'app' });
  const stageHost = h('div', { 'data-walkloom-builder': 'stage' });
  const app = appHost.attachShadow({ mode: 'open' });
  const stageRoot = stageHost.attachShadow({ mode: 'open' });
  app.append(styleEl(BUILDER_CSS, options.nonce));
  stageRoot.append(styleEl(BUILDER_CSS, options.nonce));
  document.documentElement.append(stageHost, appHost);

  const foot = h('div', { class: 'foot', role: 'status', 'aria-live': 'polite' });
  let footTimer: ReturnType<typeof setTimeout> | null = null;
  const say = (message: string) => {
    foot.textContent = message;
    if (footTimer) clearTimeout(footTimer);
    footTimer = setTimeout(() => (foot.textContent = ''), 4000);
  };

  const tourId = h('input', {
    class: 'tour-id',
    'aria-label': 'Tour id',
    value: store.doc.id,
    oninput: () => store.apply((d) => renameTour(d, tourId.value.trim() || 'tour'), 'tour.id'),
  });
  const undoBtn = h(
    'button',
    { class: 'icon', title: 'Undo (Ctrl+Z)', 'aria-label': 'Undo', onclick: () => store.undo() },
    '↶',
  );
  const redoBtn = h(
    'button',
    {
      class: 'icon',
      title: 'Redo (Ctrl+Shift+Z)',
      'aria-label': 'Redo',
      onclick: () => store.redo(),
    },
    '↷',
  );
  const previewBtn = h('button', { class: 'primary', onclick: () => startPreview() }, '▶ Preview');
  const closeBtn = h(
    'button',
    { class: 'icon', 'aria-label': 'Close builder', onclick: () => handle.close() },
    '×',
  );
  const tabBtns = (['steps', 'flow', 'export'] as Tab[]).map((t) =>
    h(
      'button',
      { class: 'tab', role: 'tab', 'data-tab': t, onclick: () => setTab(t) },
      t[0]!.toUpperCase() + t.slice(1),
    ),
  );
  const body = h('div', { class: 'body' });
  const sidebar = h(
    'aside',
    { class: 'sb', 'aria-label': 'WalkLoom builder' },
    h(
      'div',
      { class: 'head' },
      tourId,
      options.user
        ? h(
            'span',
            { class: 'who', title: `Signed in as ${options.user.id}` },
            options.user.name ?? options.user.id,
          )
        : null,
      undoBtn,
      redoBtn,
      previewBtn,
      closeBtn,
    ),
    h('div', { class: 'tabs', role: 'tablist' }, ...tabBtns),
    body,
    foot,
  );
  app.append(sidebar);
  // Slide in on the next frame so the transition runs from the off-screen state.
  requestAnimationFrame(() => sidebar.classList.add('open'));

  // ─── Stage: highlight + ghost tooltip ─────────────────

  const hl = h('div', { class: 'hl' });
  const ghostTitle = h('div', {
    class: 'gt',
    contenteditable: 'true',
    spellcheck: 'true',
    'data-empty': 'Title',
  });
  const ghostContent = h('div', {
    class: 'gc',
    contenteditable: 'true',
    spellcheck: 'true',
    'data-empty': 'Describe this step…',
  });
  const ghostWhere = h('span', { class: 'where' });
  const ghostBar = h(
    'div',
    { class: 'bar', title: 'Drag to place the tooltip' },
    '⠿ drag to place',
    ghostWhere,
  );
  const ghost = h(
    'div',
    { class: 'ghost', role: 'group', 'aria-label': 'Step preview' },
    ghostBar,
    ghostTitle,
    ghostContent,
  );
  stageRoot.append(h('div', { class: 'stage' }, hl, ghost));

  let ghostSize = { width: 300, height: 120 };
  const ro = new ResizeObserver(([entry]) => {
    const box = entry!.borderBoxSize?.[0];
    ghostSize = box
      ? { width: box.inlineSize, height: box.blockSize }
      : { width: ghost.offsetWidth, height: ghost.offsetHeight };
    invalidate();
  });
  ro.observe(ghost);

  let dragging: { dx: number; dy: number; x: number; y: number } | null = null;
  let frame: number | null = null;
  const invalidate = () => {
    frame ??= requestAnimationFrame(paint);
  };

  /** One frame: all reads, then all writes. */
  function paint(): void {
    frame = null;
    const step = stepById(selected);
    const el = step && !previewing ? resolveEl(step.target) : null;
    // Reads
    const r: Rect | null = el ? el.getBoundingClientRect() : null;
    const vw = innerWidth;
    const vh = innerHeight;
    // Writes
    if (!step || !r) {
      hl.classList.remove('on');
      ghost.classList.remove('on');
      return;
    }
    hl.classList.add('on');
    hl.style.transform = `translate3d(${r.left - 4}px, ${r.top - 4}px, 0)`;
    hl.style.width = `${r.width + 8}px`;
    hl.style.height = `${r.height + 8}px`;
    ghost.classList.add('on');
    if (dragging) {
      ghost.style.transform = `translate3d(${dragging.x}px, ${dragging.y}px, 0)`;
      const live = placementFromPoint(r, {
        x: dragging.x + ghostSize.width / 2,
        y: dragging.y + ghostSize.height / 2,
      });
      ghostWhere.textContent = live;
      return;
    }
    const placement = step.placement ?? 'bottom';
    const pos = placeBox(r, ghostSize, placement, { width: vw, height: vh });
    ghost.style.transform = `translate3d(${pos.x}px, ${pos.y}px, 0)`;
    ghostWhere.textContent = placement;
  }

  /** Writes ghost text only when it differs and the user is not typing in it. */
  function syncGhostText(): void {
    const step = stepById(selected);
    const focused = stageRoot.activeElement;
    if (focused !== ghostTitle && ghostTitle.textContent !== (step?.title ?? ''))
      ghostTitle.textContent = step?.title ?? '';
    if (focused !== ghostContent && ghostContent.textContent !== (step?.content ?? ''))
      ghostContent.textContent = step?.content ?? '';
  }
  const editGhost = (field: 'title' | 'content', node: HTMLElement) =>
    node.addEventListener('input', () => {
      const id = selected;
      if (id)
        store.apply(
          (d) => updateStep(d, id, { [field]: node.textContent ?? '' }),
          `${id}.${field}`,
        );
    });
  editGhost('title', ghostTitle);
  editGhost('content', ghostContent);
  // Keep keystrokes in the ghost from reaching the app's shortcuts.
  for (const n of [ghostTitle, ghostContent])
    n.addEventListener('keydown', (e) => e.stopPropagation());

  // Drag the ghost; on release snap to the placement under its center.
  ghostBar.addEventListener('pointerdown', (e) => {
    const step = stepById(selected);
    const el = step ? resolveEl(step.target) : null;
    if (!step || !el) return;
    e.preventDefault();
    ghostBar.setPointerCapture(e.pointerId);
    const g = ghost.getBoundingClientRect();
    dragging = { dx: e.clientX - g.left, dy: e.clientY - g.top, x: g.left, y: g.top };
    ghost.classList.add('drag');
    const move = (ev: PointerEvent) => {
      dragging = { ...dragging!, x: ev.clientX - dragging!.dx, y: ev.clientY - dragging!.dy };
      invalidate();
    };
    const up = () => {
      ghostBar.removeEventListener('pointermove', move);
      ghostBar.removeEventListener('pointerup', up);
      ghostBar.removeEventListener('pointercancel', up);
      const d = dragging!;
      dragging = null;
      ghost.classList.remove('drag');
      const placement = placementFromPoint(el.getBoundingClientRect(), {
        x: d.x + ghostSize.width / 2,
        y: d.y + ghostSize.height / 2,
      });
      const id = step.id;
      store.apply((doc) => updateStep(doc, id, { placement }));
      say(`Placement: ${placement}`);
      invalidate(); // transition animates the snap
    };
    ghostBar.addEventListener('pointermove', move);
    ghostBar.addEventListener('pointerup', up);
    ghostBar.addEventListener('pointercancel', up);
  });

  addEventListener('scroll', invalidate, { capture: true, passive: true });
  addEventListener('resize', invalidate, { passive: true });
  // Page re-renders can move the target; observe cheaply and coalesce to one paint.
  const mo = new MutationObserver(invalidate);
  mo.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['class', 'style', 'hidden'],
  });

  // ─── Steps view (incremental, FLIP-animated) ──────────

  const listEl = h('ol', { class: 'list', 'aria-label': 'Steps' });
  const rows = new Map<
    string,
    { li: HTMLLIElement; step: BuilderStep | null; index: number; selected: boolean }
  >();
  const editor = h('div', {});

  function renderRow(
    row: { li: HTMLLIElement },
    step: BuilderStep,
    index: number,
    isSel: boolean,
  ): void {
    const cond =
      step.when && Object.keys(step.when).length
        ? h('span', { class: 'cond', title: 'Shown only when its condition matches' }, 'if…')
        : null;
    row.li.replaceChildren(
      h('span', { class: 'grip', 'aria-hidden': 'true' }, '⠿'),
      h('span', { class: 'n' }, String(index + 1)),
      h('span', { class: 't' }, step.title || '(untitled)'),
      ...(cond ? [cond] : []),
    );
    row.li.className = isSel ? 'item sel' : 'item';
    row.li.setAttribute('aria-selected', String(isSel));
  }

  function renderList(): void {
    const steps = store.doc.steps;
    // FLIP: First — remember where rows were.
    const before = new Map<string, number>();
    if (!reducedMotion())
      for (const [id, r] of rows) before.set(id, r.li.getBoundingClientRect().top);

    const keep = new Set(steps.map((s) => s.id));
    for (const [id, r] of rows) {
      if (keep.has(id)) continue;
      r.li.remove();
      rows.delete(id);
    }

    steps.forEach((step, index) => {
      let row = rows.get(step.id);
      if (!row) {
        const li = h('li', { role: 'option', tabindex: '0', 'data-id': step.id });
        row = { li, step: null, index: -1, selected: false };
        rows.set(step.id, row);
        attachRowDrag(li, step.id);
      }
      const isSel = step.id === selected;
      // Identity check: unchanged steps cost nothing.
      if (row.step !== step || row.index !== index || row.selected !== isSel) {
        renderRow(row, step, index, isSel);
        row.step = step;
        row.index = index;
        row.selected = isSel;
      }
      if (listEl.children[index] !== row.li)
        listEl.insertBefore(row.li, listEl.children[index] ?? null);
    });

    // Last, Invert, Play — on the compositor.
    for (const [id, top] of before) {
      const row = rows.get(id);
      if (!row || row.li.classList.contains('drag')) continue;
      const delta = top - row.li.getBoundingClientRect().top;
      if (Math.abs(delta) > 0.5) {
        row.li.animate([{ transform: `translate3d(0, ${delta}px, 0)` }, { transform: 'none' }], {
          duration: 260,
          easing: 'cubic-bezier(.2,.8,.2,1)',
        });
      }
    }
  }

  /** Pointer-driven reorder: the row follows the finger; siblings FLIP on drop. */
  function attachRowDrag(li: HTMLLIElement, id: string): void {
    li.addEventListener('click', () => select(id));
    li.addEventListener('keydown', (e) => {
      const i = store.doc.steps.findIndex((s) => s.id === id);
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        select(id);
      } else if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        e.preventDefault();
        store.apply((d) => moveStep(d, id, i + (e.key === 'ArrowUp' ? -1 : 1)));
        requestAnimationFrame(() => rows.get(id)?.li.focus());
      }
    });
    li.addEventListener('pointerdown', (e) => {
      if (!(e.target as Element).closest('.grip')) return;
      e.preventDefault();
      li.setPointerCapture(e.pointerId);
      const startY = e.clientY;
      const siblings = [...rows.values()].map((r) => ({
        id: r.li.dataset.id!,
        rect: r.li.getBoundingClientRect(),
      }));
      li.classList.add('drag');
      let over = store.doc.steps.findIndex((s) => s.id === id);
      const move = (ev: PointerEvent) => {
        const dy = ev.clientY - startY;
        li.style.transform = `translate3d(0, ${dy}px, 0) scale(1.02)`;
        const y = ev.clientY;
        // Index under the pointer from cached rects: no layout reads while dragging.
        over = siblings.filter((s) => s.rect.top + s.rect.height / 2 < y && s.id !== id).length;
      };
      const up = () => {
        li.removeEventListener('pointermove', move);
        li.removeEventListener('pointerup', up);
        li.removeEventListener('pointercancel', up);
        li.classList.remove('drag');
        li.style.transform = '';
        store.apply((d) => moveStep(d, id, over));
      };
      li.addEventListener('pointermove', move);
      li.addEventListener('pointerup', up);
      li.addEventListener('pointercancel', up);
    });
  }

  const fieldRefs = new Map<string, HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>();
  const matchBadge = h('span', { class: 'badge' });

  function renderEditor(): void {
    const step = stepById(selected);
    fieldRefs.clear();
    if (!step) {
      editor.replaceChildren(
        h(
          'p',
          { class: 'empty' },
          store.doc.steps.length
            ? 'Select a step.'
            : 'No steps yet. Add one and click the element it should point at.',
        ),
      );
      return;
    }
    const id = step.id;
    const set = (patch: Partial<StepConfig>, coalesce?: string) =>
      store.apply((d) => updateStep(d, id, patch), coalesce ? `${id}.${coalesce}` : undefined);
    const field = <T extends HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
      name: string,
      el: T,
    ) => {
      fieldRefs.set(name, el);
      return el;
    };
    const targetInput = field(
      'target',
      h('input', {
        'aria-label': 'Target',
        value: targetText(step.target),
        placeholder: 'data-tour value or {"selector": "…"}',
        oninput: () => set({ target: parseTarget(targetInput.value) }, 'target'),
      }),
    );
    editor.replaceChildren(
      h(
        'label',
        { class: 'field' },
        'Target',
        h(
          'div',
          { class: 'target-row' },
          targetInput,
          h('button', { onclick: () => void repick(id) }, '⌖ Pick'),
        ),
      ),
      h('p', {}, matchBadge),
      h(
        'label',
        { class: 'field' },
        'Title',
        field(
          'title',
          h('input', {
            value: step.title ?? '',
            oninput: (e: Event) => set({ title: (e.target as HTMLInputElement).value }, 'title'),
          }),
        ),
      ),
      h(
        'label',
        { class: 'field' },
        'Content',
        field(
          'content',
          h('textarea', {
            rows: 3,
            value: step.content ?? '',
            oninput: (e: Event) =>
              set({ content: (e.target as HTMLTextAreaElement).value }, 'content'),
          }),
        ),
      ),
      h(
        'div',
        { class: 'row2' },
        h(
          'label',
          { class: 'field' },
          'Type',
          field(
            'type',
            h(
              'select',
              {
                onchange: (e: Event) =>
                  set({ type: (e.target as HTMLSelectElement).value as StepConfig['type'] }),
              },
              ...TYPES.map((t) =>
                h('option', { value: t, selected: (step.type ?? 'tooltip') === t }, t),
              ),
            ),
          ),
        ),
        h(
          'label',
          { class: 'field' },
          'Placement',
          field(
            'placement',
            h(
              'select',
              {
                onchange: (e: Event) =>
                  set({ placement: (e.target as HTMLSelectElement).value as Placement }),
              },
              ...PLACEMENTS.map((p) =>
                h('option', { value: p, selected: (step.placement ?? 'bottom') === p }, p),
              ),
            ),
          ),
        ),
      ),
      h(
        'div',
        { class: 'row2' },
        h(
          'label',
          { class: 'field' },
          'Only for roles',
          field(
            'roles',
            h('input', {
              placeholder: 'admin, owner',
              value: step.when?.userRole?.join(', ') ?? '',
              oninput: (e: Event) =>
                set(
                  { when: whenWith(step, 'userRole', list((e.target as HTMLInputElement).value)) },
                  'roles',
                ),
            }),
          ),
        ),
        h(
          'label',
          { class: 'field' },
          'Only for plans',
          field(
            'plans',
            h('input', {
              placeholder: 'pro, team',
              value: step.when?.plan?.join(', ') ?? '',
              oninput: (e: Event) =>
                set(
                  { when: whenWith(step, 'plan', list((e.target as HTMLInputElement).value)) },
                  'plans',
                ),
            }),
          ),
        ),
      ),
      h(
        'div',
        { class: 'actions' },
        h(
          'button',
          {
            onclick: () => {
              const i = store.doc.steps.findIndex((s) => s.id === id);
              store.apply((d) => removeStep(d, id));
              selected = store.doc.steps[Math.min(i, store.doc.steps.length - 1)]?.id ?? null;
              render();
              say('Step deleted (Ctrl+Z to undo)');
            },
          },
          'Delete step',
        ),
      ),
    );
    updateMatches(step);
  }

  function whenWith(
    step: BuilderStep,
    key: 'userRole' | 'plan',
    values: string[],
  ): StepConfig['when'] {
    const next = { ...(step.when ?? {}) } as NonNullable<StepConfig['when']>;
    if (values.length) next[key] = values;
    else delete next[key];
    return Object.keys(next).length ? next : undefined;
  }

  function updateMatches(step: BuilderStep): void {
    if (step.target === undefined) {
      matchBadge.className = 'badge';
      matchBadge.textContent =
        step.type === 'modal' || step.type === 'banner' || step.type === 'slideout'
          ? 'No target needed'
          : 'No target';
      return;
    }
    const el = resolveEl(step.target);
    const matches = el ? targetFor(el).matches : 0;
    matchBadge.className = el ? (matches > 1 ? 'badge warn' : 'badge ok') : 'badge warn';
    matchBadge.textContent = el
      ? matches > 1
        ? `Found · ${matches} similar elements, first visible wins`
        : 'Found on this page'
      : 'Not on this page';
  }

  /** Refreshes editor fields from the doc without clobbering the one being typed in. */
  function syncEditor(): void {
    const step = stepById(selected);
    if (!step) return;
    const values: Record<string, string> = {
      target: targetText(step.target),
      title: step.title ?? '',
      content: step.content ?? '',
      type: step.type ?? 'tooltip',
      placement: step.placement ?? 'bottom',
      roles: step.when?.userRole?.join(', ') ?? '',
      plans: step.when?.plan?.join(', ') ?? '',
    };
    const active = app.activeElement;
    for (const [name, el] of fieldRefs) {
      if (el === active) continue;
      // Lists are compared normalized so "a,b" being typed is not reformatted.
      if (el.value !== values[name]) el.value = values[name]!;
    }
    updateMatches(step);
  }

  async function addStep(): Promise<void> {
    say('Click the element this step should point at (Esc: no target).');
    sidebar.classList.add('hidden');
    const pick = await pickElement({ ignore: isOwn, nonce: options.nonce });
    sidebar.classList.remove('hidden');
    const at = selected
      ? store.doc.steps.findIndex((s) => s.id === selected) + 1
      : store.doc.steps.length;
    store.apply((d) =>
      insertStep(
        d,
        pick
          ? { target: pick.target, title: 'New step', content: '' }
          : { type: 'modal', title: 'New step' },
        at,
      ),
    );
    selected = store.doc.steps[at]?.id ?? selected;
    render();
    say(
      pick
        ? pick.matches > 1
          ? `Added. Heads-up: ${pick.matches} elements match this target.`
          : 'Added.'
        : 'Added a modal step (no target).',
    );
    requestAnimationFrame(() => (stageRoot.querySelector('.gt') as HTMLElement | null)?.focus());
  }

  async function repick(id: string): Promise<void> {
    sidebar.classList.add('hidden');
    const pick = await pickElement({ ignore: isOwn, nonce: options.nonce });
    sidebar.classList.remove('hidden');
    if (!pick) return;
    store.apply((d) => updateStep(d, id, { target: pick.target }));
    say(pick.matches > 1 ? `Target set; ${pick.matches} elements match it.` : 'Target set.');
  }

  function select(id: string): void {
    if (selected === id) return;
    selected = id;
    renderList();
    renderEditor();
    syncGhostText();
    invalidate();
    // Bring the target into view smoothly when it is off screen.
    const el = resolveEl(stepById(id)?.target);
    if (el) {
      const r = el.getBoundingClientRect();
      if (r.bottom < 0 || r.top > innerHeight)
        el.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'center' });
    }
  }

  const viewSteps = () =>
    h(
      'div',
      { class: 'view' },
      listEl,
      h(
        'div',
        { class: 'actions' },
        h('button', { class: 'primary', onclick: () => void addStep() }, '+ Add step'),
      ),
      editor,
    );

  // ─── Flow view ─────────────────────────────────────────

  function viewFlow(): HTMLElement {
    const flow = layoutFlow(store.doc.steps);
    const W = 150,
      H = 52,
      GX = 40,
      GY = 22,
      PAD = 16;
    const x = (layer: number) => PAD + layer * (W + GX);
    const y = (lane: number) => PAD + lane * (H + GY);
    const width = PAD * 2 + Math.max(1, flow.layers) * (W + GX) - GX;
    const height = PAD * 2 + flow.lanes * (H + GY) - GY;
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('width', String(width));
    svg.setAttribute('height', String(height));
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'Tour flow');
    const pos = new Map(flow.nodes.map((n) => [n.id, n]));
    for (const e of flow.edges) {
      const a = pos.get(e.from)!;
      const b = pos.get(e.to)!;
      const x1 = x(a.layer) + W,
        y1 = y(a.lane) + H / 2,
        x2 = x(b.layer),
        y2 = y(b.lane) + H / 2;
      const path = document.createElementNS(NS, 'path');
      const mid = (x1 + x2) / 2;
      path.setAttribute('d', `M${x1} ${y1}C${mid} ${y1} ${mid} ${y2} ${x2} ${y2}`);
      svg.append(path);
    }
    for (const n of flow.nodes) {
      const step = store.doc.steps[n.index]!;
      const g = document.createElementNS(NS, 'g');
      g.setAttribute(
        'class',
        `node${n.conditional ? ' cond' : ''}${step.id === selected ? ' sel' : ''}`,
      );
      g.style.transform = `translate(${x(n.layer)}px, ${y(n.lane)}px)`;
      g.innerHTML = `<rect width="${W}" height="${H}" rx="9"></rect><text x="10" y="21"></text><text class="sub" x="10" y="38"></text>`;
      const [, t1, t2] = g.children;
      t1!.textContent = `${n.index + 1}. ${(step.title || '(untitled)').slice(0, 18)}`;
      t2!.textContent = n.conditional
        ? `if ${[...(step.when?.userRole ?? []), ...(step.when?.plan ?? [])].join(', ').slice(0, 20)}`
        : (step.type ?? 'tooltip');
      // Drag horizontally to reorder; a click selects.
      g.addEventListener('pointerdown', (e) => {
        g.setPointerCapture(e.pointerId);
        const sx = e.clientX;
        let moved = false;
        g.classList.add('drag');
        const move = (ev: PointerEvent) => {
          const dx = ev.clientX - sx;
          if (Math.abs(dx) > 4) moved = true;
          g.style.transform = `translate(${x(n.layer) + dx}px, ${y(n.lane)}px)`;
        };
        const up = (ev: PointerEvent) => {
          g.removeEventListener('pointermove', move);
          g.removeEventListener('pointerup', up);
          g.classList.remove('drag');
          if (!moved) {
            select(step.id);
            setTab('flow');
            return;
          }
          // The layer the node was dropped on → the index of that layer's first step.
          const layer = Math.max(
            0,
            Math.min(flow.layers - 1, Math.round((x(n.layer) + ev.clientX - sx - PAD) / (W + GX))),
          );
          const targetIndex = flow.nodes.find((m) => m.layer === layer)?.index ?? n.index;
          store.apply((d) => moveStep(d, step.id, targetIndex));
        };
        g.addEventListener('pointermove', move);
        g.addEventListener('pointerup', up);
      });
      svg.append(g);
    }
    return h(
      'div',
      { class: 'view' },
      h(
        'p',
        { class: 'empty' },
        'Drag a node sideways to reorder. Dashed nodes are branches: give a step a role or plan condition and consecutive branches sit side by side.',
      ),
      h('div', { class: 'flow' }, svg),
    );
  }

  // ─── Export / import / share ──────────────────────────

  function viewExport(): HTMLElement {
    const code = h('pre', { class: 'code' });
    const warnings = h('div', {});
    const refresh = () => {
      const r = generateTourCode(configFromDoc(store.doc), exportTarget);
      code.textContent = r.code;
      warnings.replaceChildren(
        ...r.warnings.map((w) => h('p', { class: 'badge warn' }, `Not exported: ${w}`)),
      );
      return r;
    };
    const fmt = h(
      'select',
      {
        'aria-label': 'Export format',
        onchange: () => ((exportTarget = fmt.value as CodegenTarget), refresh()),
      },
      ...CODEGEN_TARGETS.map((t) => h('option', { value: t, selected: t === exportTarget }, t)),
    );
    const importBox = h('textarea', {
      rows: 4,
      placeholder: 'Paste a tour JSON config to import…',
    });
    const fileInput = h('input', {
      type: 'file',
      accept: '.json,application/json',
      'aria-label': 'Import JSON file',
      onchange: async () => {
        const file = fileInput.files?.[0];
        if (file) void importConfig(await file.text());
      },
    });
    refresh();
    return h(
      'div',
      { class: 'view' },
      h(
        'div',
        { class: 'actions' },
        fmt,
        h(
          'button',
          {
            onclick: () =>
              void navigator.clipboard?.writeText(code.textContent ?? '').then(
                () => say('Copied.'),
                () => say('Copy failed.'),
              ),
          },
          'Copy',
        ),
        h('button', { onclick: () => download(refresh()) }, 'Download'),
        options.onSave
          ? h('button', { class: 'primary', onclick: () => void save() }, 'Save')
          : null,
      ),
      warnings,
      code,
      h('h4', {}, 'Share'),
      h(
        'div',
        { class: 'actions' },
        h('button', { onclick: () => void share() }, 'Copy share link'),
      ),
      h('h4', {}, 'Import'),
      importBox,
      h(
        'div',
        { class: 'actions' },
        h('button', { onclick: () => void importConfig(importBox.value) }, 'Import pasted JSON'),
        fileInput,
      ),
    );
  }

  function download(result: { code: string; filename: string }): void {
    const url = URL.createObjectURL(new Blob([result.code], { type: 'text/plain' }));
    const a = h('a', { href: url, download: result.filename });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function importConfig(text: string): Promise<void> {
    if (!(await allowed('import'))) return say('You are not allowed to import tours.');
    try {
      const config = JSON.parse(text) as WalkLoomConfig;
      if (!config || !Array.isArray(config.steps)) throw new Error('missing "steps" array');
      store.replace(docFromConfig(config));
      selected = store.doc.steps[0]?.id ?? null;
      tourId.value = store.doc.id;
      render();
      say(`Imported ${store.doc.steps.length} steps (Ctrl+Z to undo).`);
    } catch (e) {
      say(`Import failed: ${(e as Error).message}`);
    }
  }

  async function share(): Promise<void> {
    if (!(await allowed('share'))) return say('You are not allowed to share this tour.');
    try {
      const url = await shareUrl(configFromDoc(store.doc));
      await navigator.clipboard?.writeText(url);
      say('Share link copied. Anyone with it can open and edit this draft.');
    } catch (e) {
      say((e as Error).message);
    }
  }

  async function save(): Promise<void> {
    if (!(await allowed('save'))) return say('You are not allowed to save this tour.');
    try {
      await options.onSave?.(configFromDoc(store.doc), { user: options.user });
      say('Saved.');
    } catch (e) {
      say(`Save failed: ${(e as Error).message}`);
    }
  }

  // ─── Preview (the real engine and UI) ─────────────────

  const pill = h(
    'button',
    { class: 'pill primary', onclick: () => stopPreview() },
    '■ Exit preview',
  );
  async function startPreview(): Promise<void> {
    if (previewing || !store.doc.steps.length) return;
    sidebar.classList.add('hidden');
    invalidate();
    const engine = new WalkLoomEngine({
      ...configFromDoc(store.doc),
      id: `${store.doc.id}__preview`,
    });
    const ui = new WalkLoomUI(engine);
    previewing = { engine, ui };
    stageRoot.append(pill);
    engine.on('tour:complete', () => stopPreview());
    engine.on('tour:skip', () => stopPreview());
    await ui.init();
    const at = Math.max(
      0,
      store.doc.steps.findIndex((s) => s.id === selected),
    );
    await engine.start(at);
  }
  function stopPreview(): void {
    if (!previewing) return;
    const { engine, ui } = previewing;
    previewing = null;
    queueMicrotask(() => {
      ui.destroy();
      engine.destroy();
    });
    pill.remove();
    sidebar.classList.remove('hidden');
    invalidate();
  }

  // ─── Wiring ────────────────────────────────────────────

  function setTab(next: Tab): void {
    tab = next;
    render();
  }

  function render(): void {
    for (const b of tabBtns) b.setAttribute('aria-selected', String(b.dataset.tab === tab));
    if (tab === 'steps') {
      body.replaceChildren(viewSteps());
      renderList();
      renderEditor();
    } else {
      body.replaceChildren(tab === 'flow' ? viewFlow() : viewExport());
    }
    syncGhostText();
    syncChrome();
    invalidate();
  }

  function syncChrome(): void {
    undoBtn.disabled = !store.canUndo;
    redoBtn.disabled = !store.canRedo;
    previewBtn.disabled = !store.doc.steps.length;
    if (app.activeElement !== tourId && tourId.value !== store.doc.id) tourId.value = store.doc.id;
  }

  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let prevDoc: BuilderDoc = store.doc;
  const offStore = store.subscribe((doc) => {
    if (selected && !doc.steps.some((s) => s.id === selected)) selected = doc.steps[0]?.id ?? null;
    // Only what changed: list rows by identity, fields without clobbering focus.
    const structural =
      doc.steps.length !== prevDoc.steps.length ||
      doc.steps.some((s, i) => s.id !== prevDoc.steps[i]?.id);
    if (tab === 'steps') {
      renderList();
      if (structural || !fieldRefs.size) renderEditor();
      else syncEditor();
    } else if (tab === 'flow') {
      body.replaceChildren(viewFlow());
    }
    prevDoc = doc;
    syncGhostText();
    syncChrome();
    invalidate();
    // Crash-safe autosave, debounced so typing does not hammer storage.
    if (key) {
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = setTimeout(() => {
        try {
          localStorage.setItem(key, JSON.stringify(configFromDoc(store.doc)));
        } catch {
          // storage full or blocked: the draft lives on in memory
        }
      }, 400);
    }
  });

  const onKey = (e: KeyboardEvent) => {
    const path = e.composedPath();
    const inBuilder = path.includes(appHost) || path.includes(stageHost);
    const typing = path.some(
      (n) =>
        n instanceof HTMLElement &&
        (n.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(n.tagName)),
    );
    if (e.key === 'Escape' && previewing) return stopPreview();
    if (!inBuilder || typing) return; // native text undo inside fields
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) store.redo();
      else store.undo();
    } else if (mod && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      store.redo();
    }
  };
  addEventListener('keydown', onKey, true);

  const handle: BuilderHandle = {
    store,
    getConfig: () => configFromDoc(store.doc),
    close() {
      if (closed) return; // closing twice must not fire onClose twice
      closed = true;
      stopPreview();
      offStore();
      ro.disconnect();
      mo.disconnect();
      removeEventListener('scroll', invalidate, { capture: true });
      removeEventListener('resize', invalidate);
      removeEventListener('keydown', onKey, true);
      if (frame !== null) cancelAnimationFrame(frame);
      if (saveTimer) clearTimeout(saveTimer);
      if (footTimer) clearTimeout(footTimer);
      sidebar.classList.remove('open');
      // Let the slide-out finish before removing.
      setTimeout(
        () => {
          appHost.remove();
          stageHost.remove();
        },
        reducedMotion() ? 0 : 320,
      );
      options.onClose?.();
    },
  };

  render();
  if (shared) say('Opened a shared draft.');
  return handle;
}
