-- W8 — read-only production queries to run BEFORE releasing the 2028120708xxxx migrations.
-- Every statement is a SELECT over the catalog or an aggregate count. No row data, no personal data.
-- Run in ONE session:  psql "$DATABASE_URL" -f prod-queries.sql   (or paste section by section)
-- Each section returns a small table; send the output back unchanged.
BEGIN TRANSACTION READ ONLY;
SET LOCAL statement_timeout = '120s';
SELECT 'read_only' AS check, current_setting('transaction_read_only') AS value;

-- Q1. Ledger: none of the W8 migrations may be recorded yet; the last applied migration.
SELECT 'Q1' AS q, count(*) FILTER (WHERE migration_name LIKE '2028120708%') AS w8_rows,
       max(migration_name) FILTER (WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL) AS last_applied
FROM _prisma_migrations;

-- Q2. Orphans per foreign key that 20281207080500 adds NOT VALID (20281207080510 validates the 0s).
--     Non-zero = that key stays NOT VALID; the rows need an owner decision (never deleted by W8).
SELECT 'Q2' AS q, 'discussion_mentions_message_id_fkey' AS fk, (SELECT count(*) FROM public.discussion_mentions ch WHERE ch.message_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.discussion_messages pa WHERE pa.id = ch.message_id)) AS orphan_rows,
       EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conname = 'discussion_mentions_message_id_fkey') AS already_present
UNION ALL
SELECT 'Q2' AS q, 'discussion_messages_thread_id_fkey' AS fk, (SELECT count(*) FROM public.discussion_messages ch WHERE ch.thread_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.discussion_threads pa WHERE pa.id = ch.thread_id)) AS orphan_rows,
       EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conname = 'discussion_messages_thread_id_fkey') AS already_present
UNION ALL
SELECT 'Q2' AS q, 'discussion_participants_thread_id_fkey' AS fk, (SELECT count(*) FROM public.discussion_participants ch WHERE ch.thread_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.discussion_threads pa WHERE pa.id = ch.thread_id)) AS orphan_rows,
       EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conname = 'discussion_participants_thread_id_fkey') AS already_present
UNION ALL
SELECT 'Q2' AS q, 'discussion_threads_evidence_id_fkey' AS fk, (SELECT count(*) FROM public.discussion_threads ch WHERE ch.evidence_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.evidence pa WHERE pa.id = ch.evidence_id)) AS orphan_rows,
       EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conname = 'discussion_threads_evidence_id_fkey') AS already_present
UNION ALL
SELECT 'Q2' AS q, 'evidence_ai_categorizations_evidence_id_fkey' AS fk, (SELECT count(*) FROM public.evidence_ai_categorizations ch WHERE ch.evidence_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.evidence pa WHERE pa.id = ch.evidence_id)) AS orphan_rows,
       EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conname = 'evidence_ai_categorizations_evidence_id_fkey') AS already_present
UNION ALL
SELECT 'Q2' AS q, 'evidence_ai_categorizations_requested_by_user_id_fkey' AS fk, (SELECT count(*) FROM public.evidence_ai_categorizations ch WHERE ch.requested_by_user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.users pa WHERE pa.id = ch.requested_by_user_id)) AS orphan_rows,
       EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conname = 'evidence_ai_categorizations_requested_by_user_id_fkey') AS already_present
UNION ALL
SELECT 'Q2' AS q, 'evidence_annotations_author_user_id_fkey' AS fk, (SELECT count(*) FROM public.evidence_annotations ch WHERE ch.author_user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.users pa WHERE pa.id = ch.author_user_id)) AS orphan_rows,
       EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conname = 'evidence_annotations_author_user_id_fkey') AS already_present
UNION ALL
SELECT 'Q2' AS q, 'evidence_annotations_evidence_id_fkey' AS fk, (SELECT count(*) FROM public.evidence_annotations ch WHERE ch.evidence_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.evidence pa WHERE pa.id = ch.evidence_id)) AS orphan_rows,
       EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conname = 'evidence_annotations_evidence_id_fkey') AS already_present
UNION ALL
SELECT 'Q2' AS q, 'evidence_annotations_evidence_part_id_fkey' AS fk, (SELECT count(*) FROM public.evidence_annotations ch WHERE ch.evidence_part_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.evidence_parts pa WHERE pa.id = ch.evidence_part_id)) AS orphan_rows,
       EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conname = 'evidence_annotations_evidence_part_id_fkey') AS already_present
UNION ALL
SELECT 'Q2' AS q, 'evidence_legal_holds_evidence_id_fkey' AS fk, (SELECT count(*) FROM public.evidence_legal_holds ch WHERE ch.evidence_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.evidence pa WHERE pa.id = ch.evidence_id)) AS orphan_rows,
       EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conname = 'evidence_legal_holds_evidence_id_fkey') AS already_present
UNION ALL
SELECT 'Q2' AS q, 'evidence_legal_holds_placed_by_user_id_fkey' AS fk, (SELECT count(*) FROM public.evidence_legal_holds ch WHERE ch.placed_by_user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.users pa WHERE pa.id = ch.placed_by_user_id)) AS orphan_rows,
       EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conname = 'evidence_legal_holds_placed_by_user_id_fkey') AS already_present
UNION ALL
SELECT 'Q2' AS q, 'evidence_legal_holds_released_by_user_id_fkey' AS fk, (SELECT count(*) FROM public.evidence_legal_holds ch WHERE ch.released_by_user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.users pa WHERE pa.id = ch.released_by_user_id)) AS orphan_rows,
       EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conname = 'evidence_legal_holds_released_by_user_id_fkey') AS already_present
UNION ALL
SELECT 'Q2' AS q, 'evidence_legal_notes_author_user_id_fkey' AS fk, (SELECT count(*) FROM public.evidence_legal_notes ch WHERE ch.author_user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.users pa WHERE pa.id = ch.author_user_id)) AS orphan_rows,
       EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conname = 'evidence_legal_notes_author_user_id_fkey') AS already_present
UNION ALL
SELECT 'Q2' AS q, 'evidence_legal_notes_evidence_id_fkey' AS fk, (SELECT count(*) FROM public.evidence_legal_notes ch WHERE ch.evidence_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.evidence pa WHERE pa.id = ch.evidence_id)) AS orphan_rows,
       EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conname = 'evidence_legal_notes_evidence_id_fkey') AS already_present
UNION ALL
SELECT 'Q2' AS q, 'evidence_reviewer_comments_author_user_id_fkey' AS fk, (SELECT count(*) FROM public.evidence_reviewer_comments ch WHERE ch.author_user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.users pa WHERE pa.id = ch.author_user_id)) AS orphan_rows,
       EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conname = 'evidence_reviewer_comments_author_user_id_fkey') AS already_present
UNION ALL
SELECT 'Q2' AS q, 'evidence_reviewer_comments_evidence_id_fkey' AS fk, (SELECT count(*) FROM public.evidence_reviewer_comments ch WHERE ch.evidence_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.evidence pa WHERE pa.id = ch.evidence_id)) AS orphan_rows,
       EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conname = 'evidence_reviewer_comments_evidence_id_fkey') AS already_present
UNION ALL
SELECT 'Q2' AS q, 'evidence_saved_views_owner_user_id_fkey' AS fk, (SELECT count(*) FROM public.evidence_saved_views ch WHERE ch.owner_user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.users pa WHERE pa.id = ch.owner_user_id)) AS orphan_rows,
       EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conname = 'evidence_saved_views_owner_user_id_fkey') AS already_present
UNION ALL
SELECT 'Q2' AS q, 'evidence_search_documents_team_id_fkey' AS fk, (SELECT count(*) FROM public.evidence_search_documents ch WHERE ch.team_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.teams pa WHERE pa.id = ch.team_id)) AS orphan_rows,
       EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conname = 'evidence_search_documents_team_id_fkey') AS already_present
UNION ALL
SELECT 'Q2' AS q, 'evidence_similarities_source_evidence_id_fkey' AS fk, (SELECT count(*) FROM public.evidence_similarities ch WHERE ch.source_evidence_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.evidence pa WHERE pa.id = ch.source_evidence_id)) AS orphan_rows,
       EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conname = 'evidence_similarities_source_evidence_id_fkey') AS already_present
UNION ALL
SELECT 'Q2' AS q, 'evidence_similarities_target_evidence_id_fkey' AS fk, (SELECT count(*) FROM public.evidence_similarities ch WHERE ch.target_evidence_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.evidence pa WHERE pa.id = ch.target_evidence_id)) AS orphan_rows,
       EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conname = 'evidence_similarities_target_evidence_id_fkey') AS already_present
UNION ALL
SELECT 'Q2' AS q, 'evidence_workflow_instance_evidence_workflow_instance_id_fkey' AS fk, (SELECT count(*) FROM public.evidence_workflow_instance_evidence ch WHERE ch.workflow_instance_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.evidence_workflow_instances pa WHERE pa.id = ch.workflow_instance_id)) AS orphan_rows,
       EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conname = 'evidence_workflow_instance_evidence_workflow_instance_id_fkey') AS already_present
UNION ALL
SELECT 'Q2' AS q, 'evidence_workflow_instances_assigned_reviewer_user_id_fkey' AS fk, (SELECT count(*) FROM public.evidence_workflow_instances ch WHERE ch.assigned_reviewer_user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.users pa WHERE pa.id = ch.assigned_reviewer_user_id)) AS orphan_rows,
       EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conname = 'evidence_workflow_instances_assigned_reviewer_user_id_fkey') AS already_present
UNION ALL
SELECT 'Q2' AS q, 'evidence_workflow_instances_created_by_user_id_fkey' AS fk, (SELECT count(*) FROM public.evidence_workflow_instances ch WHERE ch.created_by_user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.users pa WHERE pa.id = ch.created_by_user_id)) AS orphan_rows,
       EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conname = 'evidence_workflow_instances_created_by_user_id_fkey') AS already_present
UNION ALL
SELECT 'Q2' AS q, 'evidence_workflow_instances_evidence_request_id_fkey' AS fk, (SELECT count(*) FROM public.evidence_workflow_instances ch WHERE ch.evidence_request_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.evidence_requests pa WHERE pa.id = ch.evidence_request_id)) AS orphan_rows,
       EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conname = 'evidence_workflow_instances_evidence_request_id_fkey') AS already_present
UNION ALL
SELECT 'Q2' AS q, 'evidence_workflow_instances_intake_session_id_fkey' AS fk, (SELECT count(*) FROM public.evidence_workflow_instances ch WHERE ch.intake_session_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.workflow_intake_sessions pa WHERE pa.id = ch.intake_session_id)) AS orphan_rows,
       EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conname = 'evidence_workflow_instances_intake_session_id_fkey') AS already_present
UNION ALL
SELECT 'Q2' AS q, 'evidence_workflow_instances_team_id_fkey' AS fk, (SELECT count(*) FROM public.evidence_workflow_instances ch WHERE ch.team_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.teams pa WHERE pa.id = ch.team_id)) AS orphan_rows,
       EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conname = 'evidence_workflow_instances_team_id_fkey') AS already_present
UNION ALL
SELECT 'Q2' AS q, 'evidence_workflow_instances_template_id_fkey' AS fk, (SELECT count(*) FROM public.evidence_workflow_instances ch WHERE ch.template_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.evidence_workflow_templates pa WHERE pa.id = ch.template_id)) AS orphan_rows,
       EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conname = 'evidence_workflow_instances_template_id_fkey') AS already_present
UNION ALL
SELECT 'Q2' AS q, 'evidence_workflow_step_instances_completed_by_user_id_fkey' AS fk, (SELECT count(*) FROM public.evidence_workflow_step_instances ch WHERE ch.completed_by_user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.users pa WHERE pa.id = ch.completed_by_user_id)) AS orphan_rows,
       EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conname = 'evidence_workflow_step_instances_completed_by_user_id_fkey') AS already_present
UNION ALL
SELECT 'Q2' AS q, 'evidence_workflow_step_instances_mapped_evidence_id_fkey' AS fk, (SELECT count(*) FROM public.evidence_workflow_step_instances ch WHERE ch.mapped_evidence_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.evidence pa WHERE pa.id = ch.mapped_evidence_id)) AS orphan_rows,
       EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conname = 'evidence_workflow_step_instances_mapped_evidence_id_fkey') AS already_present
UNION ALL
SELECT 'Q2' AS q, 'evidence_workflow_step_instances_workflow_instance_id_fkey' AS fk, (SELECT count(*) FROM public.evidence_workflow_step_instances ch WHERE ch.workflow_instance_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.evidence_workflow_instances pa WHERE pa.id = ch.workflow_instance_id)) AS orphan_rows,
       EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conname = 'evidence_workflow_step_instances_workflow_instance_id_fkey') AS already_present
UNION ALL
SELECT 'Q2' AS q, 'evidence_workflow_visibility_decisions_evidence_id_fkey' AS fk, (SELECT count(*) FROM public.evidence_workflow_visibility_decisions ch WHERE ch.evidence_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.evidence pa WHERE pa.id = ch.evidence_id)) AS orphan_rows,
       EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conname = 'evidence_workflow_visibility_decisions_evidence_id_fkey') AS already_present
UNION ALL
SELECT 'Q2' AS q, 'evidence_workflow_visibility_decisions_workflow_instance_i_fkey' AS fk, (SELECT count(*) FROM public.evidence_workflow_visibility_decisions ch WHERE ch.workflow_instance_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.evidence_workflow_instances pa WHERE pa.id = ch.workflow_instance_id)) AS orphan_rows,
       EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conname = 'evidence_workflow_visibility_decisions_workflow_instance_i_fkey') AS already_present
UNION ALL
SELECT 'Q2' AS q, 'notification_deliveries_evidence_request_id_fkey' AS fk, (SELECT count(*) FROM public.notification_deliveries ch WHERE ch.evidence_request_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.evidence_requests pa WHERE pa.id = ch.evidence_request_id)) AS orphan_rows,
       EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conname = 'notification_deliveries_evidence_request_id_fkey') AS already_present
UNION ALL
SELECT 'Q2' AS q, 'notification_deliveries_initiated_by_user_id_fkey' AS fk, (SELECT count(*) FROM public.notification_deliveries ch WHERE ch.initiated_by_user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.users pa WHERE pa.id = ch.initiated_by_user_id)) AS orphan_rows,
       EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conname = 'notification_deliveries_initiated_by_user_id_fkey') AS already_present
UNION ALL
SELECT 'Q2' AS q, 'notification_deliveries_recipient_user_id_fkey' AS fk, (SELECT count(*) FROM public.notification_deliveries ch WHERE ch.recipient_user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.users pa WHERE pa.id = ch.recipient_user_id)) AS orphan_rows,
       EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conname = 'notification_deliveries_recipient_user_id_fkey') AS already_present
UNION ALL
SELECT 'Q2' AS q, 'upload_sessions_evidence_id_fkey' AS fk, (SELECT count(*) FROM public.upload_sessions ch WHERE ch.evidence_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.evidence pa WHERE pa.id = ch.evidence_id)) AS orphan_rows,
       EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conname = 'upload_sessions_evidence_id_fkey') AS already_present;

-- Q3. Duplicate key groups per unique index 20281207080400..080430 creates. Any non-zero:
--     HOLD that migration file (it would refuse and change nothing) and send the count.
SELECT 'Q3' AS q, 'discussion_participants_thread_user_unique' AS unique_index, (SELECT count(*) FROM (SELECT 1 FROM public.discussion_participants WHERE thread_id IS NOT NULL AND user_id IS NOT NULL GROUP BY thread_id, user_id HAVING count(*) > 1) d) AS duplicate_groups,
       to_regclass('public.discussion_participants_thread_user_unique') IS NOT NULL AS already_present
UNION ALL
SELECT 'Q3' AS q, 'discussion_participants_thread_session_unique' AS unique_index, (SELECT count(*) FROM (SELECT 1 FROM public.discussion_participants WHERE thread_id IS NOT NULL AND intake_session_id IS NOT NULL GROUP BY thread_id, intake_session_id HAVING count(*) > 1) d) AS duplicate_groups,
       to_regclass('public.discussion_participants_thread_session_unique') IS NOT NULL AS already_present
UNION ALL
SELECT 'Q3' AS q, 'evidence_semantic_chunks_ev_chunk_unique' AS unique_index, (SELECT count(*) FROM (SELECT 1 FROM public.evidence_semantic_chunks WHERE evidence_id IS NOT NULL AND chunk_index IS NOT NULL GROUP BY evidence_id, chunk_index HAVING count(*) > 1) d) AS duplicate_groups,
       to_regclass('public.evidence_semantic_chunks_ev_chunk_unique') IS NOT NULL AS already_present
UNION ALL
SELECT 'Q3' AS q, 'evidence_similarities_pair_kind_unique' AS unique_index, (SELECT count(*) FROM (SELECT 1 FROM public.evidence_similarities WHERE source_evidence_id IS NOT NULL AND target_evidence_id IS NOT NULL AND kind IS NOT NULL GROUP BY source_evidence_id, target_evidence_id, kind HAVING count(*) > 1) d) AS duplicate_groups,
       to_regclass('public.evidence_similarities_pair_kind_unique') IS NOT NULL AS already_present
UNION ALL
SELECT 'Q3' AS q, 'evidence_workflow_instance_evidence_uk' AS unique_index, (SELECT count(*) FROM (SELECT 1 FROM public.evidence_workflow_instance_evidence WHERE workflow_instance_id IS NOT NULL AND evidence_id IS NOT NULL GROUP BY workflow_instance_id, evidence_id HAVING count(*) > 1) d) AS duplicate_groups,
       to_regclass('public.evidence_workflow_instance_evidence_uk') IS NOT NULL AS already_present
UNION ALL
SELECT 'Q3' AS q, 'evidence_workflow_step_instances_workflow_step_uk' AS unique_index, (SELECT count(*) FROM (SELECT 1 FROM public.evidence_workflow_step_instances WHERE workflow_instance_id IS NOT NULL AND step_key IS NOT NULL GROUP BY workflow_instance_id, step_key HAVING count(*) > 1) d) AS duplicate_groups,
       to_regclass('public.evidence_workflow_step_instances_workflow_step_uk') IS NOT NULL AS already_present
UNION ALL
SELECT 'Q3' AS q, 'evidence_workflow_visibility_decisions_uk' AS unique_index, (SELECT count(*) FROM (SELECT 1 FROM public.evidence_workflow_visibility_decisions WHERE workflow_instance_id IS NOT NULL AND evidence_id IS NOT NULL AND field_key IS NOT NULL GROUP BY workflow_instance_id, evidence_id, field_key HAVING count(*) > 1) d) AS duplicate_groups,
       to_regclass('public.evidence_workflow_visibility_decisions_uk') IS NOT NULL AS already_present;

-- Q4. Shape preconditions (catalog only). Expected on 2026-12-06: the seven columns NOT NULL with no
--     default; both ids without default; the three incident columns varchar(120).
SELECT 'Q4' AS q, table_name, column_name, is_nullable, column_default IS NOT NULL AS has_default, data_type, character_maximum_length
FROM information_schema.columns
WHERE table_schema = 'public' AND (table_name, column_name) IN (
  ('evidence_saved_views','userId'),('evidence_saved_views','teamId'),('evidence_saved_views','filtersJson'),
  ('discussion_mentions','user_id'),('evidence_semantic_chunks','text'),('reviewer_ops_reminders','reminder_type'),
  ('integration_webhook_endpoints','secret_hash'),('evidence_saved_views','id'),('reviewer_ops_reminders','id'),
  ('operational_incidents','request_id'),('operational_incidents','trace_id'),('operational_incidents','related_job_id'),
  ('evidence_saved_views','owner_user_id'),('discussion_mentions','mentioned_user_id'),('evidence_semantic_chunks','chunk_text'),
  ('reviewer_ops_reminders','kind'),('integration_webhook_endpoints','secret_ciphertext'))
ORDER BY 2, 3;

-- Q5. Size of every table that gets an index (decides whether an operator pre-builds any index
--     CONCURRENTLY under the same name before the release; the migration then skips it).
SELECT 'Q5' AS q, c.relname AS table_name, c.reltuples::bigint AS est_rows, pg_size_pretty(pg_total_relation_size(c.oid)) AS total_size
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relname IN ('discussion_messages','discussion_participants','discussion_threads','discussion_mentions',
  'evidence_ai_categorizations','evidence_annotations','evidence_legal_notes','evidence_reviewer_comments','evidence_saved_views',
  'evidence_entities','evidence_extracted_texts','evidence_intelligence_jobs','evidence_semantic_chunks','evidence_similarities',
  'evidence_search_documents','saved_search_views','evidence_workflow_instances','evidence_workflow_step_instances',
  'evidence_workflow_visibility_decisions','evidence_workflow_instance_evidence','notification_deliveries','operational_incidents',
  'upload_sessions','evidence_legal_holds')
ORDER BY c.reltuples DESC;

-- Q6. Did the insert-blocked tables ever receive rows? (counts only)
SELECT 'Q6' AS q, 'evidence_saved_views' AS t, count(*) AS rows FROM public.evidence_saved_views
UNION ALL SELECT 'Q6', 'discussion_mentions', count(*) FROM public.discussion_mentions
UNION ALL SELECT 'Q6', 'discussion_participants', count(*) FROM public.discussion_participants
UNION ALL SELECT 'Q6', 'discussion_threads', count(*) FROM public.discussion_threads
UNION ALL SELECT 'Q6', 'evidence_semantic_chunks', count(*) FROM public.evidence_semantic_chunks
UNION ALL SELECT 'Q6', 'reviewer_ops_reminders', count(*) FROM public.reviewer_ops_reminders
UNION ALL SELECT 'Q6', 'integration_webhook_endpoints', count(*) FROM public.integration_webhook_endpoints
UNION ALL SELECT 'Q6', 'evidence_workflow_instances', count(*) FROM public.evidence_workflow_instances
UNION ALL SELECT 'Q6', 'evidence_workflow_step_instances', count(*) FROM public.evidence_workflow_step_instances
UNION ALL SELECT 'Q6', 'evidence_workflow_instance_evidence', count(*) FROM public.evidence_workflow_instance_evidence
UNION ALL SELECT 'Q6', 'evidence_workflow_visibility_decisions', count(*) FROM public.evidence_workflow_visibility_decisions;

-- Q7. Indexes whose NAME is taken by a different definition (renamed "<name>_legacy" by W8). Before W8: 10 rows, each over a legacy column; after W8: 20 (canonical + _legacy).
SELECT 'Q7' AS q, tablename, indexname, regexp_replace(indexdef, '^CREATE (UNIQUE )?INDEX \S+ ON ', '') AS current_def
FROM pg_indexes WHERE schemaname = 'public' AND indexname IN (
  'discussion_messages_thread_created_idx','discussion_threads_team_status_updated_idx','evidence_search_documents_searchable_text_trgm_idx',
  'saved_search_views_team_visibility_idx','evidence_workflow_instances_team_status_idx','evidence_workflow_step_instances_workflow_status_idx',
  'evidence_workflow_visibility_decisions_evidence_idx','evidence_workflow_visibility_decisions_workflow_idx',
  'operational_incidents_team_severity_idx','operational_incidents_team_status_idx')
   OR (schemaname = 'public' AND indexname LIKE '%\_legacy' ESCAPE '\')
ORDER BY 2, 3;

-- Q8. Production-only legacy tables (W8 keeps them): rows per table, for the later contract decision.
SELECT 'Q8' AS q, 'EvidenceAiCategorization' AS t, count(*) AS rows FROM public."EvidenceAiCategorization"
UNION ALL SELECT 'Q8', 'EvidenceAnnotation', count(*) FROM public."EvidenceAnnotation"
UNION ALL SELECT 'Q8', 'EvidenceLegalNote', count(*) FROM public."EvidenceLegalNote"
UNION ALL SELECT 'Q8', 'EvidenceReviewerComment', count(*) FROM public."EvidenceReviewerComment"
UNION ALL SELECT 'Q8', 'EvidenceSavedView', count(*) FROM public."EvidenceSavedView"
UNION ALL SELECT 'Q8', 'audit_logs', count(*) FROM public.audit_logs
UNION ALL SELECT 'Q8', 'communication_events', count(*) FROM public.communication_events
UNION ALL SELECT 'Q8', 'evidence_verification_records', count(*) FROM public.evidence_verification_records
UNION ALL SELECT 'Q8', 'evidence_workflow_step_templates', count(*) FROM public.evidence_workflow_step_templates
UNION ALL SELECT 'Q8', 'notification_preferences', count(*) FROM public.notification_preferences
UNION ALL SELECT 'Q8', 'verification_package_validation_findings', count(*) FROM public.verification_package_validation_findings
UNION ALL SELECT 'Q8', 'webhook_events', count(*) FROM public.webhook_events
UNION ALL SELECT 'Q8', 'webhooks', count(*) FROM public.webhooks;

-- Q9. Production-only columns from the lost marker migrations: how many rows carry a value (counts only).
SELECT 'Q9' AS q,
  (SELECT count(*) FROM public.evidence WHERE tsa_retry_attempts > 0) AS evidence_tsa_retry_attempts_gt0,
  (SELECT count(*) FROM public.evidence WHERE contributor_identity_snapshot IS NOT NULL) AS evidence_contributor_identity_snapshot_set,
  (SELECT count(*) FROM public.evidence WHERE ots_verified_at_utc IS NOT NULL) AS evidence_ots_verified_at_set,
  (SELECT count(*) FROM public.verification_packages WHERE package_hash IS NOT NULL OR validation_status IS NOT NULL) AS packages_hash_or_status_set,
  (SELECT count(*) FROM public.reports WHERE report_claims_package_verified) AS reports_claims_package_verified_true;

-- Q10. Baseline: foreign keys already NOT VALID in production (expected 0 before W8).
SELECT 'Q10' AS q, count(*) AS not_valid_foreign_keys FROM pg_constraint WHERE contype = 'f' AND NOT convalidated
  AND connamespace = 'public'::regnamespace;
ROLLBACK;
