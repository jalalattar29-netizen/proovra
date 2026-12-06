/**
 * EVIDENCE HEALTH — THE COHORTS, AND WHY THEY OVERLAP.
 *
 * ===========================================================================
 * THE ARITHMETIC THIS EXISTS TO STOP
 * ===========================================================================
 * The control plane reported "34 TSA failures" and "16 signed without report"
 * as two figures side by side, and every reader added them. They are not
 * disjoint: a record whose timestamp failed AND which has no report is in both,
 * and it is ONE record needing attention, not two.
 *
 * Worse, the two populations need OPPOSITE handling. A missing report can be
 * regenerated. A missing timestamp cannot — see `NON_RETRYABLE_REASON` below —
 * so a single "retry all affected" control over the union would have been a
 * control that quietly did nothing for most of what it claimed to fix.
 *
 * So the cohorts are named, disjoint where they claim to be disjoint, and the
 * union is measured rather than derived from a sum:
 *
 *   TSA_FAILED_ONLY        timestamp failed, report present
 *   SIGNED_NO_REPORT_ONLY  no report, timestamp fine
 *   BOTH                   the intersection — counted ONCE
 *   ALL_AFFECTED           the union, measured with OR, not added
 *
 * and cut a second way, by what an operator can DO:
 *
 *   RETRYABLE              a safe remediation authority exists
 *   MANUAL_REVIEW          it does not, and the record needs a human
 *
 * `arithmetic` re-derives the union from the three disjoint parts and reports
 * whether it agrees with the measured one. A projection that cannot check its
 * own sum is a projection that will eventually be wrong quietly.
 *
 * ===========================================================================
 * RETRYABILITY IS READ, NOT DECIDED HERE
 * ===========================================================================
 * Whether a condition can be retried is already settled by
 * `services/operations/remediation-registry.ts`, which the Operations Center
 * and the incident detail both consume. This module reads that authority and
 * does not add a second opinion: a cohort page that decided retryability for
 * itself would eventually offer a retry the incident surface refuses, or refuse
 * one it offers.
 */

import type { Prisma } from "@prisma/client";

import { prisma as defaultPrisma } from "../../db.js";
import { TSA_VALIDATION_FAILED_CODE_LIST, resolveTsaProofStatus, type TsaProofStatus } from "@proovra/shared";
import type { PrismaClient } from "@prisma/client";
import { entryForIncident } from "../operations/remediation-registry.js";
import { owedOutputNarrowing } from "../billing/owed-output-population.service.js";

// ---------------------------------------------------------------------------
// Predicates. Every cohort is a Prisma `where`, and the SAME `where` backs both
// the count and the drill-down list — two places computing "TSA failure" is how
// a tile and the page behind it drift apart.
// ---------------------------------------------------------------------------

/** Live evidence only. A soft-deleted record is not an operational problem. */
const LIVE: Prisma.EvidenceWhereInput = { deletedAt: null };

/**
 * F-27 (independent forward audit) — THE canonical FAILED timestamp state
 * (resolveTsaTrustState): a kept token whose validation failed. Raw
 * tsa_status = FAILED counted tokens never obtained (canonically "not
 * obtained") and kept tokens never validated ("recorded, not validated") as
 * failures. Defined here (the leaf module) and read by the health tile
 * (EVIDENCE_HEALTH_SIGNALS.TSA_FAILED) so the tile, its drill-down and the
 * cohorts are one predicate.
 */
export const TSA_VALIDATION_FAILED_WHERE = {
  tsaStatus: "FAILED",
  tsaTokenBase64: { not: null },
  tsaFailureCode: { in: [...TSA_VALIDATION_FAILED_CODE_LIST] },
  // PRA-D-04 — an EMPTY-STRING token is no token (resolveTsaProofStatus reads
  // it as NOT_OBTAINED, and TSA_ABSENT_WHERE counts it). Without this arm such
  // a row with a validation-refused code was counted in both figures.
  NOT: { tsaTokenBase64: "" },
} satisfies Prisma.EvidenceWhereInput;
const TSA_FAILED: Prisma.EvidenceWhereInput = TSA_VALIDATION_FAILED_WHERE;

/**
 * OA-46 — THE TIMESTAMP STATES THAT ARE NOT "VALIDATED", ONE PREDICATE EACH.
 *
 * The console had one timestamp tile, "TSA validation failures", counting the
 * predicate above. Production showed 0 there beside 35 open CRITICAL "Trusted
 * timestamp missing" incidents. Both were right: the incident source opens for
 * every record whose stored `tsaStatus` is FAILED, and 35 records had NO token
 * at all (never obtained) while none had a token that failed validation. With
 * only the one tile, "0" read as "no timestamp problems".
 *
 * These are the canonical readings of `resolveTsaProofStatus`
 * (`@proovra/shared`), written as predicates so a tile and its drill-down list
 * count the same rows. They are disjoint for every shape a writer stores:
 *
 *   ABSENT             NOT_OBTAINED            requested; no token was kept
 *                                              (stored FAILED with no token, or
 *                                              UNAVAILABLE).
 *   PENDING            PENDING                 requested; no answer yet.
 *   VALIDATION_FAILED  FAILED                  a kept token whose validation was
 *                                              refused (the predicate above).
 *   NOT_CHECKED        RECORDED_NOT_VALIDATED  a kept token nobody validated: a
 *                                              legacy STAMPED row with no
 *                                              validation time, or stored FAILED
 *                                              with a token and no
 *                                              validation-failure code.
 *
 * A record that never requested a timestamp (`tsaStatus` NULL) is in none of
 * them: that is not a timestamp problem. A validated token is in none either.
 */
const TSA_TOKEN_KEPT: Prisma.EvidenceWhereInput = {
  AND: [{ tsaTokenBase64: { not: null } }, { tsaTokenBase64: { not: "" } }],
};
export const TSA_ABSENT_WHERE = {
  OR: [
    { tsaStatus: "UNAVAILABLE" },
    { tsaStatus: "FAILED", OR: [{ tsaTokenBase64: null }, { tsaTokenBase64: "" }] },
  ],
} satisfies Prisma.EvidenceWhereInput;
export const TSA_PENDING_WHERE = { tsaStatus: "PENDING" } satisfies Prisma.EvidenceWhereInput;
/**
 * PRA-D-04 — the part of NOT_CHECKED the pipeline STORED AS FAILED: a kept
 * token, never validated, with no validation-refused code. Exactly the records
 * behind "Timestamp kept, not validated" conditions (class tsa_not_validated in
 * evidence-integrity-conditions.service.ts). The rest of NOT_CHECKED — legacy
 * tokens recorded STAMPED before validation existed — raises no condition.
 */
export const TSA_KEPT_NOT_VALIDATED_WHERE = {
  tsaStatus: "FAILED",
  AND: [
    TSA_TOKEN_KEPT,
    {
      OR: [
        { tsaFailureCode: null },
        { tsaFailureCode: { notIn: [...TSA_VALIDATION_FAILED_CODE_LIST] } },
      ],
    },
  ],
} satisfies Prisma.EvidenceWhereInput;
export const TSA_NOT_CHECKED_WHERE = {
  OR: [
    // A READ predicate. Written with `equals` so the repo-wide gate that looks
    // for WRITES of a positive tsaStatus literal does not read it as one.
    { tsaStatus: { equals: "STAMPED" }, tsaValidatedAtUtc: null },
    { tsaStatus: { in: ["RECORDED_NOT_VALIDATED", "GRANTED", "VERIFIED", "SUCCEEDED"] } },
    TSA_KEPT_NOT_VALIDATED_WHERE,
  ],
} satisfies Prisma.EvidenceWhereInput;

/**
 * PRA-D-04 — THE POPULATION BEHIND EACH TIMESTAMP CONDITION CLASS, one each.
 * The incident source (evidence-integrity-conditions.service.ts
 * `tsaIntegrityClassOf`) opens a class for a live record exactly when the
 * record matches that class's predicate here; a test pins the two together.
 */
export const TSA_CONDITION_CLASS_WHERE = {
  /** "Trusted timestamp missing" — no token kept (null or ''). */
  tsa_failure: TSA_ABSENT_WHERE,
  /** "Timestamp kept, not validated" — stored FAILED, token kept, never validated. */
  tsa_not_validated: TSA_KEPT_NOT_VALIDATED_WHERE,
  /** "Trusted timestamp validation failed" — a kept token whose validation was refused. */
  tsa_validation_failed: TSA_VALIDATION_FAILED_WHERE,
} as const satisfies Record<string, Prisma.EvidenceWhereInput>;

export const TSA_TIMESTAMP_CATEGORIES = ["ABSENT", "PENDING", "VALIDATION_FAILED", "NOT_CHECKED"] as const;
export type TsaTimestampCategory = (typeof TSA_TIMESTAMP_CATEGORIES)[number];

export const TSA_TIMESTAMP_CATEGORY_WHERE: Record<TsaTimestampCategory, Prisma.EvidenceWhereInput> = {
  ABSENT: TSA_ABSENT_WHERE,
  PENDING: TSA_PENDING_WHERE,
  VALIDATION_FAILED: TSA_VALIDATION_FAILED_WHERE,
  NOT_CHECKED: TSA_NOT_CHECKED_WHERE,
};

/** The canonical proof status each category IS — the row-level reading of the same fact. */
export const TSA_TIMESTAMP_CATEGORY_PROOF_STATUS: Record<TsaTimestampCategory, TsaProofStatus> = {
  ABSENT: "NOT_OBTAINED",
  PENDING: "PENDING",
  VALIDATION_FAILED: "FAILED",
  NOT_CHECKED: "RECORDED_NOT_VALIDATED",
};

/** A loaded row's category, through `resolveTsaProofStatus`. Null when it is in none. */
export function tsaTimestampCategoryOf(row: {
  tsaStatus: string | null;
  tsaTokenBase64: string | null;
  tsaFailureCode: string | null;
  tsaValidatedAtUtc: Date | string | null;
}): TsaTimestampCategory | null {
  const status = resolveTsaProofStatus(row);
  return TSA_TIMESTAMP_CATEGORIES.find((c) => TSA_TIMESTAMP_CATEGORY_PROOF_STATUS[c] === status) ?? null;
}

/** The same predicate on a loaded row (a drill-down row's own cohort). */
export function isTsaValidationFailure(r: { tsaStatus: string | null; tsaTokenBase64: string | null; tsaFailureCode: string | null }): boolean {
  return (
    r.tsaStatus === "FAILED" &&
    // PRA-D-04 — an empty string is no token.
    typeof r.tsaTokenBase64 === "string" &&
    r.tsaTokenBase64.length > 0 &&
    r.tsaFailureCode !== null &&
    (TSA_VALIDATION_FAILED_CODE_LIST as readonly string[]).includes(r.tsaFailureCode)
  );
}
const SIGNED_NO_REPORT: Prisma.EvidenceWhereInput = {
  status: "SIGNED",
  latestReportVersion: null,
};

/**
 * THE COMPLEMENT OF `TSA_FAILED`, INCLUDING THE RECORDS THAT NEVER TRIED.
 *
 * `NOT: TSA_FAILED` compiles to `NOT (tsa_status = 'FAILED')`, and `tsaStatus`
 * is NULLABLE — a record whose timestamp was never attempted holds NULL there.
 * In SQL's three-valued logic `NULL = 'FAILED'` is NULL and `NOT NULL` is NULL,
 * which is not TRUE, so every one of those records was silently dropped from
 * the cohort.
 *
 * They were dropped from a cohort they belong in, and only from that one.
 * `ALL_AFFECTED` uses OR and counted them, so the union exceeded the sum of the
 * three disjoint parts and the projection's own `arithmetic.agrees` went false
 * — which is precisely what that self-check exists to catch, and it did:
 *
 *   tsa_failed_only 102 + signed_no_report_only 1 + both 1  =  104
 *   all_affected                                            =  195
 *   signed, no report, timestamp never attempted            =   91
 *
 * A record signed with no report is a real operational problem whether or not
 * anybody has asked a timestamp authority about it yet, and it is REGENERABLE,
 * so it also belongs in `RETRYABLE`. The `IS NULL` arm is written explicitly
 * rather than relying on a field-level `not` to decide how it treats NULL.
 */
// F-27 — the exact complement of TSA_FAILED: every arm that makes the
// conjunction false, NULLs written explicitly.
const TSA_NOT_FAILED: Prisma.EvidenceWhereInput = {
  OR: [
    { tsaStatus: null },
    { tsaStatus: { not: "FAILED" } },
    { tsaTokenBase64: null },
    // PRA-D-04 — an empty-string token is no token, so not a validation failure.
    { tsaTokenBase64: "" },
    { tsaFailureCode: null },
    { tsaFailureCode: { notIn: [...TSA_VALIDATION_FAILED_CODE_LIST] } },
  ],
};

/**
 * AUD-30 (2026-10-20) — "signed without a report" counts only records a report
 * is OWED for: an archived or trashed record, or one whose plan does not
 * include reports, is refused by the producer on purpose and is not a gap.
 * Every cohort uses the SAME owed arm, so the partition arithmetic holds.
 */
function cohortWheres(owed: Prisma.EvidenceWhereInput) {
  const SIGNED_NO_REPORT_OWED: Prisma.EvidenceWhereInput = { AND: [SIGNED_NO_REPORT, owed] };
  return {
    // Keep TSA_FAILED's own NOT (empty-token exclusion). Spreading it and
    // replacing NOT would count absent tokens as failed validation.
    TSA_FAILED_ONLY: { ...LIVE, AND: [TSA_FAILED, { NOT: SIGNED_NO_REPORT_OWED }] },
    SIGNED_NO_REPORT_ONLY: { ...LIVE, ...TSA_NOT_FAILED, AND: [SIGNED_NO_REPORT_OWED] },
    BOTH: { ...LIVE, ...TSA_FAILED, AND: [SIGNED_NO_REPORT_OWED] },
    ALL_AFFECTED: { ...LIVE, OR: [TSA_FAILED, SIGNED_NO_REPORT_OWED] },
    RETRYABLE: { ...LIVE, ...TSA_NOT_FAILED, AND: [SIGNED_NO_REPORT_OWED] },
    MANUAL_REVIEW: { ...LIVE, ...TSA_FAILED },
  } satisfies Record<EvidenceHealthCohort, Prisma.EvidenceWhereInput>;
}

/** The cohort predicates, with the owed-output narrowing read now. */
export async function evidenceHealthCohortWheres(
  client: PrismaClient = defaultPrisma,
): Promise<Record<EvidenceHealthCohort, Prisma.EvidenceWhereInput>> {
  return cohortWheres(await owedOutputNarrowing(client));
}

export const EVIDENCE_HEALTH_COHORTS = {
  TSA_FAILED_ONLY: {
    label: "Timestamp failed only",
    description:
      "The RFC3161 timestamp could not be obtained. A report exists.",
  },
  SIGNED_NO_REPORT_ONLY: {
    label: "Signed without a report only",
    description:
      "The record is signed and no report has been generated. The timestamp is fine.",
  },
  BOTH: {
    label: "Both conditions",
    description:
      "The timestamp failed AND no report exists. ONE record, counted once.",
  },
  ALL_AFFECTED: {
    label: "All affected",
    description:
      "The union, measured with OR. Never the sum of the two totals — that double-counts the intersection.",
  },
  RETRYABLE: {
    label: "Retryable",
    description:
      "A safe remediation authority exists. Today that is the report/package pipeline.",
    // A missing report is regenerable; a failed timestamp is not. The
    // predicate follows the registry, and `retryabilityContract()` below is
    // asserted against it so the two cannot drift.
    //
    // Same NULL-safe complement as `SIGNED_NO_REPORT_ONLY`: a record whose
    // timestamp was never attempted still has a report to regenerate, and
    // `RETRYABLE` and `MANUAL_REVIEW` must partition the union as well.
  },
  MANUAL_REVIEW: {
    label: "Manual review",
    description:
      "No safe remediation authority exists. A human decides what happens next.",
  },
} as const satisfies Record<string, { label: string; description: string }>;

export type EvidenceHealthCohort = keyof typeof EVIDENCE_HEALTH_COHORTS;

export function isEvidenceHealthCohort(v: string): v is EvidenceHealthCohort {
  return Object.prototype.hasOwnProperty.call(EVIDENCE_HEALTH_COHORTS, v);
}

// ---------------------------------------------------------------------------
// Retryability, read from the remediation registry.
// ---------------------------------------------------------------------------

/**
 * What the registry says about each integrity class, projected for a record.
 *
 * `entryForIncident` keys on an incident's category and fingerprint. A record
 * in the TSA cohort corresponds to an `evidence_integrity.tsa_failed`
 * condition, so the fingerprint prefix is what identifies the class — the same
 * mapping `integrityClassOf` performs, reached through the public entry point
 * rather than re-implemented.
 */
export type RetryabilityContract = {
  cohort: EvidenceHealthCohort;
  retryable: boolean;
  /** Present when `retryable` is false. Never invented here. */
  reason: string | null;
  /** The action an operator takes. Never a control they cannot use. */
  operatorAction: string;
  runbookSlug: string | null;
};

export function retryabilityContract(
  cohort: EvidenceHealthCohort,
): RetryabilityContract {
  const tsa = entryForIncident({
    category: "EVIDENCE_INTEGRITY",
    fingerprint: "tsa_failure:x",
  });
  const report = entryForIncident({
    sourceId: "pipeline.report_generation_failed",
    category: "REPORT",
    fingerprint: "report_generation_failed:x",
  });

  const tsaRetryable = tsa?.disposition === "DIRECT_REMEDIATION";
  const reportRetryable = report?.disposition === "DIRECT_REMEDIATION";

  switch (cohort) {
    case "TSA_FAILED_ONLY":
    case "MANUAL_REVIEW":
      return {
        cohort,
        retryable: tsaRetryable,
        reason: tsaRetryable ? null : (tsa?.unsafeReason ?? null),
        operatorAction:
          tsa?.guidance ??
          "Open the record and decide whether the missing proof matters for this matter.",
        // docs/runbooks/tsa-timestamp-failure.md. The slug must name a
        // runbook that EXISTS: most `runbookSlug` values in this codebase are
        // condition labels with no document behind them, and a tile that links
        // one sends an operator to a 404 mid-incident.
        runbookSlug: "tsa-timestamp-failure",
      };
    case "SIGNED_NO_REPORT_ONLY":
    case "RETRYABLE":
      return {
        cohort,
        retryable: reportRetryable,
        reason: reportRetryable ? null : (report?.unsafeReason ?? null),
        operatorAction:
          report?.action?.label ?? "Regenerate report & verification package",
        runbookSlug: "failed-report-generation",
      };
    case "BOTH":
      return {
        cohort,
        // PARTIAL, and the word matters. The report half is retryable and the
        // timestamp half is not, so a control labelled "retry" over this cohort
        // fixes half of each record and leaves the other half — which is the
        // shape of misleading control this split exists to prevent.
        retryable: false,
        reason:
          "Partially retryable. The report can be regenerated; the timestamp cannot. " +
          (tsa?.unsafeReason ?? ""),
        operatorAction:
          "Regenerate the report, then review the record: its timestamp will remain absent.",
        runbookSlug: "tsa-timestamp-failure",
      };
    case "ALL_AFFECTED":
      return {
        cohort,
        retryable: false,
        reason:
          "A mixed population. Filter to a single cohort before acting — the two halves need opposite handling.",
        operatorAction: "Filter to Retryable or Manual review.",
        runbookSlug: null,
      };
  }
}

// ---------------------------------------------------------------------------
// The projection.
// ---------------------------------------------------------------------------

export type CohortCount = {
  cohort: EvidenceHealthCohort;
  label: string;
  description: string;
  /** `null` when the count could not be read. NEVER 0. */
  count: number | null;
  retryable: boolean;
  reason: string | null;
  operatorAction: string;
  runbookSlug: string | null;
  /** The drill-down that lists exactly these records. */
  drillDown: string;
};

export type EvidenceHealthCohortProjection = {
  generatedAtUtc: string;
  cohorts: CohortCount[];
  /**
   * The self-check. `tsaOnly + reportOnly + both` must equal the measured
   * union; when it does not, something changed one predicate and not the other
   * and the page says so rather than rendering a total nobody can reconcile.
   */
  arithmetic: {
    disjointSum: number | null;
    measuredUnion: number | null;
    agrees: boolean | null;
  };
  /** Named when a count could not be read, so a null is never read as zero. */
  unavailableCohorts: EvidenceHealthCohort[];
};

export async function buildEvidenceHealthCohorts(
  client: PrismaClient = defaultPrisma,
): Promise<EvidenceHealthCohortProjection> {
  const keys = Object.keys(EVIDENCE_HEALTH_COHORTS) as EvidenceHealthCohort[];
  const wheres = await evidenceHealthCohortWheres(client);

  const counted = await Promise.all(
    keys.map(async (cohort) => {
      try {
        const count = await client.evidence.count({
          where: wheres[cohort],
        });
        return { cohort, count };
      } catch {
        // A failed read is `null`, and the cohort is NAMED below. A zero here
        // would read as "nothing affected", which is the opposite of "we could
        // not tell".
        return { cohort, count: null as number | null };
      }
    }),
  );

  const byCohort = new Map(counted.map((c) => [c.cohort, c.count]));
  const cohorts: CohortCount[] = keys.map((cohort) => {
    const def = EVIDENCE_HEALTH_COHORTS[cohort];
    const contract = retryabilityContract(cohort);
    return {
      cohort,
      label: def.label,
      description: def.description,
      count: byCohort.get(cohort) ?? null,
      retryable: contract.retryable,
      reason: contract.reason,
      operatorAction: contract.operatorAction,
      runbookSlug: contract.runbookSlug,
      drillDown: `/admin/evidence-ops/records?cohort=${cohort}`,
    };
  });

  const tsaOnly = byCohort.get("TSA_FAILED_ONLY");
  const reportOnly = byCohort.get("SIGNED_NO_REPORT_ONLY");
  const both = byCohort.get("BOTH");
  const union = byCohort.get("ALL_AFFECTED");

  const disjointSum =
    tsaOnly === null || reportOnly === null || both === null
      ? null
      : (tsaOnly ?? 0) + (reportOnly ?? 0) + (both ?? 0);

  return {
    generatedAtUtc: new Date().toISOString(),
    cohorts,
    arithmetic: {
      disjointSum,
      measuredUnion: union ?? null,
      agrees:
        disjointSum === null || union === null || union === undefined
          ? null
          : disjointSum === union,
    },
    unavailableCohorts: counted
      .filter((c) => c.count === null)
      .map((c) => c.cohort),
  };
}
