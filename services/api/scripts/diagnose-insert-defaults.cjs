/**
 * 2026-12-02 — READ-ONLY diagnostic for Prisma P2011 "Null constraint violation on the
 * (not available)" (saved_search_views, workspace_governance_policies).
 *
 * Why "(not available)": @prisma/adapter-pg reads the column of a 23502 from the error
 * DETAIL's "Key (…)", and PostgreSQL's NOT NULL detail is "Failing row contains (…)",
 * so the column is never named. This script reads the schema facts instead.
 *
 * Reads ONLY catalog metadata and row COUNTS inside a READ ONLY transaction. Prints no
 * row contents, no connection string, no credentials.
 *
 * Run inside the running API container (DATABASE_URL is already in its environment):
 *   docker exec -i -w /app/services/api <api-container> node - < diagnose-insert-defaults.cjs
 * Optional: TABLES=a,b to inspect other tables.
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports -- runs as CommonJS from stdin (node -) inside the API container
const { Client } = require("pg");

const TABLES = (process.env.TABLES || "saved_search_views,workspace_governance_policies")
  .split(",")
  .map((s) => s.trim())
  .filter((s) => /^[a-z_][a-z0-9_]*$/.test(s));

(async () => {
  const c = new Client({ connectionString: process.env.DIRECT_URL || process.env.DATABASE_URL });
  await c.connect();
  const out = { tables: {}, idWithoutDefault: [], notNullNoDefaultOnTables: [], migrations: [], server: null };
  try {
    await c.query("BEGIN READ ONLY");
    out.server = (await c.query("SELECT current_setting('server_version') AS v, current_setting('default_transaction_read_only') AS ro")).rows[0];
    for (const t of TABLES) {
      const cols = (
        await c.query(
          `SELECT column_name, data_type, udt_name, is_nullable, column_default, is_identity, is_generated
             FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 ORDER BY ordinal_position`,
          [t],
        )
      ).rows;
      const triggers = (
        await c.query(
          `SELECT trigger_name, action_timing, event_manipulation FROM information_schema.triggers
            WHERE event_object_schema = 'public' AND event_object_table = $1`,
          [t],
        )
      ).rows;
      const constraints = (
        await c.query(
          `SELECT conname, contype, pg_get_constraintdef(oid) AS def FROM pg_constraint
            WHERE conrelid = to_regclass($1) ORDER BY conname`,
          [`public.${t}`],
        )
      ).rows;
      // 2026-12-02 (v2) — indexes (a unique index is not a pg_constraint row) and,
      // per column, every object that depends on it: what the drift repair's
      // preconditions check (20281202090000_review_insert_drift_repair).
      const indexes = (
        await c.query(`SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' AND tablename = $1 ORDER BY indexname`, [t])
      ).rows;
      const dependents = cols.length
        ? (
            await c.query(
              `SELECT a.attname AS column_name, pg_describe_object(d.classid, d.objid, d.objsubid) AS dependent
                 FROM pg_depend d JOIN pg_attribute a ON a.attrelid = d.refobjid AND a.attnum = d.refobjsubid
                WHERE d.refclassid = 'pg_class'::regclass AND d.refobjid = to_regclass($1) AND d.refobjsubid > 0
                  AND d.classid <> 'pg_attrdef'::regclass
                ORDER BY 1, 2`,
              [`public.${t}`],
            )
          ).rows
        : [];
      const exists = cols.length > 0;
      const rowCount = exists ? Number((await c.query(`SELECT count(*)::bigint AS n FROM "${t}"`)).rows[0].n) : null;
      out.tables[t] = { exists, rowCount, columns: cols, triggers, constraints, indexes, dependents };
      for (const col of cols) {
        if (col.is_nullable === "NO" && col.column_default === null && col.is_identity === "NO" && col.is_generated === "NEVER") {
          out.notNullNoDefaultOnTables.push(`${t}.${col.column_name}`);
        }
      }
    }
    // Breadth: every public table whose NOT NULL "id" has no default.
    out.idWithoutDefault = (
      await c.query(
        `SELECT table_name, data_type FROM information_schema.columns
          WHERE table_schema = 'public' AND column_name = 'id' AND is_nullable = 'NO'
            AND column_default IS NULL AND is_identity = 'NO' ORDER BY table_name`,
      )
    ).rows;
    out.genRandomUuid = (await c.query(`SELECT to_regprocedure('gen_random_uuid()') IS NOT NULL AS available`)).rows[0];
    out.migrations = (
      await c.query(
        `SELECT migration_name, finished_at IS NOT NULL AS finished, rolled_back_at IS NOT NULL AS rolled_back, applied_steps_count
           FROM "_prisma_migrations"
          WHERE migration_name IN ('20260517100000_add_governance_phase9','20260531100000_add_search_discovery_phase24',
                                   '20260602100000_phase25_5_reviewer_ops_hardening','20260620100000_phase24_31_consolidated_drift_patches',
                                   '20260925000000_phase0_schema_catchup','20270906030000_phase_2b_4_nullability_hardening',
                                   '20271109000000_workspace_governance_policy_version','20281127120000_review_remediation_policy',
                                   '20270906060000_phase_2b_7_json_semantic_repairs','20281202090000_review_insert_drift_repair')
          ORDER BY migration_name`,
      )
    ).rows;
    await c.query("ROLLBACK");
  } finally {
    await c.end();
  }
  process.stdout.write(JSON.stringify(out, null, 2) + "\n");
})().catch((e) => {
  process.stderr.write(`diagnose-insert-defaults failed: ${e && e.code ? e.code : ""} ${e && e.message ? e.message.replace(/postgres(ql)?:\/\/\S+/g, "<url>") : e}\n`);
  process.exit(1);
});
