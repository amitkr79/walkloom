import { CONTENT_PORT, PANEL_PORT_PREFIX, type Control } from './messages';

/**
 * Routes messages between a tab's content script and the DevTools panel
 * inspecting that tab. Ports keep the service worker alive while a panel is
 * open; nothing is stored beyond the live port pairs.
 */
interface Pair {
  content?: chrome.runtime.Port;
  panel?: chrome.runtime.Port;
}
const tabs = new Map<number, Pair>();

const pairFor = (tabId: number): Pair => {
  let pair = tabs.get(tabId);
  if (!pair) tabs.set(tabId, (pair = {}));
  return pair;
};
const control = (port: chrome.runtime.Port | undefined, message: Control) =>
  port?.postMessage(message);

chrome.runtime.onConnect.addListener((port) => {
  if (port.name === CONTENT_PORT) {
    const tabId = port.sender?.tab?.id;
    // Only top frames: a tour inspector for the page, not every iframe.
    if (tabId === undefined || port.sender?.frameId !== 0) return;
    const pair = pairFor(tabId);
    const reloaded = !!pair.content;
    pair.content = port;
    if (pair.panel) {
      if (reloaded) control(pair.panel, { wlControl: 'page-reloaded' });
      control(port, { wlControl: 'panel-connected' });
    }
    port.onMessage.addListener((m) => tabs.get(tabId)?.panel?.postMessage(m));
    port.onDisconnect.addListener(() => {
      const p = tabs.get(tabId);
      if (p?.content === port) p.content = undefined;
    });
    return;
  }

  if (port.name.startsWith(PANEL_PORT_PREFIX)) {
    const tabId = Number(port.name.slice(PANEL_PORT_PREFIX.length));
    if (!Number.isInteger(tabId)) return;
    const pair = pairFor(tabId);
    pair.panel = port;
    control(pair.content, { wlControl: 'panel-connected' });
    port.onMessage.addListener((m) => tabs.get(tabId)?.content?.postMessage(m));
    port.onDisconnect.addListener(() => {
      const p = tabs.get(tabId);
      if (p?.panel !== port) return;
      p.panel = undefined;
      control(p.content, { wlControl: 'panel-disconnected' });
      if (!p.content) tabs.delete(tabId);
    });
  }
});

chrome.tabs.onRemoved.addListener((tabId) => tabs.delete(tabId));
