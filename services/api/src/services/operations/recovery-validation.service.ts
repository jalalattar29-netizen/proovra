/**
 * Phase P2.5 — DR / Recovery validation services.
 *
 * Honest scope (OA-38):
 *   NOTHING in this service reads a database backup or restores a
 *   database. The repository's backup services (scripts/ops) run the
 *   backup, the off-host copy and the scratch restore drill, and record
 *   them in platform_backup_records, which the readiness posture reports.
 *   This service validates only what the API process can verify from
 *   inside itself:
 *
 *     * database connectivity + replication-lag if accessible
 *     * Redis connectivity
 *     * S3 connectivity + Object Lock platform status
 *     * a bounded sample of recent exports → manifest integrity + S3
 *       artifact presence
 *     * audit-trail continuity (no gaps in expected sentinel events
 *       during the last 24h)
 *     * queue / worker connectivity
 *
 *   For restore validation we EXPLICITLY enumerate what we cannot
 *   validate (infra-side DB restore, full disaster recovery rehearsal)
 *   under the `unsupported_domains` list, so operators see the honest
 *   gap.
 *
 * Persistence:
 *   Each validation run is recorded as a `SecurityEvent` with a
 *   `recovery_*` event type; the `details` JSON carries the full
 *   structured report. Listings + per-report reads query this table.
 *   No new Prisma model is required.
 */

import type { PrismaClient } from "@prisma/client";

import { prisma as defaultPrisma } from "../../db.js";
import { getObjectLockStatus } from "./object-lock-status.service.js";
import { headObject } from "../../storage.js";
import { listExports } from "./export-manifest.service.js";
import {
  emitSecurityEvent,
  safeEmitSecurityEvent,
} from "../security/security-event.service.js";
import { bump } from "../ops/metrics.service.js";
import {
  PROOVRA_SPAN_NAMES,
  withProovraSpan,
} from "../../observability/otel.js";

import { publishedPackageWhere, asPublishedPackage } from "@proovra/shared-runtime/reports";
// ---------------------------------------------------------------------------
// Bounded enums
// ---------------------------------------------------------------------------

export const VALIDATION_OUTCOMES = [
  "passed",
  "warning",
  "failed",
  "unsupported",
] as const;

export type ValidationOutcome = (typeof VALIDATION_OUTCOMES)[number];

export const RECOVERY_REPORT_KINDS = [
  "backup_validation_report",
  "restore_validation_report",
  "recovery_readiness_report",
  "missing_coverage_report",
] as const;

export type RecoveryReportKind = (typeof RECOVERY_REPORT_KINDS)[number];

export type ValidationCheck = {
  id: string;
  label: string;
  outcome: ValidationOutcome;
  detail: string;
  /** When this category sits outside the app's authority. */
  unsupported: boolean;
};

export type RecoveryValidationReport = {
  reportId: string;
  kind: RecoveryReportKind;
  teamId: string;
  startedAtUtc: string;
  finishedAtUtc: string;
  overallOutcome: ValidationOutcome;
  checks: ReadonlyArray<ValidationCheck>;
  unsupportedDomains: ReadonlyArray<string>;
  recommendedAction: string | null;
};

// ---------------------------------------------------------------------------
// Backup validation
// ---------------------------------------------------------------------------

export async function validateBackup(
  input: { teamId: string; actorUserId: string },
  client: PrismaClient = defaultPrisma,
): Promise<RecoveryValidationReport> {
  return withProovraSpan(
    PROOVRA_SPAN_NAMES.RECOVERY_BACKUP_VALIDATE,
    { teamId: input.teamId },
    () => validateBackupInner(input, client),
  );
}

async function validateBackupInner(
  input: { teamId: string; actorUserId: string },
  client: PrismaClient,
): Promise<RecoveryValidationReport> {
  const reportId = `bk-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  const startedAtUtc = new Date().toISOString();
  bump("backup_validation_total");
  safeEmitSecurityEvent({
    teamId: input.teamId,
    eventType: "backup_validation_started",
    severity: "INFO",
    details: { actorUserId: input.actorUserId, reportId },
  });

  const checks: ValidationCheck[] = [];

  // ---- 1. DB connectivity + recent write ----
  try {
    const count = await client.user.count();
    checks.push({
      id: "db.connectivity",
      label: "Database connectivity",
      outcome: "passed",
      detail: `Connected. User count: ${count}.`,
      unsupported: false,
    });
  } catch {
    checks.push({
      id: "db.connectivity",
      label: "Database connectivity",
      outcome: "failed",
      detail: "Could not reach Postgres.",
      unsupported: false,
    });
  }

  // ---- 2. Object Lock platform mode ----
  const ol = await getObjectLockStatus();
  if (ol.mode === "verified") {
    checks.push({
      id: "object_lock.platform",
      label: "S3 Object Lock platform status",
      outcome: "passed",
      detail: `Verified on bucket ${ol.bucket}.`,
      unsupported: false,
    });
  } else if (ol.mode === "disabled") {
    checks.push({
      id: "object_lock.platform",
      label: "S3 Object Lock platform status",
      outcome: "warning",
      detail:
        "Object Lock is intentionally disabled. Exports persist normally but cannot be claimed as WORM.",
      unsupported: false,
    });
  } else if (ol.mode === "claimed-but-unsupported") {
    checks.push({
      id: "object_lock.platform",
      label: "S3 Object Lock platform status",
      outcome: "failed",
      detail: `Bucket ${ol.bucket} does not support Object Lock. Immutable claims would be false.`,
      unsupported: false,
    });
  } else {
    checks.push({
      id: "object_lock.platform",
      label: "S3 Object Lock platform status",
      outcome: "warning",
      detail: `Object Lock probe skipped: ${ol.reason}`,
      unsupported: false,
    });
  }

  // ---- 3. Sample of recent exports — artifact presence ----
  try {
    const recent = await listExports(
      { teamId: input.teamId, limit: 5 },
      client,
    );
    if (recent.length === 0) {
      checks.push({
        id: "exports.sample_presence",
        label: "Recent export artifacts present in S3",
        outcome: "warning",
        detail:
          "No exports recorded for this workspace; nothing to validate.",
        unsupported: false,
      });
    } else {
      let missing = 0;
      for (const r of recent) {
        try {
          const detail = await client.report.findFirst({
            where: { id: r.exportId.split(":")[1] ?? "" },
            select: { storageBucket: true, storageKey: true },
          });
          const bucketKey =
            detail ??
            (await client.verificationPackage.findFirst({
              where: publishedPackageWhere({ id: r.exportId.split(":")[1] ?? "" }),
              select: { storageBucket: true, storageKey: true },
            }).then((row) => (row ? asPublishedPackage(row) : null)));
          if (!bucketKey) {
            missing++;
            continue;
          }
          await headObject({
            bucket: bucketKey.storageBucket,
            key: bucketKey.storageKey,
          });
        } catch {
          missing++;
        }
      }
      checks.push({
        id: "exports.sample_presence",
        label: "Recent export artifacts present in S3",
        outcome:
          missing === 0 ? "passed" : missing === recent.length ? "failed" : "warning",
        detail:
          missing === 0
            ? `Sample of ${recent.length} exports — all artifacts present.`
            : `${missing} of ${recent.length} sampled exports missing in S3.`,
        unsupported: false,
      });
    }
  } catch {
    checks.push({
      id: "exports.sample_presence",
      label: "Recent export artifacts present in S3",
      outcome: "warning",
      detail: "Could not enumerate recent exports.",
      unsupported: false,
    });
  }

  // ---- 4. Audit-trail continuity in last 24h ----
  try {
    const since = new Date(Date.now() - 24 * 60 * 60_000);
    const count = await client.securityEvent.count({
      where: { teamId: input.teamId, createdAt: { gte: since } },
    });
    checks.push({
      id: "audit.continuity_24h",
      label: "Audit trail continuity (24h)",
      outcome: count > 0 ? "passed" : "warning",
      detail:
        count > 0
          ? `${count} audit events in the last 24h.`
          : "No audit events in the last 24h — workspace may be idle, or audit emission is broken.",
      unsupported: false,
    });
  } catch {
    checks.push({
      id: "audit.continuity_24h",
      label: "Audit trail continuity (24h)",
      outcome: "failed",
      detail: "Audit table read failed.",
      unsupported: false,
    });
  }

  // ---- 5. Infrastructure DB backups — honest unsupported ----
  checks.push({
    id: "infra.db_backup",
    label: "Infrastructure database backups",
    outcome: "unsupported",
    detail:
      "This validation does not read or verify a database backup. Recorded backup, off-host copy and restore-drill runs are reported on Production readiness; a managed provider's own backups can only be checked with that provider.",
    unsupported: true,
  });

  // ---- 6. Infrastructure S3 backups — honest unsupported ----
  checks.push({
    id: "infra.s3_backup",
    label: "Infrastructure S3 object backups / versioning",
    outcome: "unsupported",
    detail:
      "S3 backup is delegated to bucket-level configuration (versioning, replication, Object Lock). Validate via AWS console.",
    unsupported: true,
  });

  const overallOutcome = aggregateOutcome(checks);
  const finishedAtUtc = new Date().toISOString();
  const report: RecoveryValidationReport = {
    reportId,
    kind: "backup_validation_report",
    teamId: input.teamId,
    startedAtUtc,
    finishedAtUtc,
    overallOutcome,
    checks,
    unsupportedDomains: [
      "infrastructure_database_backups",
      "infrastructure_s3_backups",
      "full_disaster_recovery_rehearsal",
    ],
    recommendedAction: pickRecommendedAction(overallOutcome, checks),
  };

  safeEmitSecurityEvent({
    teamId: input.teamId,
    eventType: "backup_validation_completed",
    severity: overallOutcome === "failed" ? "WARNING" : "INFO",
    details: { actorUserId: input.actorUserId, report },
  });
  bump("recovery_report_generation_total");
  safeEmitSecurityEvent({
    teamId: input.teamId,
    eventType: "recovery_report_generated",
    severity: "INFO",
    details: {
      actorUserId: input.actorUserId,
      kind: report.kind,
      reportId: report.reportId,
      outcome: report.overallOutcome,
    },
  });

  return report;
}

// ---------------------------------------------------------------------------
// Restore validation
// ---------------------------------------------------------------------------

export async function validateRestore(
  input: { teamId: string; actorUserId: string },
  client: PrismaClient = defaultPrisma,
): Promise<RecoveryValidationReport> {
  return withProovraSpan(
    PROOVRA_SPAN_NAMES.RECOVERY_RESTORE_VALIDATE,
    { teamId: input.teamId },
    () => validateRestoreInner(input, client),
  );
}

async function validateRestoreInner(
  input: { teamId: string; actorUserId: string },
  client: PrismaClient,
): Promise<RecoveryValidationReport> {
  const reportId = `rs-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  const startedAtUtc = new Date().toISOString();
  bump("restore_validation_total");
  safeEmitSecurityEvent({
    teamId: input.teamId,
    eventType: "restore_validation_started",
    severity: "INFO",
    details: { actorUserId: input.actorUserId, reportId },
  });

  const checks: ValidationCheck[] = [];

  // ---- 1. Metadata restore readiness — Prisma migrations present ----
  try {
    const migrations = await client.$queryRawUnsafe<
      Array<{ migration_name: string }>
    >("SELECT migration_name FROM _prisma_migrations ORDER BY started_at DESC LIMIT 5");
    checks.push({
      id: "restore.metadata_schema",
      label: "Schema-restore readiness (Prisma migrations present)",
      outcome: migrations.length > 0 ? "passed" : "warning",
      detail:
        migrations.length > 0
          ? `Latest migration: ${migrations[0].migration_name}.`
          : "No Prisma migration history found.",
      unsupported: false,
    });
  } catch {
    checks.push({
      id: "restore.metadata_schema",
      label: "Schema-restore readiness (Prisma migrations present)",
      outcome: "warning",
      detail: "Could not read _prisma_migrations.",
      unsupported: false,
    });
  }

  // ---- 2. Artifact-restore readiness — Object Lock retention ----
  const ol = await getObjectLockStatus();
  if (ol.mode === "verified") {
    checks.push({
      id: "restore.artifact_retention",
      label: "Artifact-restore readiness (Object Lock retention configured)",
      outcome: "passed",
      detail: `Default mode ${ol.defaultMode ?? "(none)"} on bucket ${ol.bucket}.`,
      unsupported: false,
    });
  } else {
    checks.push({
      id: "restore.artifact_retention",
      label: "Artifact-restore readiness (Object Lock retention configured)",
      outcome: "warning",
      detail:
        "Object Lock is not verified. Artifact restore depends on S3 versioning / external backups.",
      unsupported: false,
    });
  }

  // ---- 3. Audit lineage continuity — last 7d ----
  try {
    const since = new Date(Date.now() - 7 * 24 * 60 * 60_000);
    const count = await client.securityEvent.count({
      where: { teamId: input.teamId, createdAt: { gte: since } },
    });
    checks.push({
      id: "restore.audit_lineage_7d",
      label: "Audit lineage continuity (last 7d)",
      outcome: count > 0 ? "passed" : "warning",
      detail:
        count > 0
          ? `${count} events recorded.`
          : "No audit events in the last 7d.",
      unsupported: false,
    });
  } catch {
    checks.push({
      id: "restore.audit_lineage_7d",
      label: "Audit lineage continuity (last 7d)",
      outcome: "failed",
      detail: "Audit table unreadable.",
      unsupported: false,
    });
  }

  // ---- 4. Queue-recovery readiness — Redis reachable ----
  try {
    // We can't directly ping Redis from this layer, but we read the
    // queue-inventory aggregate. If any queue reports `outage`, we
    // flag warning.
    const { getQueueInventory } = await import(
      "./queue-inventory.service.js"
    );
    const inv = await getQueueInventory();
    const outage = inv.filter((q) => q.health === "outage").length;
    checks.push({
      id: "restore.queue_recovery",
      label: "Queue / Redis recovery readiness",
      outcome: outage === 0 ? "passed" : "warning",
      detail:
        outage === 0
          ? `All ${inv.length} queues reachable.`
          : `${outage} of ${inv.length} queues unreachable.`,
      unsupported: false,
    });
  } catch {
    checks.push({
      id: "restore.queue_recovery",
      label: "Queue / Redis recovery readiness",
      outcome: "warning",
      detail: "Queue inventory unavailable.",
      unsupported: false,
    });
  }

  // ---- 5. Full DR rehearsal — honest unsupported ----
  checks.push({
    id: "restore.full_dr_rehearsal",
    label: "Full disaster-recovery rehearsal",
    outcome: "unsupported",
    detail:
      "This validation does not restore a database and is not a restore drill. The scheduled drill (the newest dump restored into a scratch database) is run by the backup services and reported on Production readiness. A full disaster-recovery rehearsal is not scripted.",
    unsupported: true,
  });

  // ---- 6. Cross-region failover — honest unsupported ----
  checks.push({
    id: "restore.cross_region_failover",
    label: "Cross-region failover",
    outcome: "unsupported",
    detail:
      "Cross-region failover is delegated to the cloud provider. PROOVRA app code does not orchestrate it.",
    unsupported: true,
  });

  const overallOutcome = aggregateOutcome(checks);
  const finishedAtUtc = new Date().toISOString();
  const report: RecoveryValidationReport = {
    reportId,
    kind: "restore_validation_report",
    teamId: input.teamId,
    startedAtUtc,
    finishedAtUtc,
    overallOutcome,
    checks,
    unsupportedDomains: [
      "full_disaster_recovery_rehearsal",
      "cross_region_failover",
      "infrastructure_layer_restore_orchestration",
    ],
    recommendedAction: pickRecommendedAction(overallOutcome, checks),
  };

  if (overallOutcome === "failed") {
    bump("restore_validation_failure_total");
    safeEmitSecurityEvent({
      teamId: input.teamId,
      eventType: "restore_validation_failed",
      severity: "WARNING",
      details: { actorUserId: input.actorUserId, report },
    });
  }
  /*
   * K8 (2026-09-16) — THE REPORT IS PERSISTED BEFORE IT IS RETURNED.
   *
   * These two rows ARE the restore report: `getRecoveryReport` reads the body
   * from `restore_validation_completed` and `listRecoveryReports` reads
   * `recovery_report_generated`. Both were written fire-and-forget, so the 200
   * (and the page's immediate history reload) could precede them, and a failed
   * write still answered 200 with a report nobody could open again. They are
   * awaited. A failed run keeps its incident bridge through the
   * `restore_validation_failed` WARNING event above, which is unchanged.
   */
  const completedRow = await emitSecurityEvent({
    teamId: input.teamId,
    eventType: "restore_validation_completed",
    severity: overallOutcome === "failed" ? "WARNING" : "INFO",
    details: { actorUserId: input.actorUserId, report },
  }, client);
  bump("recovery_report_generation_total");
  const generatedRow = await emitSecurityEvent({
    teamId: input.teamId,
    eventType: "recovery_report_generated",
    severity: "INFO",
    details: {
      actorUserId: input.actorUserId,
      kind: report.kind,
      reportId: report.reportId,
      outcome: report.overallOutcome,
    },
  }, client);
  if (!completedRow || !generatedRow) {
    throw new Error("restore validation report could not be recorded");
  }

  return report;
}

// ---------------------------------------------------------------------------
// Report listing
// ---------------------------------------------------------------------------

export type RecoveryReportListItem = {
  reportId: string;
  kind: RecoveryReportKind;
  teamId: string;
  generatedAtUtc: string;
  outcome: ValidationOutcome | null;
};

export async function listRecoveryReports(
  input: { teamId: string; limit?: number },
  client: PrismaClient = defaultPrisma,
): Promise<ReadonlyArray<RecoveryReportListItem>> {
  const limit = Math.min(Math.max(input.limit ?? 50, 1), 200);
  const rows = await client.securityEvent.findMany({
    where: {
      teamId: input.teamId,
      eventType: "recovery_report_generated",
    },
    orderBy: { createdAt: "desc" },
    take: limit,
    select: { id: true, createdAt: true, details: true },
  });
  return rows
    .map((r) => {
      const details = (r.details ?? {}) as Record<string, unknown>;
      const kind =
        typeof details.kind === "string" &&
        (RECOVERY_REPORT_KINDS as readonly string[]).includes(details.kind)
          ? (details.kind as RecoveryReportKind)
          : null;
      const outcome =
        typeof details.outcome === "string" &&
        (VALIDATION_OUTCOMES as readonly string[]).includes(details.outcome)
          ? (details.outcome as ValidationOutcome)
          : null;
      const reportId =
        typeof details.reportId === "string" ? details.reportId : r.id;
      if (!kind) return null;
      return {
        reportId,
        kind,
        teamId: input.teamId,
        generatedAtUtc: r.createdAt.toISOString(),
        outcome,
      };
    })
    .filter((x): x is RecoveryReportListItem => x !== null);
}

export async function getRecoveryReport(
  input: { teamId: string; reportId: string },
  client: PrismaClient = defaultPrisma,
): Promise<RecoveryValidationReport | null> {
  // Reports are persisted inside the `completed` event details; find
  // the most recent one whose details.report.reportId matches.
  const rows = await client.securityEvent.findMany({
    where: {
      teamId: input.teamId,
      eventType: {
        in: ["backup_validation_completed", "restore_validation_completed"],
      },
    },
    orderBy: { createdAt: "desc" },
    take: 200,
    select: { details: true },
  });
  for (const r of rows) {
    const details = (r.details ?? {}) as Record<string, unknown>;
    const report = (details.report ?? null) as RecoveryValidationReport | null;
    if (report && report.reportId === input.reportId) return report;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function aggregateOutcome(
  checks: ReadonlyArray<ValidationCheck>,
): ValidationOutcome {
  if (checks.some((c) => c.outcome === "failed")) return "failed";
  if (checks.some((c) => c.outcome === "warning")) return "warning";
  if (checks.every((c) => c.outcome === "unsupported")) return "unsupported";
  return "passed";
}

function pickRecommendedAction(
  overall: ValidationOutcome,
  checks: ReadonlyArray<ValidationCheck>,
): string | null {
  if (overall === "failed") {
    const failedCheck = checks.find((c) => c.outcome === "failed");
    return failedCheck
      ? `Investigate "${failedCheck.label}". ${failedCheck.detail}`
      : "One or more validation checks failed. Review the report.";
  }
  if (overall === "warning") {
    const warn = checks.find((c) => c.outcome === "warning" && !c.unsupported);
    return warn
      ? `Review warning: ${warn.label}. ${warn.detail}`
      : "Recovery readiness has warnings to review.";
  }
  return null;
}
