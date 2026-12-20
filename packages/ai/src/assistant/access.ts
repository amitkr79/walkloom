import type { IntentAccessResult, NavigatorUserContext, VerifiedIntent } from './types';

/**
 * Evaluates whether the current user satisfies an intent's RBAC rules.
 * - `roles`: OR match (user needs at least one listed role).
 * - `requiredPermissions`: AND match (user needs every listed permission).
 * - If an intent declares neither, it is open to everyone.
 */
export function evaluateIntentAccess(
  intent: VerifiedIntent,
  userContext?: NavigatorUserContext,
): IntentAccessResult {
  const requiredRoles = intent.roles ?? [];
  const requiredPermissions = intent.requiredPermissions ?? [];

  if (requiredRoles.length === 0 && requiredPermissions.length === 0) {
    return { allowed: true, missingPermissions: [], requiredRoles: [] };
  }

  const userRoles = new Set((userContext?.roles ?? []).map((r) => r.trim().toLowerCase()));
  const userPerms = new Set((userContext?.permissions ?? []).map((p) => p.trim().toLowerCase()));

  const roleOk =
    requiredRoles.length === 0 || requiredRoles.some((r) => userRoles.has(r.trim().toLowerCase()));

  const missingPermissions = requiredPermissions.filter(
    (p) => !userPerms.has(p.trim().toLowerCase()),
  );

  return {
    allowed: roleOk && missingPermissions.length === 0,
    missingPermissions,
    requiredRoles: roleOk ? [] : [...requiredRoles],
  };
}
