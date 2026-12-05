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

  const readings: Record<string, AlertRuleReading> = {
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
