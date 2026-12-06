/**
 * OA-09 — EVALUATE THE ALERT RULES FROM REAL MEASUREMENTS, AND SAY WHICH
 * RULES WERE NOT EVALUATED.
 *
 * `GET /v1/admin/platform/alerts` fed `snapshotMetrics()` to `evaluateAlerts`.
 * The registry is per process and reports every metric nobody has written as
 * 0, so:
 *
 *   - six rules whose metric has no writer anywhere compared 0 with their
 *     threshold and read "not firing";
 *   - the OTS rule read a counter only the WORKER process increments;
 *   - the two incident rules read gauges refreshed only when THIS API process
 *     happens to write an incident, so after a deploy they read 0 with 67
 *     critical incidents open;
 *   - the review and session rules read gauges that one workspace's page view
 *     or sweep overwrites for the whole platform.
 *
 * Each rule now gets a reading taken AT EVALUATION TIME from the authority
 * that actually knows — the queue measurement, or a bounded count over the
 * table that records the fact — carrying its source and observation time.
 * A rule nothing can measure is reported "not evaluated" with the reason
 * (`ALERT_RULE_MEASUREMENTS`). A reading that fails or does not answer in time
 * is "not evaluated" too. Nothing here is a zero by default.
 *
 * Read-only. No rule is removed and no incident is touched.
 */

import {
  describeQueueReachability,
  REVIEW_FINISHED_DB_STATUSES,
  SESSION_STALE_DEFAULT_MINUTES,
  evaluateAlertRules,
  summariseAlertRules,
  type AlertRuleEvaluation,
  type AlertRuleReading,
  type AlertRuleSummary,
} from "@proovra/shared";
import { readCounter, snapshotMetrics } from "@proovra/shared-runtime";
import type { PrismaClient } from "@prisma/client";

import { prisma as defaultPrisma } from "../../db.js";
import { boundedProbe } from "../admin/bounded-probe.js";
import {
  getQueueMeasurement,
  type QueueMeasurement,
} from "../operations/queue-inventory.service.js";

/** One measurement may take this long before its rule is "not evaluated". */
export const ALERT_RULE_READ_DEADLINE_MS = Number(
  process.env.ALERT_RULE_READ_DEADLINE_MS ?? 4000,
);

const MINUTE_MS = 60_000;

export type AlertRuleEvaluationResult = {
  rules: AlertRuleEvaluation[];
  summary: AlertRuleSummary;
  evaluatedAtUtc: string;
};

export type AlertRuleDeps = {
  prisma?: PrismaClient;
  queueMeasurement?: () => Promise<QueueMeasurement>;
  nowMs?: number;
  deadlineMs?: number;
};

export async function evaluatePlatformAlertRules(
  deps: AlertRuleDeps = {},
): Promise<AlertRuleEvaluationResult> {
  const db = deps.prisma ?? defaultPrisma;
  const nowMs = deps.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const deadlineMs = deps.deadlineMs ?? ALERT_RULE_READ_DEADLINE_MS;

  /** A bounded count over a table; a failure or timeout is "not evaluated". */
  const counted = async (
    source: string,
    read: () => Promise<number>,
  ): Promise<AlertRuleReading> => {
    const r = await boundedProbe(read, deadlineMs);
    if (r.outcome === "answered") {
      return { evaluated: true, observedValue: r.value, source, observedAtUtc: nowIso };
    }
    return {
      evaluated: false,
      source,
      reason:
        r.outcome === "timed_out"
          ? `The measurement did not answer within ${Math.round(deadlineMs / 1000)}s.`
          : "The measurement could not be read.",
    };
  };

  // ---- Queues: ONE measurement, shared with every other surface (OA-45) ----
  const queueSource = "Queue measurement (BullMQ)";
  const queueProbe = await boundedProbe(
    deps.queueMeasurement ?? (() => getQueueMeasurement()),
    deadlineMs,
  );
  const queueReading = (
    pick: (m: QueueMeasurement) => number,
    what: string,
  ): AlertRuleReading => {
    if (queueProbe.outcome !== "answered") {
      return {
        evaluated: false,
        source: queueSource,
        reason: "The queue measurement did not answer, so this rule has no reading.",
      };
    }
    const m = queueProbe.value;
    // A partial measurement is a floor, and a floor below a threshold proves
    // nothing: the rule is not evaluated rather than reported quiet.
    if (m.fleet.queueCount === 0 || m.fleet.reachable < m.fleet.queueCount) {
      return {
        evaluated: false,
        source: queueSource,
        reason: `${describeQueueReachability(m.fleet)} at ${m.measuredAtUtc}, so ${what} is not known.`,
      };
    }
    return {
      evaluated: true,
      observedValue: pick(m),
      source: queueSource,
      observedAtUtc: m.measuredAtUtc,
    };
  };

  const snap = snapshotMetrics();

  const [
    reconciliationFailed,
    stuckDestructions,
    governanceDeliveryFailed,
    openHigh,
    openCritical,
    reviewOverdue,
  ] = await Promise.all([
    counted("Governance reconciliation runs recorded FAILED in the last 15 minutes.", () =>
      db.governanceReconciliationRun.count({
        where: { status: "FAILED", finishedAtUtc: { gte: new Date(nowMs - 15 * MINUTE_MS) } },
      }),
    ),
    counted("Destruction executions recorded in a non-terminal state.", () =>
      db.destructionExecution.count({
        where: { status: { notIn: ["COMPLETED", "FAILED", "ROLLED_BACK"] } },
      }),
    ),
    counted("Governance notifications whose last delivery attempt in the last hour FAILED.", () =>
      db.governanceNotification.count({
        where: {
          deliveryStatus: "FAILED",
          lastDeliveryAtUtc: { gte: new Date(nowMs - 60 * MINUTE_MS) },
        },
      }),
    ),
    // The same two populations the incident gauges were defined on
    // (`refreshIncidentGauges`): OPEN at the severity. Read from the table at
    // evaluation time, so a restart cannot make them read zero.
    counted("Operational incident table: OPEN incidents at HIGH severity.", () =>
      db.operationalIncident.count({ where: { status: "OPEN", severity: "HIGH" } }),
    ),
    counted("Operational incident table: OPEN incidents at CRITICAL severity.", () =>
      db.operationalIncident.count({ where: { status: "OPEN", severity: "CRITICAL" } }),
    ),
    counted("Review workflows past their due time and not finished, across all workspaces.", () =>
      db.evidenceReviewWorkflow.count({
        where: {
          slaStatus: "BREACHED",
          status: { notIn: [...REVIEW_FINISHED_DB_STATUSES] as never },
        },
      }),
    ),
  ]);

  /**
   * A reading that needs more than one query. Bounded as a whole; a failure
   * or a timeout is "not evaluated", exactly like a count.
   */
  const derived = async (
    source: string,
    read: () => Promise<AlertRuleReading>,
  ): Promise<AlertRuleReading> => {
    const r = await boundedProbe(read, deadlineMs);
    if (r.outcome === "answered") return r.value;
    return {
      evaluated: false,
      source,
      reason:
        r.outcome === "timed_out"
          ? `The measurement did not answer within ${Math.round(deadlineMs / 1000)}s.`
          : "The measurement could not be read.",
    };
  };

  const [storageDrift, otsFailures, auditChain, staleSessions] = await Promise.all([
    derived(IMMUTABLE_DRIFT_SOURCE, () => readImmutableStorageDrift(db, nowMs)),
    counted(
      "Evidence records whose OpenTimestamps state is FAILED with the failure time the worker recorded inside the last hour.",
      // The worker writes the failure time into `otsUpgradedAtUtc` on every
      // transition to FAILED (ots-state.ts), which is the same event its
      // process counter `ots_upgrade_failed_total` counts.
      () =>
        db.evidence.count({
          where: {
            otsStatus: { equals: "FAILED" },
            otsUpgradedAtUtc: { gte: new Date(nowMs - 60 * MINUTE_MS) },
          },
        }),
    ).then((r): AlertRuleReading =>
      r.evaluated
        ? {
            ...r,
            caveat:
              "Counts records that are FAILED now. A record stamped again since its failure is no longer FAILED and is not counted, so this is a floor for the hour.",
          }
        : r,
    ),
    derived(AUDIT_CHAIN_SOURCE, () => readAuditChainVerification(db, nowMs)),
    counted(
      `Session inventory: sessions neither revoked nor expired, with no heartbeat or activity for more than ${SESSION_STALE_DEFAULT_MINUTES} minutes.`,
      () => {
        const cutoff = new Date(nowMs - SESSION_STALE_DEFAULT_MINUTES * MINUTE_MS);
        // `isSessionStale`: the heartbeat when there is one, else last seen.
        return db.authenticatedSession.count({
          where: {
            revokedAtUtc: null,
            expiresAtUtc: { gt: new Date(nowMs) },
            OR: [
              { lastHeartbeatAtUtc: { lt: cutoff } },
              { lastHeartbeatAtUtc: null, lastSeenAtUtc: { lt: cutoff } },
            ],
          },
        });
      },
    ).then((r): AlertRuleReading =>
      r.evaluated
        ? {
            ...r,
            caveat: `Counted across all workspaces at the default ${SESSION_STALE_DEFAULT_MINUTES}-minute threshold. It includes stale sessions the unattended sweep does not end (accounts a workspace does not govern).`,
          }
        : r,
    ),
  ]);

  const readings: Record<string, AlertRuleReading> = {
    immutable_storage_drift_open: storageDrift,
    ots_failure_rate: otsFailures,
    audit_chain_drift: auditChain,
    stale_session_backlog: staleSessions,
    queue_oldest_pending_age: queueReading(
      (m) =>
        Math.max(
          0,
          ...m.queues
            .filter((q) => q.role !== "DEAD_LETTER")
            .map((q) => (q.oldestWaitingAgeMs === null ? 0 : Math.round(q.oldestWaitingAgeMs / 1000))),
        ),
      "the oldest waiting job",
    ),
    queue_backlog_high: queueReading((m) => m.fleet.backlog ?? 0, "the backlog"),
    reconciliation_failed_rate: reconciliationFailed,
    destruction_blocked_spike: {
      evaluated: true,
      observedValue: readCounter("destruction_blocked_by_hold_total"),
      source: "API process counter of destruction attempts blocked by a hold.",
      observedAtUtc: nowIso,
      // The rule names a one-hour window. This counter is cumulative, so it is
      // an upper bound on the last hour for this process: a value at or below
      // the threshold proves the rule quiet here; a value above it may include
      // older attempts.
      caveat: `Cumulative since this API process started ${snap.uptimeSeconds}s ago, for this process only; the one-hour window is not applied.`,
    },
    stuck_destruction_executions: stuckDestructions,
    governance_notification_delivery_failed: governanceDeliveryFailed,
    high_severity_incident_open: openHigh,
    critical_severity_incident_open: openCritical,
    review_overdue_backlog: reviewOverdue,
  };

  const rules = evaluateAlertRules(readings);
  return { rules, summary: summariseAlertRules(rules), evaluatedAtUtc: nowIso };
}

// ---------------------------------------------------------------------------
// OA-09 (follow-up) — FOUR RULES THAT WERE "NOT INSTRUMENTED" HAVE A DURABLE
// RECORD AFTER ALL. Each is read here, at evaluation time, with the time the
// record was made. Where the record is absent or too old the rule stays "not
// evaluated" and says exactly what would have to run.
// ---------------------------------------------------------------------------

const HOUR_MS = 60 * MINUTE_MS;

/** A storage check older than this says nothing about now. */
export const IMMUTABLE_DRIFT_WINDOW_HOURS = 24;
/** A "chain valid" result older than this is not current evidence. */
export const AUDIT_CHAIN_VERIFICATION_MAX_AGE_HOURS = 24;
/** The most records one evaluation classifies; beyond it the count is a floor. */
const IMMUTABLE_DRIFT_RECORD_CAP = 5000;

const IMMUTABLE_DRIFT_SOURCE =
  "Immutable-storage checks recorded by the worker reconciler: the newest conclusive verdict per record (a drift stays open until the same record is checked OK), evaluated when a conclusive check was recorded in the last 24 hours.";
const AUDIT_CHAIN_SOURCE =
  "Recorded audit-chain verifications (audit_chain_verifications): a break any verification found, until a later FULL verification covering it finds the chain valid; otherwise the newest FULL verification.";

/** Verdicts in which the reconciler actually compared the database with storage. */
const DRIFT_OUTCOMES = [
  "MISSING_LOCK",
  "RETENTION_MISMATCH",
  "LEGAL_HOLD_MISMATCH",
  "COMPLIANCE_MODE_MISMATCH",
] as const;
const CONCLUSIVE_OUTCOMES = ["OK", ...DRIFT_OUTCOMES] as const;
const INCONCLUSIVE_OUTCOMES = ["STORAGE_UNAVAILABLE", "EVIDENCE_NOT_FOUND"] as const;

/**
 * The recorded causes of the inconclusive checks in the window, most frequent
 * first — e.g. "object_lock_disabled" (the worker runs with Object Lock off),
 * "no_sealed_version", or the storage error the probe met. Bounded.
 */
async function topInconclusiveCauses(db: PrismaClient, since: Date): Promise<string | null> {
  const groups = await db.immutableStorageCheck.groupBy({
    by: ["outcome", "driftSummary"],
    where: { checkedAtUtc: { gte: since }, outcome: { in: [...INCONCLUSIVE_OUTCOMES] } },
    _count: { _all: true },
    orderBy: { _count: { id: "desc" } },
    take: 3,
  });
  if (groups.length === 0) return null;
  return groups
    .map((g) => `${g.outcome}${g.driftSummary ? ` (${g.driftSummary.replace(/\s+/g, " ").slice(0, 80)})` : ""} × ${g._count._all}`)
    .join("; ");
}

/**
 * immutable_storage_drift_open — from `immutable_storage_checks`.
 *
 * The worker's reconciler (immutable-storage-reconciliation.worker.ts, with the
 * real sealed-version probe since WORKERS-02) appends one row per record it
 * checks, hourly, in batches with a cursor. A row is a READING only when the
 * probe could read storage: STORAGE_UNAVAILABLE and EVIDENCE_NOT_FOUND compare
 * nothing, and their recorded cause says why (Object Lock off for the worker,
 * no sealed version, a storage error).
 *
 * PRA-B-06 — OPEN DRIFT DOES NOT AGE OUT. A record whose newest conclusive
 * verdict is a drift is open drift however long ago it was checked: the
 * reconciler covers about 2,400 records a day, so a drifted record may not be
 * re-checked inside any fixed window, and a window made it read green with no
 * fix. Only a later conclusive OK of the same record closes it. The 24-hour
 * window decides only whether the rule has CURRENT coverage.
 */
async function readImmutableStorageDrift(
  db: PrismaClient,
  nowMs: number,
): Promise<AlertRuleReading> {
  const since = new Date(nowMs - IMMUTABLE_DRIFT_WINDOW_HOURS * HOUR_MS);
  const [inWindow, conclusiveInWindow, newestEver, driftedRecords] = await Promise.all([
    db.immutableStorageCheck.count({ where: { checkedAtUtc: { gte: since } } }),
    db.immutableStorageCheck.count({
      where: { checkedAtUtc: { gte: since }, outcome: { in: [...CONCLUSIVE_OUTCOMES] } },
    }),
    db.immutableStorageCheck.findFirst({
      orderBy: { checkedAtUtc: "desc" },
      select: { checkedAtUtc: true },
    }),
    // Every record that has EVER had a drift verdict (drift rows are rare).
    db.immutableStorageCheck.findMany({
      where: { outcome: { in: [...DRIFT_OUTCOMES] } },
      orderBy: [{ evidenceId: "asc" }],
      distinct: ["evidenceId"],
      select: { evidenceId: true },
      take: IMMUTABLE_DRIFT_RECORD_CAP,
    }),
  ]);

  // The newest conclusive verdict of each of those records, with no window.
  const openDrift =
    driftedRecords.length === 0
      ? []
      : (
          await db.immutableStorageCheck.findMany({
            where: {
              evidenceId: { in: driftedRecords.map((r) => r.evidenceId) },
              outcome: { in: [...CONCLUSIVE_OUTCOMES] },
            },
            orderBy: [{ evidenceId: "asc" }, { checkedAtUtc: "desc" }, { id: "desc" }],
            distinct: ["evidenceId"],
            select: { outcome: true, checkedAtUtc: true },
          })
        ).filter((r) => (DRIFT_OUTCOMES as ReadonlyArray<string>).includes(String(r.outcome)));

  const coverage =
    conclusiveInWindow > 0
      ? `${conclusiveInWindow} conclusive check${conclusiveInWindow === 1 ? "" : "s"} recorded in the last ${IMMUTABLE_DRIFT_WINDOW_HOURS} hours, not every stored record.`
      : `No conclusive check was recorded in the last ${IMMUTABLE_DRIFT_WINDOW_HOURS} hours, so a NEW drift would not be seen.`;
  const capped = driftedRecords.length >= IMMUTABLE_DRIFT_RECORD_CAP ? " The read was capped, so the count is a floor." : "";

  if (openDrift.length > 0) {
    // A known, unresolved drift fires whatever the current coverage.
    const newestDriftMs = Math.max(...openDrift.map((r) => r.checkedAtUtc.getTime()));
    const oldestDriftMs = Math.min(...openDrift.map((r) => r.checkedAtUtc.getTime()));
    return {
      evaluated: true,
      observedValue: openDrift.length,
      source: IMMUTABLE_DRIFT_SOURCE,
      observedAtUtc: new Date(newestDriftMs).toISOString(),
      caveat:
        `${openDrift.length} record${openDrift.length === 1 ? "'s" : "s'"} newest conclusive check found drift (the oldest from ${new Date(oldestDriftMs).toISOString()}); it stays open until the same record is checked OK. ${coverage}` +
        capped,
    };
  }

  if (inWindow === 0) {
    return {
      evaluated: false,
      source: IMMUTABLE_DRIFT_SOURCE,
      reason:
        `Stale: no immutable-storage check was recorded in the last ${IMMUTABLE_DRIFT_WINDOW_HOURS} hours` +
        (newestEver ? ` (the newest is from ${newestEver.checkedAtUtc.toISOString()}).` : " (none has ever been recorded).") +
        " The worker's reconciler runs hourly when IMMUTABLE_STORAGE_RECONCILIATION_ENABLED is not false; no recent check means it is switched off, not running, or failing before it records anything.",
    };
  }
  if (conclusiveInWindow === 0) {
    const causes = await topInconclusiveCauses(db, since).catch(() => null);
    return {
      evaluated: false,
      source: IMMUTABLE_DRIFT_SOURCE,
      reason:
        `Inconclusive: ${inWindow} check${inWindow === 1 ? "" : "s"} recorded in the last ${IMMUTABLE_DRIFT_WINDOW_HOURS} hours and none compared anything: every one is STORAGE_UNAVAILABLE or EVIDENCE_NOT_FOUND, so no drift can be detected.` +
        (causes ? ` Recorded causes: ${causes}.` : "") +
        " The reconciler and its storage probe exist; a conclusive check needs S3_OBJECT_LOCK_ENABLED=true on the worker, worker rights to read each sealed version's Object Lock retention and legal hold, and records with a sealed storage version.",
    };
  }
  return {
    evaluated: true,
    observedValue: 0,
    source: IMMUTABLE_DRIFT_SOURCE,
    observedAtUtc: newestEver ? newestEver.checkedAtUtc.toISOString() : new Date(nowMs).toISOString(),
    caveat:
      `No record's newest conclusive check is a drift. Covers the ${coverage}` +
      capped +
      (inWindow > conclusiveInWindow
        ? ` ${inWindow - conclusiveInWindow} further check${inWindow - conclusiveInWindow === 1 ? "" : "s"} in the window could not read storage.`
        : ""),
  };
}

type ChainRun = {
  id: string;
  coverage: string;
  status: string;
  rowsVerified: number;
  boundaryHeadId: string | null;
  boundaryHeadCreatedAt: Date | null;
  breakPosition: number | null;
  breakRowId: string | null;
  breakCreatedAt: Date | null;
  breakReason: string | null;
  lastFailure: string | null;
  startedAtUtc: Date;
  finishedAtUtc: Date | null;
};
const CHAIN_RUN_SELECT = {
  id: true,
  coverage: true,
  status: true,
  rowsVerified: true,
  boundaryHeadId: true,
  boundaryHeadCreatedAt: true,
  breakPosition: true,
  breakRowId: true,
  breakCreatedAt: true,
  breakReason: true,
  lastFailure: true,
  startedAtUtc: true,
  finishedAtUtc: true,
} as const;

/** (a.createdAt, a.id) >= (b.createdAt, b.id) in chain order. */
function coversPosition(boundary: { createdAt: Date; id: string }, point: { createdAt: Date; id: string | null }): boolean {
  const d = boundary.createdAt.getTime() - point.createdAt.getTime();
  if (d !== 0) return d > 0;
  return point.id === null || boundary.id >= point.id;
}

/**
 * audit_chain_drift — from `audit_chain_verifications` (PRA-B-07/08/09).
 *
 *   - A break found by ANY verification (full or tail) fires until a later
 *     FULL verification finds the chain valid with a boundary at or past the
 *     broken row: a FULL run walks from the first row, so a valid one through
 *     that position establishes continuity across it. A partial pass never
 *     clears a break. Breaks recorded before this table (an
 *     `admin.audit_log_verify` audit row with outcome error) count too.
 *   - With no open break, only a FULL verification can make the rule ok, and
 *     only while it is younger than the window. A partial check is not
 *     evidence of the whole chain; a newest FULL attempt that FAILED (the
 *     verifier itself failed) leaves the rule not evaluated, with the reason.
 */
async function readAuditChainVerification(
  db: PrismaClient,
  nowMs: number,
): Promise<AlertRuleReading> {
  const [breaks, lastFullValid, lastFullAttempt, lastPartialValid, legacyBreak] = await Promise.all([
    db.auditChainVerification.findMany({
      where: { status: "BROKEN" },
      orderBy: { finishedAtUtc: "desc" },
      take: 20,
      select: CHAIN_RUN_SELECT,
    }) as Promise<ChainRun[]>,
    db.auditChainVerification.findFirst({
      where: { coverage: "FULL", status: "VALID" },
      orderBy: { finishedAtUtc: "desc" },
      select: CHAIN_RUN_SELECT,
    }) as Promise<ChainRun | null>,
    db.auditChainVerification.findFirst({
      where: { coverage: "FULL", status: { in: ["VALID", "BROKEN", "FAILED"] } },
      orderBy: { finishedAtUtc: "desc" },
      select: CHAIN_RUN_SELECT,
    }) as Promise<ChainRun | null>,
    db.auditChainVerification.findFirst({
      where: { coverage: "PARTIAL", status: "VALID" },
      orderBy: { finishedAtUtc: "desc" },
      select: CHAIN_RUN_SELECT,
    }) as Promise<ChainRun | null>,
    db.adminAuditLog.findFirst({
      where: { action: "admin.audit_log_verify", outcome: "error" },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { createdAt: true },
    }),
  ]);

  const clears = (found: { finishedAt: Date; createdAt: Date; rowId: string | null }): boolean =>
    lastFullValid !== null &&
    lastFullValid.finishedAtUtc !== null &&
    lastFullValid.boundaryHeadCreatedAt !== null &&
    lastFullValid.boundaryHeadId !== null &&
    lastFullValid.finishedAtUtc.getTime() > found.finishedAt.getTime() &&
    coversPosition(
      { createdAt: lastFullValid.boundaryHeadCreatedAt, id: lastFullValid.boundaryHeadId },
      { createdAt: found.createdAt, id: found.rowId },
    );

  const openBreak = breaks.find(
    (b) =>
      !clears({
        finishedAt: b.finishedAtUtc ?? b.startedAtUtc,
        // A break with no recorded row is placed at the run's boundary.
        createdAt: b.breakCreatedAt ?? b.boundaryHeadCreatedAt ?? b.startedAtUtc,
        rowId: b.breakCreatedAt ? b.breakRowId : null,
      }),
  );
  if (openBreak) {
    const at = (openBreak.finishedAtUtc ?? openBreak.startedAtUtc).toISOString();
    return {
      evaluated: true,
      observedValue: 1,
      source: AUDIT_CHAIN_SOURCE,
      observedAtUtc: at,
      caveat:
        `A ${openBreak.coverage === "FULL" ? "full" : "partial (tail)"} verification at ${at} found the chain broken` +
        (openBreak.breakPosition !== null ? ` at position ${openBreak.breakPosition}` : "") +
        (openBreak.breakRowId ? ` (row ${openBreak.breakRowId}${openBreak.breakReason ? `, ${openBreak.breakReason}` : ""})` : "") +
        ". It is reported until a later FULL verification that covers that position finds the chain valid; a partial check never clears it.",
    };
  }
  if (legacyBreak && !clears({ finishedAt: legacyBreak.createdAt, createdAt: legacyBreak.createdAt, rowId: null })) {
    const at = legacyBreak.createdAt.toISOString();
    return {
      evaluated: true,
      observedValue: 1,
      source: AUDIT_CHAIN_SOURCE,
      observedAtUtc: at,
      caveat: `A verification recorded in the audit trail at ${at} found the chain broken. It is reported until a later FULL verification covering it finds the chain valid.`,
    };
  }

  const partialNote = lastPartialValid?.finishedAtUtc
    ? ` A partial check at ${lastPartialValid.finishedAtUtc.toISOString()} found its newest ${lastPartialValid.rowsVerified} rows valid; a partial check does not establish the integrity of the whole chain.`
    : "";
  const schedule =
    " The worker verifies the whole chain on a schedule (AUDIT_CHAIN_VERIFICATION_ENABLED, every AUDIT_CHAIN_VERIFICATION_EVERY_HOURS hours, default 12).";
  if (!lastFullAttempt || !lastFullAttempt.finishedAtUtc) {
    return {
      evaluated: false,
      source: AUDIT_CHAIN_SOURCE,
      reason: `Not evaluated: no full audit-chain verification has been recorded.${partialNote}${schedule}`,
    };
  }
  if (lastFullAttempt.status === "FAILED") {
    return {
      evaluated: false,
      source: AUDIT_CHAIN_SOURCE,
      reason:
        `Not evaluated: the newest full verification failed at ${lastFullAttempt.finishedAtUtc.toISOString()} without reaching a verdict` +
        (lastFullAttempt.lastFailure ? ` (${lastFullAttempt.lastFailure})` : "") +
        "." +
        (lastFullValid?.finishedAtUtc ? ` The last full verification that found the chain valid finished at ${lastFullValid.finishedAtUtc.toISOString()}.` : "") +
        partialNote,
    };
  }
  // The newest finished FULL attempt is VALID here (a BROKEN one is an open break above).
  const valid = lastFullValid!;
  const at = valid.finishedAtUtc!.toISOString();
  const ageHours = (nowMs - valid.finishedAtUtc!.getTime()) / HOUR_MS;
  if (ageHours > AUDIT_CHAIN_VERIFICATION_MAX_AGE_HOURS) {
    return {
      evaluated: false,
      source: AUDIT_CHAIN_SOURCE,
      reason: `Stale: the newest full verification found the chain valid at ${at}, which is more than ${AUDIT_CHAIN_VERIFICATION_MAX_AGE_HOURS} hours ago and is not current evidence.${partialNote}${schedule}`,
    };
  }
  return {
    evaluated: true,
    observedValue: 0,
    source: AUDIT_CHAIN_SOURCE,
    observedAtUtc: at,
    caveat: `A full verification of ${valid.rowsVerified} rows, from the first row to the head at ${valid.boundaryHeadCreatedAt?.toISOString() ?? "the start"}, found the chain valid. Rows appended after that head are checked by the next run.`,
  };
}
