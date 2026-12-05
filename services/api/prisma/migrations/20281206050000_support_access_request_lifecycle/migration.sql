-- OA-13 (owner-administration remediation, 2026-12-06). Support access gains a
-- request -> approve / deny -> revoke -> expire lifecycle in which the customer
-- approval is performed by the customer.
--
-- Additive, metadata-only: ten nullable columns on support_access_grants, no
-- index, no constraint, no backfill (PostgreSQL 11+ adds a nullable column
-- without rewriting the table). Existing rows keep NULL in all of them, which
-- reads as "recorded before this lifecycle": their approver, where one is
-- named, was stated by the operator and is never presented as a customer
-- approval.
--
-- `status` is VARCHAR(24) with no CHECK, so the new values PENDING, DENIED and
-- WITHDRAWN need no DDL. An image older than this migration grants only on
-- status = 'ACTIVE' and therefore ignores them (fails closed).
--
-- ONE STATEMENT, ON PURPOSE. `prisma migrate deploy` (7.4.2) does not wrap a
-- migration file in a transaction: with one ALTER per column, a column that
-- already existed (drift) failed the fourth statement and left the first three
-- applied (measured on a scratch database while writing this migration). A
-- single ALTER TABLE is atomic by itself: it adds all ten columns or none,
-- which oa13-support-access-migration.integration.test.ts proves through the
-- real wrapper.
--
-- Rollback: leave the columns. Older images neither read nor write them.
ALTER TABLE "support_access_grants"
  ADD COLUMN "requested_at_utc" TIMESTAMPTZ(6),
  ADD COLUMN "requested_duration_seconds" INTEGER,
  ADD COLUMN "request_expires_at_utc" TIMESTAMPTZ(6),
  ADD COLUMN "approval_basis" VARCHAR(32),
  ADD COLUMN "approved_at_utc" TIMESTAMPTZ(6),
  ADD COLUMN "emergency_reason" VARCHAR(600),
  ADD COLUMN "denied_by_user_id" UUID,
  ADD COLUMN "denied_at_utc" TIMESTAMPTZ(6),
  ADD COLUMN "ended_by_user_id" UUID,
  ADD COLUMN "ended_by_side" VARCHAR(16);
