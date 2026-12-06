-- 2026-12-07 — W8 production schema drift: media intelligence indexes
--
-- EXPAND (REPAIR of production drift): creates the committed non-unique indexes production lacks.
-- Forward-only, non-destructive, idempotent, one DO block (one transaction). No-op on a database
-- built from the committed migrations: every index below already exists there with exactly this
-- definition. Production (catalog read-only 2026-12-06) lacks them because the tables pre-existed
-- their migrations (CREATE TABLE/INDEX IF NOT EXISTS skipped) or the applied SQL differed from the
-- committed file. Where production holds an index of the SAME NAME over a legacy column, that index
-- is renamed "<name>_legacy" (kept, never dropped) and the canonical one is created.
--
-- Locks: CREATE INDEX (not CONCURRENTLY: it cannot run in a DO block) takes a SHARE lock — writes
-- to the table wait during the build. lock_timeout 5s: if a conflicting lock is held the block fails
-- and changes nothing; re-run. Run the size query in
-- docs/operations/production-schema-drift-2026-12-06/prod-queries.sql (Q5) first;
-- an operator may pre-build any of these indexes CONCURRENTLY under the same name, which this block
-- then leaves alone.

DO $ix_intel$
DECLARE
  -- (table, index name, canonical definition after "CREATE INDEX <name> ON ") — copied
  -- verbatim from pg_get_indexdef on a database built from the committed migrations.
  wanted CONSTANT text[][] := ARRAY[
    ARRAY['evidence_entities', 'evidence_entities_ev_kind_idx', 'public.evidence_entities USING btree (evidence_id, kind)'],
    ARRAY['evidence_entities', 'evidence_entities_team_kind_norm_idx', 'public.evidence_entities USING btree (team_id, kind, normalized_value)'],
    ARRAY['evidence_extracted_texts', 'evidence_extracted_texts_team_status_idx', 'public.evidence_extracted_texts USING btree (team_id, status)'],
    ARRAY['evidence_intelligence_jobs', 'evidence_intelligence_jobs_status_scheduled_idx', 'public.evidence_intelligence_jobs USING btree (status, scheduled_at_utc)'],
    ARRAY['evidence_semantic_chunks', 'evidence_semantic_chunks_team_idx', 'public.evidence_semantic_chunks USING btree (team_id)'],
    ARRAY['evidence_similarities', 'evidence_similarities_source_kind_idx', 'public.evidence_similarities USING btree (source_evidence_id, kind)'],
    ARRAY['evidence_similarities', 'evidence_similarities_target_kind_idx', 'public.evidence_similarities USING btree (target_evidence_id, kind)'],
    ARRAY['evidence_similarities', 'evidence_similarities_team_kind_score_idx', 'public.evidence_similarities USING btree (team_id, kind, score DESC)']
  ];
  i int;
  tbl text;
  nm text;
  def text;
  cur text;
  legacy text;
BEGIN
  PERFORM set_config('lock_timeout', '5s', true);
  FOR i IN 1 .. array_length(wanted, 1) LOOP
    tbl := wanted[i][1];
    nm := wanted[i][2];
    def := wanted[i][3];
    IF to_regclass(format('public.%I', tbl)) IS NULL THEN
      RAISE EXCEPTION 'W8 index repair: table % is missing; manual review required', tbl;
    END IF;
    SELECT regexp_replace(pg_get_indexdef(c.oid), '^CREATE (UNIQUE )?INDEX \S+ ON ', '')
      INTO cur
    FROM pg_class c JOIN pg_namespace s ON s.oid = c.relnamespace
    WHERE s.nspname = 'public' AND c.relname = nm AND c.relkind = 'i';
    IF cur IS NOT NULL AND cur = def THEN
      CONTINUE;
    END IF;
    IF cur IS NOT NULL THEN
      -- Same name, different definition (production: the name was taken by an index over a
      -- legacy column, so the committed CREATE INDEX IF NOT EXISTS was skipped). Keep that
      -- index under a "_legacy" name; nothing is dropped.
      IF NOT EXISTS (SELECT 1 FROM pg_index x JOIN pg_class c ON c.oid = x.indexrelid
                     JOIN pg_namespace s ON s.oid = c.relnamespace
                     WHERE s.nspname = 'public' AND c.relname = nm
                       AND x.indrelid = format('public.%I', tbl)::regclass
                       AND NOT x.indisprimary AND NOT x.indisunique
                       AND NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conindid = x.indexrelid)) THEN
        RAISE EXCEPTION 'W8 index repair: % exists as (%) and is not a plain index of %; manual review required', nm, cur, tbl;
      END IF;
      legacy := left(nm, 56) || '_legacy';
      IF to_regclass(format('public.%I', legacy)) IS NOT NULL THEN
        RAISE EXCEPTION 'W8 index repair: % exists as (%) and % is taken; manual review required', nm, cur, legacy;
      END IF;
      EXECUTE format('ALTER INDEX public.%I RENAME TO %I', nm, legacy);
      RAISE NOTICE 'W8 index repair: % (%) kept as %', nm, cur, legacy;
    END IF;
    EXECUTE format('CREATE INDEX %I ON %s', nm, def);
    RAISE NOTICE 'W8 index repair: created %', nm;
  END LOOP;
END
$ix_intel$;
