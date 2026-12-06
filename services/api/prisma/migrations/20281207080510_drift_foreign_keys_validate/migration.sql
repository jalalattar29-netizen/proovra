-- 2026-12-07 — W8 production schema drift: validate the repaired foreign keys whose rows are clean
--
-- REPAIR follow-up to 20281207080500. For each of the same 36 keys that exists NOT VALID, count the
-- rows whose reference points at no parent. 0 -> ALTER TABLE … VALIDATE CONSTRAINT (a scan under
-- SHARE UPDATE EXCLUSIVE: reads and writes continue). >0 -> leave it NOT VALID and say so (NOTICE);
-- the orphans are data for review, never deleted or rewritten here. Run Q2 in
-- docs/operations/production-schema-drift-2026-12-06/prod-queries.sql first to know which keys will
-- stay NOT VALID.
-- No-op on a database built from the migrations (every key is already valid). One DO block.

DO $fk_validate$
DECLARE
  names CONSTANT text[] := ARRAY[
    'discussion_mentions_message_id_fkey',
    'discussion_messages_thread_id_fkey',
    'discussion_participants_thread_id_fkey',
    'discussion_threads_evidence_id_fkey',
    'evidence_ai_categorizations_evidence_id_fkey',
    'evidence_ai_categorizations_requested_by_user_id_fkey',
    'evidence_annotations_author_user_id_fkey',
    'evidence_annotations_evidence_id_fkey',
    'evidence_annotations_evidence_part_id_fkey',
    'evidence_legal_holds_evidence_id_fkey',
    'evidence_legal_holds_placed_by_user_id_fkey',
    'evidence_legal_holds_released_by_user_id_fkey',
    'evidence_legal_notes_author_user_id_fkey',
    'evidence_legal_notes_evidence_id_fkey',
    'evidence_reviewer_comments_author_user_id_fkey',
    'evidence_reviewer_comments_evidence_id_fkey',
    'evidence_saved_views_owner_user_id_fkey',
    'evidence_search_documents_team_id_fkey',
    'evidence_similarities_source_evidence_id_fkey',
    'evidence_similarities_target_evidence_id_fkey',
    'evidence_workflow_instance_evidence_workflow_instance_id_fkey',
    'evidence_workflow_instances_assigned_reviewer_user_id_fkey',
    'evidence_workflow_instances_created_by_user_id_fkey',
    'evidence_workflow_instances_evidence_request_id_fkey',
    'evidence_workflow_instances_intake_session_id_fkey',
    'evidence_workflow_instances_team_id_fkey',
    'evidence_workflow_instances_template_id_fkey',
    'evidence_workflow_step_instances_completed_by_user_id_fkey',
    'evidence_workflow_step_instances_mapped_evidence_id_fkey',
    'evidence_workflow_step_instances_workflow_instance_id_fkey',
    'evidence_workflow_visibility_decisions_evidence_id_fkey',
    'evidence_workflow_visibility_decisions_workflow_instance_i_fkey',
    'notification_deliveries_evidence_request_id_fkey',
    'notification_deliveries_initiated_by_user_id_fkey',
    'notification_deliveries_recipient_user_id_fkey',
    'upload_sessions_evidence_id_fkey'
  ];
  k record;
  orphans bigint;
BEGIN
  PERFORM set_config('lock_timeout', '5s', true);
  FOR k IN
    SELECT c.oid, c.conname, c.conrelid::regclass AS child, c.confrelid::regclass AS parent,
           (SELECT array_agg(a.attname::text ORDER BY u.ord) FROM unnest(c.conkey) WITH ORDINALITY u(n, ord)
              JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = u.n) AS ccols,
           (SELECT array_agg(a.attname::text ORDER BY u.ord) FROM unnest(c.confkey) WITH ORDINALITY u(n, ord)
              JOIN pg_attribute a ON a.attrelid = c.confrelid AND a.attnum = u.n) AS pcols
    FROM pg_constraint c JOIN pg_namespace s ON s.oid = c.connamespace
    WHERE s.nspname = 'public' AND c.contype = 'f' AND NOT c.convalidated AND c.conname = ANY (names)
  LOOP
    EXECUTE format(
      'SELECT count(*) FROM %s ch WHERE %s AND NOT EXISTS (SELECT 1 FROM %s pa WHERE %s)',
      k.child,
      (SELECT string_agg(format('ch.%I IS NOT NULL', x), ' AND ') FROM unnest(k.ccols) x),
      k.parent,
      (SELECT string_agg(format('pa.%I = ch.%I', pc, cc), ' AND ')
         FROM unnest(k.pcols, k.ccols) AS pair(pc, cc)))
      INTO orphans;
    IF orphans = 0 THEN
      EXECUTE format('ALTER TABLE %s VALIDATE CONSTRAINT %I', k.child, k.conname);
      RAISE NOTICE 'W8 foreign key repair: validated %', k.conname;
    ELSE
      RAISE NOTICE 'W8 foreign key repair: % stays NOT VALID — % row(s) of % reference no row of %; review them',
        k.conname, orphans, k.child, k.parent;
    END IF;
  END LOOP;
END
$fk_validate$;
