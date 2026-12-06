-- 2026-12-07 — W8 production schema drift: search indexes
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

DO $ix_search$
DECLARE
  -- (table, index name, canonical definition after "CREATE INDEX <name> ON ") — copied
  -- verbatim from pg_get_indexdef on a database built from the committed migrations.
  wanted CONSTANT text[][] := ARRAY[
    ARRAY['evidence_search_documents', 'evidence_search_documents_case_id_idx', 'public.evidence_search_documents USING btree (case_id)'],
    ARRAY['evidence_search_documents', 'evidence_search_documents_evidence_id_idx', 'public.evidence_search_documents USING btree (evidence_id)'],
    ARRAY['evidence_search_documents', 'evidence_search_documents_team_contributor_scoped_idx', 'public.evidence_search_documents USING btree (team_id, contributor_scoped)'],
    ARRAY['evidence_search_documents', 'evidence_search_documents_team_document_type_idx', 'public.evidence_search_documents USING btree (team_id, document_type)'],
    ARRAY['evidence_search_documents', 'evidence_search_documents_team_export_state_idx', 'public.evidence_search_documents USING btree (team_id, export_state)'],
    ARRAY['evidence_search_documents', 'evidence_search_documents_team_legal_hold_state_idx', 'public.evidence_search_documents USING btree (team_id, legal_hold_state)'],
    ARRAY['evidence_search_documents', 'evidence_search_documents_team_review_state_idx', 'public.evidence_search_documents USING btree (team_id, review_state)'],
    ARRAY['evidence_search_documents', 'evidence_search_documents_team_reviewer_restricted_idx', 'public.evidence_search_documents USING btree (team_id, reviewer_restricted)'],
    ARRAY['evidence_search_documents', 'evidence_search_documents_team_source_updated_at_idx', 'public.evidence_search_documents USING btree (team_id, source_updated_at_utc DESC)'],
    ARRAY['evidence_search_documents', 'evidence_search_documents_team_workflow_state_idx', 'public.evidence_search_documents USING btree (team_id, workflow_state)'],
    ARRAY['evidence_search_documents', 'evidence_search_documents_workflow_instance_id_idx', 'public.evidence_search_documents USING btree (workflow_instance_id)'],
    ARRAY['evidence_search_documents', 'evidence_search_documents_searchable_text_trgm_idx', 'public.evidence_search_documents USING gin (to_tsvector(''simple''::regconfig, COALESCE(searchable_text, ''''::text)))'],
    ARRAY['saved_search_views', 'saved_search_views_created_by_updated_at_idx', 'public.saved_search_views USING btree (created_by_user_id, updated_at DESC)'],
    ARRAY['saved_search_views', 'saved_search_views_team_pinned_idx', 'public.saved_search_views USING btree (team_id, pinned)'],
    ARRAY['saved_search_views', 'saved_search_views_team_visibility_idx', 'public.saved_search_views USING btree (team_id, visibility)']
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
$ix_search$;
