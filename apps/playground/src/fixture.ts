// Test fixture: exposes the SDK on window so Playwright tests can script
// scenarios directly. Not shipped; used only by e2e/*.spec.ts.
import * as core from '@walkloom/core';
import * as ui from '@walkloom/ui';
import * as triggers from '@walkloom/core/triggers';
import * as content from '@walkloom/core/content';
import { openInspector } from '@walkloom/devtools/inspector';
import { workerEmbedder } from '@walkloom/ai/worker';
import { EmbeddingTargeter } from '@walkloom/ai/offline';
import * as miniplayer from '@walkloom/ui/miniplayer';
import * as voice from '@walkloom/ui/voice';
import * as rescue from '@walkloom/ai/rescue';

const params = new URLSearchParams(location.search);
const cells = Number(params.get('cells') ?? 0);
if (cells > 0) {
  const grid = document.getElementById('grid')!;
  const frag = document.createDocumentFragment();
  for (let i = 0; i < cells; i++) {
    const cell = document.createElement('div');
    cell.className = 'cell';
    cell.textContent = `Item ${i}`;
    if (i % 500 === 0) cell.dataset.tour = `cell-${i}`;
    frag.appendChild(cell);
  }
  grid.appendChild(frag);
}

// A web component with an open shadow root, for deep-targeting tests.
const shadowHost = document.getElementById('shadow-host');
if (shadowHost) {
  const root = shadowHost.attachShadow({ mode: 'open' });
  root.innerHTML =
    '<style>button{padding:8px 14px;font:inherit}</style>' +
    '<button id="shadow-action" data-tour="shadow-action" type="button">Inside the shadow root</button>';
}

Object.assign(window, {
  TF: { ...core, ...ui, ...triggers },
  WLContent: content,
  WLDev: { openInspector },
  WLMini: miniplayer,
  WLVoice: voice,
  WLRescue: rescue,
  WLAI: {
    workerEmbedder,
    EmbeddingTargeter,
    startEmbedWorker: () =>
      new Worker(new URL('./embed-worker.ts', import.meta.url), { type: 'module' }),
  },
});
document.body.dataset.ready = 'true';
