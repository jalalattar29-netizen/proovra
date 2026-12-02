/**
 * 2026-12-02 — 20281202090000_review_insert_drift_repair, run for real against
 * PostgreSQL on scratch databases (created and dropped here): the canonical
 * shape (fresh migrations), the production drift read on 2026-12-02, and the
 * cases its preconditions must refuse. The migration runs as `prisma migrate
 * deploy` runs it: one transaction, so a refusal changes nothing.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { acquireIntegrationDatabase, type IntegrationDatabase } from "./integration-harness.js";

const MIGRATION = readFileSync(
  fileURLToPath(new URL("../prisma/migrations/20281202090000_review_insert_drift_repair/migration.sql", import.meta.url)),
  "utf8",
);
const DRIFT = readFileSync(fileURLToPath(new URL("./fixtures/production-review-insert-drift-2026-12-02.sql", import.meta.url)), "utf8");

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
  await c.query(setup);
  return c;
}

/** As `prisma migrate deploy` runs a migration: one transaction. */
async function migrate(c: pg.Client): Promise<void> {
  await c.query("BEGIN");
  try {
    await c.query(MIGRATION);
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

beforeAll(async () => {
  db = await acquireIntegrationDatabase();
}, 300_000);

afterAll(async () => {
  if (!db) return;
  for (const name of scratch) await admin((c) => c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`)).catch(() => undefined);
  await db.release();
});

describe("review insert drift repair migration", () => {
  it("a database built from the migrations is left exactly as it was", async () => {
    const c = await fresh(CANONICAL);
    try {
      const before = await shape(c);
      await migrate(c);
      expect(await shape(c)).toEqual(before);
    } finally {
      await c.end();
    }
  });

  it("the production drift (empty tables): legacy columns and their keys retired, the policy column nullable, keys and unique indexes in place; a second run changes nothing", async () => {
    const c = await fresh(CANONICAL + DRIFT);
    try {
      const drifted = await shape(c);
      expect(drifted.cols.map((r) => r.column_name)).toEqual(expect.arrayContaining(["teamId", "createdByUserId", "queryJson", "createdAt", "updatedAt"]));
      await migrate(c);
      const after = await shape(c);
      const names = after.cols.filter((r) => r.table_name === "saved_search_views").map((r) => r.column_name);
      for (const legacy of ["teamId", "createdByUserId", "queryJson", "createdAt", "updatedAt"]) expect(names).not.toContain(legacy);
      expect(after.cols.find((r) => r.column_name === "metadata_redaction_default")!.is_nullable).toBe("YES");
      expect(after.cons.map((r) => r.conname)).toEqual(
        expect.arrayContaining([
          "saved_search_views_team_id_fkey",
          "saved_search_views_created_by_user_id_fkey",
          "workspace_governance_policies_team_id_fkey",
          "workspace_governance_policies_updated_by_user_id_fkey",
        ]),
      );
      expect(after.cons.map((r) => r.conname)).not.toContain("saved_search_views_teamId_fkey");
      expect(after.idx.map((r) => r.indexname)).toEqual(
        expect.arrayContaining(["saved_search_views_team_user_name_uk", "workspace_governance_policies_team_id_key"]),
      );
      // The inserts that failed in production now succeed (the code's columns only).
      const team = randomUUID();
      const user = randomUUID();
      await c.query(`INSERT INTO teams (id) VALUES ($1)`, [team]);
      await c.query(`INSERT INTO users (id) VALUES ($1)`, [user]);
      await c.query(`INSERT INTO saved_search_views (team_id, created_by_user_id, name, query_json, created_at, updated_at) VALUES ($1, $2, 'v', '{}', now(), now())`, [team, user]);
      await c.query(`INSERT INTO workspace_governance_policies (team_id, updated_at) VALUES ($1, now())`, [team]);
      // Idempotent.
      const once = await shape(c);
      await migrate(c);
      expect(await shape(c)).toEqual(once);
    } finally {
      await c.end();
    }
  });

  it("a row whose legacy values equal the current ones is kept; the repair proceeds", async () => {
    const team = randomUUID();
    const user = randomUUID();
    const c = await fresh(
      CANONICAL +
        DRIFT.replace(/ADD COLUMN "teamId" uuid NOT NULL/, 'ADD COLUMN "teamId" uuid')
          .replace(/ADD COLUMN "createdByUserId" uuid NOT NULL/, 'ADD COLUMN "createdByUserId" uuid')
          .replace(/ADD COLUMN "queryJson" jsonb NOT NULL/, 'ADD COLUMN "queryJson" jsonb') +
        `INSERT INTO teams (id) VALUES ('${team}'); INSERT INTO users (id) VALUES ('${user}');
         INSERT INTO saved_search_views (team_id, created_by_user_id, name, query_json, created_at, updated_at, "teamId", "createdByUserId", "queryJson", "createdAt", "updatedAt")
         VALUES ('${team}', '${user}', 'kept', '{"a":1}', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z', '${team}', '${user}', '{"a":1}', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z');`,
    );
    try {
      await migrate(c);
      const rows = await c.query(`SELECT name, query_json FROM saved_search_views`);
      expect(rows.rows).toEqual([{ name: "kept", query_json: { a: 1 } }]);
    } finally {
      await c.end();
    }
  });

  it("refuses, changing nothing, when a legacy value differs from the current one", async () => {
    const team = randomUUID();
    const other = randomUUID();
    const user = randomUUID();
    const c = await fresh(
      CANONICAL +
        DRIFT.replace(/ADD COLUMN "teamId" uuid NOT NULL/, 'ADD COLUMN "teamId" uuid')
          .replace(/ADD COLUMN "createdByUserId" uuid NOT NULL/, 'ADD COLUMN "createdByUserId" uuid')
          .replace(/ADD COLUMN "queryJson" jsonb NOT NULL/, 'ADD COLUMN "queryJson" jsonb') +
        `INSERT INTO teams (id) VALUES ('${team}'), ('${other}'); INSERT INTO users (id) VALUES ('${user}');
         INSERT INTO saved_search_views (team_id, created_by_user_id, name, query_json, created_at, updated_at, "teamId", "createdByUserId", "queryJson")
         VALUES ('${team}', '${user}', 'differs', '{}', now(), now(), '${other}', '${user}', '{}');`,
    );
    try {
      const before = await shape(c);
      await expect(migrate(c)).rejects.toThrow(/have teamId different from team_id; manual review required/);
      expect(await shape(c)).toEqual(before);
    } finally {
      await c.end();
    }
  });

  it("refuses, changing nothing, when an index depends on a legacy column", async () => {
    const c = await fresh(CANONICAL + DRIFT + `CREATE INDEX legacy_team_idx ON saved_search_views ("teamId");`);
    try {
      const before = await shape(c);
      await expect(migrate(c)).rejects.toThrow(/objects depend on legacy saved_search_views columns .*legacy_team_idx/);
      expect(await shape(c)).toEqual(before);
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
      await expect(migrate(c)).rejects.toThrow(/team\(s\) have more than one workspace_governance_policies row/);
      expect(await shape(c)).toEqual(before);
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
      const missingBefore = before.missing.map((r: { id: string }) => r.id).filter((id: string) => ours.has(id));
      expect(missingBefore.sort()).toEqual([...ours].sort());
      expect(before.indeterminate.filter((id: string) => ours.has(id))).toEqual([]);
      await migrate(c);
      const after = await gate.checkRuntimeSchemaRequirements(probe);
      expect(after.missing.map((r: { id: string }) => r.id).filter((id: string) => ours.has(id))).toEqual([]);
      expect(after.indeterminate.filter((id: string) => ours.has(id))).toEqual([]);
    } finally {
      await c.end();
    }
  });
});
