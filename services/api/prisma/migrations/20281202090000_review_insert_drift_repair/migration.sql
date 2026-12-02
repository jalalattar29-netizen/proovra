-- 2026-12-02 — Review insert drift repair (saved Review views, review policy).
--
-- WHY. Production (69768d37b) refused the FIRST saved Review view and the FIRST
-- review policy save with Prisma P2011 (PostgreSQL 23502, NOT NULL violation;
-- Sentry 165133362 / 165134509). The owner's read-only catalog read
-- (services/api/scripts/diagnose-insert-defaults.cjs, 2026-12-02) showed:
--
--   * saved_search_views carries BOTH the legacy camelCase columns "teamId",
--     "createdByUserId", "queryJson" (NOT NULL, no default), "createdAt",
--     "updatedAt" (with their own foreign keys on "teamId"/"createdByUserId")
--     AND the current snake_case columns the code writes (team_id,
--     created_by_user_id, query_json, created_at, updated_at). An insert that
--     fills the current columns leaves the legacy ones NULL -> 23502. The table
--     predates the migration that creates it (CREATE TABLE IF NOT EXISTS skipped
--     it); later repairs added the snake_case columns beside the old ones.
--   * workspace_governance_policies.metadata_redaction_default is NOT NULL with no
--     default, while every migration and the schema declare it nullable
--     (Json?: NULL = "no workspace override, use the default redaction policy",
--     governance.service.ts loadRedactionPolicy) -> 23502 on the first create.
--   * workspace_governance_policies has no foreign keys in production; whether
--     the unique indexes exist was not read (constraints only).
--
-- WHAT. Each block is idempotent and does nothing on a database built from the
-- migrations (all fresh, CI and isolated databases): it acts only on the drift
-- it finds, and RAISES (changing nothing; the migration is one transaction) when
-- a precondition does not hold, so an operator reviews instead of the migration
-- guessing.
--
--   A. saved_search_views legacy columns are retired ONLY IF
--        - each has a current counterpart of the same type,
--        - every row's legacy value IS NOT DISTINCT FROM the current value
--          (production: 0 rows),
--        - nothing depends on them except their own single-column foreign keys
--          and column defaults (no index, view, trigger, policy or other
--          constraint),
--        - the current team_id / created_by_user_id carry their foreign keys.
--      Then those legacy foreign keys and columns are dropped.
--   B. saved_search_views: the unique (team_id, created_by_user_id, name) index
--      the duplicate-name refusal relies on exists (created if absent; refuses
--      if duplicates exist).
--   C. workspace_governance_policies.metadata_redaction_default is made
--      nullable again (its declared contract). No default is added and no row
--      value changes.
--   D. workspace_governance_policies: the unique team_id index (the first-create
--      race protection) and the team_id / updated_by_user_id foreign keys exist
--      (created if absent; refuses on duplicates or orphans).
--
-- NOT done: no data is rewritten; no NOT NULL is dropped from a current column;
-- no default is invented; nothing outside these two tables is touched.
--
-- Operator: run with safe-migrate from the release image (backup required:
-- MIGRATE_BACKUP_ID). Verify with diagnose-insert-defaults.cjs (see
-- docs/review/team-review-r697-2026-12-02/PRODUCTION-REPAIR.md).

-- A. saved_search_views legacy camelCase columns -------------------------------
DO $repair_a$
DECLARE
  pairs CONSTANT text[] := ARRAY[
    'teamId', 'team_id',
    'createdByUserId', 'created_by_user_id',
    'queryJson', 'query_json',
    'createdAt', 'created_at',
    'updatedAt', 'updated_at'
  ];
  legacy text;
  current_col text;
  present text[] := ARRAY[]::text[];
  i int;
  n bigint;
  blockers text;
  con record;
BEGIN
  IF to_regclass('public.saved_search_views') IS NULL THEN
    RETURN;
  END IF;

  FOR i IN 1 .. array_length(pairs, 1) BY 2 LOOP
    legacy := pairs[i];
    current_col := pairs[i + 1];
    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = 'saved_search_views' AND column_name = legacy) THEN
      IF NOT EXISTS (
        SELECT 1
        FROM information_schema.columns l
        JOIN information_schema.columns c
          ON c.table_schema = l.table_schema AND c.table_name = l.table_name
         AND c.column_name = current_col AND c.udt_name = l.udt_name
        WHERE l.table_schema = 'public' AND l.table_name = 'saved_search_views' AND l.column_name = legacy
      ) THEN
        RAISE EXCEPTION 'review insert drift repair: saved_search_views.% has no current column % of the same type; manual review required', legacy, current_col;
      END IF;
      EXECUTE format('SELECT count(*) FROM public.saved_search_views WHERE %I IS DISTINCT FROM %I', legacy, current_col) INTO n;
      IF n > 0 THEN
        RAISE EXCEPTION 'review insert drift repair: % row(s) of saved_search_views have % different from %; manual review required', n, legacy, current_col;
      END IF;
      present := present || legacy;
    END IF;
  END LOOP;

  IF cardinality(present) = 0 THEN
    RETURN;
  END IF;

  -- Everything that depends on a legacy column, except its default and its own
  -- single-column foreign key, blocks the repair.
  SELECT string_agg(DISTINCT pg_describe_object(d.classid, d.objid, d.objsubid), '; ')
    INTO blockers
  FROM pg_depend d
  JOIN pg_attribute a ON a.attrelid = d.refobjid AND a.attnum = d.refobjsubid
  WHERE d.refclassid = 'pg_class'::regclass
    AND d.refobjid = 'public.saved_search_views'::regclass
    AND a.attname = ANY (present)
    AND d.classid <> 'pg_attrdef'::regclass
    AND NOT (
      d.classid = 'pg_constraint'::regclass
      AND EXISTS (SELECT 1 FROM pg_constraint k
                  WHERE k.oid = d.objid AND k.contype = 'f' AND cardinality(k.conkey) = 1)
    );
  IF blockers IS NOT NULL THEN
    RAISE EXCEPTION 'review insert drift repair: objects depend on legacy saved_search_views columns (%): %; manual review required', present, blockers;
  END IF;

  -- The current columns must already carry their foreign keys.
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint k JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = k.conkey[1]
    WHERE k.conrelid = 'public.saved_search_views'::regclass AND k.contype = 'f' AND cardinality(k.conkey) = 1
      AND a.attname = 'team_id' AND k.confrelid = 'public.teams'::regclass
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_constraint k JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = k.conkey[1]
    WHERE k.conrelid = 'public.saved_search_views'::regclass AND k.contype = 'f' AND cardinality(k.conkey) = 1
      AND a.attname = 'created_by_user_id' AND k.confrelid = 'public.users'::regclass
  ) THEN
    RAISE EXCEPTION 'review insert drift repair: saved_search_views.team_id / created_by_user_id lack their foreign keys; manual review required';
  END IF;

  FOR con IN
    SELECT k.conname
    FROM pg_constraint k JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = k.conkey[1]
    WHERE k.conrelid = 'public.saved_search_views'::regclass AND k.contype = 'f'
      AND cardinality(k.conkey) = 1 AND a.attname = ANY (present)
  LOOP
    EXECUTE format('ALTER TABLE public.saved_search_views DROP CONSTRAINT %I', con.conname);
  END LOOP;

  FOREACH legacy IN ARRAY present LOOP
    EXECUTE format('ALTER TABLE public.saved_search_views DROP COLUMN %I', legacy);
  END LOOP;

  RAISE NOTICE 'review insert drift repair: retired legacy saved_search_views columns %', present;
END
$repair_a$;

-- B. saved_search_views unique (team_id, created_by_user_id, name) --------------
DO $repair_b$
DECLARE
  n bigint;
BEGIN
  IF to_regclass('public.saved_search_views') IS NULL THEN
    RETURN;
  END IF;
  IF EXISTS (
    SELECT 1
    FROM pg_index x
    WHERE x.indrelid = 'public.saved_search_views'::regclass AND x.indisunique AND x.indpred IS NULL
      AND (SELECT array_agg(a.attname::text ORDER BY k.ord)
           FROM unnest(x.indkey) WITH ORDINALITY AS k(attnum, ord)
           JOIN pg_attribute a ON a.attrelid = x.indrelid AND a.attnum = k.attnum)
          = ARRAY['team_id', 'created_by_user_id', 'name']
  ) THEN
    RETURN;
  END IF;
  SELECT count(*) INTO n FROM (
    SELECT 1 FROM public.saved_search_views GROUP BY team_id, created_by_user_id, name HAVING count(*) > 1
  ) d;
  IF n > 0 THEN
    RAISE EXCEPTION 'review insert drift repair: % duplicate (team_id, created_by_user_id, name) group(s) in saved_search_views; manual review required', n;
  END IF;
  CREATE UNIQUE INDEX "saved_search_views_team_user_name_uk"
    ON public.saved_search_views (team_id, created_by_user_id, name);
END
$repair_b$;

-- C. workspace_governance_policies.metadata_redaction_default nullable -------------
DO $repair_c$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'workspace_governance_policies'
               AND column_name = 'metadata_redaction_default' AND is_nullable = 'NO') THEN
    ALTER TABLE public.workspace_governance_policies ALTER COLUMN metadata_redaction_default DROP NOT NULL;
    RAISE NOTICE 'review insert drift repair: workspace_governance_policies.metadata_redaction_default is nullable again';
  END IF;
END
$repair_c$;

-- D. workspace_governance_policies unique team_id and foreign keys ----------------
DO $repair_d$
DECLARE
  n bigint;
BEGIN
  IF to_regclass('public.workspace_governance_policies') IS NULL THEN
    RETURN;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_index x JOIN pg_attribute a ON a.attrelid = x.indrelid AND a.attnum = x.indkey[0]
    WHERE x.indrelid = 'public.workspace_governance_policies'::regclass AND x.indisunique
      AND x.indpred IS NULL AND x.indnatts = 1 AND a.attname = 'team_id'
  ) THEN
    SELECT count(*) INTO n FROM (
      SELECT 1 FROM public.workspace_governance_policies GROUP BY team_id HAVING count(*) > 1
    ) d;
    IF n > 0 THEN
      RAISE EXCEPTION 'review insert drift repair: % team(s) have more than one workspace_governance_policies row; manual review required', n;
    END IF;
    CREATE UNIQUE INDEX "workspace_governance_policies_team_id_key"
      ON public.workspace_governance_policies (team_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint k JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = k.conkey[1]
    WHERE k.conrelid = 'public.workspace_governance_policies'::regclass AND k.contype = 'f'
      AND cardinality(k.conkey) = 1 AND a.attname = 'team_id' AND k.confrelid = 'public.teams'::regclass
  ) THEN
    SELECT count(*) INTO n FROM public.workspace_governance_policies p
    WHERE NOT EXISTS (SELECT 1 FROM public.teams t WHERE t.id = p.team_id);
    IF n > 0 THEN
      RAISE EXCEPTION 'review insert drift repair: % workspace_governance_policies row(s) reference no team; manual review required', n;
    END IF;
    ALTER TABLE public.workspace_governance_policies
      ADD CONSTRAINT "workspace_governance_policies_team_id_fkey"
      FOREIGN KEY (team_id) REFERENCES public.teams (id) ON UPDATE CASCADE ON DELETE CASCADE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint k JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = k.conkey[1]
    WHERE k.conrelid = 'public.workspace_governance_policies'::regclass AND k.contype = 'f'
      AND cardinality(k.conkey) = 1 AND a.attname = 'updated_by_user_id' AND k.confrelid = 'public.users'::regclass
  ) THEN
    SELECT count(*) INTO n FROM public.workspace_governance_policies p
    WHERE p.updated_by_user_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p.updated_by_user_id);
    IF n > 0 THEN
      RAISE EXCEPTION 'review insert drift repair: % workspace_governance_policies row(s) reference no user in updated_by_user_id; manual review required', n;
    END IF;
    ALTER TABLE public.workspace_governance_policies
      ADD CONSTRAINT "workspace_governance_policies_updated_by_user_id_fkey"
      FOREIGN KEY (updated_by_user_id) REFERENCES public.users (id) ON UPDATE CASCADE ON DELETE SET NULL;
  END IF;
END
$repair_d$;
