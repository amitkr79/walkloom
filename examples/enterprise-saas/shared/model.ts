/** Types and constants shared by the browser app and the API server. */

export type Role = 'admin' | 'member';
export type Plan = 'team' | 'enterprise';

export interface User {
  id: string;
  name: string;
  role: Role;
  tenantId: string;
  plan: Plan;
}

/**
 * Every `data-tour` anchor the app renders. A plain string step target is a
 * data-tour *value* (`target: 'nav'` → `[data-tour="nav"]`), not a CSS selector.
 * The AI proxy only lets the model pick from this list.
 */
export const ANCHORS = [
  'nav',
  'nav-projects',
  'nav-billing',
  'nav-settings',
  'projects-table',
  'new-project',
  'billing-plan',
  'billing-invoices',
  'settings-sso',
  'settings-members',
  'assistant',
] as const;
export type Anchor = (typeof ANCHORS)[number];

/** Progress keys the browser may write: `<prefix>:<tourId>`, kept short and boring. */
export const PROGRESS_KEY_RE = /^[A-Za-z0-9._@:-]{1,160}$/;
