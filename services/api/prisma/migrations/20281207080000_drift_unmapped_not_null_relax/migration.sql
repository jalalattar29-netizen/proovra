-- 2026-12-07 — W8 production schema drift: unmapped NOT NULL columns that refuse the code's inserts
--
-- REPAIR, non-destructive, forward-only, idempotent, one DO block (one transaction).
--
-- WHY. The production catalog (read-only, 2026-12-06) carries columns that no committed migration
-- creates and that the Prisma models do not map, declared NOT NULL with no default. Every insert
-- through the model leaves them NULL, so PostgreSQL refuses it (23502 -> Prisma P2011) — the same
-- defect class as 20281202090000_review_insert_drift_repair. Each sits beside the column the code
-- does write (its "twin"):
--
--   evidence_saved_views."userId" / "teamId" / "filtersJson"   twins owner_user_id / team_id / filters_json
--                                                              (POST /v1/evidence/saved-views)
--   discussion_mentions.user_id                                twin mentioned_user_id (discussion @mentions)
--   evidence_semantic_chunks.text                              twin chunk_text (semantic chunking)
--   reviewer_ops_reminders.reminder_type                       twin kind (reviewer-ops reminder engine)
--   integration_webhook_endpoints.secret_hash                  twin secret_ciphertext (webhook endpoint create)
--
-- WHAT. NOT NULL is dropped on exactly these columns, only when the column exists, is NOT NULL, has
-- no default and its twin exists (otherwise the table is not the shape analysed: RAISE, nothing
-- changed). No column, constraint, index or value is removed or rewritten. The legacy columns stay
-- for review; their removal would be a separate, later CONTRACT_DROP. No-op on a database built
-- from the migrations (none of these columns exists there). Older images never read or write them.
-- Locks: ALTER COLUMN DROP NOT NULL is catalog-only (ACCESS EXCLUSIVE for an instant); lock_timeout 5s.

DO $w8_relax$
DECLARE
  -- (table, unmapped legacy column, mapped twin)
  cols CONSTANT text[][] := ARRAY[
    ARRAY['evidence_saved_views', 'userId', 'owner_user_id'],
    ARRAY['evidence_saved_views', 'teamId', 'team_id'],
    ARRAY['evidence_saved_views', 'filtersJson', 'filters_json'],
    ARRAY['discussion_mentions', 'user_id', 'mentioned_user_id'],
    ARRAY['evidence_semantic_chunks', 'text', 'chunk_text'],
    ARRAY['reviewer_ops_reminders', 'reminder_type', 'kind'],
    ARRAY['integration_webhook_endpoints', 'secret_hash', 'secret_ciphertext']
  ];
  i int;
  tbl text;
  legacy text;
  twin text;
BEGIN
  PERFORM set_config('lock_timeout', '5s', true);
  FOR i IN 1 .. array_length(cols, 1) LOOP
    tbl := cols[i][1];
    legacy := cols[i][2];
    twin := cols[i][3];
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                   WHERE table_schema = 'public' AND table_name = tbl AND column_name = legacy
                     AND is_nullable = 'NO' AND column_default IS NULL) THEN
      CONTINUE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                   WHERE table_schema = 'public' AND table_name = tbl AND column_name = twin) THEN
      RAISE EXCEPTION 'W8 insert repair: %.% has no mapped twin %; manual review required', tbl, legacy, twin;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_index x JOIN pg_attribute a ON a.attrelid = x.indrelid AND a.attnum = ANY (x.indkey)
               WHERE x.indrelid = format('public.%I', tbl)::regclass AND x.indisprimary AND a.attname = legacy) THEN
      RAISE EXCEPTION 'W8 insert repair: %.% is part of the primary key; manual review required', tbl, legacy;
    END IF;
    EXECUTE format('ALTER TABLE public.%I ALTER COLUMN %I DROP NOT NULL', tbl, legacy);
    RAISE NOTICE 'W8 insert repair: %.% (unmapped; the code writes %) no longer NOT NULL', tbl, legacy, twin;
  END LOOP;
END
$w8_relax$;
