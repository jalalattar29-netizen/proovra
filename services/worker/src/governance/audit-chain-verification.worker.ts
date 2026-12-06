/**
 * W4 (PRA-B-07) — THE SCHEDULED FULL ADMIN AUDIT-CHAIN VERIFICATION.
 *
 * The chain was verified only when an operator opened Admin activity, and then
 * mostly over its newest 1,000 rows, so tampering deeper in the chain was
 * detected only by chance. This tick runs the one recorded verifier
 * (`runScheduledAuditChainVerification`, @proovra/shared-runtime) under the
 * worker's cron lock:
 *
 *   - FULL: from the first row to the head snapshotted at the start (the
 *     boundary), in keyset pages with a checkpoint per page; bounded memory,
 *     and a page budget per tick so one tick never monopolises the worker.
 *   - Resumable: an unfinished run (page budget, crash, failed read, lost
 *     lease) continues from its checkpoint with the same boundary.
 *   - Leased twice over: the Redis cron lock keeps replicas from even trying
 *     together, and the run row itself is leased (one leased RUNNING row,
 *     conditional checkpoints), so a replica that lost the cron lock mid-run
 *     cannot write over the one that took it.
 *
 * When a run finishes, the verifier's own audit record is appended — AFTER the
 * run, so outside the boundary it verified.
 */
import { runScheduledAuditChainVerification, type AuditChainVerificationTickResult } from "@proovra/shared-runtime";

import { prisma } from "../db.js";
import { logger } from "../logger.js";
import { appendWorkerAuditLog } from "../platform-audit-append.js";
import { resolveWorkerId } from "../telemetry.js";

function envInt(name: string): number | undefined {
  const raw = Number.parseInt(process.env[name] ?? "", 10);
  return Number.isFinite(raw) && raw > 0 ? raw : undefined;
}

export async function runAuditChainVerificationTick(trigger: string): Promise<AuditChainVerificationTickResult> {
  const everyHours = envInt("AUDIT_CHAIN_VERIFICATION_EVERY_HOURS");
  const result = await runScheduledAuditChainVerification(prisma, {
    holder: resolveWorkerId(),
    pageSize: envInt("AUDIT_CHAIN_VERIFICATION_PAGE_SIZE"),
    maxPagesPerTick: envInt("AUDIT_CHAIN_VERIFICATION_MAX_PAGES_PER_TICK"),
    everyMs: everyHours !== undefined ? everyHours * 3600_000 : undefined,
  });
  if (!result.ran) {
    logger.debug({ trigger, reason: result.reason }, "audit_chain_verification.skipped");
    return result;
  }
  const summary = {
    trigger,
    verificationId: result.verificationId,
    status: result.status,
    rowsVerified: result.rowsVerified,
    paused: result.paused,
    leaseLost: result.leaseLost,
    failure: result.failure,
  };
  if (result.status === "BROKEN") logger.error(summary, "audit_chain_verification.broken");
  else if (result.status === "FAILED" || result.failure) logger.warn(summary, "audit_chain_verification.failed");
  else logger.info(summary, "audit_chain_verification.tick");

  const done = result.finished;
  if (done) {
    // Outside the boundary: the run is already finished and recorded.
    await appendWorkerAuditLog({
      userId: null,
      action: "admin.audit_log_verify",
      category: "platform_integrity",
      severity: done.status === "BROKEN" ? "critical" : "info",
      outcome: done.status === "BROKEN" ? "error" : "success",
      resourceType: "admin_audit",
      serviceActor: "worker:audit-chain-verifier",
      metadata: {
        coverage: "FULL",
        trigger: "scheduled",
        verificationId: done.id,
        valid: done.status === "VALID",
        verifiedCount: done.rowsVerified,
        boundaryHeadId: done.boundaryHeadId,
        boundaryHeadCreatedAt: done.boundaryHeadCreatedAt?.toISOString() ?? null,
        ...(done.status === "BROKEN"
          ? { brokenAt: done.breakRowId, breakPosition: done.breakPosition, breakReason: done.breakReason }
          : {}),
      },
    }).catch((err) => logger.warn({ err, verificationId: done.id }, "audit_chain_verification.audit_append_failed"));
  }
  return result;
}
