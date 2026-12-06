-- 2026-12-07 — W8 production schema drift: incident correlation ids as wide as the schema declares
--
-- REPAIR, non-destructive, forward-only, idempotent, one DO block (one transaction).
--
-- WHY. OperationalIncident.requestId / traceId / relatedJobId are @db.VarChar(128) and every
-- database built from the migrations has varchar(128); production (catalog read-only, 2026-12-06)
-- has varchar(120), so a 121-128 character id is refused (22001) on the incident write path.
--
-- WHAT. Widen to varchar(128) only where the column is varchar and narrower; never narrows. Widening
-- a varchar needs no table rewrite and no row is changed. The other varchar differences in the
-- catalog are production WIDER than the schema and are left alone. No-op on a database built from
-- the migrations. Locks: ACCESS EXCLUSIVE for the catalog change only; lock_timeout 5s.

DO $w8_widen$
DECLARE
  cols CONSTANT text[] := ARRAY['request_id', 'trace_id', 'related_job_id'];
  col text;
BEGIN
  PERFORM set_config('lock_timeout', '5s', true);
  FOREACH col IN ARRAY cols LOOP
    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = 'operational_incidents' AND column_name = col
                 AND data_type = 'character varying' AND character_maximum_length < 128) THEN
      EXECUTE format('ALTER TABLE public.operational_incidents ALTER COLUMN %I TYPE varchar(128)', col);
      RAISE NOTICE 'W8 widen repair: operational_incidents.% is varchar(128)', col;
    END IF;
  END LOOP;
END
$w8_widen$;
