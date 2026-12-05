/**
 * Phase 8 — Enterprise Production Readiness posture rollup (SCOPE F / I / J).
 *
 * Computes a TRUTHFUL, operator-safe posture snapshot from real
 * platform configuration and existing operational services. This is
 * the read-model behind GET /v1/operations/readiness.
 *
 * HONESTY CONTRACT (enforced by phase-8-readiness-posture.test.ts):
 *   * Every field is derived from real env config or an existing
 *     service — never fabricated.
 *   * NO secrets, key material, bucket names, ARNs, or IAM details
 *     appear in the output. Only booleans, bounded modes, provider
 *     labels, day counts, and timestamps.
 *   * Backup posture NEVER claims "configured"/"backed up" as a
 *     positive when it cannot be proven. It is read from the recorded
 *     backup and restore-drill runs (scripts/ops/pg-backup.sh and
 *     pg-restore-drill.sh, run by the compose "backup" profile), so only a
 *     run that happened can move it, and it falls back as its records age.
 *   * We never assert SOC2 / ISO / uptime SLA / "penetration tested".
 *     Those words do not appear here.
 *   * When a value cannot be determined we return null + a reason.
 *
 * Config provenance (file:line proving each value is real):
 *   * objectLock* — process.env.S3_OBJECT_LOCK_{ENABLED,MODE,RETAIN_DAYS}
 *     mirroring services/api/src/storage.ts:174-189 (isObjectLockEnabled /
 *     readObjectLockDefaults) + services/worker/src/config.ts:51-61.
 *   * objectLockStatus — getObjectLockStatus() in
 *     services/api/src/services/operations/object-lock-status.service.ts
 *     (live bucket probe, operator-safe projection).
 *   * signerProvider / keyVersioned — process.env.SIGNER_PROVIDER +
 *     SIGNING_KEY_VERSION, mirroring
 *     services/api/src/config/index.ts:259-277 (signing provider
 *     consistency) + services/api/src/signing/signer.ts:59.
 *   * runtimeReadinessSummary — runReadinessCheck() in
 *     services/api/src/runtime/runtime-readiness.ts:1386.
 *   * schemaDriftSummary — runSchemaValidation() in
 *     services/api/src/runtime/schema-validation.ts:501.
 */

import type { PrismaClient } from "@prisma/client";

import { prisma as defaultPrisma } from "../../db.js";
import { objectLockPolicyFromEnv, readSignerProvider as readSignerProviderValue } from "@proovra/shared-runtime";
import {
  getObjectLockStatus,
  type ObjectLockStatus,
} from "./object-lock-status.service.js";
import {
  runReadinessCheck,
  type ReadinessStatus,
} from "../../runtime/runtime-readiness.js";
import { runSchemaValidation } from "../../runtime/schema-validation.js";
import { currentHealth, type HealthSemantic } from "@proovra/shared";

// -----------------------------------------------------------------------------
// Types — every field is operator-safe (no secrets).
// -----------------------------------------------------------------------------

/**
 * Database backup posture, read from the recorded runs of the repository's
 * backup services (scripts/ops/pg-backup-cycle.sh). `restore_verified` is the
 * only positive, and it requires a backup and an off-host copy inside 48 hours
 * and a restore drill inside 35 days.
 */
export type DatabaseBackupPosture =
  /** Recent backup, off-host copy and restore drill, all recorded. */
  | "restore_verified"
  /** A recorded backup, without a recent off-host copy or restore drill. */
  | "backup_recorded"
  /** The operator names a provider. Its backups cannot be seen from here. */
  | "provider_declared_unverified"
  | "no_backup_recorded"
  | "not_configured";

/**
 * OA-10 / OA-47 — ONE RECORDED FACT, WITH ITS EVIDENCE AND ITS AGE.
 *
 * A row in `platform_backup_records` written by a run that happened. `state`
 * is the shared health vocabulary: `healthy` only while the newest successful
 * record is inside its window, `stale` once it has aged out, `not_measured`
 * when none was ever recorded, `unavailable` when the records could not be
 * read. Nothing here is ever taken from configuration.
 */
export type BackupEvidenceFact = {
  state: HealthSemantic;
  /** The newest SUCCEEDED record of this kind. null when none (or unreadable). */
  recordedAtUtc: string | null;
  /** The freshness rule this fact is judged by. */
  maxAgeHours: number;
  source: "recorded_run";
  /** What a record of this kind proves — and therefore what it does not. */
  proves: string;
  detail: string;
};

/**
 * What the operator DECLARED through configuration. An assertion is shown as
 * an assertion: it never makes a backup verified or a restore tested.
 */
export type BackupConfigurationAssertion = {
  /** DATABASE_BACKUP_PROVIDER label, when declared. */
  provider: string | null;
  /** DATABASE_BACKUP_LAST_VERIFIED_AT, when declared and a valid date. */
  backupLastVerifiedAtUtc: string | null;
  /** DATABASE_RESTORE_TESTED_AT, when declared and a valid date. */
  restoreTestedAtUtc: string | null;
  note: string;
};

export type BackupProviderKnowledge = {
  known: boolean;
  /** A name only. Never a URL, bucket, key or credential. */
  name: string | null;
  /** Where the name comes from. */
  source: "recorded_runs" | "operator_declaration" | "none";
  detail: string;
};

export type DatabaseBackupEvidence = {
  verifiedBackup: BackupEvidenceFact;
  offHostCopy: BackupEvidenceFact;
  restoreDrill: BackupEvidenceFact;
  configurationAssertion: BackupConfigurationAssertion;
  provider: BackupProviderKnowledge;
};

export type BackupPosture = {
  objectLockEnabled: boolean;
  /** GOVERNANCE | COMPLIANCE | null (null when unset / disabled). */
  objectLockMode: "GOVERNANCE" | "COMPLIANCE" | null;
  /** Configured default retention in days, or null when unset. */
  objectLockRetainDays: number | null;
  /** Live bucket probe (operator-safe projection). */
  objectLockStatus: ObjectLockStatus;
  /**
   * Honest DB backup posture. See DatabaseBackupPosture — never a
   * fabricated positive.
   */
  databaseBackup: DatabaseBackupPosture;
  /** Reason string explaining the databaseBackup value. */
  databaseBackupReason: string;
  /**
   * Operator-declared managed-backup provider label (e.g. "Neon PITR",
   * "AWS RDS automated backups"). null when not declared. Read from
   * DATABASE_BACKUP_PROVIDER — a label only, never a URL/secret.
   */
  databaseBackupProvider: string | null;
  /** Link to the operator's backup policy/runbook (DATABASE_BACKUP_POLICY_URL). null when unset. */
  databaseBackupPolicyUrl: string | null;
  /**
   * The newest RECORDED successful backup run, of any age. null = none recorded.
   * Never an env-supplied date (OA-10): the operator's declared dates are in
   * `databaseBackupEvidence.configurationAssertion`.
   */
  databaseBackupLastVerifiedAtUtc: string | null;
  /** The newest RECORDED successful restore drill, of any age. null = none recorded. */
  databaseRestoreTestedAtUtc: string | null;
  /**
   * Honest launch gate. False ONLY when a recorded backup and off-host copy are
   * inside 48 hours AND a recorded restore drill is inside 35 days — the same
   * rule as `databaseBackup === "restore_verified"`. An old record, a missing
   * one, or a date supplied through configuration all leave it true.
   */
  databaseBackupLaunchActionRequired: boolean;
  /** The three recorded facts, the configuration assertion and the provider, kept apart. */
  databaseBackupEvidence: DatabaseBackupEvidence;
  artifactRegeneration: {
    /**
     * Report / verification-package regeneration is available from
     * the existing worker pipeline (the artifacts are deterministic
     * and re-derivable from immutable evidence + manifest). This is a
     * real capability, not a backup.
     */
    reportRegenAvailable: true;
    note: string;
  };
};

export type KeyPosture = {
  /** Normalised provider label. NO key material / ARN. */
  signerProvider: "aws-kms" | "local-pem" | "disabled" | "unknown";
  /** True when SIGNING_KEY_VERSION is set to a usable value. */
  keyVersioned: boolean;
  /** null when it could not be determined + a reason. */
  keyVersionUnknownReason: string | null;
};

export type ResiliencyPosture = {
  runtimeReadinessSummary: {
    status: ReadinessStatus | "UNKNOWN";
    ranAtUtc: string;
    subsystemCount: number;
    degradedSubsystems: ReadonlyArray<string>;
    /** null + reason when the aggregator could not run. */
    unavailableReason: string | null;
  };
  schemaDriftSummary: {
    status: "healthy" | "degraded" | "critical" | "unknown";
    driftFingerprint: string | null;
    failureCount: number;
    checkedCount: number;
    unavailableReason: string | null;
  };
};

/**
 * Multi-instance MFA / login-throttle posture. The throttle now runs on
 * the shared rate limiter (services/api/src/services/rate-limit.ts), which
 * uses Redis when REDIS_URL is configured and an in-memory fallback
 * otherwise. Only the Redis-backed store is safe across multiple API
 * instances — so we report an honest "not production-ready" when running
 * in production WITHOUT a shared store.
 */
export type MfaThrottlePosture = {
  /** Which store the shared rate limiter will use. */
  store: "redis" | "memory";
  /** True when the throttle counter is shared across instances (Redis). */
  shared: boolean;
  /**
   * False when NODE_ENV=production but no shared store is configured —
   * i.e. a multi-instance deployment could multiply the attempt budget.
   */
  productionReady: boolean;
  /** Operator-safe explanation (no secrets, no connection strings). */
  reason: string;
};

export type ReadinessPosture = {
  generatedAtUtc: string;
  backup: BackupPosture;
  keys: KeyPosture;
  resiliency: ResiliencyPosture;
  /** Multi-instance MFA/login throttle posture. */
  mfaThrottle: MfaThrottlePosture;
  /** Truthful, honest caveats. Rendered verbatim in the UI + docs. */
  knownLimitations: ReadonlyArray<string>;
};

// -----------------------------------------------------------------------------
// Honest known-limitations. These are REAL flagged caveats, restated
// honestly. Keep in sync with the tests + runbook docs.
// -----------------------------------------------------------------------------

export const KNOWN_LIMITATIONS: ReadonlyArray<string> = [
  // MFA/login throttling now runs on the shared rate limiter
  // (services/api/src/services/rate-limit.ts). It is multi-instance-safe
  // when REDIS_URL is configured; without it the limiter falls back to a
  // per-instance in-memory store. See mfaThrottle for the live posture.
  "MFA/login attempt throttling runs on the shared rate limiter. It is multi-instance-safe only when a shared store (REDIS_URL) is configured; otherwise it falls back to a per-instance in-memory store. Configure Redis before running more than one API instance in production (see mfaThrottle.productionReady).",
  // OA-47 — this used to say the repository carries no backup scripts. It does
  // (scripts/ops/pg-backup-cycle.sh, pg-backup-offhost.sh, pg-restore-drill-local.sh,
  // run by the compose "backup" services). What remains true is stated instead.
  "Automated database backup, the off-host copy and the restore drill are run by the repository's backup services (scripts/ops, started separately from a deploy). This page reports only the runs they recorded: a backup older than 48 hours or a restore drill older than 35 days no longer counts. The restore drill restores the newest dump into a scratch database and compares table and row counts; it does not replace production. Point-in-time recovery finer than the backup interval relies on the managed database provider and cannot be seen from this process.",
  // Real posture limitation: full DR rehearsal / cross-region failover
  // is not exercised by the application layer.
  "Full disaster-recovery rehearsals and cross-region failover are infrastructure-layer concerns exercised through the hosting provider's tooling — the application layer validates only what it can prove (Object Lock configuration, artifact regeneration, schema/runtime readiness).",
  // Real posture limitation: no third-party certification is asserted.
  "No third-party certification (SOC 2, ISO 27001) or penetration-test pass is asserted by this platform unless a specific attestation has been separately obtained and verified; this surface reports configuration posture only.",
];

// -----------------------------------------------------------------------------
// Helpers — mirror the canonical env readers so posture matches runtime.
// -----------------------------------------------------------------------------

function clean(v: string | null | undefined): string {
  return (v ?? "").trim();
}

/**
 * Read an env var expected to hold an ISO-8601 timestamp. Returns the
 * normalised ISO string when valid, else null (honest "unknown"). Never
 * throws; never fabricates a date.
 */
function readIsoEnv(name: string): string | null {
  const raw = clean(process.env[name]);
  if (!raw) return null;
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString();
}

/** Read a plain env label (provider name / policy URL). null when unset. Never a secret. */
function readLabelEnv(name: string): string | null {
  const raw = clean(process.env[name]);
  return raw.length > 0 ? raw : null;
}

/** Mirrors services/api/src/storage.ts:174 isObjectLockEnabled(). */
function readObjectLockEnabled(): boolean {
  return clean(process.env.S3_OBJECT_LOCK_ENABLED).toLowerCase() === "true";
}

/**
 * The mode every writer actually sends — the one resolver
 * (`objectLockPolicyFromEnv`), not a second reading of the variable.
 */
function readObjectLockMode(): "GOVERNANCE" | "COMPLIANCE" | null {
  const policy = objectLockPolicyFromEnv();
  return policy.enabled ? policy.mode : null;
}

/**
 * The retention every writer actually applies: the eight-year contract,
 * raised (never lowered) by `S3_OBJECT_LOCK_RETAIN_DAYS`.
 */
function readObjectLockRetainDays(): number | null {
  const policy = objectLockPolicyFromEnv();
  return policy.enabled ? policy.platformRetentionDays : null;
}

/**
 * Normalise SIGNER_PROVIDER. Mirrors
 * services/api/src/config/index.ts:259 (default local-pem) and the
 * signer-health provider mapping.
 */
function readSignerProvider():
  | "aws-kms"
  | "local-pem"
  | "disabled"
  | "unknown" {
  return readSignerProviderValue(process.env.SIGNER_PROVIDER);
}

/**
 * The two freshness rules. They decide the posture label AND the launch gate
 * AND each evidence fact, so the three cannot disagree (OA-10).
 */
export const BACKUP_MAX_AGE_HOURS = 48;
export const RESTORE_DRILL_MAX_AGE_HOURS = 35 * 24;

type BackupKind = "DATABASE_BACKUP" | "OFFHOST_COPY" | "RESTORE_DRILL";

type BackupFacts = {
  posture: DatabaseBackupPosture;
  reason: string;
  evidence: Pick<DatabaseBackupEvidence, "verifiedBackup" | "offHostCopy" | "restoreDrill">;
  /** True when at least one successful backup record of any kind was read. */
  anyRecorded: boolean;
};

const FACT_COPY: Record<
  BackupKind,
  { name: string; proves: string; maxAgeHours: number; window: string }
> = {
  DATABASE_BACKUP: {
    name: "database backup",
    maxAgeHours: BACKUP_MAX_AGE_HOURS,
    window: "48 hours",
    proves:
      "A pg_dump of the database completed and its checksum and per-table row counts were recorded. It does not prove the dump can be restored.",
  },
  OFFHOST_COPY: {
    name: "off-host copy",
    maxAgeHours: BACKUP_MAX_AGE_HOURS,
    window: "48 hours",
    proves:
      "The newest dump was uploaded to the off-host target and its checksum matched. It does not prove the copy can be restored.",
  },
  RESTORE_DRILL: {
    name: "restore drill",
    maxAgeHours: RESTORE_DRILL_MAX_AGE_HOURS,
    window: "35 days",
    proves:
      "The newest dump was restored into a scratch database and its table and row counts matched the recorded ones. Production was not replaced; a restore from the off-host copy is a separate, manually run check.",
  },
};

function evidenceFact(
  kind: BackupKind,
  read: { at: Date | null; readable: boolean },
  nowMs: number,
): BackupEvidenceFact {
  const copy = FACT_COPY[kind];
  const base = {
    maxAgeHours: copy.maxAgeHours,
    source: "recorded_run" as const,
    proves: copy.proves,
  };
  if (!read.readable) {
    return {
      ...base,
      state: "unavailable",
      recordedAtUtc: null,
      detail: `The ${copy.name} records could not be read. This is not a statement that none exists.`,
    };
  }
  if (read.at === null) {
    return {
      ...base,
      state: "not_measured",
      recordedAtUtc: null,
      detail: `No successful ${copy.name} is recorded.`,
    };
  }
  const recordedAtUtc = read.at.toISOString();
  const state = currentHealth({
    state: "healthy",
    observedAtUtc: recordedAtUtc,
    maxAgeSeconds: copy.maxAgeHours * 3600,
    nowMs,
  });
  return {
    ...base,
    state,
    recordedAtUtc,
    detail:
      state === "healthy"
        ? `A successful ${copy.name} is recorded inside the ${copy.window} window.`
        : `The newest successful ${copy.name} is older than ${copy.window}, so it no longer counts.`,
  };
}

/**
 * OPS-004 — this returned "managed platform" whenever DATABASE_URL was set, whatever
 * the host was. It now reports what was recorded: only a run that happened can move
 * it. A schedule that stopped falls back as its records age.
 */
async function readDatabaseBackupPosture(prisma: PrismaClient): Promise<BackupFacts> {
  const now = Date.now();
  if (clean(process.env.DATABASE_URL).length === 0) {
    const none = { at: null, readable: true };
    return {
      posture: "not_configured",
      reason:
        "DATABASE_URL is not set; no database is configured for this process, so no backup posture can be reported.",
      evidence: {
        verifiedBackup: evidenceFact("DATABASE_BACKUP", none, now),
        offHostCopy: evidenceFact("OFFHOST_COPY", none, now),
        restoreDrill: evidenceFact("RESTORE_DRILL", none, now),
      },
      anyRecorded: false,
    };
  }
  const last = async (kind: BackupKind): Promise<{ at: Date | null; readable: boolean }> => {
    try {
      const row = await prisma.platformBackupRecord.findFirst({
        where: { kind, outcome: "SUCCEEDED" },
        orderBy: { recordedAtUtc: "desc" },
        select: { recordedAtUtc: true },
      });
      return { at: row?.recordedAtUtc ?? null, readable: true };
    } catch {
      // Unreadable is not "backed up": the posture stays at what is provable.
      return { at: null, readable: false };
    }
  };
  const [backup, offhost, drill] = await Promise.all([
    last("DATABASE_BACKUP"),
    last("OFFHOST_COPY"),
    last("RESTORE_DRILL"),
  ]);
  const evidence = {
    verifiedBackup: evidenceFact("DATABASE_BACKUP", backup, now),
    offHostCopy: evidenceFact("OFFHOST_COPY", offhost, now),
    restoreDrill: evidenceFact("RESTORE_DRILL", drill, now),
  };
  const anyRecorded = backup.at !== null || offhost.at !== null || drill.at !== null;
  const fresh = (f: BackupEvidenceFact) => f.state === "healthy";
  if (fresh(evidence.verifiedBackup) && fresh(evidence.offHostCopy) && fresh(evidence.restoreDrill)) {
    return {
      evidence,
      anyRecorded,
      posture: "restore_verified",
      reason: "A recent database backup, its off-host copy and a restore drill are all recorded.",
    };
  }
  if (backup.at !== null) {
    const missing = [
      fresh(evidence.verifiedBackup) ? null : "a recent backup",
      fresh(evidence.offHostCopy) ? null : "a recent off-host copy",
      fresh(evidence.restoreDrill) ? null : "a recent restore drill",
    ].filter(Boolean);
    return {
      evidence,
      anyRecorded,
      posture: "backup_recorded",
      reason: `A database backup is recorded. Still missing: ${missing.join(", ")}.`,
    };
  }
  const unreadable = backup.readable
    ? ""
    : "The backup records could not be read, so no backup is established. ";
  if (readLabelEnv("DATABASE_BACKUP_PROVIDER")) {
    return {
      evidence,
      anyRecorded,
      posture: "provider_declared_unverified",
      reason: `${unreadable}The operator names a backup provider and no backup is recorded here. Provider backups cannot be seen from this process, so nothing is assumed: verify them with the provider and record the date.`,
    };
  }
  return {
    evidence,
    anyRecorded,
    posture: "no_backup_recorded",
    reason: `${unreadable}No database backup is recorded and no provider is declared. Nothing is assumed: start the backup services or declare the provider.`,
  };
}

// -----------------------------------------------------------------------------
// Sub-computations
// -----------------------------------------------------------------------------

async function computeBackupPosture(prisma: PrismaClient): Promise<BackupPosture> {
  const objectLockStatus = await getObjectLockStatus();
  const db = await readDatabaseBackupPosture(prisma);
  // Operator-declared honest backup metadata (labels/timestamps only).
  const databaseBackupProvider = readLabelEnv("DATABASE_BACKUP_PROVIDER");
  const databaseBackupPolicyUrl = readLabelEnv("DATABASE_BACKUP_POLICY_URL");
  /*
   * OA-10 — RECORDED RUNS ONLY, AND ONLY INSIDE THEIR WINDOWS.
   *
   * These two fields used to fall back to DATABASE_BACKUP_LAST_VERIFIED_AT and
   * DATABASE_RESTORE_TESTED_AT, and the launch gate cleared whenever both were
   * non-null. So two dates typed into the environment — or one backup and one
   * drill recorded a year ago — read "Verified + restore tested", while the
   * 48-hour and 35-day rules only fed the `databaseBackup` label. The gate now
   * IS that label's rule, and the declared dates are reported as what they
   * are: the operator's assertion.
   */
  const databaseBackupLastVerifiedAtUtc = db.evidence.verifiedBackup.recordedAtUtc;
  const databaseRestoreTestedAtUtc = db.evidence.restoreDrill.recordedAtUtc;
  const databaseBackupLaunchActionRequired = db.posture !== "restore_verified";

  const assertedBackupAt = readIsoEnv("DATABASE_BACKUP_LAST_VERIFIED_AT");
  const assertedRestoreAt = readIsoEnv("DATABASE_RESTORE_TESTED_AT");
  const configurationAssertion: BackupConfigurationAssertion = {
    provider: databaseBackupProvider,
    backupLastVerifiedAtUtc: assertedBackupAt,
    restoreTestedAtUtc: assertedRestoreAt,
    note:
      databaseBackupProvider || assertedBackupAt || assertedRestoreAt
        ? "Declared by the operator through configuration. This process cannot see what it describes, so it is shown as a declaration and never counts as a verified backup or a tested restore."
        : "Nothing is declared through configuration.",
  };
  const provider: BackupProviderKnowledge = db.anyRecorded
    ? {
        known: true,
        name: "Repository backup services (pg_dump cycle)",
        source: "recorded_runs",
        detail:
          "Known from the recorded runs, which only the repository's backup services write." +
          (databaseBackupProvider
            ? ` The operator additionally declares: ${databaseBackupProvider}.`
            : ""),
      }
    : databaseBackupProvider
      ? {
          known: true,
          name: databaseBackupProvider,
          source: "operator_declaration",
          detail:
            "Named by the operator (DATABASE_BACKUP_PROVIDER). No run by it is recorded here.",
        }
      : {
          known: false,
          name: null,
          source: "none",
          detail: "Unknown: no backup run is recorded and no provider is declared.",
        };
  return {
    objectLockEnabled: readObjectLockEnabled(),
    objectLockMode: readObjectLockMode(),
    objectLockRetainDays: readObjectLockRetainDays(),
    objectLockStatus,
    databaseBackup: db.posture,
    databaseBackupReason: db.reason,
    databaseBackupProvider,
    databaseBackupPolicyUrl,
    databaseBackupLastVerifiedAtUtc,
    databaseRestoreTestedAtUtc,
    databaseBackupLaunchActionRequired,
    databaseBackupEvidence: { ...db.evidence, configurationAssertion, provider },
    artifactRegeneration: {
      reportRegenAvailable: true,
      note: "Signed reports and verification packages are deterministic artifacts re-derivable from immutable evidence and the stored manifest; they can be regenerated rather than restored from a backup.",
    },
  };
}

function computeKeyPosture(): KeyPosture {
  const signerProvider = readSignerProvider();
  const versionRaw = clean(process.env.SIGNING_KEY_VERSION);
  if (versionRaw.length === 0) {
    return {
      signerProvider,
      keyVersioned: false,
      keyVersionUnknownReason:
        "SIGNING_KEY_VERSION is not set; signing key versioning cannot be confirmed.",
    };
  }
  const parsed = Number.parseInt(versionRaw, 10);
  const versioned = Number.isFinite(parsed) && parsed >= 1;
  return {
    signerProvider,
    keyVersioned: versioned,
    keyVersionUnknownReason: versioned
      ? null
      : "SIGNING_KEY_VERSION is set but is not a positive integer version.",
  };
}

async function computeResiliency(
  prisma: PrismaClient,
): Promise<ResiliencyPosture> {
  // Runtime readiness — reuse the existing aggregator.
  let runtimeReadinessSummary: ResiliencyPosture["runtimeReadinessSummary"];
  try {
    const report = await runReadinessCheck(prisma, null);
    runtimeReadinessSummary = {
      status: report.status,
      ranAtUtc: report.ranAtUtc,
      subsystemCount: report.subsystems.length,
      degradedSubsystems: report.subsystems
        .filter((s) => s.status === "DEGRADED" || s.status === "CRITICAL")
        .map((s) => s.id),
      unavailableReason: null,
    };
  } catch (err) {
    runtimeReadinessSummary = {
      status: "UNKNOWN",
      ranAtUtc: new Date().toISOString(),
      subsystemCount: 0,
      degradedSubsystems: [],
      unavailableReason:
        err instanceof Error
          ? `Runtime readiness aggregator unavailable: ${err.message.slice(0, 160)}`
          : "Runtime readiness aggregator unavailable.",
    };
  }

  // Schema drift — reuse the existing validator.
  let schemaDriftSummary: ResiliencyPosture["schemaDriftSummary"];
  try {
    const report = await runSchemaValidation(prisma);
    schemaDriftSummary = {
      status: report.status,
      driftFingerprint: report.driftFingerprint ?? null,
      failureCount: report.failures.length,
      checkedCount: report.checked,
      unavailableReason: null,
    };
  } catch (err) {
    schemaDriftSummary = {
      status: "unknown",
      driftFingerprint: null,
      failureCount: 0,
      checkedCount: 0,
      unavailableReason:
        err instanceof Error
          ? `Schema validation unavailable: ${err.message.slice(0, 160)}`
          : "Schema validation unavailable.",
    };
  }

  return { runtimeReadinessSummary, schemaDriftSummary };
}

// -----------------------------------------------------------------------------
// Entry
// -----------------------------------------------------------------------------

/**
 * MFA / login-throttle posture. Honest: the throttle uses the shared
 * limiter which is Redis-backed only when REDIS_URL is configured. In
 * production without a shared store the throttle is per-instance and a
 * multi-instance deployment is NOT production-ready for brute-force
 * resistance. We read only whether a shared store is CONFIGURED — never
 * the connection string.
 */
function computeMfaThrottlePosture(): MfaThrottlePosture {
  const hasSharedStore = clean(process.env.REDIS_URL).length > 0;
  const isProduction = clean(process.env.NODE_ENV).toLowerCase() === "production";
  const store: "redis" | "memory" = hasSharedStore ? "redis" : "memory";
  if (hasSharedStore) {
    return {
      store,
      shared: true,
      productionReady: true,
      reason:
        "MFA/login attempt throttling runs on the shared (Redis-backed) rate limiter, so attempt counters are shared across API instances.",
    };
  }
  return {
    store,
    shared: false,
    productionReady: !isProduction,
    reason: isProduction
      ? "REDIS_URL is not configured in production: MFA/login throttling falls back to a per-instance in-memory store. A multi-instance deployment could multiply the attempt budget. Configure a shared (Redis) store before launch."
      : "REDIS_URL is not configured: MFA/login throttling uses the in-memory fallback. This is acceptable for a single-instance dev/test environment.",
  };
}

export async function computeReadinessPosture(
  prisma: PrismaClient = defaultPrisma,
): Promise<ReadinessPosture> {
  const [backup, resiliency] = await Promise.all([
    computeBackupPosture(prisma),
    computeResiliency(prisma),
  ]);
  return {
    generatedAtUtc: new Date().toISOString(),
    backup,
    keys: computeKeyPosture(),
    resiliency,
    mfaThrottle: computeMfaThrottlePosture(),
    knownLimitations: KNOWN_LIMITATIONS,
  };
}
