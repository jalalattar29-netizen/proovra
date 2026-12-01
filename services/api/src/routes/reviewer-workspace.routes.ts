/**
 * PROOVRA Phase 2A — Reviewer Workspace routes.
 *
 *   GET   /v1/reviewer/workspace                      — workspace projection
 *   GET   /v1/reviewer/metrics                         — team metrics
 *
 *   GET   /v1/coding/schemas                           — list workspace schemas
 *   POST  /v1/coding/schemas                           — new template (DRAFT v1) or new DRAFT version {fromSchemaId}
 *   PATCH /v1/coding/schemas/:id                       — edit a DRAFT (expectedUpdatedAt; 409 on stale)
 *   GET   /v1/coding/schemas/:id                       — read schema + fields
 *   POST  /v1/coding/schemas/:id/publish               — DRAFT → PUBLISHED (validated; previous version archived)
 *   POST  /v1/coding/schemas/:id/archive               — → ARCHIVED
 *   POST  /v1/coding/schemas/seed-defaults             — install 6 pre-built schemas
 *
 *   GET   /v1/reviewer/work/:workflowId/coding         — current values + coverage
 *   POST  /v1/reviewer/work/:workflowId/code           — write (or {clear:true}) a coding value
 *   POST  /v1/reviewer/work/:workflowId/disagree       — file a disagreement
 *
 *   GET   /v1/reviewer/disagreements                   — list disagreements
 *   POST  /v1/reviewer/disagreements/:id/transition    — state-machine move
 *
 *   GET   /v1/reviewer/qc/samples                      — list QC samples
 *   POST  /v1/reviewer/qc/samples/:id/assign           — assign sample
 *   POST  /v1/reviewer/qc/samples/:id/verdict          — render QC verdict
 *
 * Hard rules:
 *   * Every route is workspace-anchored and needs the active workspace's
 *     REVIEW_TASKS_AND_QUEUES capability (TEAM-SPEC R1/R2: any workspace
 *     kind whose effective plan is Team or above); otherwise a typed 403
 *     ENTITLEMENT_REQUIRED.
 *   * Bounded denial reasons via shared REVIEWER_DENIAL_REASONS.
 *   * Capability-gated: each handler validates the caller's
 *     reviewer-role capability before mutating.
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";

import {
  CODING_SCHEMA_CATEGORIES,
  CODING_SCHEMA_DEFAULT_SLUGS,
  DISAGREEMENT_STATES,
  QC_FAILURE_REASONS,
  QC_VERDICTS,
  REVIEWER_VERDICTS,
  type CodingSchemaDraftIssueCode,
  type ReviewerCapability,
  type ReviewerDenialReason,
} from "@proovra/shared";

import { getAuthUserId } from "../auth.js";
import { prisma } from "../db.js";
import { requireAuth } from "../middleware/auth.js";
import {
  evaluateAuthorizedWorkspace,
  evaluateCurrentWorkspace,
  sendDenyResponse,
} from "../middleware/authorize.js";
import { workspaceIncludesReviewCapability } from "../services/billing-enforcement.service.js";
import { reviewCapabilityRefusalBody } from "../services/billing/review-capability-refusal.js";
import { enforceReviewBulkDoorGate, workflowIdsInReach } from "../services/reviewer-ops/review-action-gate.js";
import { emitTenantAudit } from "../services/audit/tenant-audit.service.js";

import {
  archiveSchema,
  bindSchemaToWorkflow,
  createTemplate,
  createVersionFrom,
  getSchema,
  getWorkflowSchemaBinding,
  listSchemas,
  publishSchema,
  seedDefaultSchemas,
  updateDraft,
  type CodingSchemaRefusal,
} from "../services/reviewer-workspace/coding-schema.service.js";
import {
  clearCodingValue,
  evaluateRequiredFieldsCoverage,
  readCodingValueHistoryForWorkflow,
  readCodingValuesWithRevisions,
  writeCodingValue,
} from "../services/reviewer-workspace/coding-value.service.js";
import { correctedFieldHelpText } from "../services/reviewer-workspace/coding-schema-defaults.js";
import {
  fileDisagreement,
  listDisagreements,
  transitionDisagreement,
} from "../services/reviewer-workspace/reviewer-disagreement.service.js";
import {
  assignSample,
  listSamples,
  renderQcVerdict,
} from "../services/reviewer-workspace/qc-sample.service.js";
import {
  bulkResolveAnnotations,
  listAnnotationsForEvidence,
  postAnnotationReply,
  resolveAnnotation,
} from "../services/reviewer-workspace/annotation-workspace.service.js";
import {
  bulkAssign,
  bulkCode,
  bulkDecide,
  isBulkRefusal,
} from "../services/reviewer-workspace/bulk-operations.service.js";
import {
  callerHasCapability,
  resolveReviewerRole,
} from "../services/reviewer-workspace/reviewer-roles.js";
import { projectReviewerWorkspace } from "../services/reviewer-workspace/reviewer-workspace.service.js";
import { getReviewerMetricsTeam } from "../services/reviewer-workspace/reviewer-metrics.service.js";

// =============================================================================
// Helpers
// =============================================================================

async function resolveTeam(
  req: FastifyRequest,
  reply: FastifyReply,
): Promise<{
  teamId: string;
  userId: string;
  workspaceRole: "OWNER" | "ADMIN" | "MEMBER" | "VIEWER" | null;
  isPlatformAdmin: boolean;
} | null> {
  const q = z.object({ teamId: z.string().uuid().optional() }).safeParse(
    req.query ?? {},
  );
  if (!q.success) {
    reply.code(400).send({
      error: {
        code: "INVALID_QUERY",
        message: "teamId must be a valid UUID.",
      },
    });
    return null;
  }

  const userId = getAuthUserId(req);
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { platformRole: true },
  });

  // PHASE 12 CORRECTIVE PASS §1.3 (2026-08-06) — the workspace is chosen by
  // the CLIENT when it names one, and otherwise by the operator's pointer;
  // either way it is only a CANDIDATE. The canonical primitive then decides,
  // so the two inputs are indistinguishable to the authorization outcome —
  // which is the property that makes accepting a client-supplied `?teamId=`
  // safe at all.
  //
  // What this replaces: the P0 remediation of 2026-07-21 correctly added an
  // ACTIVE-membership check here, but as a SECOND authority. It did not check
  // member access expiry, did not check the workspace kind, and did not check
  // parent-Organization lifecycle — so a reviewer inside a SUSPENDED customer
  // Organization kept full access to this operational surface. Delegating to
  // the canonical chain closes all three, and the surface-specific rule
  // (no Personal Space) is retained against the PROVEN kind.
  const resolved = q.data.teamId
    ? await evaluateAuthorizedWorkspace(req, {
        workspaceId: q.data.teamId,
        permission: "evidence.read",
        antiEnumeration: false,
      })
    : await evaluateCurrentWorkspace(req, {
        permission: "evidence.read",
        antiEnumeration: false,
      });
  if (!resolved.allowed) {
    // NEW-RG-22-4 (RG-22 / DEC-20) — an evaluator outage (503) or an
    // unauthenticated context (401) is not a denial: answer it the way the
    // canonical authority does, so clients retry instead of reading
    // "no workspace here".
    if (resolved.httpStatus === 503 || resolved.httpStatus === 401) {
      sendDenyResponse(reply, resolved);
      return null;
    }
    // Bounded envelope preserved verbatim: a caller who cannot enter the
    // workspace learns only that there is no workspace for them here.
    reply
      .code(403)
      .send({
        denial:
          resolved.reasonCode === "missing_team_id"
            ? "WORKSPACE_NOT_FOUND"
            : "NOT_PERMITTED",
      });
    return null;
  }
  // TEAM-SPEC R1/R2 (2026-11-23) — the surface used to refuse every PERSONAL
  // workspace here (`denial: "WORKSPACE_NOT_FOUND"`), whatever its plan, while
  // reads carried no plan check at all. Team is bought FOR the Personal
  // Workspace, so the stored kind is not the question: the active workspace's
  // EFFECTIVE plan is. Every read and write now needs REVIEW_TASKS_AND_QUEUES
  // (TEAM and above, contract exclusions honoured by the one ladder), asked
  // AFTER membership is proven so a non-member still learns nothing about the
  // plan. Free and Pro personal workspaces gain nothing; the kind is never
  // relabelled. Write-specific capabilities (BULK_REVIEW_OPERATIONS,
  // REVIEW_ASSIGNMENTS) are still asked by the handlers.
  if (await refuseWithoutReviewCapability(reply, resolved.context.workspaceId, "REVIEW_TASKS_AND_QUEUES")) {
    return null;
  }

  return {
    teamId: resolved.context.workspaceId,
    userId,
    // The PROVEN canonical role, mapped back to this surface's DB-role
    // vocabulary. The inverse of `mapTeamRoleToCanonical`, which is
    // OWNER→OWNER, ADMIN→ADMIN, **MEMBER→REVIEWER**, VIEWER→VIEWER.
    //
    // Worth spelling out, because the first draft of this mapped
    // `CONTRIBUTOR→MEMBER` and left `REVIEWER` untouched. `CONTRIBUTOR` is a
    // canonical role this DB enum has no member for, so the branch never fired,
    // and every ordinary DB `MEMBER` came back as the string `"REVIEWER"` —
    // outside this surface's declared union. The reviewer-workflow lifecycle
    // proof caught it as a 403 where a reviewer had always been served 200.
    workspaceRole:
      resolved.context.workspaceRole === "REVIEWER"
        ? "MEMBER"
        : (resolved.context.workspaceRole as
            | "OWNER"
            | "ADMIN"
            | "MEMBER"
            | "VIEWER"),
    // ADM-001 (2026-08-27) — compare against the ONE value that means platform
    // admin, not against "any non-empty string".
    //
    // `platformRole.length > 0` was a latent widening: it happened to be
    // equivalent only because `"admin"` is currently the sole value any writer
    // persists. The moment a second, LESSER platform role exists (`"support"`,
    // `"readonly"`) it would silently confer full reviewer elevation on it —
    // the kind of grant nobody writes down and nobody reviews. An earlier
    // revision of this line already coerced a MISSING user row to `true`, so
    // this expression has a history of being wrong in the permissive direction.
    isPlatformAdmin: user?.platformRole === "admin",
  };
}

/** The record rule for the record under this workflow (WORKFLOW-003). */
async function workflowOpenToCaller(
  ctx: { teamId: string; userId: string },
  workflowId: string,
): Promise<boolean> {
  return (await workflowIdsInReach({ teamId: ctx.teamId, userId: ctx.userId, workflowIds: [workflowId] })).has(
    workflowId,
  );
}

/**
 * A disagreement or QC sample names a workflow. The record rule decides through
 * it, so a closed record's item answers like an absent one.
 */
async function itemWorkflowOpen(
  ctx: { teamId: string; userId: string },
  row: { workflowId: string } | null,
): Promise<boolean> {
  return row === null || (await workflowOpenToCaller(ctx, row.workflowId));
}

/**
 * The console's adaptive check and step-up flag on the bulk doors here. These
 * routes have their own capability vocabulary; WF-R04 is that the controls on
 * the action are the same whichever door it comes through.
 */
async function bulkGate(
  req: FastifyRequest,
  reply: FastifyReply,
  ctx: { teamId: string; userId: string },
  workflowIds: readonly string[],
  /** T-036 (stage B) — the shared classification: ASSIGN is not step-up. */
  action: "ASSIGN" | "DECIDE" | "CODE",
): Promise<boolean> {
  const gate = await enforceReviewBulkDoorGate(req, reply, {
    teamId: ctx.teamId,
    userId: ctx.userId,
    action,
    itemIds: workflowIds,
    resourceKind: "review_workflow_bulk",
  });
  return gate.allowed;
}

function denyWith(
  reply: FastifyReply,
  status: number,
  denial: ReviewerDenialReason,
  /** The assignee authority's typed reason (members re-audit B2/B10). */
  code?: string | null,
): FastifyReply {
  return reply.code(status).send({ denial, ...(code ? { code } : {}) });
}

function denyNoPermission(reply: FastifyReply): FastifyReply {
  return reply.code(403).send({ denial: "NOT_PERMITTED" });
}

/**
 * A2-04 (Free-user audit, 2026-11-14) — the plan gate for this surface's
 * TEAM-tier acts, asked of the SAME ladder `reviewer-ops.routes.ts` enforces
 * (`workspaceIncludesReviewCapability`): bulk acts need
 * BULK_REVIEW_OPERATIONS, assigning another reviewer REVIEW_ASSIGNMENTS, and
 * coding / QC / disagreement writes REVIEW_TASKS_AND_QUEUES (the capability
 * `POST /v1/coding/schemas` already asks). Since TEAM-SPEC R2 (2026-11-23)
 * resolveTeam also asks REVIEW_TASKS_AND_QUEUES for every READ, so after a
 * downgrade the data is kept (never deleted) but served again only once the
 * workspace is Team-entitled. The refusal is the one that route already sends.
 */
async function refuseWithoutReviewCapability(
  reply: FastifyReply,
  teamId: string,
  capability: "BULK_REVIEW_OPERATIONS" | "REVIEW_ASSIGNMENTS" | "REVIEW_TASKS_AND_QUEUES",
): Promise<boolean> {
  if (await workspaceIncludesReviewCapability(teamId, capability)) return false;
  // PRO-R2-14 — the one review-capability refusal shape (`error`), with the
  // flat `denial` / `entitlement` this surface always sent kept for readers of it.
  reply.code(403).send({
    ...reviewCapabilityRefusalBody(capability, reply.request.id),
    denial: "ENTITLEMENT_REQUIRED",
    entitlement: "REVIEWER_OPERATIONS",
  });
  return true;
}

/**
 * PRO-LEAD-07 — reviewer working data (coded values, disagreements, QC
 * samples) is read by holders of a reviewer role only: VIEWER has none in the
 * reviewer capability map, and evidence.read alone (what resolveTeam asks) is
 * not a reviewer role.
 */
function requireReviewerRole(
  ctx: { workspaceRole: "OWNER" | "ADMIN" | "MEMBER" | "VIEWER" | null; isPlatformAdmin: boolean },
): boolean {
  return (
    resolveReviewerRole({ workspaceRole: ctx.workspaceRole, isPlatformAdmin: ctx.isPlatformAdmin }).role !== null
  );
}

function requireCap(
  ctx: { workspaceRole: "OWNER" | "ADMIN" | "MEMBER" | "VIEWER" | null; isPlatformAdmin: boolean },
  cap: ReviewerCapability,
): boolean {
  const r = resolveReviewerRole({
    workspaceRole: ctx.workspaceRole,
    isPlatformAdmin: ctx.isPlatformAdmin,
  });
  return callerHasCapability(r, cap);
}

/**
 * D52 (2026-09-17) — the audit row for a coding-value write.
 *
 * A coded value is a reviewer's finding on a piece of evidence, and the
 * write routes recorded nothing about who set it. Each write now leaves one
 * tenant-audit row through the canonical facade: actor, workspace, the
 * resource written (the coding value on success, the workflow otherwise),
 * and the outcome. The VALUE itself and any rationale are never included —
 * only identifiers and the bounded denial code.
 *
 * Awaited so the row exists when the response is sent; a failed audit write
 * is swallowed so it cannot turn a saved value into a 500.
 */
async function auditCodingWrite(input: {
  action: string;
  actorUserId: string;
  teamId: string;
  workflowId: string;
  codingValueId: string | null;
  denial: string | null;
  metadata: Record<string, unknown>;
}): Promise<void> {
  const ok = input.denial === null;
  await emitTenantAudit({
    action: input.action,
    outcome: ok ? "success" : "denied",
    denialReason: input.denial,
    reasonCode: input.denial,
    sourceApp: "API",
    actorUserId: input.actorUserId,
    workspaceId: input.teamId,
    resourceType:
      ok && input.codingValueId ? "coding_value" : "evidence_review_workflow",
    resourceId:
      ok && input.codingValueId ? input.codingValueId : input.workflowId,
    metadata: { workflowId: input.workflowId, ...input.metadata },
  }).catch(() => {});
}

/** One row per workflow a bulk coding write touched (see auditCodingWrite). */
async function auditBulkCodingWrites(input: {
  action: string;
  actorUserId: string;
  teamId: string;
  outcomes: ReadonlyArray<{ workflowId: string; ok: boolean; denial?: string }>;
  metadata: Record<string, unknown>;
}): Promise<void> {
  for (const o of input.outcomes) {
    await auditCodingWrite({
      action: input.action,
      actorUserId: input.actorUserId,
      teamId: input.teamId,
      workflowId: o.workflowId,
      codingValueId: null,
      denial: o.ok ? null : (o.denial ?? "POLICY_REJECTED"),
      metadata: { ...input.metadata, bulk: true },
    });
  }
}

/**
 * TEAM-SPEC §2.10 (2026-11-23) — one tenant-audit row per workflow a bulk
 * assignment named, success or refusal, the way bulk decide records
 * `reviewer.code.bulk_decide`. The assignment authority already leaves the
 * review's own history; this row records that the move came through a bulk
 * act, by whom, to whom. Identifiers and bounded codes only. Awaited so the
 * rows exist when the response is sent; a failed write cannot turn the
 * assignments into a 500.
 */
async function auditBulkAssign(input: {
  actorUserId: string;
  teamId: string;
  assigneeUserId: string;
  outcomes: ReadonlyArray<{ workflowId: string; ok: boolean; denial?: string; code?: string }>;
}): Promise<void> {
  for (const o of input.outcomes) {
    const denial = o.ok ? null : (o.denial ?? "POLICY_REJECTED");
    await emitTenantAudit({
      action: "reviewer.bulk_assign",
      outcome: o.ok ? "success" : "denied",
      denialReason: denial,
      reasonCode: o.ok ? null : (o.code ?? denial),
      sourceApp: "API",
      actorUserId: input.actorUserId,
      workspaceId: input.teamId,
      resourceType: "evidence_review_workflow",
      resourceId: o.workflowId,
      metadata: { workflowId: o.workflowId, assigneeUserId: input.assigneeUserId, bulk: true },
    }).catch(() => {});
  }
}

/**
 * Review remediation F-13 — clear one coded field and answer. The caller has
 * already passed resolveTeam, the entitlement, `review.code` and reach.
 * 200 `{ cleared, codingValueId }` (cleared:false = nothing was set);
 * 409 `{ denial }` with the same denials as a write.
 */
async function sendClearCodingValue(
  reply: FastifyReply,
  ctx: { teamId: string; userId: string },
  workflowId: string,
  fieldId: string,
  rationale: string | undefined,
  expectedRevision?: number,
): Promise<FastifyReply> {
  const res = await clearCodingValue({
    teamId: ctx.teamId,
    workflowId,
    fieldId,
    actorUserId: ctx.userId,
    rationale,
    expectedRevision,
  });
  await auditCodingWrite({
    action: "reviewer.code.clear",
    actorUserId: ctx.userId,
    teamId: ctx.teamId,
    workflowId,
    codingValueId: res.ok ? res.codingValueId : null,
    denial: res.ok ? null : res.denial,
    metadata: { fieldId, cleared: res.ok ? res.cleared : false },
  });
  if (!res.ok) {
    if (res.denial === "CODING_VALUE_CONFLICT") return sendCodingConflict(reply, res.current);
    return denyWith(reply, 409, res.denial);
  }
  return reply
    .code(200)
    .send({ cleared: res.cleared, codingValueId: res.codingValueId, revision: res.revision });
}

/**
 * Review remediation A (2026-11-27) — a coding change based on a superseded
 * field revision (another tab or another reviewer changed it first). Typed
 * 409; nothing was written. `current` is what is stored now, so the client can
 * offer a reload without guessing; its own draft is kept.
 */
function sendCodingConflict(
  reply: FastifyReply,
  current: { revision: number; value: unknown | null },
): FastifyReply {
  return reply.code(409).send({
    code: "CODING_VALUE_CONFLICT",
    denial: "CODING_VALUE_CONFLICT",
    message: "This field was changed in another tab or by another reviewer.",
    current,
  });
}

/**
 * Coding templates (2026-12-01) — a template definition as sent by the
 * editor. Types and sizes only: the shared `validateCodingSchemaDraft` (run by
 * the service) decides what is valid and names the field each issue is about.
 */
const SchemaFieldBody = z.object({
  slug: z.string().max(200),
  label: z.string().max(400),
  fieldType: z.string().max(40),
  required: z.boolean().default(false),
  helpText: z.string().max(2000).nullable().optional(),
  options: z.record(z.string(), z.unknown()).nullable().optional(),
});
const SchemaDefinitionBody = z.object({
  slug: z.string().max(200).optional(),
  label: z.string().max(400),
  category: z.string().max(80),
  description: z.string().max(2000).nullable().optional(),
  fields: z.array(SchemaFieldBody).max(100),
});

/** The refusals a template write can answer, each with its stable code. */
const CODING_SCHEMA_REFUSALS = {
  CODING_SCHEMA_INVALID: {
    status: 400,
    code: "CODING_SCHEMA_INVALID",
    message: "The template definition is not valid. Correct the fields listed and try again.",
  },
  CODING_SCHEMA_SLUG_TAKEN: {
    status: 409,
    code: "CODING_SCHEMA_SLUG_TAKEN",
    message: "A template with this identifier already exists in this workspace. Choose another identifier.",
  },
  CODING_SCHEMA_DRAFT_EXISTS: {
    status: 409,
    code: "CODING_SCHEMA_DRAFT_EXISTS",
    message: "This template already has a draft version. Edit or archive that draft first.",
  },
  CODING_SCHEMA_NOT_DRAFT: {
    status: 409,
    code: "CODING_SCHEMA_NOT_DRAFT",
    message: "Only a draft version can be changed or published. Published and archived versions are kept as they are.",
  },
  CODING_SCHEMA_DRAFT_CONFLICT: {
    status: 409,
    code: "CODING_SCHEMA_DRAFT_CONFLICT",
    message: "This draft was changed elsewhere since you opened it. Reload it before saving.",
  },
  CODING_SCHEMA_ALREADY_ARCHIVED: {
    status: 409,
    code: "CODING_SCHEMA_ALREADY_ARCHIVED",
    message: "This version is already archived.",
  },
} as const;

function sendSchemaRefusal(reply: FastifyReply, res: CodingSchemaRefusal): FastifyReply {
  if (!res.code) {
    return denyWith(reply, res.denial === "SCHEMA_NOT_FOUND" ? 404 : 409, res.denial);
  }
  const r = CODING_SCHEMA_REFUSALS[res.code];
  return reply.code(r.status).send({
    denial: res.denial,
    error: {
      code: r.code,
      message: r.message,
      details: { ...(res.details ?? {}), ...(res.issues ? { issues: res.issues } : {}) },
    },
  });
}

const MALFORMED_FIELD_ISSUE: CodingSchemaDraftIssueCode = "REQUIRED";

/** A body that is not a definition at all (wrong types): the same 400, path by path. */
function sendMalformedDefinition(reply: FastifyReply, error: z.ZodError): FastifyReply {
  return reply.code(400).send({
    denial: "FIELD_VALIDATION_FAILED",
    error: {
      code: CODING_SCHEMA_REFUSALS.CODING_SCHEMA_INVALID.code,
      message: CODING_SCHEMA_REFUSALS.CODING_SCHEMA_INVALID.message,
      details: {
        issues: error.issues.slice(0, 50).map((i) => ({
          path: i.path.map(String).join("."),
          // A per-field issue code (shared CodingSchemaDraftIssueCode), not an error code.
          code: MALFORMED_FIELD_ISSUE,
          message: "This value is missing or has the wrong type.",
        })),
      },
    },
  });
}

// =============================================================================
// Schemas
// =============================================================================

/**
 * Review remediation A — the field revision the change is based on (from the
 * coding read or the previous write/clear answer). Optional: older clients
 * keep last-writer-wins.
 */
const ExpectedRevision = z.number().int().min(0).optional();

const WriteCodingValueBody = z.object({
  fieldId: z.string().uuid(),
  value: z.record(z.string(), z.unknown()),
  rationale: z.string().max(240).optional(),
  expectedRevision: ExpectedRevision,
});

/** Review remediation §6 (F-13) — an explicit clear through the write door. */
const ClearCodingValueBody = z.object({
  fieldId: z.string().uuid(),
  clear: z.literal(true),
  rationale: z.string().max(240).optional(),
  expectedRevision: ExpectedRevision,
});

/** Workflow states in which coding is read-only (mirrors coding-value.service). */
const CODING_READ_ONLY_WORKFLOW_STATES = new Set<string>([
  "CLOSED",
  "APPROVED_INTERNAL",
  "REJECTED_INSUFFICIENT",
]);

/**
 * Review remediation §6 (F-20) — a schema's fields with the seeded legacy
 * REVIEWER_VERDICT help text corrected at read time (stored rows untouched).
 */
function withCorrectedHelpText<T extends { fields?: ReadonlyArray<{ helpText: string | null }> }>(
  schema: T,
): T {
  if (!Array.isArray(schema.fields)) return schema;
  return {
    ...schema,
    fields: schema.fields.map((f) => ({ ...f, helpText: correctedFieldHelpText(f.helpText) })),
  };
}

const FileDisagreementBody = z.object({
  originalDecisionId: z.string().uuid(),
  rationale: z.string().min(1).max(600),
});

const TransitionDisagreementBody = z.object({
  to: z.enum(DISAGREEMENT_STATES),
  verdict: z.enum(REVIEWER_VERDICTS).optional(),
  rationale: z.string().max(600).optional(),
});

const AssignQcBody = z.object({
  qcReviewerUserId: z.string().uuid(),
});

const QcVerdictBody = z.object({
  verdict: z.enum(QC_VERDICTS),
  failureReason: z.enum(QC_FAILURE_REASONS).optional(),
  rationale: z.string().max(600).optional(),
});

// =============================================================================
// Routes
// =============================================================================

export async function reviewerWorkspaceRoutes(app: FastifyInstance) {
  // ---------------------------------------------------------------------------
  // GET /v1/reviewer/workspace
  // ---------------------------------------------------------------------------
  app.get(
    "/v1/reviewer/workspace",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const ctx = await resolveTeam(req, reply);
      if (!ctx) return reply;
      const projection = await projectReviewerWorkspace({
        teamId: ctx.teamId,
        userId: ctx.userId,
        workspaceRole: ctx.workspaceRole,
        isPlatformAdmin: ctx.isPlatformAdmin,
      });
      if (!projection) return denyNoPermission(reply);
      return reply.code(200).send({ workspace: projection });
    },
  );

  // ---------------------------------------------------------------------------
  // GET /v1/reviewer/metrics
  //
  // Phase 5 RBAC hardening — team-wide reviewer performance metrics are
  // not appropriate for the base REVIEWER role (who only see their own
  // queue). Gate behind `review.assign`, which is granted to SUPERVISOR
  // and REVIEW_ADMIN via the reviewer-roles resolver — i.e. workspace
  // ADMIN and OWNER, the operators who legitimately need a team-wide
  // view. This reuses the existing requireCap + REVIEWER_CAPABILITIES
  // registry; no new permission is introduced.
  // ---------------------------------------------------------------------------
  app.get(
    "/v1/reviewer/metrics",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const ctx = await resolveTeam(req, reply);
      if (!ctx) return reply;
      if (!requireCap(ctx, "review.assign")) return denyNoPermission(reply);
      const metrics = await getReviewerMetricsTeam({ teamId: ctx.teamId });
      return reply.code(200).send({ metrics });
    },
  );

  // ---------------------------------------------------------------------------
  // CODING SCHEMAS
  // ---------------------------------------------------------------------------
  app.get(
    "/v1/coding/schemas",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const ctx = await resolveTeam(req, reply);
      if (!ctx) return reply;
      // P0 remediation (2026-07-21) — explicit read capability (defense in
      // depth on top of the fail-closed resolveTeam membership gate).
      if (!requireCap(ctx, "review.code")) return denyNoPermission(reply);
      const q = z
        .object({
          status: z.string().optional(),
          category: z.enum(CODING_SCHEMA_CATEGORIES).optional(),
        })
        .parse(req.query ?? {});
      const schemas = await listSchemas({
        teamId: ctx.teamId,
        status: q.status ?? null,
        category: q.category ?? null,
      });
      return reply.code(200).send({ schemas });
    },
  );

  app.post(
    "/v1/coding/schemas",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const ctx = await resolveTeam(req, reply);
      if (!ctx) return reply;
      // PLATFORM COMMERCIAL AUTHORITY CLOSURE (2026-09-07) — reviewer
      // operations are included by `PlanCapabilities.reviewerOperationsIncluded`
      // (TEAM and above), the same field `reviewer-ops.routes.ts` enforces and
      // `platform-context` projects.
      //
      // It used to be `FEATURE_REVIEWER_WORKSPACE` in the packaging engine,
      // whose unprovisioned default was TRUE — so this gate admitted every
      // plan including FREE while the catalog reserved the capability for TEAM.
      // Two authorities over one question, and this was the one failing OPEN.
      if (await refuseWithoutReviewCapability(reply, ctx.teamId, "REVIEW_TASKS_AND_QUEUES")) return reply;
      if (!requireCap(ctx, "review.schema.author")) return denyNoPermission(reply);
      // Coding templates (2026-12-01, product decision) — custom structured
      // templates are authored again by schema authors (workspace OWNER) on a
      // Team-entitled workspace, replacing the F-27 / 2026-09-16 tombstones.
      // Two shapes: `{ fromSchemaId }` copies a published or archived version
      // into a NEW DRAFT version of the same template; otherwise the body is a
      // new template's definition (DRAFT version 1).
      const copy = z.object({ fromSchemaId: z.string().uuid() }).strict().safeParse(req.body ?? {});
      if (copy.success) {
        const res = await createVersionFrom({
          teamId: ctx.teamId,
          actorUserId: ctx.userId,
          fromSchemaId: copy.data.fromSchemaId,
        });
        if (!res.ok) return sendSchemaRefusal(reply, res);
        return reply.code(201).send({ schema: res.schema });
      }
      const parsed = SchemaDefinitionBody.safeParse(req.body ?? {});
      if (!parsed.success) return sendMalformedDefinition(reply, parsed.error);
      const res = await createTemplate({
        teamId: ctx.teamId,
        actorUserId: ctx.userId,
        definition: { ...parsed.data, slug: parsed.data.slug ?? "" },
      });
      if (!res.ok) return sendSchemaRefusal(reply, res);
      return reply.code(201).send({ schema: res.schema });
    },
  );

  // Coding templates (2026-12-01) — edit a DRAFT. `expectedUpdatedAt` is the
  // revision the editor loaded; a draft changed since is a 409 and nothing is
  // written. Published and archived versions are immutable.
  app.patch(
    "/v1/coding/schemas/:id",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const ctx = await resolveTeam(req, reply);
      if (!ctx) return reply;
      if (await refuseWithoutReviewCapability(reply, ctx.teamId, "REVIEW_TASKS_AND_QUEUES")) return reply;
      if (!requireCap(ctx, "review.schema.author")) return denyNoPermission(reply);
      const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
      const parsed = SchemaDefinitionBody.extend({ expectedUpdatedAt: z.string().min(1).max(64) }).safeParse(req.body ?? {});
      if (!parsed.success) return sendMalformedDefinition(reply, parsed.error);
      const { expectedUpdatedAt, slug: _ignoredSlug, ...definition } = parsed.data;
      void _ignoredSlug;
      const res = await updateDraft({
        teamId: ctx.teamId,
        actorUserId: ctx.userId,
        schemaId: id,
        expectedUpdatedAt,
        definition,
      });
      if (!res.ok) return sendSchemaRefusal(reply, res);
      return reply.code(200).send({ schema: res.schema });
    },
  );

  app.get(
    "/v1/coding/schemas/:id",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const ctx = await resolveTeam(req, reply);
      if (!ctx) return reply;
      // P0 remediation (2026-07-21) — explicit read capability (defense in
      // depth on top of the fail-closed resolveTeam membership gate).
      if (!requireCap(ctx, "review.code")) return denyNoPermission(reply);
      const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
      const schema = await getSchema({ teamId: ctx.teamId, schemaId: id });
      if (!schema) return denyWith(reply, 404, "SCHEMA_NOT_FOUND");
      return reply.code(200).send({ schema: withCorrectedHelpText(schema) });
    },
  );

  // Coding templates (2026-12-01) — publish a DRAFT. The complete definition
  // is validated; the template's previous published version is archived (one
  // version per template is offered for new bindings; reviews bound to it
  // keep it). Replaces the 2026-09-16 tombstone, which answered 410 without
  // asking the plan; this asks the plan and the author capability.
  app.post(
    "/v1/coding/schemas/:id/publish",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const ctx = await resolveTeam(req, reply);
      if (!ctx) return reply;
      if (await refuseWithoutReviewCapability(reply, ctx.teamId, "REVIEW_TASKS_AND_QUEUES")) return reply;
      if (!requireCap(ctx, "review.schema.author")) return denyNoPermission(reply);
      const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
      // Review L-1 — the draft revision the publisher saw is REQUIRED: a
      // publish that names none could publish whatever the draft became.
      const body = z.object({ expectedUpdatedAt: z.string().min(1).max(64) }).safeParse(req.body ?? {});
      if (!body.success) {
        return reply.code(400).send({
          denial: "SCHEMA_VERSION_MISMATCH",
          error: {
            code: "CODING_SCHEMA_REVISION_REQUIRED",
            message: "Say which draft revision you are publishing (expectedUpdatedAt). Reload the draft and publish again.",
          },
        });
      }
      const res = await publishSchema({
        teamId: ctx.teamId,
        schemaId: id,
        actorUserId: ctx.userId,
        expectedUpdatedAt: body.data.expectedUpdatedAt,
      });
      if (!res.ok) return sendSchemaRefusal(reply, res);
      return reply.code(200).send({
        schemaId: res.schemaId,
        publishedVersion: res.publishedVersion,
        archivedPreviousSchemaId: res.archivedPreviousSchemaId,
      });
    },
  );

  app.post(
    "/v1/coding/schemas/:id/archive",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const ctx = await resolveTeam(req, reply);
      if (!ctx) return reply;
      if (await refuseWithoutReviewCapability(reply, ctx.teamId, "REVIEW_TASKS_AND_QUEUES")) return reply;
      if (!requireCap(ctx, "review.schema.author")) return denyNoPermission(reply);
      const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
      const res = await archiveSchema({
        teamId: ctx.teamId,
        schemaId: id,
        actorUserId: ctx.userId,
      });
      if (!res.ok) {
        // An unknown id keeps its 409 SCHEMA_NOT_FOUND (the page reads it).
        if (res.code) return sendSchemaRefusal(reply, res);
        return denyWith(reply, 409, res.denial);
      }
      return reply.code(200).send({ ok: true, boundOpenReviews: res.boundOpenReviews });
    },
  );

  app.post(
    "/v1/coding/schemas/seed-defaults",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const ctx = await resolveTeam(req, reply);
      if (!ctx) return reply;
      if (await refuseWithoutReviewCapability(reply, ctx.teamId, "REVIEW_TASKS_AND_QUEUES")) return reply;
      if (!requireCap(ctx, "review.schema.author")) return denyNoPermission(reply);
      // Phase O — Sentry NODE-1P safety net. The repair migration
      // 20270802000000_phase_sentry_batch_schema_drift_repair adds the
      // missing R7 reviewer-workspace columns. Until that migration
      // ships everywhere, a stale-schema DB will raise Prisma
      // P2022/P2021 from the underlying create. The route degrades
      // honestly instead of 500ing — operator sees a bounded
      // SCHEMA_NOT_READY reason and re-triggers seed once the
      // migration is applied.
      // Closure follow-up (2026-11-30) — optional `slugs`: install only these
      // default templates ("Install again" on an archived default). Only
      // catalog slugs are accepted; nothing else can be installed this way.
      const parsedBody = z
        .object({ slugs: z.array(z.enum(CODING_SCHEMA_DEFAULT_SLUGS)).min(1).max(CODING_SCHEMA_DEFAULT_SLUGS.length).optional() })
        .passthrough()
        .safeParse(req.body ?? {});
      if (!parsedBody.success) {
        return reply.code(400).send({ error: { code: "CODING_SCHEMA_SLUG_INVALID", details: null } });
      }
      try {
        const result = await seedDefaultSchemas({
          teamId: ctx.teamId,
          authorUserId: ctx.userId,
          slugs: parsedBody.data.slugs,
        });
        return reply.code(200).send(result);
      } catch (err) {
        const code =
          err && typeof err === "object" && "code" in err
            ? String((err as { code?: unknown }).code ?? "")
            : "";
        if (code === "P2022" || code === "P2021") {
          return reply.code(200).send({
            created: 0,
            updated: 0,
            existing: 0,
            failed: 0,
            degraded: true,
            reason: "SCHEMA_NOT_READY",
          });
        }
        throw err;
      }
    },
  );

  app.post(
    "/v1/reviewer/work/:workflowId/bind-schema",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const ctx = await resolveTeam(req, reply);
      if (!ctx) return reply;
      if (await refuseWithoutReviewCapability(reply, ctx.teamId, "REVIEW_TASKS_AND_QUEUES")) return reply;
      if (!requireCap(ctx, "review.assign")) return denyNoPermission(reply);
      const { workflowId } = z
        .object({ workflowId: z.string().uuid() })
        .parse(req.params);
      if (!(await workflowOpenToCaller(ctx, workflowId))) {
        return denyWith(reply, 409, "WORKFLOW_NOT_FOUND");
      }
      const { schemaId } = z
        .object({ schemaId: z.string().uuid() })
        .parse(req.body);
      const res = await bindSchemaToWorkflow({
        teamId: ctx.teamId,
        workflowId,
        schemaId,
        actorUserId: ctx.userId,
      });
      if (!res.ok) return denyWith(reply, 409, res.denial);
      return reply.code(200).send({ ok: true });
    },
  );

  // ---------------------------------------------------------------------------
  // CODING VALUES
  // ---------------------------------------------------------------------------
  app.get(
    "/v1/reviewer/work/:workflowId/coding",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const ctx = await resolveTeam(req, reply);
      if (!ctx) return reply;
      if (!requireReviewerRole(ctx)) return denyNoPermission(reply);
      const { workflowId } = z
        .object({ workflowId: z.string().uuid() })
        .parse(req.params);
      // This read answers an unknown workflow with an empty coding sheet, so a
      // closed record gets exactly that (WORKFLOW-003).
      if (!(await workflowOpenToCaller(ctx, workflowId))) {
        return reply.code(200).send({
          values: [],
          otherSchemaValues: [],
          revisions: {},
          coverage: { totalRequired: 0, fulfilled: 0, unfulfilledFieldIds: [] },
          schemaBinding: null,
          history: [],
          // Same answer as an unbound workflow: reveals nothing.
          writable: { allowed: false, reason: "no_schema" },
        });
      }
      const [partition, coverage, binding, history, workflow, codingIncluded] = await Promise.all([
        // Review remediation F-26 — only the bound schema's values are current.
        // Review remediation A — each value carries its field revision, and
        // `revisions` covers fields with history but no current value
        // (cleared), all read from one snapshot.
        readCodingValuesWithRevisions({ teamId: ctx.teamId, workflowId }),
        evaluateRequiredFieldsCoverage({ teamId: ctx.teamId, workflowId }),
        getWorkflowSchemaBinding({ teamId: ctx.teamId, workflowId }),
        // PRO-R2-17 — every value written, oldest first (additive).
        readCodingValueHistoryForWorkflow({ teamId: ctx.teamId, workflowId }),
        prisma.evidenceReviewWorkflow.findFirst({
          where: { id: workflowId, teamId: ctx.teamId },
          select: { status: true },
        }),
        // Closure 2026-11-29 (RP-15) — the write door's plan gate
        // (refuseWithoutReviewCapability REVIEW_TASKS_AND_QUEUES), so the
        // advisory answer never says "writable" for a plan that refuses writes.
        workspaceIncludesReviewCapability(ctx.teamId, "REVIEW_TASKS_AND_QUEUES"),
      ]);
      // Review remediation F-15 — whether a write by this caller would be
      // accepted now, and why not. Advisory: the write door decides.
      const schemaBinding = binding?.schema ?? null;
      const reason: "workflow_closed" | "not_included" | "no_permission" | "no_schema" | null =
        workflow && CODING_READ_ONLY_WORKFLOW_STATES.has(workflow.status)
          ? "workflow_closed"
          : !codingIncluded
            ? "not_included"
            : !requireCap(ctx, "review.code")
            ? "no_permission"
            : schemaBinding === null
              ? "no_schema"
              : null;
      // `schemaBinding` is the authoritative reread for bind-schema: which
      // schema this workflow collects coded fields for (null = unbound).
      // Additive; existing readers ignore it.
      return reply.code(200).send({
        values: partition.values,
        otherSchemaValues: partition.otherSchemaValues,
        revisions: partition.revisions,
        coverage,
        schemaBinding,
        history,
        writable: { allowed: reason === null, reason },
      });
    },
  );

  app.post(
    "/v1/reviewer/work/:workflowId/code",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const ctx = await resolveTeam(req, reply);
      if (!ctx) return reply;
      if (await refuseWithoutReviewCapability(reply, ctx.teamId, "REVIEW_TASKS_AND_QUEUES")) return reply;
      if (!requireCap(ctx, "review.code")) return denyNoPermission(reply);
      const { workflowId } = z
        .object({ workflowId: z.string().uuid() })
        .parse(req.params);
      if (!(await workflowOpenToCaller(ctx, workflowId))) {
        return denyWith(reply, 409, "WORKFLOW_NOT_FOUND");
      }
      // Review remediation F-13 — `{ fieldId, clear: true }` is an explicit clear.
      if ((req.body as { clear?: unknown } | null)?.clear === true) {
        const clearBody = ClearCodingValueBody.parse(req.body);
        return sendClearCodingValue(
          reply,
          ctx,
          workflowId,
          clearBody.fieldId,
          clearBody.rationale,
          clearBody.expectedRevision,
        );
      }
      const body = WriteCodingValueBody.parse(req.body);
      const res = await writeCodingValue({
        teamId: ctx.teamId,
        workflowId,
        fieldId: body.fieldId,
        value: body.value,
        authorUserId: ctx.userId,
        rationale: body.rationale,
        expectedRevision: body.expectedRevision,
      });
      await auditCodingWrite({
        action: "reviewer.code.write",
        actorUserId: ctx.userId,
        teamId: ctx.teamId,
        workflowId,
        codingValueId: res.ok ? res.codingValueId : null,
        denial: res.ok ? null : res.denial,
        metadata: { fieldId: body.fieldId },
      });
      if (!res.ok) {
        if (res.denial === "CODING_VALUE_CONFLICT") return sendCodingConflict(reply, res.current);
        return denyWith(reply, 409, res.denial);
      }
      return reply.code(200).send({ codingValueId: res.codingValueId, revision: res.revision });
    },
  );

  // ---------------------------------------------------------------------------
  // DISAGREEMENTS
  // ---------------------------------------------------------------------------
  app.get(
    "/v1/reviewer/disagreements",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const ctx = await resolveTeam(req, reply);
      if (!ctx) return reply;
      if (!requireReviewerRole(ctx)) return denyNoPermission(reply);
      const q = z
        .object({
          state: z.enum(DISAGREEMENT_STATES).optional(),
          limit: z.coerce.number().int().min(1).max(200).optional(),
          mine: z.string().optional(),
        })
        .parse(req.query ?? {});
      const rows = await listDisagreements({
        teamId: ctx.teamId,
        state: q.state,
        forUserId: q.mine === "true" ? ctx.userId : undefined,
        limit: q.limit,
        viewerUserId: ctx.userId,
      });
      // Team experience 2026-11-29 — every move but withdrawing your own
      // challenge needs review.adjudicate (the transition route below); say so
      // per viewer, so the page never offers a resolve it will refuse.
      const viewerMayAdjudicate = requireCap(ctx, "review.adjudicate");
      return reply.code(200).send({ disagreements: rows.map((r) => ({ ...r, viewerMayAdjudicate })) });
    },
  );

  app.post(
    "/v1/reviewer/work/:workflowId/disagree",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const ctx = await resolveTeam(req, reply);
      if (!ctx) return reply;
      if (await refuseWithoutReviewCapability(reply, ctx.teamId, "REVIEW_TASKS_AND_QUEUES")) return reply;
      if (!requireCap(ctx, "review.disagree")) return denyNoPermission(reply);
      const { workflowId } = z
        .object({ workflowId: z.string().uuid() })
        .parse(req.params);
      if (!(await workflowOpenToCaller(ctx, workflowId))) {
        return denyWith(reply, 409, "DISAGREEMENT_NOT_FOUND");
      }
      const body = FileDisagreementBody.parse(req.body);
      const res = await fileDisagreement({
        teamId: ctx.teamId,
        workflowId,
        originalDecisionId: body.originalDecisionId,
        challengerUserId: ctx.userId,
        rationale: body.rationale,
      });
      if (!res.ok) return denyWith(reply, 409, res.denial);
      return reply.code(201).send({ disagreementId: res.disagreementId });
    },
  );

  app.post(
    "/v1/reviewer/disagreements/:id/transition",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const ctx = await resolveTeam(req, reply);
      if (!ctx) return reply;
      if (await refuseWithoutReviewCapability(reply, ctx.teamId, "REVIEW_TASKS_AND_QUEUES")) return reply;
      const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
      const body = TransitionDisagreementBody.parse(req.body);
      const disagreement = await prisma.reviewerDisagreement.findFirst({
        where: { id, teamId: ctx.teamId },
        select: { workflowId: true, challengerUserId: true },
      });
      // PRO-R2Z-08 — WITHDRAWN is the challenger's own act: it takes the
      // capability that filed it (review.disagree), and the service keeps it
      // to the challenger. Every other move is adjudication.
      const withdrawingOwn =
        body.to === "WITHDRAWN" && disagreement !== null && disagreement.challengerUserId === ctx.userId;
      if (!requireCap(ctx, withdrawingOwn ? "review.disagree" : "review.adjudicate")) return denyNoPermission(reply);
      if (!(await itemWorkflowOpen(ctx, disagreement))) {
        return denyWith(reply, 409, "DISAGREEMENT_NOT_FOUND");
      }
      const res = await transitionDisagreement({
        teamId: ctx.teamId,
        disagreementId: id,
        to: body.to,
        actorUserId: ctx.userId,
        verdict: body.verdict,
        rationale: body.rationale,
      });
      if (!res.ok) {
        const denial = res.denial;
        if (denial === "DISAGREEMENT_SUPERSEDE_FAILED") {
          // Finding B — the superseding write failed and the whole resolution
          // rolled back with it: nothing was recorded.
          return reply.code(409).send({ denial, code: "DISAGREEMENT_SUPERSEDE_FAILED" });
        }
        return denyWith(reply, 409, denial, "code" in res ? (res as { code?: string | null }).code : null);
      }
      // F-11 — say what an overturned / partial resolution did to the review
      // ("already_superseded": the challenged decision was no longer current,
      // so the resolution changed no review).
      return reply.code(200).send({ ok: true, superseded: res.superseded ?? null });
    },
  );

  // ---------------------------------------------------------------------------
  // QC SAMPLES
  // ---------------------------------------------------------------------------
  app.get(
    "/v1/reviewer/qc/samples",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const ctx = await resolveTeam(req, reply);
      if (!ctx) return reply;
      if (!requireReviewerRole(ctx)) return denyNoPermission(reply);
      const q = z
        .object({
          state: z.string().optional(),
          mine: z.string().optional(),
          limit: z.coerce.number().int().min(1).max(200).optional(),
        })
        .parse(req.query ?? {});
      const rows = await listSamples({
        teamId: ctx.teamId,
        qcReviewerUserId: q.mine === "true" ? ctx.userId : undefined,
        state: q.state,
        limit: q.limit,
        viewerUserId: ctx.userId,
      });
      return reply.code(200).send({ samples: rows });
    },
  );

  app.post(
    "/v1/reviewer/qc/samples/:id/assign",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const ctx = await resolveTeam(req, reply);
      if (!ctx) return reply;
      if (await refuseWithoutReviewCapability(reply, ctx.teamId, "REVIEW_ASSIGNMENTS")) return reply;
      if (!requireCap(ctx, "review.assign")) return denyNoPermission(reply);
      const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
      const body = AssignQcBody.parse(req.body);
      const sample = await prisma.qcSample.findFirst({
        where: { id, teamId: ctx.teamId },
        select: { workflowId: true },
      });
      if (!(await itemWorkflowOpen(ctx, sample))) return denyWith(reply, 409, "QC_SAMPLE_NOT_FOUND");
      const res = await assignSample({
        teamId: ctx.teamId,
        sampleId: id,
        qcReviewerUserId: body.qcReviewerUserId,
        actorUserId: ctx.userId,
      });
      if (!res.ok) return denyWith(reply, 409, res.denial, "code" in res ? (res as { code?: string | null }).code : null);
      return reply.code(200).send({ ok: true });
    },
  );

  app.post(
    "/v1/reviewer/qc/samples/:id/verdict",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const ctx = await resolveTeam(req, reply);
      if (!ctx) return reply;
      if (await refuseWithoutReviewCapability(reply, ctx.teamId, "REVIEW_TASKS_AND_QUEUES")) return reply;
      if (!requireCap(ctx, "review.qc.verdict")) return denyNoPermission(reply);
      const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
      const body = QcVerdictBody.parse(req.body);
      const sample = await prisma.qcSample.findFirst({
        where: { id, teamId: ctx.teamId },
        select: { workflowId: true },
      });
      if (!(await itemWorkflowOpen(ctx, sample))) return denyWith(reply, 409, "QC_SAMPLE_NOT_FOUND");
      const res = await renderQcVerdict({
        teamId: ctx.teamId,
        sampleId: id,
        actorUserId: ctx.userId,
        verdict: body.verdict,
        failureReason: body.failureReason,
        rationale: body.rationale,
      });
      if (!res.ok) return denyWith(reply, 409, res.denial);
      return reply.code(200).send({ ok: true });
    },
  );

  // ---------------------------------------------------------------------------
  // PHASE 2A CLOSURE — Annotation Workspace
  // ---------------------------------------------------------------------------
  app.get(
    "/v1/reviewer/evidence/:evidenceId/annotations",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const ctx = await resolveTeam(req, reply);
      if (!ctx) return reply;
      const { evidenceId } = z
        .object({ evidenceId: z.string().uuid() })
        .parse(req.params);
      const res = await listAnnotationsForEvidence({
        teamId: ctx.teamId,
        evidenceId,
        viewerUserId: ctx.userId,
      });
      if (!res.ok) return denyWith(reply, 404, "EVIDENCE_NOT_FOUND" as never);
      return reply.code(200).send({ annotations: res.annotations });
    },
  );

  app.post(
    "/v1/reviewer/annotations/:id/reply",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const ctx = await resolveTeam(req, reply);
      if (!ctx) return reply;
      if (!requireCap(ctx, "review.annotate")) return denyNoPermission(reply);
      const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
      const body = z
        .object({ body: z.string().min(1).max(2000) })
        .parse(req.body);
      const res = await postAnnotationReply({
        teamId: ctx.teamId,
        parentAnnotationId: id,
        authorUserId: ctx.userId,
        body: body.body,
      });
      if (!res.ok) return denyWith(reply, 409, res.denial as never);
      return reply.code(201).send({ annotationId: res.annotationId });
    },
  );

  app.post(
    "/v1/reviewer/annotations/:id/resolve",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const ctx = await resolveTeam(req, reply);
      if (!ctx) return reply;
      if (!requireCap(ctx, "review.annotate")) return denyNoPermission(reply);
      const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
      const res = await resolveAnnotation({
        teamId: ctx.teamId,
        annotationId: id,
        actorUserId: ctx.userId,
      });
      if (!res.ok) return denyWith(reply, 409, res.denial as never);
      return reply.code(200).send({ ok: true });
    },
  );

  app.post(
    "/v1/reviewer/annotations/bulk-resolve",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const ctx = await resolveTeam(req, reply);
      if (!ctx) return reply;
      if (!requireCap(ctx, "review.annotate")) return denyNoPermission(reply);
      const body = z
        .object({ annotationIds: z.array(z.string().uuid()).max(200) })
        .parse(req.body);
      const res = await bulkResolveAnnotations({
        teamId: ctx.teamId,
        annotationIds: body.annotationIds,
        actorUserId: ctx.userId,
      });
      if (!res.ok) return denyWith(reply, 409, res.denial as never);
      return reply.code(200).send({ resolved: res.resolved });
    },
  );

  // ---------------------------------------------------------------------------
  // PHASE 2A CLOSURE — Bulk operations
  // ---------------------------------------------------------------------------
  app.post(
    "/v1/reviewer/bulk/assign",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const ctx = await resolveTeam(req, reply);
      if (!ctx) return reply;
      if (await refuseWithoutReviewCapability(reply, ctx.teamId, "BULK_REVIEW_OPERATIONS")) return reply;
      if (!requireCap(ctx, "review.bulk") || !requireCap(ctx, "review.assign")) {
        return denyNoPermission(reply);
      }
      const body = z
        .object({
          assigneeUserId: z.string().uuid(),
          workflowIds: z.array(z.string().uuid()).min(1).max(100),
        })
        .parse(req.body);
      if (!(await bulkGate(req, reply, ctx, body.workflowIds, "ASSIGN"))) return reply;
      const res = await bulkAssign({
        teamId: ctx.teamId,
        actorUserId: ctx.userId,
        assigneeUserId: body.assigneeUserId,
        workflowIds: body.workflowIds,
      });
      if (!res.ok) return denyWith(reply, 409, res.denial);
      await auditBulkAssign({
        actorUserId: ctx.userId,
        teamId: ctx.teamId,
        assigneeUserId: body.assigneeUserId,
        outcomes: res.outcomes,
      });
      return reply.code(200).send(res);
    },
  );

  app.post(
    "/v1/reviewer/bulk/decide",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const ctx = await resolveTeam(req, reply);
      if (!ctx) return reply;
      if (await refuseWithoutReviewCapability(reply, ctx.teamId, "BULK_REVIEW_OPERATIONS")) return reply;
      if (!requireCap(ctx, "review.bulk") || !requireCap(ctx, "review.decide")) {
        return denyNoPermission(reply);
      }
      const body = z
        .object({
          verdict: z.enum(REVIEWER_VERDICTS),
          rationale: z.string().max(240).optional(),
          workflowIds: z.array(z.string().uuid()).min(1).max(100),
        })
        .parse(req.body);
      if (!(await bulkGate(req, reply, ctx, body.workflowIds, "DECIDE"))) return reply;
      const res = await bulkDecide({
        teamId: ctx.teamId,
        actorUserId: ctx.userId,
        verdict: body.verdict,
        rationale: body.rationale,
        workflowIds: body.workflowIds,
      });
      if (isBulkRefusal(res)) return denyWith(reply, 409, res.denial);
      // D52 — the verdict is a coded value; it is not copied into the row.
      await auditBulkCodingWrites({
        action: "reviewer.code.bulk_decide",
        actorUserId: ctx.userId,
        teamId: ctx.teamId,
        outcomes: res.outcomes,
        metadata: {},
      });
      return reply.code(res.httpStatus).send(res);
    },
  );

  app.post(
    "/v1/reviewer/bulk/code",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply: FastifyReply) => {
      const ctx = await resolveTeam(req, reply);
      if (!ctx) return reply;
      if (await refuseWithoutReviewCapability(reply, ctx.teamId, "BULK_REVIEW_OPERATIONS")) return reply;
      if (!requireCap(ctx, "review.bulk") || !requireCap(ctx, "review.code")) {
        return denyNoPermission(reply);
      }
      const body = z
        .object({
          fieldSlug: z.string().min(1).max(80),
          value: z.record(z.string(), z.unknown()),
          workflowIds: z.array(z.string().uuid()).min(1).max(100),
        })
        .parse(req.body);
      if (!(await bulkGate(req, reply, ctx, body.workflowIds, "CODE"))) return reply;
      const res = await bulkCode({
        teamId: ctx.teamId,
        actorUserId: ctx.userId,
        fieldSlug: body.fieldSlug,
        value: body.value,
        workflowIds: body.workflowIds,
      });
      if (isBulkRefusal(res)) return denyWith(reply, 409, res.denial);
      await auditBulkCodingWrites({
        action: "reviewer.code.bulk_write",
        actorUserId: ctx.userId,
        teamId: ctx.teamId,
        outcomes: res.outcomes,
        metadata: { fieldSlug: body.fieldSlug },
      });
      return reply.code(res.httpStatus).send(res);
    },
  );
}
