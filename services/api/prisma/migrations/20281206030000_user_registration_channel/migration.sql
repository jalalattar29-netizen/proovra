-- Owner administration remediation (OA-02, 2026-12-06). Additive, metadata-only
-- on PostgreSQL 11+: one column with a constant default, one nullable column,
-- no index, no backfill.
--
-- users.registration_channel — where the account was CREATED: 'web', 'native',
-- 'extension' or 'unknown'. Client-reported attribution, written once by the
-- account-creation paths; never read by an authorization decision and never
-- rewritten by a later sign-in.
--
-- Every existing row takes the default 'unknown' and stays there: the origin of
-- a historical account is NOT inferred from a user-agent or a later session.
-- An older API/worker image never names the column, so its inserts take the
-- default as well. Rollback: revert the code and leave the columns.
--
-- social_sign_in_nonces.client_channel — the channel the client reported when
-- it asked for the nonce of a Google / Apple attempt, so the attribution
-- survives the provider round trip in the state this API already keeps for
-- that attempt. Nullable: an older client reports nothing, and a row written
-- by an older image has none. Rows live for minutes; nothing to backfill.
--
-- ONE STATEMENT, ON PURPOSE. `prisma migrate deploy` does not wrap a migration
-- file in a transaction: with two separate ALTERs, a failure of the second left
-- the first applied and the migration recorded as failed (measured:
-- services/api/test/owner-admin-r3-migrations.integration.test.ts). A DO block
-- is a single statement, so either both columns exist afterwards or neither.
DO $$
BEGIN
  ALTER TABLE "users" ADD COLUMN "registration_channel" VARCHAR(16) NOT NULL DEFAULT 'unknown';
  ALTER TABLE "social_sign_in_nonces" ADD COLUMN "client_channel" VARCHAR(16);
END
$$;
