/**
 * 2026-12-02 — the review insert drift repair, run for real against PostgreSQL on
 * scratch databases (created and dropped here), as `prisma migrate deploy` runs a
 * migration (one transaction, so a refusal changes nothing):
 *
 *   REPAIR  20281202090000_review_insert_drift_repair (non-destructive):
 *     no-op on the canonical shape; on the production drift of 2026-12-02 it
 *     relaxes the legacy duplicates, restores the policy column's nullability and
 *     the policy keys, after which the code's inserts succeed; idempotent; the
 *     release gate refuses before and passes after; refuses on duplicate policies.
 *   CONTRACT_DROP draft (docs/review/team-review-r697-2026-12-02/
 *     saved-search-views-legacy-contract-drop.draft.sql, a LATER release):
 *     after the repair it retires the duplicates, keeping rows whose duplicates are
 *     NULL or equal; it refuses, changing nothing, on a differing value and on an
 *     index over a duplicate.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { acquireIntegrationDatabase, type IntegrationDatabase } from "./integration-harness.js";

const REPAIR = readFileSync(
  fileURLToPath(new URL("../prisma/migrations/20281202090000_review_insert_drift_repair/migration.sql", import.meta.url)),
  "utf8",
);
const CONTRACT = readFileSync(
  fileURLToPath(new URL("../../../docs/review/team-review-r697-2026-12-02/saved-search-views-legacy-contract-drop.draft.sql", import.meta.url)),
  "utf8",
);
const DRIFT = readFileSync(fileURLToPath(new URL("./fixtures/production-review-insert-drift-2026-12-02.sql", import.meta.url)), "utf8");
const LEGACY = ["teamId", "createdByUserId", "queryJson", "createdAt", "updatedAt"];

/** The two tables as the migrations build them (only what the repair reads). */
const CANONICAL = `
CREATE TABLE teams (id uuid PRIMARY KEY);
CREATE TABLE users (id uuid PRIMARY KEY);
CREATE TABLE saved_search_views (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id uuid NOT NULL, created_by_user_id uuid NOT NULL, name varchar(120) NOT NULL,
  query_json jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL,
  CONSTRAINT saved_search_views_team_id_fkey FOREIGN KEY (team_id) REFERENCES teams(id) ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT saved_search_views_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON UPDATE CASCADE ON DELETE CASCADE
);
CREATE UNIQUE INDEX saved_search_views_team_user_name_uk ON saved_search_views (team_id, created_by_user_id, name);
CREATE TABLE workspace_governance_policies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), team_id uuid NOT NULL, updated_by_user_id uuid,
  metadata_redaction_default jsonb, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL,
  CONSTRAINT workspace_governance_policies_team_id_fkey FOREIGN KEY (team_id) REFERENCES teams(id) ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT workspace_governance_policies_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES users(id) ON UPDATE CASCADE ON DELETE SET NULL
);
CREATE UNIQUE INDEX workspace_governance_policies_team_id_key ON workspace_governance_policies (team_id);
`;

let db: IntegrationDatabase;
const scratch: string[] = [];

async function admin<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: db.url });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

/** A fresh scratch database with the given setup SQL; returns a connected client. */
async function fresh(setup: string): Promise<pg.Client> {
  const name = `drift_repair_test_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
  await admin((c) => c.query(`CREATE DATABASE ${name}`));
  scratch.push(name);
  const url = new URL(db.url);
  url.pathname = `/${name}`;
  const c = new pg.Client({ connectionString: url.toString() });
  await c.connect();
  try {
    await c.query(setup);
  } catch (e) {
    await c.end();
    throw e;
  }
  return c;
}

/** As `prisma migrate deploy` runs a migration: one transaction. */
async function apply(c: pg.Client, sql: string): Promise<void> {
  await c.query("BEGIN");
  try {
    await c.query(sql);
    await c.query("COMMIT");
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  }
}

async function shape(c: pg.Client) {
  const cols = await c.query(
    `SELECT table_name, column_name, is_nullable FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name IN ('saved_search_views','workspace_governance_policies') ORDER BY 1, 2`,
  );
  const cons = await c.query(
    `SELECT conrelid::regclass::text AS t, conname FROM pg_constraint
      WHERE conrelid IN ('saved_search_views'::regclass, 'workspace_governance_policies'::regclass) ORDER BY 1, 2`,
  );
  const idx = await c.query(
    `SELECT tablename, indexname FROM pg_indexes WHERE schemaname = 'public'
      AND tablename IN ('saved_search_views','workspace_governance_policies') ORDER BY 1, 2`,
  );
  return { cols: cols.rows, cons: cons.rows, idx: idx.rows };
}

type Shape = Awaited<ReturnType<typeof shape>>;
const nullable = (s: Shape, column: string) => s.cols.find((r: { column_name: string }) => r.column_name === column)?.is_nullable;

/** The code's own inserts (mapped columns only) — what failed in production. */
async function codeInserts(c: pg.Client): Promise<void> {
  const team = randomUUID();
  const user = randomUUID();
  await c.query(`INSERT INTO teams (id) VALUES ($1)`, [team]);
  await c.query(`INSERT INTO users (id) VALUES ($1)`, [user]);
  await c.query(
    `INSERT INTO saved_search_views (team_id, created_by_user_id, name, query_json, created_at, updated_at) VALUES ($1, $2, 'v', '{}', now(), now())`,
    [team, user],
  );
  await c.query(`INSERT INTO workspace_governance_policies (team_id, updated_at) VALUES ($1, now())`, [team]);
}

beforeAll(async () => {
  db = await acquireIntegrationDatabase();
}, 300_000);

afterAll(async () => {
  if (!db) return;
  for (const name of scratch) await admin((c) => c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`)).catch(() => undefined);
  await db.release();
});

describe("REPAIR 20281202090000_review_insert_drift_repair", () => {
  it("a database built from the migrations is left exactly as it was", async () => {
    const c = await fresh(CANONICAL);
    try {
      const before = await shape(c);
      await apply(c, REPAIR);
      expect(await shape(c)).toEqual(before);
    } finally {
      await c.end();
    }
  });

  it("the production drift: the code's inserts fail before, succeed after; nothing is removed; a second run changes nothing", async () => {
    const c = await fresh(CANONICAL + DRIFT);
    try {
      await expect(codeInserts(c)).rejects.toThrow(/null value in column "teamId" of relation "saved_search_views"/);
      const drifted = await shape(c);
      await apply(c, REPAIR);
      const after = await shape(c);
      expect(after.cols.map((r: { column_name: string }) => r.column_name)).toEqual(drifted.cols.map((r: { column_name: string }) => r.column_name));
      for (const k of drifted.cons) expect(after.cons).toContainEqual(k);
      for (const legacy of ["teamId", "createdByUserId", "queryJson"]) expect(nullable(after, legacy)).toBe("YES");
      for (const mapped of ["team_id", "created_by_user_id", "query_json"]) expect(nullable(after, mapped)).toBe("NO");
      expect(nullable(after, "metadata_redaction_default")).toBe("YES");
      expect(after.cons.map((r: { conname: string }) => r.conname)).toEqual(
        expect.arrayContaining(["workspace_governance_policies_team_id_fkey", "workspace_governance_policies_updated_by_user_id_fkey"]),
      );
      await codeInserts(c);
      const once = await shape(c);
      await apply(c, REPAIR);
      expect(await shape(c)).toEqual(once);
    } finally {
      await c.end();
    }
  });

  it("the release gate refuses the drifted database and passes the repaired one (the two 20281202090000 requirements)", async () => {
    const gate = await import("../scripts/runtime-schema-requirements.mjs");
    const ours = new Set(["saved_search_views.no_unmapped_required_column", "workspace_governance_policies.metadata_redaction_default.nullable"]);
    const c = await fresh(CANONICAL + DRIFT);
    try {
      const probe = async (sql: string) => (await c.query(sql)).rowCount! > 0;
      const before = await gate.checkRuntimeSchemaRequirements(probe);
      expect(before.missing.map((r: { id: string }) => r.id).filter((id: string) => ours.has(id)).sort()).toEqual([...ours].sort());
      expect(before.indeterminate.filter((id: string) => ours.has(id))).toEqual([]);
      await apply(c, REPAIR);
      const after = await gate.checkRuntimeSchemaRequirements(probe);
      expect(after.missing.map((r: { id: string }) => r.id).filter((id: string) => ours.has(id))).toEqual([]);
      expect(after.indeterminate.filter((id: string) => ours.has(id))).toEqual([]);
    } finally {
      await c.end();
    }
  });

  it("refuses, changing nothing, when a team has two policy rows and the unique index is missing", async () => {
    const team = randomUUID();
    const c = await fresh(
      CANONICAL +
        `DROP INDEX workspace_governance_policies_team_id_key; INSERT INTO teams (id) VALUES ('${team}');
         INSERT INTO workspace_governance_policies (team_id, updated_at) VALUES ('${team}', now()), ('${team}', now());`,
    );
    try {
      const before = await shape(c);
      await expect(apply(c, REPAIR)).rejects.toThrow(/team\(s\) have more than one workspace_governance_policies row/);
      expect(await shape(c)).toEqual(before);
    } finally {
      await c.end();
    }
  });
});

describe("CONTRACT_DROP draft (later release): retire the legacy duplicates", () => {
  it("after the repair and the code's writes (duplicates NULL), it retires the five duplicates and their keys; rows kept; a second run changes nothing", async () => {
    const c = await fresh(CANONICAL + DRIFT);
    try {
      await apply(c, REPAIR);
      await codeInserts(c);
      await apply(c, CONTRACT);
      const after = await shape(c);
      const cols = after.cols.filter((r: { table_name: string }) => r.table_name === "saved_search_views").map((r: { column_name: string }) => r.column_name);
      for (const legacy of LEGACY) expect(cols).not.toContain(legacy);
      const names = after.cons.map((r: { conname: string }) => r.conname);
      expect(names).not.toContain("saved_search_views_teamId_fkey");
      expect(names).not.toContain("saved_search_views_createdByUserId_fkey");
      expect(names).toEqual(expect.arrayContaining(["saved_search_views_team_id_fkey", "saved_search_views_created_by_user_id_fkey"]));
      expect((await c.query(`SELECT count(*)::int AS n FROM saved_search_views`)).rows[0].n).toBe(1);
      await apply(c, CONTRACT);
      expect(await shape(c)).toEqual(after);
    } finally {
      await c.end();
    }
  });

  it("a row whose duplicates equal the mapped values is kept", async () => {
    const team = randomUUID();
    const user = randomUUID();
    const c = await fresh(
      CANONICAL +
        DRIFT +
        `INSERT INTO teams (id) VALUES ('${team}'); INSERT INTO users (id) VALUES ('${user}');
         INSERT INTO saved_search_views (team_id, created_by_user_id, name, query_json, created_at, updated_at, "teamId", "createdByUserId", "queryJson")
         VALUES ('${team}', '${user}', 'kept', '{"a":1}', now(), now(), '${team}', '${user}', '{"a":1}');`,
    );
    try {
      await apply(c, REPAIR);
      await apply(c, CONTRACT);
      expect((await c.query(`SELECT name, query_json FROM saved_search_views`)).rows).toEqual([{ name: "kept", query_json: { a: 1 } }]);
    } finally {
      await c.end();
    }
  });

  it("refuses, changing nothing, when a duplicate differs from its mapped value", async () => {
    const team = randomUUID();
    const other = randomUUID();
    const user = randomUUID();
    const c = await fresh(
      CANONICAL +
        DRIFT +
        `INSERT INTO teams (id) VALUES ('${team}'), ('${other}'); INSERT INTO users (id) VALUES ('${user}');
         INSERT INTO saved_search_views (team_id, created_by_user_id, name, query_json, created_at, updated_at, "teamId", "createdByUserId", "queryJson")
         VALUES ('${team}', '${user}', 'differs', '{}', now(), now(), '${other}', '${user}', '{}');`,
    );
    try {
      await apply(c, REPAIR);
      const before = await shape(c);
      await expect(apply(c, CONTRACT)).rejects.toThrow(/have teamId different from team_id; manual review required/);
      expect(await shape(c)).toEqual(before);
    } finally {
      await c.end();
    }
  });

  it("refuses, changing nothing, when an index depends on a duplicate", async () => {
    const c = await fresh(CANONICAL + DRIFT + `CREATE INDEX legacy_team_idx ON saved_search_views ("teamId");`);
    try {
      await apply(c, REPAIR);
      const before = await shape(c);
      await expect(apply(c, CONTRACT)).rejects.toThrow(/objects depend on .*legacy_team_idx/);
      expect(await shape(c)).toEqual(before);
    } finally {
      await c.end();
    }
  });
});
