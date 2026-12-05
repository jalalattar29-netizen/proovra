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
        reason: `${m.fleet.queueCount - m.fleet.reachable} of ${m.fleet.queueCount} queues did not answer at ${m.measuredAtUtc}, so ${what} is not known.`,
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
  "Immutable-storage checks recorded by the worker reconciler: the newest conclusive verdict per record in the last 24 hours.";
const AUDIT_CHAIN_SOURCE =
  "The newest recorded admin audit-chain verification (admin.audit_log_verify).";

/** Verdicts in which the reconciler actually compared the database with storage. */
const DRIFT_OUTCOMES = [
  "MISSING_LOCK",
  "RETENTION_MISMATCH",
  "LEGAL_HOLD_MISMATCH",
  "COMPLIANCE_MODE_MISMATCH",
] as const;
const CONCLUSIVE_OUTCOMES = ["OK", ...DRIFT_OUTCOMES] as const;

/**
 * immutable_storage_drift_open — from `immutable_storage_checks`.
 *
 * The worker's reconciler appends one row per record it checks. A row is a
 * READING only when the reconciler could read storage: STORAGE_UNAVAILABLE and
 * EVIDENCE_NOT_FOUND compare nothing. (In production the reconciler runs with
 * no storage probe, so every row is STORAGE_UNAVAILABLE — and this rule then
 * says so rather than reporting zero drift.)
 */
async function readImmutableStorageDrift(
  db: PrismaClient,
  nowMs: number,
): Promise<AlertRuleReading> {
  const since = new Date(nowMs - IMMUTABLE_DRIFT_WINDOW_HOURS * HOUR_MS);
  const [inWindow, conclusiveInWindow, newestEver] = await Promise.all([
    db.immutableStorageCheck.count({ where: { checkedAtUtc: { gte: since } } }),
    db.immutableStorageCheck.count({
      where: { checkedAtUtc: { gte: since }, outcome: { in: [...CONCLUSIVE_OUTCOMES] } },
    }),
    db.immutableStorageCheck.findFirst({
      orderBy: { checkedAtUtc: "desc" },
      select: { checkedAtUtc: true },
    }),
  ]);
  const needs =
    "To evaluate this rule the worker's immutable-storage reconciler must run with a storage probe that reads each object's Object Lock retention and legal hold.";
  if (inWindow === 0) {
    return {
      evaluated: false,
      source: IMMUTABLE_DRIFT_SOURCE,
      reason:
        `No immutable-storage check was recorded in the last ${IMMUTABLE_DRIFT_WINDOW_HOURS} hours` +
        (newestEver ? ` (the newest is from ${newestEver.checkedAtUtc.toISOString()}).` : " (none has ever been recorded).") +
        ` ${needs}`,
    };
  }
  if (conclusiveInWindow === 0) {
    return {
      evaluated: false,
      source: IMMUTABLE_DRIFT_SOURCE,
      reason: `${inWindow} check${inWindow === 1 ? "" : "s"} recorded in the last ${IMMUTABLE_DRIFT_WINDOW_HOURS} hours and none compared anything: every one is STORAGE_UNAVAILABLE or EVIDENCE_NOT_FOUND, so no drift can be detected. ${needs}`,
    };
  }
  // The newest conclusive verdict per record: a record that drifted and was
  // later checked OK is not open drift.
  const newestPerRecord = await db.immutableStorageCheck.findMany({
    where: { checkedAtUtc: { gte: since }, outcome: { in: [...CONCLUSIVE_OUTCOMES] } },
    orderBy: [{ evidenceId: "asc" }, { checkedAtUtc: "desc" }, { id: "desc" }],
    distinct: ["evidenceId"],
    select: { outcome: true, checkedAtUtc: true },
    take: IMMUTABLE_DRIFT_RECORD_CAP,
  });
  const drifted = newestPerRecord.filter((r) =>
    (DRIFT_OUTCOMES as ReadonlyArray<string>).includes(String(r.outcome)),
  ).length;
  const newestConclusiveMs = Math.max(...newestPerRecord.map((r) => r.checkedAtUtc.getTime()));
  return {
    evaluated: true,
    observedValue: drifted,
    source: IMMUTABLE_DRIFT_SOURCE,
    observedAtUtc: new Date(newestConclusiveMs).toISOString(),
    caveat:
      `Covers the ${newestPerRecord.length} record${newestPerRecord.length === 1 ? "" : "s"} with a conclusive check in the last ${IMMUTABLE_DRIFT_WINDOW_HOURS} hours, not every stored record.` +
      (newestPerRecord.length >= IMMUTABLE_DRIFT_RECORD_CAP ? " The read was capped, so the count is a floor." : "") +
      (inWindow > conclusiveInWindow
        ? ` ${inWindow - conclusiveInWindow} further check${inWindow - conclusiveInWindow === 1 ? "" : "s"} in the window could not read storage.`
        : ""),
  };
}

/**
 * audit_chain_drift — from the audit trail's own record of its verification.
 *
 * `GET /v1/admin/audit-log/verify` runs the chain verification and records the
 * result as an `admin.audit_log_verify` audit row (outcome success | error,
 * with whether the run was partial). That row is the durable reading. A break
 * that was found is reported however old the finding is — a broken chain does
 * not heal — while "valid" counts only when it is recent: an old all-clear is
 * not current evidence.
 */
async function readAuditChainVerification(
  db: PrismaClient,
  nowMs: number,
): Promise<AlertRuleReading> {
  const latest = await db.adminAuditLog.findFirst({
    where: { action: "admin.audit_log_verify", outcome: { in: ["success", "error"] } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { createdAt: true, outcome: true, metadata: true },
  });
  const needs =
    "The chain is verified on demand from Admin activity. For this rule to be evaluated continuously a scheduled verifier would have to run the same verification and record its result the same way.";
  if (!latest) {
    return {
      evaluated: false,
      source: AUDIT_CHAIN_SOURCE,
      reason: `No audit-chain verification has been recorded. ${needs}`,
    };
  }
  const at = latest.createdAt.toISOString();
  const meta = (latest.metadata ?? {}) as { partial?: unknown; verifiedCount?: unknown };
  const coverage =
    meta.partial === true
      ? `That run verified the newest ${typeof meta.verifiedCount === "number" ? meta.verifiedCount : "N"} rows only, not the whole chain.`
      : null;
  if (latest.outcome === "error") {
    return {
      evaluated: true,
      observedValue: 1,
      source: AUDIT_CHAIN_SOURCE,
      observedAtUtc: at,
      caveat: "The newest recorded verification found the chain broken. It is reported until a later verification finds it valid.",
    };
  }
  const ageHours = (nowMs - latest.createdAt.getTime()) / HOUR_MS;
  if (ageHours > AUDIT_CHAIN_VERIFICATION_MAX_AGE_HOURS) {
    return {
      evaluated: false,
      source: AUDIT_CHAIN_SOURCE,
      reason: `The newest verification found the chain valid at ${at}, which is more than ${AUDIT_CHAIN_VERIFICATION_MAX_AGE_HOURS} hours ago and is not current evidence. ${needs}`,
    };
  }
  return {
    evaluated: true,
    observedValue: 0,
    source: AUDIT_CHAIN_SOURCE,
    observedAtUtc: at,
    caveat: coverage,
  };
}
