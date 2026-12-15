import { createHash } from 'node:crypto';
import type { TourDocument } from '@walkloom/core/content';
import type { User } from '../shared/model.ts';

/**
 * Tour content owned by the backend (in production: your CMS or a tours table).
 * Bumping `version` starts every user on that tour from scratch, because the
 * browser stores progress under a version-qualified key (see src/tours.tsx).
 *
 * The server decides *which tenant* sees a tour (authoritative); `audience`
 * rules are evaluated in the browser for per-user targeting, and step-level
 * `when` hides individual steps by role.
 */
const TOURS: Array<TourDocument & { tenants?: string[]; plans?: User['plan'][] }> = [
  {
    id: 'onboarding',
    version: '3',
    priority: 10,
    steps: [
      {
        id: 'welcome',
        type: 'modal',
        title: 'Welcome to Northwind',
        content: 'A 60-second tour of your workspace. Progress is saved to your account.',
      },
      {
        id: 'nav',
        target: 'nav',
        title: 'Navigation',
        content: 'Everything lives here.',
        placement: 'right',
      },
      {
        id: 'projects',
        target: 'projects-table',
        title: 'Projects',
        content: 'Your team’s projects, newest first.',
      },
      {
        id: 'new-project',
        target: 'new-project',
        title: 'Create a project',
        content: 'Start here.',
        placement: 'left',
      },
      {
        id: 'billing',
        target: 'billing-plan',
        title: 'Your plan',
        content: 'Admins manage seats and invoices here.',
        when: { userRole: ['admin'] },
      },
      {
        id: 'members',
        target: 'settings-members',
        title: 'Invite your team',
        content: 'Add teammates and set their roles.',
        when: { userRole: ['admin'] },
      },
      {
        id: 'assistant',
        target: 'assistant',
        title: 'Ask for help',
        content: 'Ask “how do I invite someone?” any time.',
        placement: 'top',
      },
    ],
  },
  {
    id: 'admin-security',
    version: '1',
    plans: ['enterprise'],
    audience: { attr: 'user.role', op: 'eq', value: 'admin' },
    steps: [
      {
        id: 'sso',
        target: 'settings-sso',
        title: 'Single sign-on',
        content: 'Connect your IdP (SAML or OIDC).',
      },
      {
        id: 'members',
        target: 'settings-members',
        title: 'Member roles',
        content: 'Admins can change roles at any time.',
      },
    ],
  },
  {
    id: 'billing-basics',
    version: '1',
    audience: { attr: 'user.role', op: 'eq', value: 'admin' },
    steps: [
      {
        id: 'plan',
        target: 'billing-plan',
        title: 'Plan & seats',
        content: 'Upgrade or change seats here.',
      },
      {
        id: 'invoices',
        target: 'billing-invoices',
        title: 'Invoices',
        content: 'Download past invoices as PDF.',
      },
    ],
  },
];

export function toursFor(user: User): { body: { tours: TourDocument[] }; etag: string } {
  const tours = TOURS.filter(
    (t) =>
      (!t.tenants || t.tenants.includes(user.tenantId)) &&
      (!t.plans || t.plans.includes(user.plan)),
  ).map(({ tenants: _t, plans: _p, ...doc }) => doc);
  const body = { tours };
  const etag = `"${createHash('sha1').update(JSON.stringify(body)).digest('base64url')}"`;
  return { body, etag };
}
