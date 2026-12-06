import type { Prisma, PrismaClient } from "@prisma/client";

import { prisma as defaultPrisma } from "../../db.js";
import {
  EVIDENCE_HEALTH_COHORTS,
  evidenceHealthCohortWheres,
  retryabilityContract,
  TSA_VALIDATION_FAILED_WHERE,
  TSA_ABSENT_WHERE,
  TSA_PENDING_WHERE,
  TSA_NOT_CHECKED_WHERE,
  TSA_KEPT_NOT_VALIDATED_WHERE,
  isTsaValidationFailure,
  type EvidenceHealthCohort,
} from "./evidence-health-cohorts.service.js";
import { owedOutputNarrowing } from "../billing/owed-output-population.service.js";
import { liveEvidenceWhere } from "@proovra/shared-runtime";
import {
  supportScopeCovering,
  supportScopeDisclosesOwnerEmail,
  type SupportDisclosureScope,
} from "../identity/support-runtime.service.js";
import { OTS_ANCHORING_RECORD_SELECT, presentedTsaStatus, resolveRecordOtsAnchoring, resolveTsaProofStatus } from "@proovra/shared";

/**
 * PLATFORM ADMIN — EVIDENCE-HEALTH DRILL-DOWN (ADM-029).
 *
 * WHAT WAS MISSING
 * ---------------------------------------------------------------------------
 * `buildEvidenceHealthSnapshot` produces a clean, canonical set of counts —
 * TSA failures, OTS failures, signed-but-no-report, reported-but-no-package,
 * hash mismatches, stalled uploads. Every one of them was a SCALAR. No endpoint
 * returned the affected ids and no page could render them, so an operator who
 * saw "TSA failures: 34" had no way to learn whose evidence had failed, in
 * which workspace, or when — short of querying the database by hand.
 *
 * A control-plane number that cannot name its records is not an operational
 * signal; it is a rumour.
 *
 * WHAT THIS DELIBERATELY DOES NOT RETURN
 * ---------------------------------------------------------------------------
 * Evidence CONTENT. Not the file, not the storage key, not the bucket, not the
 * SHA-256, not `internalNotes`, not the fingerprint canonical JSON, not the
 * signature. The projection is: id, workspace, customer, owner email, type,
 * failure-relevant status columns, and timestamps.
 *
 * The title and the owner's email are CUSTOMER SUBJECT DATA, and since
 * B7A-F-005 (free-audit 0ea0) they are projected only for a row a live support
 * grant covers (`supportScopeCovering`): the consented, audited authority for
 * staff to see inside a customer's records. Without one a row is the minimal
 * operational projection — id, type, statuses, cohort, workspace and customer
 * ids, age — and says so (`recordDetailWithheld`). Everything that would let a reader RECONSTRUCT or VERIFY
 * the evidence is absent: platform-operations visibility and evidence-content
 * authorization are different grants, and a platform admin holding the first
 * does not thereby hold the second.
 */

/**
 * The failure signals an operator can drill into.
 *
 * Each key maps to EXACTLY the predicate `evidence-health.service.ts` counts
 * with, so a drill-down can never disagree with the tile that led to it. They
 * are declared together here for that reason — two places computing "TSA
 * failure" is how a count and its list drift apart.
 */
export const EVIDENCE_HEALTH_SIGNALS = {
  TSA_FAILED: {
    // F-27 (independent forward audit) — THE canonical FAILED timestamp state
    // (resolveTsaTrustState): a kept token whose validation failed. Raw
    // tsa_status = FAILED counted tokens never obtained (canonically "not
    // obtained") and kept tokens never validated ("recorded, not validated")
    // as failures, under rows that said otherwise.
    label: "Timestamp (TSA) validation failures",
    where: TSA_VALIDATION_FAILED_WHERE,
  },
  // OA-46 — the other timestamp states, so "0 validation failures" cannot read
  // as "no timestamp problems". One predicate each, shared with the tiles.
  TSA_ABSENT: {
    label: "Trusted timestamp not obtained (absent)",
    where: TSA_ABSENT_WHERE,
  },
  TSA_PENDING: {
    label: "Trusted timestamp requested, pending",
    where: TSA_PENDING_WHERE,
  },
  TSA_NOT_CHECKED: {
    label: "Timestamp token recorded, not validated",
    where: TSA_NOT_CHECKED_WHERE,
  },
  // PRA-D-04 — the part of TSA_NOT_CHECKED stored as FAILED: exactly the
  // records behind "Timestamp kept, not validated" conditions.
  TSA_KEPT_NOT_VALIDATED: {
    label: "Timestamp kept, not validated (stored as failed)",
    where: TSA_KEPT_NOT_VALIDATED_WHERE,
  },
  OTS_FAILED: {
    label: "OpenTimestamps anchoring failures",
    // A failed proof OR a proof the Bitcoin main chain contradicts.
    where: { OR: [{ otsStatus: "FAILED" }, { otsChainVerificationStatus: "FAILED" }] },
  },
  HASH_MISMATCH: {
    label: "Hash mismatch",
    where: { status: "FAILED_HASH_MISMATCH" },
  },
  VERIFICATION_FAILED: {
    label: "Verification failed",
    where: { verificationStatus: "FAILED" },
  },
  // AUD-30 (2026-10-20): backlog signals — narrowed at query time to records
  // an output is OWED for (owedOutputNarrowing), exactly as the tile counts.
  SIGNED_NO_REPORT: {
    label: "Signed, no report",
    where: { status: "SIGNED", latestReportVersion: null },
    owedOnly: true,
  },
  REPORTED_NO_PACKAGE: {
    label: "Reported, no verification package",
    where: { status: "REPORTED", verificationPackageVersion: null },
    owedOnly: true,
  },
} as const satisfies Record<
  string,
  { label: string; where: Prisma.EvidenceWhereInput; owedOnly?: boolean }
>;

export type EvidenceHealthSignal = keyof typeof EVIDENCE_HEALTH_SIGNALS;

export function isEvidenceHealthSignal(v: string): v is EvidenceHealthSignal {
  return Object.prototype.hasOwnProperty.call(EVIDENCE_HEALTH_SIGNALS, v);
}

export type AdminEvidenceRecord = {
  id: string;
  title: string | null;
  type: string;
  status: string;
  verificationStatus: string | null;
  tsaStatus: string | null;
  otsStatus: string | null;
  createdAt: string;
  /**
   * ADM-013 — the four facts a row needs before an operator can act on it.
   *
   * A roster that shows a record and its failure state, and then leaves the
   * reader to work out how old it is, whether anything can be done and where
   * the instructions are, is a roster that gets read once.
   *
   * `cohort` is the row's OWN classification, derived from the record rather
   * than inherited from the filter — a record in the `ALL_AFFECTED` list needs
   * to say which half of it it is in, because the two halves need opposite
   * handling.
   */
  cohort: EvidenceHealthCohort | null;
  /** Whole days since the record was created. */
  ageDays: number;
  /**
   * When the pipeline last touched this record. `updatedAt` is the honest
   * available signal — there is no per-record attempt log — and it is labelled
   * as "last change", not as "last retry", because those are different claims.
   */
  lastChangeAtUtc: string | null;
  retryable: boolean;
  /** Why not. Read from the remediation registry, never invented here. */
  notRetryableReason: string | null;
  operatorAction: string;
  runbookSlug: string | null;
  workspace: {
    id: string;
    name: string;
    kind: string;
    lifecycle: "LIVE" | "CLOSED";
  } | null;
  customer: { id: string; name: string } | null;
  ownerEmail: string | null;
  /**
   * B7A-F-005 — true when the record's TITLE and its owner's EMAIL were
   * withheld because no live support grant covers the record's customer
   * scope. Ids, status, cohort and counts are always present.
   */
  recordDetailWithheld: boolean;
  /**
   * W5 (PRA-C-05) — true when the title is shown under an EMERGENCY grant (no
   * customer approval) and the owner's email is withheld by that policy.
   */
  ownerEmailWithheld: boolean;
};

export type AdminEvidenceRecordsResult = {
  /** Null for a direct `evidenceId` lookup, which is not a signal query. */
  signal: EvidenceHealthSignal | null;
  /** The overlapping-cohort filter this list was produced with, if any. */
  cohort: EvidenceHealthCohort | null;
  label: string;
  items: AdminEvidenceRecord[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  /**
   * B7A-F-005 — the support grants under which this page disclosed record
   * titles / owner emails (for the caller's audit row), and how many rows
   * were withheld.
   */
  subjectDisclosure: { grantIds: string[]; withheldRows: number };
};

export async function listAdminEvidenceRecords(
  input: {
    /**
     * The health signal to enumerate. Omitted ONLY when `evidenceId` names one
     * specific record — a direct lookup is not "a failure signal with a filter"
     * and pretending otherwise would force a caller to pick an arbitrary one.
     */
    signal?: EvidenceHealthSignal;
    /**
     * ADM-013 — an overlapping-cohort filter, from the SAME predicates the
     * cohort summary counts with. A cohort and a signal are different
     * questions: a signal is "which failure", a cohort is "which population,
     * counted once". Both may be absent when `evidenceId` names one record.
     */
    cohort?: EvidenceHealthCohort;
    page: number;
    limit: number;
    teamId?: string;
    organizationId?: string;
    /**
     * ADM-019 — resolve ONE record by id.
     *
     * Global search used to return an evidence / report / package hit and send
     * the operator to `/admin/evidence-ops`, a page of global counters, having
     * discarded the id entirely. The record they searched for was not on the
     * destination in any form. This is the parameter that makes the identity
     * survive the click.
     */
    evidenceId?: string;
    /**
     * B7A-F-005 — the staff actor's live support scopes
     * (`activeSupportDisclosureScopes`). A row's title and owner email are
     * projected only when one of them covers the row's customer; everything
     * else gets the minimal operational projection. Omitted = none.
     */
    supportScopes?: readonly SupportDisclosureScope[];
  },
  client: PrismaClient = defaultPrisma,
): Promise<AdminEvidenceRecordsResult> {
  const page = Math.max(1, input.page);
  const limit = Math.min(200, Math.max(1, input.limit));
  const signal = input.signal ? EVIDENCE_HEALTH_SIGNALS[input.signal] : null;

  const cohort = input.cohort ? EVIDENCE_HEALTH_COHORTS[input.cohort] : null;
  const cohortWhere = input.cohort ? (await evidenceHealthCohortWheres(client))[input.cohort] : null;
  const owedWhere = signal && "owedOnly" in signal && signal.owedOnly ? await owedOutputNarrowing(client) : null;

  // Composed under AND: spreading predicates that share a key (OR, AND, NOT)
  // silently dropped one of them.
  const where: Prisma.EvidenceWhereInput = {
    AND: [
      liveEvidenceWhere() as Prisma.EvidenceWhereInput,
      ...(signal ? [signal.where as Prisma.EvidenceWhereInput] : []),
      ...(owedWhere ? [owedWhere] : []),
      ...(cohortWhere ? [cohortWhere] : []),
      ...(input.evidenceId ? [{ id: input.evidenceId }] : []),
      ...(input.teamId ? [{ teamId: input.teamId }] : []),
      ...(input.organizationId ? [{ organizationId: input.organizationId }] : []),
    ],
  };

  const [total, rows] = await Promise.all([
    client.evidence.count({ where }),
    client.evidence.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      skip: (page - 1) * limit,
      take: limit,
      // Explicit allow-list. NO storageKey, NO storageBucket, NO fileSha256, NO
      // fingerprintCanonicalJson, NO signatureBase64, NO internalNotes.
      //
      // `Evidence` declares no `team` or `owner` relation — `teamId` and
      // `ownerUserId` are bare scalars — so the subject is resolved by two
      // batched lookups below rather than by an include that does not exist.
      select: {
        id: true,
        title: true,
        type: true,
        status: true,
        verificationStatus: true,
        tsaStatus: true,
        // UC-TRUST-007 — the presented TSA status needs the validation time.
        tsaValidatedAtUtc: true,
        // AUD-47 (2026-10-20) — THE canonical TSA proof status needs both.
        tsaTokenBase64: true,
        tsaFailureCode: true,
        ...OTS_ANCHORING_RECORD_SELECT,
        createdAt: true,
        updatedAt: true,
        latestReportVersion: true,
        teamId: true,
        organizationId: true,
        ownerUserId: true,
      },
    }),
  ]);

  // B7A-F-005 — which rows a live support grant covers. Decided before the
  // owner lookup so an uncovered row's owner email is never even read.
  const scopes = input.supportScopes ?? [];
  const coveringGrant = new Map<string, string>();
  // W5 (PRA-C-05) — an emergency grant (no customer approval) discloses the
  // title only; the owner's email needs a grant the customer approved.
  const ownerEmailGrant = new Set<string>();
  for (const r of rows) {
    const s = supportScopeCovering(scopes, { organizationId: r.organizationId, teamId: r.teamId });
    if (s) {
      coveringGrant.set(r.id, s.grantId);
      if (supportScopeDisclosesOwnerEmail(s)) ownerEmailGrant.add(r.id);
    }
  }

  // ---- Resolve the subject for the page, in two batched queries -----------
  const teamIds = Array.from(
    new Set(rows.map((r) => r.teamId).filter((v): v is string => !!v)),
  );
  const ownerIds = Array.from(
    new Set(
      rows
        .filter((r) => ownerEmailGrant.has(r.id))
        .map((r) => r.ownerUserId)
        .filter((v): v is string => !!v),
    ),
  );

  const [teams, owners] = await Promise.all([
    teamIds.length
      ? client.team.findMany({
          where: { id: { in: teamIds } },
          select: {
            id: true,
            name: true,
            workspaceKind: true,
            closedAtUtc: true,
            organization: { select: { id: true, name: true, kind: true } },
          },
        })
      : Promise.resolve([]),
    ownerIds.length
      ? client.user.findMany({
          where: { id: { in: ownerIds } },
          select: { id: true, email: true },
        })
      : Promise.resolve([]),
  ]);

  const teamById = new Map(teams.map((t) => [t.id, t] as const));
  const emailByUser = new Map(owners.map((u) => [u.id, u.email ?? null] as const));

  /**
   * A record's OWN cohort, from its own columns.
   *
   * Not inherited from the filter: in the `ALL_AFFECTED` list every row must
   * say which half it is in, because "retry" means something different for
   * each and a row that does not say is a row an operator has to guess about.
   */
  const cohortOf = (r: {
    tsaStatus: string | null;
    tsaTokenBase64: string | null;
    tsaFailureCode: string | null;
    status: string;
    latestReportVersion: number | null;
  }): EvidenceHealthCohort | null => {
    // F-27 (independent forward audit, closure) — THE cohort predicate, not the raw word.
    const tsaFailed = isTsaValidationFailure(r);
    const noReport = r.status === "SIGNED" && r.latestReportVersion === null;
    if (tsaFailed && noReport) return "BOTH";
    if (tsaFailed) return "TSA_FAILED_ONLY";
    if (noReport) return "SIGNED_NO_REPORT_ONLY";
    return null;
  };

  const DAY_MS = 86_400_000;

  return {
    signal: input.signal ?? null,
    cohort: input.cohort ?? null,
    label: cohort?.label ?? signal?.label ?? "Specific record",
    items: rows.map((r) => {
      const team = r.teamId ? teamById.get(r.teamId) : undefined;
      const rowCohort = cohortOf(r);
      // The contract for THIS row's own cohort, not for the filter it arrived
      // through. `ALL_AFFECTED` has no single answer, and a row inheriting it
      // would claim one.
      const contract = rowCohort ? retryabilityContract(rowCohort) : null;
      const disclosed = coveringGrant.has(r.id);
      return {
        id: r.id,
        // B7A-F-005 — subject data only under a covering support grant.
        title: disclosed ? r.title ?? null : null,
        recordDetailWithheld: !disclosed,
        type: String(r.type),
        status: String(r.status),
        verificationStatus: r.verificationStatus
          ? String(r.verificationStatus)
          : null,
        // UC-TRUST-007 — an unvalidated legacy token reads
        // RECORDED_NOT_VALIDATED, never a raw "STAMPED".
        tsaStatus: presentedTsaStatus(r) ?? null,
        // AUD-47 (2026-10-20) — the canonical proof status the table words and
        // tones (TSA_PROOF_STATUS_LABELS / _TONE), never a raw column word.
        tsaProofStatus: r.tsaStatus ? resolveTsaProofStatus(r) : null,
        // The resolved verification key — never a raw "ANCHORED" that reads as checked.
        otsStatus: resolveRecordOtsAnchoring(r).verification,
        createdAt: r.createdAt.toISOString(),
        workspace: team
          ? {
              id: team.id,
              name: team.name,
              kind: String(team.workspaceKind),
              lifecycle: team.closedAtUtc
                ? ("CLOSED" as const)
                : ("LIVE" as const),
            }
          : null,
        // Only a CUSTOMER organization is a customer; a SYSTEM container is the
        // workspace's own bootstrap row and must not be presented as an account.
        customer:
          team?.organization && String(team.organization.kind) === "CUSTOMER"
            ? { id: team.organization.id, name: team.organization.name }
            : null,
        ownerEmail: ownerEmailGrant.has(r.id) && r.ownerUserId
          ? emailByUser.get(r.ownerUserId) ?? null
          : null,
        // W5 — true when the title is shown under an emergency grant and the
        // owner's email is withheld by policy (not missing).
        ownerEmailWithheld: disclosed && !ownerEmailGrant.has(r.id),
        cohort: rowCohort,
        ageDays: Math.max(
          0,
          Math.floor((Date.now() - r.createdAt.getTime()) / DAY_MS),
        ),
        // "Last change", not "last attempt". There is no per-record attempt
        // log, and calling `updatedAt` an attempt would be describing a
        // measurement nobody takes.
        lastChangeAtUtc: r.updatedAt ? r.updatedAt.toISOString() : null,
        retryable: contract?.retryable ?? false,
        notRetryableReason: contract?.reason ?? null,
        operatorAction:
          contract?.operatorAction ??
          "No failure cohort applies to this record.",
        runbookSlug: contract?.runbookSlug ?? null,
      };
    }),
    page,
    limit,
    total,
    totalPages: total === 0 ? 0 : Math.ceil(total / limit),
    subjectDisclosure: {
      grantIds: Array.from(new Set(coveringGrant.values())),
      withheldRows: rows.length - coveringGrant.size,
    },
  };
}
