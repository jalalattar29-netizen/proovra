/**
 * OA-42 — the action families that are platform administration whoever the
 * actor was. One list, in a module with no imports, so the audit route can
 * validate a requested family against it (`actionPrefix`) and the audit service
 * can build the "Platform administrative events" scope from it, and neither
 * needs the other loaded to know the names.
 *
 * The reasoning for each family is documented where the scope is built:
 * `platformAdminScopeClauses` in `platform-audit-log.service.ts`.
 */
export const PLATFORM_ADMIN_AUDIT_ACTION_PREFIXES = [
  "admin.",
  "ADMIN_",
  "ENTERPRISE_",
  "identity.support_access.",
  "identity.break_glass.",
  "break_glass.",
  "mfa.platform_recovery.",
  "operations.signer.",
  "operations.queue_job.",
  "operations.media_intelligence_job.",
] as const;

export type PlatformAdminAuditActionPrefix = (typeof PLATFORM_ADMIN_AUDIT_ACTION_PREFIXES)[number];
