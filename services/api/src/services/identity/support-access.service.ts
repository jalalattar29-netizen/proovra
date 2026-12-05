/**
 * PHASE 10 §10.8 (2026-07-23) — DUAL-IDENTITY support access.
 *
 * The ONE support-access authority. A support actor operates within an
 * explicit customer Organization/Workspace scope for a bounded window, with a
 * visible banner and immutable audit — NEVER an invisible impersonation token
 * minted as the customer user. READ_ONLY / minimal by default; destructive,
 * legal-hold, retention, ownership, security-policy and billing actions are
 * DENIED (ELEVATED requires a separate explicit capability this service never
 * mints). Automatic expiry/revocation.
 *
 * SCHEMA READINESS: `support_access_grants` arrives with 20271001000000
 * (authored, NOT applied). The generated client types the model; before the
 * table exists at runtime the write throws (P2021) → FAILS CLOSED.
 */

import type { PrismaClient } from "@prisma/client";

import { prisma as defaultPrisma } from "../../db.js";
import { emitTenantAudit } from "../audit/tenant-audit.service.js";
import { emitOrgAuditEvent } from "../organization/org-audit.service.js";

export type SupportAccessLevel = "READ_ONLY" | "ELEVATED";

/**
 * Actions support access may NEVER perform (even ELEVATED needs a separate cap).
 *
 * The guard evaluates the canonical `Permission` of the route, so this list has
 * to speak that vocabulary. It used to name actions no route asks about
 * ("billing.change", "membership.change"), which forbade nothing: an ELEVATED
 * grant could suspend members, change the security policy and move legal holds.
 */
export const SUPPORT_FORBIDDEN_ACTIONS = [
  // Destruction of evidence.
  "evidence.delete",
  "evidence.destroy",
  "evidence.purge",
  "governance.destruction.request",
  "governance.destruction.approve",
  "governance.destruction.execute",
  // Legal hold and retention.
  "legal_hold.remove",
  "governance.legal_hold.manage",
  "retention.weaken",
  "retention.configure",
  "governance.retention.manage",
  "governance.retention_policy.manage",
  // Membership and ownership.
  "membership.owner_change",
  "membership.change",
  "identity.member.invite",
  "identity.member.role.change",
  "identity.member.suspend",
  "identity.member.revoke",
  "identity.member.restore",
  "identity.capability.grant",
  "identity.capability.revoke",
  "identity.delegated_admin.grant",
  "identity.delegated_admin.revoke",
  // Security policy and identity configuration.
  "security_policy.update",
  "identity.org_policy.manage",
  "identity.external_mapping.manage",
  "identity.service_account.manage",
  "identity.service_account.disable",
  // Billing.
  "billing.change",
  "billing.manage",
  "break_glass.create",
] as const;

/**
 * The same boundary for routes that never ask the guard about a permission: the
 * Organization routes on `checkOrgAccess` and the routes that read a membership
 * row for themselves. An ELEVATED context passes `requireAuth`, so on these the
 * list above was never consulted and the grant wrote with the actor's own authority.
 * Matched on the route pattern, so a new sibling route is covered by its prefix.
 */
const SUPPORT_FORBIDDEN_ROUTES: readonly RegExp[] = [
  // Organization administration: members, invites, domains, ownership, closure.
  /^\/v1\/orgs(\/|$)/,
  /^\/v1\/org-invites\//,
  // Workspace membership, ownership and closure.
  /^\/v1\/(teams|workspaces)\/[^/]+\/(members|invites|transfer-ownership|closure|reopen|leave|external-grants)(\/|$)/,
  /^\/v1\/(teams|workspaces)\/[^/]+$/,
  /^\/v1\/teams\/invites\//,
  // Destruction, legal hold, retention.
  /^\/v1\/lifecycle\/(destruction|legal-holds|retention|archive)(\/|$)/,
  /^\/v1\/governance\/(destruction-reviews|legal-holds|case-legal-holds|retention-policies|reconcile-retention)(\/|$)/,
  // Security policy, identity configuration, sessions.
  /^\/v1\/security-policy(\/|$)/,
  /^\/v1\/identity(\/|$)/,
  /^\/v1\/identity-security\/(?!step-up\/)/,
  /^\/v1\/admin\/identity(\/|$)/,
  /^\/v1\/scim(\/|$)/,
  // Credentials that outlive the grant.
  /^\/v1\/integrations\/(api-keys|webhooks)(\/|$)/,
  // Billing.
  /^\/v1\/billing(\/|$)/,
  /^\/v1\/break-glass(\/|$)/,
];

/** "POST /v1/orgs/:id": may a support context write here at all? */
export function isSupportForbiddenRoute(routePattern: string): boolean {
  return SUPPORT_FORBIDDEN_ROUTES.some((route) => route.test(routePattern));
}

export type SupportAccessGrant = {
  id: string;
  supportUserId: string;
  organizationId: string;
  teamId: string | null;
  reason: string;
  accessLevel: SupportAccessLevel;
  status: "ACTIVE" | "EXPIRED" | "REVOKED";
  startedAtUtc: Date;
  expiresAtUtc: Date;
  revokedAtUtc: Date | null;
};

export const SUPPORT_ACCESS_MAX_DURATION_MS = 8 * 60 * 60 * 1000; // 8 hours

/** §10.8 — is a grant currently usable + does it cover the requested scope? */
export function evaluateSupportAccess(
  grant: Pick<SupportAccessGrant, "status" | "expiresAtUtc" | "revokedAtUtc" | "organizationId" | "teamId">,
  input: { organizationId: string; teamId?: string | null; nowMs: number },
): { active: boolean; reason?: string } {
  if (grant.status === "REVOKED" || grant.revokedAtUtc) return { active: false, reason: "revoked" };
  if (grant.expiresAtUtc.getTime() <= input.nowMs) return { active: false, reason: "expired" };
  if (grant.status !== "ACTIVE") return { active: false, reason: "inactive" };
  if (grant.organizationId !== input.organizationId) return { active: false, reason: "org_scope_mismatch" };
  // A workspace-narrowed grant does not cover other workspaces.
  if (grant.teamId && input.teamId && grant.teamId !== input.teamId) {
    return { active: false, reason: "workspace_scope_mismatch" };
  }
  return { active: true };
}

/** §10.8 — an action's permission under a support grant (default read-only). */
export function evaluateSupportActionAllowed(
  grant: Pick<SupportAccessGrant, "accessLevel">,
  action: string,
): { allowed: boolean; reason?: string } {
  if ((SUPPORT_FORBIDDEN_ACTIONS as readonly string[]).includes(action)) {
    return { allowed: false, reason: "support_forbidden_action" };
  }
  // READ_ONLY grants may only perform read/diagnostic actions.
  if (grant.accessLevel === "READ_ONLY" && !/\.(read|list|view|get|diagnos)/.test(action)) {
    return { allowed: false, reason: "support_read_only" };
  }
  return { allowed: true };
}

export type StartSupportAccessInput = {
  supportUserId: string;
  organizationId: string;
  teamId?: string | null;
  reason: string;
  accessLevel?: SupportAccessLevel;
  approvedByUserId?: string | null;
  /**
   * WHY THIS GRANT HAS NO CUSTOMER APPROVER (OWN-2).
   *
   * A customer-side approver is the policy DEFAULT for every support grant.
   * The exception exists because requiring one blocks support during exactly
   * the incident where support is most needed — a customer-side outage, where
   * no ORG_ADMIN can be reached to approve anything.
   *
   * It is bounded rather than optional: the route refuses a grant that has
   * neither an approver nor this reason, and the reason is written into the
   * audit trail at the same place the approver would have been. "Support
   * entered without customer approval, and here is what they said at the time"
   * is a reviewable fact; a silently-absent approver is not.
   */
  customerApprovalUnavailableReason?: string | null;
  /**
   * PRO-043 — the staff actor's OWN workspace the start was authorized and
   * step-up verified in. It is the authentication anchor, not a claim on the
   * customer: the customer side of the grant is the verified approver or the
   * audited exception. Recorded so the trail names both halves, as the entry
   * audit (`recordSupportContextEntry`) already does.
   */
  anchorTeamId?: string | null;
  durationMs?: number;
  nowMs?: number;
};

export type SupportAccessError = Error & { statusCode: number; code: string };
function saError(code: string, message: string): SupportAccessError {
  const e = new Error(message) as SupportAccessError;
  e.statusCode = 403;
  e.code = code;
  return e;
}

/**
 * §10.8 — start a support-access session. Fails closed without a reason;
 * ELEVATED requires an explicit approver; the actor is a DISTINCT identity
 * (never the customer user — enforced by the caller passing a support actor).
 * The banner is driven off the ACTIVE grant by the context layer.
 */
export async function startSupportAccess(
  input: StartSupportAccessInput,
  client: PrismaClient = defaultPrisma,
): Promise<SupportAccessGrant> {
  if (!input.reason || input.reason.trim().length < 8) {
    throw saError("SUPPORT_REASON_REQUIRED", "A substantive reason is required for support access.");
  }
  const accessLevel = input.accessLevel ?? "READ_ONLY";
  if (accessLevel === "ELEVATED" && !input.approvedByUserId) {
    throw saError("SUPPORT_APPROVAL_REQUIRED", "Elevated support access requires explicit customer/admin approval.");
  }
  // PRO-PSZ-04 / DEC-30 (WS-ORG RG-07) — a SYSTEM organization is the
  // container of ONE person's own (personal or self-owned) workspace. There is
  // no customer-side administrator outage to excuse: support enters it only
  // with that account holder named as the approver, and the OWN-2
  // "approver unavailable" exception does not apply. Fails closed when the
  // organization cannot be read.
  const target = await client.organization.findUnique({
    where: { id: input.organizationId },
    select: { kind: true },
  });
  if (!target) {
    throw saError("SUPPORT_ACCESS_SCOPE_INVALID", "The organization does not exist.");
  }
  if (target.kind === "SYSTEM") {
    const holder = input.approvedByUserId
      ? await client.organizationMembership.findFirst({
          where: {
            organizationId: input.organizationId,
            userId: input.approvedByUserId,
            role: "ORG_OWNER",
            status: "ACTIVE",
          },
          select: { id: true },
        })
      : null;
    if (!holder || input.approvedByUserId === input.supportUserId) {
      throw saError(
        "SUPPORT_ACCESS_ACCOUNT_HOLDER_APPROVAL_REQUIRED",
        "Support access to a personal account requires the account holder's approval.",
      );
    }
  }
  const now = input.nowMs ?? Date.now();
  const durationMs = Math.min(input.durationMs ?? SUPPORT_ACCESS_MAX_DURATION_MS, SUPPORT_ACCESS_MAX_DURATION_MS);
  const expiresAtUtc = new Date(now + durationMs);

  // Typed delegate. If the table is not yet applied at runtime the create
  // throws (P2021) → FAIL CLOSED, never a silent grant.
  const row = await client.supportAccessGrant.create({
    data: {
      supportUserId: input.supportUserId,
      organizationId: input.organizationId,
      teamId: input.teamId ?? null,
      reason: input.reason.slice(0, 600),
      accessLevel,
      approvedByUserId: input.approvedByUserId ?? null,
      status: "ACTIVE",
      startedAtUtc: new Date(now),
      expiresAtUtc,
      // OA-13 — this primitive mints an ACTIVE grant directly. Without an
      // approver that is the emergency path, and the row says so with its
      // reason. It never writes CUSTOMER_APPROVED: only the customer's own
      // approval of a request does (support-access-request.service.ts), so an
      // approver named here stays what it is, a statement by the caller.
      approvalBasis: input.approvedByUserId ? null : "EMERGENCY_NO_APPROVER",
      emergencyReason: input.approvedByUserId
        ? null
        : (input.customerApprovalUnavailableReason?.slice(0, 600) ?? null),
    },
  });

  await emitTenantAudit({
    action: "identity.support_access.started",
    outcome: "success",
    sourceApp: "API",
    actorUserId: input.supportUserId, // DUAL IDENTITY: support actor
    supportActorUserId: input.supportUserId,
    organizationId: input.organizationId,
    workspaceId: input.teamId ?? null,
    resourceType: "organization",
    resourceId: input.organizationId,
    metadata: {
      grantId: row.id,
      accessLevel,
      approvedByUserId: input.approvedByUserId ?? null,
      anchorTeamId: input.anchorTeamId ?? null,
      // OWN-2 — present ONLY when the grant was minted without a customer-side
      // approver, and it is the recorded justification for that. Kept in the
      // audit metadata rather than a new column: the grant row records what
      // access exists, the audit records why it was allowed to.
      customerApprovalUnavailableReason:
        input.approvedByUserId
          ? null
          : (input.customerApprovalUnavailableReason ?? null),
      expiresAtUtc: expiresAtUtc.toISOString(),
    },
  }, client).catch(() => null);

  await recordSupportAccessForCustomer(client, {
    eventType: "ORG_SUPPORT_ACCESS_STARTED",
    organizationId: input.organizationId,
    actorUserId: input.supportUserId,
    grantId: row.id,
    metadata: {
      teamId: input.teamId ?? null,
      reason: row.reason,
      accessLevel,
      approvedByUserId: input.approvedByUserId ?? null,
      customerApprovalUnavailableReason: input.approvedByUserId
        ? null
        : (input.customerApprovalUnavailableReason ?? null),
      expiresAtUtc: expiresAtUtc.toISOString(),
    },
  });

  return {
    id: row.id,
    supportUserId: row.supportUserId,
    organizationId: row.organizationId,
    teamId: row.teamId,
    reason: row.reason,
    accessLevel: row.accessLevel as SupportAccessLevel,
    status: "ACTIVE",
    startedAtUtc: row.startedAtUtc,
    expiresAtUtc: row.expiresAtUtc,
    revokedAtUtc: null,
  };
}

/**
 * THE CUSTOMER SEES WHO WAS LET IN.
 *
 * The banner renders for the support actor, and the tenant audit lands in the
 * platform log, whose only customer read filters by the reader's own user id. So
 * a customer had no way to learn that staff held a grant over its Organization.
 * These rows are on the customer's own trail (`/v1/orgs/:id/audit-events`).
 * Best-effort like the sibling audits here: revoking must never fail on it.
 */
export async function recordSupportAccessForCustomer(
  client: PrismaClient,
  input: {
    eventType:
      | "ORG_SUPPORT_ACCESS_STARTED"
      | "ORG_SUPPORT_ACCESS_ENTERED"
      | "ORG_SUPPORT_ACCESS_REVOKED";
    organizationId: string;
    actorUserId: string;
    grantId: string;
    metadata?: Record<string, string | null>;
  },
): Promise<void> {
  await emitOrgAuditEvent(client as never, {
    organizationId: input.organizationId,
    actorUserId: input.actorUserId,
    eventType: input.eventType,
    targetType: "support_access_grant",
    targetId: input.grantId,
    metadata: input.metadata ?? {},
  }).catch(() => null);
}

/** Returns false when no such grant exists; revoking one twice is still true. */
export async function revokeSupportAccess(
  input: { grantId: string; revokedByUserId: string },
  client: PrismaClient = defaultPrisma,
): Promise<boolean> {
  // Persisted grant scope (never the request) for the audit's tenant columns.
  const grant = await client.supportAccessGrant.findUnique({
    where: { id: input.grantId },
    select: { organizationId: true, teamId: true, supportUserId: true },
  });
  if (!grant) return false;
  const ended = await client.supportAccessGrant.updateMany({
    where: { id: input.grantId, status: "ACTIVE" },
    // OA-13 — this is the staff side; the customer's own revocation is
    // `revokeSupportAccessAsCustomer` and records CUSTOMER.
    data: {
      status: "REVOKED",
      revokedAtUtc: new Date(),
      endedByUserId: input.revokedByUserId,
      endedBySide: "OPERATOR",
    },
  });
  if (ended.count > 0) {
    await recordSupportAccessForCustomer(client, {
      eventType: "ORG_SUPPORT_ACCESS_REVOKED",
      organizationId: grant.organizationId,
      actorUserId: input.revokedByUserId,
      grantId: input.grantId,
      metadata: { revokedBySide: "OPERATOR" },
    });
  }
  await emitTenantAudit({
    action: "identity.support_access.revoked",
    outcome: "success",
    sourceApp: "API",
    actorUserId: input.revokedByUserId,
    supportActorUserId: grant.supportUserId,
    organizationId: grant.organizationId,
    workspaceId: grant.teamId,
    resourceType: "support_access_grant",
    resourceId: input.grantId,
    metadata: { grantId: input.grantId, revokedBySide: "OPERATOR" },
  }, client).catch(() => null);
  return true;
}

// ===========================================================================
// OA-13 (2026-12-06) — the request lifecycle's writes.
//
// This module stays the ONE writer of `support_access_grants`. Who may ask, who
// may answer for the customer, the audits and the notices live in
// support-access-request.service.ts; the row only ever moves through the
// transitions below, each a single guarded update, so two answers to one
// request cannot both land and a transition never starts from the wrong state.
// ===========================================================================

/** Create the PENDING row of a request. Grants nothing: no reader accepts PENDING. */
export async function createSupportAccessRequestRow(
  client: PrismaClient,
  input: {
    supportUserId: string;
    organizationId: string;
    teamId: string | null;
    reason: string;
    durationSeconds: number;
    requestExpiresAtUtc: Date;
    now: Date;
  },
) {
  return client.supportAccessGrant.create({
    data: {
      supportUserId: input.supportUserId,
      organizationId: input.organizationId,
      teamId: input.teamId,
      reason: input.reason.slice(0, 600),
      accessLevel: "READ_ONLY",
      status: "PENDING",
      approvedByUserId: null,
      startedAtUtc: input.now,
      // While PENDING this is when the unanswered request lapses. Approval
      // restarts the window.
      expiresAtUtc: input.requestExpiresAtUtc,
      requestedAtUtc: input.now,
      requestedDurationSeconds: input.durationSeconds,
      requestExpiresAtUtc: input.requestExpiresAtUtc,
    },
  });
}

export type SupportGrantTransition =
  | {
      kind: "APPROVE";
      approverUserId: string;
      /** The terms the approver stated. The row must still carry all of them. */
      terms: { organizationId: string; teamId: string | null; accessLevel: string; durationSeconds: number };
      now: Date;
    }
  | { kind: "DENY"; byUserId: string; now: Date }
  | { kind: "WITHDRAW"; byUserId: string; now: Date }
  | { kind: "CUSTOMER_REVOKE"; byUserId: string; now: Date }
  | { kind: "EXPIRE"; from: "PENDING" | "ACTIVE"; now: Date };

/** True when this call made the transition; false when the row was not in its starting state. */
export async function applySupportGrantTransition(
  client: PrismaClient,
  grantId: string,
  t: SupportGrantTransition,
): Promise<boolean> {
  switch (t.kind) {
    case "APPROVE": {
      const r = await client.supportAccessGrant.updateMany({
        where: {
          id: grantId,
          status: "PENDING",
          organizationId: t.terms.organizationId,
          teamId: t.terms.teamId,
          accessLevel: t.terms.accessLevel,
          requestedDurationSeconds: t.terms.durationSeconds,
          expiresAtUtc: { gt: t.now },
        },
        data: {
          status: "ACTIVE",
          approvedByUserId: t.approverUserId,
          approvedAtUtc: t.now,
          approvalBasis: "CUSTOMER_APPROVED",
          startedAtUtc: t.now,
          expiresAtUtc: new Date(t.now.getTime() + t.terms.durationSeconds * 1000),
        },
      });
      return r.count > 0;
    }
    case "DENY": {
      const r = await client.supportAccessGrant.updateMany({
        where: { id: grantId, status: "PENDING" },
        data: { status: "DENIED", deniedByUserId: t.byUserId, deniedAtUtc: t.now, expiresAtUtc: t.now },
      });
      return r.count > 0;
    }
    case "WITHDRAW": {
      const r = await client.supportAccessGrant.updateMany({
        where: { id: grantId, status: "PENDING" },
        data: { status: "WITHDRAWN", endedByUserId: t.byUserId, endedBySide: "OPERATOR", expiresAtUtc: t.now },
      });
      return r.count > 0;
    }
    case "CUSTOMER_REVOKE": {
      const r = await client.supportAccessGrant.updateMany({
        where: { id: grantId, status: "ACTIVE" },
        data: { status: "REVOKED", revokedAtUtc: t.now, endedByUserId: t.byUserId, endedBySide: "CUSTOMER" },
      });
      return r.count > 0;
    }
    case "EXPIRE": {
      const r = await client.supportAccessGrant.updateMany({
        where: { id: grantId, status: t.from, expiresAtUtc: { lte: t.now } },
        data: { status: "EXPIRED" },
      });
      return r.count > 0;
    }
  }
}
