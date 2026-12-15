import type { WalkLoomEngine } from '@walkloom/core';
import { DevToolsAgent, type AgentBuilderOptions } from '../agent';
import { installHook } from '../hook';
import { createChannel } from '../transport';
import { mountPanel, type PanelHandle } from './index';

export interface InspectorOptions {
  /**
   * Engines created before the hook existed. Engines created afterwards are
   * found automatically; call `installHook()` at app start to catch all.
   */
  engines?: WalkLoomEngine[];
  /** Initial corner (default bottom-right). */
  position?: 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left';
  width?: number;
  height?: number;
  /** CSP nonce for every style element DevTools injects (default: `setGlobalNonce`). */
  nonce?: string;
  /** Signed-in editor, `authorize` gate and `onSave` for the builder it opens. */
  builder?: AgentBuilderOptions;
}

export interface InspectorHandle {
  panel: PanelHandle;
  agent: DevToolsAgent;
  close(): void;
}

/**
 * In-page DevTools: the extension's panel in a floating, draggable window,
 * connected to a local agent over an in-memory channel. Works in any browser,
 * with no extension installed.
 */
export function openInspector(options: InspectorOptions = {}): InspectorHandle {
  const hook = installHook();
  for (const engine of options.engines ?? []) hook.register(engine);

  const [pageSide, panelSide] = createChannel();
  const agent = new DevToolsAgent(pageSide, {
    hook,
    // In-page: the inspector and the app share a document, so the builder is
    // simply imported here — and only when it is actually asked for.
    loadBuilder: () => import('../builder/index'),
    nonce: options.nonce,
    builder: options.builder,
  });

  const width = options.width ?? 560;
  const height = options.height ?? 420;
  const [v, hz] = (options.position ?? 'bottom-right').split('-') as [
    'top' | 'bottom',
    'left' | 'right',
  ];
  const frame = document.createElement('div');
  frame.setAttribute('data-walkloom-devtools', 'inspector');
  frame.setAttribute('role', 'dialog');
  frame.setAttribute('aria-label', 'WalkLoom DevTools');
  Object.assign(frame.style, {
    position: 'fixed',
    [v]: '16px',
    [hz]: '16px',
    width: `min(${width}px, calc(100vw - 32px))`,
    height: `min(${height}px, calc(100vh - 32px))`,
    zIndex: '2147483646',
    display: 'flex',
    flexDirection: 'column',
    borderRadius: '10px',
    overflow: 'hidden',
    boxShadow: '0 12px 40px rgba(0,0,0,.28)',
    resize: 'both',
  });

  // Title strip for dragging and closing; the panel brings its own styling.
  const grip = document.createElement('div');
  Object.assign(grip.style, {
    height: '18px',
    cursor: 'move',
    background: '#2563eb',
    display: 'flex',
    justifyContent: 'flex-end',
    alignItems: 'center',
    flex: 'none',
  });
  const close = document.createElement('button');
  close.type = 'button';
  close.textContent = '×';
  close.setAttribute('aria-label', 'Close WalkLoom DevTools');
  Object.assign(close.style, {
    border: '0',
    background: 'none',
    color: '#fff',
    font: '16px/18px system-ui',
    cursor: 'pointer',
    padding: '0 8px',
  });
  grip.appendChild(close);
  const content = document.createElement('div');
  Object.assign(content.style, { flex: '1', minHeight: '0' });
  frame.append(grip, content);
  document.body.appendChild(frame);

  // Pointer-capture drag: works for mouse, pen and touch alike.
  grip.addEventListener('pointerdown', (e) => {
    if (e.target === close) return;
    const r = frame.getBoundingClientRect();
    const dx = e.clientX - r.left;
    const dy = e.clientY - r.top;
    grip.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      Object.assign(frame.style, {
        left: `${Math.max(0, Math.min(innerWidth - 60, ev.clientX - dx))}px`,
        top: `${Math.max(0, Math.min(innerHeight - 30, ev.clientY - dy))}px`,
        right: 'auto',
        bottom: 'auto',
      });
    };
    const up = () => {
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', up);
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', up);
  });

  const panel = mountPanel(content, panelSide, { nonce: options.nonce });
  const handle: InspectorHandle = {
    panel,
    agent,
    close() {
      panel.destroy();
      agent.dispose();
      frame.remove();
    },
  };
  close.addEventListener('click', () => handle.close());
  return handle;
}
