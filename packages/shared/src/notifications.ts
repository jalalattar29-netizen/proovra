/**
 * Phase 8 — Notification canonical types.
 *
 * Operational, transactional notification primitives. NOT a marketing
 * system, NOT a chat system, NOT a campaign manager.
 *
 * The types here are provider-agnostic. The Resend / Twilio / webhook
 * adapters live in the API package. Business code calls
 * `notificationService.send*` and never touches a provider directly.
 *
 * Legally-safe wording rule: every NotificationEventType's label / subject
 * must avoid claims of authenticity, legal admissibility, factual truth,
 * or evidence verification. Notifications are operational coordination,
 * not assertions about the evidence content.
 */

import { z } from "zod";

// -----------------------------------------------------------------------------
// Channels (extensible — only EMAIL is implemented in Phase 8)
// -----------------------------------------------------------------------------

export const NOTIFICATION_CHANNELS = [
  "EMAIL",
  "SMS",
  "WEBHOOK",
  "PUSH",
  "IN_APP",
] as const;
export const NotificationChannelSchema = z.enum(NOTIFICATION_CHANNELS);
export type NotificationChannel = z.infer<typeof NotificationChannelSchema>;

// -----------------------------------------------------------------------------
// Providers (extensible — only RESEND is implemented in Phase 8)
// -----------------------------------------------------------------------------

export const NOTIFICATION_PROVIDERS = [
  "RESEND",
  "TWILIO",
  "WEBHOOK_HTTP",
  "INTERNAL",
] as const;
export const NotificationProviderSchema = z.enum(NOTIFICATION_PROVIDERS);
export type NotificationProvider = z.infer<typeof NotificationProviderSchema>;

// -----------------------------------------------------------------------------
// Delivery status
// -----------------------------------------------------------------------------

export const NOTIFICATION_DELIVERY_STATUSES = [
  "PENDING",
  "SENT",
  "DELIVERED",
  "FAILED",
  "RETRY_SCHEDULED",
  "CANCELLED",
  "SKIPPED",
] as const;
export const NotificationDeliveryStatusSchema = z.enum(
  NOTIFICATION_DELIVERY_STATUSES,
);
export type NotificationDeliveryStatus = z.infer<
  typeof NotificationDeliveryStatusSchema
>;

const TERMINAL_DELIVERY_STATUSES: ReadonlyArray<NotificationDeliveryStatus> = [
  "DELIVERED",
  "FAILED",
  "CANCELLED",
  "SKIPPED",
];

export function isTerminalNotificationDeliveryStatus(
  status: NotificationDeliveryStatus,
): boolean {
  return TERMINAL_DELIVERY_STATUSES.includes(status);
}

// -----------------------------------------------------------------------------
// Notification event types
//
// Adding one requires (1) a template renderer, (2) at least one business
// trigger, and (3) a privacy-safe subject line. Operators must never see
// an event type whose payload could leak workspace internals.
// -----------------------------------------------------------------------------

export const NOTIFICATION_EVENT_TYPES = [
  // Evidence requests
  "EVIDENCE_REQUEST_SENT",
  "EVIDENCE_REQUEST_REMINDER",
  "EVIDENCE_REQUEST_RESPONSE_RECEIVED",
  "EVIDENCE_REQUEST_NEEDS_MORE_INFO",
  "EVIDENCE_REQUEST_FULFILLED",
  "EVIDENCE_REQUEST_CANCELLED",
  "EVIDENCE_REQUEST_CLOSED",
  // Reviewer assignment
  "REVIEW_REQUEST_ASSIGNED",
  // Phase 13 — enterprise review operations notifications. Bodies
  // never include internal review notes, rejection reasons, or
  // workspace-only metadata — only the operator-visible action.
  "REVIEW_REASSIGNED",
  "REVIEW_ESCALATED",
  "REVIEW_OVERDUE_REMINDER",
  "REVIEW_DUE_SOON_REMINDER",
  "REVIEW_INACTIVITY_REMINDER",
  "REVIEW_NEEDS_MORE_INFO",
  "REVIEW_RESPONSE_RECEIVED",
  // TEAM-SPEC R3 — a first decision was recorded and an independent second
  // reviewer must be assigned. Addressed to the workspace's assignment managers.
  "REVIEW_SECOND_REVIEW_REQUIRED",
  // Team remediation G (2026-11-24) — the reviewer a second review was handed
  // to (T-159), and the workspace owner when nobody can give it (T-160).
  "REVIEW_SECOND_REVIEW_ASSIGNED",
  "REVIEW_SECOND_REVIEWER_UNAVAILABLE",
  // Phase 16 — collaboration notifications. Internal-only; bodies
  // never include the message text or thread internals.
  "DISCUSSION_MENTION_RECEIVED",
  "DISCUSSION_REPLY_RECEIVED",
  "DISCUSSION_RESOLVED",
  "DISCUSSION_REOPENED",
  "CONTRIBUTOR_REPLY_RECEIVED",
  // Intake links (standalone — not bound to a request)
  "EXTERNAL_INTAKE_LINK_CREATED",
  "EXTERNAL_INTAKE_SUBMITTED",
  // Operations Center — scheduled digest of unread operational items.
  // Bodies contain ONLY item titles/categories the recipient was already
  // authorized to see when the item was surfaced — never raw content.
  "OPERATIONS_DIGEST",
  // Members & access lifecycle (members audit AUD-04). The person whose
  // access changed is told, in the same transaction that changed it (the
  // delivery row is the outbox). Bodies carry the workspace name and the
  // change only — never who else is a member, never a reason note.
  "WORKSPACE_ACCESS_REMOVED",
  "WORKSPACE_ACCESS_SUSPENDED",
  "WORKSPACE_ACCESS_RESTORED",
  "WORKSPACE_ROLE_CHANGED",
  "WORKSPACE_OWNERSHIP_RECEIVED",
  "WORKSPACE_CLOSED",
  "ACCOUNT_CLOSED",
  // PRO-N1-12 (WS-BILL) — an account closure request that did not run at
  // execution because a blocker appeared during cooling-off. Transactional.
  "ACCOUNT_CLOSURE_BLOCKED",
  // PROV-013 — an organization's owners and administrators are told when a
  // contract termination is scheduled, not when it has already happened.
  "ORGANIZATION_TERMINATION_SCHEDULED",
  // OA-40 (owner decision 2E) — an organization's owners and administrators
  // are told when a platform operator suspends or resumes it. The body names
  // the organization and a reason CATEGORY only — never the operator's note.
  "ORGANIZATION_SUSPENDED",
  "ORGANIZATION_RESUMED",
  // B7A-F-006 — the OWNER of a record whose issued output was signed or sealed
  // by key material PROOVRA later declared compromised. One notice per owner
  // per record per compromise. The body names no key, fingerprint, operator
  // reason, record title or content — only that verification now reports the
  // output's signature as revoked and what the owner can do.
  "SIGNING_KEY_COMPROMISE_NOTICE",
  // OA-13 — support access. The owners and administrators of a customer are
  // told when PROOVRA support asks for access (so they can approve or deny it
  // in their own session) and when staff started access without them in an
  // emergency (so they can revoke it). The body names the customer and links
  // to the signed-in page; it carries no reason text, token or record detail.
  "SUPPORT_ACCESS_REQUESTED",
  "SUPPORT_ACCESS_STARTED_WITHOUT_APPROVAL",
] as const;
export const NotificationEventTypeSchema = z.enum(NOTIFICATION_EVENT_TYPES);
export type NotificationEventType = z.infer<typeof NotificationEventTypeSchema>;

// -----------------------------------------------------------------------------
// Retry policy
// -----------------------------------------------------------------------------

export const NOTIFICATION_RETRY_MAX_ATTEMPTS = 5;

/**
 * Exponential backoff between attempts (in seconds). Attempt 1 is the
 * initial send; attempts 2..5 are retries. Caller schedules its own
 * delays; this just returns the recommended interval.
 */
export function notificationRetryDelaySeconds(attempt: number): number {
  if (attempt <= 1) return 0;
  if (attempt > NOTIFICATION_RETRY_MAX_ATTEMPTS) {
    return 24 * 3600;
  }
  // 30s, 2m, 10m, 1h
  const ladder = [30, 120, 600, 3600];
  return ladder[attempt - 2] ?? 3600;
}

/**
 * Classify an arbitrary provider error string into either "transient" or
 * "permanent". Transient errors are retriable. Anything we can't classify
 * is conservatively treated as permanent so we don't retry-loop on a
 * structural failure (e.g. invalid recipient).
 */
export function classifyNotificationProviderError(
  errorCode: string | null | undefined,
  errorMessage: string | null | undefined,
): "transient" | "permanent" {
  const code = (errorCode ?? "").toLowerCase();
  const msg = (errorMessage ?? "").toLowerCase();
  const transientMarkers = [
    "timeout",
    "etimedout",
    "econnreset",
    "econnrefused",
    "connection reset",
    "connection refused",
    "rate_limit",
    "rate limit",
    "too_many_requests",
    "too many requests",
    "service_unavailable",
    "service unavailable",
    "5xx",
    "503",
    "504",
    "502",
    "internal_server_error",
    "internal server error",
  ];
  for (const marker of transientMarkers) {
    if (code.includes(marker) || msg.includes(marker)) return "transient";
  }
  return "permanent";
}

// -----------------------------------------------------------------------------
// OA-40 (owner decision 2E) — why a platform operator suspended or resumed a
// customer organization, as a CLOSED vocabulary. The category is what the
// customer may be told and what their own audit trail records; the operator's
// free-text note stays in the platform audit trail only.
// -----------------------------------------------------------------------------
export const ORG_SUSPENSION_REASON_CATEGORIES = [
  "BILLING",
  "CONTRACT",
  "SECURITY",
  "POLICY",
  "CUSTOMER_REQUEST",
  "OTHER",
] as const;
export type OrgSuspensionReasonCategory = (typeof ORG_SUSPENSION_REASON_CATEGORIES)[number];

/** The customer-safe sentence fragment for each category. */
export const ORG_SUSPENSION_REASON_LABELS: Readonly<Record<OrgSuspensionReasonCategory, string>> =
  Object.freeze({
    BILLING: "a billing matter",
    CONTRACT: "a contract matter",
    SECURITY: "a security review",
    POLICY: "a policy matter",
    CUSTOMER_REQUEST: "a request from your organization",
    OTHER: "an administrative matter",
  });
