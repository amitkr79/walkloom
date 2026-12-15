/** Control messages between extension contexts (protocol messages pass through untouched). */
export type Control =
  | { wlControl: 'panel-connected' }
  | { wlControl: 'panel-disconnected' }
  | { wlControl: 'page-reloaded' };

export const CONTENT_PORT = 'walkloom-content';
export const PANEL_PORT_PREFIX = 'walkloom-panel:';

export function isControl(value: unknown): value is Control {
  return !!value && typeof value === 'object' && 'wlControl' in value;
}
