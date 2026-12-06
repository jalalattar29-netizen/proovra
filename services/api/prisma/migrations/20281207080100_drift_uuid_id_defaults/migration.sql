-- 2026-12-07 — W8 production schema drift: database id defaults the models rely on
--
-- REPAIR, non-destructive, forward-only, idempotent, one DO block (one transaction).
--
-- WHY. EvidenceSavedView.id and ReviewerOpsReminder.id are @default(dbgenerated("gen_random_uuid()")):
-- Prisma omits the column and expects the database to fill it. Every database built from the
-- migrations has that default; production (catalog read-only, 2026-12-06) has none on
-- evidence_saved_views.id and reviewer_ops_reminders.id, so every insert there is refused (23502).
-- These are the only two such columns (all @default(dbgenerated|autoincrement) fields checked).
--
-- WHAT. SET DEFAULT gen_random_uuid() on each, only when the column is uuid and has no default.
-- No value changes; existing rows keep their ids. No-op on a database built from the migrations.
-- Locks: catalog-only (ACCESS EXCLUSIVE for an instant); lock_timeout 5s.

DO $w8_iddefault$
DECLARE
  tbls CONSTANT text[] := ARRAY['evidence_saved_views', 'reviewer_ops_reminders'];
  tbl text;
BEGIN
  PERFORM set_config('lock_timeout', '5s', true);
  FOREACH tbl IN ARRAY tbls LOOP
    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = tbl AND column_name = 'id'
                 AND udt_name = 'uuid' AND column_default IS NULL) THEN
      EXECUTE format('ALTER TABLE public.%I ALTER COLUMN id SET DEFAULT gen_random_uuid()', tbl);
      RAISE NOTICE 'W8 id default repair: %.id defaults to gen_random_uuid()', tbl;
    END IF;
  END LOOP;
END
$w8_iddefault$;
