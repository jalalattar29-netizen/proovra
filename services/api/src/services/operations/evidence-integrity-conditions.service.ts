/**
 * EVIDENCE INTEGRITY CONDITIONS (Attention Architecture, Phase 3).
 *
 * ---------------------------------------------------------------------------
 * WHAT THIS IS
 * ---------------------------------------------------------------------------
 * The writer that turns per-Evidence TSA and OTS failures into SHARED
 * operational conditions, and resolves them from Evidence domain truth.
 *
 * It EXTENDS the existing Operations infrastructure — `OperationalIncident`,
 * `OperationalIncidentEvent`, `recordIncident` — rather than introducing a
 * second one. There is no `OperationalConditionV2`, no `EvidenceOperationsV2`
 * and no new queue: a domain truth with two lifecycle state machines is the
 * failure this whole program is written to prevent, and building a parallel
 * operations model would be that failure at the largest possible scale.
 *
 * ---------------------------------------------------------------------------
 * IDENTITY (Phase 3.1)
 * ---------------------------------------------------------------------------
 *   tsa_failure:<evidenceId>
 *   ots_failure:<evidenceId>
 *
 * One condition per record per failure class. NOT per filename, per reason,
 * per provider, per workspace or per day — a genuine failure on ten records
 * is ten records that cannot be proven, and every one of them has to be fixed
 * individually before that record is whole again.
 *
 * The fingerprint contains NOTHING that can change while the failure persists.
 * The reason can be rewritten by a retry, the provider can be swapped, the
 * severity escalates with age — and through all of it this is still the same
 * condition, with the same history and the same acknowledgement.
 *
 * ---------------------------------------------------------------------------
 * RESOLUTION (Phase 3.4)
 * ---------------------------------------------------------------------------
 * A condition resolves when the record's proof has POSITIVELY recovered — a
 * VALIDATED timestamp, an anchored OpenTimestamps proof (OPS-019, see
 * `hasRecovered`) — read per condition from the Evidence row.
 *
 * It never resolves because a record was absent from a capped scan. The
 * resolver below re-reads each open condition's own Evidence by id, so a
 * truncated or degraded listing can only ever cause a MISSED resolution
 * (harmless: the condition stays open and resolves on the next pass), never a
 * FALSE one (unrecoverable: a system-stamped resolution on a record that is
 * still unprovable).
 *
 * ---------------------------------------------------------------------------
 * SUPPRESSION vs RE-FIRE (Phase 3.5)
 * ---------------------------------------------------------------------------
 * `recordIncident` reopens both RESOLVED and SUPPRESSED rows on a fresh
 * occurrence. That is right for RESOLVED and wrong for SUPPRESSED here,
 * because this writer re-observes a CONTINUING failure on every scan: a
 * suppressed condition would be un-suppressed within minutes, and
 * `OPERATIONS_SUPPRESS` would be a button that does nothing.
 *
 * So:
 *   RESOLVED  + observed FAILED  -> REOPEN. Resolution meant the record
 *                                   recovered, so this is a genuinely new
 *                                   failure occurrence.
 *   SUPPRESSED + observed FAILED -> stays suppressed. The occurrence is still
 *                                   written to history; the operator's
 *                                   decision stands.
 *   SUPPRESSED + observed RECOVERED -> resolves. Domain truth outranks a
 *                                   suppression: the thing is actually fixed,
 *                                   and a later failure then reopens cleanly.
 *
 * Personal notification state — read, archived, deferred — is not an input to
 * any of this. It is not passed in and cannot be.
 */

import type { PrismaClient } from "@prisma/client";
import * as prismaPkg from "@prisma/client";
import type { IncidentCategory, IncidentSeverity } from "@proovra/shared";
import {
  normalizeOtsStatusValue,
  OTS_ANCHORING_RECORD_SELECT,
  resolveRecordOtsAnchoring,
  resolveTsaProofStatus,
  tsaProofStatusIsValidated,
  type OtsAnchoring,
  type OtsAnchoringRecord,
} from "@proovra/shared";

import { prisma as defaultPrisma } from "../../db.js";
import {
  isOtsPendingAged,
  // RELIABILITY CLOSURE (2026-09-09) — the never-attempted window.
  readOtsInitializationStalledHours,
  getOtsInitializationStalledMs,
  otsPendingAgeHours,
  otsPendingOperationalPosture,
  readOtsOperationsAgingPolicy,
  OTS_PENDING_STATUSES,
  OTS_BUDGET_CUSTODY_EVENT_TYPES,
  resolveOtsBudgetStart,
  workspaceEvidenceWhere,
} from "@proovra/shared-runtime";
import {
  decideObservationTransition,
  type IncidentTransitionStatus,
} from "@proovra/shared-runtime";

import { INCIDENT_DEDUPE_SELECT, recordIncident, type IncidentDedupeRow } from "../observability/incident.service.js";
import { inSourceStage } from "./operations-source-diagnostics.js";
import {
  classifyIntegrityFailure,
  deriveIntegritySeverity,
  type IntegrityFailureClass,
} from "./evidence-integrity-severity.js";
import {
  deriveParentCorrelation,
  type CorrelationEvidence,
} from "./evidence-integrity-correlation.js";

/**
 * The per-record integrity failure classes.
 *
 * PRA-D-04 (post-release audit, 2026-12-06) — a stored `tsaStatus = FAILED` is
 * three different facts (`resolveTsaProofStatus`), and they were all opened
 * as one "Trusted timestamp missing" condition. Production had 31 records with
 * no token (stored as an EMPTY STRING) and 4 with a real kept token that was
 * never validated, all titled "missing". Each fact is now its own class, so a
 * condition's title names exactly one population:
 *
 *   tsa_failure            NOT_OBTAINED  no token kept (null or '')   "Trusted timestamp missing"
 *   tsa_not_validated      RECORDED_NOT_VALIDATED, stored FAILED      "Timestamp kept, not validated"
 *   tsa_validation_failed  FAILED: a kept token whose validation was refused
 *
 * Pending (PENDING) and validated (VALIDATED) timestamps open nothing. A
 * legacy STAMPED token recorded before validation existed is RECORDED_NOT_
 * VALIDATED too, but its pipeline never stored it as a failure and it has
 * never raised a condition; it still does not (the Evidence-ops "Timestamp
 * not validated" figure counts it).
 */
export type TsaIntegrityClass = "tsa_failure" | "tsa_not_validated" | "tsa_validation_failed";
export type IntegrityClass = TsaIntegrityClass | "ots_failure";

export const TSA_INTEGRITY_CLASSES: readonly TsaIntegrityClass[] = Object.freeze([
  "tsa_failure",
  "tsa_not_validated",
  "tsa_validation_failed",
]);

export const INTEGRITY_CLASSES: readonly IntegrityClass[] = Object.freeze([
  ...TSA_INTEGRITY_CLASSES,
  "ots_failure",
]);

export function isTsaIntegrityClass(c: IntegrityClass): c is TsaIntegrityClass {
  return (TSA_INTEGRITY_CLASSES as readonly string[]).includes(c);
}

/** The facts the timestamp class of a record is read from. */
export type TsaClassRow = {
  tsaStatus: string | null;
  tsaValidatedAtUtc?: Date | string | null;
  tsaFailureCode?: string | null;
  /** Whether a non-empty token is kept. An empty string is NO token. */
  tsaTokenKept: boolean;
};

/**
 * PRA-D-04 — THE timestamp class of a record, or null when its timestamp opens
 * no condition. Read through the canonical `resolveTsaProofStatus`, the same
 * reading every customer surface and the Evidence-ops figures use
 * (evidence-health-cohorts.service.ts TSA_ABSENT_WHERE /
 * TSA_KEPT_NOT_VALIDATED_WHERE / TSA_VALIDATION_FAILED_WHERE).
 */
export function tsaIntegrityClassOf(row: TsaClassRow): TsaIntegrityClass | null {
  const status = resolveTsaProofStatus({
    tsaStatus: row.tsaStatus,
    tsaValidatedAtUtc: row.tsaValidatedAtUtc ?? null,
    tsaFailureCode: row.tsaFailureCode ?? null,
    tsaTokenPresent: row.tsaTokenKept,
  });
  if (status === "NOT_OBTAINED") return "tsa_failure";
  if (status === "FAILED") return "tsa_validation_failed";
  // Only a token the pipeline STORED AS FAILED: a legacy STAMPED row read as
  // "recorded, not validated" was never a failure condition.
  if (status === "RECORDED_NOT_VALIDATED" && String(row.tsaStatus ?? "").trim().toUpperCase() === FAILED) {
    return "tsa_not_validated";
  }
  return null;
}

/** A token is kept when the column holds a non-empty string. */
export function tsaTokenKept(token: string | null | undefined): boolean {
  return typeof token === "string" && token.length > 0;
}


/** The message code each TSA class opens with. One population, one title. */
const TSA_CLASS_MESSAGE_CODE = Object.freeze({
  tsa_failure: "ops.evidence_integrity.tsa_failed",
  tsa_not_validated: "ops.evidence_integrity.tsa_not_validated",
  tsa_validation_failed: "ops.evidence_integrity.tsa_validation_failed",
} as const satisfies Record<TsaIntegrityClass, string>);

export const EVIDENCE_INTEGRITY_CATEGORY: IncidentCategory =
  "EVIDENCE_INTEGRITY";

/** The terminal status both pipelines write when a proof could not be made. */
const FAILED = "FAILED";

/**
 * THE fingerprint. Exported and used by every caller so no surface can
 * compute a second one and end up adjudicating a condition nobody else sees.
 */
export function integrityConditionFingerprint(
  integrityClass: IntegrityClass,
  evidenceId: string,
): string {
  return `${integrityClass}:${evidenceId}`;
}

/**
 * THE AGED-PENDING fingerprint. A DIFFERENT class from the two FAILED ones,
 * deliberately: a proof that is still trying and a proof that gave up are
 * different operational conditions with different remediations, and collapsing
 * them would make a record recovering from one look like the other.
 */
export const OTS_PENDING_AGED_CLASS = "ots_pending_aged" as const;

export function otsPendingAgedFingerprint(evidenceId: string): string {
  return `${OTS_PENDING_AGED_CLASS}:${evidenceId}`;
}

/** The evidence id an aged-pending fingerprint names, or null. */
export function parseOtsPendingAgedFingerprint(
  fingerprint: string,
): string | null {
  const prefix = `${OTS_PENDING_AGED_CLASS}:`;
  if (!fingerprint.startsWith(prefix)) return null;
  const evidenceId = fingerprint.slice(prefix.length);
  return /^[A-Za-z0-9-]{8,64}$/.test(evidenceId) ? evidenceId : null;
}

/**
 * RELIABILITY CLOSURE (2026-09-09) — the never-attempted class.
 *
 * Deliberately its OWN fingerprint class, not a variant of the aged-pending
 * one. They describe opposite facts: aged-pending means a proof EXISTS and the
 * calendar is slow; this means no proof was ever made, because the handoff from
 * finalize to the anchoring queue did not survive. A record that moves from one
 * to the other has genuinely progressed, and sharing a fingerprint would make
 * that progress look like the same unresolved row.
 */
export const OTS_INITIALIZATION_STALLED_CLASS =
  "ots_initialization_stalled" as const;

export function otsInitializationStalledFingerprint(evidenceId: string): string {
  return `${OTS_INITIALIZATION_STALLED_CLASS}:${evidenceId}`;
}

/** The evidence id a stalled-initialization fingerprint names, or null. */
export function parseOtsInitializationStalledFingerprint(
  fingerprint: string,
): string | null {
  const prefix = `${OTS_INITIALIZATION_STALLED_CLASS}:`;
  if (!fingerprint.startsWith(prefix)) return null;
  const evidenceId = fingerprint.slice(prefix.length);
  return /^[A-Za-z0-9-]{8,64}$/.test(evidenceId) ? evidenceId : null;
}

/** Parse a fingerprint back into its two parts, or null if it is not ours. */
export function parseIntegrityFingerprint(
  fingerprint: string,
): { integrityClass: IntegrityClass; evidenceId: string } | null {
  const colon = fingerprint.indexOf(":");
  if (colon < 1) return null;
  const head = fingerprint.slice(0, colon);
  if (!INTEGRITY_CLASSES.includes(head as IntegrityClass)) return null;
  const evidenceId = fingerprint.slice(colon + 1);
  if (!/^[A-Za-z0-9-]{8,64}$/.test(evidenceId)) return null;
  return { integrityClass: head as IntegrityClass, evidenceId };
}

type EvidenceIntegrityRow = {
  id: string;
  teamId: string | null;
  title: string | null;
  tsaStatus: string | null;
  tsaFailureReason: string | null;
  tsaProvider: string | null;
  tsaFailureCode: string | null;
  tsaValidatedAtUtc: Date | null;
  /**
   * PRA-D-04 — whether a NON-EMPTY token is kept. Not a column: read for the
   * stored-FAILED rows of a pass by one id query (`withTsaTokenKept`), so the
   * token bytes of every pending-anchor row are never pulled to learn this.
   */
  tsaTokenKept?: boolean;
  otsStatus: string | null;
  otsFailureReason: string | null;
  otsUpgradedAtUtc: Date | null;
  /** The earliest pinned anchor, when one exists. Read-only, for aging. */
  otsAnchoredAtUtc: Date | null;
  /** (2026-10-13) The stored proof and the digest it must commit to: the OTS state's only inputs. */
  otsProofBase64: string | null;
  otsHash: string | null;
  fingerprintHash: string | null;
  otsCalendar: string | null;
  createdAt: Date;
  updatedAt: Date;
  /**
   * THE ONE ANCHORING START (2026-10-29): the earliest OTS custody event, as
   * the Worker's retry budget reads it (resolveOtsBudgetStart). Loaded for
   * pending rows by withOtsBudgetStart; absent ⇒ createdAt.
   */
  otsBudgetStartUtc?: Date | null;
  /**
   * CLOSURE PASS (2026-08-22) — the POSITIVE correlator, when one exists.
   *
   * Set only by a deliberate multi-record execution (a repair run, a bulk
   * re-anchor). NULL for ordinary per-record work, which is independent by
   * construction — and NULL is the correct, common answer.
   */
  integrityCorrelationId: string | null;
};

const EVIDENCE_SELECT = {
  id: true,
  teamId: true,
  title: true,
  tsaStatus: true,
  tsaFailureReason: true,
  tsaProvider: true,
  tsaFailureCode: true,
  tsaValidatedAtUtc: true,
  ...OTS_ANCHORING_RECORD_SELECT,
  createdAt: true,
  updatedAt: true,
  integrityCorrelationId: true,
} as const;

/**
 * Attach each PENDING row's anchoring start — the same instant the Worker's
 * budget measures from — so the aged-pending condition and the Worker can
 * never disagree about how long a record has been waiting. One query for the
 * batch; a row with no OTS custody event keeps createdAt (the shared fallback).
 */
async function withOtsBudgetStart<T extends { id: string; otsStatus: string | null; otsBudgetStartUtc?: Date | null }>(
  client: PrismaClient,
  rows: T[],
): Promise<T[]> {
  const pending = rows.filter((r) => (OTS_PENDING_STATUSES as readonly string[]).includes(String(r.otsStatus ?? "")));
  if (pending.length === 0) return rows;
  const events = await client.custodyEvent.findMany({
    where: {
      evidenceId: { in: pending.map((r) => r.id) },
      eventType: { in: [...OTS_BUDGET_CUSTODY_EVENT_TYPES] as prismaPkg.CustodyEventType[] },
    },
    select: { evidenceId: true, atUtc: true, payload: true },
  });
  const byEvidence = new Map<string, Array<{ atUtc: Date; payload: unknown }>>();
  for (const e of events) {
    const list = byEvidence.get(e.evidenceId) ?? [];
    list.push({ atUtc: e.atUtc, payload: e.payload });
    byEvidence.set(e.evidenceId, list);
  }
  for (const r of pending) r.otsBudgetStartUtc = resolveOtsBudgetStart(byEvidence.get(r.id) ?? []);
  return rows;
}

/**
 * PRA-D-04 — which of these stored-FAILED/UNAVAILABLE rows keep a NON-EMPTY
 * token. One query over ids; the token itself is never selected. An empty
 * string is no token (`resolveTsaProofStatus` reads it so).
 */
async function withTsaTokenKept<T extends { id: string; tsaStatus: string | null; tsaTokenKept?: boolean }>(
  client: PrismaClient,
  rows: T[],
): Promise<T[]> {
  const candidates = rows.filter((r) => r.tsaStatus === FAILED || r.tsaStatus === "UNAVAILABLE");
  for (const r of rows) r.tsaTokenKept = false;
  if (candidates.length === 0) return rows;
  const kept = await client.evidence.findMany({
    where: {
      AND: [
        { id: { in: candidates.map((r) => r.id) } },
        { tsaTokenBase64: { not: null } },
        { NOT: { tsaTokenBase64: "" } },
      ],
    },
    select: { id: true },
  });
  const keptIds = new Set(kept.map((k) => k.id));
  for (const r of candidates) r.tsaTokenKept = keptIds.has(r.id);
  return rows;
}

function failureReasonFor(
  row: EvidenceIntegrityRow,
  integrityClass: IntegrityClass,
): string | null {
  if (isTsaIntegrityClass(integrityClass)) return row.tsaFailureReason;
  // (2026-10-13) The proof's own bounded code first (malformed, digest
  // mismatch, missing proof, ...); the stored reason only classifies a
  // pipeline failure the proof cannot name (calendar submission, budget).
  const code = resolveRecordOtsAnchoring(row).failureCode;
  return code && code !== "OTS_PROCESSING_FAILED" ? code : (row.otsFailureReason ?? code);
}

// ---------------------------------------------------------------------------
// (2026-10-13) THE OTS PREDICATES. Every one reads the ONE state
// (resolveRecordOtsAnchoring: the stored proof executed against the record's
// digest). A status string, a txid or a timestamp never decides them.
// ---------------------------------------------------------------------------

/** The resolved OpenTimestamps anchoring of a row. */
export function otsAnchoringOf(row: OtsAnchoringRecord): OtsAnchoring {
  return resolveRecordOtsAnchoring(row);
}

/**
 * Still waiting for Bitcoin: the proof resolves PENDING, or the record says
 * PENDING and its proof bytes are not stored yet (the stamp is in flight).
 */
function isOtsAwaitingAnchor(row: OtsAnchoringRecord, anchoring: OtsAnchoring): boolean {
  return (
    anchoring.state === "PENDING" ||
    (anchoring.state === "UNAVAILABLE" && normalizeOtsStatusValue(row.otsStatus) === "PENDING")
  );
}

/**
 * A REAL OTS DEFECT (`ots_failure`): the proof resolves FAILED (malformed,
 * digest mismatch, unsupported operation, invalid attestation, exhausted
 * upgrade budget, calendar submission failure), or the record references proof
 * material that cannot be read (missing proof, no digest) outside the pending
 * window. PENDING is never a failure; pending beyond the SLA is its own class.
 */
export function isOtsDefect(row: OtsAnchoringRecord): boolean {
  const anchoring = otsAnchoringOf(row);
  if (anchoring.state === "FAILED") return true;
  return anchoring.state === "UNAVAILABLE" && !isOtsAwaitingAnchor(row, anchoring);
}

/**
 * PENDING BEYOND THE SLA (`ots_pending_aged`): still awaiting Bitcoin AND past
 * the shared aging window. Pending within the window opens nothing; a proof
 * that resolves ANCHORED is never pending, whatever its stored status says.
 */
export function isOtsPendingBeyondSla(
  row: OtsAnchoringRecord & { otsStatus: string | null; otsAnchoredAtUtc: Date | null; createdAt: Date; otsBudgetStartUtc?: Date | null },
  now: Date,
): boolean {
  if (!isOtsAwaitingAnchor(row, otsAnchoringOf(row))) return false;
  return isOtsPendingAged(row, now);
}

/**
 * Is this record CURRENTLY in this failure class? Positive, from the row.
 *
 * PRA-D-04 — a TSA class holds when the record's timestamp class IS that
 * class (`tsaIntegrityClassOf`), so one record is in at most one TSA class.
 * `tsaTokenKept` absent reads as "no token" only for a caller that never
 * loaded it; the sync pass always loads it first.
 */
export function isCurrentlyFailing(
  row: Pick<EvidenceIntegrityRow, "tsaStatus"> &
    Partial<Pick<EvidenceIntegrityRow, "tsaFailureCode" | "tsaValidatedAtUtc" | "tsaTokenKept">> &
    OtsAnchoringRecord,
  integrityClass: IntegrityClass,
): boolean {
  if (!isTsaIntegrityClass(integrityClass)) return isOtsDefect(row);
  return (
    tsaIntegrityClassOf({
      tsaStatus: row.tsaStatus,
      tsaValidatedAtUtc: row.tsaValidatedAtUtc ?? null,
      tsaFailureCode: row.tsaFailureCode ?? null,
      tsaTokenKept: row.tsaTokenKept === true,
    }) === integrityClass
  );
}

/**
 * OPS-019 — HAS THIS RECORD POSITIVELY RECOVERED THIS PROOF?
 *
 * Recovery used to be "the status is no longer FAILED", so a FAILED timestamp
 * that became NULL, PENDING or an unvalidated STAMPED token closed its
 * condition, and an OTS failure closed on PENDING or NULL — contradicting the
 * registry's own contract ("the stored proof resolves to ANCHORED").
 *
 * The answer now comes from the canonical resolvers every customer surface
 * already uses: a timestamp has recovered only when it is VALIDATED; an anchor
 * only when the record resolves ANCHORED (resolveRecordOtsAnchoring). Anything
 * else (pending, absent, recorded-not-validated) keeps the condition open.
 */
export type IntegrityRecoveryRow = OtsAnchoringRecord & {
  tsaStatus: string | null;
  tsaValidatedAtUtc: Date | null;
};

export const INTEGRITY_RECOVERY_SELECT = {
  tsaStatus: true,
  tsaValidatedAtUtc: true,
  // PRA-D-04 — with the token below, the record's CURRENT timestamp class.
  tsaFailureCode: true,
  ...OTS_ANCHORING_RECORD_SELECT,
} as const;

/**
 * PRA-D-04 — what a reader of an OPEN TSA condition's record selects: the
 * recovery facts plus the kept token, so the record's current class can be
 * told. Read only for records with an open TSA condition (stored FAILED, few,
 * and mostly without a token), never for a whole workspace.
 */
export const TSA_CLASS_RECORD_SELECT = {
  ...INTEGRITY_RECOVERY_SELECT,
  tsaTokenBase64: true,
} as const;

/** The record's current TSA class, from a row read with TSA_CLASS_RECORD_SELECT. */
export function currentTsaClassOf(row: {
  tsaStatus: string | null;
  tsaValidatedAtUtc: Date | null;
  tsaFailureCode?: string | null;
  tsaTokenBase64?: string | null;
}): TsaIntegrityClass | null {
  return tsaIntegrityClassOf({
    tsaStatus: row.tsaStatus,
    tsaValidatedAtUtc: row.tsaValidatedAtUtc,
    tsaFailureCode: row.tsaFailureCode ?? null,
    tsaTokenKept: tsaTokenKept(row.tsaTokenBase64),
  });
}

export function hasRecovered(row: IntegrityRecoveryRow, integrityClass: IntegrityClass): boolean {
  if (isTsaIntegrityClass(integrityClass)) {
    return tsaProofStatusIsValidated(
      // Only VALIDATED resolves the condition; the token's presence cannot make
      // a status validated, so it is not read here.
      resolveTsaProofStatus({ tsaStatus: row.tsaStatus, tsaValidatedAtUtc: row.tsaValidatedAtUtc, tsaTokenPresent: null }),
    );
  }
  // (2026-10-13) An OTS condition auto-resolves when the record resolves
  // ANCHORED: the stored proof executes to a valid Bitcoin attestation.
  return otsAnchoringOf(row).state === "ANCHORED";
}

/**
 * How a condition names its record: the record's own title (user content,
 * never translated, bounded) or, without one, its short reference.
 */
function recordMessageParams(evidence: { id: string; title: string | null }): {
  recordTitle: string | null;
  recordRef: string;
} {
  const title = evidence.title?.trim();
  return { recordTitle: title ? title.slice(0, 80) : null, recordRef: evidence.id.slice(0, 8) };
}

export type SyncResult = {
  /** Conditions opened for the first time on this pass. */
  opened: number;
  /** Existing conditions whose continued failure was recorded. */
  reobserved: number;
  /** Conditions resolved because the record recovered. */
  resolved: number;
  /** Suppressed conditions left suppressed despite a continuing failure. */
  suppressedUntouched: number;
  /**
   * PHASE 2.2 — did this pass read the whole failing set?
   *
   * False means a scan bound was reached. Nothing may conclude "no more
   * failures exist" from a pass where this is false.
   */
  complete: boolean;
};

/**
 * A generous bound on one pass. Not a silent cap: reaching it sets
 * `complete: false`, which every consumer of this result must honour.
 */
const SCAN_BOUND = 2000;

/**
 * The two facts a writer needs about a condition that may already exist.
 *
 * Read for the whole pass at once — see the note at the call site. `null`
 * means the condition has never been recorded, which is the ordinary case on
 * a healthy workspace and the reason the previous per-condition read was
 * usually a round-trip that found nothing.
 */
type ExistingCondition = {
  status: (typeof prismaPkg.IncidentStatus)[keyof typeof prismaPkg.IncidentStatus];
  firstSeenAtUtc: Date;
  /** When the current active interval began (live SLA cycle, else first seen). */
  activeSinceUtc: Date;
  /** CAP-6 — the row as `recordIncident`'s dedupe read would return it. */
  dedupe: IncidentDedupeRow;
};

/**
 * Every already-recorded condition among `fingerprints`, keyed by fingerprint.
 *
 * Chunked because the fingerprint list is as long as the scan bound allows and
 * a single `IN` of that size is a parameter-count problem rather than a
 * property of the product — the same reason the suite that crosses this bound
 * seeds in chunks.
 */
async function loadExistingConditions(
  client: PrismaClient,
  teamId: string,
  fingerprints: readonly string[],
): Promise<Map<string, ExistingCondition>> {
  const out = new Map<string, ExistingCondition>();
  if (fingerprints.length === 0) return out;
  const CHUNK = 500;
  for (let i = 0; i < fingerprints.length; i += CHUNK) {
    const rows = await client.operationalIncident.findMany({
      where: {
        teamId,
        fingerprint: { in: fingerprints.slice(i, i + CHUNK) as string[] },
      },
      select: {
        ...INCIDENT_DEDUPE_SELECT,
        fingerprint: true,
        status: true,
        firstSeenAtUtc: true,
        // The LIVE SLA cycle starts the current active interval: a reopened
        // condition ages from its reopen, not from its first-ever sighting.
        slaCycles: {
          where: { endedAtUtc: null },
          select: { startedAtUtc: true },
          orderBy: { cycleNumber: "desc" },
          take: 1,
        },
      },
    });
    for (const row of rows) {
      const { fingerprint, firstSeenAtUtc, slaCycles, ...dedupe } = row;
      out.set(fingerprint, {
        status: row.status,
        firstSeenAtUtc,
        activeSinceUtc: slaCycles?.[0]?.startedAtUtc ?? firstSeenAtUtc,
        dedupe: dedupe as IncidentDedupeRow,
      });
    }
  }
  return out;
}

/**
 * Open, re-observe and resolve every Evidence integrity condition in one
 * workspace.
 *
 * Idempotent by construction (Phase 3.3): the identity is the fingerprint,
 * the write is an upsert on `(teamId, fingerprint)`, and re-running over an
 * unchanged workspace opens nothing new.
 */
export async function syncEvidenceIntegrityConditions(
  input: { teamId: string; now?: Date },
  client: PrismaClient = defaultPrisma,
): Promise<SyncResult> {
  const now = input.now ?? new Date();
  const result: SyncResult = {
    opened: 0,
    reobserved: 0,
    resolved: 0,
    suppressedUntouched: 0,
    complete: true,
  };

  // -------------------------------------------------------------------------
  // 1. OPEN / RE-OBSERVE — every record currently failing either proof.
  //
  // WORKSPACE SCOPE IS RESOLVED BY THE CANONICAL AUTHORITY, not by a raw
  // `teamId` equality. On a PERSONAL workspace the failing records are the
  // legacy `team_id = NULL` rows the capture path wrote, owned by the personal
  // user; a strict `teamId` filter matches NONE of them, so this scan found
  // nothing, materialised nothing, and Operations rendered "clear" while Home
  // — which already uses `workspaceEvidenceWhere` — counted the same failures
  // as CRITICAL. `workspaceEvidenceWhere` widens to the owner's NULL-team rows
  // for a personal workspace ONLY, bound to that one owner's userId, so a real
  // team workspace keeps the strict filter and no cross-tenant row can leak.
  //
  // Combined under AND: the scope filter can itself be an `OR` (personal), and
  // the failure filter is a second `OR`, so they cannot share one object level.
  // Tagged SCAN so the sweep that catches this pass can say WHICH half gave
  // way. From out there the two are indistinguishable, and a caller that
  // guesses would report "could not look" for a workspace whose real state is
  // "looked, found conditions, could not record them".
  const scopeWhere = await inSourceStage("SCAN", () =>
    workspaceEvidenceWhere(input.teamId, client),
  );
  const failing = (await inSourceStage("SCAN", () => client.evidence.findMany({
    where: {
      AND: [
        scopeWhere,
        { deletedAt: null },
        {
          OR: [
            { tsaStatus: FAILED },
            // PRA-D-04 — "not obtained" is stored FAILED with no token OR
            // UNAVAILABLE (`resolveTsaProofStatus`, TSA_ABSENT_WHERE). No
            // current writer stores UNAVAILABLE; read so the condition and the
            // Evidence-ops figure are the same population whatever is stored.
            { tsaStatus: "UNAVAILABLE" },
            { otsStatus: FAILED },
            // (2026-10-13) MISSING PROOF: a record recorded as anchored whose
            // proof bytes are absent resolves UNAVAILABLE, a real defect.
            { otsStatus: "ANCHORED", otsProofBase64: null },
            // AGED-PENDING. Selected broadly here — every record still in a
            // trying state — and narrowed by the SHARED age predicate below,
            // because the window is configurable and a SQL cutoff computed
            // here would be a second copy of it.
            { otsStatus: { in: [...OTS_PENDING_STATUSES] } },
          ],
        },
      ],
    },
    select: EVIDENCE_SELECT,
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    take: SCAN_BOUND + 1,
  }))) as EvidenceIntegrityRow[];
  await inSourceStage("SCAN", () => withOtsBudgetStart(client, failing));
  await inSourceStage("SCAN", () => withTsaTokenKept(client, failing));

  if (failing.length > SCAN_BOUND) {
    result.complete = false;
    failing.length = SCAN_BOUND;
  }

  // Legal-hold posture, read once for the whole batch rather than per record.
  const heldEvidenceIds = await inSourceStage("SCAN", () =>
    activeLegalHoldEvidenceIds(
      client,
      failing.map((e) => e.id),
    ),
  );

  // ONE READ FOR THE WHOLE PASS, NOT ONE PER CONDITION.
  //
  // Both writers below need the same two facts about a condition that may
  // already exist: whether it is SUPPRESSED, and when it was FIRST seen — so
  // age escalation measures how long the problem has existed rather than how
  // long since the last scan. Each used to fetch them with its own
  // `findUnique`, which made this pass O(conditions) round-trips ON TOP of
  // the writes it actually has to make.
  //
  // Measured at the bound this file exists to cross — 2,000 records, one
  // condition each — that was ~2,000 extra sequential queries, and the
  // bounded-scan case took 36s against a 60s budget on a fast machine. It
  // passed locally and timed out on the CI runner, which is the same fact
  // reported twice.
  //
  // This is not weaker than the read it replaces. A fingerprint appears at
  // most once per pass (distinct rows × distinct classes), so nothing this
  // loop writes can invalidate what it read; and the atomic decision still
  // belongs to `recordIncident`, which is the transition authority and
  // remains the only thing that writes.
  const wantedFingerprints: string[] = [];
  for (const row of failing) {
    for (const integrityClass of INTEGRITY_CLASSES) {
      if (!isCurrentlyFailing(row, integrityClass)) continue;
      wantedFingerprints.push(
        integrityConditionFingerprint(integrityClass, row.id),
      );
    }
    if (isOtsPendingBeyondSla(row, now)) {
      wantedFingerprints.push(otsPendingAgedFingerprint(row.id));
    }
  }
  const existingByFingerprint = await inSourceStage("SCAN", () =>
    loadExistingConditions(client, input.teamId, wantedFingerprints),
  );

  for (const row of failing) {
    for (const integrityClass of INTEGRITY_CLASSES) {
      if (!isCurrentlyFailing(row, integrityClass)) continue;
      // WRITE: the condition has been OBSERVED by this point. A failure
      // here leaves a real, unrecorded condition in the workspace, which is
      // the strictly worse of the two stages and must be reported as such.
      const outcome = await inSourceStage("WRITE", () =>
        recordIntegrityCondition(
          {
            evidence: row,
            integrityClass,
            teamId: input.teamId,
            underLegalHold: heldEvidenceIds.has(row.id),
            now,
            existing:
              existingByFingerprint.get(
                integrityConditionFingerprint(integrityClass, row.id),
              ) ?? null,
          },
          client,
        ),
      );
      if (outcome === "opened") result.opened += 1;
      else if (outcome === "reobserved") result.reobserved += 1;
      else result.suppressedUntouched += 1;
    }

    // -----------------------------------------------------------------------
    // AGED-PENDING — a proof still trying, past the canonical window.
    //
    // `evidence_integrity.ots_pending_aged` sat in the registry for a release
    // with a probe, a threshold and NO PRODUCER: this loop iterated the two
    // FAILED classes only, so the source looked covered and observed nothing.
    // A record that had been trying to anchor for months was invisible until
    // the Worker finally marked it FAILED.
    //
    // The predicate is the SHARED one — the same arithmetic over the same
    // global budget the Worker uses to decide it has given up — so the
    // Operations page and the Worker cannot disagree about which records are
    // out of time.
    //
    // READ-ONLY. Nothing here contacts a calendar server, retries an anchor,
    // replaces a proof or writes to the Evidence row.
    if (isOtsPendingBeyondSla(row, now)) {
      const outcome = await inSourceStage("WRITE", () =>
        recordOtsPendingAgedCondition(
          {
            evidence: row,
            teamId: input.teamId,
            underLegalHold: heldEvidenceIds.has(row.id),
            now,
            existing:
              existingByFingerprint.get(otsPendingAgedFingerprint(row.id)) ??
              null,
          },
          client,
        ),
      );
      if (outcome === "opened") result.opened += 1;
      else if (outcome === "reobserved") result.reobserved += 1;
      else result.suppressedUntouched += 1;
    }
  }


  // -------------------------------------------------------------------------
  // 1b. NEVER ATTEMPTED — the population no scan has ever selected.
  //
  // A SEPARATE QUERY, NOT A FOURTH ARM ON THE ONE ABOVE. Its predicate is an
  // ABSENCE (`otsStatus IS NULL AND otsProofBase64 IS NULL`) rather than a
  // failure state, it needs none of the TSA or failure-reason columns the main
  // scan selects, and — decisively — it must not select `otsProofBase64` at
  // all: that column holds the proof bytes, and pulling them for every record
  // in a workspace to learn whether they are null would be an expensive way to
  // ask a cheap question. The WHERE answers it instead, and the rows it returns
  // are null by construction.
  //
  // It also gets its own bound. Folding it into the main scan would let a
  // backlog of one class crowd the other out of a shared limit.
  //
  // READ-ONLY, like everything else in this file. Nothing here contacts a
  // calendar, enqueues anchoring or writes an Evidence column; the SCHEDULED
  // WORKER RECONCILER is what repairs these records, and this only makes the
  // ones it has not repaired visible.
  const neverAttempted = (await inSourceStage("SCAN", () =>
    client.evidence.findMany({
      where: {
        AND: [
          scopeWhere,
          { deletedAt: null },
          // The finalization test: the canonical fingerprint is the content OTS
          // stamps, so its presence is what makes an anchor possible at all. A
          // record that never finalized is not owed one.
          { fingerprintCanonicalJson: { not: null } },
          { otsStatus: null },
          { otsProofBase64: null },
          // Bounded at the query, so a fresh capture is never even considered.
          // The predicate below re-applies the same window; this is the cheap
          // half of it.
          { createdAt: { lte: new Date(now.getTime() - getOtsInitializationStalledMs()) } },
        ],
      },
      // `otsStatus` is a small column and is selected so the predicate below
      // can be RE-APPLIED per row. `otsProofBase64` deliberately is not: it
      // holds the proof bytes, the WHERE already constrains it to null, and
      // pulling it for every record to learn that would be an expensive way to
      // ask a cheap question.
      select: {
        id: true,
        teamId: true,
        title: true,
        createdAt: true,
        otsStatus: true,
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: SCAN_BOUND + 1,
    }),
  )) as Array<{
    id: string;
    teamId: string | null;
    title: string | null;
    createdAt: Date | null;
    otsStatus: string | null;
  }>;

  if (neverAttempted.length > SCAN_BOUND) {
    result.complete = false;
    neverAttempted.length = SCAN_BOUND;
  }

  const stalledExisting = await inSourceStage("SCAN", () =>
    loadExistingConditions(
      client,
      input.teamId,
      neverAttempted.map((row) => otsInitializationStalledFingerprint(row.id)),
    ),
  );

  for (const row of neverAttempted) {
    /*
     * THE PREDICATE, RE-APPLIED PER ROW.
     *
     * The query bounds the population and this confirms it, which matters for
     * two reasons. The window is configurable, so a row selected under one
     * value must not be recorded under another; and a row that has since gained
     * ANY OTS status has left this condition's population entirely — it belongs
     * to the aged-pending or failure condition now, and opening a
     * never-attempted row for it would describe the wrong thing.
     *
     * A row with no creation time cannot be aged at all, so it is skipped
     * rather than assumed stale.
     */
    if (row.otsStatus !== null) continue;
    const createdAt = row.createdAt;
    if (!createdAt) continue;
    if (now.getTime() - createdAt.getTime() < getOtsInitializationStalledMs())
      continue;

    const outcome = await inSourceStage("WRITE", () =>
      recordOtsInitializationStalledCondition(
        {
          evidence: { id: row.id, title: row.title, createdAt },
          teamId: input.teamId,
          now,
          existing:
            stalledExisting.get(otsInitializationStalledFingerprint(row.id)) ??
            null,
        },
        client,
      ),
    );
    if (outcome === "opened") result.opened += 1;
    else if (outcome === "reobserved") result.reobserved += 1;
    else result.suppressedUntouched += 1;
  }

  // -------------------------------------------------------------------------
  // 2. RESOLVE — from Evidence domain truth, read per condition.
  //
  // Note what this does NOT do: it does not diff the failing set above
  // against the open conditions. That diff would resolve on ABSENCE, and
  // absence from a bounded scan is not evidence of anything (Phase 2.2). Each
  // open condition's own Evidence row is re-read by id instead.
  // -------------------------------------------------------------------------
  result.resolved = await inSourceStage("WRITE", () =>
    resolveRecoveredConditions({ teamId: input.teamId, scopeWhere, now }, client),
  );
  // The aged-pending family has its own recovery predicate — a proof that
  // anchored, or that the Worker moved to FAILED — so it has its own resolver
  // rather than a branch inside the one above.
  result.resolved += await inSourceStage("WRITE", () =>
    resolveRecoveredOtsPendingAged(
      { teamId: input.teamId, scopeWhere, now },
      client,
    ),
  );
  // The never-attempted family has its own recovery predicate too — ANY OTS
  // state ends it — so it gets its own resolver rather than a branch inside
  // either of the two above.
  result.resolved += await inSourceStage("WRITE", () =>
    resolveRecoveredOtsInitializationStalled(
      { teamId: input.teamId, scopeWhere, now },
      client,
    ),
  );

  return result;
}

type RecordOutcome = "opened" | "reobserved" | "suppressed_untouched";

async function recordIntegrityCondition(
  args: {
    evidence: EvidenceIntegrityRow;
    integrityClass: IntegrityClass;
    teamId: string;
    underLegalHold: boolean;
    now: Date;
    /** Read for the whole pass by `loadExistingConditions`. */
    existing: ExistingCondition | null;
  },
  client: PrismaClient,
): Promise<RecordOutcome> {
  const { evidence, integrityClass, teamId, now, existing } = args;
  const fingerprint = integrityConditionFingerprint(
    integrityClass,
    evidence.id,
  );



  // SUPPRESSION IS NO LONGER DECIDED HERE.
  //
  // This branch used to intercept a suppressed condition and hand-write the
  // occurrence itself, which made it a SECOND transition tree beside
  // `recordIncident` — and the one place in the product where suppression
  // survived a re-observation. Every other source reached `recordIncident`
  // directly and had its suppression silently erased.
  //
  // The rule now lives in the shared transition authority, which preserves
  // SUPPRESSED for every category and writes the same
  // `occurrence_while_suppressed` event. Keeping this copy would mean the one
  // source that behaved correctly was the one still bypassing the fix.
  const wasSuppressed =
    existing?.status === prismaPkg.IncidentStatus.SUPPRESSED;

  const failureClass: IntegrityFailureClass = classifyIntegrityFailure(
    failureReasonFor(evidence, integrityClass),
  );
  const severity: IncidentSeverity = deriveIntegritySeverity({
    failureClass,
    // A condition we have never seen starts its clock now; an existing one
    // keeps the clock of its CURRENT active interval, so age escalation
    // measures how long the problem has existed rather than how long since
    // the last scan — and a resolved condition that recurs starts a new
    // interval instead of inheriting the age of one that already ended.
    firstSeenAtUtc:
      !existing || existing.status === prismaPkg.IncidentStatus.RESOLVED
        ? now
        : existing.activeSinceUtc,
    now,
    underLegalHold: args.underLegalHold,
  });


  // ---------------------------------------------------------------------
  // CORRELATION (Phase 3.7, producer wired in the closure pass).
  //
  // `Evidence.integrityCorrelationId` is the ONE positive correlator the
  // current pipelines can honestly produce: the identity of a DELIBERATE
  // multi-record execution. Ordinary TSA and OTS work is one BullMQ job per
  // Evidence — `processOtsUpgrade` decodes exactly one `commandId` — so for
  // normal production failures this is NULL and no parent is formed.
  //
  // NULL IS THE COMMON, CORRECT ANSWER. Nothing here falls back to provider,
  // workspace, filename, reason or time: those are resemblance, and grouping
  // on resemblance is the retracted finding.
  // ---------------------------------------------------------------------
  // ---------------------------------------------------------------------
  // CORRELATION (Phase 3.7, producer wired in the closure pass).
  //
  // `Evidence.integrityCorrelationId` is the ONE positive correlator the
  // current pipelines can honestly produce: the identity of a DELIBERATE
  // multi-record execution. Ordinary TSA and OTS work is one BullMQ job per
  // Evidence — `processOtsUpgrade` decodes exactly one `commandId` — so for
  // normal production failures this is NULL and no parent is formed.
  //
  // NULL IS THE COMMON, CORRECT ANSWER. Nothing here falls back to provider,
  // workspace, filename, reason or time: those are resemblance, and grouping
  // on resemblance is the retracted finding.
  // ---------------------------------------------------------------------
  const correlationEvidence: CorrelationEvidence = {
    providerIncidentId: null,
    persistedCorrelationId: evidence.integrityCorrelationId,
    batchRunId: null,
    retryExecutionId: null,
  };
  const parent = deriveParentCorrelation(correlationEvidence);

  const { created } = await recordIncident(
    {
      // The class IS the source: two integrity failures, two contracts.
      // The class IS the population; the three TSA classes share the one
      // timestamp source and its contract (resolves only when validated).
      sourceId: isTsaIntegrityClass(integrityClass)
        ? "evidence_integrity.tsa_failed"
        : "evidence_integrity.ots_failed",
      teamId,
      category: EVIDENCE_INTEGRITY_CATEGORY,
      severity,
      fingerprint,
      message: {
        code: isTsaIntegrityClass(integrityClass)
          ? TSA_CLASS_MESSAGE_CODE[integrityClass]
          : "ops.evidence_integrity.ots_failed",
        params: { ...recordMessageParams(evidence), failureClass },
      },
      relatedEvidenceId: evidence.id,
      relatedProvider:
        isTsaIntegrityClass(integrityClass) ? evidence.tsaProvider : null,
      runbookSlug: "evidence-integrity",
      metadata: {
        integrityClass,
        failureClass,
        underLegalHold: args.underLegalHold,
        parentFingerprint: parent?.parentFingerprint ?? null,
        correlationBasis: parent?.basis ?? null,
      },
    },
    client,
    // CAP-6 — the row this pass already read (null: it did not exist then).
    { knownExisting: existing?.dedupe ?? null },
  );

  if (wasSuppressed) return "suppressed_untouched";
  return created ? "opened" : "reobserved";
}

/**
 * OPEN OR RE-OBSERVE AN AGED-PENDING OTS CONDITION.
 *
 * A record whose OpenTimestamps proof is still trying, past the canonical
 * global anchoring budget. Deliberately its own condition class rather than a
 * variant of `ots_failure`:
 *
 *   * they mean different things — one is "still trying, too long", the other
 *     is "the platform gave up" — and an operator triaging them does different
 *     work;
 *   * they recover differently. Aged-pending recovers when the proof anchors
 *     OR when the Worker gives up and moves the record to FAILED, at which
 *     point its FAILED sibling opens. Collapsing the two would make that
 *     handover look like a single condition quietly changing meaning.
 *
 * SEVERITY COMES FROM THE OPERATIONS AGING POLICY, not from the retry budget.
 * A pending anchor reads WARNING once it passes the warning boundary and HIGH
 * once it passes the high one, and it is recomputed on every observation so a
 * condition that has since aged into HIGH does not keep the posture it opened
 * with. It never reads CRITICAL: the record's RFC3161 timestamp is unaffected
 * and independent, so a missing second proof must not rank beside a record
 * that cannot be timestamped at all.
 *
 * READ-ONLY with respect to the proof. This function contacts no calendar
 * server and writes nothing to the Evidence row; it records an operational
 * condition and nothing else.
 */
async function recordOtsPendingAgedCondition(
  args: {
    evidence: EvidenceIntegrityRow;
    teamId: string;
    underLegalHold: boolean;
    now: Date;
    /** Read for the whole pass by `loadExistingConditions`. */
    existing: ExistingCondition | null;
  },
  client: PrismaClient,
): Promise<RecordOutcome> {
  const { evidence, teamId, existing } = args;
  const fingerprint = otsPendingAgedFingerprint(evidence.id);
  const policy = readOtsOperationsAgingPolicy();
  const posture = otsPendingOperationalPosture(evidence, args.now, policy);
  const ageHours = otsPendingAgeHours(evidence, args.now);


  const wasSuppressed =
    existing?.status === prismaPkg.IncidentStatus.SUPPRESSED;


  const { created } = await recordIncident(
    {
      sourceId: "evidence_integrity.ots_pending_aged",
      teamId,
      category: EVIDENCE_INTEGRITY_CATEGORY,
      // From the canonical aging policy, recomputed on every observation.
      // WARNING past the warning boundary, HIGH past the high one, and never
      // CRITICAL — see the policy for why a pending anchor cannot reach it.
      severity: (posture === "HIGH" ? "HIGH" : "WARNING") as IncidentSeverity,
      fingerprint,
      message: {
        code: "ops.evidence_integrity.ots_pending_aged",
        params: {
          ...recordMessageParams(evidence),
          warningHours: Math.round(policy.warningHours),
          highHours: Math.round(policy.highHours),
        },
      },
      relatedEvidenceId: evidence.id,
      runbookSlug: "ots-anchoring",
      metadata: {
        integrityClass: OTS_PENDING_AGED_CLASS,
        otsStatus: evidence.otsStatus,
        underLegalHold: args.underLegalHold,
        // The AGE, not the retry budget. Recorded so the two windows stay
        // visibly distinct in the row's own metadata.
        pendingAgeHours: ageHours,
        agingPosture: posture,
      },
    },
    client,
    // CAP-6 — the row this pass already read (null: it did not exist then).
    { knownExisting: existing?.dedupe ?? null },
  );

  if (wasSuppressed) return "suppressed_untouched";
  return created ? "opened" : "reobserved";
}

/**
 * Resolve aged-pending conditions whose record no longer qualifies.
 *
 * Positive evidence only, and through the SAME shared predicate discovery
 * used: a record that has since anchored, or that the Worker has moved to
 * FAILED, is no longer an aged-pending condition and the row says so. A record
 * that cannot be read leaves the condition open — "we could not check" is not
 * "it is fine".
 *
 * The handover to `ots_failure` is deliberate and visible: when the Worker
 * gives up, this condition resolves from source truth and its FAILED sibling
 * opens on the next pass, so the timeline shows one condition ending and
 * another beginning rather than one silently changing meaning.
 */
async function resolveRecoveredOtsPendingAged(
  args: {
    teamId: string;
    scopeWhere: prismaPkg.Prisma.EvidenceWhereInput;
    now: Date;
  },
  client: PrismaClient,
): Promise<number> {
  const open = await client.operationalIncident.findMany({
    where: {
      teamId: args.teamId,
      category: EVIDENCE_INTEGRITY_CATEGORY as prismaPkg.IncidentCategory,
      fingerprint: { startsWith: `${OTS_PENDING_AGED_CLASS}:` },
      status: {
        in: [
          prismaPkg.IncidentStatus.OPEN,
          prismaPkg.IncidentStatus.ACKNOWLEDGED,
          // Domain truth outranks a suppression: a silenced condition whose
          // record actually anchored IS over, and leaving it suppressed-but-
          // settled would make the next genuine delay read as a continuation.
          prismaPkg.IncidentStatus.SUPPRESSED,
        ],
      },
    },
    select: { id: true, fingerprint: true, status: true },
    orderBy: [{ lastSeenAtUtc: "desc" }, { id: "desc" }],
  });
  if (open.length === 0) return 0;

  const parsed = open
    .map((row) => ({ row, evidenceId: parseOtsPendingAgedFingerprint(row.fingerprint) }))
    .filter(
      (e): e is { row: (typeof open)[number]; evidenceId: string } =>
        e.evidenceId != null,
    );
  if (parsed.length === 0) return 0;

  const rows = await client.evidence.findMany({
    where: {
      AND: [
        { id: { in: [...new Set(parsed.map((e) => e.evidenceId))] } },
        args.scopeWhere,
      ],
    },
    select: {
      id: true,
      ...OTS_ANCHORING_RECORD_SELECT,
      createdAt: true,
    },
  });
  await withOtsBudgetStart(client, rows as Array<(typeof rows)[number] & { otsBudgetStartUtc?: Date | null }>);
  const byId = new Map(rows.map((r) => [r.id, r]));

  let resolved = 0;
  for (const { row, evidenceId } of parsed) {
    const evidence = byId.get(evidenceId);
    // Unreadable or gone: NOT proof of recovery. Leave it open.
    if (!evidence) continue;
    // Recovered once it is no longer pending beyond the SLA: it resolved
    // ANCHORED, or it became a defect (the `ots_failure` class takes over).
    if (isOtsPendingBeyondSla(evidence, args.now)) continue;

    const decision = decideObservationTransition({
      currentStatus: row.status as IncidentTransitionStatus,
      observation: "SOURCE_RECOVERED",
    });
    if (decision !== "AUTO_RESOLVE_SOURCE_RECOVERY") continue;

    // Compare-and-set: a reopen or operator transition in between wins.
    const cas = await client.operationalIncident.updateMany({
      where: { id: row.id, status: row.status },
      data: {
        status: prismaPkg.IncidentStatus.RESOLVED,
        resolvedAtUtc: args.now,
        // No human resolver is fabricated for a domain-truth resolution.
        resolvedByUserId: null,
        resolutionNote:
          "Resolved from Evidence domain truth: the record is no longer an aged-pending OpenTimestamps anchor.",
        // `acknowledgedAtUtc` / `acknowledgedByUserId` are DELIBERATELY left
        // alone. Who took this on is part of what happened to it.
      },
    });
    if (cas.count !== 1) continue;
    await client.operationalIncidentEvent
      .create({
        data: {
          incidentId: row.id,
          eventType: "resolved_by_domain_truth",
          safeMessage:
            "The record's OpenTimestamps status left the aged-pending window. Resolved from positive domain evidence, not from absence in a scan.",
          metadataJson: {
            integrityClass: OTS_PENDING_AGED_CLASS,
            observedStatus: evidence.otsStatus,
            previousStatus: row.status,
          } as prismaPkg.Prisma.InputJsonValue,
        },
      })
      .catch(() => null);

    await import("./incident-sla-cycle.service.js")
      .then((cycles) =>
        cycles.closeSlaCycle({ incidentId: row.id, reason: "RESOLVED" }, client),
      )
      .catch(() => null);

    resolved += 1;
  }
  return resolved;
}


/**
 * Resolve conditions whose record has RECOVERED.
 *
 * Positive evidence only: each open condition names its Evidence, that
 * Evidence is read by id, and the condition resolves only when its proof has
 * observably recovered (`hasRecovered`, OPS-019). A record that has been
 * deleted, or whose row cannot be read, leaves the condition OPEN — we do not
 * know that it recovered, and "we could not check" is not "it is fine".
 */
async function resolveRecoveredConditions(
  args: {
    teamId: string;
    /** The canonical workspace scope, resolved once by the caller. */
    scopeWhere: prismaPkg.Prisma.EvidenceWhereInput;
    now: Date;
  },
  client: PrismaClient,
): Promise<number> {
  const open = await client.operationalIncident.findMany({
    where: {
      teamId: args.teamId,
      category: EVIDENCE_INTEGRITY_CATEGORY as prismaPkg.IncidentCategory,
      status: {
        in: [
          prismaPkg.IncidentStatus.OPEN,
          prismaPkg.IncidentStatus.ACKNOWLEDGED,
          // A suppressed condition whose record actually recovered is
          // resolved: domain truth outranks a suppression, and leaving it
          // suppressed-but-fixed would make the next genuine failure look
          // like a continuation of the old one.
          prismaPkg.IncidentStatus.SUPPRESSED,
        ],
      },
    },
    select: { id: true, fingerprint: true, status: true },
    orderBy: [{ lastSeenAtUtc: "desc" }, { id: "desc" }],
  });
  if (open.length === 0) return 0;

  const parsed = open
    .map((row) => ({ row, parts: parseIntegrityFingerprint(row.fingerprint) }))
    .filter(
      (entry): entry is { row: (typeof open)[number]; parts: NonNullable<ReturnType<typeof parseIntegrityFingerprint>> } =>
        entry.parts != null,
    );
  if (parsed.length === 0) return 0;

  // The SAME canonical scope the discovery pass used. A personal workspace's
  // recovered records are legacy `team_id = NULL` rows; a strict `teamId`
  // filter here would read zero of them, so a condition opened for a personal
  // record could never observe its own recovery and would stay open forever.
  // Still an AND with the id set: the scope may itself be an `OR`.
  const evidenceRows = await client.evidence.findMany({
    where: {
      AND: [
        { id: { in: [...new Set(parsed.map((e) => e.parts.evidenceId))] } },
        args.scopeWhere,
      ],
    },
    select: { id: true, deletedAt: true, ...INTEGRITY_RECOVERY_SELECT },
  });
  const statusById = new Map(evidenceRows.map((row) => [row.id, row]));
  // PRA-D-04 — the kept-token fact for the records of open TSA conditions,
  // without selecting the token bytes.
  const tsaRows = evidenceRows
    .filter((r) => parsed.some((e) => e.parts.evidenceId === r.id && isTsaIntegrityClass(e.parts.integrityClass)))
    .map((r) => ({ id: r.id, tsaStatus: r.tsaStatus, tsaTokenKept: false as boolean | undefined }));
  await withTsaTokenKept(client, tsaRows);
  const tokenKeptById = new Map(tsaRows.map((r) => [r.id, r.tsaTokenKept === true]));

  let resolved = 0;
  for (const { row, parts } of parsed) {
    const evidence = statusById.get(parts.evidenceId);
    // Unreadable or gone: NOT proof of recovery. Leave it open.
    if (!evidence) continue;
    // IN TRASH. The discovery scan no longer evaluates a trashed record, so
    // its condition could never recover and could not be closed by anyone
    // while the record waited out its grace period. It is closed as no
    // longer applicable to live evidence — never as recovered — and a
    // restored record is evaluated again by the next scan, which reopens it
    // if the proof is still failing.
    if (evidence.deletedAt) {
      const closed = await client.operationalIncident.updateMany({
        where: { id: row.id, status: row.status },
        data: {
          status: prismaPkg.IncidentStatus.RESOLVED,
          resolvedAtUtc: args.now,
          resolvedByUserId: null,
          resolutionNote:
            "Closed: the record was moved to trash, so this integrity condition no longer applies to live evidence. Restoring the record re-evaluates it.",
        },
      });
      if (closed.count !== 1) continue;
      await client.operationalIncidentEvent
        .create({
          data: {
            incidentId: row.id,
            eventType: "closed_record_trashed",
            safeMessage:
              "The record was moved to trash. Closed as no longer applicable, not as recovered.",
          },
        })
        .catch(() => null);
      await import("./incident-sla-cycle.service.js")
        .then((cycles) => cycles.closeSlaCycle({ incidentId: row.id, reason: "RESOLVED" }, client))
        .catch(() => null);
      resolved += 1;
      continue;
    }
    // PRA-D-04 — RECLASSIFIED, NOT RECOVERED. A TSA condition whose record is
    // now in a DIFFERENT TSA class (the 4 production records with a kept,
    // never-validated token were opened as "Trusted timestamp missing") is
    // closed with its own event and note, never as a recovery. The pass above
    // has already opened (or re-observed) the condition of the class the record
    // IS in, so the record is never left without one. A record in no TSA class
    // and not validated (PENDING, NULL) keeps its condition open, as before.
    if (isTsaIntegrityClass(parts.integrityClass) && !hasRecovered(evidence, parts.integrityClass)) {
      const nowClass = tsaIntegrityClassOf({
        tsaStatus: evidence.tsaStatus,
        tsaValidatedAtUtc: evidence.tsaValidatedAtUtc,
        tsaFailureCode: evidence.tsaFailureCode,
        tsaTokenKept: tokenKeptById.get(evidence.id) === true,
      });
      if (nowClass === null || nowClass === parts.integrityClass) continue;
      // Only once the replacement condition is actually recorded (a bounded
      // scan may not have reached the record this pass): never a gap.
      const replacement = integrityConditionFingerprint(nowClass, parts.evidenceId);
      if (!open.some((o) => o.fingerprint === replacement)) continue;
      const closed = await client.operationalIncident.updateMany({
        where: { id: row.id, status: row.status },
        data: {
          status: prismaPkg.IncidentStatus.RESOLVED,
          resolvedAtUtc: args.now,
          resolvedByUserId: null,
          resolutionNote: `Reclassified, not recovered: this record's timestamp is tracked by its own condition (${nowClass}). Its timestamp is still not validated.`,
        },
      });
      if (closed.count !== 1) continue;
      await client.operationalIncidentEvent
        .create({
          data: {
            incidentId: row.id,
            eventType: "closed_reclassified",
            safeMessage:
              "The record's timestamp belongs to a different condition class. Closed as reclassified, not as recovered; the condition of its actual class is open.",
            metadataJson: {
              integrityClass: parts.integrityClass,
              reclassifiedAs: nowClass,
              replacementFingerprint: integrityConditionFingerprint(nowClass, parts.evidenceId),
              observedStatus: evidence.tsaStatus,
              previousStatus: row.status,
            } as prismaPkg.Prisma.InputJsonValue,
          },
        })
        .catch(() => null);
      await import("./incident-sla-cycle.service.js")
        .then((cycles) => cycles.closeSlaCycle({ incidentId: row.id, reason: "RESOLVED" }, client))
        .catch(() => null);
      resolved += 1;
      continue;
    }
    // OPS-019 — POSITIVE recovery only. "No longer FAILED" (NULL, PENDING,
    // an unvalidated token) is not recovery and leaves the condition open.
    if (!hasRecovered(evidence, parts.integrityClass)) continue;

    // The SHARED authority decides, here as in the writer. A recovery
    // observation may close OPEN, ACKNOWLEDGED and SUPPRESSED alike: domain
    // truth outranks both ownership and silencing.
    const decision = decideObservationTransition({
      currentStatus: row.status as IncidentTransitionStatus,
      observation: "SOURCE_RECOVERED",
    });
    if (decision !== "AUTO_RESOLVE_SOURCE_RECOVERY") continue;

    // Compare-and-set: a reopen or operator transition in between wins.
    const cas = await client.operationalIncident.updateMany({
      where: { id: row.id, status: row.status },
      data: {
        status: prismaPkg.IncidentStatus.RESOLVED,
        resolvedAtUtc: args.now,
        // No human resolver is fabricated for a domain-truth resolution.
        resolvedByUserId: null,
        resolutionNote: `Resolved from Evidence domain truth: ${
          isTsaIntegrityClass(parts.integrityClass)
            ? "the RFC 3161 timestamp is validated"
            : "the OpenTimestamps proof is anchored"
        }.`,
        // `acknowledgedAtUtc` / `acknowledgedByUserId` are DELIBERATELY left
        // alone. Who took this on is part of what happened to it, and a
        // resolution is not a reason to forget. They are cleared only by a
        // genuine reopen, which starts a new cycle that nobody owns yet.
      },
    });
    if (cas.count !== 1) continue;
    await client.operationalIncidentEvent
      .create({
        data: {
          incidentId: row.id,
          eventType: "resolved_by_domain_truth",
          safeMessage:
            "The record's own integrity status left FAILED. Resolved from positive domain evidence, not from absence in a scan.",
          metadataJson: {
            integrityClass: parts.integrityClass,
            observedStatus:
              statusById.get(parts.evidenceId)?.[
                isTsaIntegrityClass(parts.integrityClass) ? "tsaStatus" : "otsStatus"
              ] ?? null,
            previousStatus: row.status,
          } as prismaPkg.Prisma.InputJsonValue,
        },
      })
      .catch(() => null);

    // CLOSE THE PROMISE. A condition resolved from domain truth discharges
    // its SLA cycle exactly as an operator resolution does; leaving the cycle
    // live would make a recovered condition read as still owing a commitment,
    // and would make `openSlaCycle` decline the next genuine recurrence.
    await import("./incident-sla-cycle.service.js")
      .then((cycles) =>
        cycles.closeSlaCycle({ incidentId: row.id, reason: "RESOLVED" }, client),
      )
      .catch(() => null);

    resolved += 1;
  }
  return resolved;
}

/**
 * Which of these records are under an ACTIVE legal hold?
 *
 * Read once per batch. A failure to read fails CLOSED for severity purposes
 * (no escalation) rather than throwing — an unavailable hold table must not
 * stop integrity conditions from being opened at all.
 */
async function activeLegalHoldEvidenceIds(
  client: PrismaClient,
  evidenceIds: string[],
): Promise<Set<string>> {
  if (evidenceIds.length === 0) return new Set();
  try {
    const holds = await client.evidenceLegalHold.findMany({
      where: {
        evidenceId: { in: evidenceIds },
        // ACTIVE status AND not past expiry. The schema is explicit that a
        // passed expiry does NOT auto-release — the status column only moves
        // to EXPIRED by an explicit sweep — so reading `status` alone would
        // treat a lapsed hold as live and escalate severity on records nobody
        // is obliged to preserve any more.
        status: "ACTIVE",
        OR: [{ expiresAtUtc: null }, { expiresAtUtc: { gt: new Date() } }],
      },
      select: { evidenceId: true },
    });
    return new Set(
      holds
        .map((h) => h.evidenceId)
        .filter((id): id is string => typeof id === "string"),
    );
  } catch {
    return new Set();
  }
}

/**
 * RELIABILITY CLOSURE (2026-09-09) — record a stalled OTS initialization.
 *
 * WHY THIS IS ITS OWN RECORDER RATHER THAN A BRANCH IN THE AGED-PENDING ONE.
 * The two describe opposite facts, and the copy has to say so plainly: one is
 * "your anchor is taking a long time", the other is "your anchor never
 * started". A record that moves from the second to the first has genuinely
 * progressed, and a shared fingerprint would have made that progress look like
 * the same unresolved row.
 *
 * SEVERITY IS WARNING AND HAS NO LADDER. A record with no anchor yet is not
 * unprovable: its RFC-3161 trusted timestamp is unaffected and independent, and
 * so are its signature and its custody chain. What is outstanding is a SECOND,
 * public-chain proof. Ranking that higher would push it above records that
 * genuinely cannot be timestamped at all — the same reasoning the pending
 * condition's ceiling is built on.
 *
 * LEGAL HOLD IS NOT CONSULTED. A hold has no bearing on whether an anchoring
 * handoff happened, and the remediation this condition makes reachable
 * (`ots.resume_anchoring`) neither exports nor mutates the record.
 */
async function recordOtsInitializationStalledCondition(
  args: {
    evidence: { id: string; title: string | null; createdAt: Date };
    teamId: string;
    now: Date;
    existing: ExistingCondition | null;
  },
  client: PrismaClient,
): Promise<RecordOutcome> {
  const { evidence, teamId, existing } = args;
  const fingerprint = otsInitializationStalledFingerprint(evidence.id);
  const wasSuppressed =
    existing?.status === prismaPkg.IncidentStatus.SUPPRESSED;


  const waitingHours = Math.floor(
    (args.now.getTime() - evidence.createdAt.getTime()) / (60 * 60 * 1000),
  );

  const { created } = await recordIncident(
    {
      sourceId: "evidence_integrity.ots_initialization_stalled",
      teamId,
      category: EVIDENCE_INTEGRITY_CATEGORY,
      severity: "WARNING" as IncidentSeverity,
      fingerprint,
      message: {
        code: "ops.evidence_integrity.ots_initialization_stalled",
        params: recordMessageParams(evidence),
      },
      relatedEvidenceId: evidence.id,
      runbookSlug: "ots-anchoring",
      metadata: {
        integrityClass: OTS_INITIALIZATION_STALLED_CLASS,
        otsStatus: null,
        waitingHours,
        stalledAfterHours: readOtsInitializationStalledHours(),
      },
    },
    client,
    // CAP-6 — the row this pass already read (null: it did not exist then).
    { knownExisting: existing?.dedupe ?? null },
  );

  if (wasSuppressed) return "suppressed_untouched";
  return created ? "opened" : "reobserved";
}

/**
 * Resolve stalled-initialization conditions whose record has since entered the
 * lifecycle.
 *
 * POSITIVE EVIDENCE ONLY, and the weakest possible test: ANY OTS state resolves
 * it. PENDING resolves it because the record now belongs to the aged-pending
 * condition; FAILED because it now belongs to `ots_failure`; ANCHORED and
 * DISABLED because there is nothing left to want. This source asks one question
 * — did the handoff ever happen — and it must stop asserting itself the moment
 * the answer is yes, whatever the answer leads to next.
 *
 * A record that cannot be read leaves its condition open: "we could not check"
 * is not "it is fine". Deliberately the same shape as
 * `resolveRecoveredOtsPendingAged`, including the suppression rule — domain
 * truth outranks a silence.
 */
async function resolveRecoveredOtsInitializationStalled(
  args: {
    teamId: string;
    scopeWhere: prismaPkg.Prisma.EvidenceWhereInput;
    now: Date;
  },
  client: PrismaClient,
): Promise<number> {
  const open = await client.operationalIncident.findMany({
    where: {
      teamId: args.teamId,
      category: EVIDENCE_INTEGRITY_CATEGORY as prismaPkg.IncidentCategory,
      fingerprint: { startsWith: `${OTS_INITIALIZATION_STALLED_CLASS}:` },
      status: {
        in: [
          prismaPkg.IncidentStatus.OPEN,
          prismaPkg.IncidentStatus.ACKNOWLEDGED,
          prismaPkg.IncidentStatus.SUPPRESSED,
        ],
      },
    },
    select: { id: true, fingerprint: true, status: true },
    orderBy: [{ lastSeenAtUtc: "desc" }, { id: "desc" }],
  });
  if (open.length === 0) return 0;

  const parsed = open
    .map((row) => ({
      row,
      evidenceId: parseOtsInitializationStalledFingerprint(row.fingerprint),
    }))
    .filter(
      (e): e is { row: (typeof open)[number]; evidenceId: string } =>
        e.evidenceId != null,
    );
  if (parsed.length === 0) return 0;

  const rows = await client.evidence.findMany({
    where: {
      AND: [
        { id: { in: [...new Set(parsed.map((e) => e.evidenceId))] } },
        args.scopeWhere,
      ],
    },
    select: { id: true, otsStatus: true },
  });
  const byId = new Map(rows.map((r) => [r.id, r]));

  let resolved = 0;
  for (const { row, evidenceId } of parsed) {
    const evidence = byId.get(evidenceId);
    // Unreadable or gone: NOT proof of recovery. Leave it open.
    if (!evidence) continue;
    // Still never attempted. Nothing has changed.
    if (evidence.otsStatus === null) continue;

    const decision = decideObservationTransition({
      currentStatus: row.status as IncidentTransitionStatus,
      observation: "SOURCE_RECOVERED",
    });
    if (decision !== "AUTO_RESOLVE_SOURCE_RECOVERY") continue;

    // Compare-and-set: a reopen or operator transition in between wins.
    const cas = await client.operationalIncident.updateMany({
      where: { id: row.id, status: row.status },
      data: {
        status: prismaPkg.IncidentStatus.RESOLVED,
        resolvedAtUtc: args.now,
        resolvedByUserId: null,
        resolutionNote:
          "Resolved from Evidence domain truth: the record has entered the OpenTimestamps lifecycle.",
      },
    });
    if (cas.count !== 1) continue;
    await client.operationalIncidentEvent
      .create({
        data: {
          incidentId: row.id,
          eventType: "resolved_by_domain_truth",
          safeMessage:
            "The record now carries an OpenTimestamps status. Resolved from positive domain evidence, not from absence in a scan.",
          metadataJson: {
            integrityClass: OTS_INITIALIZATION_STALLED_CLASS,
            observedStatus: evidence.otsStatus,
            previousStatus: row.status,
          } as prismaPkg.Prisma.InputJsonValue,
        },
      })
      .catch(() => null);

    await import("./incident-sla-cycle.service.js")
      .then((cycles) =>
        cycles.closeSlaCycle({ incidentId: row.id, reason: "RESOLVED" }, client),
      )
      .catch(() => null);

    resolved += 1;
  }
  return resolved;
}
