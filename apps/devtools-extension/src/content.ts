import { AGENT_SOURCE, PANEL_SOURCE, PROTOCOL_VERSION, isMessage } from '@walkloom/devtools';
import { CONTENT_PORT, isControl } from './messages';

/**
 * Isolated-world relay: page window ⇄ extension background. It never reads
 * page data itself; it forwards protocol messages whose envelope checks out,
 * and only from this exact window.
 */
const port = chrome.runtime.connect({ name: CONTENT_PORT });
const target = window.location.origin === 'null' ? '*' : window.location.origin;
let agentState: 'none' | 'loading' | 'ready' = 'none';
/** Panel messages that arrive while the agent script is still loading. */
let queue: unknown[] = [];

function injectAgent(): void {
  if (agentState !== 'none') return;
  agentState = 'loading';
  const script = document.createElement('script');
  script.src = chrome.runtime.getURL('agent.js');
  // `load` fires after the script has executed, so the agent is listening.
  script.onload = () => {
    script.remove();
    agentState = 'ready';
    for (const m of queue) window.postMessage(m, target);
    queue = [];
  };
  script.onerror = () => {
    agentState = 'none'; // e.g. a strict page CSP; a later panel message retries
    queue = [];
  };
  (document.head ?? document.documentElement).appendChild(script);
}

window.addEventListener('message', (event) => {
  if (event.source !== window || !isMessage(event.data, AGENT_SOURCE)) return;
  try {
    port.postMessage(event.data);
  } catch {
    // The panel went away mid-flight; the next connect starts clean.
  }
});

/** Asks the page's agent to close the builder it opened for the panel. */
function closeBuilder(): void {
  if (agentState !== 'ready') return;
  window.postMessage(
    {
      source: PANEL_SOURCE,
      v: PROTOCOL_VERSION,
      kind: 'request',
      id: 0,
      cmd: 'closeBuilder',
      args: {},
    },
    target,
  );
}

port.onMessage.addListener((message: unknown) => {
  if (isControl(message)) {
    if (message.wlControl === 'panel-connected') injectAgent();
    // DevTools was closed: the builder must not outlive the panel that opened
    // it, exactly as closing the in-page inspector takes its builder down.
    else if (message.wlControl === 'panel-disconnected') closeBuilder();
    return;
  }
  if (!isMessage(message, PANEL_SOURCE)) return;
  if (agentState === 'ready') {
    window.postMessage(message, target);
    return;
  }
  queue.push(message);
  injectAgent();
});
