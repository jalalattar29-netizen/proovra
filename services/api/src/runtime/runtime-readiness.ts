/**
 * Phase 28-F — Runtime readiness aggregator.
 *
 * Extends the Phase 28-A schema-validation module into a full
 * enterprise-readiness probe across 9 subsystems. Each subsystem
 * check is bounded, never throws, and produces a typed status
 * projection.
 *
 * Subsystems probed:
 *   - schema          (delegates to `runSchemaValidation`)
 *   - migrations      (compares prisma/migrations/ with _prisma_migrations table)
 *   - database        (SELECT 1)
 *   - redis           (env presence + bounded ping — best-effort)
 *   - s3_object_lock  (env presence; cannot verify bucket from this process safely)
 *   - queues          (BullMQ counts via existing health helpers)
 *   - workers         (recent reviewer_reconcile.completed presence)
 *   - metrics         (METRICS_SCRAPE_TOKEN env)
 *   - sentry          (SENTRY_DSN env)
 *   - cron_secrets    (REVIEWER_OPS_CRON_SECRET / INTEGRATION_CRON_SECRET env)
 *
 * Hard rules:
 *   - Never throws. Every error path produces a `DEGRADED` or
 *     `CRITICAL` status with an operator-safe reason.
 *   - Each subsystem check has a hard 2s timeout — slow probes never
 *     stall the aggregator.
 *   - Returns operator-readable remediation hints so the on-call has
 *     a starting point.
 *   - No secret values are surfaced in the output.
 *   - Schema CRITICAL still fails-fast at startup (preserved from
 *     Phase 28-A).
 */

import { developmentSurfacesAllowed } from "@proovra/shared-runtime";
import { decideObjectLockBootstrap, objectLockPostureViolations } from "@proovra/shared";
import type { PrismaClient } from "@prisma/client";
import { prisma as defaultPrisma } from "../db.js";
import { setGauge } from "../services/ops/metrics.service.js";
import { runSchemaValidation, type SchemaValidationReport } from "./schema-validation.js";
import { platformIncidentWhere } from "../services/observability/incident-scope.js";
import { getWorkerFleetHealth } from "../services/operations/worker-liveness.service.js";

// -----------------------------------------------------------------------------
// Types
// -----------------------------------------------------------------------------

export type ReadinessStatus = "HEALTHY" | "DEGRADED" | "CRITICAL" | "UNKNOWN";

export type SubsystemId =
  | "schema"
  | "migrations"
  | "database"
  | "redis"
  | "s3_object_lock"
  | "queues"
  | "workers"
  /**
   * The BullMQ job worker fleet — the process that generates reports and
   * packages, runs OTS upgrades and every other background job. Distinct from
   * `workers`, which (despite its name) measures the API-side reviewer
   * reconcile sweep.
   */
  | "job_worker"
  | "metrics"
  | "dependent_configuration"
  | "sentry"
  | "cron_secrets"
  | "search_indexing"
  | "multipart_storage"
  | "media_intelligence"
  | "investigation_graph";

export type SubsystemReadiness = {
  id: SubsystemId;
  status: ReadinessStatus;
  reasonCode: string;
  /** Operator-readable, bounded. Safe to render in UI. */
  detail: string;
  /** Optional remediation hint. Catalog-bound. */
  remediationHint: string | null;
  /** Per-subsystem bag of safe metadata. NEVER contains secrets. */
  metadata: Record<string, string | number | boolean | null>;
  /**
   * Phase 32.7 — operational domain this subsystem affects. The
   * frontend uses this to scope the RuntimeStatusBanner: a
   * degraded `workers` subsystem only renders the banner on pages
   * that bind to the `reviewer_ops` domain, not on every page.
   *
   * Populated by the readiness rollup; the per-subsystem checker
   * functions don't need to know the domain map. Always present in
   * the response payload; declared optional only so checker
   * functions don't need to be edited individually.
   */
  affectedDomain?: SubsystemAffectedDomain;
};

/**
 * Phase 32.7 — bounded subsystem→domain map for degradation
 * boundaries. The constant is mirrored from the canonical catalog
 * in shared-runtime but re-declared here as a type-level union so
 * the api can compile without forcing every consumer to import
 * shared-runtime at type-check time.
 *
 * Keep in sync with `OPERATIONAL_DOMAINS` in
 * packages/shared-runtime/src/ops/canonical-events.ts. A
 * regression test enforces the mirror.
 */
export type SubsystemAffectedDomain =
  | "core_evidence"
  | "reviewer_ops"
  | "governance_lifecycle"
  | "workflow_engine"
  | "integrations"
  | "identity"
  | "operational_incidents"
  | "search_discovery"
  | "media_intelligence"
  | "platform_telemetry";

/**
 * Phase 32.7 — explicit subsystem→domain assignment. Every entry
 * in `SubsystemId` MUST appear here. This is enforced at the type
 * level (the object literal is typed as `Record<SubsystemId, ...>`)
 * and asserted by a regression test.
 */
const SUBSYSTEM_AFFECTED_DOMAIN: Record<SubsystemId, SubsystemAffectedDomain> = {
  schema: "platform_telemetry",
  migrations: "platform_telemetry",
  database: "core_evidence",
  redis: "platform_telemetry",
  s3_object_lock: "core_evidence",
  queues: "operational_incidents",
  workers: "reviewer_ops",
  job_worker: "core_evidence",
  metrics: "platform_telemetry",
  dependent_configuration: "platform_telemetry",
  sentry: "platform_telemetry",
  cron_secrets: "platform_telemetry",
  search_indexing: "search_discovery",
  multipart_storage: "core_evidence",
  media_intelligence: "media_intelligence",
  investigation_graph: "media_intelligence",
};

export type RuntimeReadinessReport = {
  status: ReadinessStatus;
  ranAtUtc: string;
  durationMs: number;
  requestId: string | null;
  subsystems: ReadonlyArray<SubsystemReadiness>;
};

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

const CHECK_TIMEOUT_MS = 2_000;

async function withTimeout<T>(
  promise: Promise<T>,
  fallback: T,
  timeoutMs = CHECK_TIMEOUT_MS,
): Promise<T> {
  let timer: NodeJS.Timeout | null = null;
  // OA-12 — when the deadline wins, the losing promise is abandoned. If it
  // later rejects (a client disconnected in the caller's `finally`), that must
  // not surface as an unhandled rejection in the API process. The work is
  // adopted ONCE into a native promise first, so a lazy thenable (a Prisma
  // query runs when it is first awaited) is started exactly once.
  const work = Promise.resolve(promise);
  work.catch(() => undefined);
  const timeoutPromise = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), timeoutMs);
  });
  try {
    return await Promise.race([work, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * OA-12 — A PROBE THAT TIMED OUT DID NOT SUCCEED.
 *
 * `withTimeout(promise, fallback)` RESOLVES with the fallback, which is right
 * when the fallback is itself the "did not answer" value the caller inspects.
 * It is wrong for a command whose resolved value is ignored: `await
 * withTimeout(client.ping(), null, 1000)` continues after a second whether or
 * not Redis answered, and the code after it reported "Redis reachable". A Redis
 * that accepts the connection and then never replies (a paused container, a
 * saturated instance) therefore read HEALTHY.
 *
 * This variant REJECTS, so the caller's failure arm runs.
 */
class ProbeDeadlineExceeded extends Error {
  constructor(operation: string, ms: number) {
    super(`${operation} did not answer within ${ms}ms`);
    this.name = "ProbeDeadlineExceeded";
  }
}

async function withDeadlineOrThrow<T>(
  operation: string,
  promise: Promise<T>,
  timeoutMs: number,
): Promise<T> {
  let timer: NodeJS.Timeout | null = null;
  // The losing promise may reject later (the client is disconnected in the
  // caller's `finally`); it must not become an unhandled rejection.
  const work = Promise.resolve(promise);
  work.catch(() => undefined);
  try {
    return await Promise.race([
      work,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new ProbeDeadlineExceeded(operation, timeoutMs)),
          timeoutMs,
        );
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** The trimmed length of an environment value — never the value itself. */
function envLength(name: string): number {
  return (process.env[name] ?? "").trim().length;
}

function envPresent(name: string): boolean {
  const v = process.env[name];
  return typeof v === "string" && v.trim().length > 0;
}

function rollUpStatus(
  subsystems: ReadonlyArray<SubsystemReadiness>,
): ReadinessStatus {
  if (subsystems.some((s) => s.status === "CRITICAL")) return "CRITICAL";
  if (subsystems.some((s) => s.status === "DEGRADED")) return "DEGRADED";
  if (subsystems.every((s) => s.status === "HEALTHY")) return "HEALTHY";
  return "UNKNOWN";
}

// -----------------------------------------------------------------------------
// The tenant projection: what a user can DO, not which subsystem is red.
// -----------------------------------------------------------------------------

/**
 * THE FOUR THINGS A TENANT CAN BE PREVENTED FROM DOING.
 *
 * The readiness report describes the platform: fourteen-odd subsystems,
 * including configuration posture (Object Lock), observability (Sentry,
 * metrics), operator plumbing (cron secrets, migrations) and the reviewer
 * reconcile sweep. Rolling all of that into one tenant "DEGRADED" is how an
 * ordinary evidence page came to announce that its data "may be partial or
 * stale" because a deployment ran without a Sentry DSN.
 *
 * A tenant is told only about capabilities, each derived from the checks that
 * genuinely decide whether it works. Everything else stays in the platform
 * report, behind platform authorization.
 */
export const TENANT_CAPABILITIES = [
  "uploads",
  "artifactGeneration",
  "downloads",
  "search",
  /**
   * Reviewer SLA tracking and escalation — the reconcile sweep. Read ONLY by
   * reviewer surfaces, and deliberately outside the legacy `status` rollup:
   * a stale sweep delays SLA breach detection, it does not stop anybody
   * uploading, generating or downloading.
   */
  "reviewAutomation",
] as const;
export type TenantCapability = (typeof TENANT_CAPABILITIES)[number];

/** The capabilities every user depends on; the legacy `status` rolls up these. */
export const CORE_TENANT_CAPABILITIES: ReadonlyArray<TenantCapability> = [
  "uploads",
  "artifactGeneration",
  "downloads",
  "search",
];

/** HEALTHY · DEGRADED (slow / delayed) · UNAVAILABLE (not working) · UNKNOWN (not measured). */
export type TenantCapabilityStatus = "HEALTHY" | "DEGRADED" | "UNAVAILABLE" | "UNKNOWN";

/**
 * A dependency, and the reason codes of that check which describe POSTURE
 * rather than function for this capability.
 */
type CapabilityDependency = {
  id: SubsystemId;
  /** Reason codes that do not affect this capability (posture, cleanup, …). */
  ignoreReasons?: ReadonlyArray<string>;
};

/**
 * Object storage. `s3_env_missing` (CRITICAL) means storage cannot work;
 * `object_lock_disabled` is a retention / compliance POSTURE — reads and writes
 * work — and stays visible on the platform-admin readiness and posture
 * surfaces, where a security operator can act on it.
 */
const STORAGE: CapabilityDependency = {
  id: "s3_object_lock",
  ignoreReasons: ["object_lock_disabled"],
};
/** Upload-session storage. The abort backlog is housekeeping, not an outage. */
const MULTIPART: CapabilityDependency = {
  id: "multipart_storage",
  ignoreReasons: ["abort_backlog_high"],
};

export const TENANT_CAPABILITY_DEPENDENCIES: Readonly<
  Record<TenantCapability, ReadonlyArray<CapabilityDependency>>
> = {
  uploads: [{ id: "database" }, { id: "schema" }, STORAGE, MULTIPART],
  downloads: [{ id: "database" }, { id: "schema" }, STORAGE, MULTIPART],
  // Generation is a queued job: Redis carries it, the job worker runs it, and
  // `queues` reports declared PLATFORM-scope worker incidents.
  artifactGeneration: [
    { id: "database" },
    { id: "schema" },
    STORAGE,
    { id: "redis" },
    { id: "job_worker" },
    { id: "queues" },
  ],
  // Index lag makes search results late. It says nothing about the records
  // themselves or their downloads.
  search: [{ id: "database" }, { id: "search_indexing" }],
  // The API-side reviewer reconcile sweep (readiness id `workers`).
  reviewAutomation: [{ id: "database" }, { id: "workers" }],
};

/**
 * Never tenant-facing on their own. Named so a test can pin that none of them
 * appears in any capability's dependencies.
 */
export const OPERATOR_ONLY_SUBSYSTEMS: ReadonlySet<SubsystemId> = new Set<SubsystemId>([
  "sentry",
  "metrics",
  "dependent_configuration",
  "cron_secrets",
  "migrations",
  "media_intelligence",
  "investigation_graph",
]);

function capabilityStatusOf(
  capability: TenantCapability,
  subsystems: ReadonlyArray<SubsystemReadiness>,
): TenantCapabilityStatus {
  let unavailable = false;
  let degraded = false;
  let unknown = false;
  for (const dep of TENANT_CAPABILITY_DEPENDENCIES[capability]) {
    const s = subsystems.find((x) => x.id === dep.id);
    // A dependency the report did not carry was not measured.
    if (!s) {
      unknown = true;
      continue;
    }
    if (s.status === "HEALTHY") continue;
    if (dep.ignoreReasons?.includes(s.reasonCode)) continue;
    if (s.status === "CRITICAL") unavailable = true;
    else if (s.status === "DEGRADED") degraded = true;
    else unknown = true;
  }
  // A confirmed failure outranks not knowing; not knowing is never HEALTHY.
  if (unavailable) return "UNAVAILABLE";
  if (degraded) return "DEGRADED";
  if (unknown) return "UNKNOWN";
  return "HEALTHY";
}

/** The legacy three-value field the tenant route has always answered. */
export type TenantRuntimeStatus = "HEALTHY" | "DEGRADED" | "UNAVAILABLE";

export type TenantRuntimeProjection = {
  /**
   * Backward-compatible rollup OF THE CORE CAPABILITIES (not of the platform
   * report): HEALTHY when every capability is; DEGRADED when any is degraded
   * or unavailable; UNAVAILABLE when none failed but one could not be
   * measured — "we could not measure", which clients already render as
   * unknown.
   */
  status: TenantRuntimeStatus;
  capabilities: Record<TenantCapability, TenantCapabilityStatus>;
  /** When the underlying readiness was measured (ISO). */
  checkedAt: string;
};

export function projectTenantCapabilities(
  report: Pick<RuntimeReadinessReport, "subsystems" | "ranAtUtc">,
): TenantRuntimeProjection {
  const capabilities = Object.fromEntries(
    TENANT_CAPABILITIES.map((c) => [c, capabilityStatusOf(c, report.subsystems)]),
  ) as Record<TenantCapability, TenantCapabilityStatus>;
  const values = CORE_TENANT_CAPABILITIES.map((c) => capabilities[c]);
  const status: TenantRuntimeStatus = values.some(
    (v) => v === "DEGRADED" || v === "UNAVAILABLE",
  )
    ? "DEGRADED"
    : values.some((v) => v === "UNKNOWN")
      ? "UNAVAILABLE"
      : "HEALTHY";
  return { status, capabilities, checkedAt: report.ranAtUtc };
}

/** Every capability unmeasured: the answer when readiness itself failed. */
export function unmeasuredTenantProjection(nowIso: string): TenantRuntimeProjection {
  return {
    status: "UNAVAILABLE",
    capabilities: Object.fromEntries(
      TENANT_CAPABILITIES.map((c) => [c, "UNKNOWN"]),
    ) as Record<TenantCapability, TenantCapabilityStatus>,
    checkedAt: nowIso,
  };
}

/**
 * THE CACHE.
 *
 * Every mounted client polls this route (60s), and each uncached call ran the
 * full readiness aggregator — fourteen probes including a Redis connect and a
 * schema validation — per user, per page.
 *
 * The projection is CALLER-INDEPENDENT by construction: every input is a
 * platform fact (probes, the worker heartbeat, PLATFORM-scope incidents), and
 * no workspace-scoped row is read. One process-wide entry is therefore correct
 * and cannot carry one tenant's information to another. Authentication is not
 * cached; the route still runs `requireAuth` on every request.
 *
 * Freshness: a successful projection is reused for 30s. A failed readiness
 * run is cached as "unmeasured" for only 5s, so recovery is seen quickly and a
 * failing aggregator is not hammered. Concurrent misses share one run.
 */
export const TENANT_RUNTIME_CACHE_TTL_MS = 30_000;
export const TENANT_RUNTIME_FAILURE_TTL_MS = 5_000;

let tenantCache: { value: TenantRuntimeProjection; expiresAt: number } | null = null;
let tenantInFlight: Promise<TenantRuntimeProjection> | null = null;

export async function getTenantRuntimeProjection(
  run: () => Promise<Pick<RuntimeReadinessReport, "subsystems" | "ranAtUtc">> = () =>
    runReadinessCheck(defaultPrisma, null),
  nowMs: () => number = Date.now,
): Promise<TenantRuntimeProjection> {
  if (tenantCache && tenantCache.expiresAt > nowMs()) return tenantCache.value;
  if (tenantInFlight) return tenantInFlight;
  tenantInFlight = (async () => {
    try {
      const value = projectTenantCapabilities(await run());
      tenantCache = { value, expiresAt: nowMs() + TENANT_RUNTIME_CACHE_TTL_MS };
      return value;
    } catch {
      const value = unmeasuredTenantProjection(new Date(nowMs()).toISOString());
      tenantCache = { value, expiresAt: nowMs() + TENANT_RUNTIME_FAILURE_TTL_MS };
      return value;
    } finally {
      tenantInFlight = null;
    }
  })();
  return tenantInFlight;
}

/** Tests only. */
export function resetTenantRuntimeCacheForTests(): void {
  tenantCache = null;
  tenantInFlight = null;
}

// -----------------------------------------------------------------------------
// Per-subsystem checks
// -----------------------------------------------------------------------------

async function checkSchema(prisma: PrismaClient): Promise<SubsystemReadiness> {
  try {
    const report: SchemaValidationReport = await withTimeout(
      runSchemaValidation(prisma),
      // Fallback on timeout: UNKNOWN.
      {
        status: "degraded",
        ranAtUtc: new Date().toISOString(),
        durationMs: CHECK_TIMEOUT_MS,
        checked: 0,
        driftFingerprint: "timeout",
        failures: [],
        subsystems: [],
      } as SchemaValidationReport,
    );
    if (report.driftFingerprint === "timeout") {
      return {
        id: "schema",
        status: "UNKNOWN",
        reasonCode: "schema_check_timeout",
        detail: "Schema validation did not complete within the readiness budget.",
        remediationHint: "Re-run /admin/runtime/schema-status manually.",
        metadata: {},
      };
    }
    const status: ReadinessStatus =
      report.status === "healthy"
        ? "HEALTHY"
        : report.status === "degraded"
          ? "DEGRADED"
          : "CRITICAL";
    return {
      id: "schema",
      status,
      reasonCode:
        report.status === "healthy"
          ? "ok"
          : `drift_${report.driftFingerprint}`,
      detail:
        report.status === "healthy"
          ? "All expected schema objects present."
          : `${report.failures.length} of ${report.checked} expected schema objects missing.`,
      remediationHint:
        report.status === "healthy"
          ? null
          : "Inspect /admin/runtime/schema-status for the per-object list and apply the production-drift-fix SQL patch.",
      metadata: {
        checked: report.checked,
        failures: report.failures.length,
        driftFingerprint: report.driftFingerprint,
      },
    };
  } catch (err) {
    return {
      id: "schema",
      status: "CRITICAL",
      reasonCode: "schema_check_error",
      detail:
        err instanceof Error
          ? err.message.slice(0, 200)
          : "schema check threw unexpectedly",
      remediationHint:
        "Schema introspection is unavailable. Verify DB connectivity and Prisma client health.",
      metadata: {},
    };
  }
}

async function checkMigrations(
  prisma: PrismaClient,
): Promise<SubsystemReadiness> {
  try {
    const rows = await withTimeout(
      prisma.$queryRawUnsafe<
        Array<{
          migration_name: string;
          finished_at: Date | null;
          rolled_back_at: Date | null;
          started_at: Date;
        }>
      >(
        `SELECT migration_name, finished_at, rolled_back_at, started_at
         FROM "_prisma_migrations"
         ORDER BY started_at DESC
         LIMIT 500`,
      ),
      [],
    );
    if (rows.length === 0) {
      return {
        id: "migrations",
        status: "DEGRADED",
        reasonCode: "no_migration_history",
        detail:
          "Prisma migrations history table is empty or unreachable. " +
          "Cannot detect drift.",
        remediationHint:
          "Confirm DB connectivity and that `prisma migrate deploy` has been run at least once.",
        metadata: {},
      };
    }

    // Phase 32.6.5 — stale-rolled-back false positive repair.
    //
    // Before this change, the check counted EVERY row where
    // `rolled_back_at != NULL` and treated any such row as currently
    // rolled back. Prisma's `migrate resolve --rolled-back` followed
    // by `migrate deploy` leaves the OLD row in place (with
    // `rolled_back_at` set) and inserts a fresh row for the same
    // `migration_name` with `finished_at` set. The historical row
    // was being counted as "currently rolled back" even though the
    // migration has since been successfully re-applied.
    //
    // Correct interpretation: take the MOST RECENT row per
    // `migration_name` (by `started_at`). Only that row reflects the
    // current state of the migration. Historical rows are kept by
    // Prisma for audit but do not represent live drift.
    //
    // `prisma migrate status` uses the same per-name latest-wins
    // interpretation; this brings the readiness check into agreement.
    const latestPerMigration = new Map<
      string,
      {
        migration_name: string;
        finished_at: Date | null;
        rolled_back_at: Date | null;
        started_at: Date;
      }
    >();
    for (const row of rows) {
      // rows are already ordered by started_at DESC, so the first row
      // we see for a given migration_name is the most recent.
      if (!latestPerMigration.has(row.migration_name)) {
        latestPerMigration.set(row.migration_name, row);
      }
    }
    const liveRows = Array.from(latestPerMigration.values());

    const failed = liveRows.filter((r) => r.rolled_back_at != null).length;
    const pending = liveRows.filter(
      (r) => r.finished_at == null && r.rolled_back_at == null,
    ).length;
    const applied = liveRows.filter(
      (r) => r.finished_at != null && r.rolled_back_at == null,
    ).length;

    // The newest "live" row (post-dedup) by started_at — this is what
    // `latest` should reflect, NOT the newest row in the raw table
    // (which could be a stale rolled-back historical artifact).
    const latestLive = liveRows.reduce<typeof liveRows[number] | null>(
      (acc, r) =>
        acc == null || r.started_at.getTime() > acc.started_at.getTime()
          ? r
          : acc,
      null,
    );

    if (failed > 0) {
      return {
        id: "migrations",
        status: "CRITICAL",
        reasonCode: "migration_rolled_back",
        detail: `${failed} migration(s) are currently rolled back. DB schema may be inconsistent.`,
        remediationHint:
          "Investigate the most recent rolled-back migration. Resolve manually via `prisma migrate resolve --rolled-back <name>` then re-run `prisma migrate deploy`.",
        metadata: {
          failed,
          pending,
          applied,
          totalLive: liveRows.length,
          latest: latestLive?.migration_name ?? "",
        },
      };
    }
    if (pending > 0) {
      return {
        id: "migrations",
        status: "DEGRADED",
        reasonCode: "migration_pending",
        detail: `${pending} migration(s) still pending. DB schema may be partial.`,
        remediationHint:
          "Run `prisma migrate deploy` or mark applied via `prisma migrate resolve --applied <name>` after manual SQL.",
        metadata: {
          pending,
          applied,
          totalLive: liveRows.length,
          latest: latestLive?.migration_name ?? "",
        },
      };
    }
    return {
      id: "migrations",
      status: "HEALTHY",
      reasonCode: "ok",
      detail: `${applied} migration(s) recorded; latest applied successfully.`,
      remediationHint: null,
      metadata: {
        applied,
        totalLive: liveRows.length,
        totalRowsScanned: rows.length,
        latest: latestLive?.migration_name ?? "",
      },
    };
  } catch (err) {
    return {
      id: "migrations",
      status: "DEGRADED",
      reasonCode: "migrations_query_failed",
      detail:
        err instanceof Error
          ? err.message.slice(0, 200)
          : "Could not query _prisma_migrations.",
      remediationHint:
        "Confirm the prisma migrations table exists. If you ran the database from a snapshot, restore the migrations history.",
      metadata: {},
    };
  }
}

async function checkDatabase(prisma: PrismaClient): Promise<SubsystemReadiness> {
  try {
    await withTimeout(
      prisma.$queryRawUnsafe<{ ok: number }[]>(`SELECT 1 AS ok`),
      [],
    );
    return {
      id: "database",
      status: "HEALTHY",
      reasonCode: "ok",
      detail: "Database reachable.",
      remediationHint: null,
      metadata: {},
    };
  } catch (err) {
    return {
      id: "database",
      status: "CRITICAL",
      reasonCode: "database_unreachable",
      detail:
        err instanceof Error
          ? err.message.slice(0, 200)
          : "Database query failed",
      remediationHint:
        "Database is unreachable. Verify connection string + network policy.",
      metadata: {},
    };
  }
}

// Phase 32.6.1 — live Redis ping with a one-shot, bounded-timeout
// client. The previous implementation only checked env presence,
// which reported HEALTHY even during a 30s outage. This new probe
// distinguishes:
//   * REDIS_URL not set → DEGRADED
//   * REDIS_URL set + ping succeeds within 1s → HEALTHY
//   * REDIS_URL set + ping times out / errors → CRITICAL
//
// The probe creates a SHORT-LIVED client, pings, then quits. We
// do NOT share the worker's persistent connection because:
//   1. The api process doesn't import worker code (Phase 31.22 boundary).
//   2. A long-lived shared client in the api would compete with the
//      worker's connection pool.
//   3. The ping client is configured for fast failure (connectTimeout
//      500ms, maxRetriesPerRequest 0) — no point retrying for a
//      health check.
export async function checkRedis(): Promise<SubsystemReadiness> {
  if (!envPresent("REDIS_URL")) {
    return {
      id: "redis",
      status: "DEGRADED",
      reasonCode: "redis_not_configured",
      detail: "REDIS_URL is not set. BullMQ queues will not function.",
      remediationHint: "Set REDIS_URL in the api environment.",
      metadata: { configured: false },
    };
  }
  let pingClient: import("ioredis").default | null = null;
  const startedAt = Date.now();
  try {
    const { default: IORedis } = await import("ioredis");
    // Phase 32.7.3 — Redis readiness probe redesign.
    //
    // The previous combination
    //   { lazyConnect: true, enableOfflineQueue: false }
    // is a known ioredis antipattern for one-shot probes. When
    // `ping()` is called on a still-connecting client, ioredis
    // attempts to send the PING command on the not-yet-writeable
    // stream. With `enableOfflineQueue: false` it cannot buffer
    // the command, so it throws synchronously:
    //   "Stream isn't writeable and enableOfflineQueue options is false"
    // BEFORE the connect handshake has a chance to resolve.
    //
    // Production evidence (Phase 32.7.3 brief):
    //   docker exec docker-redis-1 redis-cli ping returns PONG
    //   Worker logs show redis.connection.ready
    //   API + worker both use REDIS_URL=redis://redis:6379
    // …yet the readiness probe consistently reported CRITICAL.
    //
    // Fix: explicitly call `await pingClient.connect()` BEFORE
    // calling `ping()`. With `lazyConnect: true`, this kicks off
    // the connect and resolves only when the stream becomes
    // writeable (or rejects on connectTimeout). The subsequent
    // `ping()` then runs on a known-writeable stream and never
    // hits the offline-queue guard.
    //
    // We keep `enableOfflineQueue: false` because the connect is
    // now awaited explicitly; the offline queue would be
    // redundant. The probe still fails fast on real outage: a
    // genuinely unreachable Redis raises ECONNREFUSED / ENOTFOUND
    // within the 500ms connectTimeout.
    pingClient = new IORedis(process.env.REDIS_URL as string, {
      connectTimeout: 500,
      maxRetriesPerRequest: 0,
      lazyConnect: true,
      enableOfflineQueue: false,
      // Suppress reconnect attempts — this is a single probe.
      retryStrategy: () => null,
    });
    // Explicit connect avoids the lazyConnect+offlineQueue:false
    // race. If the connect fails, the catch arm below handles it
    // exactly the same way as before (CRITICAL with bounded
    // metadata).
    // OA-12 — THE TIMEOUT RESULT IS NOW READ. Both calls resolve `null` when
    // the deadline wins, and nobody looked: a Redis that accepted the socket
    // and never replied fell through to the HEALTHY return below after one
    // second. `connect()` resolves undefined and `ping()` resolves "PONG", so
    // null can only mean "did not answer", and that now takes the failure arm.
    pingClient.on("error", () => undefined);
    const connected = await withTimeout(pingClient.connect(), null, 1000);
    if (connected === null) throw new ProbeDeadlineExceeded("Redis connect", 1000);
    const pong = await withTimeout(pingClient.ping(), null, 1000);
    if (pong === null) throw new ProbeDeadlineExceeded("Redis ping", 1000);
    const latencyMs = Date.now() - startedAt;
    return {
      id: "redis",
      status: "HEALTHY",
      reasonCode: "ok",
      detail: `Redis reachable in ${latencyMs}ms.`,
      remediationHint: null,
      metadata: { configured: true, reachable: true, latencyMs },
    };
  } catch (err) {
    // Phase 32.7.1 — surface bounded error class + timing on
    // CRITICAL so operators can distinguish:
    //   - genuine connectivity failure (ECONNREFUSED / ENOTFOUND /
    //     ETIMEDOUT) → infrastructure issue, fix REDIS_URL or network
    //   - "Stream isn't writeable" → 500ms connect window expired
    //     before TCP handshake completed (genuine slow Redis)
    //   - other errno → check Sentry breadcrumbs (the
    //     beforeSend filter drops these but server logs retain them)
    //
    // The Sentry filter (services/api/src/observability/sentry.ts)
    // already suppresses ECONNREFUSED / Connection is closed /
    // Connection lost / Stream isn't writeable from alerting. The
    // readiness CRITICAL signal remains as the canonical surface.
    const errName =
      err instanceof Error ? err.name : "non_error_throw";
    const errCode =
      err instanceof Error && "code" in err
        ? (err as Error & { code?: string }).code ?? null
        : null;
    const elapsedMs = Date.now() - startedAt;
    return {
      id: "redis",
      status: "CRITICAL",
      reasonCode: "redis_unreachable",
      detail:
        err instanceof Error
          ? `Redis ping failed after ${elapsedMs}ms: ${err.message.slice(0, 120)}`
          : "Redis ping failed.",
      remediationHint:
        elapsedMs < 600
          ? "Failed within the 500ms connect window. Verify REDIS_URL host/port reachability, TLS scheme (rediss://), and that the network policy allows egress to Redis."
          : "Connect succeeded but ping did not respond within 1s. Redis may be CPU-saturated or under memory pressure. Check Redis logs.",
      metadata: {
        configured: true,
        reachable: false,
        elapsedMs,
        errClass: errName,
        errCode,
      },
    };
  } finally {
    if (pingClient) {
      try {
        // disconnect() is synchronous and won't throw.
        pingClient.disconnect();
      } catch {
        /* ignore */
      }
    }
  }
}

export function checkS3ObjectLock(): SubsystemReadiness {
  const required = ["S3_BUCKET", "S3_REGION", "S3_ACCESS_KEY", "S3_SECRET_KEY"];
  const missing = required.filter((k) => !envPresent(k));
  const objectLockEnabled =
    (process.env.S3_OBJECT_LOCK_ENABLED ?? "").toLowerCase() === "true";
  if (missing.length > 0) {
    return {
      id: "s3_object_lock",
      status: "CRITICAL",
      reasonCode: "s3_env_missing",
      detail: `Missing S3 env: ${missing.join(", ")}`,
      remediationHint:
        "Configure S3 credentials. Without S3 the platform cannot store evidence.",
      metadata: { objectLockEnabled, missing: missing.join(",") },
    };
  }
  // AUD-010 — the evidence retention contract, by the ONE rule the startup
  // validators apply. "Enabled" alone used to read HEALTHY, whatever the mode
  // or period; GOVERNANCE or a short period is not the contract. In
  // production a shortfall is CRITICAL (the instance must not serve evidence
  // writes); elsewhere it stays DEGRADED so development still reports.
  const violations = objectLockPostureViolations(process.env);
  if (violations.length > 0) {
    const production = process.env.NODE_ENV === "production";
    return {
      id: "s3_object_lock",
      status: production ? "CRITICAL" : "DEGRADED",
      reasonCode: violations[0]!,
      detail: !objectLockEnabled
        ? "S3 Object Lock is not enabled. Destruction / immutable retention guarantees are downgraded."
        : `S3 Object Lock does not state the retention contract (COMPLIANCE, at least 2920 days): ${violations.join(", ")}.`,
      remediationHint:
        "Set S3_OBJECT_LOCK_ENABLED=true, S3_OBJECT_LOCK_MODE=COMPLIANCE and S3_OBJECT_LOCK_RETAIN_DAYS unset or >= 2920, on a bucket created with Object Lock.",
      metadata: { objectLockEnabled, violations: violations.join(",") },
    };
  }
  return {
    id: "s3_object_lock",
    status: "HEALTHY",
    reasonCode: "ok",
    detail: "S3 Object Lock configured: COMPLIANCE, at least 2920 days.",
    remediationHint: null,
    metadata: { objectLockEnabled: true },
  };
}

/**
 * AUD-023 — evidence storage, LIVE. `checkS3ObjectLock` above reads only the
 * environment, so a deployment whose bucket was unreachable (wrong endpoint,
 * revoked credentials, deleted bucket) read HEALTHY. This composes it with:
 *
 *   - a bounded `HeadBucket` (`probeEvidenceBucket`): unreachable → CRITICAL
 *     `storage_unreachable`;
 *   - in production, the bucket's Object Lock configuration through the SAME
 *     decision the startup bootstrap applies (`decideObjectLockBootstrap`):
 *     a bucket that cannot hold COMPLIANCE locks of the contract → CRITICAL
 *     `object_lock_unverified`.
 *
 * The one storage probe: admin readiness (`runReadinessCheck`) and `/readyz`
 * both read it, under the existing `s3_object_lock` subsystem id.
 */
export async function checkEvidenceStorage(): Promise<SubsystemReadiness> {
  const config = checkS3ObjectLock();
  if (config.status === "CRITICAL") return config;
  const { probeEvidenceBucket, verifyObjectLockConfiguration } = await import("../storage.js");
  const bucket = await probeEvidenceBucket();
  if (!bucket.ok) {
    return {
      id: "s3_object_lock",
      status: "CRITICAL",
      reasonCode: bucket.reason,
      detail: bucket.detail,
      remediationHint:
        "Evidence storage is unreachable with the configured endpoint, credentials and bucket. Check S3_ENDPOINT, S3_BUCKET, credentials and network policy.",
      metadata: { ...config.metadata, reachable: false },
    };
  }
  if (process.env.NODE_ENV === "production") {
    const probe = await withTimeout(
      verifyObjectLockConfiguration(),
      { mode: "skipped" as const, reason: "GetObjectLockConfiguration timed out" },
    );
    const decision = decideObjectLockBootstrap(probe, { production: true, env: process.env });
    if (decision.action === "refuse") {
      return {
        id: "s3_object_lock",
        status: "CRITICAL",
        reasonCode: "object_lock_unverified",
        detail: `Evidence bucket does not hold the retention contract: ${decision.reason}`.slice(0, 200),
        remediationHint:
          "The evidence bucket must be created with Object Lock and must not carry a default retention weaker than COMPLIANCE 2920 days.",
        metadata: { ...config.metadata, reachable: true },
      };
    }
  }
  return {
    ...config,
    metadata: { ...config.metadata, reachable: true, latencyMs: bucket.latencyMs },
  };
}

async function checkQueues(prisma: PrismaClient): Promise<SubsystemReadiness> {
  // No direct BullMQ client in the api process. We derive a coarse
  // signal from the OperationalIncident table: a HIGH-severity
  // `queue_oldest_pending_age` or `queue_backlog_high` incident open
  // right now means queues are stuck.
  try {
    const open = await withTimeout(
      prisma.operationalIncident.count({
        /*
         * PLATFORM SCOPE ONLY. This counted every OPEN WORKER incident in
         * every workspace — per-record OTS exhaustion, a workspace's stale
         * review workflows — and read the total as "queues may be stuck". One
         * tenant's record therefore degraded every tenant's status. Workspace
         * incidents stay on that workspace's Operations surfaces; a condition
         * that affects everyone is written with the explicit PLATFORM scope.
         */
        where: {
          ...platformIncidentWhere(),
          status: { in: ["OPEN", "ACKNOWLEDGED"] },
          category: "WORKER",
          severity: { in: ["HIGH", "CRITICAL"] },
        },
      }),
      0,
    );
    if (open === 0) {
      return {
        id: "queues",
        status: "HEALTHY",
        reasonCode: "ok",
        detail: "No open platform-scope WORKER incidents at HIGH/CRITICAL severity.",
        remediationHint: null,
        metadata: { openHighWorkerIncidents: 0 },
      };
    }
    return {
      id: "queues",
      status: "DEGRADED",
      reasonCode: "open_worker_incident",
      detail: `${open} open platform-scope WORKER incident(s) at HIGH/CRITICAL severity. Queue may be stuck.`,
      remediationHint:
        "Inspect /v1/ops/incidents?category=WORKER. See runbooks/worker-wedged.md.",
      metadata: { openHighWorkerIncidents: open },
    };
  } catch {
    return {
      id: "queues",
      status: "UNKNOWN",
      reasonCode: "queue_check_unavailable",
      detail: "Could not derive queue health from incident table.",
      remediationHint:
        "Check worker process via deploy logs. The worker emits queue health every 60s.",
      metadata: {},
    };
  }
}

// Phase 32.7 — canonical operational event constant. Lazy-imported
// inside the function so unit tests that load this module without
// the worker side present can still type-check. The constant
// resolves to the SAME wire string the writer uses
// (services/api/src/services/reviewer-ops/reviewer-operations-engine.service.ts).
async function checkWorkers(prisma: PrismaClient): Promise<SubsystemReadiness> {
  // The worker emits a structured `reviewer_reconcile.completed` log
  // line every interval. We can't read the log stream from the api,
  // but we CAN check the audit trail: every reconcile pass writes a
  // SecurityEvent row with `eventType = "reviewer_reconcile_run"`.
  //
  // Phase 32.6 — startup grace period.
  //
  // Previously this function reported DEGRADED the instant no recent
  // audit row was found. That fired on EVERY fresh process start
  // because the reviewer-reconciliation scheduler hasn't ticked yet
  // (default interval 5 min). The result was a permanent "Failing
  // subsystems: workers" banner on every fresh deploy even though
  // the worker process was perfectly healthy and just hadn't
  // completed its first scheduled run.
  //
  // The grace period: if the API process has been alive for less
  // than 2x the reconcile interval AND no audit row exists, we
  // report WARMING (status HEALTHY, reasonCode `worker_warming`).
  // After the grace window passes, the original DEGRADED path
  // continues to fire — so a worker that genuinely never ticks
  // still surfaces as broken.
  //
  // Phase 32.6.5 — query target repair.
  //
  // Previously this check queried `AdminAuditLog.action =
  // "reviewer_reconcile_run"`. But the reconcile loop's heartbeat is
  // written by `safeEmitSecurityEvent({ eventType:
  // "reviewer_reconcile_run", ... })` in
  // services/api/src/services/reviewer-ops/reviewer-operations-engine.service.ts
  // — which writes to the `security_events` table, NOT
  // `admin_audit_logs`. The check was therefore reporting
  // `no_recent_reconcile` indefinitely after the grace window,
  // regardless of whether the worker was healthy.
  //
  // The reader now queries `SecurityEvent.eventType` to match the
  // writer. The `admin_audit_logs` write path was never present;
  // this aligns the existing reader with the existing writer.
  const intervalMs = Number(process.env.REVIEWER_OPS_RECONCILIATION_INTERVAL_MS ?? 300_000);
  const apiUptimeMs = Math.round(process.uptime() * 1000);
  const startupGraceMs = intervalMs * 2;

  // Phase 32.7 — resolve the canonical heartbeat wire string from
  // shared-runtime so the reader cannot drift from the writer.
  const { wireStringFor } = await import("@proovra/shared-runtime/ops");
  const heartbeatWireString = wireStringFor("WORKER_HEARTBEAT");

  try {
    const recent = await withTimeout(
      prisma.securityEvent.findFirst({
        where: { eventType: heartbeatWireString },
        orderBy: { createdAt: "desc" },
        select: { createdAt: true },
      }),
      null,
    );
    if (!recent) {
      // Phase 32.6 — within startup grace window, treat absence as
      // "warming up" (HEALTHY) rather than degraded. This eliminates
      // the false-positive on every fresh process start.
      if (apiUptimeMs < startupGraceMs) {
        // Bounded SRE counter — warming is not an error but is
        // worth surfacing so dashboards can spot a long-warming
        // window (e.g. worker process never started).
        try {
          const { bump } = await import("@proovra/shared-runtime/ops");
          bump("worker_readiness_warming_total");
        } catch {
          /* metrics are best-effort */
        }
        return {
          id: "workers",
          status: "HEALTHY",
          reasonCode: "worker_warming",
          detail: `API process started ${Math.round(apiUptimeMs / 1000)}s ago; awaiting first reviewer reconcile tick (interval ${Math.round(intervalMs / 60_000)}m).`,
          remediationHint: null,
          metadata: {
            apiUptimeMs,
            startupGraceMs,
          },
        };
      }
      try {
        const { bump } = await import("@proovra/shared-runtime/ops");
        bump("worker_readiness_degraded_total");
      } catch {
        /* metrics are best-effort */
      }

      // Phase 32.7.3 — distinguish "worker process not running" from
      // "configuration issue". The reconcile endpoint requires the
      // worker to present `x-cron-secret` matching either
      // REVIEWER_OPS_CRON_SECRET or INTEGRATION_CRON_SECRET. Both
      // env names are read by the API route handler at
      // services/api/src/routes/reviewer-ops.routes.ts:1175-1182. If
      // neither is set on the API side, the worker cannot
      // authenticate, the reconcile endpoint never runs, and the
      // heartbeat never lands. The readiness should call out the
      // env keys explicitly so operators don't waste time blaming
      // the worker process.
      const hasReviewerOpsCron = envPresent("REVIEWER_OPS_CRON_SECRET");
      const hasIntegrationCron = envPresent("INTEGRATION_CRON_SECRET");
      if (!hasReviewerOpsCron && !hasIntegrationCron) {
        return {
          id: "workers",
          status: "DEGRADED",
          reasonCode: "reconcile_cron_secret_missing",
          detail:
            "Reconcile endpoint cannot be authenticated — neither REVIEWER_OPS_CRON_SECRET nor INTEGRATION_CRON_SECRET is set on the API env. The worker cannot deliver a heartbeat.",
          remediationHint:
            "Set REVIEWER_OPS_CRON_SECRET (or INTEGRATION_CRON_SECRET) on BOTH the api and worker processes; restart both. See runbooks/reviewer-reconcile-secret-missing.md.",
          metadata: {
            apiUptimeMs,
            startupGraceMs,
            hasReviewerOpsCronSecret: false,
            hasIntegrationCronSecret: false,
          },
        };
      }

      return {
        id: "workers",
        status: "DEGRADED",
        reasonCode: "no_recent_reconcile",
        detail:
          "No reviewer reconciliation has been observed. Worker may not have started yet, or the worker cannot reach the API.",
        remediationHint:
          "Confirm worker process is running, REVIEWER_OPS_RECONCILIATION_ENABLED is true, INTERNAL_API_BASE_URL points at the API, and the cron secret matches on both sides.",
        metadata: {
          apiUptimeMs,
          startupGraceMs,
          hasReviewerOpsCronSecret: hasReviewerOpsCron,
          hasIntegrationCronSecret: hasIntegrationCron,
        },
      };
    }
    const ageMs = Date.now() - recent.createdAt.getTime();
    // Allow 3x the interval before we flag as stuck.
    const staleThresholdMs = intervalMs * 3;
    if (ageMs > staleThresholdMs) {
      return {
        id: "workers",
        status: "DEGRADED",
        reasonCode: "stale_reconcile",
        detail: `Last reconcile ${Math.round(ageMs / 60_000)}m ago — older than ${Math.round(staleThresholdMs / 60_000)}m threshold.`,
        remediationHint:
          "Worker tick may be wedged. See runbooks/worker-wedged.md.",
        metadata: {
          lastReconcileAgeMs: ageMs,
          staleThresholdMs,
        },
      };
    }
    return {
      id: "workers",
      status: "HEALTHY",
      reasonCode: "ok",
      detail: `Last reconcile ${Math.round(ageMs / 1000)}s ago.`,
      remediationHint: null,
      metadata: { lastReconcileAgeMs: ageMs },
    };
  } catch (err) {
    // Phase 32.7 — telemetry query failure is NOT a worker failure
    // signal. The DB query against `security_events` couldn't run;
    // that's a platform telemetry condition. Returning UNKNOWN (not
    // DEGRADED, not CRITICAL) is the correct fail-closed behavior:
    // the rollup will surface UNKNOWN, the topbar pill will read
    // UNKNOWN, but no DEGRADED/CRITICAL banner will poison pages
    // bound to the reviewer_ops domain because workers themselves
    // may still be healthy.
    //
    // Phase 32.7.1 — surface the Prisma error code when present so
    // operators can distinguish "pool exhausted" (P2024) /
    // "transaction timeout" / "connection error" / "table missing"
    // (P2021) etc. without expanding the bounded reasonCode catalog.
    // The detail keeps the bounded message but appends the error
    // code for SRE triage. NEVER includes the raw message body
    // (which could contain SQL fragments or PII).
    const prismaCode =
      err instanceof Error && "code" in err
        ? (err as Error & { code?: string }).code ?? null
        : null;
    const codeSuffix = prismaCode ? ` (code: ${prismaCode})` : "";
    return {
      id: "workers",
      status: "UNKNOWN",
      reasonCode: "telemetry_query_failed",
      detail:
        `Worker heartbeat telemetry source could not be queried${codeSuffix}; worker health is unknown (not degraded).`,
      remediationHint:
        prismaCode === "P2024"
          ? "Prisma connection pool exhausted (P2024). Audit hot GET routes for synchronous transactions; ensure analytics writes are fire-and-forget."
          : "Confirm SecurityEvent table is reachable. The worker itself may be healthy; this signal reflects the readiness query, not the worker process.",
      metadata: {
        prismaCode: prismaCode ?? null,
      },
    };
  }
}

/**
 * The job worker fleet, from the canonical liveness authority
 * (`getWorkerFleetHealth`, the same projection Platform Health renders).
 *
 * STALE or STOPPED: jobs are accepted and wait — generation is DELAYED, so
 * DEGRADED. Live but unable to reach any queue: DEGRADED too. Nothing
 * measured, or the store unreadable: UNKNOWN, never HEALTHY.
 */
async function checkJobWorker(): Promise<SubsystemReadiness> {
  try {
    const fleet = await withTimeout(getWorkerFleetHealth(), null);
    if (!fleet) {
      return {
        id: "job_worker",
        status: "UNKNOWN",
        reasonCode: "fleet_check_timeout",
        detail: "Worker fleet liveness did not answer within the readiness budget.",
        remediationHint: null,
        metadata: {},
      };
    }
    /*
     * ALIVE IS NOT ABLE. The worker touches its lease LIVE every cycle even
     * when every queue probe of that cycle failed (`telemetry.ts`: the lease is
     * written in a `finally`, with processedCount/failedCount). A worker that
     * cannot reach Redis therefore heartbeats perfectly while no job can run.
     * At least one live instance must have reached a queue on its last cycle;
     * an instance that reported no counts (an older build) is not evidence
     * against it. Jobs persist in the queue, so this reads DEGRADED (delayed).
     */
    const live = fleet.instances.filter((i) => i.live);
    const queuesReachable = live.some(
      (i) => i.failedCount == null || i.failedCount === 0 || (i.processedCount ?? 0) > 0,
    );
    if (fleet.state === "HEALTHY" && !queuesReachable) {
      return {
        id: "job_worker",
        status: "DEGRADED",
        reasonCode: "fleet_queues_unreachable",
        detail:
          "Workers are heartbeating, but on their last cycle none could reach any of its job queues.",
        remediationHint:
          "Check the worker's Redis connectivity (REDIS_URL, network policy) and its queue connections.",
        metadata: { liveInstances: fleet.liveInstances },
      };
    }
    const status: ReadinessStatus =
      fleet.state === "HEALTHY"
        ? "HEALTHY"
        : fleet.state === "STALE" || fleet.state === "STOPPED"
          ? "DEGRADED"
          : "UNKNOWN";
    return {
      id: "job_worker",
      status,
      reasonCode: `fleet_${fleet.state.toLowerCase()}`,
      detail: fleet.reason.slice(0, 200),
      remediationHint: fleet.operatorAction,
      metadata: {
        liveInstances: fleet.liveInstances,
        lastHeartbeatAgeSeconds: fleet.lastHeartbeatAgeSeconds,
      },
    };
  } catch {
    return {
      id: "job_worker",
      status: "UNKNOWN",
      reasonCode: "fleet_check_failed",
      detail: "Worker fleet liveness could not be read.",
      remediationHint: null,
      metadata: {},
    };
  }
}

/** The minimum the canonical machine-secret authority accepts (see GET /metrics). */
const METRICS_SCRAPE_TOKEN_MIN_LENGTH = 16;

export function checkMetrics(): SubsystemReadiness {
  const hasToken = envPresent("METRICS_SCRAPE_TOKEN");
  const closedWithoutToken = !developmentSurfacesAllowed();
  /*
   * OA-11 — A TOKEN THE ENDPOINT REFUSES IS NOT "TOKEN-GATED".
   *
   * GET /metrics answers 503 METRICS_SCRAPE_TOKEN_TOO_WEAK for a token under
   * sixteen characters — to every caller, including one presenting it. This
   * probe only asked whether the variable was set, so that deployment read
   * HEALTHY "Metrics endpoint is token-gated" while nothing could scrape it.
   * The length is compared; the token itself is never read into the report.
   */
  const tokenLength = envLength("METRICS_SCRAPE_TOKEN");
  if (hasToken && tokenLength < METRICS_SCRAPE_TOKEN_MIN_LENGTH) {
    return {
      id: "metrics",
      status: "DEGRADED",
      reasonCode: "token_too_weak",
      detail: `METRICS_SCRAPE_TOKEN is set but shorter than ${METRICS_SCRAPE_TOKEN_MIN_LENGTH} characters, so the metrics endpoint answers 503 to every request and nothing can scrape it.`,
      remediationHint: `Set METRICS_SCRAPE_TOKEN to ${METRICS_SCRAPE_TOKEN_MIN_LENGTH} characters or more and give Prometheus the same value.`,
      metadata: { tokenGated: false },
    };
  }
  if (!hasToken && closedWithoutToken) {
    return {
      id: "metrics",
      status: "DEGRADED",
      reasonCode: "token_missing",
      detail: "Metrics endpoint answers 503 until METRICS_SCRAPE_TOKEN is set, so nothing can scrape it.",
      remediationHint: "Set METRICS_SCRAPE_TOKEN (16 characters or more) and give Prometheus the same value.",
      metadata: { tokenGated: false },
    };
  }
  return {
    id: "metrics",
    status: "HEALTHY",
    reasonCode: hasToken ? "token_configured" : "open_development_endpoint",
    detail: hasToken
      ? "Metrics endpoint is token-gated."
      : "Metrics endpoint is open in this development or test environment.",
    remediationHint: null,
    metadata: { tokenGated: hasToken },
  };
}

/** The Redis eviction policy from an INFO reply (OPS-020). */
export function evictionPolicyFromInfo(info: string): string | null {
  return /^maxmemory_policy:(\S+)/m.exec(info)?.[1] ?? null;
}

/**
 * OPS-020 — BullMQ loses jobs under any eviction policy but noeviction. Read from
 * the server in use, because REDIS_URL decides which that is. A server that does not
 * report it says nothing here: unknown is not a finding, and the readiness detail
 * for Redis stays what checkRedis says.
 */
export async function readRedisEvictionPolicy(): Promise<string | null> {
  if (!envPresent("REDIS_URL")) return null;
  let client: import("ioredis").default | null = null;
  try {
    const { default: IORedis } = await import("ioredis");
    client = new IORedis(process.env.REDIS_URL!, {
      lazyConnect: true,
      connectTimeout: 500,
      maxRetriesPerRequest: 0,
      enableOfflineQueue: false,
    });
    client.on("error", () => undefined);
    // OA-12 — both awaits were unbounded. `maxRetriesPerRequest: 0` fails a
    // command when the CONNECTION drops; it does nothing for a server that
    // holds the connection open and never answers, so `info` never settled and
    // every caller of the readiness aggregator (Overview, System health) hung.
    await withDeadlineOrThrow("Redis connect", client.connect(), 1000);
    return evictionPolicyFromInfo(
      await withDeadlineOrThrow("Redis INFO memory", client.info("memory"), 1000),
    );
  } catch {
    return null;
  } finally {
    client?.disconnect();
  }
}

async function checkDependentConfiguration(): Promise<SubsystemReadiness> {
  const vendorCloud = ["OCR_PRODUCER_MODE", "TRANSCRIPT_PRODUCER_MODE"].filter(
    (k) => (process.env[k] ?? "").trim().toUpperCase() === "VENDOR_CLOUD",
  );
  const issues: string[] = [];
  if (vendorCloud.length > 0 && !envPresent("INTERNAL_SERVICE_TOKEN")) {
    issues.push("vendor_cloud_without_internal_service_token");
  }
  if (
    (process.env.COMMUNICATIONS_ENABLED ?? "").trim() === "true" &&
    !envPresent("TWILIO_STATUS_CALLBACK_URL")
  ) {
    issues.push("twilio_status_callback_not_configured");
  }
  const evictionPolicy = await readRedisEvictionPolicy();
  if (evictionPolicy && evictionPolicy !== "noeviction") {
    issues.push("redis_eviction_policy_unsafe");
  }
  return {
    id: "dependent_configuration",
    status: issues.length > 0 ? "DEGRADED" : "HEALTHY",
    reasonCode: issues[0] ?? "ok",
    detail:
      issues.length > 0
        ? `A configured feature lacks what it depends on: ${issues.join(", ")}.`
        : "Configured features have what they depend on.",
    remediationHint:
      issues.length > 0
        ? "Set INTERNAL_SERVICE_TOKEN on the API and worker, or leave VENDOR_CLOUD. Set TWILIO_STATUS_CALLBACK_URL to the public status webhook. Set the Redis maxmemory-policy to noeviction."
        : null,
    metadata: { issues: issues.join(",") },
  };
}

function checkSentry(): SubsystemReadiness {
  const dsnPresent = envPresent("SENTRY_DSN");
  return {
    id: "sentry",
    status: dsnPresent ? "HEALTHY" : "DEGRADED",
    reasonCode: dsnPresent ? "configured" : "sentry_disabled",
    detail: dsnPresent
      ? "Sentry DSN configured."
      : "Sentry DSN not configured. Exception capture is a no-op.",
    remediationHint: dsnPresent ? null : "Set SENTRY_DSN to enable error capture.",
    metadata: { configured: dsnPresent },
  };
}

function checkCronSecrets(): SubsystemReadiness {
  const reviewer = envPresent("REVIEWER_OPS_CRON_SECRET");
  const integration = envPresent("INTEGRATION_CRON_SECRET");
  if (reviewer || integration) {
    return {
      id: "cron_secrets",
      status: "HEALTHY",
      reasonCode: "configured",
      detail: "At least one cron secret is configured.",
      remediationHint: null,
      metadata: {
        reviewerOpsSecretConfigured: reviewer,
        integrationSecretConfigured: integration,
      },
    };
  }
  return {
    id: "cron_secrets",
    status: "DEGRADED",
    reasonCode: "no_cron_secret",
    detail: "No cron secret configured. Reconcile endpoint will return 503.",
    remediationHint:
      "Set REVIEWER_OPS_CRON_SECRET (or INTEGRATION_CRON_SECRET as fallback).",
    metadata: {},
  };
}

// -----------------------------------------------------------------------------
// Phase 24-B — Search Discovery indexing readiness.
//
// Signals:
//   - oldest unindexed OCR row age (seconds)
//   - oldest unindexed transcript row age (seconds)
//   - failed-indexing event in the last hour (best-effort, via
//     SecurityEvent table)
//   - schema presence of evidence_search_documents (already covered by
//     `schema` subsystem; this check focuses on data freshness)
//   - presence of the free-text index the migration chain creates
//     (evidence_search_documents_searchable_text_trgm_idx)
//
// Status rollup:
//   - CRITICAL when the search_audit_logs / evidence_search_documents
//     tables are missing (schema drift on a load-bearing surface)
//   - DEGRADED when any indexing lag > 30 min, or the free-text index is
//     missing so every free-text query is a sequential scan
//   - HEALTHY otherwise
//   - UNKNOWN when the readiness probe itself failed
//
// ADM-013 PHASE 6 — the `tsv` column arm is gone. It reported DEGRADED on every
// environment forever: the canonical migration chain drops the column at its
// end, and no query has ever used it. See the probe body for the full trace.
// -----------------------------------------------------------------------------

const SEARCH_INDEXING_LAG_DEGRADED_SECONDS = 30 * 60;
const SEARCH_INDEXING_LAG_CRITICAL_SECONDS = 24 * 60 * 60;

async function checkSearchIndexing(
  prisma: PrismaClient,
): Promise<SubsystemReadiness> {
  try {
    const [ocrLag, transcriptLag, freeTextIndex, auditPresent, docsPresent] =
      await Promise.all([
        // Oldest unindexed OCR row across the entire instance (workspace-
        // agnostic — readiness is a global signal).
        (prisma.$queryRawUnsafe(
          `SELECT EXTRACT(EPOCH FROM (NOW() - MIN("extracted_at_utc"))) AS lag
             FROM "evidence_ocr_text"
             WHERE "indexed_at_utc" IS NULL`,
        ) as Promise<Array<{ lag: string | null }>>).catch(
          () => [{ lag: null }],
        ),
        (prisma.$queryRawUnsafe(
          `SELECT EXTRACT(EPOCH FROM (NOW() - MIN("extracted_at_utc"))) AS lag
             FROM "evidence_transcript_segments"
             WHERE "indexed_at_utc" IS NULL`,
        ) as Promise<Array<{ lag: string | null }>>).catch(
          () => [{ lag: null }],
        ),
        // ADM-013 PHASE 6 — the object that ACTUALLY backs the free-text
        // path, replacing a probe for one that nothing queries.
        //
        // This used to test for the `tsv` column and, when absent, report
        // `search_indexing: DEGRADED / fts_column_missing`. That degradation
        // was permanent and unclearable on every environment:
        // 20260925000000_phase0_schema_catchup drops `tsv` at the end of the
        // canonical chain (schema.prisma cannot express a GENERATED column, so
        // the generated diff reads it as drift), and no query has ever used the
        // column — `evidence-search.service.ts` runs free text through Prisma
        // `contains`, which is ILIKE.
        //
        // So the probe reported a fault about a plan, not about the platform:
        // "search is using the ILIKE fallback" was TRUE of the query path and
        // would have stayed true even with the column present. A DEGRADED that
        // cannot clear teaches operators that DEGRADED means nothing.
        //
        // What is worth probing is the free-text index the canonical chain
        // DOES create and never drops. Verified against a clean PostgreSQL 16
        // database with every migration applied: this index is present, and
        // `tsv` / `evidence_search_documents_tsv_gin` are not.
        //
        //   CREATE INDEX evidence_search_documents_searchable_text_trgm_idx
        //     ON evidence_search_documents
        //     USING gin (to_tsvector('simple', COALESCE(searchable_text, '')))
        //
        // Its absence is real and clearable; its presence is the steady state.
        //
        // ONE THING THIS PROBE DOES NOT CLAIM: that the index serves the query
        // the search service runs. It does not. The index is a TSVECTOR
        // EXPRESSION index (its name says trgm, its definition says
        // to_tsvector — a naming error in the Phase 24 base migration), and
        // `evidence-search.service.ts` matches with Prisma `contains`, which
        // is ILIKE. Aligning the two is a change to the evidence search query
        // path and belongs to whoever makes that change; asserting the
        // alignment here would be the same kind of claim-without-a-caller that
        // put an unclearable DEGRADED on this probe in the first place.
        (prisma.$queryRawUnsafe(
          `SELECT EXISTS (
             SELECT 1 FROM pg_indexes
             WHERE schemaname = 'public'
               AND tablename = 'evidence_search_documents'
               AND indexname = 'evidence_search_documents_searchable_text_trgm_idx'
           ) AS present`,
        ) as Promise<Array<{ present: boolean }>>).catch(
          () => [{ present: false }],
        ),
        (prisma.$queryRawUnsafe(
          `SELECT (to_regclass('public.search_audit_logs') IS NOT NULL) AS present`,
        ) as Promise<Array<{ present: boolean }>>).catch(
          () => [{ present: false }],
        ),
        (prisma.$queryRawUnsafe(
          `SELECT (to_regclass('public.evidence_search_documents') IS NOT NULL) AS present`,
        ) as Promise<Array<{ present: boolean }>>).catch(
          () => [{ present: false }],
        ),
      ]);
    const ocrLagSeconds = ocrLag[0]?.lag
      ? Number(ocrLag[0].lag)
      : null;
    const transcriptLagSeconds = transcriptLag[0]?.lag
      ? Number(transcriptLag[0].lag)
      : null;
    // Named for what it measures now: the free-text index is present.
    const freeTextIndexPresent = freeTextIndex[0]?.present === true;
    const auditOk = auditPresent[0]?.present === true;
    const docsOk = docsPresent[0]?.present === true;
    const maxLag = Math.max(ocrLagSeconds ?? 0, transcriptLagSeconds ?? 0);

    // Schema-drift CRITICAL: docs or audit missing.
    if (!docsOk || !auditOk) {
      return {
        id: "search_indexing",
        status: "CRITICAL",
        reasonCode: docsOk ? "audit_log_missing" : "search_documents_missing",
        detail: docsOk
          ? "Discovery audit log table is missing — run the Phase 24-J drift patch (search_audit_logs)."
          : "Search document table is missing — Discovery is disabled until the Phase 24 migration is applied.",
        remediationHint:
          "Apply services/api/sql/drift-patches/2026-05-19-search-audit-log.sql and re-run readiness.",
        metadata: {
          docsPresent: docsOk,
          auditPresent: auditOk,
          freeTextIndexPresent,
          freeTextMode: "ILIKE",
          ocrLagSeconds,
          transcriptLagSeconds,
        },
      };
    }

    // Lag CRITICAL ⇒ indexing has been stalled > 24h.
    if (maxLag >= SEARCH_INDEXING_LAG_CRITICAL_SECONDS) {
      return {
        id: "search_indexing",
        status: "CRITICAL",
        reasonCode: "indexing_lag_critical",
        detail: `Discovery indexing is stalled — oldest unindexed row is ${Math.round(maxLag / 3600)}h old.`,
        remediationHint:
          "Inspect the search-indexing worker logs and the BullMQ search-indexing queue depth in /ops/observability.",
        metadata: {
          docsPresent: true,
          auditPresent: true,
          freeTextIndexPresent,
          freeTextMode: "ILIKE",
          ocrLagSeconds,
          transcriptLagSeconds,
        },
      };
    }

    // ADM-013 PHASE 6 — DEGRADED now means one of two CLEARABLE things:
    // indexing has fallen behind, or the free-text index is genuinely gone.
    // The old third arm — "the tsv column is missing" — was neither clearable
    // nor about the query path, and it fired on every environment forever.
    if (
      maxLag >= SEARCH_INDEXING_LAG_DEGRADED_SECONDS ||
      !freeTextIndexPresent
    ) {
      return {
        id: "search_indexing",
        status: "DEGRADED",
        reasonCode: !freeTextIndexPresent
          ? "free_text_index_missing"
          : "indexing_lag_degraded",
        detail: !freeTextIndexPresent
          ? "The Discovery free-text index (evidence_search_documents_searchable_text_trgm_idx) is missing from the search document table."
          : `Discovery indexing is behind — oldest unindexed row is ${Math.round(maxLag / 60)} min old.`,
        remediationHint: !freeTextIndexPresent
          ? "Re-apply migration 20260531100000_add_search_discovery_phase24, which creates the index."
          : "Check the search-indexing worker heartbeat.",
        metadata: {
          docsPresent: true,
          auditPresent: true,
          freeTextIndexPresent,
          freeTextMode: "ILIKE",
          ocrLagSeconds,
          transcriptLagSeconds,
        },
      };
    }

    return {
      id: "search_indexing",
      status: "HEALTHY",
      reasonCode: "ok",
      // The free-text MODE is stated as a fact rather than as a fault. ILIKE
      // is what the search service implements today; reporting the implemented
      // behaviour as a degradation is how an unclearable amber was born.
      detail:
        "Discovery indexing is current — no indexing lag, free-text index present. Free-text matching runs as ILIKE.",
      remediationHint: null,
      metadata: {
        docsPresent: true,
        auditPresent: true,
        freeTextIndexPresent,
        freeTextMode: "ILIKE",
        ocrLagSeconds,
        transcriptLagSeconds,
      },
    };
  } catch (err) {
    return {
      id: "search_indexing",
      status: "UNKNOWN",
      reasonCode: "readiness_probe_failed",
      detail:
        err instanceof Error
          ? `Discovery readiness probe failed: ${err.message.slice(0, 160)}`
          : "Discovery readiness probe failed.",
      remediationHint:
        "Re-run /admin/runtime/readiness. If repeated, inspect the api process logs.",
      metadata: {},
    };
  }
}

// -----------------------------------------------------------------------------
// Phase 30.8 — multipart storage health
//
// Reports on the S3 native multipart upload subsystem:
//   * Active multipart sessions (state UPLOADING with multipart_upload_id)
//   * Stale multipart sessions (expired but storage_complete/abort still null)
//   * Abort backlog (stale rows the reaper has not yet swept)
//   * Failed multipart completions in the last hour
//
// Status:
//   * CRITICAL if S3_BUCKET is unset (multipart cannot run).
//   * DEGRADED if abort backlog > 20 OR failed completions > 10 / hour.
//   * HEALTHY otherwise.
// -----------------------------------------------------------------------------

async function checkMultipartStorage(
  prisma: PrismaClient,
): Promise<SubsystemReadiness> {
  if (!envPresent("S3_BUCKET")) {
    return {
      id: "multipart_storage",
      status: "CRITICAL",
      reasonCode: "s3_bucket_missing",
      detail:
        "S3_BUCKET is not set. Multipart uploads cannot be initiated against storage.",
      remediationHint: "Set S3_BUCKET to the bucket configured for evidence storage.",
      metadata: { configured: false },
    };
  }
  let active = 0;
  let stale = 0;
  let recentlyFailed = 0;
  try {
    const rows = (await prisma.$queryRawUnsafe(
      `SELECT
         COUNT(*) FILTER (WHERE "multipart_upload_id" IS NOT NULL
                          AND "completed_at_storage_utc" IS NULL
                          AND "aborted_at_storage_utc" IS NULL
                          AND "state" = 'UPLOADING') AS "active",
         COUNT(*) FILTER (WHERE "multipart_upload_id" IS NOT NULL
                          AND "completed_at_storage_utc" IS NULL
                          AND "aborted_at_storage_utc" IS NULL
                          AND "expires_at_utc" < NOW()) AS "stale",
         COUNT(*) FILTER (WHERE "state" = 'FAILED'
                          AND "updated_at_utc" > NOW() - INTERVAL '1 hour'
                          AND "multipart_upload_id" IS NOT NULL) AS "recently_failed"
       FROM "evidence_upload_sessions"`,
    )) as Array<{ active: bigint | number; stale: bigint | number; recently_failed: bigint | number }>;
    const r = rows[0];
    if (r) {
      active = Number(r.active ?? 0);
      stale = Number(r.stale ?? 0);
      recentlyFailed = Number(r.recently_failed ?? 0);
    }
  } catch {
    return {
      id: "multipart_storage",
      status: "UNKNOWN",
      reasonCode: "query_failed",
      detail: "Could not query evidence_upload_sessions for multipart health.",
      remediationHint:
        "Verify the Phase 30.8 drift patch has been applied + DB is reachable.",
      metadata: { configured: true },
    };
  }
  const degraded = stale > 20 || recentlyFailed > 10;
  return {
    id: "multipart_storage",
    status: degraded ? "DEGRADED" : "HEALTHY",
    reasonCode: degraded ? "abort_backlog_high" : "ok",
    detail: degraded
      ? `Multipart storage degraded: stale=${stale}, recently_failed=${recentlyFailed}`
      : `Multipart storage healthy: active=${active}, stale=${stale}, recently_failed=${recentlyFailed}`,
    remediationHint: degraded
      ? "Run the multipart reaper (see reapStaleMultipartUploads in upload-session service). Check S3 bucket lifecycle policy."
      : null,
    metadata: {
      active,
      stale,
      recentlyFailed,
      configured: true,
    },
  };
}

// -----------------------------------------------------------------------------
// Phase 31 — Media intelligence advisory layer health
//
// Reports the deterministic-analyzer backlog. Because the analyzer
// is invoked synchronously today (no async worker queue), this
// subsystem is HEALTHY whenever the `media_intelligence_signals`
// table is reachable. A future async-worker phase will surface
// backlog / failure-rate metrics here.
//
// Status:
//   * UNKNOWN if the table is missing (e.g. drift patch not yet run).
//   * HEALTHY otherwise.
// The core evidence path runs without this subsystem; it is
// IMPORTANT but never CRITICAL by design.
// -----------------------------------------------------------------------------

async function checkMediaIntelligence(
  prisma: PrismaClient,
): Promise<SubsystemReadiness> {
  // Signals table — the read surface. Required for the subsystem
  // to be HEALTHY.
  let pending = 0;
  let acknowledged = 0;
  let attention = 0;
  let signalsReachable = true;
  try {
    const rows = (await prisma.$queryRawUnsafe(
      `SELECT
         COUNT(*) FILTER (WHERE "status" = 'PENDING') AS "pending",
         COUNT(*) FILTER (WHERE "status" = 'ACKNOWLEDGED') AS "acknowledged",
         COUNT(*) FILTER (WHERE "severity" = 'ATTENTION') AS "attention"
       FROM "media_intelligence_signals"`,
    )) as Array<{
      pending: bigint | number;
      acknowledged: bigint | number;
      attention: bigint | number;
    }>;
    const r = rows[0];
    pending = r ? Number(r.pending ?? 0) : 0;
    acknowledged = r ? Number(r.acknowledged ?? 0) : 0;
    attention = r ? Number(r.attention ?? 0) : 0;
  } catch {
    signalsReachable = false;
  }
  if (!signalsReachable) {
    return {
      id: "media_intelligence",
      status: "UNKNOWN",
      reasonCode: "table_unreachable",
      detail:
        "Could not query media_intelligence_signals. Drift patch may not be applied yet.",
      remediationHint:
        "Apply services/api/sql/drift-patches/2026-05-20-media-intelligence-signals.sql to your database.",
      metadata: {},
    };
  }

  // Phase 31.6 — async runs lifecycle. The runs table is optional
  // (Phase 31 ran the analyzer synchronously). If present we surface
  // pending/processing/failed counts plus the oldest pending age so
  // SRE can pin "queue is wedged" tiles on the same readiness panel.
  let runsPending = 0;
  let runsProcessing = 0;
  let runsFailed = 0;
  let oldestPendingAgeSeconds = 0;
  let runsTableReachable = true;
  try {
    const rows = (await prisma.$queryRawUnsafe(
      `SELECT
         COUNT(*) FILTER (WHERE "status" = 'PENDING') AS "pending",
         COUNT(*) FILTER (WHERE "status" = 'PROCESSING') AS "processing",
         COUNT(*) FILTER (WHERE "status" = 'FAILED') AS "failed",
         COALESCE(
           EXTRACT(
             EPOCH FROM (
               NOW() - MIN("created_at_utc")
               FILTER (WHERE "status" IN ('PENDING','PROCESSING'))
             )
           ),
           0
         ) AS "oldest_pending_age_seconds"
       FROM "media_intelligence_runs"`,
    )) as Array<{
      pending: bigint | number;
      processing: bigint | number;
      failed: bigint | number;
      oldest_pending_age_seconds: number | string | null;
    }>;
    const r = rows[0];
    runsPending = r ? Number(r.pending ?? 0) : 0;
    runsProcessing = r ? Number(r.processing ?? 0) : 0;
    runsFailed = r ? Number(r.failed ?? 0) : 0;
    oldestPendingAgeSeconds = r
      ? Math.max(0, Math.floor(Number(r.oldest_pending_age_seconds ?? 0)))
      : 0;
    // Surface as gauges so the /v1/ops/metrics snapshot tiles see
    // them on the next scrape.
    setGauge("media_intelligence_runs_pending", runsPending);
    setGauge("media_intelligence_runs_processing", runsProcessing);
    setGauge("media_intelligence_runs_failed", runsFailed);
    setGauge(
      "media_intelligence_oldest_pending_age_seconds",
      oldestPendingAgeSeconds,
    );
    setGauge(
      "media_intelligence_queue_depth",
      runsPending + runsProcessing,
    );
  } catch {
    runsTableReachable = false;
  }

  // DEGRADED if we have a meaningful backlog OR an old pending run.
  const HOUR = 3600;
  const backlogDegraded = runsPending + runsProcessing > 200;
  const pendingTooOld = oldestPendingAgeSeconds > 6 * HOUR;
  if (runsTableReachable && (backlogDegraded || pendingTooOld)) {
    return {
      id: "media_intelligence",
      status: "DEGRADED",
      reasonCode: pendingTooOld ? "run_backlog_stale" : "run_backlog_large",
      detail: pendingTooOld
        ? `Oldest pending media-intelligence run is ${Math.round(oldestPendingAgeSeconds / 3600)}h old.`
        : `Media-intelligence run backlog is ${runsPending + runsProcessing}.`,
      remediationHint:
        "Inspect /v1/ops/metrics for media_intelligence_queue_depth + media-intelligence worker logs.",
      metadata: {
        pending,
        acknowledged,
        attention,
        runsPending,
        runsProcessing,
        runsFailed,
        oldestPendingAgeSeconds,
        runsTableReachable,
      },
    };
  }

  return {
    id: "media_intelligence",
    status: "HEALTHY",
    reasonCode: "ok",
    detail: runsTableReachable
      ? `Media intelligence reachable. signals: pending=${pending}, acknowledged=${acknowledged}, attention=${attention}. runs: pending=${runsPending}, processing=${runsProcessing}, failed=${runsFailed}`
      : `Media intelligence advisory layer reachable. pending=${pending}, acknowledged=${acknowledged}, attention=${attention}`,
    remediationHint: null,
    metadata: {
      pending,
      acknowledged,
      attention,
      runsPending,
      runsProcessing,
      runsFailed,
      oldestPendingAgeSeconds,
      runsTableReachable,
    },
  };
}

// -----------------------------------------------------------------------------
// Phase 32 — Investigation graph health
//
// Reports node/edge counts + the active vs stale split. Advisory-
// only subsystem (never blocks evidence lifecycle). UNKNOWN if the
// table is unreachable (drift patch not yet applied).
// -----------------------------------------------------------------------------

async function checkInvestigationGraph(
  prisma: PrismaClient,
): Promise<SubsystemReadiness> {
  try {
    const rows = (await prisma.$queryRawUnsafe(
      `SELECT
         (SELECT COUNT(*) FROM "investigation_graph_nodes" WHERE "stale_at_utc" IS NULL) AS "active_nodes",
         (SELECT COUNT(*) FROM "investigation_graph_edges" WHERE "stale_at_utc" IS NULL) AS "active_edges",
         (SELECT COUNT(*) FROM "investigation_graph_edges" WHERE "stale_at_utc" IS NOT NULL) AS "stale_edges"`,
    )) as Array<{
      active_nodes: bigint | number;
      active_edges: bigint | number;
      stale_edges: bigint | number;
    }>;
    const r = rows[0];
    const activeNodes = r ? Number(r.active_nodes ?? 0) : 0;
    const activeEdges = r ? Number(r.active_edges ?? 0) : 0;
    const staleEdges = r ? Number(r.stale_edges ?? 0) : 0;
    return {
      id: "investigation_graph",
      status: "HEALTHY",
      reasonCode: "ok",
      detail: `Investigation graph reachable. active_nodes=${activeNodes}, active_edges=${activeEdges}, stale_edges=${staleEdges}`,
      remediationHint: null,
      metadata: { activeNodes, activeEdges, staleEdges },
    };
  } catch {
    return {
      id: "investigation_graph",
      status: "UNKNOWN",
      reasonCode: "table_unreachable",
      detail:
        "Could not query investigation_graph_nodes / _edges. Drift patch may not be applied yet.",
      remediationHint:
        "Apply services/api/sql/drift-patches/2026-05-20-investigation-graph.sql to your database.",
      metadata: {},
    };
  }
}

// -----------------------------------------------------------------------------
// Aggregator entry
// -----------------------------------------------------------------------------

export async function runReadinessCheck(
  prisma: PrismaClient = defaultPrisma,
  requestId: string | null = null,
): Promise<RuntimeReadinessReport> {
  const startedAt = Date.now();
  const rawSubsystems: SubsystemReadiness[] = await Promise.all([
    checkSchema(prisma),
    checkMigrations(prisma),
    checkDatabase(prisma),
    Promise.resolve(checkRedis()),
    checkEvidenceStorage(),
    checkQueues(prisma),
    checkWorkers(prisma),
    checkJobWorker(),
    Promise.resolve(checkMetrics()),
    checkDependentConfiguration(),
    Promise.resolve(checkSentry()),
    Promise.resolve(checkCronSecrets()),
    checkSearchIndexing(prisma),
    checkMultipartStorage(prisma),
    checkMediaIntelligence(prisma),
    checkInvestigationGraph(prisma),
  ]);

  // Phase 32.7 — degradation boundary annotation. Each subsystem's
  // result gets a typed `affectedDomain` field so the frontend can
  // scope the runtime banner to pages that actually depend on the
  // failing subsystem (instead of every page rendering CRITICAL).
  const subsystems: SubsystemReadiness[] = rawSubsystems.map((s) => ({
    ...s,
    affectedDomain: SUBSYSTEM_AFFECTED_DOMAIN[s.id],
  }));

  return {
    status: rollUpStatus(subsystems),
    ranAtUtc: new Date().toISOString(),
    durationMs: Date.now() - startedAt,
    requestId,
    subsystems,
  };
}
