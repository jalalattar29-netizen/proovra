/**
 * PHASE 37.96 — Integration harness for live cross-tenant runtime probes.
 *
 * Boots the real Fastify app + connects to a real (test) Postgres + seeds
 * two organizations + a personal user. The runtime probe in
 * `phase-37-95-cross-tenant-runtime-probe.integration.test.ts` calls into this
 * module from its `beforeAll` once enabled.
 *
 * ===========================================================================
 * SAFETY GUARDS — these MUST hold or the harness throws before touching DB:
 * ===========================================================================
 *
 *   1. RUN_LIVE_INTEGRATION must be "1". Without it, every entry point
 *      short-circuits and the test file `describe.skip`s itself.
 *
 *   2. TEST_DATABASE_URL must be set. The harness never reads DATABASE_URL
 *      (prod/staging). The URL must reference a database name that
 *      contains "test" OR the explicit override
 *      RUN_LIVE_INTEGRATION_DB_OK=1 must be set.
 *
 *   3. Schema is owned by the test harness — it tears tables down after
 *      each suite via `cleanupFixtures()`. The harness NEVER runs
 *      `migrate deploy` automatically; the operator runs migrations
 *      manually against the test DB before invoking integration tests.
 *
 * ===========================================================================
 * USAGE (when integration env is provisioned):
 * ===========================================================================
 *
 *   export TEST_DATABASE_URL=postgres://localhost:5432/proovra_integration_test
 *   export RUN_LIVE_INTEGRATION=1
 *   export RUN_LIVE_INTEGRATION_DB_OK=1
 *   pnpm --filter proovra-api exec prisma migrate deploy
 *   pnpm --filter proovra-api test -- --run phase-37-95-cross-tenant-runtime-probe
 *
 * ===========================================================================
 * WHAT THIS HARNESS DOES NOT DO (deliberately, for safety):
 * ===========================================================================
 *
 *   - Run prisma migrations automatically.
 *   - Read DATABASE_URL.
 *   - Touch any DB whose name does not contain "test" (unless explicitly
 *     overridden).
 *   - Run when RUN_LIVE_INTEGRATION is unset.
 */

import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { FastifyInstance } from "fastify";

export type IntegrationHarness = {
  app: FastifyInstance;
  fixtures: SeededFixtures;
  /**
   * Resolves once every route handler started so far has finished. A refusal's
   * response can be sent while its handler is still running; a test asserting
   * that the refusal changed nothing awaits this before it reads the database.
   */
  handlersSettled: () => Promise<void>;
  /**
   * AUD-0021 — mint a session token like the fixtures' (PASSWORD provenance),
   * optionally for a session that VERIFIED a second factor (`mfaAt`): platform
   * routes accept only such sessions, as production now issues them.
   */
  mintSessionToken: (userId: string, email: string | null, opts?: { mfaVerified?: boolean }) => Promise<string>;
  cleanup: () => Promise<void>;
};

export type SeededFixtures = {
  teamA: TeamFixture;
  teamB: TeamFixture;
  personal: PersonalFixture;
};

export type TeamFixture = {
  teamId: string;
  ownerUserId: string;
  adminUserId: string;
  memberUserId: string;
  viewerUserId: string;
  ownerToken: string;
  adminToken: string;
  memberToken: string;
  viewerToken: string;
  evidenceId: string;
  caseId: string;
  reportId: string | null;
  packageId: string | null;
  legalHoldId: string | null;
};

export type PersonalFixture = {
  userId: string;
  token: string;
  teamId: string; // the personal Team row id (isPersonal=true)
  evidenceId: string;
  caseId: string;
  reportId: string | null;
};

// =============================================================================
// Env guards
// =============================================================================

export function isLiveIntegrationEnabled(): boolean {
  return process.env.RUN_LIVE_INTEGRATION === "1";
}

export function isAutoPostgresEnabled(): boolean {
  // When TEST_DATABASE_URL is not provided, the harness can launch a
  // testcontainers-managed Postgres automatically. Opt out via
  // `RUN_LIVE_INTEGRATION_NO_TESTCONTAINERS=1` if the caller wants the
  // harness to require an externally-supplied DB.
  return (
    process.env.RUN_LIVE_INTEGRATION_NO_TESTCONTAINERS !== "1" &&
    !process.env.TEST_DATABASE_URL
  );
}

/**
 * Throws if the live-integration env is misconfigured. Designed to fail
 * loudly the moment a developer flips the flag — never silently runs
 * against the wrong DB.
 *
 * NEW (Phase 37.99): when TEST_DATABASE_URL is missing AND testcontainers
 * mode is enabled, the env is considered valid — the harness will
 * boot its own Postgres container via `bootIntegrationHarness`. The
 * DB-name guard still applies for any TEST_DATABASE_URL the caller
 * supplied directly.
 */
export function assertLiveIntegrationEnv(): { testDatabaseUrl: string } {
  if (!isLiveIntegrationEnabled()) {
    throw new Error(
      "RUN_LIVE_INTEGRATION must be set to '1' to use the integration harness. " +
        "See test/integration-harness.ts for the full setup contract.",
    );
  }
  const testDatabaseUrl = process.env.TEST_DATABASE_URL;
  if (!testDatabaseUrl) {
    // Allow testcontainers mode: bootIntegrationHarness will launch its
    // own Postgres container. The DB-name guard below is skipped because
    // testcontainers always uses an ephemeral test DB.
    if (isAutoPostgresEnabled()) {
      return { testDatabaseUrl: "" };
    }
    throw new Error(
      "TEST_DATABASE_URL is required for live integration tests when testcontainers is disabled. " +
        "The harness will NOT read DATABASE_URL (prod/staging) under any circumstance.",
    );
  }
  // Sanity guard against accidentally running against a non-test DB. The
  // URL must contain the word "test" in its database name OR the explicit
  // RUN_LIVE_INTEGRATION_DB_OK=1 override must be set.
  const dbNameMatch = testDatabaseUrl.match(/\/([^/?#]+)(?:\?|#|$)/);
  const dbName = dbNameMatch?.[1] ?? "";
  const looksLikeTestDb = /test/i.test(dbName);
  const explicitOverride = process.env.RUN_LIVE_INTEGRATION_DB_OK === "1";
  if (!looksLikeTestDb && !explicitOverride) {
    throw new Error(
      `Refusing to run integration tests against DB "${dbName}" — the name must contain "test", ` +
        "or set RUN_LIVE_INTEGRATION_DB_OK=1 to override this guard.",
    );
  }
  return { testDatabaseUrl };
}

// =============================================================================
// Disposable database acquisition — ONE authority
// =============================================================================

export type IntegrationDatabase = {
  /** Connection URL of a migrated, disposable PostgreSQL. */
  url: string;
  /** How the URL was obtained — reported so a run is never ambiguous. */
  source: "TEST_DATABASE_URL" | "testcontainers";
  /** Idempotent. Stops the container when this call started one. */
  release: () => Promise<void>;
};

/**
 * Resolve a disposable PostgreSQL for an integration suite.
 *
 * Two modes, matching the two the repository already provides:
 *   - `TEST_DATABASE_URL` supplied (the CI convention: the `postgres:16-alpine`
 *     service container in `.github/workflows/schema-reproducibility.yml`);
 *   - otherwise an ephemeral `@testcontainers/postgresql` instance, migrated
 *     with the canonical `prisma migrate deploy`.
 *
 * Extracted in PHASE 12 POINT 4 so the DB-only suites (concurrency probes)
 * and the full app harness share ONE acquisition path instead of each reading
 * `process.env.TEST_DATABASE_URL` directly — a direct read silently produced
 * `undefined` in testcontainers mode.
 *
 * The safety guards are unchanged: `DATABASE_URL` is never read, and a
 * supplied URL must name a database containing "test" unless
 * `RUN_LIVE_INTEGRATION_DB_OK=1`.
 */

/**
 * Schema and upgrade proofs must not inherit temporary tables, columns or rows
 * from earlier suites in the shared CI database. Build a separately named test
 * database from template0, using the real wrapper and committed SQL. No schema
 * reset, migration undo, production URL or snapshot of the shared data is used.
 */
async function acquireIsolatedIntegrationDatabase(
  options: IntegrationDatabaseOptions,
): Promise<IntegrationDatabase> {
  assertLiveIntegrationEnv();
  const { randomUUID } = await import("node:crypto");
  const fs = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { pathToFileURL } = await import("node:url");
  const { default: pg } = await import("pg");
  const apiRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const migrationRoot = path.join(apiRoot, "prisma", "migrations");
  const migrations = fs.readdirSync(migrationRoot).filter(name =>
    fs.existsSync(path.join(migrationRoot, name, "migration.sql")),
  ).sort();
  const through = options.throughMigration;
  // This historical migration predates timestamped folder naming.
  const historicalUndated = new Set(["email_password_auth"]);
  if (through) {
    const unknown = migrations.filter(name =>
      !/^[0-9]{8}(?:[0-9]{6})?_/.test(name) && !historicalUndated.has(name),
    );
    if (unknown.length) {
      throw new Error("Unclassified migration names in historical baseline: " + unknown.join(", "));
    }
  }
  if (through && !migrations.includes(through)) {
    throw new Error("Unknown historical migration boundary: " + through);
  }

  const parent = options.parent ?? await acquireIntegrationDatabase();
  const ownsParent = !options.parent;
  const base = new URL(parent.url);
  const name = "proovra_isolated_test_" + randomUUID().replace(/-/g, "");
  const target = new URL(parent.url);
  target.pathname = "/" + name;
  const adminUrl = new URL(parent.url);
  adminUrl.pathname = "/postgres";
  let created = false;
  let staging: string | null = null;
  let released = false;

  const adminQuery = async (sql: string) => {
    const client = new pg.Client({ connectionString: adminUrl.toString() });
    await client.connect();
    try { await client.query(sql); } finally { await client.end(); }
  };
  const release = async () => {
    if (released) return;
    try {
      if (created) await adminQuery(`DROP DATABASE "${name}" WITH (FORCE)`);
      released = true;
    } finally {
      if (staging) fs.rmSync(staging, { recursive: true, force: true });
      if (ownsParent) await parent.release();
    }
  };

  try {
    // These are the only servers this helper may create/drop databases on.
    if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(base.hostname)) {
      throw new Error("Isolated integration databases require a loopback test server");
    }
    await adminQuery(`CREATE DATABASE "${name}" TEMPLATE template0`);
    created = true;
    const args = [path.join(apiRoot, "scripts", "safe-migrate.mjs"), "deploy"];
    if (through) {
      staging = fs.mkdtempSync(path.join(tmpdir(), "proovra-migration-baseline-"));
      const stagedMigrations = path.join(staging, "migrations");
      fs.mkdirSync(stagedMigrations);
      fs.copyFileSync(path.join(migrationRoot, "migration_lock.toml"), path.join(stagedMigrations, "migration_lock.toml"));
      for (const migration of migrations.filter(name => name <= through || historicalUndated.has(name))) {
        fs.cpSync(path.join(migrationRoot, migration), path.join(stagedMigrations, migration), { recursive: true });
      }
      const config = path.join(staging, "prisma.config.mjs");
      fs.writeFileSync(config, [
        "import base from " + JSON.stringify(pathToFileURL(path.join(apiRoot, "prisma.config.ts")).href) + ";",
        "export default { ...base, schema: " + JSON.stringify(path.join(apiRoot, "prisma", "schema.prisma")) +
          ", migrations: { ...base.migrations, path: " + JSON.stringify(stagedMigrations) + " } };",
        "",
      ].join("\n"));
      args.push("--config", config);
    }
    const result = spawnSync(process.execPath, args, {
      cwd: apiRoot,
      env: {
        ...process.env,
        PROOVRA_ENV_BOOTSTRAPPED: "1",
        DATABASE_URL: target.toString(),
        DIRECT_URL: target.toString(),
        TEST_DATABASE_URL: target.toString(),
        SHADOW_DATABASE_URL: "",
      },
      encoding: "utf8",
      timeout: 600_000,
      maxBuffer: 16 * 1024 * 1024,
    });
    if (result.status !== 0) {
      throw new Error("Isolated test database migration failed:\n" +
        [result.error?.message ?? "", result.stdout ?? "", result.stderr ?? ""].join("\n"));
    }
    if (staging) {
      fs.rmSync(staging, { recursive: true, force: true });
      staging = null;
    }
    return { url: target.toString(), source: parent.source, release };
  } catch (error) {
    try { await release(); } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], "Isolated database setup and cleanup failed");
    }
    throw error;
  }
}

export type IntegrationDatabaseOptions = {
  /** A fresh database on the canonical test server, never a clone of test data. */
  isolate?: boolean;
  /** Build a historical baseline using only migrations up to this name. */
  throughMigration?: string;
  /** Reuse an already acquired canonical server; it remains caller-owned. */
  parent?: IntegrationDatabase;
};

export async function acquireIntegrationDatabase(
  options: IntegrationDatabaseOptions = {},
): Promise<IntegrationDatabase> {
  if (options.isolate) return acquireIsolatedIntegrationDatabase(options);
  if (options.throughMigration || options.parent) {
    throw new Error("Historical migrations and parent require isolate: true");
  }
  const { testDatabaseUrl } = assertLiveIntegrationEnv();
  if (testDatabaseUrl) {
    return {
      url: testDatabaseUrl,
      source: "TEST_DATABASE_URL",
      release: async () => undefined,
    };
  }
  if (!isAutoPostgresEnabled()) {
    throw new Error(
      "acquireIntegrationDatabase: no TEST_DATABASE_URL resolved and " +
        "testcontainers mode is disabled. Either set TEST_DATABASE_URL or " +
        "remove RUN_LIVE_INTEGRATION_NO_TESTCONTAINERS=1.",
    );
  }

  const { PostgreSqlContainer } = await import("@testcontainers/postgresql");
  // PHASE 12 — POINT 7 (2026-08-05): PostgreSQL 16 WITH pgvector.
  //
  // `postgres:16-alpine` has no `vector` extension, so the migration that adds
  // `evidence_semantic_chunks.embedding_vector` cannot create the column, and
  // `family-intelligence-operations.integration.test.ts` refuses to run rather
  // than report a proof it cannot have earned. That refusal is correct — but it
  // meant the intelligence-operations family could never be proven in
  // testcontainers mode, and the run said "1 suite failed" instead of "this
  // image cannot host the schema".
  //
  // `pgvector/pgvector:pg16` IS PostgreSQL 16; it only adds the extension the
  // schema already depends on, and it is the same image the disposable
  // rehearsal database uses.
  const container = await new PostgreSqlContainer("pgvector/pgvector:pg16")
    .withDatabase("proovra_integration_test")
    .withUsername("proovra_test")
    .withPassword("proovra_test_password")
    .start();

  let stopped = false;
  const release = async (): Promise<void> => {
    if (stopped) return;
    stopped = true;
    await container.stop().catch(() => undefined);
  };

  const url = container.getConnectionUri();
  // Apply migrations against the ephemeral DB. `prisma migrate deploy` is the
  // canonical, non-destructive path; it is safe because the container is new.
  const migrateResult = spawnSync("pnpm", ["exec", "prisma", "migrate", "deploy"], {
    // fileURLToPath, never `pathname.replace(/^\//, "")`: that stripped the
    // root of a POSIX path ("/home/…" became the relative "home/…"), so on
    // Linux the spawn failed before Prisma ran (stdout/stderr null).
    cwd: path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."),
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
    encoding: "utf8",
    shell: true,
  });
  if (migrateResult.status !== 0) {
    // Release BEFORE throwing — a failed migration must not leak a container.
    await release();
    throw new Error(
      `prisma migrate deploy failed against the testcontainer Postgres.\n` +
        `stdout:\n${migrateResult.stdout}\n` +
        `stderr:\n${migrateResult.stderr}`,
    );
  }

  return { url, source: "testcontainers", release };
}

// =============================================================================
// Boot
// =============================================================================

/**
 * Bound how long a DISPOSABLE TEST database session may wait.
 *
 * PostgreSQL applies no `lock_timeout` by default, so a query blocked on a row
 * lock waits forever. That is what turned a concurrency defect into three
 * silent five-minute Vitest timeouts in CI: the losing purge transactions sat
 * blocked on `FOR UPDATE`, holding both their row locks and their pool
 * connections, and every later write queued behind them until the test deadline
 * killed the run with no cause reported.
 *
 * The production defect is fixed at its source (the purge now uses SKIP LOCKED
 * and never creates a waiter). These settings are the SAFETY NET: any residual
 * wait — from this suite or a future one — surfaces as a fast, classified
 * PostgreSQL error instead of a five-minute silence.
 *
 * Applied through the connection URL's `options` parameter, which `pg` passes
 * as startup options, so EVERY pooled connection inherits it. Applied only to
 * the URL the tests and the booted app use; migrations keep the raw URL, since
 * a long DDL statement is legitimate. Never applied to production: this
 * function is test-harness code and the URL it bounds is the disposable
 * integration database.
 *
 * Chosen against measured healthy behaviour — integration transactions here
 * complete in milliseconds and the slowest whole FILE is ~13s — so these are
 * far above anything healthy and far below the per-test deadline.
 */
export function withBoundedWaits(rawUrl: string): string {
  const settings = [
    // A lock wait longer than this is a defect, not slowness.
    "-c lock_timeout=15s",
    // A single statement longer than this is a defect too. Deliberately BELOW
    // the per-test deadline so the database reports the cause before Vitest
    // reports a bare timeout.
    "-c statement_timeout=30s",
    // A transaction left open and idle is exactly the leak that starved the
    // pool; PostgreSQL reclaims it instead of the suite hanging on it.
    "-c idle_in_transaction_session_timeout=30s",
  ].join(" ");

  try {
    const url = new URL(rawUrl);
    // Never clobber an explicit caller-supplied `options`.
    if (url.searchParams.has("options")) return rawUrl;
    url.searchParams.set("options", settings);
    return url.toString();
  } catch {
    // An unparseable URL is the caller's problem to report, not ours to mask.
    return rawUrl;
  }
}

/**
 * Prove the disposable Redis is REACHABLE before any suite depends on it.
 *
 * The queue connection is created with `maxRetriesPerRequest: null` — BullMQ
 * requires that for its blocking commands, and it means "retry forever". So a
 * command issued against an address where nothing listens never settles: the
 * awaiting test simply stops, and the only thing reported is that it ran out of
 * time. That is exactly how three suites failed in CI. `safe-environment.ts`
 * deliberately refuses to inherit `REDIS_URL` (these suites once reached a
 * hosted instance), so the address it uses is `P7_TEST_REDIS_URL` or the
 * conventional local port — and if the runner put Redis somewhere else, every
 * enqueue hangs.
 *
 * A bounded probe turns that into a classified failure in a second or two,
 * naming the port it tried. It never falls back to another address: an
 * unreachable disposable Redis is a setup error to fix, not something to route
 * around.
 */
async function assertDisposableRedisReachable(): Promise<void> {
  const url = process.env.REDIS_URL?.trim();
  if (!url) return;

  const { default: IORedis } = await import("ioredis");
  const probe = new IORedis(url, {
    // Bounded on every axis — this probe must never become the thing that hangs.
    maxRetriesPerRequest: 1,
    connectTimeout: 2_000,
    commandTimeout: 2_000,
    enableOfflineQueue: false,
    retryStrategy: () => null,
    lazyConnect: true,
  });

  // Report the address WITHOUT credentials: host and port only.
  let where = "the configured Redis";
  try {
    const parsed = new URL(url);
    where = `${parsed.hostname}:${parsed.port || "6379"}`;
  } catch {
    /* keep the generic description */
  }

  try {
    await probe.connect();
    await probe.ping();
  } catch (cause) {
    throw new Error(
      `Integration harness: the disposable Redis at ${where} is unreachable. ` +
        "These suites enqueue jobs, and the queue connection retries forever, so " +
        "an absent Redis surfaces as tests that time out with no cause. Start a " +
        "disposable Redis there, or point P7_TEST_REDIS_URL at one. " +
        `(${cause instanceof Error ? cause.message : String(cause)})`,
    );
  } finally {
    probe.disconnect();
  }
}

/**
 * Boots the Fastify app + opens a Prisma client against TEST_DATABASE_URL.
 * The caller is responsible for running migrations beforehand — the
 * harness deliberately does NOT shell out to prisma migrate.
 *
 * Returns the live `app` (use `app.inject(...)` for HTTP calls without
 * a network port) + seeded fixtures + a cleanup function.
 */
export async function bootIntegrationHarness(
  databaseOptions: IntegrationDatabaseOptions = {},
): Promise<IntegrationHarness> {
  const database = await acquireIntegrationDatabase(databaseOptions);
  await assertDisposableRedisReachable();

  // Override DATABASE_URL for the lifetime of this process so Prisma
  // points at the test DB. Save the original so cleanup can restore it.
  const originalDatabaseUrl = process.env.DATABASE_URL;
  process.env.DATABASE_URL = withBoundedWaits(database.url);

  // Late-bind imports so we don't accidentally read DATABASE_URL at
  // module load time before we've overridden it.
  const { buildServer } = await import("../src/server.js");
  const { prisma } = await import("../src/db.js");

  const inFlightHandlers = new Set<Promise<unknown>>();
  let app: FastifyInstance;
  try {
    app = await buildServer({
      onHandlerPromise: (p) => {
        inFlightHandlers.add(p);
        const done = () => inFlightHandlers.delete(p);
        p.then(done, done);
      },
    });
    await app.ready();
  } catch (err) {
    // Boot failed — restore the environment and release the container rather
    // than leaking both for the rest of the run.
    if (originalDatabaseUrl !== undefined) process.env.DATABASE_URL = originalDatabaseUrl;
    else delete process.env.DATABASE_URL;
    await database.release();
    throw err;
  }

  let fixtures: SeededFixtures;
  try {
    fixtures = await seedFixtures(
      prisma as unknown as import("@prisma/client").PrismaClient,
    );
  } catch (err) {
    // Seeding failed — close the server too, then release.
    await app.close().catch(() => undefined);
    if (originalDatabaseUrl !== undefined) process.env.DATABASE_URL = originalDatabaseUrl;
    else delete process.env.DATABASE_URL;
    await database.release();
    throw err;
  }

  return {
    app,
    fixtures,
    mintSessionToken: async (userId, email, opts) => {
      const { signJwt } = await import("../src/services/jwt.js");
      const now = Math.floor(Date.now() / 1000);
      return signJwt(
        { sub: userId, provider: "EMAIL", email, authMethod: "PASSWORD", authAt: now, ...(opts?.mfaVerified ? { mfaAt: now } : {}) },
        process.env.AUTH_JWT_SECRET as string,
        60 * 60,
      );
    },
    handlersSettled: async () => {
      while (inFlightHandlers.size > 0) await Promise.allSettled([...inFlightHandlers]);
    },
    cleanup: async () => {
      let poolLeak: string | null = null;
      try {
        await cleanupFixtures(
          prisma as unknown as import("@prisma/client").PrismaClient,
          fixtures,
        );
      } finally {
        // PHASE 13 §4 — TEARDOWN ORDER. Every resource that holds a connection
        // must be closed BEFORE the container that serves it is stopped:
        //
        //   1. the Fastify app (stops accepting and finishes in-flight work)
        //   2. Prisma + the pg pool it was handed (releases every connection)
        //   3. only then the container
        //
        // Stopping the container first is what produced `57P01` after the last
        // assertion: PostgreSQL terminated the still-borrowed connections and
        // `pg` raised asynchronously, failing the process on a suite where
        // every test had passed.
        await app.close().catch(() => undefined);

        const { closeDatabasePool } = await import("../src/db.js");
        const poolState = await closeDatabasePool();
        // A guard, not a formality: if anything is still borrowed here, the
        // container stop below WILL raise 57P01 again, and the run should say
        // which resource held on rather than reporting a mystery error.
        // Recorded here, raised AFTER the teardown completes. Throwing from a
        // `finally` replaces whatever exception was already propagating, so a
        // leaked connection would have erased the real failure that caused it —
        // and the rest of the teardown below would never run either.
        if (poolState.totalCount !== 0 || poolState.waitingCount !== 0) {
          poolLeak =
            `integration teardown: the database pool was not fully released before the container stop ` +
            `(total=${poolState.totalCount}, idle=${poolState.idleCount}, waiting=${poolState.waitingCount})`;
        }

        if (originalDatabaseUrl !== undefined) {
          process.env.DATABASE_URL = originalDatabaseUrl;
        } else {
          delete process.env.DATABASE_URL;
        }
        await database.release();
      }
      // Reached only when the teardown itself did not throw, which is the
      // point: a leaked connection is reported, never used to mask a failure.
      if (poolLeak !== null) throw new Error(poolLeak);
    },
  };
}

// =============================================================================
// Seeding
// =============================================================================

/**
 * Seed two organizations + a personal user with the fixture set the
 * runtime probe needs. Returns the IDs and bearer tokens.
 *
 * Implementation hard rules:
 *
 *   - All writes are scoped by deterministic test-prefix IDs (no
 *     production data ever shares the namespace).
 *   - Tokens are minted via the production `signJwt` so the request
 *     pipeline experiences a real authenticated session.
 *   - Personal Space is created via the real `ensurePersonalWorkspace`
 *     bootstrap so its `isPersonal=true` flag is set correctly.
 *   - Reports / VerificationPackages / LegalHolds are NOT created here
 *     unless they are required for a specific assertion — the probe
 *     uses `null` for those fixture fields when absent.
 */
async function seedFixtures(
  prisma: import("@prisma/client").PrismaClient,
): Promise<SeededFixtures> {
  const { signJwt } = await import("../src/services/jwt.js");
  const { ensurePersonalWorkspace } = await import(
    "../src/services/platform-context/workspace-bootstrap.service.js"
  );

  const secret = process.env.AUTH_JWT_SECRET;
  if (!secret) {
    throw new Error(
      "AUTH_JWT_SECRET is required to mint integration test tokens. " +
        "Set it in your test environment alongside TEST_DATABASE_URL.",
    );
  }
  const mintToken = (userId: string, email: string | null): string =>
    signJwt(
      // PHASE 10 §10.2 — mint a token with SUPPORTED provenance (PASSWORD), as
      // production does. `requireAuth` rejects tokens with missing/UNKNOWN
      // provenance (→ reauthenticate), so integration fixtures must carry a
      // proven authMethod exactly like a real logged-in user.
      {
        sub: userId,
        provider: "EMAIL",
        email,
        authMethod: "PASSWORD",
        authAt: Math.floor(Date.now() / 1000),
      },
      secret,
      60 * 60 * 1, // 1 hour
    );

  // --------------------------------------------------------------------------
  // Create users — deterministic emails so the fixtures can be re-applied.
  // --------------------------------------------------------------------------
  const stamp = Date.now();
  const tag = `int-${stamp}`;
  async function createUser(input: {
    email: string;
    firstName: string;
    lastName: string;
  }): Promise<{ id: string; email: string }> {
    const user = await prisma.user.create({
      data: {
        email: input.email,
        firstName: input.firstName,
        lastName: input.lastName,
        provider: "EMAIL",
        providerUserId: input.email,
      },
      select: { id: true, email: true },
    });
    // PHASE 12 — seed VALID new-architecture state: every harness user has
    // accepted the CURRENT required legal policies (routes behind
    // requireAuthAndLegal otherwise 428 before tenancy resolution, masking
    // the behavior under test with fixture-only legacy state).
    const { REQUIRED_LEGAL_VERSIONS } = await import("../src/legal/legal-versioning.js");
    await prisma.userLegalAcceptance.createMany({
      data: Object.entries(REQUIRED_LEGAL_VERSIONS).map(([policyKey, policyVersion]) => ({
        userId: user.id,
        policyKey,
        policyVersion: policyVersion as string,
        source: "integration-harness",
      })),
    });
    return { id: user.id, email: user.email ?? input.email };
  }

  const personalUser = await createUser({
    email: `personal-${tag}@test.proovra.local`,
    firstName: "Personal",
    lastName: "User",
  });
  const userAOwner = await createUser({
    email: `a-owner-${tag}@test.proovra.local`,
    firstName: "AOrg",
    lastName: "Owner",
  });
  const userAAdmin = await createUser({
    email: `a-admin-${tag}@test.proovra.local`,
    firstName: "AOrg",
    lastName: "Admin",
  });
  const userAMember = await createUser({
    email: `a-member-${tag}@test.proovra.local`,
    firstName: "AOrg",
    lastName: "Member",
  });
  const userAViewer = await createUser({
    email: `a-viewer-${tag}@test.proovra.local`,
    firstName: "AOrg",
    lastName: "Viewer",
  });
  const userBOwner = await createUser({
    email: `b-owner-${tag}@test.proovra.local`,
    firstName: "BOrg",
    lastName: "Owner",
  });
  const userBAdmin = await createUser({
    email: `b-admin-${tag}@test.proovra.local`,
    firstName: "BOrg",
    lastName: "Admin",
  });
  const userBMember = await createUser({
    email: `b-member-${tag}@test.proovra.local`,
    firstName: "BOrg",
    lastName: "Member",
  });
  const userBViewer = await createUser({
    email: `b-viewer-${tag}@test.proovra.local`,
    firstName: "BOrg",
    lastName: "Viewer",
  });

  // --------------------------------------------------------------------------
  // Personal Space — created via the real bootstrap so isPersonal=true
  // and the partial unique index is honored.
  // --------------------------------------------------------------------------
  const personalSpace = await ensurePersonalWorkspace({
    userId: personalUser.id,
  });

  // --------------------------------------------------------------------------
  // Organizations
  // --------------------------------------------------------------------------
  async function createOrg(
    name: string,
    ownerId: string,
  ): Promise<{ id: string }> {
    // Phase 2.7X Stage 6 — teams.organization_id is NOT NULL. Every
    // team must be bound to an Organization. The integration harness
    // creates one atomically so the legacy fixture (which calls this
    // helper a "createOrg" though it actually creates a Team) stays
    // backwards-compatible. The org is created in the same shape as
    // the production POST /v1/teams + workspace-bootstrap code paths.
    return prisma.$transaction(async (tx) => {
      const org = await tx.organization.create({
        data: {
          name,
          billingOwnerUserId: ownerId,
          status: "ACTIVE",
          // ARCH-002 — a CUSTOMER Organization, so the workspace below is
          // structurally an ORGANIZATION workspace. The default is SYSTEM (an
          // internal container), and leaving it there while calling the
          // workspace ORGANIZATION would be the exact owner/provisioner
          // disagreement the contract migration refuses.
          kind: "CUSTOMER",
        },
        select: { id: true },
      });
      await tx.organizationMembership.create({
        data: {
          organizationId: org.id,
          userId: ownerId,
          role: "ORG_OWNER",
        },
      });
      const workspace = await tx.team.create({
        data: {
          name,
          ownerUserId: ownerId,
          isPersonal: false,
          organizationId: org.id,
          // PHASE 12 CORRECTIVE PASS §5.2 (ARCH-002, 2026-08-06) — STATED.
          //
          // These fixtures previously left `workspaceKind` NULL, and the
          // classifier's plan-derived fallback then read them as OWNED (plan
          // FREE). Every suite that thought it was exercising an ORGANIZATION
          // workspace was in fact exercising an Owned one, so the
          // Organization-lifecycle branch of the authorization chain was never
          // reached — which is precisely why the NEW-005 probe had to set the
          // kind by hand before it could test a suspended Organization.
          //
          // The Organization created above IS a CUSTOMER organization, so the
          // structurally correct kind is ORGANIZATION.
          workspaceKind: "ORGANIZATION",
        },
        select: { id: true },
      });
      // Provisioning always writes this row. A customer Organization without one
      // has no rule a session could satisfy, and is refused (AUTHZ-001).
      await tx.organizationSecurityPolicy.create({
        data: { organizationId: org.id, teamId: workspace.id },
      });
      return workspace;
    });
  }
  const orgA = await createOrg(`OrgA-${tag}`, userAOwner.id);
  const orgB = await createOrg(`OrgB-${tag}`, userBOwner.id);

  async function addMember(
    teamId: string,
    userId: string,
    role: "OWNER" | "ADMIN" | "MEMBER" | "VIEWER",
  ): Promise<void> {
    await prisma.teamMember.create({
      data: { teamId, userId, role, status: "ACTIVE" },
    });
  }
  await addMember(orgA.id, userAOwner.id, "OWNER");
  await addMember(orgA.id, userAAdmin.id, "ADMIN");
  await addMember(orgA.id, userAMember.id, "MEMBER");
  await addMember(orgA.id, userAViewer.id, "VIEWER");
  await addMember(orgB.id, userBOwner.id, "OWNER");
  await addMember(orgB.id, userBAdmin.id, "ADMIN");
  await addMember(orgB.id, userBMember.id, "MEMBER");
  await addMember(orgB.id, userBViewer.id, "VIEWER");

  // --------------------------------------------------------------------------
  // Evidence + Case rows. We create minimum-viable records so the
  // probe can resolve them; the cross-tenant assertions don't require
  // full custody chains.
  // --------------------------------------------------------------------------
  async function createEvidence(
    teamId: string,
    ownerUserId: string,
    title: string,
  ): Promise<{ id: string }> {
    // PHASE 12 — new-architecture tenancy shape: evidence organization
    // attribution DERIVES from the persisted Workspace (Phase A1's
    // evidence_team_implies_org_chk forbids team-bound evidence without an
    // Organization). Legacy team-only seeding is an impossible combination.
    const team = await prisma.team.findUniqueOrThrow({
      where: { id: teamId },
      select: { organizationId: true },
    });
    return prisma.evidence.create({
      data: {
        title,
        type: "PHOTO",
        status: "CREATED",
        teamId,
        organizationId: team.organizationId,
        ownerUserId,
      },
      select: { id: true },
    });
  }
  async function createCase(
    teamId: string,
    ownerUserId: string,
    name: string,
  ): Promise<{ id: string }> {
    return prisma.case.create({
      data: { name, teamId, ownerUserId },
      select: { id: true },
    });
  }
  const evidenceA = await createEvidence(
    orgA.id,
    userAOwner.id,
    `OrgA evidence (${tag})`,
  );
  const evidenceB = await createEvidence(
    orgB.id,
    userBOwner.id,
    `OrgB evidence (${tag})`,
  );
  const evidencePersonal = await createEvidence(
    personalSpace.teamId,
    personalUser.id,
    `Personal evidence (${tag})`,
  );

  const caseA = await createCase(
    orgA.id,
    userAOwner.id,
    `OrgA case (${tag})`,
  );
  const caseB = await createCase(
    orgB.id,
    userBOwner.id,
    `OrgB case (${tag})`,
  );
  const casePersonal = await createCase(
    personalSpace.teamId,
    personalUser.id,
    `Personal case (${tag})`,
  );

  return {
    teamA: {
      teamId: orgA.id,
      ownerUserId: userAOwner.id,
      adminUserId: userAAdmin.id,
      memberUserId: userAMember.id,
      viewerUserId: userAViewer.id,
      ownerToken: mintToken(userAOwner.id, userAOwner.email),
      adminToken: mintToken(userAAdmin.id, userAAdmin.email),
      memberToken: mintToken(userAMember.id, userAMember.email),
      viewerToken: mintToken(userAViewer.id, userAViewer.email),
      evidenceId: evidenceA.id,
      caseId: caseA.id,
      reportId: null,
      packageId: null,
      legalHoldId: null,
    },
    teamB: {
      teamId: orgB.id,
      ownerUserId: userBOwner.id,
      adminUserId: userBAdmin.id,
      memberUserId: userBMember.id,
      viewerUserId: userBViewer.id,
      ownerToken: mintToken(userBOwner.id, userBOwner.email),
      adminToken: mintToken(userBAdmin.id, userBAdmin.email),
      memberToken: mintToken(userBMember.id, userBMember.email),
      viewerToken: mintToken(userBViewer.id, userBViewer.email),
      evidenceId: evidenceB.id,
      caseId: caseB.id,
      reportId: null,
      packageId: null,
      legalHoldId: null,
    },
    personal: {
      userId: personalUser.id,
      token: mintToken(personalUser.id, personalUser.email),
      teamId: personalSpace.teamId,
      evidenceId: evidencePersonal.id,
      caseId: casePersonal.id,
      reportId: null,
    },
  };
}

async function cleanupFixtures(
  prisma: import("@prisma/client").PrismaClient,
  fixtures: SeededFixtures,
): Promise<void> {
  // Tear down in dependency order. Cascade rules on Evidence and Case
  // handle their children; we explicitly delete Teams + Users last.
  const teamIds = [
    fixtures.teamA.teamId,
    fixtures.teamB.teamId,
    fixtures.personal.teamId,
  ];
  const userIds = [
    fixtures.teamA.ownerUserId,
    fixtures.teamA.adminUserId,
    fixtures.teamA.memberUserId,
    fixtures.teamA.viewerUserId,
    fixtures.teamB.ownerUserId,
    fixtures.teamB.adminUserId,
    fixtures.teamB.memberUserId,
    fixtures.teamB.viewerUserId,
    fixtures.personal.userId,
  ];

  await prisma.evidence
    .deleteMany({ where: { teamId: { in: teamIds } } })
    .catch(() => undefined);
  await prisma.case
    .deleteMany({ where: { teamId: { in: teamIds } } })
    .catch(() => undefined);
  await prisma.teamMember
    .deleteMany({ where: { teamId: { in: teamIds } } })
    .catch(() => undefined);
  await prisma.team
    .deleteMany({ where: { id: { in: teamIds } } })
    .catch(() => undefined);
  await prisma.user
    .deleteMany({ where: { id: { in: userIds } } })
    .catch(() => undefined);
}
