import { WalkLoomEngine } from '@walkloom/core';
import { WalkLoomUI, HotspotManager, ChecklistWidget, type ThemeName } from '@walkloom/ui';

const engine = new WalkLoomEngine({
  id: 'playground',
  behavior: { overlayClickBehavior: 'none', targetTimeout: 4000 },
  steps: [
    { type: 'modal', title: 'Welcome to Acme', content: 'A 6-step tour of every step type.' },
    {
      target: 'new-project',
      title: 'Create a project',
      content: 'Everything starts here.',
      placement: 'bottom',
    },
    {
      target: 'search',
      title: 'Search',
      content: 'Arrow keys work normally while you type in here.',
      placement: 'bottom',
    },
    {
      target: 'far-away',
      title: 'Scrolled into view',
      content: 'The spotlight follows the target as you scroll.',
      placement: 'top',
      spotlight: { shape: 'rect', padding: 12 },
    },
    // This target is added 1.5s after the tour starts: the engine waits for it.
    {
      target: 'late',
      title: 'Late content',
      content: 'Rendered after the tour started.',
      placement: 'top',
    },
    {
      type: 'slideout',
      title: 'Need more help?',
      content: 'Slideouts hold longer guides.',
      data: { side: 'right' },
    },
  ],
  onError: (error) => console.warn(error.message),
});

const ui = new WalkLoomUI(engine, { theme: 'auto' });
await ui.init();

const status = document.getElementById('status')!;
engine.subscribe(
  (s) => (status.textContent = `${s.status} · ${s.progress.current}/${s.progress.total}`),
);

document.getElementById('start')!.addEventListener('click', () => {
  setTimeout(() => {
    const late = document.createElement('section');
    late.className = 'card';
    late.dataset.tour = 'late';
    late.textContent = 'I appeared late.';
    document.getElementById('late-slot')!.replaceChildren(late);
  }, 1500);
  void engine.start();
});

document.getElementById('theme')!.addEventListener('change', (e) => {
  ui.setTheme((e.target as HTMLSelectElement).value as ThemeName | 'auto');
});

new HotspotManager().add({
  id: 'dashboard-tip',
  target: 'dashboard',
  title: 'New: dashboards',
  content: 'Click to take the tour.',
  onClick: () => void engine.start(),
});

new ChecklistWidget({
  title: 'Getting started',
  persistKey: 'playground',
  items: [
    { id: 'tour', title: 'Take the tour', action: () => void engine.start() },
    { id: 'project', title: 'Create a project' },
  ],
}).mount();
