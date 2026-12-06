/**
 * The outage watchdog's production wiring (outage-watchdog.service.ts holds the
 * detectors and the dispatch logic, and is what the tests drive).
 *
 * Reads: worker_leases (getWorkerFleetHealth), BullMQ counts
 * (getQueueInventory), governance_reconciliation_runs and
 * platform_backup_records (Prisma: DATABASE_BACKUP, OFFHOST_COPY, RESTORE_DRILL),
 * statfs of OPS_WATCHDOG_DISK_PATHS (default "/"), and the worker's boot records in the shared
 * Redis (the queue-inventory connection, REDIS_URL). Sends through
 * dispatchOpsAlert. Called by the platform maintenance sweep under its lease.
 */
import { statfs } from "node:fs/promises";

import { prisma } from "../../db.js";
import { randomUUID } from "node:crypto";

import { dispatchOpsAlert } from "../alerts/alert.service.js";
import { pruneAlertDeliveryAttempts, recordAlertDeliveryAttempt } from "../alerts/alert-delivery-log.js";
import { getQueueHandle, getQueueInventory } from "./queue-inventory.service.js";
import { KNOWN_QUEUE_NAMES } from "./queue-replay-safety.service.js";
import { getWorkerFleetHealth } from "./worker-liveness.service.js";
import {
  readDiskUsage,
  readOutageFacts,
  readOutageWatchdogConfig,
  recordWatchdogRun,
  redisWatchdogState,
  runOutageWatchdog,
  type OutageWatchdogSummary,
  type WatchdogRedis,
} from "./outage-watchdog.service.js";

type Logger = {
  warn: (obj: Record<string, unknown>, msg: string) => void;
  info: (obj: Record<string, unknown>, msg: string) => void;
};

async function sharedRedis(): Promise<WatchdogRedis | null> {
  try {
    const name = KNOWN_QUEUE_NAMES[0];
    const q = name ? getQueueHandle(name) : null;
    return q ? ((await q.client) as unknown as WatchdogRedis) : null;
  } catch {
    return null;
  }
}

export async function runOutageWatchdogNow(logger?: Logger): Promise<OutageWatchdogSummary> {
  const config = readOutageWatchdogConfig();
  const redis = await sharedRedis();
  const summary = await runOutageWatchdog({
    config,
    logger,
    dispatch: dispatchOpsAlert,
    // W4 — a recovery notice given up on is a delivery outcome, kept durably.
    onAbandoned: (info) =>
      recordAlertDeliveryAttempt({
        dispatchId: randomUUID(),
        attemptedAt: new Date(),
        attempt: info.attempts,
        notice: "resolved",
        category: String(info.category),
        severity: "INFO",
        fingerprint: `${info.fingerprint}:resolved`.slice(0, 200),
        provider: "watchdog",
        outcome: "ABANDONED",
        httpStatus: null,
        reason: "resolve_retry_limit",
        durationMs: null,
        willRetry: false,
      }),
    ...redisWatchdogState(redis),
    readFacts: () =>
      readOutageFacts({
        prisma: prisma as never,
        redis,
        config,
        readFleet: async () => {
          const h = await getWorkerFleetHealth();
          return {
            state: h.state,
            liveInstances: h.liveInstances,
            lastHeartbeatAgeSeconds: h.lastHeartbeatAgeSeconds,
            reason: h.reason,
          };
        },
        readQueues: async () =>
          (await getQueueInventory()).map((q) => ({
            queueName: q.queueName,
            waiting: q.counts.waiting,
            oldestWaitingAgeMs: q.oldestWaitingAgeMs,
            isWorkQueue: q.role !== "DEAD_LETTER" && q.health !== "disabled" && q.health !== "unconfigured",
            // "unknown" (budget spent) and "outage" (Redis refused the probe) are not measurements.
            readable: q.health !== "unknown" && q.health !== "outage",
          })),
        // The container root ("/" by default) is an overlay on the Docker data
        // disk, which on the production host also holds the backups directory.
        readDisk: () =>
          readDiskUsage(config.diskPaths, async (path) => {
            const s = await statfs(path);
            return { bsize: Number(s.bsize), blocks: Number(s.blocks), bfree: Number(s.bfree), bavail: Number(s.bavail) };
          }),
      }),
  });
  // OA-11 — so the console can tell a watchdog that ran and saw nothing from
  // one that never ran. Bookkeeping only; a failed write is swallowed.
  await recordWatchdogRun(redis, summary);
  await pruneAlertDeliveriesHourly(logger);
  return summary;
}

/**
 * W4 (PRA-B-04) — bounded retention of the delivery record, at most once an
 * hour per process, under the watchdog step's lease. A failure is logged and
 * changes nothing else.
 */
let lastPruneMs = 0;
async function pruneAlertDeliveriesHourly(logger?: Logger): Promise<void> {
  const now = Date.now();
  if (now - lastPruneMs < 60 * 60 * 1000) return;
  lastPruneMs = now;
  try {
    const r = await pruneAlertDeliveryAttempts(prisma);
    if (r.deleted > 0 || r.moreRemaining) logger?.info({ ...r }, "ops_alert_delivery.retention_swept");
  } catch (err) {
    logger?.warn({ err: err instanceof Error ? err.message : String(err) }, "ops_alert_delivery.retention_failed");
  }
}

/** The shared Redis the watchdog state lives in, for the console's read-only view. */
export function watchdogSharedRedis(): Promise<WatchdogRedis | null> {
  return sharedRedis();
}
