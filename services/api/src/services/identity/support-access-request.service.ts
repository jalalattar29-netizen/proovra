/**
 * OA-13 (2026-12-06) — SUPPORT ACCESS IS REQUESTED BY STAFF AND APPROVED BY THE
 * CUSTOMER.
 *
 * Before this module the "customer approval" of a support grant was a user id
 * the operator typed into the staff console. The server checked that the id
 * belonged to an administrator of the customer, but that person did nothing,
 * saw nothing and was told nothing: the approval was a statement by the party
 * asking for access.
 *
 * The lifecycle here, over the same `support_access_grants` row:
 *
 *   PENDING ──approve (customer)──▶ ACTIVE ──revoke (customer | operator)──▶ REVOKED
 *      │                               └──────────── clock ────────────────▶ EXPIRED
 *      ├──deny (customer)──▶ DENIED
 *      ├──withdraw (operator)──▶ WITHDRAWN
 *      └──clock (unanswered)──▶ EXPIRED
 *
 * WHAT IS DECIDED WHERE
 *   - Only ACTIVE grants anything, and every reader of a grant already requires
 *     it (`evaluateSupportAccess`), so a PENDING / DENIED / WITHDRAWN row is
 *     inert by construction. This module adds no reader.
 *   - The approver is the AUTHENTICATED caller of the customer route, resolved
 *     against the organization the persisted request names — never a field of a
 *     request body, and never the support actor.
 *   - A request is immutable. The approval states the terms the approver saw
 *     (workspace scope, access level, duration) and the write is guarded on the
 *     row still carrying them, so nothing other than what was read is approved.
 *     Different terms are a different request.
 *   - Expiry is the clock: `expiresAtUtc` ends a grant on the next request with
 *     no sweep. `sweepExpiredSupportAccess` only records the transition.
 *
 * AUDIT: each transition is written to the platform trail (`emitTenantAudit`,
 * dual identity) and to the customer's own trail (`organization_audit_events`).
 * Metadata carries ids, terms and timestamps; never a token or record content.
 */

import type { Prisma, PrismaClient } from "@prisma/client";
import { absoluteInternalUrl, internalNavPath } from "@proovra/shared";

import { prisma as defaultPrisma } from "../../db.js";
import { emitTenantAudit } from "../audit/tenant-audit.service.js";
import { dispatchEnqueuedEmailNotifications, enqueueEmailNotificationTx } from "../notifications/index.js";
import { getEmailWebBaseUrl } from "../notifications/templates.js";
import { checkOrgAccess } from "../organization/org-access.js";
import { emitOrgAuditEvent } from "../organization/org-audit.service.js";
import {
  applySupportGrantTransition,
  createSupportAccessRequestRow,
} from "./support-access.service.js";

/** An unanswered request lapses after this long. */
export const SUPPORT_REQUEST_PENDING_TTL_MS = 72 * 60 * 60 * 1000;
export const SUPPORT_ACCESS_MIN_DURATION_SECONDS = 15 * 60;
/** The authority's 8-hour ceiling (SUPPORT_ACCESS_MAX_DURATION_MS), in seconds. */
export const SUPPORT_ACCESS_MAX_DURATION_SECONDS = 8 * 60 * 60;

export type SupportLifecycleStatus =
  | "PENDING"
  | "ACTIVE"
  | "DENIED"
  | "WITHDRAWN"
  | "REVOKED"
  | "EXPIRED";

export type SupportRequestError = Error & { statusCode: number; code: string };
function fail(statusCode: number, code: string, message: string): SupportRequestError {
  const e = new Error(message) as SupportRequestError;
  e.statusCode = statusCode;
  e.code = code;
  return e;
}

type GrantRecord = NonNullable<Awaited<ReturnType<PrismaClient["supportAccessGrant"]["findUnique"]>>>;

/**
 * The status a reader should act on. The stored column is not swept the instant
 * a window closes, so the clock is applied here; a decision (revoked, denied,
 * withdrawn) outranks it.
 */
export function effectiveSupportStatus(
  row: { status: string; expiresAtUtc: Date; revokedAtUtc: Date | null },
  nowMs: number = Date.now(),
): SupportLifecycleStatus {
  if (row.status === "REVOKED" || row.revokedAtUtc !== null) return "REVOKED";
  if (row.status === "DENIED") return "DENIED";
  if (row.status === "WITHDRAWN") return "WITHDRAWN";
  if (row.expiresAtUtc.getTime() <= nowMs) return "EXPIRED";
  if (row.status === "PENDING") return "PENDING";
  return row.status === "ACTIVE" ? "ACTIVE" : "EXPIRED";
}

/**
 * WHO MAY ANSWER FOR THE CUSTOMER.
 *
 * An ACTIVE owner or administrator of the exact organization the request
 * names. A SYSTEM organization is the container of one person's own workspace,
 * so only its account holder (ORG_OWNER) answers for it. `not_found` and
 * `forbidden` keep the organization routes' meaning: a non-member learns
 * nothing; a member without the role is told they lack it.
 */
export async function customerSupportAuthority(
  client: PrismaClient,
  input: { organizationId: string; userId: string },
): Promise<"ok" | "not_found" | "forbidden"> {
  const org = await client.organization.findUnique({
    where: { id: input.organizationId },
    select: { kind: true },
  });
  if (!org) return "not_found";
  const access = await checkOrgAccess(client, {
    orgId: input.organizationId,
    userId: input.userId,
    roles: org.kind === "SYSTEM" ? ["ORG_OWNER"] : ["ORG_OWNER", "ORG_ADMIN"],
    requireKind: "ANY",
  });
  return access.kind;
}

/** The customer-side people who can decide a request (and are told about it). */
async function customerApprovers(
  client: Prisma.TransactionClient | PrismaClient,
  organizationId: string,
  kind: string,
): Promise<Array<{ userId: string }>> {
  const now = new Date();
  return client.organizationMembership.findMany({
    where: {
      organizationId,
      status: "ACTIVE",
      role: { in: kind === "SYSTEM" ? ["ORG_OWNER"] : ["ORG_OWNER", "ORG_ADMIN"] },
      OR: [{ validUntilUtc: null }, { validUntilUtc: { gt: now } }],
    },
    select: { userId: true },
  });
}

export type SupportNoticeOutcome = {
  /** Owners/administrators of the customer who can decide. */
  approvers: number;
  /** Notices written to the notification outbox for them. */
  enqueued: number;
  /** True when the notice could not be written; the request itself stands. */
  failed: boolean;
};

/**
 * Tell the customer's owners and administrators. Written through the
 * notification outbox; a failure here never undoes the request or the grant —
 * it is reported to the operator instead, who then knows the customer has not
 * been told by email and that the request is still visible in the customer's
 * own page.
 */
async function notifyCustomer(
  client: PrismaClient,
  input: {
    eventType: "SUPPORT_ACCESS_REQUESTED" | "SUPPORT_ACCESS_STARTED_WITHOUT_APPROVAL";
    organizationId: string;
    organizationName: string;
    organizationKind: string;
    supportUserId: string;
  },
): Promise<SupportNoticeOutcome> {
  let approvers: Array<{ userId: string }> = [];
  try {
    approvers = (await customerApprovers(client, input.organizationId, input.organizationKind)).filter(
      (a) => a.userId !== input.supportUserId,
    );
    if (approvers.length === 0) return { approvers: 0, enqueued: 0, failed: false };
    const path =
      input.organizationKind === "SYSTEM"
        ? "/settings#security"
        : `/organizations/${input.organizationId}/admin/security`;
    const actionUrl = absoluteInternalUrl(getEmailWebBaseUrl(), internalNavPath(path));
    const ids = await client.$transaction(async (tx) => {
      const out: Array<string | null> = [];
      for (const { userId } of approvers) {
        const user = await tx.user.findUnique({
          where: { id: userId },
          select: { email: true, displayName: true },
        });
        if (!user?.email) continue;
        out.push(
          await enqueueEmailNotificationTx(tx, {
            eventType: input.eventType,
            teamId: null,
            recipientEmail: user.email,
            recipientName: user.displayName ?? null,
            recipientUserId: userId,
            initiatedByUserId: input.supportUserId,
            template: {
              kind: "MembershipLifecycle",
              data: { workspaceName: input.organizationName, roleLabel: null, actionUrl },
            },
          }),
        );
      }
      return out;
    });
    await dispatchEnqueuedEmailNotifications(ids, client);
    return { approvers: approvers.length, enqueued: ids.filter(Boolean).length, failed: false };
  } catch {
    return { approvers: approvers.length, enqueued: 0, failed: true };
  }
}

/** Emergency start: the same notice path, exported for `/v1/support-access/start`. */
export async function notifyCustomerOfEmergencySupportAccess(
  input: { organizationId: string; supportUserId: string },
  client: PrismaClient = defaultPrisma,
): Promise<SupportNoticeOutcome> {
  const org = await client.organization.findUnique({
    where: { id: input.organizationId },
    select: { name: true, kind: true },
  });
  if (!org) return { approvers: 0, enqueued: 0, failed: true };
  return notifyCustomer(client, {
    eventType: "SUPPORT_ACCESS_STARTED_WITHOUT_APPROVAL",
    organizationId: input.organizationId,
    organizationName: org.name,
    organizationKind: org.kind,
    supportUserId: input.supportUserId,
  });
}

async function platformAudit(
  client: PrismaClient,
  input: {
    action: string;
    actorUserId: string;
    grant: Pick<GrantRecord, "id" | "organizationId" | "teamId" | "supportUserId">;
    metadata: Record<string, unknown>;
  },
): Promise<void> {
  await emitTenantAudit(
    {
      action: input.action,
      outcome: "success",
      sourceApp: "API",
      actorUserId: input.actorUserId,
      supportActorUserId: input.grant.supportUserId,
      organizationId: input.grant.organizationId,
      workspaceId: input.grant.teamId,
      resourceType: "support_access_grant",
      resourceId: input.grant.id,
      metadata: { grantId: input.grant.id, ...input.metadata },
    },
    client,
  ).catch(() => null);
}

async function customerAudit(
  client: PrismaClient,
  input: {
    eventType: string;
    actorUserId: string | null;
    grant: Pick<GrantRecord, "id" | "organizationId">;
    metadata: Record<string, string | number | null>;
  },
): Promise<void> {
  await emitOrgAuditEvent(client as never, {
    organizationId: input.grant.organizationId,
    actorUserId: input.actorUserId,
    eventType: input.eventType as never,
    targetType: "support_access_grant",
    targetId: input.grant.id,
    metadata: input.metadata,
  }).catch(() => null);
}

// ---------------------------------------------------------------------------
// Operator: request, withdraw
// ---------------------------------------------------------------------------

export type RequestSupportAccessInput = {
  supportUserId: string;
  organizationId: string;
  /** Narrow to one workspace of that organization; null = the whole organization. */
  teamId?: string | null;
  reason: string;
  durationSeconds: number;
  /** The staff actor's own workspace the request was authorized and stepped up in. */
  anchorTeamId?: string | null;
  nowMs?: number;
};

export async function requestSupportAccess(
  input: RequestSupportAccessInput,
  client: PrismaClient = defaultPrisma,
): Promise<{ grant: GrantRecord; notification: SupportNoticeOutcome }> {
  const reason = input.reason.trim();
  if (reason.length < 8) {
    throw fail(400, "SUPPORT_REASON_REQUIRED", "A substantive reason is required for support access.");
  }
  if (
    !Number.isInteger(input.durationSeconds) ||
    input.durationSeconds < SUPPORT_ACCESS_MIN_DURATION_SECONDS ||
    input.durationSeconds > SUPPORT_ACCESS_MAX_DURATION_SECONDS
  ) {
    throw fail(400, "SUPPORT_ACCESS_DURATION_INVALID", "Choose a duration between 15 minutes and 8 hours.");
  }
  const org = await client.organization.findUnique({
    where: { id: input.organizationId },
    select: { id: true, name: true, kind: true },
  });
  if (!org) throw fail(400, "SUPPORT_ACCESS_SCOPE_INVALID", "The organization does not exist.");
  if (input.teamId) {
    const team = await client.team.findUnique({
      where: { id: input.teamId },
      select: { organizationId: true },
    });
    if (team?.organizationId !== input.organizationId) {
      throw fail(400, "SUPPORT_ACCESS_SCOPE_INVALID", "That workspace does not belong to the organization.");
    }
  }
  const now = input.nowMs ?? Date.now();
  // One open request per operator and scope: a second would only send the
  // customer the same question twice.
  const open = await client.supportAccessGrant.findFirst({
    where: {
      supportUserId: input.supportUserId,
      organizationId: input.organizationId,
      teamId: input.teamId ?? null,
      status: "PENDING",
      expiresAtUtc: { gt: new Date(now) },
    },
    select: { id: true },
  });
  if (open) {
    throw fail(
      409,
      "SUPPORT_REQUEST_ALREADY_PENDING",
      "A request for this customer and scope is already waiting for the customer. Withdraw it to ask for different terms.",
    );
  }
  const requestExpiresAtUtc = new Date(now + SUPPORT_REQUEST_PENDING_TTL_MS);
  const grant = await createSupportAccessRequestRow(client, {
    supportUserId: input.supportUserId,
    organizationId: input.organizationId,
    teamId: input.teamId ?? null,
    reason,
    durationSeconds: input.durationSeconds,
    requestExpiresAtUtc,
    now: new Date(now),
  });
  await platformAudit(client, {
    action: "identity.support_access.requested",
    actorUserId: input.supportUserId,
    grant,
    metadata: {
      accessLevel: grant.accessLevel,
      requestedDurationSeconds: input.durationSeconds,
      requestExpiresAtUtc: requestExpiresAtUtc.toISOString(),
      anchorTeamId: input.anchorTeamId ?? null,
    },
  });
  await customerAudit(client, {
    eventType: "ORG_SUPPORT_ACCESS_REQUESTED",
    actorUserId: input.supportUserId,
    grant,
    metadata: {
      teamId: grant.teamId,
      reason: grant.reason,
      accessLevel: grant.accessLevel,
      requestedDurationSeconds: input.durationSeconds,
      requestExpiresAtUtc: requestExpiresAtUtc.toISOString(),
    },
  });
  const notification = await notifyCustomer(client, {
    eventType: "SUPPORT_ACCESS_REQUESTED",
    organizationId: org.id,
    organizationName: org.name,
    organizationKind: org.kind,
    supportUserId: input.supportUserId,
  });
  return { grant, notification };
}

/** Operator withdraws a request the customer has not answered. */
export async function withdrawSupportAccessRequest(
  input: { grantId: string; actorUserId: string; nowMs?: number },
  client: PrismaClient = defaultPrisma,
): Promise<GrantRecord> {
  const grant = await client.supportAccessGrant.findUnique({ where: { id: input.grantId } });
  if (!grant) throw fail(404, "NOT_FOUND", "No such request.");
  const now = new Date(input.nowMs ?? Date.now());
  if (!(await applySupportGrantTransition(client, grant.id, { kind: "WITHDRAW", byUserId: input.actorUserId, now }))) {
    throw fail(409, "SUPPORT_REQUEST_NOT_PENDING", "This request has already been answered or has lapsed.");
  }
  await platformAudit(client, {
    action: "identity.support_access.request_withdrawn",
    actorUserId: input.actorUserId,
    grant,
    metadata: {},
  });
  await customerAudit(client, {
    eventType: "ORG_SUPPORT_ACCESS_REQUEST_WITHDRAWN",
    actorUserId: input.actorUserId,
    grant,
    metadata: {},
  });
  return (await client.supportAccessGrant.findUnique({ where: { id: grant.id } })) as GrantRecord;
}

// ---------------------------------------------------------------------------
// Customer: approve, deny, revoke
// ---------------------------------------------------------------------------

/** The terms the approver read. All three must still be the row's. */
export type SupportApprovalTerms = {
  organizationId: string;
  teamId: string | null;
  accessLevel: string;
  durationSeconds: number;
};

async function loadForCustomer(
  client: PrismaClient,
  input: { grantId: string; userId: string },
): Promise<GrantRecord> {
  const grant = await client.supportAccessGrant.findUnique({ where: { id: input.grantId } });
  // A missing row and a row of an organization the caller does not belong to
  // are the same answer.
  if (!grant) throw fail(404, "not_found", "Not found.");
  const authority = await customerSupportAuthority(client, {
    organizationId: grant.organizationId,
    userId: input.userId,
  });
  if (authority === "not_found") throw fail(404, "not_found", "Not found.");
  if (authority === "forbidden") {
    throw fail(403, "forbidden", "Only an owner or administrator can decide support access.");
  }
  return grant;
}

/**
 * THE WORKSPACE AN APPROVER'S STEP-UP IS TAKEN IN.
 *
 * A step-up challenge is made in a workspace. For the customer's side that is
 * a workspace of the organization the request names in which the approver is
 * an ACTIVE member (the oldest, so the page and the route agree) — the same
 * rule the verified-domain writes use. Null means there is none, and the
 * approval is refused rather than performed without the confirmation.
 */
export async function supportApprovalStepUpWorkspace(
  client: PrismaClient,
  input: { organizationId: string; userId: string },
): Promise<string | null> {
  const team = await client.team.findFirst({
    where: {
      organizationId: input.organizationId,
      members: { some: { userId: input.userId, status: "ACTIVE" } },
    },
    select: { id: true },
    orderBy: { createdAt: "asc" },
  });
  return team?.id ?? null;
}

/**
 * Everything that decides whether THIS caller may approve THIS request with
 * THESE terms, with no write. The route runs it before asking for the step-up,
 * so a caller who could never approve is refused as before and is not asked
 * for a second factor; `approveSupportAccessRequest` runs the same checks
 * again and the transition is guarded on them.
 */
export async function preflightSupportApproval(
  input: { grantId: string; approverUserId: string; terms: SupportApprovalTerms; nowMs?: number },
  client: PrismaClient = defaultPrisma,
): Promise<{ grant: GrantRecord; durationSeconds: number }> {
  const grant = await loadForCustomer(client, { grantId: input.grantId, userId: input.approverUserId });
  // The party asking for access never answers for the customer, whatever
  // membership they hold there.
  if (grant.supportUserId === input.approverUserId) {
    throw fail(403, "SUPPORT_APPROVER_IS_REQUESTER", "The person who asked for access cannot approve it.");
  }
  const nowMs = input.nowMs ?? Date.now();
  const effective = effectiveSupportStatus(grant, nowMs);
  if (effective === "EXPIRED" && grant.status === "PENDING") {
    await sweepExpiredSupportAccess({ grantId: grant.id, nowMs }, client);
    throw fail(409, "SUPPORT_REQUEST_EXPIRED", "This request lapsed before it was answered.");
  }
  if (grant.status !== "PENDING") {
    throw fail(409, "SUPPORT_REQUEST_NOT_PENDING", "This request has already been answered or withdrawn.");
  }
  const duration = grant.requestedDurationSeconds;
  if (
    duration === null ||
    input.terms.organizationId !== grant.organizationId ||
    (input.terms.teamId ?? null) !== (grant.teamId ?? null) ||
    input.terms.accessLevel !== grant.accessLevel ||
    input.terms.durationSeconds !== duration
  ) {
    throw fail(
      409,
      "SUPPORT_REQUEST_TERMS_MISMATCH",
      "The request is not the one shown. Reload and read it again before approving.",
    );
  }
  return { grant, durationSeconds: duration };
}

export async function approveSupportAccessRequest(
  input: { grantId: string; approverUserId: string; terms: SupportApprovalTerms; nowMs?: number },
  client: PrismaClient = defaultPrisma,
): Promise<GrantRecord> {
  const { grant, durationSeconds: duration } = await preflightSupportApproval(input, client);
  const nowMs = input.nowMs ?? Date.now();
  const now = new Date(nowMs);
  const expiresAtUtc = new Date(nowMs + duration * 1000);
  // Guarded on the terms as well as the status: the approval is of exactly
  // this organization, scope, level and duration, or it is of nothing.
  const approved = await applySupportGrantTransition(client, grant.id, {
    kind: "APPROVE",
    approverUserId: input.approverUserId,
    terms: {
      organizationId: input.terms.organizationId,
      teamId: input.terms.teamId ?? null,
      accessLevel: input.terms.accessLevel,
      durationSeconds: input.terms.durationSeconds,
    },
    now,
  });
  if (!approved) {
    throw fail(409, "SUPPORT_REQUEST_NOT_PENDING", "This request has already been answered or withdrawn.");
  }
  await platformAudit(client, {
    action: "identity.support_access.approved",
    actorUserId: input.approverUserId,
    grant,
    metadata: {
      approvedByUserId: input.approverUserId,
      approvalBasis: "CUSTOMER_APPROVED",
      accessLevel: grant.accessLevel,
      durationSeconds: duration,
      expiresAtUtc: expiresAtUtc.toISOString(),
    },
  });
  await customerAudit(client, {
    eventType: "ORG_SUPPORT_ACCESS_APPROVED",
    actorUserId: input.approverUserId,
    grant,
    metadata: {
      teamId: grant.teamId,
      accessLevel: grant.accessLevel,
      durationSeconds: duration,
      expiresAtUtc: expiresAtUtc.toISOString(),
    },
  });
  return (await client.supportAccessGrant.findUnique({ where: { id: grant.id } })) as GrantRecord;
}

export async function denySupportAccessRequest(
  input: { grantId: string; deniedByUserId: string; nowMs?: number },
  client: PrismaClient = defaultPrisma,
): Promise<GrantRecord> {
  const grant = await loadForCustomer(client, { grantId: input.grantId, userId: input.deniedByUserId });
  const now = new Date(input.nowMs ?? Date.now());
  if (!(await applySupportGrantTransition(client, grant.id, { kind: "DENY", byUserId: input.deniedByUserId, now }))) {
    throw fail(409, "SUPPORT_REQUEST_NOT_PENDING", "This request has already been answered or withdrawn.");
  }
  await platformAudit(client, {
    action: "identity.support_access.denied",
    actorUserId: input.deniedByUserId,
    grant,
    metadata: { deniedByUserId: input.deniedByUserId },
  });
  await customerAudit(client, {
    eventType: "ORG_SUPPORT_ACCESS_DENIED",
    actorUserId: input.deniedByUserId,
    grant,
    metadata: {},
  });
  return (await client.supportAccessGrant.findUnique({ where: { id: grant.id } })) as GrantRecord;
}

/**
 * The customer ends access it no longer wants, whatever its basis (approved,
 * emergency, or recorded before this lifecycle). Effective on the next request:
 * every reader re-reads the row.
 */
export async function revokeSupportAccessAsCustomer(
  input: { grantId: string; revokedByUserId: string; nowMs?: number },
  client: PrismaClient = defaultPrisma,
): Promise<GrantRecord> {
  const grant = await loadForCustomer(client, { grantId: input.grantId, userId: input.revokedByUserId });
  const now = new Date(input.nowMs ?? Date.now());
  if (!(await applySupportGrantTransition(client, grant.id, { kind: "CUSTOMER_REVOKE", byUserId: input.revokedByUserId, now }))) {
    throw fail(409, "SUPPORT_GRANT_NOT_ACTIVE", "This access is not active.");
  }
  await platformAudit(client, {
    action: "identity.support_access.revoked",
    actorUserId: input.revokedByUserId,
    grant,
    metadata: { revokedBySide: "CUSTOMER" },
  });
  await customerAudit(client, {
    eventType: "ORG_SUPPORT_ACCESS_REVOKED",
    actorUserId: input.revokedByUserId,
    grant,
    metadata: { revokedBySide: "CUSTOMER" },
  });
  return (await client.supportAccessGrant.findUnique({ where: { id: grant.id } })) as GrantRecord;
}

// ---------------------------------------------------------------------------
// Expiry is recorded, not enforced, here
// ---------------------------------------------------------------------------

/**
 * Record the lapses the clock has already made: an unanswered request past its
 * deadline, an active grant past its window. Enforcement never waits for this
 * (every reader compares `expiresAtUtc` with now); it exists so the stored
 * status and both trails say what happened. Called every few minutes by the
 * platform maintenance sweep (jobs/platform-maintenance-reconciliation.job.ts),
 * and still from the list reads and a late approval as a backstop. Idempotent:
 * each row is claimed by a guarded update, so concurrent callers write once.
 */
export async function sweepExpiredSupportAccess(
  input: {
    organizationIds?: readonly string[];
    supportUserId?: string;
    grantId?: string;
    nowMs?: number;
    /** The scheduled step: a failed read or a failed audit write is thrown, after every row was attempted. */
    strict?: boolean;
  } = {},
  client: PrismaClient = defaultPrisma,
): Promise<number> {
  const now = new Date(input.nowMs ?? Date.now());
  let lapsed: GrantRecord[];
  try {
    lapsed = await client.supportAccessGrant.findMany({
      where: {
        status: { in: ["PENDING", "ACTIVE"] },
        expiresAtUtc: { lte: now },
        ...(input.grantId ? { id: input.grantId } : {}),
        ...(input.organizationIds ? { organizationId: { in: [...input.organizationIds] } } : {}),
        ...(input.supportUserId ? { supportUserId: input.supportUserId } : {}),
      },
      orderBy: { expiresAtUtc: "asc" },
      take: 200,
    });
  } catch (err) {
    // A list read must not fail because the recorder could not run; the
    // scheduled step (strict) reports it instead of calling it "nothing lapsed".
    if (input.strict) throw err;
    return 0;
  }
  let recorded = 0;
  let firstFailure: unknown = null;
  for (const grant of lapsed) {
    const wasRequest = grant.status === "PENDING";
    const metadata = { endedBy: "CLOCK", expiredAtUtc: grant.expiresAtUtc.toISOString() };
    // The claim and the customer's trail commit together: whoever wins the
    // guarded update (this sweep, another replica, a list read) writes the one
    // row, and a lost race writes nothing. Never a status without its row.
    let claimed = false;
    try {
      claimed = await client.$transaction(async (tx) => {
        const won = await applySupportGrantTransition(tx as unknown as PrismaClient, grant.id, {
          kind: "EXPIRE",
          from: wasRequest ? "PENDING" : "ACTIVE",
          now,
        });
        if (!won) return false;
        await emitOrgAuditEvent(tx, {
          organizationId: grant.organizationId,
          actorUserId: null,
          eventType: wasRequest ? "ORG_SUPPORT_ACCESS_REQUEST_EXPIRED" : "ORG_SUPPORT_ACCESS_EXPIRED",
          targetType: "support_access_grant",
          targetId: grant.id,
          metadata,
        });
        return true;
      });
    } catch (err) {
      firstFailure ??= err;
      claimed = false;
    }
    if (!claimed) continue;
    recorded += 1;
    // The platform trail is hash-chained and appends on its own connection, so
    // it follows the commit. A failure here is reported by the scheduled step.
    try {
      await emitTenantAudit(
        {
          action: wasRequest ? "identity.support_access.request_expired" : "identity.support_access.expired",
          outcome: "success",
          sourceApp: "API",
          // The grant's holder is the subject; nobody acted, the clock did.
          // New rows SAY so in their sealed actor columns (the read side
          // presents older rows the same way without rewriting them).
          actorType: "SYSTEM",
          actorDisplay: "System — expiry",
          actorUserId: grant.supportUserId,
          supportActorUserId: grant.supportUserId,
          organizationId: grant.organizationId,
          workspaceId: grant.teamId,
          resourceType: "support_access_grant",
          resourceId: grant.id,
          metadata: { grantId: grant.id, ...metadata },
        },
        client,
      );
    } catch (err) {
      firstFailure ??= err;
    }
  }
  if (input.strict && firstFailure) throw firstFailure;
  return recorded;
}

// ---------------------------------------------------------------------------
// Customer read
// ---------------------------------------------------------------------------

export type CustomerSupportAccessItem = {
  id: string;
  organizationId: string;
  organizationName: string;
  /** PERSONAL for a SYSTEM organization (one person's own workspace). */
  organizationKind: "ORGANIZATION" | "PERSONAL";
  workspace: { id: string; name: string } | null;
  accessLevel: string;
  reason: string;
  status: SupportLifecycleStatus;
  /** CUSTOMER_APPROVED | EMERGENCY_NO_APPROVER | null (recorded before this lifecycle). */
  approvalBasis: string | null;
  emergencyReason: string | null;
  requestedAtUtc: string;
  requestedDurationSeconds: number | null;
  /** While PENDING: when the request lapses. */
  requestExpiresAtUtc: string | null;
  approvedAtUtc: string | null;
  approvedBy: string | null;
  /** While ACTIVE (or after): when access ends / ended. */
  expiresAtUtc: string | null;
  endedAtUtc: string | null;
  endedBySide: string | null;
  /** A short reference to the staff member; never their account details. */
  supportStaffRef: string;
  /**
   * The workspace the caller's approval step-up is taken in, so the page binds
   * its challenge to the one the route will check. Null: no such workspace, and
   * an approval is refused (deny and revoke need none).
   */
  stepUpTeamId: string | null;
};

/**
 * Everything support has asked for or held over the organizations the caller
 * answers for. The caller's authority is recomputed per organization; an
 * organization they cannot answer for contributes nothing.
 */
export async function listSupportAccessForCustomer(
  input: { userId: string; organizationId?: string | null; nowMs?: number },
  client: PrismaClient = defaultPrisma,
): Promise<{ items: CustomerSupportAccessItem[]; organizations: Array<{ id: string; name: string; kind: "ORGANIZATION" | "PERSONAL" }> }> {
  const nowMs = input.nowMs ?? Date.now();
  const memberships = await client.organizationMembership.findMany({
    where: {
      userId: input.userId,
      status: "ACTIVE",
      role: { in: ["ORG_OWNER", "ORG_ADMIN"] },
      ...(input.organizationId ? { organizationId: input.organizationId } : {}),
    },
    select: { organizationId: true },
  });
  const answerable: string[] = [];
  for (const m of memberships) {
    const authority = await customerSupportAuthority(client, {
      organizationId: m.organizationId,
      userId: input.userId,
    });
    if (authority === "ok") answerable.push(m.organizationId);
  }
  if (answerable.length === 0) return { items: [], organizations: [] };
  await sweepExpiredSupportAccess({ organizationIds: answerable, nowMs }, client);
  const [rows, orgs] = await Promise.all([
    client.supportAccessGrant.findMany({
      where: { organizationId: { in: answerable } },
      orderBy: [{ startedAtUtc: "desc" }, { id: "desc" }],
      take: 100,
    }),
    client.organization.findMany({
      where: { id: { in: answerable } },
      select: { id: true, name: true, kind: true },
    }),
  ]);
  const teamIds = [...new Set(rows.map((r) => r.teamId).filter((v): v is string => !!v))];
  const approverIds = [...new Set(rows.map((r) => r.approvedByUserId).filter((v): v is string => !!v))];
  const [teams, approvers] = await Promise.all([
    teamIds.length
      ? client.team.findMany({ where: { id: { in: teamIds } }, select: { id: true, name: true } })
      : Promise.resolve([]),
    approverIds.length
      ? client.user.findMany({ where: { id: { in: approverIds } }, select: { id: true, displayName: true, email: true } })
      : Promise.resolve([]),
  ]);
  const stepUpTeamByOrg = new Map<string, string | null>();
  for (const organizationId of answerable) {
    stepUpTeamByOrg.set(
      organizationId,
      await supportApprovalStepUpWorkspace(client, { organizationId, userId: input.userId }),
    );
  }
  const orgById = new Map(orgs.map((o) => [o.id, o]));
  const teamById = new Map(teams.map((t) => [t.id, t]));
  const approverById = new Map(approvers.map((u) => [u.id, u.displayName ?? u.email ?? null]));
  const kindOf = (k: string | undefined): "ORGANIZATION" | "PERSONAL" => (k === "SYSTEM" ? "PERSONAL" : "ORGANIZATION");
  const items = rows.map((r): CustomerSupportAccessItem => {
    const status = effectiveSupportStatus(r, nowMs);
    const wasGranted = r.approvalBasis !== null || r.requestedAtUtc === null || r.approvedAtUtc !== null;
    const org = orgById.get(r.organizationId);
    return {
      id: r.id,
      organizationId: r.organizationId,
      organizationName: org?.name ?? "",
      organizationKind: kindOf(org?.kind),
      workspace: r.teamId ? { id: r.teamId, name: teamById.get(r.teamId)?.name ?? "" } : null,
      accessLevel: r.accessLevel,
      reason: r.reason,
      status,
      approvalBasis: r.approvalBasis,
      emergencyReason: r.emergencyReason,
      requestedAtUtc: (r.requestedAtUtc ?? r.startedAtUtc).toISOString(),
      requestedDurationSeconds: r.requestedDurationSeconds,
      requestExpiresAtUtc: r.requestExpiresAtUtc?.toISOString() ?? null,
      approvedAtUtc: r.approvedAtUtc?.toISOString() ?? null,
      // Only a customer approval names a customer approver. A legacy row's
      // `approvedByUserId` was typed by the operator and is not shown as one.
      approvedBy:
        r.approvalBasis === "CUSTOMER_APPROVED" && r.approvedByUserId
          ? (approverById.get(r.approvedByUserId) ?? null)
          : null,
      expiresAtUtc: wasGranted ? r.expiresAtUtc.toISOString() : null,
      endedAtUtc: r.revokedAtUtc?.toISOString() ?? r.deniedAtUtc?.toISOString() ?? null,
      endedBySide: r.endedBySide,
      supportStaffRef: r.supportUserId.slice(-6),
      stepUpTeamId: stepUpTeamByOrg.get(r.organizationId) ?? null,
    };
  });
  return {
    items,
    organizations: orgs.map((o) => ({ id: o.id, name: o.name, kind: kindOf(o.kind) })),
  };
}
