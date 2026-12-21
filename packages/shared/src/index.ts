/**
 * PHASE 13 (NEW-060) — MUST STAY THE FIRST IMPORT IN THIS FILE.
 *
 * It configures Zod before any schema is constructed. Zod reads its
 * eval-capability probe (`new Function("")`) while BUILDING an object schema,
 * and this file builds one at module scope a few lines below — so an import
 * placed after `import { z }` would still let the probe fire and re-open the
 * strict-CSP `script-src` violation on every page that loads a shared schema.
 * See `./zod-runtime-config.ts`.
 */
import "./zod-runtime-config.js";

import { z } from "zod";

export const PROOVRA_BRAND = {
  name: "Proovra",
  domain: "proovra.com",
  tagline: "Capture truth. Prove it forever.",
} as const;

export const SUPPORT_EMAILS = {
  support: "support@proovra.com",
  legal: "legal@proovra.com",
  admin: "admin@proovra.com",
  security: "security@proovra.com",
} as const;

export const EvidenceTypeSchema = z.enum(["PHOTO", "VIDEO", "AUDIO", "DOCUMENT"]);
export type EvidenceType = z.infer<typeof EvidenceTypeSchema>;

export const LegalVersionsSchema = z.object({
  termsVersion: z.string().min(1),
  privacyVersion: z.string().min(1),
  cookiesVersion: z.string().min(1),
});
export type LegalVersions = z.infer<typeof LegalVersionsSchema>;

export * from "./i18n.js";

// Phase HOME-RECORDS-BY-TYPE — shared classifier so the backend
// aggregation service and the frontend view-model use one definition.
export {
  RECORDS_BY_TYPE_CATEGORIES,
  classifyEvidenceCategory,
  emptyRecordsByTypeAggregate,
  type RecordsByTypeCategory,
  type RecordsByTypeAggregate,
} from "./records-by-type-classifier.js";

// PROOVRA Phase 2 — Target Domain Blueprint architectural constants.
// See docs/architecture/proovra-domain-model.md
export {
  TARGET_WORKSPACE_KINDS,
  LEGACY_WORKSPACE_SCOPES,
  FORBIDDEN_WORKSPACE_KIND_TOKENS,
  FORBIDDEN_WORKSPACE_KIND_UI_STRINGS,
  isPersonalWorkspaceKind,
  isOrganizationWorkspaceKind,
  assertTargetWorkspaceKind,
  coerceLegacyScopeToTargetKind,
} from "./architecture/workspace-kinds.js";
export type {
  TargetWorkspaceKind,
  LegacyWorkspaceScope,
  ForbiddenWorkspaceKindToken,
} from "./architecture/workspace-kinds.js";

// Canonical TENANT/DOMAIN workspace-kind normalizer (relocated from
// shared-billing 2026-07-22 — classification is a domain fact, not a
// commercial conclusion). Single implementation for API + worker.
export {
  normalizeWorkspaceKind,
  type NormalizedWorkspaceKind,
  type WorkspaceKindNormalizationInput,
} from "./workspace-kind.js";

// PHASE 12 CORRECTIVE PASS §1 (ARCH-001 + LEGACY-001, 2026-08-07) — the ONE
// bounded, versioned, read-only, metered compatibility adapter for the retired
// PERSONAL|TEAM workspace vocabulary. It can produce a legacy string; it can
// never consume one, authorize with one, or persist one.
export * from "./legacy-workspace-vocabulary.js";

// The ONE authority for how each Workspace kind ends (no self-service hard
// delete for any kind). The API refuses and projects from it; clients render.
export * from "./workspace-lifecycle-policy.js";
export * from "./collaboration-teams-kpi.js";

// PROOVRA Phase 3 — Canonical denial vocabulary (Stage 3).
// See docs/architecture/architecture-invariants.md (INV-9).
export {
  DENIAL_REASONS,
  denialReasonCopy,
  denialReasonHeadline,
  denialReasonGuidance,
  accessStateToDenialReason,
  accessGateKindToDenialReason,
  authorizationDenialCodeToDenialReason,
  anyDenialToCanonical,
} from "./architecture/denial-vocabulary.js";
export type {
  DenialReason,
  DenialCopy,
} from "./architecture/denial-vocabulary.js";

// PROOVRA Phase 3 — Canonical TOM persona projection (Stage 4).
// See docs/architecture/architecture-invariants.md (INV-4) and
// docs/architecture/proovra-domain-model.md (TOM personas).
export {
  TOM_PERSONA_KINDS,
  projectTomPersona,
  tomPersonaLabel,
  tomPersonaShortLabel,
  isSoloTomPersona,
  isOrgTomPersona,
} from "./architecture/canonical-persona.js";
export type {
  TomPersonaKind,
  TomPersonaProjectionInput,
} from "./architecture/canonical-persona.js";

// PROOVRA Phase 5 — Collaboration Team canonical vocabulary.
export {
  COLLABORATION_TEAM_ROLES,
  COLLABORATION_TEAM_MANAGE_ROLES,
  COLLABORATION_TEAM_ASSIGN_ROLES,
  COLLABORATION_TEAM_TRANSFER_LEAD_ROLES,
  COLLABORATION_TEAM_STATUSES,
  COLLABORATION_TEAM_MEMBER_STATUSES,
  COLLABORATION_TEAM_TYPES,
  COLLABORATION_TEAM_INVITE_CHANNELS,
  COLLABORATION_TEAM_INVITE_STATUSES,
  COLLABORATION_TEAM_DELIVERY_STATUSES,
  COLLABORATION_TEAM_ASSIGNMENT_STATUSES,
  COLLABORATION_TEAM_ASSIGNMENT_PRIORITIES,
  COLLABORATION_TEAM_ASSIGNMENT_TARGETS,
  COLLABORATION_TEAM_ACTIVITY_EVENT_TYPES,
  COLLABORATION_TEAM_INVITE_TOKEN_PREFIX,
  COLLABORATION_TEAM_INVITE_TOKEN_RANDOM_BYTES,
  collaborationTeamRoleHasPermission,
  listCollaborationTeamRolePermissions,
  isWellFormedCollaborationTeamInviteToken,
  renderCollaborationTeamInvitationSmsBody,
  // Phase 7 additions
  COLLABORATION_TEAM_COMMENT_TARGETS,
  COLLABORATION_TEAM_COMMENT_STATUSES,
  COLLABORATION_TEAM_MENTION_TYPES,
  COLLABORATION_TEAM_NOTIFICATION_TYPES,
  COLLABORATION_TEAM_DIGEST_MODES,
  COLLABORATION_TEAM_GUEST_STATUSES,
  COLLABORATION_TEAM_ACCESS_REVIEW_STATUSES,
  COLLABORATION_TEAM_ACCESS_REVIEW_DECISIONS,
  COLLABORATION_TEAM_SPECIAL_MENTIONS,
  parseCollaborationTeamMentionHandles,
  isSpecialCollaborationTeamMention,
  sanitiseCollaborationTeamCommentBody,
  buildCollaborationTeamUserDirectoryEntry,
} from "./collaboration-team.js";
export type {
  CollaborationTeamRole,
  CollaborationTeamStatus,
  CollaborationTeamMemberStatus,
  CollaborationTeamType,
  CollaborationTeamInviteChannel,
  CollaborationTeamInviteStatus,
  CollaborationTeamDeliveryStatus,
  CollaborationTeamAssignmentStatus,
  CollaborationTeamAssignmentPriority,
  CollaborationTeamAssignmentTarget,
  CollaborationTeamActivityEventType,
  CollaborationTeamPermission,
  // Phase 7 type additions
  CollaborationTeamCommentTarget,
  CollaborationTeamCommentStatus,
  CollaborationTeamMentionType,
  CollaborationTeamNotificationType,
  CollaborationTeamDigestMode,
  CollaborationTeamGuestStatus,
  CollaborationTeamAccessReviewStatus,
  CollaborationTeamAccessReviewDecision,
  CollaborationTeamSpecialMention,
  CollaborationTeamUserDirectoryEntry,
} from "./collaboration-team.js";

// PROOVRA Phase 10 — Canonical billing-guard error codes for the
// /v1/collaboration-teams mutation surface. The structured error thrown
// by services/api/src/services/collaboration-team/billing-guards.ts uses
// these codes as its bounded `.code` union.
export {
  COLLABORATION_TEAM_BILLING_ERROR_CODES,
  COLLABORATION_TEAM_BILLING_ERROR_HTTP_STATUS,
  COLLABORATION_TEAM_BILLING_UPGRADE_CTA,
  isCollaborationTeamBillingErrorCode,
} from "./collaboration-team-billing-codes.js";
export type { CollaborationTeamBillingErrorCode } from "./collaboration-team-billing-codes.js";

// The WORKSPACE invitation contract — one vocabulary for the API that decides
// and the public /invite/[token] page that renders. The public page used to
// classify outcomes by substring match over the human-readable message, so
// rewording a sentence in the service silently reclassified a state in the
// browser; the refusal union lives here so neither side can drift.
export {
  WORKSPACE_INVITE_TOKEN_PREFIX,
  WORKSPACE_INVITATION_LOOKUP_STATES,
  WORKSPACE_INVITATION_REFUSAL_CODES,
  WORKSPACE_INVITATION_RETRYABLE_CODES,
  isWellFormedWorkspaceInviteToken,
  isWorkspaceInvitationRefusalCode,
  maskInvitedEmail,
} from "./workspace-invitation-contract.js";
export type {
  WorkspaceInvitationLookup,
  WorkspaceInvitationLookupState,
  WorkspaceInvitationContext,
  WorkspaceInvitationRefusalCode,
} from "./workspace-invitation-contract.js";
export type {
  OrganizationInvitationLookup,
  OrganizationInvitationContext,
  OrganizationInvitationWorkspaceGrant,
  OrganizationInvitationPolicyFacts,
} from "./organization-invitation-contract.js";
export {
  resolveInvitationView,
  isRetryableRefusal,
  classifyWorkspaceEntryRefusal,
} from "./workspace-invitation-view.js";
export type {
  InvitationEntryBlock,
  InvitationEntryOutcome,
  InvitationAuthState,
  InvitationLookupOutcome,
  InvitationAcceptOutcome,
  ResolveInvitationInput,
  InvitationViewKind,
  InvitationAction,
  InvitationView,
} from "./workspace-invitation-view.js";

// PROOVRA Phase 10 — Shared (cross-surface) billing error-code vocabulary.
// Broader than the collaboration-team union: includes UPGRADE_REQUIRED as
// the generic catch-all for non-collaboration-team billing-guarded
// surfaces. See packages/shared/src/billing-errors.ts.
export {
  BILLING_ERROR_CODES,
  BILLING_ERROR_HTTP_STATUS,
  BILLING_ERROR_UPGRADE_CTA,
  isBillingErrorCode,
} from "./billing-errors.js";
export type { BillingErrorCode } from "./billing-errors.js";

export {
  CAPTURE_LOCATION_MAP_ATTRIBUTION,
  CAPTURE_LOCATION_LOCAL_RENDER_LABEL,
  CAPTURE_LOCATION_REPORT_MAP_UNAVAILABLE_LABEL,
  CAPTURE_LOCATION_REPORT_MAP_UNAVAILABLE_NOTE,
  CAPTURE_LOCATION_CONTEXT_DESCRIPTION,
  CAPTURE_LOCATION_LEGAL_BOUNDARY,
  CAPTURE_LOCATION_SHORT_BOUNDARY,
  CAPTURE_LOCATION_SOURCE_LABEL,
  CAPTURE_LOCATION_STATUS_LABEL,
  buildCaptureLocationDisplayModel,
  buildCaptureLocationReportViewport,
  type CaptureLocationReportViewport,
  buildCaptureLocationExternalMapUrl,
  buildCaptureLocationGeoUri,
  buildCaptureLocationMapDataUrl,
  buildCaptureLocationMapSvg,
  buildCaptureLocationPdfFallbackSvg,
  buildCaptureLocationStaticMapFallbackSvg,
  formatCaptureLocationAccuracy,
  formatCaptureLocationCoordinate,
  hasCaptureLocationMetadata,
  EVIDENCE_LOCATION_STATES,
  EVIDENCE_LOCATION_STATE_PRESENTATION,
  LOCATION_REQUEST_OUTCOMES,
  LOCATION_REQUIREMENT_LEVELS,
  isValidCaptureCoordinatePair,
  resolveApprovedTileTemplate,
  PUBLIC_TILE_PROVIDER_HOSTS,
  PUBLIC_INTERACTIVE_TILE_TEMPLATE,
  PUBLIC_MAP_CONSENT_NOTICE,
  resolveInteractiveMapTileSource,
  OPENSTREETMAP_TILE_ATTRIBUTION,
  resolveReportMapTileSource,
  type ReportMapTileRefusal,
  type ReportMapTileSource,
  type InteractiveMapTileSource,
  locationRequestOutcomeFromCustody,
  locationProviderMockFromCustody,
  MOCK_LOCATION_DETAIL,
  locationRequirementFromIntakePlan,
  parseLocationRequestOutcome,
  evidenceLocationMeaning,
  resolveEvidenceLocation,
  EVIDENCE_LOCATION_COPY,
  evidenceLocationCopy,
  localizeEvidenceLocation,
  locationRequirementRowValue,
} from "./capture-location.js";

export type {
  CaptureLocationDisplayModel,
  CaptureLocationInput,
  CaptureLocationTile,
  EvidenceLocationCopy,
  EvidenceLocationCopyLocale,
  EvidenceLocationFacts,
  EvidenceLocationPresentation,
  EvidenceLocationState,
  EvidenceLocationTone,
  LocationRequestOutcome,
  LocationRequirementLevel,
} from "./capture-location.js";

export { maskPublicEmail, maskPublicEmailsInText } from "./public-identifiers.js";

// PHASE 12 — POINT 5. `report-queue.ts` is deleted, not moved.
//
// It held a second copy of the report chain's job name, job-id builder, payload
// shape and enqueue decision ladder — every one of which now has exactly one
// definition in `queue-integrity/`. Its payload type in particular
// (`{ evidenceId, forceRegenerate, regenerateReason }`) is the shape this phase
// exists to remove from the wire: `forceRegenerate` is an authorization outcome
// and it now lives on the `ReportGenerationRequest` row instead.

export type { CustodyEventCategory } from "./custody.js";
export type { EvidenceIntelligence } from "./evidence-intelligence.js";
export { buildEvidenceLibraryIntelligenceSummary, EVIDENCE_READINESS_BOUNDARY } from "./evidence-intelligence.js";

// COMMERCIAL + EVIDENCE OUTPUT LIFECYCLE CLOSURE (2026-09-08) — the pure
// three-axis state machine for report/package lifecycle. Decides nothing
// commercial; consumes the verdict of `resolveEvidenceOutputEntitlements`.
export {
  OUTPUT_COMMERCIAL_ELIGIBILITIES,
  OUTPUT_INELIGIBILITY_REASONS,
  OUTPUT_GENERATION_STATES,
  OUTPUT_TERMINAL_REASON_CLASSES,
  OUTPUT_ARTIFACT_AVAILABILITIES,
  EVIDENCE_OUTPUT_STATES,
  // P1-3 CLOSURE (2026-09-10) — the record-condition axis and the bounded
  // reason that travels with NOT_APPLICABLE, so "this record cannot carry an
  // output yet" stops borrowing the commercial state's copy.
  OUTPUT_NOT_APPLICABLE_REASONS,
  OUTPUT_RECORD_APPLICABILITIES,
  outputNotApplicableReason,
  // P2-1 — the ONE rule that withdraws a verb from a record whose workspace
  // cannot be resolved, without touching the state.
  OUTPUT_ACTION_UNAVAILABLE_REASONS,
  resolveOfferedOutputAction,
  OUTPUT_ACTIONS,
  projectReportRequestState,
  classifyTerminalReason,
  isCommerciallyObsoleteTerminalReason,
  deriveEvidenceOutputState,
  eligibilityOrUnresolved,
  outputActionFor,
  // RELIABILITY CLOSURE (2026-09-09) — the blocked-recoverability classifier,
  // the generation-intent vocabulary and the typed request outcome. All three
  // exist so that exactly one module decides what a blocked terminal means,
  // what `forceRegenerate` means, and what "we could not queue it" means.
  isRecoverableBlockedTerminalReason,
  listRecoverableBlockedTerminalReasons,
  listNonRecoverableBlockedTerminalReasons,
  GENERATION_INTENTS,
  resolveForceRegenerate,
  intentForOutputAction,
  GENERATION_REQUEST_OUTCOMES,
  generationOutcomeAcceptedWork,
  IN_FLIGHT_REPORT_REQUEST_STATES,
  SETTLED_REPORT_REQUEST_STATES,
  // 2026-09-26 — the per-output action contract: one decision for every
  // surface, with the operation each action performs and a bounded reason
  // when none is offered.
  NEW_VERSION_ACTION,
  OUTPUT_OPERATIONS,
  resolveEvidenceOutputActions,
  outputBlockingRestriction,
  // 2026-10-20 — THE output-producer decision (forward remediation AUD-01/02/35).
  OUTPUT_PRODUCTION_REFUSALS,
  isOutputProductionRefusal,
  COMMERCIAL_TERMINAL_REASON_CODES,
  outputLifecycleRefusal,
  OUTPUT_PRODUCING_LIFECYCLE_STATE_LIST,
  decideOutputProduction,
  // RG-03 (PRO-O1Z-01) — the system re-issue purposes (lifecycle, not entitlement).
  SYSTEM_REISSUE_REQUEST_PURPOSES,
  isSystemReissueRequestPurpose,
  // F-02 (2026-11-13) — the first issuance a record earned is not refused for storage.
  STORAGE_EXEMPT_FIRST_ISSUANCE_BASES,
  firstIssuanceExemptFromStorageLimit,
  // TERMINAL-LOCKOUT CLOSURE (RGA-07) — the shared technical-terminal predicate
  // and the bounded supersession ceiling, consulted by both the offer and the
  // request writer so a dead TECHNICAL terminal cannot permanently lock a
  // customer out of an updated report.
  isTechnicalTerminalReason,
  MAX_TERMINAL_SUPERSESSIONS,
  MAX_OPERATOR_SUPERSESSIONS_PER_WINDOW,
  OPERATOR_SUPERSESSION_WINDOW_MS,
  OPERATOR_SUPERSESSION_INTENT,
  // 2026-10-16 — the record's ONE deliverable status (Reports summary, filter
  // and row), derived from the per-output states above.
  DELIVERABLE_STATUSES,
  DELIVERABLE_STATUS_REASONS,
  deliverableStatusFor,
  isCurrentReportUpdateFailure,
} from "./evidence-output-lifecycle.js";
// The words for those actions — one table for web, PWA and native.
export {
  outputActionLabel,
  outputUnavailableReasonCopy,
  outputUnavailableReasonShort,
  outputTerminalReasonCopy,
  outputNoteCopy,
  outputNoteShort,
  ORIGINAL_NOT_READABLE_TERMINAL_CODE,
  newVersionConsequence,
  formatEstimatedBytes,
  makeClientRequestKey,
  NEW_VERSION_LABEL,
  // RGA-03 — the one reason authority (bounds + normalizer + validator + copy),
  // shared by the API route, the web modal and native.
  NEW_VERSION_REASON_MIN,
  NEW_VERSION_REASON_MAX,
  normalizeNewVersionReason,
  validateNewVersionReason,
  newVersionReasonError,
} from "./output-action-copy.js";
export type { NewVersionReasonValidation } from "./output-action-copy.js";

// RGA-04 — the ONE typed download-failure authority for report + package.
export { resolveArtifactDownloadFailure } from "./download-failure.js";
export type {
  ArtifactKind,
  ArtifactDownloadFailure,
  DownloadFailureSeverity,
  DownloadFailureAction,
} from "./download-failure.js";

// RGA-01/02 + Artifacts & Versions — the offer revision, reportable-fact
// freshness, durable progress and the ONE typed operation-error authority.
export {
  OUTPUT_OFFER_TTL_MS,
  OUTPUT_OFFER_OPERATIONS,
  OUTPUT_OFFER_BINDING_FIELDS,
  OUTPUT_OFFER_CHANGE_CODES,
  canonicalizeOutputOfferBinding,
  diffOutputOfferBindings,
  outputOfferChangeCopy,
  REPORTABLE_CUSTODY_EVENT_TYPES,
  REPORTABLE_CUSTODY_REASONS,
  reportableCustodyReasonOf,
  REPORT_FRESHNESS_CHANGE_CODES,
  deriveReportFreshness,
  explainReportFreshness,
  otsChainVerifiedAfterReport,
  reportFreshnessChangeCopy,
  OUTPUT_PROGRESS_STAGES,
  OUTPUT_PROGRESS_STEPS,
  OUTPUT_PROGRESS_STEP_LABEL,
  projectOutputProgress,
  OUTPUT_OPERATION_ERROR_KEYS,
  OUTPUT_OPERATION_ERRORS,
  outputOperationError,
  outputOperationErrorForReason,
  outputOperationErrorForOutcome,
  outputOperationErrorForTerminal,
  resolveOutputOperationError,
} from "./output-offer.js";
export type {
  OutputOfferOperation,
  OutputOfferBinding,
  OutputOfferChangeCode,
  OutputOfferEnvelope,
  ReportFreshnessChangeCode,
  ReportFreshnessChange,
  ReportFreshness,
  ReportFreshnessInput,
  ReportableCustodyReason,
  ReportableCustodyGroup,
  ReportFreshnessExplanation,
  ReportFreshnessReasonView,
  OutputProgressStage,
  OutputProgressStep,
  OutputProgressStepStatus,
  OutputProgressOutcome,
  OutputProgressView,
  OutputProgressInput,
  OutputActiveRequestView,
  OutputOperationErrorKey,
  OutputOperationErrorAction,
  OutputOperationError,
} from "./output-offer.js";
export type { OutputKind } from "./output-action-copy.js";
export type {
  OutputCommercialEligibility,
  OutputIneligibilityReason,
  OutputGenerationState,
  OutputTerminalReasonClass,
  OutputArtifactAvailability,
  EvidenceOutputState,
  OutputNotApplicableReason,
  OutputRecordApplicability,
  OutputActionUnavailableReason,
  EvidenceOutputAxes,
  OutputAction,
  PersistedReportRequestState,
  GenerationIntent,
  GenerationRequestOutcome,
  NewVersionAction,
  OutputOperation,
  OutputRestrictions,
  OutputProductionRefusal,
  OutputProductionEntitlement,
  OutputProductionDecision,
  OutputRequestFact,
  EvidenceOutputFacts,
  OutputActionDecision,
  EvidenceOutputActions,
  DeliverableStatus,
  DeliverableStatusReason,
  DeliverableStatusProjection,
} from "./evidence-output-lifecycle.js";

export {
  classifyCustodyEventType,
  isAccessCustodyEventType,
  isAdministrativeCustodyEventType,
  isForensicCustodyEventType,
  isForensicIntegrityCustodyEventType,
  isInternalWorkflowCustodyEventType,
  isWithheldCustodyEventType,
  projectCustodyEventForExternalArtifact,
  RETENTION_ACTIVITY_CUSTODY_EVENT_TYPES,
  WITHHELD_CUSTODY_EVENT_LABEL,
  WITHHELD_CUSTODY_EVENT_TYPE,
} from "./custody.js";

export {
  getReviewerEvidenceCategories,
  getReviewerEvidenceTypeLabel,
  getReviewerUploadModeLabel,
} from "./reviewer-evidence.js";

export type {
  ReviewerArtifactRole,
  ReviewerArtifactRoleSource,
  ResolvedReviewerArtifactRole,
} from "./evidence-roles.js";

export {
  compareReviewerArtifactRolePriority,
  getReviewerArtifactRoleLabel,
  isExplicitReviewerArtifactRoleSource,
  isPrimaryReviewerArtifactRole,
  resolveReviewerArtifactRole,
} from "./evidence-roles.js";

export type {
  TrustDecision,
  TrustDecisionTone,
  TrustSignal,
  TrustSignalKey,
  TrustSignalStatus,
  TrustPresentationState,
  TrustAnchoringState,
  TrustDecisionEvidenceInput,
  TrustDecisionCustodyEventInput,
  BuildEvidenceTrustDecisionInput,
  RecordedIntegrityPromotionInput,
  RecordedIntegrityPromotionDecision,
} from "./trust-decision.js";

export {
  buildEvidenceTrustDecision,
  describeAccountSignInMethod,
  getTrustLayerStateLabel,
  getTrustSignalStateTone,
  evaluateRecordedIntegrityPromotion,
  getTrustDecisionPresentationTone,
  getTrustSignalPresentationLabel,
  hasCoreCryptoMaterials,
  isExplicitRecordedIntegrityVerified,
  summarizeTrustSignals,
  deriveTrustPresentation,
  readStoredTrustDecision,
  withShippedAnchoring,
  withShippedTimestamp,
} from "./trust-decision.js";

export * from "./verification-matrix.js";
export * from "./verification-disclosure.js";
export * from "./snapshot-comparison.js";

export type {
  AnchorSemantics,
  AnchorSemanticsInput,
  AnchorMode,
} from "./anchor.js";

export { deriveAnchorSemantics } from "./anchor.js";

// THE OpenTimestamps anchoring state — the one authority (2026-10-13).
export {
  OTS_STATES,
  OTS_PROOF_INTEGRITY_FAILURES,
  OTS_UNAVAILABLE_CODES,
  OTS_ANCHORING_RECORD_SELECT,
  OTS_STATE_WORDS,
  OTS_STATE_LABELS,
  OTS_STATE_SENTENCES,
  OTS_STATE_TONES,
  OTS_ANCHORED_BOUNDARY,
  OTS_FAILURE_LABELS,
  parseOtsState,
  resolveOtsAnchoring,
  resolveRecordOtsAnchoring,
  otsBlocksPublication,
  presentOtsAnchoring,
  toOtsAnchoringView,
  readOtsAnchoringView,
  OTS_ANCHORING_COPY,
  otsAnchoringCopy,
  OTS_VERIFICATION_KEYS,
  OTS_VERIFICATION_WORDS,
  OTS_VERIFICATION_LABELS,
  OTS_REPORT_SNAPSHOT_LABELS,
  OTS_REPORT_SNAPSHOT_SENTENCES,
  otsReportVerificationLabel,
  otsReportBoundaryFor,
  OTS_VERIFICATION_TONES,
  OTS_CHAIN_VERIFIED_BOUNDARY,
  parseOtsVerificationKey,
  otsVerificationKeyOfState,
  deriveOtsVerificationKey,
  isOtsChainVerified,
  otsChainRecordOf,
  otsVerificationSentence,
  otsBoundaryFor,
  otsCalendarList,
  otsCustodyEventLines,
} from "./ots-anchoring.js";
export type {
  OtsState,
  OtsStateTone,
  OtsAnchoring,
  OtsAnchoringInput,
  OtsAnchoringRecord,
  OtsProofIntegrityFailure,
  OtsUnavailableCode,
  OtsAnchoringView,
  OtsAnchoringCopy,
  OtsCopyLocale,
  OtsVerificationKey,
  OtsChainView,
  OtsBitcoinAttestationFact,
} from "./ots-anchoring.js";
export * from "./ots-chain-verification.js";
export {
  OTS_PROOF_VALIDATOR,
  OtsDigestBindingError,
  OtsProofParseError,
  assertOtsDigestBinding,
  boundOtsProofBase64,
  checkOtsDigestBinding,
  decodeOtsProofBase64,
  isSerializedBitcoinTransaction,
  otsProofSha256Hex,
  parseOtsProof,
} from "./ots-proof.js";
export type {
  OtsBitcoinAttestation,
  OtsDigestAlgorithm,
  OtsDigestBinding,
  OtsProofAttestation,
  ParsedOtsProof,
} from "./ots-proof.js";

export type { VerificationPackageMetadata } from "./verification-package-metadata.js";

// Phase M3 — Insurance SIU bundle (vertical productization).
export {
  SIU_CLAIM_TYPES,
  SIU_INVESTIGATION_STATUSES,
  SIU_REVIEW_INDICATOR_CODES,
  SIU_EXPORT_READINESS_STATES,
  SIU_PREFLIGHT_CODES,
  SIU_FOLLOW_UP_STATUSES,
  SIU_CHECKLIST_ITEM_STATUSES,
  SIU_INTAKE_TEMPLATE_IDS,
  SIU_PROFILE_SCHEMA_VERSION,
  SIU_EXPORT_SCHEMA_VERSION,
  SIU_INTAKE_TEMPLATES,
  SIU_FORBIDDEN_PHRASES,
  SIU_STANDING_LIMITATIONS,
  SIU_PII_VISIBILITY_POLICIES,
  SIU_SAVED_VIEW_IDS,
  SIU_SAVED_VIEW_PRESETS,
  SIU_CAPABILITIES,
  SIU_EXPORT_STATUSES,
  SIU_SAVED_VIEW_VISIBILITY,
  SiuProfileUpsertInputSchema,
  buildEmptySiuChecklist,
  getSiuIntakeTemplate,
} from "./insurance-siu.js";
export type {
  SiuClaimType,
  SiuInvestigationStatus,
  SiuReviewIndicatorCode,
  SiuExportReadinessState,
  SiuPreflightCode,
  SiuFollowUpStatus,
  SiuChecklistItemStatus,
  SiuIntakeTemplateId,
  SiuChecklistItem,
  SiuReviewIndicator,
  SiuFollowUpRequest,
  SiuProfile,
  SiuPreflightFinding,
  SiuPreflightResult,
  SiuExportSummary,
  SiuIntakeTemplate,
  SiuStandingLimitationCode,
  SiuProfileUpsertInput,
  SiuPiiVisibilityPolicy,
  SiuSavedViewId,
  SiuSavedViewPreset,
  SiuCapability,
  SiuExportStatus,
  SiuSavedViewVisibility,
} from "./insurance-siu.js";

// Phase A2 — Report artifact + signature bounded vocabulary.
export {
  ARTIFACT_TYPES,
  PDF_SIGNATURE_STATUSES,
  VERIFICATION_PACKAGE_SIGNATURE_STATUSES,
  ARTIFACT_LABELS,
  PDF_UNSIGNED_OPT_OUT_WARNING_COPY,
  PDF_SIGNING_UNAVAILABLE_COPY,
  FORBIDDEN_ARTIFACT_PHRASES,
  pdfSignatureStatusLabel,
} from "./report-artifact.js";
export type {
  ArtifactType,
  PdfSignatureStatus,
  VerificationPackageSignatureStatus,
  ReportPdfSignatureProjection,
  VerificationPackageSignatureProjection,
  ArtifactLabel,
} from "./report-artifact.js";

// Phase A3 — Operational hardening bounded vocabularies.
export {
  ANALYTICS_EVENT_NAMES,
  ANALYTICS_REJECTION_REASONS,
  ANALYTICS_LIMITS,
  AI_CHAT_ABUSE_REASONS,
  AI_CHAT_LIMITS,
  WEBHOOK_SIGNATURE_FAILURE_REASONS,
  WEBHOOK_PROVIDERS,
  VERIFY_VIEWED_LIMITS,
} from "./operational-hardening.js";
export type {
  AnalyticsEventName,
  AnalyticsRejectionReason,
  AiChatAbuseReason,
  WebhookSignatureFailureReason,
  WebhookProvider,
} from "./operational-hardening.js";

export {
  isValidOtsBitcoinTxid,
  normalizeOtsStatusValue,
  // ET-REC-02 / ET-REC-06 — the terminal proof failures and the budget bridge fingerprint.
  OTS_PERMANENT_PROOF_FAILURES,
  type OtsPermanentProofFailure,
  type OtsStoredStatus,
  isPermanentOtsProofFailureReason,
  parseOtsBudgetExhaustedFingerprint,
  // ET-OTS-04 — the only OTS failure value any surface outside the worker shows.
  OTS_FAILURE_CODES,
  type OtsFailureCode,
  boundedOtsFailureCode,
} from "./ots.js";

// -----------------------------------------------------------------------------
// Workflow engine (Phase 1: types and pure helpers only — inert at runtime)
// -----------------------------------------------------------------------------

export type {
  WorkflowAcceptedKind,
  WorkflowContext,
  WorkflowIdentityTier,
  WorkflowIntakeMode,
  WorkflowLocationRequirement,
  WorkflowPlanMode,
  WorkflowRule,
  WorkflowRuleAction,
  WorkflowRuleConditionValue,
  WorkflowRuleOp,
  WorkflowStep,
  WorkflowTemplate,
  WorkflowWorkspaceCategory,
  WorkflowWorkspaceRole,
} from "./workflow-types.js";

export {
  WORKFLOW_ACCEPTED_KINDS,
  WORKFLOW_IDENTITY_TIERS,
  WORKFLOW_INTAKE_MODES,
  WORKFLOW_LOCATION_REQUIREMENTS,
  WORKFLOW_PLAN_MODES,
  WORKFLOW_RULE_ACTIONS,
  WORKFLOW_RULE_OPS,
  WORKFLOW_WORKSPACE_CATEGORIES,
  WORKFLOW_WORKSPACE_ROLES,
  WorkflowAcceptedKindSchema,
  WorkflowContextSchema,
  WorkflowIdentityTierSchema,
  WorkflowIntakeModeSchema,
  WorkflowLocationRequirementSchema,
  WorkflowPlanModeSchema,
  WorkflowRuleActionSchema,
  WorkflowRuleConditionValueSchema,
  WorkflowRuleOpSchema,
  WorkflowRuleSchema,
  WorkflowStepSchema,
  WorkflowTemplateSchema,
  WorkflowWorkspaceCategorySchema,
  WorkflowWorkspaceRoleSchema,
  isExternalWorkflowIntakeMode,
  meetsWorkflowIdentityTier,
} from "./workflow-types.js";

export type {
  WorkflowAudience,
  WorkflowExportPolicy,
  WorkflowGpsPrecision,
  WorkflowReviewAutoAssignStrategy,
  WorkflowReviewPolicy,
  WorkflowReviewPriority,
  WorkflowVisibilityPolicy,
} from "./workflow-policy.js";

export {
  WORKFLOW_AUDIENCES,
  WORKFLOW_BASELINE_EXPORT_POLICY,
  WORKFLOW_BASELINE_REVIEW_POLICY,
  WORKFLOW_BASELINE_VISIBILITY_POLICY,
  WORKFLOW_GPS_PRECISIONS,
  WORKFLOW_REVIEW_AUTO_ASSIGN_STRATEGIES,
  WORKFLOW_REVIEW_PRIORITIES,
  WorkflowAudienceSchema,
  WorkflowExportPolicySchema,
  WorkflowGpsPrecisionSchema,
  WorkflowReviewAutoAssignStrategySchema,
  WorkflowReviewPolicySchema,
  WorkflowReviewPrioritySchema,
  WorkflowVisibilityPolicySchema,
} from "./workflow-policy.js";

export type {
  WorkflowDataClass,
  WorkflowSurface,
  WorkflowViewerContext,
  WorkflowViewerKind,
  WorkflowVisibilityDecision,
  WorkflowVisibilityDecisionSource,
  WorkflowVisibilityResolverInput,
  WorkflowVisibilityTransform,
} from "./workflow-visibility.js";

export {
  WORKFLOW_DATA_CLASSES,
  WORKFLOW_SURFACES,
  resolveVisibilityForViewer,
} from "./workflow-visibility.js";

export type {
  ResolveWorkflowContextInput,
  ResolveWorkflowContextResult,
  SafeParseWorkflowTemplateListResult,
  WorkflowRuleSanitizationWarning,
  WorkflowStepSanitizationWarning,
} from "./workflow-resolver.js";

export {
  resolveWorkflowContext,
  safeParseWorkflowTemplate,
  safeParseWorkflowTemplateList,
  sanitizeWorkflowRules,
  sanitizeWorkflowSteps,
  templateMatchesIntakeMode,
} from "./workflow-resolver.js";

// -----------------------------------------------------------------------------
// Phase 4: Workflow intake link primitives (canonical types, no I/O)
// -----------------------------------------------------------------------------

export type {
  WorkflowIntakeLinkStatus,
  WorkflowIntakeSessionStatus,
  WorkflowIntakeSessionTransitionResult,
  WorkflowIntakeTokenShape,
  WorkflowIntakeConsentSnapshot,
} from "./workflow-intake-link.js";

export {
  WORKFLOW_INTAKE_LINK_STATUSES,
  WORKFLOW_INTAKE_SESSION_STATUSES,
  WORKFLOW_INTAKE_TOKEN_PREFIX,
  WORKFLOW_INTAKE_TOKEN_VERSION,
  WORKFLOW_INTAKE_TOKEN_RANDOM_BYTES,
  WorkflowIntakeConsentSnapshotSchema,
  DEFAULT_INTAKE_CONSENT_DISCLOSURE,
  intakeConsentDisclosureText,
  WorkflowIntakeLinkStatusSchema,
  WorkflowIntakeSessionStatusSchema,
  canTransitionWorkflowIntakeSession,
  formatWorkflowIntakeTokenWireValue,
  isTerminalWorkflowIntakeSessionStatus,
  parseWorkflowIntakeTokenShape,
  MAX_INTAKE_LINK_TTL_HOURS,
} from "./workflow-intake-link.js";

// `isAnonymousWorkflowIntakeMode` is grouped semantically with the link
// types but lives in workflow-types.ts so it shares the IntakeMode universe.
export { isAnonymousWorkflowIntakeMode } from "./workflow-types.js";

// -----------------------------------------------------------------------------
// Phase 7: Evidence Request canonical types + state machine
// -----------------------------------------------------------------------------

export type {
  EvidenceRequestDeliverableInput,
  EvidenceRequestDeliverableStatus,
  EvidenceRequestInput,
  EvidenceRequestPriority,
  EvidenceRequestRecipientMode,
  EvidenceRequestResponseStatus,
  EvidenceRequestStatus,
  EvidenceRequestTransitionResult,
  EvidenceRequestType,
} from "./evidence-request.js";

// -----------------------------------------------------------------------------
// Phase 8: Notifications canonical types
// -----------------------------------------------------------------------------

export type {
  NotificationChannel,
  NotificationDeliveryStatus,
  NotificationEventType,
  OrgSuspensionReasonCategory,
  NotificationProvider,
} from "./notifications.js";

export {
  NOTIFICATION_CHANNELS,
  NOTIFICATION_DELIVERY_STATUSES,
  NOTIFICATION_EVENT_TYPES,
  ORG_SUSPENSION_REASON_CATEGORIES,
  ORG_SUSPENSION_REASON_LABELS,
  NOTIFICATION_PROVIDERS,
  NOTIFICATION_RETRY_MAX_ATTEMPTS,
  NotificationChannelSchema,
  NotificationDeliveryStatusSchema,
  NotificationEventTypeSchema,
  NotificationProviderSchema,
  classifyNotificationProviderError,
  isTerminalNotificationDeliveryStatus,
  notificationRetryDelaySeconds,
} from "./notifications.js";

// -----------------------------------------------------------------------------
// Phase 9: canonical RBAC permission model
// -----------------------------------------------------------------------------

export type {
  CanonicalRole,
  DbTeamRole,
  Permission,
} from "./permissions.js";

export {
  CANONICAL_ROLES,
  DB_TEAM_ROLES,
  PERMISSIONS,
  SERVICE_ONLY_PERMISSIONS,
  CanonicalRoleSchema,
  PermissionSchema,
  listRolePermissions,
  mapTeamRoleToCanonical,
  roleHasPermission,
} from "./permissions.js";

// -----------------------------------------------------------------------------
// Phase 18 — Enterprise communications & external outreach
// -----------------------------------------------------------------------------

export type {
  CommunicationChannel,
  CommunicationDirection,
  CommunicationProvider,
  CommunicationPurpose,
  CommunicationStatus,
  InboundCommand,
  VerificationAttemptStatus,
} from "./communications.js";

// Intake-link enterprise messaging — shared renderers, sanitizer,
// sender-identity helpers. Frontend preview and backend send both
// import from here so the recipient gets exactly what the operator
// saw in the modal.
export type {
  CustomSenderValidation,
  IntakeMessageRenderInput,
  IntakeSenderDisplayMode,
  IntakeSenderIdentity,
  IntakeWhatsappTemplateMode,
  RenderedEmail,
  ResolveSenderInput,
} from "./intake-link-messaging.js";
export {
  INTAKE_BRAND_NAME,
  INTAKE_DO_NOT_FORWARD_LINE,
  INTAKE_FOOTER_LINE,
  INTAKE_NO_ACCOUNT_LINE,
  INTAKE_SENDER_DISPLAY_MODES,
  INTAKE_SMS_MAX_CHARS,
  INTAKE_UNEXPECTED_LINE,
  INTAKE_WHATSAPP_MAX_CHARS,
  INTAKE_WHATSAPP_TEMPLATE_MODES,
  SANITIZED_INTAKE_TOKEN_PLACEHOLDER,
  SANITIZED_PREVIEW_MAX_CHARS,
  SANITIZED_TOKEN_ONLY_PLACEHOLDER,
  defaultIntakeSenderMode,
  intakeRequestTypeLabel,
  intakeRequestTypeNounLabel,
  renderIntakeEmailMessage,
  renderIntakeSmsMessage,
  renderIntakeWhatsappMessage,
  resolveIntakeSenderDisplay,
  sanitizeIntakeMessagePreview,
  validateCustomSenderDisplayName,
} from "./intake-link-messaging.js";

export {
  EVIDENCE_LOCATION_SOURCE_LABEL,
  EVIDENCE_LOCATION_SOURCES,
  INTAKE_LINK_LOCATION_POLICIES,
  INTAKE_LINK_LOCATION_POLICY_OPTIONS,
  INTAKE_LINK_LOCATION_PROMPT_COPY,
  INTAKE_LOCATION_CONSENT_STATES,
  EVIDENCE_LOCATION_SOURCE_NOT_RECORDED_LABEL,
  evidenceLocationSourceForAcquisition,
  evidenceLocationSourceLabel,
  isEvidenceLocationSource,
  intakeLinkLocationProvenanceSentence,
  intakeLinkLocationSourceFor,
  isIntakeLinkLocationSource,
  isIntakeLinkLocationPolicy,
  isIntakeLocationConsentState,
} from "./intake-link-location.js";
export type {
  EvidenceLocationSource,
  IntakeLinkLocationPolicy,
  IntakeLocationConsentState,
} from "./intake-link-location.js";

export {
  buildIntakeClientSignals,
  extractSafeTopLevelFolderName,
  isScreenshotLikeFileName,
  sanitizeClientDeviceTimeIso,
  sanitizeClientTimezone,
  sanitizeClientTimezoneOffsetMinutes,
} from "./client-signals.js";
export type { IntakeClientSignals } from "./client-signals.js";

export {
  COMMUNICATION_CHANNELS,
  COMMUNICATION_DIRECTIONS,
  COMMUNICATION_PROVIDERS,
  COMMUNICATION_PURPOSES,
  COMMUNICATION_RETRY_MAX_ATTEMPTS,
  COMMUNICATION_STATUSES,
  CommunicationChannelSchema,
  CommunicationDirectionSchema,
  CommunicationProviderSchema,
  CommunicationPurposeSchema,
  CommunicationStatusSchema,
  VERIFICATION_ATTEMPT_STATUSES,
  VerificationAttemptStatusSchema,
  appendStopFooter,
  classifyCommunicationProviderError,
  communicationRetryDelaySeconds,
  isCriticalCommunicationPurpose,
  isPhoneChannel,
  isRetryEligibleCommunicationPurpose,
  isTerminalCommunicationStatus,
  maskPhonePreview,
  normaliseToE164,
  parseInboundCommand,
  renderCollaborationMentionSmsBody,
  renderContributorClarificationSmsBody,
  renderEvidenceRequestSmsBody,
  renderGovernanceAlertSmsBody,
  renderIntakeLinkSmsBody,
  renderReviewEscalationSmsBody,
  renderReviewReminderSmsBody,
  renderSecurityAlertSmsBody,
} from "./communications.js";

// -----------------------------------------------------------------------------
// Phase 24 — Enterprise Evidence Discovery Platform
// -----------------------------------------------------------------------------

export type {
  SavedViewVisibility,
  SearchCursor,
  SearchDocumentType,
  SearchFallbackReason,
  SearchFilterInput,
  SearchMode,
  SearchResultRow,
  SearchSortMode,
} from "./search.js";

export {
  SAVED_VIEW_VISIBILITIES,
  SEARCH_DOCUMENT_TYPES,
  SEARCH_FALLBACK_REASONS,
  SEARCH_FORBIDDEN_OVERCLAIM_PHRASES,
  SEARCH_MODES,
  SEARCH_RESULT_ALLOWED_BADGES,
  SEARCH_SORT_MODES,
  SavedViewVisibilitySchema,
  SearchDocumentTypeSchema,
  SearchFilterSchema,
  SearchModeSchema,
  SearchSortModeSchema,
  decodeSearchCursor,
  encodeSearchCursor,
  isAllowedSearchBadge,
  stringContainsForbiddenOverclaim,
} from "./search.js";

// Phase 25 — reviewer queue priority scoring engine.
export {
  computeReviewerPriority,
  summarisePriorityReasons,
  PRIORITY_REASON_CODES,
  type PriorityFacts,
  type PriorityScoreResult,
  type PriorityReason,
  type PriorityReasonCode,
  type WorkflowSlaStatus,
  type EscalationSeverity,
  type EvidencePriorityHint,
} from "./reviewer-priority.js";

// Phase 25.5 — reviewer assignment intelligence (eligibility + ranking
// + throughput balancing).
export {
  evaluateReviewerEligibility,
  rankReviewerSuggestions,
  evaluateTeamBalance,
  ASSIGNMENT_INELIGIBILITY_CODES,
  ASSIGNMENT_RANK_REASON_CODES,
  ASSIGNMENT_RISK_FLAG_CODES,
  type WorkflowAssignmentFacts,
  type ReviewerCandidate,
  type EligibilityResult,
  type EligibilityReason,
  type ReviewerSuggestion,
  type AssignmentRankReason,
  type AssignmentRankReasonCode,
  type AssignmentRiskFlag,
  type AssignmentRiskFlagCode,
  type AssignmentIneligibilityCode,
  type RecommendationBand,
  type RankerResult,
  type TeamBalanceFacts,
  type TeamBalanceResult,
} from "./reviewer-assignment.js";

// Phase 25 — stuck workflow detection (pure deterministic).
export {
  detectStuckWorkflow,
  stuckStatusFromDbStatus,
  STUCK_REASON_CODES,
  STUCK_SUBMITTED_THRESHOLD_MS,
  STUCK_ASSIGNED_NEVER_OPENED_THRESHOLD_MS,
  STUCK_OPENED_NO_ACTION_THRESHOLD_MS,
  STUCK_NEEDS_INFO_THRESHOLD_MS,
  STUCK_ESCALATION_UNACK_THRESHOLD_MS,
  type StuckWorkflowFacts,
  type StuckClassification,
  type StuckReason,
  type StuckReasonCode,
  type WorkflowReviewStatus,
} from "./stuck-workflow-detector.js";

// Phase 25 — canonical search document projection engine (pure
// builders shared by the API indexer + the worker rebuilder).
export {
  sanitiseSearchString,
  sanitiseSearchBody,
  sanitiseSearchTags,
  safeMetadataSnapshot,
  buildEvidenceProjection,
  buildWorkflowInstanceProjection,
  buildIntakeLinkProjection,
  buildIntakeContactHaystack,
  isAllowedSearchDocumentType,
  SEARCH_CONTACT_HAYSTACK_KEY,
  SEARCH_CUSTOMER_ID_KEY,
  SEARCH_TITLE_MAX_CHARS,
  SEARCH_SUBTITLE_MAX_CHARS,
  SEARCH_SUMMARY_MAX_CHARS,
  SEARCH_BODY_MAX_CHARS,
  SEARCH_TAG_MAX_COUNT,
  SEARCH_PROJECTION_VERSION,
  type SearchDocumentProjection,
  type ProjectionResult,
  type ProjectionFailureReason,
  type EvidenceProjectionInput,
  type WorkflowInstanceProjectionInput,
  type IntakeLinkProjectionInput,
  type IntakeIdentityFields,
} from "./search-projection.js";
export * from "./evidence-record-ref.js";
export * from "./search-readiness.js";
// ONE copilot selection authority: eligibility derived from persisted fields,
// and a BOUNDED idempotency key. Both the panel and the AI routes read it.
// SHA-256, one implementation. Imported by the copilot idempotency key in
// the browser AND by the server-side evidence analysis revision, so the two
// cannot drift into being different digests of the same contract.
export * from "./canonical-digest.js";

export * from "./ai-copilot-selection.js";

// -----------------------------------------------------------------------------
// Phase 22 — Evidence Workflow Engine (runtime instance + step layer)
// -----------------------------------------------------------------------------

export type {
  WorkflowActorRole,
  WorkflowErrorCode,
  WorkflowExportTarget,
  WorkflowInstanceStatus,
  WorkflowStepIdentityRequirement,
  WorkflowStepInstanceStatus,
  WorkflowStepUpAction,
  WorkflowTemplateStatus,
  WorkflowVisibilityTarget,
} from "./workflow-instance.js";

export {
  WORKFLOW_ACTOR_ROLES,
  WORKFLOW_ERROR_CODES,
  WORKFLOW_EXPORT_TARGETS,
  WORKFLOW_INSTANCE_STATUSES,
  WORKFLOW_STEP_IDENTITY_REQUIREMENTS,
  WORKFLOW_STEP_INSTANCE_STATUSES,
  WORKFLOW_STEP_UP_ACTIONS,
  WORKFLOW_TEMPLATE_STATUSES,
  WORKFLOW_VISIBILITY_TARGETS,
  WorkflowActorRoleSchema,
  WorkflowExportTargetSchema,
  WorkflowInstanceStatusSchema,
  WorkflowStepIdentityRequirementSchema,
  WorkflowStepInstanceStatusSchema,
  WorkflowTemplateStatusSchema,
  WorkflowVisibilityTargetSchema,
  isAllowedWorkflowInstanceTransition,
  isExternalActorRole,
  isReviewerOrAboveRole,
  isSatisfyingWorkflowStepStatus,
  isServiceAccountAllowedRole,
  isTerminalWorkflowInstanceStatus,
  isTerminalWorkflowStepStatus,
  listAllowedWorkflowInstanceTransitions,
} from "./workflow-instance.js";

// -----------------------------------------------------------------------------
// Phase 21 — Enterprise observability, incident response & resilience
// -----------------------------------------------------------------------------

export type {
  AlertCategory,
  IncidentCategory,
  IncidentSeverity,
  IncidentStatus,
  IncidentStatusFilter,
} from "./observability.js";

export {
  DEFAULT_INCIDENT_STATUS_FILTER,
  INCIDENT_STATUS_FILTERS,
  UNRESOLVED_INCIDENT_STATUSES,
  isUnresolvedIncidentStatus,
  ALERT_CATEGORIES,
  AlertCategorySchema,
  OPS_WORKER_BOOT_EVENTS_KEY,
  OPS_WORKER_SCHEMA_REFUSAL_KEY,
  INCIDENT_CATEGORIES,
  INCIDENT_SEVERITIES,
  INCIDENT_STATUSES,
  IncidentCategorySchema,
  IncidentSeveritySchema,
  IncidentStatusSchema,
  REDACTED_KEY_SUBSTRINGS,
  clipSafeSummary,
  isAllowedIncidentStatusTransition,
  isSafeRequestId,
  isTerminalIncidentStatus,
  isValidIncidentFingerprint,
  shouldRedactKey,
} from "./observability.js";

// -----------------------------------------------------------------------------
// Phase 19 — Enterprise identity security & adaptive access control
// -----------------------------------------------------------------------------

export type {
  MfaPolicyLevel,
  RiskLevel,
  RiskScoreInput,
  RiskScoreResult,
  RiskSignalKind,
  SessionRevocationReason,
  StepUpChallengeStatus,
  StepUpFactorKind,
  StepUpAssuranceLevel,
  StepUpPurpose,
  TrustedDeviceStatus,
  PrimaryReauthMethod,
  PrimaryReauthProof,
  PolicyViewerVerification,
} from "./identity-security.js";

export {
  // PV-STEPUP-001 — the per-purpose step-up factor policy.
  STEP_UP_FACTOR_KINDS,
  STEP_UP_CODE_FACTOR_KINDS,
  STEP_UP_AUTHENTICATOR_LADDER,
  PHISHING_RESISTANT_STEP_UP_KINDS,
  PHONE_DELIVERED_STEP_UP_KINDS,
  STEP_UP_ASSURANCE_LEVELS,
  stepUpFactorKindsAllowed,
  isLadderStepUpPurpose,
  stepUpMethodCategory,
  // 2026-12-01 — primary reauthentication for Team policy managers.
  PRIMARY_REAUTH_METHOD,
  STEP_UP_PRIMARY_REAUTH_PURPOSES,
  isPrimaryReauthPurpose,
  PRIMARY_REAUTH_TTL_SECONDS,
  PRIMARY_REAUTH_RECENT_SIGN_IN_SECONDS,
  PRIMARY_REAUTH_PROOFS,
  POLICY_VIEWER_VERIFICATIONS,
  stepUpAcceptedFactorPhrase,
  STEP_UP_PURPOSE_FACTOR_POLICY,
  stepUpFactorKindsFor,
  MFA_POLICY_LEVELS,
  MfaPolicyLevelSchema,
  RISK_LEVELS,
  RISK_SIGNAL_KINDS,
  RiskLevelSchema,
  RiskSignalKindSchema,
  SESSION_REVOCATION_REASONS,
  SessionRevocationReasonSchema,
  STEP_UP_CHALLENGE_STATUSES,
  STEP_UP_PURPOSES,
  PLATFORM_ADMIN_REVERIFY_PURPOSE,
  PLATFORM_ADMIN_MFA_WINDOW_SECONDS,
  PLATFORM_ADMIN_STEP_UP_MAX_AGE_SECONDS,
  PLATFORM_ADMIN_REVERIFICATION_REQUIRED,
  PLATFORM_ADMIN_MFA_REQUIRED,
  STEP_UP_TTL_DEFAULT_SECONDS,
  STEP_UP_TTL_MAX_SECONDS,
  StepUpChallengeStatusSchema,
  StepUpPurposeSchema,
  TRUSTED_DEVICE_STATUSES,
  TRUSTED_DEVICE_TTL_DAYS_DEFAULT,
  TRUSTED_DEVICE_TTL_DAYS_MAX,
  TrustedDeviceStatusSchema,
  computeRiskScore,
  isTerminalStepUpStatus,
  isValidDeviceCookieValue,
  legacyAliasesForStoredPurpose,
  maskIpPreview,
  mfaRequiredForRole,
  purposeSatisfies,
  riskBlocksAction,
  riskRequiresStepUp,
  riskSignalWeight,
  summariseUserAgent,
} from "./identity-security.js";

// -----------------------------------------------------------------------------
// Phase 17 — Enterprise identity & access platform
// -----------------------------------------------------------------------------

export type {
  AccessReviewKind,
  AccessReviewStatus,
  AccessReviewSubjectKind,
  DelegatedAdminScopeKind,
  ExternalIdentityProvider,
  OrgSecurityPolicy,
  PermissionAuditEventType,
  TeamMemberStatus,
} from "./identity.js";

export {
  ACCESS_REVIEW_KINDS,
  ACCESS_REVIEW_STATUSES,
  ACCESS_REVIEW_SUBJECT_KINDS,
  AccessReviewKindSchema,
  AccessReviewStatusSchema,
  AccessReviewSubjectKindSchema,
  DELEGATED_ADMIN_SCOPE_KINDS,
  DelegatedAdminScopeKindSchema,
  EXPIRING_ACCESS_WINDOW_DAYS_DEFAULT,
  EXTERNAL_IDENTITY_PROVIDERS,
  ExternalIdentityProviderSchema,
  ORG_SECURITY_POLICY_DEFAULTS,
  OrgSecurityPolicySchema,
  PERMISSION_AUDIT_EVENT_TYPES,
  PermissionAuditEventTypeSchema,
  STALE_ACCESS_DAYS_DEFAULT,
  TEAM_MEMBER_STATUSES,
  TeamMemberStatusSchema,
  UNUSED_SERVICE_ACCOUNT_DAYS_DEFAULT,
  isAllowedAccessReviewTransition,
  isAllowedTeamMemberStatusTransition,
  isEmailDomainAllowed,
  isIpAddressAllowed,
  isValidIpAllowlistEntry,
  isTerminalAccessReviewStatus,
  listAllowedTeamMemberStatusTransitions,
  listPermissionsForDelegatedAdminScope,
  teamMemberStatusGrantsAccess,
} from "./identity.js";

// -----------------------------------------------------------------------------
// Phase 10: Integration platform types
// -----------------------------------------------------------------------------

export type {
  ApiCredentialStatus,
  WebhookDeliveryStatus,
  WebhookEndpointStatus,
  WebhookEventType,
  WebhookUrlValidation,
} from "./integrations.js";

export {
  API_CREDENTIAL_STATUSES,
  API_KEY_PREFIX,
  API_KEY_RANDOM_BYTES,
  API_KEY_VERSION,
  WEBHOOK_DELIVERY_STATUSES,
  WEBHOOK_ENDPOINT_STATUSES,
  WEBHOOK_EVENT_TYPES,
  WEBHOOK_HEADER_EVENT,
  WEBHOOK_HEADER_EVENT_ID,
  WEBHOOK_HEADER_SIGNATURE,
  WEBHOOK_HEADER_TIMESTAMP,
  WEBHOOK_RETRY_MAX_ATTEMPTS,
  WebhookEventTypeSchema,
  apiKeyRevocationNote,
  buildWebhookSignatureBase,
  classifyWebhookHttpError,
  deriveApiKeyDisplayPrefix,
  formatApiKeyValue,
  parseApiKeyShape,
  validateWebhookUrl,
  webhookRetryDelaySeconds,
} from "./integrations.js";

// Phase 11 — security hardening canonical types
export type {
  FileSecurityScanStatus,
  FileValidationFindings,
  MimeMismatchSeverity,
  SecurityEventSeverity,
  SecurityEventType,
  SniffedFileType,
} from "./security.js";

export {
  DEFAULT_MAX_ARCHIVE_COMPRESSION_RATIO,
  DEFAULT_MAX_ARCHIVE_ENTRY_COUNT,
  DEFAULT_MAX_ARCHIVE_UNCOMPRESSED_BYTES,
  FILE_SECURITY_SCAN_STATUSES,
  SECURITY_EVENT_SEVERITIES,
  SECURITY_EVENT_TYPES,
  // PV-LANG-001 — the one operator-facing label for an event type.
  securityEventLabel,
  // PV-LANG-003 — the generic reading of any stored identifier.
  identifierLabel,
  identifierTextLabel,
  classifyFileValidation,
  hasDoubleExtension,
  isDangerousExtension,
  isDangerousMimeType,
  sniffFileType,
} from "./security.js";

// Phase 16 — enterprise collaboration canonical types
export type {
  DiscussionMessageAuthorKind,
  DiscussionParticipantRole,
  DiscussionThreadKind,
  DiscussionThreadStatus,
  DiscussionThreadVisibility,
} from "./collaboration.js";

export {
  DISCUSSION_BODY_MAX_BYTES,
  DISCUSSION_MESSAGE_AUTHOR_KINDS,
  DISCUSSION_PARTICIPANT_ROLES,
  DISCUSSION_THREAD_KINDS,
  DISCUSSION_THREAD_STATUSES,
  DISCUSSION_THREAD_TERMINAL_STATUSES,
  DISCUSSION_THREAD_VISIBILITIES,
  isAllowedDiscussionThreadTransition,
  isDiscussionThreadTerminal,
  listAllowedDiscussionThreadTransitions,
  parseMentionTokens,
  sanitiseDiscussionBody,
} from "./collaboration.js";

// Phase 15 — enterprise intelligence canonical types
export type {
  EvidenceEntityKind,
  EvidenceEntitySource,
  EvidenceSimilarityKind,
  ExtractedTextKind,
  ExtractedTextStatus,
  IntelligenceJobKind,
  IntelligenceJobStatus,
  RegexEntityMatch,
} from "./intelligence.js";

export {
  AI_ADVISORY_DISCLAIMER,
  EVIDENCE_ENTITY_KINDS,
  EVIDENCE_ENTITY_SOURCES,
  EVIDENCE_SIMILARITY_KINDS,
  EXTRACTED_TEXT_KINDS,
  EXTRACTED_TEXT_STATUSES,
  FORBIDDEN_AI_PHRASES,
  INTELLIGENCE_ADVISORY_DISCLAIMER,
  INTELLIGENCE_JOB_KINDS,
  INTELLIGENCE_JOB_STATUSES,
  aiResponseContainsForbiddenPhrase,
  extractRegexEntities,
  filenameTokens,
  jaccardSimilarity,
  normaliseEmail,
  normalisePhone,
  normaliseUrl,
  similaritySummaryFor,
  textSimilarity,
  textTokens,
} from "./intelligence.js";

// Phase 14 — enterprise governance canonical types
export type {
  CaseLegalHoldStatus,
  RedactionField,
  RedactionMode,
  RedactionPolicy,
  RedactionPolicyOverride,
  RedactionScope,
  RetentionPolicySource,
} from "./governance.js";

export {
  CASE_LEGAL_HOLD_STATUSES,
  DEFAULT_REDACTION_POLICY,
  REDACTION_FIELDS,
  REDACTION_MODES,
  REDACTION_SCOPES,
  RETENTION_POLICY_SOURCES,
  applyRedaction,
  maskEmail,
  maskGpsCoordinate,
  maskPhone,
  resolveRedactionPolicy,
} from "./governance.js";

// Phase 13 — review operations canonical types
export type {
  ReviewDecisionType,
  ReviewSlaStatus,
  ReviewStage,
  SlaComputationInput,
} from "./review-operations.js";

export {
  REVIEW_DECISIONS_REQUIRING_NOTE,
  REVIEW_DECISION_TYPES,
  REVIEW_SLA_STATUSES,
  REVIEW_STAGES,
  REVIEW_STAGE_TERMINAL,
  computeReviewSlaStatus,
  decisionRequiresNote,
  decisionTargetStage,
  isAllowedReviewStageTransition,
  isTerminalReviewStage,
  listAllowedReviewStageTransitions,
  REVIEW_STAGE_TO_DB_STATUS,
  mapDbStatusToReviewStage,
  mapReviewStageToDbStatus,
  reviewStageSatisfiesGovernanceGate,
} from "./review-operations.js";

// -----------------------------------------------------------------------------
// Phase 25 — Reviewer Operations Intelligence + SLA Engine
// -----------------------------------------------------------------------------

export type {
  ReviewSlaComputationInput,
  ReviewSlaDimension,
  ReviewSlaDimensionSnapshot,
  ReviewerOpsAction,
  ReviewerOpsErrorCode,
  ReviewerOpsLifecycleState,
  ReviewerOpsQueueType,
  ReviewerOpsSlaPolicy,
  ReviewerOpsSlaState,
  ReviewerWorkloadCountsInput,
  ReviewEscalationReason,
  ReviewEscalationStatus,
} from "./reviewer-ops.js";

export {
  REVIEWER_OPS_ACTIONS,
  REVIEWER_OPS_ALLOWED_LABELS,
  REVIEWER_OPS_DEFAULT_SLA_POLICY,
  REVIEWER_OPS_ERROR_CODES,
  REVIEWER_OPS_LIFECYCLE_STATES,
  REVIEWER_OPS_QUEUE_TYPES,
  REVIEWER_OPS_SLA_STATES,
  REVIEW_ESCALATION_REASONS,
  REVIEW_ESCALATION_STATUSES,
  REVIEW_ESCALATION_TERMINAL,
  REVIEW_SLA_DIMENSIONS,
  ReviewEscalationReasonSchema,
  ReviewEscalationStatusSchema,
  ReviewerOpsLifecycleStateSchema,
  ReviewerOpsQueueTypeSchema,
  ReviewerOpsSlaStateSchema,
  computeReviewerCapacityScore,
  computeReviewerOpsSlaSnapshot,
  isReviewOpenDbStatus,
  REVIEW_FINISHED_DB_STATUSES,
  reviewRowHasDeadline,
  reviewSlaInputFromRow,
  storedReviewSlaStatus,
  reviewSlaBreachedSince,
  deriveLifecycleState,
  isAllowedEscalationStatusTransition,
  isAllowedLifecycleTransition,
  isAllowedReviewerOpsLabel,
  isTerminalReviewEscalationStatus,
  lifecycleTransitionPassesStageGate,
  listAllowedEscalationStatusTransitions,
  listAllowedLifecycleTransitions,
  rollupReviewerOpsSlaState,
} from "./reviewer-ops.js";

// 2026-12-01 — escalation move verdicts, classed (state / permission / independence).
export {
  ESCALATION_MOVES,
  ESCALATION_REFUSAL_CLASS,
  escalationRefusalClass,
  projectEscalationMoves,
} from "./reviewer-ops.js";
export type { EscalationMove, EscalationMoveVerdict, EscalationRefusalClass } from "./reviewer-ops.js";

// Stage C (team remediation) — SLA truth, escalation selector, count units.
export type {
  GoverningReviewDeadline,
  ReviewCountKey,
  ReviewCountUnit,
  ReviewSlaDimensionOutcome,
  ReviewSlaRowFacts,
} from "./reviewer-ops.js";

export {
  COLLABORATION_TEAM_WORKLOAD_COPY,
  EVIDENCE_LIBRARY_RECORD_FIGURE_COPY,
  QC_SAMPLE_PENDING_STATES,
  REVIEW_COUNT_DEFINITIONS,
  REVIEW_COUNT_UNITS,
  REVIEW_DEADLINE_DIMENSIONS,
  REVIEW_ESCALATED_STATUS_LABEL,
  REVIEW_ESCALATION_ACTIVE_STATUSES,
  REVIEW_ESCALATION_SEVERITY_RANK,
  compareReviewEscalationsBySeverity,
  formatReviewCount,
  governingReviewDeadline,
  isActiveReviewEscalationStatus,
  presentReviewSlaDimensions,
  reviewEscalationSeverityRank,
  reviewSlaDimensionOutcome,
  selectGoverningEscalation,
} from "./reviewer-ops.js";

// -----------------------------------------------------------------------------
// Phase 26 — Enterprise RBAC engine
// -----------------------------------------------------------------------------

export type {
  RbacDecision,
  RbacDecisionOutcome,
  RbacDecisionSource,
  RbacMemberSnapshot,
  RbacPermissionDomain,
  RbacPermissionRow,
  RbacPermissionVerb,
  TemporaryElevationInput,
} from "./rbac.js";

export {
  RBAC_DECISION_OUTCOMES,
  RBAC_DECISION_SOURCES,
  RBAC_PERMISSION_DOMAINS,
  RBAC_PERMISSION_VERBS,
  RBAC_SOURCE_LABELS,
  TEMPORARY_ELEVATION_DEFAULT_SECONDS,
  TEMPORARY_ELEVATION_MAX_SECONDS,
  TEMPORARY_ELEVATION_MIN_SECONDS,
  TemporaryElevationSchema,
  applyInheritanceChain,
  rbacPermissionDomain,
  rbacSourceLabel,
} from "./rbac.js";

// -----------------------------------------------------------------------------
// Phase 27 — Enterprise Retention + Legal Hold + Compliance Lifecycle
// -----------------------------------------------------------------------------

export type {
  DestructionReviewReason,
  DestructionReviewStatus,
  EvidenceLifecycleState,
  ExportEligibilityOutcome,
  ExportEligibilityResult,
  LifecycleEventType,
  RetentionPolicyCreateInput,
  RetentionPolicyScope,
  RetentionPolicyStatus,
  RetentionPolicyUpdateInput,
} from "./governance-lifecycle.js";

export {
  DESTRUCTION_REVIEW_AWAITING_DECISION,
  DESTRUCTION_REVIEW_LABELS,
  DESTRUCTION_REVIEW_PROPOSED,
  DESTRUCTION_REVIEW_REASONS,
  DESTRUCTION_REVIEW_STATUSES,
  DESTRUCTION_REVIEW_TERMINAL_STATUSES,
  DestructionReviewStatusSchema,
  EVIDENCE_LIFECYCLE_STATES,
  EVIDENCE_LIFECYCLE_TERMINAL_STATES,
  EXPORT_ELIGIBILITY_OUTCOMES,
  EvidenceLifecycleStateSchema,
  LIFECYCLE_EVENT_TYPES,
  LIFECYCLE_STATE_LABELS,
  RETENTION_POLICY_MAX_DAYS,
  RETENTION_POLICY_MIN_DAYS,
  RETENTION_POLICY_SCOPES,
  RETENTION_POLICY_STATUSES,
  RETENTION_PRECEDENCE_ORDER,
  RetentionPolicyCreateInputSchema,
  RetentionPolicyScopeSchema,
  RetentionPolicyStatusSchema,
  RetentionPolicyUpdateInputSchema,
  canEnterPendingDestruction,
  isAllowedDestructionReviewTransition,
  DESTRUCTION_BOUND_STATES,
  isDestructionBoundState,
  isAllowedEvidenceLifecycleTransition,
  isAllowedRetentionPolicyTransition,
  isTerminalDestructionReviewStatus,
  isTerminalLifecycleState,
  listAllowedEvidenceLifecycleTransitions,
  pickHighestPrecedencePolicy,
} from "./governance-lifecycle.js";

// -----------------------------------------------------------------------------
// Phase 27.5 — Governance operationalization (reconciliation workers,
// destruction execution lifecycle, immutable storage drift outcomes,
// notification engine, export lineage snapshots, analytics catalog)
// -----------------------------------------------------------------------------

export type {
  AnalyticsWindow,
  DestructionExecutionPhase,
  DestructionExecutionStatus,
  GovernanceAnalyticsMetric,
  GovernanceExportSnapshotInput,
  GovernanceExportSnapshotKind,
  GovernanceNotificationChannel,
  GovernanceNotificationDeliveryStatus,
  GovernanceNotificationKind,
  GovernanceNotificationSeverity,
  GovernanceReconciliationKind,
  GovernanceReconciliationStatus,
  GovernanceReconciliationTrigger,
  ImmutableStorageCheckOutcome,
} from "./governance-operations.js";

export {
  ANALYTICS_WINDOWS,
  DEDUPE_KEY_MAX_LEN,
  DEFAULT_NOTIFICATION_CHANNELS,
  DESTRUCTION_EXECUTION_PHASES,
  DESTRUCTION_EXECUTION_STATUS_LABELS,
  DESTRUCTION_EXECUTION_STATUSES,
  GOVERNANCE_ANALYTICS_METRICS,
  GOVERNANCE_EXPORT_SNAPSHOT_KINDS,
  GOVERNANCE_NOTIFICATION_CHANNELS,
  GOVERNANCE_NOTIFICATION_DELIVERY_STATUSES,
  GOVERNANCE_NOTIFICATION_KIND_LABELS,
  GOVERNANCE_NOTIFICATION_KINDS,
  GOVERNANCE_NOTIFICATION_SEVERITIES,
  GOVERNANCE_RECONCILIATION_KINDS,
  GOVERNANCE_RECONCILIATION_STATUSES,
  GOVERNANCE_RECONCILIATION_TRIGGERS,
  GovernanceExportSnapshotInputSchema,
  IMMUTABLE_STORAGE_CHECK_OUTCOMES,
  IMMUTABLE_STORAGE_DRIFT_OUTCOMES,
  IMMUTABLE_STORAGE_OUTCOME_LABELS,
  NOTIFICATION_SUMMARY_MAX_LEN,
  NOTIFICATION_THROTTLE_SECONDS,
  NOTIFICATION_TITLE_MAX_LEN,
  NOTIFICATION_TO_INCIDENT_SEVERITY,
  analyticsWindowToMilliseconds,
  isDriftOutcome,
  isTerminalDestructionExecutionStatus,
  isValidDedupeKey,
} from "./governance-operations.js";

// Governance notification emission contract (extracted 2026-07-14):
// scrub / bound / severity-escalation / channel-routing helpers shared
// by the sole runtime writer (worker notification-emitter). See
// governance-notification-contract.ts.
export {
  SEVERITY_RANK,
  boundedJson,
  resolveChannels,
  scrubMetadata,
} from "./governance-notification-contract.js";

// -----------------------------------------------------------------------------
// Phase 26.75 — Identity runtime (quarantine, geo, privileged action
// catalog, runtime risk recompute, trust decay)
// -----------------------------------------------------------------------------

export type {
  GeoLookupResult,
  GeoProvider,
  PrivilegedAction,
  PrivilegedSessionAgeingInput,
  RuntimeAdaptiveDecision,
  SessionQuarantineReason,
  TrustDecayInput,
} from "./identity-runtime.js";

export {
  FORCED_REAUTH_COOLDOWN_DEFAULT_MINUTES,
  GEO_CACHE_NEGATIVE_TTL_HOURS,
  GEO_CACHE_TTL_DAYS,
  GEO_LOOKUP_DEFAULT_TIMEOUT_MS,
  GEO_LOOKUP_MAX_TIMEOUT_MS,
  GEO_PROVIDERS,
  GeoProviderSchema,
  HIGH_RISK_INCIDENT_DEDUP_HOURS,
  HIGH_RISK_INCIDENT_DEFAULT_THRESHOLD,
  PRIVILEGED_ACTIONS,
  PRIVILEGED_ACTION_REQUIRES_FRESH_AUTH_HOURS,
  PRIVILEGED_SESSION_MAX_AGE_DEFAULT_HOURS,
  PrivilegedActionSchema,
  RUNTIME_RISK_RECOMPUTE_DEFAULT_MINUTES,
  RUNTIME_RISK_RECOMPUTE_MAX_MINUTES,
  RUNTIME_RISK_RECOMPUTE_MIN_MINUTES,
  SESSION_QUARANTINE_DEFAULT_HOURS,
  SESSION_QUARANTINE_MAX_HOURS,
  SESSION_QUARANTINE_REASONS,
  SessionQuarantineReasonSchema,
  TRUST_DECAY_DEFAULT_MAX,
  TRUST_DECAY_RISKY_INCREMENT,
  TRUST_DECAY_STALE_DAYS,
  TRUST_DECAY_STALE_POINTS_PER_DAY,
  computeTrustDecay,
  trustDecayReachesAtUtc,
  isForcedReauthAllowed,
  isSessionDueForRiskRecompute,
  privilegedActionRequiresFreshAuth,
} from "./identity-runtime.js";

// -----------------------------------------------------------------------------
// Phase 26.5 — Identity hardening (suspicious sessions, adaptive auth,
// SCIM Groups, identity event timeline, sampled heartbeat)
// -----------------------------------------------------------------------------

export type {
  AdaptiveAuthDecision,
  AdaptiveAuthInput,
  AdaptiveAuthResult,
  ConcurrentSessionFingerprint,
  IdentityTimelineEvent,
  IdentityTimelineEventKind,
  ScimGroupInput,
  ScimGroupMappedRole,
  ScimGroupMember,
  ScimGroupPatchOpInput,
  ScimGroupResource,
  ScimGroupStatus,
  SessionRiskLevel,
  SessionTimeoutDecision,
  SessionTimeoutPolicyFields,
  SessionTimeoutRole,
  SsoCallbackAttemptStatus,
  SuspiciousSessionSignal,
  SuspiciousSessionSignalKind,
} from "./identity-hardening.js";

export {
  ADAPTIVE_AUTH_DECISIONS,
  IDENTITY_TIMELINE_EVENT_KINDS,
  SCIM_GROUP_MAPPED_ROLES,
  SCIM_GROUP_SCHEMA_URI,
  SCIM_GROUP_STATUSES,
  SESSION_HEARTBEAT_DEFAULT_SAMPLE_SECONDS,
  SESSION_HEARTBEAT_MAX_SAMPLE_SECONDS,
  SESSION_HEARTBEAT_MIN_SAMPLE_SECONDS,
  SESSION_RISK_HIGH_THRESHOLD,
  SESSION_RISK_LEVELS,
  SESSION_RISK_MEDIUM_THRESHOLD,
  SESSION_STALE_DEFAULT_MINUTES,
  SSO_CALLBACK_ATTEMPT_STATUSES,
  SSO_CALLBACK_STATE_TTL_SECONDS,
  SUSPICIOUS_SESSION_SIGNAL_KINDS,
  SUSPICIOUS_SESSION_SIGNAL_WEIGHTS,
  ScimGroupPatchOpSchema,
  ScimGroupSchema,
  SuspiciousSessionSignalKindSchema,
  computeSuspiciousSessionRisk,
  concurrentSessionsSignalApplies,
  countCorroboratedConcurrentSessions,
  CONCURRENT_RISKY_SESSIONS_MIN_CORROBORATED,
  evaluateAdaptiveAuth,
  evaluateSessionTimeout,
  isSafeRedirectAfter,
  isSessionStale,
  resolveSessionTimeoutSecondsForRole,
  sessionRiskLevel,
  shouldWriteHeartbeat,
} from "./identity-hardening.js";

// -----------------------------------------------------------------------------
// Phase 26 — Identity providers (SSO + SCIM)
// -----------------------------------------------------------------------------

export type {
  JitProvisioningDecision,
  JitProvisioningPolicy,
  ScimEmail,
  ScimError,
  ScimPatchOpInput,
  ScimScope,
  ScimUserInput,
  ScimUserName,
  ScimUserPatchPlan,
  ScimUserResource,
  SsoConnectionCreateInput,
  SsoConnectionStatus,
  SsoProvider,
} from "./identity-providers.js";

export {
  SCIM_ERROR_SCHEMA_URI,
  SCIM_LIST_RESPONSE_SCHEMA_URI,
  SCIM_PATCH_OP_SCHEMA_URI,
  SCIM_SCOPES,
  SCIM_TOKEN_BYTES,
  SCIM_TOKEN_PREFIX,
  SCIM_TOKEN_PREFIX_LENGTH,
  SCIM_USER_SCHEMA_URI,
  SSO_CONNECTION_STATUSES,
  SSO_PROVIDERS,
  SSO_PROVIDER_LABELS,
  ScimPatchOpSchema,
  ScimScopeSchema,
  ScimUserSchema,
  SsoConnectionCreateInputSchema,
  SsoConnectionStatusSchema,
  SsoProviderSchema,
  emailMatchesAllowedDomains,
  evaluateJitProvisioning,
  interpretScimUserPatch,
  isAllowedSsoConnectionTransition,
  normaliseEmailDomain,
  scimError,
  ssoProviderLabel,
  ssoProviderProtocol,
} from "./identity-providers.js";

// -----------------------------------------------------------------------------
// Phase 25.5 — Reviewer Operations Hardening additions
// -----------------------------------------------------------------------------

export type {
  EscalationAnalyticsBucket,
  EscalationAnalyticsHotspot,
  EscalationAnalyticsProjection,
  ReviewerOpsBulkAction,
  ReviewerOpsBulkInput,
  ReviewerOpsBulkItemErrorCode,
  ReviewerOpsBulkItemResult,
  ReviewerOpsBulkNextAction,
  ReviewerOpsReminderKind,
  ReviewerOpsReminderStatus,
  OperationsSavedViewFilter,
  ReviewerOpsSlaPolicyOverride,
  ReviewerPerformanceProjection,
  ReviewerPerformanceRow,
  SavedViewScope,
  SlaPolicyResolutionInput,
} from "./reviewer-ops.js";

export {
  OPERATIONS_SAVED_VIEW_SCHEMA_VERSION,
  OPERATIONS_SAVED_VIEW_SCOPE,
  OperationsSavedViewFilterSchema,
  REVIEWER_OPS_BULK_ACTIONS,
  REVIEWER_OPS_BULK_HIGH_RISK_ACTIONS,
  REVIEWER_OPS_BULK_ITEM_ERROR_CODES,
  REVIEWER_OPS_BULK_ITEM_ERRORS,
  REVIEWER_OPS_BULK_MAX_ITEMS,
  REVIEWER_OPS_INACTIVITY_DEFAULT_HOURS,
  REVIEWER_OPS_INACTIVITY_MAX_HOURS,
  REVIEWER_OPS_REMINDER_KINDS,
  REVIEWER_OPS_REMINDER_STATUSES,
  REVIEWER_OPS_SAVED_VIEW_SCOPE,
  REVIEWER_OPS_SLA_POLICY_HOURS_MAX,
  REVIEWER_OPS_SLA_POLICY_HOURS_MIN,
  ReviewerOpsBulkActionSchema,
  ReviewerOpsBulkInputSchema,
  ReviewerOpsReminderKindSchema,
  ReviewerOpsSlaPolicySchema,
  SAVED_VIEW_SCOPES,
  SEARCH_SAVED_VIEW_SCOPE,
  isReviewerInactive,
  resolveReviewerOpsSlaPolicy,
} from "./reviewer-ops.js";

// Phase 12 — reliability canonical types
export type { UploadSessionStatus } from "./reliability.js";

export {
  DEFAULT_MAX_EVIDENCE_SIZE_BYTES,
  DEFAULT_MAX_UPLOAD_FILE_SIZE_BYTES,
  DEFAULT_MULTIPART_PART_SIZE_BYTES,
  DEFAULT_MULTIPART_THRESHOLD_BYTES,
  DEFAULT_UPLOAD_ABANDONED_HOURS,
  DEFAULT_UPLOAD_STALLED_MINUTES,
  MULTIPART_PART_SIZE_MAX_BYTES,
  MULTIPART_PART_SIZE_MIN_BYTES,
  UPLOAD_ABANDONED_HOURS_MAX,
  UPLOAD_ABANDONED_HOURS_MIN,
  UPLOAD_SESSION_STATUSES,
  UPLOAD_SESSION_TERMINAL_STATUSES,
  UPLOAD_STALLED_MINUTES_MAX,
  UPLOAD_STALLED_MINUTES_MIN,
  isAllowedUploadSessionTransition,
  isTerminalUploadSessionStatus,
  listAllowedUploadSessionTransitions,
  readMaxEvidenceSizeBytes,
} from "./reliability.js";

export {
  EVIDENCE_REQUEST_DELIVERABLE_STATUSES,
  EVIDENCE_REQUEST_DELIVERABLE_STATUS_LABEL,
  EVIDENCE_REQUEST_PRIORITIES,
  EVIDENCE_REQUEST_RECIPIENT_MODES,
  EVIDENCE_REQUEST_RESPONSE_STATUSES,
  EVIDENCE_REQUEST_RESPONSE_STATUS_LABEL,
  EVIDENCE_REQUEST_STATUSES,
  EVIDENCE_REQUEST_STATUS_LABEL,
  EVIDENCE_REQUEST_TYPES,
  EvidenceRequestDeliverableInputSchema,
  EvidenceRequestDeliverableStatusSchema,
  EvidenceRequestInputSchema,
  EvidenceRequestPrioritySchema,
  EvidenceRequestRecipientModeSchema,
  EvidenceRequestResponseStatusSchema,
  EvidenceRequestStatusSchema,
  EvidenceRequestTypeSchema,
  canTransitionEvidenceRequest,
  isExternalRecipientMode,
  isTerminalEvidenceRequestStatus,
} from "./evidence-request.js";

// -----------------------------------------------------------------------------
// Phase X — Canonical decision contracts (single source of truth for
// the pure formulas the api and worker runtimes both consume).
// -----------------------------------------------------------------------------

export type {
  CanonicalDecision,
  CanonicalDecisionReason,
  CanonicalDestructionFacts,
  CanonicalDomain,
  CanonicalExportFacts,
  CanonicalExportOutcome,
  CanonicalLifecycleTransitionFacts,
  CanonicalPolicyPick,
  RuntimeOwner,
  RuntimeOwnershipEntry,
} from "./canonical-decisions.js";
export {
  canonicalCanEnterPendingDestruction,
  canonicalEvaluateExportEligibility,
  canonicalEvaluateLifecycleTransition,
  canonicalIsAllowedDestructionReviewTransition,
  canonicalIsAllowedEvidenceLifecycleTransition,
  canonicalIsAllowedRetentionPolicyTransition,
  canonicalIsTerminalDestructionReviewStatus,
  canonicalIsTerminalLifecycleState,
  canonicalListAllowedEvidenceLifecycleTransitions,
  canonicalPickHighestPrecedencePolicy,
  decisionAllow,
  decisionDeny,
  findRuntimeOwners,
  RUNTIME_OWNERSHIP_MAP,
} from "./canonical-decisions.js";

// -----------------------------------------------------------------------------
// Phase X — Operational contracts (typed queue payloads, worker
// execution context, correlation IDs, retry profiles).
// -----------------------------------------------------------------------------

export type {
  AuditEventEmission,
  GovernanceNotificationEmission,
  LifecycleTransitionEmission,
  QueuePayloadEnvelope,
  QueueRetryConfig,
  QueueRetryProfile,
  WorkerExecutionContext,
  WorkerExecutionTrigger,
} from "./operational-contracts.js";
export {
  QUEUE_RETRY_PROFILES,
  WORKER_EXECUTION_TRIGGERS,
  ingestCorrelationId,
  isQueuePayloadEnvelope,
  isValidCorrelationId,
  newCorrelationId,
  newQueuePayloadEnvelope,
  newWorkerExecutionContext,
  parseQueueEnvelope,
} from "./operational-contracts.js";

// -----------------------------------------------------------------------------
// Phase Y — Observability runtime primitives (Prometheus exporter,
// trace context, withSpan helper, alert threshold catalog).
// -----------------------------------------------------------------------------

export type {
  OperationalAlertSeverity,
  OperationalAlertThreshold,
  PromLabel,
  PromMetric,
  PromMetricKind,
  PromSnapshot,
  SpanOutcome,
  SpanSink,
  TraceContext,
  AlertRuleEvaluation,
  AlertRuleMeasurement,
  AlertRuleReading,
  AlertRuleSummary,
} from "./observability-runtime.js";

export {
  OPERATIONAL_ALERT_THRESHOLDS,
  ALERT_RULE_MEASUREMENTS,
  evaluateAlertRules,
  summariseAlertRules,
  evaluateAlerts,
  formatPrometheusExposition,
  newTraceContext,
  parseTraceParentHeader,
  safeLabelSet,
  sanitizePromLabelValue,
  traceParentHeader,
  withSpan,
} from "./observability-runtime.js";

// -----------------------------------------------------------------------------
// Phase Z — Failure-mode audit map (canonical catalog of the failure
// modes the platform must survive). Used by the Phase Z hardening test
// suite and operator runbooks.
// -----------------------------------------------------------------------------

export type {
  FailureDomain,
  FailureModeEntry,
  FailureSeverity,
  ValidationStrategy,
} from "./failure-mode-audit.js";
export {
  FAILURE_MODE_AUDIT,
  failureModesByDomain,
  failureModesBySeverity,
  findFailureMode,
} from "./failure-mode-audit.js";

// -----------------------------------------------------------------------------
// Phase 28-D — Canonical package-eligibility helper. Same shape as
// canonicalEvaluateExportEligibility; both gates share a single
// precedence ladder so the operator always sees the most-restrictive
// blocker first. Package adds an extra BLOCKED_BY_IMMUTABLE_DRIFT
// outcome that fires when the immutable-storage reconciliation worker
// has an open incident for the evidence.
// -----------------------------------------------------------------------------

export type {
  CanonicalPackageDecision,
  CanonicalPackageFacts,
  PackageEligibilityOutcome,
} from "./governance-package-eligibility.js";
export {
  PACKAGE_ELIGIBILITY_OUTCOMES,
  canonicalEvaluatePackageEligibility,
  exportEligibilityLabel,
  packageEligibilityLabel,
} from "./governance-package-eligibility.js";

// -----------------------------------------------------------------------------
// Phase 28-E — External review lifecycle + privacy-filter primitives.
// -----------------------------------------------------------------------------

export type {
  ExternalReviewAccessDecision,
  ExternalReviewAccessFacts,
  ExternalReviewAccessState,
  ExternalReviewEvidenceProjection,
} from "./external-review.js";
export {
  EXTERNAL_REVIEW_ACCESS_STATES,
  EXTERNAL_REVIEW_EVIDENCE_FORBIDDEN_FIELDS,
  EXTERNAL_REVIEW_EVIDENCE_SAFE_FIELDS,
  ExternalReviewAccessStateSchema,
  evaluateExternalReviewAccess,
  isActiveExternalReviewState,
  isAllowedExternalReviewTransition,
  isTerminalExternalReviewState,
  projectEvidenceForExternalReview,
} from "./external-review.js";

// -----------------------------------------------------------------------------
// Phase 3B Enterprise Closure — intelligence-closure contracts
// (executive metrics ranges, trend math, lifecycle audit codes, quality projections)
// -----------------------------------------------------------------------------

export type {
  AuditEventsManifestEntry,
  BudgetBreachProjection,
  BudgetBreachRow,
  BudgetGovernanceManifestEntry,
  BudgetSpendProjection,
  BudgetSpendRow,
  CorrectionVersionChainManifestEntry,
  CorrectionVersionChainProjection,
  CorrectionVersionRow,
  ExecutiveAiTrend,
  ExecutiveCaptureTrend,
  ExecutiveCostTrend,
  ExecutiveCorrectionTrend,
  ExecutiveEvidenceTrend,
  ExecutiveMetricsRange,
  ExecutiveReviewTrend,
  ExecutiveSlaTrend,
  ExecutiveTrendsProjection,
  ExecutiveVerificationTrend,
  IntelligenceLifecycleCategory,
  IntelligenceLifecycleCode,
  ProviderQualityManifestEntry,
  ProviderQualityProjection,
  ProviderQualityRow,
  ReviewerQualityProjection,
  ReviewerQualityRow,
  TeamQualityProjection,
  TeamQualityRow,
  TrendDirection,
  TrendMetric,
} from "./intelligence-closure.js";

export {
  EXECUTIVE_METRICS_RANGES,
  EXECUTIVE_TRENDS_SCHEMA_VERSION,
  INTELLIGENCE_LIFECYCLE_CATEGORIES,
  INTELLIGENCE_LIFECYCLE_CODES,
  TREND_DIRECTIONS,
  buildTrendMetric,
  classifyLifecycleCategory,
  classifyTrend,
  rangeWindowMs,
} from "./intelligence-closure.js";

// -----------------------------------------------------------------------------
// Phase 1B Closure — canonical-JSON + capture-trust contracts
// (shared cross-runtime canonical serialiser + capture trust primitives)
// -----------------------------------------------------------------------------

export {
  canonicalize as canonicalJson,
  canonicalUtf8Length,
  CanonicalJsonError,
} from "./canonical-json.js";

// -----------------------------------------------------------------------------
// Phase 4B — Product Packaging & Lifecycle contracts
// (product lines, entitlements, exchange, webhooks, retention,
//  legal hold, archive tiers, destruction governance, lifecycle dashboard)
// -----------------------------------------------------------------------------

export type {
  ArchiveTier,
  ArchiveManifestEntry,
  ArchiveTransitionProjection,
  ChainTransferProjection,
  ChainTransferState,
  DestructionCertificateProjection,
  DestructionLifecycleCode,
  DestructionManifestEntry,
  DestructionRequestProjection,
  DestructionState,
  EntitlementKey,
  EntitlementProjection,
  ExchangeManifestEntry,
  ExchangePackageKind,
  ExchangePackageProjection,
  ExchangePackageState,
  LegalHoldKind,
  LegalHoldLifecycleCode,
  LegalHoldManifestEntry,
  LegalHoldProjection,
  LegalHoldState,
  LifecycleCapabilityState,
  LifecycleCapabilityStatus,
  LifecycleDashboardCapabilities,
  LifecycleDashboardProjection,
  LifecycleManifestEntry,
  ProductAndLifecycleLimitation,
  ProductLine,
  ProductLineProjection,
  RetentionManifestEntry,
  RetentionPolicyProjection,
  RetentionPolicyTemplate,
  TransferManifestEntry,
  WebhookDeliveryState,
  WebhookEventKind,
} from "./product-and-lifecycle.js";

export {
  ARCHIVE_TIERS,
  ARCHIVE_TIER_OBJECT_TAG,
  CHAIN_TRANSFER_STATES,
  DESTRUCTION_LIFECYCLE_CODES,
  DESTRUCTION_STATES,
  ENTITLEMENT_KEYS,
  EXCHANGE_PACKAGE_KINDS,
  EXCHANGE_PACKAGE_STATES,
  LEGAL_HOLD_KINDS,
  LEGAL_HOLD_LIFECYCLE_CODES,
  LEGAL_HOLD_STATES,
  LIFECYCLE_CAPABILITY_STATUSES,
  LIFECYCLE_DASHBOARD_SCHEMA_VERSION,
  PRODUCT_AND_LIFECYCLE_LIMITATIONS,
  PRODUCT_LINES,
  RETENTION_POLICY_TEMPLATES,
  WEBHOOK_DELIVERY_STATES,
  WEBHOOK_EVENT_KINDS,
} from "./product-and-lifecycle.js";

// -----------------------------------------------------------------------------
// Phase 28-E — Enterprise discovery foundation. Architecture
// primitives only; no engine.
// -----------------------------------------------------------------------------

export type {
  DiscoveryFilterDecision,
  DiscoveryFilterFacts,
  DiscoveryForbiddenField,
  IndexingEvent,
  IndexingEventKind,
  IndexingEventSink,
  SafeCaseDocument,
  SafeDocumentEnvelope,
  SafeEscalationDocument,
  SafeEvidenceDocument,
  SafeExternalReviewShareDocument,
  SafeIncidentDocument,
  SafeOperationalEventDocument,
  SafeReviewTaskDocument,
  SafeSearchableDocument,
  SafeVerificationPackageDocument,
  SearchableEntityKind,
} from "./discovery-foundation.js";
export {
  DISCOVERY_FORBIDDEN_FIELDS,
  INDEXING_EVENT_KINDS,
  SEARCHABLE_ENTITY_KINDS,
  SearchableEntityKindSchema,
  applyDiscoveryFilter,
  emitIndexingEvent,
  registerIndexingEventSink,
} from "./discovery-foundation.js";

// -----------------------------------------------------------------------------
// Phase 1B — Capture Trust contracts
// (provenance classes, trust event codes, device attestation, capture signature)
// -----------------------------------------------------------------------------
export {
  CAPTURE_PROVENANCE_CLASSES,
  PROVENANCE_CHAIN_SCHEMA_VERSION,
  CAPTURE_TRUST_EVENT_CODES,
  DEVICE_ATTESTATION_PROVIDERS,
  DEVICE_ATTESTATION_FAILURE_REASONS,
  CAPTURE_SIGNATURE_ALGORITHMS,
  CAPTURE_MODES,
  CAPTURE_SIGNATURE_VERDICTS,
  DEVICE_ATTESTATION_VERDICTS,
  STANDING_PROVENANCE_LIMITATIONS,
  PROVENANCE_LIMITATION_CODES,
  CAPTURE_INGEST_WARNINGS,
  CAPTURE_INGEST_DENIAL_REASONS,
  PROVENANCE_CHAIN_SCHEMA_VERSION_V1,
  ATTESTATION_VERIFIER_VERSION,
  CRYPTOGRAPHIC_ATTESTATION_VERIFIER_VERSIONS,
  isPositiveAttestationVerdict,
  projectRecordedAttestationVerdict,
  clampProvenanceClass,
  demoteToClassC,
  attestationVerdictKeepsClassA,
  signatureVerdictIsFatal,
  describeDeviceSignatureVerdict,
} from "./capture-trust.js";
export type {
  CaptureProvenanceClass,
  CaptureSignaturePayload,
  ProvenanceChain,
  CaptureTrustEventCode,
  DeviceAttestationProvider,
  DeviceAttestationFailureReason,
  CaptureSignatureAlgorithm,
  CaptureMode,
  CaptureSignatureVerdict,
  DeviceAttestationVerdict,
  CaptureIngestReceipt,
  CaptureIngestWarning,
  CaptureIngestDenialReason,
  ProvenanceLimitationCode,
} from "./capture-trust.js";

// -----------------------------------------------------------------------------
// Phase 1B — Capture SDK Foundation contracts
// (abstract interfaces for cross-runtime capture + provenance + trust)
// -----------------------------------------------------------------------------
export type {
  CaptureSource,
  CaptureContext,
  CaptureResult,
  ProvenanceSigner,
  ProvenanceProof,
  DeviceAttestationAssertion,
  TrustEnvelope,
  CaptureSdkConformance,
} from "./capture-sdk-foundation.js";

// -----------------------------------------------------------------------------
// Phase 2B Closure — External portal closure contracts
// (auth methods, delivery statuses, bulk invitation shapes)
// -----------------------------------------------------------------------------
export {
  PORTAL_AUTH_METHODS,
  INVITATION_DELIVERY_STATUSES,
  BULK_INVITATION_ROW_OUTCOMES,
  BULK_INVITATION_MAX_ROWS,
  EXTERNAL_REVIEWER_ROLES,
  EXTERNAL_PORTAL_ACTIVITY_CODES,
  EXTERNAL_PORTAL_CAPABILITIES,
  EXTERNAL_PORTAL_CAPABILITY_MATRIX,
  EXTERNAL_DECISION_VERDICTS,
  WATERMARK_POLICIES,
  externalPortalCapabilitiesForRole,
} from "./external-review-portal.js";
export type {
  PortalAuthMethod,
  InvitationDeliveryStatus,
  BulkInvitationRowOutcome,
  BulkInvitationResultRow,
  ExternalReviewerRole,
  ExternalPortalActivityCode,
  ExternalPortalCapability,
  ExternalDecisionVerdict,
  WatermarkPolicy,
} from "./external-review-portal.js";

// -----------------------------------------------------------------------------
// Phase 3A Elite Closure — Redaction elite contracts
// (policy version states, assignment precedence, video intelligence)
// -----------------------------------------------------------------------------
export {
  REDACTION_POLICY_VERSION_STATES,
  REDACTION_POLICY_VERSION_TRANSITIONS,
  POLICY_ASSIGNMENT_SCOPES,
  POLICY_ASSIGNMENT_PRECEDENCE,
  POLICY_DETECTION_RULE_ACTIONS,
  REDACTION_POLICY_DOCUMENT_SCHEMA_VERSION,
  REDACTION_POLICY_ACTIVITY_CODES,
  VIDEO_TRACK_KINDS,
  VIDEO_TRACK_STATES,
  VIDEO_FRAME_EXTRACTORS,
  VIDEO_TIMELINE_LAYERS,
  isAllowedPolicyVersionTransition,
} from "./redaction-elite.js";
export type {
  RedactionPolicyVersionState,
  PolicyAssignmentScope,
  PolicyDetectionRuleAction,
  PolicyCustomRegexRule,
  RedactionPolicyDocument,
  RedactionPolicyActivityCode,
  EffectivePolicy,
  VideoTrackKind,
  VideoTrackState,
  VideoFrameExtractor,
  VideoTimelineLayer,
  VideoTrackingVerificationManifestEntry,
  PolicyVerificationManifestEntry,
} from "./redaction-elite.js";

// -----------------------------------------------------------------------------
// Phase 1B — Capture SDK foundation
// (typed interfaces: CaptureContext, CaptureResult, TrustEnvelope, etc.)
// -----------------------------------------------------------------------------
export type * from "./capture-sdk-foundation.js";

// -----------------------------------------------------------------------------
// Phase 2A — Reviewer Workspace contracts
// (roles, capabilities, coding field types, verdicts, QC states, disagreements, hotkeys)
// -----------------------------------------------------------------------------
// Wildcard re-export preserves every export (back-compat). Explicit named
// re-exports below give source-grep contract tests + IDE jump-to-def a
// stable target. Definitions remain in the canonical module — these are
// pure re-exports, no duplication.
export * from "./reviewer-workspace.js";
export {
  REVIEWER_ROLES,
  CODING_FIELD_TYPES,
  DISAGREEMENT_STATES,
  REVIEWER_HOTKEY_CODES,
} from "./reviewer-workspace.js";
export type { ReviewerWorkspaceProjection } from "./reviewer-workspace.js";
// Coding templates (2026-12-01) — the one draft-definition check (API + web).
export * from "./coding-schema-draft.js";

// -----------------------------------------------------------------------------
// Phase 2B — External Reviewer Portal contracts
// (reviewer roles, auth methods, activity codes, watermark, bulk invitation)
// -----------------------------------------------------------------------------
export * from "./external-review-portal.js";
// Note: EXTERNAL_REVIEWER_ROLES, EXTERNAL_PORTAL_CAPABILITIES,
// EXTERNAL_DECISION_VERDICTS, WATERMARK_POLICIES are explicit-named-exported
// in the Phase 2B Closure block above. Only EXTERNAL_PORTAL_LIMITATIONS
// needs to be added here for grep-visibility.
export { EXTERNAL_PORTAL_LIMITATIONS } from "./external-review-portal.js";

// -----------------------------------------------------------------------------
// Phase 3A — Enterprise Redaction Platform contracts
// (artifact kinds, region kinds, detection, decision, approval, derivative,
//  roles, capabilities, activity codes, denial reasons, projection types)
// -----------------------------------------------------------------------------
export * from "./redaction.js";
export {
  REDACTION_ARTIFACT_KINDS,
  REDACTION_VERSION_TRANSITIONS,
  REDACTION_CAPABILITY_MATRIX,
  classifyConfidence,
  isValidRegionGeometry,
} from "./redaction.js";
export type {
  RedactionProjectProjection,
  PortalRedactionExposure,
  RedactionVerificationManifestEntry,
} from "./redaction.js";

// -----------------------------------------------------------------------------
// Phase 3A Elite Closure — Policy + Video Intelligence contracts
// (policy version states, assignment scopes, video track/frame/timeline types)
// -----------------------------------------------------------------------------
export * from "./redaction-elite.js";

// -----------------------------------------------------------------------------
// Phase 3B — Enterprise Intelligence Platform contracts
// (modalities, record kinds, providers, confidence bands, cost units, budgets,
//  audit transparency, executive metrics schema)
// -----------------------------------------------------------------------------
export * from "./media-intelligence-platform.js";
export {
  MEDIA_INTELLIGENCE_PROVIDERS,
  PROVIDER_ADAPTER_OPERATIONS,
  EXECUTIVE_METRICS_SCHEMA_VERSION,
  AUDIT_TRANSPARENCY_CATEGORIES,
} from "./media-intelligence-platform.js";
export type {
  MediaIntelligenceRecordProjection,
  ExecutiveMetricsProjection,
  ProviderBudgetGateResult,
} from "./media-intelligence-platform.js";

// -----------------------------------------------------------------------------
// Phase 4A — Trust Center + Enterprise Governance contracts
// (trust articles, subprocessors, status page, org/dept/delegated-admin,
//  governance policy, access review campaign, cross-org review, manifests)
// -----------------------------------------------------------------------------
export * from "./trust-and-governance.js";

// -----------------------------------------------------------------------------
// Canonical evidence digest policy — single source of truth for the
// 5 digests (content, fingerprint, signature, tsa, ots) + invariants.
// Browser-safe: pure functions only, no node:crypto.
// -----------------------------------------------------------------------------
export * from "./evidence-digest-policy.js";

// -----------------------------------------------------------------------------
// Custody hash helpers (canonicalJsonValue + buildCustodyEventHash)
//
// NOT re-exported from this barrel. `custody-hash.ts` imports `node:crypto`,
// which Webpack cannot resolve in the browser bundle (UnhandledSchemeError).
// Every real consumer (worker + api custody-events services) already imports
// directly from the `@proovra/shared/custody-hash` subpath, so removing the
// barrel re-export is non-breaking for those callers and stops the Node-only
// graph from being dragged into the Next.js client bundle whenever any web
// file touches `@proovra/shared`.
//
// To use the custody hash helpers:
//   import { buildCustodyEventHash, canonicalJsonValue } from "@proovra/shared/custody-hash";
// -----------------------------------------------------------------------------

// PROOVRA Phase 1 — Evidence Lifecycle Contract.
// Single canonical contract for the 14 lifecycle steps (capture →
// publish → anchor). NOT a new truth layer; every "material" here is a
// pointer to an existing fact (Evidence column, CustodyEvent type,
// Report/VerificationPackage row). Read-only helpers; no DB writes.
// See packages/shared/src/evidence-lifecycle-contract.ts.
export {
  EVIDENCE_LIFECYCLE_STEPS,
  EVIDENCE_LIFECYCLE_EVENT_NAMES,
  EVIDENCE_LIFECYCLE_MATERIALS,
  EVIDENCE_LIFECYCLE_FAILURE_CODES,
  EVIDENCE_LIFECYCLE_SNAPSHOT_SEMANTICS,
  EVIDENCE_LIFECYCLE_OUTPUT_TYPES,
  getLifecycleStepDefinition,
  listEvidenceLifecycleSteps,
  validateLifecycleStepInputs,
  deriveLifecycleMaterialAvailability,
  deriveLifecycleReadinessForOutput,
  getOutputRequirements,
} from "./evidence-lifecycle-contract.js";
export type {
  EvidenceLifecycleStep,
  EvidenceLifecycleEventName,
  EvidenceLifecycleMaterial,
  EvidenceLifecycleFailureCode,
  EvidenceLifecycleSnapshotSemantic,
  EvidenceLifecycleOutputType,
  EvidenceLifecycleStepDefinition,
  LifecycleMaterialPresenceMap,
  LifecycleStepInputValidation,
  LifecycleOutputReadiness,
} from "./evidence-lifecycle-contract.js";

// Canonical Evidence retention / archive / trash / destruction authority.
// The ONE domain module for product lifecycle state + archive/trash/restore/
// destroy capability + destruction eligibility (see the module header). Every
// surface — Library, Details, single + bulk routes, trash-grace worker,
// destruction executor, dry-run tool — derives from this.
export {
  resolveEvidenceProductState,
  computeEffectiveRetentionUntil,
  computeEvidenceDestructionEligibility,
  computeEvidenceLifecycleCapabilities,
  evaluateDestructionCandidate,
  evaluateTrashExit,
  toEvidenceLifecycleProjection,
  EVIDENCE_LIFECYCLE_RESPONSE_FIELD,
  EVIDENCE_OBJECT_RETENTION_DAYS,
  MINIMUM_FUTURE_LOCK_MS,
  RetentionHorizonEndedError,
  strongestObjectLockMode,
  resolvePlatformRetentionDays,
  resolveObjectLockModeName,
  computeEvidenceRetentionHorizon,
  resolveObjectRetainUntil,
  objectLockPostureViolations,
  decideObjectLockBootstrap,
} from "./evidence-retention-lifecycle.js";
export type {
  EvidenceProductState,
  EvidenceLifecycleBlockReason,
  EvidenceRetentionLifecycleInput,
  EvidenceDestructionEligibility,
  EvidenceLifecycleCapabilities,
  DestructionCandidateEvaluation,
  EvidenceLifecycleProjection,
  StorageRetentionTruth,
  TrashExitDecision,
  TrashExitEvaluation,
  ObjectLockModeName,
  EvidenceRetentionHorizonInput,
  ObjectLockPostureViolation,
  ObjectLockBucketProbe,
  ObjectLockBootstrapDecision,
} from "./evidence-retention-lifecycle.js";

// PROOVRA Phase 2 — Canonical Evidence Materials.
// Pure, read-only projection of existing lifecycle facts into one
// typed bundle that Report PDF, Verification Package, Public Verify,
// and internal projections all consume. NOT a new truth layer.
// See packages/shared/src/canonical-evidence-materials.ts.
export {
  CANONICAL_SNAPSHOT_LIVE_SEMANTICS,
  CANONICAL_WORKSPACE_SCOPES,
  CANONICAL_OUTPUT_TYPES,
  deriveCanonicalWorkspaceScope,
  describeCanonicalWorkspaceScope,
  buildCanonicalEvidenceMaterials,
  buildCanonicalEvidenceMaterialsWithTrustInput,
  buildCanonicalEvidenceRecord,
  buildCanonicalFingerprintMaterial,
  buildCanonicalPartIndex,
  buildCanonicalCustodySnapshot,
  buildCanonicalIdentitySnapshot,
  buildCanonicalTimestampState,
  buildCanonicalStorageState,
  buildCanonicalOtsState,
  buildCanonicalMediaIntelligenceSnapshot,
  buildCanonicalTrustDecisionMaterial,
  buildCanonicalLegalBoundaryMaterial,
  deriveCanonicalMaterialAvailability,
  deriveCanonicalArtifactAvailability,
  deriveCanonicalOutputContext,
  LIVE_DELTA_MATERIALS,
  LIVE_DELTA_MATERIAL_LABELS,
  liveDeltaMaterialsText,
} from "./canonical-evidence-materials.js";
export type { LiveDeltaMaterial } from "./canonical-evidence-materials.js";
export {
  TSA_FAILURE_NOTES,
  TSA_NOT_OBTAINED_SUPPORT_STATEMENT,
  tsaFailureCategory,
  tsaFailureNote,
} from "./tsa-failure-copy.js";
export type { TsaFailureCategory } from "./tsa-failure-copy.js";
export type {
  CanonicalSnapshotLiveSemantics,
  CanonicalWorkspaceScope,
  CanonicalWorkspaceScopeInput,
  CanonicalOutputType,
  CanonicalOutputContext,
  CanonicalEvidenceRecord,
  CanonicalFingerprintMaterial,
  CanonicalPartIndexEntry,
  CanonicalPartIndexMaterial,
  CanonicalCustodySnapshotMaterial,
  CanonicalIdentitySnapshotMaterial,
  CanonicalTimestampStateMaterial,
  CanonicalStorageStateMaterial,
  CanonicalOtsStateMaterial,
  CanonicalMediaIntelligenceSnapshotMaterial,
  CanonicalTrustDecisionMaterial,
  CanonicalLegalBoundaryMaterial,
  CanonicalMaterialIssue,
  CanonicalMaterialIssueSeverity,
  CanonicalMaterialAvailability,
  CanonicalEvidenceMaterials,
  CanonicalMaterialsBuildInput,
  EvidenceTrustDecision,
} from "./canonical-evidence-materials.js";

export * from "./timestamp-format.js";
export * from "./tenant-url.js";

// PHASE 12 — POINT 5: the ONE queue/worker integrity authority. Queue names,
// job names, payload schema + version, deterministic job ids, retry policy,
// terminal vocabulary and the single enqueue helper both processes import.
export * from "./queue-integrity/index.js";

// The ONE `POST /v1/evidence/bulk` request contract: action vocabulary, the
// id bound the client must respect, and the builder that omits an absent
// optional instead of serialising a null the API's schema has no word for.
export * from "./evidence-bulk-actions.js";

// The ONE status-transition table for the Contact Sales and Demo Request
// queues: which moves are allowed, which of them are consequential enough to
// confirm, and the refusal codes the API answers with. The API enforces it;
// the admin pages read it to decide what to offer.
export * from "./commercial-request-transitions.js";

// External intake — the organization's own customer identifier.
export {
  CUSTOMER_ID_MAX_LENGTH,
  isValidCustomerId,
  normalizeCustomerId,
} from "./workflow-intake.js";

// PHASE 5 — the derived correlation both the API and the Worker compute for
// a queue job, so a replay request and its eventual result can be joined.
export * from "./queue-job-correlation.js";

// UC-0 — the ONE acquisition authority ("how did this Evidence enter
// PROOVRA?"), artifact classes, derivative lineage vocabulary, and the typed
// public Verify acquisition contract.
export * from "./evidence-acquisition.js";
// AUD-013 — THE record-signature validity resolver (revoked / rotated / mismatched keys).
export * from "./record-signature-validity.js";
// B7A-F-006 — a record's signing-key-compromise state and the linked replacement.
export * from "./key-compromise-replacement.js";
// UC — the ONE cross-platform capture-capability authority (F7). Answers a
// PRODUCT/PLATFORM question only ("which capture channels can this platform
// offer, and in what truthful availability state?"). It never decides
// authorization or commercial eligibility.
export * from "./capture-capability.js";
export * from "./capture-window.js";
export * from "./web-capture-manifest.js";
export * from "./screen-capture-manifest.js";
export * from "./screen-continuous-manifest.js";
export * from "./capture-limits.js";
export * from "./intake-limits.js";
export * from "./screen-reconstruction.js";
export * from "./screen-keyframes.js";
export * from "./screen-intelligence.js";
export * from "./screen-intelligence-descriptor.js";
export * from "./local-ocr-capability.js";

/*
 * THE USER-FACING ERROR DICTIONARY, FROM THE ROOT TOO.
 *
 * It has its own subpath export for the web, which resolves package
 * `exports`. Metro does not, by default: a subpath import from the native app
 * fails to resolve at all, which is how the first REACHED subpath import —
 * this one — took the Android bundle down. The root entry is what the native
 * app can resolve, so the same table is available from both.
 */
export * from "./user-facing-errors.js";

/* Same reason as the dictionary above: the native app resolves the root. */
export * from "./password-rules.js";
export * from "./security-event-labels.js";

/* Tenant service status: the one client reading of GET /v1/runtime/status (web + native). */
export * from "./tenant-service-status.js";

/* Verification package format 5: the seal that binds every entry, including the embedded report. */
export * from "./package-seal.js";

/* Decision B: the basic public verification projection, independent of the owner's subscription. */
export * from "./basic-verification.js";

export * from "./tsa-validation-state.js";

// THE canonical trust-signal state (PASSED … NOT_APPLICABLE) and its TSA/OTS resolvers.
export * from "./trust-signal-state.js";

// ET-CUS-13 — THE one custody event label (report, web and mobile timelines).
export * from "./custody-labels.js";
export * from "./evidence-trash-copy.js";
export * from "./plan-lapse-copy.js";

// ET-SM-08 — THE one evidence record-status label and tone (web + mobile).
export * from "./evidence-record-status.js";
export * from "./stored-bytes-integrity.js";

// STORAGE PROTECTION — one classification for the review alert, the Integrity
// tab and the library filter (evidence-output incident, 2026-10-05).
export * from "./storage-protection.js";

// THE acquisition identity snapshot (capture-time, from custody) and its labels.
export * from "./acquisition-identity.js";

// THE verification-package disclosure profiles and their field policy.
export * from "./disclosure-profile.js";
export * from "./public-package-record.js";
export * from "./canonical-artifact-facts.js";

// THE RFC 3161 validation record (timestamp-validation.json).
export * from "./tsa-validation-record.js";

// THE cross-artifact consistency validator (worker pre-seal and the e2e proof).
export * from "./package-consistency.js";

// OPS-006 — the one header name per machine-to-machine cron contract.
export * from "./cron-headers.js";

// OPS-011 — bulk-action item status contract (web + native + API).
export {
  BULK_ACTION_ITEM_STATUSES,
  bulkActionItemSettled,
  bulkActionItemSucceeded,
  type BulkActionItemStatus,
} from "./operations-bulk.js";

// AUD-022 — the ONE error-telemetry (Sentry) scrubber for API, worker, web and
// mobile. Also importable alone as `@proovra/shared/telemetry-scrub`.
export {
  TELEMETRY_REDACTED,
  isSensitiveTelemetryKey,
  scrubTelemetryBreadcrumb,
  scrubTelemetryEvent,
  scrubTelemetryText,
  scrubTelemetryUrl,
  scrubTelemetryValue,
  type TelemetryScrubOptions,
} from "./telemetry-scrub.js";

// AUD-32 (2026-10-20) — the API ↔ client presentation contract version.
export * from "./release-contract.js";
export * from "./release-image-ref.js";
// AUD-47 / AUD-51 (2026-10-20) — the shared evidence vocabulary and helpers.
export * from "./evidence-vocabulary.js";
export * from "./artifact-history.js";
export * from "./output-row-lifecycle.js";
// 2026-10-23 — the ONE classification of what an Evidence record asks of its reader.
export * from "./evidence-attention.js";
// 2026-10-23 — review workflow: available actions, labels, readable history.
export * from "./review-workflow-presentation.js";
// 2026-10-23 — legal hold and retention rows, from the lifecycle projection.
export * from "./evidence-protection-presentation.js";
// 2026-10-23 — review decision state, shared by the authority and the page.
export * from "./review-decision-state.js";
// Team remediation (2026-11-24) — the one outcome / refusal copy for review decisions.
export * from "./review-decision-copy.js";
export * from "./review-event-taxonomy.js";

// Members audit SEC-08 — share-grant lifetimes (owner links, external review).
export * from "./share-grant-policy.js";

// 2026-10-29 — the DERIVED combined copy of a legacy segmented screen recording.
export * from "./screen-recording-combine.js";

// 2026-10-29 — wire contract D: user evidence items vs technical artifacts.
export * from "./evidence-artifact-projection.js";

// PRO-061 / PRO-064 / PRO-067 — the one outbound URL policy (pure part).
export * from "./outbound-url-policy.js";
export * from "./public-verification-page.js";

// F-P1-08 — the one storage-PUT retry rule (web legacy, web multipart, extension).
export * from "./storage-put-retry.js";

// -----------------------------------------------------------------------------
// T-030/T-031/T-036 — the review step-up policy as data (one table for the API
// gate and the Review-settings copy).
// -----------------------------------------------------------------------------

export {
  REVIEW_ACTIONS_WITHOUT_STEP_UP,
  REVIEW_GATE_TABLE,
  REVIEW_GOVERNED_ACTIONS,
  REVIEW_STEP_UP_ALWAYS_ON,
  REVIEW_STEP_UP_FLAG_KEYS,
  REVIEW_STEP_UP_FLAG_PERMISSION,
  reviewStepUpAlwaysOn,
  classifyReviewBulkRequest,
  policyFlagReason,
  reviewGateSessionWindowHours,
  reviewStepUpFlagGoverns,
} from "./review-step-up-policy.js";
export type {
  ReviewBulkClassification,
  ReviewGateAction,
  ReviewGateRow,
  ReviewStepUpFlagKey,
  StepUpRefusalReason,
} from "./review-step-up-policy.js";

// -----------------------------------------------------------------------------
// OA-37 / OA-45 — one definition of healthy / degraded / failed / unavailable /
// stale / not measured, and one queue classification, for the API and the web.
// -----------------------------------------------------------------------------
export * from "./health-semantics.js";

export * from "./report-language.js";

export { reportLanguageStatement } from "./report-language-statements.js";
