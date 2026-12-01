/**
 * Phase 25 — Reviewer Operations Intelligence + SLA Engine routes.
 *
 *   GET  /v1/reviewer-ops/queue?teamId&queue&limit   (queue also AWAITING_SECOND_REVIEW | AWAITING_ADJUDICATION)
 *   GET  /v1/reviewer-ops/dashboard?teamId
 *   GET  /v1/reviewer-ops/workspace/:workflowId?teamId
 *   GET  /v1/reviewer-ops/workload?teamId&limit
 *
 *   POST /v1/reviewer-ops/reviews/:workflowId/assign
 *   POST /v1/reviewer-ops/reviews/:workflowId/reassign
 *   POST /v1/reviewer-ops/reviews/:workflowId/start
 *   POST /v1/reviewer-ops/reviews/:workflowId/pause
 *   POST /v1/reviewer-ops/reviews/:workflowId/resume
 *   POST /v1/reviewer-ops/reviews/:workflowId/request-info
 *   POST /v1/reviewer-ops/reviews/:workflowId/approve
 *   POST /v1/reviewer-ops/reviews/:workflowId/reject
 *
 *   GET  /v1/reviewer-ops/escalations?teamId&status&severity&reason
 *   POST /v1/reviewer-ops/escalations/:id/acknowledge
 *   POST /v1/reviewer-ops/escalations/:id/reassign
 *   POST /v1/reviewer-ops/escalations/:id/resolve
 *   POST /v1/reviewer-ops/escalations/:id/suppress
 *
 *   POST /v1/reviewer-ops/reconcile (cron-secret protected)
 *
 * Auth posture:
 *   - All routes (except reconcile) use `requireAuth` + a Phase 17
 *     workspace-membership gate (404 on non-member, anti-enumeration).
 *   - Reviewer actions gate on `evidence_request.review`.
 *   - Reconcile uses a shared-secret header (REVIEWER_OPS_CRON_SECRET
 *     or INTEGRATION_CRON_SECRET fallback).
 *   - Errors map to the Phase 25 ReviewerOpsErrorCode catalog.
 */

import { loadReviewerIdentities, withReviewerIdentity } from "../services/reviewer-ops/reviewer-identity.service.js";
import { listReminders } from "../services/reviewer-ops/reminder-engine.service.js";
import { advanceSweepCursor, afterCursor, readSweepCursor } from "../services/reviewer-ops/sweep-cursor.js";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { queryBoolean } from "../http/query-boolean.js";
import {
  ReviewerOpsBulkInputSchema,
  ReviewerOpsSavedViewFilterSchema,
  ReviewerOpsSlaPolicySchema,
  REVIEWER_OPS_BULK_ITEM_ERRORS,
  REVIEWER_OPS_QUEUE_TYPES,
  REVIEW_ESCALATION_REASONS,
  REVIEW_ESCALATION_STATUSES,
  SAVED_VIEW_VISIBILITIES,
  isReviewOpenDbStatus,
  projectEscalationMoves,
  stringContainsForbiddenOverclaim,
  type SavedViewVisibility,
} from "@proovra/shared";

import { prisma } from "../db.js";
import * as prismaPkg from "@prisma/client";
import type { Prisma } from "@prisma/client";
import { appendReviewerAuditEventTx } from "../services/evidence-review/reviewer-audit.service.js";
import { loadEvidenceAnalysisSnapshots } from "../services/ai/evidence-analysis-snapshot.service.js";
import { requireAuth } from "../middleware/auth.js";
import {
  cronSecretMatches,
  readCronSecretFromEnvs,
  REVIEWER_OPS_CRON_HEADER,
} from "../middleware/cron-secret.js";
// PHASE 12 REMEDIATION — AUTH-005 (2026-08-06). The ONE authorization
// authority for this surface; see `requireReviewerActor` below.
import {
  assertMintedAuthorizedWorkspaceContext,
  contextHasCapability,
  evaluateAuthorizedWorkspace,
  type AuthorizedWorkspaceContext,
} from "../middleware/authorize.js";
import { requestWorkspaceCandidate, workspaceMismatchRefusal } from "../services/access/request-workspace.js";
import {
  ReviewerOpsError,
  approveReview,
  precheckReviewVerdict,
  projectWorkflow,
  assignReviewerToWorkflow,
  buildDashboard,
  recordResponseReceived,
  getReviewerOpsWorkspace,
  listReviewerOpsQueue,
  REVIEWER_OPS_HANDOFF_QUEUE_TYPES,
  pauseReview,
  resumeReview,
  rejectReview,
  requestInformation,
  runReconcile,
  startReview,
  type LifecycleActorContext,
} from "../services/reviewer-ops/reviewer-operations-engine.service.js";
import { projectQueueIntelligence } from "../services/reviewer-ops/queue-intelligence.service.js";
import { reevaluateSecondReviewPolicyHolds } from "../services/reviewer-ops/second-review-reevaluation.service.js";
import { emitTenantAudit } from "../services/audit/tenant-audit.service.js";
import { ReviewOperationError, precheckLifecycleTransition, recordLifecycleTransition } from "../services/review-operations/review-operations.service.js";
import {
  EscalationEngineError,
  acknowledgeEscalation,
  countEscalations,
  escalationMoveRefusal,
  loadEscalationRowContext,
  annotateEscalationAssignees,
  createEscalation,
  listEscalations,
  reassignEscalation,
  precheckEscalationMove,
  resolveEscalation,
  suppressEscalation,
} from "../services/reviewer-ops/escalation-engine.service.js";
import {
  computeReviewerWorkload,
  listAssignableReviewers,
  listLatestWorkloadSnapshots,
  suggestReviewers,
} from "../services/reviewer-ops/workload.service.js";
import {
  loadWorkspaceReviewerOpsFlags,
  resolveEffectiveSlaPolicy,
  slaClearsToPolicyPatch,
  slaOverridesToPolicyPatch,

} from "../services/reviewer-ops/sla-policy.service.js";
import { requireStepUpForSensitiveAction } from "../services/identity-security/step-up-middleware.js";
import {
  computeReviewStepUpReadiness,
  evaluatePrimaryReauthEligibility,
  projectPolicyViewer,
} from "../services/identity-security/step-up-primary-reauth.js";
// THE ONE commercial authority for review — the same capability ladder the
// single-item Review routes, the reviewer workspace and platform-context read.
import {
  workspaceIncludesReviewCapability,
  type ReviewCapability,
} from "../services/billing-enforcement.service.js";
import {
  enforceReviewActionGate,
  enforceReviewBulkDoorGate,
  gateForVerdict,
  holdsReviewBulkAuthority,
  workflowIdsInReach,
} from "../services/reviewer-ops/review-action-gate.js";
import { evidenceVisibleThroughCasesWhere } from "../services/cases/case-visibility.js";
import {
  GovernancePolicyVersionConflictError,
  type GovernancePolicyPatch,
  loadWorkspaceGovernancePolicyVersion,
  updateWorkspaceGovernancePolicyWithVersion,
} from "../services/governance.service.js";
import { executeBulkTriage } from "../services/reviewer-ops/bulk-triage.service.js";
import { captureException } from "../observability/sentry.js";
import {
  createReviewerOpsSavedView,
  deleteReviewerOpsSavedView,
  listReviewerOpsSavedViews,
} from "../services/reviewer-ops/saved-queue-views.service.js";
import {
  getEscalationAnalytics,
  getReviewerPerformance,
} from "../services/reviewer-ops/analytics.service.js";
import { bump } from "../services/ops/metrics.service.js";
import { safeEmitSecurityEvent } from "../services/security/security-event.service.js";
// Phase RW3-2 — reviewer-role capability resolver. Reused so the new
// /assignable-reviewers endpoint requires the same `review.assign`
// capability that the bulk-assign action itself requires. Without this
// the picker would surface team members that cannot in fact be
// assigned to, which would be a misleading UI signal.
// PHASE 12 REMEDIATION — AUTH-005 (2026-08-06). The reviewer-role resolver
// import is REMOVED from this file. It was a second capability vocabulary
// derived from a role this file read for itself, status-blind; every gate
// here now reads the canonical capability set on the proven
// `AuthorizedWorkspaceContext`. The reviewer-role registry itself is
// unchanged and still serves the reviewer-workspace surfaces.
// Phase RW3-3 — pending-QC count for the discovery card on /review/queues.
// Reused service that backs /v1/reviewer/qc/samples; bounded `count()`
// query, no row enumeration, no PII surface.
import { countPendingQcSamples } from "../services/reviewer-workspace/qc-sample.service.js";
import { buildReviewerOpsRuntimeProbe } from "../services/reviewer-ops/reviewer-ops-runtime-probe.service.js";
// Track 1C — canonical review-decision authority. The multi-stage
// decision POST below no longer writes WorkflowReviewDecision rows
// inline: the canonical service appends the immutable row AND derives
// the workflow.status projection in ONE transaction. The GET route
// shares the same derivation helpers so read + write cannot drift.
import { callerHasCapability, resolveReviewerRole } from "../services/reviewer-workspace/reviewer-roles.js";
import {
  ReviewDecisionAuthorityError,
  loadCurrentRoundDecisionState,
  recordReviewDecision as recordCanonicalReviewDecision,
  precheckReviewDecision,
} from "../services/reviewer-ops/review-decision.service.js";
import { classifyCurrentRounds, countEligibleSecondReviewers } from "../services/reviewer-ops/review-handoff.service.js";

// -----------------------------------------------------------------------------
// Auth helpers — 404-on-non-member + reviewer-capability resolution
// -----------------------------------------------------------------------------

/**
 * PHASE 12 REMEDIATION — AUTH-005 (2026-08-06).
 *
 * The engine's `LifecycleActorContext` (its own input contract, unchanged),
 * carrying the PROVEN `AuthorizedWorkspaceContext` alongside it. Every
 * secondary role / capability decision in this file now reads
 * `ctx.authorized` instead of issuing its own TeamMember query.
 */
type ReviewerActorContext = LifecycleActorContext & {
  readonly authorized: AuthorizedWorkspaceContext;
};

/**
 * PHASE 12 REMEDIATION — AUTH-005 (2026-08-06).
 *
 * This gate is now built on the canonical `AuthorizedWorkspaceContext`
 * primitive, and it carries that context forward so the rest of the file
 * stops reading TeamMember rows for itself.
 *
 * What was wrong, and what changed:
 *
 *   1. FOUR STATUS-BLIND SECONDARY READS. Four sites in this file
 *      (`:647` runtime-probe, `:885` reviewer picker, `:2338` decision view,
 *      `:2438` decision write) re-loaded the TeamMember row with
 *      `select: { role: true }` — no status predicate — to derive a
 *      reviewer capability or adjudicator authority. They are all replaced
 *      by reads of the PROVEN context below, so a stored role on an
 *      inactive row can no longer reach a capability decision even if the
 *      upstream gate were ever bypassed or reordered.
 *
 *   2. ORGANIZATION LIFECYCLE FAILED OPEN. The old body checked
 *      `member.status !== "ACTIVE"` and nothing else. It called
 *      `evaluateMemberAccess` only to compute the ADVISORY
 *      `isReviewerCapable` flag — a denial there produced `false`, never a
 *      denial — so an ORGANIZATION workspace under a SUSPENDED or ARCHIVED
 *      CUSTOMER organization stayed fully readable on this surface. The
 *      primitive now enforces workspace kind and Organization lifecycle as
 *      part of admission.
 *
 * Admission is UNCHANGED in breadth: the baseline permission is
 * `evidence.read`, which every canonical role holds (OWNER, ADMIN,
 * REVIEWER, CONTRIBUTOR, VIEWER), so exactly the set of members admitted
 * before is admitted now. Write operations continue to re-check their own
 * capability, and they now do so against the proven capability set.
 *
 * The bounded denial vocabulary is preserved verbatim — a non-member still
 * receives `404 not_found` and an inactive member still receives
 * `403 REVIEW_ACTOR_BLOCKED / member_inactive` — so no existing client or
 * behavioural expectation changes shape. The newly-enforced lifecycle
 * denials reuse the same bounded envelope.
 */
async function requireWorkflowInReach(
  ctx: ReviewerActorContext,
  reply: FastifyReply,
  workflowId: string,
  notFound: "engine" | "plain" = "engine",
): Promise<boolean> {
  const open = await workflowIdsInReach({
    teamId: ctx.teamId,
    userId: ctx.actorUserId,
    workflowIds: [workflowId],
  });
  if (open.has(workflowId)) return true;
  // The caller's own 404 for a workflow that does not exist, so a record closed
  // by a restricted case cannot be told from a missing one (WORKFLOW-003).
  reply
    .code(404)
    .send({
      error:
        notFound === "plain"
          ? { code: "not_found" }
          : { code: "REVIEW_WORKFLOW_NOT_FOUND", details: null },
    });
  return false;
}

async function requireReviewerActor(
  req: FastifyRequest,
  reply: FastifyReply,
  teamId: string,
  surface: ReviewerOpsSurface,
): Promise<ReviewerActorContext | null> {
  // T-042 (stage B) — a mutation whose body or query names a workspace other
  // than the active-workspace header is refused before anything is read.
  const mismatch = workspaceMismatchRefusal(req, teamId);
  if (mismatch) {
    reply.code(409).send(mismatch);
    return null;
  }
  const outcome = await evaluateAuthorizedWorkspace(req, {
    workspaceId: teamId,
    // Baseline: "you are an ACTIVE member of a live workspace". Held by
    // every canonical role, so this admits exactly the prior set.
    permission: "evidence.read",
    // Deny shapes are mapped explicitly below, so the primitive's own
    // anti-enumeration rewrite is not used here.
    antiEnumeration: false,
  });
  if (!outcome.allowed) {
    if (outcome.reasonCode === "no_actor" || outcome.reasonCode === "missing_team_id") {
      reply.code(404).send({ error: { code: "not_found" } });
      return null;
    }
    if (outcome.reasonCode === "missing_actor") {
      reply.code(401).send({ error: { code: "unauthenticated" } });
      return null;
    }
    // member_not_active / member_access_expired / organization_not_active /
    // workspace_kind_unresolved / permission_not_granted /
    // support_access_denied / authorization_unavailable all conceal behind
    // the surface's existing bounded envelope, carrying the canonical
    // reason code so operators can still triage.
    reply.code(outcome.httpStatus === 503 ? 503 : 403).send({
      error: {
        code: "REVIEW_ACTOR_BLOCKED",
        reason:
          outcome.reasonCode === "member_not_active"
            ? "member_inactive"
            : outcome.reasonCode,
      },
    });
    return null;
  }
  const authorized = outcome.context;
  // The commercial gate, AFTER admission: a non-member has already been
  // answered 404 above and learns nothing about the plan.
  if (
    surface !== "history" &&
    !(await workspaceIncludesReviewCapability(authorized.workspaceId, surface))
  ) {
    sendReviewCapabilityNotIncluded(req, reply, surface);
    return null;
  }
  return {
    teamId: authorized.workspaceId,
    actorUserId: authorized.userId,
    // Reviewer capability is now read from the PROVEN capability set rather
    // than from a second `evaluateMemberAccess` round-trip. Anyone WITHOUT
    // it can still view (so admins can dashboard); write operations re-check.
    isReviewerCapable: contextHasCapability(
      authorized,
      "evidence_request.review",
    ),
    mayActOnOthersReviews: contextHasCapability(authorized, "review.assign"),
    isServiceAccount: false,
    authorized,
  };
}

/**
 * REVIEW ENTITLEMENT (2026-10-24).
 *
 * Every route in this file used to authorize through `requireReviewerActor` +
 * `requireReviewerCapable`, which answer RBAC only (`evidence_request.review`).
 * Neither asked whether the workspace's PLAN includes what the route does, so
 * an admin of a workspace downgraded below TEAM could still bulk Escalate,
 * Close, Assign and prioritise workflows that the single-item Review routes
 * refuse. The answer now comes from the one commercial review-capability
 * ladder (`workspaceIncludesReviewCapability`) — the same authority the
 * single-item routes, the reviewer workspace and platform-context use — asked
 * inside the actor gate, so no route here can skip it without stating which
 * capability it exercises:
 *
 *   BASIC_RECORD_REVIEW        the record-level lifecycle and its notes and
 *                              verdicts (PRO and above).
 *   REVIEW_ASSIGNMENTS         assigning or reassigning OTHER reviewers, and
 *                              the pickers that exist for it (TEAM and above).
 *   REVIEW_TASKS_AND_QUEUES    the shared queue / dashboard / workload /
 *                              saved-view / analytics / SLA surface (TEAM
 *                              and above).
 *   REVIEW_ESCALATION          the shared escalation routing surface (TEAM
 *                              and above).
 *   BULK_REVIEW_OPERATIONS     bulk triage (TEAM and above).
 *   "history"                  the EXISTING decision log and notes of one
 *                              workflow. A downgrade preserves Review history
 *                              and keeps it readable under the existing access
 *                              rules; adding to it needs a capability again.
 */
type ReviewerOpsSurface = ReviewCapability | "history";

/**
 * The typed refusal: 403 (the caller is a proven ACTIVE member, so nothing is
 * disclosed), `ENTITLEMENT_REQUIRED` naming the capability. A plain reply
 * that never reaches the error handler, so never Sentry.
 */
function sendReviewCapabilityNotIncluded(
  req: FastifyRequest,
  reply: FastifyReply,
  capability: ReviewCapability,
): void {
  reply.code(403).send({
    error: {
      code: "ENTITLEMENT_REQUIRED",
      reason: "reviewer_operations_not_included",
      entitlement: capability,
      requestId: req.id,
    },
  });
}

function requireReviewerCapable(
  ctx: LifecycleActorContext,
  reply: FastifyReply,
): boolean {
  if (!ctx.isReviewerCapable) {
    reply.code(403).send({
      error: {
        code: "REVIEW_PERMISSION_DENIED",
        reason: "reviewer_required",
        // 2026-12-01 — every refusal carries `details.reason` (TEAM-SPEC
        // §2.2), so the web reads a guard refusal like an engine one; the
        // top-level `reason` stays for older clients.
        details: { reason: "reviewer_required" },
      },
    });
    return false;
  }
  return true;
}

/**
 * Members audit REV-05 / defect 4 (2026-10-25) — HANDING WORK TO SOMEONE is the
 * `review.assign` capability, on every assignment route here exactly as on the
 * bulk path (`/v1/review-operations/bulk` ASSIGN) and the assignee picker.
 * Single assign, reassign, escalation reassign and an escalation routed to a
 * NAMED person used to gate the assigner on `evidence_request.review` alone;
 * the two coincide for the built-in roles but diverge for delegated capability
 * grants, so a member granted only the reviewer permission could hand reviews
 * out. Read from the PROVEN capability set (role + live grants).
 */
function requireReviewAssigner(
  ctx: ReviewerActorContext,
  reply: FastifyReply,
): boolean {
  if (!contextHasCapability(ctx.authorized, "review.assign")) {
    reply.code(403).send({
      error: {
        code: "REVIEW_PERMISSION_DENIED",
        reason: "review_assign_required",
        details: { reason: "review_assign_required" },
      },
    });
    return false;
  }
  return true;
}

// Phase R5 — bulk reviewer operations require the GRANULAR `review.bulk`
// capability (SUPERVISOR / REVIEW_ADMIN in the canonical reviewer-role
// model), NOT merely the boolean `evidence_request.review` reviewer flag.
//
// Finding F38: `POST /v1/reviewer-ops/reviews/bulk` gated only on
// `requireReviewerCapable` (the boolean), yet `executeBulkTriage` supports
// an ASSIGN action. That let a plain reviewer (MEMBER → REVIEWER role, which
// lacks `review.assign` / `review.bulk`) bulk-ASSIGN workflows they could
// NOT single-assign — the single-assign routes here already require
// `callerHasCapability(..., "review.assign")`. It also diverged from the
// parallel reviewer-workspace bulk surface, which requires `review.bulk`.
// This gate makes the authority identical across the single-assign route,
// this bulk route, and the reviewer-workspace bulk route (R5 mandate: no
// user gets different authority depending on which route/API is used). It
// is strictly a TIGHTENING — it never grants an action the boolean gate
// previously denied.
// AUTH-005 — this helper also re-read the TeamMember row with no status
// predicate. It now reads the PROVEN capability set. `review.escalate` is
// the canonical permission for the SUPERVISOR tier the former
// `review.bulk` reviewer-capability denoted (OWNER + ADMIN + REVIEWER hold
// `review.escalate`; the reviewer matrix granted `review.bulk` to
// SUPERVISOR + REVIEW_ADMIN, i.e. workspace ADMIN + OWNER) — so it is
// combined with an explicit administrative-tier role floor to preserve the
// exact admission set rather than widen it.

/**
 * PHASE 12 CORRECTIVE PASS 3 §2.1 — THE PROVEN ROLE, RE-BOUND.
 *
 * Every adjudicator / bulk-capability decision in this file reads the canonical
 * role off `ctx.authorized`. That context is genuine — it was minted by
 * `requireReviewerActor` — but these helpers receive it as a BUNDLE, and a
 * bundle can be assembled with a context that does not match the `teamId` and
 * `actorUserId` beside it. Provenance alone would accept that pairing; the
 * binding check refuses it.
 *
 * The expected values come from the bundle itself, so this is not a second
 * policy decision — it is the assertion that the bundle is internally
 * consistent, which is the one thing a consumer of a handed-in context cannot
 * take on trust.
 */
/**
 * Closure 2026-11-29 (RP-11) — the challenge write route's capability check
 * (reviewer-workspace.routes requireCap(ctx, "review.disagree")), from the
 * same stored workspace role it resolves.
 */
async function teamRoleMayDisagree(ctx: ReviewerActorContext): Promise<boolean> {
  const m = await prisma.teamMember.findUnique({
    where: { teamId_userId: { teamId: ctx.teamId, userId: ctx.actorUserId } },
    select: { role: true, status: true },
  });
  if (!m || m.status !== "ACTIVE") return false;
  return callerHasCapability(
    resolveReviewerRole({ workspaceRole: m.role as "OWNER" | "ADMIN" | "MEMBER" | "VIEWER", isPlatformAdmin: false }),
    "review.disagree",
  );
}

function provenRole(ctx: ReviewerActorContext) {
  return assertMintedAuthorizedWorkspaceContext(ctx.authorized, {
    workspaceId: ctx.teamId,
    userId: ctx.actorUserId,
  }).workspaceRole;
}

function requireReviewerBulkCapable(
  ctx: ReviewerActorContext,
  reply: FastifyReply,
): boolean {
  if (!holdsReviewBulkAuthority(provenRole(ctx), contextHasCapability(ctx.authorized, "review.escalate"))) {
    reply.code(403).send({
      error: {
        code: "REVIEW_PERMISSION_DENIED",
        reason: "review_bulk_required",
        details: { reason: "review_bulk_required" },
      },
    });
    return false;
  }
  return true;
}

// -----------------------------------------------------------------------------
// Error mapping
// -----------------------------------------------------------------------------

function sendEngineError(reply: FastifyReply, err: unknown): boolean {
  if (err instanceof ReviewerOpsError) {
    const status =
      err.code === "REVIEW_WORKFLOW_NOT_FOUND"
        ? 404
        : err.code === "REVIEW_PERMISSION_DENIED" ||
            err.code === "REVIEW_ACTOR_BLOCKED" ||
            err.code === "REVIEW_GOVERNANCE_BLOCKED"
          ? 403
          : err.code === "REVIEW_STEP_UP_REQUIRED"
            ? 401
            : // T-010 — an input refusal is a 400 on every door (it was a 409
              // here and a 400 on the canonical door).
              err.code === "REVIEW_NOTE_REQUIRED"
              ? 400
              : err.code === "REVIEW_ASSIGNEE_NOT_ELIGIBLE" ||
                err.code === "REVIEW_ASSIGNEE_NOT_PLACED"
              ? 422
              : 409;
    reply
      .code(status)
      .send({ error: { code: err.code, details: refusalDetails(status, err.code, err.details) } });
    return true;
  }
  if (err instanceof EscalationEngineError) {
    const status =
      err.code === "REVIEW_ESCALATION_NOT_FOUND" ||
      err.code === "REVIEW_WORKFLOW_NOT_FOUND"
        ? 404
        : err.code === "REVIEW_PERMISSION_DENIED"
          ? 403
          : err.code === "REVIEW_ASSIGNEE_NOT_ELIGIBLE" ||
              err.code === "REVIEW_ASSIGNEE_NOT_PLACED"
            ? 422
            : // 2026-12-01 — an input refusal is a 400 here too (T-010; the
              // ReviewerOpsError branch above already maps it so).
              err.code === "REVIEW_NOTE_REQUIRED"
              ? 400
              : 409;
    reply
      .code(status)
      .send({ error: { code: err.code, details: refusalDetails(status, err.code, err.details) } });
    return true;
  }
  return false;
}

/**
 * T-161 — the single-archive route's refusals from the lifecycle service and
 * its Close guard, in the reviewer-ops refusal shape (details.reason = the
 * service code: second_review_pending, invalid_stage_transition, …).
 */
function sendArchiveRefusal(reply: FastifyReply, err: unknown): boolean {
  if (err instanceof ReviewDecisionAuthorityError) {
    return sendEngineError(
      reply,
      new ReviewerOpsError("REVIEW_INVALID_TRANSITION", { ...(err.details ?? {}), reason: err.code }),
    );
  }
  if (err instanceof ReviewOperationError) {
    const code =
      err.code === "workflow_not_found"
        ? "REVIEW_WORKFLOW_NOT_FOUND"
        : err.code === "permission_denied"
          ? "REVIEW_PERMISSION_DENIED"
          : "REVIEW_INVALID_TRANSITION";
    return sendEngineError(reply, new ReviewerOpsError(code, { ...(err.details ?? {}), reason: err.code }));
  }
  return false;
}

/**
 * TEAM-SPEC §2.2 — every refusal a client receives carries `details.reason`.
 * A refusal raised without one states its code, lower-cased. A 404 keeps its
 * bare shape, so a missing record and a record out of reach still read alike.
 */
function refusalDetails(
  status: number,
  code: string,
  details: Record<string, unknown> | undefined,
): Record<string, unknown> | null {
  if (status === 404) return details ?? null;
  if (details && typeof details.reason === "string") return details;
  return { ...(details ?? {}), reason: code.toLowerCase() };
}

/** A concurrent policy edit: nothing was written, and the caller must re-read. */
function sendPolicyVersionConflict(reply: FastifyReply, err: unknown): boolean {
  if (!(err instanceof GovernancePolicyVersionConflictError)) return false;
  reply.code(409).send({
    error: {
      code: err.code,
      message: "This policy was changed by someone else. Reload the latest values and reapply your change.",
      details: { expectedVersion: err.expectedVersion, currentVersion: err.currentVersion },
    },
  });
  return true;
}

/**
 * Track 1C — map the canonical decision-authority error surface onto
 * the multi-stage decision route's HTTP contract. Kept OUTSIDE the
 * route handlers so every route-level catch stays a one-line
 * delegate-or-rethrow (Phase 25 route-layer error contract).
 */
function sendDecisionAuthorityError(
  reply: FastifyReply,
  err: ReviewDecisionAuthorityError,
  ctx: { callerRole: string | null; decision: string },
): void {
  // TEAM-SPEC §2.2 — every refusal carries details.reason (the authority code);
  // a sub-reason the authority attached stays as details.detail. The 404 keeps
  // its bare anti-enumeration shape.
  const out = {
    code: (status: number) => ({
      send: (body: { error: Record<string, unknown> }) => {
        if (status === 404) return reply.code(status).send(body);
        const prior = (body.error.details ?? err.details ?? {}) as Record<string, unknown>;
        const sub = typeof prior.reason === "string" && prior.reason !== err.code ? { detail: prior.reason } : {};
        return reply.code(status).send({ error: { ...body.error, details: { ...prior, ...sub, reason: err.code } } });
      },
    }),
  };
  switch (err.code) {
    case "not_assignee":
      out.code(403).send({
        error: {
          code: "not_assignee",
          reason: "Only the reviewer this review is assigned to can record its first decision.",
        },
      });
      return;
    case "second_stage_needs_reassignment":
      out.code(403).send({
        error: {
          code: "second_stage_needs_reassignment",
          reason: "The second review is recorded by the reviewer it is reassigned to, never the first reviewer.",
        },
      });
      return;
    case "use_adjudication":
      out.code(409).send({
        error: {
          code: "use_adjudication",
          reason: "The reviewers disagree. An independent owner or admin resolves it through adjudication.",
        },
      });
      return;
    case "workflow_not_found":
      out.code(404).send({ error: { code: "not_found" } });
      return;
    case "review_already_resolved":
      out.code(409).send({
        error: { code: "decision_not_allowed", reason: "review_is_resolved" },
      });
      return;
    case "stale_decision":
      out.code(409).send({
        error: {
          code: "decision_not_allowed",
          reason: "stale_decision",
          details: err.details ?? null,
        },
      });
      return;
    case "same_reviewer_blocked":
      out.code(409).send({
        error: {
          code: "same_reviewer_blocked",
          reason:
            "The reviewer who submitted the FIRST decision cannot submit the SECOND. Independence is required.",
          ...(err.details ?? {}),
        },
      });
      return;
    case "adjudicator_not_independent":
      out.code(409).send({
        error: {
          code: "adjudicator_not_independent",
          reason:
            "A reviewer who decided the FIRST or SECOND review cannot adjudicate it. Another owner or admin must.",
          ...(err.details ?? {}),
        },
      });
      return;
    case "duplicate_stage_decision":
      out.code(409).send({
        error: {
          code: "duplicate_stage_decision",
          reason: "A decision for this stage already exists.",
          ...(err.details ?? {}),
        },
      });
      return;
    case "reviewer_required":
      out.code(403).send({
        error: { code: "REVIEW_PERMISSION_DENIED", reason: "reviewer_required" },
      });
      return;
    case "adjudicator_role_required":
      out.code(403).send({
        error: {
          code: "adjudicator_role_required",
          reason:
            "Adjudication requires team OWNER or ADMIN role on this workspace.",
          callerRole: ctx.callerRole,
        },
      });
      return;
    case "reviewer_not_eligible":
      out.code(403).send({
        error: {
          code: "reviewer_not_eligible",
          reason: "The actor is no longer eligible to review this record.",
          ...(err.details ?? {}),
        },
      });
      return;
    case "coding_incomplete":
      out.code(409).send({
        error: {
          code: "coding_incomplete",
          reason: "The workspace requires complete coding before approving or rejecting.",
          ...(err.details ?? {}),
        },
      });
      return;
    case "decision_kind_not_allowed":
      out.code(400).send({
        error: {
          code: "decision_kind_not_allowed",
          reason: `${ctx.decision} is only valid at ADJUDICATION stage.`,
          ...(err.details ?? {}),
        },
      });
      return;
    case "rationale_required":
      out.code(400).send({
        error: {
          code: "rationale_required",
          reason: "All review decisions must include a rationale.",
        },
      });
      return;
    case "rationale_too_long":
      out.code(400).send({
        error: {
          code: "rationale_too_long",
          reason: "A decision rationale is at most 4000 characters.",
          ...(err.details ?? {}),
        },
      });
      return;
    case "forbidden_wording":
      out.code(403).send({ error: { code: "REVIEW_PERMISSION_DENIED", details: { reason: "forbidden_wording" } } });
      return;
    // PRO-R2-01 — a verdict not allowed from the review's current stage
    // (e.g. APPROVE on an ASSIGNED, not-started review) is a typed 409, like
    // a stale decision; it used to fall through with no reply at all.
    case "decision_not_from_stage":
      out.code(409).send({
        error: {
          code: "decision_not_allowed",
          reason: "decision_not_from_stage",
          details: err.details ?? null,
        },
      });
      return;
    default:
      // No authority refusal may ever leave the request unanswered.
      out.code(409).send({
        error: { code: "decision_not_allowed", reason: String((err as { code?: unknown }).code ?? "unknown") },
      });
      return;
  }
}

// -----------------------------------------------------------------------------
// Param + body schemas
// -----------------------------------------------------------------------------

/** The workspace the all-teams reconcile sweep resumes after (WORKFLOW-012). */
const REVIEWER_TEAM_SWEEP_CURSOR = "reviewer_ops_reconcile_teams";

const TeamIdQuery = z.object({ teamId: z.string().uuid() });
const ParamsWorkflowId = z.object({ workflowId: z.string().uuid() });
const ParamsId = z.object({ id: z.string().uuid() });

const BoundedNote = z.string().min(1).max(1000);
/**
 * T-010 — the legacy verdict doors (approve / reject / request-info) take the
 * note as-is and let THE decision authority apply the one input schema
 * (non-empty, at most 4000 characters, forbidden wording), so every door
 * refuses the same input with the same details.reason. The bound here only
 * caps the request body.
 */
const DecisionNote = z.string().max(16000);

/**
 * Per-team wrapper around `runReconcile()` used by the all-teams
 * sweep. A failure for one team must NOT abort the rest of the
 * sweep — we capture the error into a structured result and let the
 * loop carry on. The route catch-block contract (every `catch (err)`
 * must call `sendEngineError` or `throw err`) is honored by isolating
 * the try/catch inside this helper, which lives outside any route
 * handler.
 */
async function runReconcileSafely(input: {
  teamId: string;
  batchSize?: number;
}): Promise<
  | { ok: true; result: Awaited<ReturnType<typeof runReconcile>> }
  | { ok: false; error: string }
> {
  try {
    const result = await runReconcile({
      teamId: input.teamId,
      batchSize: input.batchSize,
    });
    return { ok: true, result };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : "unknown_error",
    };
  }
}

// -----------------------------------------------------------------------------
// Routes
// -----------------------------------------------------------------------------

/**
 * F-06 — the name a surface shows for who requested independent review. Only
 * a display name (never an address); an unnamed account reads as a member.
 */
async function displayNameOf(userId: string | null): Promise<string | null> {
  if (!userId) return null;
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { displayName: true } }).catch(() => null);
  return u?.displayName?.trim() || "a workspace member";
}

export async function reviewerOpsRoutes(app: FastifyInstance) {
  // ===========================================================================
  // GET /v1/reviewer-ops/queue
  // ===========================================================================

  app.get(
    "/v1/reviewer-ops/queue",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      // Phase O Stage 3 (Sentry NODE-1G repair):
      //   - Operators previously hit a ZodError when calling without
      //     `teamId` OR with `limit > 100`. The ZodError leaked through
      //     the central error handler as a 500 (captured by Sentry).
      //   - Resolve teamId from the canonical workspace context
      //     (`user.currentWorkspaceId`) when the query omits it. Then
      //     run Zod (safeParse) against the resolved object. The
      //     limit cap is preserved (≤100) but now surfaces as a
      //     bounded INVALID_QUERY 400 instead of a 500.
      const rawQuery = (req.query ?? {}) as {
        teamId?: string;
        queue?: string;
        limit?: string | number;
        cursor?: string;
      };
      let resolvedTeamId = rawQuery.teamId;
      if (!resolvedTeamId) {
        const candidate = await requestWorkspaceCandidate(req);
        if (!candidate) {
          return reply.code(400).send({
            error: {
              code: "WORKSPACE_CONTEXT_REQUIRED",
              message: "Select a workspace to view the reviewer queue.",
              requestId: req.id,
            },
          });
        }
        resolvedTeamId = candidate;
      }
      const QueueQuery = z.object({
        teamId: z.string().uuid(),
        // TEAM-SPEC R3 — plus the handoff slices AWAITING_SECOND_REVIEW and
        // AWAITING_ADJUDICATION (same projection, paging and reach).
        queue: z
          .enum([...REVIEWER_OPS_QUEUE_TYPES, ...REVIEWER_OPS_HANDOFF_QUEUE_TYPES])
          .default("UNASSIGNED"),
        // `.max(100).optional().default(50)` matches the audit
        // direction. The cap is preserved; the default makes the
        // limit explicitly bounded rather than implicitly so.
        limit: z.coerce.number().int().min(1).max(100).optional().default(50),
        // Phase RW3 — honest cursor pagination. Cursor is the id of
        // the LAST row returned by the previous page; the service
        // uses it as the Prisma cursor anchor and skips it (so no
        // overlap). UUID-shape enforced here; any deviation surfaces
        // as INVALID_CURSOR rather than leaking a Prisma error.
        cursor: z.string().uuid().optional(),
      });
      const parsed = QueueQuery.safeParse({
        ...rawQuery,
        teamId: resolvedTeamId,
      });
      if (!parsed.success) {
        // Phase RW3 — if the only failing field is `cursor`, surface
        // a dedicated INVALID_CURSOR 400 so the frontend can stop
        // forwarding a broken cursor without dumping the whole page.
        const cursorOnly =
          parsed.error.issues.length > 0 &&
          parsed.error.issues.every(
            (issue) => issue.path.join(".") === "cursor",
          );
        if (cursorOnly) {
          return reply.code(400).send({
            error: {
              code: "INVALID_CURSOR",
              message: "Pagination cursor is not a valid workflow id.",
              requestId: req.id,
            },
          });
        }
        const fieldSummary = parsed.error.issues
          .map((issue) => issue.path.join("."))
          .filter((p) => p.length > 0)
          .slice(0, 4)
          .join(", ");
        return reply.code(400).send({
          error: {
            code: "INVALID_QUERY",
            message:
              fieldSummary.length > 0
                ? `Query parameters invalid: ${fieldSummary}`
                : "Query parameters invalid.",
            requestId: req.id,
          },
        });
      }
      const q = parsed.data;
      const ctx = await requireReviewerActor(req, reply, q.teamId, "REVIEW_TASKS_AND_QUEUES");
      if (!ctx) return;
      // Round 2 — "All open reviews" is the queue of everyone's work: only for
      // members who may act on others' reviews (owners and admins).
      if (q.queue === "ALL_OPEN" && !requireReviewAssigner(ctx, reply)) return;
      const result = await listReviewerOpsQueue(
        {
          teamId: q.teamId,
          meUserId: ctx.actorUserId,
          queue: q.queue,
          limit: q.limit,
          cursor: q.cursor ?? null,
        },
      );
      return reply.code(200).send(result);
    },
  );

  // ===========================================================================
  // POST /v1/reviewer-ops/queue-intelligence
  // Phase 25.7 — single projection endpoint that hydrates queue rows
  // with priority + stuck + assignment-suggestion + workload pressure
  // + governance blockers. Bounded to 100 workflowIds per call.
  // ===========================================================================
  app.post(
    "/v1/reviewer-ops/queue-intelligence",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const body = z
        .object({
          teamId: z.string().uuid(),
          workflowIds: z.array(z.string().uuid()).min(1).max(100),
        })
        .parse(req.body ?? {});
      const ctx = await requireReviewerActor(req, reply, body.teamId, "REVIEW_TASKS_AND_QUEUES");
      if (!ctx) return;
      const result = await projectQueueIntelligence({
        teamId: body.teamId,
        workflowIds: body.workflowIds,
        actorUserId: ctx.actorUserId,
        isReviewerCapable: ctx.isReviewerCapable,
      });
      return reply.code(200).send(result);
    },
  );

  // ===========================================================================
  // GET /v1/reviewer-ops/dashboard
  // ===========================================================================

  app.get(
    "/v1/reviewer-ops/dashboard",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const q = TeamIdQuery.parse(req.query ?? {});
      const ctx = await requireReviewerActor(req, reply, q.teamId, "REVIEW_TASKS_AND_QUEUES");
      if (!ctx) return;
      const dashboard = await buildDashboard({
        teamId: q.teamId,
        meUserId: ctx.actorUserId,
      });
      return reply.code(200).send(dashboard);
    },
  );

  // ===========================================================================
  // GET /v1/reviewer-ops/runtime-probe
  // ===========================================================================

  app.get(
    "/v1/reviewer-ops/runtime-probe",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const rawQuery = (req.query ?? {}) as { teamId?: string };
      let resolvedTeamId = rawQuery.teamId;
      if (!resolvedTeamId) {
        const candidate = await requestWorkspaceCandidate(req);
        if (!candidate) {
          return reply.code(400).send({
            error: {
              code: "WORKSPACE_CONTEXT_REQUIRED",
              message: "Select a workspace to load the diagnostics probe.",
              requestId: req.id,
            },
          });
        }
        resolvedTeamId = candidate;
      }
      const q = TeamIdQuery.parse({ teamId: resolvedTeamId });
      const ctx = await requireReviewerActor(req, reply, q.teamId, "REVIEW_TASKS_AND_QUEUES");
      if (!ctx) return;
      // AUTH-005 — the former block re-read the TeamMember row with
      // `select: { role: true }` and no status predicate, then derived a
      // reviewer capability from that bare role. The capability is now read
      // from the PROVEN context, whose construction already required ACTIVE
      // membership, a live workspace kind and an ACTIVE parent Organization.
      if (!contextHasCapability(ctx.authorized, "review.assign")) {
        return reply.code(403).send({
          error: {
            code: "REVIEW_PERMISSION_DENIED",
            reason: "review_assign_required",
          },
        });
      }

      const probe = await buildReviewerOpsRuntimeProbe({ teamId: q.teamId });
      return reply.code(200).send({ probe });
    },
  );

  // ===========================================================================
  // GET /v1/reviewer-ops/reviews/:workflowId/location
  //
  // Closure 2026-11-29 (CTX-3) — a direct link to a review opened while another
  // workspace is active. Answers WHICH workspace holds the review, and only to
  // a caller who could open it there: an ACTIVE member of that workspace (the
  // same `evidence.read` admission as the review read), whose plan includes
  // record review, with the record in reach. Every other case — no such review,
  // not a member, plan without review, a record closed to the caller — is the
  // same 404, so the answer discloses nothing a member could not already see.
  // It moves nothing: switching remains the caller's own choice, through the
  // context switch route and its own authorization.
  // ===========================================================================

  app.get(
    "/v1/reviewer-ops/reviews/:workflowId/location",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const { workflowId } = ParamsWorkflowId.parse(req.params);
      const notFound = () =>
        reply.code(404).send({ error: { code: "REVIEW_WORKFLOW_NOT_FOUND", details: null } });
      const wf = await prisma.evidenceReviewWorkflow.findUnique({
        where: { id: workflowId },
        select: { teamId: true },
      });
      if (!wf?.teamId) return notFound();
      const outcome = await evaluateAuthorizedWorkspace(req, {
        workspaceId: wf.teamId,
        permission: "evidence.read",
        antiEnumeration: false,
      });
      if (!outcome.allowed) return notFound();
      if (!(await workspaceIncludesReviewCapability(outcome.context.workspaceId, "BASIC_RECORD_REVIEW"))) {
        return notFound();
      }
      const authorized = outcome.context;
      // The same actor context the review read builds, so reach is asked
      // through the one canonical door (its 404 is the body above).
      const ctx: ReviewerActorContext = {
        teamId: authorized.workspaceId,
        actorUserId: authorized.userId,
        isReviewerCapable: contextHasCapability(authorized, "evidence_request.review"),
        mayActOnOthersReviews: contextHasCapability(authorized, "review.assign"),
        isServiceAccount: false,
        authorized,
      };
      if (!(await requireWorkflowInReach(ctx, reply, workflowId))) return;
      return reply.send({ workspaceId: authorized.workspaceId });
    },
  );

  // ===========================================================================
  // GET /v1/reviewer-ops/workspace/:workflowId
  // ===========================================================================

  app.get(
    "/v1/reviewer-ops/workspace/:workflowId",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const { workflowId } = ParamsWorkflowId.parse(req.params);
      const q = TeamIdQuery.parse(req.query ?? {});
      const ctx = await requireReviewerActor(req, reply, q.teamId, "BASIC_RECORD_REVIEW");
      if (!ctx) return;
      if (!(await requireWorkflowInReach(ctx, reply, workflowId))) return;
      try {
        const ws = await getReviewerOpsWorkspace({
          teamId: q.teamId,
          workflowId,
          viewerUserId: ctx.actorUserId,
          // TEAM-SPEC §2.5 — what this viewer may do, from the PROVEN context.
          viewerFacts: {
            isReviewerCapable: ctx.isReviewerCapable,
            mayAssign: contextHasCapability(ctx.authorized, "review.assign"),
            role: provenRole(ctx),
            // The challenge write route's check (requireCap(ctx, "review.disagree")):
            // the reviewer role resolved from the PROVEN workspace role.
            mayDisagree: await teamRoleMayDisagree(ctx),
          },
        });
        // Phase B-2 — surface real governance signals the engine
        // projection doesn't carry: ACTIVE legal holds on the
        // underlying evidence, and the `requiresRedaction` flag on
        // the workflow event itself. Both are workspace-scoped reads
        // gated by the same `requireReviewerActor` check above; they
        // never leak cross-workspace data because we filter on
        // `teamId = q.teamId`.
        //
        // legalHolds is intentionally surfaced as a COUNT + a single
        // most-recent ACTIVE hold for in-page operational density.
        // The full list lives on the existing governance surfaces
        // (/governance/lifecycle, /governance/retention) and is
        // gated by a separate capability there. ORG_MEMBER reviewers
        // see the SIGNAL (hold present) but not necessarily the full
        // metadata, which preserves the existing governance gating.
        const evidenceId = ws.projection.evidenceId;
        const [activeHoldsCount, mostRecentHold, redactionRequiredFieldCount] =
          evidenceId
            ? await Promise.all([
                prisma.evidenceLegalHold.count({
                  where: {
                    teamId: q.teamId,
                    evidenceId,
                    status: "ACTIVE",
                  },
                }),
                prisma.evidenceLegalHold.findFirst({
                  where: {
                    teamId: q.teamId,
                    evidenceId,
                    status: "ACTIVE",
                  },
                  orderBy: { placedAtUtc: "desc" },
                  select: {
                    id: true,
                    title: true,
                    placedAtUtc: true,
                  },
                }),
                // Phase B-2 — `requiresRedaction` lives on the
                // per-field `EvidenceWorkflowVisibilityDecision`
                // table, not on the workflow event. A single TRUE
                // row on this evidence means at least one field's
                // visibility policy decided redaction is required
                // before export — a real governance signal.
                prisma.evidenceWorkflowVisibilityDecision.count({
                  where: {
                    evidenceId,
                    requiresRedaction: true,
                  },
                }),
              ])
            : [0, null, null];

        // THE ANALYSIS REVISION for the record this review is about.
        //
        // The Reviewer Copilot panel was mounted with a hard-coded
        // `version: 0` and had no concurrency guard at all: it selected
        // evidence, built a prompt and spent on a provider without ever
        // asking whether the record still looked the way the reviewer saw it.
        //
        // Bound to the REVIEW, so a revision from the Case or Evidence
        // surface can never satisfy this one.
        const analysisSnapshots = evidenceId
          ? await loadEvidenceAnalysisSnapshots({
              ids: [evidenceId],
              teamId: q.teamId,
              scope: { scope: "reviewer", scopeId: workflowId },
              viewerUserId: ctx.actorUserId,
            })
          : [];
        // T-086 (stage D) — the assignee named the one way (display name,
        // else masked e-mail), so the Review page header never shows an id.
        const assigneeIdentity = ws.projection.assignedToUserId
          ? (await loadReviewerIdentities([ws.projection.assignedToUserId], prisma)).get(ws.projection.assignedToUserId) ?? null
          : null;
        return reply.code(200).send({
          ...ws,
          projection: {
            ...ws.projection,
            assignedToDisplayName: assigneeIdentity?.displayName ?? null,
            assignedToMaskedEmail: assigneeIdentity?.maskedEmail ?? null,
          },
          analysisRevision: analysisSnapshots[0]?.revision ?? null,
          // Phase B-2 — additive governance block. Existing consumers
          // ignore this; new consumers (the reviewer detail page UI)
          // render it as a small read-only badge strip.
          governance: {
            legalHold: {
              activeCount: activeHoldsCount,
              mostRecent: mostRecentHold
                ? {
                    id: mostRecentHold.id,
                    title: mostRecentHold.title,
                    placedAtUtc: mostRecentHold.placedAtUtc.toISOString(),
                  }
                : null,
            },
            requiresRedaction: (redactionRequiredFieldCount ?? 0) > 0,
            requiresRedactionFieldCount: redactionRequiredFieldCount ?? 0,
          },
        });
      } catch (err) {
        if (sendEngineError(reply, err)) return;
        throw err;
      }
    },
  );

  // ===========================================================================
  // GET /v1/reviewer-ops/workload
  // ===========================================================================

  app.get(
    "/v1/reviewer-ops/workload",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const q = z
        .object({
          teamId: z.string().uuid(),
          limit: z.coerce.number().int().min(1).max(200).optional(),
          reviewerUserId: z.string().uuid().optional(),
          suggest: queryBoolean.optional(),
        })
        .parse(req.query ?? {});
      const ctx = await requireReviewerActor(req, reply, q.teamId, "REVIEW_TASKS_AND_QUEUES");
      if (!ctx) return;
      if (q.reviewerUserId) {
        const counts = await computeReviewerWorkload({
          teamId: q.teamId,
          reviewerUserId: q.reviewerUserId,
          viewerUserId: ctx.actorUserId,
        });
        return reply.code(200).send({ counts });
      }
      const [snapshots, suggestions] = await Promise.all([
        listLatestWorkloadSnapshots({ teamId: q.teamId, limit: q.limit }),
        q.suggest
          ? suggestReviewers({ teamId: q.teamId, topN: 5 })
          : Promise.resolve([]),
      ]);
      return reply.code(200).send({ snapshots, suggestions });
    },
  );

  // ===========================================================================
  // GET /v1/reviewer-ops/assignable-reviewers
  //
  // Phase RW3-2 — team-scoped reviewer-pool projection used by the
  // bulk-assign picker in /review/queues. Replaces the previous
  // `window.prompt("Reviewer user id…")` CANNOT_WIRE compromise on the
  // queues page. Phase 0 confirmed no existing endpoint surfaces this
  // projection (cases.routes.ts:/v1/cases/:id/team-members is
  // case-scoped; identity.routes.ts:/v1/identity/members returns all
  // members and roles without filtering on reviewer capability;
  // collaboration-teams.routes.ts:/members enumerates every role).
  //
  // Hard rules honoured:
  //   - Team-scoped via `requireReviewerActor` (404-on-non-member,
  //     anti-enumeration).
  //   - Reviewer capability gated by `review.assign` — the same gate
  //     that the bulk-assign mutation enforces. A caller that cannot
  //     assign sees a bounded `REVIEW_PERMISSION_DENIED` 403 instead
  //     of a misleading empty list.
  //   - Bounded projection: { userId, displayName?, role, status,
  //     currentWorkloadCount? }. No email. No raw PII. The service
  //     omits `currentWorkloadCount` when no snapshot exists rather
  //     than projecting a fake zero.
  //   - limit capped 1..200 at the route AND in the service.
  //   - Read-only — no audit emission (consistent with /workload,
  //     which is also a read-only reviewer-pool projection).
  // ===========================================================================

  app.get(
    "/v1/reviewer-ops/assignable-reviewers",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      // Mirror the queue route's teamId resolution: callers from the
      // queues page do not pass `teamId` explicitly and instead rely on
      // the user's currentWorkspaceId. Explicit `teamId` query is still
      // honoured for direct callers + tests.
      const rawQuery = (req.query ?? {}) as {
        teamId?: string;
        limit?: string | number;
      };
      let resolvedTeamId = rawQuery.teamId;
      if (!resolvedTeamId) {
        const candidate = await requestWorkspaceCandidate(req);
        if (!candidate) {
          return reply.code(400).send({
            error: {
              code: "WORKSPACE_CONTEXT_REQUIRED",
              message: "Select a workspace to load the reviewer picker.",
              requestId: req.id,
            },
          });
        }
        resolvedTeamId = candidate;
      }
      const q = z
        .object({
          teamId: z.string().uuid(),
          limit: z.coerce.number().int().min(1).max(200).optional(),
          escalationId: z.string().uuid().optional(),
        })
        .parse({ ...rawQuery, teamId: resolvedTeamId });
      const ctx = await requireReviewerActor(req, reply, q.teamId, "REVIEW_ASSIGNMENTS");
      if (!ctx) return;
      // Capability gate: the caller must hold `review.assign` for the
      // workspace. We resolve the workspace role inline (already
      // captured implicitly by requireReviewerActor's membership +
      // status check, but the role itself is not on
      // LifecycleActorContext) and pass it to the bounded reviewer-
      // roles resolver.
      // AUTH-005 — the former block re-read the TeamMember row with
      // `select: { role: true }` and no status predicate, then derived a
      // reviewer capability from that bare role. The capability is now read
      // from the PROVEN context, whose construction already required ACTIVE
      // membership, a live workspace kind and an ACTIVE parent Organization.
      if (!contextHasCapability(ctx.authorized, "review.assign")) {
        return reply.code(403).send({
          error: {
            code: "REVIEW_PERMISSION_DENIED",
            reason: "review_assign_required",
          },
        });
      }
      try {
        const reviewers = await listAssignableReviewers({
          teamId: q.teamId,
          limit: q.limit,
        });
        // 2026-12-01 — for an escalation's reassign picker, each person is
        // marked with the verdict the reassign itself would reach (eligibility
        // + review placement for that escalation's evidence).
        if (q.escalationId) {
          const annotated = await annotateEscalationAssignees({
            teamId: q.teamId,
            escalationId: q.escalationId,
            viewerUserId: ctx.actorUserId,
            candidates: reviewers,
          });
          if (!annotated) throw new EscalationEngineError("REVIEW_ESCALATION_NOT_FOUND");
          return reply.code(200).send({ reviewers: annotated });
        }
        return reply.code(200).send({ reviewers });
      } catch (err) {
        if (sendEngineError(reply, err)) return;
        throw err;
      }
    },
  );

  // ===========================================================================
  // GET /v1/reviewer-ops/qc/pending-count
  //
  // Phase RW3-3 — Discovery-only count card surfaced at the top of
  // /review/queues. Operators see "QC samples awaiting verdict: N" with
  // a link to /review/qc. We do NOT mix QC rows into the queue table —
  // QcSample is a sibling lifecycle (SAMPLED → ASSIGNED → VERDICT_RENDERED)
  // and the workflow-centric queue projection cannot honestly absorb it
  // without breaking the bulk-assign / bulk-decide semantics.
  //
  // Phase 0 audit reuses confirmed:
  //   - QcSample.state runs SAMPLED → ASSIGNED → VERDICT_RENDERED.
  //     "Pending" = state IN ('SAMPLED', 'ASSIGNED'). VERDICT_RENDERED
  //     is terminal and excluded.
  //   - REVIEWER_OPS_QUEUE_TYPES has no QC branch; this endpoint is
  //     therefore additive and does not duplicate the queue route.
  //
  // Hard rules honoured:
  //   - Team-scoped via `requireReviewerActor` (404-on-non-member,
  //     anti-enumeration).
  //   - Read-only count() — bounded projection { pendingCount }. No row
  //     ids, no PII.
  //   - Capability gate: `evidence_request.review` (same as the QC list
  //     route /v1/reviewer/qc/samples), surfaced as `REVIEW_PERMISSION_DENIED`
  //     403 with bounded reason when the caller is not reviewer-capable.
  //     A reviewer who cannot view QC samples must not see the count
  //     either, otherwise the card would imply discoverability the
  //     caller lacks.
  //   - No audit emission (read-only count, consistent with /workload
  //     and /assignable-reviewers precedent).
  // ===========================================================================

  app.get(
    "/v1/reviewer-ops/qc/pending-count",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      // Mirror the queue + assignable-reviewers teamId resolution.
      const rawQuery = (req.query ?? {}) as {
        teamId?: string;
      };
      let resolvedTeamId = rawQuery.teamId;
      if (!resolvedTeamId) {
        const candidate = await requestWorkspaceCandidate(req);
        if (!candidate) {
          return reply.code(400).send({
            error: {
              code: "WORKSPACE_CONTEXT_REQUIRED",
              message: "Select a workspace to load QC discovery.",
              requestId: req.id,
            },
          });
        }
        resolvedTeamId = candidate;
      }
      const q = z
        .object({ teamId: z.string().uuid() })
        .parse({ ...rawQuery, teamId: resolvedTeamId });
      const ctx = await requireReviewerActor(req, reply, q.teamId, "REVIEW_TASKS_AND_QUEUES");
      if (!ctx) return;
      // Reviewer-capable check: reuse the existing helper that already
      // resolves to `evidence_request.review`. A non-reviewer would see
      // a misleading discovery hint otherwise.
      if (!requireReviewerCapable(ctx, reply)) return;
      try {
        const result = await countPendingQcSamples({ teamId: q.teamId, viewerUserId: ctx.actorUserId });
        return reply.code(200).send(result);
      } catch (err) {
        if (sendEngineError(reply, err)) return;
        throw err;
      }
    },
  );

  // ===========================================================================
  // POST /v1/reviewer-ops/reviews/:workflowId/assign + reassign
  // ===========================================================================

  app.post(
    "/v1/reviewer-ops/reviews/:workflowId/assign",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const { workflowId } = ParamsWorkflowId.parse(req.params);
      const body = z
        .object({
          teamId: z.string().uuid(),
          assignedToUserId: z.string().uuid(),
          note: BoundedNote.nullable().optional(),
        })
        .parse(req.body ?? {});
      const ctx = await requireReviewerActor(req, reply, body.teamId, "REVIEW_ASSIGNMENTS");
      if (!ctx) return;
      if (!(await requireWorkflowInReach(ctx, reply, workflowId))) return;
      if (!requireReviewerCapable(ctx, reply)) return;
      if (!requireReviewAssigner(ctx, reply)) return;
      /**
       * WCR-01 (2026-09-07) — `QUOTA_REVIEWER_SEATS` removed, same defect as
       * `QUOTA_USERS` on the workspace-invitation path.
       *
       * It counted ASSIGNMENTS against a number named SEATS, in a calendar
       * month, and its unprovisioned default was ONE — and no purchase path
       * writes a packaging grant, so that default was what every workspace
       * got. A workspace whose plan includes reviewer operations could
       * therefore assign one reviewer per month and then be refused with
       * `403 QUOTA_EXCEEDED` naming an entitlement it was never sold.
       *
       * The commercial question has one authority — the review-capability
       * ladder (`workspaceIncludesReviewCapability`: the plan catalog,
       * narrowed by the Enterprise contract) — enforced by
       * `requireReviewerActor(..., "REVIEW_ASSIGNMENTS")` above. The
       * `requireReviewerCapable` check after it is RBAC only
       * (`evidence_request.review`) and answers no plan question.
       */
      try {
        const result = await assignReviewerToWorkflow(ctx, {
          workflowId,
          assignedToUserId: body.assignedToUserId,
          note: body.note ?? null,
        });
        return reply.code(200).send({ projection: result });
      } catch (err) {
        if (sendEngineError(reply, err)) return;
        throw err;
      }
    },
  );

  app.post(
    "/v1/reviewer-ops/reviews/:workflowId/reassign",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const { workflowId } = ParamsWorkflowId.parse(req.params);
      const body = z
        .object({
          teamId: z.string().uuid(),
          newAssigneeUserId: z.string().uuid(),
          note: BoundedNote.nullable().optional(),
        })
        .parse(req.body ?? {});
      const ctx = await requireReviewerActor(req, reply, body.teamId, "REVIEW_ASSIGNMENTS");
      if (!ctx) return;
      if (!(await requireWorkflowInReach(ctx, reply, workflowId))) return;
      if (!requireReviewerCapable(ctx, reply)) return;
      if (!requireReviewAssigner(ctx, reply)) return;
      try {
        const result = await assignReviewerToWorkflow(ctx, {
          workflowId,
          assignedToUserId: body.newAssigneeUserId,
          note: body.note ?? null,
        });
        return reply.code(200).send({ projection: result });
      } catch (err) {
        if (sendEngineError(reply, err)) return;
        throw err;
      }
    },
  );

  // ===========================================================================
  // POST /v1/reviewer-ops/reviews/:workflowId/start
  // ===========================================================================

  app.post(
    "/v1/reviewer-ops/reviews/:workflowId/start",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const { workflowId } = ParamsWorkflowId.parse(req.params);
      const body = z.object({ teamId: z.string().uuid() }).parse(req.body ?? {});
      const ctx = await requireReviewerActor(req, reply, body.teamId, "BASIC_RECORD_REVIEW");
      if (!ctx) return;
      if (!(await requireWorkflowInReach(ctx, reply, workflowId))) return;
      if (!requireReviewerCapable(ctx, reply)) return;
      try {
        const result = await startReview(ctx, { workflowId });
        return reply.code(200).send({ projection: result });
      } catch (err) {
        if (sendEngineError(reply, err)) return;
        throw err;
      }
    },
  );

  // ===========================================================================
  // POST /v1/reviewer-ops/reviews/:workflowId/pause
  // ===========================================================================

  app.post(
    "/v1/reviewer-ops/reviews/:workflowId/pause",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const { workflowId } = ParamsWorkflowId.parse(req.params);
      const body = z
        .object({
          teamId: z.string().uuid(),
          pausedReason: BoundedNote.max(400),
        })
        .parse(req.body ?? {});
      const ctx = await requireReviewerActor(req, reply, body.teamId, "BASIC_RECORD_REVIEW");
      if (!ctx) return;
      if (!(await requireWorkflowInReach(ctx, reply, workflowId))) return;
      if (!requireReviewerCapable(ctx, reply)) return;
      try {
        const result = await pauseReview(ctx, {
          workflowId,
          pausedReason: body.pausedReason,
        });
        return reply.code(200).send({ projection: result });
      } catch (err) {
        if (sendEngineError(reply, err)) return;
        throw err;
      }
    },
  );

  // ===========================================================================
  // GET /v1/reviewer-ops/reminders
  // ===========================================================================

  app.get(
    "/v1/reviewer-ops/reminders",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const q = TeamIdQuery.parse(req.query);
      const ctx = await requireReviewerActor(req, reply, q.teamId, "REVIEW_TASKS_AND_QUEUES");
      if (!ctx) return;
      // A reminder names the person it is about. Someone who can reassign work
      // sees the team's; anyone else sees their own.
      const reminders = await listReminders({
        teamId: q.teamId,
        limit: 25,
        viewerUserId: ctx.actorUserId, // PRO-R2-12
        ...(ctx.mayActOnOthersReviews ? {} : { reviewerUserId: ctx.actorUserId }),
      });
      return reply.code(200).send({ reminders });
    },
  );

  // ===========================================================================
  // POST /v1/reviewer-ops/reviews/:workflowId/resume
  // ===========================================================================

  app.post(
    "/v1/reviewer-ops/reviews/:workflowId/resume",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const { workflowId } = ParamsWorkflowId.parse(req.params);
      const body = z
        .object({
          teamId: z.string().uuid(),
          note: BoundedNote.nullable().optional(),
        })
        .parse(req.body ?? {});
      const ctx = await requireReviewerActor(req, reply, body.teamId, "BASIC_RECORD_REVIEW");
      if (!ctx) return;
      if (!requireReviewerCapable(ctx, reply)) return;
      if (!(await requireWorkflowInReach(ctx, reply, workflowId))) return;
      try {
        const result = await resumeReview(ctx, { workflowId, note: body.note ?? null });
        return reply.code(200).send({ projection: result });
      } catch (err) {
        if (sendEngineError(reply, err)) return;
        throw err;
      }
    },
  );

  // ===========================================================================
  // POST /v1/reviewer-ops/reviews/:workflowId/request-info
  // ===========================================================================

  app.post(
    "/v1/reviewer-ops/reviews/:workflowId/request-info",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const { workflowId } = ParamsWorkflowId.parse(req.params);
      const body = z
        .object({ teamId: z.string().uuid(), note: DecisionNote.nullable().optional() })
        .parse(req.body ?? {});
      const ctx = await requireReviewerActor(req, reply, body.teamId, "BASIC_RECORD_REVIEW");
      if (!ctx) return;
      if (!(await requireWorkflowInReach(ctx, reply, workflowId))) return;
      if (!requireReviewerCapable(ctx, reply)) return;
      try {
        const result = await requestInformation(ctx, {
          workflowId,
          note: body.note ?? "",
        });
        return reply.code(200).send({ projection: result.projection, outcome: result.outcome });
      } catch (err) {
        if (sendEngineError(reply, err)) return;
        throw err;
      }
    },
  );

  // ===========================================================================
  // POST /v1/reviewer-ops/reviews/:workflowId/response-received
  //
  // TEAM-SPEC §2.4 — the way out of NEEDS_INFORMATION. The assignee records
  // that the requested information arrived: NEEDS_MORE_INFO →
  // RESPONSE_RECEIVED, from where the review is decided as usual.
  // ===========================================================================

  app.post(
    "/v1/reviewer-ops/reviews/:workflowId/response-received",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const { workflowId } = ParamsWorkflowId.parse(req.params);
      const body = z
        .object({ teamId: z.string().uuid(), note: BoundedNote.nullable().optional() })
        .parse(req.body ?? {});
      const ctx = await requireReviewerActor(req, reply, body.teamId, "BASIC_RECORD_REVIEW");
      if (!ctx) return;
      if (!(await requireWorkflowInReach(ctx, reply, workflowId))) return;
      if (!requireReviewerCapable(ctx, reply)) return;
      try {
        const result = await recordResponseReceived(ctx, { workflowId, note: body.note ?? null });
        return reply.code(200).send({ projection: result });
      } catch (err) {
        if (sendEngineError(reply, err)) return;
        throw err;
      }
    },
  );

  // ===========================================================================
  // POST /v1/reviewer-ops/reviews/:workflowId/approve
  // ===========================================================================

  app.post(
    "/v1/reviewer-ops/reviews/:workflowId/approve",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const { workflowId } = ParamsWorkflowId.parse(req.params);
      const body = z
        .object({
          teamId: z.string().uuid(),
          note: DecisionNote.nullable().optional(),
        })
        .parse(req.body ?? {});
      const ctx = await requireReviewerActor(req, reply, body.teamId, "BASIC_RECORD_REVIEW");
      if (!ctx) return;
      if (!(await requireWorkflowInReach(ctx, reply, workflowId))) return;
      if (!requireReviewerCapable(ctx, reply)) return;
      // Authorization BEFORE step-up (round 2): a verdict the authority would
      // refuse is refused here, and no second factor is asked for it.
      try {
        await precheckReviewVerdict(ctx, { workflowId, verdict: "APPROVE", note: body.note ?? null });
      } catch (err) {
        if (sendEngineError(reply, err)) return;
        throw err;
      }
      if (
        !(await enforceReviewActionGate(req, reply, {
          teamId: body.teamId,
          userId: ctx.actorUserId,
          action: "approve",
          resource: { kind: "review_workflow", id: workflowId },
        }))
      ) {
        return;
      }
      try {
        const result = await approveReview(ctx, {
          workflowId,
          note: body.note ?? null,
        });
        return reply.code(200).send({ projection: result.projection, outcome: result.outcome });
      } catch (err) {
        if (sendEngineError(reply, err)) return;
        throw err;
      }
    },
  );

  // ===========================================================================
  // POST /v1/reviewer-ops/reviews/:workflowId/reject
  // ===========================================================================

  app.post(
    "/v1/reviewer-ops/reviews/:workflowId/reject",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const { workflowId } = ParamsWorkflowId.parse(req.params);
      const body = z
        .object({ teamId: z.string().uuid(), note: DecisionNote.nullable().optional() })
        .parse(req.body ?? {});
      const ctx = await requireReviewerActor(req, reply, body.teamId, "BASIC_RECORD_REVIEW");
      if (!ctx) return;
      if (!(await requireWorkflowInReach(ctx, reply, workflowId))) return;
      if (!requireReviewerCapable(ctx, reply)) return;
      // Authorization BEFORE step-up (round 2): a verdict the authority would
      // refuse is refused here, and no second factor is asked for it.
      try {
        await precheckReviewVerdict(ctx, { workflowId, verdict: "REJECT", note: body.note ?? "" });
      } catch (err) {
        if (sendEngineError(reply, err)) return;
        throw err;
      }
      if (
        !(await enforceReviewActionGate(req, reply, {
          teamId: body.teamId,
          userId: ctx.actorUserId,
          action: "reject",
          resource: { kind: "review_workflow", id: workflowId },
        }))
      ) {
        return;
      }
      try {
        const result = await rejectReview(ctx, {
          workflowId,
          note: body.note ?? "",
        });
        return reply.code(200).send({ projection: result.projection, outcome: result.outcome });
      } catch (err) {
        if (sendEngineError(reply, err)) return;
        throw err;
      }
    },
  );

  // ===========================================================================
  // GET /v1/reviewer-ops/escalations
  // ===========================================================================

  app.get(
    "/v1/reviewer-ops/escalations",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const q = z
        .object({
          teamId: z.string().uuid(),
          // ACTIVE = OPEN ∪ ACKNOWLEDGED ∪ REASSIGNED (TEAM-SPEC §2.7).
          status: z
            .enum([...REVIEW_ESCALATION_STATUSES, "ALL", "ACTIVE"] as [
              string,
              ...string[],
            ])
            .optional(),
          severity: z.enum(["INFO", "WARNING", "HIGH", "CRITICAL"]).optional(),
          reason: z.enum(REVIEW_ESCALATION_REASONS).optional(),
          assignedToUserId: z.string().uuid().optional(),
          id: z.string().uuid().optional(),
          limit: z.coerce.number().int().min(1).max(200).optional(),
        })
        .parse(req.query ?? {});
      const ctx = await requireReviewerActor(req, reply, q.teamId, "REVIEW_ESCALATION");
      if (!ctx) return;
      const filters = {
        teamId: q.teamId,
        status: q.status as never,
        severity: q.severity,
        reason: q.reason,
        assignedToUserId: q.assignedToUserId,
        id: q.id,
        viewerUserId: ctx.actorUserId,
      };
      // `total` counts under the SAME filters, unbounded by `limit`.
      const [listed, total] = await Promise.all([
        listEscalations({ ...filters, limit: q.limit }),
        countEscalations(filters),
      ]);
      // F-03 (2026-11-27) — each row carries the viewer's allowed moves with
      // the SAME rule the mutations enforce (escalationMoveRefusal), so
      // Monitoring never offers a Resolve / Suppress the server refuses.
      const workflowIds = [...new Set(listed.map((e) => e.workflowId))];
      const [wfs, decided] = await Promise.all([
        prisma.evidenceReviewWorkflow.findMany({
          where: { id: { in: workflowIds }, teamId: q.teamId },
          select: { id: true, status: true, assignedToUserId: true, decisionRound: true },
        }),
        prisma.workflowReviewDecision.findMany({
          where: { workflowId: { in: workflowIds }, reviewerUserId: ctx.actorUserId },
          select: { workflowId: true, round: true },
        }),
      ]);
      const wfById = new Map(wfs.map((w) => [w.id, w]));
      // Who raised each escalation, by display name only (never an address).
      const creatorIds = [...new Set(listed.map((e) => e.createdByUserId).filter((v): v is string => !!v))];
      const creators = new Map(
        (await prisma.user.findMany({ where: { id: { in: creatorIds } }, select: { id: true, displayName: true } })).map((u) => [
          u.id,
          u.displayName?.trim() || "a workspace member",
        ]),
      );
      const role = provenRole(ctx);
      const mayAssign = contextHasCapability(ctx.authorized, "review.assign");
      // The suppress route's own gate (requireReviewerBulkCapable): OWNER/ADMIN
      // AND review.escalate. The projection used to check the role alone and
      // offered Suppress to an admin the route then refused.
      const bulkAuthority = holdsReviewBulkAuthority(role, contextHasCapability(ctx.authorized, "review.escalate"));
      const rowContext = await loadEscalationRowContext({ teamId: q.teamId, escalations: listed });
      const escalations = listed.map((e) => {
        const wf = wfById.get(e.workflowId) ?? null;
        const independence = escalationMoveRefusal({
          escalation: { reason: e.reason, createdByUserId: e.createdByUserId, requiresIndependentReview: e.independenceCause !== null },
          workflow: wf ? { status: String(wf.status), assignedToUserId: wf.assignedToUserId } : null,
          actorUserId: ctx.actorUserId,
          actorRole: role,
          actorDecidedThisRound: !!wf && decided.some((d) => d.workflowId === wf.id && d.round === wf.decisionRound),
        });
        // 2026-12-01 — each move carries a CLASS (state / permission /
        // independence), and permission is evaluated on a closed escalation
        // too (`permissionReason`), so Monitoring never reads a closed row as
        // "your role cannot act" for an owner. The order is the routes' own:
        // closed → reviewer-capable / review.assign / bulk authority →
        // already acknowledged (ACKNOWLEDGED only; REASSIGNED may be
        // acknowledged) → independence (escalationMoveRefusal).
        const { viewerActions, viewerCanAct } = projectEscalationMoves({
          status: e.status,
          reviewerCapable: ctx.isReviewerCapable,
          mayAssign,
          bulkAuthority,
          independenceRefusal: independence,
        });
        const extra = rowContext.get(e.id);
        return {
          ...e,
          createdByName: e.createdByUserId ? creators.get(e.createdByUserId) ?? "a workspace member" : null,
          assignedToName: extra?.assignedToName ?? null,
          acknowledgedByName: extra?.acknowledgedByName ?? null,
          resolvedByName: extra?.resolvedByName ?? null,
          suppressedByName: extra?.suppressedByName ?? null,
          history: extra?.history ?? [],
          incident: extra?.incident ?? null,
          viewerCanAct,
          viewerActions,
        };
      });
      return reply.code(200).send({ escalations, total });
    },
  );

  // ===========================================================================
  // POST /v1/reviewer-ops/escalations — manual operator-raised escalation
  // ===========================================================================

  app.post(
    "/v1/reviewer-ops/escalations",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const body = z
        .object({
          teamId: z.string().uuid(),
          workflowId: z.string().uuid(),
          reason: z.enum(REVIEW_ESCALATION_REASONS),
          severity: z
            .enum(["INFO", "WARNING", "HIGH", "CRITICAL"])
            .default("WARNING"),
          safeSummary: BoundedNote.max(400),
          assignedToUserId: z.string().uuid().nullable().optional(),
          // 2026-11-27 — the raiser explicitly asks for an independent second
          // decision. Integrity reasons require it regardless; administrative
          // escalations do not unless asked (BEHAVIOUR-SPEC §2.1).
          requireIndependentReview: z.boolean().optional(),
          independenceNote: z.string().trim().max(400).nullable().optional(),
        })
        .parse(req.body ?? {});
      const ctx = await requireReviewerActor(req, reply, body.teamId, "REVIEW_ESCALATION");
      if (!ctx) return;
      if (!requireReviewerCapable(ctx, reply)) return;
      if (!(await requireWorkflowInReach(ctx, reply, body.workflowId))) return;
      // Routing the escalation to a NAMED person hands them work: the assigner
      // needs `review.assign` (REV-05). An unrouted escalation stays a
      // reviewer act.
      if (body.assignedToUserId && !requireReviewAssigner(ctx, reply)) return;
      // Defect 20 — the engine refuses an ineligible or unplaced named
      // assignee with a typed EscalationEngineError. It was not caught here, so
      // an expected business refusal became a 500 (and a Sentry incident); it
      // is now the same typed 422 the reassign route answers.
      let result: Awaited<ReturnType<typeof createEscalation>>;
      try {
        result = await createEscalation({
          teamId: body.teamId,
          workflowId: body.workflowId,
          reason: body.reason,
          severity: body.severity,
          safeSummary: body.safeSummary,
          createdByUserId: ctx.actorUserId,
          assignedToUserId: body.assignedToUserId ?? null,
          requireIndependentReview: body.requireIndependentReview === true,
          independenceNote: body.independenceNote ?? null,
        });
      } catch (err) {
        if (sendEngineError(reply, err)) return;
        throw err;
      }
      if (!result.ok) {
        return reply
          .code(result.code === "REVIEW_WORKFLOW_NOT_FOUND" ? 404 : 403)
          .send({ error: { code: result.code } });
      }
      // `created: false` is a dedup hit on an escalation already open — the
      // client says so instead of "Escalation raised." (AUDIT D13).
      return reply
        .code(result.created ? 201 : 200)
        .send({ escalation: result.escalation, created: result.created });
    },
  );

  // ===========================================================================
  // POST /v1/reviewer-ops/reviews/:workflowId/request-independent-review
  // (review remediation 2026-11-27) — the explicit, auditable way to require
  // an independent second decision on ONE review. Stored as an escalation of
  // reason INDEPENDENT_REVIEW_REQUESTED with requires_independent_review=true,
  // so the requirement, its requester and its time are visible everywhere and
  // it is lifted only by the independence rule (escalationMoveRefusal).
  // ===========================================================================

  app.post(
    "/v1/reviewer-ops/reviews/:workflowId/request-independent-review",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const { workflowId } = ParamsWorkflowId.parse(req.params);
      const body = z
        .object({ teamId: z.string().uuid(), note: BoundedNote.max(400) })
        .parse(req.body ?? {});
      const ctx = await requireReviewerActor(req, reply, body.teamId, "REVIEW_ESCALATION");
      if (!ctx) return;
      if (!requireReviewerCapable(ctx, reply)) return;
      if (!(await requireWorkflowInReach(ctx, reply, workflowId))) return;
      // The same rule `computeViewerActions.request_independent_review` offers
      // (§4): an open review whose current round does not already require, or
      // cannot take, an independent second decision.
      const target = await prisma.evidenceReviewWorkflow.findFirst({
        where: { id: workflowId, teamId: body.teamId },
        select: { id: true, teamId: true, evidenceId: true, status: true, decisionRound: true, completedAtUtc: true, closedAt: true },
      });
      if (!target) {
        sendEngineError(reply, new ReviewerOpsError("REVIEW_WORKFLOW_NOT_FOUND"));
        return reply;
      }
      if (!isReviewOpenDbStatus(String(target.status)) || target.completedAtUtc || target.closedAt) {
        sendEngineError(reply, new ReviewerOpsError("REVIEW_INVALID_TRANSITION", { reason: "review_finished" }));
        return reply;
      }
      const round = await loadCurrentRoundDecisionState({
        id: target.id,
        teamId: body.teamId,
        evidenceId: target.evidenceId,
        status: String(target.status),
        decisionRound: target.decisionRound,
      });
      if (round.secondReviewRequired || round.state !== "first_required") {
        sendEngineError(reply, new ReviewerOpsError("REVIEW_INVALID_TRANSITION", { reason: "independent_review_already_required" }));
        return reply;
      }
      let result: Awaited<ReturnType<typeof createEscalation>>;
      try {
        result = await createEscalation({
          teamId: body.teamId,
          workflowId,
          reason: "INDEPENDENT_REVIEW_REQUESTED",
          severity: "WARNING",
          safeSummary: body.note,
          createdByUserId: ctx.actorUserId,
          routeToWorkspaceAdmins: true,
          requireIndependentReview: true,
          independenceNote: body.note,
        });
      } catch (err) {
        if (sendEngineError(reply, err)) return;
        throw err;
      }
      if (!result.ok) {
        return reply
          .code(result.code === "REVIEW_WORKFLOW_NOT_FOUND" ? 404 : 403)
          .send({ error: { code: result.code } });
      }
      return reply.code(result.created ? 201 : 200).send({ escalation: result.escalation, created: result.created });
    },
  );

  // ===========================================================================
  // POST /v1/reviewer-ops/escalations/:id/acknowledge | reassign | resolve | suppress
  // ===========================================================================

  app.post(
    "/v1/reviewer-ops/escalations/:id/acknowledge",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const { id } = ParamsId.parse(req.params);
      const body = z.object({ teamId: z.string().uuid() }).parse(req.body ?? {});
      const ctx = await requireReviewerActor(req, reply, body.teamId, "REVIEW_ESCALATION");
      if (!ctx) return;
      if (!requireReviewerCapable(ctx, reply)) return;
      try {
        const escalation = await acknowledgeEscalation({
          teamId: body.teamId,
          escalationId: id,
          actorUserId: ctx.actorUserId,
        });
        return reply.code(200).send({ escalation });
      } catch (err) {
        if (sendEngineError(reply, err)) return;
        throw err;
      }
    },
  );

  app.post(
    "/v1/reviewer-ops/escalations/:id/reassign",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const { id } = ParamsId.parse(req.params);
      const body = z
        .object({
          teamId: z.string().uuid(),
          newAssigneeUserId: z.string().uuid(),
        })
        .parse(req.body ?? {});
      const ctx = await requireReviewerActor(req, reply, body.teamId, "REVIEW_ESCALATION");
      if (!ctx) return;
      if (!requireReviewerCapable(ctx, reply)) return;
      if (!requireReviewAssigner(ctx, reply)) return;
      try {
        const escalation = await reassignEscalation({
          teamId: body.teamId,
          escalationId: id,
          actorUserId: ctx.actorUserId,
          newAssigneeUserId: body.newAssigneeUserId,
        });
        return reply.code(200).send({ escalation });
      } catch (err) {
        if (sendEngineError(reply, err)) return;
        throw err;
      }
    },
  );

  app.post(
    "/v1/reviewer-ops/escalations/:id/resolve",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const { id } = ParamsId.parse(req.params);
      const body = z
        .object({
          teamId: z.string().uuid(),
          resolutionNote: BoundedNote.max(400),
        })
        .parse(req.body ?? {});
      const ctx = await requireReviewerActor(req, reply, body.teamId, "REVIEW_ESCALATION");
      if (!ctx) return;
      if (!requireReviewerCapable(ctx, reply)) return;
      // T-016 — the independence refusal comes BEFORE any step-up challenge.
      try {
        await precheckEscalationMove({
          teamId: body.teamId,
          escalationId: id,
          actorUserId: ctx.actorUserId,
          actorRole: provenRole(ctx),
          move: "resolve",
        });
      } catch (err) {
        if (sendEngineError(reply, err)) return;
        throw err;
      }
      if (
        !(await enforceReviewActionGate(req, reply, {
          teamId: body.teamId,
          userId: ctx.actorUserId,
          action: "escalationResolve",
          resource: { kind: "review_escalation", id },
        }))
      ) {
        return;
      }
      try {
        const escalation = await resolveEscalation({
          teamId: body.teamId,
          escalationId: id,
          actorUserId: ctx.actorUserId,
          resolutionNote: body.resolutionNote,
          actorRole: provenRole(ctx),
        });
        return reply.code(200).send({ escalation });
      } catch (err) {
        if (sendEngineError(reply, err)) return;
        throw err;
      }
    },
  );

  app.post(
    "/v1/reviewer-ops/escalations/:id/suppress",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const { id } = ParamsId.parse(req.params);
      const body = z
        .object({
          teamId: z.string().uuid(),
          suppressionReason: BoundedNote.max(400),
        })
        .parse(req.body ?? {});
      const ctx = await requireReviewerActor(req, reply, body.teamId, "REVIEW_ESCALATION");
      if (!ctx) return;
      if (!requireReviewerCapable(ctx, reply)) return;
      // Deciding the workspace stops hearing about something is the
      // administrative tier's call, not the reviewer's (WF-R09): the bulk
      // authority, the same floor the permission matrix states for Operations.
      if (!requireReviewerBulkCapable(ctx, reply)) return;
      // T-016 — the independence refusal comes BEFORE any step-up challenge.
      try {
        await precheckEscalationMove({
          teamId: body.teamId,
          escalationId: id,
          actorUserId: ctx.actorUserId,
          actorRole: provenRole(ctx),
          move: "suppress",
        });
      } catch (err) {
        if (sendEngineError(reply, err)) return;
        throw err;
      }
      if (
        !(await enforceReviewActionGate(req, reply, {
          teamId: body.teamId,
          userId: ctx.actorUserId,
          action: "escalationSuppress",
          resource: { kind: "review_escalation", id },
        }))
      ) {
        return;
      }
      try {
        const escalation = await suppressEscalation({
          teamId: body.teamId,
          escalationId: id,
          actorUserId: ctx.actorUserId,
          suppressionReason: body.suppressionReason,
          actorRole: provenRole(ctx),
        });
        return reply.code(200).send({ escalation });
      } catch (err) {
        if (sendEngineError(reply, err)) return;
        throw err;
      }
    },
  );

  // ===========================================================================
  // Phase 25.5 — Bulk triage
  // ===========================================================================

  app.post(
    "/v1/reviewer-ops/reviews/bulk",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const parsed = ReviewerOpsBulkInputSchema.safeParse(req.body);
      if (!parsed.success) {
        // A blank or whitespace-only note on Escalate / Pause / Request
        // information is the typed REVIEW_NOTE_REQUIRED refusal, the code a
        // bulk row and the single-item routes use — not a generic schema error.
        const noteOnly = parsed.error.issues.every(
          (issue) => issue.path.join(".") === "note" && issue.code === "custom",
        );
        if (noteOnly) {
          return reply.code(400).send({
            error: {
              code: "REVIEW_NOTE_REQUIRED",
              message: REVIEWER_OPS_BULK_ITEM_ERRORS.REVIEW_NOTE_REQUIRED.message,
              requestId: req.id,
            },
          });
        }
        return reply
          .code(400)
          .send({ error: { code: "validation_error", detail: parsed.error.flatten() } });
      }
      const body = parsed.data;
      const ctx = await requireReviewerActor(req, reply, body.teamId, "BULK_REVIEW_OPERATIONS");
      if (!ctx) return;
      if (!requireReviewerCapable(ctx, reply)) return;
      // Phase R5 — bulk requires the granular `review.bulk` capability
      // (see requireReviewerBulkCapable / finding F38). Closes the
      // bulk-ASSIGN privilege-escalation bypass and aligns authority with
      // the single-assign route + the reviewer-workspace bulk surface.
      if (!requireReviewerBulkCapable(ctx, reply)) return;
      // T-030 / T-036 (stage B) — one classification for every bulk door:
      // assignment is not a step-up action; a single archive is not bulk.
      const bulkGate = await enforceReviewBulkDoorGate(req, reply, {
        teamId: body.teamId,
        userId: ctx.actorUserId,
        action: body.action,
        itemIds: body.workflowIds,
        scope: body.scope ?? null,
        resourceKind: "review_workflow_bulk",
      });
      if (!bulkGate.allowed) return;
      const result = await executeBulkTriage(ctx, body, prisma, {
        requestId: req.id,
        // An UNEXPECTED row failure keeps its full detail here — the request
        // log and Sentry, correlated by request and workflow id. The row
        // itself only says REVIEW_ITEM_FAILED. Typed refusals are expected
        // outcomes and are reported nowhere.
        reportUnexpected: ({ workflowId, err }) => {
          req.log.error(
            { err, workflowId, action: body.action, requestId: req.id },
            "reviewer_bulk_item_failed",
          );
          captureException(err, {
            requestId: req.id,
            workflowId,
            action: body.action,
            surface: "reviewer-ops.bulk",
          });
        },
      });
      return reply.code(result.failed === 0 ? 200 : 207).send(result);
    },
  );

  // ===========================================================================
  // POST /v1/reviewer-ops/reviews/:workflowId/archive — T-161 / T-030
  //
  // A SINGLE Archive (close without a decision) from the Review page is its
  // own action, never a bulk triage: it used to go through the bulk door, so
  // the audit read "reviewer.bulk_triage" and an empty note was stored as
  // "Closed via bulk triage.". It keeps the same authority as before
  // (BULK_REVIEW_OPERATIONS, OWNER/ADMIN), the Close guard (never while a
  // second review or an adjudication is pending), and is governed by the
  // reject flag (coordinator decision T-030; stage B refines its purpose).
  // ===========================================================================

  app.post(
    "/v1/reviewer-ops/reviews/:workflowId/archive",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const { workflowId } = ParamsWorkflowId.parse(req.params);
      const body = z
        .object({ teamId: z.string().uuid(), note: z.string().max(1000).nullable().optional() })
        .parse(req.body ?? {});
      const ctx = await requireReviewerActor(req, reply, body.teamId, "BULK_REVIEW_OPERATIONS");
      if (!ctx) return;
      if (!requireReviewerCapable(ctx, reply)) return;
      if (!requireReviewerBulkCapable(ctx, reply)) return;
      if (!(await requireWorkflowInReach(ctx, reply, workflowId))) return;
      const note = (body.note ?? "").trim();
      if (note && stringContainsForbiddenOverclaim(note)) {
        return reply
          .code(403)
          .send({ error: { code: "REVIEW_PERMISSION_DENIED", details: { reason: "forbidden_wording" } } });
      }
      const wf = await prisma.evidenceReviewWorkflow.findFirst({
        where: { id: workflowId, teamId: body.teamId },
        select: { evidenceId: true, status: true },
      });
      if (!wf) return reply.code(404).send({ error: { code: "REVIEW_WORKFLOW_NOT_FOUND" } });
      // Authorization BEFORE step-up (round 2): an archive the lifecycle service
      // would refuse (pending second review, disagreement, finished) is refused
      // here, and no second factor is asked for it.
      try {
        await precheckLifecycleTransition({ evidenceId: wf.evidenceId, decision: "CLOSE", note: note || "Archived from the review page." });
      } catch (err) {
        if (sendEngineError(reply, err) || sendArchiveRefusal(reply, err)) return;
        throw err;
      }
      if (
        !(await enforceReviewActionGate(req, reply, {
          teamId: body.teamId,
          userId: ctx.actorUserId,
          action: "archive",
          resource: { kind: "review_workflow", id: workflowId },
        }))
      ) {
        return;
      }
      try {
        const updated = await recordLifecycleTransition({
          evidenceId: wf.evidenceId,
          decision: "CLOSE",
          actorUserId: ctx.actorUserId,
          note: note || "Archived from the review page.",
        });
        await emitTenantAudit({
          action: "reviewer.review.archive",
          outcome: "success",
          sourceApp: "API",
          actorUserId: ctx.actorUserId,
          workspaceId: body.teamId,
          resourceType: "review_workflow",
          resourceId: workflowId,
          metadata: {
            source: "REVIEW_PAGE",
            fromStatus: String(wf.status),
            toStatus: String(updated.status),
            noteGiven: note.length > 0,
          },
        }).catch(() => null);
        return reply.code(200).send({ projection: await projectWorkflow(updated, prisma as never) });
      } catch (err) {
        if (sendEngineError(reply, err) || sendArchiveRefusal(reply, err)) return;
        throw err;
      }
    },
  );

  // ===========================================================================
  // Phase 25.5 — Saved queue views (REVIEWER_OPS scope)
  // ===========================================================================

  app.get(
    "/v1/reviewer-ops/saved-views",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const q = z
        .object({
          teamId: z.string().uuid(),
          limit: z.coerce.number().int().min(1).max(200).optional(),
        })
        .parse(req.query ?? {});
      const ctx = await requireReviewerActor(req, reply, q.teamId, "REVIEW_TASKS_AND_QUEUES");
      if (!ctx) return;
      const views = await listReviewerOpsSavedViews({
        teamId: q.teamId,
        userId: ctx.actorUserId,
        limit: q.limit,
      });
      return reply.code(200).send({ views });
    },
  );

  app.post(
    "/v1/reviewer-ops/saved-views",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const body = z
        .object({
          teamId: z.string().uuid(),
          name: z.string().min(1).max(120),
          description: z.string().max(400).nullable().optional(),
          visibility: z.enum(
            SAVED_VIEW_VISIBILITIES as unknown as [string, ...string[]],
          ),
          pinned: z.boolean().optional(),
          filter: ReviewerOpsSavedViewFilterSchema,
        })
        .parse(req.body ?? {});
      if (body.filter.teamId !== body.teamId) {
        return reply
          .code(400)
          .send({ error: { code: "teamId_mismatch" } });
      }
      const ctx = await requireReviewerActor(req, reply, body.teamId, "REVIEW_TASKS_AND_QUEUES");
      if (!ctx) return;
      if (!requireReviewerCapable(ctx, reply)) return;
      const view = await createReviewerOpsSavedView({
        teamId: body.teamId,
        actorUserId: ctx.actorUserId,
        name: body.name,
        description: body.description ?? null,
        visibility: body.visibility as SavedViewVisibility,
        pinned: body.pinned ?? false,
        filter: body.filter,
      });
      if (!view) {
        return reply
          .code(409)
          .send({ error: { code: "duplicate_saved_view" } });
      }
      return reply.code(201).send({ view });
    },
  );

  app.delete(
    "/v1/reviewer-ops/saved-views/:id",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const { id } = ParamsId.parse(req.params);
      const q = z.object({ teamId: z.string().uuid() }).parse(req.query ?? {});
      const ctx = await requireReviewerActor(req, reply, q.teamId, "REVIEW_TASKS_AND_QUEUES");
      if (!ctx) return;
      const role = provenRole(ctx);
      const ok = await deleteReviewerOpsSavedView({
        teamId: q.teamId,
        actorUserId: ctx.actorUserId,
        id,
        canManageShared: role === "OWNER" || role === "ADMIN",
      });
      if (!ok) {
        return reply.code(404).send({ error: { code: "not_found" } });
      }
      return reply.code(204).send();
    },
  );

  // ===========================================================================
  // Phase 25.5 — Analytics
  // ===========================================================================

  app.get(
    "/v1/reviewer-ops/analytics/escalations",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const q = z
        .object({
          teamId: z.string().uuid(),
          rangeDays: z.coerce.number().int().min(1).max(90).optional(),
        })
        .parse(req.query ?? {});
      const ctx = await requireReviewerActor(req, reply, q.teamId, "REVIEW_TASKS_AND_QUEUES");
      if (!ctx) return;
      const analytics = await getEscalationAnalytics({
        teamId: q.teamId,
        rangeDays: q.rangeDays,
        viewerUserId: ctx.actorUserId,
      });
      return reply.code(200).send(analytics);
    },
  );

  app.get(
    "/v1/reviewer-ops/analytics/reviewers",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const q = z
        .object({
          teamId: z.string().uuid(),
          rangeDays: z.coerce.number().int().min(1).max(90).optional(),
          limit: z.coerce.number().int().min(1).max(100).optional(),
        })
        .parse(req.query ?? {});
      const ctx = await requireReviewerActor(req, reply, q.teamId, "REVIEW_TASKS_AND_QUEUES");
      if (!ctx) return;
      const analytics = await getReviewerPerformance({
        teamId: q.teamId,
        rangeDays: q.rangeDays,
        limit: q.limit,
        viewerUserId: ctx.actorUserId,
      });
      // T-085 (stage D) — each row names its reviewer (display name / masked
      // e-mail), so Monitoring never prints a user-id fragment.
      const identities = await loadReviewerIdentities(analytics.rows.map((r) => r.reviewerUserId), prisma);
      return reply.code(200).send({ ...analytics, rows: analytics.rows.map((r) => withReviewerIdentity(r, identities)) });
    },
  );

  // ===========================================================================
  // Phase 25.5 — SLA policy + governance flags admin
  // ===========================================================================

  app.get(
    "/v1/reviewer-ops/sla-policy",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const q = TeamIdQuery.parse(req.query ?? {});
      const ctx = await requireReviewerActor(req, reply, q.teamId, "REVIEW_TASKS_AND_QUEUES");
      if (!ctx) return;
      const canManage = contextHasCapability(ctx.authorized, "governance.policy.manage");
      const [policy, flags, version, viewer, stepUpReadiness] = await Promise.all([
        resolveEffectiveSlaPolicy({ teamId: q.teamId }, prisma),
        loadWorkspaceReviewerOpsFlags(q.teamId),
        // T-041 (stage B) — the version a client sends back as expectedVersion,
        // so a save over a newer policy answers 409 instead of overwriting it.
        loadWorkspaceGovernancePolicyVersion(q.teamId),
        // 2026-12-01 (§2.1) — what THIS viewer may do and what saving will ask
        // of them, computed by the server from the proven capability set
        // (grant-aware) and the step-up eligibility rule the save enforces.
        projectPolicyViewer(
          {
            teamId: q.teamId,
            userId: ctx.actorUserId,
            sessionIdHash: req.user?.sessionIdHash ?? null,
            canManage,
            purpose: "GOVERNANCE_POLICY_UPDATE",
            resourceKind: "workspace_reviewer_ops_policy",
          },
          prisma,
        ),
        // 2026-12-01 (§2.2) — members a step-up checkbox would affect and how
        // many hold no factor its actions accept (counts only; managers only).
        canManage ? computeReviewStepUpReadiness(q.teamId, prisma) : Promise.resolve(null),
      ]);
      return reply.code(200).send({ policy, flags, version, teamId: q.teamId, viewer, stepUpReadiness });
    },
  );

  app.post(
    "/v1/reviewer-ops/sla-policy",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const body = z
        .object({
          teamId: z.string().uuid(),
          overrides: ReviewerOpsSlaPolicySchema.optional(),
          // Team experience 2026-11-29 — "Leave a field blank to keep the
          // default": a blank field names its key here and the stored
          // override is cleared (NULL = the default applies). Omitting a key
          // still leaves it unchanged (WORKFLOW-002).
          clearOverrides: z
            .array(z.enum(["assignmentHours", "firstReviewHours", "completionHours", "escalationHours", "dueSoonHours"]))
            .max(5)
            .optional(),
          /**
           * The policy version the client read. Required (2026-12-01): checked
           * after the permission, so a caller without it learns nothing; a
           * missing value answers 400 POLICY_EXPECTED_VERSION_REQUIRED.
           */
          expectedVersion: z.number().int().min(0).optional(),
          flags: z
            .object({
              requireStepUpForApprove: z.boolean().optional(),
              requireStepUpForReject: z.boolean().optional(),
              requireStepUpForEscalationResolve: z.boolean().optional(),
              requireStepUpForBulk: z.boolean().optional(),
              // Review remediation 2026-11-27 — explicit Review policies.
              reviewRequiresIndependentApproval: z.boolean().optional(),
              reviewRequiresTeamPlacement: z.boolean().optional(),
              reviewRequiresCompleteCoding: z.boolean().optional(),
              reviewerInactivityHours: z
                .number()
                .int()
                .min(1)
                .max(720)
                .nullable()
                .optional(),
            })
            .optional(),
        })
        .parse(req.body ?? {});
      const ctx = await requireReviewerActor(req, reply, body.teamId, "REVIEW_TASKS_AND_QUEUES");
      if (!ctx) return;
      // WORKFLOW-002: this is the workspace governance policy, so it takes the
      // governance permission. It asked for the review permission, and a step-up
      // on the caller's own factor is a re-proof, not an authorization, so a
      // reviewer could switch off the controls on their own approvals.
      if (!contextHasCapability(ctx.authorized, "governance.policy.manage")) {
        return reply.code(403).send({
          error: { code: "REVIEW_PERMISSION_DENIED", reason: "governance_policy_manage_required" },
        });
      }
      // 2026-12-01 — the version precondition is REQUIRED (no blind
      // last-writer-wins for a client that omits it) and is checked BEFORE the
      // step-up, so a stale save is refused without spending the person's
      // confirmation. The CAS in the writer below stays authoritative.
      if (body.expectedVersion === undefined) {
        return reply.code(400).send({
          error: {
            code: "POLICY_EXPECTED_VERSION_REQUIRED",
            message: "Reload the policy and save again: the version you are changing is required.",
          },
        });
      }
      {
        const currentVersion = await loadWorkspaceGovernancePolicyVersion(body.teamId);
        if (currentVersion !== body.expectedVersion) {
          sendPolicyVersionConflict(
            reply,
            new GovernancePolicyVersionConflictError(body.expectedVersion, currentVersion),
          );
          return;
        }
      }
      // 2026-12-01 — which confirmation saving asks for, by the SAME rule the
      // step-up start and spend apply: a fresh primary reauthentication for an
      // eligible Team manager without a factor, a second factor otherwise.
      const reauthEligible = await evaluatePrimaryReauthEligibility(
        {
          teamId: body.teamId,
          userId: ctx.actorUserId,
          purpose: "GOVERNANCE_POLICY_UPDATE",
          resourceKind: "workspace_reviewer_ops_policy",
          sessionIdHash: req.user?.sessionIdHash ?? null,
        },
        prisma,
      );
      const gate = await requireStepUpForSensitiveAction({
        req,
        reply,
        teamId: body.teamId,
        userId: ctx.actorUserId,
        purpose: "GOVERNANCE_POLICY_UPDATE",
        resourceKind: "workspace_reviewer_ops_policy",
        resourceId: body.teamId,
        // T-028 / T-033 — saving always needs a confirmation; say which.
        reason: reauthEligible.eligible ? "save_policy_requires_reauth" : "save_policy_requires_mfa",
      });
      if (gate.sent) return;
      const patch: GovernancePolicyPatch = {
        ...slaClearsToPolicyPatch((body.clearOverrides ?? []).filter((k) => body.overrides?.[k] === undefined)),
        ...slaOverridesToPolicyPatch(body.overrides ?? {}),
        ...(body.flags ?? {}),
      };
      // Turning complete-coding enforcement on applies to rounds started from
      // now on (never silently to open reviews); turning it off clears it.
      if (body.flags?.reviewRequiresCompleteCoding !== undefined) {
        const current = await loadWorkspaceReviewerOpsFlags(body.teamId);
        if (body.flags.reviewRequiresCompleteCoding && !current.reviewRequiresCompleteCoding) {
          patch.reviewRequiresCompleteCodingSince = new Date();
        } else if (!body.flags.reviewRequiresCompleteCoding) {
          patch.reviewRequiresCompleteCodingSince = null;
        }
      }
      const expectedVersion = body.expectedVersion;
      let written: Awaited<ReturnType<typeof updateWorkspaceGovernancePolicyWithVersion>>;
      try {
        written = await updateWorkspaceGovernancePolicyWithVersion({
          teamId: body.teamId,
          actorUserId: ctx.actorUserId,
          patch,
          expectedVersion,
          // PRO-G2-08 — the audit row commits with the change (one transaction).
          audit: { correlationId: req.id ?? null },
        });
      } catch (err) {
        if (sendPolicyVersionConflict(reply, err)) return;
        throw err;
      }
      bump("reviewer_sla_policy_updated_total");
      safeEmitSecurityEvent({
        teamId: body.teamId,
        eventType: "reviewer_sla_policy_updated",
        severity: "WARNING",
        details: { actorUserId: ctx.actorUserId, keys: written.changedFields },
      });
      const [policy, flags] = await Promise.all([
        resolveEffectiveSlaPolicy({ teamId: body.teamId }, prisma),
        loadWorkspaceReviewerOpsFlags(body.teamId),
      ]);
      return reply.code(200).send({ policy, flags, version: written.newVersion, teamId: body.teamId });
    },
  );

  // ===========================================================================
  // POST /v1/reviewer-ops/maintenance/second-review-reevaluation — T-014
  //
  // The EXPLICIT, idempotent, audited re-evaluation of open reviews whose
  // FIRST decision waits for a second review only because of the old trigger
  // rule (automatic overdue escalations forced it). Never run by the sweep.
  // Cron-secret protected like /reconcile; `dryRun` defaults to TRUE so an
  // operator sees the list before anything moves.
  // ===========================================================================

  app.post(
    "/v1/reviewer-ops/maintenance/second-review-reevaluation",
    async (req: FastifyRequest, reply: FastifyReply) => {
      const expected = readCronSecretFromEnvs(["REVIEWER_OPS_CRON_SECRET", "INTEGRATION_CRON_SECRET"]);
      if (expected === null) {
        return reply.code(503).send({ error: { code: "REVIEWER_OPS_CRON_SECRET_NOT_CONFIGURED" } });
      }
      if (!cronSecretMatches(expected, req.headers[REVIEWER_OPS_CRON_HEADER])) {
        return reply.code(401).send({ error: { code: "unauthorized" } });
      }
      const body = z
        .object({
          teamId: z.string().uuid().optional(),
          dryRun: z.boolean().optional(),
          limit: z.number().int().min(1).max(5000).optional(),
        })
        .parse(req.body ?? {});
      const result = await reevaluateSecondReviewPolicyHolds({
        teamId: body.teamId,
        dryRun: body.dryRun !== false,
        limit: body.limit,
      });
      return reply.code(200).send(result);
    },
  );

  // ===========================================================================
  // POST /v1/reviewer-ops/reconcile — cron-secret protected
  // ===========================================================================

  app.post(
    "/v1/reviewer-ops/reconcile",
    async (req: FastifyRequest, reply: FastifyReply) => {
      // FINAL-003 — the shared-secret decision belongs to the canonical
      // cron-secret authority (constant-time compare, 16-character floor), not
      // to a `!==` written inline here. Statuses are unchanged: unconfigured is
      // still 503, wrong-or-absent is still 401.
      const expected = readCronSecretFromEnvs([
        "REVIEWER_OPS_CRON_SECRET",
        "INTEGRATION_CRON_SECRET",
      ]);
      if (expected === null) {
        return reply.code(503).send({
          error: { code: "REVIEWER_OPS_CRON_SECRET_NOT_CONFIGURED" },
        });
      }
      if (!cronSecretMatches(expected, req.headers[REVIEWER_OPS_CRON_HEADER])) {
        return reply.code(401).send({ error: { code: "unauthorized" } });
      }
      // Either single-team (legacy: { teamId }) or all-teams sweep
      // ({ allTeams: true }). All-teams mode resumes from a persisted cursor
      // and stops at a time budget, so the fleet is covered across ticks and
      // the response comes back before the worker gives up. This is the path
      // the worker tick uses.
      const body = z
        .union([
          z.object({
            teamId: z.string().uuid(),
            batchSize: z.number().int().min(1).max(2000).optional(),
          }),
          z.object({
            allTeams: z.literal(true),
            batchSize: z.number().int().min(1).max(2000).optional(),
            maxTeamsPerSweep: z.number().int().min(1).max(10_000).optional(),
            maxDurationMs: z.number().int().min(1_000).max(600_000).optional(),
          }),
        ])
        .parse(req.body ?? {});

      if ("teamId" in body) {
        const result = await runReconcile({
          teamId: body.teamId,
          batchSize: body.batchSize,
        });
        return reply.code(200).send({ teams: 1, perTeam: [result] });
      }

      const maxTeams = body.maxTeamsPerSweep ?? 500;
      const startedAtMs = Date.now();
      const maxDurationMs = body.maxDurationMs ?? 45_000;
      // WORKFLOW-012 — reviewer-ops only matters for teams that have at least one
      // review workflow row, and every workspace qualifies once one record
      // finalizes. Read from a fixed head, a limit starved every workspace past
      // it for good. The cursor means the next tick continues where this one
      // stopped, and a sweep that reaches the end wraps to the start.
      const teamCursor = await readSweepCursor(prisma, REVIEWER_TEAM_SWEEP_CURSOR);
      const teams = await prisma.team.findMany({
        where: {
          evidenceReviewWorkflows: { some: {} },
          ...afterCursor(teamCursor),
        },
        select: { id: true },
        orderBy: { id: "asc" },
        take: maxTeams,
      });
      // TEAM-SPEC R1 default — the automation runs only for workspaces still
      // entitled to reviewer operations (the request-time gate). A workspace
      // that lost them is skipped and logged; nothing is deleted. The cursor
      // still advances over it, so it never starves the rest of the fleet.
      const entitled = new Set<string>();
      let skippedNotEntitled = 0;
      for (const t of teams) {
        if (await workspaceIncludesReviewCapability(t.id, "REVIEW_ESCALATION")) entitled.add(t.id);
        else skippedNotEntitled += 1;
      }
      if (skippedNotEntitled > 0) {
        app.log.info({ skippedNotEntitled }, "reviewer_ops.reconcile.skipped_not_entitled");
      }

      const perTeam: Array<{
        teamId: string;
        ok: boolean;
        result?: Awaited<ReturnType<typeof runReconcile>>;
        error?: string;
        /** Reached by the cursor but not reconciled (no reviewer operations). */
        skippedReason?: "reviewer_operations_not_included";
      }> = [];
      let totalEscalationsCreated = 0;
      let totalFlippedBreached = 0;
      let totalFlippedDueSoon = 0;
      let totalDueSoonReminders = 0;
      let totalInactivityReminders = 0;
      let failedTeams = 0;

      // Per-team error isolation runs through runReconcileSafely
      // (defined at the top of this file): a single team failure
      // must not abort the sweep for the rest of the fleet. The
      // helper captures the failure into a structured result and the
      // loop carries on, accumulating `failedTeams`. This intentionally
      // keeps the catch out of any route handler so the Phase 25
      // route-layer error-handling contract is preserved.
      let teamsVisited = 0;
      for (const t of teams) {
        // Checked between teams: a run already in progress finishes.
        if (Date.now() - startedAtMs >= maxDurationMs) break;
        teamsVisited += 1;
        // Reported, not reconciled: the cursor reached it (fairness stays
        // observable per workspace), and nothing in it is flipped or mailed.
        if (!entitled.has(t.id)) {
          perTeam.push({ teamId: t.id, ok: true, skippedReason: "reviewer_operations_not_included" });
          continue;
        }
        const teamResult = await runReconcileSafely({
          teamId: t.id,
          batchSize: body.batchSize,
        });
        if (teamResult.ok) {
          perTeam.push({ teamId: t.id, ok: true, result: teamResult.result });
          totalEscalationsCreated += teamResult.result.escalationsCreated;
          totalFlippedBreached += teamResult.result.flippedBreached;
          totalFlippedDueSoon += teamResult.result.flippedDueSoon;
          totalDueSoonReminders += teamResult.result.dueSoonRemindersScheduled;
          totalInactivityReminders +=
            teamResult.result.inactivityRemindersScheduled;
        } else {
          failedTeams += 1;
          perTeam.push({
            teamId: t.id,
            ok: false,
            error: teamResult.error,
          });
        }
      }

      const stoppedOnBudget = teamsVisited < teams.length;
      const sweepPosition = await advanceSweepCursor(prisma, REVIEWER_TEAM_SWEEP_CURSOR, teamCursor, {
        lastId: teams[teamsVisited - 1]?.id ?? teamCursor,
        // A sweep cut short has not reached the end, however few teams it read.
        pageSize: stoppedOnBudget ? maxTeams : teams.length,
        limit: maxTeams,
      });
      if (stoppedOnBudget) {
        app.log.warn(
          { teamsVisited, teamsRead: teams.length, maxDurationMs },
          "reviewer_ops.reconcile.stopped_on_time_budget",
        );
      }

      // Phase 32.7.5 — sweep-level canonical heartbeat.
      //
      // Root cause being closed: the per-team WORKER_HEARTBEAT
      // emission (the canonical reconcile signal — see
      // shared-runtime canonical-events catalog) fires inside
      // `runReconcile()` in reviewer-operations-engine.service.ts.
      // When the production DB has ZERO teams matching
      // `evidenceReviewWorkflows: { some: {} }`, the loop above
      // runs zero times → no per-team heartbeat is ever written →
      // the readiness `checkWorkers` query against `security_events`
      // returns null → after the startup grace window, the
      // subsystem reports DEGRADED with `no_recent_reconcile` even
      // though the sweep itself executed correctly (the worker
      // logs `reviewer_reconcile.completed` because this endpoint
      // returns 200).
      //
      // The sweep-level heartbeat below ALWAYS fires once per
      // sweep, regardless of how many teams were iterated. It uses
      // the same canonical wire string the readiness reader queries
      // (resolved via `wireStringFor("WORKER_HEARTBEAT")` in
      // shared-runtime — Phase 32.7). `teamId: null` distinguishes
      // it from per-team heartbeats; the reader filters by
      // `eventType` only, so both per-team and sweep-level rows
      // both satisfy "recent reconcile observed".
      //
      // No regression on the per-team heartbeats: they still fire
      // inside `runReconcile`. The sweep-level heartbeat is purely
      // additive — it guarantees a row lands even on the zero-team
      // sweep path.
      try {
        const { wireStringFor } = await import(
          "@proovra/shared-runtime/ops"
        );
        safeEmitSecurityEvent({
          teamId: null,
          eventType: wireStringFor("WORKER_HEARTBEAT") as "reviewer_reconcile_run",
          severity: "INFO",
          details: {
            source: "sweep",
            trigger: typeof req.headers["x-trigger"] === "string"
              ? req.headers["x-trigger"]
              : null,
            correlationId:
              typeof req.headers["x-correlation-id"] === "string"
                ? req.headers["x-correlation-id"]
                : null,
            teams: teamsVisited,
            sweepCompleted: sweepPosition.wrapped,
            failedTeams,
            totalEscalationsCreated,
            totalFlippedBreached,
            totalFlippedDueSoon,
            totalDueSoonReminders,
            totalInactivityReminders,
          },
        });
      } catch {
        // Heartbeat emission is best-effort. The sweep response is
        // not gated on it. If the canonical resolver or
        // safeEmitSecurityEvent throws, the readiness will simply
        // continue to report what it would have reported anyway
        // (the per-team heartbeats may still cover the signal).
      }

      return reply.code(200).send({
        teams: teamsVisited,
        // True when this tick reached the last workspace. False across a long run
        // of ticks means the interval cannot cover the fleet.
        sweepCompleted: sweepPosition.wrapped,
        failedTeams,
        totalEscalationsCreated,
        totalFlippedBreached,
        totalFlippedDueSoon,
        totalDueSoonReminders,
        totalInactivityReminders,
        skippedNotEntitled,
        perTeam,
      });
    },
  );

  // ===========================================================================
  // Phase B.1 — Reviewer notes (structured, evidence-scoped).
  //
  // We REUSE the existing `EvidenceReviewerComment` model (Phase
  // 32.8C++++ coordination tracking) rather than introduce a new
  // notes table. The model already carries authorUserId, body,
  // timestamps, soft-delete, and resolution tracking. To support the
  // structured note types Phase B.1 calls for (observation,
  // concern, request_info, escalation_context, decision_rationale,
  // legal_hold_context, redaction_context) WITHOUT a schema
  // migration, we serialize the note shape into the existing `body`
  // text column as a JSON envelope:
  //
  //   { v: 1, type: "<noteType>", body: "<operator-written text>" }
  //
  // Reads parse the envelope and tolerate legacy plain-string bodies
  // (treated as `type: "general"`). Writes always produce v1 JSON.
  //
  // RBAC: reviewer-actor on the workflow's team (same gate as the
  // existing workspace detail endpoint). Anyone who can SEE the
  // review workspace can create + list notes; we do not gate writes
  // separately because note content is operator-readable governance,
  // not a privileged decision.
  //
  // Audit: emits a TeamActivity row on every create so the action is
  // permanently traceable in the workspace audit feed. The
  // EvidenceReviewerComment row is the canonical artifact.
  // ===========================================================================
  const ReviewerNoteTypeSchema = z.enum([
    "observation",
    "concern",
    "request_info",
    "escalation_context",
    "decision_rationale",
    "legal_hold_context",
    "redaction_context",
  ]);

  const CreateNoteBody = z.object({
    teamId: z.string().uuid(),
    type: ReviewerNoteTypeSchema,
    body: z.string().trim().min(1).max(4000),
  });

  function parseStoredNoteBody(stored: string): {
    type: string;
    body: string;
    isLegacy: boolean;
  } {
    // Heuristic: tagged envelopes start with `{"v":1` after trim.
    // We try JSON.parse and validate shape; on any failure we treat
    // as legacy plain text. This is safe because pre-Phase-B.1
    // comments are never JSON envelopes.
    if (!stored.trim().startsWith("{")) {
      return { type: "general", body: stored, isLegacy: true };
    }
    try {
      const parsed = JSON.parse(stored) as {
        v?: number;
        type?: string;
        body?: string;
      };
      if (
        parsed &&
        parsed.v === 1 &&
        typeof parsed.type === "string" &&
        typeof parsed.body === "string"
      ) {
        return {
          type: parsed.type,
          body: parsed.body,
          isLegacy: false,
        };
      }
    } catch {
      /* fallthrough to legacy */
    }
    return { type: "general", body: stored, isLegacy: true };
  }

  // ---------------------------------------------------------------------------
  // GET /v1/reviewer-ops/workspace/:workflowId/notes
  //
  // Lists the most recent N reviewer notes on the evidence underlying
  // the given review workflow. Workflow-scoped via the workflow's
  // teamId; never returns notes for evidence outside the workflow's
  // workspace.
  //
  // Returns operator-readable shape: id, authorUserId, type, body,
  // createdAt, deletedAt (always null in this list — we filter
  // soft-deleted rows server-side). Pagination by cursor (`since`).
  // ---------------------------------------------------------------------------
  app.get(
    "/v1/reviewer-ops/workspace/:workflowId/notes",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const { workflowId } = ParamsWorkflowId.parse(req.params);
      const q = z
        .object({
          teamId: z.string().uuid(),
          limit: z.coerce.number().int().min(1).max(200).optional(),
          // Closure 2026-11-29 (RP-12) — older notes, page by page: the id of
          // the last note already shown.
          cursor: z.string().uuid().optional(),
        })
        .parse(req.query ?? {});
      const ctx = await requireReviewerActor(req, reply, q.teamId, "history");
      if (!ctx) return;
      if (!(await requireWorkflowInReach(ctx, reply, workflowId, "plain"))) return;

      // Resolve the evidenceId behind the workflow within the same team.
      const workflow = await prisma.evidenceReviewWorkflow.findFirst({
        where: { id: workflowId, teamId: q.teamId },
        select: { id: true, evidenceId: true },
      });
      if (!workflow) {
        return reply.code(404).send({ error: { code: "not_found" } });
      }

      const take = q.limit ?? 50;
      const noteWhere = { evidenceId: workflow.evidenceId, deletedAt: null };
      const [totalNotes, pageRows] = await Promise.all([
        prisma.evidenceReviewerComment.count({ where: noteWhere }),
        prisma.evidenceReviewerComment.findMany({
        where: noteWhere,
        ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
        select: {
          id: true,
          authorUserId: true,
          body: true,
          visibility: true,
          createdAt: true,
          resolvedAtUtc: true,
          resolvedByUserId: true,
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: take + 1,
      }),
      ]);
      const rows = pageRows.slice(0, take);
      const nextCursor = pageRows.length > take ? rows[rows.length - 1]?.id ?? null : null;

      // Denormalize author identity for operator-readable display.
      const authorIds = Array.from(new Set(rows.map((r) => r.authorUserId)));
      const authors = authorIds.length
        ? await prisma.user.findMany({
            where: { id: { in: authorIds } },
            select: { id: true, email: true, displayName: true },
          })
        : [];
      const authorById = new Map(authors.map((a) => [a.id, a]));

      const items = rows.map((r) => {
        const parsed = parseStoredNoteBody(r.body);
        const a = authorById.get(r.authorUserId) ?? null;
        return {
          id: r.id,
          type: parsed.type,
          body: parsed.body,
          isLegacyPlainText: parsed.isLegacy,
          visibility: r.visibility,
          author: a
            ? {
                userId: a.id,
                email: a.email,
                displayName: a.displayName,
              }
            : { userId: r.authorUserId, email: null, displayName: null },
          createdAt: r.createdAt.toISOString(),
          resolvedAt: r.resolvedAtUtc?.toISOString() ?? null,
          resolvedByUserId: r.resolvedByUserId,
        };
      });

      return reply.code(200).send({
        workflowId,
        evidenceId: workflow.evidenceId,
        // Closure 2026-11-29 (RP-12) — the real number of notes (it was the
        // capped page size), the next page, and whether THIS viewer may add a
        // note (the POST below requires the review permission).
        summary: { total: totalNotes },
        nextCursor,
        viewerMayAdd: ctx.isReviewerCapable,
        items,
      });
    },
  );

  // ---------------------------------------------------------------------------
  // POST /v1/reviewer-ops/workspace/:workflowId/notes
  //
  // Creates a reviewer note bound to the workflow's evidence. Stores
  // the type + body as a v1 JSON envelope in
  // EvidenceReviewerComment.body so we don't need a schema migration.
  //
  // Emits TeamActivity for the note creation so the action is
  // permanently traceable.
  // ---------------------------------------------------------------------------
  app.post(
    "/v1/reviewer-ops/workspace/:workflowId/notes",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const { workflowId } = ParamsWorkflowId.parse(req.params);
      const parsed = CreateNoteBody.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: {
            code: "validation_error",
            detail: parsed.error.flatten(),
          },
        });
      }
      const body = parsed.data;
      const ctx = await requireReviewerActor(req, reply, body.teamId, "BASIC_RECORD_REVIEW");
      if (!ctx) return;
      // The baseline above admits every reader; adding to the record needs the
      // review permission (WORKFLOW-001).
      if (!requireReviewerCapable(ctx, reply)) return;
      if (!(await requireWorkflowInReach(ctx, reply, workflowId, "plain"))) return;

      // Resolve the evidenceId behind the workflow within the team.
      const workflow = await prisma.evidenceReviewWorkflow.findFirst({
        where: { id: workflowId, teamId: body.teamId },
        select: { id: true, evidenceId: true },
      });
      if (!workflow) {
        return reply.code(404).send({ error: { code: "not_found" } });
      }

      const envelope = JSON.stringify({
        v: 1,
        type: body.type,
        body: body.body.trim(),
      });

      // PRO-R2-07 — the canonical comment write (EVID-010): the content and
      // its COMMENT_CREATED reviewer-audit event commit together.
      const created = await prisma.$transaction(async (tx) => {
        const row = await tx.evidenceReviewerComment.create({
          data: {
            evidenceId: workflow.evidenceId,
            authorUserId: ctx.actorUserId,
            body: envelope,
            // visibility defaults to INTERNAL — reviewer notes are
            // operator-readable within the team workspace. Promoting
            // to TEAM/external broadcast is a separate workflow.
          },
          select: {
            id: true,
            authorUserId: true,
            body: true,
            visibility: true,
            createdAt: true,
          },
        });
        await appendReviewerAuditEventTx(tx, {
          evidenceId: workflow.evidenceId,
          actorUserId: ctx.actorUserId,
          eventType: prismaPkg.EvidenceReviewerAuditEventType.COMMENT_CREATED,
          metadata: { commentId: row.id, visibility: row.visibility, noteType: body.type } as Prisma.InputJsonValue,
        });
        return row;
      });

      // Audit emission — workspace-scoped TeamActivity row so the
      // note creation appears in the existing workspace audit feed.
      // We do NOT include the note body in metadata (the body lives
      // on the comment row); we do include the structured type so
      // the audit feed renders "Reviewer note: <type> added".
      try {
        await prisma.teamActivity.create({
          data: {
            teamId: body.teamId,
            actorUserId: ctx.actorUserId,
            eventType: "REVIEWER_NOTE_CREATED",
            targetType: "evidence_reviewer_comment",
            targetId: created.id,
            metadata: {
              workflowId,
              evidenceId: workflow.evidenceId,
              noteType: body.type,
            },
          },
        });
      } catch {
        // Audit emission is best-effort; the note creation already
        // succeeded. A separate background sweep can backfill audit.
      }

      const decoded = parseStoredNoteBody(created.body);
      return reply.code(201).send({
        workflowId,
        evidenceId: workflow.evidenceId,
        note: {
          id: created.id,
          type: decoded.type,
          body: decoded.body,
          isLegacyPlainText: decoded.isLegacy,
          visibility: created.visibility,
          authorUserId: created.authorUserId,
          createdAt: created.createdAt.toISOString(),
        },
      });
    },
  );

  // ===========================================================================
  // Phase B.2 — Multi-stage review governance.
  //
  // Endpoints:
  //   GET  /v1/reviewer-ops/workspace/:workflowId/decisions
  //        returns decision lineage + derived state machine + caller's
  //        next allowed action.
  //   POST /v1/reviewer-ops/workspace/:workflowId/decisions
  //        body { teamId, decision, reasonCode?, rationale }
  //        infers stage from existing rows (FIRST → SECOND →
  //        ADJUDICATION). Server enforces:
  //          - rationale required for non-APPROVE decisions
  //          - same reviewer cannot submit SECOND on their own FIRST
  //          - only conflict_detected state allows ADJUDICATION
  //          - ADJUDICATION only by team OWNER/ADMIN (elevated role)
  //          - one decision per (workflow, stage) — DB unique constraint
  //            is the source of truth; the API surfaces 409 cleanly
  //
  // The state machine is DERIVED from rows, not stored on the
  // workflow. Phase B.2 adds zero columns to existing tables.
  //
  // RBAC: same `requireReviewerActor` as the rest of reviewer-ops;
  // ADJUDICATION additionally checks role precedence on the team.
  // ===========================================================================
  const DecisionKindSchema = z.enum([
    "APPROVE",
    "REJECT",
    "REQUEST_INFO",
    "UPHOLD_FIRST",
    "UPHOLD_SECOND",
    "NEEDS_MORE_INFO",
    "UNRESOLVED",
  ]);
  const ReasonCodeSchema = z.enum([
    "EVIDENCE_INCOMPLETE",
    "REPORT_FAILED",
    "INTEGRITY_CONCERN",
    "CUSTODY_CONCERN",
    "MISSING_CONTEXT",
    "LEGAL_HOLD_ISSUE",
    "REDACTION_REQUIRED",
    "REVIEWER_DISAGREEMENT",
    "OTHER",
  ]);
  const CreateDecisionBody = z.object({
    teamId: z.string().uuid(),
    decision: DecisionKindSchema,
    reasonCode: ReasonCodeSchema.optional(),
    // T-010 — the authority applies the one input schema (non-empty, at most
    // 4000 characters) and answers with the same details.reason on every door.
    rationale: z.string().max(16000).default(""),
  });

  // Track 1C — `requiresSecondReview` + `deriveReviewState` moved to the
  // canonical decision authority (review-decision.service.ts) so the
  // GET projection, the decision write path, and reconciliation all
  // share ONE derivation. Imported at the top of this file.

  // ---------------------------------------------------------------------------
  // GET /v1/reviewer-ops/workspace/:workflowId/decisions
  //
  // Team remediation (2026-11-24):
  //   - T-023 — EVERY round is listed (`rounds`), each with how it was
  //     settled; `decisions` stays the current round for older clients.
  //   - T-022 — `governing` describes the requirement that governed the
  //     recorded decisions (two reviewers + the cause captured at FIRST),
  //     never today's re-derived rule.
  //   - T-015 — `secondReview` states, BEFORE submission, whether a second
  //     review is required, why, and how many reviewers could give it.
  //   - T-024 — `externalFeedback`: External Review verdicts, read-only and
  //     advisory (they never decide the review).
  //   - The state is the CURRENT round's (loadCurrentRoundDecisionState), the
  //     same reader the viewer actions and the Close guard use.
  // ---------------------------------------------------------------------------
  app.get(
    "/v1/reviewer-ops/workspace/:workflowId/decisions",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const { workflowId } = ParamsWorkflowId.parse(req.params);
      const q = z
        .object({ teamId: z.string().uuid() })
        .parse(req.query ?? {});
      const ctx = await requireReviewerActor(req, reply, q.teamId, "history");
      if (!ctx) return;
      if (!(await requireWorkflowInReach(ctx, reply, workflowId, "plain"))) return;

      const wf = await prisma.evidenceReviewWorkflow.findFirst({
        where: { id: workflowId, teamId: q.teamId },
        select: { id: true, teamId: true, evidenceId: true, status: true, decisionRound: true, assignedToUserId: true },
      });
      if (!wf) return reply.code(404).send({ error: { code: "not_found" } });

      const [allRows, current, events, external, infoEvents] = await Promise.all([
        prisma.workflowReviewDecision.findMany({
          where: { workflowId, teamId: q.teamId },
          orderBy: [{ round: "asc" }, { decidedAt: "asc" }],
          select: {
            id: true,
            stage: true,
            round: true,
            decision: true,
            reasonCode: true,
            rationale: true,
            decidedAt: true,
            reviewerUserId: true,
          },
        }),
        loadCurrentRoundDecisionState({
          id: wf.id,
          teamId: q.teamId,
          evidenceId: wf.evidenceId,
          status: String(wf.status),
          decisionRound: wf.decisionRound,
        }),
        prisma.evidenceReviewWorkflowEvent.findMany({
          where: { workflowId, eventType: "DECISION_LOGGED" },
          orderBy: { createdAt: "asc" },
          select: { nextValue: true },
        }),
        prisma.externalReviewDecision.findMany({
          where: { teamId: q.teamId, workflowId },
          orderBy: { submittedAtUtc: "desc" },
          take: 50,
          select: { id: true, verdict: true, rationale: true, reviewerEmail: true, reviewerDisplay: true, submittedAtUtc: true },
        }),
        // Review remediation (F-04) — a request for information is a workflow
        // action, not a decision row: the history lists it from its event.
        prisma.evidenceReviewWorkflowEvent.findMany({
          where: { workflowId, eventType: "NEEDS_MORE_INFO" },
          orderBy: { createdAt: "asc" },
          take: 100,
          select: { id: true, actorUserId: true, previousValue: true, nextValue: true, note: true, createdAt: true },
        }),
      ]);
      const rows = allRows.filter((r) => r.round === current.round);
      const informationRequests = await Promise.all(
        infoEvents.map(async (e) => {
          const prev = (e.previousValue ?? {}) as { round?: unknown };
          const next = (e.nextValue ?? {}) as {
            round?: unknown;
            requestedFrom?: { userId?: unknown; role?: unknown };
            supersededDecisionId?: unknown;
            reason?: unknown;
          };
          const fromUserId = typeof next.requestedFrom?.userId === "string" ? next.requestedFrom.userId : null;
          return {
            id: e.id,
            requestedInRound: typeof prev.round === "number" ? prev.round : typeof next.round === "number" ? next.round : null,
            requestedBy: e.actorUserId ? { userId: e.actorUserId, displayName: await displayNameOf(e.actorUserId) } : null,
            requestedFrom: fromUserId
              ? { userId: fromUserId, displayName: await displayNameOf(fromUserId) }
              : { role: typeof next.requestedFrom?.role === "string" ? next.requestedFrom.role : "evidence_owner" },
            // Source review D — the full reason lives in the event value; a
            // request recorded before that fix has only its note.
            reason: typeof next.reason === "string" ? next.reason : e.note ?? null,
            requestedAtUtc: e.createdAt.toISOString(),
            supersededDecisionId: typeof next.supersededDecisionId === "string" ? next.supersededDecisionId : null,
          };
        }),
      );

      // Denormalise reviewer identity for operator-readable display.
      const reviewerIds = Array.from(new Set(allRows.map((r) => r.reviewerUserId)));
      const reviewers = reviewerIds.length
        ? await prisma.user.findMany({
            where: { id: { in: reviewerIds } },
            select: { id: true, email: true, displayName: true },
          })
        : [];
      const reviewerById = new Map(reviewers.map((r) => [r.id, r]));
      // Team review experience (2026-12-01) — the coding each decision was
      // recorded with (its own DECISION_LOGGED event; one decision per round
      // and stage). Read-only: later coding edits never change it. A decision
      // recorded before snapshots were taken for every decision has none (null).
      const snapshotByDecision = new Map<string, unknown>();
      for (const e of events) {
        const v = (e.nextValue ?? {}) as { round?: unknown; decisionStage?: unknown; codingSnapshot?: unknown };
        if (typeof v.round !== "number" || typeof v.decisionStage !== "string" || !v.codingSnapshot) continue;
        const key = `${v.round}:${v.decisionStage}`;
        if (!snapshotByDecision.has(key)) snapshotByDecision.set(key, v.codingSnapshot);
      }
      // Review follow-up (2026-12-01) — a snapshot stores each choice's VALUE;
      // the history shows its label. The choice fields' options are read now
      // (the field rows of a bound, published version are never edited) and
      // added to the answer only: the stored snapshot is not changed. A
      // field or option that no longer exists leaves the stored value shown.
      const snapshotFieldIds = new Set<string>();
      for (const snap of snapshotByDecision.values()) {
        const values = (snap as { values?: unknown }).values;
        if (!Array.isArray(values)) continue;
        for (const val of values as Array<{ fieldId?: unknown; fieldType?: unknown }>) {
          if (typeof val.fieldId === "string" && (val.fieldType === "SINGLE_SELECT" || val.fieldType === "MULTI_SELECT")) {
            snapshotFieldIds.add(val.fieldId);
          }
        }
      }
      if (snapshotFieldIds.size > 0) {
        const optionRows = await prisma.codingField.findMany({
          where: { teamId: q.teamId, id: { in: [...snapshotFieldIds] } },
          select: { id: true, options: true },
        });
        const optionsByField = new Map(optionRows.map((f) => [f.id, f.options]));
        for (const [key, snap] of snapshotByDecision) {
          const s = snap as { values?: unknown };
          if (!Array.isArray(s.values)) continue;
          snapshotByDecision.set(key, {
            ...s,
            values: (s.values as Array<{ fieldId?: unknown }>).map((val) =>
              typeof val.fieldId === "string" && optionsByField.has(val.fieldId)
                ? { ...val, options: optionsByField.get(val.fieldId) ?? null }
                : val,
            ),
          });
        }
      }
      const decisionOut = (r: (typeof allRows)[number]) => {
        const rv = reviewerById.get(r.reviewerUserId) ?? null;
        return {
          codingSnapshot: snapshotByDecision.get(`${r.round}:${r.stage}`) ?? null,
          id: r.id,
          stage: r.stage,
          round: r.round,
          decision: r.decision,
          reasonCode: r.reasonCode,
          rationale: r.rationale,
          decidedAt: r.decidedAt.toISOString(),
          reviewer: rv
            ? { userId: rv.id, email: rv.email, displayName: rv.displayName }
            : { userId: r.reviewerUserId, email: null, displayName: null },
        };
      };

      // The requirement each round's FIRST decision was recorded under.
      const firstEventOfRound = new Map<number, { secondReviewCause?: unknown; secondReviewEscalation?: unknown; state?: unknown }>();
      for (const e of events) {
        const v = (e.nextValue ?? {}) as { round?: unknown; decisionStage?: unknown };
        if (typeof v.round !== "number" || v.decisionStage !== "FIRST") continue;
        if (!firstEventOfRound.has(v.round)) firstEventOfRound.set(v.round, v as never);
      }
      const roundNumbers = Array.from(new Set(allRows.map((r) => r.round))).sort((a, b) => a - b);
      const rounds = roundNumbers.map((round) => {
        const list = allRows.filter((r) => r.round === round);
        const recorded = firstEventOfRound.get(round) ?? null;
        const hasSecond = list.some((r) => r.stage === "SECOND");
        const adjudication = list.find((r) => r.stage === "ADJUDICATION") ?? null;
        const settledBy =
          round === current.round && current.state !== "resolved"
            ? null
            : adjudication
              ? adjudication.decision === "UNRESOLVED"
                ? "unresolved_adjudication"
                : "adjudication"
              : list.length > 0 && list.every((r) => r.decision === "REQUEST_INFO")
                ? "request_info"
                : "decision";
        return {
          round,
          current: round === current.round,
          settledBy,
          governing: {
            reviewers: adjudication ? 3 : hasSecond ? 2 : list.length > 0 ? 1 : 0,
            secondReviewRequired: recorded ? recorded.state === "second_required" || hasSecond : hasSecond,
            cause: typeof recorded?.secondReviewCause === "string" ? recorded.secondReviewCause : null,
            escalation: (recorded?.secondReviewEscalation as { reason?: string; severity?: string } | undefined) ?? null,
          },
          decisions: list.map(decisionOut),
        };
      });
      const governing = rounds.find((r) => r.round === current.round)?.governing ?? null;

      // AUTH-005 — adjudicator authority is read from the PROVEN context.
      const adjudicatorRole = provenRole(ctx);
      const isAdjudicator = adjudicatorRole === "OWNER" || adjudicatorRole === "ADMIN";
      const callerIsFirstReviewer = current.firstReviewerUserId === ctx.actorUserId;

      let nextAction:
        | "submit_first"
        | "submit_second"
        | "submit_adjudication"
        | "blocked_same_reviewer"
        | "blocked_not_adjudicator"
        | "blocked_adjudicator_not_independent"
        | "no_action_resolved" = "no_action_resolved";
      if (current.state === "first_required") nextAction = "submit_first";
      else if (current.state === "second_required")
        nextAction = callerIsFirstReviewer ? "blocked_same_reviewer" : "submit_second";
      else if (current.state === "conflict_detected")
        // F-08 — the same independence rule computeViewerActions and the
        // decision authority apply: neither reviewer adjudicates.
        nextAction = !isAdjudicator
          ? "blocked_not_adjudicator"
          : callerIsFirstReviewer || current.secondReviewerUserId === ctx.actorUserId
            ? "blocked_adjudicator_not_independent"
            : "submit_adjudication";

      // T-015 — the requirement, its cause and who could give it, BEFORE
      // anyone submits. Read-only; never reduces the requirement.
      // F-09 — the same server count also answers "who else could give an
      // independent second decision" for the Escalate / Request independent
      // review dialogs, before any requirement exists (one rule, never a
      // client-side recount).
      const roundOpen = current.state === "first_required" || current.state === "second_required";
      const independentReviewerCount = roundOpen
        ? await countEligibleSecondReviewers(
            { teamId: q.teamId, evidenceId: wf.evidenceId },
            // Team experience 2026-11-29 — "someone ELSE": an unassigned first
            // round is decided by whoever records it, so the viewer is
            // excluded. Counting everyone told a one-member workspace that
            // "1 reviewer is eligible to confirm it" — the only member.
            current.firstReviewerUserId ??
              (current.state === "first_required" ? (wf.assignedToUserId ?? ctx.actorUserId) : null),
          )
        : null;
      const eligibleSecond = current.secondReviewRequired ? independentReviewerCount : null;

      return reply.code(200).send({
        workflowId,
        evidenceId: wf.evidenceId,
        state: current.state,
        round: current.round,
        continuedFrom: current.continuedFrom ?? null,
        // Closure 2026-11-29 (RP-2) — a requirement that appeared after this
        // finished round; it governs the next round, never this one.
        requirementSinceResolution: current.requirementSinceResolution ?? null,
        informationRequests,
        independentReviewerCount,
        secondReviewRequirement: {
          required: current.secondReviewRequired,
          reason: current.secondReviewReason,
        },
        secondReview: {
          required: current.secondReviewRequired,
          cause: current.secondReviewReason,
          escalation: current.secondReviewEscalation
            ? {
                reason: current.secondReviewEscalation.reason,
                severity: current.secondReviewEscalation.severity,
                // F-06 — who asked for it and when, so every surface names it once.
                requestedByUserId: current.secondReviewEscalation.requestedByUserId ?? null,
                requestedByName: await displayNameOf(current.secondReviewEscalation.requestedByUserId ?? null),
                requestedAtUtc: current.secondReviewEscalation.requestedAtUtc ?? null,
                note: current.secondReviewEscalation.note ?? null,
              }
            : null,
          eligibleReviewerCount: eligibleSecond,
          staffing:
            eligibleSecond === null ? null : eligibleSecond > 0 ? "ok" : "no_eligible_second_reviewer",
        },
        governing,
        callerContext: {
          userId: ctx.actorUserId,
          // AUTH-005 — the canonical role of the PROVEN active member.
          teamRole: provenRole(ctx),
          isAdjudicator,
          callerIsFirstReviewer,
          nextAction,
        },
        decisions: rows.map(decisionOut),
        rounds,
        externalFeedback: external.map((x) => ({
          id: x.id,
          verdict: x.verdict,
          rationale: x.rationale,
          reviewer: { email: x.reviewerEmail, displayName: x.reviewerDisplay },
          submittedAt: x.submittedAtUtc.toISOString(),
          advisory: true as const,
        })),
      });
    },
  );

  // ---------------------------------------------------------------------------
  // POST /v1/reviewer-ops/workspace/:workflowId/decisions
  // ---------------------------------------------------------------------------
  app.post(
    "/v1/reviewer-ops/workspace/:workflowId/decisions",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const { workflowId } = ParamsWorkflowId.parse(req.params);
      const parsed = CreateDecisionBody.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: {
            code: "validation_error",
            detail: parsed.error.flatten(),
          },
        });
      }
      const body = parsed.data;
      const ctx = await requireReviewerActor(req, reply, body.teamId, "BASIC_RECORD_REVIEW");
      if (!ctx) return;
      // WORKFLOW-001: this door had no capability, adaptive or step-up check,
      // so a VIEWER could record a binding verdict and any role could step
      // round the console's controls.
      if (!requireReviewerCapable(ctx, reply)) return;
      if (!(await requireWorkflowInReach(ctx, reply, workflowId, "plain"))) return;
      // TEAM-UI-SPEC §2 — this door is now the ONLY verdict entry in the
      // inspector, so it screens the rationale for public-authenticity
      // overclaims exactly as the approve / reject / request-info doors screen
      // their note (reviewer-operations-engine assertNoteIfRequired).
      if (stringContainsForbiddenOverclaim(body.rationale)) {
        return reply
          .code(403)
          .send({ error: { code: "REVIEW_PERMISSION_DENIED", details: { reason: "forbidden_wording" } } });
      }

      const wf = await prisma.evidenceReviewWorkflow.findFirst({
        where: { id: workflowId, teamId: body.teamId },
        select: { id: true, evidenceId: true },
      });
      if (!wf) return reply.code(404).send({ error: { code: "not_found" } });

      // AUTH-005 — adjudicator authority read from the PROVEN context
      // rather than from a second, status-blind TeamMember query. The
      // canonical decision authority still enforces it when the decision
      // lands at ADJUDICATION; this value is now guaranteed to describe an
      // ACTIVE member of a live workspace.
      const adjudicatorRole = provenRole(ctx);
      const isAdjudicator =
        adjudicatorRole === "OWNER" || adjudicatorRole === "ADMIN";
      const decisionInput = {
        workflowId,
        teamId: body.teamId,
        actorUserId: ctx.actorUserId,
        decision: body.decision,
        reasonCode: body.reasonCode ?? null,
        rationale: body.rationale,
        actorIsAdjudicator: isAdjudicator,
        // TEAM-SPEC R3 — THE explicit adjudication door. Approve / Reject /
        // Request info never pass this, so a conflict reached through them is
        // refused with use_adjudication.
        adjudicationDoor: true,
        source: "inspector" as const,
      };

      const verdictGate = gateForVerdict(body.decision);
      // Authorization BEFORE step-up (round 2): the authority answers first, as
      // a dry run, so a refused verdict never asks for a second factor.
      if (verdictGate) {
        try {
          await precheckReviewDecision(decisionInput);
        } catch (err) {
          if (!(err instanceof ReviewDecisionAuthorityError)) throw err;
          return sendDecisionAuthorityError(reply, err, {
            callerRole: provenRole(ctx),
            decision: body.decision,
          });
        }
      }
      if (
        verdictGate &&
        !(await enforceReviewActionGate(req, reply, {
          teamId: body.teamId,
          userId: ctx.actorUserId,
          action: verdictGate,
          resource: { kind: "review_workflow", id: workflowId },
        }))
      ) {
        return;
      }

      // Track 1C — ONE atomic decision command: workspace isolation,
      // stale/terminal denial, immutable decision-row append, derived
      // workflow.status projection, and audit all happen in a single
      // transaction inside the canonical service.
      try {
        const result = await recordCanonicalReviewDecision(decisionInput);
        // TEAM-SPEC §2.3 — the outcome signals are emitted by the authority (T-171).
        return reply.code(result.idempotent ? 200 : 201).send({
          workflowId,
          evidenceId: wf.evidenceId,
          state: result.state,
          idempotent: result.idempotent,
          outcome: result.outcome,
          // A request for information records no decision (F-04): null.
          decision: result.decision
            ? {
                id: result.decision.id,
                stage: result.decision.stage,
                decision: result.decision.decision,
                reasonCode: result.decision.reasonCode,
                rationale: result.decision.rationale,
                decidedAt: result.decision.decidedAt.toISOString(),
                reviewerUserId: result.decision.reviewerUserId,
              }
            : null,
        });
      } catch (err) {
        if (!(err instanceof ReviewDecisionAuthorityError)) throw err;
        return sendDecisionAuthorityError(reply, err, {
          callerRole: provenRole(ctx),
          decision: body.decision,
        });
      }
    },
  );

  // ===========================================================================
  // Phase B.3 — Review-state queue summary.
  //
  // GET /v1/reviewer-ops/decisions/summary?teamId=<uuid>
  //
  // Returns workspace-scoped counts of workflows by multi-stage review
  // state (derived from WorkflowReviewDecision rows + the same policy
  // triggers used by the per-workflow `decisions` endpoint).
  //
  // Used by:
  //   - `/reviewer-ops` console summary card ("X conflicts pending
  //     adjudication, Y awaiting second review")
  //   - `/v1/me/inbox` for caller-relevant counts (when the caller is
  //     an admin in the team)
  //
  // Hard rules:
  //   - Workspace-scoped via `requireReviewerActor(teamId)` — no
  //     cross-workspace leak.
  //   - Counts derived live; no caching, no stale state. The cost is
  //     one join per call which the existing indexes handle.
  //   - Top-N preview rows per state are bounded to 5 by default
  //     (operator-readable preview, not full queue) to keep this
  //     endpoint a *summary*. The full filtered queue is a future
  //     deliverable (Phase B.3 deferred section).
  // ===========================================================================
  app.get(
    "/v1/reviewer-ops/decisions/summary",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const q = z
        .object({
          teamId: z.string().uuid(),
          previewLimit: z.coerce.number().int().min(0).max(50).optional(),
        })
        .parse(req.query ?? {});
      const ctx = await requireReviewerActor(req, reply, q.teamId, "REVIEW_TASKS_AND_QUEUES");
      if (!ctx) return;
      const previewLimit = q.previewLimit ?? 5;

      // Pull every workflow in the team that has at least one decision
      // row OR is in a state that could require multi-stage review.
      // The cheap path: list workflows + their decisions in one go.
      //
      // We bound this to workflows updated in the last 90 days so the
      // summary stays operationally relevant; older completed workflows
      // are not surfaced.
      const SUMMARY_WINDOW_DAYS = 90;
      const windowStart = new Date(
        Date.now() - SUMMARY_WINDOW_DAYS * 24 * 60 * 60 * 1000,
      );

      const workflows = await prisma.evidenceReviewWorkflow.findMany({
        where: {
          teamId: q.teamId,
          updatedAt: { gte: windowStart },
          evidence: evidenceVisibleThroughCasesWhere(ctx.actorUserId),
        },
        select: {
          id: true,
          evidenceId: true,
          status: true,
          priority: true,
          assignedToUserId: true,
          updatedAt: true,
          decisionRound: true,
        },
        orderBy: { updatedAt: "desc" },
        take: 500, // hard upper bound on the summary's input set
      });

      // Team remediation (T-013) — the SAME batched current-round reader the
      // queues and counts use (classifyCurrentRounds), so this summary obeys
      // the forcing predicate, pinned rounds and round continuation exactly as
      // the per-workflow endpoint does. It used to re-derive the requirement
      // inline, with any open escalation forcing a second review.
      const classified = await classifyCurrentRounds(
        workflows.map((w) => ({
          id: w.id,
          teamId: q.teamId,
          evidenceId: w.evidenceId,
          status: String(w.status),
          decisionRound: w.decisionRound,
        })),
      );

      type StateBucket =
        | "first_required"
        | "second_required"
        | "conflict_detected"
        | "resolved";
      const buckets: Record<
        StateBucket,
        Array<{
          workflowId: string;
          evidenceId: string;
          status: string;
          priority: string;
          assignedToUserId: string | null;
          updatedAt: string;
        }>
      > = {
        first_required: [],
        second_required: [],
        conflict_detected: [],
        resolved: [],
      };

      for (const wf of workflows) {
        const derived = classified.get(wf.id) ?? "first_required";
        const state: StateBucket = derived === "adjudication_required" ? "conflict_detected" : derived;
        // T-058 (stage C) — "awaiting first review", "awaiting second review"
        // and "conflict" are OPEN work: a finished review (closed, approved,
        // rejected) is never counted as awaiting anything.
        if (state !== "resolved" && !isReviewOpenDbStatus(String(wf.status))) continue;

        // Only push to a bucket if we still have room for preview rows
        // OR if we're counting (always counted).
        buckets[state].push({
          workflowId: wf.id,
          evidenceId: wf.evidenceId,
          status: wf.status,
          priority: wf.priority,
          assignedToUserId: wf.assignedToUserId,
          updatedAt: wf.updatedAt.toISOString(),
        });
      }

      // Slice preview rows per state but preserve the full count.
      const summary = {
        windowDays: SUMMARY_WINDOW_DAYS,
        workflowsInWindow: workflows.length,
        /** Every figure counts reviews; the pending buckets count open reviews only. */
        unit: "reviews" as const,
        /** True when the 500-row input bound was reached (figures are lower bounds). */
        capped: workflows.length >= 500,
        byState: {
          first_required: buckets.first_required.length,
          second_required: buckets.second_required.length,
          conflict_detected: buckets.conflict_detected.length,
          resolved: buckets.resolved.length,
        },
      };
      const preview = {
        first_required: buckets.first_required.slice(0, previewLimit),
        second_required: buckets.second_required.slice(0, previewLimit),
        conflict_detected: buckets.conflict_detected.slice(0, previewLimit),
        resolved: buckets.resolved.slice(0, previewLimit),
      };

      return reply.code(200).send({
        teamId: q.teamId,
        generatedAt: new Date().toISOString(),
        summary,
        preview,
      });
    },
  );
}
