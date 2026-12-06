/**
 * W5 (PRA-C-02, 2026-12-07) — THE EMERGENCY SUPPORT-ACCESS POLICY.
 *
 * The emergency start (`POST /v1/support-access/start`) lets platform staff
 * read an ORGANIZATION-kind customer's record titles without the customer's
 * approval, because requiring an approver would block support during exactly
 * the outage on the customer's side where it is needed. Before this module the
 * only limits were the staff gate, a step-up and the 8-hour ceiling: an
 * operator could hold any number of emergency grants, start one per minute,
 * and re-open access the moment the customer revoked it.
 *
 * The policy, documented for operators and customers in
 * docs/operations/support-access-emergency-policy.md:
 *
 *   - READ_ONLY only (the route refuses ELEVATED; the authority never mints it
 *     without an approver).
 *   - Duration: 2 hours by default, at most 4 hours (a customer-approved grant
 *     keeps the 8-hour ceiling the customer agrees to).
 *   - Concurrency: at most ONE live emergency grant per organization, and at
 *     most TWO per operator.
 *   - Rate: at most THREE emergency starts per organization and THREE per
 *     operator in any 24 hours. Counted from `support_access_grants` (the
 *     durable rows themselves), never from an in-memory counter, so a restart
 *     or a second replica cannot reset it.
 *   - Cool-down: for 24 hours after a customer revoked a support grant of the
 *     organization, or denied a request, no emergency start — unless a SECOND
 *     platform administrator co-signs it (`support_access_escalations`): their
 *     own verified session and step-up bound to the organization, their own
 *     escalation reason, naming the one operator who may use it, single use,
 *     valid for 15 minutes. The co-signature is on both trails.
 *
 * Every count runs inside the start's transaction after a transaction-scoped
 * advisory lock, so two concurrent starts cannot both pass a cap of one.
 */

import type { Prisma } from "@prisma/client";

export const EMERGENCY_DEFAULT_DURATION_MS = 2 * 60 * 60 * 1000;
export const EMERGENCY_MAX_DURATION_MS = 4 * 60 * 60 * 1000;
export const EMERGENCY_MIN_DURATION_MS = 15 * 60 * 1000;
export const EMERGENCY_MAX_LIVE_PER_ORGANIZATION = 1;
export const EMERGENCY_MAX_LIVE_PER_OPERATOR = 2;
export const EMERGENCY_RATE_WINDOW_MS = 24 * 60 * 60 * 1000;
export const EMERGENCY_MAX_STARTS_PER_ORGANIZATION_PER_WINDOW = 3;
export const EMERGENCY_MAX_STARTS_PER_OPERATOR_PER_WINDOW = 3;
export const EMERGENCY_COOLDOWN_MS = 24 * 60 * 60 * 1000;
export const EMERGENCY_ESCALATION_TTL_MS = 15 * 60 * 1000;
export const EMERGENCY_ESCALATION_REASON_MIN = 20;

/** The step-up resource the emergency start's challenge is bound to. */
export const EMERGENCY_START_STEP_UP_RESOURCE = "support_access_emergency_start";
/** The step-up resource a co-signing administrator's challenge is bound to. */
export const EMERGENCY_ESCALATION_STEP_UP_RESOURCE = "support_access_emergency_escalation";

/** One advisory lock for every emergency start: they are rare and must serialize. */
export const EMERGENCY_START_LOCK_KEY = "support_access_emergency_start";

export type EmergencyPolicyRefusal = {
  statusCode: number;
  code:
    | "SUPPORT_ACCESS_EMERGENCY_ORGANIZATION_LIMIT"
    | "SUPPORT_ACCESS_EMERGENCY_OPERATOR_LIMIT"
    | "SUPPORT_ACCESS_EMERGENCY_RATE_LIMITED"
    | "SUPPORT_ACCESS_EMERGENCY_COOLDOWN"
    | "SUPPORT_ACCESS_ESCALATION_INVALID";
  message: string;
};

/** The emergency window: default 2 h, clamped to [15 min, 4 h]. */
export function emergencyDurationMs(requestedMs: number | null | undefined): number {
  if (requestedMs === null || requestedMs === undefined || !Number.isFinite(requestedMs)) {
    return EMERGENCY_DEFAULT_DURATION_MS;
  }
  return Math.min(Math.max(requestedMs, EMERGENCY_MIN_DURATION_MS), EMERGENCY_MAX_DURATION_MS);
}

export type EmergencyPolicyCounts = {
  liveForOrganization: number;
  liveForOperator: number;
  startsForOrganizationInWindow: number;
  startsForOperatorInWindow: number;
  /** The latest customer revocation or denial in the cool-down window, if any. */
  customerRefusalAtUtc: Date | null;
};

/**
 * The decision, pure. The cool-down is the only limit an escalation lifts: the
 * caps and the rate apply to every emergency grant, co-signed or not.
 */
export function evaluateEmergencyPolicy(
  counts: EmergencyPolicyCounts,
  input: { escalated: boolean },
): EmergencyPolicyRefusal | null {
  if (counts.liveForOrganization >= EMERGENCY_MAX_LIVE_PER_ORGANIZATION) {
    return {
      statusCode: 409,
      code: "SUPPORT_ACCESS_EMERGENCY_ORGANIZATION_LIMIT",
      message:
        "An emergency grant over this customer is already live. Use it, or revoke it before starting another.",
    };
  }
  if (counts.liveForOperator >= EMERGENCY_MAX_LIVE_PER_OPERATOR) {
    return {
      statusCode: 409,
      code: "SUPPORT_ACCESS_EMERGENCY_OPERATOR_LIMIT",
      message: `You already hold ${EMERGENCY_MAX_LIVE_PER_OPERATOR} live emergency grants. Revoke one before starting another.`,
    };
  }
  if (
    counts.startsForOrganizationInWindow >= EMERGENCY_MAX_STARTS_PER_ORGANIZATION_PER_WINDOW ||
    counts.startsForOperatorInWindow >= EMERGENCY_MAX_STARTS_PER_OPERATOR_PER_WINDOW
  ) {
    return {
      statusCode: 429,
      code: "SUPPORT_ACCESS_EMERGENCY_RATE_LIMITED",
      message:
        "The emergency start limit for the last 24 hours is reached. Send the customer a request to approve instead.",
    };
  }
  if (counts.customerRefusalAtUtc && !input.escalated) {
    return {
      statusCode: 409,
      code: "SUPPORT_ACCESS_EMERGENCY_COOLDOWN",
      message:
        "The customer revoked support access or denied a request in the last 24 hours. An emergency start now needs a second platform administrator's co-signature.",
    };
  }
  return null;
}

/** The durable counts, read inside the start's transaction (after its lock). */
export async function readEmergencyPolicyCounts(
  tx: Prisma.TransactionClient,
  input: { organizationId: string; operatorUserId: string; now: Date },
): Promise<EmergencyPolicyCounts> {
  const windowStart = new Date(input.now.getTime() - EMERGENCY_RATE_WINDOW_MS);
  const cooldownStart = new Date(input.now.getTime() - EMERGENCY_COOLDOWN_MS);
  const live = {
    approvalBasis: "EMERGENCY_NO_APPROVER",
    status: "ACTIVE",
    revokedAtUtc: null,
    expiresAtUtc: { gt: input.now },
  } as const;
  // Sequential: one interactive transaction is one connection.
  const liveForOrganization = await tx.supportAccessGrant.count({ where: { ...live, organizationId: input.organizationId } });
  const liveForOperator = await tx.supportAccessGrant.count({ where: { ...live, supportUserId: input.operatorUserId } });
  const startsForOrganizationInWindow = await tx.supportAccessGrant.count({
    where: {
      approvalBasis: "EMERGENCY_NO_APPROVER",
      organizationId: input.organizationId,
      startedAtUtc: { gt: windowStart },
    },
  });
  const startsForOperatorInWindow = await tx.supportAccessGrant.count({
    where: {
      approvalBasis: "EMERGENCY_NO_APPROVER",
      supportUserId: input.operatorUserId,
      startedAtUtc: { gt: windowStart },
    },
  });
  const refusal = await tx.supportAccessGrant.findFirst({
    where: {
      organizationId: input.organizationId,
      OR: [
        { endedBySide: "CUSTOMER", revokedAtUtc: { gt: cooldownStart } },
        { status: "DENIED", deniedAtUtc: { gt: cooldownStart } },
      ],
    },
    select: { revokedAtUtc: true, deniedAtUtc: true },
    orderBy: { startedAtUtc: "desc" },
  });
  return {
    liveForOrganization: Number(liveForOrganization) || 0,
    liveForOperator: Number(liveForOperator) || 0,
    startsForOrganizationInWindow: Number(startsForOrganizationInWindow) || 0,
    startsForOperatorInWindow: Number(startsForOperatorInWindow) || 0,
    customerRefusalAtUtc: refusal ? (refusal.revokedAtUtc ?? refusal.deniedAtUtc ?? null) : null,
  };
}
