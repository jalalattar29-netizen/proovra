/**
 * THE SCHEDULED PLATFORM MAINTENANCE SWEEP.
 *
 * WHY IT EXISTS
 * ---------------------------------------------------------------------------
 * Two cron-secret routes carry recurring platform maintenance:
 *
 *   * `POST /v1/ops/reconcile`         -> `runMasterReconcile` (step-up and
 *     trusted-device TTL expiry, stuck-QUEUED communication cancellation, the
 *     multipart + upload-session reapers, graph reconcile, and the gauges
 *     `/v1/ops/metrics` reports);
 *   * `POST /v1/reliability/reconcile` -> `reconcileUploads` (STALLED /
 *     ABANDONED upload-session transitions and the SIGNED-but-object-missing
 *     REVIEW_REQUIRED flag).
 *
 * Nothing in the deployment called either route: no compose sidecar, no
 * scheduled workflow, and no worker scheduler. Their work ran only when a
 * human remembered to POST them. This sweep runs the SAME functions the routes
 * call, in-process, on the API's existing scheduler (the `setInterval` block in
 * `server.ts` that already drives the Operations and billing sweeps). It is
 * not a second implementation and not an HTTP self-call; the routes stay as
 * the manual trigger.
 *
 * OVERLAP
 * ---------------------------------------------------------------------------
 * Each step runs under the API's existing lease (`withLease`, Redis
 * `SET NX PX` with a per-holder token, falling back to process memory when
 * Redis is unavailable). A tick that finds the lease held skips that step; a
 * second replica, or a slow previous tick in this process, therefore never
 * runs the same step concurrently. The lease is released when the step
 * finishes; its TTL only bounds a holder that died mid-run, so a crash costs
 * at most one TTL of skipped ticks, never the schedule.
 *
 * FAILURE ISOLATION
 * ---------------------------------------------------------------------------
 *   * each step has its own try/catch: a failed master reconcile does not
 *     stop the upload reconcile on the same tick, and vice versa;
 *   * `runPlatformMaintenanceSweepSafe` never rejects, so the interval
 *     callback can never surface an unhandled rejection and the timer keeps
 *     firing; the next tick IS the retry (both steps are idempotent and
 *     bounded per call).
 *
 * REPORT-004 (2026-11-06) — a third step releases records whose first outputs
 * the workspace output policy held, when that policy, re-read live, now allows
 * them (`sweepHeldOutputs`): a bounded page per tick under its own lease, the
 * same single-winner release every trigger uses, and the hold gauges.
 *
 * OA-13 (2026-12-06) — a step records support-access lapses when they happen:
 * an unanswered request past its deadline, an active grant past its window
 * (`sweepExpiredSupportAccess`). Enforcement never waits for it (every reader
 * compares the expiry with the clock); this is what puts the expiry on the
 * platform trail and the customer's trail without anyone opening a list. Each
 * row is claimed by a guarded update, so this step, a second replica and a
 * list read arriving together write one audit row between them.
 */

import type { ReconcileStalledSummary } from "../services/reliability/upload-reconciliation.service.js";
import type { ReconcileSummary } from "../routes/ops.routes.js";
import type { OutputHoldSweepSummary } from "../services/governance/output-hold-release.service.js";
import type { recoverSealedRecordObligations } from "../services/evidence-complete.service.js";
import type { OutageWatchdogSummary } from "../services/operations/outage-watchdog.service.js";

/** PRO-C1Z-01 / PRO-C1-02 — what one sealed-record recovery pass did. */
export type SealedRecordRecoverySummary = Awaited<ReturnType<typeof recoverSealedRecordObligations>>;

/** Default cadence. Matches the 5-minute granularity runMasterReconcile's own
 *  "QUEUED for more than 5 minutes" cancellation is written against. */
export const PLATFORM_MAINTENANCE_INTERVAL_MS = 5 * 60 * 1000;

/** Lease TTL per step: longer than any bounded step, short enough that a
 *  crashed holder frees the step within two ticks. */
export const PLATFORM_MAINTENANCE_LEASE_TTL_MS = 10 * 60 * 1000;

export const OPS_MASTER_RECONCILE_LEASE_KEY = "cron:ops-master-reconcile";
export const RELIABILITY_UPLOAD_RECONCILE_LEASE_KEY =
  "cron:reliability-upload-reconcile";
export const OUTPUT_HOLD_RELEASE_LEASE_KEY = "cron:output-hold-release";
export const SEALED_RECORD_RECOVERY_LEASE_KEY = "cron:sealed-record-recovery";
/** RG-03 (PRO-O1-13) — the key-compromise owner-notice continuation. */
export const KEY_COMPROMISE_NOTICE_LEASE_KEY = "cron:key-compromise-notices";
/** OPS closure (2026-11-21) — the outage watchdog (outage-watchdog.service.ts). */
export const OUTAGE_WATCHDOG_LEASE_KEY = "cron:ops-outage-watchdog";
/** OA-13 — the support-access expiry recorder. */
export const SUPPORT_ACCESS_EXPIRY_LEASE_KEY = "cron:support-access-expiry";
/** Pages of 200 per tick: a backlog (first run after a release) drains over a few ticks. */
export const SUPPORT_ACCESS_EXPIRY_MAX_PAGES = 5;
export type SupportAccessExpirySummary = { recorded: number; owedAuditsSettled?: number };
/**
 * The step itself: bounded pages of the one recorder, strict so a failed read
 * or a failed audit append fails the step (and is captured) instead of reading
 * as "nothing lapsed". Exported so the integration suite drives exactly what
 * the scheduler runs.
 *
 * W5 (PRA-C-03) — then the audit rows support-access containment transitions
 * still owe (a revocation, denial, withdrawal or expiry that committed while an
 * audit sink was failing) are appended. Both halves always run; the first
 * failure fails the step after both were attempted.
 */
export async function recordSupportAccessExpiry(
  sweep: (input: { strict: true }) => Promise<number>,
  settleOwedAudits?: (input: { strict: true }) => Promise<{ settled: number; failed: number }>,
): Promise<SupportAccessExpirySummary> {
  let recorded = 0;
  let firstFailure: unknown = null;
  try {
    for (let page = 0; page < SUPPORT_ACCESS_EXPIRY_MAX_PAGES; page += 1) {
      const n = await sweep({ strict: true });
      recorded += n;
      if (n === 0) break;
    }
  } catch (err) {
    firstFailure = err;
  }
  let owedAuditsSettled: number | undefined;
  if (settleOwedAudits) {
    try {
      owedAuditsSettled = (await settleOwedAudits({ strict: true })).settled;
    } catch (err) {
      firstFailure ??= err;
    }
  }
  if (firstFailure) throw firstFailure;
  return owedAuditsSettled === undefined ? { recorded } : { recorded, owedAuditsSettled };
}
type KeyCompromiseNoticeSweepSummary = { materials: number; noticesWritten: number; deferred: number; failed: number };

export type PlatformMaintenanceStepOutcome<T> =
  | { status: "completed"; summary: T; durationMs: number }
  | { status: "skipped_locked"; durationMs: number }
  /** Shutdown had begun: the step did not start (the next process runs it). */
  | { status: "skipped_shutdown"; durationMs: number }
  | { status: "failed"; error: string; durationMs: number };

export type PlatformMaintenanceSweepResult = {
  trigger: string;
  masterReconcile: PlatformMaintenanceStepOutcome<ReconcileSummary>;
  uploadReconcile: PlatformMaintenanceStepOutcome<ReconcileStalledSummary>;
  /** REPORT-004 — absent when no release sweep is configured (a narrow test). */
  outputHoldRelease?: PlatformMaintenanceStepOutcome<OutputHoldSweepSummary>;
  /** PRO-C1Z-01 — absent when no recovery pass is configured (a narrow test). */
  sealedRecordRecovery?: PlatformMaintenanceStepOutcome<SealedRecordRecoverySummary>;
  keyCompromiseNotices?: PlatformMaintenanceStepOutcome<KeyCompromiseNoticeSweepSummary>;
  /** Absent when OPS_WATCHDOG_ENABLED=false or none is configured (a narrow test). */
  outageWatchdog?: PlatformMaintenanceStepOutcome<OutageWatchdogSummary>;
  /** OA-13 — absent when no recorder is configured (a narrow test). */
  supportAccessExpiry?: PlatformMaintenanceStepOutcome<SupportAccessExpirySummary>;
};

type SweepLogger = {
  info: (obj: Record<string, unknown>, msg: string) => void;
  warn: (obj: Record<string, unknown>, msg: string) => void;
  error: (obj: Record<string, unknown>, msg: string) => void;
};

export type PlatformMaintenanceDeps = {
  runMasterReconcile: () => Promise<ReconcileSummary>;
  reconcileUploads: () => Promise<ReconcileStalledSummary>;
  releaseHeldOutputs?: () => Promise<OutputHoldSweepSummary>;
  recoverSealedRecords?: () => Promise<SealedRecordRecoverySummary>;
  continueKeyCompromiseNotices?: () => Promise<KeyCompromiseNoticeSweepSummary>;
  runOutageWatchdog?: (logger?: SweepLogger) => Promise<OutageWatchdogSummary>;
  recordSupportAccessExpiry?: () => Promise<SupportAccessExpirySummary>;
  withLease: <T>(
    key: string,
    ttlMs: number,
    fn: () => Promise<T>,
    onBusy: () => T | Promise<T>,
  ) => Promise<T>;
  captureException?: (err: unknown, context?: Record<string, unknown>) => void;
  logger?: SweepLogger;
  /**
   * True once the API is shutting down (runtime/background-work.ts). Checked
   * BEFORE each step, so no step starts against a pool about to close; a step
   * already running finishes inside the shutdown drain. On 2026-11-26 four steps
   * of one tick queried a closed pool because nothing asked this.
   */
  shouldStop?: () => boolean;
};

async function defaultDeps(): Promise<PlatformMaintenanceDeps> {
  const [
    { runMasterReconcile },
    { reconcileUploads },
    { withLease },
    { captureException },
    { sweepHeldOutputs },
    { recoverSealedRecordObligations },
    { continueKeyCompromiseNotices },
    { runOutageWatchdogNow },
    { isBackgroundShutdown },
    { sweepExpiredSupportAccess },
    { settleOwedSupportAccessAudits },
  ] = await Promise.all([
    import("../routes/ops.routes.js"),
    import("../services/reliability/upload-reconciliation.service.js"),
    import("../services/rate-limit.js"),
    import("../observability/sentry.js"),
    import("../services/governance/output-hold-release.service.js"),
    import("../services/evidence-complete.service.js"),
    import("../services/operations/signing-key-compromise-owners.service.js"),
    import("../services/operations/outage-watchdog.runtime.js"),
    import("../runtime/background-work.js"),
    import("../services/identity/support-access-request.service.js"),
    import("../services/identity/support-access.service.js"),
  ]);
  return {
    runMasterReconcile,
    reconcileUploads: () => reconcileUploads({}),
    releaseHeldOutputs: () => sweepHeldOutputs(),
    recoverSealedRecords: () => recoverSealedRecordObligations(),
    continueKeyCompromiseNotices: () => continueKeyCompromiseNotices(),
    // OPS closure — on unless OPS_WATCHDOG_ENABLED=false: a detector that has to
    // be switched on is off in exactly the deployment that needed it.
    ...(process.env.OPS_WATCHDOG_ENABLED === "false" ? {} : { runOutageWatchdog: (logger?: SweepLogger) => runOutageWatchdogNow(logger) }),
    recordSupportAccessExpiry: () => recordSupportAccessExpiry(sweepExpiredSupportAccess, settleOwedSupportAccessAudits),
    withLease,
    captureException,
    shouldStop: isBackgroundShutdown,
  };
}

function safeErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.name || "Error";
  return "unknown";
}

async function runStep<T>(
  step: string,
  leaseKey: string,
  fn: () => Promise<T>,
  deps: PlatformMaintenanceDeps,
  trigger: string,
): Promise<PlatformMaintenanceStepOutcome<T>> {
  const startedAt = Date.now();
  if (deps.shouldStop?.()) {
    deps.logger?.info({ step, trigger }, "platform_maintenance.step_skipped_shutdown");
    return { status: "skipped_shutdown", durationMs: 0 };
  }
  try {
    const outcome = await deps.withLease<PlatformMaintenanceStepOutcome<T>>(
      leaseKey,
      PLATFORM_MAINTENANCE_LEASE_TTL_MS,
      async () => ({
        status: "completed",
        summary: await fn(),
        durationMs: Date.now() - startedAt,
      }),
      () => ({ status: "skipped_locked", durationMs: Date.now() - startedAt }),
    );
    if (outcome.status === "completed") {
      deps.logger?.info(
        { step, trigger, durationMs: outcome.durationMs, summary: outcome.summary },
        "platform_maintenance.step_completed",
      );
    } else {
      deps.logger?.info({ step, trigger }, "platform_maintenance.step_skipped_locked");
    }
    return outcome;
  } catch (err) {
    const durationMs = Date.now() - startedAt;
    deps.logger?.error(
      { step, trigger, durationMs, err },
      "platform_maintenance.step_failed",
    );
    try {
      deps.captureException?.(err, { job: "platform_maintenance", step, trigger });
    } catch {
      /* reporting must never fail the sweep */
    }
    return { status: "failed", error: safeErrorMessage(err), durationMs };
  }
}

/** One tick: master reconcile, then upload reconcile, each isolated. */
export async function runPlatformMaintenanceSweep(
  options: { trigger?: "scheduler" | "startup" | "cli" } = {},
  injected?: Partial<PlatformMaintenanceDeps>,
): Promise<PlatformMaintenanceSweepResult> {
  const fullyInjected = Boolean(
    injected?.runMasterReconcile && injected.reconcileUploads && injected.withLease,
  );
  const deps = {
    ...(fullyInjected ? {} : await defaultDeps()),
    ...injected,
  } as PlatformMaintenanceDeps;
  const trigger = options.trigger ?? "scheduler";

  const masterReconcile = await runStep(
    "ops_master_reconcile",
    OPS_MASTER_RECONCILE_LEASE_KEY,
    deps.runMasterReconcile,
    deps,
    trigger,
  );
  const uploadReconcile = await runStep(
    "reliability_upload_reconcile",
    RELIABILITY_UPLOAD_RECONCILE_LEASE_KEY,
    deps.reconcileUploads,
    deps,
    trigger,
  );
  const releaseHeldOutputs = deps.releaseHeldOutputs;
  const outputHoldRelease = releaseHeldOutputs
    ? await runStep("output_hold_release", OUTPUT_HOLD_RELEASE_LEASE_KEY, releaseHeldOutputs, deps, trigger)
    : undefined;
  // The alert: any hold older than the staleness threshold is a warning, with
  // the gauges (output_holds_stale, output_hold_oldest_age_seconds) set by the step.
  if (outputHoldRelease?.status === "completed" && outputHoldRelease.summary.stale > 0) {
    deps.logger?.warn(
      { stale: outputHoldRelease.summary.stale, oldestAgeSeconds: outputHoldRelease.summary.oldestAgeSeconds },
      "output_hold.stale_detected",
    );
  }
  // PRO-C1Z-01 / PRO-C1-02 — what every sealed record is owed after its commit
  // (the once-only fan-out, a storage protection pending repair), re-driven
  // through the existing authorities for records nobody completed again.
  const recoverSealedRecords = deps.recoverSealedRecords;
  const sealedRecordRecovery = recoverSealedRecords
    ? await runStep("sealed_record_recovery", SEALED_RECORD_RECOVERY_LEASE_KEY, recoverSealedRecords, deps, trigger)
    : undefined;
  const continueNotices = deps.continueKeyCompromiseNotices;
  const keyCompromiseNotices = continueNotices
    ? await runStep("key_compromise_notices", KEY_COMPROMISE_NOTICE_LEASE_KEY, continueNotices, deps, trigger)
    : undefined;
  // OA-13 — support-access lapses are put on both trails when they happen.
  // Before the watchdog, which stays last.
  const recordExpiry = deps.recordSupportAccessExpiry;
  const supportAccessExpiry = recordExpiry
    ? await runStep("support_access_expiry", SUPPORT_ACCESS_EXPIRY_LEASE_KEY, recordExpiry, deps, trigger)
    : undefined;
  // OPS closure (2026-11-21) — the outage watchdog: worker refusal, restart
  // loop, no live worker, stalled queues, stopped reconciliation, missing
  // backups, pushed through dispatchOpsAlert. Last, so a slow step above only
  // delays it by one step; its own lease keeps replicas from double-alerting.
  const runWatchdog = deps.runOutageWatchdog;
  const outageWatchdog = runWatchdog
    ? await runStep("ops_outage_watchdog", OUTAGE_WATCHDOG_LEASE_KEY, () => runWatchdog(deps.logger), deps, trigger)
    : undefined;
  return {
    trigger,
    masterReconcile,
    uploadReconcile,
    ...(outputHoldRelease ? { outputHoldRelease } : {}),
    ...(sealedRecordRecovery ? { sealedRecordRecovery } : {}),
    ...(keyCompromiseNotices ? { keyCompromiseNotices } : {}),
    ...(outageWatchdog ? { outageWatchdog } : {}),
    ...(supportAccessExpiry ? { supportAccessExpiry } : {}),
  };
}

/** Never-rejecting wrapper for the interval timer. */
export async function runPlatformMaintenanceSweepSafe(
  options: { trigger?: "scheduler" | "startup" | "cli" } = {},
  injected?: Partial<PlatformMaintenanceDeps>,
): Promise<PlatformMaintenanceSweepResult | null> {
  try {
    return await runPlatformMaintenanceSweep(options, injected);
  } catch (err) {
    try {
      injected?.logger?.error({ err }, "platform_maintenance.sweep_failed");
    } catch {
      /* never rethrow from the timer path */
    }
    return null;
  }
}
