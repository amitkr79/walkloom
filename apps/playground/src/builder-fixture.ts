// Builder fixture: opens the visual builder so Playwright tests can exercise
// pick, drag, reorder, preview and share. Not shipped.
import { openBuilder, type BuilderHandle } from '@walkloom/devtools/builder';

const handle: BuilderHandle = await openBuilder({
  config: {
    id: 'e2e-tour',
    steps: [
      { target: 'cta', title: 'Get started', content: 'Click here to begin.', placement: 'bottom' },
      { target: 'dashboard', title: 'Dashboard', content: 'See your metrics.', placement: 'right' },
    ],
  },
  storageKey: false,
});

Object.assign(window, { WLBuilder: { handle, openBuilder } });
document.body.dataset.ready = 'true';
