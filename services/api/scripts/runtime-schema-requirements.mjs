/**
 * WHAT THE RUNNING CODE REQUIRES OF THE DATABASE — declared, and checked
 * against the database it is actually pointed at.
 *
 * THE FAILURE THIS EXISTS TO PREVENT
 * ---------------------------------------------------------------------------
 * A deploy that applies the code before the migrations passes every check the
 * preflight used to run — the URL is local, no migration carries a blocked
 * pattern, the migration files are in sync with the schema — and then serves
 * its first Operations request with:
 *
 *     column "scope" does not exist
 *
 * Every one of those checks was about the REPOSITORY. None of them asked the
 * connected database whether it has the objects the new readers name. So the
 * preflight reported healthy against the previous schema, which is the one
 * answer it must never give.
 *
 * WHY A DECLARATION RATHER THAN A QUERY PER READER
 * ---------------------------------------------------------------------------
 * The requirement is a property of a RELEASE, not of a statement. Listing it
 * once, with the migration that supplies it and the remedy, means the failure
 * message can say what is missing, which migration provides it and what to run
 * — instead of surfacing a driver error that names a column and leaves the
 * operator to work out which migration they skipped.
 *
 * EXPAND-ONLY, AND THAT IS WHY ROLLBACK IS CODE-FIRST
 * ---------------------------------------------------------------------------
 * Every requirement below is an added enum value, an added column or an added
 * index. None is a narrowing. An OLDER process runs unharmed against the
 * EXPANDED schema — it simply never selects the value and never reads the
 * column — so rolling a release back means reverting API/Worker/Web code and
 * LEAVING the schema expanded. Dropping an enum value is not supported by
 * PostgreSQL, and dropping `scope` would destroy the only record of which
 * incidents were classified deliberately. Neither belongs in a rollback.
 */

/**
 * @typedef {{
 *   id: string,
 *   kind: "enum_type" | "enum_value" | "column" | "index" | "table" | "constraint",
 *   detail: string,
 *   requiredBy: string,
 *   suppliedBy: string,
 * }} RuntimeSchemaRequirement
 */

/** @type {ReadonlyArray<RuntimeSchemaRequirement>} */
export const RUNTIME_SCHEMA_REQUIREMENTS = Object.freeze([
  {
    id: "governance_reconciliation_kind.workspace_operations",
    kind: "enum_value",
    detail: 'enum "GovernanceReconciliationKind" must contain WORKSPACE_OPERATIONS',
    requiredBy:
      "scheduled Operations discovery claims its run through the shared reconciliation-run authority",
    suppliedBy: "20271222000000_workspace_operations_reconciliation_kind",
  },
  {
    id: "incident_scope.type",
    kind: "enum_type",
    detail: 'enum type "IncidentScope" must exist',
    requiredBy: "operational_incidents.scope is typed by it",
    suppliedBy: "20271223000000_operational_incident_scope",
  },
  {
    id: "operational_incidents.scope",
    kind: "column",
    detail: 'column public."operational_incidents"."scope" must exist',
    requiredBy:
      "tenant incident reads are scope-discriminated; without it a workspace read returns other tenants' orphans or fails outright",
    suppliedBy: "20271223000000_operational_incident_scope",
  },
  {
    id: "operational_incidents_scope_team_status_idx",
    kind: "index",
    detail:
      'index "operational_incidents_scope_team_status_idx" must exist on public."operational_incidents"',
    requiredBy: "the scope-discriminated incident readers scan (scope, team_id, status)",
    suppliedBy: "20271223000000_operational_incident_scope",
  },
  {
    id: "operational_incidents.metric_snapshot",
    kind: "column",
    detail: 'column public."operational_incidents"."metric_snapshot" must exist',
    requiredBy:
      "aggregate conditions carry their CURRENT value here, refreshed on every observation. The writer selects it to compute previousValue and delta, and the queue reads it; without the column the number returns to the title, where recordIncident never rewrote it and a backlog of 26 stayed 26 for the life of the condition",
    suppliedBy: "20271225000000_operational_incident_metric_snapshot",
  },
  {
    id: "teams.closed_at_utc",
    kind: "column",
    detail: 'column public."teams"."closed_at_utc" must exist',
    requiredBy:
      "THE workspace-liveness authority. Every Platform Admin population query filters on it through liveWorkspaceWhere()/workspaceLifecycleWhere(), executeWorkspaceClosure writes it inside the closure transaction and reopenClosedWorkspace clears it. Without the column the console cannot distinguish a closed workspace from a live one — the exact defect the column exists to remove — and every one of those readers fails on the first request rather than degrading",
    suppliedBy: "20271230000000_workspace_lifecycle_authority",
  },
  /**
   * WORKSPACE INVITATION LIFECYCLE (Release A, `20280501000000`).
   *
   * These were the columns this module exists for and did not cover. The
   * release shipped code that names them and no declaration that the database
   * must have them, so `db:preflight` reported healthy against the previous
   * schema — the one answer the header above says it must never give — and the
   * absence surfaced instead as
   *
   *     Invalid `prisma.teamInvite.findMany()` invocation
   *     The column `(not available)` does not exist in the current database
   *
   * inside a live request, with a Sentry transaction label that pointed at a
   * neighbouring route because the client issues four workspace reads at once.
   * A driver error naming no column is exactly the diagnosis this file replaces
   * with "apply 20280501000000".
   *
   * Both are declared because they fail differently and both are load-bearing:
   * `token_hash` is the sole lookup authority for accepting an invitation, and
   * `revoked_at` is named in the WHERE of every pending-invitation reader, so
   * without it the seat allowance, the collaboration entitlement projection and
   * the workspace invitation list all fail rather than degrade.
   */
  {
    id: "team_invites.token_hash",
    kind: "column",
    detail: 'column public."team_invites"."token_hash" must exist',
    requiredBy:
      "THE invitation lookup authority. acceptWorkspaceInvitation resolves a link by hashing the raw token and matching this column, and createWorkspaceInvitation/resendWorkspaceInvitation are the only writers of it. Without the column no workspace invitation can be issued or accepted at all",
    suppliedBy: "20280501000000_workspace_invite_lifecycle_hardening",
  },
  {
    id: "team_invites.revoked_at",
    kind: "column",
    detail: 'column public."team_invites"."revoked_at" must exist',
    requiredBy:
      "revocation is a STATE, not a deletion. Every pending-invitation reader filters on it — the workspace invitation list, resolveWorkspaceInvitationAllowance (the seat gate) and the collaboration entitlement projection — so its absence fails those reads outright instead of degrading, and a revoked invitation would otherwise be indistinguishable from a live one",
    suppliedBy: "20280501000000_workspace_invite_lifecycle_hardening",
  },

  /**
   * ==========================================================================
   * P3-9 (2026-09-10) — THE TWO TABLES THE OUTPUT EXPERIENCE NOW RESTS ON.
   * ==========================================================================
   * Both predate this file and neither was declared, and the reason they were
   * missed is the reason they are the most dangerous omission in it: every
   * READER of them degrades gracefully.
   *
   * `reportGenerationRequest` is read through `.catch(() => null)` on the
   * artifact-status projection, an async IIFE with a try/catch in the Reports
   * aggregator, `.catch(() => [])` in the user-scoped fallback and a try/catch
   * in the billing projection — because a missing row is a normal state and
   * those surfaces must render without one. So if the TABLE were absent, no
   * request would fail: every record would simply project `NOT_REQUESTED`,
   * every Generate click would return `REQUEST_PERSIST_FAILED`, and the
   * preflight would report the release healthy. A silent, product-wide output
   * outage with a green deploy — which is precisely the answer the header above
   * says this file must never give.
   *
   * The UNIQUE indexes are declared alongside the tables rather than assumed,
   * because in both cases the uniqueness IS the correctness property:
   *
   *   report_generation_requests.idempotency_key
   *       the version-anchored key is what collapses two concurrent completion
   *       fan-outs into one request and lets the DB elect a single winner of a
   *       supersession race. Without the index both callers succeed and two
   *       runnable requests race for one artifact version.
   *
   *   evidence_credit_ledger_entries.evidence_id
   *       the serialization point for credit spend. Without it a retried
   *       completion can burn a second credit for one record — a customer
   *       charged twice — and `resolveEvidenceFunding` can no longer answer
   *       "how was this record funded" with one row.
   */
  {
    id: "report_generation_requests.table",
    kind: "table",
    detail: 'table public."report_generation_requests" must exist',
    requiredBy:
      "THE durable generation-intent authority. It is the only real execution state the platform has for report and verification-package generation: createReportGenerationRequest is its one writer, the worker claims and settles rows in it, and the artifact-status projection, the Reports aggregator, the user-scoped Reports fallback and the Billing eligibility count all read it. Every one of those readers degrades on error rather than failing, so an absent table does not surface as an error — it silently reports every record as never-requested and refuses every Generate click, with a green preflight",
    suppliedBy: "20271113000000_point5_report_generation_authority",
  },
  {
    id: "report_generation_requests.idempotency_key_unique",
    kind: "index",
    detail:
      'a UNIQUE index on public."report_generation_requests"("idempotency_key") must exist',
    requiredBy:
      "the version-anchored idempotency key is what makes duplicate generation intent collapse instead of racing. Two concurrent completion fan-outs for one record compute the same key and the unique violation elects one winner; the loser reuses the winner's row. Without the index both inserts succeed, two runnable requests exist for one baseline artifact version, and the supersession chain can advance twice",
    suppliedBy: "20271113000000_point5_report_generation_authority",
  },
  {
    id: "evidence_credit_ledger_entries.table",
    kind: "table",
    detail: 'table public."evidence_credit_ledger_entries" must exist',
    requiredBy:
      "THE evidence-credit authority. It records purchases, admin grants and per-record consumption, and it answers two questions nothing else can: how a record's completion was funded (resolveEvidenceFunding — which decides whether a FREE account's record earns a report and verification package) and whether an account is genuinely an evidence-credit customer (hasSettledEvidenceCreditGrant — which decides storage-add-on eligibility). Its absence silently downgrades every credit-funded record to plan-only entitlement",
    suppliedBy: "20271227000000_billing_commercial_correctness",
  },
  {
    id: "evidence_credit_ledger_entries.evidence_id_unique",
    kind: "index",
    detail:
      'a UNIQUE index on public."evidence_credit_ledger_entries"("evidence_id") must exist',
    requiredBy:
      "the serialization point for credit spend. consumeEvidenceCreditForCompletion decrements the wallet conditionally and then INSERTs this row inside the completion transaction; the unique violation is what rolls a concurrent second spend back. Without the index a retried or re-delivered completion can burn a second credit for one evidence record — a customer charged twice for one capture",
    suppliedBy: "20271227000000_billing_commercial_correctness",
  },
  {
    id: "plan_grants.table",
    kind: "table",
    detail: 'table public."plan_grants" must exist',
    requiredBy:
      "INTERNAL PLAN GRANT — every Personal plan resolution (API workspace scopes, platform context, checkout guard, commercial lifecycle, worker scopes) reads the active internal grant from it. An image on a database without it fails those reads outright, so it must be migrated BEFORE the API and worker images that carry the reader",
    suppliedBy: "20281002000000_internal_plan_grants",
  },
  {
    id: "evidence.signing_key_sha256",
    kind: "column",
    detail: 'column public."evidence"."signing_key_sha256" must exist',
    requiredBy:
      "UC-TRUST-003 — the Evidence model declares it, so EVERY unnarrowed evidence read (library, detail, verify, report, package) names it; on a database without it those reads fail with P2022 — the over-declared-model outage class. Migrate BEFORE the API and worker images",
    suppliedBy: "20281001000400_signing_key_identity_immutable",
  },
  {
    id: "evidence_part_derived_assets.generation_parameters",
    kind: "column",
    detail: 'column public."evidence_part_derived_assets"."generation_parameters" must exist',
    requiredBy:
      "UC-DER-005/006 — the derived-asset model declares it; every unnarrowed derived-asset read and the worker's producers name it, so a database without it fails them with P2022",
    suppliedBy: "20281001000000_derived_asset_generations",
  },
  {
    id: "evidence_part_derived_assets.storage_version_id",
    kind: "column",
    detail: 'column public."evidence_part_derived_assets"."storage_version_id" must exist',
    requiredBy:
      "UC-DER-006 — the derived-asset model declares it and the worker writes the S3 VersionId into it; a database without it fails those reads and writes with P2022",
    suppliedBy: "20281001000600_derived_asset_storage_version",
  },
  {
    id: "evidence.acquisition_mode",
    kind: "column",
    detail: 'column public."evidence"."acquisition_mode" must exist',
    requiredBy:
      "THE acquisition authority. createEvidence writes it for every new record and every acquisition surface (library, detail, search, report, package, public Verify) reads it; without it evidence creation fails outright",
    suppliedBy: "20280601000000_uc0_acquisition_provenance_foundation",
  },
  {
    id: "evidence_parts.artifact_class",
    kind: "column",
    detail: 'column public."evidence_parts"."artifact_class" must exist',
    requiredBy:
      "the original / capture-record / derived boundary in reports, verification packages and the public Verify record counts",
    suppliedBy: "20280601000000_uc0_acquisition_provenance_foundation",
  },
  {
    id: "capture_session_status.active",
    kind: "enum_value",
    detail: 'enum "CaptureSessionStatus" must contain ACTIVE',
    requiredBy:
      "server-issued direct-capture sessions (the mobile app ingest adapter) open in ACTIVE; without the value no mobile submission can start",
    suppliedBy: "20280601000000_uc0_acquisition_provenance_foundation",
  },
  {
    id: "capture_sessions.nonce_sha256",
    kind: "column",
    detail: 'column public."capture_sessions"."nonce_sha256" must exist',
    requiredBy:
      "the replay defence for direct-capture sessions: the server-issued nonce is checked against this hash when a client declares a signed part",
    suppliedBy: "20280601000000_uc0_acquisition_provenance_foundation",
  },
  {
    id: "reports.acquisition_mode_snapshot",
    kind: "column",
    detail: 'column public."reports"."acquisition_mode_snapshot" must exist',
    requiredBy:
      "the report worker snapshots acquisition on every generated report version so historical reports stay deterministic",
    suppliedBy: "20280601000000_uc0_acquisition_provenance_foundation",
  },
  {
    id: "capture_device_attestations.verifier_version",
    kind: "column",
    detail: 'column public."capture_device_attestations"."verifier_version" must exist',
    requiredBy:
      "the attestation verifier stamps which verifier wrote each verdict; readers only display a positive verdict written by a cryptographic verifier",
    suppliedBy: "20280601000000_uc0_acquisition_provenance_foundation",
  },
  {
    id: "evidence_part_derived_assets.variant_uk",
    kind: "index",
    detail:
      'unique index public."evidence_part_derived_assets_team_part_kind_variant_uk" must exist',
    requiredBy:
      "the derivative writer upserts ON CONFLICT (team_id, evidence_part_id, asset_kind, variant_key); without the index every derived-asset write fails",
    suppliedBy: "20280601000000_uc0_acquisition_provenance_foundation",
  },
  {
    id: "report_generation_requests.progress_stage",
    kind: "column",
    detail: 'column public."report_generation_requests"."progress_stage" must exist',
    requiredBy:
      "the worker records the durable display step of every report/package run (recordRequestProgress) and /artifacts/status projects it; without the column every progress write fails and the Artifacts & Versions progress card cannot follow a request",
    suppliedBy: "20281004000000_report_request_progress_stage",
  },
  {
    id: "verification_packages.disclosure_profile",
    kind: "column",
    detail: 'column public."verification_packages"."disclosure_profile" must exist',
    requiredBy:
      "every package row states its disclosure profile (FULL_FORENSIC or EXTERNAL_DISCLOSURE, each its own row) and every package reader filters on it; without the column every package read and commit fails",
    suppliedBy: "20281005000000_verification_package_disclosure_profile",
  },
  {
    id: "verification_packages.state",
    kind: "column",
    detail: 'column public."verification_packages"."state" must exist',
    requiredBy:
      "the worker reserves each package row (RESERVED) before building it and publishes it (PUBLISHED); every reader counts only published rows; without the column every package read and reservation fails",
    suppliedBy: "20281006000000_verification_package_profile_rows",
  },
  {
    id: "verification_packages.external_version_key",
    kind: "index",
    detail: 'unique index public."verification_packages_external_version_key" must exist',
    requiredBy:
      "one issuance writes a FULL_FORENSIC and an EXTERNAL_DISCLOSURE row for the same version; the profile-aware keys (and the retirement of the (evidence_id, version) key in the same migration) are what admit the second row",
    suppliedBy: "20281006000000_verification_package_profile_rows",
  },
  {
    id: "signing_keys.purpose",
    kind: "column",
    detail: 'column public."signing_keys"."purpose" must exist',
    requiredBy:
      "every signing-key lookup names its purpose (EVIDENCE_SIGNATURE or PACKAGE_SEAL); without the column evidence signing, verification and package sealing fail",
    suppliedBy: "20281006000100_signing_key_purpose",
  },
  {
    id: "evidence.ots_chain_verification_status",
    kind: "column",
    detail: 'column public."evidence"."ots_chain_verification_status" must exist',
    requiredBy:
      "the Prisma client still maps the deprecated ots_anchor_check / ots_attestation_* / ots_chain_* columns (2026-10-13: no writer, no reader) until the contraction release; a whole-row evidence read fails without them",
    suppliedBy: "20281012000000_evidence_ots_truth_columns",
  },
  {
    id: "operational_incidents.message_code",
    kind: "column",
    detail: 'column public."operational_incidents"."message_code" must exist',
    requiredBy:
      "every condition writer records the semantic message code and params its title and summary were rendered from; without the columns every incident write fails",
    suppliedBy: "20281013000000_operational_incident_message_code",
  },
  {
    id: "evidence.verification_ref",
    kind: "column",
    detail: 'column public."evidence"."verification_ref" must exist',
    requiredBy:
      "the canonical verification identity: the report worker issues it before Report v1 is rendered and the public route resolves pvr_ references by it; a whole-row evidence read fails without the three-decisions columns",
    suppliedBy: "20281014000000_free_outputs_canonical_verification_retention_archive",
  },
  {
    id: "evidence.verification_disclosure_mode",
    kind: "column",
    detail: 'column public."evidence"."verification_disclosure_mode" must exist',
    requiredBy:
      "the verification disclosure policy: the public route selects it to decide what the pvr_ page discloses, and the library filter, dashboards and search read it; a whole-row evidence read fails without it",
    suppliedBy: "20281018000000_verification_disclosure_policy",
  },
  {
    id: "verification_share_tokens.allow_original_download",
    kind: "column",
    detail: 'column public."verification_share_tokens"."allow_original_download" must exist',
    requiredBy:
      "a reviewer share's explicit original-download grant: every share read (resolution, listing, rotation) selects it",
    suppliedBy: "20281018000000_verification_disclosure_policy",
  },
  {
    id: "evidence_archive_restore_requests.table",
    kind: "table",
    detail: 'table public."evidence_archive_restore_requests" must exist',
    requiredBy:
      "the durable retention-archive restore outbox: the API writes one request per restore and the worker lifecycle sweep claims and verifies it; without it no archived record can be restored",
    suppliedBy: "20281014000000_free_outputs_canonical_verification_retention_archive",
  },
  {
    id: "capture_sessions.client_attempt_id",
    kind: "column",
    detail: 'column public."capture_sessions"."client_attempt_id" must exist',
    requiredBy:
      "the direct-capture open writes and replays a client attempt id so a retried open returns the same session; every capture-session read selects it",
    suppliedBy: "20281015120000_capture_session_client_attempt",
  },

  /**
   * TEAM ARCHIVE AND STEP-UP ASSURANCE (`20281028000000`).
   *
   * Released without a declaration here, so the gate passed against the
   * previous schema and the only guard was the worker's migration-head check —
   * which proves the LEDGER row, not the objects. The columns below are mapped
   * by models Prisma reads WHOLE (no `select`), so a single absent column fails
   * every read of that model, not just the new feature: the session row on
   * authenticated requests, the Organization security policy, every
   * Collaboration Team read. The enum value, the widened CHECK and the
   * credential table are what passkey enrolment and assertion write and read.
   */
  {
    id: "mfa_factor_kind.passkey",
    kind: "enum_value",
    detail: 'enum "MfaFactorKind" must contain PASSKEY',
    requiredBy:
      "a passkey is an MFA factor row; enrolment writes it and every factor read decodes it — an image that knows PASSKEY against a database that does not fails both",
    suppliedBy: "20281028000000_team_archive_step_up_assurance",
  },
  {
    id: "mfa_factors_kind_payload_chk.passkey",
    kind: "constraint",
    detail: 'check "mfa_factors_kind_payload_chk" on public."mfa_factors" must admit kind PASSKEY',
    requiredBy:
      "the pre-widening CHECK admits only TOTP and SMS/WHATSAPP payloads, so with the enum value alone every passkey enrolment is rejected by the database",
    suppliedBy: "20281028000000_team_archive_step_up_assurance",
  },
  {
    id: "mfa_webauthn_credentials.table",
    kind: "table",
    detail: 'table public."mfa_webauthn_credentials" must exist',
    requiredBy: "the public key, counter and credential id of every passkey; registration writes it and every assertion reads it",
    suppliedBy: "20281028000000_team_archive_step_up_assurance",
  },
  {
    id: "mfa_webauthn_credentials.credential_id_unique",
    kind: "index",
    detail: 'a unique index on public."mfa_webauthn_credentials"("credential_id") must exist',
    requiredBy:
      "an assertion resolves its credential by credential_id; without uniqueness one authenticator id could resolve to two factors",
    suppliedBy: "20281028000000_team_archive_step_up_assurance",
  },
  {
    id: "mfa_webauthn_credentials.factor_id_unique",
    kind: "index",
    detail: 'a unique index on public."mfa_webauthn_credentials"("factor_id") must exist',
    requiredBy: "a passkey factor owns exactly one credential (the one-to-one relation Prisma upserts and reads through)",
    suppliedBy: "20281028000000_team_archive_step_up_assurance",
  },
  ...[
    "method",
    "sso_connection_id",
    "authn_context",
    "webauthn_challenge",
    "handoff_token_hash",
    "handoff_used_at_utc",
  ].map((column) =>
    stepUpColumn(
      "step_up_challenges",
      column,
      "every step-up challenge is read and written as a whole row; without it no step-up can be issued or answered, team archive included",
    ),
  ),
  ...[
    "step_up_assurance",
    "step_up_sms_allowed",
    "idp_step_up_accepted_contexts",
    "idp_step_up_max_age_seconds",
  ].map((column) =>
    stepUpColumn(
      "organization_security_policies",
      column,
      "the Organization security policy is read as a whole row wherever it is evaluated; its absence fails policy reads, not just step-up",
    ),
  ),
  ...["auth_method", "authn_context", "idp_auth_at_utc"].map((column) =>
    stepUpColumn(
      "authenticated_sessions",
      column,
      "the session row is read as a whole row when a session is resolved; its absence fails signed-in requests",
    ),
  ),
  ...["archived_by_user_id", "archive_reason"].map((column) =>
    stepUpColumn(
      "collaboration_teams",
      column,
      "every Collaboration Team read selects the whole row; its absence fails team reads, not just archive",
    ),
  ),

  /**
   * THE COMBINED SCREEN RECORDING (`20281029000000`). Three CHECK swaps; each
   * is asserted by its DEFINITION (the pre-widening constraint has the same
   * name and is exactly what must be refused). Without them the run row, the
   * derived row, or a recording larger than 50 MB is rejected by the database.
   */
  {
    id: "media_intelligence_runs_kind_bounded.combine_screen_recording",
    kind: "constraint",
    detail: 'check "media_intelligence_runs_kind_bounded" on public."media_intelligence_runs" must admit kind combine_screen_recording',
    requiredBy:
      "the combined-recording run is a MediaIntelligenceRun; creating it (after seal, or the owner's Prepare action) is rejected by the narrower CHECK",
    suppliedBy: "20281029000000_screen_recording_combined_derivative",
  },
  {
    id: "evidence_part_derived_assets_kind_bounded.screen_recording_combined",
    kind: "constraint",
    detail:
      'check "evidence_part_derived_assets_kind_bounded" on public."evidence_part_derived_assets" must admit asset kind screen_recording_combined',
    requiredBy: "the worker records the combined recording as a derived row of this kind; the narrower CHECK rejects the write",
    suppliedBy: "20281029000000_screen_recording_combined_derivative",
  },
  {
    id: "evidence_part_derived_assets_size_bounded.combined_ceiling",
    kind: "constraint",
    detail:
      'check "evidence_part_derived_assets_size_bounded" on public."evidence_part_derived_assets" must admit size_bytes up to 671088640',
    requiredBy: "a combined recording is up to 640 MiB; the previous 50,000,000-byte ceiling rejects every real one",
    suppliedBy: "20281029000000_screen_recording_combined_derivative",
  },
  // 20281030000000 — billing remediation. The API maps these columns in every
  // subscription and payment read, so a database without them fails every
  // billing request, not one feature.
  {
    id: "subscriptions.provider_schedule_id",
    kind: "column",
    detail: 'column public."subscriptions"."provider_schedule_id" must exist',
    requiredBy: "every subscription read selects it through the Prisma client",
    suppliedBy: "20281030000000_billing_remediation_convergence",
  },
  {
    id: "payments.refunded_amount_cents",
    kind: "column",
    detail: 'column public."payments"."refunded_amount_cents" must exist',
    requiredBy: "every payment read selects it through the Prisma client",
    suppliedBy: "20281030000000_billing_remediation_convergence",
  },
  {
    id: "payment_adjustments.table",
    kind: "table",
    detail: 'table public."payment_adjustments" must exist',
    requiredBy: "a provider refund is recorded here before the payment moves; without it refund webhooks fail",
    suppliedBy: "20281030000000_billing_remediation_convergence",
  },
  {
    id: "billing_provider_binding_checks.table",
    kind: "table",
    detail: 'table public."billing_provider_binding_checks" must exist',
    requiredBy: "reconciliation records a provider reference the provider does not know here",
    suppliedBy: "20281030000000_billing_remediation_convergence",
  },
  // 20281031000000 — billing product decisions. Both columns are mapped in every
  // subscription and add-on read.
  {
    id: "subscriptions.addon_end_consent_plan",
    kind: "column",
    detail: 'column public."subscriptions"."addon_end_consent_plan" must exist',
    requiredBy: "every subscription read selects it through the Prisma client",
    suppliedBy: "20281031000000_billing_product_decisions",
  },
  {
    id: "workspace_storage_addons.depends_on_plan_grant_id",
    kind: "column",
    detail: 'column public."workspace_storage_addons"."depends_on_plan_grant_id" must exist',
    requiredBy: "every storage add-on read selects it through the Prisma client",
    suppliedBy: "20281031000000_billing_product_decisions",
  },
  {
    id: "billing_provider_customers.table",
    kind: "table",
    detail: 'table public."billing_provider_customers" must exist',
    requiredBy: "a Stripe checkout resolves the billing owner's customer here",
    suppliedBy: "20281031000000_billing_product_decisions",
  },
  // 20281101000000 — the binding is per currency and written before the call.
  {
    id: "billing_provider_customers.currency",
    kind: "column",
    detail: 'column public."billing_provider_customers"."currency" must exist',
    requiredBy: "a Stripe checkout resolves the customer of one recurring currency here",
    suppliedBy: "20281101000000_stripe_customer_per_currency",
  },
  // 20281104000000 — PROV-001: when a password was proven with its mailbox, and the workspace name waiting on an owner invitation. EXPAND.
  {
    id: "users.credential_proven_at_utc",
    kind: "column",
    detail: 'column public."users"."credential_proven_at_utc" must exist',
    requiredBy: "every user read selects it through the Prisma client",
    suppliedBy: "20281104000000_account_credential_proof",
  },
  {
    id: "organizations.pending_enterprise_workspace_name",
    kind: "column",
    detail: 'column public."organizations"."pending_enterprise_workspace_name" must exist',
    requiredBy: "every organization read selects it through the Prisma client",
    suppliedBy: "20281104000000_account_credential_proof",
  },
  // 20281104000100 — BILLING-002, PROV-009: the sales reference on the contract, and the status a withdrawn termination returns to. EXPAND.
  {
    id: "enterprise_contracts.external_contract_ref",
    kind: "column",
    detail: 'column public."enterprise_contracts"."external_contract_ref" must exist',
    requiredBy: "every contract read selects it through the Prisma client",
    suppliedBy: "20281104000100_enterprise_contract_record",
  },
  {
    id: "enterprise_contracts.status_before_termination",
    kind: "column",
    detail: 'column public."enterprise_contracts"."status_before_termination" must exist',
    requiredBy: "every contract read selects it through the Prisma client",
    suppliedBy: "20281104000100_enterprise_contract_record",
  },
  // 20281104000200 — PROV-017: the two fields the demo form requires, kept with the lead. EXPAND.
  {
    id: "demo_requests.primary_interest",
    kind: "column",
    detail: 'column public."demo_requests"."primary_interest" must exist',
    requiredBy: "every demo request read selects it through the Prisma client",
    suppliedBy: "20281104000200_demo_request_qualification",
  },
  {
    id: "demo_requests.organization_type",
    kind: "column",
    detail: 'column public."demo_requests"."organization_type" must exist',
    requiredBy: "every demo request read selects it through the Prisma client",
    suppliedBy: "20281104000200_demo_request_qualification",
  },
  // 20281102000000 — a review reaches storage only after a person asks for it.
  {
    id: "destruction_reviews.execution_requested_at_utc",
    kind: "column",
    detail: 'column public."destruction_reviews"."execution_requested_at_utc" must exist',
    requiredBy: "the destruction sweep and executor read this to see that a person asked for execution",
    suppliedBy: "20281102000000_destruction_governance_truth",
  },
  // 20281106000000 — the sealed OIDC client secret.
  {
    id: "sso_connections.client_secret_sealed",
    kind: "column",
    detail: 'column public."sso_connections"."client_secret_sealed" must exist',
    requiredBy: "every read of an SSO connection selects this column",
    suppliedBy: "20281106000000_sso_client_secret_sealed",
  },
  /**
   * THE 20281121* REMEDIATION RELEASE (0376721d9) — sixteen expand-only
   * migrations, none of which was declared here when the release shipped. The
   * gate therefore PASSED against the previous schema, the new API would have
   * answered P2022 on the first mapped column (e.g. subscriptions.
   * provider_intent_key), and the only remaining guard was the worker's
   * migration-head check — which runs AFTER the deploy script has already
   * replaced the API.
   *
   * Every mapped column is declared because every Prisma read of its model
   * selects it. Unique indexes are declared where the code's correctness rests
   * on them (an upsert key or an insert-first claim), asserted as UNIQUE, and
   * the partial claim index also as PARTIAL — it is raw-SQL-owned
   * (docs/architecture/raw-schema-ownership.json), so the datamodel never
   * declares it and only this check can tell that it is missing.
   */
  newColumn(
    "external_identity_mappings",
    "link_source",
    "every identity-mapping read selects it; the self-serve link refusal (PRO-A2-02) reads it",
    "20281121010000_external_identity_link_source",
  ),
  newColumn(
    "authenticated_sessions",
    "parent_session_id_hash",
    "every session read selects it; web sign-out ends the extension sessions it parented",
    "20281121020000_extension_session_parent",
  ),
  {
    id: "authenticated_sessions_user_id_parent_session_id_hash_idx",
    kind: "index",
    detail:
      'index "authenticated_sessions_user_id_parent_session_id_hash_idx" must exist on public."authenticated_sessions"',
    requiredBy: "sign-out finds the child extension sessions of a user by (user_id, parent_session_id_hash)",
    suppliedBy: "20281121020000_extension_session_parent",
  },
  newColumn(
    "subscriptions",
    "provider_intent_key",
    "every subscription read selects it; provider calls reuse this idempotency key",
    "20281121030000_subscription_provider_intent_key",
  ),
  newColumn(
    "subscriptions",
    "provider_intent_at_utc",
    "every subscription read selects it",
    "20281121030000_subscription_provider_intent_key",
  ),
  newColumn(
    "subscriptions",
    "customer_cancel_requested_at_utc",
    "every subscription read selects it; the billing sweep holds read it",
    "20281121030100_subscription_customer_cancel_request",
  ),
  newColumn(
    "evidence_exchange_packages",
    "disclosure_profile",
    "every exchange package read selects it; the builder projects EXTERNAL_DISCLOSURE from it",
    "20281121040000_exchange_package_disclosure_profile",
  ),
  newColumn(
    "evidence_extracted_texts",
    "source_part_id",
    "every extracted-text read selects it; per-part extraction claims are keyed on it",
    "20281121050000_extracted_text_source_part",
  ),
  {
    id: "evidence_extracted_texts_part_claim_uniq",
    kind: "index",
    detail:
      'partial UNIQUE index "evidence_extracted_texts_part_claim_uniq" must exist on public."evidence_extracted_texts"',
    requiredBy:
      "of two concurrent extractions of one part exactly one claim may win; raw-owned, so the datamodel never declares it",
    suppliedBy: "20281121050000_extracted_text_source_part",
  },
  newColumn(
    "evidence",
    "released_objects_removed_at_utc",
    "every evidence read selects it; the released-capture reaper records its deletions here",
    "20281121060000_evidence_released_objects_removed",
  ),
  newColumn(
    "case_siu_exports",
    "includes_pii",
    "every SIU export read selects it",
    "20281121070000_siu_export_disclosure_facts",
  ),
  newColumn(
    "case_siu_exports",
    "included_evidence_ids",
    "every SIU export read selects it",
    "20281121070000_siu_export_disclosure_facts",
  ),
  newTable(
    "workspace_ownership_offers",
    "workspace ownership transfer creates and reads offers here",
    "20281121100000_workspace_ownership_offers",
  ),
  newTable(
    "coding_value_history",
    "every coding value write appends its history here",
    "20281121110000_coding_value_history",
  ),
  newTable(
    "redaction_page_previews",
    "redaction page previews are requested and read here",
    "20281121110100_redaction_page_previews",
  ),
  {
    id: "redaction_page_previews_project_id_page_index_key",
    kind: "index",
    detail:
      'UNIQUE index "redaction_page_previews_project_id_page_index_key" must exist on public."redaction_page_previews"',
    requiredBy: "a preview request upserts on (project_id, page_index)",
    suppliedBy: "20281121110100_redaction_page_previews",
  },
  newColumn(
    "governance_reconciliation_runs",
    "heartbeat_at_utc",
    "every reconciliation-run read selects it; a live run is judged by its heartbeat",
    "20281121120000_reconciliation_run_heartbeat",
  ),
  newColumn(
    "evidence_exchange_packages",
    "quota_reserved_period_start_utc",
    "every exchange package read selects it; the package quota is reserved at request time",
    "20281121130000_exchange_package_quota_reservation",
  ),
  {
    id: "governance_reconciliation_kind.archive_restore",
    kind: "enum_value",
    detail: 'enum "GovernanceReconciliationKind" must contain ARCHIVE_RESTORE',
    requiredBy: "the worker's archive-restore sweep claims its run through the shared reconciliation-run authority",
    suppliedBy: "20281121130100_archive_restore_reconciliation_kind",
  },
  newColumn(
    "report_generation_requests",
    "storage_reserved_bytes",
    "every generation request read selects it; storage is reserved at request time",
    "20281121130200_report_request_storage_reservation",
  ),
  newColumn(
    "operational_workflow_events",
    "idempotency_token",
    "every workflow event read selects it",
    "20281121140000_ops_idempotency_reservation",
  ),
  {
    id: "operational_workflow_events_team_id_idempotency_token_key",
    kind: "index",
    detail:
      'UNIQUE index "operational_workflow_events_team_id_idempotency_token_key" must exist on public."operational_workflow_events"',
    requiredBy: "a workflow action is reserved by inserting its token first; without uniqueness a retry acts twice",
    suppliedBy: "20281121140000_ops_idempotency_reservation",
  },
  newColumn(
    "bulk_operational_action_runs",
    "idempotency_token",
    "every bulk action run read selects it",
    "20281121140000_ops_idempotency_reservation",
  ),
  {
    id: "bulk_operational_action_runs_team_id_idempotency_token_key",
    kind: "index",
    detail:
      'UNIQUE index "bulk_operational_action_runs_team_id_idempotency_token_key" must exist on public."bulk_operational_action_runs"',
    requiredBy: "a bulk run is reserved by inserting its token first; without uniqueness a retry acts twice",
    suppliedBy: "20281121140000_ops_idempotency_reservation",
  },
  // M676 (DEC-04) — a derived-artifact job reserves its bytes on the derived
  // row under the workspace capacity lock before it writes the object.
  newColumn(
    "evidence_part_derived_assets",
    "storage_reserved_bytes",
    "both usage meters sum live derived reservations; the derived settling write clears it",
    "20281122000000_derived_asset_storage_reservation",
  ),
  newColumn(
    "evidence_part_derived_assets",
    "storage_reserved_at_utc",
    "a derived reservation counts only while younger than the run lease",
    "20281122000000_derived_asset_storage_reservation",
  ),
  // PRO-A2-02 (owner decision A) — every reader of a self-serve Organization
  // IdP link (OIDC / SAML sign-in, IdP step-up, SCIM reach) reads the owner's
  // consent row; without the table every such link is refused.
  newTable(
    "identity_link_consents",
    "every self-serve Organization IdP link is honoured only on a live owner consent row here",
    "20281123010000_identity_link_consents",
  ),
  // MATRIX-M054 (owner decision B) — every step-up challenge write records
  // whether the caller pinned the factor, and the TOTP check reads it.
  newColumn(
    "step_up_challenges",
    "factor_pinned",
    "every workspace step-up challenge start writes it; an explicitly pinned TOTP challenge is answered by that factor only",
    "20281123020000_step_up_challenge_factor_pinned",
  ),
  // NEW-RG-26-4 (owner decision E) — organization ownership moves only by an
  // offer the recipient accepts; every offer/accept/decline/cancel reads it.
  newTable(
    "organization_ownership_offers",
    "organization ownership transfer writes an offer here and moves nothing until the recipient accepts",
    "20281123030000_organization_ownership_offers",
  ),
  // MATRIX-M626 (owner decision I) — the destruction approval resolver reads a
  // sealed team-less record's owner approval; the owner's call writes it.
  newTable(
    "evidence_owner_destruction_approvals",
    "every destruction of a sealed team-less record is approved only by its owner's row here",
    "20281123050000_evidence_owner_destruction_approval",
  ),
  {
    id: "evidence_owner_destruction_approvals_cycle_key",
    kind: "index",
    detail:
      'UNIQUE index "evidence_owner_destruction_approvals_cycle_key" must exist on public."evidence_owner_destruction_approvals"',
    requiredBy: "one owner approval per record per trash cycle; the approval call looks it up by this key",
    suppliedBy: "20281123050000_evidence_owner_destruction_approval",
  },
  // FINAL-VERIFY-2 closure — the durable intent of a derived write. Both
  // usage meters sum OPEN intents; the worker's reservation writes one and
  // names it on the derived row.
  newTable(
    "derived_asset_storage_intents",
    "both usage meters sum OPEN derived write intents; the worker's derived reservation writes one",
    "20281123060000_derived_asset_storage_intent",
  ),
  newColumn(
    "evidence_part_derived_assets",
    "storage_reservation_token",
    "a derived reservation names its durable intent; a reservation with a token is counted through the intent",
    "20281123060000_derived_asset_storage_intent",
  ),
  // Stage C (team remediation, T-044) — the decision authority writes the
  // review's first decision time and every review projection reads it.
  newColumn(
    "evidence_review_workflows",
    "first_decided_at_utc",
    "the first-review SLA completes on the first recorded decision; the decision authority writes it",
    "20281124010000_review_first_decided_at",
  ),
  // Review remediation (2026-11-27) — explicit independence on escalations and
  // the explicit Review policies; the second-review rule and eligibility read them.
  newColumn(
    "review_escalations",
    "requires_independent_review",
    "the second-review rule reads whether an escalation requires an independent second decision (NULL = legacy rule)",
    "20281127120000_review_remediation_policy",
  ),
  newColumn(
    "review_escalations",
    "independence_note",
    "the escalation projection shows why independence was requested",
    "20281127120000_review_remediation_policy",
  ),
  newColumn(
    "workspace_governance_policies",
    "review_requires_independent_approval",
    "the second-review rule reads the workspace's explicit two-reviewer policy",
    "20281127120000_review_remediation_policy",
  ),
  newColumn(
    "workspace_governance_policies",
    "review_requires_team_placement",
    "Review eligibility reads whether placement is required on Team/Pro",
    "20281127120000_review_remediation_policy",
  ),
  newColumn(
    "workspace_governance_policies",
    "review_requires_complete_coding",
    "the decision authority reads the complete-coding policy",
    "20281127120000_review_remediation_policy",
  ),
  newColumn(
    "workspace_governance_policies",
    "review_requires_complete_coding_since",
    "complete-coding enforcement applies only to rounds started after it was enabled",
    "20281127120000_review_remediation_policy",
  ),
  // OA-13 (2026-12-06) — the support-access request lifecycle. Every grant read
  // selects these columns, so the release is refused until they exist.
  newColumn(
    "support_access_grants",
    "requested_at_utc",
    "the support-access console and the customer approval page read when access was requested",
    "20281206050000_support_access_request_lifecycle",
  ),
  newColumn(
    "support_access_grants",
    "requested_duration_seconds",
    "approval is bound to the exact duration the operator requested",
    "20281206050000_support_access_request_lifecycle",
  ),
  newColumn(
    "support_access_grants",
    "request_expires_at_utc",
    "an unanswered support-access request lapses at this instant",
    "20281206050000_support_access_request_lifecycle",
  ),
  newColumn(
    "support_access_grants",
    "approval_basis",
    "a customer-approved grant is told apart from an emergency start and from a legacy operator-stated approver",
    "20281206050000_support_access_request_lifecycle",
  ),
  newColumn(
    "support_access_grants",
    "approved_at_utc",
    "the trail shows when the customer approved",
    "20281206050000_support_access_request_lifecycle",
  ),
  newColumn(
    "support_access_grants",
    "emergency_reason",
    "an emergency start without the customer shows its recorded reason to the customer",
    "20281206050000_support_access_request_lifecycle",
  ),
  newColumn(
    "support_access_grants",
    "denied_by_user_id",
    "the customer who denied a request is recorded",
    "20281206050000_support_access_request_lifecycle",
  ),
  newColumn(
    "support_access_grants",
    "denied_at_utc",
    "the trail shows when a request was denied",
    "20281206050000_support_access_request_lifecycle",
  ),
  newColumn(
    "support_access_grants",
    "ended_by_user_id",
    "who revoked a grant or withdrew a request is recorded",
    "20281206050000_support_access_request_lifecycle",
  ),
  newColumn(
    "support_access_grants",
    "ended_by_side",
    "a revocation by the customer is told apart from one by the operator",
    "20281206050000_support_access_request_lifecycle",
  ),
  // Post-release remediation W2 (PRA-A-09) — security-event attribution. Every
  // security event write returns the full row, so these are needed by every
  // API and Worker writer, not only by the timeline that reads them.
  newColumn(
    "security_events",
    "actorKind",
    "a security event records whether a signed-in person, an unauthenticated request or a system process wrote it",
    "20281207020000_security_event_attribution",
  ),
  newColumn(
    "security_events",
    "actorUserId",
    "a security event names its actor only from the request's verified session",
    "20281207020000_security_event_attribution",
  ),
  newColumn(
    "security_events",
    "subjectUserId",
    "a security event keeps the account it is about apart from its actor",
    "20281207020000_security_event_attribution",
  ),
  newColumn(
    "security_events",
    "producer",
    "a system-written security event names the process that wrote it",
    "20281207020000_security_event_attribution",
  ),
  // 20281202090000 — the review insert drift repair (production 2026-12-02, P2011 on the first creates).
  {
    id: "saved_search_views.no_unmapped_required_column",
    kind: "constraint",
    detail:
      'public."saved_search_views" must have no NOT NULL column without a default that the SavedSearchView model does not write',
    requiredBy:
      'every saved Review view create writes only the columns of its model; a required legacy column (production: "teamId", "createdByUserId", "queryJson") refuses it with P2011 (Sentry 165133362)',
    suppliedBy: "20281202090000_review_insert_drift_repair",
  },
  {
    id: "workspace_governance_policies.metadata_redaction_default.nullable",
    kind: "constraint",
    detail: 'column public."workspace_governance_policies"."metadata_redaction_default" must be nullable',
    requiredBy:
      "the first review policy save creates a row with no redaction override (NULL = the default policy); NOT NULL refuses it with P2011 (Sentry 165134509)",
    suppliedBy: "20281202090000_review_insert_drift_repair",
  },
  // Owner administration remediation (2026-12-06) — registration channel
  // (OA-02) and the kept outcome of each lead notification (OA-14). Additive.
  newColumn(
    "users",
    "registration_channel",
    "every account-creation path writes where the account was created; People and Traffic read it",
    "20281206030000_user_registration_channel",
  ),
  newColumn(
    "social_sign_in_nonces",
    "client_channel",
    "a Google / Apple attempt carries its registration channel on the nonce row it already keeps",
    "20281206030000_user_registration_channel",
  ),
  // Post-release remediation W5 (2026-12-07) — support access: the emergency
  // start's two-person escalation and the audit rows a containment transition
  // still owes. Every default select of a grant names the columns.
  newTable(
    "support_access_escalations",
    "an emergency start during the cool-down after a customer revocation needs a second administrator's co-signature",
    "20281207050000_support_access_emergency_policy",
  ),
  newColumn(
    "support_access_grants",
    "owed_audits",
    "a revocation, withdrawal, denial or expiry commits even when an audit sink fails; the owed rows are kept here for the sweep",
    "20281207050000_support_access_emergency_policy",
  ),
  newColumn(
    "support_access_grants",
    "audit_owed_since_utc",
    "the maintenance sweep finds the grants that still owe an audit row",
    "20281207050000_support_access_emergency_policy",
  ),
  newColumn(
    "support_access_grants",
    "escalation_id",
    "an emergency grant names the co-signature it was started under",
    "20281207050000_support_access_emergency_policy",
  ),
  ...["demo_requests", "contact_sales_requests"].flatMap((table) =>
    [
      "notification_email_status",
      "notification_email_error_code",
      "notification_email_attempted_at",
      "auto_reply_status",
      "auto_reply_error_code",
      "webhook_status",
      "webhook_error_code",
    ].map((column) =>
      newColumn(
        table,
        column,
        "a lead's create path records what the provider answered for each notification; the lead inboxes read it",
        "20281206031000_lead_notification_outcome",
      ),
    ),
  ),
  // PRA-D-03 (W7, 2026-12-06) — the capture reaper's skip state for released
  // records in a location it may not change. Additive, nullable.
  ...["released_objects_skipped_at_utc", "released_objects_skip_reason"].map((column) =>
    newColumn(
      "evidence",
      column,
      "every evidence read selects it; the capture reaper records a skipped read-only / unregistered location here",
      "20281207070000_evidence_released_objects_skip",
    ),
  ),
  {
    id: "operational_incidents.last_confirmed_at_utc",
    kind: "column",
    detail: 'column public."operational_incidents"."last_confirmed_at_utc" must exist',
    requiredBy:
      "PRA-D-06 — the source-truth recovery sweep records when a probe CONFIRMED a per-record condition still holds, and the incident projection reads it beside the currency reading; without the column the sweep's confirmation write and every incident read that selects the whole row fail",
    suppliedBy: "20281207060000_operational_incident_last_confirmed",
  },
  // W4 post-release remediation (2026-12-07) — integrity monitoring. Additive.
  {
    id: "audit_chain_verifications.table",
    kind: "table",
    detail: 'table public."audit_chain_verifications" must exist',
    requiredBy:
      "the worker's scheduled FULL audit-chain verification records and resumes its runs in it, the console's Verify records its PARTIAL check in it, and the audit_chain_drift alert rule reads it; without it the scheduled verifier fails every tick and the rule reads 'could not be read'",
    suppliedBy: "20281207040000_audit_chain_verifications",
  },
  {
    id: "ops_alert_delivery_attempts.table",
    kind: "table",
    detail: 'table public."ops_alert_delivery_attempts" must exist',
    requiredBy:
      "every operational alert delivery attempt is recorded in it and the owner monitoring console reads recent outcomes from it; without it delivery history is lost again on every restart (the dispatch itself never waits on the write)",
    suppliedBy: "20281207041000_ops_alert_delivery_attempts",
  },
  newColumn("demo_requests", "email_locale", "stored presentation locale is read by the customer mail or report issuance path", "20281216000000_customer_email_presentation_locale"),
  newColumn("contact_sales_requests", "email_locale", "stored presentation locale is read by the customer mail or report issuance path", "20281216000000_customer_email_presentation_locale"),
  newColumn("external_review_invitation_deliveries", "email_locale", "stored presentation locale is read by the customer mail or report issuance path", "20281216000000_customer_email_presentation_locale"),
  newColumn("report_generation_requests", "render_locale", "stored presentation locale is read by the customer mail or report issuance path", "20281217000000_report_language_snapshot"),
  newColumn("reports", "language_snapshot", "stored presentation locale is read by the customer mail or report issuance path", "20281217000000_report_language_snapshot"),
]);

/**
 * One column requirement whose probe is derived from its id (see the
 * `newColumn` spread at the end of PROBES).
 *
 * @param {string} table
 * @param {string} column
 * @param {string} requiredBy
 * @param {string} suppliedBy
 * @returns {RuntimeSchemaRequirement}
 */
function newColumn(table, column, requiredBy, suppliedBy) {
  return {
    id: `${table}.${column}`,
    kind: "column",
    detail: `column public."${table}"."${column}" must exist`,
    requiredBy,
    suppliedBy,
  };
}

/**
 * @param {string} table
 * @param {string} requiredBy
 * @param {string} suppliedBy
 * @returns {RuntimeSchemaRequirement}
 */
function newTable(table, requiredBy, suppliedBy) {
  return {
    id: `${table}.table`,
    kind: "table",
    detail: `table public."${table}" must exist`,
    requiredBy,
    suppliedBy,
  };
}

/**
 * One 20281028000000 column requirement. Its probe is `columnProbe` below,
 * keyed by the same id.
 *
 * @param {string} table
 * @param {string} column
 * @param {string} requiredBy
 * @returns {RuntimeSchemaRequirement}
 */
function stepUpColumn(table, column, requiredBy) {
  return {
    id: `${table}.${column}`,
    kind: "column",
    detail: `column public."${table}"."${column}" must exist`,
    requiredBy,
    suppliedBy: "20281028000000_team_archive_step_up_assurance",
  };
}

/** The same catalog read every hand-written column probe above makes. */
function columnProbe(table, column) {
  return `
    SELECT 1
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = '${table}'
       AND column_name = '${column}'
     LIMIT 1`;
}

/**
 * A unique index whose single column is `column` — asserted through pg_index,
 * like the idempotency key above, because the property is the uniqueness, not
 * the name a generator chose.
 */
function singleColumnUniqueProbe(table, column) {
  return `
    SELECT 1
      FROM pg_index i
      JOIN pg_class t ON t.oid = i.indrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
      JOIN pg_attribute a
        ON a.attrelid = t.oid
       AND a.attnum = i.indkey[0]
     WHERE n.nspname = 'public'
       AND t.relname = '${table}'
       AND i.indisunique
       AND i.indnatts = 1
       AND a.attname = '${column}'
     LIMIT 1`;
}

/**
 * A CHECK constraint whose DEFINITION matches `likePattern` (a SQL LIKE
 * pattern, quotes already doubled). Asserted by definition because a widened
 * CHECK keeps the name of the narrower one it replaced.
 */
function checkDefinitionProbe(table, conname, likePattern) {
  return `
    SELECT 1
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'public'
       AND t.relname = '${table}'
       AND c.conname = '${conname}'
       AND c.contype = 'c'
       AND pg_get_constraintdef(c.oid) LIKE '${likePattern}'
     LIMIT 1`;
}

/** A table, by name, from the catalog. */
function tableProbe(table) {
  return `
    SELECT 1
      FROM information_schema.tables
     WHERE table_schema = 'public'
       AND table_name = '${table}'
     LIMIT 1`;
}

/** An index, by name, on a table. */
function indexProbe(table, index) {
  return `
    SELECT 1
      FROM pg_indexes
     WHERE schemaname = 'public'
       AND tablename = '${table}'
       AND indexname = '${index}'
     LIMIT 1`;
}

/**
 * A UNIQUE index, by name — the name alone would also match a plain index a
 * hand repair created under it, and the property relied on is the uniqueness.
 * `partial` additionally requires a predicate: without it the index refuses
 * rows the code expects to coexist (FAILED claims, legacy NULL parts).
 */
function uniqueIndexProbe(table, index, partial = false) {
  return `
    SELECT 1
      FROM pg_index i
      JOIN pg_class x ON x.oid = i.indexrelid
      JOIN pg_class t ON t.oid = i.indrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'public'
       AND t.relname = '${table}'
       AND x.relname = '${index}'
       AND i.indisunique${partial ? "\n       AND i.indpred IS NOT NULL" : ""}
     LIMIT 1`;
}

/**
 * The suppliers whose `newColumn`/`newTable` probes are derived from their ids:
 * the 0376721d9 release (20281121*), the release after it (20281122*, M676
 * first), the closure migrations (20281123*, PRO-A2-02 first) and the team
 * remediation (20281124*, stage C first).
 */
const DERIVED_PROBE_SUPPLIER = /^(?:2028112[12347]|2028120[67])\d{6}_/; // + the review remediation (20281127*), the owner-administration remediation (20281206*), the post-release remediation (20281207*)

/**
 * The catalog probes, one per requirement id.
 *
 * Read-only, `information_schema` / `pg_catalog` only, and parameterless — this
 * runs before a release is trusted, so it must not depend on application
 * tables, and must not be able to write anything.
 */
const PROBES = Object.freeze({
  "demo_requests.email_locale": columnProbe("demo_requests", "email_locale"),
  "contact_sales_requests.email_locale": columnProbe("contact_sales_requests", "email_locale"),
  "external_review_invitation_deliveries.email_locale": columnProbe("external_review_invitation_deliveries", "email_locale"),
  "report_generation_requests.render_locale": columnProbe("report_generation_requests", "render_locale"),
  "reports.language_snapshot": columnProbe("reports", "language_snapshot"),
  "teams.closed_at_utc": `
    SELECT 1
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'teams'
       AND column_name = 'closed_at_utc'
     LIMIT 1`,
  "governance_reconciliation_kind.workspace_operations": `
    SELECT 1
      FROM pg_type t
      JOIN pg_enum e ON e.enumtypid = t.oid
     WHERE t.typname = 'GovernanceReconciliationKind'
       AND e.enumlabel = 'WORKSPACE_OPERATIONS'
     LIMIT 1`,
  "incident_scope.type": `
    SELECT 1 FROM pg_type WHERE typname = 'IncidentScope' LIMIT 1`,
  "operational_incidents.scope": `
    SELECT 1
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'operational_incidents'
       AND column_name = 'scope'
     LIMIT 1`,
  operational_incidents_scope_team_status_idx: `
    SELECT 1
      FROM pg_indexes
     WHERE schemaname = 'public'
       AND tablename = 'operational_incidents'
       AND indexname = 'operational_incidents_scope_team_status_idx'
     LIMIT 1`,
  "operational_incidents.metric_snapshot": `
    SELECT 1
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'operational_incidents'
       AND column_name = 'metric_snapshot'
     LIMIT 1`,
  "team_invites.token_hash": `
    SELECT 1
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'team_invites'
       AND column_name = 'token_hash'
     LIMIT 1`,
  "team_invites.revoked_at": `
    SELECT 1
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'team_invites'
       AND column_name = 'revoked_at'
     LIMIT 1`,

  // P3-9 — the two output/commercial tables and the two uniqueness properties
  // that make them correct. Read-only, information_schema / pg_catalog only.
  "report_generation_requests.table": `
    SELECT 1
      FROM information_schema.tables
     WHERE table_schema = 'public'
       AND table_name = 'report_generation_requests'
     LIMIT 1`,
  /*
   * Asserted through pg_index rather than by index NAME.
   *
   * Prisma's `@unique` generates `report_generation_requests_idempotency_key_key`,
   * but the property this release depends on is the UNIQUENESS, not the name a
   * generator chose — and a hand-written migration or a rename would satisfy
   * the requirement while failing a name match. The predicate asks the
   * question the code actually relies on: is there a unique index whose single
   * column is `idempotency_key`.
   */
  "report_generation_requests.idempotency_key_unique": `
    SELECT 1
      FROM pg_index i
      JOIN pg_class t ON t.oid = i.indrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
      JOIN pg_attribute a
        ON a.attrelid = t.oid
       AND a.attnum = i.indkey[0]
     WHERE n.nspname = 'public'
       AND t.relname = 'report_generation_requests'
       AND i.indisunique
       AND i.indnatts = 1
       AND a.attname = 'idempotency_key'
     LIMIT 1`,
  "report_generation_requests.progress_stage": `
    SELECT 1
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'report_generation_requests'
       AND column_name = 'progress_stage'
     LIMIT 1`,
  "verification_packages.disclosure_profile": `
    SELECT 1
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'verification_packages'
       AND column_name = 'disclosure_profile'
     LIMIT 1`,
  "plan_grants.table": `
    SELECT 1
      FROM information_schema.tables
     WHERE table_schema = 'public'
       AND table_name = 'plan_grants'
     LIMIT 1`,
  "evidence.signing_key_sha256": `
    SELECT 1
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'evidence'
       AND column_name = 'signing_key_sha256'
     LIMIT 1`,
  "evidence_part_derived_assets.generation_parameters": `
    SELECT 1
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'evidence_part_derived_assets'
       AND column_name = 'generation_parameters'
     LIMIT 1`,
  "evidence_part_derived_assets.storage_version_id": `
    SELECT 1
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'evidence_part_derived_assets'
       AND column_name = 'storage_version_id'
     LIMIT 1`,
  "evidence_credit_ledger_entries.table": `
    SELECT 1
      FROM information_schema.tables
     WHERE table_schema = 'public'
       AND table_name = 'evidence_credit_ledger_entries'
     LIMIT 1`,
  "evidence_credit_ledger_entries.evidence_id_unique": `
    SELECT 1
      FROM pg_index i
      JOIN pg_class t ON t.oid = i.indrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
      JOIN pg_attribute a
        ON a.attrelid = t.oid
       AND a.attnum = i.indkey[0]
     WHERE n.nspname = 'public'
       AND t.relname = 'evidence_credit_ledger_entries'
       AND i.indisunique
       AND i.indnatts = 1
       AND a.attname = 'evidence_id'
     LIMIT 1`,
  "evidence.acquisition_mode": `
    SELECT 1
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'evidence'
       AND column_name = 'acquisition_mode'
     LIMIT 1`,
  "evidence_parts.artifact_class": `
    SELECT 1
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'evidence_parts'
       AND column_name = 'artifact_class'
     LIMIT 1`,
  "capture_session_status.active": `
    SELECT 1
      FROM pg_type t
      JOIN pg_enum e ON e.enumtypid = t.oid
     WHERE t.typname = 'CaptureSessionStatus'
       AND e.enumlabel = 'ACTIVE'
     LIMIT 1`,
  "capture_sessions.nonce_sha256": `
    SELECT 1
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'capture_sessions'
       AND column_name = 'nonce_sha256'
     LIMIT 1`,
  "reports.acquisition_mode_snapshot": `
    SELECT 1
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'reports'
       AND column_name = 'acquisition_mode_snapshot'
     LIMIT 1`,
  "capture_device_attestations.verifier_version": `
    SELECT 1
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'capture_device_attestations'
       AND column_name = 'verifier_version'
     LIMIT 1`,
  "evidence_part_derived_assets.variant_uk": `
    SELECT 1
      FROM pg_indexes
     WHERE schemaname = 'public'
       AND tablename = 'evidence_part_derived_assets'
       AND indexname = 'evidence_part_derived_assets_team_part_kind_variant_uk'
     LIMIT 1`,
  "verification_packages.state": `
    SELECT 1
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'verification_packages'
       AND column_name = 'state'
     LIMIT 1`,
  "verification_packages.external_version_key": `
    SELECT 1
      FROM pg_indexes
     WHERE schemaname = 'public'
       AND tablename = 'verification_packages'
       AND indexname = 'verification_packages_external_version_key'
     LIMIT 1`,
  "signing_keys.purpose": `
    SELECT 1
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'signing_keys'
       AND column_name = 'purpose'
     LIMIT 1`,
  "evidence.ots_chain_verification_status": `
    SELECT 1
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'evidence'
       AND column_name = 'ots_chain_verification_status'
     LIMIT 1`,
  "operational_incidents.message_code": `
    SELECT 1
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'operational_incidents'
       AND column_name = 'message_code'
     LIMIT 1`,
  "evidence.verification_ref": `
    SELECT 1
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'evidence'
       AND column_name = 'verification_ref'
     LIMIT 1`,
  "evidence.verification_disclosure_mode": `
    SELECT 1
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'evidence'
       AND column_name = 'verification_disclosure_mode'
     LIMIT 1`,
  "verification_share_tokens.allow_original_download": `
    SELECT 1
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'verification_share_tokens'
       AND column_name = 'allow_original_download'
     LIMIT 1`,
  "evidence_archive_restore_requests.table": `
    SELECT 1
      FROM information_schema.tables
     WHERE table_schema = 'public'
       AND table_name = 'evidence_archive_restore_requests'
     LIMIT 1`,
  "capture_sessions.client_attempt_id": `
    SELECT 1
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'capture_sessions'
       AND column_name = 'client_attempt_id'
     LIMIT 1`,

  // 20281028000000 — team archive and step-up assurance.
  "mfa_factor_kind.passkey": `
    SELECT 1
      FROM pg_type t
      JOIN pg_enum e ON e.enumtypid = t.oid
     WHERE t.typname = 'MfaFactorKind'
       AND e.enumlabel = 'PASSKEY'
     LIMIT 1`,
  /*
   * The CHECK is asserted by its DEFINITION, not its name: the pre-widening
   * constraint has the same name and is exactly what must be refused. The
   * migration compares `"kind"::text = 'PASSKEY'`, so the definition names the
   * label as a string literal.
   */
  "mfa_factors_kind_payload_chk.passkey": `
    SELECT 1
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE n.nspname = 'public'
       AND t.relname = 'mfa_factors'
       AND c.conname = 'mfa_factors_kind_payload_chk'
       AND c.contype = 'c'
       AND pg_get_constraintdef(c.oid) LIKE '%''PASSKEY''%'
     LIMIT 1`,
  "mfa_webauthn_credentials.table": `
    SELECT 1
      FROM information_schema.tables
     WHERE table_schema = 'public'
       AND table_name = 'mfa_webauthn_credentials'
     LIMIT 1`,
  "mfa_webauthn_credentials.credential_id_unique": singleColumnUniqueProbe("mfa_webauthn_credentials", "credential_id"),
  "mfa_webauthn_credentials.factor_id_unique": singleColumnUniqueProbe("mfa_webauthn_credentials", "factor_id"),
  // 20281029000000 — the combined screen recording (CHECKs by definition).
  "media_intelligence_runs_kind_bounded.combine_screen_recording": checkDefinitionProbe(
    "media_intelligence_runs",
    "media_intelligence_runs_kind_bounded",
    "%''combine_screen_recording''%",
  ),
  "evidence_part_derived_assets_kind_bounded.screen_recording_combined": checkDefinitionProbe(
    "evidence_part_derived_assets",
    "evidence_part_derived_assets_kind_bounded",
    "%''screen_recording_combined''%",
  ),
  "evidence_part_derived_assets_size_bounded.combined_ceiling": checkDefinitionProbe(
    "evidence_part_derived_assets",
    "evidence_part_derived_assets_size_bounded",
    "%671088640%",
  ),
  // 20281030000000 — billing remediation.
  "subscriptions.provider_schedule_id": columnProbe("subscriptions", "provider_schedule_id"),
  "payments.refunded_amount_cents": columnProbe("payments", "refunded_amount_cents"),
  "subscriptions.addon_end_consent_plan": columnProbe("subscriptions", "addon_end_consent_plan"),
  "workspace_storage_addons.depends_on_plan_grant_id": columnProbe("workspace_storage_addons", "depends_on_plan_grant_id"),
  "payment_adjustments.table": `
    SELECT 1
      FROM information_schema.tables
     WHERE table_schema = 'public'
       AND table_name = 'payment_adjustments'
     LIMIT 1`,
  "billing_provider_binding_checks.table": `
    SELECT 1
      FROM information_schema.tables
     WHERE table_schema = 'public'
       AND table_name = 'billing_provider_binding_checks'
     LIMIT 1`,
  "billing_provider_customers.currency": columnProbe("billing_provider_customers", "currency"),
  "demo_requests.primary_interest": columnProbe("demo_requests", "primary_interest"),
  "demo_requests.organization_type": columnProbe("demo_requests", "organization_type"),
  "enterprise_contracts.external_contract_ref": columnProbe("enterprise_contracts", "external_contract_ref"),
  "enterprise_contracts.status_before_termination": columnProbe("enterprise_contracts", "status_before_termination"),
  "users.credential_proven_at_utc": columnProbe("users", "credential_proven_at_utc"),
  "organizations.pending_enterprise_workspace_name": columnProbe("organizations", "pending_enterprise_workspace_name"),
  "destruction_reviews.execution_requested_at_utc": columnProbe("destruction_reviews", "execution_requested_at_utc"),
  "sso_connections.client_secret_sealed": columnProbe("sso_connections", "client_secret_sealed"),
  "billing_provider_customers.table": `
    SELECT 1
      FROM information_schema.tables
     WHERE table_schema = 'public'
       AND table_name = 'billing_provider_customers'
     LIMIT 1`,
  ...Object.fromEntries(
    RUNTIME_SCHEMA_REQUIREMENTS.filter(
      (r) => r.kind === "column" && r.suppliedBy === "20281028000000_team_archive_step_up_assurance",
    ).map((r) => {
      const [table, column] = r.id.split(".");
      return [r.id, columnProbe(table, column)];
    }),
  ),
  // 20281121* — the 0376721d9 remediation release, and 20281122* after it.
  // Columns and tables are derived from their ids (`newColumn` / `newTable`); indexes and the enum
  // value are written out.
  ...Object.fromEntries(
    RUNTIME_SCHEMA_REQUIREMENTS.filter(
      (r) => (r.kind === "column" || r.kind === "table") && DERIVED_PROBE_SUPPLIER.test(r.suppliedBy),
    ).map((r) => {
      const [table, column] = r.id.split(".");
      return [r.id, r.kind === "table" ? tableProbe(table) : columnProbe(table, column)];
    }),
  ),
  authenticated_sessions_user_id_parent_session_id_hash_idx: indexProbe(
    "authenticated_sessions",
    "authenticated_sessions_user_id_parent_session_id_hash_idx",
  ),
  evidence_extracted_texts_part_claim_uniq: uniqueIndexProbe(
    "evidence_extracted_texts",
    "evidence_extracted_texts_part_claim_uniq",
    true,
  ),
  redaction_page_previews_project_id_page_index_key: uniqueIndexProbe(
    "redaction_page_previews",
    "redaction_page_previews_project_id_page_index_key",
  ),
  operational_workflow_events_team_id_idempotency_token_key: uniqueIndexProbe(
    "operational_workflow_events",
    "operational_workflow_events_team_id_idempotency_token_key",
  ),
  evidence_owner_destruction_approvals_cycle_key: uniqueIndexProbe(
    "evidence_owner_destruction_approvals",
    "evidence_owner_destruction_approvals_cycle_key",
  ),
  bulk_operational_action_runs_team_id_idempotency_token_key: uniqueIndexProbe(
    "bulk_operational_action_runs",
    "bulk_operational_action_runs_team_id_idempotency_token_key",
  ),
  "governance_reconciliation_kind.archive_restore": `
    SELECT 1
      FROM pg_type t
      JOIN pg_enum e ON e.enumtypid = t.oid
     WHERE t.typname = 'GovernanceReconciliationKind'
       AND e.enumlabel = 'ARCHIVE_RESTORE'
     LIMIT 1`,

  // 20281202090000 — satisfied when the table exists and no required column lies outside the model.
  "saved_search_views.no_unmapped_required_column": `
    SELECT 1
     WHERE to_regclass('public.saved_search_views') IS NOT NULL
       AND NOT EXISTS (
         SELECT 1
           FROM information_schema.columns
          WHERE table_schema = 'public'
            AND table_name = 'saved_search_views'
            AND is_nullable = 'NO'
            AND column_default IS NULL
            AND is_identity = 'NO'
            AND is_generated = 'NEVER'
            AND column_name NOT IN ('id', 'team_id', 'created_by_user_id', 'name', 'description', 'visibility',
                                    'scope', 'query_json', 'pinned', 'last_used_at_utc', 'created_at', 'updated_at'))`,
  "workspace_governance_policies.metadata_redaction_default.nullable": `
    SELECT 1
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'workspace_governance_policies'
       AND column_name = 'metadata_redaction_default'
       AND is_nullable = 'YES'
     LIMIT 1`,
});

/**
 * Check every requirement against a database.
 *
 * `probe` is injected rather than a client being constructed here, for two
 * reasons: the caller owns the connection lifetime, and the four cases this
 * has to get right — previous schema, fully migrated, half-applied each way —
 * are then provable without a database at all.
 *
 * @param {(sql: string) => Promise<boolean>} probe resolves true when the
 *   object exists. It MAY reject; a rejection is treated as "cannot establish
 *   the schema", which fails closed.
 * @returns {Promise<{ ok: boolean, missing: RuntimeSchemaRequirement[], indeterminate: string[] }>}
 */
export async function checkRuntimeSchemaRequirements(probe) {
  const missing = [];
  const indeterminate = [];
  for (const requirement of RUNTIME_SCHEMA_REQUIREMENTS) {
    const sql = PROBES[requirement.id];
    if (!sql) {
      // A requirement with no probe would pass silently, which is the failure
      // mode this whole module exists to remove.
      indeterminate.push(requirement.id);
      continue;
    }
    let present;
    try {
      present = await probe(sql);
    } catch {
      // FAIL CLOSED. "The check errored" is not "the object is there"; the
      // ERROR ITSELF is deliberately not carried forward — see
      // `describeRuntimeSchemaFailure`.
      indeterminate.push(requirement.id);
      continue;
    }
    if (!present) missing.push(requirement);
  }
  return { ok: missing.length === 0 && indeterminate.length === 0, missing, indeterminate };
}

/**
 * The operator-facing explanation. BOUNDED and ACTIONABLE.
 *
 * It names what is absent, which migration supplies it, and what to run. It
 * never contains a driver message: a raw database error is the wrong thing to
 * put in front of a person deciding whether to roll forward, and it is the
 * wrong thing to leak anywhere a user can see. The caller has the exception if
 * it wants it for a log.
 *
 * @param {{ missing: RuntimeSchemaRequirement[], indeterminate: string[] }} result
 */
export function describeRuntimeSchemaFailure(result) {
  const lines = [];
  if (result.missing.length > 0) {
    lines.push(
      `the database is missing ${result.missing.length} object(s) this release requires:`,
    );
    for (const r of result.missing) {
      lines.push(`  - ${r.detail}`);
      lines.push(`      needed because: ${r.requiredBy}`);
      lines.push(`      supplied by:    ${r.suppliedBy}`);
    }
  }
  if (result.indeterminate.length > 0) {
    lines.push(
      `could not establish ${result.indeterminate.length} requirement(s): ` +
        `${result.indeterminate.join(", ")} — treated as absent`,
    );
  }
  // The 20271222 → 20271223 order is a real constraint (an enum value must be
  // committed before it is used), so it is stated when either is missing —
  // and ONLY then: naming it for, say, a missing UC column sends an operator
  // to two unrelated migrations.
  const operationsPair = [...result.missing.map((r) => r.suppliedBy), ...result.indeterminate].some((s) =>
    /^2027122[23]0000/.test(String(s)),
  );
  lines.push(
    operationsPair
      ? "apply the migrations in order (20271222000000, commit, then 20271223000000) " +
          "before deploying API and Worker; deploy Web afterward."
      : "apply the migrations named under 'supplied by', in timestamp order, " +
          "before deploying API and Worker; deploy Web afterward.",
  );
  return lines.join("\n");
}
