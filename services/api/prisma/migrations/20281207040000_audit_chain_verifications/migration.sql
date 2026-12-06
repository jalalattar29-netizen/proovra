-- Post-release remediation W4 (PRA-B-07/08/09, 2026-12-07). Additive: one new
-- table, nothing existing is altered, backfilled or dropped.
--
-- THE DURABLE RECORD OF EVERY ADMIN AUDIT-CHAIN VERIFICATION.
--
-- Until now the only record was an `admin.audit_log_verify` audit row written
-- by the on-demand console endpoint, which mostly checks the newest 1,000 rows.
-- The alert rule read the newest such row, so one partial check turned the
-- CRITICAL rule green and a later partial pass hid an earlier break. Each
-- verification now records:
--
--   coverage       FULL (from the first row of the chain to the boundary) or
--                  PARTIAL (a tail). Only FULL can show the whole chain valid.
--   status         RUNNING | VALID | BROKEN | FAILED (the verifier itself
--                  failed; nothing is concluded about the chain).
--   boundary_*     the chain head snapshotted when the run started. Rows
--                  appended later are outside it, so concurrent appends never
--                  read as a break.
--   cursor_*       the checkpoint a resumed run continues from.
--   break_*        the first break: its ordinal position, row and reason.
--   lease_*        the worker that holds the run, and until when.
--
-- At most ONE leased RUNNING run exists (the partial unique index): two workers
-- that race to start or resume a scheduled run cannot both hold one. Manual
-- runs carry no lease and are not limited by it.
--
-- Admin audit row ids are TEXT (uuid() default in Prisma), so row references
-- are VARCHAR, not UUID.
--
-- An older image never reads or writes this table. Rollback: leave it.
--
-- ONE STATEMENT, ON PURPOSE: `prisma migrate deploy` does not wrap a migration
-- file in a transaction, so the table and its indexes are created inside one
-- DO block — all of them, or none.
DO $$
BEGIN
  CREATE TABLE "audit_chain_verifications" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "coverage" VARCHAR(8) NOT NULL,
    "status" VARCHAR(12) NOT NULL,
    "trigger" VARCHAR(16) NOT NULL,
    "requested_by_user_id" VARCHAR(64),
    "lease_holder" VARCHAR(160),
    "lease_expires_at_utc" TIMESTAMPTZ(6),
    "boundary_head_id" VARCHAR(64),
    "boundary_head_created_at" TIMESTAMPTZ(6),
    "boundary_head_hash" VARCHAR(128),
    "first_row_id" VARCHAR(64),
    "first_row_created_at" TIMESTAMPTZ(6),
    "cursor_row_id" VARCHAR(64),
    "cursor_created_at" TIMESTAMPTZ(6),
    "cursor_hash" VARCHAR(128),
    "rows_verified" INTEGER NOT NULL DEFAULT 0,
    "break_position" INTEGER,
    "break_row_id" VARCHAR(64),
    "break_created_at" TIMESTAMPTZ(6),
    "break_reason" VARCHAR(32),
    "failure_count" INTEGER NOT NULL DEFAULT 0,
    "last_failure" VARCHAR(200),
    "started_at_utc" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    "finished_at_utc" TIMESTAMPTZ(6),
    "updated_at_utc" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    CONSTRAINT "audit_chain_verifications_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "audit_chain_verifications_coverage_check" CHECK ("coverage" IN ('FULL', 'PARTIAL')),
    CONSTRAINT "audit_chain_verifications_status_check" CHECK ("status" IN ('RUNNING', 'VALID', 'BROKEN', 'FAILED'))
  );

  CREATE INDEX "audit_chain_verifications_coverage_status_finished_idx"
    ON "audit_chain_verifications" ("coverage", "status", "finished_at_utc" DESC);

  CREATE INDEX "audit_chain_verifications_status_finished_idx"
    ON "audit_chain_verifications" ("status", "finished_at_utc" DESC);

  CREATE UNIQUE INDEX "audit_chain_verifications_one_leased_run"
    ON "audit_chain_verifications" ("status")
    WHERE "status" = 'RUNNING' AND "lease_holder" IS NOT NULL;
END
$$;
