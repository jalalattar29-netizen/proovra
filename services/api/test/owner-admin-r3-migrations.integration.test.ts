/**
 * OWNER ADMINISTRATION REMEDIATION — the two additive migrations, proven on a
 * live PostgreSQL 16 THROUGH THE REPOSITORY'S OWN MIGRATION WRAPPER
 * (`scripts/safe-migrate.mjs`, the command the owner runs in production).
 *
 *   20281206030000_user_registration_channel   (OA-02)
 *   20281206031000_lead_notification_outcome   (OA-14)
 *
 * FRESH DATABASE   the integration database is built from every migration in
 *                  order; both are applied and finished.
 * UPGRADE          a database at the audited baseline head
 *                  (20281202090000_review_insert_drift_repair) holding rows the
 *                  baseline code wrote is upgraded by `safe-migrate deploy`:
 *                  existing accounts stay `unknown`, existing leads stay NULL,
 *                  no value is rewritten, and the statements an OLDER API image
 *                  runs (which never name the new columns) keep working.
 * DRIFT / FAILURE  a database that already carries one of the new columns
 *                  (representative drift) makes the migration fail. The wrapper
 *                  exits non-zero, the WHOLE migration is rolled back (no
 *                  half-applied column), the later migration is not attempted,
 *                  and the old statements still work. After the drift is
 *                  removed and the failed migration marked rolled back, the
 *                  same wrapper applies both.
 *
 * The baseline database is produced from the fully migrated one by removing
 * exactly what the two migrations add — they are purely additive, so that IS
 * the baseline schema — and deleting their two history rows.
 */
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { acquireIntegrationDatabase, type IntegrationDatabase } from "./integration-harness.js";

const API_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const M1 = "20281206030000_user_registration_channel";
const M2 = "20281206031000_lead_notification_outcome";
const BASELINE_HEAD = "20281202090000_review_insert_drift_repair";

const LEAD_COLUMNS = [
  "notification_email_status",
  "notification_email_error_code",
  "notification_email_attempted_at",
  "auto_reply_status",
  "auto_reply_error_code",
  "webhook_status",
  "webhook_error_code",
];

/** Undo exactly what the two migrations add: the audited baseline schema. */
const TO_BASELINE = `
ALTER TABLE "users" DROP COLUMN "registration_channel";
ALTER TABLE "social_sign_in_nonces" DROP COLUMN "client_channel";
${["demo_requests", "contact_sales_requests"].flatMap((t) => LEAD_COLUMNS.map((c) => `ALTER TABLE "${t}" DROP COLUMN "${c}";`)).join("\n")}
DELETE FROM "_prisma_migrations" WHERE migration_name IN ('${M1}', '${M2}');
`;

let db: IntegrationDatabase;
const scratch: string[] = [];

function urlFor(database: string): string {
  const u = new URL(db.url);
  u.pathname = `/${database}`;
  return u.toString();
}

async function withClient<T>(database: string, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: urlFor(database) });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

/** A copy of the fully migrated database, wound back to the baseline head. */
async function baselineDatabase(): Promise<string> {
  const source = new URL(db.url).pathname.replace(/^\//, "");
  const name = `r3_mig_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
  await withClient("postgres", (c) => c.query(`CREATE DATABASE ${name} TEMPLATE "${source}"`));
  scratch.push(name);
  await withClient(name, (c) => c.query(TO_BASELINE));
  return name;
}

/** The real wrapper, exactly as `pnpm --filter proovra-api prisma:migrate` runs it. */
function safeMigrate(database: string, args: string[] = ["deploy"]) {
  const r = spawnSync(process.execPath, ["scripts/safe-migrate.mjs", ...args], {
    cwd: API_ROOT,
    env: {
      ...process.env,
      DATABASE_URL: urlFor(database),
      DIRECT_URL: urlFor(database),
      MIGRATE_BACKUP_ID: "r3-integration-test-disposable-database",
    },
    encoding: "utf8",
    stdio: "pipe",
  });
  return { status: r.status, output: `${r.stdout ?? ""}\n${r.stderr ?? ""}` };
}

async function columns(database: string, table: string): Promise<string[]> {
  return withClient(database, async (c) => {
    const r = await c.query(
      `SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name=$1 ORDER BY 1`,
      [table],
    );
    return r.rows.map((x: { column_name: string }) => x.column_name);
  });
}

async function history(database: string) {
  return withClient(database, async (c) => {
    const r = await c.query(
      `SELECT migration_name, finished_at IS NOT NULL AS finished, rolled_back_at IS NOT NULL AS rolled_back
         FROM "_prisma_migrations" WHERE migration_name IN ($1, $2, $3) ORDER BY started_at`,
      [BASELINE_HEAD, M1, M2],
    );
    return r.rows as Array<{ migration_name: string; finished: boolean; rolled_back: boolean }>;
  });
}

/** The statements the BASELINE API image runs: none names a new column. */
async function baselineCodeWrites(c: pg.Client, label: string) {
  const email = `${label}-${randomUUID().slice(0, 8)}@test.proovra.local`;
  const user = await c.query(
    `INSERT INTO users (id, email, provider, provider_user_id, created_at, updated_at)
     VALUES (gen_random_uuid(), $1, 'EMAIL', $1, now(), now()) RETURNING id`,
    [email],
  );
  const demo = await c.query(
    `INSERT INTO demo_requests (id, full_name, work_email, use_case, email_sent_at, created_at, updated_at)
     VALUES (gen_random_uuid(), 'Baseline Lead', $1, 'A lead recorded by the baseline image.', now(), now(), now()) RETURNING id`,
    [email],
  );
  const contact = await c.query(
    `INSERT INTO contact_sales_requests (id, full_name, work_email, organization, discussion_topic, stage, current_challenge, email_sent_at, created_at, updated_at)
     VALUES (gen_random_uuid(), 'Baseline Inquiry', $1, 'Org', 'topic', 'stage', 'A contact-sales inquiry recorded by the baseline image.', now(), now(), now()) RETURNING id`,
    [email],
  );
  await c.query(
    `INSERT INTO social_sign_in_nonces (id, nonce_hash, provider, purpose, expires_at_utc)
     VALUES (gen_random_uuid(), $1, 'GOOGLE', 'ISSUED', now() + interval '10 minutes')`,
    [randomUUID().replace(/-/g, "") + randomUUID().replace(/-/g, "")],
  );
  return { email, userId: user.rows[0].id as string, demoId: demo.rows[0].id as string, contactId: contact.rows[0].id as string };
}

beforeAll(async () => {
  db = await acquireIntegrationDatabase();
}, 300_000);

afterAll(async () => {
  if (db) {
    for (const name of scratch) {
      await withClient("postgres", (c) => c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`)).catch(() => null);
    }
    await db.release();
  }
});

describe("OWNER ADMIN R3 — migrations 20281206030000 / 20281206031000 (live PostgreSQL 16, real wrapper)", () => {
  it("FRESH DATABASE: a database built from every migration has both applied, with the declared shape", async () => {
    const source = new URL(db.url).pathname.replace(/^\//, "");
    const h = await history(source);
    expect(h.find((r) => r.migration_name === M1)).toMatchObject({ finished: true, rolled_back: false });
    expect(h.find((r) => r.migration_name === M2)).toMatchObject({ finished: true, rolled_back: false });

    const shape = await withClient(source, async (c) => {
      const r = await c.query(
        `SELECT table_name, column_name, data_type, character_maximum_length AS len, is_nullable, column_default
           FROM information_schema.columns
          WHERE table_schema='public'
            AND ((table_name='users' AND column_name='registration_channel')
              OR (table_name='social_sign_in_nonces' AND column_name='client_channel')
              OR (table_name IN ('demo_requests','contact_sales_requests') AND column_name = ANY($1)))
          ORDER BY 1, 2`,
        [LEAD_COLUMNS],
      );
      return r.rows as Array<{ table_name: string; column_name: string; data_type: string; len: number | null; is_nullable: string; column_default: string | null }>;
    });
    expect(shape).toHaveLength(16);
    const channel = shape.find((r) => r.table_name === "users")!;
    expect(channel).toMatchObject({ data_type: "character varying", len: 16, is_nullable: "NO" });
    expect(channel.column_default).toContain("'unknown'");
    expect(shape.find((r) => r.table_name === "social_sign_in_nonces")).toMatchObject({ is_nullable: "YES", column_default: null, len: 16 });
    for (const r of shape.filter((x) => x.table_name.endsWith("_requests"))) {
      // Nullable and with no default: an existing lead is "recorded before
      // outcomes were kept", never a fabricated state.
      expect(r.is_nullable, `${r.table_name}.${r.column_name}`).toBe("YES");
      expect(r.column_default, `${r.table_name}.${r.column_name}`).toBeNull();
    }
    // No index was added by either migration.
    const idx = await withClient(source, async (c) => {
      const r = await c.query(
        `SELECT indexname FROM pg_indexes WHERE schemaname='public' AND (indexdef ILIKE '%registration_channel%' OR indexdef ILIKE '%notification_email%' OR indexdef ILIKE '%client_channel%')`,
      );
      return r.rows;
    });
    expect(idx).toEqual([]);
  });

  it("UPGRADE from the baseline head through safe-migrate: history kept, existing rows unknown/NULL, older-image statements keep working", async () => {
    const name = await baselineDatabase();

    // The baseline really is the baseline.
    expect(await columns(name, "users")).not.toContain("registration_channel");
    expect(await columns(name, "demo_requests")).not.toContain("notification_email_status");
    expect((await history(name)).map((r) => r.migration_name)).toEqual([BASELINE_HEAD]);

    // Rows written by the baseline image, before the upgrade.
    const before = await withClient(name, (c) => baselineCodeWrites(c, "before"));
    const leadBefore = await withClient(name, async (c) => (await c.query(`SELECT email_sent_at FROM demo_requests WHERE id=$1`, [before.demoId])).rows[0]);

    const run = safeMigrate(name);
    expect(run.status, run.output).toBe(0);
    expect(run.output).toContain(M1);
    expect(run.output).toContain(M2);

    expect(await history(name)).toEqual([
      { migration_name: BASELINE_HEAD, finished: true, rolled_back: false },
      { migration_name: M1, finished: true, rolled_back: false },
      { migration_name: M2, finished: true, rolled_back: false },
    ]);

    await withClient(name, async (c) => {
      // Historical accounts stay unknown — nothing is inferred or backfilled.
      const u = await c.query(`SELECT registration_channel FROM users WHERE id=$1`, [before.userId]);
      expect(u.rows[0].registration_channel).toBe("unknown");
      const channels = await c.query(`SELECT DISTINCT registration_channel FROM users`);
      expect(channels.rows.map((r: { registration_channel: string }) => r.registration_channel)).toEqual(["unknown"]);

      // Historical leads keep NULL outcomes and their old timestamp untouched.
      const d = await c.query(`SELECT notification_email_status, auto_reply_status, webhook_status, email_sent_at FROM demo_requests WHERE id=$1`, [before.demoId]);
      expect(d.rows[0]).toMatchObject({ notification_email_status: null, auto_reply_status: null, webhook_status: null });
      expect(new Date(d.rows[0].email_sent_at).getTime()).toBe(new Date(leadBefore.email_sent_at).getTime());
      const cs = await c.query(`SELECT notification_email_status, email_sent_at FROM contact_sales_requests WHERE id=$1`, [before.contactId]);
      expect(cs.rows[0].notification_email_status).toBeNull();
      expect(cs.rows[0].email_sent_at).not.toBeNull();
      const nonce = await c.query(`SELECT count(*)::int AS n FROM social_sign_in_nonces WHERE client_channel IS NOT NULL`);
      expect(nonce.rows[0].n).toBe(0);

      // BACKWARD COMPATIBILITY: an older API / worker image keeps running the
      // very same statements against the upgraded schema (rollback = revert
      // the images, leave the columns).
      const after = await baselineCodeWrites(c, "after");
      const au = await c.query(`SELECT registration_channel FROM users WHERE id=$1`, [after.userId]);
      expect(au.rows[0].registration_channel).toBe("unknown");

      // FORWARD: the new image's writes are accepted.
      await c.query(`UPDATE users SET registration_channel='native' WHERE id=$1`, [after.userId]);
      await c.query(`UPDATE demo_requests SET notification_email_status='FAILED', notification_email_error_code='invalid_recipient', notification_email_attempted_at=now() WHERE id=$1`, [after.demoId]);
    });

    // Running it again changes nothing.
    const again = safeMigrate(name);
    expect(again.status, again.output).toBe(0);
    expect(await history(name)).toHaveLength(3);
  });

  it("DRIFT / FAILURE through safe-migrate: a failed migration is rolled back whole, the next one is not attempted, and the documented recovery applies both", async () => {
    const name = await baselineDatabase();
    // Representative drift: the SECOND column the migration adds already
    // exists (someone added it by hand), so the migration fails after its
    // first ALTER has run. `prisma migrate deploy` does not wrap a file in a
    // transaction — written as two separate statements, this left
    // `users.registration_channel` applied beside a failed migration. The
    // migration is one DO block for exactly that reason.
    await withClient(name, (c) => c.query(`ALTER TABLE "social_sign_in_nonces" ADD COLUMN "client_channel" VARCHAR(16)`));

    const failed = safeMigrate(name);
    expect(failed.status, failed.output).not.toBe(0);
    expect(failed.output).toContain(M1);

    // Rolled back whole: the first statement's column is NOT there.
    expect(await columns(name, "users")).not.toContain("registration_channel");
    // The later migration was not attempted.
    expect(await columns(name, "demo_requests")).not.toContain("notification_email_status");
    const h = await history(name);
    expect(h.find((r) => r.migration_name === M1)).toMatchObject({ finished: false });
    expect(h.find((r) => r.migration_name === M2)).toBeUndefined();

    // The database is still fully usable by the image that was running.
    await withClient(name, (c) => baselineCodeWrites(c, "during-failure"));

    // A second attempt is refused while the failure is unresolved (Prisma's
    // own guard) — the wrapper does not paper over it.
    expect(safeMigrate(name).status).not.toBe(0);

    // The documented recovery: remove the drift, mark the failed migration
    // rolled back, deploy again — all through the same wrapper.
    await withClient(name, (c) => c.query(`ALTER TABLE "social_sign_in_nonces" DROP COLUMN "client_channel"`));
    const resolved = safeMigrate(name, ["resolve", "--rolled-back", M1]);
    expect(resolved.status, resolved.output).toBe(0);
    const recovered = safeMigrate(name);
    expect(recovered.status, recovered.output).toBe(0);

    expect(await columns(name, "users")).toContain("registration_channel");
    expect(await columns(name, "social_sign_in_nonces")).toContain("client_channel");
    for (const c of LEAD_COLUMNS) {
      expect(await columns(name, "demo_requests")).toContain(c);
      expect(await columns(name, "contact_sales_requests")).toContain(c);
    }
    const final = await history(name);
    expect(final.filter((r) => r.migration_name === M1 && r.finished && !r.rolled_back)).toHaveLength(1);
    expect(final.filter((r) => r.migration_name === M2 && r.finished)).toHaveLength(1);
  });

  it("the worker's schema head is not behind these migrations and the runtime schema gate names them", async () => {
    const { EXPECTED_MIGRATION_HEAD } = await import("../../worker/src/schema-head.js");
    // The head is these migrations or a later one (other work may add more).
    expect(EXPECTED_MIGRATION_HEAD.localeCompare(M2)).toBeGreaterThanOrEqual(0);
    const { RUNTIME_SCHEMA_REQUIREMENTS } = (await import("../scripts/runtime-schema-requirements.mjs")) as {
      RUNTIME_SCHEMA_REQUIREMENTS: ReadonlyArray<{ id: string; suppliedBy: string }>;
    };
    const mine = RUNTIME_SCHEMA_REQUIREMENTS.filter((r) => r.suppliedBy === M1 || r.suppliedBy === M2);
    expect(mine.map((r) => r.id)).toEqual(
      expect.arrayContaining(["users.registration_channel", "social_sign_in_nonces.client_channel", "demo_requests.notification_email_status", "contact_sales_requests.webhook_error_code"]),
    );
    expect(mine).toHaveLength(16);
  });
});
