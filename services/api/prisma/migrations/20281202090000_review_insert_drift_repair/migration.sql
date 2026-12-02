-- 2026-12-02 — Review insert drift repair (saved Review views, review policy). REPAIR wave:
-- non-destructive, safe before the code, no-op on databases built from the migrations.
--
-- WHY. Production (69768d37b) refused the FIRST saved Review view and the FIRST
-- review policy save with Prisma P2011 (PostgreSQL 23502, NOT NULL violation;
-- Sentry 165133362 / 165134509). The owner's read-only catalog read
-- (services/api/scripts/diagnose-insert-defaults.cjs, 2026-12-02) showed:
--
--   * saved_search_views carries legacy camelCase DUPLICATES "teamId",
--     "createdByUserId", "queryJson" (NOT NULL, no default; "createdAt",
--     "updatedAt" have defaults) beside the mapped snake_case columns the code
--     writes. Nothing writes the duplicates, so they stay NULL -> 23502. The
--     table predates the migration that creates it (CREATE TABLE IF NOT EXISTS
--     skipped it); later repairs added the snake_case columns beside the old ones.
--   * workspace_governance_policies.metadata_redaction_default is NOT NULL with no
--     default, while every migration and the schema declare it nullable
--     (Json?: NULL = no workspace override = the default redaction policy).
--   * workspace_governance_policies has no foreign keys in production.
--   Both tables: 0 rows.
--
-- WHAT (each block idempotent; any failed precondition RAISES and, the migration
-- being one transaction, changes nothing):
--
--   A. saved_search_views: the NOT NULL is relaxed on a legacy camelCase column
--      ONLY IF it is one of the known duplicates ("teamId", "createdByUserId",
--      "queryJson"), the model does not map it, and its mapped twin (team_id,
--      created_by_user_id, query_json) exists with the same type. No column,
--      constraint or value is removed; the mapped columns keep their NOT NULL.
--      The physical removal of the duplicates is a separate CONTRACT_DROP for a
--      later release (draft: docs/review/team-review-r697-2026-12-02/
--      saved-search-views-legacy-contract-drop.draft.sql), as for Point 4
--      (20271112000000 then 20271117000000).
--   B. saved_search_views: the unique (team_id, created_by_user_id, name) index the
--      duplicate-name refusal relies on exists (created if absent; refuses on
--      duplicates).
--   C. workspace_governance_policies.metadata_redaction_default regains its
--      declared nullability. No default is added and no value changes.
--   D. workspace_governance_policies: the unique team_id index (the first-create
--      race protection) and the team_id / updated_by_user_id foreign keys exist
--      (created if absent; refuses on duplicates or orphans).
--
-- Operator: safe-migrate from the release image (backup required). Procedure and
-- verification: docs/review/team-review-r697-2026-12-02/PRODUCTION-REPAIR.md.

-- A. saved_search_views legacy duplicates: relax NOT NULL only ---------------------
DO $repair_a$
DECLARE
  pairs CONSTANT text[] := ARRAY[
    'teamId', 'team_id',
    'createdByUserId', 'created_by_user_id',
    'queryJson', 'query_json'
  ];
  legacy text;
  mapped text;
  i int;
BEGIN
  IF to_regclass('public.saved_search_views') IS NULL THEN
    RETURN;
  END IF;
  FOR i IN 1 .. array_length(pairs, 1) BY 2 LOOP
    legacy := pairs[i];
    mapped := pairs[i + 1];
    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = 'saved_search_views'
                 AND column_name = legacy AND is_nullable = 'NO') THEN
      IF NOT EXISTS (
        SELECT 1
        FROM information_schema.columns l
        JOIN information_schema.columns c
          ON c.table_schema = l.table_schema AND c.table_name = l.table_name
         AND c.column_name = mapped AND c.udt_name = l.udt_name
        WHERE l.table_schema = 'public' AND l.table_name = 'saved_search_views' AND l.column_name = legacy
      ) THEN
        RAISE EXCEPTION 'review insert drift repair: saved_search_views.% has no mapped twin % of the same type; manual review required', legacy, mapped;
      END IF;
      EXECUTE format('ALTER TABLE public.saved_search_views ALTER COLUMN %I DROP NOT NULL', legacy);
      RAISE NOTICE 'review insert drift repair: saved_search_views.% (unmapped duplicate of %) no longer NOT NULL', legacy, mapped;
    END IF;
  END LOOP;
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
