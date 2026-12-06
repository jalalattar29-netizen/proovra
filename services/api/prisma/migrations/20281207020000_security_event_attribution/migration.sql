-- PRA-A-09 (post-release remediation W2, 2026-12-07). A security event says
-- WHO caused it, WHO it is about and WHICH system process wrote it, as three
-- separate facts.
--
--   actorKind      PERSON (the verified principal of the request that wrote
--                  it), UNAUTHENTICATED_REQUEST (a request with no verified
--                  session: a failed sign-in, a pending second factor) or
--                  SYSTEM (a sweep, a worker, a cron-authenticated call).
--   actorUserId    set ONLY for PERSON, from the request's verified session;
--                  never from caller-supplied metadata.
--   subjectUserId  the account the event is about, which may differ from the
--                  actor (an administrator revoking someone else's session).
--   producer       for SYSTEM rows, the process that wrote the row.
--
-- The legacy "userId" column is left exactly as it was: one worker writer
-- stores a digest recipient there, so its meaning was never "actor".
--
-- Additive, metadata-only: four nullable columns, no index, no default, no
-- backfill (PostgreSQL 11+ adds a nullable column without rewriting the
-- table). Existing rows keep NULL, which reads as "not recorded": nothing is
-- inferred for them from free-form metadata.
--
-- ONE STATEMENT, ON PURPOSE: `prisma migrate deploy` does not wrap a file in
-- a transaction, and a single ALTER TABLE adds all four columns or none.
--
-- Rollback: leave the columns. Older images neither read nor write them.
ALTER TABLE "security_events"
  ADD COLUMN "actorKind" VARCHAR(32),
  ADD COLUMN "actorUserId" UUID,
  ADD COLUMN "subjectUserId" UUID,
  ADD COLUMN "producer" VARCHAR(64);
