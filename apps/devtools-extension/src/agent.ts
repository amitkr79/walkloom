import { DevToolsAgent, windowTransport, type BuilderModule } from '@walkloom/devtools';

/**
 * Injected into the page (MAIN world) once a DevTools panel connects.
 *
 * The page has no `chrome.runtime`, so sibling extension resources are
 * resolved against this script's own URL. That lets the agent pull in the
 * builder on demand — in the page, which is the only document where picking
 * an element and placing a tooltip mean anything.
 */
const SELF_URL = (document.currentScript as HTMLScriptElement | null)?.src ?? '';

type BuilderHost = Window & { WalkLoomBuilder?: BuilderModule };

function loadBuilder(): Promise<BuilderModule> {
  const host = window as BuilderHost;
  if (host.WalkLoomBuilder) return Promise.resolve(host.WalkLoomBuilder);
  if (!SELF_URL) return Promise.reject(new Error('Cannot locate the WalkLoom builder bundle.'));
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = new URL('builder.global.js', SELF_URL).href;
    script.onload = () => {
      script.remove();
      const mod = (window as BuilderHost).WalkLoomBuilder;
      if (mod) resolve(mod);
      else reject(new Error('The WalkLoom builder bundle did not load.'));
    };
    script.onerror = () => {
      script.remove();
      reject(new Error('The WalkLoom builder bundle could not be fetched.'));
    };
    (document.head ?? document.documentElement).appendChild(script);
  });
}

const w = window as Window & { __tfDevToolsAgent?: DevToolsAgent };
w.__tfDevToolsAgent ??= new DevToolsAgent(windowTransport(window, 'agent'), { loadBuilder });
