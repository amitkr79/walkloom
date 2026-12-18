import { describe, it, expect, afterEach, vi } from 'vitest';
import {
  ChecklistWidget,
  CHECKLIST_LAUNCHER_VARIANTS,
  type ChecklistLauncherVariant,
} from '../components/checklist';
import { CHECKLIST_THEMES_CSS, injectChecklistThemes } from '../checklist-themes';

const cleanups: Array<() => void> = [];

afterEach(() => {
  for (const fn of cleanups.splice(0)) fn();
  document.body.innerHTML = '';
  document.head.innerHTML = '';
  localStorage.clear();
});

describe('ChecklistWidget FAB & chip launcher variants', () => {
  it('promotes multi-word launcherText under auto/ring to pill without an overlapping 44x44 ring', () => {
    const list = new ChecklistWidget({
      launcherText: 'Setup ({{remaining}})',
      items: [
        { id: 'a', title: 'Step A' },
        { id: 'b', title: 'Step B' },
        { id: 'c', title: 'Step C' },
      ],
    });
    list.mount();
    cleanups.push(() => list.destroy());

    const root = document.querySelector<HTMLElement>('.walkloom-checklist')!;
    expect(root.dataset.launcher).toBe('pill');
    expect(root.querySelector('.walkloom-checklist__ring')).toBeNull();
    expect(root.querySelector('.walkloom-checklist__mini-ring')).not.toBeNull();
    expect(root.querySelector('.walkloom-checklist__count')?.textContent).toBe('Setup (3)');
  });

  it('keeps the 44x44 circular SVG ring for compact counters like 3 or 0/3', () => {
    const list = new ChecklistWidget({
      launcherText: '{{remaining}}',
      items: [
        { id: 'a', title: 'Step A' },
        { id: 'b', title: 'Step B' },
      ],
    });
    list.mount();
    cleanups.push(() => list.destroy());

    const root = document.querySelector<HTMLElement>('.walkloom-checklist')!;
    expect(root.dataset.launcher).toBe('ring');
    expect(root.querySelector('.walkloom-checklist__ring')).not.toBeNull();
    expect(root.querySelector('.walkloom-checklist__count')?.textContent).toBe('2');
  });

  it('supports runtime setLauncher() across all 9 variants without remounting', () => {
    const list = new ChecklistWidget({
      launcherText: 'Setup ({{remaining}})',
      items: [
        { id: 'a', title: 'Step A' },
        { id: 'b', title: 'Step B' },
      ],
    });
    list.mount();
    cleanups.push(() => list.destroy());

    const root = document.querySelector<HTMLElement>('.walkloom-checklist')!;
    const explicit: Exclude<ChecklistLauncherVariant, 'auto'>[] = [
      'pill',
      'chip',
      'progress-pill',
      'icon-badge',
      'dock',
      'split',
      'minimal-dot',
    ];

    expect(CHECKLIST_LAUNCHER_VARIANTS).toContain('split');
    for (const variant of explicit) {
      list.setLauncher(variant);
      expect(root.dataset.launcher).toBe(variant);
      expect(root.dataset.launcherCustom).toBe('true');
      expect(root.querySelector('.walkloom-checklist__trigger')).not.toBeNull();
    }

    list.setLauncher({ variant: 'ring', progress: 'ring' });
    expect(root.dataset.launcher).toBe('ring');
    expect(root.querySelector('.walkloom-checklist__ring')).not.toBeNull();
  });

  it('renders icon-badge with floating count badge and updates to check mark when done', () => {
    const list = new ChecklistWidget({
      launcher: { variant: 'icon-badge', icon: 'rocket', shape: 'square', pulse: true },
      items: [{ id: 'a', title: 'Launch Tour' }],
    });
    list.mount();
    cleanups.push(() => list.destroy());

    const root = document.querySelector<HTMLElement>('.walkloom-checklist')!;
    expect(root.dataset.launcherShape).toBe('square');
    expect(root.querySelector('.walkloom-checklist__launcher-icon svg')).not.toBeNull();
    expect(root.querySelector('.walkloom-checklist__launcher-badge')?.textContent).toBe('1');
    expect(root.querySelector('.walkloom-checklist__launcher-pulse')).not.toBeNull();

    list.completeItem('a');
    expect(root.querySelector('.walkloom-checklist__launcher-badge')?.textContent).toBe('\u2713');
    expect(root.querySelector('.walkloom-checklist__launcher-pulse')).toBeNull();
  });

  it('renders split capsule where primary action runs next incomplete task and caret toggles panel', () => {
    const onFirst = vi.fn();
    const onSecond = vi.fn();
    const list = new ChecklistWidget({
      launcher: { variant: 'split', badge: '{{remaining}} left', collapseOnMobile: true },
      items: [
        { id: 'first', title: 'Create project', action: onFirst, state: 'completed' },
        { id: 'second', title: 'Invite team', action: onSecond },
      ],
    });
    list.mount();
    cleanups.push(() => list.destroy());

    const root = document.querySelector<HTMLElement>('.walkloom-checklist')!;
    expect(root.dataset.launcherCollapse).toBe('true');
    const actionBtn = root.querySelector<HTMLButtonElement>('.walkloom-checklist__split-action')!;
    const toggleBtn = root.querySelector<HTMLButtonElement>('.walkloom-checklist__split-toggle')!;
    expect(actionBtn.textContent).toContain('Invite team');
    expect(root.querySelector('.walkloom-checklist__launcher-badge')?.textContent).toBe('1 left');

    actionBtn.click();
    expect(onFirst).not.toHaveBeenCalled();
    expect(onSecond).toHaveBeenCalledTimes(1);
    expect(root.dataset.expanded).toBe('false');

    toggleBtn.click();
    expect(root.dataset.expanded).toBe('true');
  });

  it('renders progress bar and horizontal fill overlays cleanly and keeps custom icons safe without allowHTML', () => {
    const list = new ChecklistWidget({
      launcher: { variant: 'progress-pill', icon: '<img src=x onerror=alert(1)>' },
      items: [
        { id: 'a', title: 'A', state: 'completed' },
        { id: 'b', title: 'B' },
      ],
    });
    list.mount();
    cleanups.push(() => list.destroy());

    const root = document.querySelector<HTMLElement>('.walkloom-checklist')!;
    const iconWrap = root.querySelector('.walkloom-checklist__launcher-icon')!;
    expect(iconWrap.querySelector('img')).toBeNull();
    expect(iconWrap.textContent).toContain('<img src=x onerror=alert(1)>');
    expect(root.querySelector('.walkloom-checklist__trigger--fill')).not.toBeNull();

    list.setLauncher({ variant: 'dock', progress: 'bar' });
    const barFill = root.querySelector<HTMLElement>('.walkloom-checklist__launcher-bar-fill')!;
    expect(barFill.style.width).toBe('50%');
  });

  it('hides circular ring on theme pill triggers when no explicit launcher is set and scopes progress-ring trigger to ring mode', () => {
    injectChecklistThemes();
    expect(CHECKLIST_THEMES_CSS).toMatch(
      /gradient-header.*walkloom-checklist__ring[\s\S]*display:\s*none/,
    );
    expect(CHECKLIST_THEMES_CSS).toContain(
      '[data-checklist-theme="progress-ring"][data-launcher="ring"]',
    );
  });
});
