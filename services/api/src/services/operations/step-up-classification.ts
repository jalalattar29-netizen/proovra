/**
 * OA-31 — WHICH PLATFORM OPERATIONS TAKE AN ACTION-SCOPED STEP-UP, AND WHY.
 *
 * The audit found siblings treated differently by name: backup validation ran
 * with no confirmation while restore validation required one. The rule is the
 * operation's RISK AND REAL SIDE EFFECTS, read from the code, and it is written
 * down here so a test can hold the routes to it.
 *
 * Every operation below is already behind platform authority and a second
 * factor verified within the previous 30 minutes (OA-23). This table is about
 * the ADDITIONAL fresh, single-use, action-scoped step-up (approved at most
 * five minutes before it is spent in the platform admin context).
 *
 *   READ_ONLY     reads only; persists nothing but access audit.   No step-up.
 *   RECORDS       writes an additive, reversible or inert record; enqueues no
 *                 work, changes no customer access, uses no key material and
 *                 destroys nothing.                                 No step-up.
 *   CONSEQUENTIAL changes what the platform asserts or does: a persisted
 *                 verdict operators rely on, queued work, key material in use,
 *                 or removal of work.                               STEP-UP.
 *
 * `stepUp: "by_job_kind"` — the queue routes derive the need from the REAL job
 * through the replay safety matrix (`getJobReplayCategory`): signing- and
 * destruction-bearing kinds require it, idempotent rebuilds do not.
 */
export type PlatformOperationClass = "READ_ONLY" | "RECORDS" | "CONSEQUENTIAL";

export type PlatformOperationClassification = {
  route: string;
  class: PlatformOperationClass;
  stepUp: "required" | "by_job_kind" | "none";
  /** What the handler actually does, established from its service. */
  sideEffects: string;
  /** Context a reader needs (why a RECORDS operation is not gated, and so on). */
  note?: string;
  /**
   * REQUIRED when a CONSEQUENTIAL operation takes no step-up: the recorded
   * decision that makes that acceptable. None exists today, and a test refuses
   * a CONSEQUENTIAL / "none" entry without one.
   */
  ungatedJustification?: string;
};

export const PLATFORM_OPERATION_STEP_UP_CLASSIFICATION: ReadonlyArray<PlatformOperationClassification> =
  Object.freeze([
    {
      route: "GET /v1/operations/recovery",
      class: "READ_ONLY",
      stepUp: "none",
      sideEffects: "Reads the latest validation reports and the object-lock mode.",
    },
    {
      route: "POST /v1/operations/recovery/validate-backup",
      class: "CONSEQUENTIAL",
      stepUp: "required",
      sideEffects:
        "Read-only probes (database counts, HEAD on stored objects of recent exports — existence only, no content). Restores nothing, enqueues nothing. PERSISTS a validation report (security-event rows) that the readiness overview presents as the current backup verdict.",
    },
    {
      route: "POST /v1/operations/recovery/validate-restore",
      class: "CONSEQUENTIAL",
      stepUp: "required",
      sideEffects:
        "Read-only probes (migration table, object-lock mode, counts, queue inventory). Restores nothing, enqueues nothing. PERSISTS a validation report that the readiness overview presents as the current restore verdict.",
    },
    {
      route: "POST /v1/operations/queues/:queueName/jobs/:jobId/retry",
      class: "CONSEQUENTIAL",
      stepUp: "by_job_kind",
      sideEffects: "Re-runs a failed job (BullMQ job.retry).",
    },
    {
      route: "POST /v1/operations/queues/:queueName/jobs/:jobId/replay",
      class: "CONSEQUENTIAL",
      stepUp: "by_job_kind",
      sideEffects: "Re-runs a failed job (BullMQ job.retry).",
    },
    {
      route: "POST /v1/operations/queues/:queueName/jobs/:jobId/cancel",
      class: "CONSEQUENTIAL",
      stepUp: "by_job_kind",
      sideEffects: "Removes a queued or failed job, so its work never runs.",
    },
    {
      route: "POST /v1/operations/signers/stage",
      class: "RECORDS",
      stepUp: "none",
      sideEffects:
        "Writes a STAGED signer record naming a key reference. A staged signer signs nothing; it takes effect only through promote.",
      note: "The transition that puts a key into use (promote) and the ones that take one out (retire, revoke) are CONSEQUENTIAL and step-up gated.",
    },
    {
      route: "POST /v1/operations/signers/:id/promote",
      class: "CONSEQUENTIAL",
      stepUp: "required",
      sideEffects: "Changes which key signs future artifacts.",
    },
    {
      route: "POST /v1/operations/signers/:id/retire",
      class: "CONSEQUENTIAL",
      stepUp: "required",
      sideEffects: "Ends a signer's use for future artifacts.",
    },
    {
      route: "POST /v1/operations/signers/:id/revoke",
      class: "CONSEQUENTIAL",
      stepUp: "required",
      sideEffects: "Disables an active or staged signer outright.",
    },
    {
      route: "POST /v1/operations/custody-attestations/backfill",
      class: "CONSEQUENTIAL",
      stepUp: "required",
      sideEffects: "Bulk-signs historical custody events with the active signer.",
    },
    {
      route: "POST /v1/evidence/:evidenceId/custody/attestations/sign",
      class: "CONSEQUENTIAL",
      stepUp: "required",
      sideEffects: "Signs ONE custody event with the active signer (additive attestation row).",
    },
    {
      route: "POST /v1/admin/incidents/:id/acknowledge",
      class: "RECORDS",
      stepUp: "none",
      sideEffects: "Annotates an operational incident (acknowledged by, at).",
    },
    {
      route: "POST /v1/admin/incidents/:id/assign",
      class: "RECORDS",
      stepUp: "none",
      sideEffects: "Annotates an operational incident (assignee).",
    },
    {
      route: "POST /v1/admin/incidents/:id/resolve",
      class: "RECORDS",
      stepUp: "none",
      sideEffects:
        "Marks an operational incident resolved with a reason; reversible by the condition recurring. Confirmed in the console and audited.",
    },
    {
      route: "POST /v1/admin/incidents/:id/remediate",
      class: "CONSEQUENTIAL",
      stepUp: "required",
      sideEffects: "Queues regeneration of a record's report or package in the customer's workspace.",
    },
  ]);

/**
 * The entries that break the rule: a CONSEQUENTIAL operation with no step-up
 * and no substantive recorded justification, or a non-consequential one that
 * claims a step-up it does not need to. Empty for the table above; a test
 * holds it there.
 */
export function stepUpClassificationViolations(
  table: ReadonlyArray<PlatformOperationClassification> = PLATFORM_OPERATION_STEP_UP_CLASSIFICATION,
): string[] {
  const violations: string[] = [];
  for (const entry of table) {
    if (entry.class === "CONSEQUENTIAL") {
      if (entry.stepUp === "none" && (entry.ungatedJustification ?? "").trim().length < 40) {
        violations.push(`${entry.route}: CONSEQUENTIAL with no step-up and no recorded justification`);
      }
    } else if (entry.stepUp !== "none") {
      violations.push(`${entry.route}: ${entry.class} is recorded as step-up gated`);
    }
  }
  return violations;
}

export function platformOperationClassification(
  route: string,
): PlatformOperationClassification | null {
  return PLATFORM_OPERATION_STEP_UP_CLASSIFICATION.find((entry) => entry.route === route) ?? null;
}
