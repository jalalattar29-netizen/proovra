import { verifiedRecipientEmailLocaleArgs } from "../services/customer-email-locale.js";
import { resolveCommercialContext } from "../services/billing/commercial-context.service.js";
/**
 * PROOVRA — Workspace / Tenancy / Billing API (mounted at `/v1/teams`).
 *
 * CANONICAL CLASSIFICATION (final product model):
 *   This file is the WORKSPACE / TENANCY / BILLING API. It operates on the
 *   tenancy `Team` model and its `TeamMember` / `TeamInvite` rows — which are
 *   WORKSPACE members and WORKSPACE invites, tied to seats, billing plan,
 *   subscriptions, storage, evidence ownership (`Evidence.teamId`), and
 *   `CaseAccess` governance. It is NOT the user-facing collaboration Teams
 *   product.
 *
 *   The user-facing collaboration Teams product is `/v1/collaboration-teams`
 *   (+ `/v1/collaboration-team-invites`), which operates on the SEPARATE
 *   `CollaborationTeam*` models and NEVER mutates subscription/billing or
 *   evidence ownership. The two surfaces are model-disjoint by design.
 *
 * RULES (locked by phase-final-teams-collaboration-separation.test.ts):
 *   - This file MUST NOT reference `CollaborationTeam*`. Workspace-member
 *     management here is TENANCY, not collaboration — it must NOT be
 *     "migrated" to /v1/collaboration-teams, because that would move
 *     seat/billing/evidence-coupled behaviour off the tenancy model.
 *   - `/v1/workspaces/*` is an onRequest alias onto these handlers
 *     (workspace-alias.plugin.ts), so every endpoint here must stay stable.
 */
import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import { z } from "zod";
import { Prisma } from "@prisma/client";

import { getWorkspaceUsage } from "../services/workspace-usage.service.js";
// §9.7 — scope consumed via the resolveCommercialContext envelope (explicit
// subjects); the scope adapter is no longer imported here.
import { refreshTeamSeatState } from "../services/billing.service.js";
import * as prismaPkg from "@prisma/client";
import { prisma } from "../db.js";
import { CASE_VISIBILITY_SELECT, caseRowVisibleTo, releaseRestrictionIfEmptyTx } from "../services/cases/case-visibility.js";
import { revokeGrantsOfCreatorsWithoutReachTx } from "../services/cases/case-reach-share-revocation.js";
import {
  placedUserIds,
  placingGroupMembershipWhere,
} from "../services/collaboration-team/placement.js";
import { requireAuth } from "../middleware/auth.js";
import { evaluateAuthorizedWorkspace } from "../middleware/authorize.js";
import { requireLegalAcceptance } from "../middleware/require-legal-acceptance.js";
import { hasRole } from "../services/rbac.js";
import { getAuthUserId } from "../auth.js";
import { getEmailService } from "../services/email.service.js";
// THE canonical workspace invitation lifecycle. Token generation, storage,
// expiry, revocation, resend and the atomic single-use claim all live there —
// this route file composes it, it does not reimplement it.
import {
  WorkspaceInvitationError,
  acceptWorkspaceInvitation,
  declineWorkspaceInvitation,
  lookupWorkspaceInvitation,
  createWorkspaceInvitation,
  projectInvitation,
  resendWorkspaceInvitation,
  revokeWorkspaceInvitation,
} from "../services/identity/workspace-invitation.service.js";
import { emitTenantAudit, emitPlatformAudit } from "../services/audit/tenant-audit.service.js";
import { bump } from "../services/ops/metrics.service.js";
import { transferCreatorShareGrantsToOwnerTx } from "../services/sharing/creator-share-grants.js";
import { dispatchEnqueuedEmailNotifications } from "../services/notifications/index.js";
import { writeAnalyticsEvent } from "../services/analytics-event.service.js";
import { enforceRateLimit } from "../services/rate-limit.js";
import { isLimiterUnavailable, replyLimiterUnavailable } from "../http/limiter-unavailable.js";
import { verifyAccountStepUp } from "../services/identity-security/account-step-up.service.js";
import { refuseWithoutCurrentLegalAcceptance } from "../middleware/legal-acceptance-gate.js";
import { evaluateWorkspaceClosurePreflight } from "../services/identity/account-lifecycle-preflight.service.js";
// PHASE 3 (2026-07-21) — canonical membership orchestrator.
import {
  // THE canonical workspace role-transition command, reached THROUGH the
  // Membership Orchestrator. The rbac engine is deliberately internal to that
  // module — the program architecture registry locks its import path — so a
  // route imports the orchestrator's command surface, never the engine.
  //
  // Aliased because `changeMemberRole` is also the name of the COLLABORATION
  // TEAM role change in a different service, and the two govern different
  // membership tables.
  changeMemberRole as changeWorkspaceMemberRole,
  // PRO-T1-03 / PRO-T1-18 — the engine's one "records the member still owns"
  // count (the engine refuses revocation and leave on it too, NEW-RG-26-1).
  countRecordsMemberStillOwns,
  revokeMember as revokeWorkspaceMember,
  leaveWorkspace,
  mayGrantWorkspaceRole,
  preflightMemberMutation,
  RbacError,
} from "../services/identity/membership-provisioning.service.js";
import {
  denyIfManagedIdentity,
  sendRbacRefusal,
} from "../http/member-command-gates.js";
import { requireStepUpForSensitiveAction } from "../services/identity-security/step-up-middleware.js";
import { assertCaseNotHeldForUnlinkTx, caseUnlinkRefusal } from "../services/cases/case-evidence-link.service.js";
import { refuseIfSessionQuarantined } from "../services/access-control/adaptive-runtime-gate.service.js";
import {
  ACTIVE_WORKSPACE_CLOSURE_STATUSES,
  CANCELLABLE_WORKSPACE_CLOSURE_STATUSES,
  WORKSPACE_CLOSURE_COOLING_OFF_MS,
} from "../services/workspace/workspace-closure.service.js";
// PHASE 4 §7.4 (2026-07-22) — owned-workspace lifecycle.
import {
  reopenClosedWorkspace,
  offerWorkspaceOwnership,
  acceptWorkspaceOwnershipOffer,
  readPendingOwnershipOffer,
  settleWorkspaceOwnershipOffer,
  listOwnershipOffersFor,
} from "../services/workspace/workspace-lifecycle.service.js";
import {
  appendCustodyEventTx,
  workspaceCaseWhere,
  workspaceEvidenceWhere,
} from "@proovra/shared-runtime";
import {
  resolveWorkspaceLifecyclePolicy,
  roleHasPermission,
  WORKSPACE_LIFECYCLE_ERROR_CODES,
} from "@proovra/shared";
import { resolveWorkspaceKind } from "../services/identity/workspace-kind.js";
import { caseVisibleToWhere, OPEN_CASE_STATUSES } from "../services/cases/case-visibility.js";
import { resolveCollaborationEntitlement } from "../services/collaboration-team/collaboration-entitlement.service.js";
import { accessibleWorkspaceIdsFor, caseClosedTo } from "../services/access/record-reach.js";
import { explainMemberAccess } from "../services/access/access-explanation.service.js";
import { presentableWorkspaceName } from "../services/platform-context/workspace-bootstrap.service.js";
import { countWorkHeldBy } from "../services/assignment/release-held-work.js";
import { previewWorkBeyondRole } from "../services/identity/standing-reach.js";
import { resolveCaseRecordAccess } from "../services/cases/case-permission.service.js";
import { resolveEvidenceRecordAccess } from "../services/evidence/evidence-record-access.service.js";
import { sendBusinessRefusal } from "../http/business-refusal.js";
import { buildRbacMatrix } from "../services/platform-context/rbac-matrix.js";

/** PRO-T1-07 — a record was linked to the case while the unlink waited for its lock. */
class CaseUnlinkHasEvidence extends Error {}

const WORKSPACE_MEMBER_PAGE_SIZE = 50;
const WORKSPACE_MEMBER_PAGE_MAX = 200;

/** D45 — the bounded query of `GET /v1/teams/:id/members`. */
const WorkspaceMembersQuery = z.object({
  q: z.string().max(200).optional(),
  // A string, clamped by the handler as it always was.
  limit: z.string().max(12).optional(),
  // Case-insensitive, as before; an empty value means "no filter".
  status: z.preprocess(
    (v) => (typeof v === "string" ? v.trim().toUpperCase() || undefined : v),
    z.enum(["ALL", "ACTIVE", "SUSPENDED", "REVOKED"]).optional(),
  ),
  cursor: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z.string().uuid().optional(),
  ),
  eligible: z.enum(["ownership_transfer"]).optional(),
});

const CreateTeamBody = z.object({
  name: z.string().min(1).max(120),
});

const TeamRoleSchema = prismaPkg.TeamRole
  ? z.nativeEnum(prismaPkg.TeamRole)
  : z.enum(["OWNER", "ADMIN", "MEMBER", "VIEWER"]);

const RetentionPolicySchema = prismaPkg.RetentionPolicy
  ? z.nativeEnum(prismaPkg.RetentionPolicy)
  : z.enum(["YEAR_1", "YEAR_5", "FOREVER"]);

const InviteBody = z.object({
  email: z.string().email(),
  role: TeamRoleSchema.optional(),
});

const UpdateMemberBody = z.object({
  role: TeamRoleSchema,
});

const UpdateTeamBody = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  legalName: z.string().min(1).max(180).optional(),
  address: z.string().min(1).optional(),
  logoUrl: z.string().url().optional(),
  timezone: z.string().min(1).max(64).optional(),
  legalEmail: z.string().email().optional(),
  retentionPolicy: RetentionPolicySchema.optional(),
});

function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

/**
 * Deliver an invitation, and report honestly whether it went.
 *
 * The raw token reaches exactly two places: the link inside this email, and the
 * caller that just minted it. It is not returned to the API caller, not stored
 * in plaintext, and not logged — the request logger redacts the accept path as
 * a backstop.
 *
 * A delivery failure is not an error the caller should retry blindly: the
 * invitation exists and is valid, and the operator's next move is to resend it,
 * which is now its own endpoint with its own token rotation.
 */
async function deliverWorkspaceInvite(input: {
  teamId: string;
  email: string;
  rawToken: string;
  log: { error: (obj: unknown, msg: string) => void };
}): Promise<boolean> {
  try {
    const emailService = getEmailService();
    if (!emailService.isConfigured()) return false;
    const team = await prisma.team.findUnique({
      where: { id: input.teamId },
      select: { name: true, owner: { select: { firstName: true, lastName: true, displayName: true } } },
    });
    await emailService.sendTeamInvitation(
      input.email,
      // T-117 — the invitee never sees the owner's e-mail as the workspace name.
      team?.name ? presentableWorkspaceName(team.name, team.owner ?? null) : "PROOVRA",
      input.rawToken,
      ...await verifiedRecipientEmailLocaleArgs(prisma, input.email),
    );
    return true;
  } catch (err) {
    // Deliberately no token and no address in the log line.
    input.log.error(
      { err, teamId: input.teamId },
      "Failed to deliver workspace invitation email",
    );
    return false;
  }
}

/**
 * PHASE 13 §1.4 (NEW-023) — STATUS-BLIND MEMBERSHIP.
 *
 * This loaded the `TeamMember` row with no status predicate and returned it
 * whole. All twelve call sites then tested only `!actor` and `actor.role` —
 * `status` was never read anywhere in this file. A SUSPENDED or REVOKED member
 * therefore kept the role stored on their row and retained workspace
 * administration across:
 *
 *   GET    /v1/teams/:id/cases                       PATCH  /v1/teams/:id
 *   GET    /v1/teams/:id/invites                     POST   /v1/teams/:id/invites
 *   DELETE /v1/teams/:id/invites/:inviteId           GET    /v1/teams/:id/activity
 *   PATCH  /v1/teams/:id/members/:memberId           DELETE /v1/teams/:id/members/:memberId
 *   GET    /v1/teams/:id/members/:memberId/removal-impact
 *   GET    /v1/teams/:id/members/:memberId/role-change-impact
 *   POST   /v1/teams/:id/cases/link                  DELETE /v1/teams/:id/cases/:caseId
 *
 * Revoking a member did not remove their ability to administer the workspace —
 * including deleting invitations, changing other members' roles, and unlinking
 * cases. This is the same defect class AUTH-003 and SEC-001 closed elsewhere;
 * `teams.routes.ts` was missed because its check is inline rather than routed
 * through a shared authority.
 *
 * FIXED AT THE CHOKE POINT. Every call site already treats a falsy result as
 * "forbidden", so refusing here fixes all twelve at once and cannot be
 * forgotten at a thirteenth. The decision delegates to
 * `teamMemberStatusGrantsAccess` — the canonical predicate the rest of the
 * system uses — rather than re-encoding which statuses count.
 */
/**
 * WCR-03 (2026-09-07) — THE CANONICAL EVALUATOR, NOT A STATUS COMPARISON.
 *
 * =============================================================================
 * WHAT THIS FILE USED TO DO
 * =============================================================================
 * `getActorMembership` read one `TeamMember` row and asked
 * `teamMemberStatusGrantsAccess(member.status)`. That is ONE of the seven
 * questions the canonical primitive asks, and this file is the surface that
 * GRANTS TENANCY: workspace members, invitations, role changes, ownership
 * transfer, case links, settings and workspace deletion. It was gated more
 * weakly than `/v1/collaboration-teams`, which grants nothing.
 *
 * Concretely, three things went unchecked across all 3,300 lines — the strings
 * `accessExpires`, `organizationLifecycle` and `closedAtUtc` did not appear in
 * the file at all:
 *
 *   * ACCESS EXPIRY. `accessExpiresAtUtc` is enforced at read time by
 *     `access-policy.service` and by `authorize.ts`, and by no sweep job — no
 *     job flips the status when the clock passes. A time-bounded ADMIN
 *     therefore kept full workspace administration here for ever.
 *   * ORGANIZATION LIFECYCLE. A SUSPENDED CUSTOMER organization had every
 *     collaboration operation refused and every workspace-administration
 *     operation allowed, including minting invitations.
 *   * The support-access guard.
 *
 * It passed the Phase-1 static gate because `CANONICAL_RE` in
 * `phase-1-authorization-closure.test.ts` accepts `teamMemberStatusGrantsAccess`
 * as proof of canonicality. The regex cleared the file; the primitive never saw
 * it. That regex is narrowed in the same change as this one.
 *
 * =============================================================================
 * WHAT IT DOES NOW
 * =============================================================================
 * Every call goes through `evaluateAuthorizedWorkspace`, which is the same
 * decision `authorizeOrFail` makes: identity → workspace existence → workspace
 * kind → EXPLICIT membership → membership status → access expiry →
 * Organization lifecycle → canonical permission → support-access guard, with
 * one audit emission and fail-closed on any error.
 *
 * The NON-SENDING variant is used deliberately. Every one of the ~25 call
 * sites already treats a falsy result as "refuse", and each already writes its
 * own audit line and its own response shape — several of them anti-enumerating
 * to 404 rather than 403. Returning null preserves all of that verbatim; a
 * reply-sending primitive here would have double-sent on every denial.
 *
 * `permission` is the WORKSPACE-LEVEL FLOOR. It is deliberately the weakest
 * capability every caller of this helper needs — reading the workspace at all.
 * The role ceilings the call sites apply on top (`hasRole(actor.role, ADMIN)`)
 * are a SECOND check over proven authority, which is the correct composition:
 * canonical authorization first, role ceiling second. It is not, and must
 * never again become, the only check.
 */
async function getActorMembership(
  req: FastifyRequest,
  teamId: string,
  userId: string,
) {
  const outcome = await evaluateAuthorizedWorkspace(req, {
    workspaceId: teamId,
    permission: "identity.member.read",
    antiEnumeration: true,
  });
  if (!outcome.allowed) return null;

  // The canonical decision is made. This read supplies the ROW the call sites
  // need for their role ceilings and for `member.id` — it is not a second
  // authorization decision, and the `userId` argument is retained so the
  // lookup is explicit rather than implied by request state.
  const member = await prisma.teamMember.findUnique({
    where: { teamId_userId: { teamId, userId } },
  });
  return member ?? null;
}

async function getTeamMemberByMemberId(teamId: string, memberId: string) {
  return prisma.teamMember.findFirst({
    where: {
      id: memberId,
      teamId,
    },
  });
}

async function createActivity(
  teamId: string,
  eventType: string,
  targetType: string,
  actorUserId: string | null,
  targetId?: string | null,
  metadata?: Prisma.InputJsonValue,
  /**
   * Members audit AUD-01 — inside a mutation's transaction the activity row
   * is part of the change: it commits with it, and a failure fails it.
   */
  tx?: Prisma.TransactionClient,
) {
  const data: Prisma.TeamActivityUncheckedCreateInput = {
    teamId,
    eventType,
    targetType,
    actorUserId: actorUserId ?? null,
    targetId: targetId ?? null,
    ...(metadata !== undefined ? { metadata } : {}),
  };
  if (tx) {
    await tx.teamActivity.create({ data });
    return;
  }
  try {
    await prisma.teamActivity.create({ data });
  } catch (err) {
    console.error("Failed to log team activity:", err);
  }
}

async function requireAuthAndLegal(req: FastifyRequest, reply: FastifyReply) {
  await requireAuth(req, reply);
  if (reply.sent) return;
  await requireLegalAcceptance(req, reply);
}

/** The owner of record holding a current OWNER membership (members audit ROLE-06). */
async function isWorkspaceOwnerOfRecord(
  req: FastifyRequest | undefined,
  teamId: string,
  userId: string,
): Promise<boolean> {
  const team = await prisma.team.findUnique({ where: { id: teamId }, select: { ownerUserId: true } });
  if (!team || team.ownerUserId !== userId) return false;
  const actor = req ? await getActorMembership(req, teamId, userId) : null;
  return actor?.role === prismaPkg.TeamRole.OWNER;
}

/** Activity metadata for a non-administrator: no address or phone fields. */
function withoutContactData(metadata: unknown): unknown {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return metadata;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(metadata as Record<string, unknown>)) {
    if (/email|phone|address/i.test(key)) continue;
    out[key] = value;
  }
  return out;
}

/** The transfer target failed re-validation inside the removal transaction. */
class InvalidTransferTargetError extends Error {}
/** Records reached the member being removed while the removal waited for its lock. */
class TransferTargetRequiredError extends Error {
  constructor(
    readonly ownedEvidence: number,
    readonly ownedCases: number,
  ) {
    super("transfer_target_required");
  }
}

function getRequestPath(req: FastifyRequest): string {
  const url = req.url || "";
  const qIndex = url.indexOf("?");
  return qIndex >= 0 ? url.slice(0, qIndex) : url;
}

// PHASE 11 §3 Batch C — every `auditTeamAction` call in this file operates
// on the tenancy `Team` model (resourceType is always "team"), so whenever
// a resourceId is present it IS the Workspace (teamId) subject — never
// fabricated, always the same id already being read/written by the
// handler. The few callers with no resourceId (e.g. "teams.list" across
// all of a user's workspaces, or a "teams.create" failure before any row
// exists) have no tenant subject yet, so those fall back to the PLATFORM
// arm of the facade.
//
// MEMBERS AUDIT AUD-01 / SEC-13 — NOT FIRE-AND-FORGET. Every call is awaited,
// so a response never leaves before its audit row is durable. With `db` (a
// mutation's transaction) the row commits or rolls back WITH the change, and
// a failure to write it fails the change. Without one — a refusal, a read —
// the action has already been decided; a failed write is then counted
// (`platform_audit_append_failed_total`) and logged with the request id,
// never silently dropped.
async function auditTeamAction(
  req: FastifyRequest,
  params: {
    userId: string | null;
    action: string;
    outcome?: "success" | "failure" | "blocked";
    severity?: "info" | "warning" | "critical";
    resourceId?: string | null;
    metadata?: Record<string, unknown>;
    previousState?: string | null;
    resultingState?: string | null;
    db?: unknown;
  }
): Promise<void> {
  const outcome =
    params.outcome === "blocked" ? "denied" : params.outcome === "failure" ? "error" : "success";
  const metadata = { ...(params.metadata ?? {}), severity: params.severity ?? "info" };
  try {
    if (params.resourceId) {
      await emitTenantAudit(
        {
          action: params.action,
          outcome,
          denialReason: outcome === "denied" ? params.action : undefined,
          sourceApp: "API",
          actorUserId: params.userId,
          workspaceId: params.resourceId,
          resourceType: "team",
          resourceId: params.resourceId,
          correlationId: req.id,
          previousState: params.previousState ?? null,
          resultingState: params.resultingState ?? null,
          metadata,
        },
        params.db as never,
      );
    } else {
      await emitPlatformAudit(
        {
          action: params.action,
          outcome,
          denialReason: outcome === "denied" ? params.action : undefined,
          sourceApp: "API",
          actorUserId: params.userId,
          resourceType: "team",
          resourceId: null,
          correlationId: req.id,
          metadata,
        },
        params.db as never,
      );
    }
  } catch (err) {
    if (params.db) throw err;
    bump("platform_audit_append_failed_total");
    req.log.error({ err, action: params.action, requestId: req.id }, "team_audit_append_failed");
  }
}

/**
 * WHETHER THE INVITATION EMAIL WENT OUT — its own audit row (third re-audit
 * B-N2).
 *
 * AUD-01 moved the `teams.invite_create` / `teams.invite_resend` rows into the
 * invitation's transaction, so no invitation commits without its row. That
 * row is written BEFORE delivery, and it has to be: the email carries a live
 * token, and sending it from inside a transaction that may still roll back
 * would put a working link in an inbox for an invitation that never existed.
 * Moving the audit back out to record `emailSent` would reopen AUD-01.
 *
 * So the two facts get two rows, each written when it is true:
 *   - the decision (`teams.invite_create` / `teams.invite_resend`) commits
 *     with the invitation, inside its transaction;
 *   - the delivery (`teams.invite_delivery`) is written after the send, with
 *     `emailSent`, the invitation id and which act triggered it, outcome
 *     `success` when the email was handed to the provider and `failure` (a
 *     warning) when it was not — provider unconfigured or the send threw.
 *
 * The delivery row is post-commit and best-effort by construction: the
 * invitation and the email already exist, so a failure to append it is
 * logged and counted (`platform_audit_append_failed_total`), never turned into
 * a failed response that would make the operator invite twice.
 */
async function auditInviteDelivery(
  req: FastifyRequest,
  params: {
    userId: string;
    teamId: string;
    inviteId: string;
    emailSent: boolean;
    trigger: "create" | "repeat_invite" | "resend";
  },
): Promise<void> {
  await auditTeamAction(req, {
    userId: params.userId,
    action: "teams.invite_delivery",
    outcome: params.emailSent ? "success" : "failure",
    severity: params.emailSent ? "info" : "warning",
    resourceId: params.teamId,
    metadata: { inviteId: params.inviteId, emailSent: params.emailSent, trigger: params.trigger },
  });
}

function fireTeamAnalyticsEvent(params: {
  eventType: string;
  userId: string;
  req: FastifyRequest;
  entityType?: string | null;
  entityId?: string | null;
  severity?: string | null;
  metadata?: Record<string, unknown>;
}) {
  void writeAnalyticsEvent({
    eventType: params.eventType,
    userId: params.userId,
    path: getRequestPath(params.req),
    entityType: params.entityType ?? "team",
    entityId: params.entityId ?? null,
    severity: params.severity ?? "info",
    metadata: params.metadata ?? {},
    req: params.req,
    skipSessionUpsert: true,
  }).catch(() => null);
}

/**
 * Refuse self-service workspace creation.
 *
 * BILLING PERSONAL/ORGANIZATION MODEL (2026-08-28) — this was a plan-derived
 * quota: `PlanCapabilities.maxOwnedWorkspaces`, resolved at the
 * PERSONAL_ACCOUNT subject, allowing 0 for FREE, 2 for PRO, 5 for TEAM and
 * 1000 for ENTERPRISE, then re-checked inside the creating transaction under a
 * per-owner advisory lock. The field is gone from the catalog, and the quota
 * with it.
 *
 * It is not that the number changed. There are exactly two product-facing
 * context kinds — PERSONAL and ORGANIZATION — and neither is acquired here. A
 * person has ONE Personal Workspace, and FREE → PRO → TEAM are tiers of that
 * same workspace; an Organization workspace is created by Enterprise
 * PROVISIONING against a signed contract, on a path that never called this.
 *
 * The decisive fact is what such a workspace could have become. Checkout now
 * has ONE subject and it is the person, so a workspace created here could
 * never be paid for: it would resolve FREE forever, and the shared-workspace
 * admission rule in `billing-enforcement` would refuse every piece of evidence
 * anyone tried to record in it. The route would return 201 for something
 * permanently unusable, which is worse than refusing.
 *
 * EXISTING Owned Workspaces are untouched — not archived, not downgraded, not
 * hidden. They keep whatever commercial state they hold, and this function
 * never had anything to say about them.
 */
async function assertUserCanCreateAnotherOwnedWorkspace(ownerUserId: string) {
  // Resolved for the error body only: the caller is told which plan they are
  // on, because "your plan does not include this" is otherwise unactionable.
  // Nothing branches on it — every self-service plan gets the same answer.
  const personalScope = (
    await resolveCommercialContext({ type: "PERSONAL_ACCOUNT", userId: ownerUserId })
  ).scope;

  const err: Error & {
    statusCode?: number;
    code?: string;
    details?: Record<string, unknown>;
  } = new Error(
    "Additional workspaces are not part of any plan. Your Personal Workspace is where PRO and TEAM apply.",
  );
  err.statusCode = 409;
  err.code = "WORKSPACE_CREATION_NOT_SELF_SERVICE";
  err.details = { plan: personalScope.plan };
  throw err;
}

/** B3A-F-008 — operator switch for the reopen step-up (OFF unless "true"). */
export const WORKSPACE_REOPEN_STEP_UP_FLAG = "WORKSPACE_REOPEN_STEP_UP_ENFORCED";

export async function teamsRoutes(app: FastifyInstance) {
  app.post("/v1/teams", { preHandler: requireAuthAndLegal }, async (req, reply) => {
    const body = CreateTeamBody.parse(req.body);
    const ownerUserId = getAuthUserId(req);

    try {
      // Always throws — the creation body below it was DELETED with the
      // allowance it enforced, rather than left unreachable. It built an
      // Organization, a governance membership and a Team inside one
      // transaction under an advisory lock; Enterprise provisioning already
      // has its own correct implementation of that shape, so nothing is lost
      // by removing this one, and a dead copy of a transaction is how the next
      // one gets rebuilt wrong.
      //
      // The audit/analytics writes that followed went with it: there is no
      // creation left to record, and the refusal is audited by the `blocked`
      // branch below, which was already the path every denial took.
      await assertUserCanCreateAnotherOwnedWorkspace(ownerUserId);

      // Unreachable. Fastify requires the handler to return a reply, and TS
      // cannot see that the line above never comes back.
      return reply.code(409).send({ code: "WORKSPACE_CREATION_NOT_SELF_SERVICE" });
    } catch (err) {
      const statusCode =
        typeof (err as { statusCode?: number })?.statusCode === "number"
          ? (err as { statusCode?: number }).statusCode!
          : 500;

      if (statusCode !== 500) {
        await auditTeamAction(req, {
          userId: ownerUserId,
          action: "teams.create",
          outcome: "blocked",
          severity: "warning",
          metadata: {
            name: body.name.trim(),
            reason:
              (err as { code?: string })?.code ?? "team_creation_not_allowed",
          },
        });

        return reply.code(statusCode).send({
          message: (err as Error).message || "Unable to create team",
          code: (err as { code?: string })?.code,
          details: (err as { details?: Record<string, unknown> })?.details,
        });
      }

      await auditTeamAction(req, {
        userId: ownerUserId,
        action: "teams.create",
        outcome: "failure",
        severity: "critical",
        metadata: {
          name: body.name.trim(),
          reason: "unexpected_error",
        },
      });

      throw err;
    }
  });

  app.get("/v1/teams", { preHandler: requireAuthAndLegal }, async (req, reply) => {
    const userId = getAuthUserId(req);

    // Members audit DOM-02 — only workspaces the caller can CURRENTLY operate
    // in (the canonical accessible-workspace authority). Any membership row
    // used to qualify, so a revoked or suspended member, or a member of a
    // closed workspace, kept seeing its name and counts — and the MFA recovery
    // picker preselected those rows.
    const teams = await prisma.team.findMany({
      where: { id: { in: await accessibleWorkspaceIdsFor(userId) } },
      include: {
        members: {
          where: { userId },
          select: { role: true },
        },
        _count: {
          select: {
            members: { where: { status: prismaPkg.TeamMemberStatus.ACTIVE } },
          },
        },
      },
      orderBy: { createdAt: "desc" },
    });

    const now = new Date();

    const items = await Promise.all(
      teams.map(async (team) => {
        const pendingInviteCount = await prisma.teamInvite.count({
          where: {
            teamId: team.id,
            acceptedAt: null,
            revokedAt: null,
            expiresAt: { gt: now },
          },
        });

        // WORKSPACE-SCOPE CONVERGENCE — the canonical scope is named INLINE in
        // the `where`, deliberately.
        //
        // The tenant-binding analyzer reads a query's `where` text to decide
        // whether the access is tenant-bound. It recognises the canonical
        // helpers by name (`CANONICAL_SCOPE_HELPERS` in
        // `capability-authority/tenant-binding.mjs`), so the call has to be
        // visible there. Hoisting it to a variable hides it, and this route
        // then reads as tenant-UNBOUND — a stricter query reported as a weaker
        // one, which is the false finding that instrument exists to avoid.
        // Members experience — only the Cases THIS caller can see; a count
        // that includes restricted Cases they are not on discloses that those
        // Cases exist (case-visibility.ts).
        const caseCount = await prisma.case.count({
          where: { AND: [await workspaceCaseWhere(team.id, prisma), caseVisibleToWhere(userId)] },
        });

        return {
          id: team.id,
          name: team.name,
          createdAt: team.createdAt,
          role: team.members[0]?.role ?? prismaPkg.TeamRole.VIEWER,
          memberCount: team._count.members,
          pendingInviteCount,
          caseCount,
        };
      })
    );

    await auditTeamAction(req, {
      userId,
      action: "teams.list",
      outcome: "success",
      metadata: { count: items.length },
    });

    // Phase 32.8 Foundation cleanup — emit BOTH `teams` and `items`
    // so legacy callers (that expected `items`) and current callers
    // (that expect `teams`) keep working. Authority resolution no
    // longer depends on this endpoint — the canonical envelope is
    // `/v1/platform/context`. This dual-key shape exists strictly to
    // remove the latent MEMBER-fallback regression where the legacy
    // `useActiveWorkspaceId` read `teams.items` against a `{teams}`
    // payload and got `undefined`. See
    // services/api/test/phase-32-8-foundation-cleanup.test.ts.
    // PRO-T1-01 / PRO-NA-02 — a CLOSED workspace leaves the list above (its
    // memberships, the owner's included, are revoked), which left its owner of
    // record no door back to Reopen. Additive: the workspaces this caller owns
    // of record that are closed now, with only what the reopen surface needs.
    // Same rule reopenClosedWorkspace authorizes on (Team.ownerUserId).
    const closedOwned = await prisma.team.findMany({
      where: { ownerUserId: userId, closedAtUtc: { not: null }, isPersonal: false },
      select: { id: true, name: true, closedAtUtc: true },
      orderBy: { closedAtUtc: "desc" },
      take: 50,
    });

    // PRO-T1-06 — ownership offers addressed to this person (additive), so the
    // recipient has a door to accept or decline.
    const ownershipOffers = (await listOwnershipOffersFor(userId)).map((o) => ({
      id: o.id,
      teamId: o.teamId,
      teamName: o.teamName,
      expiresAtUtc: o.expiresAtUtc,
    }));

    return reply.code(200).send({ teams: items, items, closedOwned, ownershipOffers });
  });

  app.get(
    "/v1/teams/:id",
    { preHandler: requireAuthAndLegal },
    async (req: FastifyRequest, reply) => {
      const teamId = z.string().uuid().parse((req.params as { id: string }).id);
      const userId = getAuthUserId(req);

      /**
       * A WORKSPACE DETAIL READ IS NOT A MEMBER EXPORT.
       *
       * This was `include: { members: true }` — every membership row of every
       * size of workspace, on every load of the page, followed by a user
       * lookup over all of them. An Enterprise workspace with a thousand
       * people therefore answered its own detail request with a thousand
       * memberships and a thousand users, and the browser rendered a list it
       * could not usefully show.
       *
       * The detail now carries a BOUNDED first page plus the true total, and
       * `GET /v1/teams/:id/members` is the paginated, searchable authority for
       * the rest. `memberCount` below stays the real count, taken from the
       * database rather than from the length of whatever was loaded — which is
       * the bug this shape would otherwise introduce.
       */
      const team = await prisma.team.findUnique({
        where: { id: teamId },
        include: {
          members: {
            orderBy: [{ role: "asc" }, { createdAt: "asc" }],
            take: WORKSPACE_MEMBER_PAGE_SIZE,
          },
        },
      });

      if (!team) {
        await auditTeamAction(req, {
          userId,
          action: "teams.view",
          outcome: "failure",
          severity: "warning",
          resourceId: teamId,
          metadata: { reason: "not_found" },
        });
        return reply.code(404).send({ code: "NOT_FOUND", message: "Workspace not found" });
      }

      // The actor may not be on the first page, so their authority is proven
      // directly rather than searched for in a bounded list — a page-shaped
      // authorization check would refuse the thousandth member their own
      // workspace.
      //
      // WCR-03 — this was a bare `findFirst({ teamId, userId })` with no
      // status test at all, which made the DETAIL read the weakest gate in the
      // file: a REVOKED member could still read the workspace, its seat state
      // and its member page. It now goes through the same canonical evaluator
      // as every other route here.
      const actorMembership = await getActorMembership(req, teamId, userId);
      if (!actorMembership) {
        await auditTeamAction(req, {
          userId,
          action: "teams.view",
          outcome: "blocked",
          severity: "warning",
          resourceId: teamId,
          metadata: { reason: "forbidden" },
        });
        // PHASE 12 — POINT 7 (2026-08-05). A workspace the caller is not a
        // member of answers exactly as a workspace that does not exist.
        //
        // This used to return 403 while a nonexistent id returned 404, which
        // makes the pair an existence oracle: an outsider walking ids learns
        // which ones are real workspaces, and workspace ids are not secrets —
        // they appear in URLs, deep links and shared references. The audit
        // record above still distinguishes the two cases, because the
        // OPERATOR should see the difference; the caller should not.
        return reply.code(404).send({ code: "NOT_FOUND", message: "Workspace not found" });
      }

      const userIds = team.members.map((m) => m.userId);
      const users = userIds.length
        ? await prisma.user.findMany({
            where: { id: { in: userIds } },
            select: {
              id: true,
              email: true,
              displayName: true,
            },
          })
        : [];

      const usersById = new Map(users.map((u) => [u.id, u]));
      const now = new Date();

      // Members audit MEM-03 — a revoked invitation is not pending.
      const pendingInviteCount = await prisma.teamInvite.count({
        where: {
          teamId,
          acceptedAt: null,
          revokedAt: null,
          expiresAt: { gt: now },
        },
      });

      const workspaceMemberTotal = await prisma.teamMember.count({
        where: { teamId },
      });
      // Members audit MEM-02 — "Active members" counted every row, suspended
      // and removed included, while the seat figure counted ACTIVE only, so
      // the two KPIs disagreed the moment anyone was suspended. One count per
      // state, from the server.
      const statusCounts = await prisma.teamMember.groupBy({
        by: ["status"],
        where: { teamId },
        _count: { _all: true },
      });
      const countOf = (status: prismaPkg.TeamMemberStatus) =>
        statusCounts.find((r) => r.status === status)?._count._all ?? 0;

      /*
       * MEMBERS EXPERIENCE (2026-10-27) — TWO CASE FIGURES, EACH WITH ONE MEANING.
       *
       * "Cases in this workspace" counted every Case row, restricted ones the
       * caller is not on included and every lifecycle state included, beside a
       * link reading "Open Cases". The count disclosed that restricted Cases
       * exist, and the label promised a subset the number was not.
       *
       *   caseCount      Cases this caller can see, any status.
       *   openCaseCount  the same, still being worked: OPEN, INVESTIGATING or
       *                  ON_HOLD — not RESOLVED, CLOSED or ARCHIVED.
       *
       * Both apply `caseVisibleToWhere`, the rule the Cases list applies.
       */
      const [caseCount, openCaseCount] = await Promise.all([
        prisma.case.count({
          where: { AND: [await workspaceCaseWhere(teamId, prisma), caseVisibleToWhere(userId)] },
        }),
        prisma.case.count({
          where: {
            AND: [
              await workspaceCaseWhere(teamId, prisma),
              caseVisibleToWhere(userId),
              { status: { in: [...OPEN_CASE_STATUSES] } },
            ],
          },
        }),
      ]);
      /*
       * THE COLLABORATION TEAM ALLOWANCE, from the one commercial projection.
       *
       * Members & Access showed "Seats available: No limit — capacity is set
       * per Collaboration Team": true (PRO and TEAM have no Workspace-wide
       * ceiling) and useless. What a PRO or TEAM owner can grow is the number
       * of Teams and the people in each, so the page shows active Teams
       * against the plan's or contract's limit — the figures
       * `resolveCollaborationEntitlement` computes for the create gate. A
       * failed read is `null`, rendered as unknown, never as zero.
       */
      const collaborationTeams = await resolveCollaborationEntitlement(teamId, {
        canViewAllTeams: false,
      })
        .then((e) => ({
          featureIncluded: e.featureIncluded,
          active: e.collaborationTeams.used,
          limit: e.collaborationTeams.limit,
          limitSource: e.collaborationTeams.source,
          membersPerTeam: e.collaborationTeamMembers.limit,
        }))
        .catch(() => null);

      // §9.7 — explicit WORKSPACE subject (existing-workspace seat display).
      // COMMERCIAL TRUTH CLOSURE (2026-09-08) — the effective plan this route
      // presents comes from here and nowhere else. It was already being
      // computed and thrown away, while the response carried the raw column
      // instead; `workspaceScope.plan` below is that resolved value.
      const workspaceScope = (
        await resolveCommercialContext({ type: "WORKSPACE", teamId, requesterUserId: userId })
      ).scope;
      const workspaceUsage = await getWorkspaceUsage(workspaceScope);
      const effectiveSeatLimit = workspaceUsage.seatLimit;

      await auditTeamAction(req, {
        userId,
        action: "teams.view",
        outcome: "success",
        resourceId: teamId,
      });

      fireTeamAnalyticsEvent({
        eventType: "team_viewed",
        userId,
        req,
        entityId: teamId,
      });

      return reply.code(200).send({
        id: team.id,
        name: team.name,
        ownerUserId: team.ownerUserId,
        billingOwnerUserId: team.billingOwnerUserId,
        legalName: team.legalName,
        address: team.address,
        logoUrl: team.logoUrl,
        timezone: team.timezone,
        legalEmail: team.legalEmail,
        retentionPolicy: team.retentionPolicy,
        /**
         * COMMERCIAL STATE IS ADMINISTRATIVE DATA.
         *
         * `billingPlan`, `billingStatus`, `includedSeats` and `overSeatLimit`
         * were returned to every member, so a VIEWER — a read-only role —
         * received the workspace's plan, its payment status and its contracted
         * seat count. None of those are needed to read a workspace, and a
         * payment problem is not something a workspace's readers are entitled
         * to learn.
         *
         * They are also RAW COLUMNS, and a raw column is not the effective
         * plan: on a PERSONAL workspace `billingPlan` is meaningless (the
         * subject is the owner's entitlement) and `includedSeats` is 0 unless
         * Enterprise provisioning wrote it. `stats.seat*` below carries the
         * resolved truth for everyone.
         *
         * COMMERCIAL TRUTH CLOSURE (2026-09-08) — the effective plan the
         * client renders is projected ONCE, below, and ungated. It is NOT
         * repeated inside this block: the value would be identical
         * (`commercial.plan` IS `commercial.scope.plan`), and a key written
         * twice in one object literal is a key whose gate does not hold — the
         * later spread simply wins. The raw columns are RETAINED for
         * administrators — provisioning and support genuinely read them — and
         * the privacy decision is unchanged: none of this reaches a VIEWER.
         */
        ...(hasRole(actorMembership.role, prismaPkg.TeamRole.ADMIN)
          ? {
              billingPlan: team.billingPlan,
              billingStatus: team.billingStatus,
              includedSeats: team.includedSeats,
              overSeatLimit: team.overSeatLimit,
            }
          : {}),
        /**
         * THE EFFECTIVE PLAN — RESOLVED, AND FOR EVERYONE WHO CAN READ THE
         * WORKSPACE.
         *
         * The console displayed a plan for this workspace and had nothing
         * truthful to build it from. It read `effectivePlan ?? billingPlan`
         * and defaulted to `"FREE"`: `effectivePlan` was never projected by
         * any route, and `billingPlan` is the ADMIN-only raw column the block
         * above explains is NOT the effective plan. So a MEMBER or VIEWER on a
         * PRO workspace was shown "FREE" — a manufactured commercial claim,
         * stated with the same confidence as a real one.
         *
         * `workspaceScope` is already resolved a few lines above for the seat
         * figures, by `resolveCommercialContext` — the canonical authority,
         * contract-first for Enterprise. Projecting its plan costs nothing and
         * introduces no second resolver. The field name matches the precedent
         * in `evidence.routes.ts` (`effectivePlan: scope.plan`).
         *
         * NOT ADMIN-GATED, deliberately, and this is the one judgement here:
         * the plan NAME is the label a workspace already shows its members in
         * the switcher and the platform envelope. What stays gated is the
         * commercial detail beside it — payment status, contracted seats,
         * over-limit state — none of which appears here.
         */
        effectivePlan: workspaceScope.plan,
        currentUserRole: actorMembership.role,
        canManageMembers: hasRole(actorMembership.role, prismaPkg.TeamRole.ADMIN),
        // PHASE 12 POINT 4 STEP 1 — OWNER-level workspace authority, projected
        // so the web console never re-derives it from a role string. Mirrors
        // the `actor.role !== TeamRole.OWNER` gate on DELETE /v1/teams/:id and
        // the workspace-closure routes; those gates remain the enforcement
        // point on every direct API call.
        canManageWorkspace:
          actorMembership.role === prismaPkg.TeamRole.OWNER && team.ownerUserId === userId,
        // How this Workspace is allowed to end — the server's answer, from the
        // one lifecycle authority. Clients render it; they never derive it.
        lifecycle: resolveWorkspaceLifecyclePolicy(
          resolveWorkspaceKind({
            teamLoaded: true,
            workspaceKind: team.workspaceKind,
            isPersonal: team.isPersonal,
            billingPlan: team.billingPlan,
          }),
        ),
        stats: {
          memberCount: countOf(prismaPkg.TeamMemberStatus.ACTIVE),
          memberCounts: {
            active: countOf(prismaPkg.TeamMemberStatus.ACTIVE),
            suspended: countOf(prismaPkg.TeamMemberStatus.SUSPENDED),
            removed: countOf(prismaPkg.TeamMemberStatus.REVOKED),
            // ACTIVE non-owner members in no active Collaboration Team yet.
            unassigned: await prisma.teamMember.count({
              where: {
                teamId,
                status: prismaPkg.TeamMemberStatus.ACTIVE,
                userId: { not: team.ownerUserId },
                user: { collaborationTeamMemberships: { none: placingGroupMembershipWhere(teamId) } },
              },
            }),
          },
          pendingInviteCount,
          caseCount,
          openCaseCount,
          collaborationTeams,
          seatLimit: effectiveSeatLimit,
          seatUsed: workspaceUsage.teamMemberCount,
          // `null` = no workspace-wide ceiling (members audit ENT-04).
          seatAvailable:
            effectiveSeatLimit === null
              ? null
              : Math.max(0, effectiveSeatLimit - workspaceUsage.teamMemberCount),
          storageUsedBytes: workspaceUsage.storageBytesUsed.toString(),
          storageLimitBytes: workspaceUsage.storageBytesLimit.toString(),
          storageRemainingBytes: workspaceUsage.storageBytesRemaining.toString(),
          storageUsedLabel: workspaceUsage.storageLabel,
          storageLimitLabel: workspaceUsage.storageLimitLabel,
          storageRemainingLabel: workspaceUsage.storageRemainingLabel,
          storageUsageRatio: workspaceUsage.storageUsageRatio,
        },
        // A BOUNDED first page. `memberPage` says so out loud, so a client
        // cannot mistake it for the whole set the way the old shape invited.
        memberPage: {
          total: workspaceMemberTotal,
          returned: team.members.length,
          hasMore: workspaceMemberTotal > team.members.length,
          endpoint: `/v1/teams/${teamId}/members`,
        },
        // D45 — the embedded first page follows the SAME contact rule as
        // `GET /v1/teams/:id/members` (WCR-16): addresses only for ADMIN+,
        // and a label never falls back to one. Otherwise any VIEWER read the
        // first fifty colleagues' addresses here while the paged route withheld
        // them.
        members: team.members.map((member) => {
          const user = usersById.get(member.userId);
          const canSeeContact = hasRole(actorMembership.role, prismaPkg.TeamRole.ADMIN);
          return {
            id: member.id,
            userId: member.userId,
            role: member.role,
            // PRO-T1-09 — additive: a removed or suspended row is not a current member.
            status: member.status,
            createdAt: member.createdAt,
            user: user
              ? {
                  id: user.id,
                  email: canSeeContact ? user.email ?? undefined : undefined,
                  displayName: user.displayName ?? undefined,
                }
              : undefined,
            label:
              user?.displayName ||
              (canSeeContact ? user?.email : null) ||
              "Workspace member",
          };
        }),
      });
    }
  );

  // ---------------------------------------------------------------------------
  // GET /v1/teams/:id/members — WORKSPACE PEOPLE, paginated and searched by the
  // database.
  //
  // The detail read above carries a bounded first page. This is where the rest
  // of a large workspace's people come from: keyset pagination on a stable
  // order, a search the DATABASE applies, and a status filter — so a thousand
  // -person workspace is read a page at a time rather than in one response
  // nobody can render.
  //
  // Searching in the browser over a fully-loaded list is the shape this
  // replaces. It cannot work: the list has to be complete for the search to be
  // right, and completeness is the thing that does not scale.
  // ---------------------------------------------------------------------------
  app.get(
    "/v1/teams/:id/members",
    { preHandler: requireAuthAndLegal },
    async (req: FastifyRequest, reply) => {
      const teamId = z.string().uuid().parse((req.params as { id: string }).id);
      const userId = getAuthUserId(req);

      const actor = await getActorMembership(req, teamId, userId);
      if (!actor) return reply.code(404).send({ code: "NOT_FOUND", message: "Workspace not found" });

      /**
       * WCR-16 (2026-09-07) — LEAST PRIVILEGE, APPLIED TO THE LARGER CONTAINER.
       *
       * This returned every member's address to any member, and built `label`
       * by falling back to the address, so masking one without the other would
       * have achieved nothing. Meanwhile the COLLABORATION surface — which
       * holds fewer people — had already been tightened to release an address
       * only to someone holding `team.member.invite`.
       *
       * The stricter rule was applied to the smaller container and not to the
       * bigger one. A VIEWER on a thousand-person Enterprise workspace could
       * enumerate every colleague's address from a list endpoint.
       *
       * `identity.member.invite` is the workspace-level equivalent of the
       * predicate the group surface uses: the people who bring others into the
       * workspace are the people who need to see how to reach them. It is
       * OWNER/ADMIN only.
       */
      const canSeeContact = hasRole(actor.role, prismaPkg.TeamRole.ADMIN);

      // D45 — the query is VALIDATED, not cast. `status` went straight into a
      // Prisma enum filter and `cursor` straight into a uuid primary-key
      // cursor, so `?status=bogus` or `?cursor=abc` reached the database and
      // came back as a 500. Both are now a bounded 400. `limit` keeps its
      // long-standing clamp (a bad limit was never an error).
      const parsedQuery = WorkspaceMembersQuery.safeParse(req.query ?? {});
      if (!parsedQuery.success) {
        return reply.code(400).send({
          error: {
            code: "INVALID_QUERY",
            message: "The member list filter is not valid.",
          },
        });
      }
      const q = parsedQuery.data;
      const search = (q.q ?? "").trim();
      const limit = Math.min(
        Math.max(Number.parseInt(q.limit ?? "", 10) || WORKSPACE_MEMBER_PAGE_SIZE, 1),
        WORKSPACE_MEMBER_PAGE_MAX,
      );

      // A cursor is a member id of THIS workspace. Anything else — a row that
      // does not exist, or one in another workspace — is a malformed cursor,
      // not an empty page.
      if (q.cursor) {
        const cursorRow = await prisma.teamMember.findFirst({
          where: { id: q.cursor, teamId },
          select: { id: true },
        });
        if (!cursorRow) {
          return reply.code(400).send({
            error: {
              code: "INVALID_CURSOR",
              message: "The member list cursor is not valid.",
            },
          });
        }
      }

      // D46 — `eligible=ownership_transfer` is the transfer picker's filter,
      // expressed by the server so the picker can search and page through
      // EVERY eligible member instead of the first 50 the detail read embeds.
      // It mirrors the transfer command's own rule
      // (transferWorkspaceOwnerRoles: an ACTIVE member who is not the owner).
      let excludeUserId: string | null = null;
      let status: prismaPkg.TeamMemberStatus | null =
        q.status && q.status !== "ALL" ? q.status : null;
      if (q.eligible === "ownership_transfer") {
        const team = await prisma.team.findUnique({
          where: { id: teamId },
          select: { ownerUserId: true },
        });
        excludeUserId = team?.ownerUserId ?? null;
        status = prismaPkg.TeamMemberStatus.ACTIVE;
      }

      // The search is over the USER, so it is expressed as a relation filter
      // and executed by PostgreSQL — not by loading people and filtering them
      // here, which is the same unbounded read wearing a different hat.
      //
      // D45 — the search honours the same contact rule as the projection. A
      // caller who may not see addresses may not SEARCH by them either: an
      // address match is an oracle ("is alice@x a member, and which row is
      // she?") that releases exactly what `canSeeContact` withholds.
      const where: prismaPkg.Prisma.TeamMemberWhereInput = {
        teamId,
        ...(status ? { status } : {}),
        ...(excludeUserId ? { userId: { not: excludeUserId } } : {}),
        ...(search
          ? {
              user: {
                OR: [
                  { displayName: { contains: search, mode: "insensitive" } },
                  ...(canSeeContact
                    ? [{ email: { contains: search, mode: "insensitive" } } as const]
                    : []),
                ],
              },
            }
          : {}),
      };

      // Members audit MEM-04 — the OWNER heads the roster, then administrators,
      // members and viewers, each oldest first. Ordered by join date alone, the
      // owner of a transferred workspace could sit beyond the first page.
      // `id` keeps the order total, so the cursor stays stable.
      const rows = await prisma.teamMember.findMany({
        where,
        orderBy: [{ role: "asc" }, { createdAt: "asc" }, { id: "asc" }],
        take: limit + 1,
        ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
        include: {
          user: { select: { id: true, email: true, displayName: true } },
        },
      });

      const page = rows.slice(0, limit);
      const nextCursor = rows.length > limit ? page[page.length - 1].id : null;

      /*
       * PLACEMENT (owner decision 2026-10-25). An ACTIVE member who is in no
       * active Collaboration Team yet is UNASSIGNED, and the surface must say
       * so: they hold no restricted case access and receive no work until they
       * are placed. Only the fact is projected — never WHICH group, so private
       * group membership is not disclosed.
       */
      const ownerOfRecord = await prisma.team.findUnique({ where: { id: teamId }, select: { ownerUserId: true } });
      const placed = await placedUserIds({
        workspaceId: teamId,
        ownerUserId: ownerOfRecord?.ownerUserId ?? "",
        userIds: page.filter((m) => m.status === prismaPkg.TeamMemberStatus.ACTIVE).map((m) => m.userId),
      });

      return reply.code(200).send({
        members: page.map((member) => ({
          id: member.id,
          userId: member.userId,
          role: member.role,
          status: member.status,
          createdAt: member.createdAt,
          placement:
            member.status !== prismaPkg.TeamMemberStatus.ACTIVE
              ? null
              : member.userId === ownerOfRecord?.ownerUserId
                ? "OWNER"
                : placed.has(member.userId)
                  ? "PLACED"
                  : "UNASSIGNED",
          // A label must never fall back to an address: doing so releases the
          // contact detail through the display field after the contact field
          // has been withheld. "Workspace member" is the same honest fallback
          // `safeDisplayName` uses on the collaboration surface.
          label:
            member.user?.displayName ||
            (canSeeContact ? member.user?.email : null) ||
            "Workspace member",
          user: member.user
            ? {
                id: member.user.id,
                email: canSeeContact ? member.user.email ?? undefined : undefined,
                displayName: member.user.displayName ?? undefined,
              }
            : undefined,
        })),
        nextCursor,
        total: await prisma.teamMember.count({ where }),
      });
    },
  );

  app.get(
    "/v1/teams/:id/cases",
    { preHandler: requireAuthAndLegal },
    async (req: FastifyRequest, reply) => {
      const teamId = z.string().uuid().parse((req.params as { id: string }).id);
      const userId = getAuthUserId(req);

      const actor = await getActorMembership(req, teamId, userId);
      if (!actor) {
        await auditTeamAction(req, {
          userId,
          action: "teams.cases_list",
          outcome: "blocked",
          severity: "warning",
          resourceId: teamId,
          metadata: { reason: "forbidden" },
        });
        return reply.code(403).send({ code: "FORBIDDEN", message: "Forbidden" });
      }

      const items = await prisma.case.findMany({
        where: { AND: [await workspaceCaseWhere(teamId, prisma), caseVisibleToWhere(userId)] },
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          name: true,
          createdAt: true,
          ownerUserId: true,
          teamId: true,
        },
      });

      await auditTeamAction(req, {
        userId,
        action: "teams.cases_list",
        outcome: "success",
        resourceId: teamId,
        metadata: { count: items.length },
      });

      return reply.code(200).send({ items });
    }
  );

  app.get(
    "/v1/teams/:id/invites",
    { preHandler: requireAuthAndLegal },
    async (req: FastifyRequest, reply) => {
      const teamId = z.string().uuid().parse((req.params as { id: string }).id);
      const userId = getAuthUserId(req);

      const actor = await getActorMembership(req, teamId, userId);
      if (!actor || !hasRole(actor.role, prismaPkg.TeamRole.ADMIN)) {
        await auditTeamAction(req, {
          userId,
          action: "teams.invites_list",
          outcome: "blocked",
          severity: "warning",
          resourceId: teamId,
          metadata: { reason: "forbidden" },
        });
        return reply.code(403).send({ code: "FORBIDDEN", message: "Forbidden" });
      }

      /**
       * SELECT WHAT THE PROJECTION NEEDS — AND NOTHING ELSE.
       *
       * This had no `select`, so Prisma asked for every scalar on the model:
       * `token_hash`, and the retired raw `token` alongside it. The schema
       * states of that column that NOTHING READS IT — the whole justification
       * for keeping it through the Release-A rollback window — and an
       * unselected `findMany` reading up to 200 rows made that untrue. Live
       * workspace credentials were being lifted out of the table on every
       * listing, for a response that projects neither of them.
       *
       * The nine fields below are exactly `projectInvitation`'s input. The two
       * sibling readers of this table (the workspace-admin roster and the
       * platform-admin detail) already select explicitly; this one was the
       * outlier.
       */
      // Members audit INV-05 — an EXPIRED invitation is still open: it was
      // never accepted or withdrawn, and it still holds its address (a new
      // invitation to it is the resend path). Hiding it made the panel say
      // "nothing outstanding" while the address could not be invited. It is
      // listed with its status (EXPIRED), and Resend renews it.
      const invites = await prisma.teamInvite.findMany({
        where: {
          teamId,
          acceptedAt: null,
          revokedAt: null,
        },
        orderBy: { createdAt: "desc" },
        take: 200,
        select: {
          id: true,
          email: true,
          role: true,
          createdAt: true,
          expiresAt: true,
          acceptedAt: true,
          revokedAt: true,
          lastResentAt: true,
          resendCount: true,
        },
      });

      await auditTeamAction(req, {
        userId,
        action: "teams.invites_list",
        outcome: "success",
        resourceId: teamId,
        metadata: { count: invites.length },
      });

      return reply.code(200).send({
        invites: invites.map((invite) => projectInvitation(invite)),
      });
    }
  );

  app.patch(
    "/v1/teams/:id",
    { preHandler: requireAuthAndLegal },
    async (req: FastifyRequest, reply) => {
      const teamId = z.string().uuid().parse((req.params as { id: string }).id);
      const body = UpdateTeamBody.parse(req.body);
      const userId = getAuthUserId(req);

      const actor = await getActorMembership(req, teamId, userId);
      if (!actor || !hasRole(actor.role, prismaPkg.TeamRole.ADMIN)) {
        await auditTeamAction(req, {
          userId,
          action: "teams.update",
          outcome: "blocked",
          severity: "warning",
          resourceId: teamId,
          metadata: { reason: "forbidden" },
        });
        return reply.code(403).send({ code: "FORBIDDEN", message: "Forbidden" });
      }

      // RETENTION IS GOVERNANCE, NOT PROFILE (members audit ROLE-05). Any ADMIN
      // could rewrite the workspace retention policy through this profile
      // route, with no step-up and no activity row. Retention is changed only
      // through the governed retention authority.
      if (body.retentionPolicy !== undefined) {
        await auditTeamAction(req, {
          userId,
          action: "teams.update",
          outcome: "blocked",
          severity: "warning",
          resourceId: teamId,
          metadata: { reason: "RETENTION_POLICY_GOVERNED" },
        });
        return sendBusinessRefusal(req, reply, 403, {
          code: "RETENTION_POLICY_GOVERNED",
          message: "Retention is managed under Governance → Retention, not in workspace profile settings.",
          nextAction: "OPEN_GOVERNANCE_RETENTION",
        });
      }

      // WORKSPACE IDENTITY NEEDS A FRESH STEP-UP (members audit ROLE-05). The
      // legal contact address and the logo are printed on reports and verification
      // material as the workspace's identity, so changing them is a sensitive
      // act, not profile housekeeping: an ADMIN must confirm it is them. The
      // challenge is bound to this workspace. (Name, address, timezone stay
      // ordinary profile edits.)
      if (body.legalEmail != null || body.logoUrl != null) {
        const identityStepUp = await requireStepUpForSensitiveAction({
          req,
          reply,
          teamId,
          userId,
          purpose: "WORKSPACE_IDENTITY_UPDATE",
          resourceKind: "workspace_identity",
          resourceId: teamId,
        });
        if (identityStepUp.sent) return;
      }

      // One transaction (members audit AUD-01): the change, the workspace
      // trail row recording WHICH fields changed (ROLE-05 / MEM-04) and the
      // audit row commit together or not at all.
      const updated = await prisma.$transaction(async (tx) => {
        const row = await tx.team.update({
          where: { id: teamId },
          data: {
            name: body.name?.trim() ?? undefined,
            legalName: body.legalName ?? undefined,
            address: body.address ?? undefined,
            logoUrl: body.logoUrl ?? undefined,
            timezone: body.timezone ?? undefined,
            legalEmail: body.legalEmail ? normalizeEmail(body.legalEmail) : undefined,
          },
        });
        await createActivity(
          teamId,
          "workspace_updated",
          "team",
          userId,
          teamId,
          { updatedFields: Object.keys(body) },
          tx,
        );
        await auditTeamAction(req, {
          userId,
          action: "teams.update",
          outcome: "success",
          resourceId: teamId,
          metadata: {
            updatedFields: Object.keys(body),
          },
          db: tx,
        });
        return row;
      });

      fireTeamAnalyticsEvent({
        eventType: "team_updated",
        userId,
        req,
        entityId: teamId,
        metadata: { updatedFields: Object.keys(body) },
      });

      return reply.code(200).send(updated);
    }
  );

  /**
   * DELETE /v1/teams/:id — NO WORKSPACE KIND HAS A SELF-SERVICE HARD DELETE.
   *
   * This route used to physically delete any Workspace whose OWNER asked —
   * Personal and Organization Workspaces included — outside the closure
   * lifecycle, without a transaction, behind a legal-hold read that failed
   * open, cascading ~60 tables (holds, the lifecycle ledger, closure history,
   * SSO/SCIM, Collaboration Teams). A Personal Workspace deleted that way was
   * silently re-created with a new id on the next request.
   *
   * It now makes ZERO mutations, for every caller and every kind, and answers
   * the path that does end the Workspace (`resolveWorkspaceLifecyclePolicy`):
   *
   *   PERSONAL      409 WORKSPACE_KIND_NOT_DELETABLE → CLOSE_ACCOUNT
   *   ORGANIZATION  409 WORKSPACE_KIND_NOT_DELETABLE → ORGANIZATION_OFFBOARDING
   *   OWNED         409 WORKSPACE_CLOSURE_REQUIRED   → REQUEST_WORKSPACE_CLOSURE
   *
   * The route is kept (rather than removed) so old clients receive a typed,
   * explained refusal instead of a 404. Any future physical purge is an
   * operator tool that runs after closure, under retention and legal hold.
   */
  app.delete(
    "/v1/teams/:id",
    { preHandler: requireAuthAndLegal },
    async (req: FastifyRequest, reply) => {
      const teamId = z.string().uuid().parse((req.params as { id: string }).id);
      const userId = getAuthUserId(req);

      if (!(await isWorkspaceOwnerOfRecord(req, teamId, userId))) {
        await auditTeamAction(req, {
          userId,
          action: "teams.delete",
          outcome: "blocked",
          severity: "warning",
          resourceId: teamId,
          metadata: { reason: WORKSPACE_LIFECYCLE_ERROR_CODES.OWNER_REQUIRED },
        });
        return sendBusinessRefusal(req, reply, 403, {
          code: "WORKSPACE_OWNER_REQUIRED",
          message: "Only the workspace owner can change this workspace's lifecycle.",
        });
      }

      const team = await prisma.team.findUnique({
        where: { id: teamId },
        select: { workspaceKind: true, isPersonal: true, billingPlan: true, closedAtUtc: true },
      });
      const policy = resolveWorkspaceLifecyclePolicy(
        team
          ? resolveWorkspaceKind({
              teamLoaded: true,
              workspaceKind: team.workspaceKind,
              isPersonal: team.isPersonal,
              billingPlan: team.billingPlan,
            })
          : null,
      );
      const state = team?.closedAtUtc ? "CLOSED" : "ACTIVE";
      const audit = (reason: string) =>
        auditTeamAction(req, {
          userId,
          action: "teams.delete",
          outcome: "blocked",
          severity: "info",
          resourceId: teamId,
          metadata: { reason, workspaceKind: policy.kind, nextAction: policy.nextAction },
        });

      // Each refusal is written out with its literal code, so the code-coverage
      // guard (apps/web error-code-registry) sees exactly what this route emits.
      if (policy.closable) {
        await audit(WORKSPACE_LIFECYCLE_ERROR_CODES.CLOSURE_REQUIRED);
        return sendBusinessRefusal(req, reply, 409, {
          code: "WORKSPACE_CLOSURE_REQUIRED",
          message:
            "Workspaces aren't deleted. Request a closure instead: it archives access after a cancellation window, and evidence stays governed by retention and legal hold.",
          state,
          nextAction: policy.nextAction,
        });
      }
      await audit(WORKSPACE_LIFECYCLE_ERROR_CODES.KIND_NOT_DELETABLE);
      return sendBusinessRefusal(req, reply, 409, {
        code: "WORKSPACE_KIND_NOT_DELETABLE",
        message:
          policy.kind === "PERSONAL"
            ? "A Personal Workspace can't be deleted. It closes only when you close your account."
            : policy.kind === "ORGANIZATION"
              ? "An Organization Workspace can't be deleted. It ends only through your organization's offboarding."
              : "This workspace can't be deleted. Contact support if you need help.",
        state,
        nextAction: policy.nextAction,
      });
    },
  );

  app.post(
    "/v1/teams/:id/invites",
    { preHandler: requireAuthAndLegal },
    async (req: FastifyRequest, reply) => {
      const teamId = z.string().uuid().parse((req.params as { id: string }).id);
      const body = InviteBody.parse(req.body);
      const userId = getAuthUserId(req);
      const email = normalizeEmail(body.email);

      const actor = await getActorMembership(req, teamId, userId);
      if (!actor || !hasRole(actor.role, prismaPkg.TeamRole.ADMIN)) {
        await auditTeamAction(req, {
          userId,
          action: "teams.invite_create",
          outcome: "blocked",
          severity: "warning",
          resourceId: teamId,
          metadata: { reason: "forbidden", email },
        });
        return reply.code(403).send({ code: "FORBIDDEN", message: "Forbidden" });
      }

      /**
       * ROLE CEILING — an invitation cannot hand out authority the inviter
       * does not hold, and never hands out OWNER.
       *
       * `InviteBody.role` is the full `TeamRole` enum, so an ADMIN could send
       * `{"role":"OWNER"}` and mint a workspace owner. The only thing standing
       * in the way was the web console's `INVITE_ROLE_OPTIONS` array, which
       * omits OWNER — a dropdown is not an authorization boundary.
       *
       * OWNER is refused outright rather than ceiling-checked: ownership moves
       * by TRANSFER, through `POST /v1/teams/:id/transfer-ownership`, which is
       * gated on `Team.ownerUserId` and requires step-up. An invitation is not
       * that.
       */
      const invitedRole = body.role ?? prismaPkg.TeamRole.MEMBER;
      if (invitedRole === prismaPkg.TeamRole.OWNER) {
        await auditTeamAction(req, {
          userId,
          action: "teams.invite_create",
          outcome: "blocked",
          severity: "warning",
          resourceId: teamId,
          metadata: { reason: "role_transition_to_owner_forbidden", email },
        });
        return reply
          .code(403)
          .send({ error: { code: "role_transition_to_owner_forbidden" } });
      }
      // PRO-T1-04 — the SAME ceiling as a role change (rbac.service): an
      // OWNER may invite up to ADMIN; an ADMIN only below its own rank. The
      // looser `rank >=` rule let an ADMIN mint ADMINs by invitation.
      if (!mayGrantWorkspaceRole(actor.role, invitedRole)) {
        await auditTeamAction(req, {
          userId,
          action: "teams.invite_create",
          outcome: "blocked",
          severity: "warning",
          resourceId: teamId,
          metadata: { reason: "role_above_inviter_authority", email },
        });
        return reply
          .code(403)
          .send({ error: { code: "role_above_inviter_authority" } });
      }

      /**
       * THE COMMERCIAL DECISION BELONGS TO THE INVITATION AUTHORITY.
       *
       * This used to answer the eligibility question here, with a 409 and a
       * bare message, before the service was reached — and it asked only
       * whether the plan allows a shared workspace at all. The service now
       * owns the whole allowance: eligibility (402
       * WORKSPACE_INVITES_NOT_INCLUDED), the pending ceiling (409
       * WORKSPACE_INVITE_LIMIT_REACHED) and the daily rate (429
       * WORKSPACE_INVITE_RATE_LIMIT_REACHED), each carrying the plan and the
       * numbers so the surface can say which ceiling was hit.
       *
       * Keeping a second, coarser copy of the first of those three here would
       * mean two answers to one question, and the coarse one would win by
       * running first — which is how a caller ends up being told "not
       * supported" when the true answer is "you have ten waiting".
       *
       * Creation is still NOT blocked by a full workspace: a pending
       * invitation consumes no seat, and the seat is claimed at acceptance.
       *
       * The scope is still resolved, because the audit trail and the
       * analytics event below record which plan the decision was made under.
       */
      // §9.7 — explicit WORKSPACE subject (existing-workspace capability check).
      const scope = (await resolveCommercialContext({ type: "WORKSPACE", teamId, requesterUserId: userId })).scope;

      /**
       * WCR-18 (2026-09-07) — AN EXPIRED INVITATION MUST NOT WEDGE AN ADDRESS.
       *
       * This required `expiresAt > now`, so an EXPIRED row fell straight past
       * the resend branch into creation — where the partial unique index
       * `team_invites_pending_email_uniq` (which excludes accepted and revoked
       * rows, but NOT expired ones) raised P2002 and the service answered
       * "There is already a pending invitation for that address. Resend or
       * revoke it instead."
       *
       * Every part of that was a dead end. The invitation was not pending; the
       * UI's resend path was never reached, because the route had already
       * decided there was nothing to resend; and revoking first works but
       * nothing said so. Re-inviting somebody whose link simply lapsed was
       * impossible through the product.
       *
       * The expiry filter is dropped here rather than changed in the index.
       * Widening the index to exclude expired rows would let a workspace
       * accumulate unlimited expired invitations for one address, each a real
       * row with a real audit trail. Adopting the existing row is better on
       * both counts: `resendWorkspaceInvitation` ROTATES the token and extends
       * the window, so the lapsed link dies as the new one is issued, and the
       * resend counter records that the address was chased — which is exactly
       * what happened.
       */
      /*
       * SELECT ONLY THE ID — the one field this read actually uses.
       *
       * It had no `select`, so Prisma asked for every scalar on the model:
       * `token_hash`, `revoked_by_user_id`, `accepted_by_user_id`,
       * `last_resent_at`, `resend_count` AND the retired raw `token`, none of
       * which is read here. The row is used for exactly one thing — its id,
       * handed to `resendWorkspaceInvitation` below.
       *
       * The sibling listing was narrowed for the same reason; this writer was
       * missed. Beyond the credential hygiene, a projection naming columns the
       * statement does not need is a column the statement can fail on: against
       * a database still missing Release A (`20280501000000`) this read is one
       * of the places that cannot be planned at all, and the request answers
       * 503 SCHEMA_NOT_READY.
       *
       * `revokedAt` stays in the WHERE. It is load-bearing — a revoked
       * invitation must not be adopted and resent — so narrowing the
       * projection reduces the failure surface without pretending the
       * migration is optional. Release A is still required for invitations to
       * work; see the deployment note in the migration plan.
       */
      let existingPendingInvite = await prisma.teamInvite.findFirst({
        where: {
          teamId,
          email,
          acceptedAt: null,
          revokedAt: null,
        },
        orderBy: { createdAt: "desc" },
        select: { id: true, role: true, expiresAt: true },
      });

      /*
       * AN EXPIRED INVITATION IS NOT "ALREADY PENDING" (members ledger M13).
       *
       * The partial unique index keeps a lapsed row in the way of a new one,
       * so a re-invite at a different role was refused as "already pending"
       * for a link nobody could use any more. A lapsed invitation at another
       * role is superseded — closed, conditionally, so a concurrent resend
       * that revived it wins — and the new role is invited fresh. One at the
       * same role is still resent below, which rotates and extends it.
       */
      if (
        existingPendingInvite &&
        existingPendingInvite.role !== invitedRole &&
        existingPendingInvite.expiresAt.getTime() <= Date.now()
      ) {
        const superseded = await prisma.teamInvite.updateMany({
          where: {
            id: existingPendingInvite.id,
            acceptedAt: null,
            revokedAt: null,
            expiresAt: { lte: new Date() },
          },
          data: { revokedAt: new Date() },
        });
        if (superseded.count === 1) {
          await auditTeamAction(req, {
            userId,
            action: "teams.invite_revoke",
            outcome: "success",
            resourceId: teamId,
            metadata: { inviteId: existingPendingInvite.id, reason: "EXPIRED_SUPERSEDED_BY_REINVITE" },
          });
          existingPendingInvite = null;
        }
      }

      // Members audit INV-03 — a repeat invitation at a DIFFERENT role used to
      // resend the pending one at its old role and report success, so the
      // role the operator chose was silently dropped. It is refused, with the
      // role that is pending, and the operator decides.
      if (existingPendingInvite && existingPendingInvite.role !== invitedRole) {
        await auditTeamAction(req, {
          userId,
          action: "teams.invite_create",
          outcome: "blocked",
          severity: "info",
          resourceId: teamId,
          metadata: { reason: "INVITE_PENDING_WITH_DIFFERENT_ROLE", inviteId: existingPendingInvite.id },
        });
        return sendBusinessRefusal(req, reply, 409, {
          code: "INVITE_PENDING_WITH_DIFFERENT_ROLE",
          message:
            "An invitation to this address is already pending with a different role. Revoke it and invite again to change the role.",
          state: existingPendingInvite.role,
          nextAction: "REVOKE_AND_REINVITE",
        });
      }

      if (existingPendingInvite) {
        /**
         * A REPEAT INVITE IS A RESEND, AND A RESEND ROTATES THE TOKEN.
         *
         * This used to re-send the SAME stored token and hand the whole invite
         * row — token included — back in the response. Rotation is the point:
         * an operator repeats an invitation because the first link did not
         * arrive or went somewhere it should not have, and leaving the old one
         * valid fixes the delivery without fixing the exposure.
         */
        let resent;
        try {
          resent = await resendWorkspaceInvitation({
            workspaceId: teamId,
            inviteId: existingPendingInvite.id,
            actorUserId: userId,
            // The resend's audit row commits with it (members re-audit AUD-01).
            auditTx: (tx, invite) =>
              auditTeamAction(req, {
                userId,
                action: "teams.invite_resend",
                outcome: "success",
                resourceId: teamId,
                metadata: { email, inviteId: invite.id, resendCount: invite.resendCount },
                db: tx,
              }),
          });
        } catch (err) {
          if (err instanceof WorkspaceInvitationError) {
            return reply
              .code(err.httpStatus)
              .send({ error: { code: err.code }, message: err.message });
          }
          throw err;
        }
        const emailSent = await deliverWorkspaceInvite({
          teamId,
          email,
          rawToken: resent.rawToken,
          log: req.log,
        });
        await auditInviteDelivery(req, {
          userId,
          teamId,
          inviteId: resent.invite.id,
          emailSent,
          trigger: "repeat_invite",
        });
        return reply.code(200).send({
          invite: resent.invite,
          emailSent,
          existing: true,
          message: emailSent
            ? "Existing invitation resent successfully"
            : "Existing invitation renewed, but the email could not be delivered",
        });
      }

      const usersWithEmail = await prisma.user.findMany({
        where: { email },
        select: { id: true },
      });

      if (usersWithEmail.length === 1) {
        const existingMember = await prisma.teamMember.findUnique({
          where: {
            teamId_userId: {
              teamId,
              userId: usersWithEmail[0].id,
            },
          },
        });

        // Removal is a REVOKED state, not a deleted row (members audit
        // MEM-01), so a REVOKED person may be invited again — that is a
        // deliberate re-add. ACTIVE is already a member; SUSPENDED is reinstated
        // through the governed restore, never by a fresh invitation.
        if (existingMember && existingMember.status !== prismaPkg.TeamMemberStatus.REVOKED) {
          await auditTeamAction(req, {
            userId,
            action: "teams.invite_create",
            outcome: "blocked",
            severity: "warning",
            resourceId: teamId,
            metadata: { reason: "already_member", memberStatus: existingMember.status },
          });

          return existingMember.status === prismaPkg.TeamMemberStatus.SUSPENDED
            ? sendBusinessRefusal(req, reply, 409, {
                code: "MEMBERSHIP_SUSPENDED",
                message: "That person's membership is suspended. Reinstate it instead of inviting them again.",
                state: "SUSPENDED",
                nextAction: "RESTORE_MEMBER",
              })
            : sendBusinessRefusal(req, reply, 409, {
                code: "ALREADY_WORKSPACE_MEMBER",
                message: "That person is already a member of this workspace.",
                state: "ACTIVE",
              });
        }
      }

      /**
       * WCR-01 (2026-09-07) — THE SECOND SEAT AUTHORITY IS GONE.
       *
       * A `QUOTA_USERS` gate stood here, ahead of the canonical invitation
       * authority, and it decided the same commercial question with a
       * different number. Its subject was the packaging engine's ProductLine
       * package; no purchase path writes one, so every self-serve workspace
       * resolved the unprovisioned default of THREE — and the counter it
       * compared against was `EntitlementUsage` for the current CALENDAR
       * MONTH, incremented per invitation and never decremented on revoke,
       * decline or expiry.
       *
       * So a TEAM workspace that had bought ten seats could invite three
       * people in a month and then received `403 QUOTA_EXCEEDED` — a denial
       * shape no surface maps, naming an entitlement no customer was ever
       * sold. It ran FIRST, so it won.
       *
       * The 2026-08-27 pass removed `QUOTA_EVIDENCE_COUNT` and
       * `QUOTA_STORAGE_BYTES` from that engine for exactly this reason and
       * recorded the rule: the packaging engine keeps only the FEATURE and
       * non-commercial LIMIT entitlements it is actually the authority for.
       * `QUOTA_USERS` was the same defect and survived the sweep. It is now
       * deleted from the key vocabulary as well as from this call site, so it
       * cannot be re-granted or re-read.
       *
       * The four questions it blurred stay separate and each keeps its one
       * authority, all of them reached through `createWorkspaceInvitation`
       * below:
       *
       *   seat capacity      — `resolveWorkspaceSeatState` (claimed at ACCEPT,
       *                        under a per-workspace advisory lock);
       *   pending ceiling    — `resolveWorkspaceInvitationAllowance.maxPending`;
       *   invitation velocity— `resolveWorkspaceInvitationAllowance.maxPer24h`,
       *                        an abuse rail, deliberately NOT a commercial
       *                        promise;
       *   group ceiling      — decided by `assertCanCreateCollaborationTeam`
       *                        in the collaboration billing guards, over a
       *                        different container entirely. This file must
       *                        not so much as name that field: the guard is
       *                        the only place it is read, and
       *                        `billing-commercial-correctness` pins that.
       *
       * Creation is still not blocked by a full workspace: a pending
       * invitation consumes no seat, and the seat is claimed at acceptance.
       */

      let created;
      try {
        created = await createWorkspaceInvitation({
          workspaceId: teamId,
          email,
          role: invitedRole,
          invitedByUserId: userId,
          // The invitation's audit row commits with it (members re-audit
          // AUD-01): no invitation exists without its row. Delivery happens
          // after the commit; its outcome is the `teams.invite_delivery` row
          // written below (third re-audit B-N2).
          auditTx: (tx, invite) =>
            auditTeamAction(req, {
              userId,
              action: "teams.invite_create",
              outcome: "success",
              resourceId: teamId,
              metadata: { inviteId: invite.id, email, role: invite.role, plan: scope.plan },
              db: tx,
            }),
        });
      } catch (err) {
        if (err instanceof WorkspaceInvitationError) {
          await auditTeamAction(req, {
            userId,
            action: "teams.invite_create",
            outcome: "blocked",
            severity: "warning",
            resourceId: teamId,
            metadata: { reason: err.code, email },
          });
          return reply
            .code(err.httpStatus)
            .send({ error: { code: err.code }, message: err.message });
        }
        throw err;
      }
      const invite = created.invite;
      const emailSent = await deliverWorkspaceInvite({
        teamId,
        email,
        rawToken: created.rawToken,
        log: req.log,
      });
      await auditInviteDelivery(req, {
        userId,
        teamId,
        inviteId: invite.id,
        emailSent,
        trigger: "create",
      });

      await createActivity(teamId, "invite_created", "invite", userId, invite.id, {
        email,
        role: invite.role,
      });

      fireTeamAnalyticsEvent({
        eventType: "team_invite_created",
        userId,
        req,
        entityId: teamId,
        metadata: { email, role: invite.role, plan: scope.plan },
      });

      // No token and no link. The raw value went into the email and nowhere
      // else; a list or a create response that carries it turns every operator
      // with API access into a holder of live workspace credentials.
      return reply.code(201).send({
        invite,
        emailSent,
        existing: false,
        message: emailSent
          ? "Invitation sent successfully"
          : "Invitation created, but the email could not be delivered",
      });
    }
  );

  app.delete(
    "/v1/teams/:id/invites/:inviteId",
    { preHandler: requireAuthAndLegal },
    async (req: FastifyRequest, reply) => {
      const params = req.params as { id: string; inviteId: string };
      const teamId = z.string().uuid().parse(params.id);
      const inviteId = z.string().uuid().parse(params.inviteId);
      const userId = getAuthUserId(req);

      const actor = await getActorMembership(req, teamId, userId);
      if (!actor || !hasRole(actor.role, prismaPkg.TeamRole.ADMIN)) {
        await auditTeamAction(req, {
          userId,
          action: "teams.invite_delete",
          outcome: "blocked",
          severity: "warning",
          resourceId: teamId,
          metadata: { reason: "forbidden", inviteId },
        });
        return reply.code(403).send({ code: "FORBIDDEN", message: "Forbidden" });
      }

      /**
       * REVOKE, DO NOT DELETE.
       *
       * This used to `prisma.teamInvite.delete(...)`. On an evidence platform,
       * "we invited this person to the workspace and then withdrew it" is a
       * fact about who was offered access, and deleting the row is the one
       * thing that makes it unanswerable. The invitation now transitions to a
       * revoked STATE, its token is rotated to an unmatchable value so the
       * outstanding link stops working immediately, and the record remains.
       */
      let revoked;
      try {
        revoked = await revokeWorkspaceInvitation({
          workspaceId: teamId,
          inviteId,
          actorUserId: userId,
          // The revocation's audit row commits with it (members re-audit AUD-01).
          auditTx: (tx, invite) =>
            auditTeamAction(req, {
              userId,
              action: "teams.invite_revoke",
              outcome: "success",
              resourceId: teamId,
              metadata: { inviteId, email: invite.email },
              db: tx,
            }),
        });
      } catch (err) {
        if (err instanceof WorkspaceInvitationError) {
          await auditTeamAction(req, {
            userId,
            action: "teams.invite_revoke",
            outcome: "failure",
            severity: "warning",
            resourceId: teamId,
            metadata: { reason: err.code, inviteId },
          });
          return reply
            .code(err.httpStatus)
            .send({ error: { code: err.code }, message: err.message });
        }
        throw err;
      }

      await createActivity(teamId, "invite_revoked", "invite", userId, inviteId, {
        email: revoked.email,
      });

      return reply.code(200).send({ invite: revoked });
    }
  );

  app.patch(
    "/v1/teams/:id/members/:memberId",
    { preHandler: requireAuthAndLegal },
    async (req: FastifyRequest, reply) => {
      const params = req.params as { id: string; memberId: string };
      const teamId = z.string().uuid().parse(params.id);
      const memberId = z.string().uuid().parse(params.memberId);
      const body = UpdateMemberBody.parse(req.body);
      const userId = getAuthUserId(req);

      const actor = await getActorMembership(req, teamId, userId);
      if (!actor || !hasRole(actor.role, prismaPkg.TeamRole.ADMIN)) {
        await auditTeamAction(req, {
          userId,
          action: "teams.member_update",
          outcome: "blocked",
          severity: "warning",
          resourceId: teamId,
          metadata: { reason: "forbidden", memberId },
        });
        return reply.code(403).send({ code: "FORBIDDEN", message: "Forbidden" });
      }

      const target = await getTeamMemberByMemberId(teamId, memberId);

      if (!target) {
        await auditTeamAction(req, {
          userId,
          action: "teams.member_update",
          outcome: "failure",
          severity: "warning",
          resourceId: teamId,
          metadata: { reason: "member_not_found", memberId },
        });
        return reply.code(404).send({ code: "NOT_FOUND", message: "Member not found" });
      }

      // THE SAME GATES AS SECURITY CENTER (members audit ROLE-01). A SCIM/SSO
      // identity is read-only here, and a role change needs a fresh step-up —
      // exactly what /v1/identity/members/:id/role demands for the same command.
      if (await denyIfManagedIdentity(reply, target.userId, req)) return;
      // A request that can only be refused is refused BEFORE a step-up is asked for.
      try {
        await preflightMemberMutation({ teamId, teamMemberId: target.id, actorUserId: userId, newRole: body.role });
      } catch (err) {
        if (err instanceof RbacError) {
          await auditTeamAction(req, {
            userId,
            action: "teams.member_update",
            outcome: "blocked",
            severity: "warning",
            resourceId: teamId,
            metadata: { reason: err.code, memberId },
          });
        }
        if (sendRbacRefusal(reply, err, req)) return;
        throw err;
      }
      // IDENT-019 — a quarantined session keeps reads; this is refused.
      if ((await refuseIfSessionQuarantined({ req, reply, teamId: teamId, userId: userId, action: "MEMBER_ROLE_CHANGE" })).refused) return;
      const roleStepUp = await requireStepUpForSensitiveAction({
        req,
        reply,
        teamId,
        userId,
        purpose: "MEMBER_ROLE_CHANGE",
        resourceKind: "team_member",
        resourceId: target.id,
      });
      if (roleStepUp.sent) return;

      /**
       * THE CANONICAL ROLE-TRANSITION AUTHORITY, NOT A SECOND ONE.
       *
       * This handler used to call `updateWorkspaceMembershipRole` — a bare
       * `teamMember.update` — after checking only that the ACTOR was ADMIN+
       * and that the TARGET was not already OWNER. It therefore permitted the
       * three things `identity/rbac.service.ts:changeMemberRole` exists to
       * refuse:
       *
       *   - acting on yourself, so an ADMIN could PATCH their own member row
       *     with `{"role":"OWNER"}` and become OWNER in one unprivileged call;
       *   - granting OWNER at all, which is an ownership TRANSFER and has its
       *     own step-up-protected route;
       *   - demoting the last administrator, leaving a workspace nobody can
       *     administer.
       *
       * That service was written with all three guards, atomically, and had
       * ZERO importers — the correct implementation existed and no route
       * reached it. Wiring it here deletes the second authority rather than
       * teaching this route to repeat its predicates.
       */
      try {
        await changeWorkspaceMemberRole(
          {
            teamId,
            teamMemberId: target.id,
            actorUserId: userId,
            newRole: body.role,
            correlationId: req.id,
            ipAddress: req.ip ?? null,
            userAgent:
              typeof req.headers["user-agent"] === "string"
                ? req.headers["user-agent"]
                : null,
          },
          prisma,
        );
      } catch (err) {
        if (err instanceof RbacError) {
          await auditTeamAction(req, {
            userId,
            action: "teams.member_update",
            outcome: "blocked",
            severity: "warning",
            resourceId: teamId,
            metadata: { reason: err.code, memberId },
          });
        }
        if (sendRbacRefusal(reply, err, req)) return;
        throw err;
      }
      const updated = { ...target, role: body.role };

      // Before AND after (members audit AUD-03): the trail says what changed.
      await createActivity(teamId, "member_role_changed", "member", userId, target.userId, {
        fromRole: target.role,
        role: body.role,
      });

      await auditTeamAction(req, {
        userId,
        action: "teams.member_update",
        outcome: "success",
        resourceId: teamId,
        previousState: target.role,
        resultingState: body.role,
        metadata: { memberId: target.id, userId: target.userId, fromRole: target.role, role: body.role },
      });

      fireTeamAnalyticsEvent({
        eventType: "team_member_role_changed",
        userId,
        req,
        entityId: teamId,
        metadata: { memberId: target.id, userId: target.userId, role: body.role },
      });

      return reply.code(200).send({ member: updated });
    }
  );

  /**
   * GET /v1/teams/:id/members/:memberId/access — WHY THIS PERSON HAS ACCESS
   * (members audit ACC-11). Optional ?caseId= or ?evidenceId= explains one
   * record. ADMIN+ only, and only for a record the ASKING administrator can
   * open themself — otherwise the record is concealed exactly like a missing
   * one, so the projection never becomes a way to learn what a restricted
   * case contains or that it exists.
   */
  app.get(
    "/v1/teams/:id/members/:memberId/access",
    { preHandler: requireAuthAndLegal },
    async (req: FastifyRequest, reply) => {
      const params = req.params as { id: string; memberId: string };
      const teamId = z.string().uuid().parse(params.id);
      const memberId = z.string().uuid().parse(params.memberId);
      const query = z
        .object({
          caseId: z.string().uuid().optional(),
          evidenceId: z.string().uuid().optional(),
        })
        .parse(req.query ?? {});
      const userId = getAuthUserId(req);

      const actor = await getActorMembership(req, teamId, userId);
      if (!actor || !hasRole(actor.role, prismaPkg.TeamRole.ADMIN)) {
        return reply.code(403).send({ code: "FORBIDDEN", message: "Forbidden" });
      }
      const target = await getTeamMemberByMemberId(teamId, memberId);
      if (!target) {
        return reply.code(404).send({ code: "NOT_FOUND", message: "Member not found" });
      }
      if (query.caseId) {
        const own = await resolveCaseRecordAccess({ userId, caseId: query.caseId });
        const inWorkspace = await prisma.case.count({ where: { id: query.caseId, teamId } });
        if (!own.allowed || inWorkspace === 0) return reply.code(404).send({ code: "CASE_NOT_FOUND", message: "Case not found" });
      }
      if (query.evidenceId) {
        const own = await resolveEvidenceRecordAccess({
          userId,
          evidenceId: query.evidenceId,
          permission: "evidence.read",
        });
        const inWorkspace = await prisma.evidence.count({ where: { id: query.evidenceId, teamId } });
        if (!own.allowed || inWorkspace === 0) return reply.code(404).send({ code: "EVIDENCE_NOT_FOUND", message: "Evidence not found" });
      }
      const explanation = await explainMemberAccess({
        teamId,
        subjectUserId: target.userId,
        caseId: query.caseId ?? null,
        evidenceId: query.evidenceId ?? null,
      });
      if (!explanation) return reply.code(404).send({ code: "NOT_FOUND", message: "Member not found" });
      return reply.code(200).send({ memberId: target.id, explanation });
    },
  );

  // Phase 2.1 — pre-removal impact query.
  //
  // Before Phase 2.1 the DELETE endpoint deleted a `TeamMember` row
  // without checking what records the user still owned inside the
  // team. That silently orphaned evidence + cases (custody breaks,
  // bulk queries skip the rows). The audit flagged this as the top
  // P0 enterprise blocker.
  //
  // This endpoint returns the impact counts so the UI can show the
  // operator exactly what will be left behind and (when non-zero)
  // require a transfer target before the destructive DELETE call.
  //
  // ADMIN+ only (mirrors the DELETE gate). VIEWER / MEMBER probes
  // return 403 with no enumeration.
  app.get(
    "/v1/teams/:id/members/:memberId/removal-impact",
    { preHandler: requireAuthAndLegal },
    async (req: FastifyRequest, reply) => {
      const params = req.params as { id: string; memberId: string };
      const teamId = z.string().uuid().parse(params.id);
      const memberId = z.string().uuid().parse(params.memberId);
      const userId = getAuthUserId(req);

      const actor = await getActorMembership(req, teamId, userId);
      if (!actor || !hasRole(actor.role, prismaPkg.TeamRole.ADMIN)) {
        return reply.code(403).send({ code: "FORBIDDEN", message: "Forbidden" });
      }

      const target = await getTeamMemberByMemberId(teamId, memberId);
      if (!target) {
        return reply.code(404).send({ code: "NOT_FOUND", message: "Member not found" });
      }
      const targetUserId = target.userId;

      // PRO-T1-03 — the SAME ownership predicate the removal enforces (trashed
      // evidence included). The preview used `deletedAt: null`, so a member
      // owning only trashed records read "no transfer needed" and the removal
      // then answered TRANSFER_TARGET_REQUIRED with no selector to satisfy it.
      // Team remediation T-101 (MEM-06) — the dialog states everything the
      // removal releases, counted with the release's OWN predicates
      // (`countWorkHeldBy` = `releaseWorkHeldByTx`'s selectors; the case
      // access rows and case assignments `endStandingReach` ends). It used to
      // count case assignments only, as "Open assignments", while the removal
      // also unassigned the member's reviews and escalations.
      const [{ ownedEvidence, ownedCases }, openAssignments, heldWork, restrictedCaseGrants] = await Promise.all([
        countRecordsMemberStillOwns(teamId, targetUserId, prisma),
        prisma.caseAssignment.count({
          where: {
            assignedToUserId: targetUserId,
            status: "ACTIVE",
            case: { teamId },
          },
        }).catch(() => 0),
        countWorkHeldBy(prisma, { teamId, userIds: [targetUserId] }),
        prisma.caseAccess.count({ where: { userId: targetUserId, case: { teamId } } }),
      ]);

      const requiresTransfer = ownedEvidence > 0 || ownedCases > 0;

      // Eligible transfer targets: every other ADMIN+ member in the
      // same team. We use ADMIN+ rather than MEMBER+ so that an
      // ownership transfer never lands records in the lap of a
      // member who could themselves be removed soon. The frontend
      // surfaces this list to the operator.
      const eligibleTargetsRaw = await prisma.teamMember.findMany({
        where: {
          teamId,
          status: "ACTIVE",
          userId: { not: targetUserId },
          role: { in: [prismaPkg.TeamRole.OWNER, prismaPkg.TeamRole.ADMIN] },
        },
        select: {
          id: true,
          role: true,
          user: { select: { id: true, email: true, displayName: true } },
        },
      });
      const eligibleTargets = eligibleTargetsRaw.map((m) => ({
        memberId: m.id,
        userId: m.user.id,
        // Email shown only to ADMIN+ requester (already gated above).
        email: m.user.email,
        displayName: m.user.displayName,
        role: m.role,
      }));

      return reply.code(200).send({
        member: {
          memberId: target.id,
          userId: target.userId,
          role: target.role,
        },
        impact: {
          ownedEvidence,
          ownedCases,
          /** Kept for older clients: ACTIVE case assignments (also `caseAssignments`). */
          openAssignments,
          caseAssignments: openAssignments,
          heldReviews: heldWork.reviewWorkflows,
          heldReviewsInProgress: heldWork.reviewsInProgress,
          heldEscalations: heldWork.escalations,
          restrictedCaseGrants,
          heldWork,
          requiresTransfer,
        },
        eligibleTransferTargets: eligibleTargets,
      });
    },
  );

  /**
   * GET /v1/teams/:id/members/:memberId/role-change-impact?role=VIEWER — Team
   * remediation T-099. What changing this member's role to `role` would do to
   * the work they hold, with the predicates the change itself applies
   * (`previewWorkBeyondRole` = `releaseWorkBeyondRoleTx`): below the reviewer
   * floor their held reviews, escalations and other work are released, and
   * case assignments the new role cannot exercise are ended. Read-only.
   * ADMIN+ only, as the role change.
   */
  app.get(
    "/v1/teams/:id/members/:memberId/role-change-impact",
    { preHandler: requireAuthAndLegal },
    async (req: FastifyRequest, reply) => {
      const params = req.params as { id: string; memberId: string };
      const teamId = z.string().uuid().parse(params.id);
      const memberId = z.string().uuid().parse(params.memberId);
      const query = z
        .object({ role: z.enum(["ADMIN", "MEMBER", "VIEWER"]) })
        .safeParse(req.query ?? {});
      if (!query.success) {
        return reply.code(400).send({ code: "VALIDATION_ERROR", message: "A target role (ADMIN, MEMBER or VIEWER) is required." });
      }
      const userId = getAuthUserId(req);
      const actor = await getActorMembership(req, teamId, userId);
      if (!actor || !hasRole(actor.role, prismaPkg.TeamRole.ADMIN)) {
        return reply.code(403).send({ code: "FORBIDDEN", message: "Forbidden" });
      }
      const target = await getTeamMemberByMemberId(teamId, memberId);
      if (!target) {
        return reply.code(404).send({ code: "NOT_FOUND", message: "Member not found" });
      }
      const impact = await previewWorkBeyondRole(prisma, {
        teamId,
        userId: target.userId,
        newRole: query.data.role,
      });
      return reply.code(200).send({
        member: { memberId: target.id, userId: target.userId, role: target.role },
        newRole: query.data.role,
        impact: {
          releasesHeldWork: impact.releasesHeldWork,
          heldReviews: impact.heldWork.reviewWorkflows,
          heldReviewsInProgress: impact.heldWork.reviewsInProgress,
          heldEscalations: impact.heldWork.escalations,
          heldWork: impact.heldWork,
          caseAssignmentsEnded: impact.caseAssignmentsEnded,
        },
      });
    },
  );

  app.delete(
    "/v1/teams/:id/members/:memberId",
    { preHandler: requireAuthAndLegal },
    async (req: FastifyRequest, reply) => {
      const params = req.params as { id: string; memberId: string };
      const teamId = z.string().uuid().parse(params.id);
      const memberId = z.string().uuid().parse(params.memberId);
      const userId = getAuthUserId(req);

      // Phase 2.1 — optional body to perform ownership transfer in
      // the same atomic operation. Keeps backward compatibility: a
      // member with zero owned records can still be removed with a
      // bodyless DELETE (the existing flow).
      const removalBodySchema = z
        .object({
          transferToUserId: z.string().uuid().optional(),
          // Members audit SEC-08 — keep the member's live share links and
          // external-review grants working by moving them to the workspace
          // owner. Without it they end with the membership.
          transferShareGrantsToOwner: z.boolean().optional(),
        })
        .optional();
      const parsedBody = removalBodySchema.safeParse(req.body ?? {});
      const transferToUserId = parsedBody.success
        ? parsedBody.data?.transferToUserId ?? null
        : null;
      const transferShareGrantsToOwner = parsedBody.success
        ? parsedBody.data?.transferShareGrantsToOwner === true
        : false;

      const actor = await getActorMembership(req, teamId, userId);
      if (!actor || !hasRole(actor.role, prismaPkg.TeamRole.ADMIN)) {
        await auditTeamAction(req, {
          userId,
          action: "teams.member_delete",
          outcome: "blocked",
          severity: "warning",
          resourceId: teamId,
          metadata: { reason: "forbidden", memberId },
        });
        return reply.code(403).send({ code: "FORBIDDEN", message: "Forbidden" });
      }

      // B3A-F-007 (free-audit 0ea0) — THE EXEMPTION COVERS THE REVOCATION, NOT
      // WHAT RIDES WITH IT. This route is legal-gate exempt (REVOCATION) so an
      // administrator with stale terms can always take access away. A removal
      // that also TRANSFERS the member's records or share grants is a
      // substantive write (custody events, ownership, live links), and A1-06
      // asks current terms for those: refused 428 here, before anything moves.
      if (
        (transferToUserId || transferShareGrantsToOwner) &&
        (await refuseWithoutCurrentLegalAcceptance(req, reply, userId))
      ) {
        return;
      }

      const target = await getTeamMemberByMemberId(teamId, memberId);

      if (!target) {
        await auditTeamAction(req, {
          userId,
          action: "teams.member_delete",
          outcome: "failure",
          severity: "warning",
          resourceId: teamId,
          metadata: { reason: "member_not_found", memberId },
        });
        return reply.code(404).send({ code: "NOT_FOUND", message: "Member not found" });
      }

      if (target.role === prismaPkg.TeamRole.OWNER) {
        await auditTeamAction(req, {
          userId,
          action: "teams.member_delete",
          outcome: "blocked",
          severity: "warning",
          resourceId: teamId,
          metadata: { reason: "owner_cannot_be_removed", memberId },
        });
        return reply.code(400).send({ error: { code: "member_owner_immutable", requestId: req.id }, requestId: req.id });
      }

      // THE SAME GATES AS SECURITY CENTER (members audit ROLE-01): a SCIM/SSO
      // identity is read-only here, and removing access needs a fresh step-up.
      if (await denyIfManagedIdentity(reply, target.userId, req)) return;
      try {
        await preflightMemberMutation({ teamId, teamMemberId: target.id, actorUserId: userId });
      } catch (err) {
        if (err instanceof RbacError) {
          await auditTeamAction(req, {
            userId,
            action: "teams.member_delete",
            outcome: "blocked",
            severity: "warning",
            resourceId: teamId,
            metadata: { reason: err.code, memberId },
          });
        }
        if (sendRbacRefusal(reply, err, req)) return;
        throw err;
      }
      // IDENT-019 — a quarantined session keeps reads; this is refused.
      if ((await refuseIfSessionQuarantined({ req, reply, teamId: teamId, userId: userId, action: "MEMBER_REVOKE" })).refused) return;
      const removeStepUp = await requireStepUpForSensitiveAction({
        req,
        reply,
        teamId,
        userId,
        purpose: "MEMBER_REVOKE",
        resourceKind: "team_member",
        resourceId: target.id,
      });
      if (removeStepUp.sent) return;

      // Records the member owns in this workspace — TRASHED ones included
      // (members audit MEM-01): a trashed record left owned by a former member
      // stayed on their list after removal.
      const { ownedEvidence: ownedEvidenceCount, ownedCases: ownedCaseCount } =
        await countRecordsMemberStillOwns(teamId, target.userId, prisma);
      const hasOwnedRecords = ownedEvidenceCount > 0 || ownedCaseCount > 0;

      if (hasOwnedRecords && !transferToUserId) {
        await auditTeamAction(req, {
          userId,
          action: "teams.member_delete",
          outcome: "blocked",
          severity: "warning",
          resourceId: teamId,
          metadata: {
            reason: "owns_active_records",
            memberId,
            ownedEvidenceCount,
            ownedCaseCount,
          },
        });
        return reply.code(409).send({
          code: "TRANSFER_TARGET_REQUIRED",
          message:
            "This member still owns evidence or cases in this workspace. Choose who takes them over before removing the member.",
          impact: {
            ownedEvidence: ownedEvidenceCount,
            ownedCases: ownedCaseCount,
          },
          requestId: req.id,
        });
      }
      if (transferToUserId && transferToUserId === target.userId) {
        return reply.code(400).send({
          code: "INVALID_TRANSFER_TARGET",
          message: "Records can't be transferred to the member being removed.",
          requestId: req.id,
        });
      }

      // ONE TRANSACTION, STATE-BASED (members audit MEM-01 / ACC-08 / SEC-04).
      // Removal used to DELETE the membership row and leave behind the case
      // access-list entries, open case assignments and Collaboration Team
      // membership that kept reach alive. It is now the canonical REVOCATION:
      // the membership becomes REVOKED (history stays), its standing reach and
      // pending invitations end, its sessions are revoked, and the engine's
      // rank, self and last-administrator rules apply. The transfer target is
      // re-validated INSIDE the transaction, so a concurrent removal of the
      // target cannot leave records owned by a non-member.
      const noticeIds: string[] = [];
      try {
        await prisma.$transaction(async (tx) => {
          // AUD-0017 (TXP-022) — the workspace scope is resolved on this transaction's
          // connection (it was handed the module client while holding this one).
          // LOCKED RE-VALIDATION (members audit SEC-04). The removed member's
          // row and the transfer target's row are locked FOR UPDATE in one
          // statement, in id order (two removals naming each other cannot
          // deadlock). A concurrent revocation or suspension of the target
          // either committed first — the locked read returns the new status
          // and the transfer is refused — or waits for this transaction to
          // commit. A concurrent removal of the TARGET waits on its own row
          // here and then re-counts the records it now owns (below), so
          // records never end up owned by a person who is no longer an active
          // member.
          const lockedRows = await tx.$queryRaw<Array<{ user_id: string; role: string; status: string }>>`
            SELECT "user_id"::text AS "user_id", "role"::text AS "role", "status"::text AS "status"
              FROM "team_members"
             WHERE "team_id" = ${teamId}::uuid
               AND "user_id" IN (${target.userId}::uuid, ${transferToUserId ?? target.userId}::uuid)
             ORDER BY "id"
               FOR UPDATE`;
          if (transferToUserId) {
            const transferMember = lockedRows.find((r) => r.user_id === transferToUserId);
            if (
              !transferMember ||
              transferMember.status !== "ACTIVE" ||
              !hasRole(transferMember.role as prismaPkg.TeamRole, prismaPkg.TeamRole.ADMIN)
            ) {
              throw new InvalidTransferTargetError();
            }
          } else {
            // Records may have been handed TO this member by a removal that
            // committed while this one waited for the lock.
            const { ownedEvidence: lateEvidence, ownedCases: lateCases } =
              await countRecordsMemberStillOwns(teamId, target.userId, tx as never);
            if (lateEvidence > 0 || lateCases > 0) {
              throw new TransferTargetRequiredError(lateEvidence, lateCases);
            }
          }
          if (transferToUserId) {
            const evidenceWhere = {
              AND: [await workspaceEvidenceWhere(teamId, tx as never)],
              ownerUserId: target.userId,
              lifecycleState: { not: "DESTROYED" as const },
            };
            const moved = await tx.evidence.findMany({ where: evidenceWhere, select: { id: true } });
            await tx.evidence.updateMany({
              where: { id: { in: moved.map((e) => e.id) } },
              data: { ownerUserId: transferToUserId },
            });
            // RG-03 (PRO-WZ-01) — a held first-output release is decided for
            // the record's current actor: the departing member's hold passes
            // to the transfer target with the records.
            await tx.evidence.updateMany({
              where: { id: { in: moved.map((e) => e.id) }, outputsHeldActorUserId: target.userId },
              data: { outputsHeldActorUserId: transferToUserId },
            });
            // Members audit LIFE-17 — each moved record's chain says why its
            // owner changed, in the same transaction as the change.
            for (const e of moved) {
              await appendCustodyEventTx(tx, {
                evidenceId: e.id,
                eventType: prismaPkg.CustodyEventType.EVIDENCE_OWNERSHIP_TRANSFERRED,
                payload: {
                  fromUserId: target.userId,
                  toUserId: transferToUserId,
                  reason: "member_removed",
                  byUserId: userId,
                },
                ip: req.ip,
                userAgent: req.headers["user-agent"],
              });
            }
            await tx.case.updateMany({
              where: { AND: [await workspaceCaseWhere(teamId, tx as never)], ownerUserId: target.userId },
              data: { ownerUserId: transferToUserId },
            });
          }
          let sharesTransferred: { ownerShares: number; externalReview: number } | null = null;
          if (transferShareGrantsToOwner) {
            const workspace = await tx.team.findUniqueOrThrow({ where: { id: teamId }, select: { ownerUserId: true } });
            if (workspace.ownerUserId !== target.userId) {
              sharesTransferred = await transferCreatorShareGrantsToOwnerTx(tx, {
                teamId,
                fromUserId: target.userId,
                ownerUserId: workspace.ownerUserId,
              });
              await createActivity(teamId, "share_grants_transferred", "member", userId, target.userId, sharesTransferred, tx);
            }
          }
          await revokeWorkspaceMember(
            {
              teamId,
              teamMemberId: target.id,
              actorUserId: userId,
              reason: "removed_from_workspace",
              correlationId: req.id,
              noticeSink: noticeIds,
              ipAddress: req.ip ?? null,
              userAgent:
                typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"] : null,
            },
            tx as unknown as typeof prisma,
          );
          // The trail and the audit commit with the removal (members audit AUD-01).
          await createActivity(teamId, "member_removed", "member", userId, target.userId, undefined, tx);
          if (transferToUserId && hasOwnedRecords) {
            // Record the transfer as its own activity so the team audit
            // trail explains why ownership rows moved.
            await createActivity(teamId, "ownership_transferred", "member", userId, target.userId, undefined, tx);
          }
          await auditTeamAction(req, {
            userId,
            action: "teams.member_delete",
            outcome: "success",
            resourceId: teamId,
            previousState: target.status,
            resultingState: "REVOKED",
            metadata: {
              memberId: target.id,
              userId: target.userId,
              transferredToUserId: transferToUserId,
              ownedEvidenceCount,
              ownedCaseCount,
              shareGrantsTransferredToOwner: sharesTransferred,
            },
            db: tx,
          });
        });
      } catch (err) {
        if (err instanceof InvalidTransferTargetError) {
          return reply.code(400).send({
            code: "INVALID_TRANSFER_TARGET",
            message: "The person taking over the records must be an active owner or administrator of this workspace.",
            requestId: req.id,
          });
        }
        if (err instanceof TransferTargetRequiredError) {
          return reply.code(409).send({
            code: "TRANSFER_TARGET_REQUIRED",
            message:
              "This member still owns evidence or cases in this workspace. Choose who takes them over before removing the member.",
            impact: { ownedEvidence: err.ownedEvidence, ownedCases: err.ownedCases },
            requestId: req.id,
          });
        }
        if (err instanceof RbacError) {
          await auditTeamAction(req, {
            userId,
            action: "teams.member_delete",
            outcome: "blocked",
            severity: "warning",
            resourceId: teamId,
            metadata: { reason: err.code, memberId },
          });
        }
        if (sendRbacRefusal(reply, err, req)) return;
        throw err;
      }

      await dispatchEnqueuedEmailNotifications(noticeIds);
      await refreshTeamSeatState(teamId);

      fireTeamAnalyticsEvent({
        eventType: "team_member_removed",
        userId,
        req,
        entityId: teamId,
        metadata: {
          memberId: target.id,
          userId: target.userId,
          transferred: Boolean(transferToUserId && hasOwnedRecords),
          ownedEvidenceCount,
          ownedCaseCount,
        },
      });

      return reply.code(204).send();
    }
  );

  /**
   * POST /v1/teams/:id/leave — the caller ends their OWN membership
   * (members audit LIFE-15).
   *
   * MEMBER and VIEWER may always leave; an ADMIN may leave while another
   * ACTIVE OWNER or ADMIN remains; the OWNER cannot leave. Leaving is the
   * canonical revocation recorded as the member's own act: standing reach,
   * pending invitations and sessions in this workspace end with it. A step-up
   * is required, as for any action that ends access.
   */
  app.post(
    "/v1/teams/:id/leave",
    { preHandler: requireAuthAndLegal },
    async (req: FastifyRequest, reply) => {
      const teamId = z.string().uuid().parse((req.params as { id: string }).id);
      const userId = getAuthUserId(req);
      const actor = await getActorMembership(req, teamId, userId);
      if (!actor) {
        return sendBusinessRefusal(req, reply, 404, {
          code: "WORKSPACE_MEMBERSHIP_REQUIRED",
          message: "You are not an active member of this workspace.",
        });
      }
      if (await denyIfManagedIdentity(reply, userId, req)) return;
      // PRO-T1-18 — the removal rule applies to leaving too: records the
      // member still owns would otherwise stay owned by a non-member, and the
      // removal transfer flow can no longer reach a REVOKED membership.
      const stillOwned = await countRecordsMemberStillOwns(teamId, userId, prisma);
      if (actor.role !== prismaPkg.TeamRole.OWNER && (stillOwned.ownedEvidence > 0 || stillOwned.ownedCases > 0)) {
        return sendBusinessRefusal(req, reply, 409, {
          code: "OWNED_RECORDS_HANDOVER_REQUIRED",
          message:
            "You still own evidence or cases in this workspace. Ask an administrator to take them over, or remove you with a transfer, before you leave.",
        });
      }
      const gate = await requireStepUpForSensitiveAction({
        req,
        reply,
        teamId,
        userId,
        purpose: "MEMBER_REVOKE",
        resourceKind: "team_member",
        resourceId: null,
      });
      if (gate.sent) return;
      try {
        await leaveWorkspace({
          teamId,
          userId,
          ipAddress: req.ip ?? null,
          userAgent: typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"] : null,
        });
      } catch (err) {
        if (sendRbacRefusal(reply, err, req)) return;
        throw err;
      }
      await refreshTeamSeatState(teamId);
      await createActivity(teamId, "member_left", "member", userId, userId).catch(() => null);
      return reply.code(204).send();
    },
  );

  /**
   * POST /v1/teams/invites/lookup — DESCRIBE an invitation, consume nothing.
   *
   * ---------------------------------------------------------------------------
   * WHY POST, FOR A READ
   * ---------------------------------------------------------------------------
   * Because the token must not travel in a URL. WCR-20 moved the collaboration
   * accept token out of the request path for exactly this reason — a live
   * credential in a path "reaches access logs, proxy logs, APM traces and
   * `Referer` headers" — and a lookup carries the same credential. A GET with
   * the token in the path would re-introduce the defect the repository already
   * decided against, so the body form is used here from the start.
   *
   * ---------------------------------------------------------------------------
   * WHY UNAUTHENTICATED
   * ---------------------------------------------------------------------------
   * The recipient of an invitation does not have an account yet in the case the
   * invitation exists to solve. The public page has to be able to say "you are
   * invited to Northgate as a Member, sign in to continue" BEFORE there is a
   * session, or it is back to sending people to a sign-in screen for an
   * invitation that may already be dead.
   *
   * The token is the bearer credential, so this endpoint's audience is the
   * audience of the email. It is bounded accordingly: the service returns
   * `null` for an unknown token, names the workspace only for PENDING, masks
   * the invited address, and emits no internal id of any kind.
   *
   * ---------------------------------------------------------------------------
   * WHY RATE LIMITED
   * ---------------------------------------------------------------------------
   * An unauthenticated endpoint that answers questions about a 256-bit token is
   * not brute-forceable in any practical sense, but it is addressable by
   * anybody, and an endpoint anybody can address in a loop is a cost. The
   * canonical limiter is keyed by IP; the failure mode of the limiter itself is
   * to degrade to its in-memory store rather than to fail open on Redis loss.
   */
  app.post<{ Body: { token?: unknown } }>(
    "/v1/teams/invites/lookup",
    async (req, reply) => {
      void reply.header("Referrer-Policy", "no-referrer");
      void reply.header("Cache-Control", "no-store");

      const rl = await enforceRateLimit({
        key: `workspace-invite-lookup:${req.ip ?? "unknown"}`,
        bound: "global",
        max: 30,
        windowSec: 60,
      });
      if (!rl.allowed) {
        if (isLimiterUnavailable(rl)) return replyLimiterUnavailable(reply, rl);
        // `resetAtMs` is what the limiter reports; Retry-After is seconds, and
        // never below 1 — a `Retry-After: 0` invites an immediate retry.
        const retryAfterSec = Math.max(
          1,
          Math.ceil((rl.resetAtMs - Date.now()) / 1000),
        );
        void reply.header("Retry-After", String(retryAfterSec));
        return reply.code(429).send({
          error: {
            code: "rate_limited",
            message: "Too many attempts. Try again in a moment.",
            requestId: req.id ?? null,
          },
        });
      }

      const parsed = z
        .object({ token: z.string().min(8).max(512) })
        .safeParse(req.body);
      if (!parsed.success) {
        // A malformed body is answered exactly like an unknown token, so the
        // shape of the request cannot be used to distinguish "you sent
        // nonsense" from "that invitation does not exist".
        return reply.code(404).send({
          error: {
            code: "INVITE_NOT_FOUND",
            message: "This invitation link is not available.",
            requestId: req.id ?? null,
          },
        });
      }

      const view = await lookupWorkspaceInvitation({
        rawToken: parsed.data.token,
      });
      if (!view) {
        return reply.code(404).send({
          error: {
            code: "INVITE_NOT_FOUND",
            message: "This invitation link is not available.",
            requestId: req.id ?? null,
          },
        });
      }

      return reply.code(200).send(view);
    },
  );

  /**
   * B-15 — accept, with the token in the BODY: POST /v1/teams/invites/accept
   * { token }. The lookup above already keeps the token out of the URL for the
   * reason it gives; the accept carried the same credential in its path. The
   * PATH form is kept below for app builds already in people's hands — both
   * run this one handler.
   */
  const acceptWorkspaceInviteHandler = async (
    req: FastifyRequest,
    reply: FastifyReply,
    token: string,
  ) => {
    {
      const userId = getAuthUserId(req);

      /**
       * ONE call, because acceptance is ONE decision.
       *
       * This handler was 170 lines that read the invite, checked expiry,
       * compared the address, resolved the commercial scope, counted seats,
       * opened a transaction, claimed the row and provisioned — with the seat
       * count taken BEFORE the transaction, so two accepts of two DIFFERENT
       * invitations both saw the same last seat and both took it.
       *
       * `acceptWorkspaceInvitation` does the same work in the order that makes
       * it true: advisory lock, then seat check under that lock, then the
       * guarded claim. Every refusal is a typed code the accept page can render.
       */
      try {
        const result = await acceptWorkspaceInvitation({
          rawToken: token,
          actorUserId: userId,
          // The acceptance's audit row commits with the membership it creates
          // (members re-audit AUD-01).
          auditTx: (tx, accepted) =>
            auditTeamAction(req, {
              userId,
              action: "teams.invite_accept",
              outcome: "success",
              resourceId: accepted.workspaceId,
              metadata: { role: accepted.role, alreadyMember: accepted.alreadyMember },
              db: tx,
            }),
        });

        if (!result.alreadyMember) {
          await refreshTeamSeatState(result.workspaceId);
          await createActivity(
            result.workspaceId,
            "invite_accepted",
            "member",
            userId,
            userId,
            { role: result.role },
          );
          fireTeamAnalyticsEvent({
            eventType: "team_invite_accepted",
            userId,
            req,
            entityId: result.workspaceId,
            metadata: { role: result.role },
          });
        }

        return reply.code(200).send({
          workspaceId: result.workspaceId,
          role: result.role,
          alreadyMember: result.alreadyMember,
        });
      } catch (err) {
        if (err instanceof WorkspaceInvitationError) {
          await auditTeamAction(req, {
            userId,
            action: "teams.invite_accept",
            outcome: "blocked",
            severity: "warning",
            metadata: { reason: err.code },
          });
          return reply.code(err.httpStatus).send({
            error: { code: err.code },
            code: err.code,
            message: err.message,
            details: err.details,
          });
        }
        throw err;
      }
    }
  };

  app.post<{ Body: { token?: unknown } }>(
    "/v1/teams/invites/accept",
    { preHandler: requireAuthAndLegal },
    async (req, reply) => {
      void reply.header("Cache-Control", "no-store");
      const parsed = z
        .object({ token: z.string().min(8).max(512) })
        .safeParse(req.body);
      if (!parsed.success) {
        // Answered like an unknown token (the lookup's rule).
        return reply.code(404).send({
          error: { code: "INVITE_NOT_FOUND" },
          code: "INVITE_NOT_FOUND",
          message: "This invitation link is not available.",
        });
      }
      return acceptWorkspaceInviteHandler(req, reply, parsed.data.token);
    },
  );

  /**
   * PRO-T1-14 — the invitee declines: POST /v1/teams/invites/decline { token }.
   * Token in the body (B-15), bound to the signed-in account's verified address
   * exactly as acceptance is. Additive: no existing client depends on it.
   */
  app.post<{ Body: { token?: unknown } }>(
    "/v1/teams/invites/decline",
    { preHandler: requireAuthAndLegal },
    async (req, reply) => {
      void reply.header("Cache-Control", "no-store");
      const parsed = z.object({ token: z.string().min(8).max(512) }).safeParse(req.body);
      if (!parsed.success) {
        return reply.code(404).send({
          error: { code: "INVITE_NOT_FOUND" },
          code: "INVITE_NOT_FOUND",
          message: "This invitation link is not available.",
        });
      }
      const userId = getAuthUserId(req);
      try {
        const declined = await declineWorkspaceInvitation({ rawToken: parsed.data.token, actorUserId: userId });
        await auditTeamAction(req, {
          userId,
          action: "teams.invite_decline",
          outcome: "success",
          resourceId: declined.workspaceId,
          metadata: { inviteId: declined.inviteId },
        });
        return reply.code(200).send({ declined: true });
      } catch (err) {
        if (err instanceof WorkspaceInvitationError) {
          return reply.code(err.httpStatus).send({ error: { code: err.code }, code: err.code, message: err.message });
        }
        throw err;
      }
    },
  );

  /** LEGACY COMPATIBILITY (B-15) — the path form, for app builds that still send it. */
  app.post(
    "/v1/teams/invites/:token/accept",
    { preHandler: requireAuthAndLegal },
    async (req: FastifyRequest, reply) => {
      void reply.header("Referrer-Policy", "no-referrer");
      void reply.header("Cache-Control", "no-store");
      const token = z.string().min(8).parse((req.params as { token: string }).token);
      return acceptWorkspaceInviteHandler(req, reply, token);
    },
  );

  // ---------------------------------------------------------------------------
  // POST /v1/teams/:id/invites/:inviteId/resend
  //
  // The workspace invitation had no resend path of its own — the only way to
  // chase one was to POST the same address again and rely on the duplicate
  // branch. An operator whose invitation bounced needs to say so directly, and
  // needs the token to rotate when they do.
  // ---------------------------------------------------------------------------
  app.post(
    "/v1/teams/:id/invites/:inviteId/resend",
    { preHandler: requireAuthAndLegal },
    async (req: FastifyRequest, reply) => {
      const params = req.params as { id: string; inviteId: string };
      const teamId = z.string().uuid().parse(params.id);
      const inviteId = z.string().uuid().parse(params.inviteId);
      const userId = getAuthUserId(req);

      const actor = await getActorMembership(req, teamId, userId);
      if (!actor || !hasRole(actor.role, prismaPkg.TeamRole.ADMIN)) {
        await auditTeamAction(req, {
          userId,
          action: "teams.invite_resend",
          outcome: "blocked",
          severity: "warning",
          resourceId: teamId,
          metadata: { reason: "forbidden", inviteId },
        });
        return reply.code(403).send({ code: "FORBIDDEN", message: "Forbidden" });
      }

      try {
        const resent = await resendWorkspaceInvitation({
          workspaceId: teamId,
          inviteId,
          actorUserId: userId,
          // The resend's audit row commits with it (members re-audit AUD-01).
          auditTx: (tx, invite) =>
            auditTeamAction(req, {
              userId,
              action: "teams.invite_resend",
              outcome: "success",
              resourceId: teamId,
              metadata: { inviteId, resendCount: invite.resendCount },
              db: tx,
            }),
        });
        const emailSent = await deliverWorkspaceInvite({
          teamId,
          email: resent.invite.email,
          rawToken: resent.rawToken,
          log: req.log,
        });
        await auditInviteDelivery(req, { userId, teamId, inviteId, emailSent, trigger: "resend" });
        return reply.code(200).send({ invite: resent.invite, emailSent });
      } catch (err) {
        if (err instanceof WorkspaceInvitationError) {
          return reply
            .code(err.httpStatus)
            .send({ error: { code: err.code }, message: err.message });
        }
        throw err;
      }
    }
  );

  app.get(
    "/v1/teams/:id/activity",
    { preHandler: requireAuthAndLegal },
    async (req: FastifyRequest, reply) => {
      const teamId = z.string().uuid().parse((req.params as { id: string }).id);
      const userId = getAuthUserId(req);

      const actor = await getActorMembership(req, teamId, userId);
      if (!actor) {
        await auditTeamAction(req, {
          userId,
          action: "teams.activity_list",
          outcome: "blocked",
          severity: "warning",
          resourceId: teamId,
          metadata: { reason: "forbidden" },
        });
        return reply.code(403).send({ code: "FORBIDDEN", message: "Forbidden" });
      }

      // PHASE 2 — Optional filters for collapsed Activity panels on the
      // Integrations page. All filters are additive; auth + team scope are
      // enforced above and the response shape is unchanged.
      const ActivityQuery = z.object({
        targetType: z.string().min(1).max(64).optional(),
        targetId: z.string().uuid().optional(),
        eventType: z.string().min(1).max(128).optional(),
        limit: z.coerce.number().int().min(1).max(100).optional(),
      });
      const parsedQuery = ActivityQuery.safeParse(req.query ?? {});
      if (!parsedQuery.success) {
        return reply
          .code(400)
          .send({ code: "INVALID_QUERY", message: "Invalid query parameters" });
      }
      const { targetType, targetId, eventType, limit } = parsedQuery.data;

      const where: {
        teamId: string;
        targetType?: string;
        targetId?: string;
        eventType?: string;
      } = { teamId };
      if (targetType) where.targetType = targetType;
      if (targetId) where.targetId = targetId;
      if (eventType) where.eventType = eventType;

      // PRO-G1Z-05 — integration credential activity (key names, scopes,
      // prefixes, webhook secret prefixes) is integration-owner data, read
      // under the integration.*.manage permissions the integrations surface
      // itself requires; other members' feed omits those rows.
      const hiddenTargetTypes = [
        ...(roleHasPermission(actor.role, "integration.api_key.manage") ? [] : ["api_credential"]),
        ...(roleHasPermission(actor.role, "integration.webhook.manage") ? [] : ["webhook_endpoint"]),
      ];
      const activities = await prisma.teamActivity.findMany({
        where: hiddenTargetTypes.length > 0 ? { AND: [where, { targetType: { notIn: hiddenTargetTypes } }] } : where,
        orderBy: { createdAt: "desc" },
        take: limit ?? 50,
      });

      // PRO-T1-08 — a case name in activity metadata is the case's data: a
      // restricted case closed to this reader keeps its event, not its name.
      const namedCaseIds = activities
        .map((a) => {
          const m = a.metadata as Record<string, unknown> | null;
          if (!m || typeof m !== "object" || Array.isArray(m) || !("caseName" in m)) return null;
          const id = typeof m.caseId === "string" ? m.caseId : a.targetType === "case" ? a.targetId : null;
          return id;
        })
        .filter((id): id is string => typeof id === "string");
      const closedCaseIds = new Set(
        namedCaseIds.length > 0
          ? (
              await prisma.case.findMany({
                where: { id: { in: [...new Set(namedCaseIds)] }, NOT: caseVisibleToWhere(userId) },
                select: { id: true },
              })
            ).map((c) => c.id)
          : [],
      );
      const withoutClosedCaseName = (activity: (typeof activities)[number], metadata: unknown): unknown => {
        if (closedCaseIds.size === 0 || !metadata || typeof metadata !== "object" || Array.isArray(metadata)) return metadata;
        const m = metadata as Record<string, unknown>;
        const id = typeof m.caseId === "string" ? m.caseId : activity.targetType === "case" ? activity.targetId : null;
        if (!id || !closedCaseIds.has(id)) return metadata;
        const { caseName: _caseName, ...rest } = m;
        void _caseName;
        return rest;
      };

      const actorIds = activities
        .map((a) => a.actorUserId)
        .filter((id): id is string => id !== null);

      const users = actorIds.length
        ? await prisma.user.findMany({
            where: { id: { in: actorIds } },
            select: {
              id: true,
              email: true,
              displayName: true,
            },
          })
        : [];

      const usersById = new Map(users.map((u) => [u.id, u]));

      const enriched = activities.map((activity) => {
        const actorUser = activity.actorUserId ? usersById.get(activity.actorUserId) : null;
        return {
          id: activity.id,
          eventType: activity.eventType,
          targetType: activity.targetType,
          targetId: activity.targetId,
          actor: actorUser
            ? {
                id: actorUser.id,
                // WCR-16 — the activity feed released every actor's address to
                // any member. A feed exists to say WHO did WHAT; the display
                // name says who. An address is administrative data and follows
                // the same rule as the member list above.
                email: hasRole(actor.role, prismaPkg.TeamRole.ADMIN)
                  ? actorUser.email
                  : undefined,
                displayName: actorUser.displayName,
              }
            : null,
          // Members audit ROLE-03 — invitation activity carries the invited
          // address, which the invitations list itself withholds from MEMBER
          // and VIEWER. Contact data in metadata follows the same rule.
          metadata: withoutClosedCaseName(
            activity,
            hasRole(actor.role, prismaPkg.TeamRole.ADMIN)
              ? activity.metadata
              : withoutContactData(activity.metadata),
          ),
          createdAt: activity.createdAt,
        };
      });

      await auditTeamAction(req, {
        userId,
        action: "teams.activity_list",
        outcome: "success",
        resourceId: teamId,
        metadata: { count: activities.length },
      });

      return reply.code(200).send({ activities: enriched });
    }
  );

  app.post(
    "/v1/teams/:id/cases/link",
    { preHandler: requireAuthAndLegal },
    async (req: FastifyRequest, reply) => {
      const LinkCaseBody = z.object({ caseId: z.string().uuid() });
      const params = req.params as { id: string };
      const teamId = z.string().uuid().parse(params.id);
      const { caseId } = LinkCaseBody.parse(req.body);
      const userId = getAuthUserId(req);

      const actor = await getActorMembership(req, teamId, userId);
      if (!actor || !hasRole(actor.role, prismaPkg.TeamRole.MEMBER)) {
        await auditTeamAction(req, {
          userId,
          action: "teams.case_link",
          outcome: "blocked",
          severity: "warning",
          resourceId: teamId,
          metadata: { reason: "forbidden", caseId },
        });
        return reply.code(403).send({ code: "FORBIDDEN", message: "Forbidden" });
      }

      // NO CROSS-TENANT LINK (members audit ROLE-02). The case was loaded by id
      // alone, so an ADMIN of ANY workspace who knew a stranger's unlinked
      // legacy case UUID could pull it — and its evidence — into their own
      // workspace, and read the full row back. A linkable case is an UNLINKED
      // (teamId null) case whose owner is an ACTIVE member of THIS workspace;
      // anything else is indistinguishable from a missing case.
      //
      // A restricted case stays closed here too: an administrator off its list gets
      // the same answer as a missing case, not the row and the link.
      //
      // B3A-F-003 (free-audit 0ea0): membership of the owner is not consent. An
      // administrator could annex a member's unworkspaced case, and a case in
      // any other workspace (the owner's Personal one included) answered 400
      // instead of 404, confirming it exists. Now: a case already in THIS
      // workspace is "already linked"; an unworkspaced case is linkable by its
      // OWNER only; the caller's own case elsewhere is "already linked"; every
      // other case is indistinguishable from a missing one.
      const candidate = await prisma.case.findFirst({
        where: { id: caseId, ...caseVisibleToWhere(userId) },
      });
      const caseItem =
        candidate && (candidate.teamId === teamId || candidate.ownerUserId === userId) ? candidate : null;

      if (!caseItem) {
        await auditTeamAction(req, {
          userId,
          action: "teams.case_link",
          outcome: "failure",
          severity: "warning",
          resourceId: teamId,
          metadata: { reason: "case_not_found", caseId },
        });
        return reply.code(404).send({ code: "CASE_NOT_FOUND", message: "Case not found" });
      }

      if (caseItem.teamId) {
        await auditTeamAction(req, {
          userId,
          action: "teams.case_link",
          outcome: "blocked",
          severity: "warning",
          resourceId: teamId,
          metadata: { reason: "case_already_linked", caseId },
        });
        return reply.code(400).send({ code: "CASE_ALREADY_IN_WORKSPACE", message: "This case already belongs to a workspace." });
      }

      // The link and its audit row commit together (members re-audit AUD-01).
      const updated = await prisma.$transaction(async (tx) => {
        const row = await tx.case.update({
          where: { id: caseId },
          data: { teamId },
        });
        await auditTeamAction(req, {
          userId,
          action: "teams.case_link",
          outcome: "success",
          resourceId: teamId,
          metadata: { caseId, caseName: row.name },
          db: tx,
        });
        return row;
      });

      await createActivity(teamId, "case_linked", "case", userId, caseId, {
        caseName: updated.name,
      });

      fireTeamAnalyticsEvent({
        eventType: "team_case_linked",
        userId,
        req,
        entityId: teamId,
        metadata: { caseId },
      });

      return reply.code(200).send(updated);
    }
  );

  app.delete(
    "/v1/teams/:id/cases/:caseId",
    { preHandler: requireAuthAndLegal },
    async (req: FastifyRequest, reply) => {
      const params = req.params as { id: string; caseId: string };
      const teamId = z.string().uuid().parse(params.id);
      const caseId = z.string().uuid().parse(params.caseId);
      const userId = getAuthUserId(req);

      const actor = await getActorMembership(req, teamId, userId);
      if (!actor || !hasRole(actor.role, prismaPkg.TeamRole.ADMIN)) {
        await auditTeamAction(req, {
          userId,
          action: "teams.case_unlink",
          outcome: "blocked",
          severity: "warning",
          resourceId: teamId,
          metadata: { reason: "forbidden", caseId },
        });
        return reply.code(403).send({ code: "FORBIDDEN", message: "Forbidden" });
      }

      const caseItem = await prisma.case.findUnique({
        where: { id: caseId },
      });

      if (!caseItem || caseItem.teamId !== teamId || (await caseClosedTo(caseId, userId))) {
        await auditTeamAction(req, {
          userId,
          action: "teams.case_unlink",
          outcome: "failure",
          severity: "warning",
          resourceId: teamId,
          metadata: { reason: "case_not_found_in_team", caseId },
        });
        return reply.code(404).send({ code: "CASE_NOT_FOUND", message: "Case not found in this workspace" });
      }

      // PRO-T1-07 — taking a case OUT of the workspace moves it into its
      // owner's personal reach, where it survives that person's later removal
      // (removal only counts workspace cases). That is the owner's own act, not
      // an admin's on someone else's case: only the case's owner may do it, and
      // only for a case holding no workspace record (its links would otherwise
      // span two tenancies) and under no legal hold, behind the same step-up a
      // case deletion asks (to the workspace the case is gone).
      const unlinkRefused = (code: string, message: string, status = 409) => {
        void auditTeamAction(req, {
          userId,
          action: "teams.case_unlink",
          outcome: "blocked",
          severity: "warning",
          resourceId: teamId,
          metadata: { reason: code, caseId },
        });
        return reply.code(status).send({ code, message });
      };
      if (caseItem.ownerUserId !== userId) {
        return unlinkRefused(
          "CASE_UNLINK_OWNER_REQUIRED",
          "Only the case's owner can take it out of this workspace. Transfer or delete the case instead.",
          403,
        );
      }
      if ((await prisma.caseEvidenceLink.count({ where: { caseId } })) > 0) {
        return unlinkRefused(
          "CASE_UNLINK_HAS_EVIDENCE",
          "This case holds workspace records. Remove them from the case before taking it out of the workspace.",
        );
      }
      {
        const gate = await requireStepUpForSensitiveAction({
          req,
          reply,
          teamId,
          userId,
          purpose: "CASE_DELETE",
          resourceKind: "case",
          resourceId: caseId,
        });
        if (gate.sent) return;
      }

      // The unlink and its audit row commit together (members re-audit AUD-01).
      let updated: Awaited<ReturnType<typeof prisma.case.update>>;
      try {
       updated = await prisma.$transaction(async (tx) => {
        // Hold re-read under the case row lock (UC-CASE-001), and the record
        // condition re-checked after it: a link or hold placed concurrently is
        // either seen here or waits for this commit.
        await assertCaseNotHeldForUnlinkTx(tx, caseId);
        if ((await tx.caseEvidenceLink.count({ where: { caseId } })) > 0) {
          throw new CaseUnlinkHasEvidence();
        }
        const row = await tx.case.update({
          where: { id: caseId },
          data: { teamId: null },
        });
        await auditTeamAction(req, {
          userId,
          action: "teams.case_unlink",
          outcome: "success",
          resourceId: teamId,
          metadata: { caseId, caseName: row.name },
          db: tx,
        });
        return row;
       });
      } catch (err) {
        if (err instanceof CaseUnlinkHasEvidence) {
          return unlinkRefused(
            "CASE_UNLINK_HAS_EVIDENCE",
            "This case holds workspace records. Remove them from the case before taking it out of the workspace.",
          );
        }
        const refusal = caseUnlinkRefusal(err);
        if (refusal) return unlinkRefused(refusal.body.code, refusal.body.message, refusal.status);
        throw err;
      }

      await createActivity(teamId, "case_unlinked", "case", userId, caseId, {
        caseName: updated.name,
      });

      fireTeamAnalyticsEvent({
        eventType: "team_case_unlinked",
        userId,
        req,
        entityId: teamId,
        metadata: { caseId },
      });

      return reply.code(200).send(updated);
    }
  );

  // ===========================================================================
  // Phase 2.6B — External collaborators aggregator.
  //
  // Operator-facing governance read. Answers the question:
  // "Who has access to this team's cases / evidence WITHOUT being a
  //  formal team member?"
  //
  // Source of truth today: `CaseAccess` rows for cases belonging to
  // this team where the user is NOT in the team's TeamMember list.
  // Reviewer assignments don't extend external access (they grant
  // workflow rights to existing members).
  //
  // Hard rules:
  //   - ADMIN+ only. The list discloses email addresses and case
  //     names, so it's gated identically to other team-management
  //     reads.
  //   - The endpoint NEVER includes the user's full identity beyond
  //     email + displayName. No tokens, no session ids, no IP.
  //   - Empty result is normal (most workspaces have no external
  //     collaborators); we always return the structured envelope so
  //     the frontend handles "0 results" with the same code path as
  //     "N results".
  // ===========================================================================
  app.get(
    "/v1/teams/:id/external-collaborators",
    { preHandler: requireAuthAndLegal },
    async (req: FastifyRequest, reply) => {
      const teamId = z.string().uuid().parse((req.params as { id: string }).id);
      const userId = getAuthUserId(req);

      const actor = await getActorMembership(req, teamId, userId);
      if (!actor || !hasRole(actor.role, prismaPkg.TeamRole.ADMIN)) {
        return reply.code(403).send({ code: "FORBIDDEN", message: "Forbidden" });
      }

      // 1. The set of team-member user ids — anyone on this list is
      //    a formal team member, not an external collaborator.
      const teamMembers = await prisma.teamMember.findMany({
        where: { teamId },
        select: { userId: true },
      });
      const teamMemberIds = new Set(teamMembers.map((m) => m.userId));

      // 2. All cases owned by this team.
      // Members re-audit (second round) — a restricted case the caller cannot
      // see is not listed: not its name, not its id, not its grants.
      const teamCases = (
        await prisma.case.findMany({
          where: { AND: [await workspaceCaseWhere(teamId, prisma)] },
          select: { id: true, name: true, ...CASE_VISIBILITY_SELECT },
        })
      ).filter((c) => caseRowVisibleTo(c, userId));
      const teamCaseIds = teamCases.map((c) => c.id);
      const caseNameById = new Map(teamCases.map((c) => [c.id, c.name]));

      if (teamCaseIds.length === 0) {
        return reply.code(200).send({
          teamId,
          summary: { totalCollaborators: 0, totalGrants: 0 },
          collaborators: [],
        });
      }

      // 3. All CaseAccess rows on those cases.
      const grants = await prisma.caseAccess.findMany({
        where: { caseId: { in: teamCaseIds } },
        select: {
          id: true,
          userId: true,
          caseId: true,
          createdAt: true,
        },
      });

      // 4. Filter out grants where the user IS a formal team member.
      const externalGrants = grants.filter(
        (g) => !teamMemberIds.has(g.userId),
      );

      // 5. Resolve user identity (email + displayName only).
      const externalUserIds = Array.from(
        new Set(externalGrants.map((g) => g.userId)),
      );
      const users = externalUserIds.length
        ? await prisma.user.findMany({
            where: { id: { in: externalUserIds } },
            select: { id: true, email: true, displayName: true },
          })
        : [];
      const userById = new Map(users.map((u) => [u.id, u]));

      // 6. Group grants per external user — one row per collaborator,
      //    with the list of cases they have access to.
      const grantsByUser = new Map<
        string,
        Array<{ grantId: string; caseId: string; caseName: string; grantedAt: string }>
      >();
      for (const g of externalGrants) {
        const list = grantsByUser.get(g.userId) ?? [];
        list.push({
          grantId: g.id,
          caseId: g.caseId,
          caseName: caseNameById.get(g.caseId) ?? "(unknown case)",
          grantedAt: g.createdAt.toISOString(),
        });
        grantsByUser.set(g.userId, list);
      }

      const collaborators = Array.from(grantsByUser.entries()).map(
        ([uid, grants]) => {
          const u = userById.get(uid);
          // Pick the earliest grant as the "first granted" timestamp.
          const earliestGrant = grants.reduce(
            (acc, g) => (g.grantedAt < acc ? g.grantedAt : acc),
            grants[0]?.grantedAt ?? new Date().toISOString(),
          );
          return {
            userId: uid,
            email: u?.email ?? null,
            displayName: u?.displayName ?? null,
            firstGrantedAt: earliestGrant,
            grants,
          };
        },
      );

      // Sort: most recently granted first.
      collaborators.sort((a, b) =>
        a.firstGrantedAt < b.firstGrantedAt ? 1 : -1,
      );

      return reply.code(200).send({
        teamId,
        summary: {
          totalCollaborators: collaborators.length,
          totalGrants: externalGrants.length,
        },
        collaborators,
      });
    },
  );

  // ===========================================================================
  // Phase 2.6B — Access review aggregator.
  //
  // Single endpoint an admin can hit to answer "who has access here,
  // and what can they do?" It unifies:
  //   - Internal team members (TeamMember) with role + addedAt
  //   - Pending invites (TeamInvite where acceptedAt is null and not
  //     expired)
  //   - External collaborators (CaseAccess for non-members)
  //
  // No schema change. This is a read-side composition over existing
  // models.
  //
  // Hard rules:
  //   - ADMIN+ only (same as the other team-management reads).
  //   - Email + displayName + role only. No tokens, no IP, no last-
  //     login (Phase 2.4 session inventory doesn't tag by team).
  //   - Empty arrays are valid responses; the frontend handles them
  //     identically to populated ones.
  // ===========================================================================
  app.get(
    "/v1/teams/:id/access-review",
    { preHandler: requireAuthAndLegal },
    async (req: FastifyRequest, reply) => {
      const teamId = z.string().uuid().parse((req.params as { id: string }).id);
      const userId = getAuthUserId(req);

      const actor = await getActorMembership(req, teamId, userId);
      if (!actor || !hasRole(actor.role, prismaPkg.TeamRole.ADMIN)) {
        return reply.code(403).send({ code: "FORBIDDEN", message: "Forbidden" });
      }

      const now = new Date();

      // 1. Internal members — resolve identity via User join.
      const members = await prisma.teamMember.findMany({
        where: { teamId },
        select: {
          id: true,
          userId: true,
          role: true,
          status: true,
          createdAt: true,
        },
      });
      const memberUserIds = members.map((m) => m.userId);
      const memberUsers = memberUserIds.length
        ? await prisma.user.findMany({
            where: { id: { in: memberUserIds } },
            select: { id: true, email: true, displayName: true },
          })
        : [];
      const memberUserById = new Map(memberUsers.map((u) => [u.id, u]));

      const internal = members.map((m) => {
        const u = memberUserById.get(m.userId);
        return {
          kind: "MEMBER" as const,
          memberId: m.id,
          userId: m.userId,
          email: u?.email ?? null,
          displayName: u?.displayName ?? null,
          role: m.role,
          // PRO-T1-09 — reviewers see whether access is current.
          status: m.status,
          addedAt: m.createdAt.toISOString(),
        };
      });

      // 2. Pending invites — not yet accepted, not revoked, not expired. A
      //    revoked invitation keeps its expiry, so without `revokedAt: null`
      //    it was reviewed as pending until that date (members audit INV-05,
      //    the same rule as the pending count, MEM-03).
      const invites = await prisma.teamInvite.findMany({
        where: {
          teamId,
          acceptedAt: null,
          revokedAt: null,
          expiresAt: { gt: now },
        },
        select: {
          id: true,
          email: true,
          role: true,
          invitedByUserId: true,
          createdAt: true,
          expiresAt: true,
        },
      });
      const pendingInvites = invites.map((inv) => ({
        kind: "PENDING_INVITE" as const,
        inviteId: inv.id,
        email: inv.email,
        role: inv.role,
        invitedByUserId: inv.invitedByUserId,
        createdAt: inv.createdAt.toISOString(),
        expiresAt: inv.expiresAt.toISOString(),
      }));

      // 3. External collaborators — reuse the same logic as the
      //    external-collaborators endpoint but bounded inline so the
      //    response shape stays self-contained.
      const teamMemberIdSet = new Set(memberUserIds);
      // Members re-audit (second round) — a restricted case the caller cannot
      // see is not listed: not its name, not its id, not its grants.
      const teamCases = (
        await prisma.case.findMany({
          where: { AND: [await workspaceCaseWhere(teamId, prisma)] },
          select: { id: true, name: true, ...CASE_VISIBILITY_SELECT },
        })
      ).filter((c) => caseRowVisibleTo(c, userId));
      const teamCaseIds = teamCases.map((c) => c.id);
      const caseNameById = new Map(teamCases.map((c) => [c.id, c.name]));

      const grants = teamCaseIds.length
        ? await prisma.caseAccess.findMany({
            where: { caseId: { in: teamCaseIds } },
            select: {
              id: true,
              userId: true,
              caseId: true,
              createdAt: true,
            },
          })
        : [];
      const externalGrants = grants.filter(
        (g) => !teamMemberIdSet.has(g.userId),
      );
      const externalUserIds = Array.from(
        new Set(externalGrants.map((g) => g.userId)),
      );
      const externalUsers = externalUserIds.length
        ? await prisma.user.findMany({
            where: { id: { in: externalUserIds } },
            select: { id: true, email: true, displayName: true },
          })
        : [];
      const externalUserById = new Map(externalUsers.map((u) => [u.id, u]));

      const externalCollaborators = externalUserIds.map((uid) => {
        const u = externalUserById.get(uid);
        const userGrants = externalGrants.filter((g) => g.userId === uid);
        const grantsList = userGrants.map((g) => ({
          grantId: g.id,
          caseId: g.caseId,
          caseName: caseNameById.get(g.caseId) ?? "(unknown case)",
          grantedAt: g.createdAt.toISOString(),
        }));
        const firstGrantedAt = grantsList.reduce(
          (acc, g) => (g.grantedAt < acc ? g.grantedAt : acc),
          grantsList[0]?.grantedAt ?? new Date().toISOString(),
        );
        return {
          kind: "EXTERNAL" as const,
          userId: uid,
          email: u?.email ?? null,
          displayName: u?.displayName ?? null,
          firstGrantedAt,
          grants: grantsList,
        };
      });

      return reply.code(200).send({
        teamId,
        summary: {
          // PRO-T1-09 — only ACTIVE memberships are current internal members;
          // removed/suspended rows are counted separately.
          internalMembers: internal.filter((m) => m.status === "ACTIVE").length,
          inactiveMembers: internal.filter((m) => m.status !== "ACTIVE").length,
          pendingInvites: pendingInvites.length,
          externalCollaborators: externalCollaborators.length,
        },
        members: internal,
        pendingInvites,
        externalCollaborators,
      });
    },
  );

  // ===========================================================================
  // Phase 2.6D — Team-scoped external access revoke.
  //
  // The per-case revoke endpoint (`DELETE /v1/cases/:id/access/:accessId`)
  // requires `case.ownerUserId === caller`. That works for the case
  // OWNER but blocks a team ADMIN from revoking external grants on
  // cases they don't personally own. The brief asks for "external
  // access governable from one place" — meaning the workspace admin
  // surface, not the per-case surface.
  //
  // This route fills the gap: a team ADMIN+ can revoke any CaseAccess
  // grant on cases belonging to the team, regardless of who owns the
  // individual case. It does NOT mutate team membership; it only
  // deletes external CaseAccess rows. If the target user happens to
  // be a formal TeamMember (i.e. the grant is internal), the route
  // refuses with 422 INTERNAL_MEMBER — internal access is managed
  // through `/v1/teams/:id/members`, not here.
  //
  // Audit: emits `cases.access_revoke` per case + a parent
  // `teams.external_access_revoked` event so the team activity feed
  // sees one workspace-scoped record.
  // ===========================================================================
  app.delete(
    "/v1/teams/:id/external-grants/:grantId",
    { preHandler: requireAuthAndLegal },
    async (req: FastifyRequest, reply) => {
      const teamId = z.string().uuid().parse((req.params as { id: string }).id);
      const grantId = z
        .string()
        .uuid()
        .parse((req.params as { grantId: string }).grantId);
      const userId = getAuthUserId(req);

      const actor = await getActorMembership(req, teamId, userId);
      if (!actor || !hasRole(actor.role, prismaPkg.TeamRole.ADMIN)) {
        return reply.code(403).send({ code: "FORBIDDEN", message: "Forbidden" });
      }

      // Verify the grant exists and points at a case that belongs to
      // this team (defense in depth: prevent a team admin from
      // revoking grants on cases outside their team).
      //
      // D44 — "belongs to this team" is decided by the SAME canonical case
      // population the access review lists from (`workspaceCaseWhere`). This
      // compared `case.teamId === teamId`, which a personal workspace's legacy
      // NULL-team cases never satisfy, so the review listed grants on those
      // cases that this route then answered GRANT_NOT_FOUND for. Such a case
      // IS the personal workspace's case (its owner is the workspace owner), so
      // the truthful fix is for revoke to accept it, not for the review to
      // hide it.
      const grant = await prisma.caseAccess.findFirst({
        where: {
          id: grantId,
          case: { AND: [await workspaceCaseWhere(teamId, prisma)] },
        },
        select: {
          id: true,
          caseId: true,
          userId: true,
          case: { select: { name: true, ...CASE_VISIBILITY_SELECT } },
        },
      });
      // A grant on a restricted case the caller cannot see is answered like a
      // missing one (members re-audit, second round): workspace role is not
      // reach, and removing its last entry would open the case.
      if (!grant || !caseRowVisibleTo(grant.case, userId)) {
        return reply.code(404).send({
          code: "GRANT_NOT_FOUND",
          message: "External access grant not found on this team.",
        });
      }

      // Refuse to revoke a grant whose target user is a formal
      // team member — that's not "external" access, and removing it
      // here would silently drop a real team member's case access.
      // The operator should manage formal membership through the
      // members endpoints.
      const targetMembership = await prisma.teamMember.findFirst({
        where: { teamId, userId: grant.userId },
        select: { id: true },
      });
      if (targetMembership) {
        return reply.code(422).send({
          code: "INTERNAL_MEMBER",
          message:
            "This grant belongs to a formal team member. Manage their access via /v1/teams/:id/members.",
        });
      }

      // ONE TRANSACTION (members re-audit, second round): the removal, the
      // restriction it may lift, the links its target loses with their reach
      // (defect 4) and the audit row (AUD-01) commit together or not at all.
      await prisma.$transaction(async (tx) => {
        await tx.caseAccess.delete({ where: { id: grantId } });
        // A manager removing the LAST entry is the explicit act that opens the
        // case to its workspace again (re-audit defect 6).
        await releaseRestrictionIfEmptyTx(tx, grant.caseId);
        const revokedGrants = await revokeGrantsOfCreatorsWithoutReachTx(tx as never, {
          caseIds: [grant.caseId],
          actorUserId: userId,
        });
        // Audit the per-case revoke action (matches the existing
        // `cases.access_revoke` taxonomy) and a parent team event so
        // the team activity feed surfaces it.
        await auditTeamAction(req, {
          userId,
          action: "teams.external_access_revoked",
          outcome: "success",
          resourceId: teamId,
          metadata: {
            grantId,
            caseId: grant.caseId,
            caseName: grant.case?.name ?? null,
            targetUserId: grant.userId,
            revokedGrants,
          },
          db: tx,
        });
      });
      try {
        await prisma.teamActivity.create({
          data: {
            teamId,
            actorUserId: userId,
            eventType: "team.external_access_revoked",
            targetType: "case_access",
            targetId: grantId,
            metadata: {
              caseId: grant.caseId,
              caseName: grant.case?.name ?? null,
              targetUserId: grant.userId,
            },
          },
        });
      } catch {
        /* best-effort timeline write */
      }

      return reply.code(200).send({ ok: true, grantId });
    },
  );

  // ===========================================================================
  // Phase 2.6D — Canonical RBAC matrix endpoint.
  //
  // Single source of truth for the OWNER/ADMIN/MEMBER/VIEWER role
  // hierarchy + the capabilities each role grants. Consumed by the
  // frontend TeamPermissionMatrix component so the UI never drifts
  // from the backend rbac implementation.
  //
  // The matrix is keyed by stable capability ids; categories are
  // presentational only. Adding a backend capability requires:
  //   1. Implementing the route + the hasRole(...) check.
  //   2. Adding a row to this catalog.
  //   3. CI continues to pass.
  // The matrix is read by every workspace admin on every `/teams/[id]`
  // mount; the response is cacheable for the lifetime of an app deploy
  // because the catalog is compiled into the API binary.
  //
  // No auth required — the matrix is the rbac taxonomy itself, not
  // user-specific. We DO require an authenticated request so anonymous
  // crawlers can't enumerate the API surface (cheap defense in depth).
  // ===========================================================================
  app.get(
    "/v1/platform/rbac/matrix",
    { preHandler: requireAuthAndLegal },
    async (_req: FastifyRequest, reply) => {
      // The catalog lives in `rbac-matrix.ts`: every row names its canonical
      // permission and its roles are COMPUTED with `roleHasPermission`, the
      // predicate the routes enforce. No hand-maintained role list remains to
      // drift (it told VIEWERs they could see billing; the API refuses them).
      return reply.code(200).send({
        ...buildRbacMatrix(),
        // Metadata so the frontend can fall back gracefully if the
        // endpoint version drifts from its bundled schema.
        version: "2.6D",
        generatedAt: new Date().toISOString(),
      });
    },
  );

  // -------------------------------------------------------------------------
  // Workspace closure (lifecycle Phase 7, 2026-07-17)
  //
  //   GET  /v1/teams/:id/closure                     — latest request +
  //                                                    live preflight
  //   POST /v1/teams/:id/closure                     — request closure
  //   POST /v1/teams/:id/closure/:requestId/cancel   — cancel in window
  //
  // Workspace-OWNER-only (team.ownerUserId — a stricter bar than the
  // OWNER team-role). Typed confirmation phrase validated server-side +
  // step-up. Asynchronous state machine identical to account/org closure:
  // COOLING_OFF → worker re-preflights → PROCESSING → COMPLETED.
  // Execution archives ACCESS (memberships REVOKED, credentials revoked,
  // webhooks disabled); the Team row and all evidence stay intact.
  // -------------------------------------------------------------------------
  const WORKSPACE_CLOSURE_CONFIRMATION_PHRASE = "close this workspace";
  const WORKSPACE_CLOSURE_SELECT = {
    id: true,
    status: true,
    reason: true,
    blockersJson: true,
    requestedAtUtc: true,
    coolingOffEndsAtUtc: true,
    cancelledAtUtc: true,
    completedAtUtc: true,
    failureCode: true,
  } as const;

  // ONE OWNER PREDICATE (members audit ROLE-06): the owner of record AND a
  // current OWNER membership under the canonical workspace authority (status,
  // access expiry, organization lifecycle). Closure, reopen and transfer read
  // Team.ownerUserId alone, the lifecycle projection read the role alone; a
  // suspended organization's owner of record kept lifecycle authority.
  const requireWorkspaceOwner = async (
    teamId: string,
    userId: string,
    req?: FastifyRequest,
  ): Promise<boolean> => isWorkspaceOwnerOfRecord(req, teamId, userId);

  app.get(
    "/v1/teams/:id/closure",
    { preHandler: requireAuthAndLegal },
    async (req, reply) => {
      const teamId = z.string().uuid().parse((req.params as { id: string }).id);
      const userId = getAuthUserId(req);
      // PRO-T1-01 / PRO-NA-02 — a COMPLETED closure revokes every membership,
      // the owner's included, so the owner predicate above refuses exactly the
      // person who may reopen. For a workspace that is closed NOW, the owner of
      // record (the rule reopenClosedWorkspace authorizes on) may read its
      // closure state; every other endpoint stays refused.
      const lifecycleRow = await prisma.team.findUnique({
        where: { id: teamId },
        select: { ownerUserId: true, closedAtUtc: true },
      });
      const closedOwnerRead =
        lifecycleRow !== null &&
        lifecycleRow.closedAtUtc !== null &&
        lifecycleRow.ownerUserId === userId;
      if (!closedOwnerRead && !(await requireWorkspaceOwner(teamId, userId, req))) {
        return reply.code(403).send({ error: { code: "owner_required" } });
      }
      const [latest, preflight, memberCount] = await Promise.all([
        prisma.workspaceClosureRequest.findFirst({
          where: { teamId },
          select: WORKSPACE_CLOSURE_SELECT,
          orderBy: { requestedAtUtc: "desc" },
        }),
        evaluateWorkspaceClosurePreflight(teamId),
        prisma.teamMember.count({
          where: { teamId, status: "ACTIVE", userId: { not: userId } },
        }),
      ]);
      return reply.code(200).send({
        request: latest,
        blockers: preflight.blockers,
        confirmationPhrase: WORKSPACE_CLOSURE_CONFIRMATION_PHRASE,
        coolingOffDays: Math.round(WORKSPACE_CLOSURE_COOLING_OFF_MS / 86_400_000),
        // Collaboration consequence surfaced up front: how many OTHER
        // members lose access when this workspace closes.
        membersLosingAccess: memberCount,
        // PRO-T1-01 — liveness, not history: a reopened workspace keeps its
        // COMPLETED request, so the client must not infer "closed" from it.
        workspaceClosed: lifecycleRow?.closedAtUtc != null,
      });
    },
  );

  app.post(
    "/v1/teams/:id/closure",
    { preHandler: requireAuthAndLegal },
    async (req, reply) => {
      const teamId = z.string().uuid().parse((req.params as { id: string }).id);
      const userId = getAuthUserId(req);
      const body = z
        .object({
          confirmation: z.string().max(120),
          reason: z.string().max(500).optional(),
          stepUp: z
            .object({
              method: z.enum(["password", "mfa"]).optional(),
              currentPassword: z.string().optional(),
              code: z.string().optional(),
            })
            .optional(),
        })
        .parse(req.body ?? {});

      if (!(await requireWorkspaceOwner(teamId, userId, req))) {
        return reply.code(403).send({ error: { code: "owner_required" } });
      }

      // KIND FIRST (LIFE-02). A Personal Workspace ends only with its account
      // and an Organization Workspace only through organization offboarding;
      // neither is something more confirmation could resolve. The route used
      // to demand a step-up and then persist a BLOCKED request for exactly
      // that unresolvable blocker. It is refused here, before step-up, and
      // nothing is written.
      const lifecycleTeam = await prisma.team.findUnique({
        where: { id: teamId },
        select: { workspaceKind: true, isPersonal: true, billingPlan: true },
      });
      const lifecyclePolicy = resolveWorkspaceLifecyclePolicy(
        lifecycleTeam
          ? resolveWorkspaceKind({
              teamLoaded: true,
              workspaceKind: lifecycleTeam.workspaceKind,
              isPersonal: lifecycleTeam.isPersonal,
              billingPlan: lifecycleTeam.billingPlan,
            })
          : null,
      );
      if (!lifecyclePolicy.closable) {
        return sendBusinessRefusal(req, reply, 409, {
          code: "WORKSPACE_KIND_NOT_CLOSABLE",
          message:
            lifecyclePolicy.kind === "PERSONAL"
              ? "A Personal Workspace closes only when you close your account (Settings → Privacy → Close account)."
              : lifecyclePolicy.kind === "ORGANIZATION"
                ? "An Organization Workspace ends only through your organization's offboarding."
                : "This workspace can't be closed here. Contact support if you need help.",
          state: "ACTIVE",
          nextAction: lifecyclePolicy.nextAction,
        });
      }

      // Typed confirmation — validated SERVER-SIDE, never a boolean.
      if (
        body.confirmation.trim().toLowerCase() !==
        WORKSPACE_CLOSURE_CONFIRMATION_PHRASE
      ) {
        return reply.code(400).send({
          error: {
            code: "confirmation_mismatch",
            message: `Type "${WORKSPACE_CLOSURE_CONFIRMATION_PHRASE}" to confirm.`,
          },
        });
      }

      const stepUp = await verifyAccountStepUp({
        req,
        reply,
        userId,
        action: "workspace_closure_request",
        proof: body.stepUp,
      });
      if (!stepUp.ok) {
        return reply.code(stepUp.denial.status).send(stepUp.denial.body);
      }

      const open = await prisma.workspaceClosureRequest.findFirst({
        where: {
          teamId,
          status: { in: [...ACTIVE_WORKSPACE_CLOSURE_STATUSES] },
        },
        select: { id: true },
      });
      if (open) {
        return reply.code(409).send({
          error: {
            code: "closure_request_active",
            message: "A closure request for this workspace is already open.",
          },
        });
      }

      const { blockers } = await evaluateWorkspaceClosurePreflight(teamId);
      if (blockers.length > 0) {
        // The request row and its audit commit together (members audit AUD-01).
        await prisma.$transaction(async (tx) => {
          const blocked = await tx.workspaceClosureRequest.create({
            data: {
              teamId,
              requestedByUserId: userId,
              status: "BLOCKED",
              reason: body.reason ?? null,
              blockersJson: JSON.stringify(blockers),
            },
            select: { id: true },
          });
          await emitTenantAudit(
            {
              action: "identity.workspace_closure_blocked",
              outcome: "denied",
              denialReason: "closure_blocked",
              sourceApp: "API",
              actorUserId: userId,
              workspaceId: teamId,
              resourceType: "workspace_closure_request",
              resourceId: blocked.id,
              correlationId: req.id,
              resultingState: "BLOCKED",
              metadata: { blockers: blockers.map((b) => b.code) },
            },
            tx as never,
          );
        });
        return reply
          .code(409)
          .send({ error: { code: "closure_blocked" }, blockers });
      }

      const coolingOffEndsAtUtc = new Date(
        Date.now() + WORKSPACE_CLOSURE_COOLING_OFF_MS,
      );
      const created = await prisma.$transaction(async (tx) => {
        const row = await tx.workspaceClosureRequest.create({
          data: {
            teamId,
            requestedByUserId: userId,
            status: "COOLING_OFF",
            reason: body.reason ?? null,
            coolingOffEndsAtUtc,
          },
          select: WORKSPACE_CLOSURE_SELECT,
        });
        await emitTenantAudit(
          {
            action: "identity.workspace_closure_requested",
            outcome: "success",
            sourceApp: "API",
            actorUserId: userId,
            workspaceId: teamId,
            resourceType: "workspace_closure_request",
            resourceId: row.id,
            correlationId: req.id,
            resultingState: "COOLING_OFF",
            metadata: {
              coolingOffEndsAtUtc: coolingOffEndsAtUtc.toISOString(),
            },
          },
          tx as never,
        );
        return row;
      });
      return reply.code(201).send({ request: created });
    },
  );

  app.post(
    "/v1/teams/:id/closure/:requestId/cancel",
    { preHandler: requireAuthAndLegal },
    async (req, reply) => {
      const params = z
        .object({ id: z.string().uuid(), requestId: z.string().uuid() })
        .parse(req.params);
      const userId = getAuthUserId(req);
      if (!(await requireWorkspaceOwner(params.id, userId, req))) {
        return reply.code(403).send({ error: { code: "owner_required" } });
      }

      const cancelled = await prisma.$transaction(async (tx) => {
        const moved = await tx.workspaceClosureRequest.updateMany({
          where: {
            id: params.requestId,
            teamId: params.id,
            status: { in: [...CANCELLABLE_WORKSPACE_CLOSURE_STATUSES] },
          },
          data: { status: "CANCELLED", cancelledAtUtc: new Date() },
        });
        if (moved.count > 0) {
          await emitTenantAudit(
            {
              action: "identity.workspace_closure_cancelled",
              outcome: "success",
              sourceApp: "API",
              actorUserId: userId,
              workspaceId: params.id,
              resourceType: "workspace_closure_request",
              resourceId: params.requestId,
              correlationId: req.id,
              resultingState: "CANCELLED",
              metadata: {},
            },
            tx as never,
          );
        }
        return moved;
      });
      if (cancelled.count === 0) {
        const exists = await prisma.workspaceClosureRequest.findFirst({
          where: { id: params.requestId, teamId: params.id },
          select: { id: true },
        });
        if (!exists) {
          return reply.code(404).send({ error: { code: "closure_not_found" } });
        }
        return reply
          .code(409)
          .send({ error: { code: "closure_not_cancellable" } });
      }

      const row = await prisma.workspaceClosureRequest.findFirst({
        where: { id: params.requestId, teamId: params.id },
        select: WORKSPACE_CLOSURE_SELECT,
      });
      return reply.code(200).send({ request: row });
    },
  );

  // ---------------------------------------------------------------------------
  // PHASE 4 §7.4 (2026-07-22) — OWNED-workspace ownership transfer + reopen.
  // Both flows live in workspace-lifecycle.service.ts (fail-closed kind
  // matrix + orchestrated membership legs); routes gate identity + step-up.
  // ---------------------------------------------------------------------------

  app.post(
    "/v1/teams/:id/transfer-ownership",
    { preHandler: requireAuthAndLegal },
    async (req, reply) => {
      const teamId = z.string().uuid().parse((req.params as { id: string }).id);
      const userId = getAuthUserId(req);
      const body = z
        .object({
          newOwnerUserId: z.string().uuid(),
          stepUp: z
            .object({
              method: z.enum(["password", "mfa"]).optional(),
              currentPassword: z.string().optional(),
              code: z.string().optional(),
            })
            .optional(),
        })
        .parse(req.body ?? {});

      if (!(await requireWorkspaceOwner(teamId, userId, req))) {
        return reply.code(403).send({ error: { code: "owner_required" } });
      }

      const stepUp = await verifyAccountStepUp({
        req,
        reply,
        userId,
        action: "workspace_ownership_transfer",
        proof: body.stepUp,
      });
      if (!stepUp.ok) {
        return reply.code(stepUp.denial.status).send(stepUp.denial.body);
      }

      try {
        // PRO-T1-06 / DEC-18 — the owner OFFERS; nothing moves until the
        // named recipient accepts with their own step-up. `transfer` keeps
        // its old fields (plus `pending`) so an installed client still reads
        // a success shape; `offer` is the new authority.
        const offer = await offerWorkspaceOwnership({
          teamId,
          actorUserId: userId,
          newOwnerUserId: body.newOwnerUserId,
          correlationId: req.id,
        });
        return reply.code(202).send({
          offer,
          pendingAcceptance: true,
          transfer: { teamId, fromUserId: userId, toUserId: body.newOwnerUserId, pending: true },
        });
      } catch (err) {
        const e = err as Error & { statusCode?: number; code?: string };
        if (typeof e.statusCode === "number" && typeof e.code === "string") {
          return reply
            .code(e.statusCode)
            .send({ error: { code: e.code.toLowerCase() } });
        }
        throw err;
      }
    },
  );

  // ---------------------------------------------------------------------------
  // PRO-T1-06 / DEC-18 — the ownership offer: read (owner or recipient),
  // accept (recipient + step-up), decline (recipient), cancel (owner).
  // ---------------------------------------------------------------------------
  const sendLifecycleError = (reply: FastifyReply, err: unknown) => {
    const e = err as Error & { statusCode?: number; code?: string };
    if (typeof e.statusCode === "number" && typeof e.code === "string") {
      return reply.code(e.statusCode).send({ error: { code: e.code.toLowerCase() } });
    }
    throw err;
  };

  app.get(
    "/v1/teams/:id/ownership-offer",
    { preHandler: requireAuthAndLegal },
    async (req, reply) => {
      const teamId = z.string().uuid().parse((req.params as { id: string }).id);
      const userId = getAuthUserId(req);
      const offer = await readPendingOwnershipOffer({ teamId, userId });
      return reply.code(200).send({ offer });
    },
  );

  app.post(
    "/v1/teams/:id/ownership-offer/:offerId/accept",
    { preHandler: requireAuthAndLegal },
    async (req, reply) => {
      const params = z.object({ id: z.string().uuid(), offerId: z.string().uuid() }).parse(req.params);
      const userId = getAuthUserId(req);
      const body = z
        .object({
          stepUp: z
            .object({
              method: z.enum(["password", "mfa"]).optional(),
              currentPassword: z.string().optional(),
              code: z.string().optional(),
            })
            .optional(),
        })
        .passthrough()
        .parse(req.body ?? {});
      // The recipient is asked for proof only for an offer addressed to them:
      // anyone else gets the uniform not-found first.
      const offer = await readPendingOwnershipOffer({ teamId: params.id, userId });
      if (!offer || offer.id !== params.offerId || offer.toUserId !== userId) {
        return reply.code(404).send({ error: { code: "ownership_offer_not_found" } });
      }
      const stepUp = await verifyAccountStepUp({
        req,
        reply,
        userId,
        action: "workspace_ownership_transfer",
        proof: body.stepUp,
      });
      if (!stepUp.ok) return reply.code(stepUp.denial.status).send(stepUp.denial.body);
      try {
        const transfer = await acceptWorkspaceOwnershipOffer({
          teamId: params.id,
          offerId: params.offerId,
          actorUserId: userId,
          correlationId: req.id,
        });
        await refreshTeamSeatState(params.id);
        return reply.code(200).send({ transfer });
      } catch (err) {
        return sendLifecycleError(reply, err);
      }
    },
  );

  for (const [suffix, outcome] of [
    ["decline", "DECLINED"],
    ["cancel", "CANCELLED"],
  ] as const) {
    app.post(
      `/v1/teams/:id/ownership-offer/:offerId/${suffix}`,
      { preHandler: requireAuthAndLegal },
      async (req, reply) => {
        const params = z.object({ id: z.string().uuid(), offerId: z.string().uuid() }).parse(req.params);
        const userId = getAuthUserId(req);
        try {
          const offer = await settleWorkspaceOwnershipOffer({
            teamId: params.id,
            offerId: params.offerId,
            actorUserId: userId,
            outcome,
            correlationId: req.id,
          });
          return reply.code(200).send({ offer });
        } catch (err) {
          return sendLifecycleError(reply, err);
        }
      },
    );
  }
  app.post(
    "/v1/teams/:id/reopen",
    { preHandler: requireAuthAndLegal },
    async (req, reply) => {
      const teamId = z.string().uuid().parse((req.params as { id: string }).id);
      const userId = getAuthUserId(req);

      /*
       * B3A-F-008 (free-audit 0ea0) — REOPEN ASKS FOR THE CLOSURE'S STEP-UP,
       * STAGED. Reopening restores the owner's access to a closed workspace, so
       * it takes the same account proof the closure took (verifyAccountStepUp,
       * proof in the body). The web answers the challenge today; an installed
       * native build may predate the client that does, so enforcement is an
       * operator switch, OFF unless WORKSPACE_REOPEN_STEP_UP_ENFORCED is "true".
       * When ON it applies to every caller — no client version is consulted.
       *
       * The uniform 404 comes FIRST: a non-owner or an unknown id is told
       * "not found" exactly as the service tells it, and is never asked for
       * proof (asking would say the workspace exists). The service repeats the
       * owner check inside its transaction.
       */
      if (process.env[WORKSPACE_REOPEN_STEP_UP_FLAG] === "true") {
        const body = z
          .object({
            stepUp: z
              .object({
                method: z.enum(["password", "mfa"]).optional(),
                currentPassword: z.string().optional(),
                code: z.string().optional(),
              })
              .optional(),
          })
          .passthrough()
          .parse(req.body ?? {});
        const owned = await prisma.team.findUnique({
          where: { id: teamId },
          select: { ownerUserId: true },
        });
        if (!owned || owned.ownerUserId !== userId) {
          return reply.code(404).send({ error: { code: "team_not_found" } });
        }
        const stepUp = await verifyAccountStepUp({
          req,
          reply,
          userId,
          action: "workspace_reopen",
          proof: body.stepUp,
        });
        if (!stepUp.ok) {
          return reply.code(stepUp.denial.status).send(stepUp.denial.body);
        }
      }

      try {
        const result = await reopenClosedWorkspace({
          teamId,
          actorUserId: userId,
          correlationId: req.id,
        });
        return reply.code(200).send({ reopened: result });
      } catch (err) {
        const e = err as Error & { statusCode?: number; code?: string };
        if (typeof e.statusCode === "number" && typeof e.code === "string") {
          return reply
            .code(e.statusCode)
            .send({ error: { code: e.code.toLowerCase() } });
        }
        throw err;
      }
    },
  );
}