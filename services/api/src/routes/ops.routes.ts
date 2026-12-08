/**
 * Phase 20 — Operational endpoints.
 *
 *   GET    /healthz                       — liveness, public, minimal
 *   GET    /readyz                        — readiness, public, minimal
 *   GET    /v1/ops/health                 — authenticated detailed health
 *   GET    /v1/ops/metrics                — authenticated metrics snapshot
 *   POST   /v1/ops/reconcile              — master reconciliation cron
 *
 * The public endpoints (`/healthz`, `/readyz`) return only
 * "ok" / "degraded" plus a tiny set of fields needed by load
 * balancers. The authenticated endpoints carry the safe feature
 * snapshot + queue counts.
 *
 * Hard invariants:
 *   - Public endpoints expose NO secret values, NO per-team data, NO
 *     env names that imply specific deployment internals beyond the
 *     binary "core ok / not ok".
 *   - Authenticated endpoints require Phase 17 `identity.member.read`.
 *     Operators inside the workspace can see configured/unconfigured;
 *     non-members get 404.
 *   - The reconcile route is protected by `INTEGRATION_CRON_SECRET`
 *     (re-using the Phase 12/18/19 convention). All sub-tasks are
 *     idempotent + bounded.
 *   - Reconcile NEVER hard-deletes. It only flips state (e.g.
 *     PENDING→EXPIRED) or counts orphans so an operator can act.
 */

import { developmentSurfacesAllowed } from "@proovra/shared-runtime";
import type {
  FastifyInstance,
  FastifyReply,
  FastifyRequest,
} from "fastify";
import { z } from "zod";
import * as prismaPkg from "@prisma/client";
import {
  markPlatformAdminContext,
  platformSessionCurrentlyVerified,
  platformVerificationRefusal,
} from "../middleware/require-platform-admin.js";
import { resolveRequestPlatformVerification } from "../services/platform-admin-verification.service.js";

import { getAuthUserId } from "../auth.js";
import {
  collectStartupViolations,
  getFeatureSnapshot,
} from "../config/index.js";
import { prisma } from "../db.js";
import {
  evidenceClosedTo,
  incidentInReach,
  namesHiddenRecord,
  viewerReachInWorkspace,
  workflowInReach,
} from "../services/access/record-reach.js";
import { buildOperationsSummary } from "../services/operations/operations-summary.service.js";
import {
  OPERATIONS_EXPLICIT_RECHECK_MAX_PER_ACTOR,
  OPERATIONS_EXPLICIT_RECHECK_MAX_PER_WORKSPACE,
  OPERATIONS_EXPLICIT_RECHECK_WINDOW_SEC,
  ensureWorkspaceOperationsFresh,
} from "../services/operations/operations-reconciliation.service.js";
import { checkWriterSchemaContract } from "../services/operations/operations-writer-readiness.js";
import {
  isAssignableOperator,
  listAssignableOperators,
} from "../services/operations/assignable-operators.service.js";
import { requirePlatformAdmin } from "../middleware/require-platform-admin.js";
import { resolvePlatformAdmin } from "../services/platform-admin.service.js";
import { workspaceIncidentWhere } from "../services/observability/incident-scope.js";
import {
  incidentStatusFilterWhere,
  unresolvedIncidentWhere,
} from "../services/operations/incident-open-statuses.js";

/**
 * Whether a refused or failed workspace re-check can succeed if asked again.
 * Only a schema mismatch or a database permission refusal is structural (a
 * deployment fault); timeouts, unavailable stores, queue faults and
 * unexpected errors are transient. No refusal (null) is trivially retryable.
 */
function isRetryableReconcileRefusal(reason: string | null): boolean {
  return reason !== "schema_mismatch" && reason !== "permission_denied";
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
import {
  platformAlertsHandler,
  platformMetricsHandler,
} from "./admin-platform-telemetry.routes.js";
import { deprecatedAlias } from "./deprecated-alias.js";
import { requireAuth } from "../middleware/auth.js";
import { requirePlatformOpsActor } from "./require-platform-ops-actor.js";
import { safeEmitSecurityEvent } from "../services/security/security-event.service.js";
import {
  cronSecretMatches,
  readCronSecretFromEnvs,
  requireIntegrationCronSecret,
} from "../middleware/cron-secret.js";
import { evaluateMemberAccess } from "../services/identity/access-policy.service.js";
import { resolveMemberWorkspaceCapabilities } from "../services/platform-context/workspace-capability.service.js";
import { workspaceIsEnterpriseOrganization } from "../services/platform-context/enterprise-authority.js";
import type { CapabilityKey } from "../services/platform-context/types.js";
import { enforceRateLimit } from "../services/rate-limit.js";
import {
  bump,
  buildPrometheusExposition,
  setGauge,
} from "../services/ops/metrics.service.js";
import { buildObservabilityHealth } from "../services/observability/registry.js";
import { buildAlertHealth } from "../services/alerts/alert.service.js";
import {
  actionById,
  resolveRemediations,
  type RemediationPermission,
} from "../services/operations/remediation-registry.js";
import { executeRemediation } from "../services/operations/remediation-executor.js";
import {
  projectConditionGroups,
  totalConditions,
} from "../services/operations/operations-grouping.service.js";
import {
  listGroupAffectedRecords,
  AFFECTED_PAGE_DEFAULT,
  AFFECTED_PAGE_MAX,
  GROUPED_SCAN_BOUND,
  GROUPED_SCAN_LIMIT,
} from "../services/operations/operations-group-drilldown.service.js";
import { decodeConditionMetric, resolveEvidenceWorkspaceId } from "@proovra/shared-runtime";
import { emitPlatformAudit, emitTenantAudit } from "../services/audit/tenant-audit.service.js";
import {
  createOperationsSavedView,
  deleteOperationsSavedView,
  listOperationsSavedViews,
  updateOperationsSavedView,
} from "../services/operations/saved-views.service.js";
import {
  loadSlaCycles,
  projectIncidentSla,
  SLA_ATTENTION_POSTURES,
  SLA_POSTURES,
} from "../services/operations/incident-sla.js";
import {
  IncidentError,
  acknowledgeIncident,
  assignIncident,
  getIncidentDetail,
  listIncidents,
  projectIncident,
  resolveIncident,
  suppressIncident,
  unsuppressIncident,
} from "../services/observability/incident.service.js";
import { resolveConditionSubjectAvailability } from "../services/operations/condition-presentation.service.js";
import {
  buildCanonicalJobId,
  INCIDENT_CATEGORIES,
  INCIDENT_SEVERITIES,
  INCIDENT_STATUS_FILTERS,
  OperationsSavedViewFilterSchema,
  resolveEvidenceOutputActions,
  OTS_ANCHORING_RECORD_SELECT,
  type OtsAnchoringRecord,
} from "@proovra/shared";
import { loadEvidenceOutputFacts } from "../services/reports/output-recovery.service.js";
import { runSchemaValidation } from "../runtime/schema-validation.js";
// PHASE 12 — VERTICAL B. Server authority for Command Center workflow
// actions: availability projection, persisted-record workspace binding,
// optimistic concurrency, and durable idempotency.
import {
  WORKFLOW_ACTIONS_REQUIRING_STEP_UP,
  anyWorkflowActionGranted,
  assertWorkflowVersion,
  bindWorkflowWorkspace,
  completeWorkflowActionIdempotency,
  findWorkflowActionReplay,
  projectWorkflowForPublic,
  releaseWorkflowActionIdempotency,
  reserveWorkflowActionIdempotency,
  resolveWorkflowActionCapability,
  stateReasonFor,
  type BoundWorkflow,
  type WorkflowActionKey,
} from "../services/observability/workflow-actions.service.js";
import { requireStepUpForSensitiveAction } from "../services/identity-security/step-up-middleware.js";
import { checkOrgAccess, orgAccessDenial } from "../services/organization/org-access.js";

const TeamIdQuery = z.object({ teamId: z.string().uuid() });

/**
 * ATTENTION ARCHITECTURE PHASE 4B (2026-08-22) — canonical Operations gate.
 *
 * THE DEFECT THIS REPLACES (D29)
 * ------------------------------
 * Reads were gated on `identity.member.read` and mutations on
 * `identity.access_review.action`. Neither describes Operations. The second is
 * the permission that decides whether somebody keeps their access to a
 * workspace, and using it to acknowledge a failed report both over-grants
 * (every incident triager could adjudicate access reviews) and obscures
 * (nothing named Operations answered "who may run Operations here?").
 *
 * `operations.view` / `.acknowledge` / `.assign` / `.resolve` / `.suppress`
 * are now the authority, granted by the canonical role matrix in
 * `packages/shared/src/permissions.ts` and resolved through the same
 * `evaluateMemberAccess` every other gate uses — so member lifecycle
 * (suspension, revocation, access expiry, parent-organization state) applies
 * here exactly as it does everywhere else.
 *
 * NOT INCLUDED: retry. Re-running a report or re-anchoring a record stays
 * authorized by the domain that owns it. Operations links to those actions and
 * does not acquire the right to perform them.
 */
async function requireOpsCapability(
  req: FastifyRequest,
  reply: FastifyReply,
  teamId: string,
  permission:
    | "operations.view"
    | "operations.acknowledge"
    | "operations.assign"
    | "operations.resolve"
    | "operations.suppress",
): Promise<{ userId: string } | null> {
  const userId = getAuthUserId(req);
  const member = await prisma.teamMember.findUnique({
    where: { teamId_userId: { teamId, userId } },
    select: { id: true },
  });
  // Anti-enumeration: a non-member is told the workspace does not exist
  // rather than that they lack permission on it.
  if (!member) {
    reply.code(404).send({ error: { code: "not_found" } });
    return null;
  }
  const decision = await evaluateMemberAccess({ teamId, userId, permission });
  if (!decision.allowed) {
    reply.code(403).send({
      error: {
        code: "permission_denied",
        reason: decision.reason,
        detail: decision.detail ?? null,
        // Name the capability that was missing. An operator who cannot
        // acknowledge an incident should not have to guess which permission
        // they need, and "access_review" was actively misleading.
        requiredPermission: permission,
      },
    });
    return null;
  }
  // OPS-005 / OPS-021 — THE WORKBENCH CAPABILITY, decided by the same
  // authority as the web envelope. The role permission above answers "may
  // this member act in this workspace at all"; the capability answers "does
  // this workspace HAVE an Operations workbench, and does this role hold this
  // action in it" — plan (effective, grant-aware), workspace kind and ACTIVE
  // sharing included. UI hiding was never authorization.
  const resolved = await resolveMemberWorkspaceCapabilities({ userId, teamId });
  const capability = OPERATIONS_PERMISSION_CAPABILITY[permission];
  if (!resolved || !resolved.capabilities[capability]) {
    reply.code(403).send({
      error: {
        code: "permission_denied",
        reason: resolved?.capabilities.OPERATIONS_VIEW
          ? "capability_not_granted"
          : "operations_not_included",
        detail: null,
        requiredPermission: permission,
        requiredCapability: capability,
      },
    });
    return null;
  }
  return { userId };
}

/**
 * OPS-034 — may this person READ this workspace's Operations workbench?
 *
 * The same two questions `requireOpsCapability(..., "operations.view")`
 * asks — an ACTIVE member whose role holds `operations.view`, in a workspace
 * whose effective plan has the workbench — answered without writing a reply,
 * for the Enterprise roll-up that asks it once per workspace.
 */
async function mayReadOperationsWorkbench(userId: string, teamId: string): Promise<boolean> {
  const member = await prisma.teamMember.findUnique({
    where: { teamId_userId: { teamId, userId } },
    select: { id: true },
  });
  if (!member) return false;
  const decision = await evaluateMemberAccess({ teamId, userId, permission: "operations.view" });
  if (!decision.allowed) return false;
  const resolved = await resolveMemberWorkspaceCapabilities({ userId, teamId });
  return resolved?.capabilities.OPERATIONS_VIEW === true;
}

/** Each Operations permission and the capability that must accompany it. */
const OPERATIONS_PERMISSION_CAPABILITY = {
  "operations.view": "OPERATIONS_VIEW",
  "operations.acknowledge": "OPERATIONS_ACKNOWLEDGE",
  "operations.assign": "OPERATIONS_ASSIGN",
  "operations.resolve": "OPERATIONS_RESOLVE",
  "operations.suppress": "OPERATIONS_SUPPRESS",
} as const satisfies Record<string, CapabilityKey>;

/**
 * READ a workspace's OWN health, without the workbench capability.
 *
 * Only `GET /v1/ops/summary` (Home's count of the member's own records) and
 * `GET /v1/ops/health` (database reachability + tenant-scoped counts) use
 * this. A Personal FREE owner may see the integrity state of their own
 * records; they do not get the workbench (see the summary route's note).
 * Membership lifecycle still applies in full.
 */
async function requireOpsMemberRead(
  req: FastifyRequest,
  reply: FastifyReply,
  teamId: string,
): Promise<{ userId: string } | null> {
  const userId = getAuthUserId(req);
  const member = await prisma.teamMember.findUnique({
    where: { teamId_userId: { teamId, userId } },
    select: { id: true },
  });
  if (!member) {
    reply.code(404).send({ error: { code: "not_found" } });
    return null;
  }
  const decision = await evaluateMemberAccess({ teamId, userId, permission: "operations.view" });
  if (!decision.allowed) {
    reply.code(403).send({
      error: {
        code: "permission_denied",
        reason: decision.reason,
        detail: decision.detail ?? null,
        requiredPermission: "operations.view",
      },
    });
    return null;
  }
  return { userId };
}

/**
 * PHASE 4B — a DOMAIN action reached through the Operations surface.
 *
 * Re-running a media-intelligence job, re-anchoring a record, re-sending a
 * message: Operations SHOWS these and links to them, and the authority to
 * perform them stays with the domain that owns the work. This helper exists as
 * a separate function from `requireOpsCapability` so the boundary is visible
 * at the call site — reading `requireDomainActionOnOpsSurface(…,
 * "intelligence.run")` says exactly what is being asserted, where a widened
 * `requireOpsCapability` would have quietly let a domain permission look like
 * an operational one.
 *
 * This is why there is no `operations.retry`: it would be the generic
 * permission this split exists to avoid.
 */
async function requireDomainActionOnOpsSurface(
  req: FastifyRequest,
  reply: FastifyReply,
  teamId: string,
  permission: "intelligence.run" | "review.assign",
): Promise<{ userId: string } | null> {
  const userId = getAuthUserId(req);
  const member = await prisma.teamMember.findUnique({
    where: { teamId_userId: { teamId, userId } },
    select: { id: true },
  });
  if (!member) {
    reply.code(404).send({ error: { code: "not_found" } });
    return null;
  }
  const decision = await evaluateMemberAccess({ teamId, userId, permission });
  if (!decision.allowed) {
    reply.code(403).send({
      error: {
        code: "permission_denied",
        reason: decision.reason,
        detail: decision.detail ?? null,
        requiredPermission: permission,
      },
    });
    return null;
  }
  return { userId };
}

/** Bulk-run items whose incident / workflow target is open to the reader (PRO-P1-01). */
async function bulkItemsInReach<T extends { targetId: string }>(
  items: T[],
  teamId: string,
  userId: string,
): Promise<T[]> {
  if (items.length === 0) return items;
  const reach = await viewerReachInWorkspace(teamId, userId);
  if (reach.hidden.evidenceIds.length === 0 && reach.hidden.caseIds.length === 0) return items;
  const ids = items.map((i) => i.targetId);
  const [incidents, workflows] = await Promise.all([
    prisma.operationalIncident.findMany({
      where: { id: { in: ids }, teamId },
      select: { id: true, relatedEvidenceId: true },
    }),
    prisma.operationalWorkflow.findMany({
      where: { id: { in: ids }, teamId },
      select: { id: true, evidenceId: true, caseId: true },
    }),
  ]);
  const closed = new Set<string>([
    ...incidents.filter((r) => namesHiddenRecord(reach, { evidenceId: r.relatedEvidenceId })).map((r) => r.id),
    ...workflows.filter((r) => namesHiddenRecord(reach, r)).map((r) => r.id),
  ]);
  return items.filter((i) => !closed.has(i.targetId));
}

/** READ the workspace's shared operational state. */
/** An incident naming a record closed to the caller is, to them, not there. */
async function incidentClosedTo(incidentId: string, teamId: string, userId: string): Promise<boolean> {
  const row = await prisma.operationalIncident.findFirst({
    where: { id: incidentId, teamId },
    select: { relatedEvidenceId: true },
  });
  return row?.relatedEvidenceId ? evidenceClosedTo(row.relatedEvidenceId, userId) : false;
}

async function requireOpsActor(
  req: FastifyRequest,
  reply: FastifyReply,
  teamId: string,
): Promise<{ userId: string } | null> {
  return requireOpsCapability(req, reply, teamId, "operations.view");
}

// -----------------------------------------------------------------------------
// Reconcile sub-tasks
// -----------------------------------------------------------------------------

export type ReconcileSummary = {
  stepUpChallengesExpired: number;
  trustedDevicesExpired: number;
  communicationsRetryDue: number;
  notificationsRetryDue: number;
  pendingCommunicationsCancelled: number;
  staleAccessReviewsCreated: number;
  intelligenceJobsStuck: number;
  uploadsStalled: number;
  /**
   * PHASE 13 §4 — upload SESSION rows flipped to EXPIRED on this tick. Distinct
   * from `uploadsStalled`, which counts evidence stuck mid-upload: this is the
   * session state machine's own terminal transition.
   */
  uploadSessionsExpired: number;
};

export async function runMasterReconcile(): Promise<ReconcileSummary> {
  const now = new Date();

  // 1. Expire step-up challenges past their TTL.
  const expiredStepUps = await prisma.stepUpChallenge.updateMany({
    where: {
      status: prismaPkg.StepUpChallengeStatus.PENDING,
      expiresAtUtc: { lte: now },
    },
    data: { status: prismaPkg.StepUpChallengeStatus.EXPIRED },
  });

  // 2. Expire trusted devices past their TTL.
  const expiredDevices = await prisma.trustedDevice.updateMany({
    where: {
      status: prismaPkg.TrustedDeviceStatus.ACTIVE,
      trustedUntilUtc: { lte: now },
    },
    data: {
      status: prismaPkg.TrustedDeviceStatus.REVOKED,
      revokedAtUtc: now,
      revokedReason: "ttl_expired",
    },
  });

  // 3. Count outbound communications due for retry. We don't dispatch
  // them here (the communications process-retries route handles that)
  // — we just count for the gauge.
  const dueRetries = await prisma.communicationMessage.count({
    where: {
      status: prismaPkg.CommunicationStatus.RETRY_SCHEDULED,
      nextAttemptAtUtc: { lte: now },
    },
  });
  setGauge("communications_retry_scheduled", dueRetries);

  // 4. Count notifications due for retry.
  const dueNotifs = await prisma.notificationDelivery.count({
    where: {
      status: prismaPkg.NotificationDeliveryStatus.RETRY_SCHEDULED,
      nextAttemptAtUtc: { lte: now },
    },
  });
  setGauge("notifications_retry_scheduled", dueNotifs);

  // 5. WS-SCHED / PRO-W2-06 — QUEUED communications whose sending process
  // stopped before the provider answered are RECLAIMED by the canonical
  // lease (back to RETRY_SCHEDULED with attempt accounting, FAILED `stranded`
  // at the ceiling or when the body cannot be resent). They used to be
  // CANCELLED here after five minutes by createdAt — lost instead of retried,
  // and a retry claimed a moment earlier could be cancelled mid-send. Bounded
  // to 100 per run.
  let cancelledStuckCount = 0;
  try {
    const { reclaimStrandedCommunicationMessages } = await import(
      "../services/communications/communication.service.js"
    );
    const reclaimed = await reclaimStrandedCommunicationMessages(prisma, now);
    // The summary field keeps its name for old dashboards; it now counts rows
    // settled by the reclaim (retried + failed).
    cancelledStuckCount = reclaimed.retried + reclaimed.failed;
  } catch {
    /* best-effort */
  }

  // 6. Count intelligence jobs stuck in PROCESSING for >1 hour. We do
  // NOT auto-fail them — that's a deliberate operator decision — but
  // we expose the count.
  const oneHourAgo = new Date(now.getTime() - 60 * 60 * 1000);
  const stuckJobs = await prisma.evidenceIntelligenceJob.count({
    where: {
      status: prismaPkg.EvidenceIntelligenceJobStatus.PROCESSING,
      updatedAt: { lte: oneHourAgo },
    },
  });
  setGauge("intelligence_jobs_processing", stuckJobs);

  // 7. Count stalled upload sessions for the gauge. Reuses the
  // existing Phase 12 enum values; no mutation here.
  const stalledUploads = await prisma.uploadSession.count({
    where: {
      status: prismaPkg.UploadSessionStatus.UPLOADING,
      updatedAt: { lte: oneHourAgo },
    },
  });
  setGauge("stalled_uploads", stalledUploads);

  // 8. Identity health gauges — current active trusted devices + open
  // access reviews + revoked sessions total.
  const [activeDevices, openReviews, totalRevoked] = await Promise.all([
    prisma.trustedDevice.count({
      where: { status: prismaPkg.TrustedDeviceStatus.ACTIVE },
    }),
    prisma.accessReview.count({
      where: {
        status: {
          in: [
            prismaPkg.AccessReviewStatus.PENDING,
            prismaPkg.AccessReviewStatus.IN_PROGRESS,
          ],
        },
      },
    }),
    prisma.revokedSession.count(),
  ]);
  setGauge("trusted_devices_active", activeDevices);
  setGauge("open_access_reviews", openReviews);
  setGauge("revoked_sessions_total", totalRevoked);

  // 9. Phase 30.8 — sweep stale S3 multipart uploads. Tolerant of
  // S3 errors (failure count is bumped via metrics; the rest of
  // reconcile continues). Bounded to 100 rows per run.
  let multipartScanned = 0;
  let multipartAborted = 0;
  let multipartFailed = 0;
  // PHASE 13 §4 (2026-08-17) — the DATABASE half of the same sweep.
  //
  // `reapStaleMultipartUploads` releases the S3-side parts of abandoned uploads
  // and has run on this tick since Phase 30.8. `reapStaleUploadSessions` is its
  // sibling in the same module and was armed by nothing, so an abandoned upload
  // had its storage released while its `evidence_upload_sessions` row went on
  // claiming INITIATED/UPLOADING/VERIFYING past its own `expires_at_utc` — with
  // no terminal state, forever. Both halves now run on the same tick, in that
  // order: release the bytes, then close the row.
  //
  // Bounded (200 rows per call) and independently failure-isolated, like every
  // other step here — a reaper failure must not stop the rest of reconcile.
  let uploadSessionsExpired = 0;
  try {
    const { reapStaleMultipartUploads, reapStaleUploadSessions } = await import(
      "../services/uploads/upload-session.service.js"
    );
    const result = await reapStaleMultipartUploads();
    multipartScanned = result.scanned;
    multipartAborted = result.aborted;
    multipartFailed = result.failed;
    const reaped = await reapStaleUploadSessions();
    uploadSessionsExpired = reaped.reaped;
  } catch {
    /* best-effort — bumps already happened inside the helper */
  }

  setGauge("multipart_stale_scanned", multipartScanned);
  setGauge("multipart_stale_aborted", multipartAborted);
  setGauge("multipart_stale_failed", multipartFailed);

  // 10. Phase 32 — investigation graph reconciliation. Bounded to
  // the 10 most-recently-active teams per tick (teams whose
  // updatedAt is recent OR who have recently-finalized evidence).
  // Failures bump metric counters inside the helper; we never let
  // graph reconcile failures break the rest of reconcile.
  try {
    const recentTeams = await prisma.team.findMany({
      orderBy: { updatedAt: "desc" },
      take: 10,
      select: { id: true },
    });
    const { reconcileTeamGraph } = await import(
      "../services/graph/graph-builder.service.js"
    );
    for (const t of recentTeams) {
      try {
        await reconcileTeamGraph(t.id);
      } catch {
        /* per-team failure — keep going */
      }
    }
  } catch {
    /* best-effort */
  }

  return {
    stepUpChallengesExpired: expiredStepUps.count,
    trustedDevicesExpired: expiredDevices.count,
    communicationsRetryDue: dueRetries,
    notificationsRetryDue: dueNotifs,
    pendingCommunicationsCancelled: cancelledStuckCount,
    staleAccessReviewsCreated: 0,
    intelligenceJobsStuck: stuckJobs,
    uploadsStalled: stalledUploads,
    uploadSessionsExpired,
  };
}

// NEW-RG-22-7 (RG-22 / DEC-20 "control probe cost") — `/readyz` is anonymous
// and exempt from overload shedding, and each evaluation costs several
// database round trips plus the Redis and storage probes. Concurrent calls
// now SHARE one in-flight evaluation (single-flight); a call that arrives
// after it settled runs its own, so readiness is never answered from a
// stale result and an outage turns readiness red at once.
type ReadinessAnswer = { code: number; body: unknown };
type ReadinessLog = { error: (obj: object, msg: string) => void } | undefined;

function answer(code: number, body: unknown): ReadinessAnswer {
  return { code, body };
}

let readinessInFlight: Promise<ReadinessAnswer> | null = null;

function sharedReadiness(log: ReadinessLog): Promise<ReadinessAnswer> {
  readinessInFlight ??= evaluateReadiness(log)
    // A dependency that fails AFTER the first probe passed (the signer-identity
    // lookup, a dropped connection mid-evaluation) used to escape as a 500 and
    // a Sentry error. Readiness answers that as what it is: not ready, with a
    // bounded reason; never a 200, never the driver's message.
    .catch((err: unknown) => {
      log?.error(
        { err: err instanceof Error ? err.name : "unknown" },
        "readyz.check_failed",
      );
      return answer(503, { status: "degraded", reason: "readiness_check_failed" });
    })
    .finally(() => {
      readinessInFlight = null;
    });
  return readinessInFlight;
}

async function evaluateReadiness(log: ReadinessLog): Promise<ReadinessAnswer> {
  const violations = collectStartupViolations();
  if (violations.length > 0 && process.env.NODE_ENV === "production") {
    return answer(503, {
      status: "degraded",
      reason: "production_config_violations",
    });
  }
  // AUD-023 — bounded: a database that stops answering (paused, partitioned)
  // must turn readiness red within seconds, not hang the probe until the
  // orchestrator's own timeout reads it as a crash.
  try {
    let timer: NodeJS.Timeout | null = null;
    await Promise.race([
      prisma.$queryRaw`SELECT 1`,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("db probe timed out")), 2_000);
      }),
    ]).finally(() => {
      if (timer) clearTimeout(timer);
    });
  } catch {
    return answer(503, { status: "degraded", reason: "db_unreachable" });
  }
  // Required-schema gate — migrations must be applied before this
  // instance reports ready. `notification_schedule_settings`
  // (migration 20270916000000_operations_center_history_and_schedule)
  // is the canary: the notification-preferences routes and the digest
  // scheduler fail without it. The `SELECT 1` above already
  // succeeded, so a throw here means the table is missing (Prisma
  // P2021 / Postgres 42P01) — i.e. `pnpm prisma:migrate` has not been
  // run against this database yet. Fail readiness, NEVER the process:
  // startup schema validation registers these objects at `important`
  // severity (see runtime/schema-validation.ts) so the api still
  // boots and an operator can exec in to apply the migration.
  try {
    await prisma.$queryRaw`SELECT 1 FROM "notification_schedule_settings" LIMIT 1`;
  } catch {
    return answer(503, {
      status: "degraded",
      reason: "required_schema_missing",
    });
  }
  // THE OPERATIONS WRITER CONTRACT.
  //
  // The canary above proves one table exists. It cannot prove that the
  // writer's tables have every COLUMN this image's Prisma model declares,
  // and that gap is not theoretical: a production workspace reported six
  // failed Operations sources and zero recorded conditions while `/readyz`
  // answered ok, `SELECT 1` answered ok and the canary table was present.
  // An image that cannot record an operational condition is not ready to
  // receive traffic, and saying so here is what stops it claiming otherwise.
  //
  // Bounded reason only. The detail goes to the operator's logs, never to a
  // load balancer's response body.
  const writerContract = await checkWriterSchemaContract();
  if (!writerContract.ok) {
    log?.error(
      { writerContract: writerContract.detail },
      "operations writer schema contract unsatisfied",
    );
    return answer(503, {
      status: "degraded",
      reason: "operations_writer_schema_mismatch",
    });
  }
  // AUD-023 — THE DEPENDENCIES A REQUEST NEEDS. Redis carries every job this
  // API enqueues (reports, packages, anchoring, notifications) and evidence
  // storage serves every upload and download; an instance that cannot reach
  // either is not ready, however healthy its database is. Bounded probes
  // (Redis PING within ~1s, HeadBucket within 2s, and in production the
  // bucket's Object Lock configuration) — the SAME probes admin readiness
  // reports, not a second readiness system. Each failure is its own bounded
  // reason. Outside production an UNCONFIGURED dependency (a local run with
  // no Redis or S3 at all) is not a refusal; a configured-but-unreachable one
  // is, everywhere.
  {
    const { checkRedis, checkEvidenceStorage } = await import("../runtime/runtime-readiness.js");
    const production = process.env.NODE_ENV === "production";
    const [redis, storage] = await Promise.all([checkRedis(), checkEvidenceStorage()]);
    const redisUnconfigured = redis.reasonCode === "redis_not_configured";
    if (redis.status !== "HEALTHY" && (production || !redisUnconfigured)) {
      log?.error({ redis: redis.reasonCode, detail: redis.detail }, "readyz.redis_not_ready");
      return answer(503, { status: "degraded", reason: redis.reasonCode });
    }
    const storageUnconfigured =
      storage.reasonCode === "s3_env_missing" || storage.reasonCode === "bucket_not_configured";
    if (storage.status === "CRITICAL" && (production || !storageUnconfigured)) {
      log?.error({ storage: storage.reasonCode, detail: storage.detail }, "readyz.storage_not_ready");
      return answer(503, { status: "degraded", reason: storage.reasonCode });
    }
  }
  // UC-TRUST-006 — RFC 3161 trust configuration. In production a TSA that is
  // enabled without a usable trust bundle records every new timestamp FAILED,
  // so the instance is not ready. Only the MINIMUM secure configuration is
  // required (a readable official bundle with a root, satisfying the pin when
  // one is set); the policy allowlist and the pin are optional. The response
  // names the exact issue — a bounded code, never a path or a value — so an
  // operator is not left with "incomplete".
  {
    const { isTsaProductionEnv, tsaTrustConfigurationIssues, inspectTsaTrustBundle } = await import(
      "../services/timestamp/validate-tsa-token.js"
    );
    if (isTsaProductionEnv(process.env)) {
      const issues = await tsaTrustConfigurationIssues(process.env);
      if (issues.length > 0) {
        const inspection = await inspectTsaTrustBundle(process.env);
        log?.error(
          {
            tsaTrustIssues: issues,
            // Public certificate fingerprints only — what a pin must name.
            tsaTrustBundleRootSha256: inspection.ok ? inspection.rootSha256 : (inspection.rootSha256 ?? []),
          },
          "tsa trust configuration incomplete",
        );
        return answer(503, { status: "degraded", reason: "tsa_trust_configuration_incomplete", issues });
      }
    }
  }
  // CRYPTO-004 — a KMS signer cannot register itself, so an identity that is
  // not in signing_keys read ready and then failed every completion. The
  // instance says so here, before it takes traffic, and also when the key
  // behind KMS_KEY_ID is not the registered key (GetPublicKey, cached).
  // Bounded code only.
  if (process.env.NODE_ENV === "production") {
    const { signerIdentityIssue } = await import("../services/operations/signer-identity-readiness.js");
    const issue = await signerIdentityIssue(prisma);
    if (issue) {
      log?.error({ issue }, "readyz.signer_identity_not_ready");
      return answer(503, { status: "degraded", reason: issue });
    }
  }
  return answer(200, { status: "ok" });
}

// -----------------------------------------------------------------------------
// Routes
// -----------------------------------------------------------------------------

export async function opsRoutes(app: FastifyInstance) {
  // /healthz — liveness. Public. Returns 200 unless the process is
  // dead. Does NOT check the database; that's `/readyz`. Operators /
  // load balancers should use this for "is the process up".
  app.get("/healthz", async (_req, reply) => {
    return reply.code(200).send({ status: "ok" });
  });

  // /readyz — readiness. Public. Returns 200 if the database is
  // reachable AND no critical-in-production config violations exist
  // AND the required runtime schema is present AND Redis and evidence
  // storage answer (AUD-023). Operators /
  // orchestrators should use this for "should new traffic be sent to
  // this instance".
  app.get("/readyz", async (req, reply) => {
    const result = await sharedReadiness(req.log);
    return reply.code(result.code).send(result.body);
  });

  // /v1/ops/health — authenticated detailed health for the operator UI.
  // Includes the safe feature snapshot, startup-violation summary, and
  // a metrics snapshot. NEVER includes secret values or per-team data.
  app.get(
    "/v1/ops/health",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      /*
       * safeParse, AND THE ROUTE'S OWN REFUSAL.
       *
       * This was `TeamIdQuery.parse(req.query ?? {})`. A raw throw is caught
       * by the central handler, which turns it into a bounded generic
       * `INVALID_INPUT` carrying a truncated Zod field summary — so the caller
       * was told "teamId — Invalid input: expected string, received undefined",
       * a description of the SCHEMA rather than of what they should do.
       *
       * The Phase-O pass moved three sibling routes onto the route-specific
       * refusal — `/v1/ops/metrics`, `/v1/reviewer-ops/queue`,
       * `/v1/reviewer-ops/console` all answer `INVALID_QUERY` with an
       * operator-facing sentence — and did not reach this one. An operator
       * reading a health endpoint mid-incident is the last person who should
       * have to translate a validator's vocabulary.
       *
       * NOTHING ABOUT AUTHORIZATION CHANGES HERE. `requireOpsActor` runs on
       * exactly the same value, in the same place, and the route still answers
       * only for a workspace the caller is an active member of.
       */
      const parsed = TeamIdQuery.safeParse(req.query ?? {});
      if (!parsed.success) {
        return reply.code(400).send({
          error: {
            code: "INVALID_QUERY",
            message: "Name the workspace to report health for (teamId).",
            requestId: req.id,
          },
        });
      }
      const q = parsed.data;
      const actor = await requireOpsMemberRead(req, reply, q.teamId);
      if (!actor) return;
      let dbOk = true;
      try {
        await prisma.$queryRaw`SELECT 1`;
      } catch {
        dbOk = false;
      }
      // Phase 21 — extend health with observability + alert provider
      // status + open-incident counts. Operator UI consumes this to
      // render the "system at a glance" panel.
      // OPS-010 — the counts use THE tenant predicate (scope, team, and the
      // platform-internal exclusion), so this route can never count a row the
      // workspace's own queue does not show.
      const tenantWhere = workspaceIncidentWhere(q.teamId);
      // The canonical unresolved set (OPEN, ACKNOWLEDGED, SUPPRESSED) for every
      // count, and a failed count is NULL — unknown — never a reassuring 0.
      const unresolved = { ...tenantWhere, ...unresolvedIncidentWhere() };
      const [openTotal, openHigh, openCritical] = await Promise.all([
        prisma.operationalIncident.count({ where: unresolved }).catch(() => null),
        prisma.operationalIncident
          .count({ where: { ...unresolved, severity: prismaPkg.IncidentSeverity.HIGH } })
          .catch(() => null),
        prisma.operationalIncident
          .count({ where: { ...unresolved, severity: prismaPkg.IncidentSeverity.CRITICAL } })
          .catch(() => null),
      ]);
      const body: Record<string, unknown> = {
        ok: dbOk,
        database: dbOk ? "up" : "down",
        incidents: {
          openTotal,
          openHigh,
          openCritical,
        },
      };
      // OPS-010 — the feature snapshot, startup violations (env-var names),
      // observability and alert routing are PROCESS-WIDE facts. They are
      // attached only for the platform authority; a workspace member of any
      // role receives the workspace-scoped fields above and nothing else.
      // AUD-0021 — platform facts only for a session that verified a second factor.
      const platform = { allowed: (await resolvePlatformAdmin(actor.userId)).allowed && (await platformSessionCurrentlyVerified(req)) };
      if (platform.allowed) {
        // OPS-008 — the Operations sweep's coverage, measured from the run
        // rows the scheduler ranks by. Platform-only: it counts every tenant.
        const { operationsSweepCoverage } = await import(
          "../jobs/workspace-operations-reconciliation.job.js"
        );
        body.platform = {
          snapshot: getFeatureSnapshot(),
          violations: collectStartupViolations(),
          observability: buildObservabilityHealth(),
          alerts: buildAlertHealth(),
          operationsSweep: await operationsSweepCoverage().catch(() => null),
        };
      }
      return reply.code(200).send(body);
    },
  );

  // GET /v1/ops/metrics — DEPRECATED THIN ALIAS of GET /v1/admin/platform/metrics.
  //
  // WHAT THIS USED TO BE
  // ---------------------------------------------------------------------------
  // A second implementation of the same read. It resolved a workspace id from
  // the caller's context, ran `TeamIdQuery`, called `requireOpsActor` against
  // that workspace, and then returned `snapshotMetrics()` — the PROCESS-GLOBAL
  // registry, unfiltered. The workspace id was an authorization TICKET, never a
  // filter; `1afd5e0f` closed the disclosure by moving the gate to
  // `requirePlatformAdmin` and leaving the ticket logic in place.
  //
  // WHAT WAS STILL WRONG
  // ---------------------------------------------------------------------------
  // The ticket logic outlived its purpose and became a defect of its own: a
  // platform admin with no `currentWorkspaceId` received `400
  // WORKSPACE_CONTEXT_REQUIRED` on a read that has nothing to do with a
  // workspace. And two handlers projecting one registry is two things to keep in
  // agreement — the audit already recorded them as DUPLICATE_MEANING.
  //
  // WHY IT IS NOT DELETED
  // ---------------------------------------------------------------------------
  // The audit recorded "no product consumer" from a repository search. That was
  // wrong: `apps/web/app/(app)/investigation/page.tsx` calls it on every poll.
  // A search that missed an in-repository caller is not evidence about callers
  // outside the repository either, and this repository publishes no API
  // document and keeps no access log that could settle it. So the path stays,
  // registered against THE canonical handler, and says so on the wire.
  // OPS-015 — what is actually running, for a platform operator. The API's own
  // build, and each live worker's, from the leases they renew. Revisions only.
  app.get(
    "/v1/admin/platform/release",
    { preHandler: requirePlatformAdmin },
    async (_req: FastifyRequest, reply: FastifyReply) => {
      const { readReleaseIdentity } = await import("../services/operations/release-identity.service.js");
      return reply.code(200).send(await readReleaseIdentity(prisma));
    },
  );

  app.get(
    "/v1/ops/metrics",
    { preHandler: requirePlatformAdmin },
    deprecatedAlias("/v1/admin/platform/metrics", platformMetricsHandler),
  );

  // Phase Y — Prometheus exposition endpoint.
  //
  // Consumed by a scraper with a shared bearer token
  // (`METRICS_SCRAPE_TOKEN`): callers pass `Authorization: Bearer <token>` or
  // the endpoint returns 401. OPS-008 — a deployment with no token answers 503
  // rather than serving the counters to anyone who asks. No edge configuration
  // is versioned here, so "the network firewalls it" could not be shown. Only an
  // explicit development or test environment may read it without a token.
  //
  // Returns Prometheus exposition format with `text/plain;
  // version=0.0.4` content type: the catalog counters this process writes
  // (W4 / PRA-B-03: a counter with no writer here is omitted until written),
  // the gauges this process has set (an unset gauge is not a measurement),
  // plus a process uptime gauge. Authentication is unchanged.
  app.get("/metrics", async (req: FastifyRequest, reply: FastifyReply) => {
    // PHASE1-004 (2026-08-16) — a fifth machine-secret comparison, found by
    // searching for siblings of FINAL-003.
    //
    // This compared the scrape token with a raw `!==` on the presented string:
    // non-constant-time, and with no minimum length, so a two-character
    // METRICS_SCRAPE_TOKEN was honoured here while the canonical authority
    // refuses anything under sixteen.
    //
    // THE ORDER OF THE TWO CHECKS BELOW MATTERS, and getting it wrong would be
    // worse than the defect. `readCronSecretFromEnvs` returns null BOTH when
    // the variable is unset and when it is set but too short. Feeding that
    // straight into the existing `if (requiredToken)` shape would mean a
    // too-short token took the "no token configured" branch — and this endpoint
    // serves the Prometheus exposition unauthenticated on that branch. A
    // weak-secret defect would have become an open-metrics defect. So presence
    // is established from the raw variable first, and a token that is present
    // but unusable fails CLOSED with 503 rather than falling through.
    const rawToken = process.env.METRICS_SCRAPE_TOKEN?.trim() ?? "";
    if (rawToken.length > 0) {
      const requiredToken = readCronSecretFromEnvs(["METRICS_SCRAPE_TOKEN"]);
      if (requiredToken === null) {
        return reply
          .code(503)
          .send({ error: { code: "METRICS_SCRAPE_TOKEN_TOO_WEAK" } });
      }
      const m = /^Bearer\s+(.+)$/i.exec(req.headers.authorization ?? "");
      if (!cronSecretMatches(requiredToken, m?.[1])) {
        return reply.code(401).send({ error: "unauthorized" });
      }
    } else if (!developmentSurfacesAllowed()) {
      return reply.code(503).send({ error: { code: "METRICS_SCRAPE_TOKEN_NOT_CONFIGURED" } });
    }
    const body = buildPrometheusExposition();
    return reply
      .code(200)
      .header("content-type", "text/plain; version=0.0.4; charset=utf-8")
      .header("cache-control", "no-store")
      .send(body);
  });

  // GET /v1/ops/alerts — DEPRECATED THIN ALIAS of GET /v1/admin/platform/alerts.
  //
  // Same history as `/v1/ops/metrics` above, and one defect further along: this
  // one called `TeamIdQuery.parse` — not `safeParse` — so a platform admin who
  // omitted `?teamId=` got a ZodError through the central error handler as a
  // 500. The fix applied to the metrics route in `1afd5e0f` was never applied
  // here. Registering the canonical handler removes the parameter entirely.
  //
  // It also WROTE the shared alert gauges from a second call site. There is now
  // one writer, reachable by two paths.
  app.get(
    "/v1/ops/alerts",
    { preHandler: requirePlatformAdmin },
    deprecatedAlias("/v1/admin/platform/alerts", platformAlertsHandler),
  );

  // GET /v1/admin/runtime/schema-status — runtime schema drift probe.
  //
  // Inspects the live database against the runtime's expected-schema
  // catalog (`services/api/src/runtime/schema-validation.ts`) and
  // returns a per-subsystem health rollup plus the specific missing
  // objects. Used by:
  //   - operator dashboards to render a drift banner before P2022
  //     traffic hits the engines,
  //   - smoke probes during a deploy to confirm migrations applied,
  //   - the Sentry-tagged on-call to verify which subsystems are
  //     degraded without inspecting the DB by hand.
  //
  // PLATFORM ADMIN ONLY (ADM-P1-003 / OWN-1).
  //
  // The comment here used to read "same teamId/identity.member.read gate",
  // and it was wrong twice. The handler called `requireOpsActor`, which is
  // `operations.view` — a permission EVERY workspace role holds, VIEWER
  // included. And the payload is the live database schema measured against the
  // runtime's expected catalogue: named missing tables, columns, enum values
  // and indexes, with severity and subsystem. Measured against a seeded
  // fixture, a workspace VIEWER received 200 and the full posture.
  //
  // Deployment schema state is not tenant data at any role. It moves to the
  // versioned admin namespace behind the canonical platform gate, with the
  // rest of its family. Returns a snapshot, never mutates. Safe to poll.
  app.get(
    "/v1/admin/runtime/schema-status",
    { preHandler: requirePlatformAdmin },
    async (_req: FastifyRequest, reply: FastifyReply) => {
      const report = await runSchemaValidation();
      // Project a JSON-safe shape. Failures are flattened into
      // `kind|name` rows so the dashboard can render them as a list.
      const failures = report.failures.map((f) => {
        const t = f.target;
        const label =
          t.kind === "column"
            ? `${t.table}.${t.column}`
            : t.kind === "enum_value"
              ? `${t.enumName}.${t.value}`
              : t.kind === "index"
                ? `${t.table}.${t.indexName}`
                : (t as { name: string }).name;
        return {
          kind: t.kind,
          name: label,
          severity: t.severity,
          subsystem: t.subsystem,
          outcome: f.outcome,
          detail: f.detail ?? null,
        };
      });
      return reply.code(200).send({
        status: report.status,
        ranAtUtc: report.ranAtUtc,
        durationMs: report.durationMs,
        checked: report.checked,
        driftFingerprint: report.driftFingerprint,
        subsystems: report.subsystems,
        failures,
      });
    },
  );

  // POST /v1/ops/reconcile — master reconcile. Protected by the
  // INTEGRATION_CRON_SECRET (re-using the cron secret already used by
  // Phase 12 reliability, Phase 18 communications, and Phase 19
  // identity-security). Idempotent; bounded; returns a summary.
  app.post(
    "/v1/ops/reconcile",
    async (req: FastifyRequest, reply: FastifyReply) => {
      const ok = await requireIntegrationCronSecret(req, reply);
      if (!ok) return;
      const summary = await runMasterReconcile();
      return reply.code(200).send({ summary });
    },
  );

  // ---------------------------------------------------------------------------
  // Phase 21 — Incident management
  //
  // GET    /v1/ops/incidents             — list with filters
  // POST   /v1/ops/incidents/:id/ack     — acknowledge
  // POST   /v1/ops/incidents/:id/resolve — resolve + optional note
  // POST   /v1/ops/incidents/:id/suppress — suppress dedup re-fires
  //
  // All session-auth + the CANONICAL Operations permissions: operations.view
  // to read, and operations.{acknowledge,resolve,suppress,assign} per
  // mutation. Anti-enumeration 404 for non-members.
  // ---------------------------------------------------------------------------

  /**
   * ATTENTION ARCHITECTURE PHASE 4C (2026-08-22) — THE canonical workspace
   * Operations summary.
   *
   * ONE authority for "how much unresolved shared work does this workspace
   * have?". Home consumes this; Home does not compute it. Before this
   * endpoint, Home derived workspace health from `GET /v1/me/inbox` through
   * `buildOperationalQueue()` — one person's notification feed reported as the
   * workspace's state, so archiving a notification changed the dashboard.
   *
   * ==========================================================================
   * WHO MAY READ THIS, AND WHY IT IS NOT THE WORKBENCH GATE
   * ==========================================================================
   * CLOSURE PASS (2026-08-22). Two DIFFERENT questions are gated by two
   * different things, and conflating them would have cost Personal Free users
   * sight of their own records' integrity:
   *
   *   "may I SEE my workspace's own health?"
   *        -> the `operations.view` PERMISSION, resolved by
   *           `evaluateMemberAccess` from the canonical ROLE floor. Every
   *           ACTIVE member of a workspace holds it, including the sole owner
   *           of a Personal Free space. Their evidence is their own data, and
   *           a count of their own failing records is not somebody else's
   *           secret.
   *
   *   "may I ENTER the Operations workbench?"
   *        -> the `OPERATIONS_VIEW` CAPABILITY, derived from whether the
   *           workspace can PRODUCE operational conditions (its package
   *           includes a condition-producing feature, or more than one
   *           operator shares it). That gates the ROUTE, in
   *           `apps/web/lib/navigation/routeRegistry.ts`.
   *
   * So a Personal Free owner reads this endpoint and gets an honest summary of
   * their own workspace — which is what Home renders — and still has no
   * workbench, because there is no shared triage to do in a space with one
   * operator and no condition-producing package.
   *
   * The alternative would have been to grant Free `OPERATIONS_VIEW` to make
   * Home work, which would have handed them a workbench to solve a reporting
   * problem. `attention-arch-closure-free-visibility.test.ts` pins both halves.
   *
   * Membership lifecycle still applies in full: `evaluateMemberAccess` refuses
   * a suspended, revoked or expired member, and a non-member gets the
   * anti-enumeration 404.
   */
  app.get(
    "/v1/ops/summary",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const q = z
        .object({ teamId: z.string().uuid() })
        .parse(req.query ?? {});
      const actor = await requireOpsMemberRead(req, reply, q.teamId);
      if (!actor) return;

      // THIS GET IS SIDE-EFFECT FREE, AND THAT IS A CORRECTION.
      //
      // It used to call `ensureWorkspaceOperationsFresh` before reading, so
      // every page load, every poll and every browser tab could start a
      // reconciliation. Three things were wrong with that:
      //
      //   * A GET that mutates cannot be retried, cached or replayed safely,
      //     and "Check again" in the browser was therefore indistinguishable
      //     from a plain refetch — pressing it re-ran the same read and, by
      //     accident, sometimes a run.
      //   * The trigger was invisible. Nothing in the response said whether
      //     this request had started work, so a workspace could be reconciling
      //     because somebody opened a tab, and nothing recorded that.
      //   * It made the read's latency and failure modes depend on the
      //     writer's, which is how a broken writer became a broken page.
      //
      // Reconciliation now has ONE explicit entry point for a person —
      // `POST /v1/ops/workspace-reconcile` below — plus the scheduler. This
      // handler reads what is known and says so honestly, including
      // `NEVER_RUN`, which the client answers by asking for a run.
      const summary = await buildOperationsSummary({
        workspaceId: q.teamId,
        viewerUserId: actor.userId,
        reach: await viewerReachInWorkspace(q.teamId, actor.userId),
      });
      // ======================================================================
      // WHY A COUNT OF OPERATORS TRAVELS WITH THE SUMMARY
      // ======================================================================
      // The workbench has to decide whether OWNERSHIP is a meaningful axis in
      // this workspace: whether to render "Assigned to me" / "Unassigned"
      // cards and an owner filter at all. In a space with one operator those
      // controls partition work between a person and themselves.
      //
      // The obvious client-side signal is the caller's own OPERATIONS_ASSIGN
      // capability, and it is wrong. A VIEWER in a shared Team workspace holds
      // no assign capability and absolutely should still be able to filter by
      // owner — "who is on this?" is the question they are there to answer.
      // Branching on the workspace KIND instead would be a plan-shaped branch
      // in the UI, which this program has spent a phase removing.
      //
      // So the server answers the workspace-shape question directly, from the
      // SAME resolver that decides who may be assigned. It is a COUNT and
      // never the identities: eligibility to see how many operators exist is
      // not eligibility to enumerate them, and the picker route stays gated on
      // `operations.assign`.
      const operatorCount = (await listAssignableOperators({ teamId: q.teamId }))
        .length;
      return reply.code(200).send({
        summary,
        workspace: { operatorCount },
      });
    },
  );

  /**
   * GET /v1/orgs/:id/operations/rollup — OPS-034, the Enterprise roll-up.
   *
   * THIN BY CONSTRUCTION. There is no organisation-level incident store and
   * this does not create one: it is the union, over the organisation's
   * workspaces that THIS CALLER may already read, of the very summary
   * `/v1/ops/summary` returns for each. A workspace the caller cannot read is
   * counted (so the total says it is partial) and never named or opened —
   * being an organisation admin is not membership of every workspace, and
   * the per-workspace boundary is the one Operations already enforces.
   */
  app.get(
    "/v1/orgs/:id/operations/rollup",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const orgId = z.string().uuid().parse((req.params as { id?: string }).id);
      const userId = getAuthUserId(req);
      const access = await checkOrgAccess(prisma, { orgId, userId });
      if (access.kind !== "ok") {
        const denial = orgAccessDenial(access);
        return reply.code(denial.status).send(denial.body);
      }
      const teams = await prisma.team.findMany({
        // A Personal workspace is never an organisation workspace, whatever
        // container it is filed under: its conditions are the person's own.
        where: { organizationId: orgId, isPersonal: false },
        select: { id: true, name: true },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: 200,
      });
      const workspaces: Array<{
        workspaceId: string;
        name: string;
        /**
         * KNOWN means this workspace's summary was read in full. An
         * unreadable or truncated summary is UNKNOWN: its counts are null and
         * it is excluded from the totals, which then say they are partial —
         * it never contributes a zero that reads as "nothing wrong" (OPS-05).
         */
        coverage: "KNOWN" | "UNKNOWN" | "PARTIAL";
        summary: Pick<
          Awaited<ReturnType<typeof buildOperationsSummary>>,
          "open" | "critical" | "high" | "warning" | "info" | "unassigned" | "readiness" | "mayAssertAllClear" | "complete" | "incompleteReason"
        >;
      }> = [];
      let notReadable = 0;
      for (const team of teams) {
        if (!(await mayReadOperationsWorkbench(userId, team.id))) {
          notReadable += 1;
          continue;
        }
        const summary = await buildOperationsSummary({
          workspaceId: team.id,
          viewerUserId: userId,
          reach: await viewerReachInWorkspace(team.id, userId),
        });
        const coverage: "KNOWN" | "UNKNOWN" | "PARTIAL" =
          summary.open === null ? "UNKNOWN" : summary.complete ? "KNOWN" : "PARTIAL";
        workspaces.push({
          workspaceId: team.id,
          name: team.name,
          coverage,
          summary: {
            open: summary.open,
            critical: summary.critical,
            high: summary.high,
            warning: summary.warning,
            info: summary.info,
            unassigned: summary.unassigned,
            readiness: summary.readiness,
            mayAssertAllClear: summary.mayAssertAllClear,
            complete: summary.complete,
            incompleteReason: summary.incompleteReason,
          },
        });
      }
      // Totals over the workspaces whose counts are KNOWN (a truncated one
      // contributes its floor). Unknown workspaces are counted in coverage.
      const sum = (k: "open" | "critical" | "high" | "warning" | "info" | "unassigned") =>
        workspaces.reduce((n, w) => n + (w.summary[k] ?? 0), 0);
      const unknown = workspaces.filter((w) => w.coverage === "UNKNOWN").length;
      const partial = workspaces.filter((w) => w.coverage === "PARTIAL").length;
      const capped = teams.length >= 200;
      return reply.code(200).send({
        organizationId: orgId,
        workspaces,
        totals: {
          open: sum("open"),
          critical: sum("critical"),
          high: sum("high"),
          warning: sum("warning"),
          info: sum("info"),
          unassigned: sum("unassigned"),
        },
        coverage: {
          workspacesInOrganization: teams.length,
          workspacesIncluded: workspaces.length,
          workspacesNotReadable: notReadable,
          // Read but unknown (the summary failed) or truncated (a floor).
          workspacesUnknown: unknown,
          workspacesPartial: partial,
          workspaceListTruncated: capped,
          // The totals describe what this caller may see, and say so: they
          // are complete only when every workspace was readable AND read in
          // full, and the workspace list itself was not truncated.
          complete: notReadable === 0 && unknown === 0 && partial === 0 && !capped,
        },
      });
    },
  );

  /**
   * GET /v1/orgs/:id/operations/incidents — OPS-034, the roll-up's drilldown.
   *
   * The ORIGINAL conditions, read through the one workspace scope predicate
   * (`workspaceIncidentWhere`) of every workspace this caller may read, OR'd
   * together, and projected by the one projection (`projectIncident`). Each
   * row carries its workspace, so the web opens it in that workspace and every
   * action runs against the original condition there. Filters: workspace,
   * severity, status, source. Keyset pagination on (firstSeenAtUtc, id), which never moves.
   */
  app.get(
    "/v1/orgs/:id/operations/incidents",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const orgId = z.string().uuid().parse((req.params as { id?: string }).id);
      const q = z
        .object({
          workspaceId: z.string().uuid().optional(),
          severity: z.enum(INCIDENT_SEVERITIES as unknown as [string, ...string[]]).optional(),
          status: z.enum(INCIDENT_STATUS_FILTERS as unknown as [string, ...string[]]).optional(),
          sourceId: z.string().min(1).max(80).optional(),
          cursor: z.string().max(200).optional(),
          limit: z.coerce.number().int().min(1).max(100).optional(),
        })
        .parse(req.query ?? {});
      const userId = getAuthUserId(req);
      const access = await checkOrgAccess(prisma, { orgId, userId });
      if (access.kind !== "ok") {
        const denial = orgAccessDenial(access);
        return reply.code(denial.status).send(denial.body);
      }
      const teams = await prisma.team.findMany({
        where: { organizationId: orgId, isPersonal: false, ...(q.workspaceId ? { id: q.workspaceId } : {}) },
        select: { id: true, name: true },
        take: 200,
      });
      const readable: Array<{ id: string; name: string }> = [];
      for (const t of teams) {
        if (await mayReadOperationsWorkbench(userId, t.id)) readable.push(t);
      }
      const limit = q.limit ?? 50;
      if (readable.length === 0) {
        return reply.code(200).send({ incidents: [], pagination: { nextCursor: null } });
      }
      // KEYSET on (firstSeenAtUtc, id). firstSeen never changes for a row
      // (a reopen keeps it), so a condition that re-fires between two pages
      // cannot jump across the boundary and be skipped or repeated, which a
      // keyset on the mutable lastSeenAtUtc allowed.
      let after: { firstSeen: Date; id: string } | null = null;
      if (q.cursor) {
        const [iso, id, extra] = Buffer.from(q.cursor, "base64url").toString("utf8").split("|");
        const at = iso ? new Date(iso) : null;
        if (extra !== undefined || !at || Number.isNaN(at.getTime()) || !id || !UUID_RE.test(id)) {
          return reply.code(400).send({ error: { code: "invalid_cursor" } });
        }
        after = { firstSeen: at, id };
      }
      // Each workspace narrowed by the caller's record reach inside it, as the
      // workspace list is (PRO-P1-01): org authority is not record reach.
      const scoped: prismaPkg.Prisma.OperationalIncidentWhereInput[] = [];
      for (const t of readable) {
        scoped.push({
          AND: [workspaceIncidentWhere(t.id), incidentInReach(await viewerReachInWorkspace(t.id, userId))],
        });
      }
      const rows = await prisma.operationalIncident.findMany({
        where: {
          AND: [
            { OR: scoped },
            incidentStatusFilterWhere(q.status),
            ...(q.severity ? [{ severity: q.severity as never }] : []),
            ...(q.sourceId ? [{ sourceId: q.sourceId }] : []),
            ...(after
              ? [
                  {
                    OR: [
                      { firstSeenAtUtc: { lt: after.firstSeen } },
                      { firstSeenAtUtc: after.firstSeen, id: { lt: after.id } },
                    ],
                  },
                ]
              : []),
          ],
        },
        orderBy: [{ firstSeenAtUtc: "desc" }, { id: "desc" }],
        take: limit + 1,
      });
      const page = rows.slice(0, limit);
      const last = page[page.length - 1];
      const nameById = new Map(readable.map((t) => [t.id, t.name]));
      const orgRows = page.map((row) => ({
        ...projectIncident(row),
        workspaceId: row.teamId,
        workspaceName: row.teamId ? nameById.get(row.teamId) ?? null : null,
      }));
      // Each workspace's subjects confirmed within that workspace's own scope.
      await resolveConditionSubjectAvailability(
        orgRows.map((r) => ({ teamId: r.teamId, relatedEvidenceId: r.relatedEvidenceId, subject: r.subject })),
        prisma,
      );
      return reply.code(200).send({
        incidents: orgRows,
        pagination: {
          nextCursor:
            rows.length > limit && last
              ? Buffer.from(`${last.firstSeenAtUtc.toISOString()}|${last.id}`, "utf8").toString("base64url")
              : null,
        },
      });
    },
  );

  /**
   * POST /v1/ops/workspace-reconcile — ask for a fresh picture, explicitly.
   *
   * WHY IT IS A MUTATION AND NOT A QUERY PARAMETER ON THE GET
   * -------------------------------------------------------------------------
   * Starting a multi-source discovery sweep is work. It takes a durable lock,
   * writes incident rows and records a run. That is a mutation whatever verb
   * carries it, and pretending otherwise is what let a page load start one
   * invisibly.
   *
   * IDEMPOTENCY IS THE LOCK, NOT A HEADER
   * -------------------------------------------------------------------------
   * The durable per-workspace lock in `@proovra/shared-runtime` is the
   * idempotency key. A second caller during a live run gets
   * `alreadyRunning` — which is not an error, it is the honest answer to
   * "please reconcile": it IS being reconciled. So a double-click, a retry and
   * fifty operators pressing the button at once produce ONE run, and none of
   * them is told something false.
   *
   * AUTHORIZATION is the same `operations.view` floor as the read. Asking the
   * system to look again at a workspace you may already look at is not a
   * larger authority than looking — it creates no incident that was not
   * already true, exposes nothing new, and is bounded by the lock. It is
   * deliberately NOT gated on `operations.assign` or a remediation
   * permission: a viewer who can see a stale picture and cannot ask for a
   * fresh one is being shown something they know is wrong with no way to
   * correct it.
   */
  app.post(
    "/v1/ops/workspace-reconcile",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const body = z
        .object({ teamId: z.string().uuid(), explicit: z.boolean().optional() })
        .parse((req.body ?? req.query ?? {}) as unknown);
      const actor = await requireOpsActor(req, reply, body.teamId);
      if (!actor) return;

      // An image that cannot RECORD a condition must not be asked to look for
      // one: the sweep would find the same conditions, fail the same writes
      // and produce a second identical PARTIAL run. Refuse before doing the
      // work, and say that retrying is not the remedy.
      const contract = await checkWriterSchemaContract();
      if (!contract.ok) {
        req.log?.error(
          { writerContract: contract.detail, workspaceId: body.teamId },
          "refusing workspace reconcile: writer schema contract unsatisfied",
        );
        return reply.code(503).send({
          started: false,
          alreadyRunning: false,
          // Bounded and closed-vocabulary. The client renders a
          // non-retryable state from this; it never sees the detail.
          refusedReason: "schema_mismatch",
          retryable: false,
          // The standard error envelope too, so a client that lifts only
          // error.* on a non-2xx reads the real, proven cause.
          error: { code: "schema_mismatch", retryable: false },
        });
      }

      // WS-SCHED / PRO-P1C-03 — an explicit "Check again" is honoured a
      // bounded number of times per person and per workspace. Beyond that the
      // request is treated as a page load (current picture; a run only when
      // the picture is not READY), so a loop cannot keep discovery running
      // inline. Not a 429: the client still gets the truthful run state.
      let explicit = body.explicit === true;
      let explicitThrottled = false;
      if (explicit) {
        const [perActor, perWorkspace] = await Promise.all([
          enforceRateLimit({
            key: `ops:workspace-reconcile:explicit:${body.teamId}:${actor.userId}`,
            max: OPERATIONS_EXPLICIT_RECHECK_MAX_PER_ACTOR,
            windowSec: OPERATIONS_EXPLICIT_RECHECK_WINDOW_SEC,
          }),
          enforceRateLimit({
            key: `ops:workspace-reconcile:explicit:${body.teamId}`,
            max: OPERATIONS_EXPLICIT_RECHECK_MAX_PER_WORKSPACE,
            windowSec: OPERATIONS_EXPLICIT_RECHECK_WINDOW_SEC,
          }),
        ]);
        if (!perActor.allowed || !perWorkspace.allowed) {
          explicit = false;
          explicitThrottled = true;
          const resetAtMs = Math.max(
            perActor.allowed ? 0 : perActor.resetAtMs,
            perWorkspace.allowed ? 0 : perWorkspace.resetAtMs,
          );
          reply.header("retry-after", String(Math.max(1, Math.ceil((resetAtMs - Date.now()) / 1000))));
        }
      }
      const outcome = await ensureWorkspaceOperationsFresh({
        workspaceId: body.teamId,
        triggeredByUserId: actor.userId,
        explicit,
      });
      return reply.code(202).send({
        // PRO-P1C-03 — additive: true when an explicit request was answered
        // as an ordinary one because the allowance is spent.
        explicitThrottled,
        // OPS-032 — the request that RAN the reconciliation says so. It is
        // awaited inline, so `refreshing` was false for exactly that request.
        started: outcome.ran || outcome.refreshing,
        ran: outcome.ran,
        alreadyRunning: outcome.alreadyRunning,
        refusedReason: outcome.refreshBlockedReason,
        // OPS-11 — retryable unless the refusal is one asking again cannot
        // fix. Every refusal used to be sent as non-retryable, so a database
        // blip or a timeout was presented as a deployment mismatch with
        // "contact whoever manages this deployment".
        retryable: isRetryableReconcileRefusal(outcome.refreshBlockedReason),
        readiness: outcome.run?.readiness ?? "NEVER_RUN",
      });
    },
  );

  app.get(
    "/v1/ops/incidents",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const q = z
        .object({
          teamId: z.string().uuid(),
          status: z
            .enum(INCIDENT_STATUS_FILTERS as unknown as [string, ...string[]])
            .optional(),
          severity: z
            .enum(INCIDENT_SEVERITIES as unknown as [string, ...string[]])
            .optional(),
          category: z
            .enum(INCIDENT_CATEGORIES as unknown as [string, ...string[]])
            .optional(),
          /**
           * Ownership. "me" is resolved to the CALLER below rather than
           * accepted as a magic id, so a caller cannot pass "me" and have it
           * mean somebody else, and the service layer never learns who is
           * asking.
           */
          owner: z
            .union([
              z.literal("any"),
              z.literal("me"),
              z.literal("unassigned"),
              z.string().uuid(),
            ])
            .optional(),
          /**
           * ONE posture from the closed SLA vocabulary.
           *
           * Enumerated against `SLA_POSTURES` rather than a free string, so
           * a filter can never ask for a state the projection cannot produce
           * — which would return an empty queue that looks like good news.
           */
          sla: z
            .enum(SLA_POSTURES as unknown as [string, ...string[]])
            .optional(),
          /** Free text over title + safe summary. Bounded. */
          q: z.string().trim().max(120).optional(),
          sort: z
            .enum(["recent", "severity", "oldest", "occurrences"])
            .optional(),
          limit: z.coerce.number().int().min(1).max(500).optional(),
          // PHASE 2.7 — keyset cursor. Opaque to the client; echoed back
          // verbatim from `nextCursor` on the previous page.
          cursor: z.string().uuid().optional(),
        })
        .parse(req.query ?? {});
      const actor = await requireOpsActor(req, reply, q.teamId);
      if (!actor) return;
      const owner =
        q.owner === undefined || q.owner === "any"
          ? ({ kind: "ANY" } as const)
          : q.owner === "unassigned"
            ? ({ kind: "UNASSIGNED" } as const)
            : q.owner === "me"
              ? ({ kind: "USER", userId: actor.userId } as const)
              : ({ kind: "USER", userId: q.owner } as const);
      const slaNowForFilter = new Date();
      const page = await listIncidents({
        teamId: q.teamId,
        incidentReach: incidentInReach(await viewerReachInWorkspace(q.teamId, actor.userId)),
        sla: q.sla ?? null,
        now: slaNowForFilter,
        status: q.status as never,
        severity: q.severity as never,
        category: q.category as never,
        owner,
        q: q.q,
        sort: q.sort,
        limit: q.limit,
        cursor: q.cursor ?? null,
      });
      // ONE cycle read per page, and ONE clock. A read per row would issue a
      // query per condition, and a fresh `new Date()` per row would measure
      // the first and last rows of a long page against different presents.
      const slaCycles = await loadSlaCycles({
        teamId: q.teamId,
        incidentIds: page.incidents.map((i) => i.id),
      });
      const slaNow = slaNowForFilter;
      const projectedRows = page.incidents.map((row) =>
        withSla(projectIncident(row), slaCycles, slaNow),
      );
      // WHAT each condition is about, confirmed for THIS workspace in one read.
      await resolveConditionSubjectAvailability(
        projectedRows.map((r) => ({ teamId: r.teamId, relatedEvidenceId: r.relatedEvidenceId, subject: r.subject })),
        prisma,
      );
      /**
       * THE FILTER AND THE BADGE AGREE, BY CONSTRUCTION.
       *
       * The database predicate selects a SUPERSET for postures whose exact
       * definition is not expressible in one WHERE clause (AT_RISK needs the
       * per-cycle lead time). Narrowing here with the SAME projection the
       * badge uses is what keeps the filtered list from containing a row
       * whose badge says something else — the alternative, a second copy of
       * the rule in SQL, is precisely the divergence this closure removed.
       *
       * Deliberately a narrowing and never a widening: the predicate never
       * under-selects, so nothing is hidden by this step.
       */
      const rows = q.sla
        ? projectedRows.filter((r) => r.sla.posture === q.sla)
        : projectedRows;
      return reply.code(200).send({
        incidents: rows,
        /**
         * THE SLA VOCABULARY THIS PAGE SPEAKS.
         *
         * The closed set of postures and the subset the SERVER classes as
         * needing attention, sent with the rows so the browser emphasises
         * what the server decided rather than repeating the decision. There
         * are deliberately no HOURS here: hours belong to an individual
         * condition's recorded promise, and a page-level number would invite
         * a client to recompute a deadline from it.
         */
        sla: {
          postures: [...SLA_POSTURES],
          attentionPostures: [...SLA_ATTENTION_POSTURES],
        },
        pagination: {
          nextCursor: page.nextCursor,
          returned: rows.length,
        },
        // PHASE 2.2 / 2.3 — say whether this read reached the end.
        //
        // `complete: false` means rows exist beyond this page, so NOTHING may
        // conclude "no such incident" or "all clear" from this response. The
        // flag travels with the data rather than being inferred from
        // `nextCursor != null` at each call site, because that inference is
        // exactly the kind a surface gets wrong once and then reports a
        // confident zero forever.
        completeness: {
          complete: page.complete,
          mayAssertAllClear: page.complete,
        },
      });
    },
  );


  // ==========================================================================
  // THE GROUPED QUEUE, AND THE DRILL-DOWN UNDERNEATH IT
  // ==========================================================================
  //
  // `projectConditionGroups` has existed and been conserved-by-test for a
  // release, and NOTHING SERVED IT. No route returned groups and no surface
  // rendered them, so a workspace with five thousand per-record integrity
  // conditions got five thousand top-level rows — a queue nobody can triage,
  // and the exact flood the grouping was written to prevent.
  //
  // These two routes expose the projection that already existed. They add no
  // second grouping engine: the first calls `projectConditionGroups`, and the
  // second pages the members of one group it produced.

  const GroupsQuery = z.object({
    teamId: z.string().uuid(),
    status: z
      .enum(INCIDENT_STATUS_FILTERS as unknown as [string, ...string[]])
      .optional(),
    severity: z
      .enum(INCIDENT_SEVERITIES as unknown as [string, ...string[]])
      .optional(),
    category: z
      .enum(INCIDENT_CATEGORIES as unknown as [string, ...string[]])
      .optional(),
    owner: z
      .union([
        z.literal("any"),
        z.literal("me"),
        z.literal("unassigned"),
        z.string().uuid(),
      ])
      .optional(),
    sla: z.enum(SLA_POSTURES as unknown as [string, ...string[]]).optional(),
    q: z.string().trim().max(120).optional(),
    /**
     * "Resolved in the last N days" (2026-10-12): conditions currently
     * RESOLVED whose resolvedAtUtc falls in the window, measured on THIS
     * server's clock. Implies status RESOLVED.
     */
    resolvedWithinDays: z.coerce.number().int().min(1).max(90).optional(),
  });

  /**
   * GET /v1/ops/incident-groups — the queue, collapsed by source.
   *
   * The SAME filters the flat list accepts, applied to the SAME rows, before
   * the SAME projection groups them. A group is not a different set of
   * conditions; it is the set the operator asked for, presented once per
   * source instead of once per record.
   *
   * BOUNDED BY CONSTRUCTION. The read is capped, the response carries one row
   * per source rather than one per condition, and each group's inline
   * `affectedSample` is a handful — the members are paged by the drill-down
   * below. There is no request shape that returns five thousand records.
   */
  app.get(
    "/v1/ops/incident-groups",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const q = GroupsQuery.parse(req.query ?? {});
      const actor = await requireOpsActor(req, reply, q.teamId);
      if (!actor) return;

      const owner =
        q.owner === undefined || q.owner === "any"
          ? ({ kind: "ANY" } as const)
          : q.owner === "unassigned"
            ? ({ kind: "UNASSIGNED" } as const)
            : q.owner === "me"
              ? ({ kind: "USER", userId: actor.userId } as const)
              : ({ kind: "USER", userId: q.owner } as const);

      const now = new Date();
      if (q.resolvedWithinDays !== undefined && q.status !== undefined && q.status !== "RESOLVED") {
        return reply.code(400).send({ error: "RESOLVED_WINDOW_REQUIRES_RESOLVED_STATUS" });
      }
      // The window's start, on the server clock — never the browser's.
      const resolvedSince =
        q.resolvedWithinDays !== undefined ? new Date(now.getTime() - q.resolvedWithinDays * 24 * 60 * 60 * 1000) : null;
      // The grouping is a PRESENTATION over the conditions the filters
      // selected, so it reads them through the same service the flat list
      // does — one authority, one scope, one set of filters.
      //
      // KEYSET PAGES until the filtered set is exhausted (OPS-06). One page of
      // 500 used to be the whole answer, so a workspace with long history lost
      // whole groups — suppressed ones first — under a header that looked
      // complete. The order is (firstSeenAtUtc, id): it never moves, so a row
      // re-firing mid-read cannot be skipped or counted twice.
      //
      // The SLA filter is narrowed with the SAME projection the flat list and
      // the badge use (OPS-07). The database predicate is a superset for some
      // postures (and empty for others); grouping the superset counted
      // conditions the filter did not select.
      const scanned: Array<Awaited<ReturnType<typeof listIncidents>>["incidents"][number]> = [];
      let cursor: string | null = null;
      let exhausted = false;
      const incidentReach = incidentInReach(await viewerReachInWorkspace(q.teamId, actor.userId));
      while (scanned.length < GROUPED_SCAN_BOUND) {
        const chunk = await listIncidents({
          teamId: q.teamId,
          incidentReach,
          sla: q.sla ?? null,
          now,
          resolvedSince,
          status: q.status as never,
          severity: q.severity as never,
          category: q.category as never,
          owner,
          q: q.q,
          sort: "oldest",
          limit: Math.min(GROUPED_SCAN_LIMIT, GROUPED_SCAN_BOUND - scanned.length),
          cursor,
        });
        let rows = chunk.incidents;
        if (q.sla && rows.length > 0) {
          const cycles = await loadSlaCycles({ teamId: q.teamId, incidentIds: rows.map((r) => r.id) });
          rows = rows.filter((r) => withSla(projectIncident(r), cycles, now).sla.posture === q.sla);
        }
        scanned.push(...rows);
        if (chunk.complete || !chunk.nextCursor) {
          exhausted = true;
          break;
        }
        cursor = chunk.nextCursor;
      }
      const page = { incidents: scanned, complete: exhausted };

      const groups = projectConditionGroups(
        page.incidents.map((row) => ({
          id: row.id,
          category: row.category as never,
          fingerprint: row.fingerprint,
          severity: row.severity,
          status: row.status,
          title: row.title,
          safeSummary: row.safeSummary,
          firstSeenAtUtc: row.firstSeenAtUtc,
          lastSeenAtUtc: row.lastSeenAtUtc,
          occurrenceCount: row.occurrenceCount,
          relatedEvidenceId: row.relatedEvidenceId,
          assignedOperatorUserId: row.assignedOperatorUserId,
          sourceId: row.sourceId,
          resolvedAtUtc: row.resolvedAtUtc ?? null,
          // THE WHOLE SNAPSHOT. Only the value used to travel, so the group
          // had a number and no unit and no threshold — and rendered every
          // one of them as "affected records".
          metric: decodeConditionMetric(row.metricSnapshot),
        })),
      );

      return reply.code(200).send({
        groups,
        /**
         * THE TWO HEADLINE TOTALS, COMPUTED SERVER-SIDE.
         *
         * The page header used to read "38 conditions" while showing five
         * groups, because it was counting the FLAT list's rows regardless of
         * which surface was on screen. Both numbers are true and they answer
         * different questions, so both are sent and the header says which is
         * which: "5 groups · 38 conditions".
         *
         * Sent rather than derived in the browser so the header cannot
         * disagree with the list it sits above — the conservation property
         * below is a statement about THESE numbers.
         */
        totals: {
          groups: groups.length,
          conditions: totalConditions(groups),
        },
        /**
         * The resolution window, when one was asked for: its start and the
         * server instant it was measured from, so the surface can say exactly
         * which window it shows.
         */
        window:
          resolvedSince !== null
            ? { resolvedWithinDays: q.resolvedWithinDays, resolvedSinceUtc: resolvedSince.toISOString(), serverNowUtc: now.toISOString() }
            : null,
        /**
         * CONSERVATION, stated in the response.
         *
         * The sum of every group's `conditionCount` is the number of rows this
         * read returned. A surface that showed groups and a total that did not
         * add up would be two numbers nobody could reconcile.
         */
        conservation: {
          conditions: page.incidents.length,
          grouped: totalConditions(groups),
        },
        /**
         * `complete: false` means the bounded read did not reach the end, so
         * the GROUPS are a floor and nothing may conclude "all clear" from
         * them. Carried with the data rather than inferred at each call site.
         */
        completeness: {
          complete: page.complete,
          mayAssertAllClear: page.complete,
        },
        sla: {
          postures: [...SLA_POSTURES],
          attentionPostures: [...SLA_ATTENTION_POSTURES],
        },
      });
    },
  );

  /**
   * GET /v1/ops/incident-groups/:groupKey/affected — the members, paged.
   *
   * The drill-down. A group says "TSA timestamping failed for 5,000 records";
   * this is how an operator reaches record 4,312 without the queue having
   * rendered all five thousand.
   *
   * ANTI-ENUMERATION. The group key is not a resource id — it is the source id
   * every member declares — so a caller cannot probe for groups that exist in
   * another workspace: the query is scoped to THEIR workspace first and the
   * key is a filter within it. An unknown key and another tenant's key are the
   * same empty page.
   *
   * KEYSET PAGINATION on `(firstSeenAtUtc, id)`, which is total: two rows can
   * share an instant and cannot share an id, so a page boundary can never
   * repeat or skip a record.
   */
  const AffectedQuery = z.object({
    teamId: z.string().uuid(),
    status: z
      .enum(INCIDENT_STATUS_FILTERS as unknown as [string, ...string[]])
      .optional(),
    severity: z
      .enum(INCIDENT_SEVERITIES as unknown as [string, ...string[]])
      .optional(),
    limit: z.coerce.number().int().min(1).max(AFFECTED_PAGE_MAX).optional(),
    cursor: z.string().uuid().optional(),
  });

  app.get(
    "/v1/ops/incident-groups/:groupKey/affected",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const { groupKey } = z
        .object({ groupKey: z.string().min(1).max(120) })
        .parse(req.params);
      const q = AffectedQuery.parse(req.query ?? {});
      const actor = await requireOpsActor(req, reply, q.teamId);
      if (!actor) return;

      const limit = q.limit ?? AFFECTED_PAGE_DEFAULT;
      const rows = await listGroupAffectedRecords({
        teamId: q.teamId,
        sourceId: groupKey,
        status: q.status ?? null,
        severity: q.severity ?? null,
        limit,
        cursor: q.cursor ?? null,
        incidentReach: incidentInReach(await viewerReachInWorkspace(q.teamId, actor.userId)),
      });

      return reply.code(200).send({
        groupKey,
        records: rows.records,
        pagination: { nextCursor: rows.nextCursor, returned: rows.records.length },
        completeness: { complete: rows.nextCursor === null },
      });
    },
  );

  const ParamsIncidentId = z.object({ id: z.string().uuid() });

  /**
   * GET /v1/ops/incidents/:id — ONE condition, with its history.
   *
   * The read behind the workbench inspector. It exists because
   * `OperationalIncidentEvent` was written by six code paths and read by none:
   * the console could say a condition was ACKNOWLEDGED and not by whom, or
   * when, or how many times it had re-fired since — so an operator deciding
   * whether to pick something up had to ask a colleague.
   *
   * Gated on `operations.view` exactly like the list, through the same
   * `requireOpsActor`. There is no separate "detail" permission: a caller who
   * may see that a condition exists may see what happened to it, and inventing
   * a second gate here would be a place for the two to drift apart.
   *
   * Anti-enumeration: an id belonging to ANOTHER workspace is indistinguishable
   * from an id that does not exist. Both are 404, and the tenant predicate is
   * in the query rather than in a comparison after the read.
   */
  app.get(
    "/v1/ops/incidents/:id",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const { id } = ParamsIncidentId.parse(req.params);
      const q = z.object({ teamId: z.string().uuid() }).parse(req.query ?? {});
      const actor = await requireOpsActor(req, reply, q.teamId);
      if (!actor) return;
      if (await incidentClosedTo(id, q.teamId, actor.userId)) {
        return reply.code(404).send({ error: { code: "incident_not_found" } });
      }
      const detail = await getIncidentDetail({
        incidentId: id,
        teamId: q.teamId,
        viewerUserId: actor.userId,
      });
      if (!detail) {
        return reply.code(404).send({ error: { code: "incident_not_found" } });
      }

      /**
       * WHAT THIS CALLER MAY DO ABOUT THIS CONDITION.
       *
       * Resolved SERVER-side, per incident, per caller. The browser renders
       * what comes back and has no input that would let it reconstruct
       * eligibility from a label, a severity or a plan name — which is the
       * only way a client-side action gate stays honest.
       *
       * Every predicate below is a real authorization question asked of the
       * canonical authority, not a cached guess:
       *   - may this operator take THIS action?      evaluateMemberAccess
       *   - may they open the deep link's target?    evaluateMemberAccess
       *   - may this workspace mutate at all?        the same lifecycle gate
       *     `requireOpsCapability` already applied to reach this line.
       */
      const permissionCache = new Map<string, boolean>();
      const allows = async (permission: string): Promise<boolean> => {
        const cached = permissionCache.get(permission);
        if (cached !== undefined) return cached;
        const decision = await evaluateMemberAccess({
          teamId: q.teamId,
          userId: actor.userId,
          permission: permission as never,
        }).catch(() => ({ allowed: false }) as { allowed: boolean });
        permissionCache.set(permission, decision.allowed === true);
        return decision.allowed === true;
      };

      // Resolve the small closed set of permissions the registry can ask for,
      // once, before the pure resolver runs.
      for (const permission of [
        // The DOMAIN permissions the registry's actions require. Operations
        // permissions are NOT in this list: a remediation is a domain action
        // and this route does not confer the right to perform one.
        "evidence.publish_verify",
        "evidence.generate_report",
        "evidence.read",
        "integration.webhook.manage",
        "governance.policy.read",
        "audit.read",
        // OPS-031 — the destinations the SOURCE-keyed entries link to.
        "billing.manage",
        "review.decide",
        "identity.sso.read",
        // OPS-013 — the ONE Operations permission the registry asks about:
        // "Retry after exhausted failure" overrides a pipeline decision and
        // declares `operatorPermission: "operations.resolve"`. It was never
        // resolved here, so the resolver always read it as refused and the
        // action was never offered — while the offered action told the reader
        // to use it. Resolving it confers nothing: the executor re-checks.
        "operations.resolve",
      ]) {
        await allows(permission);
      }

      // ET-REC-06 — the affected record's OTS facts, so a permanently invalid
      // proof is not offered a Resume the worker would ignore.
      const remediationRecord: (OtsAnchoringRecord & {
        otsStatus: string | null;
        otsFailureReason: string | null;
        outputRecovery?: "SUPERSEDE" | "RECOVER" | "NONE" | null;
      }) | null = detail.relatedEvidenceId
        ? await prisma.evidence
            .findUnique({
              where: { id: detail.relatedEvidenceId },
              // (2026-10-13) The OTS columns the one state authority reads.
              select: { teamId: true, ownerUserId: true, ...OTS_ANCHORING_RECORD_SELECT },
            })
            // The record is in this workspace by the canonical resolver, not
            // by team_id alone: a Personal record is stored with team_id NULL
            // and lives in its owner's Personal workspace (OPS-01).
            .then(async (r) =>
              r && (await resolveEvidenceWorkspaceId(r, prisma as never)) === q.teamId
                ? {
                    otsStatus: r.otsStatus ? String(r.otsStatus) : null,
                    otsFailureReason: r.otsFailureReason ?? null,
                    otsProofBase64: r.otsProofBase64 ?? null,
                    otsHash: r.otsHash ?? null,
                    fingerprintHash: r.fingerprintHash ?? null,
                  }
                : null,
            )
            .catch(() => null)
        : null;
      // The record's own output decision — the SAME one the Evidence page
      // offers from — read as if the supersession right were held, so it says
      // whether the failure is an exhausted technical terminal. Unreadable
      // leaves the question open (null), never a guess.
      if (remediationRecord && detail.relatedEvidenceId && (detail.category === "REPORT" || detail.category === "PACKAGE")) {
        const loadedOutputs = await loadEvidenceOutputFacts({ evidenceIds: [detail.relatedEvidenceId] })
          .then((m) => m.get(detail.relatedEvidenceId!) ?? null)
          .catch(() => null);
        if (loadedOutputs) {
          // The CALLER's rights are not the question here (the executor
          // re-checks them); the record's state is.
          const decided = resolveEvidenceOutputActions({
            ...loadedOutputs.facts,
            callerMayGenerate: true,
            callerMaySupersede: true,
          });
          const outputs = [decided.report, decided.verificationPackage];
          // AUD-027 — a TECHNICAL failure whose CUSTOMER budget is spent
          // (ESCALATED_TO_OPERATOR) is exactly the operator's supersession,
          // drawn on the operator's own bounded budget; it is no dead end.
          remediationRecord.outputRecovery = outputs.some(
            (d) => d.supersedesTechnicalTerminal === true || d.reason === "ESCALATED_TO_OPERATOR",
          )
            ? "SUPERSEDE"
            : outputs.some((d) => d.action !== "NONE")
              ? "RECOVER"
              : "NONE";
        }
      }
      // The condition's identity, read here for the remediation decision only —
      // it is a platform diagnostic and is never sent to a workspace reader.
      const identity = await prisma.operationalIncident.findUnique({
        where: { id: detail.id },
        select: { fingerprint: true },
      });
      // Resource reach and Operations authority were checked above. A domain
      // permission alone does not make an Enterprise destination available.
      const securityCapabilities = detail.category === "IDENTITY_SECURITY"
        ? await resolveMemberWorkspaceCapabilities({ userId: actor.userId, teamId: q.teamId }).catch(() => null)
        : null;
      const workspaceSecurityAvailable = securityCapabilities?.capabilities.SECURITY_CENTER_VIEW === true &&
        await workspaceIsEnterpriseOrganization(q.teamId).catch(() => false);
      const remediation = resolveRemediations(
        {
          category: detail.category,
          fingerprint: identity?.fingerprint ?? "",
          sourceId: detail.lifecycle.sourceId,
          relatedEvidenceId: detail.relatedEvidenceId,
        },
        {
          record: remediationRecord,
          workspaceSecurityAvailable,
          can: (permission: RemediationPermission) =>
            permissionCache.get(permission) === true,
          hasPermission: (permission: string) =>
            permissionCache.get(permission) === true,
          // Reaching this line already required an ACTIVE member of a live
          // workspace; `requireOpsActor` refuses a suspended or revoked one.
          workspaceCanMutate: true,
          incidentStatus: detail.status,
          // A record that is gone is never linked to.
          subjectAvailable: detail.subject.state !== "UNAVAILABLE",
        },
      );

      // The drawer reads the SAME posture the row does, from the same helper
      // and the same persisted cycle.
      const detailCycles = await loadSlaCycles({
        teamId: q.teamId,
        incidentIds: [detail.id],
      });
      return reply.code(200).send({
        incident: withSla(detail, detailCycles, new Date()),
        remediation,
      });
    },
  );

  const TeamIdOnly = z.object({ teamId: z.string().uuid() });
  const ResolveBody = TeamIdOnly.extend({
    // Trimmed; whitespace-only is NO note (a note-required source then answers
    // RESOLUTION_NOTE_REQUIRED). Bounded by the column (VARCHAR(400)).
    resolutionNote: z.preprocess(
      (v) => (typeof v === "string" ? (v.trim() === "" ? undefined : v.trim()) : v),
      z.string().min(1).max(400).optional(),
    ),
  });

  function handleIncidentError(reply: FastifyReply, err: unknown): boolean {
    if (err instanceof IncidentError) {
      // Every source-contract refusal is a 409 like any other refused
      // transition: the request was well formed and the current state of the
      // resource is what refuses it.
      //
      //   CONDITION_STILL_ACTIVE             the source says it is still true
      //   CONDITION_ACTIVITY_UNKNOWN         the source could not be read
      //   CONDITION_NOT_DIRECTLY_RESOLVABLE  nobody may close this one
      //
      // Three codes and not one, because they are three different facts and
      // the operator is owed the difference — "we could not check" must never
      // be presented as "it is still broken". Named explicitly rather than
      // left to the fallback so the mapping is a decision on the record.
      const status =
        err.code === "incident_not_found"
          ? 404
          : err.code === "invalid_fingerprint" ||
              err.code === "SUPPRESSION_REASON_REQUIRED" ||
              err.code === "invalid_assignee"
            ? 400
            : 409;
      // 2026-12-01 — operator-safe refusal facts (ids, reason codes), e.g.
      // the review escalation that keeps a review.escalation condition live.
      reply.code(status).send({ error: { code: err.code, ...(err.details ? { details: err.details } : {}) } });
      return true;
    }
    return false;
  }

  /**
   * POST /v1/ops/incidents/:id/remediate
   *
   * Executes ONE registered remediation against the domain authority that owns
   * the work. This route owns no queue, no job id and no artifact lifecycle —
   * it authorizes, then dispatches.
   *
   * 202 for accepted asynchronous work, because that is what happened: the
   * request was accepted and the work is queued. A 200 would invite the caller
   * to read it as completion, and asynchronous work reporting itself complete
   * is the most misleading thing an operations surface can do.
   *
   * The permission is the ACTION's, not a blanket "may remediate": resuming
   * anchoring and regenerating a signed artifact are different decisions, and
   * a single gate over both would let the smaller authority perform the
   * larger action.
   */
  app.post(
    "/v1/ops/incidents/:id/remediate",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const { id } = ParamsIncidentId.parse(req.params);
      const body = z
        .object({
          teamId: z.string().uuid(),
          actionId: z.string().min(1).max(64),
          // Required by actions that override a pipeline decision (audited).
          reason: z.string().trim().max(500).optional(),
        })
        .parse(req.body ?? {});

      const action = actionById(body.actionId);
      if (!action) {
        // An unregistered action id is refused before any workspace lookup, so
        // probing for action names reveals nothing about the workspace.
        return reply
          .code(400)
          .send({ error: { code: "unknown_remediation_action" } });
      }

      /**
       * TWO GATES, AND BOTH ARE NECESSARY.
       *
       *   1. `operations.view` — be an operator in THIS workspace at all.
       *      This is what refuses a suspended workspace, a wrong-workspace
       *      context and a platform admin with no membership, and it is what
       *      resolves the actor identity everything below is attributed to.
       *
       *   2. the ACTION's own DOMAIN permission — hold the right to perform
       *      the underlying work. `packages/shared/src/permissions.ts` states
       *      this as a rule: re-anchoring a record and retrying a report are
       *      domain actions, and "Operations may link to it; it does not
       *      acquire the right to perform it."
       *
       * Requiring only the first would make Operations a second authority
       * over every domain it displays. Requiring only the second would let
       * somebody with an evidence right act inside a workspace they are not
       * an operator of.
       */
      const actor = await requireOpsCapability(
        req,
        reply,
        body.teamId,
        "operations.view",
      );
      if (!actor) return;
      if (await incidentClosedTo(id, body.teamId, actor.userId)) {
        return reply.code(404).send({ error: { code: "incident_not_found" } });
      }

      /*
       * 3. An override (superseding an exhausted failure) additionally needs
       *    the right to RESOLVE conditions here, and a stated reason.
       */
      if (action.requiresReason && !(body.reason ?? "").trim()) {
        return reply
          .code(400)
          .send({ error: { code: "remediation_reason_required" } });
      }
      if (action.operatorPermission) {
        const resolver = await requireOpsCapability(
          req,
          reply,
          body.teamId,
          action.operatorPermission,
        );
        if (!resolver) return;
      }

      const domainAllowed = await evaluateMemberAccess({
        teamId: body.teamId,
        userId: actor.userId,
        permission: action.permission as never,
      })
        .then((d) => d.allowed === true)
        .catch(() => false);
      if (!domainAllowed) {
        // 403, not 404: the caller legitimately reached this route and this
        // condition. What they lack is the domain right, and saying so is not
        // a disclosure — they can already see the condition.
        return reply
          .code(403)
          .send({ error: { code: "remediation_not_permitted" } });
      }

      const result = await executeRemediation({
        incidentId: id,
        teamId: body.teamId,
        actionId: action.actionId,
        actorUserId: actor.userId,
        reason: body.reason ?? null,
        ipAddress: requestIp(req),
        userAgent: requestUa(req),
      });

      const status =
        result.result === "QUEUED"
          ? 202
          : result.result === "REFUSED"
            ? 403
            : result.result === "NOT_ELIGIBLE"
              ? 409
              : result.result === "QUEUE_UNAVAILABLE"
                ? 503
                : result.result === "FAILED"
                  ? // The domain authority could not accept the work. A 200 here
                    // told every HTTP client the remediation had succeeded.
                    502
                  : 200;
      // Whether asking again can help: a transport or dispatch failure may
      // clear; a refusal or an ineligible record will not, however often the
      // button is pressed.
      const retryable = result.result === "QUEUE_UNAVAILABLE" || result.result === "FAILED";

      // ET-REC-05 — a non-2xx answer ALSO carries the standard error envelope
      // with the remediation inside it. The web client lifts only
      // `error.*` from a failed response, so a bare { remediation } body was
      // replaced by "could not be started" — including QUEUE_UNAVAILABLE,
      // where the work IS recorded. `remediation` stays at the top level for
      // the mobile client and older readers.
      if (status >= 400) {
        return reply.code(status).send({
          remediation: result,
          error: {
            code: `remediation_${result.result.toLowerCase()}`,
            message: result.message,
            retryable,
            remediation: result,
          },
        });
      }
      return reply.code(status).send({ remediation: result });
    },
  );

  app.post(
    "/v1/ops/incidents/:id/ack",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const { id } = ParamsIncidentId.parse(req.params);
      const body = TeamIdOnly.parse(req.body ?? {});
      const actor = await requireOpsCapability(req, reply, body.teamId, "operations.acknowledge");
      if (!actor) return;
      if (await incidentClosedTo(id, body.teamId, actor.userId)) {
        return reply.code(404).send({ error: { code: "incident_not_found" } });
      }
      try {
        const updated = await acknowledgeIncident({
          incidentId: id,
          teamId: body.teamId,
          actorUserId: actor.userId,
          ipAddress: requestIp(req),
          userAgent: requestUa(req),
        });
        return reply.code(200).send({ incident: projectIncident(updated) });
      } catch (err) {
        if (handleIncidentError(reply, err)) return;
        throw err;
      }
    },
  );

  app.post(
    "/v1/ops/incidents/:id/resolve",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const { id } = ParamsIncidentId.parse(req.params);
      const body = ResolveBody.parse(req.body ?? {});
      const actor = await requireOpsCapability(req, reply, body.teamId, "operations.resolve");
      if (!actor) return;
      if (await incidentClosedTo(id, body.teamId, actor.userId)) {
        return reply.code(404).send({ error: { code: "incident_not_found" } });
      }
      try {
        const updated = await resolveIncident({
          incidentId: id,
          teamId: body.teamId,
          actorUserId: actor.userId,
          resolutionNote: body.resolutionNote ?? null,
          ipAddress: requestIp(req),
          userAgent: requestUa(req),
        });
        return reply.code(200).send({ incident: projectIncident(updated) });
      } catch (err) {
        if (handleIncidentError(reply, err)) return;
        throw err;
      }
    },
  );

  app.post(
    "/v1/ops/incidents/:id/suppress",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const { id } = ParamsIncidentId.parse(req.params);
      // OPS-030 — the reason is required and recorded; the service refuses
      // a blank one too, so no other caller can skip it.
      const body = TeamIdOnly.extend({
        reason: z.string().max(400).optional(),
      }).parse(req.body ?? {});
      const actor = await requireOpsCapability(req, reply, body.teamId, "operations.suppress");
      if (!actor) return;
      if (await incidentClosedTo(id, body.teamId, actor.userId)) {
        return reply.code(404).send({ error: { code: "incident_not_found" } });
      }
      try {
        const updated = await suppressIncident({
          incidentId: id,
          teamId: body.teamId,
          actorUserId: actor.userId,
          suppressionReason: body.reason ?? null,
          ipAddress: requestIp(req),
          userAgent: requestUa(req),
        });
        return reply.code(200).send({ incident: projectIncident(updated) });
      } catch (err) {
        if (handleIncidentError(reply, err)) return;
        throw err;
      }
    },
  );

  /**
   * POST /v1/ops/incidents/:id/unsuppress — OPS-030, "Resume notifications".
   *
   * The same permission as stopping them: whoever may silence a condition may
   * un-silence it. Only a SUPPRESSED condition moves; it returns to OPEN.
   */
  app.post(
    "/v1/ops/incidents/:id/unsuppress",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const { id } = ParamsIncidentId.parse(req.params);
      const body = TeamIdOnly.parse(req.body ?? {});
      const actor = await requireOpsCapability(req, reply, body.teamId, "operations.suppress");
      if (!actor) return;
      if (await incidentClosedTo(id, body.teamId, actor.userId)) {
        return reply.code(404).send({ error: { code: "incident_not_found" } });
      }
      try {
        const updated = await unsuppressIncident({
          incidentId: id,
          teamId: body.teamId,
          actorUserId: actor.userId,
          ipAddress: requestIp(req),
          userAgent: requestUa(req),
        });
        return reply.code(200).send({ incident: projectIncident(updated) });
      } catch (err) {
        if (handleIncidentError(reply, err)) return;
        throw err;
      }
    },
  );

  // ---------------------------------------------------------------------------
  // Phase 32.8C control plane — assignIncident
  //
  // POST /v1/ops/incidents/:id/assign
  // Body: { teamId, assigneeUserId }
  //
  // Sets the operator-owner for an incident. Permission-gated via
  // `requireOpsCapability` (ops permission + workspace member). Audited via
  // the platform audit log inside the service.
  // ---------------------------------------------------------------------------
  /**
   * CLOSURE PASS (2026-08-22) — THE ELIGIBLE-ASSIGNEE PICKER.
   *
   * The console had no way to discover who could be assigned, so the feature
   * was unreachable even though the capability and the write path existed.
   * This returns exactly the set the mutation below will accept: ACTIVE
   * members of THIS workspace, with unexpired access, who hold the
   * operational-action tier.
   *
   * Gated on `operations.assign` — the ability to see who you could hand work
   * to is the same decision as the ability to hand it to them.
   */
  app.get(
    "/v1/ops/assignable-operators",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const q = z.object({ teamId: z.string().uuid() }).parse(req.query ?? {});
      const actor = await requireOpsCapability(
        req,
        reply,
        q.teamId,
        "operations.assign",
      );
      if (!actor) return;
      const operators = await listAssignableOperators({ teamId: q.teamId });
      return reply.code(200).send({
        operators,
        // The caller's own id, so the UI can offer "assign to me" without a
        // second round trip or a client-side guess about who it is.
        selfUserId: actor.userId,
      });
    },
  );

  const AssignBody = TeamIdOnly.extend({
    /**
     * NULL means UNASSIGN. Modelled as a nullable field on the same route
     * rather than a separate endpoint, because assign / reassign / unassign
     * are one transition on one column: splitting them would give the same
     * state change two authorization paths to keep in step.
     */
    assigneeUserId: z.string().uuid().nullable(),
  });
  app.post(
    "/v1/ops/incidents/:id/assign",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const { id } = ParamsIncidentId.parse(req.params);
      const body = AssignBody.parse(req.body ?? {});
      const actor = await requireOpsCapability(req, reply, body.teamId, "operations.assign");
      if (!actor) return;
      if (await incidentClosedTo(id, body.teamId, actor.userId)) {
        return reply.code(404).send({ error: { code: "incident_not_found" } });
      }
      // CLOSURE PASS (2026-08-22) — ELIGIBILITY, not mere membership.
      //
      // This was `teamMember.findFirst({ teamId, userId })` with NO status
      // predicate, so a SUSPENDED or REVOKED member — or one whose temporary
      // access had expired — was assignable. The condition then looks owned
      // and is not, which is worse than unassigned: an unassigned condition
      // is visibly waiting, and one assigned to a departed colleague is
      // invisibly stuck.
      //
      // The check now runs the SAME resolver that powers the picker, so the
      // set the operator is shown and the set the server accepts cannot
      // drift. Cross-workspace assignment is refused by construction: the
      // resolver is scoped to `teamId`.
      //
      // Members re-audit B4 — the condition's evidence is part of the work: an
      // operator who cannot open `relatedEvidenceId` (restricted case) cannot
      // own it. The resolver is the one assignee authority.
      if (body.assigneeUserId !== null) {
        const condition = await prisma.operationalIncident.findFirst({
          where: { id, teamId: body.teamId },
          select: { relatedEvidenceId: true },
        });
        const eligible = await isAssignableOperator({
          teamId: body.teamId,
          userId: body.assigneeUserId,
          evidenceId: condition?.relatedEvidenceId ?? null,
        });
        if (!eligible) {
          return reply.code(400).send({
            error: "invalid_assignee",
            message:
              "Assignee must be an active member of this workspace who can act on operational work.",
          });
        }
      }
      try {
        const updated = await assignIncident({
          incidentId: id,
          teamId: body.teamId,
          assigneeUserId: body.assigneeUserId,
          actorUserId: actor.userId,
          ipAddress: requestIp(req),
          userAgent: requestUa(req),
        });
        return reply.code(200).send({ incident: projectIncident(updated) });
      } catch (err) {
        if (handleIncidentError(reply, err)) return;
        throw err;
      }
    },
  );

  // ---------------------------------------------------------------------------
  // Phase 32.8C FINAL-2 — Workflow Orchestration routes
  //
  //   GET   /v1/ops/workflows                     list
  //   GET   /v1/ops/workflows/:id                 single
  //   POST  /v1/ops/workflows/:id/assign          assign owner
  //   POST  /v1/ops/workflows/:id/start           transition → IN_PROGRESS
  //   POST  /v1/ops/workflows/:id/escalate        bump escalation level
  //   POST  /v1/ops/workflows/:id/mitigation      add mitigation note
  //   POST  /v1/ops/workflows/:id/resolve         transition → RESOLVED
  //   POST  /v1/ops/workflows/:id/suppress        transition → SUPPRESSED
  //   POST  /v1/ops/workflows/:id/reopen          re-open from RESOLVED/SUPPRESSED
  //   POST  /v1/ops/workflows/:id/schedule-retry  record retry intent (no execute)
  //
  //   GET   /v1/ops/causality/chains              list active chains
  //   GET   /v1/ops/causality/chains/:id          single chain
  //
  // All routes:
  //   - preHandler: requireAuth
  //   - workspace-scoped via teamId
  //   - mutating routes go through requireOpsCapability + audit log
  // ---------------------------------------------------------------------------

  const ParamsWorkflowId = z.object({ id: z.string().uuid() });
  // PHASE 12 — VERTICAL B. Every workflow mutation body now carries two
  // optional control fields on top of the workspace claim:
  //   * expectedVersion  — the `updatedAtUtc` the operator's board was
  //                        rendered from. A mismatch is a 409 with ZERO
  //                        mutation (stale board).
  //   * idempotencyKey   — durable dedup token. A retry with the same
  //                        key replays instead of re-applying.
  const TeamIdOnlyWorkflow = z.object({
    teamId: z.string().uuid(),
    expectedVersion: z.string().min(1).max(64).optional(),
    idempotencyKey: z.string().min(8).max(120).optional(),
  });
  const AssignWorkflowBody = TeamIdOnlyWorkflow.extend({
    assigneeUserId: z.string().uuid(),
  });
  const MitigationBody = TeamIdOnlyWorkflow.extend({
    note: z.string().min(1).max(400),
  });
  const ResolveWorkflowBody = TeamIdOnlyWorkflow.extend({
    note: z.string().min(1).max(400).optional(),
  });
  const ScheduleRetryBody = TeamIdOnlyWorkflow.extend({
    nextRetryAtUtc: z.string().datetime(),
  });

  function handleWorkflowError(reply: FastifyReply, err: unknown): boolean {
    const e = err as { code?: string };
    if (e?.code === "workflow_not_found") {
      reply.code(404).send({ error: { code: "workflow_not_found" } });
      return true;
    }
    if (e?.code === "invalid_transition") {
      reply.code(409).send({ error: { code: "invalid_transition" } });
      return true;
    }
    // PRO-P1C-02 — the writer's compare-and-set lost to a concurrent change.
    if (e?.code === "stale_workflow_state") {
      reply.code(409).send({ error: { code: "stale_workflow_state" } });
      return true;
    }
    // The in-write assignee re-check refused (a placement or access change
    // landed after the early check): the same answer the early check gives.
    if (e?.code === "invalid_assignee") {
      reply.code(400).send({
        error: "invalid_assignee",
        message: "Assignee must be a member of this workspace.",
      });
      return true;
    }
    return false;
  }

  // ---------------------------------------------------------------------------
  // PHASE 12 — VERTICAL B. Shared workflow-mutation composer.
  //
  // Every lifecycle route funnels through this one function AFTER its own
  // `requireOpsCapability` gate, so the composition order is identical
  // for all eight actions:
  //
  //   persisted-record workspace binding (done by the caller)
  //     → capability gate (done by the caller)
  //     → state-machine precondition
  //     → expectedVersion / stale-state rejection
  //     → durable idempotency replay
  //     → target-bound step-up for sensitive actions
  //     → ONE state writer (workflow.service.ts)
  //     → idempotency marker + server projection refresh
  //
  // Nothing succeeds before the state writer confirms. The response is
  // ALWAYS the freshly-read server projection, never an echo of the
  // request.
  // ---------------------------------------------------------------------------
  async function runWorkflowAction(input: {
    req: FastifyRequest;
    reply: FastifyReply;
    bound: BoundWorkflow;
    actorUserId: string;
    action: WorkflowActionKey;
    expectedVersion?: string;
    idempotencyKey?: string;
    apply: () => Promise<prismaPkg.OperationalWorkflow>;
  }) {
    const { req, reply, bound, action } = input;
    const teamId = bound.teamId;

    // 1. State-machine precondition. Rejecting here keeps the operator's
    //    board honest instead of letting the writer silently no-op.
    const stateReason = stateReasonFor(action, bound.workflow.status);
    if (stateReason) {
      return reply.code(409).send({
        error: {
          code: "invalid_transition",
          reason: stateReason,
          currentStatus: bound.workflow.status,
        },
      });
    }

    // 2. Optimistic concurrency.
    const version = assertWorkflowVersion(bound.workflow, input.expectedVersion);
    if (!version.ok) {
      return reply.code(409).send({
        error: {
          code: "stale_workflow_state",
          currentVersion: version.currentVersion,
          currentStatus: version.currentStatus,
        },
      });
    }

    const canAct = await resolveWorkflowActionCapability({
      teamId,
      userId: input.actorUserId,
    });

    const replayCurrent = async (recordedAtUtc: string) => {
      const current =
        (await prisma.operationalWorkflow.findFirst({
          where: { id: bound.workflow.id, teamId },
        })) ?? bound.workflow;
      return reply.code(200).send({
        workflow: projectWorkflowForPublic(current, canAct),
        applied: false,
        idempotentReplay: true,
        replayedAtUtc: recordedAtUtc,
      });
    };

    // 3. Durable idempotency replay — returns the CURRENT server state
    //    without re-applying. (A marker an older image stamped after its
    //    effect is still honoured here.)
    if (input.idempotencyKey) {
      const replay = await findWorkflowActionReplay({
        workflowId: bound.workflow.id,
        teamId,
        action,
        idempotencyKey: input.idempotencyKey,
      });
      if (replay) return replayCurrent(replay.recordedAtUtc);
    }

    // 4. Target-bound step-up for the sensitive closures.
    if (WORKFLOW_ACTIONS_REQUIRING_STEP_UP.has(action)) {
      const stepUp = await requireStepUpForSensitiveAction({
        req,
        reply,
        teamId,
        userId: input.actorUserId,
        purpose: "REVIEWER_OPS_ESCALATION_RESOLVE",
        resourceKind: "operational_workflow",
        resourceId: bound.workflow.id,
      });
      if (stepUp.sent) return;
    }

    // 5. PRO-P1-06 — RESERVE the key before the effect (unique index): of
    //    two concurrent requests with one key exactly one applies; the
    //    other replays.
    let markerId: string | null = null;
    if (input.idempotencyKey) {
      const reservation = await reserveWorkflowActionIdempotency({
        workflowId: bound.workflow.id,
        teamId,
        action,
        idempotencyKey: input.idempotencyKey,
        actorUserId: input.actorUserId,
        currentStatus: bound.workflow.status,
      });
      if (reservation.kind === "replay") return replayCurrent(reservation.recordedAtUtc);
      markerId = reservation.markerId;
    }

    // 6. ONE state writer (which re-checks the state machine and the
    //    version it read as a compare-and-set — PRO-P1C-02).
    let updated: prismaPkg.OperationalWorkflow;
    try {
      updated = await input.apply();
    } catch (err) {
      if (markerId) await releaseWorkflowActionIdempotency(markerId);
      if (handleWorkflowError(reply, err)) return;
      throw err;
    }
    if (markerId) await completeWorkflowActionIdempotency(markerId, updated.status);

    return reply.code(200).send({
      workflow: projectWorkflowForPublic(updated, canAct),
      applied: true,
      idempotentReplay: false,
    });
  }

  app.get(
    "/v1/ops/workflows",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const q = z
        .object({
          teamId: z.string().uuid(),
          // PRO-P1-04 — closed vocabularies: an unknown value is a 400, never
          // a Prisma enum error served as a 500.
          status: z.nativeEnum(prismaPkg.OperationalWorkflowStatus).optional(),
          workflowType: z.nativeEnum(prismaPkg.OperationalWorkflowType).optional(),
          limit: z.coerce.number().int().min(1).max(500).optional(),
        })
        .parse(req.query ?? {});
      const actor = await requireOpsActor(req, reply, q.teamId);
      if (!actor) return;
      const { listWorkflows } = await import(
        "../services/observability/workflow.service.js"
      );
      const rows = await listWorkflows({
        teamId: q.teamId,
        status: q.status,
        workflowType: q.workflowType,
        limit: q.limit,
        reach: workflowInReach(await viewerReachInWorkspace(q.teamId, actor.userId)),
      });
      // PHASE 12 — VERTICAL B. Action availability is resolved SERVER-side
      // once per request and stamped onto every row. The browser renders
      // this projection; it never derives availability from a role string.
      const canAct = await resolveWorkflowActionCapability({
        teamId: q.teamId,
        userId: actor.userId,
      });
      // PRO-P1C-01 — `canAct` is per action now; the list-level flag says
      // whether ANY action is open to the caller.
      const anyAction = anyWorkflowActionGranted(canAct);
      return reply.code(200).send({
        workflows: rows.map((r) => projectWorkflowForPublic(r, canAct)),
        canAct: anyAction,
        denialReason: anyAction ? null : "CAPABILITY_REQUIRED",
      });
    },
  );

  app.get(
    "/v1/ops/workflows/:id",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const { id } = ParamsWorkflowId.parse(req.params);
      const q = z
        .object({ teamId: z.string().uuid() })
        .parse(req.query ?? {});
      const actor = await requireOpsActor(req, reply, q.teamId);
      if (!actor) return;
      const { getWorkflow } = await import(
        "../services/observability/workflow.service.js"
      );
      const row = await getWorkflow({
        workflowId: id,
        teamId: q.teamId,
        reach: workflowInReach(await viewerReachInWorkspace(q.teamId, actor.userId)),
      });
      if (!row) {
        return reply
          .code(404)
          .send({ error: { code: "workflow_not_found" } });
      }
      const canAct = await resolveWorkflowActionCapability({
        teamId: q.teamId,
        userId: actor.userId,
      });
      // Bounded operator history for the detail drawer. Never projects
      // `metadataJson` (it carries generator + idempotency internals).
      const history = await prisma.operationalWorkflowEvent
        .findMany({
          where: { workflowId: row.id, teamId: q.teamId },
          orderBy: { occurredAtUtc: "desc" },
          take: 50,
          select: {
            id: true,
            eventType: true,
            actorUserId: true,
            fromStatus: true,
            toStatus: true,
            summary: true,
            occurredAtUtc: true,
          },
        })
        .catch(() => []);
      return reply.code(200).send({
        workflow: projectWorkflowForPublic(row, canAct),
        canAct: anyWorkflowActionGranted(canAct),
        denialReason: anyWorkflowActionGranted(canAct) ? null : "CAPABILITY_REQUIRED",
        history: history.map((h) => ({
          id: h.id,
          eventType: h.eventType,
          actorUserId: h.actorUserId,
          fromStatus: h.fromStatus,
          toStatus: h.toStatus,
          summary: h.summary,
          occurredAtUtc: h.occurredAtUtc.toISOString(),
        })),
      });
    },
  );

  app.post(
    "/v1/ops/workflows/:id/assign",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const { id } = ParamsWorkflowId.parse(req.params);
      const body = AssignWorkflowBody.parse(req.body ?? {});
      // PHASE 12 — VERTICAL B. The workspace is derived from the
      // PERSISTED workflow row. A client-declared teamId that does not
      // own the row resolves to the same 404 a non-existent workflow
      // resolves to (anti-enumeration), so `body.teamId` below is proven
      // equal to the persisted `workflow.teamId` before it gates anything.
      // Authorization FIRST: a non-member is told the workspace does not exist
      // before anything about the workflow is consulted, so the two 404s can
      // no longer be told apart to probe which workflow belongs to which team.
      const actor = await requireOpsCapability(req, reply, body.teamId, "operations.assign");
      if (!actor) return;
      const bound = await bindWorkflowWorkspace({
        workflowId: id,
        declaredTeamId: body.teamId,
        actorUserId: actor.userId,
      });
      if (!bound) {
        return reply.code(404).send({ error: { code: "workflow_not_found" } });
      }
      // The one assignee authority (members re-audit B4): ACTIVE, access not
      // expired, the Operations permission, placement on PRO/TEAM — and reach
      // to the workflow's case and evidence, as the bulk sweep already asks.
      // Asked here for the early answer, and again INSIDE the write below.
      const assigneeTarget = {
        teamId: bound.teamId,
        userId: body.assigneeUserId,
        evidenceId: bound.workflow.evidenceId,
        caseId: bound.workflow.caseId,
      };
      if (!(await isAssignableOperator(assigneeTarget))) {
        return reply.code(400).send({
          error: "invalid_assignee",
          message: "Assignee must be a member of this workspace.",
        });
      }
      return runWorkflowAction({
        req,
        reply,
        bound,
        actorUserId: actor.userId,
        action: "assign",
        expectedVersion: body.expectedVersion,
        idempotencyKey: body.idempotencyKey,
        apply: async () => {
          const { assignWorkflow } = await import(
            "../services/observability/workflow.service.js"
          );
          // B5 — the decision and the write are one transaction: the
          // placement the assignee relies on is share-locked until commit.
          return prisma.$transaction(async (tx) => {
            const txc = tx as unknown as typeof prisma;
            if (!(await isAssignableOperator(assigneeTarget, txc, { inTransaction: true }))) {
              throw Object.assign(new Error("invalid_assignee"), { code: "invalid_assignee" });
            }
            return assignWorkflow(
              {
                workflowId: id,
                teamId: bound.teamId,
                assigneeUserId: body.assigneeUserId,
                actorUserId: actor.userId,
                ipAddress: requestIp(req),
                userAgent: requestUa(req),
              },
              txc,
            );
          });
        },
      });
    },
  );

  app.post(
    "/v1/ops/workflows/:id/start",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const { id } = ParamsWorkflowId.parse(req.params);
      const body = TeamIdOnlyWorkflow.parse(req.body ?? {});
      // Authorization FIRST: a non-member is told the workspace does not exist
      // before anything about the workflow is consulted, so the two 404s can
      // no longer be told apart to probe which workflow belongs to which team.
      const actor = await requireOpsCapability(req, reply, body.teamId, "operations.acknowledge");
      if (!actor) return;
      const bound = await bindWorkflowWorkspace({
        workflowId: id,
        declaredTeamId: body.teamId,
        actorUserId: actor.userId,
      });
      if (!bound) {
        return reply.code(404).send({ error: { code: "workflow_not_found" } });
      }
      return runWorkflowAction({
        req,
        reply,
        bound,
        actorUserId: actor.userId,
        action: "start",
        expectedVersion: body.expectedVersion,
        idempotencyKey: body.idempotencyKey,
        apply: async () => {
          const { startWorkflow } = await import(
            "../services/observability/workflow.service.js"
          );
          return startWorkflow({
            workflowId: id,
            teamId: bound.teamId,
            actorUserId: actor.userId,
            ipAddress: requestIp(req),
            userAgent: requestUa(req),
          });
        },
      });
    },
  );

  app.post(
    "/v1/ops/workflows/:id/escalate",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const { id } = ParamsWorkflowId.parse(req.params);
      const body = TeamIdOnlyWorkflow.parse(req.body ?? {});
      // Authorization FIRST: a non-member is told the workspace does not exist
      // before anything about the workflow is consulted, so the two 404s can
      // no longer be told apart to probe which workflow belongs to which team.
      const actor = await requireOpsCapability(req, reply, body.teamId, "operations.assign");
      if (!actor) return;
      const bound = await bindWorkflowWorkspace({
        workflowId: id,
        declaredTeamId: body.teamId,
        actorUserId: actor.userId,
      });
      if (!bound) {
        return reply.code(404).send({ error: { code: "workflow_not_found" } });
      }
      return runWorkflowAction({
        req,
        reply,
        bound,
        actorUserId: actor.userId,
        action: "escalate",
        expectedVersion: body.expectedVersion,
        idempotencyKey: body.idempotencyKey,
        apply: async () => {
          const { escalateWorkflow } = await import(
            "../services/observability/workflow.service.js"
          );
          return escalateWorkflow({
            workflowId: id,
            teamId: bound.teamId,
            actorUserId: actor.userId,
            ipAddress: requestIp(req),
            userAgent: requestUa(req),
          });
        },
      });
    },
  );

  app.post(
    "/v1/ops/workflows/:id/mitigation",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const { id } = ParamsWorkflowId.parse(req.params);
      const body = MitigationBody.parse(req.body ?? {});
      // Authorization FIRST: a non-member is told the workspace does not exist
      // before anything about the workflow is consulted, so the two 404s can
      // no longer be told apart to probe which workflow belongs to which team.
      const actor = await requireOpsCapability(req, reply, body.teamId, "operations.acknowledge");
      if (!actor) return;
      const bound = await bindWorkflowWorkspace({
        workflowId: id,
        declaredTeamId: body.teamId,
        actorUserId: actor.userId,
      });
      if (!bound) {
        return reply.code(404).send({ error: { code: "workflow_not_found" } });
      }
      return runWorkflowAction({
        req,
        reply,
        bound,
        actorUserId: actor.userId,
        action: "mitigation",
        expectedVersion: body.expectedVersion,
        idempotencyKey: body.idempotencyKey,
        apply: async () => {
          const { addMitigation } = await import(
            "../services/observability/workflow.service.js"
          );
          return addMitigation({
            workflowId: id,
            teamId: bound.teamId,
            note: body.note,
            actorUserId: actor.userId,
            ipAddress: requestIp(req),
            userAgent: requestUa(req),
          });
        },
      });
    },
  );

  app.post(
    "/v1/ops/workflows/:id/resolve",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const { id } = ParamsWorkflowId.parse(req.params);
      const body = ResolveWorkflowBody.parse(req.body ?? {});
      // Authorization FIRST: a non-member is told the workspace does not exist
      // before anything about the workflow is consulted, so the two 404s can
      // no longer be told apart to probe which workflow belongs to which team.
      const actor = await requireOpsCapability(req, reply, body.teamId, "operations.resolve");
      if (!actor) return;
      const bound = await bindWorkflowWorkspace({
        workflowId: id,
        declaredTeamId: body.teamId,
        actorUserId: actor.userId,
      });
      if (!bound) {
        return reply.code(404).send({ error: { code: "workflow_not_found" } });
      }
      return runWorkflowAction({
        req,
        reply,
        bound,
        actorUserId: actor.userId,
        action: "resolve",
        expectedVersion: body.expectedVersion,
        idempotencyKey: body.idempotencyKey,
        apply: async () => {
          const { resolveWorkflow } = await import(
            "../services/observability/workflow.service.js"
          );
          return resolveWorkflow({
            workflowId: id,
            teamId: bound.teamId,
            note: body.note ?? null,
            actorUserId: actor.userId,
            ipAddress: requestIp(req),
            userAgent: requestUa(req),
          });
        },
      });
    },
  );

  app.post(
    "/v1/ops/workflows/:id/suppress",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const { id } = ParamsWorkflowId.parse(req.params);
      const body = TeamIdOnlyWorkflow.parse(req.body ?? {});
      // Authorization FIRST: a non-member is told the workspace does not exist
      // before anything about the workflow is consulted, so the two 404s can
      // no longer be told apart to probe which workflow belongs to which team.
      const actor = await requireOpsCapability(req, reply, body.teamId, "operations.suppress");
      if (!actor) return;
      const bound = await bindWorkflowWorkspace({
        workflowId: id,
        declaredTeamId: body.teamId,
        actorUserId: actor.userId,
      });
      if (!bound) {
        return reply.code(404).send({ error: { code: "workflow_not_found" } });
      }
      return runWorkflowAction({
        req,
        reply,
        bound,
        actorUserId: actor.userId,
        action: "suppress",
        expectedVersion: body.expectedVersion,
        idempotencyKey: body.idempotencyKey,
        apply: async () => {
          const { suppressWorkflow } = await import(
            "../services/observability/workflow.service.js"
          );
          return suppressWorkflow({
            workflowId: id,
            teamId: bound.teamId,
            actorUserId: actor.userId,
            ipAddress: requestIp(req),
            userAgent: requestUa(req),
          });
        },
      });
    },
  );

  app.post(
    "/v1/ops/workflows/:id/reopen",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const { id } = ParamsWorkflowId.parse(req.params);
      const body = TeamIdOnlyWorkflow.parse(req.body ?? {});
      // Authorization FIRST: a non-member is told the workspace does not exist
      // before anything about the workflow is consulted, so the two 404s can
      // no longer be told apart to probe which workflow belongs to which team.
      const actor = await requireOpsCapability(req, reply, body.teamId, "operations.resolve");
      if (!actor) return;
      const bound = await bindWorkflowWorkspace({
        workflowId: id,
        declaredTeamId: body.teamId,
        actorUserId: actor.userId,
      });
      if (!bound) {
        return reply.code(404).send({ error: { code: "workflow_not_found" } });
      }
      return runWorkflowAction({
        req,
        reply,
        bound,
        actorUserId: actor.userId,
        action: "reopen",
        expectedVersion: body.expectedVersion,
        idempotencyKey: body.idempotencyKey,
        apply: async () => {
          const { reopenWorkflow } = await import(
            "../services/observability/workflow.service.js"
          );
          return reopenWorkflow({
            workflowId: id,
            teamId: bound.teamId,
            actorUserId: actor.userId,
            ipAddress: requestIp(req),
            userAgent: requestUa(req),
          });
        },
      });
    },
  );

  app.post(
    "/v1/ops/workflows/:id/schedule-retry",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const { id } = ParamsWorkflowId.parse(req.params);
      const body = ScheduleRetryBody.parse(req.body ?? {});
      // Authorization FIRST: a non-member is told the workspace does not exist
      // before anything about the workflow is consulted, so the two 404s can
      // no longer be told apart to probe which workflow belongs to which team.
      const actor = await requireOpsCapability(req, reply, body.teamId, "operations.acknowledge");
      if (!actor) return;
      const bound = await bindWorkflowWorkspace({
        workflowId: id,
        declaredTeamId: body.teamId,
        actorUserId: actor.userId,
      });
      if (!bound) {
        return reply.code(404).send({ error: { code: "workflow_not_found" } });
      }
      return runWorkflowAction({
        req,
        reply,
        bound,
        actorUserId: actor.userId,
        action: "schedule-retry",
        expectedVersion: body.expectedVersion,
        idempotencyKey: body.idempotencyKey,
        apply: async () => {
          const { scheduleRetry } = await import(
            "../services/observability/workflow.service.js"
          );
          return scheduleRetry({
            workflowId: id,
            teamId: bound.teamId,
            nextRetryAtUtc: new Date(body.nextRetryAtUtc),
            actorUserId: actor.userId,
            ipAddress: requestIp(req),
            userAgent: requestUa(req),
          });
        },
      });
    },
  );

  // Causality chains — read-only endpoints.

  app.get(
    "/v1/ops/causality/chains",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const q = z
        .object({
          teamId: z.string().uuid(),
          limit: z.coerce.number().int().min(1).max(50).optional(),
        })
        .parse(req.query ?? {});
      const actor = await requireOpsActor(req, reply, q.teamId);
      if (!actor) return;
      const { listWorkspaceCausalityChains } = await import(
        "../services/dashboard/causality.service.js"
      );
      const chains = await listWorkspaceCausalityChains({
        teamId: q.teamId,
        limit: q.limit,
        hidden: (await viewerReachInWorkspace(q.teamId, actor.userId)).hidden,
      });
      return reply.code(200).send({ chains });
    },
  );

  app.get(
    "/v1/ops/causality/chains/:id",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const { id } = z
        .object({ id: z.string().uuid() })
        .parse(req.params);
      const q = z
        .object({ teamId: z.string().uuid() })
        .parse(req.query ?? {});
      const actor = await requireOpsActor(req, reply, q.teamId);
      if (!actor) return;
      const chain = await prisma.operationalCausalityChain.findFirst({
        where: { id, teamId: q.teamId },
      });
      const reach = await viewerReachInWorkspace(q.teamId, actor.userId);
      const { causalityChainInReach } = await import("../services/dashboard/causality.service.js");
      if (!chain || !causalityChainInReach(chain, reach.hidden)) {
        return reply
          .code(404)
          .send({ error: { code: "chain_not_found" } });
      }
      // PHASE 12 — VERTICAL B. Resolve the linked workflows SERVER-side
      // so the Command Center can render "why is this happening" with
      // real titles instead of raw UUID lists. Team-anchored; bounded to
      // 25 rows; never projects generator metadata.
      const linkedWorkflowIds = Array.isArray(chain.linkedWorkflowIds)
        ? (chain.linkedWorkflowIds as string[]).slice(0, 25)
        : [];
      const linkedWorkflows =
        linkedWorkflowIds.length > 0
          ? await prisma.operationalWorkflow
              .findMany({
                where: { AND: [{ id: { in: linkedWorkflowIds }, teamId: q.teamId }, workflowInReach(reach)] },
                select: {
                  id: true,
                  title: true,
                  status: true,
                  severity: true,
                  workflowType: true,
                },
                take: 25,
              })
              .catch(() => [])
          : [];
      return reply.code(200).send({
        chain: {
          id: chain.id,
          chainKey: chain.chainKey,
          title: chain.title,
          summary: chain.summary,
          rootCauseType: chain.rootCauseType,
          severity: chain.severity,
          status: chain.status,
          linkedIncidentIds: Array.isArray(chain.linkedIncidentIds)
            ? (chain.linkedIncidentIds as string[]).slice(0, 50)
            : [],
          linkedWorkflowIds,
          linkedCaseIds: Array.isArray(chain.linkedCaseIds)
            ? (chain.linkedCaseIds as string[]).slice(0, 50)
            : [],
          linkedEvidenceIds: Array.isArray(chain.linkedEvidenceIds)
            ? (chain.linkedEvidenceIds as string[]).slice(0, 50)
            : [],
          startAtUtc: chain.startAtUtc.toISOString(),
          lastSeenAtUtc: chain.lastSeenAtUtc.toISOString(),
          resolvedAtUtc: chain.resolvedAtUtc?.toISOString() ?? null,
        },
        linkedWorkflows,
      });
    },
  );

  // ---------------------------------------------------------------------------
  // Phase 32.8C FINAL-3 — Bulk Operational Actions
  //
  //   POST /v1/ops/bulk-actions      run a bulk action (workspace-scoped, audited)
  //   GET  /v1/ops/bulk-actions/:id  read run + items
  //
  // Every bulk action fans out to the underlying lifecycle service per
  // target — the bulk runner is NOT a permission bypass.
  // ---------------------------------------------------------------------------

  /**
   * ATTACH SLA POSTURE TO A PROJECTED CONDITION.
   *
   * ONE place, used by the list and the detail alike, so the queue and the
   * drawer can never disagree about whether something is late.
   *
   * The posture is read from the PERSISTED cycle, never recomputed from the
   * workspace's current policy. A condition with no cycle is reported as
   * UNTRACKED_LEGACY rather than measured against today's numbers — which is
   * the closure this route exists to carry: the previous derivation was
   * measured to flip an open condition from ON_TRACK to BREACHED when a
   * workspace tightened its policy, and to erase a real breach when it
   * loosened one.
   */
  function withSla<
    T extends { id: string; status: string },
  >(
    projected: T,
    cycles: Map<string, prismaPkg.OperationalIncidentSlaCycle>,
    now: Date,
  ): T & { sla: ReturnType<typeof projectIncidentSla> } {
    return {
      ...projected,
      sla: projectIncidentSla(
        projected.status,
        cycles.get(projected.id) ?? null,
        now,
      ),
    };
  }


  // ---------------------------------------------------------------------------
  // SAVED VIEWS
  //
  //   GET    /v1/ops/saved-views      the reader's own, plus the workspace's
  //   POST   /v1/ops/saved-views      save the current filters under a name
  //   DELETE /v1/ops/saved-views/:id  remove one the reader owns
  //
  // Gated on OPERATIONS_VIEW and nothing more. A saved view GRANTS nothing:
  // opening one issues the ordinary queue read under the reader's own
  // authority, so a view shared by an administrator shows a viewer exactly
  // what that viewer could already have filtered to by hand. Requiring a
  // mutation capability to save one would be gating a bookmark behind the
  // permission to change things.
  // ---------------------------------------------------------------------------

  /**
   * MAY THIS CALLER MANAGE SHARED VIEWS HERE?
   *
   * Resolved through the SAME canonical authority every other Operations
   * permission uses, so there is one place that decides and no route-local
   * role string, plan name or workspace label anywhere near this question.
   * Fails CLOSED: an authority that cannot be resolved is not a grant.
   */
  async function canManageSharedViews(
    teamId: string,
    userId: string,
  ): Promise<boolean> {
    const permitted = await evaluateMemberAccess({
      teamId,
      userId,
      permission: "operations.saved_views.manage" as never,
    })
      .then((d) => d.allowed === true)
      .catch(() => false);
    if (!permitted) return false;
    // AND the workspace capability: a "shared" view in a single-operator
    // workspace is shared with nobody, and the capability model withholds it
    // there. The permission alone let a solo owner create one.
    const resolved = await resolveMemberWorkspaceCapabilities({ userId, teamId }).catch(() => null);
    return resolved?.capabilities.OPERATIONS_SAVED_VIEWS_MANAGE === true;
  }

  /**
   * The canonical tenant audit record for a shared-view mutation.
   *
   * Only TEAM views are audited here. A PRIVATE view is one person's own
   * bookmark and auditing every rename of one would bury the shared-state
   * changes an access review is actually looking for — existing product
   * policy, deliberately not widened.
   *
   * `adminOverride` and `creatorUserId` are both recorded: an administrator
   * acting on somebody else's view does NOT become its author, and the
   * history has to say who made it and who changed it.
   */
  async function auditSharedView(input: {
    operation: "created" | "renamed" | "updated" | "deleted";
    teamId: string;
    actorUserId: string;
    savedViewId: string;
    creatorUserId: string;
    adminOverride: boolean;
    previousVisibility?: string;
    newVisibility?: string;
    changedFields?: string[];
    req: FastifyRequest;
  }): Promise<void> {
    await emitTenantAudit({
      action: `operations.saved_view.${input.operation}`,
      outcome: "success",
      sourceApp: "API",
      actorUserId: input.actorUserId,
      workspaceId: input.teamId,
      resourceType: "operations_saved_view",
      resourceId: input.savedViewId,
      metadata: {
        creatorUserId: input.creatorUserId,
        adminOverride: input.adminOverride,
        previousVisibility: input.previousVisibility ?? null,
        newVisibility: input.newVisibility ?? null,
        // FIELD NAMES ONLY. The stored query can name a colleague or a case
        // an operator is chasing, and an audit row is read by more people
        // than the view is.
        changedFields: input.changedFields ?? [],
        ipAddress: requestIp(input.req) ?? null,
        userAgent: requestUa(input.req) ?? null,
      },
    }).catch(() => {
      /* an audit sink outage must not undo an authorized, completed write */
    });
  }

  app.get(
    "/v1/ops/saved-views",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const q = z
        .object({ teamId: z.string().uuid() })
        .parse(req.query ?? {});
      const actor = await requireOpsCapability(req, reply, q.teamId, "operations.view");
      if (!actor) return;

      const views = await listOperationsSavedViews({
        teamId: q.teamId,
        userId: actor.userId,
      });
      return reply.code(200).send({ views });
    },
  );

  app.post(
    "/v1/ops/saved-views",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const body = z
        .object({
          teamId: z.string().uuid(),
          name: z.string().trim().min(1).max(120),
          description: z.string().trim().max(400).optional(),
          visibility: z.enum(["PRIVATE", "TEAM"]),
          pinned: z.boolean().optional(),
          // Validated against the SAME strict schema the queue's own
          // parameters define, so a view cannot express a filter the queue
          // could not apply — which would silently do something else when
          // the view was replayed.
          filter: OperationsSavedViewFilterSchema,
        })
        .parse(req.body ?? {});

      const actor = await requireOpsCapability(
        req,
        reply,
        body.teamId,
        "operations.view",
      );
      if (!actor) return;

      const created = await createOperationsSavedView({
        teamId: body.teamId,
        actorUserId: actor.userId,
        name: body.name,
        description: body.description ?? null,
        visibility: body.visibility,
        pinned: body.pinned ?? false,
        filter: body.filter,
        canManageShared: await canManageSharedViews(body.teamId, actor.userId),
      });

      if (!created.ok) {
        // Distinguishable answers: saving over your own view is not the same
        // problem as a workspace mismatch or a missing authority, and only
        // one of them the operator can fix by choosing another name.
        const status =
          created.reason === "duplicate_name"
            ? 409
            : created.reason === "not_permitted"
              ? 403
              : 400;
        return reply.code(status).send({ error: { code: created.reason } });
      }
      if (created.view.visibility === "TEAM") {
        await auditSharedView({
          operation: "created",
          teamId: body.teamId,
          actorUserId: actor.userId,
          savedViewId: created.view.id,
          creatorUserId: actor.userId,
          adminOverride: false,
          newVisibility: "TEAM",
          req,
        });
      }
      return reply.code(201).send({ view: created.view });
    },
  );

  /**
   * PATCH /v1/ops/saved-views/:id
   *
   * Rename, re-scope or re-filter a view the caller owns.
   *
   * `expectedUpdatedAt` is REQUIRED. Without it two operators editing one
   * shared view produce a silent lost update: both saves succeed and the
   * first person's change is gone with no error anywhere. A stale token
   * answers 409 so the caller can re-read and decide, which is the only
   * outcome that does not quietly destroy somebody's work.
   */
  app.patch(
    "/v1/ops/saved-views/:id",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const { id } = ParamsIncidentId.parse(req.params);
      const body = z
        .object({
          teamId: z.string().uuid(),
          expectedUpdatedAt: z.string().datetime(),
          name: z.string().trim().min(1).max(120).optional(),
          description: z.string().trim().max(400).nullable().optional(),
          visibility: z.enum(["PRIVATE", "TEAM"]).optional(),
          filter: OperationsSavedViewFilterSchema.optional(),
        })
        .parse(req.body ?? {});

      const actor = await requireOpsCapability(
        req,
        reply,
        body.teamId,
        "operations.view",
      );
      if (!actor) return;

      const updated = await updateOperationsSavedView({
        teamId: body.teamId,
        actorUserId: actor.userId,
        id,
        expectedUpdatedAt: body.expectedUpdatedAt,
        ...(body.name !== undefined ? { name: body.name } : {}),
        ...(body.description !== undefined
          ? { description: body.description }
          : {}),
        ...(body.visibility !== undefined ? { visibility: body.visibility } : {}),
        ...(body.filter !== undefined ? { filter: body.filter } : {}),
        canManageShared: await canManageSharedViews(body.teamId, actor.userId),
      });

      if (!updated.ok) {
        const status =
          updated.reason === "not_found"
            ? 404
            : updated.reason === "not_permitted"
              ? 403
              : updated.reason === "conflict" || updated.reason === "duplicate_name"
                ? 409
                : 400;
        return reply.code(status).send({ error: { code: updated.reason } });
      }

      // Audited when the view IS or WAS shared: converting one out of TEAM is
      // as much a change to shared state as changing one inside it.
      if (
        updated.view.visibility === "TEAM" ||
        updated.previousVisibility === "TEAM"
      ) {
        await auditSharedView({
          operation: body.name !== undefined ? "renamed" : "updated",
          teamId: body.teamId,
          actorUserId: actor.userId,
          savedViewId: updated.view.id,
          creatorUserId: updated.creatorUserId,
          adminOverride: updated.adminOverride,
          previousVisibility: updated.previousVisibility,
          newVisibility: updated.view.visibility,
          changedFields: [
            ...(body.name !== undefined ? ["name"] : []),
            ...(body.description !== undefined ? ["description"] : []),
            ...(body.visibility !== undefined ? ["visibility"] : []),
            ...(body.filter !== undefined ? ["filter"] : []),
          ],
          req,
        });
      }
      return reply.code(200).send({ view: updated.view });
    },
  );

  app.delete(
    "/v1/ops/saved-views/:id",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const { id } = ParamsIncidentId.parse(req.params);
      const q = z
        .object({ teamId: z.string().uuid() })
        .parse(req.query ?? {});
      const actor = await requireOpsCapability(req, reply, q.teamId, "operations.view");
      if (!actor) return;

      const removed = await deleteOperationsSavedView({
        teamId: q.teamId,
        actorUserId: actor.userId,
        id,
        canManageShared: await canManageSharedViews(q.teamId, actor.userId),
      });

      if (!removed.ok) {
        // 404 for a PRIVATE view that is not the caller's, or an id that is
        // not in this workspace: confirming existence is already more than a
        // caller who cannot act on it should learn.
        //
        // 403 for a TEAM view they can SEE but may not manage — its
        // existence is not a secret, so the honest answer is the authority.
        return removed.reason === "not_permitted"
          ? reply.code(403).send({ error: { code: "not_permitted" } })
          : reply.code(404).send({ error: { code: "saved_view_not_found" } });
      }

      if (removed.visibility === "TEAM") {
        await auditSharedView({
          operation: "deleted",
          teamId: q.teamId,
          actorUserId: actor.userId,
          savedViewId: id,
          creatorUserId: removed.creatorUserId,
          adminOverride: removed.adminOverride,
          previousVisibility: "TEAM",
          req,
        });
      }
      return reply.code(204).send();
    },
  );


  const BulkActionBody = z.object({
    teamId: z.string().uuid(),
    actionType: z.enum([
      "BULK_ASSIGN_WORKFLOWS",
      "BULK_ESCALATE_WORKFLOWS",
      "BULK_SUPPRESS_INCIDENTS",
      "BULK_RESOLVE_WORKFLOWS",
      "BULK_SCHEDULE_RETRY",
      "BULK_ACKNOWLEDGE_INCIDENTS",
      "BULK_ASSIGN_INCIDENTS",
      "BULK_ADD_MITIGATION",
      "BULK_DISMISS_RECOMMENDATIONS",
    ]),
    targetIds: z.array(z.string().uuid()).min(1).max(200),
    note: z.string().min(1).max(400).optional(),
    assigneeUserId: z.string().uuid().optional(),
    nextRetryAtUtc: z.string().datetime().optional(),
    // PHASE 12 — VERTICAL B. Durable dedup token. A retry with the same
    // key returns the ORIGINAL run instead of fanning out a second time.
    idempotencyKey: z.string().min(8).max(120).optional(),
  });

  /**
   * PHASE 4B — bulk action type -> the permission its single-item equivalent
   * requires. TOTAL over the `actionType` enum above; TypeScript will not
   * compile a new action type into that enum without an entry here, which is
   * the point: an unmapped bulk action is an unauthorized one.
   */
  const BULK_ACTION_PERMISSION: Record<
    z.infer<typeof BulkActionBody>["actionType"],
    | "operations.acknowledge"
    | "operations.assign"
    | "operations.resolve"
    | "operations.suppress"
  > = {
    BULK_ASSIGN_WORKFLOWS: "operations.assign",
    BULK_ESCALATE_WORKFLOWS: "operations.assign",
    BULK_SUPPRESS_INCIDENTS: "operations.suppress",
    BULK_RESOLVE_WORKFLOWS: "operations.resolve",
    BULK_SCHEDULE_RETRY: "operations.acknowledge",
    BULK_ACKNOWLEDGE_INCIDENTS: "operations.acknowledge",
    // The SAME permission one row's assignment requires. A bulk sweep is a
    // fan-out, never a larger authority than its single-item equivalent.
    BULK_ASSIGN_INCIDENTS: "operations.assign",
    BULK_ADD_MITIGATION: "operations.acknowledge",
    BULK_DISMISS_RECOMMENDATIONS: "operations.acknowledge",
  };

  /**
   * PHASE 12 — VERTICAL B. Bounded per-item projection so the operator
   * sees exactly which target succeeded, was skipped, or failed — never
   * one global "bulk action failed" banner.
   */
  function projectBulkItem(item: prismaPkg.BulkOperationalActionItem) {
    return {
      id: item.id,
      targetType: item.targetType,
      targetId: item.targetId,
      status: item.status,
      errorCode: item.errorCode,
      completedAtUtc: item.completedAtUtc?.toISOString() ?? null,
    };
  }

  app.post(
    "/v1/ops/bulk-actions",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const body = BulkActionBody.parse(req.body ?? {});
      // PHASE 4B / D29 — the bulk gate is the SAME gate as the single-item
      // action it fans out into.
      //
      // A blanket "may run bulk actions" permission would be a hole through
      // every one of them: an operator authorized to acknowledge could
      // suppress 200 conditions at once by routing through this endpoint.
      // The action type therefore selects its own permission, from the same
      // table the single-item routes use.
      const actor = await requireOpsCapability(
        req,
        reply,
        body.teamId,
        BULK_ACTION_PERMISSION[body.actionType],
      );
      if (!actor) return;

      // PRO-P1-05 — a reviewer routing recommendation is a REVIEW-domain
      // record (who should review what). Operations links to it and does not
      // acquire the right to change it: dismissing one needs the review
      // domain's own assignment authority — the `review.assign` permission
      // and the plan's REVIEW_ASSIGNMENTS capability, exactly what the
      // reviewer-ops assignment routes require.
      if (body.actionType === "BULK_DISMISS_RECOMMENDATIONS") {
        const reviewer = await requireDomainActionOnOpsSurface(req, reply, body.teamId, "review.assign");
        if (!reviewer) return;
        const { workspaceIncludesReviewCapability } = await import("../services/billing-enforcement.service.js");
        if (!(await workspaceIncludesReviewCapability(body.teamId, "REVIEW_ASSIGNMENTS"))) {
          return reply.code(403).send({
            error: {
              code: "ENTITLEMENT_REQUIRED",
              reason: "reviewer_operations_not_included",
              entitlement: "REVIEW_ASSIGNMENTS",
              requestId: req.id,
            },
          });
        }
      }

      // OPS-030 — refused before any item runs: a bulk "Stop notifying" with
      // no reason would otherwise record N item failures for one omission.
      if (body.actionType === "BULK_SUPPRESS_INCIDENTS" && (body.note ?? "").trim().length < 3) {
        return reply.code(400).send({ error: { code: "SUPPRESSION_REASON_REQUIRED" } });
      }

      // 1. Durable idempotency replay — the key is reserved on the run row
      //    (PRO-P1-06: `idempotency_token`, unique, written BEFORE any item
      //    runs) and, for runs an older image wrote, stamped on resultJson,
      //    so a retry reads back the original outcome instead of re-fanning
      //    out.
      const bulkIdempotencyToken = body.idempotencyKey
        ? `${body.actionType}:${body.idempotencyKey}`.slice(0, 200)
        : null;
      const replayRun = async (prior: prismaPkg.BulkOperationalActionRun) => {
        const priorItems = await prisma.bulkOperationalActionItem
          .findMany({
            where: { runId: prior.id },
            orderBy: { createdAt: "asc" },
            take: 500,
          })
          .catch(() => []);
        return reply.code(200).send({
          run: {
            runId: prior.id,
            status: prior.status,
            ...(prior.resultJson as Record<string, unknown> | null),
          },
          items: priorItems.map(projectBulkItem),
          idempotentReplay: true,
        });
      };
      if (body.idempotencyKey) {
        const prior = await prisma.bulkOperationalActionRun
          .findFirst({
            where: {
              teamId: body.teamId,
              actionType: body.actionType,
              OR: [
                { idempotencyToken: bulkIdempotencyToken },
                {
                  resultJson: {
                    path: ["opsIdempotencyKey"],
                    equals: body.idempotencyKey,
                  },
                },
              ],
            },
            orderBy: { createdAt: "desc" },
          })
          .catch(() => null);
        if (prior) return replayRun(prior);
      }

      // 1b. Assignee eligibility, checked ONCE before the fan-out.
      //
      //     The SAME resolver the single-item route and the operator picker
      //     use, so the set shown, the set one row accepts and the set a
      //     sweep accepts cannot drift. Cross-workspace assignment is
      //     refused by construction — the resolver is scoped to `teamId`.
      //
      //     Checked BEFORE the run is created rather than per item, because
      //     an ineligible assignee fails identically for all 200 targets:
      //     fanning out to record 200 copies of one answer would leave the
      //     operator reading a per-item failure list to learn a single fact.
      if (body.actionType === "BULK_ASSIGN_INCIDENTS") {
        // A bulk assign with no assignee is refused rather than read as an
        // unassign. Bulk-unassigning 200 conditions is a deliberate act, and
        // a missing field is not a plausible way to express it.
        if (body.assigneeUserId === undefined) {
          return reply.code(400).send({
            error: "assignee_required",
            message: "Choose who should own these conditions.",
          });
        }
        const eligible = await isAssignableOperator({
          teamId: body.teamId,
          userId: body.assigneeUserId,
        });
        if (!eligible) {
          return reply.code(400).send({
            error: "invalid_assignee",
            message:
              "Assignee must be an active member of this workspace who can act on operational work.",
          });
        }
      }
      // Members audit defect 2 — a workflow sweep is assignment too, and was
      // not pre-checked at all: the runner checked only an ACTIVE membership
      // row. The same resolver as the single-item workflow route answers the
      // same refusal here; the runner then decides each target (reach to the
      // workflow's case / evidence) through the one assignee authority.
      if (body.actionType === "BULK_ASSIGN_WORKFLOWS") {
        if (!body.assigneeUserId) {
          return reply.code(400).send({
            error: "assignee_required",
            message: "Choose who should own these conditions.",
          });
        }
        if (!(await isAssignableOperator({ teamId: body.teamId, userId: body.assigneeUserId }))) {
          return reply.code(400).send({
            error: "invalid_assignee",
            message: "Assignee must be a member of this workspace.",
          });
        }
      }

      // 2. Target-bound step-up. A bulk fan-out mutates many operator
      //    records at once, so the actor re-proves before the runner
      //    touches anything.
      const stepUp = await requireStepUpForSensitiveAction({
        req,
        reply,
        teamId: body.teamId,
        userId: actor.userId,
        purpose: "REVIEWER_OPS_BULK_ACTION",
        resourceKind: "workspace",
        resourceId: body.teamId,
      });
      if (stepUp.sent) return;

      const { runBulkAction, BulkIdempotencyReplay } = await import(
        "../services/dashboard/bulk-actions.service.js"
      );
      let result: Awaited<ReturnType<typeof runBulkAction>>;
      try {
        result = await runBulkAction({
          teamId: body.teamId,
          actionType: body.actionType,
          targetIds: body.targetIds,
          note: body.note ?? null,
          assigneeUserId: body.assigneeUserId ?? null,
          nextRetryAtUtc: body.nextRetryAtUtc ?? null,
          actorUserId: actor.userId,
          ipAddress: requestIp(req),
          userAgent: requestUa(req),
          idempotencyToken: bulkIdempotencyToken,
        });
      } catch (err) {
        // PRO-P1-06 — a concurrent request reserved the same key first: this
        // one ran nothing and answers that run (possibly still RUNNING).
        if (err instanceof BulkIdempotencyReplay) {
          const prior = await prisma.bulkOperationalActionRun.findUnique({ where: { id: err.runId } });
          if (prior) return replayRun(prior);
        }
        throw err;
      }

      // 3. Stamp the idempotency marker onto the persisted run.
      if (body.idempotencyKey) {
        await prisma.bulkOperationalActionRun
          .update({
            where: { id: result.runId },
            data: {
              resultJson: {
                total: result.total,
                succeeded: result.succeeded,
                failed: result.failed,
                skipped: result.skipped,
                opsIdempotencyKey: body.idempotencyKey,
              },
            },
          })
          .catch(() => undefined);
      }

      // 4. Per-item outcome so the UI can render which rows moved.
      const items = await prisma.bulkOperationalActionItem
        .findMany({
          where: { runId: result.runId },
          orderBy: { createdAt: "asc" },
          take: 500,
        })
        .catch(() => []);
      return reply.code(200).send({
        run: result,
        items: items.map(projectBulkItem),
        idempotentReplay: false,
      });
    },
  );

  app.get(
    "/v1/ops/bulk-actions/:id",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const { id } = z
        .object({ id: z.string().uuid() })
        .parse(req.params);
      const q = z
        .object({ teamId: z.string().uuid() })
        .parse(req.query ?? {});
      const actor = await requireOpsActor(req, reply, q.teamId);
      if (!actor) return;
      const { getBulkActionRun } = await import(
        "../services/dashboard/bulk-actions.service.js"
      );
      const { run, items } = await getBulkActionRun({
        runId: id,
        teamId: q.teamId,
      });
      if (!run) {
        return reply
          .code(404)
          .send({ error: { code: "run_not_found" } });
      }
      // Bounded projection — `targetIdsJson` is echoed back but the
      // internal idempotency marker is stripped from resultJson.
      const resultJson = (run.resultJson ?? null) as Record<
        string,
        unknown
      > | null;
      const safeResult = resultJson
        ? Object.fromEntries(
            Object.entries(resultJson).filter(
              ([k]) => k !== "opsIdempotencyKey",
            ),
          )
        : null;
      return reply.code(200).send({
        run: {
          id: run.id,
          teamId: run.teamId,
          actionType: run.actionType,
          status: run.status,
          requestedByUserId: run.requestedByUserId,
          noteText: run.noteText,
          result: safeResult,
          createdAtUtc: run.createdAt.toISOString(),
          completedAtUtc: run.completedAtUtc?.toISOString() ?? null,
        },
        // An item naming a condition or workflow closed to the reader is not
        // listed (PRO-P1-01): its target is that record's row.
        items: (await bulkItemsInReach(items, q.teamId, actor.userId)).map(projectBulkItem),
      });
    },
  );

  // ---------------------------------------------------------------------------
  // Phase 31.8 — Media intelligence operations actions.
  //
  // Two operator-triggered endpoints for the /ops/media-graph UI:
  //
  //   POST /v1/ops/media-intelligence/runs/:runId/retry
  //     → requeues a single failed BullMQ job onto the
  //       media-intelligence queue. Bounded auth. Idempotent: the
  //       job id is deterministic per (kind, evidenceId) so a
  //       repeat retry collapses.
  //
  //   POST /v1/ops/media-intelligence/dlq/replay
  //     → walks the queue's `failed` state and requeues up to
  //       `maxJobs` (capped at 200) entries. Never throws — returns
  //       a bounded summary the UI can render.
  //
  // Hard rules:
  //   - Both routes require Ops actor + the access-review.action
  //     permission (canonical "operator can take corrective action").
  //   - NEVER mutates job payloads or original evidence bytes.
  //   - NEVER exposes storage internals — payloads are evidenceId +
  //     kind only.
  //   - Bounded response shape — no Redis internals leak through.
  // ---------------------------------------------------------------------------

  // ---------------------------------------------------------------------------
  // GET /v1/ops/media-intelligence/runs — THE RECORDS THE TWO ACTIONS ACT ON.
  //
  // ADM-P2-005. Retry and Dismiss both name a run, and this console listed no
  // run. The only way to retry a failed job was to type its id into a free-text
  // field, reconstructed from an evidence id obtained somewhere else or read
  // out of the logs — while the page rendered a "Failed runs" counter it could
  // not expand. An action that names a record needs a way to choose that
  // record.
  //
  // BOTH IDENTIFIERS, ON THE ROW. `POST .../runs/:runId/retry` takes the BullMQ
  // JOB id and `POST .../runs/:runId/dismiss` takes the `media_intelligence_runs`
  // ROW uuid — the same path segment name, two namespaces. Today both derive
  // from the row (`buildCanonicalJobId` makes the job id `mi-run-<runId>`), but
  // "they happen to agree" is not something a UI should depend on: the row
  // carries both, spelled out, so neither control can be handed the other's
  // identifier. The page's old validation message named the RETIRED
  // `mi-<kind>-<evidenceId>` form, which is what happens when an id shape lives
  // in copy.
  //
  // TENANT_SCOPE_EXCEPTION: platform_admin_global. The media-intelligence queue
  // is one global queue and this console is the platform's view of it — the
  // counters above it are the process-global registry. The listing is therefore
  // cross-tenant and gated by the platform gate, exactly as the metrics it sits
  // beneath are. Each row NAMES its workspace so the operator can see whose
  // work they are looking at, and so the dismiss control can send that
  // workspace rather than the operator's own.
  // ---------------------------------------------------------------------------
  const RunListQuery = z.object({
    status: z
      .enum(["PENDING", "PROCESSING", "COMPLETED", "FAILED", "DISMISSED"])
      .optional(),
    limit: z.coerce.number().int().min(1).max(100).optional().default(25),
  });

  app.get(
    "/v1/ops/media-intelligence/runs",
    { preHandler: requirePlatformAdmin },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const parsed = RunListQuery.safeParse(req.query ?? {});
      if (!parsed.success) {
        return reply.code(400).send({
          error: {
            code: "INVALID_QUERY",
            message: "Query parameters invalid.",
            requestId: req.id,
          },
        });
      }
      const q = parsed.data;
      const rows = await prisma.mediaIntelligenceRun.findMany({
        where: q.status ? { status: q.status } : undefined,
        orderBy: { updatedAtUtc: "desc" },
        take: q.limit,
        select: {
          id: true,
          teamId: true,
          evidenceId: true,
          kind: true,
          status: true,
          attemptCount: true,
          lastError: true,
          createdAtUtc: true,
          updatedAtUtc: true,
          completedAtUtc: true,
        },
      });
      return reply.code(200).send({
        scope: "PLATFORM",
        // `total` is deliberately absent. A count over a table this console
        // pages through would be a second, slower query whose answer is stale
        // by the time it renders; `hasMore` says the one thing the operator
        // needs, which is whether they are looking at everything.
        limit: q.limit,
        hasMore: rows.length === q.limit,
        runs: rows.map((r) => ({
          runId: r.id,
          // Spelled out rather than left for the client to build. The prefix
          // is owned by the queue registry, not by a page.
          jobId: buildCanonicalJobId({ jobIdPrefix: "mi-run" }, r.id),
          teamId: r.teamId,
          evidenceId: r.evidenceId,
          kind: r.kind,
          status: r.status,
          attemptCount: r.attemptCount,
          // Bounded. The column allows 400 characters of provider text and an
          // operator needs the shape of the failure, not a stack trace.
          lastError: r.lastError ? r.lastError.slice(0, 200) : null,
          createdAtUtc: r.createdAtUtc.toISOString(),
          updatedAtUtc: r.updatedAtUtc.toISOString(),
          completedAtUtc: r.completedAtUtc?.toISOString() ?? null,
        })),
      });
    },
  );

  const RetryRunParams = z.object({ runId: z.string().min(1).max(120) });
  const RetryRunBody = z.object({ teamId: z.string().uuid() }).strict();
  const ReplayDlqBody = z
    .object({
      teamId: z.string().uuid(),
      maxJobs: z.number().int().min(1).max(200).optional(),
    })
    .strict();

  app.post(
    "/v1/ops/media-intelligence/runs/:runId/retry",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const { runId } = RetryRunParams.parse(req.params);
      const body = RetryRunBody.parse(req.body ?? {});
      // Same correction as the DLQ replay below: `retryMediaIntelligenceJob`
      // takes only a job id and re-queues it from the global queue, with no
      // check that the job belongs to the workspace whose permission was used
      // to authorize the call. Platform authority for a platform action.
      const actor = await requirePlatformOpsActor(req, reply, body.teamId);
      if (!actor) return;
      /*
       * OA-39 — A REQUEUE IS RECORDED BEFORE IT HAPPENS.
       *
       * Retry wrote no audit row at all. A queue action cannot share a
       * database transaction, so the order is what gives the guarantee: the
       * record of the request is written first, and if it cannot be written
       * the job is not requeued. What the queue then answered is a second row.
       */
      try {
        await emitPlatformAudit({
          action: "operations.media_intelligence_job.retry_requested",
          outcome: "success",
          sourceApp: "API",
          actorUserId: actor.userId,
          actorAuthority: "PLATFORM_OPS",
          resourceType: "media_intelligence_job",
          resourceId: runId,
          requestedState: "REQUEUED",
          correlationId: req.id,
          metadata: { auditScopeWorkspaceId: body.teamId },
        });
      } catch (err) {
        req.log.error({ err, jobId: runId }, "ops.media_intelligence_retry_audit_write_failed");
        return reply.code(503).send({
          error: {
            code: "AUDIT_RECORD_UNAVAILABLE",
            message: "The job was not requeued because the request could not be recorded. Try again.",
          },
        });
      }
      const { retryMediaIntelligenceJob } = await import(
        "../queue/media-intelligence-queue.js"
      );
      const result = await retryMediaIntelligenceJob(runId);
      // The outcome, on the same trail. Best-effort and said so: the request
      // row above already stands, and the response carries the same outcome.
      void emitPlatformAudit({
        action: "operations.media_intelligence_job.retry",
        outcome: result.ok ? "success" : "error",
        sourceApp: "API",
        actorUserId: actor.userId,
        actorAuthority: "PLATFORM_OPS",
        resourceType: "media_intelligence_job",
        resourceId: runId,
        requestedState: "REQUEUED",
        resultingState: result.ok ? "REQUEUED" : "NOT_REQUEUED",
        correlationId: req.id,
        metadata: {
          auditScopeWorkspaceId: body.teamId,
          ...(result.ok ? {} : { refusal: String(result.reason).slice(0, 80) }),
        },
      }).catch(() => null);
      if (!result.ok) {
        // Bounded reason codes for the UI. NEVER surfaces stack
        // traces or Redis-side internals.
        const code = result.reason.startsWith("job_not_found")
          ? "job_not_found"
          : result.reason.startsWith("job_not_failed")
            ? "job_not_failed"
            : "queue_unavailable";
        return reply.code(code === "job_not_found" ? 404 : 503).send({
          error: { code, detail: result.reason },
        });
      }
      return reply.code(200).send({ runId, retried: true });
    },
  );

  // ---------------------------------------------------------------------------
  // PHASE 13 §4 (2026-08-17) — operator dismissal of a media-intelligence run.
  //
  // `DISMISSED` has been a member of the run status vocabulary, and
  // `dismissRun` its only writer, with nothing able to call it. Two shipped
  // surfaces already assumed otherwise: the media-graph ops console renders a
  // "Run dismissed (operator)" counter tile over
  // `media_intelligence_run_dismissed_total`, which no code path could ever
  // increment, and the media-intelligence processor's own comment tells
  // operations that a run left PENDING by an unshipped processor arm can be
  // "dismissed manually". This is the route that makes both true.
  //
  // NOTE ON THE IDENTIFIER, which differs from its sibling above: the retry
  // route's `:runId` is a BullMQ JOB id (`mi-<kind>-<evidenceId>`), because it
  // acts on the queue. This one acts on the `media_intelligence_runs` ROW, so it
  // takes that row's UUID. Same segment name, different namespace — hence the
  // separate, stricter schema rather than reuse of `RetryRunParams`.
  //
  // `dismissRun` is idempotent and tenant-scoped in its own WHERE clause
  // (`id = ? AND team_id = ? AND status IN ('PENDING','FAILED','PROCESSING')`),
  // so a terminal run is untouched and a run belonging to another workspace
  // matches nothing even before the authorization below is considered.
  // ---------------------------------------------------------------------------
  const DismissRunParams = z.object({ runId: z.string().uuid() });
  const DismissRunBody = z
    .object({ teamId: z.string().uuid(), reason: z.string().max(200).optional() })
    .strict();

  app.post(
    "/v1/ops/media-intelligence/runs/:runId/dismiss",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const { runId } = DismissRunParams.parse(req.params);
      const body = DismissRunBody.parse(req.body ?? {});
      /*
       * OA-39 — TWO AUTHORITIES, EACH EXPLICIT.
       *
       * The run list is the PLATFORM's (cross-tenant, platform gate), but this
       * route asked for membership of the run's own workspace, which a platform
       * operator does not hold — so Dismiss answered 404 on every row the
       * console listed. The tenant check is NOT removed or bypassed:
       *
       *   - a member of the run's workspace holding `intelligence.run` still
       *     dismisses through that permission, exactly as before;
       *   - a platform administrator on a currently verified session (second
       *     factor within 30 minutes) dismisses under PLATFORM authority, and
       *     only the run that is really in the workspace they named: the row
       *     is read and its owner compared before anything is written.
       *
       * Nobody else reaches the write, and the audit says which authority acted.
       */
      const callerId = getAuthUserId(req);
      let actor: { userId: string } | null = null;
      let authority: "PLATFORM_OPS" | null = null;
      const platformDecision = await resolvePlatformAdmin(callerId);
      if (platformDecision.allowed) {
        const verification = await resolveRequestPlatformVerification(req);
        if (verification.state === "verified") {
          const target = await prisma.mediaIntelligenceRun.findUnique({
            where: { id: runId },
            select: { teamId: true },
          });
          if (!target || target.teamId !== body.teamId) {
            // Same single code as below: absent, elsewhere or terminal.
            return reply.code(409).send({ error: { code: "run_not_dismissable" } });
          }
          markPlatformAdminContext(req);
          actor = { userId: callerId };
          authority = "PLATFORM_OPS";
        } else {
          const member = await prisma.teamMember.findUnique({
            where: { teamId_userId: { teamId: body.teamId, userId: callerId } },
            select: { id: true },
          });
          if (!member) {
            // Platform authority without a currently verified session: the
            // distinct refusal the console answers by offering verification.
            const refusal = platformVerificationRefusal(verification);
            return reply.code(403).send({
              error: {
                code: "permission_denied",
                reason: refusal.reason,
                message: refusal.message,
                details: refusal.details,
              },
            });
          }
        }
      }
      if (!actor) {
        actor = await requireDomainActionOnOpsSurface(req, reply, body.teamId, "intelligence.run");
        if (!actor) return;
      }
      const dismissedBy = actor;
      const { dismissRun } = await import(
        "@proovra/shared-runtime/media-intelligence"
      );
      /*
       * The dismissal and its audit record commit TOGETHER. The record used to
       * be `void … .catch(() => null)`: a dismissal could stand with nothing
       * saying who did it. If the record cannot be written now, the run is not
       * dismissed and the caller is told.
       */
      let result: { ok: boolean };
      try {
        result = await prisma.$transaction(async (tx) => {
          // Registry-default shared-runtime function: pass the client explicitly.
          const moved = await dismissRun(runId, body.teamId, tx as never);
          if (!moved.ok) return moved;
          await emitTenantAudit(
            {
              action: "operations.media_intelligence_run.dismissed",
              outcome: "success",
              sourceApp: "API",
              actorUserId: dismissedBy.userId,
              actorAuthority: authority,
              workspaceId: body.teamId,
              resourceType: "media_intelligence_run",
              resourceId: runId,
              requestedState: "DISMISSED",
              resultingState: "DISMISSED",
              reasonCode: "operator_dismissed",
              correlationId: req.id,
              metadata: { reason: body.reason ?? null, authority: authority ?? "WORKSPACE_PERMISSION" },
            },
            tx as never,
          );
          return moved;
        });
      } catch (err) {
        req.log.error({ err, runId }, "ops.media_intelligence_dismiss_failed");
        return reply.code(503).send({
          error: {
            code: "AUDIT_RECORD_UNAVAILABLE",
            message: "The run was not dismissed because the dismissal could not be recorded. Try again.",
          },
        });
      }
      if (!result.ok) {
        // The run is absent, belongs to another workspace, or is already
        // terminal. All three are reported as one code: distinguishing them
        // would tell a caller whether a run id exists in a workspace they may
        // not be entitled to enumerate.
        return reply
          .code(409)
          .send({ error: { code: "run_not_dismissable" } });
      }
      // PRO-P1C-05 — who, which run and the stated reason are recorded with
      // the dismissal, in its transaction (above). A refused one returned 409.
      return reply.code(200).send({ runId, dismissed: true });
    },
  );

  app.post(
    "/v1/ops/media-intelligence/dlq/replay",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const body = ReplayDlqBody.parse(req.body ?? {});
      // PLATFORM AUTHORITY, because the action is platform-wide.
      //
      // This used to be `requireDomainActionOnOpsSurface(…, "intelligence.run")`
      // — a WORKSPACE permission held by the OWNER, ADMIN and REVIEWER of any
      // workspace. The action it guarded is `queue.getFailed()` on the single
      // global media-intelligence queue with no tenant predicate: an org owner
      // of one workspace could requeue every tenant's dead-lettered jobs. It
      // was proven at runtime — org-owner received a 200.
      //
      // The scope is not a mistake to be filtered away: the DLQ is one global
      // queue and this page is platform-scoped (PLATFORM_TELEMETRY_VIEW,
      // "platform-global metrics"). So the fix is to make the AUTHORITY match
      // the blast radius, using the same guard the sibling platform-operations
      // families already use, and to say so in the dialog.
      const actor = await requirePlatformOpsActor(req, reply, body.teamId);
      if (!actor) return;
      const { replayMediaIntelligenceDlq } = await import(
        "../queue/media-intelligence-queue.js"
      );
      const result = await replayMediaIntelligenceDlq({
        maxJobs: body.maxJobs,
      });
      if (!result.ok) {
        return reply.code(503).send({
          error: { code: "queue_unavailable", detail: result.reason },
        });
      }
      safeEmitSecurityEvent({
        teamId: body.teamId,
        eventType: "media_intelligence_dlq_replayed",
        severity: "WARNING",
        details: {
          actorUserId: actor.userId,
          scope: "platform_global",
          discovered: result.discovered,
          retried: result.retried,
          skipped: result.skipped,
          limit: result.limit,
        },
      });
      return reply.code(200).send({
        scope: "platform_global",
        discovered: result.discovered,
        eligible: result.eligible,
        retried: result.retried,
        skipped: result.skipped,
        limit: result.limit,
        // Kept for existing consumers; equal to `eligible`.
        attempted: result.eligible,
      });
    },
  );

  // ---------------------------------------------------------------------------
  // Phase 30.10 — Client upload telemetry beacon.
  //
  // The browser-side MultipartUploader emits bounded lifecycle events
  // (resume / pause / cancel / retry / recovery / etc.). This endpoint
  // accepts a tiny batch of those events and bumps the corresponding
  // server-side counters so the observability dashboards see real
  // numbers when the resumable rollout is enabled.
  //
  // Hard rules:
  //   - Bounded event type catalog. Unknown types are silently
  //     dropped (no oracle for "is X a valid metric").
  //   - Bounded batch size (≤ 50 events / call).
  //   - Per-user rate limit so a misbehaving tab can't ballast the
  //     metric registry.
  //   - Team membership required — but NO permission gate beyond
  //     that. The events carry NO PII, NO storage identifiers, NO
  //     evidence-scoped context.
  // ---------------------------------------------------------------------------

  const UploadTelemetryEvent = z.object({
    type: z.enum([
      "upload_resume_total",
      "upload_pause_total",
      "upload_cancel_total",
      "upload_retry_total",
      "upload_chunk_retry_total",
      "upload_recovery_total",
      "offline_draft_created_total",
      "offline_draft_recovered_total",
      "offline_draft_conflict_total",
      "background_sync_retry_total",
      "background_sync_failed_total",
    ]),
    count: z.number().int().min(1).max(1000).optional(),
  });

  const TELEMETRY_EVENT_MAX = 50;
  const TELEMETRY_REQUEST_BUDGET = 200;

  const UploadTelemetryBody = z.object({
    teamId: z.string().uuid(),
    events: z.array(UploadTelemetryEvent).min(1).max(50),
  });

  app.post(
    "/v1/ops/upload-telemetry",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      let body: z.infer<typeof UploadTelemetryBody>;
      try {
        body = UploadTelemetryBody.parse(req.body ?? {});
      } catch {
        return reply
          .code(400)
          .send({ error: { code: "invalid_payload" } });
      }
      // Anti-enumeration: a non-member of the team sees 404 the
      // same as if the team doesn't exist.
      const userId = getAuthUserId(req);
      const member = await prisma.teamMember.findUnique({
        where: { teamId_userId: { teamId: body.teamId, userId } },
        select: { id: true },
      });
      if (!member) {
        return reply.code(404).send({ error: { code: "not_found" } });
      }
      // An ACTIVE member with live access — the same lifecycle every other
      // gate applies. A row alone admitted suspended, revoked and expired
      // members to the process-wide counters.
      const access = await evaluateMemberAccess({ teamId: body.teamId, userId, permission: "operations.view" });
      if (!access.allowed) {
        return reply.code(403).send({ error: { code: "permission_denied", reason: access.reason } });
      }
      // Per-user rate limit. 60 calls / minute is well above what
      // a healthy capture page would ever need.
      const rate = await enforceRateLimit({
        key: `ops:upload-telemetry:${userId}`,
        max: 60,
        windowSec: 60,
      });
      if (!rate.allowed) {
        reply.header(
          "retry-after",
          String(Math.max(1, Math.ceil((rate.resetAtMs - Date.now()) / 1000))),
        );
        return reply.code(429).send({ error: { code: "rate_limited" } });
      }
      // BOUNDED. One request may add at most TELEMETRY_EVENT_MAX to one counter
      // and TELEMETRY_REQUEST_BUDGET in total, so a client cannot inflate the
      // process-wide counters by tens of thousands per call.
      let budget = TELEMETRY_REQUEST_BUDGET;
      for (const evt of body.events) {
        const n = Math.min(evt.count ?? 1, TELEMETRY_EVENT_MAX, budget);
        for (let i = 0; i < n; i++) bump(evt.type);
        budget -= n;
        if (budget <= 0) break;
      }
      return reply.code(202).send({ accepted: body.events.length });
    },
  );
}

function requestIp(req: FastifyRequest): string | null {
  const raw = (req.ip ?? "").trim();
  return raw.length > 0 ? raw : null;
}
function requestUa(req: FastifyRequest): string | null {
  const raw = req.headers["user-agent"];
  if (typeof raw !== "string") return null;
  return raw.trim().slice(0, 512) || null;
}

/**
 * PHASE 4B / D29 (2026-08-22) — `requireOpsActorAction` IS GONE.
 *
 * It was the "stricter variant of requireOpsActor for incident mutations",
 * and what made it stricter was `identity.access_review.action` — the
 * permission that decides whether a person keeps their access to a workspace.
 * Sixteen generic Operations mutations were gated on it: acknowledge, resolve,
 * suppress, assign, escalate, bulk actions, media-intelligence retry.
 *
 * That is over-granting and mislabelling in one move. Anyone allowed to
 * acknowledge a failed report was thereby allowed to adjudicate access
 * reviews, and nothing in the codebase answered "who may run Operations in
 * this workspace?" — the answer lived in an identity permission nobody would
 * think to look at.
 *
 * Every call site now uses `requireOpsCapability` with the permission that
 * describes the action, and the three media-intelligence routes use the
 * INTELLIGENCE domain's own permission, because re-running a job is the
 * domain's decision and not a generic operational one.
 */
