-- 2026-12-07 — W8 production schema drift: evidence workflow unique keys
--
-- EXPAND (REPAIR of production drift): creates the committed unique indexes production lacks.
-- WHY: the schema declares these keys; production does not enforce them (no current writer creates
-- rows in these tables; the keys keep a future writer honest).
--
-- Forward-only and idempotent, one DO block (one transaction). No-op on a database built from the
-- committed migrations (the index exists there with exactly this definition). If production holds
-- duplicate keys for an index, that index is NOT created (WARNING) and the block goes on: no row is
-- deleted or rewritten and the deploy does not fail. Q3 in
-- docs/operations/production-schema-drift-2026-12-06/prod-queries.sql
-- predicts the outcome; a skipped key is created by a later migration after the duplicates are
-- reviewed.
-- Locks: SHARE lock on the table during the build (writes wait); lock_timeout 5s.

DO $uq_wf$
DECLARE
  -- (table, unique index name, canonical definition after "CREATE UNIQUE INDEX <name> ON ", key columns)
  wanted CONSTANT text[][] := ARRAY[
    ARRAY['evidence_workflow_instance_evidence', 'evidence_workflow_instance_evidence_uk', 'public.evidence_workflow_instance_evidence USING btree (workflow_instance_id, evidence_id)', 'workflow_instance_id,evidence_id'],
    ARRAY['evidence_workflow_step_instances', 'evidence_workflow_step_instances_workflow_step_uk', 'public.evidence_workflow_step_instances USING btree (workflow_instance_id, step_key)', 'workflow_instance_id,step_key'],
    ARRAY['evidence_workflow_visibility_decisions', 'evidence_workflow_visibility_decisions_uk', 'public.evidence_workflow_visibility_decisions USING btree (workflow_instance_id, evidence_id, field_key)', 'workflow_instance_id,evidence_id,field_key']
  ];
  i int;
  tbl text;
  nm text;
  def text;
  cols text[];
  cur text;
  dups bigint;
BEGIN
  PERFORM set_config('lock_timeout', '5s', true);
  FOR i IN 1 .. array_length(wanted, 1) LOOP
    tbl := wanted[i][1];
    nm := wanted[i][2];
    def := wanted[i][3];
    cols := string_to_array(wanted[i][4], ',');
    IF to_regclass(format('public.%I', tbl)) IS NULL THEN
      RAISE EXCEPTION 'W8 unique repair: table % is missing; manual review required', tbl;
    END IF;
    SELECT regexp_replace(pg_get_indexdef(c.oid), '^CREATE (UNIQUE )?INDEX \S+ ON ', '')
      INTO cur
    FROM pg_class c JOIN pg_namespace s ON s.oid = c.relnamespace
    WHERE s.nspname = 'public' AND c.relname = nm AND c.relkind = 'i';
    IF cur IS NOT NULL THEN
      IF cur = def THEN
        CONTINUE;
      END IF;
      RAISE EXCEPTION 'W8 unique repair: % exists as (%), expected (%); manual review required', nm, cur, def;
    END IF;
    -- An equivalent unique index under another name already enforces the rule: leave it.
    IF EXISTS (
      SELECT 1 FROM pg_index x
      WHERE x.indrelid = format('public.%I', tbl)::regclass AND x.indisunique AND x.indpred IS NULL
        AND x.indexprs IS NULL AND x.indnkeyatts = cardinality(cols)
        AND (SELECT array_agg(a.attname::text ORDER BY k.ord)
             FROM unnest(x.indkey::int2[]) WITH ORDINALITY k(attnum, ord)
             JOIN pg_attribute a ON a.attrelid = x.indrelid AND a.attnum = k.attnum) = cols
    ) THEN
      RAISE NOTICE 'W8 unique repair: an equivalent unique index on %(%) exists; % not created', tbl, wanted[i][4], nm;
      CONTINUE;
    END IF;
    -- NULLs never collide in a unique index, so only rows with every key column set count.
    EXECUTE format('SELECT count(*) FROM (SELECT 1 FROM public.%I WHERE %s GROUP BY %s HAVING count(*) > 1) d',
                   tbl,
                   (SELECT string_agg(format('%I IS NOT NULL', c), ' AND ') FROM unnest(cols) c),
                   (SELECT string_agg(format('%I', c), ', ') FROM unnest(cols) c))
      INTO dups;
    IF dups > 0 THEN
      -- Never delete or rewrite rows, and never fail the deploy (the worker's schema head names the
      -- last W8 migration): leave this key out, say so, and let a later migration create it once the
      -- duplicates have been reviewed.
      RAISE WARNING 'W8 unique repair: % duplicate key group(s) in %(%); % NOT created — review the duplicates, then re-apply',
        dups, tbl, wanted[i][4], nm;
      CONTINUE;
    END IF;
    EXECUTE format('CREATE UNIQUE INDEX %I ON %s', nm, def);
    RAISE NOTICE 'W8 unique repair: created %', nm;
  END LOOP;
END
$uq_wf$;
