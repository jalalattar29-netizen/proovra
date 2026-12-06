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

import type { Prisma, PrismaClient } from "@prisma/client";
import * as prismaPkg from "@prisma/client";

import { prisma as defaultPrisma } from "../../db.js";
import { warn as logWarn } from "../../utils/logger.js";
import { emitTenantAudit, type TenantAuditEnvelope } from "../audit/tenant-audit.service.js";
import { bump } from "../ops/metrics.service.js";
import { emitOrgAuditEvent } from "../organization/org-audit.service.js";
import {
  EMERGENCY_ESCALATION_TTL_MS,
  EMERGENCY_START_LOCK_KEY,
  emergencyDurationMs,
  evaluateEmergencyPolicy,
  readEmergencyPolicyCounts,
} from "./support-access-emergency-policy.js";
import { enqueueSupportNoticesTx, type QueuedSupportNotices } from "./support-access-notice.service.js";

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
  /**
   * W5 (PRA-C-02) — a second platform administrator's co-signature
   * (`support_access_escalations.id`). Lifts the cool-down after a customer
   * revocation or denial for this one emergency start; nothing else.
   */
  escalationId?: string | null;
  durationMs?: number;
  nowMs?: number;
};

export type SupportAccessError = Error & { statusCode: number; code: string };
function saError(code: string, message: string, statusCode = 403): SupportAccessError {
  const e = new Error(message) as SupportAccessError;
  e.statusCode = statusCode;
  e.code = code;
  return e;
}

// ===========================================================================
// W5 (PRA-C-03, 2026-12-07) — ONE TRANSACTION FOR A GRANT AND ITS TRAILS.
//
// The emergency start used to create the ACTIVE row and then write the
// platform audit and the customer's audit each with `.catch(() => null)`: an
// audit store error left access into customer data with no record on either
// trail. Now every support-access state change goes through one of two paths:
//
//   * ACCESS-GRANTING changes (start, customer approval): the row, the
//     platform audit (hash chain, appended on the same transaction) and the
//     customer-visible audit commit together or not at all. FAIL CLOSED: no
//     trail, no grant.
//   * CONTAINMENT changes (revoke, withdraw, deny, expiry): access must end
//     whatever the audit sinks do. The transition and both audits are tried in
//     one transaction; if that fails, the transition is committed on its own
//     with the audit rows it still owes written onto the grant
//     (`owed_audits`), and the maintenance sweep appends them later
//     (`settleOwedSupportAccessAudits`). Never kept alive because an audit
//     write failed; never silently missing a trail row.
// ===========================================================================

/** One audit row a support-access transition writes, serializable so it can be owed. */
export type SupportAuditEntry =
  | { sink: "platform"; envelope: TenantAuditEnvelope }
  | {
      sink: "customer";
      event: {
        organizationId: string;
        actorUserId: string | null;
        eventType: string;
        targetId: string;
        metadata: Record<string, string | number | boolean | null>;
      };
    };

/** Interactive-transaction bounds: the platform trail's chain lock may be waited on. */
export const SUPPORT_TX_OPTIONS = { maxWait: 10_000, timeout: 20_000 } as const;

/** Write the entries on the caller's transaction, customer trail first. Throws. */
export async function writeSupportAudits(
  tx: Prisma.TransactionClient,
  entries: readonly SupportAuditEntry[],
): Promise<void> {
  for (const e of entries) {
    if (e.sink === "customer") {
      await emitOrgAuditEvent(tx, {
        organizationId: e.event.organizationId,
        actorUserId: e.event.actorUserId,
        eventType: e.event.eventType as never,
        targetType: "support_access_grant",
        targetId: e.event.targetId,
        metadata: e.event.metadata,
      });
    }
  }
  for (const e of entries) {
    if (e.sink === "platform") await emitTenantAudit(e.envelope, tx as unknown as PrismaClient);
  }
}

/** Append entries to the grant's owed audits, on the caller's transaction. */
async function oweSupportAudits(
  tx: Prisma.TransactionClient,
  grantId: string,
  entries: readonly SupportAuditEntry[],
  now: Date,
): Promise<void> {
  const current = await tx.supportAccessGrant.findUnique({
    where: { id: grantId },
    select: { owedAudits: true, auditOwedSinceUtc: true },
  });
  const owed = Array.isArray(current?.owedAudits) ? (current!.owedAudits as unknown[]) : [];
  await tx.supportAccessGrant.update({
    where: { id: grantId },
    data: {
      owedAudits: [...owed, ...entries] as unknown as Prisma.InputJsonValue,
      auditOwedSinceUtc: current?.auditOwedSinceUtc ?? now,
    },
  });
}

export type ContainmentOutcome = {
  /** False when the row was not in the transition's starting state (nothing changed). */
  applied: boolean;
  /** True when the transition committed but its audit rows are owed to the sweep. */
  auditDeferred: boolean;
};

/**
 * A CONTAINMENT transition: ends or prevents access. Effective even when an
 * audit sink fails (see the section comment). Throws only when the transition
 * itself cannot be written.
 */
export async function commitSupportContainment(
  client: PrismaClient,
  input: {
    grantId: string;
    transition: (tx: Prisma.TransactionClient) => Promise<boolean>;
    audits: readonly SupportAuditEntry[];
    now?: Date;
  },
): Promise<ContainmentOutcome> {
  try {
    const applied = await client.$transaction(async (tx) => {
      if (!(await input.transition(tx))) return false;
      await writeSupportAudits(tx, input.audits);
      return true;
    }, SUPPORT_TX_OPTIONS);
    return { applied, auditDeferred: false };
  } catch (auditFailure) {
    const applied = await client.$transaction(async (tx) => {
      if (!(await input.transition(tx))) return false;
      await oweSupportAudits(tx, input.grantId, input.audits, input.now ?? new Date());
      return true;
    }, SUPPORT_TX_OPTIONS);
    if (applied) {
      // Counted with every other audit append that did not land when attempted.
      bump("platform_audit_append_failed_total");
      logWarn("support_access.audit_deferred", {
        grantId: input.grantId,
        errorName: auditFailure instanceof Error ? auditFailure.name : typeof auditFailure,
      });
    }
    return { applied, auditDeferred: applied };
  }
}

/**
 * Append the audit rows containment transitions still owe. Each grant is
 * settled in one transaction under its row lock: the rows are written and the
 * debt cleared together, so two sweeps never write one row twice. Strict (the
 * scheduled step) rethrows the first failure after every grant was attempted.
 */
export async function settleOwedSupportAccessAudits(
  input: { limit?: number; grantId?: string; strict?: boolean } = {},
  client: PrismaClient = defaultPrisma,
): Promise<{ settled: number; failed: number }> {
  let owing: Array<{ id: string }>;
  try {
    owing = await client.supportAccessGrant.findMany({
      where: { auditOwedSinceUtc: { not: null }, ...(input.grantId ? { id: input.grantId } : {}) },
      select: { id: true },
      orderBy: { auditOwedSinceUtc: "asc" },
      take: input.limit ?? 100,
    });
  } catch (err) {
    if (input.strict) throw err;
    return { settled: 0, failed: 0 };
  }
  let settled = 0;
  let failed = 0;
  let firstFailure: unknown = null;
  for (const { id } of owing) {
    try {
      const done = await client.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT 1 FROM "support_access_grants" WHERE "id" = ${id}::uuid FOR UPDATE`;
        const row = await tx.supportAccessGrant.findUnique({
          where: { id },
          select: { owedAudits: true, auditOwedSinceUtc: true },
        });
        if (!row?.auditOwedSinceUtc) return false;
        const entries = Array.isArray(row.owedAudits) ? (row.owedAudits as unknown as SupportAuditEntry[]) : [];
        await writeSupportAudits(tx, entries);
        await tx.supportAccessGrant.update({
          where: { id },
          data: { owedAudits: prismaPkg.Prisma.DbNull, auditOwedSinceUtc: null },
        });
        return true;
      }, SUPPORT_TX_OPTIONS);
      if (done) settled += 1;
    } catch (err) {
      failed += 1;
      firstFailure ??= err;
    }
  }
  if (input.strict && firstFailure) throw firstFailure;
  return { settled, failed };
}

/** The platform-trail envelope of a support-access transition. */
export function supportPlatformAudit(input: {
  action: string;
  actorUserId: string;
  grant: { id: string; organizationId: string; teamId: string | null; supportUserId: string };
  metadata: Record<string, unknown>;
  actorType?: TenantAuditEnvelope["actorType"];
  actorDisplay?: string | null;
}): SupportAuditEntry {
  return {
    sink: "platform",
    envelope: {
      action: input.action,
      outcome: "success",
      sourceApp: "API",
      ...(input.actorType ? { actorType: input.actorType } : {}),
      ...(input.actorDisplay ? { actorDisplay: input.actorDisplay } : {}),
      actorUserId: input.actorUserId,
      supportActorUserId: input.grant.supportUserId,
      organizationId: input.grant.organizationId,
      workspaceId: input.grant.teamId,
      resourceType: "support_access_grant",
      resourceId: input.grant.id,
      metadata: { grantId: input.grant.id, ...input.metadata },
    },
  };
}

/** The customer-trail row of a support-access transition. */
export function supportCustomerAudit(input: {
  eventType: string;
  actorUserId: string | null;
  grant: { id: string; organizationId: string };
  metadata: Record<string, string | number | boolean | null>;
}): SupportAuditEntry {
  return {
    sink: "customer",
    event: {
      organizationId: input.grant.organizationId,
      actorUserId: input.actorUserId,
      eventType: input.eventType,
      targetId: input.grant.id,
      metadata: input.metadata,
    },
  };
}

export type StartedSupportAccess = SupportAccessGrant & {
  approvalBasis: "EMERGENCY_NO_APPROVER" | null;
  /** The customer notices queued in the grant's transaction (emergency start only). */
  notices: QueuedSupportNotices | null;
  /** The co-signature the start was made under, if any. */
  escalationId: string | null;
};

/**
 * §10.8 — start a support-access session. Fails closed without a reason;
 * ELEVATED requires an explicit approver; the actor is a DISTINCT identity
 * (never the customer user — enforced by the caller passing a support actor).
 * The banner is driven off the ACTIVE grant by the context layer.
 *
 * W5 — the grant, the platform audit, the customer's audit and (for an
 * emergency start) the customer's queued notices commit in ONE transaction.
 * An emergency start is held to the policy in support-access-emergency-policy.ts
 * (caps, durable rate, cool-down, co-signature), decided under an advisory lock
 * inside that same transaction.
 */
export async function startSupportAccess(
  input: StartSupportAccessInput,
  client: PrismaClient = defaultPrisma,
): Promise<StartedSupportAccess> {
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
    select: { kind: true, name: true },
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
  const emergency = !input.approvedByUserId;
  if (emergency && accessLevel !== "READ_ONLY") {
    throw saError("SUPPORT_ACCESS_LEVEL_UNSUPPORTED", "An emergency start without the customer is read-only.", 400);
  }
  const now = input.nowMs ?? Date.now();
  const durationMs = emergency
    ? emergencyDurationMs(input.durationMs)
    : Math.min(input.durationMs ?? SUPPORT_ACCESS_MAX_DURATION_MS, SUPPORT_ACCESS_MAX_DURATION_MS);
  const expiresAtUtc = new Date(now + durationMs);
  const unavailableReason = emergency ? (input.customerApprovalUnavailableReason?.slice(0, 600) ?? null) : null;

  // Typed delegates. If a table is not yet applied at runtime the transaction
  // throws (P2021) → FAIL CLOSED, never a silent grant.
  const { row, notices, escalationId } = await client.$transaction(async (tx) => {
    let escalation: { id: string; approverUserId: string; reason: string } | null = null;
    if (emergency) {
      // Serialize every emergency start: the caps below are "at most one",
      // and two concurrent starts must not both read zero.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${EMERGENCY_START_LOCK_KEY}))`;
      if (input.escalationId) {
        escalation = await tx.supportAccessEscalation.findFirst({
          where: {
            id: input.escalationId,
            organizationId: input.organizationId,
            operatorUserId: input.supportUserId,
            consumedAtUtc: null,
            expiresAtUtc: { gt: new Date(now) },
          },
          select: { id: true, approverUserId: true, reason: true },
        });
        // A co-signature is somebody else's, for this operator and customer,
        // unused and in date — or there is none.
        if (!escalation || escalation.approverUserId === input.supportUserId) {
          throw saError(
            "SUPPORT_ACCESS_ESCALATION_INVALID",
            "That co-signature is not valid for you and this customer, has been used, or has lapsed.",
          );
        }
      }
      const counts = await readEmergencyPolicyCounts(tx, {
        organizationId: input.organizationId,
        operatorUserId: input.supportUserId,
        now: new Date(now),
      });
      const refusal = evaluateEmergencyPolicy(counts, { escalated: escalation !== null });
      if (refusal) throw saError(refusal.code, refusal.message, refusal.statusCode);
    }

    const created = await tx.supportAccessGrant.create({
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
        approvalBasis: emergency ? "EMERGENCY_NO_APPROVER" : null,
        emergencyReason: unavailableReason,
        escalationId: escalation?.id ?? null,
      },
    });
    if (escalation) {
      const used = await tx.supportAccessEscalation.updateMany({
        where: { id: escalation.id, consumedAtUtc: null },
        data: { consumedAtUtc: new Date(now), consumedGrantId: created.id },
      });
      if (used.count !== 1) {
        throw saError("SUPPORT_ACCESS_ESCALATION_INVALID", "That co-signature has already been used.");
      }
    }
    const escalationFacts: Record<string, string> = escalation
      ? { escalationId: escalation.id, escalationApprovedByUserId: escalation.approverUserId, escalationReason: escalation.reason }
      : {};
    await writeSupportAudits(tx, [
      supportCustomerAudit({
        eventType: "ORG_SUPPORT_ACCESS_STARTED",
        actorUserId: input.supportUserId,
        grant: created,
        metadata: {
          teamId: input.teamId ?? null,
          reason: created.reason,
          accessLevel,
          approvedByUserId: input.approvedByUserId ?? null,
          approvalBasis: emergency ? "EMERGENCY_NO_APPROVER" : null,
          customerApprovalUnavailableReason: unavailableReason,
          expiresAtUtc: expiresAtUtc.toISOString(),
          ...escalationFacts,
        },
      }),
      {
        sink: "platform",
        envelope: {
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
            grantId: created.id,
            accessLevel,
            approvedByUserId: input.approvedByUserId ?? null,
            approvalBasis: emergency ? "EMERGENCY_NO_APPROVER" : null,
            anchorTeamId: input.anchorTeamId ?? null,
            // OWN-2 — present ONLY when the grant was minted without a customer-side
            // approver, and it is the recorded justification for that.
            customerApprovalUnavailableReason: unavailableReason,
            expiresAtUtc: expiresAtUtc.toISOString(),
            ...escalationFacts,
          },
        },
      },
    ]);
    // The customer's notices are queued with the grant: a grant without them
    // cannot commit. Sending them is after the commit (the route), and a
    // delivery the provider refuses is retried by the notification sweeper.
    const queued = emergency
      ? await enqueueSupportNoticesTx(tx, {
          eventType: "SUPPORT_ACCESS_STARTED_WITHOUT_APPROVAL",
          organizationId: input.organizationId,
          organizationName: target.name ?? "",
          organizationKind: String(target.kind),
          supportUserId: input.supportUserId,
        })
      : null;
    return { row: created, notices: queued, escalationId: escalation?.id ?? null };
  }, SUPPORT_TX_OPTIONS);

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
    approvalBasis: emergency ? "EMERGENCY_NO_APPROVER" : null,
    notices,
    escalationId,
  };
}

/**
 * W5 (PRA-C-02) — a second platform administrator's co-signature for ONE
 * emergency start by ONE operator over ONE organization during the cool-down.
 * The row and its platform audit commit together (fail closed). The caller
 * (the route) has already checked that the approver is verified platform staff
 * with a step-up bound to this action and organization, that the operator is
 * someone else and is platform staff, and that the organization is not a
 * personal account.
 */
export async function recordEmergencyEscalation(
  input: {
    organizationId: string;
    operatorUserId: string;
    approverUserId: string;
    reason: string;
    anchorTeamId?: string | null;
    nowMs?: number;
  },
  client: PrismaClient = defaultPrisma,
): Promise<{ id: string; expiresAtUtc: Date }> {
  if (input.operatorUserId === input.approverUserId) {
    throw saError("SUPPORT_ACCESS_ESCALATION_SELF", "You cannot co-sign your own emergency start.");
  }
  const now = new Date(input.nowMs ?? Date.now());
  const expiresAtUtc = new Date(now.getTime() + EMERGENCY_ESCALATION_TTL_MS);
  const reason = input.reason.trim().slice(0, 600);
  return client.$transaction(async (tx) => {
    const row = await tx.supportAccessEscalation.create({
      data: {
        organizationId: input.organizationId,
        operatorUserId: input.operatorUserId,
        approverUserId: input.approverUserId,
        reason,
        createdAtUtc: now,
        expiresAtUtc,
      },
      select: { id: true, expiresAtUtc: true },
    });
    await writeSupportAudits(tx, [
      {
        sink: "platform",
        envelope: {
          action: "identity.support_access.emergency_escalation_cosigned",
          outcome: "success",
          sourceApp: "API",
          actorUserId: input.approverUserId,
          organizationId: input.organizationId,
          resourceType: "support_access_escalation",
          resourceId: row.id,
          metadata: {
            escalationId: row.id,
            operatorUserId: input.operatorUserId,
            escalationReason: reason,
            anchorTeamId: input.anchorTeamId ?? null,
            expiresAtUtc: expiresAtUtc.toISOString(),
          },
        },
      },
    ]);
    return row;
  }, SUPPORT_TX_OPTIONS);
}

/**
 * THE CUSTOMER SEES WHO WAS LET IN.
 *
 * The banner renders for the support actor, and the tenant audit lands in the
 * platform log, whose only customer read filters by the reader's own user id. So
 * a customer had no way to learn that staff held a grant over its Organization.
 * These rows are on the customer's own trail (`/v1/orgs/:id/audit-events`).
 *
 * W5 — this writer THROWS. Each caller decides: an access-granting step writes
 * it inside its own transaction (no row, no access); a containment step goes
 * through `commitSupportContainment`, which owes it rather than lose it.
 */
export async function recordSupportAccessForCustomer(
  client: PrismaClient | Prisma.TransactionClient,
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
  });
}

/**
 * Staff revocation. Returns false when no such grant exists; revoking one twice
 * is still true. Access ends even when an audit sink fails (the audit rows are
 * owed to the sweep, see `commitSupportContainment`).
 */
export async function revokeSupportAccess(
  input: { grantId: string; revokedByUserId: string; nowMs?: number },
  client: PrismaClient = defaultPrisma,
): Promise<boolean> {
  // Persisted grant scope (never the request) for the audit's tenant columns.
  const grant = await client.supportAccessGrant.findUnique({
    where: { id: input.grantId },
    select: { id: true, organizationId: true, teamId: true, supportUserId: true },
  });
  if (!grant) return false;
  const now = new Date(input.nowMs ?? Date.now());
  await commitSupportContainment(client, {
    grantId: grant.id,
    now,
    transition: async (tx) =>
      (
        await tx.supportAccessGrant.updateMany({
          where: { id: input.grantId, status: "ACTIVE" },
          // OA-13 — this is the staff side; the customer's own revocation is
          // `revokeSupportAccessAsCustomer` and records CUSTOMER.
          data: {
            status: "REVOKED",
            revokedAtUtc: now,
            endedByUserId: input.revokedByUserId,
            endedBySide: "OPERATOR",
          },
        })
      ).count > 0,
    audits: [
      supportCustomerAudit({
        eventType: "ORG_SUPPORT_ACCESS_REVOKED",
        actorUserId: input.revokedByUserId,
        grant,
        metadata: { revokedBySide: "OPERATOR" },
      }),
      supportPlatformAudit({
        action: "identity.support_access.revoked",
        actorUserId: input.revokedByUserId,
        grant,
        metadata: { revokedBySide: "OPERATOR" },
      }),
    ],
  });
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
