/**
 * OA-13 — migration 20281206050000_support_access_request_lifecycle, run for real
 * against PostgreSQL through the repository's migration wrapper
 * (`node scripts/safe-migrate.mjs deploy`), on scratch databases created and
 * dropped here.
 *
 *   FRESH    the harness database is built by `prisma migrate deploy` from
 *            nothing; the ten columns are there, nullable, with no default.
 *   UPGRADE  a database with every earlier migration applied and this one not
 *            (rows written by the baseline code) is upgraded by
 *            the wrapper: the columns arrive, the existing rows are untouched
 *            and stay NULL (recorded before the lifecycle), and what the
 *            baseline image reads still reads the same.
 *   DRIFT    one of the columns already exists (a hand-applied hotfix): the
 *            migration fails as a whole and changes nothing, the wrapper exits
 *            non-zero, the next deploy is refused until the failed row is
 *            resolved, and after the drift is removed it applies cleanly.
 */
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { acquireIntegrationDatabase, type IntegrationDatabase } from "./integration-harness.js";

const MIGRATION = "20281206050000_support_access_request_lifecycle";
const API_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
/**
 * The head a database is at just before this migration: the newest migration on
 * disk that sorts below it. At the audited baseline that was
 * 20281202090000_review_insert_drift_repair; once the other remediation
 * migrations (20281206030000, 20281206031000) are merged it is the last of
 * those. Derived, so the upgrade test keeps describing "everything but this
 * migration applied" whatever is merged beside it.
 */
const PREVIOUS_HEAD = readdirSync(path.join(API_ROOT, "prisma", "migrations"))
  .filter((name) => /^[0-9]{14}_/.test(name) && name < MIGRATION)
  .sort()
  .pop() as string;
const COLUMNS = [
  "requested_at_utc",
  "requested_duration_seconds",
  "request_expires_at_utc",
  "approval_basis",
  "approved_at_utc",
  "emergency_reason",
  "denied_by_user_id",
  "denied_at_utc",
  "ended_by_user_id",
  "ended_by_side",
];
// Each upgrade starts from committed migrations through PREVIOUS_HEAD, not
// by attempting to undo every later migration on a copy of the shared DB.
let db: IntegrationDatabase;
const scratch: IntegrationDatabase[] = [];

function urlFor(database: string): string {
  const u = new URL(db.url);
  u.pathname = `/${database}`;
  return u.toString();
}
async function withClient<T>(url: string, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

/** A clean historical baseline built by the real wrapper from committed SQL. */
async function baselineDatabase(): Promise<string> {
  const baseline = await acquireIntegrationDatabase({
    isolate: true,
    throughMigration: PREVIOUS_HEAD,
    parent: db,
  });
  scratch.push(baseline);
  await withClient(baseline.url, async (c) => {
    const head = await c.query(
      `SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND migration_name ~ '^[0-9]{14}_' ORDER BY migration_name DESC LIMIT 1`,
    );
    expect(head.rows[0].migration_name, "historical baseline head").toBe(PREVIOUS_HEAD);
    const future = await c.query(
      `SELECT count(*)::int AS n FROM _prisma_migrations WHERE migration_name >= $1 AND migration_name ~ '^[0-9]{8}([0-9]{6})?_'`, [MIGRATION],
    );
    expect(future.rows[0].n, "no target or later migration is already applied").toBe(0);
    const historicalNames = [
      "20260407_add_legal_acceptance_and_cookie_consent",
      "20260418_report_snapshot_fields",
      "20260430_add_tsa_input_digest_fields",
      "email_password_auth",
    ];
    const historical = await c.query(
      "SELECT migration_name FROM _prisma_migrations WHERE migration_name = ANY($1::text[]) AND finished_at IS NOT NULL AND rolled_back_at IS NULL",
      [historicalNames],
    );
    expect(historical.rows.map((row: { migration_name: string }) => row.migration_name).sort()).toEqual(historicalNames.sort());
    const names = (await columns(c)).map(column => column.column_name);
    for (const column of COLUMNS) expect(names).not.toContain(column);
  });
  return new URL(baseline.url).pathname.replace(/^\//, "");
}

/** The repository's real migration path. */
function safeMigrate(database: string, args: string[] = ["deploy"]) {
  return spawnSync(process.execPath, [path.join(API_ROOT, "scripts", "safe-migrate.mjs"), ...args], {
    cwd: API_ROOT,
    env: { ...process.env, PROOVRA_ENV_BOOTSTRAPPED: "1", DATABASE_URL: urlFor(database), DIRECT_URL: urlFor(database) },
    encoding: "utf8",
  });
}

async function columns(c: pg.Client) {
  const r = await c.query(
    `SELECT column_name, is_nullable, column_default, data_type, character_maximum_length
       FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'support_access_grants'
      ORDER BY column_name`,
  );
  return r.rows as Array<{ column_name: string; is_nullable: string; column_default: string | null; data_type: string; character_maximum_length: number | null }>;
}

/** Rows as the baseline code wrote them: an active grant, and a revoked one. */
async function seedBaselineRows(c: pg.Client): Promise<{ active: string; revoked: string }> {
  const active = randomUUID();
  const revoked = randomUUID();
  // The parents are irrelevant to this migration; skip the foreign keys for the seed only.
  await c.query("SET session_replication_role = replica");
  await c.query(
    `INSERT INTO support_access_grants (id, support_user_id, organization_id, team_id, reason, access_level, status, approved_by_user_id, started_at_utc, expires_at_utc, revoked_at_utc)
     VALUES ($1, $3, $4, NULL, 'Baseline active grant', 'READ_ONLY', 'ACTIVE', $5, now(), now() + interval '2 hours', NULL),
            ($2, $3, $4, $6, 'Baseline revoked grant', 'READ_ONLY', 'REVOKED', NULL, now() - interval '1 day', now() - interval '20 hours', now() - interval '22 hours')`,
    [active, revoked, randomUUID(), randomUUID(), randomUUID(), randomUUID()],
  );
  await c.query("SET session_replication_role = DEFAULT");
  return { active, revoked };
}

const BASELINE_READ = `SELECT id, support_user_id, organization_id, team_id, reason, access_level, status, approved_by_user_id, started_at_utc, expires_at_utc, revoked_at_utc
                         FROM support_access_grants ORDER BY id`;

describe("OA-13 migration: support access request lifecycle columns", () => {
  beforeAll(async () => {
    db = await acquireIntegrationDatabase();
  }, 900_000);

  afterAll(async () => {
    for (const baseline of scratch) await baseline.release();
    await db?.release();
  }, 300_000);

  it("FRESH: a database built from nothing has the ten columns, nullable, with no default, and no new index or constraint", async () => {
    await withClient(db.url, async (c) => {
      const cols = await columns(c);
      for (const name of COLUMNS) {
        const col = cols.find((x) => x.column_name === name);
        expect(col, `${name} is missing`).toBeDefined();
        expect(col!.is_nullable, `${name} must be nullable`).toBe("YES");
        expect(col!.column_default, `${name} must have no default`).toBeNull();
      }
      expect(cols.find((x) => x.column_name === "approval_basis")).toMatchObject({ data_type: "character varying", character_maximum_length: 32 });
      expect(cols.find((x) => x.column_name === "emergency_reason")).toMatchObject({ data_type: "character varying", character_maximum_length: 600 });
      expect(cols.find((x) => x.column_name === "requested_duration_seconds")!.data_type).toBe("integer");
      expect(cols.find((x) => x.column_name === "denied_by_user_id")!.data_type).toBe("uuid");
      // status stays an unconstrained VARCHAR(24): PENDING / DENIED / WITHDRAWN need no DDL.
      expect(cols.find((x) => x.column_name === "status")).toMatchObject({ data_type: "character varying", character_maximum_length: 24 });
      const checks = await c.query(
        `SELECT conname FROM pg_constraint WHERE conrelid = 'support_access_grants'::regclass AND contype = 'c'`,
      );
      expect(checks.rows).toEqual([]);
      const idx = await c.query(`SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'support_access_grants' ORDER BY 1`);
      expect(idx.rows.map((r: { indexname: string }) => r.indexname)).toEqual([
        "support_access_grants_organization_id_status_idx",
        "support_access_grants_pkey",
        "support_access_grants_support_user_id_status_idx",
      ]);
      const applied = await c.query(
        `SELECT finished_at, rolled_back_at FROM _prisma_migrations WHERE migration_name = $1`,
        [MIGRATION],
      );
      expect(applied.rows).toHaveLength(1);
      expect(applied.rows[0].finished_at).not.toBeNull();
      expect(applied.rows[0].rolled_back_at).toBeNull();
    });
  });

  it("UPGRADE: the wrapper takes the audited baseline to the new head; existing rows are untouched and stay NULL", async () => {
    const name = await baselineDatabase();
    // The baseline contains only this test's rows. Compare the entire table
    // before/after the wrapper applies the target and all later migrations.
    const { before, ids } = await withClient(urlFor(name), async (c) => {
      expect((await columns(c)).map((x) => x.column_name)).not.toContain("approval_basis");
      const seeded = await seedBaselineRows(c);
      return { before: (await c.query(BASELINE_READ)).rows, ids: seeded };
    });
    expect(before.map((r: { id: string }) => r.id)).toEqual(expect.arrayContaining([ids.active, ids.revoked]));

    const run = safeMigrate(name);
    expect(run.status, `${run.stdout}\n${run.stderr}`).toBe(0);
    expect(run.stderr).toContain("[safe-migrate]");
    expect(`${run.stdout}${run.stderr}`).toContain(MIGRATION);

    await withClient(urlFor(name), async (c) => {
      const cols = (await columns(c)).map((x) => x.column_name);
      for (const column of COLUMNS) expect(cols).toContain(column);
      // What the baseline image reads is byte-for-byte what it read before.
      expect((await c.query(BASELINE_READ)).rows).toEqual(before);
      // No backfill: an existing grant is "recorded before the lifecycle".
      const added = await c.query(`SELECT ${COLUMNS.map((x) => `"${x}"`).join(", ")} FROM support_access_grants WHERE id = ANY($1)`, [
        [ids.active, ids.revoked],
      ]);
      expect(added.rows).toHaveLength(2);
      for (const r of added.rows) for (const column of COLUMNS) expect(r[column], column).toBeNull();
      // The baseline image's grant predicate (status = 'ACTIVE' and unexpired)
      // ignores the new states, so a PENDING row written by the new image
      // grants nothing to an image rolled back to the baseline.
      await c.query("SET session_replication_role = replica");
      const pendingId = randomUUID();
      await c.query(
        `INSERT INTO support_access_grants (id, support_user_id, organization_id, reason, access_level, status, started_at_utc, expires_at_utc, requested_at_utc, requested_duration_seconds, request_expires_at_utc)
         VALUES ($1, $2, $3, 'A request from the new image', 'READ_ONLY', 'PENDING', now(), now() + interval '72 hours', now(), 3600, now() + interval '72 hours')`,
        [pendingId, randomUUID(), randomUUID()],
      );
      await c.query("SET session_replication_role = DEFAULT");
      const live = await c.query(`SELECT id FROM support_access_grants WHERE status = 'ACTIVE' AND expires_at_utc > now() AND id = ANY($1)`, [
        [ids.active, ids.revoked, pendingId],
      ]);
      expect(live.rows.map((r: { id: string }) => r.id)).toEqual([ids.active]);
      const applied = await c.query(`SELECT finished_at FROM _prisma_migrations WHERE migration_name = $1`, [MIGRATION]);
      expect(applied.rows[0].finished_at).not.toBeNull();
    });

    // Idempotent at the wrapper: a second deploy has nothing to do.
    const again = safeMigrate(name);
    expect(again.status, `${again.stdout}\n${again.stderr}`).toBe(0);
  }, 300_000);

  it("DRIFT: a column that already exists fails the migration as a whole; nothing changes until the drift is removed and the row resolved", async () => {
    const name = await baselineDatabase();
    const rows = await withClient(urlFor(name), async (c) => {
      await seedBaselineRows(c);
      // A hand-applied hotfix left one of the columns behind.
      await c.query(`ALTER TABLE support_access_grants ADD COLUMN "approval_basis" VARCHAR(32)`);
      // Every row in the copy, the shared database's included.
      return (await c.query(`SELECT count(*)::int AS n FROM support_access_grants`)).rows[0].n as number;
    });
    expect(rows).toBeGreaterThanOrEqual(2);

    const failed = safeMigrate(name);
    expect(failed.status, "the wrapper reported success over a failed migration").not.toBe(0);

    await withClient(urlFor(name), async (c) => {
      // One transaction: none of the other nine columns was added.
      const cols = (await columns(c)).map((x) => x.column_name);
      for (const column of COLUMNS.filter((x) => x !== "approval_basis")) expect(cols).not.toContain(column);
      expect((await c.query(`SELECT count(*)::int AS n FROM support_access_grants`)).rows[0].n).toBe(rows);
      const row = await c.query(`SELECT finished_at, rolled_back_at FROM _prisma_migrations WHERE migration_name = $1`, [MIGRATION]);
      expect(row.rows).toHaveLength(1);
      expect(row.rows[0].finished_at).toBeNull();
    });

    // A failed row blocks every later deploy until it is resolved.
    const blocked = safeMigrate(name);
    expect(blocked.status).not.toBe(0);
    expect(`${blocked.stdout}${blocked.stderr}`).toContain("P3009");

    // Recovery: remove the drift, mark the failed attempt rolled back, deploy.
    await withClient(urlFor(name), (c) => c.query(`ALTER TABLE support_access_grants DROP COLUMN "approval_basis"`));
    const resolved = safeMigrate(name, ["resolve", "--rolled-back", MIGRATION]);
    expect(resolved.status, `${resolved.stdout}\n${resolved.stderr}`).toBe(0);
    const deployed = safeMigrate(name);
    expect(deployed.status, `${deployed.stdout}\n${deployed.stderr}`).toBe(0);
    await withClient(urlFor(name), async (c) => {
      const cols = (await columns(c)).map((x) => x.column_name);
      for (const column of COLUMNS) expect(cols).toContain(column);
      expect((await c.query(`SELECT count(*)::int AS n FROM support_access_grants`)).rows[0].n).toBe(rows);
    });
  }, 300_000);
});
