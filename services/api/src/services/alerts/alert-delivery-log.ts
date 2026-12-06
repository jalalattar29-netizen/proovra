/**
 * W4 (PRA-B-04, 2026-12-07) — EVERY ALERT DELIVERY ATTEMPT, DURABLY.
 *
 * Delivery outcomes lived only in this process's memory, so a release or a
 * restart erased them and a channel that had started failing before a deploy
 * read as "not measured" after it. Each attempt is now one row in
 * `ops_alert_delivery_attempts`: when, which notice, which attempt of which
 * dispatch, what the receiver answered (a closed reason code and the HTTP
 * status — never the webhook URL, a response body or the payload).
 *
 * The write never delays or fails a dispatch: it is started when the attempt
 * ends and tracked, so a test (or a shutdown) can wait for it, and a failed
 * write is counted, not thrown. Retention is bounded by
 * `pruneAlertDeliveryAttempts`, run by the maintenance sweep's watchdog step.
 */
import type { PrismaClient } from "@prisma/client";

import { prisma as defaultPrisma } from "../../db.js";
import { bump } from "../ops/metrics.service.js";

export type AlertDeliveryOutcome =
  | "ACCEPTED"
  | "REFUSED"
  | "TIMEOUT"
  | "TRANSPORT_ERROR"
  | "RATE_LIMITED"
  | "NO_PROVIDER"
  | "ABANDONED";

export type AlertNotice = "start" | "reminder" | "resolved" | "alert" | "test";

export type AlertDeliveryAttemptRecord = {
  dispatchId: string;
  attemptedAt: Date;
  attempt: number;
  notice: AlertNotice;
  category: string;
  severity: string;
  fingerprint: string;
  provider: string;
  outcome: AlertDeliveryOutcome;
  httpStatus: number | null;
  reason: string | null;
  durationMs: number | null;
  willRetry: boolean;
};

export type AlertDeliveryRecorder = (record: AlertDeliveryAttemptRecord) => Promise<void>;

const prismaRecorder: AlertDeliveryRecorder = async (r) => {
  await defaultPrisma.opsAlertDeliveryAttempt.create({
    data: {
      dispatchId: r.dispatchId,
      attemptedAtUtc: r.attemptedAt,
      attempt: r.attempt,
      notice: r.notice,
      category: r.category.slice(0, 64),
      severity: r.severity.slice(0, 16),
      fingerprint: r.fingerprint.slice(0, 200),
      provider: r.provider.slice(0, 16),
      outcome: r.outcome,
      httpStatus: r.httpStatus,
      reason: r.reason?.slice(0, 80) ?? null,
      durationMs: r.durationMs === null ? null : Math.min(Math.max(0, Math.round(r.durationMs)), 2_147_483_647),
      willRetry: r.willRetry,
    },
  });
};

let recorder: AlertDeliveryRecorder = prismaRecorder;
const pending = new Set<Promise<void>>();

/** Record one attempt without delaying the dispatch. Never throws. */
export function recordAlertDeliveryAttempt(record: AlertDeliveryAttemptRecord): void {
  let p: Promise<void>;
  try {
    p = recorder(record).catch(() => {
      bump("observability_sink_failures_total");
    });
  } catch {
    bump("observability_sink_failures_total");
    return;
  }
  const tracked = p.finally(() => pending.delete(tracked));
  pending.add(tracked);
}

/** Wait for every started write (tests, shutdown). */
export async function flushAlertDeliveryRecords(): Promise<void> {
  while (pending.size > 0) await Promise.allSettled([...pending]);
}

/**
 * Wait for pending delivery-record writes within the shutdown budget.
 * A settled write can have failed; the recorder counts that separately.
 * This is a graceful-shutdown drain, not a crash-recovery guarantee.
 */
export async function drainAlertDeliveryRecords(
  timeoutMs: number,
): Promise<{ drained: boolean; stillPending: number }> {
  if (pending.size === 0) return { drained: true, stillPending: 0 };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      flushAlertDeliveryRecords(),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, Math.max(0, timeoutMs));
      }),
    ]);
    return { drained: pending.size === 0, stillPending: pending.size };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}


/** Test seam: replace the recorder (null restores the database recorder). */
export function setAlertDeliveryRecorderForTests(next: AlertDeliveryRecorder | null): void {
  recorder = next ?? prismaRecorder;
}

/** The closed outcome and HTTP status a dispatch reason code stands for. */
export function classifyDispatchReason(ok: boolean, reason: string | null | undefined): {
  outcome: AlertDeliveryOutcome;
  httpStatus: number | null;
} {
  if (ok) return { outcome: "ACCEPTED", httpStatus: null };
  const r = reason ?? "";
  const http = /(?:^|_)http_(\d{3})$/.exec(r);
  if (http) return { outcome: "REFUSED", httpStatus: Number(http[1]) };
  if (r === "webhook_timeout") return { outcome: "TIMEOUT", httpStatus: null };
  if (r === "webhook_transport_error" || r === "dispatch_exception") return { outcome: "TRANSPORT_ERROR", httpStatus: null };
  if (r === "rate_limited") return { outcome: "RATE_LIMITED", httpStatus: null };
  if (r === "no_provider" || r === "webhook_unconfigured") return { outcome: "NO_PROVIDER", httpStatus: null };
  return { outcome: "REFUSED", httpStatus: null };
}

// ---------------------------------------------------------------------------
// Read side (the owner console) and retention
// ---------------------------------------------------------------------------

export type AlertDeliveryAttemptView = {
  attemptedAtUtc: string;
  notice: string;
  category: string;
  severity: string;
  fingerprint: string;
  attempt: number;
  outcome: AlertDeliveryOutcome;
  httpStatus: number | null;
  reason: string | null;
  willRetry: boolean;
};

export type AlertDeliveryHistory = {
  recent: AlertDeliveryAttemptView[];
  lastAccepted: AlertDeliveryAttemptView | null;
  lastFailed: AlertDeliveryAttemptView | null;
  /** Attempts in the last 24 hours by outcome. */
  last24h: Partial<Record<AlertDeliveryOutcome, number>>;
};

const FAILED_OUTCOMES: AlertDeliveryOutcome[] = ["REFUSED", "TIMEOUT", "TRANSPORT_ERROR", "NO_PROVIDER", "ABANDONED"];

type DeliveryDb = Pick<PrismaClient, "opsAlertDeliveryAttempt">;

function view(row: {
  attemptedAtUtc: Date;
  notice: string;
  category: string;
  severity: string;
  fingerprint: string;
  attempt: number;
  outcome: string;
  httpStatus: number | null;
  reason: string | null;
  willRetry: boolean;
}): AlertDeliveryAttemptView {
  return {
    attemptedAtUtc: row.attemptedAtUtc.toISOString(),
    notice: row.notice,
    category: row.category,
    severity: row.severity,
    fingerprint: row.fingerprint,
    attempt: row.attempt,
    outcome: row.outcome as AlertDeliveryOutcome,
    httpStatus: row.httpStatus,
    reason: row.reason,
    willRetry: row.willRetry,
  };
}

const VIEW_SELECT = {
  attemptedAtUtc: true,
  notice: true,
  category: true,
  severity: true,
  fingerprint: true,
  attempt: true,
  outcome: true,
  httpStatus: true,
  reason: true,
  willRetry: true,
} as const;

export async function readAlertDeliveryHistory(
  db: DeliveryDb = defaultPrisma,
  input: { limit?: number; nowMs?: number } = {},
): Promise<AlertDeliveryHistory> {
  const limit = Math.min(Math.max(input.limit ?? 20, 1), 100);
  const since = new Date((input.nowMs ?? Date.now()) - 24 * 3600_000);
  const [recent, lastAccepted, lastFailed, grouped] = await Promise.all([
    db.opsAlertDeliveryAttempt.findMany({ orderBy: { attemptedAtUtc: "desc" }, take: limit, select: VIEW_SELECT }),
    db.opsAlertDeliveryAttempt.findFirst({
      where: { outcome: "ACCEPTED" },
      orderBy: { attemptedAtUtc: "desc" },
      select: VIEW_SELECT,
    }),
    db.opsAlertDeliveryAttempt.findFirst({
      where: { outcome: { in: FAILED_OUTCOMES } },
      orderBy: { attemptedAtUtc: "desc" },
      select: VIEW_SELECT,
    }),
    db.opsAlertDeliveryAttempt.groupBy({
      by: ["outcome"],
      where: { attemptedAtUtc: { gte: since } },
      _count: { _all: true },
    }),
  ]);
  const last24h: Partial<Record<AlertDeliveryOutcome, number>> = {};
  for (const g of grouped) last24h[g.outcome as AlertDeliveryOutcome] = g._count._all;
  return {
    recent: recent.map(view),
    lastAccepted: lastAccepted ? view(lastAccepted) : null,
    lastFailed: lastFailed ? view(lastFailed) : null,
    last24h,
  };
}

export const ALERT_DELIVERY_RETENTION_DAYS_DEFAULT = 30;

/** OPS_ALERT_DELIVERY_RETENTION_DAYS, bounded to 1..365 (default 30). */
export function alertDeliveryRetentionDays(raw = process.env.OPS_ALERT_DELIVERY_RETENTION_DAYS): number {
  const n = Number(raw ?? "");
  if (!Number.isFinite(n) || n <= 0) return ALERT_DELIVERY_RETENTION_DAYS_DEFAULT;
  return Math.min(Math.max(Math.round(n), 1), 365);
}

/**
 * Delete attempts older than the retention window, in bounded batches (the
 * heartbeat-retention pattern: an age predicate, so an interrupted run leaves
 * the same end state and the next run continues).
 */
export async function pruneAlertDeliveryAttempts(
  db: Pick<PrismaClient, "$executeRaw"> = defaultPrisma,
  input: { retentionDays?: number; batchSize?: number; maxBatches?: number; nowMs?: number } = {},
): Promise<{ deleted: number; moreRemaining: boolean; cutoffUtc: string }> {
  const days = input.retentionDays ?? alertDeliveryRetentionDays();
  const batchSize = Math.min(Math.max(input.batchSize ?? 2000, 1), 20_000);
  const maxBatches = Math.min(Math.max(input.maxBatches ?? 5, 1), 50);
  const cutoff = new Date((input.nowMs ?? Date.now()) - days * 24 * 3600_000);
  let deleted = 0;
  let last = 0;
  for (let i = 0; i < maxBatches; i += 1) {
    last = await db.$executeRaw`
      DELETE FROM ops_alert_delivery_attempts
       WHERE ctid IN (
         SELECT ctid FROM ops_alert_delivery_attempts
          WHERE attempted_at_utc < ${cutoff}
          LIMIT ${batchSize}
       )
    `;
    deleted += last;
    if (last < batchSize) break;
  }
  return { deleted, moreRemaining: last === batchSize, cutoffUtc: cutoff.toISOString() };
}
