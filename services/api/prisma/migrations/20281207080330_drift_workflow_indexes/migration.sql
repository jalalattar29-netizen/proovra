-- 2026-12-07 — W8 production schema drift: evidence workflow indexes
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

DO $ix_wf$
DECLARE
  -- (table, index name, canonical definition after "CREATE INDEX <name> ON ") — copied
  -- verbatim from pg_get_indexdef on a database built from the committed migrations.
  wanted CONSTANT text[][] := ARRAY[
    ARRAY['evidence_workflow_instances', 'evidence_workflow_instances_evidence_request_id_idx', 'public.evidence_workflow_instances USING btree (evidence_request_id)'],
    ARRAY['evidence_workflow_instances', 'evidence_workflow_instances_external_contact_hash_idx', 'public.evidence_workflow_instances USING btree (external_contact_hash)'],
    ARRAY['evidence_workflow_instances', 'evidence_workflow_instances_intake_session_id_idx', 'public.evidence_workflow_instances USING btree (intake_session_id)'],
    ARRAY['evidence_workflow_instances', 'evidence_workflow_instances_team_created_at_idx', 'public.evidence_workflow_instances USING btree (team_id, created_at DESC)'],
    ARRAY['evidence_workflow_instances', 'evidence_workflow_instances_team_intake_mode_idx', 'public.evidence_workflow_instances USING btree (team_id, intake_mode)'],
    ARRAY['evidence_workflow_instances', 'evidence_workflow_instances_template_id_idx', 'public.evidence_workflow_instances USING btree (template_id)'],
    ARRAY['evidence_workflow_instances', 'evidence_workflow_instances_team_status_idx', 'public.evidence_workflow_instances USING btree (team_id, status)'],
    ARRAY['evidence_workflow_step_instances', 'evidence_workflow_step_instances_mapped_evidence_id_idx', 'public.evidence_workflow_step_instances USING btree (mapped_evidence_id)'],
    ARRAY['evidence_workflow_step_instances', 'evidence_workflow_step_instances_workflow_order_idx', 'public.evidence_workflow_step_instances USING btree (workflow_instance_id, order_index)'],
    ARRAY['evidence_workflow_step_instances', 'evidence_workflow_step_instances_workflow_status_idx', 'public.evidence_workflow_step_instances USING btree (workflow_instance_id, status)'],
    ARRAY['evidence_workflow_visibility_decisions', 'evidence_workflow_visibility_decisions_evidence_idx', 'public.evidence_workflow_visibility_decisions USING btree (evidence_id)'],
    ARRAY['evidence_workflow_visibility_decisions', 'evidence_workflow_visibility_decisions_workflow_idx', 'public.evidence_workflow_visibility_decisions USING btree (workflow_instance_id)']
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
$ix_wf$;
