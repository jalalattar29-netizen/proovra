/**
 * Phase 20 — Lightweight in-process metrics foundation.
 *
 * A counter + gauge registry that the rest of the API can use without
 * pulling in a vendor SDK. Designed to be drained later by Prometheus,
 * Datadog, or Sentry; for now we expose a JSON snapshot via
 * `/v1/ops/metrics` (auth-gated).
 *
 * Hard invariants:
 *   - Counters are monotonic — `bump()` increments, never decrements.
 *   - Gauges are last-write-wins — `setGauge()` overrides.
 *   - Counter / gauge names are STABLE strings (the catalog below).
 *     Ad-hoc names from request input are NEVER accepted — that would
 *     allow a caller to balloon the registry.
 *   - Snapshot is bounded (the catalog is finite) so the JSON cannot
 *     grow unbounded.
 *   - No PII, no secrets, no per-team values — everything is global.
 *     Per-team operational counts live in the SecurityEvent / audit
 *     tables.
 */

// -----------------------------------------------------------------------------
// Catalog — adding a name requires a code change (deliberate).
// -----------------------------------------------------------------------------

export const COUNTER_NAMES = [
  "security_event_emit_failed",
  "security_event_emit_dropped_unknown_type",
  // OPS-13 Phase 3 — a WARNING+ SecurityEvent whose type the bridge has no
  // classification for. Persisted to the security log; NO tenant condition is
  // written. This counter (and a bounded log line) is the platform signal.
  "security_event_unclassified_total",
  // A classified tenant condition whose event carried no workspace. It would
  // have been an invisible LEGACY_UNSCOPED row; it is counted instead.
  "security_event_condition_without_workspace_total",
  "step_up_started",
  "step_up_approved",
  "step_up_denied",
  "step_up_required_blocked",
  "high_risk_action_blocked",
  "communication_message_failed",
  "communication_message_sent",
  "communication_message_cancelled",
  "communication_recipient_opted_out",
  "verification_started",
  "verification_check_succeeded",
  "verification_check_failed",
  "session_revoked",
  "all_sessions_revoked",
  "session_revocation_check_failed",
  "trusted_device_added",
  "trusted_device_revoked",
  "webhook_invalid_signature",
  "webhook_delivery_failed",
  "webhook_delivery_succeeded",
  "api_key_auth_failed",
  "api_key_ip_denied",
  "notification_failed",
  "notification_sent",
  "notification_skipped",
  "review_sla_overdue",
  "intelligence_job_failed",
  "intelligence_job_stuck",
  "upload_stalled",
  "upload_abandoned",
  "permission_denied",
  "production_config_violation",
  // Phase 21 — observability + incident counters. Operator-visible
  // signals for the /ops UI; bumped from the incident service,
  // alert provider, webhook handlers, and the request lifecycle.
  "operational_incident_opened",
  // ADM-013 PHASE 4 — the loser of a create race. Two evaluators observing one
  // condition in the same moment both miss the dedupe read and both create; the
  // unique index refuses one, and that one recovers onto the winner row rather
  // than dropping the observation. A non-zero rate here is normal under
  // concurrent evaluation and is not a fault. A rate that TRACKS
  // operational_incident_opened means the dedupe read is not finding rows it
  // should, which is.
  "operational_incident_create_raced",
  "operational_incident_increment",
  // A STATE source re-checked an unresolved condition: refreshed, not counted.
  "operational_incident_reobserved",
  "operations_condition_source_normalized",
  "operations_condition_source_refused",
  // A reopen is not an increment, and the metric must not say it is: the
  // whole point of the correction is that the two are different events.
  "operational_incident_reopened",
  "operational_incident_acknowledged",
  "operational_incident_resolved",
  "operational_incident_suppressed",
  // Phase 32.8C control plane — incident assignment lifecycle.
  "operational_incident_assigned",
  // A condition whose source no registry entry claims. It should be zero in
  // production — the emitter-totality gate refuses a build that would raise
  // it — so any value at all names a source somebody shipped unregistered.
  "operational_incident_unregistered_source",
  // Operations remediation — one bump per ACCEPTED request. Deliberately not
  // per completion: this module cannot know whether the queued job succeeded,
  // and a counter that implied it could would be the same false-completion
  // the executor exists to avoid.
  "operations_remediation_queued_total",
  "alert_sent",
  "alert_suppressed_rate_limit",
  "alert_provider_failed",
  "request_5xx",
  "request_4xx",
  "request_unhandled_error",
  "observability_provider_init",
  "observability_provider_capture",
  "jobs_started_total",
  "jobs_failed_total",
  "jobs_retry_exhausted_total",
  "webhook_received_total",
  "webhook_invalid_signature_total",
  "webhook_processing_failed_total",
  "webhook_processed_total",
  // Phase 22 — Evidence Workflow Engine counters. Bumped from
  // engine + route layer; surfaced via /v1/ops/metrics.
  "workflows_created_total",
  "workflows_submitted_total",
  "workflows_approved_total",
  "workflows_blocked_total",
  "workflow_step_waived_total",
  "workflow_step_satisfied_total",
  "workflow_intake_abuse_total",
  "workflow_export_blocked_total",
  "workflow_transition_invalid_total",
  // Phase 24 — search + discovery counters.
  "search_executed_total",
  "search_indexing_succeeded_total",
  "search_indexing_failed_total",
  "search_governance_filtered_total",
  "search_visibility_filtered_total",
  "search_saved_view_created_total",
  "search_relationship_created_total",
  // Phase 24-J — discovery audit + async indexing + OCR/transcript
  // foundations.
  "search_audit_log_written_total",
  "search_audit_log_write_failed_total",
  "search_audit_log_read_failed_total",
  "search_indexing_enqueued_total",
  "search_indexing_enqueue_failed_total",
  "search_indexing_started_total",
  "search_indexing_lag_seconds",
  "search_indexing_backlog",
  "search_ocr_text_recorded_total",
  "search_ocr_text_indexed_total",
  "search_ocr_unindexed_rows",
  "search_transcript_segment_recorded_total",
  "search_transcript_segment_indexed_total",
  "search_transcript_unindexed_rows",
  "search_fail_closed_engaged_total",
  "search_result_returned_total",
  // Phase 25 — reviewer operations intelligence + worker rebuild
  // observability.
  "reviewer_priority_computed_total",
  "reviewer_assignment_suggested_total",
  "reviewer_assignment_ineligible_total",
  "reviewer_stuck_workflow_detected_total",
  "reviewer_escalation_storm_detected_total",
  "reviewer_workload_pressure_total",
  // Phase 26 — centralized authorize() helper.
  "authorize_allowed_total",
  "authorize_denied_total",
  "authorize_failed_closed_total",
  // Phase 30 — resumable multipart upload session lifecycle.
  "upload_session_created_total",
  "upload_session_resumed_total",
  "upload_session_completed_total",
  "upload_session_aborted_total",
  "upload_session_expired_total",
  "upload_session_create_failed_total",
  "upload_session_reap_failed_total",
  "upload_session_idempotent_reuse_total",
  "upload_part_marked_uploaded_total",
  "upload_part_verified_total",
  "upload_hash_mismatch_total",
  // Phase 30.6 — route-level counters for the resumable upload REST
  // surface (both authenticated-web + API-key paths). The Phase 30
  // service-layer counters above bump per-service-call; these bump
  // per-route-invocation so we can distinguish e.g. "REST surface saw
  // a session-create attempt" from "service created a row" (matters
  // when idempotent reuse collapses a fresh POST onto an existing row).
  "upload_session_route_created_total",
  "upload_session_route_completed_total",
  // Phase 30.7 — custody-safe finalize gate. Counts evaluations of
  // the gate at evidence-finalize time: `no_session` is the legacy
  // single-shot path (gate doesn't apply); `allowed`/`denied` are
  // resumable-session paths.
  "upload_session_finalize_gate_no_session_total",
  "upload_session_finalize_gate_allowed_total",
  "upload_session_finalize_gate_denied_total",
  "upload_session_finalize_gate_failed_total",
  // Phase 30.8 — S3 native multipart lifecycle counters.
  // `initiated`/`completed`/`aborted` are success counts; the rest
  // are explicit failure surfaces so SRE can distinguish "we asked
  // S3 nicely and it said no" from "the routes are working but the
  // bucket is misconfigured".
  "multipart_initiated_total",
  "multipart_initiated_failed_total",
  "multipart_presign_part_total",
  "multipart_part_marked_uploaded_total",
  "multipart_part_verified_total",
  "multipart_completed_total",
  "multipart_bridge_refused_total",
  "multipart_aborted_total",
  "multipart_abort_failed_total",
  "multipart_complete_failed_total",
  "multipart_head_failed_total",
  "multipart_verify_failed_total",
  "multipart_part_settle_failed_total",
  // ET-UPL-05 — a completed multipart object of another size than declared.
  "multipart_size_mismatch_total",
  // ET-INT-13 — an intake submission finalized, then its SUBMITTED transition failed.
  "external_intake_post_finalize_transition_failed_total",
  "multipart_stale_cleanup_total",
  // Phase 30.9 — client-side upload operations telemetry. The
  // orchestrator (apps/web/lib/uploads/multipart-uploader.ts) drives
  // these via beacon-style POSTs to /v1/ops/metrics in a follow-up
  // batch; for now they're catalog-registered so the metrics-snapshot
  // endpoint can surface zeros consistently.
  "upload_resume_total",
  "upload_pause_total",
  "upload_cancel_total",
  "upload_retry_total",
  "upload_chunk_retry_total",
  "upload_recovery_total",
  "offline_draft_created_total",
  "offline_draft_recovered_total",
  "offline_draft_conflict_total",
  "background_sync_retry_total",
  "background_sync_failed_total",
  // Phase 30.11 — Mixed-material finalize gate counters. Bumped by
  // the strengthened ALL-sessions gate so SRE can distinguish:
  //   - `allowed`: every session COMPLETED + every part VERIFIED
  //   - `blocked`: at least one session blocking finalize
  // Plus capture-side selection counters (bumped from the browser
  // via /v1/ops/upload-telemetry when the resumable flag is on).
  "mixed_material_finalize_allowed_total",
  "mixed_material_finalize_blocked_total",
  "capture_resumable_selected_total",
  "capture_resumable_completed_total",
  "capture_resumable_failed_total",
  "capture_resumable_recovered_total",
  // Phase 30.12 registered two unified-manifest counters here (materials
  // and mixed-evidence), bumped by the unified
  // material manifest resolver. LEGACY-003 (2026-08-15) removed that
  // resolver as an unreachable module, leaving these two as the only
  // catalog entries with no bumper anywhere in the tree. A registered
  // counter that can only ever report zero is worse than an absent one:
  // it reads as "no mixed-evidence uploads occurred" rather than "nothing
  // measures this". They are unregistered rather than left at a
  // permanent zero. Nothing else referenced them — no dashboard, no
  // route, no doc.
  // Phase 31 — Media intelligence advisory layer. The 6 counters
  // below carry the brief's full media-intelligence catalog. The
  // graph / timeline / derived-asset / lineage / similarity
  // counters are reserved for the future phases that implement
  // those subsystems; we only register the ones the deterministic
  // analyzer + read API actually bump today.
  "media_intelligence_job_started_total",
  "media_intelligence_job_completed_total",
  "media_intelligence_job_failed_total",
  "media_signal_created_total",
  // Reserved for future async workers (derived assets, duplicates,
  // lineage). Registering the names now keeps the metrics snapshot
  // stable as those subsystems land.
  "derived_asset_created_total",
  "duplicate_candidate_created_total",
  "lineage_candidate_created_total",
  // Phase 32 placeholders — the graph subsystem is deferred. The
  // names are registered so SRE dashboards can pin their tile
  // contracts today and the values surface as zeros until the
  // graph code ships.
  "graph_edge_created_total",
  "graph_edge_removed_total",
  "graph_query_total",
  "graph_query_denied_total",
  "timeline_query_total",
  // Phase Repair (Problem 13) — bumped when buildInvestigationTimeline's
  // raw projection throws. Operators can correlate spikes here with the
  // `investigation_timeline.query_failed` log line + the
  // `timeline_query_failed` warning surfaced by investigation
  // diagnostics. NEVER bumped on TRUE_EMPTY workspaces.
  "timeline_query_failed_total",
  // Phase 31.5 / 32 newly-active counters. The catalog above
  // included these as reserved entries; this phase brings them
  // live (analyzer bumps + graph builder bumps).
  "media_signal_acknowledged_total",
  "derived_asset_failed_total",
  "graph_node_created_total",
  "graph_reconcile_started_total",
  "graph_reconcile_completed_total",
  "graph_reconcile_failed_total",
  // PA-02 (2026-09-30) — the tombstone sweeps and reconcile stages used to
  // fail inside a bare catch. A node marked stale is counted; a sweep or a
  // stage the database refused is counted separately, so "nothing was stale"
  // and "the sweep could not run" are different readings.
  "graph_node_tombstoned_total",
  "graph_tombstone_sweep_failed_total",
  "graph_reconcile_stage_failed_total",
  // PA-01 (2026-09-30) — the rate limiter lost its shared store. Transitions
  // into unavailability, and requests a GLOBAL bound refused because no
  // trustworthy count could be established.
  "rate_limit_store_unavailable_total",
  "rate_limit_refused_store_unavailable_total",
  // WS-REL (PRO-S1-01 / PRO-N1-11 / PRO-O1-02) — anonymous refusals and
  // coalesced public views that are counted and logged instead of appended to
  // the platform audit chain; and appends refused at the chain-lock bound.
  "auth_anonymous_outcome_logged_total",
  "analytics_rejection_security_event_suppressed_total",
  "public_verify_view_audit_coalesced_total",
  "audit_chain_lock_busy_total",
  "custody_access_event_coalesced_total",
  // PA-03 (2026-09-30) — a governance policy audit row that could not be
  // written. Evaluation audits do not fail the request they describe, so a
  // lost row is counted here instead of vanishing in a catch.
  "governance_policy_audit_write_failed_total",
  // CAP-6 / CAP-7 — every resolution through the legacy contract fallback.
  "enterprise_contract_legacy_fallback_total",
  // CAP-8 — routine ALLOW evaluations coalesced into the window's first row.
  "governance_policy_evaluation_audit_coalesced_total",
  // A governance policy evaluation that could not read its effective policy
  // set (or a rule's decision input) and was REFUSED rather than allowed.
  "governance_policy_evaluation_unavailable_total",
  // Finalize-time Object Lock retention that S3 refused (AccessDenied) and a
  // HEAD of the version did not confirm — recorded as not locked.
  "evidence_retention_unconfirmed_total",
  // Phase 31.6 — Async media intelligence orchestration counters.
  // `enqueue_*` fires from the API producer (route-side); `processor_*`
  // fires from the worker consumer. `dlq_total` is bumped when an
  // attempt exhausts retries. `run_dismissed_total` is the operator-
  // initiated terminal transition for a permanently failed run.
  "media_intelligence_enqueue_total",
  "media_intelligence_enqueue_failed_total",
  "media_intelligence_processor_started_total",
  "media_intelligence_processor_completed_total",
  "media_intelligence_processor_failed_total",
  "media_intelligence_processor_deferred_total",
  "media_intelligence_dlq_total",
  "media_intelligence_run_dismissed_total",
  // Phase 32.5 — Investigation graph query counters.
  "graph_search_executed_total",
  "graph_timeline_executed_total",
  "graph_case_subgraph_loaded_total",
  // Phase 31.18 — duplicate / similarity review + graph navigation
  // explorer + reviewer intelligence console counters.
  "graph_duplicate_list_total",
  "graph_duplicate_list_executed_total",
  "graph_seeds_executed_total",
  "reviewer_console_query_total",
  // Wave 2 Phase 6 — investigation enterprise actions counters
  // (bounded export endpoints + workspace MI refresh).
  "graph_export_generated_total",
  "graph_timeline_export_generated_total",
  "graph_duplicates_export_generated_total",
  "media_intelligence_refresh_requested_total",
  // Phase 31.20 — OCR / transcript indexing producer counters.
  "ocr_indexer_started_total",
  "ocr_indexer_completed_total",
  // Phase 31.20 — graph subsystem queue counter.
  //
  // ET-Q-07 (2026-09-30) — `graph_domain_sync_executed_total`,
  // `graph_timeline_sync_executed_total` and `graph_node_removed_total` were
  // removed from this catalog. Their only bump sites were `runDomainStaleSweep`
  // and `runTimelineSync`, reachable solely from two producerless queues, so
  // all three had read zero since they were added — a counter that cannot move
  // reads as "nothing to do" rather than "nothing runs".
  "graph_search_projection_executed_total",
  // Phase 31.13 — derived assets pipeline (image thumbnails this
  // phase; video frames + waveforms reserved for future ffmpeg
  // wiring). Dedicated `mi-derived-assets` BullMQ queue.
  "derived_assets_enqueue_total",
  // PHASE 12B Wave 2A — redaction derivative durable enqueue.
  "redaction_derivative_enqueue_total",
  "redaction_derivative_enqueue_failed_total",
  "redaction_derivative_reconciled_total",
  "derived_assets_enqueue_failed_total",
  "derived_assets_processor_started_total",
  "derived_assets_processor_completed_total",
  "derived_assets_processor_failed_total",
  "derived_assets_processor_unsupported_total",
  "derived_assets_dlq_total",
  // Phase 27/28 — external reviewer grant persistence + lifecycle.
  "external_review_invited_total",
  "external_review_accepted_total",
  "external_review_accessed_total",
  "external_review_revoked_total",
  "external_review_expired_total",
  "external_review_grant_issue_failed_total",
  "external_review_grant_lookup_denied_total",
  // PHASE 12 REMEDIATION §4.3 (2026-08-06) — a server-owned successor token
  // was minted and the predecessor atomically superseded. Counting this
  // separately from issuance lets operators see credential rotation volume
  // (resend / break-glass) apart from new invitations.
  "external_review_grant_token_rotated_total",
  // Phase 25.5 — assignment intelligence + reconciliation wiring.
  "reviewer_assignment_rank_computed_total",
  "reviewer_assignment_auto_blocked_total",
  "reviewer_assignment_overload_detected_total",
  "reviewer_assignment_imbalance_total",
  "reviewer_assignment_applied_total",
  "reviewer_reassignment_total",
  "reviewer_queue_pressure_total",
  "reviewer_stuck_workflow_escalated_total",
  "reviewer_escalation_reopened_total",
  "reviewer_operational_incident_created_total",
  "search_indexing_rebuild_started_total",
  "search_indexing_rebuild_succeeded_total",
  "search_indexing_rebuild_failed_total",
  "search_indexing_rebuild_skipped_total",
  "search_indexing_stale_documents_total",
  // Phase 25 — Reviewer Operations Intelligence + SLA engine.
  "reviewer_queue_viewed_total",
  "reviewer_assignment_created_total",
  "reviewer_reassigned_total",
  "reviewer_review_started_total",
  "reviewer_review_completed_total",
  "reviewer_review_paused_total",
  "reviewer_review_resumed_total",
  "reviewer_information_requested_total",
  "reviewer_review_approved_total",
  "reviewer_review_rejected_total",
  "reviewer_sla_due_soon_total",
  "reviewer_sla_breached_total",
  "reviewer_escalation_created_total",
  "reviewer_escalation_acknowledged_total",
  "reviewer_escalation_resolved_total",
  "reviewer_escalation_suppressed_total",
  "reviewer_escalation_duplicate_blocked_total",
  "reviewer_workload_computed_total",
  "reviewer_invalid_transition_blocked_total",
  "reviewer_reconcile_run_total",
  "reviewer_reconcile_failed_total",
  // Phase 25.5 — hardening counters.
  "reviewer_bulk_action_total",
  "reviewer_bulk_action_partial_total",
  "reviewer_step_up_required_total",
  "reviewer_step_up_satisfied_total",
  "reviewer_reminder_scheduled_total",
  "reviewer_reminder_duplicate_blocked_total",
  "reviewer_reminder_delivered_total",
  "reviewer_reminder_failed_total",
  "reviewer_inactivity_detected_total",
  "reviewer_reassignment_suggestion_total",
  "reviewer_saved_view_created_total",
  "reviewer_saved_view_deleted_total",
  "reviewer_sla_policy_updated_total",
  "reviewer_decision_projection_repaired_total",
  "reviewer_analytics_viewed_total",
  // Phase 26 — Enterprise identity governance.
  "sso_connection_created_total",
  "sso_connection_revoked_total",
  "sso_login_total",
  "sso_login_failure_total",
  "sso_jit_provisioned_total",
  "sso_jit_denied_total",
  "scim_token_created_total",
  "scim_token_revoked_total",
  "scim_sync_total",
  "scim_user_created_total",
  "scim_user_updated_total",
  "scim_user_reactivated_total",
  "scim_user_deactivated_total",
  "scim_invalid_token_total",
  // P0 remediation (2026-07-21) — unsafe existing-account link denials.
  "scim_account_link_denied_total",
  "rbac_permission_eval_total",
  "rbac_temporary_elevation_total",
  "rbac_explicit_deny_total",
  "session_revoked_admin_total",
  "session_inventory_viewed_total",
  "access_review_completed_total",
  "trusted_device_revoked_admin_total",
  // Phase 26.5 — Identity hardening.
  "session_heartbeat_total",
  "session_heartbeat_sampled_skip_total",
  "stale_session_total",
  "stale_session_swept_total",
  // Phase 3 (Enterprise Identity) — org session-timeout policy enforcement.
  "session_expired_by_policy_total",
  "session_timeout_policy_fail_open_total",
  "suspicious_session_total",
  "adaptive_step_up_total",
  "adaptive_block_total",
  "scim_group_sync_total",
  "scim_group_created_total",
  "scim_group_deleted_total",
  "scim_group_membership_total",
  "sso_callback_failure_total",
  "sso_callback_replay_total",
  "idp_outage_total",
  "idp_outage_cleared_total",
  "forced_reauth_total",
  "session_replay_detected_total",
  // Phase R8.2 — Real SAML SP.
  "saml_login_initiated_total",
  "saml_relay_state_invalid_total",
  "saml_login_succeeded_total",
  "saml_login_failure_total",
  "saml_jit_provisioned_total",
  "saml_jit_denied_total",
  // Phase R8.2.1 — Real IdP interoperability + SAML hardening.
  "saml_connection_test_total",
  "saml_connection_test_failure_total",
  "saml_certificate_rotation_total",
  "saml_attribute_mapping_failure_total",
  "saml_jit_policy_denied_total",
  // Phase R8.2.2 — Pilot readiness + compliance closure.
  "saml_cert_expiry_checked_total",
  "saml_cert_expiring_30d_total",
  "saml_cert_expiring_60d_total",
  "saml_cert_expiring_90d_total",
  "saml_idp_entity_id_stored_total",
  // Phase P1.1 — identity operations completion.
  "scim_drift_scan_started_total",
  "scim_drift_detected_total",
  "scim_reconciliation_executed_total",
  "scim_reconciliation_applied_total",
  "scim_sync_replay_total",
  "saml_mapping_previewed_total",
  "saml_mapping_update_total",
  "sso_health_checked_total",
  "sso_health_degraded_total",
  "identity_session_timeline_viewed_total",
  // Phase P2.1 — WORM export operations + reproducibility.
  "export_generation_total",
  "export_verification_total",
  "export_reproducibility_failure_total",
  "object_lock_status_checked_total",
  // Phase P2.3 — Queue operations + replay safety.
  "queue_replay_total",
  "queue_replay_forbidden_total",
  "queue_replay_safe_total",
  "queue_replay_step_up_total",
  "dlq_job_total",
  "worker_stalled_total",
  "worker_heartbeat_missing_total",
  // Phase P2.5 — DR validation.
  "backup_validation_total",
  "restore_validation_total",
  "restore_validation_failure_total",
  "recovery_report_generation_total",
  // Phase P3.1 — Signer governance + custody attestations.
  "signer_health_check_total",
  "signer_health_degraded_total",
  "signer_rotation_total",
  "signer_rotation_failure_total",
  "signer_signature_failure_total",
  "custody_attestation_signed_total",
  "custody_attestation_verified_total",
  "custody_attestation_verification_failure_total",
  "custody_attestation_backfill_total",
  // Phase O1.2 — observability coverage closure additions.
  "queue_retry_total",
  "queue_retry_failure_total",
  "queue_replay_duration_ms",
  "custody_attestation_sign_failure_total",
  "siu_export_generated_total",
  "siu_export_failed_total",
  "siu_export_download_total",
  "siu_export_upload_failure_total",
  "package_generation_total",
  // NOTE: `package_generation_failed_total` is declared lower down in
  // the Phase 32.6 block — listing it here as well silently became a
  // duplicate. The snapshot dedupes by key, so the catalog count drifts
  // from `Object.keys(snapshot).length`. Removed here; kept at the
  // canonical Phase 32.6 site.
  // NOTE: `export_generation_total` is declared above in the Phase P2.1
  // block. Same dedup issue — removed here.
  "export_generation_failed_total",
  "export_reproducibility_verify_total",
  "recovery_backup_validation_total",
  "recovery_restore_validation_total",
  "recovery_validation_failed_total",
  "siu_pii_revealed_total",
  // Phase P3.1.1 — Verification Package attestation closure.
  "package_attestations_included_total",
  "package_attestations_degraded_total",
  "package_attestations_missing_total",
  "signer_snapshot_included_total",
  "package_attestation_generation_failure_total",
  // Phase P2.0 — AWS Secrets Manager hydration / fallback.
  "secrets_fetch_success_total",
  "secrets_fetch_failure_total",
  "secrets_cache_refresh_total",
  // PHASE 12 CORRECTIVE PASS 3 §8 — the refresh loop stopped because the call
  // was UNAUTHORIZED. Distinct from a failure counter: this counts the calls
  // deliberately NOT made, which is the signal an operator needs to see.
  "secrets_refresh_suspended_total",
  "secrets_fallback_total",
  // Phase 26.75 — Identity runtime enforcement.
  "adaptive_auth_block_total",
  "adaptive_auth_reauth_total",
  "adaptive_auth_step_up_total",
  "adaptive_auth_allow_total",
  "runtime_risk_recompute_total",
  "runtime_risk_recompute_failed_total",
  "geo_lookup_total",
  "geo_lookup_cache_hit_total",
  "geo_lookup_failure_total",
  "geo_lookup_timeout_total",
  "quarantined_session_total",
  "quarantine_release_total",
  "privileged_session_high_risk_total",
  "privileged_session_blocked_total",
  "forced_reauth_runtime_total",
  "forced_reauth_cooldown_skipped_total",
  "high_risk_session_total",
  "runtime_incident_total",
  // A condition writer passed a message code whose params did not satisfy
  // its declared shape; the row was written without a code.
  "operations_condition_message_invalid_total",
  "emergency_org_revoke_total",
  "trusted_device_decay_total",
  "trusted_device_auto_invalidated_total",
  // Phase 27 — Retention + lifecycle.
  "retention_policy_created_total",
  "retention_policy_updated_total",
  "retention_policy_superseded_total",
  "retention_recomputed_total",
  // Phase G1 (B0.4) — bounded counters for retention inheritance
  // enforcement + tenancy observability. Each counter is bumped from
  // exactly one site (no high-cardinality labels).
  "retention_policy_inherited_total",
  "tenancy_resolution_failure_total",
  "tenancy_disagreement_total",
  "governance_inheritance_fallback_total",
  "governance_inheritance_error_total",
  "orphan_governance_object_total",
  "cross_org_resolution_blocked_total",
  "destruction_review_created_total",
  "destruction_review_approved_total",
  "destruction_review_denied_total",
  "destruction_review_deferred_total",
  "destruction_review_restored_total",
  "destruction_executed_total",
  "destruction_blocked_by_hold_total",
  "destruction_blocked_by_immutable_total",
  "export_blocked_by_lifecycle_total",
  "lifecycle_transition_total",
  "lifecycle_transition_blocked_total",
  "evidence_archived_total",
  "evidence_restored_total",
  // Phase 27.5 — Governance operationalization counters.
  "governance_reconciliation_runs_total",
  "governance_reconciliation_run_failed_total",
  "governance_reconciliation_run_partial_total",
  "governance_reconciliation_lock_contention_total",
  "retention_reconciliation_scanned_total",
  "retention_reconciliation_matched_total",
  "retention_reconciliation_review_created_total",
  "retention_reconciliation_extended_total",
  "destruction_orchestrator_planned_total",
  "destruction_orchestrator_executed_total",
  "destruction_orchestrator_failed_total",
  "destruction_orchestrator_rolled_back_total",
  "destruction_orchestrator_partial_failure_total",
  "immutable_storage_check_total",
  "immutable_storage_drift_total",
  "immutable_storage_check_failed_total",
  "governance_notification_emitted_total",
  "governance_notification_deduped_total",
  "governance_notification_throttled_total",
  "governance_notification_delivered_total",
  "governance_notification_delivery_failed_total",
  "governance_export_snapshot_created_total",
  "lifecycle_drift_detected_total",
  // Phase Y — Observability platform counters.
  "ots_upgrade_started_total",
  "ots_upgrade_succeeded_total",
  "ots_upgrade_failed_total",
  "ots_upgrade_pending_total",
  // (2026-10-13) The canonical OTS outcomes Operations watches: anchored,
  // calendar (transport) failures, proof-integrity failures and an exhausted
  // upgrade budget.
  "ots_anchored_total",
  "ots_calendar_failure_total",
  "ots_proof_integrity_failed_total",
  "ots_budget_exhausted_total",
  // CRYPTO-005 — a proof that missed its budget, stamped again.
  "ots_restamped_total",
  // Independent Bitcoin-chain verification outcomes (one per material change).
  "ots_chain_verified_total",
  "ots_chain_confirmations_pending_total",
  "ots_chain_verification_unavailable_total",
  "ots_chain_verification_failed_total",
  "ots_chain_reorged_total",
  // RELIABILITY CLOSURE (2026-09-09) — the never-attempted population. A
  // finalized record with NULL OTS columns had no counter, no condition and no
  // sweep, so a lost enqueue was invisible by construction.
  "ots_initialization_scanned_total",
  "ots_initialization_reconciled_total",
  "ots_pending_rescheduled_total",
  "platform_audit_chain_drift_detected_total",
  "platform_audit_append_failed_total",
  "worker_span_total",
  "worker_span_failed_total",
  "worker_heartbeat_total",
  "queue_job_enqueued_total",
  "queue_job_processed_total",
  "queue_job_failed_total",
  "queue_job_stalled_total",
  "queue_dlq_total",
  "observability_metrics_exporter_calls_total",
  "observability_alert_evaluations_total",
  "observability_sink_failures_total",
  // Operational seeding + E2E validation (staging / demo only — env-gated).
  "operational_seed_run_total",
  "operational_seed_created_reviews_total",
  "operational_seed_created_escalations_total",
  "operational_seed_created_incidents_total",
  "operational_seed_cleanup_total",
  "operational_e2e_validation_success_total",
  "operational_e2e_validation_failed_total",
  // Phase 28-D — Cross-system governance integration counters.
  "governance_snapshot_requested_total",
  "export_governance_blocked_total",
  "package_governance_blocked_total",
  "immutable_drift_block_total",
  "legal_hold_export_block_total",
  "retention_destruction_candidate_total",
  "external_review_access_blocked_total",
  "operational_timeline_loaded_total",
  // Phase 28-E — Fail-closed enforcement, external review, discovery.
  "package_generation_blocked_total",
  "export_generation_blocked_total",
  "external_review_access_granted_total",
  "external_review_access_revoked_total",
  "external_review_access_denied_total",
  "governance_ui_snapshot_loaded_total",
  "operational_timeline_rendered_total",
  "discovery_index_event_total",
  // Phase 28-F — Runtime readiness aggregator + empty-state instrumentation.
  "runtime_readiness_check_total",
  "runtime_readiness_degraded_total",
  "runtime_readiness_critical_total",
  "runtime_queue_health_check_total",
  "runtime_migration_drift_detected_total",
  "enterprise_empty_state_rendered_total",
  "governance_snapshot_ui_loaded_total",
  "operational_timeline_ui_loaded_total",
  // Phase 32.6 — observability cleanup. Bounded counters surfaced
  // on /metrics for SRE dashboards. Each counter has a single
  // canonical bump site; never bumped on user-input paths.
  "package_generation_started_total",
  "package_generation_completed_total",
  // Canonical site for `package_generation_failed_total`. The Phase
  // O1.2 block above used to re-list it; that duplicate has been
  // removed so the snapshot key-count matches COUNTER_NAMES.length.
  "package_generation_failed_total",
  // UC-LCH-002 — capture failures by acquisition channel (bumped through
  // bumpCaptureFailure in ./capture-failure-metrics.ts), the two manifest
  // validators and the extension OAuth refusals; the capture alert rules read them.
  "capture_failed_proovra_web_upload_total",
  "capture_failed_secure_intake_link_total",
  "capture_failed_proovra_mobile_app_total",
  "capture_failed_direct_web_capture_extension_total",
  "capture_failed_direct_screen_capture_android_total",
  "capture_failed_direct_screen_capture_android_continuous_total",
  "capture_failed_direct_screen_capture_ios_total",
  "capture_continuous_manifest_invalid_total",
  "capture_screen_manifest_invalid_total",
  "extension_oauth_failed_total",
  "package_generation_skipped_personal_workspace_total",
  "artifact_status_polled_total",
  "governance_schema_unavailable_total",
  "worker_readiness_warming_total",
  "worker_readiness_degraded_total",
  // Phase A0 — integrity hard-gate. Bumped by the worker each time
  // `rejectEvidenceIntegrity` flips an Evidence row to
  // FAILED_HASH_MISMATCH because the recomputed SHA-256 disagreed
  // with the value stored at completion. Used by operators to spot
  // repeated mismatch patterns and distinguish user error from
  // tampering. Not exposed on any public surface.
  "evidence_integrity_rejections_total",
  // Phase A3 — operational hardening counters. Bounded vocabulary;
  // each metric is documented inline so the analytics-vs-security
  // intent is explicit. NONE of these surface on any public route.
  //
  // Analytics endpoint abuse-resistance:
  "analytics_rejected_total",
  "analytics_rate_limited_total",
  "analytics_invalid_payload_total",
  // AI chat abuse-resistance:
  "ai_chat_rate_limited_total",
  "ai_chat_rejected_total",
  "ai_chat_timeout_total",
  // Webhook signature failures (bounded reason categories live on
  // the SecurityEvent details, not metric labels):
  "webhook_signature_failures_total",
  "webhook_replay_rejections_total",
  // Public verify custody-chain debounced VERIFY_VIEWED accounting:
  "public_verify_viewed_emitted_total",
  "public_verify_viewed_debounced_total",
  // Phase O-blockers / B-4 — custody-event append failures. Bumped by
  // `swallowCustodyAppendError` whenever a best-effort
  // `appendCustodyEvent(...)` promise rejects on a mutating route.
  // The mutating action still completes (custody append is
  // intentionally non-blocking on those routes), but the failure is
  // no longer silent: structured log + this counter + bounded
  // forensic detail for the SRE team.
  "custody_event_append_failed_total",
  // Phase 16 — semantic embed mi-embed queue producer telemetry.
  // Incremented from `services/api/src/queue/mi-embed-queue.ts` whenever
  // the API-side BullMQ producer fails to enqueue (Redis missing /
  // construct failure / add() rejection) or successfully enqueues a job.
  // Both counters are bounded and carry NO chunk text — just allow
  // SRE to monitor enqueue health and drift between API and worker.
  "semantic_embed_enqueue_failed_total",
  "semantic_embed_enqueued_total",
  // PHASE 12 — POINT 5: queue/worker integrity counters.
  //
  // These are the numbers an operator alerts on, and they are deliberately
  // ABOUT REFUSALS rather than about throughput. A payload carrying a tenant
  // id, a schema version nobody deployed, or a job name belonging to another
  // queue is not noise to be absorbed — it means something is writing to Redis
  // that should not be, and the only honest response is a counted, alertable
  // refusal. None of them carry a tenant, a payload or a value; they count
  // events, and the operator projection resolves the detail under
  // authorization.
  "queue_payload_rejected_total",
  "queue_schema_version_rejected_total",
  "queue_job_name_mismatch_total",
  "queue_workspace_mismatch_total",
  "queue_legacy_payload_total",
  // A pre-Point-5 job whose payload carried no durable authority reference —
  // counted separately from a malformed one, because it is not a bug: it was
  // legitimately produced before the durable row was mandatory. Non-zero here
  // means an operator has replay work waiting, not that something is broken.
  "queue_legacy_quarantined_total",
  "queue_stale_request_blocked_total",
  "queue_replay_noop_total",
  "queue_claim_lost_total",
  // Report/package generation authority.
  "report_generation_request_created_total",
  "report_generation_enqueue_total",
  "report_generation_enqueue_failed_total",
  // AUD-011 — an artifact download whose store did not answer, or refused us.
  "artifact_storage_unavailable_total",
  "artifact_storage_access_failed_total",
  "report_generation_reconciled_total",
  /*
   * COMMERCIAL CLOSURE (2026-09-08) — generation refused BEFORE a row exists
   * because the record's plan and funding do not include the output.
   *
   * Counted rather than silent because the number is a product signal, not an
   * error signal: a rise means surfaces are offering a generate action they
   * should not, and that is worth seeing without any incident being opened.
   */
  "report_generation_not_included_total",
  // 2026-10-20 — the output-producer guard refused a non-live record (archived,
  // trashed, destroyed, deleted, not sealed): an expected answer, not a failure.
  "report_generation_not_applicable_total",
  /*
   * EVIDENCE OUTPUT LIFECYCLE (2026-09-29) — a request refused because the
   * subscription state could not be read. Rising = billing reads are failing.
   */
  "report_generation_entitlement_unresolved_total",
  // Canonical transport client — one pair for every converged api producer.
  "canonical_enqueue_total",
  "canonical_enqueue_failed_total",
  /*
   * BILLING PAYMENT LIFECYCLE (2026-08-30) — one counter per PROVIDER FAILURE
   * KIND, because they are four different problems with four different
   * remedies and a single "provider errors" number hides which one is
   * happening:
   *
   *   unavailable        — an outage. Wait, and it resolves itself.
   *   reference_not_found— the provider never heard of what we stored. Waiting
   *                        cannot help; the customer needs the local exit.
   *   reference_invalid  — a stored reference no endpoint accepts, typically a
   *                        legacy row. Also unwaitable.
   *   authorization      — the provider refused US. An operator problem, and
   *                        the one that also opens an incident.
   */
  "billing_provider_unavailable_total",
  "billing_provider_reference_not_found_total",
  "billing_provider_reference_invalid_total",
  "billing_provider_authorization_failed_total",
  /** A customer removed an unresolved attempt from their active Billing view. */
  "billing_payment_abandoned_total",
  /** Provider proof arrived after a local abandonment and overrode it. */
  "billing_payment_abandoned_superseded_total",
  /*
   * A non-terminal Subscription row survives on an account the entitlement
   * authority says is FREE — the two authorities disagree.
   *
   * Counted rather than repaired: the Billing projection is a READ path, and
   * one that silently rewrote billing rows would be worse than the disagreement
   * it found. What it does instead is refuse to treat the stale row as a
   * subscription, so the customer is offered a checkout rather than a
   * period-end schedule they never paid for.
   */
  "billing_subscription_entitlement_mismatch_total",
  // Members audit LIFE-11 — the dedicated lifecycle tick: one per completed
  // tick, and one per closure processor that failed inside it.
  "lifecycle_tick_completed_total",
  "lifecycle_tick_processor_failed_total",
  // REPORT-004 — the periodic release of records whose first outputs the
  // workspace output policy held: one per record released, one per record the
  // sweep could not re-decide.
  "output_hold_released_total",
  "output_hold_sweep_failed_total",
] as const;
export type CounterName = (typeof COUNTER_NAMES)[number];

export const GAUGE_NAMES = [
  "communications_retry_scheduled",
  "communications_failed_24h",
  "notifications_retry_scheduled",
  "step_up_pending",
  "trusted_devices_active",
  "revoked_sessions_total",
  "open_access_reviews",
  "stalled_uploads",
  "intelligence_jobs_processing",
  // Phase 21 — incident + queue depth gauges.
  "operational_incidents_open",
  "operational_incidents_open_critical",
  "operational_incidents_open_high",
  "queue_backlog_count",
  "queue_oldest_pending_age_seconds",
  // Phase 24 — search indexing depth + lag.
  "search_documents_indexed",
  "search_documents_pending_reindex",
  "search_indexing_lag_seconds",
  // Phase 25 — Reviewer Operations dashboards.
  "reviewer_queue_backlog_total",
  "reviewer_queue_unassigned",
  "reviewer_queue_overdue",
  "reviewer_queue_due_soon",
  "reviewer_escalations_open",
  "reviewer_escalations_critical_open",
  "reviewer_workload_max_active",
  // Phase 26 — Identity governance dashboards.
  "active_sso_connections",
  "active_scim_tokens",
  "active_sessions_total",
  "active_sessions_high_privilege",
  "stale_trusted_devices",
  // Phase 26.5 — Identity hardening dashboards.
  "stale_session_backlog",
  "high_risk_sessions",
  "idp_in_outage",
  "scim_groups_active",
  "sso_callback_pending",
  // Phase 26.75 — Identity runtime dashboards.
  "quarantined_sessions_open",
  "privileged_sessions_aged",
  "geo_cache_size",
  "trusted_devices_decayed",
  // Phase 27 — Governance lifecycle dashboards.
  "evidence_pending_destruction",
  "active_legal_holds",
  "retention_policy_conflicts",
  "blocked_destruction_attempts",
  "governance_incidents_total",
  "export_governance_blocks",
  "lifecycle_pending_destruction",
  "lifecycle_on_hold",
  "lifecycle_retention_locked",
  "lifecycle_destroyed",
  // Phase 27.5 — Governance operationalization dashboards.
  "governance_reconciliation_runs_inflight",
  "destruction_executions_inflight",
  "immutable_storage_drift_open",
  "governance_notifications_pending",
  "governance_notifications_failed",
  "governance_overdue_reviews",
  // Phase Y — Observability platform gauges.
  "ots_upgrade_pending_inflight",
  "ots_upgrade_backlog",
  // (2026-10-13) PENDING proofs older than the Operations aging window.
  "ots_pending_beyond_sla",
  "audit_chain_last_drift_check_age_seconds",
  "worker_last_heartbeat_age_seconds",
  "queue_active_count",
  "queue_waiting_count",
  "queue_delayed_count",
  "queue_failed_count",
  "queue_completed_count",
  "queue_dlq_size",
  "observability_alerts_firing",
  "observability_alerts_firing_critical",
  // Phase 30.8 — multipart reaper telemetry.
  "multipart_stale_scanned",
  "multipart_stale_aborted",
  "multipart_stale_failed",
  // Phase 31.6 — Media intelligence async orchestration dashboards.
  // Surfaced by the runtime readiness aggregator + /ops dashboards
  // so SRE can pin "queue depth" and "oldest pending" tiles on the
  // same surface as the Phase Y queue gauges.
  "media_intelligence_runs_pending",
  "media_intelligence_runs_processing",
  "media_intelligence_runs_failed",
  "media_intelligence_oldest_pending_age_seconds",
  "media_intelligence_queue_depth",
  // Phase 31.13 — derived assets pipeline.
  "derived_assets_pending",
  "derived_assets_processing",
  "derived_assets_failed",
  "derived_assets_completed",
  "derived_assets_unsupported",
  "derived_assets_oldest_pending_age_seconds",
  // REPORT-004 — held first outputs: how many, how many past the staleness
  // threshold, and the oldest hold's age.
  "output_holds_active",
  "output_holds_stale",
  "output_hold_oldest_age_seconds",
] as const;
export type GaugeName = (typeof GAUGE_NAMES)[number];

const VALID_COUNTERS = new Set<string>(COUNTER_NAMES);
const VALID_GAUGES = new Set<string>(GAUGE_NAMES);

// -----------------------------------------------------------------------------
// Registry
// -----------------------------------------------------------------------------

const counters = new Map<CounterName, number>();
const gauges = new Map<GaugeName, number>();
const startedAtMs = Date.now();

export function bump(name: CounterName, by = 1): void {
  if (!VALID_COUNTERS.has(name)) return;
  if (!Number.isFinite(by) || by <= 0) return;
  const current = counters.get(name) ?? 0;
  counters.set(name, current + by);
}

export function setGauge(name: GaugeName, value: number): void {
  if (!VALID_GAUGES.has(name)) return;
  if (!Number.isFinite(value) || value < 0) return;
  gauges.set(name, Math.floor(value));
}

export function readCounter(name: CounterName): number {
  return counters.get(name) ?? 0;
}

export function readGauge(name: GaugeName): number {
  return gauges.get(name) ?? 0;
}

export type MetricsSnapshot = {
  uptimeSeconds: number;
  counters: Record<string, number>;
  gauges: Record<string, number>;
};

export function snapshotMetrics(): MetricsSnapshot {
  const out: MetricsSnapshot = {
    uptimeSeconds: Math.floor((Date.now() - startedAtMs) / 1000),
    counters: {},
    gauges: {},
  };
  for (const name of COUNTER_NAMES) {
    out.counters[name] = counters.get(name) ?? 0;
  }
  for (const name of GAUGE_NAMES) {
    out.gauges[name] = gauges.get(name) ?? 0;
  }
  return out;
}

/**
 * Test-only — clears the registry. Production paths must never call
 * this; it would lose every counter recorded since startup.
 */
export function __resetMetricsForTests(): void {
  counters.clear();
  gauges.clear();
}

// -----------------------------------------------------------------------------
// Phase Y — Prometheus exposition
//
// Renders the in-process registry to the Prometheus text format. Pure
// projection over the registry — no side effects, safe to call on
// every scrape. Counters are emitted as `counter`, gauges as `gauge`.
// Includes a process `uptime_seconds` gauge so operators can confirm
// the api was alive at scrape time even when every catalog metric is
// still at zero (fresh start).
// -----------------------------------------------------------------------------

import {
  formatPrometheusExposition,
  type PromMetric,
} from "@proovra/shared";
import { COUNTERS_WITHOUT_API_WRITER } from "./unwritten-counters.js";

const UNWRITTEN_COUNTERS = new Set<string>(COUNTERS_WITHOUT_API_WRITER);

const EXPORTER_ENV = (process.env.NODE_ENV ?? "development").slice(0, 32);
const EXPORTER_SERVICE = "proovra-api";

export function buildPrometheusExposition(): string {
  // Best-effort metric bump — never let exposition crash itself.
  try {
    bump("observability_metrics_exporter_calls_total");
  } catch {
    /* never propagates */
  }
  const metrics: PromMetric[] = [];
  metrics.push({
    name: "proovra_uptime_seconds",
    kind: "gauge",
    help: "Process uptime in seconds since this api instance started.",
    value: Math.floor((Date.now() - startedAtMs) / 1000),
  });
  // W4 (PRA-B-03) — NO FABRICATED ZEROS. A counter that nothing in this
  // process writes (COUNTERS_WITHOUT_API_WRITER) is omitted until something
  // does; a counter with a writer here starts at a true 0. A gauge is a
  // measurement only once it was set: an unset gauge (drift, backlog,
  // in-flight executions…) is omitted rather than published as 0.
  for (const name of COUNTER_NAMES) {
    if (UNWRITTEN_COUNTERS.has(name) && !counters.has(name)) continue;
    metrics.push({
      name,
      kind: "counter",
      value: counters.get(name) ?? 0,
    });
  }
  for (const name of GAUGE_NAMES) {
    if (!gauges.has(name)) continue;
    metrics.push({
      name,
      kind: "gauge",
      value: gauges.get(name)!,
    });
  }
  return formatPrometheusExposition({
    globalLabels: [
      { name: "service", value: EXPORTER_SERVICE },
      { name: "env", value: EXPORTER_ENV },
    ],
    metrics,
  });
}
