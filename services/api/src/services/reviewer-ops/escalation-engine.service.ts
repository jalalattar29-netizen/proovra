/**
 * Phase 25 — Reviewer escalation engine.
 *
 * The single writer of `review_escalations`. Every escalation lifecycle
 * mutation goes through this service so the catalog enforcement +
 * fingerprint deduplication + audit + metrics + operational-incident
 * fan-out happen in exactly one place.
 *
 * Hard invariants:
 *   - Reason / status strings are validated against the shared catalogs
 *     before they hit the DB; the schema column is VARCHAR so the
 *     service is the validator.
 *   - Idempotency: the fingerprint `${workflowId}:${reason}:${dayBucket}`
 *     is unique per (teamId, fingerprint). A duplicate insert bumps
 *     `reviewer_escalation_duplicate_blocked_total` and returns the
 *     existing row — no exception thrown to the caller.
 *   - `safeSummary` is bounded (400 chars) and scrubbed against the
 *     forbidden-overclaim phrase catalog.
 *   - Status transitions follow the shared
 *     `isAllowedEscalationStatusTransition` matrix; invalid transitions
 *     surface a `REVIEW_INVALID_TRANSITION` error code.
 *   - HIGH / CRITICAL escalations open a Phase 21 operational incident
 *     via the existing `recordIncident` helper. WARNING / INFO do not.
 */

import { createHash, randomUUID } from "node:crypto";
import { triggerEscalationCreated } from "../automation/automation-triggers.js";

import type {
  Prisma,
  PrismaClient,
  ReviewEscalation as DbEscalation,
} from "@prisma/client";
import {
  REVIEW_ESCALATION_ACTIVE_STATUSES,
  REVIEW_ESCALATION_REASONS,
  compareReviewEscalationsBySeverity,
  escalationForcesIndependentReview,
  escalationIndependenceCause,
  REVIEWER_DISAGREEMENT_ESCALATION_REASON,
  defaultRequiresIndependentReview,
  isAllowedEscalationStatusTransition,
  isReviewOpenDbStatus,
  isTerminalReviewEscalationStatus,
  selectGoverningEscalation,
  stringContainsForbiddenOverclaim,
  type EscalationMoveVerdict,
  type ReviewEscalationReason,
  type ReviewEscalationStatus,
  type StuckReasonCode,
} from "@proovra/shared";

import { prisma as defaultPrisma } from "../../db.js";
import { bump } from "../ops/metrics.service.js";
import { safeEmitSecurityEvent } from "../security/security-event.service.js";
import { recordIncident, resolveConditionFromSourceRecovery } from "../observability/incident.service.js";
import { emitTenantAudit } from "../audit/tenant-audit.service.js";
import { evidenceVisibleThroughCasesWhere } from "../cases/case-visibility.js";
import {
  AssigneeEligibilityError,
  assertWorkAssigneeEligible,
} from "../assignment/assignee-eligibility.js";
import { withinAssignmentWrite } from "../assignment/assignment-write.js";
import { notifyEscalationRaised } from "../review-operations/review-notifications.service.js";

// -----------------------------------------------------------------------------
// Error
// -----------------------------------------------------------------------------

/**
 * The decision and the escalation row are ONE write: the authority reads the
 * placement it relies on under a share lock held until the row commits
 * (members re-audit B5 — the archive-versus-assign race).
 */
const withinWrite = withinAssignmentWrite;

async function assertEscalationAssigneeEligible(
  client: PrismaClient,
  input: { teamId: string; assigneeUserId: string; evidenceId: string | null },
): Promise<void> {
  try {
    await assertWorkAssigneeEligible(
      {
        workspaceId: input.teamId,
        assigneeUserId: input.assigneeUserId,
        permission: "evidence_request.review",
        evidenceId: input.evidenceId,
      },
      client,
      { inTransaction: true, placementRule: "review" },
    );
  } catch (err) {
    if (err instanceof AssigneeEligibilityError) {
      throw new EscalationEngineError(
        err.reason === "NOT_PLACED" ? "REVIEW_ASSIGNEE_NOT_PLACED" : "REVIEW_ASSIGNEE_NOT_ELIGIBLE",
      );
    }
    throw err;
  }
}

/** The same authority as a yes/no, for the default (unnamed) assignee. */
async function escalationAssigneeStillEligible(
  client: PrismaClient,
  input: { teamId: string; assigneeUserId: string; evidenceId: string | null },
): Promise<boolean> {
  try {
    await assertEscalationAssigneeEligible(client, input);
    return true;
  } catch (err) {
    if (err instanceof EscalationEngineError) return false;
    throw err;
  }
}

export class EscalationEngineError extends Error {
  constructor(
    public readonly code:
      | "REVIEW_ESCALATION_NOT_FOUND"
      | "REVIEW_ESCALATION_TERMINAL"
      | "REVIEW_INVALID_TRANSITION"
      | "REVIEW_WORKFLOW_NOT_FOUND"
      | "REVIEW_NOTE_REQUIRED"
      | "REVIEW_PERMISSION_DENIED"
      | "REVIEW_ASSIGNEE_NOT_ELIGIBLE"
      | "REVIEW_ASSIGNEE_NOT_PLACED",
    public readonly details?: Record<string, unknown>,
  ) {
    super(code);
    this.name = "EscalationEngineError";
  }
}

// -----------------------------------------------------------------------------
// Projection — operator-safe escalation row.
// -----------------------------------------------------------------------------

export type EscalationProjection = {
  id: string;
  teamId: string;
  workflowId: string;
  workflowInstanceId: string | null;
  evidenceId: string | null;
  reason: ReviewEscalationReason;
  severity: "INFO" | "WARNING" | "HIGH" | "CRITICAL";
  status: ReviewEscalationStatus;
  safeSummary: string;
  createdByUserId: string | null;
  assignedToUserId: string | null;
  acknowledgedAtUtc: string | null;
  acknowledgedByUserId: string | null;
  resolvedAtUtc: string | null;
  resolvedByUserId: string | null;
  resolutionNote: string | null;
  suppressedAtUtc: string | null;
  suppressionReason: string | null;
  incidentId: string | null;
  createdAt: string;
  updatedAt: string;
  /** T-013/T-019 — whether this escalation forces an independent second review. */
  forcesIndependentReview: boolean;
  /** 2026-11-27 — why it requires independence (null = administrative). */
  independenceCause: "independent_review_requested" | "integrity_escalation" | "legacy_escalation" | null;
  independenceNote: string | null;
  /**
   * The viewer's allowed moves on this escalation, computed with the same rule
   * the mutation enforces (escalationMoveRefusal). Present when a route stated
   * who is viewing.
   */
  viewerActions?: EscalationMoveVerdict[];
};

export function projectEscalation(row: DbEscalation): EscalationProjection {
  return {
    id: row.id,
    teamId: row.teamId,
    workflowId: row.workflowId,
    workflowInstanceId: row.workflowInstanceId,
    evidenceId: row.evidenceId,
    reason: row.reason as ReviewEscalationReason,
    severity: row.severity as EscalationProjection["severity"],
    status: row.status as ReviewEscalationStatus,
    safeSummary: row.safeSummary,
    createdByUserId: row.createdByUserId,
    assignedToUserId: row.assignedToUserId,
    acknowledgedAtUtc: row.acknowledgedAtUtc?.toISOString() ?? null,
    acknowledgedByUserId: row.acknowledgedByUserId,
    resolvedAtUtc: row.resolvedAtUtc?.toISOString() ?? null,
    resolvedByUserId: row.resolvedByUserId,
    resolutionNote: row.resolutionNote,
    suppressedAtUtc: row.suppressedAtUtc?.toISOString() ?? null,
    suppressionReason: row.suppressionReason,
    incidentId: row.incidentId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    forcesIndependentReview: escalationForcesIndependentReview(row),
    independenceCause: escalationIndependenceCause(row),
    independenceNote: (row as { independenceNote?: string | null }).independenceNote ?? null,
  };
}

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

const REASON_SET = new Set<string>(REVIEW_ESCALATION_REASONS);
const SEVERITY_SET = new Set<string>(["INFO", "WARNING", "HIGH", "CRITICAL"]);

function dayBucket(now: Date): string {
  return now.toISOString().slice(0, 10); // YYYY-MM-DD
}

function buildFingerprint(input: {
  workflowId: string;
  reason: ReviewEscalationReason;
  now: Date;
}): string {
  const raw = `${input.workflowId}:${input.reason}:${dayBucket(input.now)}`;
  return createHash("sha256").update(raw).digest("hex").slice(0, 64);
}

function sanitiseSummary(summary: string): string {
  const trimmed = summary.trim().slice(0, 400);
  if (stringContainsForbiddenOverclaim(trimmed)) {
    // Strip the overclaim by replacing the string with a safe stub.
    // Operators see "[summary withheld — wording violation]" so the
    // escalation still surfaces but never carries the bad phrase.
    return "[summary withheld — wording violation]";
  }
  return trimmed.length > 0 ? trimmed : "Escalation raised by reviewer ops engine.";
}

function sanitiseNote(note: string): string {
  const trimmed = note.trim().slice(0, 400);
  if (stringContainsForbiddenOverclaim(trimmed)) {
    return "[note withheld — wording violation]";
  }
  return trimmed;
}

// -----------------------------------------------------------------------------
// Create / get-or-create
// -----------------------------------------------------------------------------

export type CreateEscalationInput = {
  teamId: string;
  workflowId: string;
  reason: ReviewEscalationReason;
  /** Bounded to 400 chars; wording is scrubbed by the service. */
  safeSummary: string;
  /**
   * The SYSTEM's own wording for the operational condition a HIGH/CRITICAL
   * escalation opens, as a catalogue code. Automatic escalations pass one;
   * a person's escalation omits it and the condition shows their note as
   * written (user-authored text is never machine-translated).
   */
  conditionMessage?:
    | { code: "ops.review.escalation.overdue_auto" }
    | { code: "ops.review.escalation.stuck_auto"; stuck: StuckReasonCode };
  severity?: "INFO" | "WARNING" | "HIGH" | "CRITICAL";
  workflowInstanceId?: string | null;
  evidenceId?: string | null;
  createdByUserId?: string | null;
  assignedToUserId?: string | null;
  /**
   * Review remediation 2026-11-27 — the raiser explicitly asked for an
   * independent second decision. Integrity reasons and the explicit
   * INDEPENDENT_REVIEW_REQUESTED reason always store true; every other
   * (administrative) escalation stores this value (default false).
   */
  requireIndependentReview?: boolean;
  /** Why independence was requested (bounded to 400 chars). */
  independenceNote?: string | null;
  /** Bypass fingerprint dedup. Routes pass `false`; the reconcile job
   *  passes `false` too. The only legitimate `true` case is the
   *  manual operator route. */
  bypassDedup?: boolean;
  /**
   * 2026-10-23 — leave the escalation UNASSIGNED so it reaches the
   * workspace's owners and admins (the inbox shows unassigned open
   * escalations to them). A reviewer escalating their own review must not
   * have it routed back to themselves as the current assignee.
   */
  routeToWorkspaceAdmins?: boolean;
  /**
   * The caller already moved the workflow and set its escalation level,
   * time and reason (a reviewer's Escalate); only the active-escalation
   * pointer is recorded here, so the level is never counted twice.
   */
  workflowCountersAlreadySet?: boolean;
  /**
   * The caller runs this inside its own transaction (a reviewer's Escalate).
   * The security event and the platform audit append are then NOT run here:
   * they come back as `afterCommit` for the caller to run once its
   * transaction has committed — so a rolled-back escalation is never
   * announced, and the transaction never holds the platform-wide audit lock
   * (third audit).
   */
  deferAuditToCaller?: boolean;
};

export type CreateEscalationResult =
  | {
      ok: true;
      created: boolean;
      escalation: EscalationProjection;
      /** Present when deferAuditToCaller was set: run it after commit. */
      afterCommit?: () => Promise<void>;
    }
  | { ok: false; code: "REVIEW_WORKFLOW_NOT_FOUND" | "REVIEW_PERMISSION_DENIED" };

export async function createEscalation(
  input: CreateEscalationInput,
  client: PrismaClient = defaultPrisma,
): Promise<CreateEscalationResult> {
  // Catalog guards — the caller passed a typed value, but routes
  // ingest user JSON so we re-validate at the service boundary.
  if (!REASON_SET.has(input.reason)) {
    return { ok: false, code: "REVIEW_PERMISSION_DENIED" };
  }
  const severity = input.severity ?? "WARNING";
  if (!SEVERITY_SET.has(severity)) {
    return { ok: false, code: "REVIEW_PERMISSION_DENIED" };
  }

  // Confirm workflow belongs to the team.
  const workflow = await client.evidenceReviewWorkflow.findFirst({
    where: { id: input.workflowId, teamId: input.teamId },
    select: {
      id: true,
      evidenceId: true,
      assignedToUserId: true,
      escalationLevel: true,
      status: true,
      escalationReason: true,
      // Phase 6 — workflow-row template trio (Phase 4 stamped). Read
      // here so escalation traceability does NOT need an extra join.
      templateSlug: true,
      templateVersion: true,
      templateDbId: true,
    },
  });
  if (!workflow) return { ok: false, code: "REVIEW_WORKFLOW_NOT_FOUND" };

  // Phase 6 — Resolve template provenance trio for escalation audit
  // traceability. Identity propagation ONLY: no policy decision is
  // taken from this. We read the trio first from the workflow row
  // (Phase 4 stamped); if all three are NULL we fall back to the
  // Evidence row (Phase T stamped). Wrapped in try/catch — a
  // propagation failure must never break the escalation lifecycle.
  let templateProvenance: {
    templateSlug: string | null;
    templateVersion: number | null;
    templateDbId: string | null;
  } = {
    templateSlug: workflow.templateSlug ?? null,
    templateVersion: workflow.templateVersion ?? null,
    templateDbId: workflow.templateDbId ?? null,
  };
  if (
    templateProvenance.templateSlug == null &&
    templateProvenance.templateVersion == null &&
    templateProvenance.templateDbId == null &&
    workflow.evidenceId
  ) {
    try {
      const evidenceTrio = await client.evidence.findUnique({
        where: { id: workflow.evidenceId },
        select: {
          templateSlug: true,
          templateVersion: true,
          templateDbId: true,
        },
      });
      if (evidenceTrio) {
        templateProvenance = {
          templateSlug: evidenceTrio.templateSlug ?? null,
          templateVersion: evidenceTrio.templateVersion ?? null,
          templateDbId: evidenceTrio.templateDbId ?? null,
        };
      }
    } catch {
      // Identity propagation failure must NEVER break escalation flow.
      // Leave trio NULL and continue.
    }
  }

  const now = new Date();
  const summary = sanitiseSummary(input.safeSummary);
  const uniqueFingerprint = () =>
    createHash("sha256").update(`${input.workflowId}:${input.reason}:${now.toISOString()}:${randomUUID()}`).digest("hex").slice(0, 64);
  // A deliberate escalation (bypassDedup) is its OWN row: the per-day
  // fingerprint would make a second one the same day collide with the first
  // on (team_id, fingerprint) — a 500 instead of an escalation (2026-10-23).
  let fingerprint = input.bypassDedup
    ? uniqueFingerprint()
    : buildFingerprint({
        workflowId: input.workflowId,
        reason: input.reason,
        now,
      });

  // Try the dedup'd insert first.
  if (!input.bypassDedup) {
    const existing = await client.reviewEscalation.findUnique({
      where: { teamId_fingerprint: { teamId: input.teamId, fingerprint } },
    });
    // WORKFLOW-020: the dedupe holds a repeat against something still open. A
    // PERSON raising the same reason after it was resolved is a new escalation;
    // handing them back the resolved row opened nothing and answered 200. The
    // automatic sweeps keep the old answer, which is their storm protection.
    const reraisedByPerson =
      existing !== null &&
      isTerminalReviewEscalationStatus(existing.status as ReviewEscalationStatus) &&
      !!input.createdByUserId;
    if (existing && !reraisedByPerson) {
      bump("reviewer_escalation_duplicate_blocked_total");
      return {
        ok: true,
        created: false,
        escalation: projectEscalation(existing),
      };
    }
    if (reraisedByPerson) fingerprint = uniqueFingerprint();
  }

  // An escalation gives its assignee work, so the ONE assignee rule decides
  // who holds it (members audit, owner decision 5), inside the write:
  //   - a NAMED assignee must pass it, or the escalation is refused;
  //   - with none named, the escalation defaults to the workflow's current
  //     assignee — but only when that person STILL passes it. Eligibility at
  //     assignment time is not eligibility now: they may since have been
  //     suspended, removed, taken off the case or left without a group
  //     (re-audit B1). A default that no longer passes leaves the escalation
  //     UNASSIGNED — never refused: an automatic SLA escalation must still be
  //     raised, and an unassigned open escalation reaches the workspace's
  //     owners and admins, where a stale assignee would leave it stuck.
  const escalationEvidenceId = input.evidenceId ?? workflow.evidenceId;
  const created = await withinWrite(client, async (tx) => {
    let assignedToUserId: string | null = null;
    if (!input.routeToWorkspaceAdmins) {
      if (input.assignedToUserId) {
        await assertEscalationAssigneeEligible(tx, {
          teamId: input.teamId,
          assigneeUserId: input.assignedToUserId,
          evidenceId: escalationEvidenceId,
        });
        assignedToUserId = input.assignedToUserId;
      } else if (workflow.assignedToUserId) {
        const stillEligible = await escalationAssigneeStillEligible(tx, {
          teamId: input.teamId,
          assigneeUserId: workflow.assignedToUserId,
          evidenceId: escalationEvidenceId,
        });
        assignedToUserId = stillEligible ? workflow.assignedToUserId : null;
      }
    }
    return tx.reviewEscalation.create({
      data: {
        teamId: input.teamId,
        workflowId: input.workflowId,
        workflowInstanceId: input.workflowInstanceId ?? null,
        evidenceId: escalationEvidenceId,
        reason: input.reason,
        severity,
        status: "OPEN",
        safeSummary: summary,
        createdByUserId: input.createdByUserId ?? null,
        assignedToUserId,
        fingerprint,
        requiresIndependentReview: defaultRequiresIndependentReview(String(input.reason), input.requireIndependentReview === true),
        independenceNote: input.independenceNote ? input.independenceNote.trim().slice(0, 400) || null : null,
      },
    });
  });

  /**
   * ARCH-005 (2026-08-07) — ESCALATION_CREATED, on the same client that wrote
   * the escalation. The dedupe above (`existing`) already collapses a repeated
   * escalation onto one row, and the producer's source-event identity collapses
   * a repeated dispatch onto one run, so the two agree.
   */
  await triggerEscalationCreated(client, {
    teamId: input.teamId,
    escalationId: created.id,
    context: {
      severity: String(severity),
      status: "OPEN",
      reason: String(input.reason),
    },
  });

  bump("reviewer_escalation_created_total");


  // Update the workflow's escalation counters, then derive the denormalised
  // pointer (T-050): it names the highest-severity ACTIVE escalation, so a
  // newer lower-severity escalation never displaces a higher one.
  if (!input.workflowCountersAlreadySet) {
    await client.evidenceReviewWorkflow.update({
      where: { id: input.workflowId },
      data: {
        escalationLevel: workflow.escalationLevel + 1,
        escalatedAtUtc: now,
        // A review held ESCALATED by a reviewer disagreement keeps that marker:
        // a later (e.g. overdue) escalation never lifts the disagreement's
        // independent-review requirement.
        escalationReason:
          workflow.status === "ESCALATED" && workflow.escalationReason === REVIEWER_DISAGREEMENT_ESCALATION_REASON
            ? workflow.escalationReason
            : input.reason,
        // F-29 — who raised it (null for the automatic sweep).
        escalatedByUserId: input.createdByUserId ?? null,
      },
    });
  }
  await repointActiveEscalation({ teamId: input.teamId, workflowId: input.workflowId }, client);

  // HIGH / CRITICAL escalations open a Phase 21 incident.
  let linkedIncidentId: string | null = null;
  if (severity === "HIGH" || severity === "CRITICAL") {
    try {
      const inc = await recordIncident({
        sourceId: "review.escalation",
        teamId: input.teamId,
        category: "GOVERNANCE",
        severity: severity === "CRITICAL" ? "CRITICAL" : "HIGH",
        fingerprint: `review-escalation:${input.reason}:${input.workflowId}`,
        message:
          input.conditionMessage?.code === "ops.review.escalation.stuck_auto"
            ? {
                code: "ops.review.escalation.stuck_auto",
                params: { reason: String(input.reason), stuck: input.conditionMessage.stuck },
              }
            : input.conditionMessage?.code === "ops.review.escalation.overdue_auto"
              ? { code: "ops.review.escalation.overdue_auto", params: { reason: String(input.reason) } }
              : { code: "ops.review.escalation", params: { reason: String(input.reason), note: summary } },
        relatedEvidenceId: workflow.evidenceId,
        runbookSlug:
          input.reason === "REVIEW_OVERDUE" ||
          input.reason === "FIRST_REVIEW_OVERDUE" ||
          input.reason === "COMPLETION_OVERDUE"
            ? "reviewer-sla-breach"
            : "reviewer-escalation-backlog",
        metadata: {
          workflowId: input.workflowId,
          escalationId: created.id,
          reason: input.reason,
          // Phase 6 — template provenance trio for downstream
          // traceability. Identity-only; never drives policy.
          templateSlug: templateProvenance.templateSlug,
          templateVersion: templateProvenance.templateVersion,
          templateDbId: templateProvenance.templateDbId,
        },
      });
      linkedIncidentId = inc.incident.id;
      await client.reviewEscalation.update({
        where: { id: created.id },
        data: { incidentId: linkedIncidentId },
      });
    } catch {
      /* incident creation is best-effort; never breaks escalation flow */
    }
  }

  const announce = async (auditClient: PrismaClient) => {
  safeEmitSecurityEvent({
    teamId: input.teamId,
    eventType: "reviewer_escalation_created",
    severity: severity === "CRITICAL" ? "HIGH" : severity === "HIGH" ? "HIGH" : severity === "WARNING" ? "WARNING" : "INFO",
    details: {
      escalationId: created.id,
      workflowId: input.workflowId,
      reason: input.reason,
      severity,
      actorUserId: input.createdByUserId ?? null,
      assignedToUserId: created.assignedToUserId,
      incidentId: linkedIncidentId,
      // Phase 6 — template provenance trio for downstream
      // traceability. Identity-only; never drives policy.
      templateSlug: templateProvenance.templateSlug,
      templateVersion: templateProvenance.templateVersion,
      templateDbId: templateProvenance.templateDbId,
    },
  });

  await emitTenantAudit(
    {
      action: "reviewer.escalation.create",
      outcome: "success",
      severity: severity === "CRITICAL" || severity === "HIGH" ? "warning" : "info",
      sourceApp: "API",
      actorUserId: input.createdByUserId ?? null,
      workspaceId: input.teamId,
      resourceType: "review_escalation",
      resourceId: created.id,
      metadata: {
        workflowId: input.workflowId,
        reason: input.reason,
        severity,
        incidentId: linkedIncidentId,
        // Phase 6 — template provenance trio for downstream
        // traceability. Identity-only; never drives policy.
        templateSlug: templateProvenance.templateSlug,
        templateVersion: templateProvenance.templateVersion,
        templateDbId: templateProvenance.templateDbId,
      },
    },
    auditClient,
  );
  // T-170 — a PERSON raised it: whoever now holds it is told (never the
  // person who raised it). Every creator reaches this one place.
  if (input.createdByUserId) {
    await notifyEscalationRaised(
      {
        workflow: {
          id: input.workflowId,
          teamId: input.teamId,
          evidenceId: workflow.evidenceId,
          assignedToUserId: workflow.assignedToUserId,
        },
        escalationAssigneeUserId: created.assignedToUserId,
        raisedByUserId: input.createdByUserId,
      },
      auditClient,
    ).catch(() => null);
  }
  };
  if (!input.deferAuditToCaller) await announce(client);

  return {
    ok: true,
    created: true,
    escalation: projectEscalation({
      ...created,
      incidentId: linkedIncidentId,
    } as DbEscalation),
    ...(input.deferAuditToCaller ? { afterCommit: () => announce(defaultPrisma) } : {}),
  };
}

// -----------------------------------------------------------------------------
// Status transitions
// -----------------------------------------------------------------------------

type TransitionContext = {
  teamId: string;
  escalationId: string;
  actorUserId: string;
};

/**
 * An actor is reached by the record rule like everywhere else; a null actor is
 * PROOVRA's own resolve and reads the row as a machine.
 */
async function loadAndAssertOpen(
  ctx: Pick<TransitionContext, "escalationId" | "teamId"> & { actorUserId: string | null },
  client: PrismaClient,
): Promise<DbEscalation> {
  const row = await client.reviewEscalation.findFirst({
    where: {
      id: ctx.escalationId,
      teamId: ctx.teamId,
      ...(ctx.actorUserId
        ? { workflow: { evidence: evidenceVisibleThroughCasesWhere(ctx.actorUserId) } }
        : {}),
    },
  });
  if (!row) throw new EscalationEngineError("REVIEW_ESCALATION_NOT_FOUND");
  if (isTerminalReviewEscalationStatus(row.status as ReviewEscalationStatus)) {
    throw new EscalationEngineError("REVIEW_ESCALATION_TERMINAL");
  }
  return row;
}

function assertTransition(
  from: ReviewEscalationStatus,
  to: ReviewEscalationStatus,
): void {
  if (!isAllowedEscalationStatusTransition(from, to)) {
    throw new EscalationEngineError("REVIEW_INVALID_TRANSITION", { from, to });
  }
}

/**
 * PRO-092 (FEATURES-10) — EVERY MOVE IS A COMPARE-AND-SWAP ON THE STATUS IT
 * WAS CHECKED FROM.
 *
 * Each transition read the row, asserted it open and the edge allowed, and
 * then updated by id alone. A resolve and a suppress that both read OPEN both
 * wrote: the row ended RESOLVED (or SUPPRESSED) with both `resolvedAtUtc` and
 * `suppressedAtUtc` set, and both moves were audited. The write now carries
 * the status that was read; a move that lost the race changes nothing and is
 * refused with the status it found (409), exactly as a sequential retry is.
 */
async function swapEscalationStatus(
  client: PrismaClient | Prisma.TransactionClient,
  row: DbEscalation,
  to: ReviewEscalationStatus,
  data: Prisma.ReviewEscalationUncheckedUpdateManyInput,
): Promise<DbEscalation> {
  const swapped = await client.reviewEscalation.updateMany({
    where: { id: row.id, teamId: row.teamId, status: row.status },
    data,
  });
  if (swapped.count !== 1) {
    const now = await client.reviewEscalation.findUnique({
      where: { id: row.id },
      select: { status: true },
    });
    const current = (now?.status ?? row.status) as ReviewEscalationStatus;
    if (isTerminalReviewEscalationStatus(current)) {
      throw new EscalationEngineError("REVIEW_ESCALATION_TERMINAL");
    }
    throw new EscalationEngineError("REVIEW_INVALID_TRANSITION", { from: current, to });
  }
  return client.reviewEscalation.findUniqueOrThrow({ where: { id: row.id } });
}

export async function acknowledgeEscalation(
  input: TransitionContext,
  client: PrismaClient = defaultPrisma,
): Promise<EscalationProjection> {
  const row = await loadAndAssertOpen(input, client);
  assertTransition(row.status as ReviewEscalationStatus, "ACKNOWLEDGED");
  const now = new Date();
  const updated = await swapEscalationStatus(client, row, "ACKNOWLEDGED", {
    status: "ACKNOWLEDGED",
    acknowledgedAtUtc: now,
    acknowledgedByUserId: input.actorUserId,
  });
  bump("reviewer_escalation_acknowledged_total");
  safeEmitSecurityEvent({
    teamId: input.teamId,
    eventType: "reviewer_escalation_acknowledged",
    severity: "INFO",
    details: { escalationId: row.id, actorUserId: input.actorUserId },
  });
  await auditEscalationMove("reviewer.escalation.acknowledge", row, input, client);
  return projectEscalation(updated);
}

export async function reassignEscalation(
  input: TransitionContext & { newAssigneeUserId: string },
  client: PrismaClient = defaultPrisma,
): Promise<EscalationProjection> {
  const row = await loadAndAssertOpen(input, client);
  assertTransition(row.status as ReviewEscalationStatus, "REASSIGNED");
  // The authority decides inside the write (re-audit B5).
  const updated = await withinWrite(client, async (tx) => {
    await assertEscalationAssigneeEligible(tx, {
      teamId: input.teamId,
      assigneeUserId: input.newAssigneeUserId,
      evidenceId: row.evidenceId ?? null,
    });
    return swapEscalationStatus(tx, row, "REASSIGNED", {
      status: "REASSIGNED",
      assignedToUserId: input.newAssigneeUserId,
    });
  });
  safeEmitSecurityEvent({
    teamId: input.teamId,
    eventType: "reviewer_escalation_reassigned",
    severity: "INFO",
    details: {
      escalationId: row.id,
      newAssigneeUserId: input.newAssigneeUserId,
      actorUserId: input.actorUserId,
    },
  });
  await auditEscalationMove("reviewer.escalation.reassign", row, input, client, {
    newAssigneeUserId: input.newAssigneeUserId,
  });
  return projectEscalation(updated);
}

/**
 * T-016 (Team remediation, 2026-11-24) — THE TWO-PERSON RULE IS NEVER LIFTED BY
 * THE PERSON IT CONSTRAINS.
 *
 * An escalation that forces an independent second review
 * (`escalationForcesIndependentReview`) on a review that is still open may be
 * resolved or suppressed only by an OWNER or ADMIN who is neither the review's
 * assignee nor a decider in its current round. Before, any reviewer-capable
 * member could resolve it — the assignee included — and the requirement went
 * with it. An automatic sweep escalation (which forces nothing) and an
 * escalation on a finished review keep the old rule; PROOVRA's own resolve on
 * a final verdict or a Close (`systemFinish`) is exempt.
 *
 * Refusals are audited (`reviewer.escalation.resolve_refused`, outcome denied).
 */
/**
 * The pure form of the rule below (review remediation 2026-11-27): the reason
 * this actor may not resolve / suppress this escalation, or null. Projections
 * (Monitoring, the Review page) and the mutation use the same function.
 */
export function escalationMoveRefusal(input: {
  escalation: { reason: string; createdByUserId?: string | null; requiresIndependentReview?: boolean | null };
  workflow: { status: string; assignedToUserId: string | null } | null;
  actorUserId: string;
  actorRole: string | null;
  actorDecidedThisRound: boolean;
}): "independent_resolver_required" | "resolver_is_assignee" | "resolver_decided_this_round" | null {
  if (!escalationForcesIndependentReview(input.escalation)) return null;
  if (!input.workflow || !isReviewOpenDbStatus(String(input.workflow.status))) return null;
  if (input.actorRole !== "OWNER" && input.actorRole !== "ADMIN") return "independent_resolver_required";
  if (input.workflow.assignedToUserId === input.actorUserId) return "resolver_is_assignee";
  if (input.actorDecidedThisRound) return "resolver_decided_this_round";
  return null;
}

export async function assertEscalationActorIndependent(
  row: Pick<DbEscalation, "id" | "teamId" | "workflowId" | "reason" | "createdByUserId"> & { requiresIndependentReview?: boolean | null },
  actor: { userId: string; role?: string | null; move: "resolve" | "suppress" },
  client: PrismaClient | Prisma.TransactionClient = defaultPrisma,
): Promise<void> {
  if (!escalationForcesIndependentReview(row)) return;
  const wf = await client.evidenceReviewWorkflow.findUnique({
    where: { id: row.workflowId },
    select: { status: true, assignedToUserId: true, decisionRound: true },
  });
  if (!wf || !isReviewOpenDbStatus(String(wf.status))) return;
  let role = actor.role;
  if (role === undefined) {
    const member = await client.teamMember.findFirst({
      where: { teamId: row.teamId, userId: actor.userId, status: "ACTIVE" },
      select: { role: true },
    });
    role = member?.role ?? null;
  }
  const decided = await client.workflowReviewDecision.findFirst({
    where: { workflowId: row.workflowId, round: wf.decisionRound, reviewerUserId: actor.userId },
    select: { stage: true },
  });
  const reason = escalationMoveRefusal({
    escalation: row,
    workflow: { status: String(wf.status), assignedToUserId: wf.assignedToUserId },
    actorUserId: actor.userId,
    actorRole: role ?? null,
    actorDecidedThisRound: !!decided,
  });
  if (!reason) return;
  await emitTenantAudit(
    {
      action: actor.move === "resolve" ? "reviewer.escalation.resolve_refused" : "reviewer.escalation.suppress_refused",
      outcome: "denied",
      sourceApp: "API",
      actorUserId: actor.userId,
      workspaceId: row.teamId,
      resourceType: "review_escalation",
      resourceId: row.id,
      metadata: { workflowId: row.workflowId, reason, escalationReason: row.reason },
    },
    client as PrismaClient,
  ).catch(() => null);
  throw new EscalationEngineError("REVIEW_PERMISSION_DENIED", {
    reason,
    forcesIndependentReview: true,
  });
}

/**
 * The side-effect-free pre-check a route runs BEFORE the step-up gate
 * (CONSUMER-MAP §0.2: no challenge is ever requested for an action the
 * authority would refuse). The move re-checks inside itself.
 */
export async function precheckEscalationMove(
  input: { teamId: string; escalationId: string; actorUserId: string; actorRole?: string | null; move: "resolve" | "suppress" },
  client: PrismaClient = defaultPrisma,
): Promise<void> {
  const row = await loadAndAssertOpen(input, client);
  await assertEscalationActorIndependent(
    row,
    { userId: input.actorUserId, role: input.actorRole, move: input.move },
    client,
  );
}

export async function resolveEscalation(
  // Resolve alone may be PROOVRA's own act (the reconciler): a null actor is
  // recorded as a system action.
  input: Omit<TransitionContext, "actorUserId"> & {
    actorUserId: string | null;
    resolutionNote: string;
    /** The actor's proven workspace role (routes pass it; read when absent). */
    actorRole?: string | null;
    /**
     * PROOVRA resolving it because the review itself was finished (a final
     * verdict, Close): exempt from the independence rule (T-016).
     */
    systemFinish?: boolean;
  },
  client: PrismaClient = defaultPrisma,
): Promise<EscalationProjection> {
  if (input.resolutionNote.trim().length === 0) {
    throw new EscalationEngineError("REVIEW_NOTE_REQUIRED");
  }
  const row = await loadAndAssertOpen(input, client);
  assertTransition(row.status as ReviewEscalationStatus, "RESOLVED");
  if (input.actorUserId && !input.systemFinish) {
    await assertEscalationActorIndependent(
      row,
      { userId: input.actorUserId, role: input.actorRole, move: "resolve" },
      client,
    );
  }
  const now = new Date();
  const updated = await swapEscalationStatus(client, row, "RESOLVED", {
    status: "RESOLVED",
    resolvedAtUtc: now,
    resolvedByUserId: input.actorUserId,
    resolutionNote: sanitiseNote(input.resolutionNote),
  });
  // T-050 — re-derive the pointer: the highest-severity escalation still
  // active on the review, or none. Resolving one never hides another.
  await repointActiveEscalation({ teamId: input.teamId, workflowId: row.workflowId }, client);
  bump("reviewer_escalation_resolved_total");
  safeEmitSecurityEvent({
    teamId: input.teamId,
    eventType: "reviewer_escalation_resolved",
    severity: "INFO",
    details: {
      escalationId: row.id,
      actorUserId: input.actorUserId,
    },
  });
  await emitTenantAudit(
    {
      action: "reviewer.escalation.resolve",
      outcome: "success",
      sourceApp: "API",
      actorUserId: input.actorUserId,
      workspaceId: input.teamId,
      resourceType: "review_escalation",
      resourceId: row.id,
      metadata: { workflowId: row.workflowId },
    },
    client,
  );
  await closeIncidentForClosedEscalation(row, input.systemFinish ? "review_finished" : "resolved", client);
  return projectEscalation(updated);
}

export async function suppressEscalation(
  input: TransitionContext & { suppressionReason: string; actorRole?: string | null },
  client: PrismaClient = defaultPrisma,
): Promise<EscalationProjection> {
  if (input.suppressionReason.trim().length === 0) {
    throw new EscalationEngineError("REVIEW_NOTE_REQUIRED");
  }
  const row = await loadAndAssertOpen(input, client);
  assertTransition(row.status as ReviewEscalationStatus, "SUPPRESSED");
  await assertEscalationActorIndependent(
    row,
    { userId: input.actorUserId, role: input.actorRole, move: "suppress" },
    client,
  );
  const now = new Date();
  const updated = await swapEscalationStatus(client, row, "SUPPRESSED", {
    status: "SUPPRESSED",
    suppressedAtUtc: now,
    suppressionReason: sanitiseNote(input.suppressionReason),
  });
  await repointActiveEscalation({ teamId: input.teamId, workflowId: row.workflowId }, client);
  bump("reviewer_escalation_suppressed_total");
  safeEmitSecurityEvent({
    teamId: input.teamId,
    eventType: "reviewer_escalation_suppressed",
    severity: "INFO",
    details: { escalationId: row.id, actorUserId: input.actorUserId },
  });
  await auditEscalationMove("reviewer.escalation.suppress", row, input, client);
  await closeIncidentForClosedEscalation(row, "suppressed", client);
  return projectEscalation(updated);
}

/**
 * 2026-12-01 — THE LINKED INCIDENT FOLLOWS ITS ESCALATION PROMPTLY.
 *
 * A HIGH/CRITICAL escalation opens an operational incident whose fingerprint
 * names (reason, workflow). Its source (`review.escalation`, SOURCE_TRUTH)
 * reads the escalation rows: the condition is over once no escalation for that
 * (workflow, reason) is still active. That used to be noticed only by the
 * operations reconciler (every 15 minutes), so for that long Monitoring read
 * "Resolved" while Operations read "Open".
 *
 * Here, in the same request as the resolve / suppress, the SAME rule is
 * applied and the incident is closed through the source-recovery path
 * (no human resolver is fabricated). The recorded sentence says what
 * happened — the review escalation was resolved or suppressed — and that this
 * is NOT a statement that an underlying technical cause was repaired.
 *
 * Best-effort. Inside a caller's transaction (a review being finished) the
 * escalation's new status is not visible to anyone else yet, and a failed
 * statement would abort the caller's transaction, so nothing runs on that
 * client. Instead the same check is scheduled on the top-level client shortly
 * after (2 s, then 10 s): it reads COMMITTED rows, so it closes the incident
 * once the caller's transaction has committed, and does nothing if it rolled
 * back (the escalation is still active). The reconciler sweep remains the
 * backstop. Nothing here touches the review, its evidence or its
 * independence requirement.
 */
const DEFERRED_INCIDENT_CLOSE_DELAYS_MS = [2_000, 10_000] as const;

export async function closeIncidentForClosedEscalation(
  row: Pick<DbEscalation, "teamId" | "workflowId" | "reason">,
  outcome: "resolved" | "suppressed" | "review_finished",
  client: PrismaClient | Prisma.TransactionClient = defaultPrisma,
): Promise<{ closed: boolean; deferred?: true }> {
  if (typeof (client as { $transaction?: unknown }).$transaction !== "function") {
    scheduleDeferredIncidentClose({ teamId: row.teamId, workflowId: row.workflowId, reason: row.reason }, outcome);
    return { closed: false, deferred: true };
  }
  try {
    const stillActive = await client.reviewEscalation.findFirst({
      where: {
        teamId: row.teamId,
        workflowId: row.workflowId,
        reason: row.reason,
        status: { in: [...ACTIVE_ESCALATION_STATUSES] },
      },
      select: { id: true },
    });
    if (stillActive) return { closed: false };
    const r = await resolveConditionFromSourceRecovery(
      {
        teamId: row.teamId,
        fingerprint: `review-escalation:${row.reason}:${row.workflowId}`,
        safeMessage:
          outcome === "resolved"
            ? "Closed because the review escalation was resolved in Monitoring. This records the escalation's outcome; it does not mean an underlying technical cause was repaired, and it does not decide the review."
            : outcome === "suppressed"
              ? "Closed because the review escalation was suppressed in Monitoring. This records the escalation's outcome; it does not mean an underlying technical cause was repaired, and it does not decide the review."
              : "Closed because the escalated review was finished, which resolved its review escalation.",
      },
      client as PrismaClient,
    );
    return { closed: r.resolved };
  } catch {
    return { closed: false };
  }
}

/** Re-run the committed-state check after the caller's transaction (see above). */
function scheduleDeferredIncidentClose(
  row: Pick<DbEscalation, "teamId" | "workflowId" | "reason">,
  outcome: "resolved" | "suppressed" | "review_finished",
  attempt = 0,
): void {
  const delay = DEFERRED_INCIDENT_CLOSE_DELAYS_MS[attempt];
  if (delay === undefined) return;
  const timer = setTimeout(() => {
    void closeIncidentForClosedEscalation(row, outcome, defaultPrisma)
      .then((r) => {
        if (!r.closed) scheduleDeferredIncidentClose(row, outcome, attempt + 1);
      })
      .catch(() => undefined);
  }, delay);
  // Never keeps the process (or a test run) alive.
  (timer as { unref?: () => void }).unref?.();
}

/** Every escalation move leaves a tenant audit row, as create and resolve do (WF-R10). */
async function auditEscalationMove(
  action: string,
  row: { id: string; workflowId: string },
  input: TransitionContext,
  client: PrismaClient,
  extra: Record<string, string> = {},
): Promise<void> {
  await emitTenantAudit(
    {
      action,
      outcome: "success",
      sourceApp: "API",
      actorUserId: input.actorUserId,
      workspaceId: input.teamId,
      resourceType: "review_escalation",
      resourceId: row.id,
      metadata: { workflowId: row.workflowId, ...extra },
    },
    client,
  );
}

/**
 * 2026-12-01 — the reassign picker for ONE escalation: each candidate marked
 * with the verdict `reassignEscalation` would reach for them (the same
 * eligibility + review-placement rule, read outside a write), so the picker
 * never offers a person the move then refuses with 422. Returns null when the
 * escalation is not visible to the viewer.
 */
export async function annotateEscalationAssignees<T extends { userId: string }>(
  input: { teamId: string; escalationId: string; viewerUserId: string; candidates: ReadonlyArray<T> },
  client: PrismaClient = defaultPrisma,
): Promise<Array<T & { eligible: boolean; ineligibleReason?: "not_placed" | "not_eligible" }> | null> {
  const row = await client.reviewEscalation.findFirst({
    where: {
      id: input.escalationId,
      teamId: input.teamId,
      workflow: { evidence: evidenceVisibleThroughCasesWhere(input.viewerUserId) },
    },
    select: { evidenceId: true },
  });
  if (!row) return null;
  const out: Array<T & { eligible: boolean; ineligibleReason?: "not_placed" | "not_eligible" }> = [];
  for (const c of input.candidates) {
    try {
      await assertWorkAssigneeEligible(
        { workspaceId: input.teamId, assigneeUserId: c.userId, permission: "evidence_request.review", evidenceId: row.evidenceId ?? null },
        client,
        { placementRule: "review" },
      );
      out.push({ ...c, eligible: true });
    } catch (err) {
      if (!(err instanceof AssigneeEligibilityError)) throw err;
      out.push({ ...c, eligible: false, ineligibleReason: err.reason === "NOT_PLACED" ? "not_placed" : "not_eligible" });
    }
  }
  return out;
}

// -----------------------------------------------------------------------------
// Row context for Monitoring (2026-12-01): names, history, linked incident
// -----------------------------------------------------------------------------

export type EscalationHistoryEvent = "raised" | "acknowledged" | "reassigned" | "resolved" | "suppressed";

export type EscalationHistoryEntry = {
  event: EscalationHistoryEvent;
  atUtc: string;
  /** Display name of who did it; null for PROOVRA's own move (sweep, finished review). */
  actorName: string | null;
  /** Reassign only: the new assignee's display name. */
  targetName?: string | null;
};

export type EscalationRowContext = {
  assignedToName: string | null;
  acknowledgedByName: string | null;
  resolvedByName: string | null;
  suppressedByName: string | null;
  history: EscalationHistoryEntry[];
  /** The linked operational incident with ITS OWN status, or null. */
  incident: { id: string; status: string } | null;
};

const HISTORY_ACTIONS: Readonly<Record<string, EscalationHistoryEvent>> = {
  "reviewer.escalation.create": "raised",
  "reviewer.escalation.acknowledge": "acknowledged",
  "reviewer.escalation.reassign": "reassigned",
  "reviewer.escalation.resolve": "resolved",
  "reviewer.escalation.suppress": "suppressed",
};

/**
 * What Monitoring shows about each listed escalation beyond its row: display
 * names (never an address) for the assignee and the people who moved it, the
 * history of its moves (the tenant audit rows every move writes, falling back
 * to the row's own timestamps where an older row has none), and the linked
 * incident's own status. Bounded: one read per kind for the whole page.
 */
export async function loadEscalationRowContext(
  input: { teamId: string; escalations: ReadonlyArray<EscalationProjection> },
  client: PrismaClient = defaultPrisma,
): Promise<Map<string, EscalationRowContext>> {
  const out = new Map<string, EscalationRowContext>();
  if (input.escalations.length === 0) return out;
  const ids = input.escalations.map((e) => e.id);
  const incidentIds = [...new Set(input.escalations.map((e) => e.incidentId).filter((v): v is string => !!v))];
  const [audits, incidents] = await Promise.all([
    client.adminAuditLog
      .findMany({
        where: {
          workspaceId: input.teamId,
          resourceType: "review_escalation",
          resourceId: { in: ids },
          action: { in: Object.keys(HISTORY_ACTIONS) },
          outcome: "success",
        },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { resourceId: true, action: true, userId: true, createdAt: true, metadata: true },
        take: ids.length * 20,
      })
      .catch(() => [] as Array<{ resourceId: string | null; action: string; userId: string | null; createdAt: Date; metadata: unknown }>),
    incidentIds.length > 0
      ? client.operationalIncident.findMany({
          where: { id: { in: incidentIds }, teamId: input.teamId },
          select: { id: true, status: true },
        })
      : Promise.resolve([] as Array<{ id: string; status: string }>),
  ]);
  const targetOf = (metadata: unknown): string | null => {
    const v = (metadata as { newAssigneeUserId?: unknown } | null)?.newAssigneeUserId;
    return typeof v === "string" ? v : null;
  };
  const userIds = new Set<string>();
  for (const e of input.escalations) {
    for (const u of [e.assignedToUserId, e.acknowledgedByUserId, e.resolvedByUserId, e.createdByUserId]) if (u) userIds.add(u);
  }
  for (const a of audits) {
    if (a.userId) userIds.add(a.userId);
    const t = targetOf(a.metadata);
    if (t) userIds.add(t);
  }
  const names = new Map(
    (
      await client.user.findMany({ where: { id: { in: [...userIds] } }, select: { id: true, displayName: true } })
    ).map((u) => [u.id, u.displayName?.trim() || "a workspace member"]),
  );
  const nameOf = (id: string | null | undefined) => (id ? names.get(id) ?? "a workspace member" : null);
  const incidentById = new Map(incidents.map((i) => [i.id, { id: i.id, status: String(i.status) }]));
  for (const e of input.escalations) {
    const mine = audits.filter((a) => a.resourceId === e.id);
    const history: EscalationHistoryEntry[] = mine.map((a) => {
      const event = HISTORY_ACTIONS[a.action]!;
      return {
        event,
        atUtc: a.createdAt.toISOString(),
        actorName: nameOf(a.userId),
        ...(event === "reassigned" ? { targetName: nameOf(targetOf(a.metadata)) } : {}),
      };
    });
    // A row older than its audit trail (or one whose audit write failed) still
    // shows what its own columns prove.
    const has = (ev: EscalationHistoryEvent) => history.some((h) => h.event === ev);
    if (!has("raised")) history.push({ event: "raised", atUtc: e.createdAt, actorName: nameOf(e.createdByUserId) });
    if (e.acknowledgedAtUtc && !has("acknowledged")) {
      history.push({ event: "acknowledged", atUtc: e.acknowledgedAtUtc, actorName: nameOf(e.acknowledgedByUserId) });
    }
    if (e.resolvedAtUtc && !has("resolved")) history.push({ event: "resolved", atUtc: e.resolvedAtUtc, actorName: nameOf(e.resolvedByUserId) });
    if (e.suppressedAtUtc && !has("suppressed")) history.push({ event: "suppressed", atUtc: e.suppressedAtUtc, actorName: null });
    history.sort((a, b) => (a.atUtc < b.atUtc ? -1 : a.atUtc > b.atUtc ? 1 : 0));
    const suppress = [...history].reverse().find((h) => h.event === "suppressed");
    out.set(e.id, {
      assignedToName: nameOf(e.assignedToUserId),
      acknowledgedByName: nameOf(e.acknowledgedByUserId),
      resolvedByName: e.resolvedAtUtc ? nameOf(e.resolvedByUserId) : null,
      suppressedByName: suppress?.actorName ?? null,
      history,
      incident: e.incidentId ? incidentById.get(e.incidentId) ?? null : null,
    });
  }
  return out;
}

// -----------------------------------------------------------------------------
// Listing
// -----------------------------------------------------------------------------

export type ListEscalationsInput = {
  teamId: string;
  /**
   * One stored status, "ALL", or "ACTIVE" = OPEN ∪ ACKNOWLEDGED ∪ REASSIGNED —
   * the set every "open escalation" count in the product already means
   * (TEAM-SPEC §2.7).
   */
  status?: ReviewEscalationStatus | "ALL" | "ACTIVE";
  severity?: "INFO" | "WARNING" | "HIGH" | "CRITICAL";
  reason?: ReviewEscalationReason;
  assignedToUserId?: string;
  /** Closure 2026-11-29 (E-3) — one escalation by id (a deep link beyond the first page). */
  id?: string;
  limit?: number;
  /** The reader. A closed record's escalation is not listed (WORKFLOW-003). */
  viewerUserId: string;
};

export async function listEscalations(
  input: ListEscalationsInput,
  client: PrismaClient = defaultPrisma,
): Promise<ReadonlyArray<EscalationProjection>> {
  const limit = Math.min(Math.max(input.limit ?? 50, 1), 200);
  // T-049 — severity is stored as text, so ORDER BY severity is alphabetical
  // (WARNING above HIGH and CRITICAL). Read each severity band newest-first and
  // merge by the shared rank, so the page is truly highest-severity first.
  const where = escalationListWhere(input);
  const bands = input.severity ? [input.severity] : ESCALATION_SEVERITIES_HIGH_FIRST;
  const rows: DbEscalation[] = [];
  for (const severity of bands) {
    if (rows.length >= limit) break;
    const band = await client.reviewEscalation.findMany({
      where: { ...where, severity },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit - rows.length,
    });
    rows.push(...band);
  }
  return rows.sort(compareReviewEscalationsBySeverity).map(projectEscalation);
}

/** The escalations under the list filters, unbounded by the page limit. */
export async function countEscalations(
  input: Omit<ListEscalationsInput, "limit">,
  client: PrismaClient = defaultPrisma,
): Promise<number> {
  return client.reviewEscalation.count({ where: escalationListWhere(input) });
}

/** The ONE active set (shared; T-060). Re-exported for API callers. */
export const ACTIVE_ESCALATION_STATUSES = REVIEW_ESCALATION_ACTIVE_STATUSES;

const ESCALATION_SEVERITIES_HIGH_FIRST = ["CRITICAL", "HIGH", "WARNING", "INFO"] as const;

/** ONE filter for the list and its total, so the two can never disagree. */
function escalationListWhere(input: Omit<ListEscalationsInput, "limit">) {
  return {
    teamId: input.teamId,
    workflow: { evidence: evidenceVisibleThroughCasesWhere(input.viewerUserId) },
    ...(input.status === "ACTIVE"
      ? { status: { in: [...ACTIVE_ESCALATION_STATUSES] } }
      : input.status && input.status !== "ALL"
        ? { status: input.status }
        : {}),
    ...(input.severity ? { severity: input.severity } : {}),
    ...(input.reason ? { reason: input.reason } : {}),
    ...(input.assignedToUserId
      ? { assignedToUserId: input.assignedToUserId }
      : {}),
    ...(input.id ? { id: input.id } : {}),
  };
}

/**
 * T-049 (stage C) — the review's governing escalation: the ACTIVE one with the
 * highest severity (then the newest), plus how many are active. Used by the
 * Review page projection, queue intelligence and the pointer derivation.
 */
export async function findActiveEscalationSummaryForWorkflow(
  input: { teamId: string; workflowId: string },
  client: PrismaClient = defaultPrisma,
): Promise<{ top: EscalationProjection | null; activeCount: number }> {
  const rows = await client.reviewEscalation.findMany({
    where: {
      teamId: input.teamId,
      workflowId: input.workflowId,
      status: { in: [...ACTIVE_ESCALATION_STATUSES] },
    },
  });
  const { top, activeCount } = selectGoverningEscalation(rows);
  return { top: top ? projectEscalation(top) : null, activeCount };
}

// The governing active escalation for a workflow (highest severity, then
// newest). Returns null when none is active.
export async function findOpenEscalationForWorkflow(
  input: { teamId: string; workflowId: string },
  client: PrismaClient = defaultPrisma,
): Promise<EscalationProjection | null> {
  return (await findActiveEscalationSummaryForWorkflow(input, client)).top;
}

/**
 * T-050 (stage C) — the ONE writer of `activeEscalationId`: it names the
 * governing active escalation, or null when none is active. Idempotent. Called
 * after every create, resolve and suppress, and by the drift repair job.
 * Returns the pointer it wrote.
 */
export async function repointActiveEscalation(
  input: { teamId: string; workflowId: string },
  client: PrismaClient = defaultPrisma,
): Promise<string | null> {
  const { top } = await findActiveEscalationSummaryForWorkflow(input, client);
  const next = top?.id ?? null;
  await client.evidenceReviewWorkflow.updateMany({
    where: {
      id: input.workflowId,
      // Only a drifted pointer is written (SQL "<>" never matches NULL).
      ...(next === null
        ? { activeEscalationId: { not: null } }
        : { OR: [{ activeEscalationId: null }, { activeEscalationId: { not: next } }] }),
    },
    data: { activeEscalationId: next },
  });
  return next;
}

/**
 * Resolve EVERY open escalation on the workflow (2026-10-23) — the review
 * they were raised about has been finished (a verdict that ends the review,
 * or Close). A review can carry more than one (an engine escalation and a
 * reviewer's, or a re-escalation after a resume); resolving only the newest
 * left the others open for good (audit #4), still demanding a second review
 * in every later round. Best-effort: the review outcome stands whether or not
 * an escalation could be marked resolved.
 */
export async function resolveOpenReviewEscalation(
  input: {
    workflow: { id: string; teamId: string | null };
    actorUserId: string | null;
    note: string;
    /** Only escalations raised at or before this instant (the reconciler). */
    raisedAtOrBefore?: Date;
  },
  client: PrismaClient = defaultPrisma,
): Promise<void> {
  if (!input.workflow.teamId) return;
  let open: Array<{ id: string }> = [];
  try {
    open = await client.reviewEscalation.findMany({
      where: {
        teamId: input.workflow.teamId,
        workflowId: input.workflow.id,
        status: { in: ["OPEN", "ACKNOWLEDGED", "REASSIGNED"] },
        ...(input.raisedAtOrBefore ? { createdAt: { lte: input.raisedAtOrBefore } } : {}),
      },
      select: { id: true },
    });
  } catch {
    return; /* the review outcome is recorded either way */
  }
  for (const esc of open) {
    try {
      await resolveEscalation(
        {
          teamId: input.workflow.teamId,
          escalationId: esc.id,
          actorUserId: input.actorUserId,
          resolutionNote: input.note,
          // The review itself was finished: PROOVRA resolves what was raised
          // about it, whoever decided (T-016 exemption).
          systemFinish: true,
        },
        client,
      );
    } catch {
      /* the review outcome is recorded either way */
    }
  }
}
