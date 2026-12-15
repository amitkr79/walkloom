import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { ModalRenderer, resolveModalAnchor, type ModalFormValues } from '../components/modal';
import { ChecklistWidget } from '../components/checklist';
import { ProgressIndicator } from '../components/progress';
import { LetterboxChrome } from '../components/chrome';
import { SlideoutRenderer } from '../components/slideout';
import { setClassPrefix, getClassPrefix, mirrorClasses, el } from '../dom';
import { cinematicPack, cinematicTheme } from '../packs/cinematic';
import { packs, resolvePack } from '../packs/resolve';
import { buildPackCss } from '../packs/inject';

/** Drains the two animation frames the modal/letterbox use to enter. */
async function frames(n = 2): Promise<void> {
  for (let i = 0; i < n; i++) {
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }
}

afterEach(() => {
  document.body.innerHTML = '';
  localStorage.clear();
  setClassPrefix(null);
  vi.useRealTimers();
});

// ─── 2.7 Custom CSS class prefix ─────────────────────────

describe('custom class prefix', () => {
  it('is off by default', () => {
    expect(getClassPrefix()).toBeNull();
    expect(mirrorClasses('walkloom-tooltip')).toBe('walkloom-tooltip');
  });

  it('mirrors every walkloom class under the custom prefix', () => {
    setClassPrefix('acme');
    expect(getClassPrefix()).toBe('acme');
    expect(mirrorClasses('walkloom-btn walkloom-btn--primary')).toBe(
      'walkloom-btn walkloom-btn--primary acme-btn acme-btn--primary',
    );
  });

  it('keeps the internal class so our own stylesheet still binds', () => {
    setClassPrefix('acme');
    const node = el('div', 'walkloom-tooltip');
    expect(node.classList.contains('walkloom-tooltip')).toBe(true);
    expect(node.classList.contains('acme-tooltip')).toBe(true);
  });

  it('leaves foreign class names untouched', () => {
    setClassPrefix('acme');
    expect(mirrorClasses('my-own-class')).toBe('my-own-class');
  });

  it('tolerates a trailing dash and clears with null', () => {
    setClassPrefix('acme-');
    expect(getClassPrefix()).toBe('acme');
    setClassPrefix(null);
    expect(mirrorClasses('walkloom-tooltip')).toBe('walkloom-tooltip');
  });

  it('applies to a rendered modal', async () => {
    setClassPrefix('acme');
    const modal = new ModalRenderer(document.body);
    modal.show({ title: 'Prefixed' });
    await frames();
    expect(document.querySelector('.acme-modal__title')?.textContent).toBe('Prefixed');
    expect(document.querySelector('.acme-modal')?.classList.contains('acme-modal--visible')).toBe(
      true,
    );
    modal.destroy();
  });
});

// ─── 2.2 Modal: variants, sub-steps, forms ───────────────

describe('modal variants', () => {
  let modal: ModalRenderer;
  beforeEach(() => {
    modal = new ModalRenderer(document.body);
  });
  afterEach(() => modal.destroy());

  it('puts dialog semantics on the panel, not the backdrop', () => {
    modal.show({ title: 'Welcome' });
    const backdrop = document.querySelector('.walkloom-modal')!;
    const panel = document.querySelector('.walkloom-modal__content')!;
    expect(backdrop.getAttribute('role')).toBeNull();
    expect(panel.getAttribute('role')).toBe('dialog');
    expect(panel.getAttribute('aria-modal')).toBe('true');
    // Labelled by the visible heading rather than a duplicated aria-label.
    const titleId = document.querySelector('.walkloom-modal__title')!.id;
    expect(panel.getAttribute('aria-labelledby')).toBe(titleId);
  });

  it('defaults to the centered variant', () => {
    modal.show({ title: 'Centered' });
    const root = document.querySelector<HTMLElement>('.walkloom-modal')!;
    expect(root.dataset.variant).toBe('centered');
    expect(root.dataset.anchor).toBe('center');
  });

  it('docks a positioned variant and drops aria-modal', () => {
    modal.show({ title: 'Docked', variant: 'positioned', anchor: 'bottom-end' });
    const root = document.querySelector<HTMLElement>('.walkloom-modal')!;
    expect(root.dataset.variant).toBe('positioned');
    expect(root.dataset.anchor).toBe('bottom-end');
    // The page stays usable, so it is a non-modal dialog.
    expect(document.querySelector('.walkloom-modal__content')!.getAttribute('aria-modal')).toBe(
      'false',
    );
  });

  it('renders no footer when the modal has no actions', () => {
    modal.show({ title: 'Just a message', content: 'Nothing to do here.' });
    // An empty footer would still contribute its top margin.
    expect(document.querySelector('.walkloom-modal__footer')).toBeNull();
  });

  it('only accepts known anchors', () => {
    expect(resolveModalAnchor('top-start')).toBe('top-start');
    expect(resolveModalAnchor('nowhere')).toBeUndefined();
    expect(resolveModalAnchor(42)).toBeUndefined();
  });
});

describe('modal sub-steps', () => {
  let modal: ModalRenderer;
  beforeEach(() => {
    modal = new ModalRenderer(document.body);
  });
  afterEach(() => modal.destroy());

  const panes = [
    { title: 'One', content: 'first' },
    { title: 'Two', content: 'second' },
    { title: 'Three', content: 'third' },
  ];

  const primary = () => document.querySelector<HTMLButtonElement>('.walkloom-modal__btn--primary')!;
  const secondary = () =>
    document.querySelector<HTMLButtonElement>('.walkloom-modal__btn--secondary');
  const title = () => document.querySelector('.walkloom-modal__title')?.textContent;

  it('walks panes with the primary button before leaving the step', () => {
    const onAction = vi.fn();
    modal.show({ subSteps: panes, onAction, actionLabel: 'Done' });

    expect(title()).toBe('One');
    primary().click();
    expect(title()).toBe('Two');
    expect(onAction).not.toHaveBeenCalled();

    primary().click();
    expect(title()).toBe('Three');
    expect(onAction).not.toHaveBeenCalled();

    // Only the last pane hands off to the tour.
    primary().click();
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it('steps back through panes and only then leaves the modal', () => {
    const onSecondaryAction = vi.fn();
    modal.show({ subSteps: panes, onAction: vi.fn(), onSecondaryAction });

    // The first pane offers the tour's own Back action.
    secondary()!.click();
    expect(onSecondaryAction).toHaveBeenCalledTimes(1);
    expect(title()).toBe('One');

    primary().click();
    expect(title()).toBe('Two');
    secondary()!.click();
    expect(title()).toBe('One');
    expect(onSecondaryAction).toHaveBeenCalledTimes(1);
  });

  it('shows pane progress with an accessible value', () => {
    modal.show({ subSteps: panes, onAction: vi.fn() });
    const progress = document.querySelector('.walkloom-modal__progress')!;
    expect(progress.getAttribute('role')).toBe('progressbar');
    expect(progress.getAttribute('aria-valuenow')).toBe('1');
    expect(progress.getAttribute('aria-valuemax')).toBe('3');
    primary().click();
    expect(document.querySelector('.walkloom-modal__progress')!.getAttribute('aria-valuenow')).toBe(
      '2',
    );
  });

  it('renders no pane progress for a single pane', () => {
    modal.show({ subSteps: [panes[0]!], onAction: vi.fn() });
    expect(document.querySelector('.walkloom-modal__progress')).toBeNull();
  });
});

describe('modal forms', () => {
  let modal: ModalRenderer;
  beforeEach(() => {
    modal = new ModalRenderer(document.body);
  });
  afterEach(() => modal.destroy());

  const primary = () => document.querySelector<HTMLButtonElement>('.walkloom-modal__btn--primary')!;
  const input = (name: string) =>
    document.querySelector<HTMLInputElement>(`[data-field="${name}"] .walkloom-modal__input`)!;

  it('renders labelled inputs wired to their field', () => {
    modal.show({
      title: 'About you',
      fields: [{ name: 'role', label: 'Your role', placeholder: 'Engineer' }],
      onAction: vi.fn(),
    });
    const field = input('role');
    const label = document.querySelector<HTMLLabelElement>('.walkloom-modal__label')!;
    expect(label.htmlFor).toBe(field.id);
    expect(field.placeholder).toBe('Engineer');
  });

  it('blocks advancing while a required field is empty', () => {
    const onAction = vi.fn();
    modal.show({ fields: [{ name: 'email', label: 'Email', required: true }], onAction });

    primary().click();
    expect(onAction).not.toHaveBeenCalled();
    const field = input('email');
    expect(field.getAttribute('aria-invalid')).toBe('true');
    const error = document.querySelector('.walkloom-modal__error')!;
    expect(error.textContent).toContain('required');
    // The message is an alert the field points at, so it is announced.
    expect(field.getAttribute('aria-describedby')).toBe(error.id);
    expect(error.getAttribute('role')).toBe('alert');

    field.value = 'a@b.com';
    primary().click();
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it('clears the error as soon as the user edits', () => {
    modal.show({ fields: [{ name: 'email', label: 'Email', required: true }], onAction: vi.fn() });
    primary().click();
    const field = input('email');
    expect(field.getAttribute('aria-invalid')).toBe('true');

    field.value = 'x';
    field.dispatchEvent(new Event('input'));
    expect(field.getAttribute('aria-invalid')).toBeNull();
    expect(document.querySelector('.walkloom-modal__error')!.textContent).toBe('');
  });

  it('runs a custom validator', () => {
    const onAction = vi.fn();
    modal.show({
      fields: [
        {
          name: 'seats',
          label: 'Seats',
          validate: (v) => (Number(v) > 0 ? null : 'Pick at least one seat.'),
        },
      ],
      onAction,
    });
    input('seats').value = '0';
    primary().click();
    expect(onAction).not.toHaveBeenCalled();
    expect(document.querySelector('.walkloom-modal__error')!.textContent).toBe(
      'Pick at least one seat.',
    );
  });

  it('collects values across panes and reports them on submit', () => {
    const submitted: ModalFormValues[] = [];
    modal.show({
      subSteps: [
        { title: 'Step 1', fields: [{ name: 'name', label: 'Name' }] },
        { title: 'Step 2', fields: [{ name: 'optIn', label: 'Email me', type: 'checkbox' }] },
      ],
      onAction: vi.fn(),
      onSubmit: (values) => {
        submitted.push({ ...values });
      },
    });

    input('name').value = 'Ada';
    primary().click();

    const checkbox = document.querySelector<HTMLInputElement>('.walkloom-modal__checkbox')!;
    checkbox.checked = true;
    primary().click();

    expect(submitted[0]).toEqual({ name: 'Ada' });
    // Later panes merge into the values already collected.
    expect(submitted[1]).toEqual({ name: 'Ada', optIn: true });
    expect(modal.getFormValues()).toEqual({ name: 'Ada', optIn: true });
  });

  it('keeps the pane open when onSubmit rejects the values', () => {
    const onAction = vi.fn();
    modal.show({
      fields: [{ name: 'code', label: 'Code' }],
      onAction,
      onSubmit: () => false,
    });
    input('code').value = 'nope';
    primary().click();
    expect(onAction).not.toHaveBeenCalled();
  });

  it('drops the previous pane inputs when the next pane has none', () => {
    const onSubmit = vi.fn();
    modal.show({
      subSteps: [{ fields: [{ name: 'a', label: 'A' }] }, { title: 'No fields' }],
      onAction: vi.fn(),
      onSubmit,
    });
    input('a').value = '1';
    primary().click();
    expect(onSubmit).toHaveBeenCalledTimes(1);
    // A field-less pane must not re-submit the stale inputs.
    primary().click();
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('renders select and textarea fields with their initial value', () => {
    modal.show({
      fields: [
        {
          name: 'plan',
          label: 'Plan',
          type: 'select',
          value: 'pro',
          options: [
            { value: 'free', label: 'Free' },
            { value: 'pro', label: 'Pro' },
          ],
        },
        { name: 'notes', label: 'Notes', type: 'textarea', value: 'hello' },
      ],
      onAction: vi.fn(),
    });
    expect(document.querySelector<HTMLSelectElement>('select')!.value).toBe('pro');
    expect(document.querySelector<HTMLTextAreaElement>('textarea')!.value).toBe('hello');
  });
});

// ─── Progress: chapters and the text alias ───────────────

describe('ProgressIndicator chapters', () => {
  it('renders one marker per step plus a caption', () => {
    const p = new ProgressIndicator({ style: 'chapters', label: (c, t) => `Chapter ${c} of ${t}` });
    p.update(1, 4);
    const markers = p.element.querySelectorAll('.walkloom-progress-chapters__marker');
    expect(markers).toHaveLength(4);
    expect(markers[0]!.classList.contains('walkloom-progress-chapters__marker--completed')).toBe(
      true,
    );
    expect(markers[1]!.classList.contains('walkloom-progress-chapters__marker--current')).toBe(
      true,
    );
    expect(p.element.querySelector('.walkloom-progress-chapters__label')!.textContent).toBe(
      'Chapter 2 of 4',
    );
    expect(p.element.getAttribute('aria-valuenow')).toBe('2');
    expect(p.element.getAttribute('aria-valuetext')).toBe('Chapter 2 of 4');
  });

  it('reuses marker nodes across updates', () => {
    const p = new ProgressIndicator({ style: 'chapters' });
    p.update(0, 3);
    const first = p.element.querySelector('.walkloom-progress-chapters__marker');
    p.update(2, 3);
    expect(p.element.querySelector('.walkloom-progress-chapters__marker')).toBe(first);
    expect(p.element.querySelectorAll('.walkloom-progress-chapters__marker')).toHaveLength(3);
  });

  it('treats "text" as an alias of "fraction" rather than falling through to dots', () => {
    const p = new ProgressIndicator({ style: 'text' });
    p.update(1, 3);
    expect(p.element.textContent).toBe('2 of 3');
    expect(p.element.querySelector('span')).toBeNull();
  });
});

// ─── 2.5 Checklist ───────────────────────────────────────

describe('checklist task states', () => {
  const items = [
    { id: 'a', title: 'Connect a repo' },
    { id: 'b', title: 'Invite your team' },
    { id: 'c', title: 'Ship something' },
  ];

  it('starts every task in todo and exposes state transitions', () => {
    const list = new ChecklistWidget({ items, startExpanded: true });
    list.mount();
    expect(list.getItemState('a')).toBe('todo');

    list.startItem('a');
    expect(list.getItemState('a')).toBe('in-progress');
    expect(document.querySelector('[data-item-id="a"]')!.getAttribute('data-state')).toBe(
      'in-progress',
    );

    list.completeItem('a');
    expect(list.getItemState('a')).toBe('completed');
    list.destroy();
  });

  it('counts skipped tasks as finished so progress can reach 100%', () => {
    const list = new ChecklistWidget({ items, startExpanded: true, celebrate: false });
    list.mount();
    list.completeItem('a');
    list.skipItem('b');
    expect(list.getProgress()).toEqual({ completed: 2, total: 3, percentage: 67 });
    list.completeItem('c');
    expect(list.getProgress().percentage).toBe(100);
    list.destroy();
  });

  it('fires onComplete once, not on every later change', () => {
    const onComplete = vi.fn();
    const list = new ChecklistWidget({
      items: [items[0]!, items[1]!],
      startExpanded: true,
      celebrate: false,
      onComplete,
    });
    list.mount();
    list.completeItem('a');
    expect(onComplete).not.toHaveBeenCalled();
    list.skipItem('b');
    expect(onComplete).toHaveBeenCalledTimes(1);
    list.setItemState('b', 'completed');
    expect(onComplete).toHaveBeenCalledTimes(1);
    list.destroy();
  });

  it('reports state changes and completions separately', () => {
    const onItemStateChange = vi.fn();
    const onItemComplete = vi.fn();
    const list = new ChecklistWidget({
      items,
      startExpanded: true,
      celebrate: false,
      onItemStateChange,
      onItemComplete,
    });
    list.mount();
    list.startItem('a');
    expect(onItemStateChange).toHaveBeenCalledTimes(1);
    expect(onItemComplete).not.toHaveBeenCalled();
    list.completeItem('a');
    expect(onItemComplete).toHaveBeenCalledTimes(1);
    list.destroy();
  });

  it('puts the state in each task accessible name', () => {
    const list = new ChecklistWidget({ items, startExpanded: true });
    list.mount();
    list.startItem('b');
    const row = document.querySelector('[data-item-id="b"]')!;
    expect(row.textContent).toContain('in progress');
    list.destroy();
  });

  it('keeps finished tasks out of the tab order', () => {
    const list = new ChecklistWidget({ items, startExpanded: true, celebrate: false });
    list.mount();
    expect(document.querySelector('[data-item-id="a"]')!.getAttribute('tabindex')).toBe('0');
    list.completeItem('a');
    const row = document.querySelector('[data-item-id="a"]')!;
    expect(row.getAttribute('tabindex')).toBeNull();
    expect(row.getAttribute('role')).toBeNull();
    list.destroy();
  });
});

describe('checklist dynamic completion', () => {
  const items = [{ id: 'a', title: 'Create a project' }];

  it('completes a task when its event fires', () => {
    const list = new ChecklistWidget({
      items: [{ ...items[0]!, completeWhen: { event: 'acme:project-created' } }],
      startExpanded: true,
      celebrate: false,
    });
    list.mount();
    expect(list.getItemState('a')).toBe('todo');
    window.dispatchEvent(new Event('acme:project-created'));
    expect(list.getItemState('a')).toBe('completed');
    list.destroy();
  });

  it('completes a task when its selector appears', () => {
    vi.useFakeTimers();
    const list = new ChecklistWidget({
      items: [{ ...items[0]!, completeWhen: { selector: '#project-card' } }],
      startExpanded: true,
      celebrate: false,
      pollInterval: 50,
    });
    list.mount();
    expect(list.getItemState('a')).toBe('todo');

    document.body.appendChild(Object.assign(document.createElement('div'), { id: 'project-card' }));
    vi.advanceTimersByTime(60);
    expect(list.getItemState('a')).toBe('completed');
    list.destroy();
  });

  it('completes immediately when the selector already matches at mount', () => {
    document.body.appendChild(Object.assign(document.createElement('div'), { id: 'already' }));
    const list = new ChecklistWidget({
      items: [{ ...items[0]!, completeWhen: { selector: '#already' } }],
      startExpanded: true,
      celebrate: false,
    });
    list.mount();
    expect(list.getItemState('a')).toBe('completed');
    list.destroy();
  });

  it('polls a predicate', () => {
    vi.useFakeTimers();
    let done = false;
    const list = new ChecklistWidget({
      items: [{ ...items[0]!, completeWhen: { check: () => done } }],
      startExpanded: true,
      celebrate: false,
      pollInterval: 20,
    });
    list.mount();
    done = true;
    vi.advanceTimersByTime(25);
    expect(list.getItemState('a')).toBe('completed');
    list.destroy();
  });

  it('stops watching on destroy', () => {
    const list = new ChecklistWidget({
      items: [{ ...items[0]!, completeWhen: { event: 'acme:ping' } }],
      startExpanded: true,
    });
    list.mount();
    list.destroy();
    // No listener may survive: dispatching must not throw on an empty widget.
    expect(() => window.dispatchEvent(new Event('acme:ping'))).not.toThrow();
  });

  it('replaces rule listeners when the items change', () => {
    const list = new ChecklistWidget({
      items: [{ id: 'a', title: 'A', completeWhen: { event: 'acme:a' } }],
      startExpanded: true,
      celebrate: false,
    });
    list.mount();
    list.updateItems([{ id: 'b', title: 'B', completeWhen: { event: 'acme:b' } }]);
    window.dispatchEvent(new Event('acme:a'));
    expect(list.getItemState('b')).toBe('todo');
    window.dispatchEvent(new Event('acme:b'));
    expect(list.getItemState('b')).toBe('completed');
    list.destroy();
  });
});

describe('checklist widget chrome', () => {
  const items = [
    { id: 'a', title: 'One' },
    { id: 'b', title: 'Two' },
  ];

  it('minimizes to a pill and restores', () => {
    const list = new ChecklistWidget({ items, minimizable: true, startExpanded: true });
    list.mount();
    document.querySelector<HTMLButtonElement>('[data-key="minimize"]')!.click();
    expect(list.isMinimized()).toBe(true);
    expect(document.querySelector('.walkloom-checklist__pill')!.textContent).toContain('0/2');
    expect(document.querySelector('.walkloom-checklist__panel')).toBeNull();

    document.querySelector<HTMLButtonElement>('.walkloom-checklist__pill')!.click();
    expect(list.isMinimized()).toBe(false);
    expect(document.querySelector('.walkloom-checklist__trigger')).not.toBeNull();
    list.destroy();
  });

  it('has no minimize control unless asked for', () => {
    const list = new ChecklistWidget({ items, startExpanded: true });
    list.mount();
    expect(document.querySelector('[data-key="minimize"]')).toBeNull();
    list.destroy();
  });

  it('renders inline layouts without a floating trigger', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const list = new ChecklistWidget({ items, position: 'inline' });
    list.mount(host);
    expect(document.querySelector('.walkloom-checklist__trigger')).toBeNull();
    // Inline and sidebar are always open; there is nothing to expand.
    expect(document.querySelector('.walkloom-checklist__panel')).not.toBeNull();
    expect(document.querySelector('.walkloom-checklist__close')).toBeNull();
    list.destroy();
  });

  it('renders the sidebar layout always-open too', () => {
    const list = new ChecklistWidget({ items, position: 'sidebar' });
    list.mount();
    expect(document.querySelector('.walkloom-checklist')!.getAttribute('data-position')).toBe(
      'sidebar',
    );
    expect(document.querySelector('.walkloom-checklist__panel')).not.toBeNull();
    list.destroy();
  });

  it('exposes checklist progress to assistive tech', () => {
    const list = new ChecklistWidget({ items, startExpanded: true, celebrate: false });
    list.mount();
    list.completeItem('a');
    const bar = document.querySelector('.walkloom-checklist__progress-bar')!;
    expect(bar.getAttribute('role')).toBe('progressbar');
    expect(bar.getAttribute('aria-valuenow')).toBe('50');
    list.destroy();
  });

  it('restores keyboard focus across the re-render an action causes', () => {
    // Activating a task re-renders the whole widget; without the focus restore
    // the keyboard user is dropped to <body> and loses their place.
    const list = new ChecklistWidget({
      items: [items[0]!, { ...items[1]!, action: () => list.startItem('a') }],
      startExpanded: true,
      celebrate: false,
    });
    list.mount();
    const row = document.querySelector<HTMLElement>('[data-item-id="b"]')!;
    row.focus();
    row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

    expect(list.getItemState('a')).toBe('in-progress');
    const rebuilt = document.querySelector('[data-item-id="b"]');
    expect(rebuilt).not.toBe(row);
    expect(document.activeElement).toBe(rebuilt);
    list.destroy();
  });

  it('falls back to a nearby control when the focused task disappears', () => {
    const list = new ChecklistWidget({
      items: [items[0]!, { ...items[1]!, action: () => list.completeItem('b') }],
      startExpanded: true,
      celebrate: false,
    });
    list.mount();
    const row = document.querySelector<HTMLElement>('[data-item-id="b"]')!;
    row.focus();
    row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

    expect(document.querySelector('[data-item-id="b"]')!.getAttribute('tabindex')).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    list.destroy();
  });

  it('celebrates only once all tasks finish, and not under reduced motion', () => {
    const list = new ChecklistWidget({ items, startExpanded: true });
    list.mount();
    list.completeItem('a');
    expect(document.querySelector('.walkloom-checklist__confetti')).toBeNull();
    list.completeItem('b');
    // happy-dom reports no reduced-motion preference, so the burst renders.
    expect(document.querySelector('.walkloom-checklist__confetti')).not.toBeNull();
    expect(document.querySelector('.walkloom-checklist__badge')).not.toBeNull();
    list.destroy();
  });

  it('skips the confetti when the user prefers reduced motion', () => {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) =>
      ({
        matches: query.includes('reduced-motion'),
        media: query,
        addEventListener() {},
        removeEventListener() {},
      }) as unknown as MediaQueryList) as typeof window.matchMedia;
    try {
      const list = new ChecklistWidget({ items, startExpanded: true });
      list.mount();
      list.completeItem('a');
      list.completeItem('b');
      expect(document.querySelector('.walkloom-checklist__confetti')).toBeNull();
      // The badge is static, so it still marks the achievement.
      expect(document.querySelector('.walkloom-checklist__badge')).not.toBeNull();
      list.destroy();
    } finally {
      window.matchMedia = original;
    }
  });
});

describe('checklist persistence', () => {
  const items = [
    { id: 'a', title: 'One' },
    { id: 'b', title: 'Two' },
  ];

  it('round-trips task states, not just completion', () => {
    const first = new ChecklistWidget({ items, persistKey: 'demo', celebrate: false });
    first.mount();
    first.startItem('a');
    first.skipItem('b');
    first.destroy();

    const second = new ChecklistWidget({ items, persistKey: 'demo', celebrate: false });
    expect(second.getItemState('a')).toBe('in-progress');
    expect(second.getItemState('b')).toBe('skipped');
  });

  it('reads the pre-states format (a bare array of completed ids)', () => {
    localStorage.setItem('walkloom_checklist_legacy', JSON.stringify(['a']));
    const list = new ChecklistWidget({ items, persistKey: 'legacy', celebrate: false });
    expect(list.getItemState('a')).toBe('completed');
    expect(list.getItemState('b')).toBe('todo');
  });

  it('survives corrupt storage', () => {
    localStorage.setItem('walkloom_checklist_bad', '{not json');
    expect(() => new ChecklistWidget({ items, persistKey: 'bad', celebrate: false })).not.toThrow();
  });
});

// ─── Letterbox chrome ────────────────────────────────────

describe('LetterboxChrome', () => {
  it('mounts decorative bars and sizes them', async () => {
    const chrome = new LetterboxChrome(document.body);
    chrome.show(8);
    const root = document.querySelector<HTMLElement>('.walkloom-letterbox')!;
    expect(root.getAttribute('aria-hidden')).toBe('true');
    expect(root.style.getPropertyValue('--wl-letterbox-size')).toBe('8vh');
    expect(root.querySelectorAll('.walkloom-letterbox__bar')).toHaveLength(2);
    await frames();
    expect(root.classList.contains('walkloom-letterbox--visible')).toBe(true);
    chrome.destroy();
  });

  it('is idempotent and only updates the size when shown again', () => {
    const chrome = new LetterboxChrome(document.body);
    chrome.show();
    const first = document.querySelector('.walkloom-letterbox');
    chrome.show(10);
    expect(document.querySelectorAll('.walkloom-letterbox')).toHaveLength(1);
    expect(document.querySelector('.walkloom-letterbox')).toBe(first);
    chrome.destroy();
  });

  it('removes itself on destroy', () => {
    const chrome = new LetterboxChrome(document.body);
    chrome.show();
    chrome.destroy();
    expect(document.querySelector('.walkloom-letterbox')).toBeNull();
  });
});

// ─── Slideout labelling ──────────────────────────────────

describe('slideout labelling', () => {
  it('gives each panel a unique title id', () => {
    const a = document.createElement('div');
    const b = document.createElement('div');
    document.body.append(a, b);
    const first = new SlideoutRenderer(a);
    const second = new SlideoutRenderer(b);
    try {
      first.show({ title: 'Deployment guide', onAction: () => {} });
      second.show({ title: 'Billing guide', onAction: () => {} });

      const panels = document.querySelectorAll('.walkloom-slideout');
      expect(panels).toHaveLength(2);
      const ids = Array.from(panels).map((p) => p.getAttribute('aria-labelledby'));
      // A shared id would make the second panel announce the first one's title.
      expect(new Set(ids).size).toBe(2);

      for (const panel of panels) {
        const labelId = panel.getAttribute('aria-labelledby')!;
        expect(panel.querySelector(`#${labelId}`)).not.toBeNull();
      }
      expect(document.querySelectorAll(`#${ids[0]}`)).toHaveLength(1);
    } finally {
      first.destroy();
      second.destroy();
    }
  });
});

// ─── Cinematic pack ──────────────────────────────────────

describe('cinematic pack', () => {
  it('is registered and resolvable by name', () => {
    expect(packs.cinematic).toBe(cinematicPack);
    expect(resolvePack('cinematic')).toBe(cinematicPack);
  });

  it('declares all five pack layers', () => {
    expect(cinematicPack.tokens).toBe(cinematicTheme);
    expect(cinematicPack.motion?.enter).toBeDefined();
    expect(cinematicPack.motion?.stagger).toBeDefined();
    expect(cinematicPack.camera?.pushIn).toBeGreaterThan(0);
    expect(cinematicPack.camera?.vignette).toBeGreaterThan(0);
    expect(cinematicPack.frame?.letterbox).toBe(true);
    expect(cinematicPack.frame?.progress).toBe('chapters');
  });

  it('labels progress as chapters', () => {
    expect(cinematicPack.frame?.progressLabel?.(2, 5)).toBe('Chapter 2 of 5');
  });

  it('keeps the look but drops the movement under reduced motion', () => {
    const reduced = cinematicPack.reducedMotion!;
    expect(reduced.camera?.spotlightTransition?.duration).toBe(0);
    expect(reduced.camera?.pushIn).toBe(0);
    // The vignette is part of the look, so it stays.
    expect(reduced.camera?.vignette).toBe(cinematicPack.camera?.vignette);
    // Only opacity animates; nothing moves.
    const enter = reduced.motion?.enter as { keyframes: Keyframe[] };
    expect(enter.keyframes.every((k) => !('transform' in k))).toBe(true);
  });

  it('animates only compositor properties in its default motion', () => {
    const specs = [cinematicPack.motion!.enter, cinematicPack.motion!.exit].flat();
    for (const spec of specs) {
      for (const frame of spec!.keyframes) {
        for (const prop of Object.keys(frame)) {
          expect(['opacity', 'transform', 'offset', 'easing']).toContain(prop);
        }
      }
    }
  });

  it('injects its lower-third CSS', () => {
    const css = buildPackCss(cinematicPack);
    expect(css).toContain('.walkloom-cinematic__caption');
    expect(css).toContain('walkloom-cinematic-track');
    // Tracking-in is decorative and must not run for reduced-motion users.
    expect(css).toContain('@media (prefers-reduced-motion: no-preference)');
  });
});
