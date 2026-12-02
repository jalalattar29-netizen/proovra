-- DRAFT — NOT a migration. A later CONTRACT_DROP (releaseWave CONTRACT_DROP_LATER), to be
-- copied into a new migration directory only after:
--   * 20281202090000_review_insert_drift_repair is APPLIED in production, and
--   * the released runtime has been observed writing saved views with the legacy duplicates NULL
--     (no reader or writer of "teamId"/"createdByUserId"/"queryJson"/"createdAt"/"updatedAt").
-- Same pattern as Point 4 (20271112000000 REPAIR, then 20271117000000 CONTRACT_DROP).
--
-- Retires saved_search_views' legacy camelCase duplicates and their own single-column foreign
-- keys, ONLY IF:
--   - each has a mapped twin of the same type,
--   - every row's "teamId" / "createdByUserId" / "queryJson" IS NOT DISTINCT FROM its twin, or IS
--     NULL (after the REPAIR the code leaves them NULL on every new row; NULL is accepted, a
--     different value is not). The legacy timestamps carry their own defaults and no reader, so
--     they are not compared,
--   - nothing depends on them except their column defaults and own single-column FKs,
--   - the mapped team_id / created_by_user_id carry their FKs.
-- Otherwise it RAISES and changes nothing. Exercised in
-- services/api/test/review-insert-drift-repair.integration.test.ts.

DO $contract$
DECLARE
  pairs CONSTANT text[] := ARRAY[
    'teamId', 'team_id',
    'createdByUserId', 'created_by_user_id',
    'queryJson', 'query_json',
    'createdAt', 'created_at',
    'updatedAt', 'updated_at'
  ];
  legacy text;
  mapped text;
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
    mapped := pairs[i + 1];
    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = 'saved_search_views' AND column_name = legacy) THEN
      IF NOT EXISTS (
        SELECT 1
        FROM information_schema.columns l
        JOIN information_schema.columns c
          ON c.table_schema = l.table_schema AND c.table_name = l.table_name
         AND c.column_name = mapped AND c.udt_name = l.udt_name
        WHERE l.table_schema = 'public' AND l.table_name = 'saved_search_views' AND l.column_name = legacy
      ) THEN
        RAISE EXCEPTION 'saved_search_views legacy contract: % has no mapped twin % of the same type; manual review required', legacy, mapped;
      END IF;
      -- The legacy timestamps are filled by their own column defaults and read by
      -- nothing; only the identity/content duplicates are compared.
      IF legacy IN ('teamId', 'createdByUserId', 'queryJson') THEN
        EXECUTE format(
          'SELECT count(*) FROM public.saved_search_views WHERE %I IS NOT NULL AND %I IS DISTINCT FROM %I',
          legacy, legacy, mapped
        ) INTO n;
        IF n > 0 THEN
          RAISE EXCEPTION 'saved_search_views legacy contract: % row(s) have % different from %; manual review required', n, legacy, mapped;
        END IF;
      END IF;
      present := present || legacy;
    END IF;
  END LOOP;

  IF cardinality(present) = 0 THEN
    RETURN;
  END IF;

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
    RAISE EXCEPTION 'saved_search_views legacy contract: objects depend on % : %; manual review required', present, blockers;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint k JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = k.conkey[1]
    WHERE k.conrelid = 'public.saved_search_views'::regclass AND k.contype = 'f' AND cardinality(k.conkey) = 1
      AND a.attname = 'team_id' AND k.confrelid = 'public.teams'::regclass
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_constraint k JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = k.conkey[1]
    WHERE k.conrelid = 'public.saved_search_views'::regclass AND k.contype = 'f' AND cardinality(k.conkey) = 1
      AND a.attname = 'created_by_user_id' AND k.confrelid = 'public.users'::regclass
  ) THEN
    RAISE EXCEPTION 'saved_search_views legacy contract: team_id / created_by_user_id lack their foreign keys; manual review required';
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
END
$contract$;
