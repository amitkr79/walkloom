import { AnalyticsReporter } from '@walkloom/analytics';
import type { User } from '../shared/model.ts';
import { api } from './api.ts';

/**
 * Consent-gated analytics. `consent: false` means nothing is queued or sent until
 * the user opts in; the decision is stored with `consentVersion`, so changing the
 * policy re-asks everyone. GPC / Do-Not-Track are honoured by default.
 */
export const reporter = new AnalyticsReporter({
  endpoint: '/api/events',
  consent: false,
  consentVersion: '2026-01',
  batchSize: 20,
  flushInterval: 15_000,
  privacy: { redact: ['email', 'name'] },
  // GDPR erasure reaches the backend too, not just this browser.
  onForget: () => api.forget(),
});

export function identify(user: User): void {
  // The server overrides identity from the session anyway; traits drive segmentation.
  reporter.identify(user.id, { role: user.role, plan: user.plan, tenant: user.tenantId });
}
