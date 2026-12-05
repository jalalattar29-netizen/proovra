/**
 * PHASE 4 §7.6 (2026-07-22) — organization SUSPENDED lifecycle.
 *
 * ONE canonical `suspendOrganization` / `resumeOrganization` pair for
 * CUSTOMER organizations (platform-operator action — billing/contract
 * enforcement). Mirrors org-closure minus the ARCHIVED permanence.
 *
 * Suspension effects (all reversible except invites/sessions, which are
 * re-issued/re-authenticated rather than restored):
 *   1. Organization.status → SUSPENDED. This is the master halt:
 *      `authorizeOrFail` denies EVERY ORGANIZATION-workspace operation
 *      when the parent org is not ACTIVE, `checkOrgAccess` denies every
 *      org-governance surface, and the platform-context switcher
 *      excludes non-ACTIVE orgs — so new operations stop structurally.
 *   2. Sessions of the org's workspace members are revoked (JWT source
 *      of truth) — suspended tenants re-authenticate after resume.
 *   3. SSO connections ACTIVE → SUSPENDED (string status; only ACTIVE
 *      connections initiate logins). Resume flips exactly these back.
 *   4. SCIM provisioning tokens ACTIVE → SUSPENDED (middleware requires
 *      status === "ACTIVE", so directory sync halts). Resume restores.
 *   5. Open org invites are expired (expiresAt = now). NOT restored on
 *      resume — invites are re-issued deliberately.
 *   6. API credentials are soft-paused via `disabledAtUtc` (the schema's
 *      documented pause distinct from REVOKED-is-permanent; both the
 *      verify path and access-policy reject disabled credentials). The
 *      exact ids paused are recorded in the ORG_SUSPENDED audit event,
 *      and resume re-enables precisely that set — credentials an
 *      operator disabled individually are never silently re-armed.
 *   7. Switcher/session pointers (currentWorkspaceId) into the org's
 *      workspaces are cleared — users land on their personal workspace.
 *
 * Deliberately untouched (recorded decisions):
 *   * Team memberships — suspension is org-level; membership rows keep
 *     their status so resume restores the exact prior access picture.
 *   * Webhook endpoints — event-producing operations halt with the org,
 *     so endpoints stay ACTIVE and integrations resume seamlessly
 *     (closure — permanent — is where endpoints are disabled).
 *   * Evidence, custody, anchors, audit history — NEVER touched by
 *     lifecycle; retention/legal governance owns evidence destruction.
 */

import type { Prisma } from "@prisma/client";
import {
  ORG_SUSPENSION_REASON_LABELS,
  type OrgSuspensionReasonCategory,
} from "@proovra/shared";

import { prisma } from "../../db.js";
import { emitPlatformAudit, emitTenantAudit } from "../audit/tenant-audit.service.js";
import { dispatchEnqueuedEmailNotifications } from "../notifications/index.js";
import { enqueueMembershipLifecycleNoticeTx } from "../notifications/membership-lifecycle-notice.js";
import { revokeSessionsForAuthorityLoss } from "../identity-security/session-revocation.service.js";
// ARCH-004 — governance-membership transitions have ONE orchestrator. This
// module composes it; it never writes `status` itself.
import {
  ORG_SUSPENSION_MEMBERSHIP_MARKER,
  resumeOrganizationSuspendedMemberships,
  suspendAllOrganizationMemberships,
} from "../identity/org-membership-lifecycle.service.js";
import { emitOrgAuditEvent } from "./org-audit.service.js";
import { reinstateEnterpriseContractTx } from "./enterprise-contract.service.js";
import { isContractTerminationClosure } from "./enterprise-termination.service.js";

/** SSO/SCIM string-status marker written by suspend, reverted by resume. */
export const ORG_SUSPENSION_STATUS = "SUSPENDED";

export type OrgLifecycleError = Error & { statusCode: number; code: string };

function lifecycleError(
  statusCode: number,
  code: string,
  message: string,
): OrgLifecycleError {
  const err = new Error(message) as OrgLifecycleError;
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

async function loadCustomerOrg(
  tx: Pick<typeof prisma, "organization">,
  organizationId: string,
) {
  const org = await tx.organization.findUnique({
    where: { id: organizationId },
    // PHASE 5 — `name` is selected so the lifecycle audit can name the customer
    // it suspended. An audit row that says an organization went dark and
    // identifies it only by UUID is one an operator cannot act on at 3am.
    select: { id: true, kind: true, status: true, name: true },
  });
  if (!org) {
    throw lifecycleError(404, "ORG_NOT_FOUND", "Organization not found");
  }
  if (org.kind !== "CUSTOMER") {
    throw lifecycleError(
      409,
      "NOT_CUSTOMER_ORGANIZATION",
      "Lifecycle suspension applies only to customer organizations",
    );
  }
  return org;
}

/**
 * OA-40 (owner decision 2E) — WHAT THE CUSTOMER WAS TOLD, STATED TRUTHFULLY.
 *
 * The suspension (or resume) is committed BEFORE any notice is written, so a
 * notification failure can never undo or block the administrative act. What
 * happened to the notice is then reported as it is:
 *   sent           every notice was handed to the mail provider;
 *   queued         written to the outbox, not yet accepted (the sweeper
 *                  retries it) — not a claim of delivery;
 *   partial        some went, some did not;
 *   failed         none could be written or sent;
 *   skipped        notifications are switched off in this deployment;
 *   no_recipients  the organization has no active owner or administrator
 *                  with an address.
 * "sent" is provider acceptance, never proof of delivery.
 */
export type OrgLifecycleCustomerNotification = {
  state: "sent" | "queued" | "partial" | "failed" | "skipped" | "no_recipients";
  recipients: number;
  sent: number;
  queued: number;
  failed: number;
};

/** The organization's ACTIVE owners and administrators (who can act on it). */
async function orgLifecycleNoticeRecipients(
  tx: Pick<typeof prisma, "organizationMembership">,
  organizationId: string,
): Promise<string[]> {
  const rows = await tx.organizationMembership.findMany({
    where: { organizationId, status: "ACTIVE", role: { in: ["ORG_OWNER", "ORG_ADMIN"] } },
    select: { userId: true },
  });
  return [...new Set(rows.map((r) => r.userId))];
}

async function notifyOrgLifecycle(input: {
  eventType: "ORGANIZATION_SUSPENDED" | "ORGANIZATION_RESUMED";
  organizationName: string;
  recipientUserIds: ReadonlyArray<string>;
  actorUserId: string;
  reasonCategory: OrgSuspensionReasonCategory;
}): Promise<OrgLifecycleCustomerNotification> {
  const recipients = input.recipientUserIds.length;
  if (recipients === 0) {
    return { state: "no_recipients", recipients: 0, sent: 0, queued: 0, failed: 0 };
  }
  const deliveryIds: string[] = [];
  let unwritten = 0;
  let skipped = 0;
  for (const recipientUserId of input.recipientUserIds) {
    try {
      const id = await prisma.$transaction((tx) =>
        enqueueMembershipLifecycleNoticeTx(tx as Prisma.TransactionClient, {
          eventType: input.eventType,
          teamId: null,
          recipientUserId,
          actorUserId: input.actorUserId,
          subjectName: input.organizationName,
          // The CATEGORY sentence only. The operator's note never leaves the
          // platform audit trail.
          reasonLabel: ORG_SUSPENSION_REASON_LABELS[input.reasonCategory],
        }),
      );
      if (id) deliveryIds.push(id);
      else skipped += 1; // no address, or notifications switched off
    } catch {
      unwritten += 1;
    }
  }
  if (deliveryIds.length > 0) {
    await dispatchEnqueuedEmailNotifications(deliveryIds).catch(() => undefined);
  }
  let sent = 0;
  let queued = 0;
  let failed = unwritten;
  if (deliveryIds.length > 0) {
    const rows = await prisma.notificationDelivery
      .findMany({ where: { id: { in: deliveryIds } }, select: { status: true } })
      .catch(() => null);
    if (rows === null) {
      // The outbox holds them; what became of them could not be read.
      queued = deliveryIds.length;
    } else {
      for (const row of rows) {
        if (row.status === "SENT" || row.status === "DELIVERED") sent += 1;
        else if (row.status === "RETRY_SCHEDULED" || row.status === "PENDING") queued += 1;
        else if (row.status === "SKIPPED") skipped += 1;
        else failed += 1;
      }
    }
  }
  const state: OrgLifecycleCustomerNotification["state"] =
    sent > 0 && failed === 0 && queued === 0
      ? "sent"
      : sent === 0 && queued > 0 && failed === 0
        ? "queued"
        : sent === 0 && queued === 0 && failed === 0
          ? skipped > 0
            ? "skipped"
            : "no_recipients"
          : sent === 0 && queued === 0
            ? "failed"
            : "partial";
  return { state, recipients, sent, queued, failed };
}

export async function suspendOrganization(input: {
  organizationId: string;
  actorUserId: string;
  /**
   * OA-40 — REQUIRED. The operator's own account of why, recorded in the
   * PLATFORM audit trail only. It may hold internal security detail and is
   * never written to the customer's trail or to a customer notice.
   */
  reason: string;
  /** OA-40 — REQUIRED. The customer-safe category; the customer's trail and notice carry this. */
  reasonCategory: OrgSuspensionReasonCategory;
  correlationId?: string | null;
}): Promise<{
  organizationId: string;
  sessionsRevokedForUsers: number;
  ssoConnectionsSuspended: number;
  scimTokensSuspended: number;
  invitesExpired: number;
  apiCredentialsSuspended: number;
  customerNotification: OrgLifecycleCustomerNotification;
}> {
  const { organizationId, actorUserId } = input;
  const now = new Date();
  const reason = (input.reason ?? "").trim();
  if (reason.length < 10) {
    throw lifecycleError(400, "REASON_REQUIRED", "A reason of at least 10 characters is required to suspend an organization");
  }

  const result = await prisma.$transaction(async (tx) => {
    const org = await loadCustomerOrg(tx, organizationId);
    if (org.status === "ARCHIVED") {
      throw lifecycleError(
        409,
        "ORG_ARCHIVED_PERMANENT",
        "An archived organization cannot be suspended",
      );
    }
    if (org.status === "SUSPENDED") {
      throw lifecycleError(
        409,
        "ORG_ALREADY_SUSPENDED",
        "Organization is already suspended",
      );
    }

    // OA-40 — who is told, read BEFORE the suspension pauses their memberships.
    const noticeRecipientUserIds = await orgLifecycleNoticeRecipients(tx, organizationId);

    // 1. Master halt — authorize/checkOrgAccess/switcher all key off this.
    await tx.organization.update({
      where: { id: organizationId },
      data: { status: "SUSPENDED" },
    });

    const orgTeams = await tx.team.findMany({
      where: { organizationId },
      select: { id: true },
    });
    const teamIds = orgTeams.map((t) => t.id);

    // Distinct ACTIVE workspace members — their sessions die after commit.
    const memberRows = teamIds.length
      ? await tx.teamMember.findMany({
          where: { teamId: { in: teamIds }, status: "ACTIVE" },
          select: { userId: true },
          distinct: ["userId"],
        })
      : [];

    let ssoConnectionsSuspended = 0;
    let scimTokensSuspended = 0;
    let apiCredentialsSuspended = 0;
    let pausedCredentialIds: string[] = [];
    if (teamIds.length > 0) {
      // 3. SSO halted, reversibly (only ACTIVE connections initiate logins).
      ssoConnectionsSuspended = (
        await tx.ssoConnection.updateMany({
          // DOM-13 — the Organization owns its identity configuration.
          where: { organizationId, status: "ACTIVE" },
          data: { status: ORG_SUSPENSION_STATUS },
        })
      ).count;

      // 4. SCIM halted, reversibly (middleware requires status ACTIVE).
      scimTokensSuspended = (
        await tx.scimProvisioningToken.updateMany({
          where: { organizationId, status: "ACTIVE" },
          data: { status: ORG_SUSPENSION_STATUS },
        })
      ).count;

      // 6. API credentials — soft-paused (disabledAtUtc), never REVOKED
      // (revocation is permanent by contract). Ids are captured so the
      // resume leg re-enables exactly this set.
      const pausableCredentials = await tx.apiCredential.findMany({
        where: {
          teamId: { in: teamIds },
          status: "ACTIVE",
          disabledAtUtc: null,
        },
        select: { id: true },
      });
      pausedCredentialIds = pausableCredentials.map((c) => c.id);
      if (pausedCredentialIds.length > 0) {
        await tx.apiCredential.updateMany({
          where: { id: { in: pausedCredentialIds } },
          data: { disabledAtUtc: now, disabledByUserId: actorUserId },
        });
      }
      apiCredentialsSuspended = pausedCredentialIds.length;

      // 7. Switcher pointers cleared — personal-workspace fallback.
      await tx.user.updateMany({
        where: { currentWorkspaceId: { in: teamIds } },
        data: { currentWorkspaceId: null },
      });
    }

    /**
     * PHASE 12 CORRECTIVE PASS §2 (ARCH-004, 2026-08-07) — GOVERNANCE
     * MEMBERSHIP IS PAUSED TOO.
     *
     * Suspending an Organization already halted SSO, SCIM, API credentials
     * and the switcher pointer, and `checkOrgAccess` already refuses on
     * `org.status === 'SUSPENDED'` — so access was correctly denied. What was
     * MISSING was the membership's own state: every governance membership
     * still said ACTIVE, so the context envelope, the seat count and the
     * member roster all reported people as live members of a dead
     * Organization.
     *
     * Marked with `ORG_SUSPENSION_MEMBERSHIP_MARKER` so the resume leg
     * restores EXACTLY this set — a membership an administrator suspended
     * individually stays suspended when the Organization resumes. Resuming an
     * Organization is not a blanket amnesty, and that is the same contract the
     * API-credential leg above already follows.
     */
    const governanceMembershipsSuspended = (
      await suspendAllOrganizationMemberships({
        prisma: tx as never,
        organizationId,
        actorUserId,
        reason: ORG_SUSPENSION_MEMBERSHIP_MARKER,
      })
    ).suspended;

    // 5. Open invites expire NOW (not restored on resume).
    const invitesExpired = (
      await tx.organizationInvite.updateMany({
        where: {
          organizationId,
          acceptedAt: null,
          revokedAt: null,
          expiresAt: { gt: now },
        },
        data: { expiresAt: now },
      })
    ).count;

    await emitOrgAuditEvent(tx, {
      organizationId,
      actorUserId,
      eventType: "ORG_SUSPENDED",
      targetType: "organization",
      targetId: organizationId,
      metadata: {
        // OA-40 — the CUSTOMER'S trail records the category. The operator's
        // free-text note used to be written here, where the organization's
        // own administrators read it.
        reasonCategory: input.reasonCategory,
        ssoConnectionsSuspended,
        scimTokensSuspended,
        invitesExpired,
        apiCredentialsSuspended,
        governanceMembershipsSuspended,
        // Resume contract: exactly these credentials get re-enabled.
        pausedApiCredentialIds: pausedCredentialIds,
      },
    });

    /*
     * OA-40 — THE PLATFORM AUDIT RECORD IS PART OF THE SUSPENSION.
     *
     * It was written after commit and best-effort (`.catch(() => null)`), and
     * carried no reason. It is now written INSIDE this transaction: actor,
     * target, reason, category and outcome — if it cannot be written, the
     * organization is not suspended. A platform-scoped row has no tenant
     * columns, so no tenant-scoped audit query can return the note.
     */
    await emitPlatformAudit(
      {
        action: "admin.organization_suspended",
        outcome: "success",
        sourceApp: "API",
        actorUserId,
        actorAuthority: "PLATFORM_ADMIN",
        resourceType: "organization",
        resourceId: organizationId,
        targetDisplay: org.name,
        previousState: org.status,
        requestedState: "SUSPENDED",
        resultingState: "SUSPENDED",
        reasonCode: input.reasonCategory,
        correlationId: input.correlationId ?? null,
        metadata: {
          reason,
          reasonCategory: input.reasonCategory,
          ssoConnectionsSuspended,
          scimTokensSuspended,
          invitesExpired,
          apiCredentialsSuspended,
          governanceMembershipsSuspended,
        },
      },
      tx as never,
    );

    return {
      noticeRecipientUserIds,
      memberUserIds: memberRows.map((m) => m.userId),
      ssoConnectionsSuspended,
      scimTokensSuspended,
      invitesExpired,
      apiCredentialsSuspended,
      // PHASE 5 §2 — the status read from storage INSIDE the transaction,
      // before the update. Carried out so the audit's previous state is the
      // one the write actually raced against, not one re-read afterwards.
      previousStatus: org.status,
      organizationName: org.name,
    };
  });

  // 2. Sessions AFTER the status commit — even a partial failure here
  // leaves the org dark (authorize denies non-ACTIVE org context), and
  // the loop is per-user isolated.
  let sessionsRevokedForUsers = 0;
  for (const userId of result.memberUserIds) {
    try {
      // PRO-T1-05 (DEC-08) — Organization-originated identities lose every
      // session; independent accounts lose only the Organization-issued ones
      // (their Personal Space is not affected, as the suspension dialog says).
      await revokeSessionsForAuthorityLoss({ userId, organizationId, reason: "ORG_SUSPENDED" });
      sessionsRevokedForUsers += 1;
    } catch {
      // isolated — the org is already dark; a failed revocation only
      // shortens the victim's UX path to the denial screen.
    }
  }

  // PHASE 5 §2 — the resulting state is READ BACK from storage, not assumed to
  // be "SUSPENDED" because that is what the code just asked for. The write is
  // committed by now; if anything moved it since, the audit says what the
  // database says.
  const persisted = await prisma.organization
    .findUnique({ where: { id: organizationId }, select: { status: true } })
    .catch(() => null);

  await emitTenantAudit({
    action: "identity.organization_suspended",
    outcome: "success",
    sourceApp: "API",
    actorUserId,
    actorAuthority: "PLATFORM_ADMIN",
    organizationId,
    resourceType: "organization",
    resourceId: organizationId,
    targetDisplay: result.organizationName,
    previousState: result.previousStatus,
    requestedState: "SUSPENDED",
    resultingState: persisted?.status ?? null,
    reasonCode: "OPERATOR_SUSPENDED_ORGANIZATION",
    metadata: {
      // The customer-visible mirror: category only (the required platform
      // record, with the note, committed with the suspension above).
      reasonCategory: input.reasonCategory,
      sessionsRevokedForUsers,
      ssoConnectionsSuspended: result.ssoConnectionsSuspended,
      scimTokensSuspended: result.scimTokensSuspended,
      invitesExpired: result.invitesExpired,
      apiCredentialsSuspended: result.apiCredentialsSuspended,
    },
  }).catch(() => null);

  // OA-40 — the customer is told AFTER the suspension is committed; whatever
  // happens here, the suspension stands, and the outcome is reported as it is.
  const customerNotification = await notifyOrgLifecycle({
    eventType: "ORGANIZATION_SUSPENDED",
    organizationName: result.organizationName,
    recipientUserIds: result.noticeRecipientUserIds,
    actorUserId,
    reasonCategory: input.reasonCategory,
  }).catch(
    (): OrgLifecycleCustomerNotification => ({
      state: "failed",
      recipients: result.noticeRecipientUserIds.length,
      sent: 0,
      queued: 0,
      failed: result.noticeRecipientUserIds.length,
    }),
  );
  await recordOrgLifecycleNoticeOutcome({
    action: "admin.organization_suspension_notice",
    organizationId,
    organizationName: result.organizationName,
    actorUserId,
    correlationId: input.correlationId ?? null,
    customerNotification,
  });

  return {
    organizationId,
    sessionsRevokedForUsers,
    ssoConnectionsSuspended: result.ssoConnectionsSuspended,
    scimTokensSuspended: result.scimTokensSuspended,
    invitesExpired: result.invitesExpired,
    apiCredentialsSuspended: result.apiCredentialsSuspended,
    customerNotification,
  };
}

/**
 * OA-40 — the notice's outcome, on the platform trail. Best-effort BY DESIGN
 * and said so: the administrative act and its required record are already
 * committed, and the same outcome is returned to the operator in the response.
 */
async function recordOrgLifecycleNoticeOutcome(input: {
  action: string;
  organizationId: string;
  organizationName: string;
  actorUserId: string;
  correlationId: string | null;
  customerNotification: OrgLifecycleCustomerNotification;
}): Promise<void> {
  const failed =
    input.customerNotification.state === "failed" || input.customerNotification.state === "partial";
  await emitPlatformAudit({
    action: input.action,
    outcome: failed ? "error" : "success",
    sourceApp: "API",
    actorUserId: input.actorUserId,
    actorAuthority: "PLATFORM_ADMIN",
    resourceType: "organization",
    resourceId: input.organizationId,
    targetDisplay: input.organizationName,
    correlationId: input.correlationId,
    metadata: { ...input.customerNotification },
  }).catch(() => null);
}

export async function resumeOrganization(input: {
  organizationId: string;
  actorUserId: string;
  /** OA-40 — REQUIRED; platform audit trail only (see suspendOrganization). */
  reason: string;
  /** OA-40 — REQUIRED; the customer-safe category. */
  reasonCategory: OrgSuspensionReasonCategory;
  correlationId?: string | null;
}): Promise<{
  organizationId: string;
  ssoConnectionsRestored: number;
  scimTokensRestored: number;
  apiCredentialsRestored: number;
  /** ARCH-004 — how many governance memberships this resume reinstated. */
  governanceMembershipsRestored: number;
  /** PROV-009 — the status a withdrawn termination's contract returned to. */
  contractReinstatedTo: string | null;
  customerNotification: OrgLifecycleCustomerNotification;
}> {
  const { organizationId, actorUserId } = input;
  const reason = (input.reason ?? "").trim();
  if (reason.length < 10) {
    throw lifecycleError(400, "REASON_REQUIRED", "A reason of at least 10 characters is required to resume an organization");
  }

  const result = await prisma.$transaction(async (tx) => {
    const org = await loadCustomerOrg(tx, organizationId);
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`enterprise-termination:${organizationId}`}))`;
    // A scheduled termination is withdrawn first, by its own operator action.
    const termination = await tx.organizationClosureRequest.findFirst({
      where: {
        organizationId,
        status: { in: ["REQUESTED", "BLOCKED", "COOLING_OFF", "SCHEDULED", "PROCESSING"] },
      },
      select: { reason: true },
    });
    if (isContractTerminationClosure(termination?.reason)) {
      throw lifecycleError(
        409,
        "TERMINATION_SCHEDULED",
        "This organization has a termination scheduled. Withdraw the termination first",
      );
    }
    /*
     * PROV-009 / BILLING-005 — THE WAY BACK FROM A WITHDRAWN TERMINATION.
     *
     * Termination suspends the contract and leaves the organization ACTIVE, so
     * this function refused the organization for not being SUSPENDED, and even
     * when it was, it restored the organization and left the contract granting
     * nothing. Resuming is the explicit act that returns the contract.
     */
    const contract = await reinstateEnterpriseContractTx(tx as never, { organizationId });
    if (org.status !== "SUSPENDED" && !contract) {
      // ARCHIVED is permanent; ACTIVE with a live contract has nothing to resume.
      throw lifecycleError(
        409,
        "ORG_NOT_SUSPENDED",
        "Only a suspended organization can be resumed",
      );
    }
    if (org.status === "ARCHIVED") {
      throw lifecycleError(409, "ORG_NOT_SUSPENDED", "An archived organization cannot be resumed");
    }

    await tx.organization.update({
      where: { id: organizationId },
      data: { status: "ACTIVE" },
    });

    const orgTeams = await tx.team.findMany({
      where: { organizationId },
      select: { id: true },
    });
    const teamIds = orgTeams.map((t) => t.id);

    let ssoConnectionsRestored = 0;
    let scimTokensRestored = 0;
    let apiCredentialsRestored = 0;
    if (teamIds.length > 0) {
      // Restore EXACTLY what suspension wrote — marker-matched flips.
      ssoConnectionsRestored = (
        await tx.ssoConnection.updateMany({
          where: { organizationId, status: ORG_SUSPENSION_STATUS },
          data: { status: "ACTIVE" },
        })
      ).count;
      scimTokensRestored = (
        await tx.scimProvisioningToken.updateMany({
          where: { organizationId, status: ORG_SUSPENSION_STATUS },
          data: { status: "ACTIVE" },
        })
      ).count;
      // Re-enable EXACTLY the credentials the suspension paused — the id
      // list travels in the ORG_SUSPENDED audit event. Individually
      // disabled credentials are never re-armed by an org resume.
      const suspendEvent = await tx.organizationAuditEvent.findFirst({
        where: { organizationId, eventType: "ORG_SUSPENDED" },
        orderBy: { createdAt: "desc" },
        select: { metadata: true },
      });
      const pausedIds = Array.isArray(
        (suspendEvent?.metadata as { pausedApiCredentialIds?: unknown } | null)
          ?.pausedApiCredentialIds,
      )
        ? ((suspendEvent!.metadata as { pausedApiCredentialIds: string[] })
            .pausedApiCredentialIds)
        : [];
      if (pausedIds.length > 0) {
        apiCredentialsRestored = (
          await tx.apiCredential.updateMany({
            where: {
              id: { in: pausedIds },
              teamId: { in: teamIds },
              status: "ACTIVE",
              disabledAtUtc: { not: null },
            },
            data: { disabledAtUtc: null, disabledByUserId: null },
          })
        ).count;
      }
    }

    /**
     * ARCH-004 — restore EXACTLY the governance memberships this suspension
     * paused, matched on the marker reason.
     *
     * The comment that used to sit here said memberships were "never touched
     * by org suspension in the first place", which was true and was the
     * defect: the Organization went dark while every membership still claimed
     * ACTIVE. Now suspension pauses them and resume restores them — and a
     * membership an administrator suspended INDIVIDUALLY keeps its own
     * suspension, because its reason does not match the marker. That is the
     * same contract the API-credential leg above already follows.
     */
    const governanceMembershipsRestored = (
      await resumeOrganizationSuspendedMemberships({
        prisma: tx as never,
        organizationId,
        actorUserId,
        markerReason: ORG_SUSPENSION_MEMBERSHIP_MARKER,
      })
    ).restored;

    // NOT restored: sessions (users re-authenticate) or invites (re-issue).

    await emitOrgAuditEvent(tx, {
      organizationId,
      actorUserId,
      eventType: "ORG_RESUMED",
      targetType: "organization",
      targetId: organizationId,
      metadata: {
        // OA-40 — category only on the customer's trail.
        reasonCategory: input.reasonCategory,
        ssoConnectionsRestored,
        scimTokensRestored,
        apiCredentialsRestored,
        governanceMembershipsRestored,
        contractReinstatedTo: contract?.reinstatedTo ?? null,
      },
    });

    // OA-40 — the required platform record commits with the resume.
    await emitPlatformAudit(
      {
        action: "admin.organization_resumed",
        outcome: "success",
        sourceApp: "API",
        actorUserId,
        actorAuthority: "PLATFORM_ADMIN",
        resourceType: "organization",
        resourceId: organizationId,
        targetDisplay: org.name,
        previousState: org.status,
        requestedState: "ACTIVE",
        resultingState: "ACTIVE",
        reasonCode: input.reasonCategory,
        correlationId: input.correlationId ?? null,
        metadata: {
          reason,
          reasonCategory: input.reasonCategory,
          ssoConnectionsRestored,
          scimTokensRestored,
          apiCredentialsRestored,
          governanceMembershipsRestored,
          contractReinstatedTo: contract?.reinstatedTo ?? null,
        },
      },
      tx as never,
    );
    // Who is told: the owners and administrators as restored by this resume.
    const noticeRecipientUserIds = await orgLifecycleNoticeRecipients(tx, organizationId);

    return {
      noticeRecipientUserIds,
      ssoConnectionsRestored,
      scimTokensRestored,
      apiCredentialsRestored,
      governanceMembershipsRestored,
      contractReinstatedTo: contract?.reinstatedTo ?? null,
      previousStatus: org.status,
      organizationName: org.name,
    };
  });

  const persisted = await prisma.organization
    .findUnique({ where: { id: organizationId }, select: { status: true } })
    .catch(() => null);

  const {
    previousStatus,
    organizationName,
    noticeRecipientUserIds,
    ...counts
  } = result;

  await emitTenantAudit({
    action: "identity.organization_resumed",
    outcome: "success",
    sourceApp: "API",
    actorUserId,
    actorAuthority: "PLATFORM_ADMIN",
    organizationId,
    resourceType: "organization",
    resourceId: organizationId,
    targetDisplay: organizationName,
    // PHASE 5 §2 — previous from inside the transaction, resulting re-read
    // from storage afterwards. Neither is the constant the code intended.
    previousState: previousStatus,
    requestedState: "ACTIVE",
    resultingState: persisted?.status ?? null,
    reasonCode: "OPERATOR_RESUMED_ORGANIZATION",
    metadata: { reasonCategory: input.reasonCategory, ...counts },
  }).catch(() => null);

  const customerNotification = await notifyOrgLifecycle({
    eventType: "ORGANIZATION_RESUMED",
    organizationName,
    recipientUserIds: noticeRecipientUserIds,
    actorUserId,
    reasonCategory: input.reasonCategory,
  }).catch(
    (): OrgLifecycleCustomerNotification => ({
      state: "failed",
      recipients: noticeRecipientUserIds.length,
      sent: 0,
      queued: 0,
      failed: noticeRecipientUserIds.length,
    }),
  );
  await recordOrgLifecycleNoticeOutcome({
    action: "admin.organization_resume_notice",
    organizationId,
    organizationName,
    actorUserId,
    correlationId: input.correlationId ?? null,
    customerNotification,
  });

  return { organizationId, ...counts, customerNotification };
}
