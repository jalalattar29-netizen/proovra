/**
 * PLATFORM CONDITIONS — worker liveness and real queue failures, once each.
 *
 * WHY THIS EXISTS (OPS-001 / OPS-002 / OPS-009 / OPS-022)
 * -------------------------------------------------------
 * Workspace discovery used to invent platform health per tenant: a "queue
 * telemetry sampler delayed" condition measured from Home page loads, a
 * "queue retry storm" counted from re-observed workspace conditions, and one
 * copy of the global worker heartbeat per workspace. Meanwhile a real BullMQ
 * job that exhausted its retries reached no Operations surface at all.
 *
 * This module is the ONE writer of the platform's own conditions. It owns no
 * telemetry and no queue state: it ASKS the existing authorities —
 *
 *   * getWorkerFleetHealth   (worker-liveness.service)  — is a worker alive?
 *   * getQueueInventory / listFailedJobs (queue-inventory.service) — which
 *     queues have jobs that failed after exhausting their retries recently?
 *
 * — and records what they answer as PLATFORM-scoped conditions through the
 * canonical incident authority (`recordIncident({ platform: true })`), with a
 * STABLE fingerprint per fact, closing them through the same canonical
 * source-recovery resolver when the authority reports recovery. An authority
 * that cannot be read changes nothing: no open, no close.
 *
 * The jobs themselves stay in the queue console. A condition points there.
 */

import { prisma } from "../../db.js";
import { QUEUE_RECENT_FAILURE_WINDOW_SECONDS, type IncidentSeverity } from "@proovra/shared";
import { buildConditionMetric } from "@proovra/shared-runtime";

import {
  recordIncident,
  resolveConditionFromSourceRecovery,
  resolveSupersededScopeCopiesFromSourceRecovery,
} from "../observability/incident.service.js";
import type { SourceObservation } from "./operations-source-probes.js";

/** A job that exhausted its retries inside this window keeps a queue failing. */
// OA-45 — one window for "this failure is current", shared with the console.
export const QUEUE_FAILURE_WINDOW_MS = QUEUE_RECENT_FAILURE_WINDOW_SECONDS * 1000;
/** At this many recent final failures on one queue the condition is HIGH. */
export const QUEUE_FAILURE_HIGH_COUNT = 5;

export const WORKER_HEARTBEAT_FINGERPRINT = "platform:worker_heartbeat_stale";
export const BITCOIN_VERIFIER_FINGERPRINT = "platform:bitcoin_verifier_unavailable";
export const UNREFERENCED_PUBLICATIONS_FINGERPRINT = "platform:unreferenced_published_artifacts";

/** A publication this young may still be committing. */
export const UNREFERENCED_PUBLICATION_GRACE_MS = 24 * 60 * 60 * 1000;
/** The condition is about recent failures; older objects are already counted. */
export const UNREFERENCED_PUBLICATION_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * REPORT-006 — PUBLISHED OBJECTS NOTHING REFERENCES. The worker records an intent
 * before every locked publication; an intent no report or package row names was
 * published and never committed. Counts recent ones (the condition) and all of
 * them (for the operator), never touching storage.
 */
export async function observeUnreferencedPublications(
  now: Date,
): Promise<SourceObservation & { recent: number; total: number }> {
  const graceEnd = new Date(now.getTime() - UNREFERENCED_PUBLICATION_GRACE_MS);
  const windowStart = new Date(now.getTime() - UNREFERENCED_PUBLICATION_WINDOW_MS);
  const rows = await prisma.$queryRaw<Array<{ recent: bigint; total: bigint }>>`
    SELECT count(*) FILTER (WHERE i."created_at_utc" >= ${windowStart})::bigint AS "recent",
           count(*)::bigint AS "total"
      FROM "artifact_publication_intents" i
     WHERE i."created_at_utc" < ${graceEnd}
       AND NOT EXISTS (SELECT 1 FROM "reports" r
                        WHERE r."storage_bucket" = i."storage_bucket" AND r."storage_key" = i."storage_key")
       AND NOT EXISTS (SELECT 1 FROM "verification_packages" p
                        WHERE p."storage_bucket" = i."storage_bucket" AND p."storage_key" = i."storage_key")`;
  const recent = Number(rows[0]?.recent ?? 0);
  const total = Number(rows[0]?.total ?? 0);
  return recent > 0
    ? { activity: "ACTIVE", observedAtUtc: now, severity: "WARNING" as IncidentSeverity, recent, total }
    : { activity: "RECOVERED", observedAtUtc: now, recent, total };
}

/** A readiness report older than this no longer describes the verifier. */
export const BITCOIN_VERIFIER_READINESS_FRESH_MS = 20 * 60 * 1000;

/**
 * THE BITCOIN VERIFIER'S READINESS, as the worker last reported it
 * (worker_telemetry_snapshots, kind OTS, workerId `bitcoin-verifier:*`).
 * The worker publishes while live verification is ENABLED, and also while it
 * is DISABLED but ANCHORED records are waiting for chain verification
 * (code BTC_VERIFIER_DISABLED, 2026-10-29 — an attestation nobody can check is
 * a condition, not silence). So:
 *   newest fresh report says ready      → RECOVERED
 *   newest fresh report says not ready  → ACTIVE (bounded code, no secret)
 *   no fresh report                     → RECOVERED: nothing currently claims
 *     the verifier is unavailable (verification is off with nothing waiting, or
 *     the worker itself is down — which `platform.worker_heartbeat_stale` states).
 * Never touches the node or its credentials.
 */
export async function observeBitcoinVerifierReadiness(now: Date): Promise<SourceObservation & { code: string | null }> {
  const row = await prisma.workerTelemetrySnapshot.findFirst({
    where: {
      workerKind: "OTS",
      workerId: { startsWith: "bitcoin-verifier:" },
      heartbeatAtUtc: { gte: new Date(now.getTime() - BITCOIN_VERIFIER_READINESS_FRESH_MS) },
    },
    orderBy: { heartbeatAtUtc: "desc" },
    select: { status: true, lastErrorCode: true, heartbeatAtUtc: true },
  });
  if (!row) return { activity: "RECOVERED", observedAtUtc: now, code: null };
  if (row.status === "HEALTHY") return { activity: "RECOVERED", observedAtUtc: now, code: null };
  const code = typeof row.lastErrorCode === "string" && /^[A-Z0-9_]{1,64}$/.test(row.lastErrorCode) ? row.lastErrorCode : "BTC_VERIFIER_NOT_READY";
  return { activity: "ACTIVE", observedAtUtc: now, severity: "HIGH" as IncidentSeverity, code };
}
const QUEUE_FINGERPRINT_PREFIX = "platform:job_failure:";

export function queueFailureFingerprint(queueName: string): string {
  return `${QUEUE_FINGERPRINT_PREFIX}${queueName}`;
}

export function queueNameFromPlatformFingerprint(fingerprint: string): string | null {
  return fingerprint.startsWith(QUEUE_FINGERPRINT_PREFIX)
    ? fingerprint.slice(QUEUE_FINGERPRINT_PREFIX.length) || null
    : null;
}

/** The canonical worker-fleet verdict, as an observation. */
export async function observeWorkerFleetHeartbeat(now: Date): Promise<SourceObservation> {
  const { getWorkerFleetHealth } = await import("./worker-liveness.service.js");
  const fleet = await getWorkerFleetHealth({ nowMs: now.getTime() });
  const ageSeconds = fleet.lastHeartbeatAgeSeconds ?? null;
  const base = {
    observedAtUtc: now,
    currentValue: ageSeconds === null ? undefined : Math.round(ageSeconds / 60),
    thresholdValue: Math.round(fleet.staleAfterSeconds / 60),
    criticalThresholdValue: Math.round((fleet.staleAfterSeconds * 4) / 60),
    unit: "minutes" as const,
  };
  switch (fleet.state) {
    case "HEALTHY":
      return { ...base, activity: "RECOVERED" };
    case "STALE":
      return {
        ...base,
        activity: "ACTIVE",
        severity:
          ageSeconds !== null && ageSeconds > fleet.staleAfterSeconds * 4
            ? ("CRITICAL" as IncidentSeverity)
            : ("HIGH" as IncidentSeverity),
      };
    // Every instance recorded a clean shutdown: not a fault in itself, and
    // not proof of health either. NOT_MEASURED / UNAVAILABLE: unknown.
    default:
      return { ...base, activity: "UNKNOWN" };
  }
}

/** Final job failures on one queue inside the window, from the queue inventory. */
export async function observeQueueRecentFailures(
  queueName: string | null,
  now: Date,
): Promise<SourceObservation> {
  if (!queueName) return { activity: "NOT_APPLICABLE", observedAtUtc: now };
  const { listFailedJobs } = await import("./queue-inventory.service.js");
  const page = await listFailedJobs(queueName, 50);
  const since = now.getTime() - QUEUE_FAILURE_WINDOW_MS;
  const recent = page.jobs.filter((j) => j.failedAtUtc && Date.parse(j.failedAtUtc) >= since).length;
  return {
    activity: recent > 0 ? "ACTIVE" : "RECOVERED",
    observedAtUtc: now,
    currentValue: recent,
    thresholdValue: 1,
    criticalThresholdValue: QUEUE_FAILURE_HIGH_COUNT,
    unit: "items",
    truncated: page.jobs.length >= page.limit && recent >= page.limit,
    severity: (recent >= QUEUE_FAILURE_HIGH_COUNT ? "HIGH" : "WARNING") as IncidentSeverity,
  };
}

export type PlatformConditionsResult = {
  heartbeat: SourceObservation["activity"];
  queues: Record<string, SourceObservation["activity"]>;
  recorded: number;
  resolved: number;
  /** OA-46 — old per-workspace heartbeat copies closed by this pass's recovery. */
  supersededCopiesResolved?: number;
  /** True when more copies than one tick's bound remain for the next tick. */
  supersededCopiesRemaining?: boolean;
};

/**
 * One pass over the platform's own conditions. Never throws: a failure to
 * read an authority leaves its condition exactly as it was.
 */
export async function reconcilePlatformConditions(
  options: { now?: Date } = {},
): Promise<PlatformConditionsResult> {
  const now = options.now ?? new Date();
  const result: PlatformConditionsResult = { heartbeat: "UNKNOWN", queues: {}, recorded: 0, resolved: 0 };

  // ---- worker liveness -----------------------------------------------------
  try {
    const hb = await observeWorkerFleetHeartbeat(now);
    result.heartbeat = hb.activity;
    if (hb.activity === "ACTIVE") {
      await recordIncident({
        sourceId: "platform.worker_heartbeat_stale",
        teamId: null,
        platform: true,
        category: "WORKER",
        severity: hb.severity ?? "HIGH",
        fingerprint: WORKER_HEARTBEAT_FINGERPRINT,
        message: { code: "ops.platform.worker_heartbeat_stale", params: {} },
        runbookSlug: "worker-heartbeat-stale",
        metric: hb.currentValue === undefined
          ? undefined
          : buildConditionMetric({
              currentValue: hb.currentValue,
              thresholdValue: hb.thresholdValue ?? 0,
              criticalThresholdValue: hb.criticalThresholdValue ?? null,
              unit: "minutes",
              observedAtUtc: now,
              truncated: false,
              affectedEntityType: null,
            }),
      });
      result.recorded += 1;
    } else if (hb.activity === "RECOVERED") {
      const r = await resolveConditionFromSourceRecovery({
        teamId: null,
        platform: true,
        fingerprint: WORKER_HEARTBEAT_FINGERPRINT,
        safeMessage: "A live background worker reported a heartbeat inside its liveness window. Resolved from the worker-fleet liveness authority.",
      });
      if (r.resolved) result.resolved += 1;
      // OA-46 — the per-workspace copies written before worker liveness became
      // ONE platform condition state the same fact, and no other path reaches
      // them: the same recovery observation closes them, bounded per tick.
      const copies = await resolveSupersededScopeCopiesFromSourceRecovery({
        sourceId: "platform.worker_heartbeat_stale",
        now,
        safeMessage:
          "A live background worker reported a heartbeat inside its liveness window. This per-workspace copy of the platform worker-liveness condition is resolved from the same worker-fleet liveness authority.",
      });
      result.resolved += copies.resolved;
      result.supersededCopiesResolved = copies.resolved;
      result.supersededCopiesRemaining = copies.truncated;
    }
  } catch {
    result.heartbeat = "UNKNOWN";
  }

  // ---- Bitcoin verifier (OpenTimestamps chain verification) -----------------
  // Records an operator-facing condition; resolving it never changes any
  // evidence's OpenTimestamps truth.
  try {
    const btc = await observeBitcoinVerifierReadiness(now);
    if (btc.activity === "ACTIVE") {
      await recordIncident({
        sourceId: "platform.bitcoin_verifier_unavailable",
        teamId: null,
        platform: true,
        category: "WORKER",
        severity: btc.severity ?? "HIGH",
        fingerprint: BITCOIN_VERIFIER_FINGERPRINT,
        message: { code: "ops.platform.bitcoin_verifier_unavailable", params: {} },
        runbookSlug: "ots-anchoring",
        metadata: { readinessCode: btc.code },
      });
      result.recorded += 1;
    } else if (btc.activity === "RECOVERED") {
      const r = await resolveConditionFromSourceRecovery({
        teamId: null,
        platform: true,
        fingerprint: BITCOIN_VERIFIER_FINGERPRINT,
        safeMessage:
          "The Bitcoin verifier reported ready (or live Bitcoin verification is no longer enabled). Resolved from the verifier readiness authority; no evidence truth changed.",
      });
      if (r.resolved) result.resolved += 1;
    }
  } catch {
    /* an unreadable authority leaves the condition exactly as it was */
  }

  // ---- published artifacts nothing references (REPORT-006) ------------------
  try {
    const orphans = await observeUnreferencedPublications(now);
    if (orphans.activity === "ACTIVE") {
      await recordIncident({
        sourceId: "platform.unreferenced_published_artifacts",
        teamId: null,
        platform: true,
        category: "STORAGE",
        severity: orphans.severity ?? "WARNING",
        fingerprint: UNREFERENCED_PUBLICATIONS_FINGERPRINT,
        message: { code: "ops.platform.unreferenced_published_artifacts", params: { recent: orphans.recent, total: orphans.total } },
        runbookSlug: "failed-report-generation",
        metadata: { recent: orphans.recent, total: orphans.total },
      });
      result.recorded += 1;
    } else if (orphans.activity === "RECOVERED") {
      const r = await resolveConditionFromSourceRecovery({
        teamId: null,
        platform: true,
        fingerprint: UNREFERENCED_PUBLICATIONS_FINGERPRINT,
        safeMessage:
          "No published report or package went unreferenced in the last week. Resolved from the publication intents; objects published earlier remain under their lock and stay counted by the orphan scan.",
      });
      if (r.resolved) result.resolved += 1;
    }
  } catch {
    /* an unreadable authority leaves the condition exactly as it was */
  }

  // ---- queues --------------------------------------------------------------
  let queueNames: Array<{ name: string; label: string; health: string }> = [];
  try {
    const { getQueueInventory } = await import("./queue-inventory.service.js");
    queueNames = (await getQueueInventory()).map((q) => ({ name: q.queueName, label: q.label, health: q.health }));
  } catch {
    queueNames = [];
  }
  for (const q of queueNames) {
    // An unreachable or unprobed queue is unknown, never healthy.
    if (q.health === "outage" || q.health === "unknown" || q.health === "disabled" || q.health === "unconfigured") {
      result.queues[q.name] = "UNKNOWN";
      continue;
    }
    try {
      const obs = await observeQueueRecentFailures(q.name, now);
      result.queues[q.name] = obs.activity;
      const fingerprint = queueFailureFingerprint(q.name);
      if (obs.activity === "ACTIVE") {
        await recordIncident({
          sourceId: "job.background_failure",
          teamId: null,
          platform: true,
          category: "WORKER",
          severity: obs.severity ?? "WARNING",
          fingerprint,
          message: { code: "ops.job.background_failure", params: { queue: q.label } },
          relatedJobId: q.name,
          runbookSlug: "queue-failed-jobs",
          metric: buildConditionMetric({
            currentValue: obs.currentValue ?? 0,
            thresholdValue: 1,
            criticalThresholdValue: QUEUE_FAILURE_HIGH_COUNT,
            unit: "items",
            observedAtUtc: now,
            truncated: obs.truncated === true,
            affectedEntityType: null,
          }),
        });
        result.recorded += 1;
      } else if (obs.activity === "RECOVERED") {
        const r = await resolveConditionFromSourceRecovery({
          teamId: null,
          platform: true,
          fingerprint,
          safeMessage: `No job on the ${q.label} queue has failed after exhausting its retries within the last hour. Resolved from the queue inventory.`,
        });
        if (r.resolved) result.resolved += 1;
      }
    } catch {
      result.queues[q.name] = "UNKNOWN";
    }
  }
  return result;
}
