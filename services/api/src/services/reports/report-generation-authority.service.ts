import { currentReportLanguage } from "./report-locale-context.js";
/**
 * PHASE 12 — POINT 5: the api's report/package generation producer.
 *
 * ---------------------------------------------------------------------------
 * WHAT THIS REPLACES, AND WHY IT MATTERED
 * ---------------------------------------------------------------------------
 * Report generation used to be requested by putting
 *
 *     { evidenceId, forceRegenerate, regenerateReason }
 *
 * on a BullMQ payload. `forceRegenerate` is not a parameter — it is the
 * OUTCOME OF AN AUTHORIZATION DECISION. It is the flag that lets the worker
 * bypass the guard refusing to overwrite an already-REPORTED artifact, and it
 * was arriving as an unverified boolean on a queue message. Anything able to
 * write to Redis could set it, and the worker would replace a finalised
 * evidentiary artifact on its word.
 *
 * Now the authorized synchronous path persists its decision as a
 * `ReportGenerationRequest`, and the queue carries only that row's id. The
 * worker re-derives workspace, organization, policy, eligibility and lifecycle
 * state from persistence and compares them against what the request recorded.
 *
 * ---------------------------------------------------------------------------
 * ORDERING
 * ---------------------------------------------------------------------------
 * The row is COMMITTED before the enqueue is attempted, and that ordering is
 * the whole durability argument:
 *
 *   * DB commit then queue failure  → the row sits QUEUED and the reconciler
 *                                     re-enqueues it. Nothing is lost.
 *   * DB rollback                   → no row, so no id, so no enqueue can have
 *                                     happened. A rolled-back request cannot
 *                                     produce a runnable job.
 *   * queue success then DB failure → impossible; the DB wrote first.
 *
 * Callers must therefore NOT invoke this inside an open transaction.
 */

import {
  createReportGenerationRequest,
  lifecycleRefusalForRequest,
  OUTPUTS_HELD_BY_POLICY_REASON,
  settleReportRequestNotApplicable,
  type ReportArtifactType,
  type ReportGenerationPurpose,
} from "@proovra/shared-runtime/reports";
import { bump } from "@proovra/shared-runtime/ops";
import {
  JOB_NAMES,
  isTerminalJobExecutionState,
  // RELIABILITY CLOSURE (2026-09-09) — the intent vocabulary, the one rule that
  // derives forceRegenerate from artifact availability, and the classifier that
  // tells a still-standing blocker apart from a dead terminal.
  isRecoverableBlockedTerminalReason,
  isSystemReissueRequestPurpose,
  resolveForceRegenerate,
  type GenerationIntent,
  type GenerationRequestOutcome,
  type OutputProductionEntitlement,
} from "@proovra/shared";

import { prisma } from "../../db.js";
import { enqueueCanonicalWork } from "../../queue/canonical-queue-client.js";
// COMMERCIAL CLOSURE (2026-09-08) — the record-aware eligibility resolver, so a
// request that the worker would only refuse is never created at all.
import { resolveEvidenceOutputEligibility } from "../billing/evidence-output-eligibility.service.js";
// REPORT-004 — a held record is re-decided live before any request.
import { tryLiftOutputHold } from "../governance/output-hold.service.js";

export {
  REPORT_ARTIFACT_TYPES,
  REPORT_GENERATION_PURPOSES,
  buildReportGenerationIdempotencyKey,
} from "@proovra/shared-runtime/reports";
export type { ReportArtifactType, ReportGenerationPurpose };

export type RequestReportGenerationInput = {
  evidenceId: string;
  purpose: ReportGenerationPurpose;
  artifactType?: ReportArtifactType;
  /**
   * RELIABILITY CLOSURE (2026-09-09) — DELIBERATELY NO LONGER A CALLER'S
   * BOOLEAN FOR THE SYNCHRONOUS PATH.
   *
   * `forceRegenerate` authorizes REPLACING a finalised artifact. Every caller
   * that took it from a request body hard-coded `true`, because one endpoint
   * serves all three verbs — so a FIRST generation entered the
   * regeneration-only legal-hold branch and burned its own idempotency key on a
   * record that had nothing to preserve.
   *
   * Callers that hold the fact themselves (the worker's OTS-anchored
   * regeneration, which knows an artifact exists because it just anchored the
   * timestamp inside it) may still state it. Callers acting on behalf of a
   * person must NOT: they pass an INTENT instead, and this module derives the
   * flag from persistence.
   */
  forceRegenerate?: boolean;
  /**
   * What the actor asked for. When present, `forceRegenerate` is DERIVED from
   * the record's own artifact availability and this value is used only to
   * detect that the browser was looking at a different state than the one that
   * is true now.
   */
  intent?: GenerationIntent;
  regenerateReason?: string | null;
  requestedByUserId?: string | null;
  requestedByMachineId?: string | null;
  /** Package-only recovery: the report version whose package is built. */
  reportVersion?: number | null;
  /** Caller idempotency key for an explicit new version. */
  clientRequestKey?: string | null;
  /** Operator-only: supersede a TECHNICAL terminal (see the writer). */
  supersedeTechnicalTerminal?: boolean;
  /** AUD-027 — an authorized operator supersession, on the operator budget (see the writer). */
  operatorSupersession?: { actorUserId: string; reason: string; requestKey: string } | null;
  /** RG-03 — a system re-issue's request identity (see the writer). */
  systemReissueIdentity?: string | null;
};

export type RequestReportGenerationResult =
  | {
      requested: true;
      requestId: string;
      /** False when the row is durable but Redis refused; the reconciler owns it. */
      enqueued: boolean;
      /** Bounded reason when not enqueued, or when a duplicate collapsed. */
      reason?: string;
      deduplicated: boolean;
      terminalState?: string;
      /**
       * THE ANSWER EVERY SURFACE WAS GETTING WRONG.
       *
       * Callers rendered `enqueued: false` as "generation is already under way"
       * — true for one of the six reasons it was shown for. A customer whose
       * request was lost to a Redis outage, and one whose record was
       * permanently blocked, were both told the work was in progress.
       */
      outcome: GenerationRequestOutcome;
      /** The flag this module DERIVED, for the caller's audit row. */
      forceRegenerate: boolean;
    }
  | {
      requested: false;
      reason: string;
      outcome: GenerationRequestOutcome;
    };

/**
 * Persist the intent, then enqueue its id.
 *
 * Never throws into a calling flow. Every failure mode is a bounded reason, so
 * an evidence-completion fan-out cannot be broken by a Redis outage or by a
 * duplicate-request race.
 */
export async function requestReportGeneration(
  input: RequestReportGenerationInput,
): Promise<RequestReportGenerationResult> {
  /**
   * THE COMMERCIAL PRECHECK.
   *
   * A request for an output the record is not entitled to used to be created,
   * enqueued, refused by the worker, moved to the DLQ and turned into a
   * CRITICAL operational incident — a full failure pipeline for a decision the
   * customer made deliberately when they chose their plan.
   *
   * It is refused HERE instead, before any row exists, with a bounded reason.
   * Nothing is enqueued, no incident opens, and the caller gets a commercial
   * answer to a commercial question.
   *
   * Eligibility is per RECORD (`resolveEvidenceOutputEligibility` asks the one
   * authority with the effective plan AND this record's funding), so a
   * credit-funded record on a FREE account passes.
   *
   * FAIL OPEN on a resolution error: the worker's own gate is still there and
   * is the enforcement point. This check exists to stop a POINTLESS job, not to
   * be the authority — making it fail closed would let a slow commercial lookup
   * refuse an entitled customer's report.
   */
  /*
   * EVIDENCE OUTPUT LIFECYCLE (2026-09-29) — FAIL CLOSED, TRUTHFULLY.
   *
   * This precheck used to fail OPEN on a resolution error ("the worker's gate
   * is the enforcement point"). The worker now refuses an unreadable
   * entitlement too, so an open precheck only created requests that would be
   * refused. An unreadable entitlement answers ENTITLEMENT_UNAVAILABLE: nothing
   * is requested, and the caller is told to try again, not that the output is
   * excluded or under way. The decision includes the subscription LIFECYCLE
   * (past due beyond grace, cancelled) — not just the plan name.
   */
  const evidenceSubject = await prisma.evidence
    .findUnique({
      where: { id: input.evidenceId },
      select: { ownerUserId: true, teamId: true, outputsHeldAtUtc: true },
    })
    .catch(() => undefined);
  if (evidenceSubject === undefined) {
    return {
      requested: false,
      reason: "entitlement_unresolved",
      outcome: "ENTITLEMENT_UNAVAILABLE",
    };
  }
  /*
   * REPORT-004 — THE OUTPUT HOLD. A record sealed while its workspace output
   * policy refused the report/package has its first outputs held. Any request
   * re-reads that policy live first (the same decision, the same actor's
   * role): if it now allows them the hold is lifted and the request proceeds;
   * if not, nothing is requested and the answer is a governance block.
   */
  if (evidenceSubject?.outputsHeldAtUtc) {
    const lift = await tryLiftOutputHold(input.evidenceId).catch(() => "still_held" as const);
    if (lift === "still_held") {
      return { requested: false, reason: OUTPUTS_HELD_BY_POLICY_REASON, outcome: "RECOVERABLE_BLOCKED" };
    }
  }
  /*
   * THE OUTPUT-PRODUCER GUARD (2026-10-20, AUD-01/02/35). The pair rule
   * (a REPORT request produces the report AND its package), the historical
   * first-issuance rule (ET-COM-06) and the LIFECYCLE rule (archived, trashed,
   * destroyed or deleted records get no new output) are no longer decided
   * here: they are `decideOutputProduction` inside the ONE writer, which every
   * producer — this route, the worker's OTS / recovery / legacy paths — goes
   * through. This authority only supplies its entitlement reading and maps the
   * writer's bounded refusal onto its customer outcomes.
   */
  let eligibilityIssuance: OutputProductionEntitlement | null = null;
  // RG-03 (PRO-O1Z-01, DEC-03) — a system re-issue PROOVRA owes asks no
  // commercial question: the writer exempts it from entitlement (lifecycle
  // still applies), so an unreadable or lapsed entitlement does not refuse it.
  if (evidenceSubject?.ownerUserId && !isSystemReissueRequestPurpose(input.purpose)) {
    const eligibility = await resolveEvidenceOutputEligibility({
      evidenceId: input.evidenceId,
      ownerUserId: evidenceSubject.ownerUserId,
      teamId: evidenceSubject.teamId ?? null,
      // RG-03 (PRO-O1C-02) — an updated report is a customer new version.
      customerNewVersion: input.purpose === "updated_report",
    }).catch(() => null);
    if (!eligibility || eligibility.issuance.decision === "UNRESOLVED") {
      bump("report_generation_entitlement_unresolved_total");
      return {
        requested: false,
        reason: "entitlement_unresolved",
        outcome: "ENTITLEMENT_UNAVAILABLE",
      };
    }
    eligibilityIssuance = eligibility.issuance;
  }

  /*
   * ---------------------------------------------------------------------------
   * FORCE-REGENERATE IS DERIVED, NOT DECLARED.
   * ---------------------------------------------------------------------------
   * `POST /v1/evidence/:id/reports/regenerate` is one endpoint for three verbs,
   * and it hard-coded `forceRegenerate: true` for all of them. For a FIRST
   * generation that had two consequences, both bad:
   *
   *   1. the worker's claim path runs its legal-hold branch under
   *      `if (request.forceRegenerate)` and refused with `legal_hold_active` —
   *      even though the branch's own comment says a first generation is not
   *      refused "because there is nothing yet to preserve". The code had no
   *      artifact-existence test, so the comment described an intent the
   *      implementation did not hold.
   *   2. the refusal wrote a terminal row at the exact key every future Generate
   *      click would compute.
   *
   * The fact that decides it is whether an artifact EXISTS, and that fact lives
   * in the database. A caller that supplies an explicit `forceRegenerate` (the
   * worker's OTS-anchored regeneration, which just anchored the timestamp inside
   * an existing report) is trusted; a caller acting for a person supplies an
   * INTENT and gets the truth instead of their own belief.
   */
  let forceRegenerate = input.forceRegenerate === true;
  if (input.forceRegenerate === undefined) {
    const latestReport = await prisma.report
      .findFirst({
        where: { evidenceId: input.evidenceId },
        select: { id: true },
      })
      .catch(() => null);
    forceRegenerate = resolveForceRegenerate({
      availability: latestReport ? "READY" : "NO_ARTIFACT",
    });
  }

  const persisted = await createReportGenerationRequest(prisma, {
    ...input,
    reportLocale: currentReportLanguage(),
    forceRegenerate,
    entitlement: async () => eligibilityIssuance,
  });
  if (!persisted.created && persisted.refusal) {
    // An expected business answer: nothing is created, nothing is enqueued.
    const commercial =
      persisted.refusal === "NOT_APPLICABLE_NOT_ENTITLED" ||
      persisted.refusal === "NOT_APPLICABLE_FIRST_ISSUANCE_AWAITS_CONFIRMED_PAYMENT";
    bump(commercial ? "report_generation_not_included_total" : "report_generation_not_applicable_total");
    return {
      requested: false,
      reason:
        persisted.refusal === "NOT_APPLICABLE_NOT_ENTITLED"
          ? "not_included_in_plan"
          : persisted.refusal === "NOT_APPLICABLE_FIRST_ISSUANCE_AWAITS_CONFIRMED_PAYMENT"
            ? "first_issuance_awaits_confirmed_payment"
            : persisted.refusal.toLowerCase(),
      outcome: commercial ? "NOT_INCLUDED" : "NOT_RECOVERABLE",
    };
  }
  if (!persisted.created && persisted.reason === "entitlement_unresolved") {
    bump("report_generation_entitlement_unresolved_total");
    return { requested: false, reason: "entitlement_unresolved", outcome: "ENTITLEMENT_UNAVAILABLE" };
  }
  if (!persisted.created) {
    return {
      requested: false,
      reason: persisted.reason,
      /*
       * P2-1 CLOSURE (2026-09-10) — a record with no workspace is not a record
       * that does not exist.
       *
       * `evidence_workspace_unresolved` was folded into EVIDENCE_NOT_FOUND,
       * whose message is "This evidence record is not available." Legacy
       * personal rows written before the workspace backfill carry a null
       * `teamId`, they are listed by the canonical scope predicate's
       * owner-scoped arm, and their Generate button therefore posted and came
       * back denying the record existed. The two reasons now answer
       * separately.
       */
      outcome:
        persisted.reason === OUTPUTS_HELD_BY_POLICY_REASON
          ? "RECOVERABLE_BLOCKED"
          : persisted.reason === "evidence_workspace_unresolved"
          ? "WORKSPACE_UNRESOLVED"
          : persisted.reason === "evidence_not_found"
            ? "EVIDENCE_NOT_FOUND"
            : persisted.reason === "requester_required"
              ? "REQUESTER_REQUIRED"
              : "REQUEST_PERSIST_FAILED",
    };
  }
  if (persisted.replayed) {
    // The caller's key named an earlier request. It is returned as it stands;
    // nothing new is created or enqueued.
    return {
      requested: true,
      requestId: persisted.requestId,
      enqueued: false,
      reason: "client_request_replayed",
      deduplicated: true,
      terminalState: isTerminalJobExecutionState(persisted.state) ? persisted.state : undefined,
      outcome: "REPLAYED",
      forceRegenerate,
    };
  }
  bump("report_generation_request_created_total");

  // EVIDENCE_REPORTED is NOT emitted for a request (ET-REC-11): it means "a
  // report was generated" and is detected from the issued Report row
  // (automation-triggers detectTimeBasedAutomationTriggers).

  // A request that already reached a terminal state is REPORTED, not re-run.
  // Re-enqueuing it would make the worker's replay path do the work of
  // deciding not to act, on every duplicate click.
  if (isTerminalJobExecutionState(persisted.state)) {
    /*
     * A BLOCKED TERMINAL AND A DEAD ONE ARE DIFFERENT ANSWERS.
     *
     * The writer supersedes a recoverable blocked terminal whose blocker has
     * actually ended, so reaching this branch with one means the blocker is
     * STILL standing — which is a state the customer can do something about
     * (release the hold, wait for the suspension to lift) and must not be told
     * is "already under way".
     */
    const blockedButRecoverable =
      (persisted.state === "BLOCKED_STALE" ||
        persisted.state === "BLOCKED_POLICY") &&
      isRecoverableBlockedTerminalReason(persisted.terminalReasonCode ?? null);
    return {
      requested: true,
      requestId: persisted.requestId,
      enqueued: false,
      // AUD-027 — which budget refused a supersession, when one did.
      reason:
        persisted.supersessionBudgetExhausted === "OPERATOR"
          ? "operator_supersession_budget_exhausted"
          : persisted.supersessionBudgetExhausted === "CUSTOMER"
            ? "supersession_budget_exhausted"
            : "already_terminal",
      deduplicated: persisted.deduplicated,
      terminalState: persisted.state,
      outcome: blockedButRecoverable ? "RECOVERABLE_BLOCKED" : "TERMINAL",
      forceRegenerate,
    };
  }

  const outcome = await enqueueCanonicalWork({
    workName: JOB_NAMES.GENERATE_REPORT,
    commandId: persisted.requestId,
    traceId: input.purpose,
  });

  if (outcome.enqueued) {
    bump("report_generation_enqueue_total");
    return {
      requested: true,
      requestId: persisted.requestId,
      enqueued: true,
      reason: outcome.collapsed
        ? "collapsed_onto_live_job"
        : persisted.deduplicated
          ? "joined_existing_request"
          : undefined,
      deduplicated: persisted.deduplicated,
      /*
       * SUPERSEDED counts as accepted work and is reported separately, because
       * it is the click that finally worked for a customer whose record had
       * been locked out.
       *
       * ONE CALLER IS TOLD "ENQUEUED": the one whose call CREATED the request
       * row. The queue's `collapsed` flag alone cannot decide it — two
       * concurrent callers both look for a live job before either has added
       * one, both see none, and BullMQ keeps the single job their shared id
       * names; each then said ENQUEUED for the same request. The durable
       * writer's unique insert elects exactly one creator, so a caller that
       * JOINED an existing request (deduplicated) is answered ALREADY_ACTIVE,
       * deterministically, whatever order the two enqueues land in.
       */
      outcome: persisted.superseded
        ? "SUPERSEDED"
        : outcome.collapsed || persisted.deduplicated
          ? "ALREADY_ACTIVE"
          : "ENQUEUED",
      forceRegenerate,
    };
  }

  // Durable, unscheduled, recoverable — and reported as exactly that. The row
  // stays QUEUED; the worker's stranded-request reconciler re-enqueues it.
  bump("report_generation_enqueue_failed_total");
  return {
    requested: true,
    requestId: persisted.requestId,
    enqueued: false,
    reason: outcome.reason,
    deduplicated: persisted.deduplicated,
    outcome: "QUEUE_UNAVAILABLE",
    forceRegenerate,
  };
}

/**
 * Put an EXISTING, still-runnable request back on the queue — the explicit
 * Retry of a request that failed retryably. No new row, no new identity: the
 * worker resumes it from the stage it reached.
 */
export async function reenqueueReportGenerationRequest(
  requestId: string,
): Promise<{ enqueued: boolean; outcome: GenerationRequestOutcome }> {
  const row = await prisma.reportGenerationRequest.findUnique({
    where: { id: requestId },
    select: { state: true },
  });
  if (!row) return { enqueued: false, outcome: "REQUEST_PERSIST_FAILED" };
  if (isTerminalJobExecutionState(row.state)) {
    return { enqueued: false, outcome: "TERMINAL" };
  }
  // THE OUTPUT-PRODUCER GUARD (AUD-01/02): a record that left the producible
  // states while its request waited is settled, never put back on the queue.
  const refusal = await lifecycleRefusalForRequest(prisma as never, requestId);
  if (refusal) {
    await settleReportRequestNotApplicable(prisma as never, { requestId, refusal });
    return { enqueued: false, outcome: "NOT_RECOVERABLE" };
  }
  const outcome = await enqueueCanonicalWork({
    workName: JOB_NAMES.GENERATE_REPORT,
    commandId: requestId,
    traceId: "retry",
  });
  if (!outcome.enqueued) return { enqueued: false, outcome: "QUEUE_UNAVAILABLE" };
  return { enqueued: true, outcome: outcome.collapsed ? "ALREADY_ACTIVE" : "ENQUEUED" };
}
