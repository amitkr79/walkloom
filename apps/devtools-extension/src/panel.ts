import { mountPanel, type PanelHandle } from '@walkloom/devtools/panel';
import type { Message, Transport } from '@walkloom/devtools';
import { PANEL_PORT_PREFIX, isControl } from './messages';

/**
 * The DevTools panel page. Inside DevTools the inspected tab comes from
 * `chrome.devtools`; opened directly (tests, a pop-out) it reads `?tabId=`.
 */
const tabId =
  chrome.devtools?.inspectedWindow?.tabId ??
  Number(new URLSearchParams(location.search).get('tabId'));
const root = document.getElementById('root')!;

let port: chrome.runtime.Port;
let panel: PanelHandle | null = null;
const listeners = new Set<(m: Message) => void>();

function connect(): void {
  port = chrome.runtime.connect({ name: `${PANEL_PORT_PREFIX}${tabId}` });
  port.onMessage.addListener((message: unknown) => {
    if (isControl(message)) {
      // The inspected page navigated: start over against the new page.
      if (message.wlControl === 'page-reloaded') remount();
      return;
    }
    for (const l of listeners) l(message as Message);
  });
  // The service worker can be restarted by the browser: reconnect.
  port.onDisconnect.addListener(() => setTimeout(connect, 250));
}

const transport: Transport = {
  send: (message) => port.postMessage(message),
  onMessage(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

function remount(): void {
  panel?.destroy();
  // Give the new page's content script a moment to inject the agent.
  setTimeout(() => (panel = mountPanel(root, transport)), 150);
}

connect();
panel = mountPanel(root, transport);
