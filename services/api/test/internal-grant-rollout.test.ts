/**
 * The internal-grant Production rollout tool (src/scripts/internal-grant-rollout.ts):
 * it may only READ, it stops on anything outside the release, and its
 * before/after comparison accepts exactly one grant + one applied event.
 */
import { readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import {
  ROLLOUT_MIGRATIONS,
  READ_ONLY_SQL,
  compareSnapshots,
  evaluateMigrationState,
  fingerprint,
  isReadOnlyStatement,
  type SubjectSnapshot,
} from "../src/scripts/internal-grant-rollout.js";

const MIGRATIONS_DIR = resolve(__dirname, "..", "prisma", "migrations");
const onDisk = readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name)
  .sort();
const before9 = onDisk.filter((m) => !ROLLOUT_MIGRATIONS.includes(m));
const rows = (names: string[]) => names.map((migration_name) => ({ migration_name, finished: true, rolled_back: false }));

describe("internal-grant rollout — read-only by construction", () => {
  it("every statement it can send is a plain SELECT (or SET TRANSACTION READ ONLY)", () => {
    for (const [name, sql] of Object.entries(READ_ONLY_SQL)) {
      expect(isReadOnlyStatement(sql), name).toBe(true);
    }
    expect(READ_ONLY_SQL.readOnly).toBe("SET TRANSACTION READ ONLY");
  });

  it("refuses anything that could write", () => {
    for (const sql of [
      `UPDATE "evidence" SET x = 1`,
      `SELECT 1; DELETE FROM users`,
      `INSERT INTO plan_grants VALUES (1)`,
      `WITH d AS (DELETE FROM users RETURNING 1) SELECT * FROM d`,
      `SELECT pg_advisory_lock(1) FROM users FOR UPDATE`,
      `CREATE INDEX x ON users (id)`,
      `SET TRANSACTION READ WRITE`,
    ]) {
      expect(isReadOnlyStatement(sql), sql).toBe(false);
    }
  });

  it("the backfill count is the exact WHERE of 20281001000700", () => {
    const sql = READ_ONLY_SQL.backfillCandidates;
    for (const clause of [
      `p."default_retention_days" > 0`,
      `e."retention_until_utc" IS NULL`,
      `e."deleted_at" IS NULL`,
      `'PROOVRA_MOBILE_APP'`,
      `'DIRECT_WEB_CAPTURE_EXTENSION'`,
      `'DIRECT_SCREEN_CAPTURE_ANDROID'`,
      `'DIRECT_SCREEN_CAPTURE_ANDROID_CONTINUOUS'`,
      `'DIRECT_SCREEN_CAPTURE_IOS'`,
    ]) {
      expect(sql).toContain(clause);
    }
  });
});

describe("internal-grant rollout — migration state", () => {
  it("the release is nine CONSECUTIVE timestamped migrations, and every later one belongs to a NAMED later release", () => {
    // `email_password_auth` is a historical, un-timestamped directory that
    // sorts last by name; it is not part of this release (readiness treats it
    // as unrelated-pending if a database has never applied it).
    const timestamped = onDisk.filter((m) => /^\d{14}_/.test(m));
    const end = timestamped.indexOf(ROLLOUT_MIGRATIONS[ROLLOUT_MIGRATIONS.length - 1]!);
    expect(end).toBeGreaterThan(0);
    expect(timestamped.slice(end - ROLLOUT_MIGRATIONS.length + 1, end + 1)).toEqual([...ROLLOUT_MIGRATIONS]);
    // A migration added after this release must be named here by its release,
    // so nothing can slip in between unclassified.
    const LATER_RELEASES = [
      // Updated-report / recovery closure (RGA-05 pairing FK, durable progress).
      "20281003000000_verification_package_report_pair_fk",
      "20281004000000_report_request_progress_stage",
      // Report & verification-package truth closure (disclosure profiles).
      "20281005000000_verification_package_disclosure_profile",
      // Per-profile package rows (reserved ids) and signing-key purpose.
      "20281006000000_verification_package_profile_rows",
      "20281006000100_signing_key_purpose",
      // OTS truth: attestation / chain-check columns, EXPAND only.
      "20281012000000_evidence_ots_truth_columns",
      // Operations condition message code + params, EXPAND only.
      "20281013000000_operational_incident_message_code",
      // FREE outputs, canonical verification identity, retention archive — EXPAND only.
      "20281014000000_free_outputs_canonical_verification_retention_archive",
      // Capture attempt idempotency (AUD-026) — EXPAND only.
      "20281015120000_capture_session_client_attempt",
      // Verification disclosure policy (2026-10-18) — EXPAND + deterministic in-migration backfill
      // (PUBLISHED -> CONTENT_PREVIEW; hidden OWNER_SHARE links revoked).
      "20281018000000_verification_disclosure_policy",
      // SEALED IDENTITY SET ONCE (2026-10-20, AUD-43) — one BEFORE UPDATE trigger
      // refusing to change or clear a sealed evidence column. EXPAND only.
      "20281020000000_evidence_sealed_identity_set_once",
      // INDEPENDENT FORWARD AUDIT CLOSURE (2026-10-21) — the capture facts a signed
      // fingerprint commits to are set once (F-01 / F-25). EXPAND only.
      "20281021000000_evidence_sealed_capture_facts_set_once",
      // F-05 / F-06 — the issuance custody cut-off and the renewed claim lease. EXPAND only.
      "20281021000100_output_lease_renewal_and_issued_custody_cutoff",
      // Review decision rounds: Reopen and request-more-information start a new
      // round. EXPAND + BACKFILL + a guarded swap of the unique key.
      "20281023000100_review_decision_rounds",
      // Reviewer operations become a term an Enterprise contract can EXCLUDE
      // (owner matrix 2026-10-24): one nullable boolean on enterprise_contracts,
      // NULL = the catalog answer (included). EXPAND only.
      "20281024000000_enterprise_contract_reviewer_operations",
      // Members audit ACC-01/ACC-10: a Collaboration Team's reach into a Case.
      // One new empty table; EXPAND only.
      "20281025000000_case_collaboration_team_access",
      // Members audit LIFE-17: one custody enum value. EXPAND only.
      "20281026000000_custody_evidence_ownership_transferred",
      // Members audit DOM-12 / DOM-06: history refusal triggers and the owner
      // FK delete rule (CASCADE → RESTRICT). EXPAND only.
      "20281026000100_members_history_append_only_owner_restrict",
      // Members audit DOM-11: partial unique keys over ACTIVE rows. EXPAND only.
      "20281026000200_live_status_unique_keys",
      // Members audit, unassigned-member rule: one nullable Enterprise contract term. EXPAND only.
      "20281026000300_enterprise_contract_assignment_placement",
      // Members audit SEC-08: creator-scoped share grants get a 30-day ceiling and end with their creator. BACKFILL.
      "20281026000400_share_grant_lifetimes",
      // Members audit DOM-09: tier grants carried into the canonical engine. BACKFILL; apply with the API image.
      "20281026000500_delegated_admin_convergence",
      // Members audit DOM-08: CHECK constraints (NOT VALID) over the Collaboration Team vocabulary. EXPAND only.
      "20281026000600_collaboration_vocabulary_checks",
      // Members audit DOM-13: SSO and SCIM belong to the Organization. BACKFILL with guarded key swaps; apply with the API image.
      "20281026000700_organization_scoped_identity",
      // Members re-audit defect 6: a restricted case stays restricted when its last named member leaves. EXPAND + BACKFILL.
      "20281026000800_case_restriction_flag",
      // Members re-audit defects 8 and 12: legal holds and Organization SCIM groups no longer cascade with a workspace. EXPAND (FK delete rule).
      "20281026000900_holds_and_groups_outlive_workspace",
      // Members re-audit N-2: live tier grants of holders SUSPENDED at the DOM-09 convergence are carried forward (inert until reinstatement). BACKFILL.
      "20281026001000_delegated_admin_suspended_holders",
      // Members re-audit N-1: grants the precise delegated-only floor permissions to carried tier holders. BACKFILL.
      "20281026001100_delegated_admin_floor",
      // Members re-audit N-4: archived duplicate SCIM groups record their survivor so a directory still addressing them keeps deprovisioning. EXPAND + BACKFILL.
      "20281026001200_scim_group_merged_into",
      // Members re-audit D-12: SCIM tokens, identity mappings, SSO callback attempts and SSO connections no longer cascade with a workspace. EXPAND (FK delete rule).
      "20281026001300_identity_rows_outlive_workspace",
      // Members re-audit N-8: normalises deterministic legacy vocabulary variants and validates the DOM-08 checks that have no violators. BACKFILL.
      "20281026001400_collaboration_vocabulary_normalise",
      // Collaboration Team archive and step-up assurance: passkey factor, step-up ladder columns, Organization assurance policy, session assurance, archive provenance. EXPAND.
      "20281028000000_team_archive_step_up_assurance",
      // Combined screen recording: run kind, derived asset kind and the derived size ceiling for ONE DERIVED MP4 of a legacy segmented recording. EXPAND.
      "20281029000000_screen_recording_combined_derivative",
      // Billing remediation: Stripe schedule id, durable supersession retry, refund accounting, dispute state and the unresolved-provider-reference backoff. EXPAND.
      "20281030000000_billing_remediation_convergence",
      // Billing product decisions: add-on end consent, grant dependency, Stripe customer binding. EXPAND.
      "20281031000000_billing_product_decisions",
      // Stripe customer per recurring currency, written before the provider call. EXPAND.
      "20281101000000_stripe_customer_per_currency",
      "20281102000000_destruction_governance_truth",
      // PROV-001: when a password was proven with its mailbox, and the workspace name waiting on an owner invitation. EXPAND.
      "20281104000000_account_credential_proof",
      // BILLING-002, PROV-009: the sales reference on the contract, and the status a withdrawn termination returns to. EXPAND.
      "20281104000100_enterprise_contract_record",
      // PROV-017: the two fields the demo form requires, kept with the lead. EXPAND.
      "20281104000200_demo_request_qualification",
      // EVID-006 / EVID-008: a presigned URL is a link issued, not a download. One enum value. EXPAND.
      "20281105000000_custody_download_authorized",
      // REPORT-006: a published object is accounted before its row commits. One new table. EXPAND.
      "20281105000001_artifact_publication_intents",
      // The OIDC client secret, sealed so the code exchange can read it. EXPAND.
      "20281106000000_sso_client_secret_sealed",
      // Status components per workspace, the SLA due-soon window, resendable bodies and backup records. EXPAND.
      "20281107000000_status_components_per_workspace_key",
      "20281107000100_review_sla_due_soon_window",
      "20281107000200_communication_body_resendable",
      "20281107000300_platform_backup_records",
      "20281108000100_subprocessor_name_per_workspace",
      // GOV-009: governance export snapshots are append-only. One trigger. EXPAND.
      "20281109000100_governance_export_snapshots_append_only",
      // CAPACITY: three indexes built CONCURRENTLY, one statement each, measured. EXPAND.
      "20281111000000_capacity_evidence_team_status_updated_idx",
      "20281111000100_capacity_evidence_disclosure_changed_idx",
      "20281111000200_capacity_case_links_team_evidence_idx",
      // REPORT-006: the publication intent records the object digest. EXPAND.
      "20281113000100_artifact_publication_intent_digest",
      // REPORT-013: a share link's view session (one nullable column). EXPAND.
      "20281114000700_verification_share_view_session",
      // PRO-034: Google/Apple id_tokens bound to a server-issued nonce, used once. EXPAND.
      "20281114100000_social_sign_in_nonces",
      // MOBILE-002: the native app's SSO hand-off (PKCE challenge, single-use code). EXPAND.
      "20281118070000_sso_native_handoffs",
      // REPORT-004: a record's first outputs held by the output policy (three nullable columns). EXPAND.
      "20281119000800_evidence_outputs_held_by_policy",
      // GOV-009: legal holds refuse DELETE; the destruction-certificate signing purpose. EXPAND.
      "20281119100000_legal_hold_custody_and_certificate_signing",
      // GOV-005: one retention policy store (copy, retire the old table). BACKFILL.
      "20281119100100_retention_policy_single_store",
      // GOV-015: the organization owner's offboarding export requests. EXPAND.
      "20281119100200_organization_data_export_requests",
      // REPORT-014: package seal byte checks, remembered. EXPAND.
      "20281119100300_package_seal_byte_checks",
      // GOV-012: the owner-only legal-hold disclosure setting (default BLOCK). EXPAND.
      "20281119100400_legal_hold_disclosure_setting",
      "20281120000000_login_mfa_challenge_factors",
      // WS-ORG PRO-A2-02: who created an Organization identity link (link_source). EXPAND.
      "20281121010000_external_identity_link_source",
      // PRO-X1-04 (WS-AUTH): extension session -> authorizing web session. EXPAND.
      "20281121020000_extension_session_parent",
      // PRO-BL1-01 (WS-BILL): the provider intent key on subscriptions. EXPAND.
      "20281121030000_subscription_provider_intent_key",
      // Billing holds (WS-BILL): the customer-cancel fact on subscriptions. EXPAND.
      "20281121030100_subscription_customer_cancel_request",
      // PRO-W1C-05 (WS-OUT): an exchange package's disclosure profile (default FULL_FORENSIC). EXPAND.
      "20281121040000_exchange_package_disclosure_profile",
      // RG-05 (PRO-AI1-04 / PRO-AI1Z-01): extracted text claimed once per source part. EXPAND.
      "20281121050000_extracted_text_source_part",
      // PRO-C1C-01 / PRO-C1-03 (WS-CAP): released reservations' objects swept once. EXPAND.
      "20281121060000_evidence_released_objects_removed",
      // PRO-K1-01 (WS-REACH): what a stored SIU bundle discloses. EXPAND.
      "20281121070000_siu_export_disclosure_facts",
      // PRO-T1-06 / DEC-18 (WS-WSP): workspace ownership moves by offer and acceptance. EXPAND.
      "20281121100000_workspace_ownership_offers",
      // PRO-R2-17: append-only history of coded review values. EXPAND.
      "20281121110000_coding_value_history",
      // PRO-R3-04: the redaction editor's rendered PDF page previews. EXPAND.
      "20281121110100_redaction_page_previews",
      // PRO-W2-09 (WS-REL): the reconciliation-run heartbeat column. EXPAND.
      "20281121120000_reconciliation_run_heartbeat",
      // WS-SCHED PRO-BL2-02: the export-package unit reserved at admission. EXPAND.
      "20281121130000_exchange_package_quota_reservation",
      // WS-SCHED PRO-P3DZ-04: the ARCHIVE_RESTORE reconciliation kind. EXPAND.
      "20281121130100_archive_restore_reconciliation_kind",
      "20281121130200_report_request_storage_reservation",
      // PRO-P1-06 (WS-SHELL): Operations idempotency reservation. EXPAND.
      "20281121140000_ops_idempotency_reservation",
      // M676 (DEC-04): derived-artifact storage reservation. EXPAND.
      "20281122000000_derived_asset_storage_reservation",
      // PRO-A2-02 (owner decision A): owner consent to a self-serve Organization IdP link. EXPAND.
      "20281123010000_identity_link_consents",
      // MATRIX-M054 (owner decision B): an explicitly selected step-up factor is pinned. EXPAND.
      "20281123020000_step_up_challenge_factor_pinned",
      // NEW-RG-26-4 (owner decision E): organization ownership moves by offer and acceptance. EXPAND.
      "20281123030000_organization_ownership_offers",
      // MATRIX-M626 (owner decision I): a team-less sealed record's owner destruction approval. EXPAND.
      "20281123050000_evidence_owner_destruction_approval",
      // FINAL-VERIFY-2: the durable intent of a derived write. EXPAND.
      "20281123060000_derived_asset_storage_intent",
      // Team remediation stage C (T-044): the review's first decision time. EXPAND.
      "20281124010000_review_first_decided_at",
      // Review remediation (2026-11-27): explicit independence + Review policies. EXPAND.
      "20281127120000_review_remediation_policy",
      // Review insert drift (2026-12-02): legacy duplicates relaxed, policy nullability and keys restored. REPAIR.
      "20281202090000_review_insert_drift_repair",
      // Owner administration remediation (2026-12-06): registration channel (OA-02). EXPAND.
      "20281206030000_user_registration_channel",
      // Owner administration remediation (2026-12-06): lead notification outcome (OA-14). EXPAND.
      "20281206031000_lead_notification_outcome",
      // OA-13 (2026-12-06): the support-access request, approve / deny, revoke, expire lifecycle. EXPAND.
      "20281206050000_support_access_request_lifecycle",
      // PRA-A-09 (post-release W2): security-event actor / subject / producer. EXPAND.
      "20281207020000_security_event_attribution",
      // W4/W5 post-release additions: registered and reviewed individually.
      "20281207040000_audit_chain_verifications",
      "20281207041000_ops_alert_delivery_attempts",
      "20281207050000_support_access_emergency_policy",
      // PRA-D-06 (post-release W6): operational incident last-confirmed time. EXPAND.
      "20281207060000_operational_incident_last_confirmed",
      // PRA-D-03 (post-release W7): capture reaper skip state for read-only storage locations. EXPAND.
      "20281207070000_evidence_released_objects_skip",
      // W8 production schema drift (2026-12-07): insert blockers, missing indexes / unique keys / foreign keys. REPAIR.
      "20281207080000_drift_unmapped_not_null_relax",
      "20281207080100_drift_uuid_id_defaults",
      "20281207080200_drift_incident_varchar_widen",
      "20281207080300_drift_collaboration_indexes",
      "20281207080310_drift_intelligence_indexes",
      "20281207080320_drift_search_indexes",
      "20281207080330_drift_workflow_indexes",
      "20281207080340_drift_operations_indexes",
      "20281207080400_drift_discussion_participant_uniques",
      "20281207080410_drift_semantic_chunk_unique",
      "20281207080420_drift_similarity_unique",
      "20281207080430_drift_workflow_uniques",
      "20281207080500_drift_foreign_keys_not_valid",
      "20281207080510_drift_foreign_keys_validate",
      // German customer messages and single-language reports: additive nullable locale fields.
      "20281216000000_customer_email_presentation_locale",
      "20281217000000_report_language_snapshot",
    ];
    expect(timestamped.slice(end + 1)).toEqual(LATER_RELEASES);
  });

  it("pre: READY when exactly this release is pending", () => {
    const checks = evaluateMigrationState(onDisk, rows(before9), "pre");
    expect(checks.filter((c) => !c.ok)).toEqual([]);
  });

  it("pre: STOPS on an unrelated pending migration, a failed row, or an already-applied release", () => {
    const missingOne = before9.filter((m) => m !== before9[before9.length - 5]);
    const unrelated = evaluateMigrationState(onDisk, rows(missingOne), "pre");
    expect(unrelated.find((c) => c.name === "no pending migration outside this release")?.ok).toBe(false);

    const failed = evaluateMigrationState(
      onDisk,
      [...rows(before9), { migration_name: ROLLOUT_MIGRATIONS[0], finished: false, rolled_back: false }],
      "pre",
    );
    expect(failed.find((c) => c.name === "no failed or in-progress migration rows")?.ok).toBe(false);

    const done = evaluateMigrationState(onDisk, rows(onDisk), "pre");
    expect(done.find((c) => c.name.startsWith("this release is still pending"))?.ok).toBe(false);
  });

  it("post: every release migration recorded exactly once and nothing pending", () => {
    expect(evaluateMigrationState(onDisk, rows(onDisk), "post").filter((c) => !c.ok)).toEqual([]);
    const twice = evaluateMigrationState(onDisk, rows([...onDisk, ROLLOUT_MIGRATIONS[8]]), "post");
    expect(twice.find((c) => c.name === `${ROLLOUT_MIGRATIONS[8]} recorded exactly once`)?.ok).toBe(false);
    const partial = evaluateMigrationState(onDisk, rows(onDisk.slice(0, -1)), "post");
    expect(partial.find((c) => c.name === "nothing pending")?.ok).toBe(false);
  });
});

describe("internal-grant rollout — activation proof", () => {
  it("a fingerprint is order-insensitive and changes with any column", () => {
    const a = [{ id: "1", plan: "FREE", at: new Date(0) }, { id: "2", plan: "PRO", at: new Date(1) }];
    expect(fingerprint(a)).toEqual(fingerprint([...a].reverse()));
    expect(fingerprint(a).sha256).not.toBe(fingerprint([a[0], { ...a[1], plan: "TEAM" }]).sha256);
    expect(fingerprint([]).count).toBe(0);
  });

  const fp = { count: 1, sha256: "a".repeat(64) };
  const base: SubjectSnapshot = {
    takenAtUtc: "2026-10-05T10:00:00.000Z",
    userId: "u",
    personalTeamId: "t",
    providerPlan: "FREE",
    activeEntitlements: 1,
    effective: { plan: "FREE", source: "PERSONAL_ENTITLEMENT" },
    activeGrant: null,
    subjectGrants: 0,
    subjectAppliedEvents: 0,
    globalPlanGrants: 0,
    globalAppliedEvents: 0,
    fingerprints: { subscriptions: fp, payments: fp, evidence: fp },
  };
  const KEY = "owner-test:someone@example.test:team:2026-10";
  const granted: SubjectSnapshot = {
    ...base,
    takenAtUtc: "2026-10-05T10:05:00.000Z",
    effective: { plan: "TEAM", source: "INTERNAL_GRANT" },
    activeGrant: {
      id: "g",
      plan: "TEAM",
      source: "INTERNAL_TEST",
      grantedAtUtc: "2026-10-05T10:01:00.000Z",
      expiresAtUtc: "2027-01-03T10:01:00.000Z",
      idempotencyKey: KEY,
    },
    subjectGrants: 1,
    subjectAppliedEvents: 1,
    globalPlanGrants: 1,
    globalAppliedEvents: 1,
  };

  it("PASS: exactly one grant, one event, TEAM / INTERNAL_GRANT, 90 days, key matches, nothing else changed", () => {
    const checks = compareSnapshots(base, granted, "grant-applied", { idempotencyKey: KEY, expiryDays: 90 });
    expect(checks.filter((c) => !c.ok)).toEqual([]);
  });

  it("FAIL: a changed payment, a changed provider plan, a second event, a wrong expiry or key", () => {
    const failing = (after: SubjectSnapshot, opts = { idempotencyKey: KEY }) =>
      compareSnapshots(base, after, "grant-applied", opts).filter((c) => !c.ok).map((c) => c.name);
    expect(failing({ ...granted, fingerprints: { ...granted.fingerprints, payments: { count: 2, sha256: "b".repeat(64) } } })).toContain(
      "payments unchanged (count + content SHA-256)",
    );
    expect(failing({ ...granted, providerPlan: "TEAM" })).toContain("provider plan unchanged");
    expect(failing({ ...granted, subjectAppliedEvents: 2, globalAppliedEvents: 2 })).toContain("subject applied events +1");
    expect(
      failing({ ...granted, activeGrant: { ...granted.activeGrant!, expiresAtUtc: "2026-11-04T10:01:00.000Z" } }),
    ).toContain("expiry = activation + 90 days (± 10 minutes of operator latency)");
    expect(failing(granted, { idempotencyKey: "another-key-123" })).toContain("grant idempotency key");
  });

  it("the idempotent replay must change NOTHING", () => {
    expect(compareSnapshots(granted, { ...granted, takenAtUtc: "later" }, "none").filter((c) => !c.ok)).toEqual([]);
    const dup = compareSnapshots(granted, { ...granted, subjectGrants: 2, globalPlanGrants: 2 }, "none");
    expect(dup.filter((c) => !c.ok).map((c) => c.name)).toEqual(["subject grants +0", "all grants +0"]);
  });
});
