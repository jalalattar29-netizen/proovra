-- 2026-12-07 — W8 production schema drift: foreign keys production lacks, added NOT VALID
--
-- EXPAND (REPAIR of production drift). Production lacks 36 foreign keys that the committed migrations
-- create (20260508133000, 20260925000000 and others: the applied SQL differed or the tables
-- pre-existed).
-- Each is added under its committed name and definition, NOT VALID: PostgreSQL enforces it for every
-- new or changed row from now on but does not scan existing rows, so rows that already reference a
-- missing parent stay untouched (nothing deleted or rewritten). 20281207080510 validates each key
-- whose existing rows are all clean; the rest stay NOT VALID until their orphans are reviewed.
--
-- Behaviour change toward the committed design: deleting a parent now cascades / sets NULL / is
-- restricted exactly as on a database built from the migrations (e.g. evidence -> annotations CASCADE,
-- user who placed a legal hold RESTRICT). Without the keys, Prisma did not emulate these actions.
--
-- Skipped when a key of that name exists, or an equivalent key (same columns, same parent) exists
-- under another name. No-op on a database built from the migrations. One DO block (one transaction).
-- Locks: ADD FOREIGN KEY … NOT VALID takes SHARE ROW EXCLUSIVE on the table and its parent (users,
-- evidence, teams, …) for an instant (no scan); lock_timeout 5s, so a held lock fails the block
-- cleanly instead of queueing writers behind it.

DO $fk_add$
DECLARE
  -- (table, constraint name, canonical definition from pg_get_constraintdef)
  wanted CONSTANT text[][] := ARRAY[
    ARRAY['discussion_mentions', 'discussion_mentions_message_id_fkey', 'FOREIGN KEY (message_id) REFERENCES discussion_messages(id) ON UPDATE CASCADE ON DELETE CASCADE'],
    ARRAY['discussion_messages', 'discussion_messages_thread_id_fkey', 'FOREIGN KEY (thread_id) REFERENCES discussion_threads(id) ON UPDATE CASCADE ON DELETE CASCADE'],
    ARRAY['discussion_participants', 'discussion_participants_thread_id_fkey', 'FOREIGN KEY (thread_id) REFERENCES discussion_threads(id) ON UPDATE CASCADE ON DELETE CASCADE'],
    ARRAY['discussion_threads', 'discussion_threads_evidence_id_fkey', 'FOREIGN KEY (evidence_id) REFERENCES evidence(id) ON UPDATE CASCADE ON DELETE CASCADE'],
    ARRAY['evidence_ai_categorizations', 'evidence_ai_categorizations_evidence_id_fkey', 'FOREIGN KEY (evidence_id) REFERENCES evidence(id) ON UPDATE CASCADE ON DELETE CASCADE'],
    ARRAY['evidence_ai_categorizations', 'evidence_ai_categorizations_requested_by_user_id_fkey', 'FOREIGN KEY (requested_by_user_id) REFERENCES users(id) ON UPDATE CASCADE ON DELETE CASCADE'],
    ARRAY['evidence_annotations', 'evidence_annotations_author_user_id_fkey', 'FOREIGN KEY (author_user_id) REFERENCES users(id) ON UPDATE CASCADE ON DELETE CASCADE'],
    ARRAY['evidence_annotations', 'evidence_annotations_evidence_id_fkey', 'FOREIGN KEY (evidence_id) REFERENCES evidence(id) ON UPDATE CASCADE ON DELETE CASCADE'],
    ARRAY['evidence_annotations', 'evidence_annotations_evidence_part_id_fkey', 'FOREIGN KEY (evidence_part_id) REFERENCES evidence_parts(id) ON UPDATE CASCADE ON DELETE SET NULL'],
    ARRAY['evidence_legal_holds', 'evidence_legal_holds_evidence_id_fkey', 'FOREIGN KEY (evidence_id) REFERENCES evidence(id) ON UPDATE CASCADE ON DELETE CASCADE'],
    ARRAY['evidence_legal_holds', 'evidence_legal_holds_placed_by_user_id_fkey', 'FOREIGN KEY (placed_by_user_id) REFERENCES users(id) ON UPDATE CASCADE ON DELETE RESTRICT'],
    ARRAY['evidence_legal_holds', 'evidence_legal_holds_released_by_user_id_fkey', 'FOREIGN KEY (released_by_user_id) REFERENCES users(id) ON UPDATE CASCADE ON DELETE SET NULL'],
    ARRAY['evidence_legal_notes', 'evidence_legal_notes_author_user_id_fkey', 'FOREIGN KEY (author_user_id) REFERENCES users(id) ON UPDATE CASCADE ON DELETE CASCADE'],
    ARRAY['evidence_legal_notes', 'evidence_legal_notes_evidence_id_fkey', 'FOREIGN KEY (evidence_id) REFERENCES evidence(id) ON UPDATE CASCADE ON DELETE CASCADE'],
    ARRAY['evidence_reviewer_comments', 'evidence_reviewer_comments_author_user_id_fkey', 'FOREIGN KEY (author_user_id) REFERENCES users(id) ON UPDATE CASCADE ON DELETE CASCADE'],
    ARRAY['evidence_reviewer_comments', 'evidence_reviewer_comments_evidence_id_fkey', 'FOREIGN KEY (evidence_id) REFERENCES evidence(id) ON UPDATE CASCADE ON DELETE CASCADE'],
    ARRAY['evidence_saved_views', 'evidence_saved_views_owner_user_id_fkey', 'FOREIGN KEY (owner_user_id) REFERENCES users(id) ON UPDATE CASCADE ON DELETE CASCADE'],
    ARRAY['evidence_search_documents', 'evidence_search_documents_team_id_fkey', 'FOREIGN KEY (team_id) REFERENCES teams(id) ON UPDATE CASCADE ON DELETE CASCADE'],
    ARRAY['evidence_similarities', 'evidence_similarities_source_evidence_id_fkey', 'FOREIGN KEY (source_evidence_id) REFERENCES evidence(id) ON UPDATE CASCADE ON DELETE CASCADE'],
    ARRAY['evidence_similarities', 'evidence_similarities_target_evidence_id_fkey', 'FOREIGN KEY (target_evidence_id) REFERENCES evidence(id) ON UPDATE CASCADE ON DELETE CASCADE'],
    ARRAY['evidence_workflow_instance_evidence', 'evidence_workflow_instance_evidence_workflow_instance_id_fkey', 'FOREIGN KEY (workflow_instance_id) REFERENCES evidence_workflow_instances(id) ON UPDATE CASCADE ON DELETE CASCADE'],
    ARRAY['evidence_workflow_instances', 'evidence_workflow_instances_assigned_reviewer_user_id_fkey', 'FOREIGN KEY (assigned_reviewer_user_id) REFERENCES users(id) ON UPDATE CASCADE ON DELETE SET NULL'],
    ARRAY['evidence_workflow_instances', 'evidence_workflow_instances_created_by_user_id_fkey', 'FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON UPDATE CASCADE ON DELETE SET NULL'],
    ARRAY['evidence_workflow_instances', 'evidence_workflow_instances_evidence_request_id_fkey', 'FOREIGN KEY (evidence_request_id) REFERENCES evidence_requests(id) ON UPDATE CASCADE ON DELETE SET NULL'],
    ARRAY['evidence_workflow_instances', 'evidence_workflow_instances_intake_session_id_fkey', 'FOREIGN KEY (intake_session_id) REFERENCES workflow_intake_sessions(id) ON UPDATE CASCADE ON DELETE SET NULL'],
    ARRAY['evidence_workflow_instances', 'evidence_workflow_instances_team_id_fkey', 'FOREIGN KEY (team_id) REFERENCES teams(id) ON UPDATE CASCADE ON DELETE CASCADE'],
    ARRAY['evidence_workflow_instances', 'evidence_workflow_instances_template_id_fkey', 'FOREIGN KEY (template_id) REFERENCES evidence_workflow_templates(id) ON UPDATE CASCADE ON DELETE SET NULL'],
    ARRAY['evidence_workflow_step_instances', 'evidence_workflow_step_instances_completed_by_user_id_fkey', 'FOREIGN KEY (completed_by_user_id) REFERENCES users(id) ON UPDATE CASCADE ON DELETE SET NULL'],
    ARRAY['evidence_workflow_step_instances', 'evidence_workflow_step_instances_mapped_evidence_id_fkey', 'FOREIGN KEY (mapped_evidence_id) REFERENCES evidence(id) ON UPDATE CASCADE ON DELETE SET NULL'],
    ARRAY['evidence_workflow_step_instances', 'evidence_workflow_step_instances_workflow_instance_id_fkey', 'FOREIGN KEY (workflow_instance_id) REFERENCES evidence_workflow_instances(id) ON UPDATE CASCADE ON DELETE CASCADE'],
    ARRAY['evidence_workflow_visibility_decisions', 'evidence_workflow_visibility_decisions_evidence_id_fkey', 'FOREIGN KEY (evidence_id) REFERENCES evidence(id) ON UPDATE CASCADE ON DELETE SET NULL'],
    ARRAY['evidence_workflow_visibility_decisions', 'evidence_workflow_visibility_decisions_workflow_instance_i_fkey', 'FOREIGN KEY (workflow_instance_id) REFERENCES evidence_workflow_instances(id) ON UPDATE CASCADE ON DELETE CASCADE'],
    ARRAY['notification_deliveries', 'notification_deliveries_evidence_request_id_fkey', 'FOREIGN KEY (evidence_request_id) REFERENCES evidence_requests(id) ON UPDATE CASCADE ON DELETE SET NULL'],
    ARRAY['notification_deliveries', 'notification_deliveries_initiated_by_user_id_fkey', 'FOREIGN KEY (initiated_by_user_id) REFERENCES users(id) ON UPDATE CASCADE ON DELETE SET NULL'],
    ARRAY['notification_deliveries', 'notification_deliveries_recipient_user_id_fkey', 'FOREIGN KEY (recipient_user_id) REFERENCES users(id) ON UPDATE CASCADE ON DELETE SET NULL'],
    ARRAY['upload_sessions', 'upload_sessions_evidence_id_fkey', 'FOREIGN KEY (evidence_id) REFERENCES evidence(id) ON UPDATE CASCADE ON DELETE CASCADE']
  ];
  i int;
  tbl text;
  nm text;
  def text;
  probe text;
BEGIN
  PERFORM set_config('lock_timeout', '5s', true);
  FOR i IN 1 .. array_length(wanted, 1) LOOP
    tbl := wanted[i][1];
    nm := wanted[i][2];
    def := wanted[i][3];
    IF to_regclass(format('public.%I', tbl)) IS NULL THEN
      RAISE EXCEPTION 'W8 foreign key repair: table % is missing; manual review required', tbl;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_constraint k
               WHERE k.conrelid = format('public.%I', tbl)::regclass AND k.conname = nm) THEN
      CONTINUE;
    END IF;
    -- Equivalent key under another name: compare the definition text without the actions.
    probe := regexp_replace(def, ' ON (UPDATE|DELETE) .*$', '');
    IF EXISTS (SELECT 1 FROM pg_constraint k
               WHERE k.conrelid = format('public.%I', tbl)::regclass AND k.contype = 'f'
                 AND regexp_replace(pg_get_constraintdef(k.oid), ' ON (UPDATE|DELETE) .*$| NOT VALID$', '') = probe) THEN
      RAISE NOTICE 'W8 foreign key repair: %.% has an equivalent key under another name; % not added', tbl, probe, nm;
      CONTINUE;
    END IF;
    EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s NOT VALID', tbl, nm, def);
    RAISE NOTICE 'W8 foreign key repair: added % NOT VALID', nm;
  END LOOP;
END
$fk_add$;
