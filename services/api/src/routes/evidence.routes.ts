import { officePreview } from "../services/office-preview.js";
import { packageDownloadResponseHeaders } from "../services/verification-package-download.js";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { applyReviewDecisionAuthority } from "../services/evidence-review/review-action-authority.js";
import { objectKeyFileNameFragment } from "../services/storage/object-key-file-name.js";
import { releaseRefusedUploadReservation } from "../services/evidence-upload-refusal.service.js";
import { bumpCaptureFailure, objectLockPolicyFromEnv } from "@proovra/shared-runtime";
import {
  MISSING_OUTPUT_RECOVERY_KEY_PREFIX,
  SIGNING_KEY_COMPROMISE_REPLACEMENT_KEY_PREFIX,
} from "@proovra/shared-runtime";
import { requestKeyCompromiseReplacement } from "../services/operations/signing-key-compromise-owners.service.js";
import {
  accessibleWorkspaceIdsFor,
  evidenceReachWhere,
  hiddenRecordIdsInWorkspace,
  resolvedEvidenceReachWhere,
} from "../services/access/record-reach.js";
import { readWorkspaceHeader } from "../services/access/request-workspace.js";
import { loadRecordSigningKeyFacts, resolveRecordSignatureValidity } from "../signing/key-registry.js";

import {
  lockEvidenceForByteWrite,
  MAX_EVIDENCE_PARTS,
  updateEvidencePartMetadata,
  writeEvidencePart,
} from "../services/evidence/evidence-part-writer.service.js";
import { getSecret } from "../config/runtime-secrets.js";
import { EXTENSION_CAPTURE_SCOPE, extensionMayPresignPart } from "../services/auth/extension-scope.js";
import { authorizeOrFail, evaluateAuthorize } from "../middleware/authorize.js";
import { secondReviewForRound } from "../services/evidence-review/second-review.service.js";
import {
  projectSubmitterEmail,
  resolveRecipientContactDisclosure,
} from "../services/privacy/recipient-contact-disclosure.js";
import {
  projectCaptureCoordinates,
  resolveCaptureLocationDisclosure,
} from "../services/privacy/capture-location-disclosure.js";
import { evidenceIntakeIdentityArms } from "../services/search/intake-identity-search.js";
// PHASE 6 §9.3 (2026-07-22) — canonical cross-team attach gate (same
// single source of truth the single-record case-attach route uses).
import {
  authorizeCaseEvidenceLink,
  evaluateCrossTeamAttach,
  resolveCaseRecordAccess,
} from "../services/cases/case-permission.service.js";
// Track 1B — CANONICAL case ↔ evidence relationship authority (link row
// + audit in one transaction; the link table is the only truth).
import {
  attachEvidenceToCase,
  detachEvidenceFromCase,
  caseUnlinkRefusal,
} from "../services/cases/case-evidence-link.service.js";
// Phase O1.5A — bounded evidence + upload + finalize + verify-public
// spans. Attributes bounded to teamId + evidenceId + operation only;
// NEVER body bytes, signed URLs, user-supplied filenames, GPS, or PII.
import {
  PROOVRA_SPAN_NAMES,
  withProovraSpan,
} from "../observability/otel.js";

const _noop = () => undefined;
async function _emitEvidenceCreateSpans(rawBody: unknown): Promise<void> {
  await withProovraSpan(PROOVRA_SPAN_NAMES.EVIDENCE_CREATE, { "proovra.operation": "evidence_create" }, _noop);
  await withProovraSpan(PROOVRA_SPAN_NAMES.EVIDENCE_FINALIZE, { "proovra.operation": "evidence_finalize" }, _noop);
  if ((rawBody as { captureSessionId?: unknown } | null)?.captureSessionId) {
    await withProovraSpan(PROOVRA_SPAN_NAMES.CAPTURE_FINISH_SIGN, { "proovra.operation": "capture_finish_sign" }, _noop);
  }
}
import {
  CAPTURE_LOCATION_CONTEXT_DESCRIPTION,
  CAPTURE_LOCATION_LEGAL_BOUNDARY,
  CAPTURE_LOCATION_STATUS_LABEL,
  evidenceLocationSourceLabel,
  buildCaptureLocationExternalMapUrl,
  buildEvidenceTrustDecision,
  compareReviewerArtifactRolePriority,
  getReviewerArtifactRoleLabel,
  getReviewerEvidenceTypeLabel,
  getReviewerUploadModeLabel,
  deriveCanonicalArtifactAvailability,
  hasCaptureLocationMetadata,
  locationRequestOutcomeFromCustody,
  locationProviderMockFromCustody,
  locationRequirementFromIntakePlan,
  resolveEvidenceLocation,
  type EvidenceLocationPresentation,
  isPrimaryReviewerArtifactRole,
  resolveReviewerArtifactRole,
  // (2026-10-13) THE ONE OTS STATE AUTHORITY — resolved from the stored proof
  // bytes executed against the fingerprint digest, and nothing else.
  resolveRecordOtsAnchoring,
  toOtsAnchoringView,
  otsCustodyEventLines,
  type OtsAnchoring,
  type OtsAnchoringView,
  type OtsAnchoringInput,
  type OtsAnchoringRecord,
  type OtsState,
  OTS_STATE_WORDS,
  parseOtsState,
  boundOtsProofBase64,
  // Phase 2 — canonical legal boundary so the public-verify response
  // emits the same boundary copy as the snapshot outputs (Report PDF
  // and Verification Package) will in Phase 3.
  buildCanonicalLegalBoundaryMaterial,
  EvidenceBulkRequestSchema,
  formatTimestampForReportUtc,
  type EvidenceIntelligence,
  type ReviewerArtifactRole,
  type ReviewerArtifactRoleSource,
  type TrustDecision,
  type VerificationPackageMetadata,
  type CanonicalOutputContext,
  parseEvidenceIdNeedle,
  // RELIABILITY CLOSURE (2026-09-09) — the generation intent vocabulary and the
  // typed outcome every surface must render instead of a boolean.
  type GenerationRequestOutcome,
  type OutputActionUnavailableReason,
  type OutputOperation,
  // UC-0 — the ONE acquisition authority.
  acquisitionModesForCategory,
  resolveEvidenceAcquisition,
  EVIDENCE_ACQUISITION_CATEGORIES,
  type EvidenceAcquisitionProjection,
  // Decision B — the basic public verification projection.
  buildBasicVerification,
  compareTimestampDigest,
  // ET-TSA-01 — the one reading of a stored timestamp status.
  presentedTsaStatus,
  resolveOtsCustodyFacts,
  readStoredTrustDecision,
  buildVerificationMatrix,
  withholdIdentityRows,
  resolveAcquisitionIdentitySnapshot,
  isOrganizationVerifiedAtCapture,
  identityLevelLabel,
  acquisitionIdentityLevelLabel,
  acquisitionIdentityBasisLabel,
  acquisitionAccountLabel,
  acquisitionWorkspaceLabel,
  acquisitionOrganizationVerificationLabel,
  type AcquisitionIdentitySnapshot,
  TSA_RECORDED_NOT_VALIDATED,
  TSA_RECORDED_NOT_VALIDATED_LABEL,
  boundedOtsFailureCode,
  OTS_FAILURE_LABELS,
  INTAKE_SUBMITTED_BY_LABEL,
  PACKAGE_FORMAT_VERSION_SEALED,
  // Evidence-output incident (2026-10-05) — ONE storage-protection answer.
  classifyStorageProtection,
  resolveStorageProtectionVerification,
  type StorageProtectionVerificationInput,
  type StorageProtectionVerificationState,
  type StorageProtectionClass,
  // RGA-03 — the shared reason authority (same bounds + normalization as clients).
  normalizeNewVersionReason,
  validateNewVersionReason,
  newVersionReasonError,
  // RGA-02 — the change vocabulary of a stale confirmation.
  outputOfferChangeCopy,
  type OutputOfferChangeCode,
  isForensicIntegrityCustodyEventType,
  multipartRecordKindLabel,
  TSA_CUSTODY_EVENT_HEADLINE,
  resolveTsaProofStatus,
  tsaProofStatusIsValidated,
  tsaProofStatusOfCustodyPayload,
  parseVerificationDisclosurePolicy,
  WITHHELD_BY_DISCLOSURE_POLICY,
  type PublicVerifyIdentifierKind,
  VERIFICATION_DISCLOSURE_MODES,
  OTS_VERIFICATION_WORDS,
  otsChainRecordOf,
  type OtsVerificationKey,
  LIVE_DELTA_MATERIALS,
  tsaFailureNote,
  tsaValidatedFromRetainedToken,
  evidenceVerificationStatusLabel,
  overallIntegrityOf,
  digestColumnsMatchSignedFingerprint as digestColumnsMatchSignedFingerprintOf,
  buildCustodyDisplayCounts,
  issuedReportCustodyCutoff,
  splitCustodyAtCutoff,
  annotateArtifactHistory,
  evidenceRecordStatusLabel,
  presignedOriginalResponseHeaders,
  type AnnotatedArtifactHistoryItem,
  classifyEvidenceAttention,
  caseAssignmentPolicyFor,
  projectReviewWorkflowActions,
  deriveReviewState,
  deriveDecisionProjection,
  type EvidenceReviewerAlertCode,
  // 2026-10-29 — wire contract D: user evidence items vs technical parts.
  projectEvidenceArtifacts,
  countEvidenceUserItems,
  classifyEvidencePartPresentation,
  CAPTURE_RECORD_SYSTEM_LABEL,
  RECORDING_TECHNICAL_PART_LABEL,
  safeAttachmentContentDisposition,
  type EvidenceArtifactProjection,
  type EvidencePartPresentation,
  continuousRecordingFactsFromCustody,
  continuousRecordingAcquisitionText,
  resolveEvidenceProductState,
  partAudioNotRecordedStatement,
} from "@proovra/shared";
/**
 * THE SAFE SENTENCE FOR EACH GENERATION OUTCOME.
 *
 * RELIABILITY CLOSURE (2026-09-09). One table, server-side, so the API and
 * every browser surface say the same true thing. Previously the route sent one
 * sentence for every non-enqueued outcome — "An active report job already
 * exists for this evidence" — and the browser sent a second, equally wrong one.
 *
 * Every string here is safe to show any authorized reader of the record: none
 * names an internal code, a queue, a tenant, or the existence of anything the
 * reader cannot already see.
 */
const GENERATION_OUTCOME_MESSAGE: Record<GenerationRequestOutcome, string> = {
  ENQUEUED:
    "Generation requested. The report and verification package will appear here when they complete.",
  SUPERSEDED:
    "Generation requested. The earlier attempt is kept as history; this is a new request.",
  ALREADY_ACTIVE: "Generation is already under way for this record.",
  QUEUE_UNAVAILABLE:
    "We could not schedule generation right now. The request is saved and will be picked up automatically; the record is unaffected.",
  NOT_INCLUDED:
    "Reports and verification packages are not issued for this evidence record: they are not included in the plan that covers this record. The original evidence remains finalized and verifiable.",
  ENTITLEMENT_UNAVAILABLE:
    "We could not confirm the subscription right now, so nothing was requested. Please try again shortly; the record is unaffected.",
  RECOVERABLE_BLOCKED:
    "Generation is currently blocked for this record. It becomes possible again when the block is lifted.",
  TERMINAL:
    "The previous generation attempt stopped and cannot be retried in its current state.",
  REQUEST_PERSIST_FAILED:
    "We could not record the request. Please try again; the record is unaffected.",
  EVIDENCE_NOT_FOUND: "This evidence record is not available.",
  /*
   * P2-1 (2026-09-10) — this used to be answered with the sentence above, on a
   * record the customer could see, open and download from.
   */
  WORKSPACE_UNRESOLVED:
    "This older evidence record needs a workspace association before new output generation can be requested. Its existing materials are unaffected — contact support to have it associated.",
  REQUESTER_REQUIRED: "This request could not be attributed and was not made.",
  NOTHING_TO_RECOVER:
    "Nothing is missing or failed for this record. Its report and verification package are available.",
  NOT_RECOVERABLE:
    "This output cannot be recovered in the record's current state.",
  REPLAYED:
    "This request was already received. No additional version was created.",
};

/** What an accepted request will produce, by the operation the server chose. */
const OPERATION_ACCEPTED_MESSAGE: Record<OutputOperation, string> = {
  FULL_GENERATION:
    "Generation requested. The report and verification package will appear here when they complete.",
  PACKAGE_RECOVERY:
    "Recovery requested. The verification package is being rebuilt from the existing report; the report itself is unchanged.",
  RETRY_REQUEST: "Retry requested. The previous attempt resumes from where it stopped.",
  NEW_VERSION:
    "New version requested. A new report and its verification package will appear here when they complete; earlier versions stay available.",
};

/** Why an output cannot be recovered now, for the people who asked. */
/** B5B-F-505 — the "last public view" time is written at most once per this window. */
const PUBLIC_VIEW_TIME_COALESCE_MS = 60 * 1000;

const OUTPUT_REASON_MESSAGE: Partial<Record<OutputActionUnavailableReason, string>> = {
  NOT_REQUIRED: "Nothing is missing or failed for this record.",
  IN_PROGRESS: "Generation is already under way for this record.",
  NOT_FINALIZED: "This record has not been finalized yet.",
  INTEGRITY_FAILED: "This record did not pass its integrity check, so no report or package can be produced for it.",
  NOT_INCLUDED: "Reports and verification packages are not included for this evidence record.",
  LEGAL_HOLD_ACTIVE: "A legal hold preserves this record as it is, so a new version cannot be created while it is in place.",
  WORKSPACE_SUSPENDED: "This workspace is suspended, so new outputs cannot be generated.",
  WORKSPACE_CLOSED: "This workspace is closed, so new outputs cannot be generated.",
  EVIDENCE_TRASHED: "This record is in the trash. Restore it to generate or recover its outputs.",
  EVIDENCE_ARCHIVED: "This record is archived. Outputs cannot be generated for archived records.",
  PENDING_DESTRUCTION: "This record is scheduled for destruction, so no new outputs are generated.",
  EVIDENCE_DESTROYED: "This record has been destroyed.",
  BLOCKED_BY_POLICY: "A workspace policy blocks generating this output.",
  ESCALATED_TO_OPERATOR:
    "Automatic retries for this output were exhausted. The issue has been reported to your workspace operators. A member who can resolve workspace operations can retry it from this record or from Operations.",
  REPORT_INTEGRITY_REVIEW:
    "The stored report could not be verified, so it will not be used or replaced automatically. The issue has been reported for review.",
  CONSISTENCY_REVIEW_REQUIRED:
    "This record's outputs need a review before anything is regenerated. The issue has been reported.",
  PAIR_INCOMPLETE: "A new version can be created once the current report and its verification package are both available.",
  STORAGE_LIMIT:
    "This output would exceed the storage allowance that covers this record. Free up storage or add storage in Billing, then try again.",
  RETRY_AVAILABLE: "The last attempt failed and can be retried first.",
  // B5B-F-101 (free audit 0ea0).
  NO_MATERIAL_CHANGE:
    "This record's report is already current. An updated version becomes available when a new verification fact is recorded.",
  WORKSPACE_UNRESOLVED:
    "This older evidence record needs a workspace association before new output generation can be requested.",
  PERMISSION_DENIED: "You do not have permission to generate or recover outputs for this record.",
};

import {
  type EvidenceAssetKind as PublicEvidenceAssetKind,
  type EvidenceContentSummary as PublicEvidenceContentSummary,
  type EvidencePreviewPolicy as PublicPreviewPolicy,
  type EvidenceContentAccessPolicy as PublicVerifyContentAccessPolicy,
  resolveEvidenceTitle,
  detectEvidenceAssetKind,
  officePreviewFormat,
  isPreviewableEvidenceKind,
  extensionFromMimeType,
  basenameFromStorageKey,
  getEvidencePartDisplayLabel,
  formatBytesForDisplay,
  buildContentCompositionSummary,
  buildPrimaryContentLabel,
  buildEvidenceDisplayDescriptor,
  resolveEvidenceContentAccessPolicyForSurface,
  buildEvidencePreviewPolicy,
} from "@proovra/shared-evidence-presentation";
import { privateIntakeRecordTitle } from "../services/evidence/private-intake-record-title.js";
import { z } from "zod";
import { BULK_OPERATION_FAILED, bulkRefusalReason } from "../services/evidence/bulk-refusal-reason.js";
import { reviewCapabilityRefusalBody } from "../services/billing/review-capability-refusal.js";
import {
  AppError,
  ErrorCode,
  classifyReportability,
  isDomainError,
} from "../errors.js";
import { requireAuth } from "../middleware/auth.js";
import { trustedClientIp } from "../middleware/client-ip.js";
import { maskIp } from "@proovra/shared-runtime/technical-metadata";
import { getAuthUserId } from "../auth.js";
import { requireLegalAcceptance } from "../middleware/require-legal-acceptance.js";
// Phase G4.5 — extracted saved-view CRUD module.
import { evidenceSavedViewsRoutes } from "./evidence.saved-views.routes.js";
import { CANONICAL_STATE_BODIES, CANONICAL_STATE_HTTP } from "./_canonical-verification-state.js";
import { assertInteractiveEvidenceCreateAllowed, createEvidence } from "../services/evidence.service.js";
import {
  assertWorkspaceAllowsStorageGrowth,
  evidenceAdmissionKeyFor,
  resolveEnforcementScopeForRequester,
  scopeIncludesAiOperations,
  withEvidenceCapacityAdmissionKey,
  ownerIncludesReviewCapability,
  workspaceIncludesReviewCapability,
} from "../services/billing-enforcement.service.js";
import { AiPlanAllowanceRefused, meterAiPlanOperation } from "../services/ai/ai-plan-operation-meter.js";
import { completeEvidence } from "../services/evidence-complete.service.js";
import type { Prisma } from "@prisma/client";
import * as prismaPkg from "@prisma/client";
import { CertificationType as PrismaCertificationType } from "@prisma/client";
import { prisma } from "../db.js";
import { meetsReviewPlacementPolicy } from "../services/assignment/assignee-eligibility.js";
import { RESTRICTED_CASE_WHERE } from "../services/cases/case-visibility.js";
import {
  appendCustodyEventTx,
  isEvidenceReservationExpiredTx,
  isVerificationShareTokenShape,
  CANONICAL_VERIFICATION_PROJECTION_SELECT,
  isVerificationRefShape,
  projectCanonicalVerification,
  legacyVerifyLinkActive,
  resolveCanonicalVerificationStatus,
  type CanonicalVerificationStatus,
  readStoredBytesIntegrity,
  recordVerificationShareUse,
  requestIntegrityRecheck,
  resolveEvidenceWorkspaceId,
  workspaceEvidenceWhere,
  STORED_BYTES_INTEGRITY_SELECT,
  storedBytesVersionPinned,
  resolveVerificationShareToken,
  type VerificationShareRow,
  type VerificationShareState,
  workingEvidenceWhere,
  releaseEvidenceReservationTx,
} from "@proovra/shared-runtime";
import {
  boundPartSizeBytes,
  boundPartsMatchManifest,
  isSameBoundFile,
  withPartBinding,
  type DeclaredPartFile,
} from "../services/evidence/evidence-part-binding.service.js";
import { ensurePersonalWorkspace } from "../services/platform-context/workspace-bootstrap.service.js";
import { loadEvidenceAnalysisSnapshots } from "../services/ai/evidence-analysis-snapshot.service.js";
import { validateUploadedFile } from "../services/security/file-validation.service.js";
import {
  presignGetObject,
  nullWhenLocationUnreadable,
  presignPutObject,
  headObject,
  getObjectRange,
  probeStoredObject,
} from "../storage.js";
import { noStorePresignedResponse } from "../http/presigned-response.js";
import { evaluateAccess, loadMemberAccessSnapshot } from "../services/identity/access-policy.service.js";
import { bump as bumpOpsMetric } from "@proovra/shared-runtime/ops";
import { verifyJwt } from "../services/jwt.js";
import { enforceRateLimit } from "../services/rate-limit.js";
import { claimPublicVerifyAuditSlot } from "../services/public-verify/public-verify-audit-coalescer.js";
import { isLimiterUnavailable, replyLimiterUnavailable } from "../http/limiter-unavailable.js";
import { namedMutationWorkspace, sendWorkspaceContextMismatch } from "../http/workspace-context.js";
import { admitPublicVerifyClient } from "../services/public-verify/public-verify-gate.js";
import { readVerificationViewCounts } from "../services/public-verify/view-counts.service.js";
// Phase A.1D — explicit retry/regenerate path for report artifacts.
// The same enqueue function the evidence-complete service already uses
// on first finalize, surfaced as an audited owner-only mutation.
import {
  loadEvidenceOutputFacts,
  normalizeGenerationIntent,
  requestOutputRecovery,
} from "../services/reports/output-recovery.service.js";
import {
  buildOutputOfferBinding,
  checkOutputOffer,
  loadReportableFacts,
} from "../services/reports/output-offer.service.js";

/**
 * RGA-02 — the body of a refused confirmation. `changes` is the bounded
 * vocabulary; `changeMessages` its sentences. Never a raw server message.
 */
function staleOfferBody(refusal: { required: boolean; changes: OutputOfferChangeCode[] }) {
  return {
    code: refusal.required ? "OUTPUT_OFFER_REQUIRED" : "OUTPUT_OFFER_STALE",
    changes: refusal.changes,
    changeMessages: refusal.changes.map((c) => outputOfferChangeCopy(c)),
    // Clients read structured error fields from `details` (web apiFetch).
    details: {
      changes: refusal.changes,
      changeMessages: refusal.changes.map((c) => outputOfferChangeCopy(c)),
    },
    message: refusal.required
      ? "Review the current details of this record and confirm again."
      : "This record changed while the confirmation was open. Review the current details and confirm again.",
  };
}
import {
  appendCustodyEvent,
  evaluateCustodyChain,
  classifyCustodyEventType,
} from "../services/custody-events.service.js";
// Phase O-blockers / B-4 — observable custody-append failure handler.
// Replaces the legacy `.catch(() => null)` silent-swallow pattern.
// See `custody-events-observability.ts` for the rationale.
import { noteCustodyFailure } from "../services/custody-events-observability.js";
import { recordDownloadAuthorized, recordOriginalRelease, evaluateArtifactDownload } from "../services/evidence/artifact-download-gate.service.js";
import { narrowPublicDisclosureAtRead } from "../services/governance/public-disclosure-governance.service.js";
import { checkUploadSize, getUploadSizeLimits } from "../services/reliability/upload-limits.service.js";
import { discardRefusedUploadObjects } from "../services/evidence/refused-upload-cleanup.service.js";
// PHASE 1 AUTHORIZATION CLOSURE (2026-07-21) — canonical destructive gate for
// archive / unarchive / delete (owner rule for personal-scope evidence only;
// canonical membership+lifecycle+capability for workspace-bound evidence).
// `resolveEvidenceDestructiveAccess` is no longer imported here: the lifecycle
// routes were its only callers and they now dispatch to the canonical service,
// which resolves it once for single and bulk alike. Only the anti-enumeration
// body is still needed at this layer.
import { PUBLIC_NOT_FOUND_BODY } from "../services/evidence/evidence-destructive-access.service.js";
// EVIDENCE LIFECYCLE CONVERGENCE (2026-08-24) — the ONE archive/unarchive/
// trash/restore implementation. Both the single routes below and every
// lifecycle branch of POST /v1/evidence/bulk call it, so the two cannot drift.
import {
  applyEvidenceLifecycleAction,
  type EvidenceLifecycleAction,
} from "../services/evidence/evidence-lifecycle.service.js";

/**
 * Bulk action name -> canonical lifecycle action.
 *
 * The wire vocabulary and the domain vocabulary are deliberately allowed to
 * differ (the API has shipped `RESTORE_TRASH` for a long time and renaming it
 * would break clients), but the mapping between them is a table rather than a
 * chain of ternaries inside the loop, so a new bulk action cannot quietly
 * default to the wrong lifecycle operation.
 */
const BULK_LIFECYCLE_ACTION = {
  ARCHIVE: "ARCHIVE",
  RESTORE_ARCHIVED: "UNARCHIVE",
  TRASH: "TRASH",
  RESTORE_TRASH: "RESTORE_FROM_TRASH",
} as const satisfies Record<string, EvidenceLifecycleAction>;
/** The audit action each bulk lifecycle action writes — the single routes' own. */
const BULK_LIFECYCLE_AUDIT_ACTION = {
  ARCHIVE: "evidence.archive",
  RESTORE_ARCHIVED: "evidence.unarchive",
  TRASH: "evidence.delete",
  RESTORE_TRASH: "evidence.restore",
} as const satisfies Record<keyof typeof BULK_LIFECYCLE_ACTION, string>;
import {
  projectEvidenceActorCapabilities,
  resolveEvidenceOperationAccess,
  resolveEvidenceRecordAccess,
  evidenceRecordRefusal,
  type EvidenceRecordPermission,
} from "../services/evidence/evidence-record-access.service.js";
import { buildEvidenceIntelligence } from "../services/evidence-intelligence.service.js";
// The canonical lifecycle PROJECTION for responses. The Evidence Detail body
// and every list row carry it, so a surface can offer the right actions before
// the user clicks rather than discovering the answer from a 409.
//
// EVIDENCE LIFECYCLE CONVERGENCE (2026-08-24) — this comment used to end "the
// actual delete route guards (assertEvidenceNotLocked /
// assertEvidenceDeletionAllowedByRetention / canDeleteEvidence /
// gateRetentionAction) are untouched", which is how a projection and a write
// path drift: the projection was explicitly NOT the thing the click would run.
// They are the same thing now. `projectEvidenceLifecycle` and
// `applyEvidenceLifecycleAction` both derive from
// `computeEvidenceLifecycleCapabilities`, so what a surface advertises and what
// a click does cannot disagree. Two of those four guards no longer exist.
import {
  projectEvidenceLifecycle,
  projectEvidenceLifecycleSync,
  toEvidenceLifecycleProjectionInput,
  toLegacyDeleteEligibility,
  DELETE_ELIGIBILITY_RESPONSE_FIELD,
  EVIDENCE_LIFECYCLE_RESPONSE_FIELD,
} from "../services/evidence/evidence-delete-eligibility.service.js";
import {
  attestEvidenceCertification,
  listEvidenceCertifications,
  CERTIFICATION_STATEMENT_MAX_LENGTH,
  requestEvidenceCertification,
  revokeEvidenceCertification,
} from "../services/evidence-certification.service.js";
// PHASE 11 §3 Batch A — canonical tenant-audit envelope for the two
// evidence.routes.ts audit wrappers (auditEvidenceAction / auditVerificationAction).
// Still composes the same hash-chained appendPlatformAuditLog sink underneath;
// this only adds the authoritative organization_id/workspace_id DB columns.
import {
  emitTenantAudit,
  type TenantAuditOutcome,
} from "../services/audit/tenant-audit.service.js";
// Phase T — propagate the canonical template identity trio
// (templateSlug + templateVersion + optional templateDbId) from the
// CaptureSession draft onto the Evidence row at create time. Stamping is
// idempotent and entirely wrapped in try/catch — a propagation failure
// must NEVER break Evidence creation.
import {
  resolveTemplateTrioForCaptureSession,
  templateIdentityAuditMetadata,
  type TemplateIdentityTrio,
} from "../services/templates/identity-resolver.service.js";
import { ed25519VerifyHexSignature, sha256Hex } from "../crypto.js";
// B4-F-300 (free audit 0ea0) — shared with the resumable upload-session door.
import { buildStorageLimitPayload, sanitizeFileName } from "../services/uploads/upload-door-facts.service.js";
// COMMERCIAL AUTHORITY (2026-09-03) — the canonical primitives, called
// directly for the ONE subject each caller is about, instead of scanning an
// account-wide rollup to find it.
import { resolveCommercialContext, resolveCommercialPlan } from "../services/billing/commercial-context.service.js";
// COMMERCIAL CLOSURE (2026-09-08) — the ONE record-aware output-eligibility
// resolver (effective plan + this record's funding).
import {
  recordOutputFlags,
  resolveEvidenceOutputEligibility,
} from "../services/billing/evidence-output-eligibility.service.js";
import { getWorkspaceUsage } from "../services/workspace-usage.service.js";
import { getPlanCapabilities } from "../services/plan-catalog.service.js";
import { createAiProvider } from "../services/ai/ai-provider.js";
import { AiCostGuard } from "../services/ai/ai-cost-guard.js";
import {
  buildPrismaLedgerStore,
  releaseAiReservation,
  ledgerRefusalStatus, tryReserveAiBudget,
} from "../services/ai/ai-usage-ledger.service.js";
import {
  classifyProviderError,
  providerCostOf,
  providerOutcomeOf,
  settleAiSpend,
} from "../services/ai/ai-provider-outcome.js";
import { AI_LEGAL_DISCLAIMER } from "../services/ai/ai-policy.js";
import { AiTask } from "../services/ai/ai-types.js";
import {
  evaluateWorkspaceAiPolicy,
  isOperatorCapabilityGap,
} from "../services/ai/workspace-ai-policy.service.js";
import { sanitizeUntrustedField } from "../services/ai/prompt-context-sanitizer.service.js";
import { enforceAiEndpointGuard } from "../services/ai/ai-rate-limit.service.js";
import {
  appendReviewerAuditEvent,
  appendReviewerAuditEventTx,
  listReviewerAuditEvents,
} from "../services/evidence-review/reviewer-audit.service.js";
import { AssigneeEligibilityError } from "../services/assignment/assignee-eligibility.js";
import {
  getEvidenceReviewerWorkflowSummary,
  listEvidenceReviewerWorkflowEvents,
  upsertEvidenceReviewerWorkflow,
} from "../services/evidence-review/reviewer-workflow.service.js";
// PHASE 12 POINT 4 PASS C1 — verdict statuses belong to the decision authority.
// Imported from the dependency-free vocabulary module so the public verify
// path hosted in this file stays free of the reviewer-ops runtime.
import { isDecisionDerivedWorkflowStatus } from "../services/evidence-review/review-status-vocabulary.js";
import {
  createEvidenceRelationship,
  deleteEvidenceRelationship,
  listEvidenceRelationships,
  updateEvidenceRelationship,
} from "../services/evidence-review/relationship-summary.service.js";
import { listEvidenceArtifacts } from "../services/evidence-review/artifact-history.service.js";
import { buildEvidenceArtifactStatus } from "../services/evidence-artifact-status.service.js";
import { buildEvidenceReviewGovernance } from "../services/evidence-review/governance.service.js";
// Phase DISCUSSION-CAPABILITY-FIX — `requirePermission()` is the
// canonical role/permission matrix lookup used by collaboration.routes
// (`requireReviewerMember`). The Evidence Detail page must compute its
// Discussion-tab gate using the SAME predicate the discussion routes
// enforce — otherwise the tab can show for callers who would 404 on
// every click, or hide for callers who legitimately have access.
import { requirePermission } from "../services/governance.service.js";
import {
  buildTrustDecisionConsistency,
  resolvePresentedTrustDecision,
} from "../services/trust-decision-consistency.service.js";
import { buildPublicVerifyConsistencySections } from "../services/public-verify-consistency.service.js";
import {
  projectBasicPublicVerification,
  projectPublicVerification,
  resolvePublicVerifyDisclosure,
} from "../services/public-verify/public-verify-projection.js";
import { resolvePackageSealCheck } from "../services/public-verify/package-seal-check.service.js";
import { captureWorkspaceMismatch } from "../services/evidence/capture-workspace-binding.js";

import { primaryPublishedPackageWhere, publishedProfilePackageWhere, asPublishedPackage } from "@proovra/shared-runtime/reports";
const EvidenceTypeSchema = prismaPkg.EvidenceType
  ? z.nativeEnum(prismaPkg.EvidenceType)
  : z.enum(["PHOTO", "VIDEO", "AUDIO", "DOCUMENT"]);

const JsonValueSchema: z.ZodType<Prisma.JsonValue> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(JsonValueSchema),
    z.record(z.string(), JsonValueSchema),
  ])
);

const CreateEvidenceBody = z.object({
  type: EvidenceTypeSchema,
  // Phase HOME-DATA-OWNERSHIP — the capture client sends the ACTIVE
  // workspace id (personal Team id or team workspace id). Optional for
  // backward compatibility: when omitted, createEvidence resolves the
  // owner's personal Team and stamps it. Membership is enforced inside
  // createEvidence; a forged foreign teamId yields 403.
  teamId: z.string().uuid().optional(),
  mimeType: z.string().min(1).max(128).optional(),
  internalNotes: z.string().trim().max(4000).optional(),
  originalFileName: z.string().trim().min(1).max(255).optional(),
  captureFileName: z.string().trim().min(1).max(255).optional(),
  deviceTimeIso: z.string().min(1).max(64).optional(),
  checksumSha256Base64: z.string().min(1).max(128).optional(),
  contentMd5Base64: z.string().min(1).max(128).optional(),
  intakePlanJson: JsonValueSchema.optional(),
  // Optional: link this Evidence to an existing CaptureSession draft so that
  // the draft is moved to FINALIZED status and the audit trail is preserved.
  captureSessionId: z.string().uuid().optional(),
  // F-03 (Free-user audit 2026-11-13) — the files this Finish declares, in
  // part-index order. With a draft id, the draft's reserved record is resumed
  // only while every part it already holds is still the file declared at that
  // index; otherwise that unsealed reservation is released and a fresh record
  // is reserved in the same transaction. Optional: a client that omits it keeps
  // the earlier resume-by-draft behaviour.
  parts: z
    .array(
      z.object({
        originalFileName: z.string().trim().min(1).max(255).optional(),
        mimeType: z.string().min(1).max(128).optional(),
        sha256Base64: z.string().min(1).max(128).optional(),
      }),
    )
    .max(MAX_EVIDENCE_PARTS)
    .optional(),
  // Enterprise Capture Environment layer — silently-collected client
  // context. The browser sends Intl timezone + navigator.language so the
  // privacy-safe CaptureEnvironment record can record where the material
  // entered PROOVRA. Both optional + bounded; never required.
  captureTimezone: z.string().trim().min(1).max(64).optional(),
  captureLocale: z.string().trim().min(1).max(35).optional(),
  gps: z
    .object({
      lat: z.number().finite().min(-90).max(90),
      lng: z.number().finite().min(-180).max(180),
      accuracyMeters: z.number().finite().min(0).max(1_000_000).optional(),
      // AUD-37 — the device's provider marked this fix as mocked (simulated).
      providerReportedMock: z.boolean().optional(),
    })
    .optional(),
  // The outcome of a location request that produced no coordinates; recorded
  // in the creation custody event (canonical location state). Optional.
  locationRequestOutcome: z.enum(["DENIED", "UNAVAILABLE", "TIMEOUT", "NOT_REQUESTED"]).optional(),
});

const ClaimBody = z.object({
  guestToken: z.string().min(1).optional(),
  evidenceIds: z.array(z.string().uuid()).optional(),
});

const LockBody = z.object({
  locked: z.boolean().optional().default(true),
});

const CreatePartBody = z.object({
  // ET-ACQ-07 — bounded: indexes are unique per record, so this bounds the
  // number of parts (and presigned URLs) a record can hold.
  partIndex: z.number().int().min(0).max(MAX_EVIDENCE_PARTS - 1),
  mimeType: z.string().min(1).max(128).optional(),
  originalFileName: z.string().trim().min(1).max(255).optional(),
  durationMs: z.number().int().positive().optional(),
  checksumSha256Base64: z.string().min(1).max(128).optional(),
  contentMd5Base64: z.string().min(1).max(128).optional(),
  /**
   * The file's exact size. Required (PRO-051): signed into the upload URL, and a
   * larger one is refused here. Optional in the schema only so a missing value is
   * answered with its own code rather than a generic validation error.
   */
  sizeBytes: z.number().int().min(0).optional(),
  // C-05 — null clears the value on a part already issued for the same file.
  privateRole: z.string().trim().min(1).max(120).nullable().optional(),
  privateNote: z.string().trim().max(1000).nullable().optional(),
  checklistStepId: z.string().trim().min(1).max(120).nullable().optional(),
  sourceLabel: z.string().trim().min(1).max(120).nullable().optional(),
  clientSignals: JsonValueSchema.optional(),
});

const UpdateEvidenceLabelBody = z.object({
  label: z.string().trim().min(1).max(160),
});

const RestoreDeletedEvidenceBody = z.object({
  restore: z.boolean().optional().default(true),
});

// Phase G4.5 — `SavedViewFiltersSchema`, `CreateSavedViewBody`, and
// `UpdateSavedViewBody` moved to `evidence.saved-views.routes.ts`.

/**
 * The bulk request contract is the SHARED one — the same module the browser
 * builds its payload with. It used to be restated here, and the two
 * definitions drifted: the client serialised `caseId: null` for every action
 * without a target case, which this schema (optional, not nullable) rejected
 * with a 400 before any record was examined.
 */
const BulkEvidenceActionBody = EvidenceBulkRequestSchema;

const ReviewerCommentBody = z.object({
  body: z.string().trim().min(1).max(4000),
  visibility: z.nativeEnum(prismaPkg.EvidenceCommentVisibility).optional().default(prismaPkg.EvidenceCommentVisibility.INTERNAL),
});

const ReviewerCommentUpdateBody = z.object({
  body: z.string().trim().min(1).max(4000).optional(),
  visibility: z.nativeEnum(prismaPkg.EvidenceCommentVisibility).optional(),
});

const LegalNoteBody = z.object({
  body: z.string().trim().min(1).max(6000),
  noteType: z.nativeEnum(prismaPkg.EvidenceLegalNoteType),
});

const LegalNoteUpdateBody = z.object({
  body: z.string().trim().min(1).max(6000).optional(),
  noteType: z.nativeEnum(prismaPkg.EvidenceLegalNoteType).optional(),
});

const AnnotationBody = z.object({
  evidencePartId: z.string().uuid().optional().nullable(),
  annotationType: z.nativeEnum(prismaPkg.EvidenceAnnotationType),
  body: z.string().trim().max(4000).optional().nullable(),
  pageNumber: z.number().int().min(1).max(100000).optional().nullable(),
  mediaTimestampMs: z.number().int().min(0).max(864000000).optional().nullable(),
  x: z.number().finite().optional().nullable(),
  y: z.number().finite().optional().nullable(),
  width: z.number().finite().optional().nullable(),
  height: z.number().finite().optional().nullable(),
  coordinateSpace: z.nativeEnum(prismaPkg.EvidenceAnnotationCoordinateSpace),
});

const AnnotationUpdateBody = AnnotationBody.partial();

/**
 * ET-SEC-32 — the ONE annotation part-ownership check, for create AND edit.
 * On a40ca76f only POST checked it, so a PATCH could point an annotation at
 * another record's part.
 */
async function annotationPartBelongsToEvidence(partId: string, evidenceId: string): Promise<boolean> {
  const part = await prisma.evidencePart.findUnique({ where: { id: partId }, select: { evidenceId: true } });
  return part?.evidenceId === evidenceId;
}
const ANNOTATION_PART_MISMATCH = { message: "Annotation part does not belong to this evidence" } as const;

/**
 * PHASE 12 POINT 4 PASS C1 — the reviewer-workflow PATCH is the
 * ADMINISTRATIVE surface (assignment / priority / due date / routing state).
 * Verdict statuses are DERIVED from the immutable decision log and are
 * refused here, at the edge, so the browser cannot name a review outcome:
 * decisions go to POST /v1/review-operations/evidence/:evidenceId/decision.
 */
/**
 * 2026-10-23 — READY_FOR_EXTERNAL_REVIEW is the LEGACY spelling of an approval:
 * it maps to the APPROVED_INTERNAL stage and satisfies the export review gate.
 * No writer produces it any more, and naming it through this administrative
 * PATCH recorded a verdict with no decision row. It is not a routing state.
 */
const LEGACY_VERDICT_WORKFLOW_STATUSES: ReadonlySet<string> = new Set(["READY_FOR_EXTERNAL_REVIEW"]);

const ROUTING_WORKFLOW_STATUSES = Object.values(
  prismaPkg.EvidenceReviewWorkflowStatus,
).filter(
  (s) => !isDecisionDerivedWorkflowStatus(s) && !LEGACY_VERDICT_WORKFLOW_STATUSES.has(s),
) as [string, ...string[]];

const ReviewerWorkflowUpdateBody = z.object({
  assignedToUserId: z.string().uuid().nullable().optional(),
  status: z.enum(ROUTING_WORKFLOW_STATUSES).optional(),
  priority: z.nativeEnum(prismaPkg.EvidenceReviewWorkflowPriority).optional(),
  dueAt: z.string().datetime().nullable().optional(),
  note: z.string().trim().max(1000).optional().nullable(),
  /** Optimistic concurrency: the workflow updatedAt this edit was based on. */
  expectedUpdatedAt: z.string().datetime().optional(),
});

const RelationshipBody = z.object({
  targetEvidenceId: z.string().uuid(),
  relationshipType: z.nativeEnum(prismaPkg.EvidenceRelationshipType),
  note: z.string().trim().max(1000).optional().nullable(),
});

const RelationshipUpdateBody = z.object({
  relationshipType: z.nativeEnum(prismaPkg.EvidenceRelationshipType).optional(),
  note: z.string().trim().max(1000).optional().nullable(),
});

const RequestEvidenceCertificationBody = z.object({
  declarationType: z.nativeEnum(PrismaCertificationType),
  // D38 — the requester writes the statement the signer will sign.
  statementMarkdown: z.string().trim().min(20).max(CERTIFICATION_STATEMENT_MAX_LENGTH),
});

const AttestEvidenceCertificationBody = z.object({
  declarationType: z.nativeEnum(PrismaCertificationType),
  attestorName: z.string().trim().min(1).max(160),
  attestorTitle: z.string().trim().min(1).max(160),
  attestorEmail: z.string().trim().email().max(320),
  attestorOrganization: z.string().trim().min(1).max(180).optional().nullable(),
  statementMarkdown: z.string().trim().min(1),
  statementSnapshot: z.unknown().optional().nullable(),
  signatureText: z.string().trim().min(1).max(512),
});

/**
 * Certification refusals the service classifies (4xx with a stable code) reach
 * the panel as `{ error: { code, message } }`; `message` stays for older
 * clients. Only the codes listed here are projected; anything else keeps the
 * previous projection.
 */
const CERTIFICATION_REFUSALS: ReadonlyArray<{ code: string }> = [
  { code: "CERTIFICATION_ALREADY_ATTESTED" },
  { code: "CERTIFICATION_STATEMENT_MISSING" },
  { code: "CERTIFICATION_STATEMENT_CHANGED" },
  // AUD-0033 — only the attestor may revoke a signed attestation (R-CERT-001).
  { code: "ATTESTATION_REVOKE_ATTESTOR_ONLY" },
];
const CERTIFICATION_REFUSAL_CODES = new Set(CERTIFICATION_REFUSALS.map((r) => r.code));

/**
 * AUD-011 — THE ONE ANSWER FOR AN ISSUED ARTIFACT'S STORED FILE.
 *
 * Each download route HEADed the object BY KEY and answered ANY failure with
 * 410 "file unavailable" — while the presigned URL named the recorded
 * VersionId, so the HEAD and the download could describe different objects,
 * and a throttled, unreachable or mis-credentialed store was reported to the
 * customer as a missing artifact. Now the RECORDED version is HEADed and the
 * failure is classified once (storage.ts classifyStorageFailure):
 *
 *   NOT_FOUND (or an empty object)  410 <missingCode> — the version is gone.
 *                                    `recoveryPermitted` says whether this
 *                                    caller may ask for a new, verified pair.
 *   TRANSIENT                        503 STORAGE_UNAVAILABLE, Retry-After.
 *   ACCESS_DENIED                    503 STORAGE_ACCESS_FAILED, logged and
 *                                    counted as an operator alert.
 *
 * Returns null when the recorded version is present and non-empty.
 */
async function guardStoredArtifact(
  req: FastifyRequest,
  reply: FastifyReply,
  input: {
    evidenceId: string;
    actorUserId: string;
    bucket: string;
    key: string;
    versionId: string | null;
    missingCode: "report_artifact_missing" | "verification_package_artifact_missing";
    missingMessage: string;
  },
): Promise<FastifyReply | null> {
  const probe = await probeStoredObject({ bucket: input.bucket, key: input.key, versionId: input.versionId });
  if (probe.state === "PRESENT" && probe.sizeBytes != null && probe.sizeBytes > 0) return null;
  if (probe.state === "PRESENT" || probe.state === "NOT_FOUND") {
    const recoveryPermitted = await resolveEvidenceRecordAccess({
      userId: input.actorUserId,
      evidenceId: input.evidenceId,
      permission: "evidence.generate_report",
    })
      .then((a) => a.allowed)
      .catch(() => false);
    return reply.code(410).send({
      code: input.missingCode,
      message: input.missingMessage,
      recoveryPermitted,
      // Where structured clients read fields (the web ApiError keeps `details`).
      details: { recoveryPermitted },
    });
  }
  if (probe.state === "TRANSIENT") {
    req.log.warn({ evidenceId: input.evidenceId, storage: "transient" }, "artifact.download.storage_unavailable");
    bumpOpsMetric("artifact_storage_unavailable_total");
    reply.header("Retry-After", "5");
    return reply.code(503).send({
      code: "STORAGE_UNAVAILABLE",
      retryable: true,
      message: "Storage is temporarily unavailable. Nothing has been changed; retry shortly.",
    });
  }
  // A permission or configuration failure is never the customer's matter and
  // never "missing": it is an operator alert.
  req.log.error(
    {
      evidenceId: input.evidenceId,
      bucket: input.bucket,
      alert: "storage_access_failed",
      // PRA-D-03 — which configuration/provider problem (never content).
      diagnostic: probe.diagnostic ?? null,
    },
    "artifact.download.storage_access_failed",
  );
  bumpOpsMetric("artifact_storage_access_failed_total");
  return reply.code(503).send({
    code: "STORAGE_ACCESS_FAILED",
    retryable: false,
    message:
      "The file could not be read because of a storage access or configuration problem. Our team has been alerted; nothing has been changed.",
  });
}

function sendCertificationFailure(reply: FastifyReply, err: unknown) {
  const statusCode =
    err instanceof Error && "statusCode" in err
      ? (err as Error & { statusCode?: number }).statusCode ?? 500
      : 500;
  // B4-F-310 (free-audit 0ea0): an unexpected failure goes to the central
  // handler (logged, bounded body); only a declared 4xx keeps its message.
  if (statusCode >= 500) throw err;
  const message = err instanceof Error ? err.message : "Unexpected error";
  const code =
    statusCode < 500 &&
    err instanceof Error &&
    CERTIFICATION_REFUSAL_CODES.has(String((err as Error & { code?: unknown }).code))
      ? String((err as Error & { code?: unknown }).code)
      : null;
  return reply.code(statusCode).send(code ? { message, error: { code, message } } : { message });
}

const RevokeEvidenceCertificationBody = z.object({
  declarationType: z.nativeEnum(PrismaCertificationType),
  reason: z.string().trim().min(1).max(500),
});

type ParamsId = { id: string };

const { EvidenceStatus, PlanType, VerificationViewerType } =
  prismaPkg;
const evidenceAiProvider = createAiProvider();
const evidenceAiCostGuard = new AiCostGuard();

type PublicCustodyEventCategory = "forensic" | "access" | "withheld";

function assertEvidenceNotLocked(evidence: SelectedEvidence) {
  if (evidence.lockedAt) {
    const err: Error & { statusCode?: number; code?: string } = new Error(
      "Evidence is permanently locked"
    );
    err.statusCode = 409;
    err.code = "EVIDENCE_LOCKED";
    throw err;
  }
}

// `assertEvidenceDeletionAllowedByRetention` used to live here. It refused the
// soft-trash action whenever S3 Object Lock COMPLIANCE retention was still
// running, which is the check that told users a record retained until 2034
// could not be moved to trash until 2034 — for an operation that deletes
// nothing. It had two call sites (single trash, bulk trash) and both are gone;
// the boundary it enforced is now one of the conditions
// `computeEvidenceDestructionEligibility` applies to PHYSICAL destruction,
// re-evaluated by the canonical executor against a freshly re-read row.

function getErrorCode(err: unknown, fallback = "OPERATION_BLOCKED"): string {
  return err instanceof Error && "code" in err
    ? ((err as Error & { code?: string }).code ?? fallback)
    : fallback;
}

type PublicVerifyTimelineEvent = {
  sequence: number;
  atUtc: string;
  eventType: prismaPkg.CustodyEventType;
  payloadSummary: string | null;
  prevEventHash: string | null;
  eventHash: string | null;
  category: PublicCustodyEventCategory;
};

type PublicEvidenceAsset = {
  id: string;
  index: number;
  label: string;
  originalFileName: string | null;
  mimeType: string | null;
  kind: PublicEvidenceAssetKind;
  sizeBytes: string | null;
  durationMs: number | null;
  sha256: string | null;
  isPrimary: boolean;
  artifactRole: ReviewerArtifactRole;
  artifactRoleLabel: string;
  artifactRoleSource: ReviewerArtifactRoleSource;
  checklistStepId: string | null;
  checklistStepLabel: string | null;
  previewable: boolean;
  downloadable: boolean;
  viewUrl: string | null;
  displaySizeLabel: string | null;
  previewRole:
    | "primary_preview"
    | "secondary_preview"
    | "download_only"
    | "metadata_only";
  originalPreservationNote: string;
  reviewerRepresentationLabel: string;
  reviewerRepresentationNote: string;
  verificationMaterialsNote: string;
  previewDataUrl?: string | null;
  previewTextExcerpt?: string | null;
  previewCaption?: string | null;
  /**
   * 2026-10-29 (wire contract D) — how this stored part is presented: its own
   * user item, a technical part of ONE screen recording, or a system-generated
   * capture record (never user evidence). The inventory lists every part; the
   * counts and the user-facing item list follow this.
   */
  artifactClass: "ORIGINAL" | "CAPTURE_MANIFEST";
  partPresentation: EvidencePartPresentation;
};

type PublicVerifyIntegrityProof = {
  overallIntegrity: boolean;
  canonicalHashMatches: boolean;
  signatureValid: boolean;
  custodyChainValid: boolean;
  custodyChainMode: string | null;
  custodyChainFailureReason: string | null;
  timestampDigestMatches: boolean | null;
  otsHashMatches: boolean | null;
};

type PublicVerifyVersioning = {
  latestReportVersion: number | null;
  latestReportGeneratedAtUtc: string | null;
  verificationPackageVersion: number | null;
  verificationPackageGeneratedAtUtc: string | null;
  reviewerSummaryVersion: number | null;
  /**
   * AUD-48 (2026-10-20) — EVERY issued report and published package, oldest
   * first (never only the latest): kind, version, the report version a
   * package certifies, and when it was issued. No identifiers.
   */
  history: AnnotatedArtifactHistoryItem[];
  /** AUD-48 — the report version the link opening this page was issued for. */
  linkReportVersion: number | null;
};

type PublicVerificationPackageIntegrity = {
  available: boolean;
  /** Public Verify only: the matrix's package_signature status (one seal authority). */
  sealCheck?: "VERIFIED" | "FAILED" | "NOT_CHECKED" | "NOT_APPLICABLE" | "UNAVAILABLE";
  /** (2026-10-18) The matrix row's own sentences and qualifiers — the card prints them, never its own. */
  sealStatement?: string | null;
  sealQualifiers?: string[];
  completenessCheck?: "VERIFIED" | "FAILED" | "NOT_CHECKED" | "NOT_APPLICABLE" | "UNAVAILABLE";
  completenessStatement?: string | null;
  version: number | null;
  generatedAtUtc: string | null;
  packageType: string | null;
  manifestPresent: boolean;
  signedManifestPresent: boolean;
  manifestDigestPresent: boolean;
  checksumIndexPresent: boolean;
  auditExportIncluded: boolean;
  custodyExportIncluded: boolean;
  accessExportIncluded: boolean;
  /**
   * ET-PKG-05 — the package's format and whether it is SEALED: format 5 with
   * the seal digest and signing-key fingerprint recorded. The worker refuses
   * to publish a seal whose signature does not verify, so sealed means a
   * verified seal; a legacy (format <= 4) package is not sealed. Set by
   * withPackageSealState for every response.
   */
  packageFormatVersion?: number | null;
  sealed?: boolean;
};

function withPackageSealState(
  integrity: PublicVerificationPackageIntegrity,
  pkg:
    | { packageFormatVersion: number | null; sealSha256: string | null; sealSigningKeySha256: string | null }
    | null
    | undefined,
): PublicVerificationPackageIntegrity {
  const packageFormatVersion = pkg?.packageFormatVersion ?? null;
  return {
    ...integrity,
    packageFormatVersion,
    sealed:
      integrity.available &&
      (packageFormatVersion ?? 0) >= PACKAGE_FORMAT_VERSION_SEALED &&
      Boolean(pkg?.sealSha256) &&
      Boolean(pkg?.sealSigningKeySha256),
  };
}

type VerificationPackageArtifactPresence = {
  manifestPresent: boolean;
  signedManifestPresent: boolean;
  manifestDigestPresent: boolean;
  checksumIndexPresent: boolean;
  auditExportIncluded: boolean;
  custodyExportIncluded: boolean;
  accessExportIncluded: boolean;
  // UC-4 — DERIVED review-material manifests. Absent (false) for every package
  // built before UC-4 and for evidence with no derived intelligence.
  derivedAssetsManifestPresent: boolean;
  reconstructionManifestPresent: boolean;
};

const PACKAGE_ARTIFACT_FILE_NAMES = {
  packageManifest: "package-manifest.json",
  packageManifestSignature: "package-manifest.sig",
  checksumIndex: "package-checksums.json",
  auditExport: "audit-access-report.json",
  custodyExport: "custody.json",
  accessExport: "access-activity.json",
  // UC-4 — the two DERIVED manifests emitted under intelligence/.
  derivedAssetsManifest: "intelligence/derived_assets_manifest.json",
  reconstructionManifest: "intelligence/screen_reconstruction_manifest.json",
} as const;

function parseZipCentralDirectoryEntries(buffer: Buffer): Set<string> {
  const entries = new Set<string>();
  let offset = 0;
  const CENTRAL_FILE_HEADER_SIG = 0x02014b50;

  while (offset + 46 <= buffer.length) {
    if (buffer.readUInt32LE(offset) !== CENTRAL_FILE_HEADER_SIG) {
      break;
    }

    const fileNameLength = buffer.readUInt16LE(offset + 28);
    const extraFieldLength = buffer.readUInt16LE(offset + 30);
    const fileCommentLength = buffer.readUInt16LE(offset + 32);
    const nameStart = offset + 46;
    const nameEnd = nameStart + fileNameLength;

    if (nameEnd > buffer.length) {
      break;
    }

    const name = buffer.toString("utf8", nameStart, nameEnd);
    entries.add(name);

    offset = nameEnd + extraFieldLength + fileCommentLength;
  }

  return entries;
}

function findEndOfCentralDirectory(buffer: Buffer): number {
  const EOCD_SIG = 0x06054b50;
  for (let offset = buffer.length - 22; offset >= 0; offset -= 1) {
    if (buffer.readUInt32LE(offset) === EOCD_SIG) {
      return offset;
    }
  }
  return -1;
}

async function listZipEntryNames(bucket: string, key: string): Promise<Set<string>> {
  const meta = await headObject({ bucket, key });
  const sizeBytes = meta.sizeBytes ?? 0;
  if (sizeBytes === 0) return new Set();

  const tailLength = Math.min(Number(sizeBytes), 128 * 1024);
  const tailStart = Number(sizeBytes) - tailLength;
  const tail = await getObjectRange({
    bucket,
    key,
    range: `bytes=${tailStart}-${Number(sizeBytes) - 1}`,
  });

  const eocdOffset = findEndOfCentralDirectory(tail);
  if (eocdOffset < 0 || eocdOffset + 22 > tail.length) {
    throw new Error("Unable to locate ZIP end of central directory");
  }
  const centralDirectorySize = tail.readUInt32LE(eocdOffset + 12);
  const centralDirectoryOffset = tail.readUInt32LE(eocdOffset + 16);

  const cdEnd = centralDirectoryOffset + centralDirectorySize - 1;
  const cdBuffer =
    centralDirectoryOffset >= tailStart
      ? tail.subarray(centralDirectoryOffset - tailStart, centralDirectoryOffset - tailStart + centralDirectorySize)
      : await getObjectRange({
          bucket,
          key,
          range: `bytes=${centralDirectoryOffset}-${cdEnd}`,
        });

  return parseZipCentralDirectoryEntries(cdBuffer);
}

async function inspectVerificationPackageArtifacts(
  bucket: string | null,
  key: string | null
): Promise<VerificationPackageArtifactPresence | null> {
  if (!bucket || !key) {
    return null;
  }

  try {
    const entries = await listZipEntryNames(bucket, key);

    return {
      manifestPresent: entries.has(PACKAGE_ARTIFACT_FILE_NAMES.packageManifest),
      signedManifestPresent: entries.has(PACKAGE_ARTIFACT_FILE_NAMES.packageManifestSignature),
      manifestDigestPresent: entries.has(PACKAGE_ARTIFACT_FILE_NAMES.packageManifestSignature),
      checksumIndexPresent: entries.has(PACKAGE_ARTIFACT_FILE_NAMES.checksumIndex),
      auditExportIncluded: entries.has(PACKAGE_ARTIFACT_FILE_NAMES.auditExport),
      custodyExportIncluded: entries.has(PACKAGE_ARTIFACT_FILE_NAMES.custodyExport),
      accessExportIncluded: entries.has(PACKAGE_ARTIFACT_FILE_NAMES.accessExport),
      derivedAssetsManifestPresent: entries.has(
        PACKAGE_ARTIFACT_FILE_NAMES.derivedAssetsManifest,
      ),
      reconstructionManifestPresent: entries.has(
        PACKAGE_ARTIFACT_FILE_NAMES.reconstructionManifest,
      ),
    };
  } catch (error) {
    console.warn(
      "Unable to inspect verification package contents for artifact presence:",
      error
    );
    return null;
  }
}

function isVerificationPackageMetadata(
  value: unknown
): value is VerificationPackageMetadata {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  return (
    candidate.manifestPresent === true || candidate.manifestPresent === false
  ) &&
    (candidate.signedManifestPresent === true ||
      candidate.signedManifestPresent === false) &&
    (candidate.checksumIndexPresent === true ||
      candidate.checksumIndexPresent === false) &&
    candidate.packageVersion === "v1" &&
    typeof candidate.generatedAtUtc === "string" &&
    (candidate.source === "GENERATION" ||
      candidate.source === "ZIP_INSPECTION");
}

type PublicCustodyLifecycle = {
  /** Counts over the WHOLE chain (ET-CUS-13), never the displayed slice. */
  forensicEventCount: number;
  accessEventCount: number;
  /** The LATEST events of each class, at most CUSTODY_TIMELINE_DISPLAY_LIMIT. */
  forensicEvents: PublicVerifyTimelineEvent[];
  accessEvents: PublicVerifyTimelineEvent[];
  /** True when either list above is a slice of a longer class. */
  truncated: boolean;
  displayLimit: number;
  chronologyNote: string;
};

/**
 * CUSTODY TIMELINE DISPLAY (ET-CUS-13, 2026-09-29).
 *
 * The review and public-verify handlers read the chain with `take: 500`,
 * oldest first — so a long-lived record showed its first 500 events and never
 * its latest ones, and every count (forensic, access, "since the report") was
 * a count of that slice. The handlers now read the whole chain once (the
 * integrity verdict needs it anyway), count over all of it, and DISPLAY the
 * latest events of each class, saying when the list is a slice.
 */
const CUSTODY_TIMELINE_DISPLAY_LIMIT = 500;

function latestForDisplay<T>(events: readonly T[]): T[] {
  return events.length > CUSTODY_TIMELINE_DISPLAY_LIMIT
    ? events.slice(events.length - CUSTODY_TIMELINE_DISPLAY_LIMIT)
    : [...events];
}

async function requireAuthAndLegal(req: FastifyRequest, reply: FastifyReply) {
  await requireAuth(req, reply);
  if (reply.sent) return;
  await requireLegalAcceptance(req, reply);
}

function buildOriginalPreservationNote(params: {
  label: string;
  kind: PublicEvidenceAssetKind;
}): string {
  return `Original preserved ${params.kind} evidence item: ${params.label}.`;
}

function buildReviewerRepresentationLabel(params: {
  kind: PublicEvidenceAssetKind;
  artifactRole: ReviewerArtifactRole;
}): string {
  const prefix =
    params.artifactRole === "primary_evidence"
      ? "Primary"
      : params.artifactRole === "attachment"
        ? "Reference"
        : "Supporting";
  switch (params.kind) {
    case "image":
      return `${prefix} image review surface`;
    case "video":
      return `${prefix} video review surface`;
    case "audio":
      return `${prefix} audio review surface`;
    case "pdf":
      return `${prefix} document review surface`;
    case "text":
      return `${prefix} text review surface`;
    default:
      return `${prefix} evidence review surface`;
  }
}

function buildReviewerRepresentationNote(params: {
  kind: PublicEvidenceAssetKind;
  label: string;
  canExposeContent: boolean;
}): string {
  if (!params.canExposeContent) {
    return `Direct reviewer preview is restricted for preserved evidence item ${params.label}. Use the verification materials and access policy shown here to understand what remains exposed.`;
  }

  switch (params.kind) {
    case "image":
      return `Reviewer preview generated from the preserved image evidence item ${params.label}. Original image remains separately preserved.`;
    case "video":
      return `Reviewer playback access is exposed for preserved video evidence item ${params.label}. Original video remains separately preserved.`;
    case "audio":
      return `Reviewer playback access is exposed for preserved audio evidence item ${params.label}. Original audio remains separately preserved.`;
    case "pdf":
      return `Reviewer document access is exposed for preserved PDF evidence item ${params.label}. Original file remains separately preserved.`;
    case "text":
      return `Reviewer text access is exposed for preserved text evidence item ${params.label}. Original file remains separately preserved.`;
    default:
      return `Reviewer-facing access is exposed for preserved evidence item ${params.label}. Original file remains separately preserved.`;
  }
}

function buildVerificationMaterialsNote(params: {
  kind: PublicEvidenceAssetKind;
}): string {
  return `Verification materials for this ${params.kind} item include the recorded digest, custody linkage, timestamping state, and OpenTimestamps/Bitcoin anchoring records associated with the evidence record.`;
}

function sortPublicEvidenceItems(items: PublicEvidenceAsset[]): PublicEvidenceAsset[] {
  return [...items].sort((left, right) => {
    const roleOrder = compareReviewerArtifactRolePriority(
      left.artifactRole,
      right.artifactRole
    );
    if (roleOrder !== 0) return roleOrder;
    return left.index - right.index;
  });
}

const SAFE_EVIDENCE_SELECT = {
  id: true,
  title: true,
  // Read only for the private intake display projection; not returned raw.
  intakeCustomerId: true,
  ownerUserId: true,
  organizationId: true,
  originalFileName: true,
  displayFileName: true,
  internalNotes: true,
  intakePlanJson: true,
  type: true,
  status: true,
  verificationStatus: true,
  captureMethod: true,
  acquisitionMode: true,
  acquisitionModeSource: true,
  identityLevelSnapshot: true,
  submittedByEmail: true,
  submittedByAuthProvider: true,
  submittedByUserId: true,
  createdByUserId: true,
  uploadedByUserId: true,
  lastAccessedByUserId: true,
  lastAccessedAtUtc: true,
  workspaceNameSnapshot: true,
  organizationNameSnapshot: true,
  organizationVerifiedSnapshot: true,
  recordedIntegrityVerifiedAtUtc: true,
  lastVerifiedAtUtc: true,
  lastVerifiedSource: true,
  verificationPackageGeneratedAtUtc: true,
  verificationPackageVersion: true,
  verificationPackageMetadata: true,
  // (2026-10-18) The canonical page: its access state and its disclosure policy.
  verificationAccessState: true,
  verificationDisclosureMode: true,
  showRecordedLocation: true,
  // ET-PKG-07 — the bounded grace of the legacy record-id link.
  legacyVerifyUuidUntilUtc: true,
  latestReportVersion: true,
  reviewReadyAtUtc: true,
  reviewerSummaryVersion: true,
  createdAt: true,
  uploadedAtUtc: true,
    tsaStatus: true,
  tsaProvider: true,
  tsaSerialNumber: true,
  tsaGenTimeUtc: true,
  tsaMessageImprint: true,
  tsaInputDigestHex: true,
  tsaInputKind: true,
  tsaHashAlgorithm: true,
  tsaFailureReason: true,
  tsaValidatedAtUtc: true,
  tsaFailureCode: true,
  tsaTokenBase64: true,

  otsProofBase64: true,
  otsHash: true,
  otsStatus: true,
  otsCalendar: true,
  otsBitcoinTxid: true,
  otsAnchoredAtUtc: true,
  otsUpgradedAtUtc: true,
  otsFailureReason: true,
  // The independent Bitcoin-chain check of the stored proof.
  otsChainVerificationStatus: true,
  otsChainCheckedAtUtc: true,
  otsChainVerifiedAtUtc: true,
  otsChainBlockHeight: true,
  otsChainBlockHash: true,
  otsChainBlockTimeUtc: true,
  otsChainConfirmations: true,
  otsChainVerifier: true,
  otsChainFailureCode: true,
  signedAtUtc: true,
  capturedAtUtc: true,
  reportGeneratedAtUtc: true,
  deviceTimeIso: true,
  lat: true,
  lng: true,
  accuracyMeters: true,
  locationSource: true,
  mimeType: true,
  storageBucket: true,
  storageKey: true,
  // (2026-09-29, D14) The signed version of the original.
  storageVersionId: true,
  storageRegion: true,
  storageObjectLockMode: true,
  storageObjectLockRetainUntilUtc: true,
  storageObjectLockLegalHoldStatus: true,
  sizeBytes: true,
  fileSha256: true,
  // Phase C #4: explicit multipart hash semantics so consumers don't have
  // to infer them from evidenceParts count.
  multipartManifestSha256: true,
  hashSemantics: true,
  fingerprintCanonicalJson: true,
  fingerprintHash: true,
  signatureBase64: true,
  signingKeyId: true,
  signingKeyVersion: true,
  signingKeySha256: true,
  deletedByUserId: true,
  lockedAt: true,
  lockedByUserId: true,
  archivedAt: true,
  // EVIDENCE LIFECYCLE CONVERGENCE (2026-08-24) — the state pointer and the
  // physical-destruction stamp the canonical authority reads.
  lifecycleState: true,
  destroyedAtUtc: true,
  // Track 1B closure — the legacy `caseId` scalar is gone; the primary
  // case is DERIVED from the earliest canonical link. Response payloads
  // keep emitting a `caseId` field with the derived value.
  caseLinks: {
    orderBy: { linkedAtUtc: "asc" },
    select: { caseId: true },
    take: 1,
  },
  teamId: true,
  deletedAt: true,
  deletedAtUtc: true,
  deleteScheduledForUtc: true,
  retentionUntilUtc: true,
} as const;

/** Derives the projected single `caseId` from the canonical links. */
function primaryCaseIdOf(e: {
  caseLinks?: Array<{ caseId: string }> | null;
}): string | null {
  return e.caseLinks?.[0]?.caseId ?? null;
}

/**
 * PRO-C1-08 / DEC-14 (POL-C1-01) — the per-file note is captured under the
 * label "private to you": its author (the part's uploader; the record's owner
 * for a part written before uploaders were recorded) reads it, and no other
 * reader of the record does, on every projection that carries it.
 */
function privatePartNoteFor(
  part: { privateRole: string | null; privateNote: string | null; uploadedByUserId: string | null },
  recordOwnerUserId: string | null,
  viewerUserId: string,
): { privateRole: string | null; privateNote: string | null } {
  const author = part.uploadedByUserId ?? recordOwnerUserId;
  const mine = author !== null && author === viewerUserId;
  return { privateRole: mine ? part.privateRole ?? null : null, privateNote: mine ? part.privateNote ?? null : null };
}

type SelectedEvidence = prismaPkg.Prisma.EvidenceGetPayload<{
  select: typeof SAFE_EVIDENCE_SELECT;
}>;

type StorageProtectionSummary = {
  /** COMPLIANCE retention whose retain-until is still in the future. */
  immutable: boolean;
  mode: string | null;
  retainUntil: string | null;
  legalHold: string | null;
  region: string | null;
  /**
   * ET-PKG-06 / AUD-014 — true only when a read of the stored object (a HEAD)
   * succeeded and showed COMPLIANCE retention in force (`verification` is
   * STORAGE_CONFIRMED). A value copied onto the row when the record was
   * sealed is RECORDED, not verified.
   */
  verified: boolean;
  source: "RECORDED" | "OBSERVED";
  /** AUD-014 — THE verification state (resolveStorageProtectionVerification). */
  verification: StorageProtectionVerificationState;
  /** The retain-until date has passed: the protection it described has ended. */
  expired: boolean;
  /**
   * THE answer to "is the stored object protected?" — classifyStorageProtection
   * over the facts above. Every surface (review alert, Integrity tab, library
   * filter) reads this, never `verified`, which is provenance only.
   */
  protection: StorageProtectionClass;
  /** The live metadata read failed: protection is UNCONFIRMED, not absent. */
  readFailed?: boolean;
} | null;

/** ET-PKG-06 — a lock protects only until its retain-until date. */
function retentionState(mode: string | null, retainUntil: string | null, now: Date = new Date()) {
  const until = retainUntil ? Date.parse(retainUntil) : NaN;
  const inForce = Number.isFinite(until) && until > now.getTime();
  return {
    immutable: mode === "COMPLIANCE" && inForce,
    expired: Number.isFinite(until) && !inForce,
  };
}

type AnchorStatusSummary = {
  mode: "off" | "ready" | "active";
  provider: string | null;
  configured: boolean;
  anchorHash: string | null;
  transactionId: string | null;
  anchoredAtUtc: string | null;
};

/**
 * (2026-10-18) The owner's view of the record's verification page: whether the
 * workspace includes Public Verify, and the canonical page's ACCESS state. What
 * the page discloses is its own field (disclosureMode / showRecordedLocation).
 */
type PublicVerificationDetailState =
  | "NOT_INCLUDED"
  | "AVAILABLE"
  | "WITHDRAWN"
  | "SUSPENDED";

type ClientSignalCollectionState =
  | "NOT_COLLECTED"
  | "COLLECTED_FALSE"
  | "DETECTED"
  | "UNAVAILABLE";

type ReviewWorkspacePublicVerificationSummary = {
  state: PublicVerificationDetailState;
  /** The record's disclosure policy (what anonymous visitors of the pvr_ page see). */
  disclosureMode: "VERIFICATION_ONLY" | "CONTENT_PREVIEW";
  showRecordedLocation: boolean;
  enabled: boolean;
  sharePath: string | null;
  routeAccessible: boolean;
  publicViewCount: number;
  authenticatedViewCount: number;
  lastPublicViewAt: string | null;
  reportDownloadCount: number;
  verificationPackageDownloadCount: number;
  analyticsAvailable: boolean;
  disabledReason: string | null;
  /** ET-PKG-07 — share links that currently work. Never the links themselves. */
  activeShareLinkCount: number;
  /** ET-PKG-07 — when the legacy record-id link stops working; null when there is none. */
  legacyLinkExpiresAtUtc: string | null;
};

type SafeEvidence = {
  /** AVAILABLE, WITHDRAWN or SUSPENDED: what the verification page does now. */
  verificationAccessState: string | null;
  id: string;
  title: string;
  ownerUserId?: string;
  organizationId: string | null;
  originalFileName: string | null;
  displayFileName: string | null;
  internalNotes: string | null;
  intakePlanJson: Prisma.JsonValue | null;
    tsaStatus: string | null;
  tsaProvider: string | null;
  tsaSerialNumber: string | null;
  tsaGenTimeUtc: string | null;
  tsaMessageImprint: string | null;
  tsaHashAlgorithm: string | null;
  tsaFailureReason: string | null;

  otsProofBase64: string | null;
  otsHash: string | null;
  otsStatus: string | null;
  otsCalendar: string | null;
  otsBitcoinTxid: string | null;
  otsAnchoredAtUtc: string | null;
  otsUpgradedAtUtc: string | null;
  otsFailureReason: string | null;
  otsAnchoring: OtsAnchoringView;
  type: prismaPkg.EvidenceType;
  status: prismaPkg.EvidenceStatus;
  verificationStatus: prismaPkg.VerificationStatus | null;
  captureMethod: prismaPkg.CaptureMethod | null;
  /** UC-0 — how this record entered PROOVRA (the acquisition authority). */
  acquisition: EvidenceAcquisitionProjection;
  identityLevelSnapshot: prismaPkg.IdentityLevel | null;
  submittedByEmail: string | null;
  submittedByAuthProvider: prismaPkg.AuthProvider | null;
  submittedByUserId: string | null;
  createdByUserId: string | null;
  uploadedByUserId: string | null;
  lastAccessedByUserId: string | null;
  lastAccessedAtUtc: string | null;
  workspaceNameSnapshot: string | null;
  organizationNameSnapshot: string | null;
  organizationVerifiedSnapshot: boolean | null;
  recordedIntegrityVerifiedAtUtc: string | null;
  lastVerifiedAtUtc: string | null;
  lastVerifiedSource: prismaPkg.VerificationSource | null;
  verificationPackageGeneratedAtUtc: string | null;
  verificationPackageVersion: number | null;
  /** (2026-10-18) The canonical page's disclosure policy mode. */
  verificationDisclosureMode: string | null;
  latestReportVersion: number | null;
  reviewReadyAtUtc: string | null;
  reviewerSummaryVersion: number | null;
  createdAt: string;
  uploadedAtUtc: string | null;
  signedAtUtc: string | null;
  capturedAtUtc: string | null;
  reportGeneratedAtUtc: string | null;
  deviceTimeIso: string | null;
  lat: number | null;
  lng: number | null;
  accuracyMeters: number | null;
  mimeType: string | null;
  // NEW-RG-25-4 — no storageBucket / storageKey: storage internals (DEC-14).
  storageRegion: string | null;
  storageObjectLockMode: string | null;
  storageObjectLockRetainUntilUtc: string | null;
  storageObjectLockLegalHoldStatus: string | null;
  sizeBytes: string | null;
  fileSha256: string | null;
  fingerprintHash: string | null;
  signatureBase64: string | null;
  signingKeyId: string | null;
  signingKeyVersion: number | null;
  deletedByUserId: string | null;
  retentionUntilUtc: string | null;
  lockedAt: string | null;
  lockedByUserId: string | null;
  archivedAt: string | null;
  caseId: string | null;
  teamId: string | null;
  deletedAt: string | null;
  deletedAtUtc: string | null;
  deleteScheduledForUtc: string | null;
};

function readPositiveIntEnv(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return parsed;
}

function getTierLimit(plan: prismaPkg.PlanType) {
  switch (plan) {
    case PlanType.PAYG:
      return { max: 30, windowSec: 60 };
    case PlanType.PRO:
    case PlanType.TEAM:
      return { max: 60, windowSec: 60 };
    // AUD-0010 — Enterprise had no case and fell to the Free tier (10/min).
    case PlanType.ENTERPRISE:
      return { max: 120, windowSec: 60 };
    case PlanType.FREE:
    default:
      return { max: 10, windowSec: 60 };
  }
}

// The Public Verify limits (VERIFY_RATE_LIMIT_*) live in the Public Verify
// gate: services/public-verify/public-verify-gate.ts.

// =============================================================================
// Phase 1 — public verify identity exposure policy
// =============================================================================
//
// The runtime audit (2026-05-26) confirmed that the public verify
// response shape exposed `submittedByEmail`, `workspaceName`,
// `organizationName`, and `submittedByAuthProviderCode` to
// unauthenticated callers. For a regulated buyer, journalist's source,
// insurance claimant, or any case-sensitive submitter this is a P0
// privacy leak. Even though `submittedByEmail` was passed through
// `maskPublicEmail()` it leaked the FULL DOMAIN — enough to identify
// the submitting organization (e.g. `***@nytimes.com`).
//
// Default posture from Phase 1 onward:
//   * `submittedByEmail`         → ALWAYS null on /public/verify
//   * `workspaceName`            → null unless explicit env opt-in
//   * `organizationName`         → null unless explicit env opt-in
//   * `submittedByAuthProvider`  → label-only ("Google sign-in"), no code
//   * `organizationVerified`     → kept (boolean, no name)
//
// Operators may opt back into attribution display via the env flag
// `PUBLIC_VERIFY_EXPOSE_ATTRIBUTION=true`. The flag is global today;
// a per-evidence opt-in is tracked as Phase 2 product work.
//
// This function is the SINGLE place to consult before shaping the
// verify response. Do not branch elsewhere.
/**
 * ET-PKG-07 — the ONE body for a share link that was issued and no longer
 * works. 410, not 404: only someone who held a real link reaches it. It says
 * which of the three it is (so the recipient knows to ask for a new link) and
 * nothing about the record.
 */
// Each body is written out whole — `code: "<LITERAL>"` — because the web's
// error-code coverage gate reads the codes a route file emits from exactly
// that shape; a code assembled by a ternary is one the gate cannot see.
const VERIFICATION_LINK_GONE_BODIES = {
  REVOKED: {
    code: "VERIFICATION_LINK_REVOKED",
    message: "This verification link was withdrawn by the record's owner. Ask them for a new link.",
  },
  EXPIRED: {
    code: "VERIFICATION_LINK_EXPIRED",
    message: "This verification link has expired. Ask the record's owner for a new link.",
  },
  EXHAUSTED: {
    code: "VERIFICATION_LINK_EXHAUSTED",
    message: "This verification link has reached its use limit. Ask the record's owner for a new link.",
  },
} as const satisfies Record<Exclude<VerificationShareState, "ACTIVE">, { code: string; message: string }>;

function verificationLinkGoneBody(state: Exclude<VerificationShareState, "ACTIVE">) {
  return VERIFICATION_LINK_GONE_BODIES[state];
}



/** AUD-48 — a resolved record with no recorded digest and signature. */
/** AUD-52 — names a checksum sent at record creation as unused (it belongs to each part). */
const CHECKSUM_AT_CREATION_HEADER = "x-proovra-checksum-at-creation";

const PUBLIC_VERIFY_NOT_SEALED_BODY = {
  code: "VERIFICATION_RECORD_NOT_SEALED",
  message:
    "This record has no recorded seal (content digest and signature), so there is nothing PROOVRA can verify on this page yet.",
} as const;



function getPublicVerifyIdentityExposure(): {
  exposeAttribution: boolean;
  exposeAuthProviderCode: boolean;
  reason: string;
} {
  const exposeAttribution =
    String(process.env.PUBLIC_VERIFY_EXPOSE_ATTRIBUTION ?? "false")
      .trim()
      .toLowerCase() === "true";
  const exposeAuthProviderCode =
    String(process.env.PUBLIC_VERIFY_EXPOSE_AUTH_PROVIDER_CODE ?? "false")
      .trim()
      .toLowerCase() === "true";

  return {
    exposeAttribution,
    exposeAuthProviderCode,
    reason: exposeAttribution
      ? "operator_opt_in:PUBLIC_VERIFY_EXPOSE_ATTRIBUTION=true"
      : "default_redacted",
  };
}

function readUserAgent(req: FastifyRequest): string | null {
  const ua = req.headers["user-agent"];
  return Array.isArray(ua) ? ua[0] ?? null : ua ?? null;
}

// PHASE 11 §3 Batch A — evidence.* / verification.* audit events are TENANT
// EVENTs. `teamId` MUST be the caller's PERSISTED Evidence-row teamId (never
// request body/URL); callers with no persisted row in scope (not-found /
// pre-resource denials, rate-limit blocks before any lookup, multi-workspace
// listings) omit it and the event is recorded without a workspace column —
// anti-enumeration precedent from cases.routes.ts / phase11-tenant.routes.ts.
function mapEvidenceOutcome(
  outcome: "success" | "failure" | "blocked" | undefined,
): TenantAuditOutcome {
  if (outcome === "blocked") return "denied";
  if (outcome === "failure") return "error";
  return "success";
}

/**
 * UC-WEB-001 — the unsealed record a web capture DRAFT already reserved, when
 * Finish & Sign is retried: returned (with the parts it already holds) instead
 * of minting a second record. Only the caller's own DRAFT (not a direct-capture
 * session), bound to a record the caller owns that is still unsealed, not
 * released and not an expired reservation. Anything else → null (create anew).
 */
/**
 * UC-CASE-005 — the cases a record belongs to, as THIS viewer may see them:
 * every CaseEvidenceLink (earliest first) whose case the viewer can open under
 * the canonical case-access rule. A restricted case the viewer cannot open is
 * omitted entirely — its id and name are not disclosed.
 */
async function resolveViewerCasesForEvidence(viewerUserId: string, evidenceId: string) {
  const links = await prisma.caseEvidenceLink.findMany({
    where: { evidenceId },
    orderBy: { linkedAtUtc: "asc" },
    take: 100,
    select: {
      caseId: true,
      role: true,
      linkedAtUtc: true,
      case: { select: { name: true, restrictedAtUtc: true, _count: { select: { access: true, teamAccess: true } } } },
    },
  });
  const out: Array<{
    caseId: string;
    caseName: string | null;
    role: string;
    linkedAtUtc: string;
    /** PRO-E1C-05 — removing the record from a restricted case widens who can read it. Additive. */
    caseRestricted: boolean;
  }> = [];
  for (const l of links) {
    const access = await resolveCaseRecordAccess({ userId: viewerUserId, caseId: l.caseId });
    if (!access.allowed) continue;
    out.push({
      caseId: l.caseId,
      caseName: l.case?.name ?? null,
      role: String(l.role),
      linkedAtUtc: l.linkedAtUtc.toISOString(),
      caseRestricted:
        !!l.case && (l.case.restrictedAtUtc !== null || l.case._count.access > 0 || l.case._count.teamAccess > 0),
    });
  }
  return out;
}

/** UC-ARCH-005 — refuse owner-principal byte writes/finalize on an intake record. */
async function assertNotIntakeBoundRecord(evidenceId: string): Promise<void> {
  const row = await prisma.evidence.findUnique({
    where: { id: evidenceId },
    select: { acquisitionMode: true },
  });
  if (row?.acquisitionMode === "SECURE_INTAKE_LINK") {
    throw Object.assign(
      new Error("This record receives files only through its intake submission."),
      { statusCode: 409, code: "INTAKE_SUBMISSION_REQUIRED" },
    );
  }
}

/**
 * F-03 — the draft's reserved record no longer fits the files this Finish
 * declares: the caller releases that unsealed reservation (the reservation
 * authority) and reserves a fresh record in the same transaction.
 */
type StaleDraftReservation = {
  stale: true;
  id: string;
  reason: "CAPTURE_SELECTION_CHANGED" | "CAPTURE_WORKSPACE_CHANGED";
};

async function resolveResumableDraftRecord(
  ownerUserId: string,
  captureSessionId: string,
  manifest?: readonly DeclaredPartFile[] | null,
  /**
   * C-08 — the workspace this Finish targets (body.teamId; null = the caller's
   * Personal workspace). A draft record reserved in another workspace is
   * stale: it is released and a fresh record is reserved where the person is
   * finishing now, instead of sealing into (and charging) the old workspace.
   */
  requestedTeamId?: string | null,
) {
  const draft = await prisma.captureSession.findFirst({
    where: {
      id: captureSessionId,
      ownerUserId,
      status: prismaPkg.CaptureSessionStatus.DRAFT,
      acquisitionMode: null,
      finalizedEvidenceId: { not: null },
    },
    select: { finalizedEvidenceId: true },
  });
  if (!draft?.finalizedEvidenceId) return null;
  const ev = await prisma.evidence.findFirst({
    where: {
      id: draft.finalizedEvidenceId,
      ownerUserId,
      deletedAt: null,
      status: { in: [prismaPkg.EvidenceStatus.CREATED, prismaPkg.EvidenceStatus.UPLOADING] },
    },
    select: { id: true, teamId: true, status: true, retentionUntilUtc: true, originalFileName: true },
  });
  if (!ev) return null;
  const expired = await prisma.$transaction((tx) => isEvidenceReservationExpiredTx(tx, ev.id, new Date()));
  if (expired) return null;
  if (requestedTeamId !== undefined) {
    const targetTeamId =
      requestedTeamId ?? (await ensurePersonalWorkspace({ userId: ownerUserId }, prisma)).teamId;
    if (ev.teamId !== targetTeamId) {
      return { stale: true, id: ev.id, reason: "CAPTURE_WORKSPACE_CHANGED" } satisfies StaleDraftReservation;
    }
  }
  const parts = await prisma.evidencePart.findMany({
    where: { evidenceId: ev.id },
    orderBy: { partIndex: "asc" },
    select: { partIndex: true, originalFileName: true, mimeType: true, sizeBytes: true, clientSignals: true },
  });
  // F-03 — a reservation is resumed only for the files it was made for. Any
  // part it holds that is not the file now declared at its index (removed,
  // reordered, replaced — same name and size with other bytes included), or a
  // record named for another primary file, makes it stale.
  if (manifest) {
    const primary = manifest[0]?.originalFileName ?? null;
    const recordPrimary = sanitizeFileName(ev.originalFileName);
    if (
      !boundPartsMatchManifest(parts, manifest) ||
      (primary !== null && recordPrimary !== null && primary !== recordPrimary)
    ) {
      return { stale: true, id: ev.id, reason: "CAPTURE_SELECTION_CHANGED" } satisfies StaleDraftReservation;
    }
  }
  return {
    id: ev.id,
    teamId: ev.teamId,
    status: ev.status,
    retentionUntilUtc: ev.retentionUntilUtc?.toISOString() ?? null,
    resumed: true as const,
    parts: parts.map((p) => ({
      partIndex: p.partIndex,
      originalFileName: p.originalFileName ?? null,
      mimeType: p.mimeType ?? null,
      sizeBytes: p.sizeBytes === null || p.sizeBytes === undefined ? null : p.sizeBytes.toString(),
    })),
  };
}

/**
 * Evidence READ / access audits (listing, viewing, downloading). Their audit is
 * still written before the response leaves, but a failed write is noted and
 * does not refuse the read the caller is entitled to.
 */
const EVIDENCE_READ_AUDIT_ACTIONS: ReadonlySet<string> = new Set([
  "evidence.list",
  "evidence.view",
  "evidence.parts_listed",
  "evidence.part_presign_created",
  "evidence.review_workspace_viewed",
  "evidence.report_viewed",
  "evidence.report.downloaded",
  "evidence.verification_package.downloaded",
  "evidence.downloaded",
  "evidence.original.downloaded",
  "verification.package_accessed",
  "evidence.certifications_listed",
]);

/**
 * THE EVIDENCE ROUTE AUDIT (members audit SEC-13, 2026-10-25).
 *
 * This was `void emitTenantAudit(...).catch(...)` — fire-and-forget on every
 * evidence route, so a response could report a mutation whose audit row did
 * not exist yet, or never would. It is now AWAITED by every caller: the row is
 * written before the response is sent. A successful MUTATION whose audit
 * cannot be written fails the request (the error reaches the error handler)
 * instead of returning success with no audit; the mutation itself commits in
 * its own service transaction before this runs (the lifecycle and capture
 * services own those transactions), so this is the "awaited after the
 * mutation" form. Reads and refusals keep a noted, non-fatal failure.
 */
async function auditEvidenceAction(
  req: FastifyRequest,
  params: {
    userId: string | null;
    action: string;
    outcome?: "success" | "failure" | "blocked";
    severity?: "info" | "warning" | "critical";
    resourceId?: string | null;
    teamId?: string | null;
    metadata?: Record<string, unknown>;
    /**
     * The mutation's transaction (members re-audit, second round): the row
     * commits or rolls back with the change, and a failed write fails it.
     */
    db?: unknown;
  }
): Promise<void> {
  const outcome = mapEvidenceOutcome(params.outcome);
  const reason =
    typeof params.metadata?.reason === "string" ? params.metadata.reason : null;
  const mustCommit =
    params.db !== undefined || (outcome === "success" && !EVIDENCE_READ_AUDIT_ACTIONS.has(params.action));
  const write = emitTenantAudit({
    action: params.action,
    outcome,
    denialReason: outcome !== "success" ? reason : null,
    sourceApp: "API",
    actorUserId: params.userId,
    workspaceId: params.teamId ?? null,
    resourceType: "evidence",
    resourceId: params.resourceId ?? null,
    correlationId: req.id ?? null,
    // ET-CUS-14: masked columns, not hashed metadata.
    ipAddress: req.ip,
    userAgent: readUserAgent(req),
    metadata: {
      ...(params.metadata ?? {}),
      severity: params.severity ?? "info",
    },
  }, params.db as never);
  if (mustCommit) {
    await write;
    return;
  }
  await write.catch(noteCustodyFailure);
}

// `auditVerificationAction` covers the PUBLIC /public/verify surface —
// `userId` is always null (anonymous visitor). Evidence being verified DOES
// have a persisted `teamId` once the row is loaded in that code path; pass
// it through when available. There is no failure vocabulary here today, only
// `success` (the default) and bounded `denied` (rate limits, anti-enumeration
// suppressions) / `error` (genuine operational failure, e.g. missing signing
// key) — decided per call site from the pre-existing metadata.outcome text.
function auditVerificationAction(
  req: FastifyRequest,
  params: {
    userId: string | null;
    action: string;
    outcome?: "success" | "denied" | "error";
    denialReason?: string | null;
    resourceId?: string | null;
    teamId?: string | null;
    metadata?: Record<string, unknown>;
  }
) {
  const outcome: TenantAuditOutcome = params.outcome ?? "success";
  // PRO-O1-02 — an ANONYMOUS view is chained once per (record, outcome)
  // window, not once per request; signed-in actions are unchanged.
  if (params.userId === null) {
    void claimPublicVerifyAuditSlot({
      action: params.action,
      outcome,
      reason: params.denialReason ?? (typeof params.metadata?.outcome === "string" ? params.metadata.outcome : null),
      resourceId: params.resourceId ?? null,
    }).then((first) => {
      if (first) emitVerificationAudit(req, params, outcome);
    });
    return;
  }
  emitVerificationAudit(req, params, outcome);
}

function emitVerificationAudit(
  req: FastifyRequest,
  params: Parameters<typeof auditVerificationAction>[1],
  outcome: TenantAuditOutcome,
) {
  void emitTenantAudit({
    action: params.action,
    outcome,
    denialReason: outcome === "denied" ? (params.denialReason ?? null) : null,
    sourceApp: "API",
    actorUserId: params.userId,
    workspaceId: params.teamId ?? null,
    resourceType: "evidence_verification",
    resourceId: params.resourceId ?? null,
    correlationId: req.id ?? null,
    // ET-CUS-14: masked columns, not hashed metadata.
    ipAddress: req.ip,
    userAgent: readUserAgent(req),
    metadata: {
      ...(params.metadata ?? {}),
    },
  }).catch(noteCustodyFailure);
}

/**
 * The account's plan for its rate-limit tier — through the canonical resolver
 * (INTERNAL PLAN GRANT: an internally granted TEAM gets TEAM's tier, like every
 * other TEAM gate), never the raw Entitlement row.
 */
async function getUserPlan(userId: string) {
  const { plan } = await resolveCommercialPlan({ type: "PERSONAL_ACCOUNT", userId });
  return (plan ?? PlanType.FREE) as typeof PlanType[keyof typeof PlanType];
}

/**
 * AUD-0010 — THE THROTTLE SUBJECT, decided explicitly: the limit is per PERSON
 * (the key names the user), sized by the plan that GOVERNS THE REQUEST — the
 * target workspace's plan when the request names one, the person's own plan
 * otherwise. It always read the personal plan, so a member of an Enterprise
 * workspace capturing into it was throttled at their personal Free tier.
 * Unresolvable falls back to the personal plan (never a wider limit).
 */
async function getThrottlePlan(userId: string, teamId: string | null | undefined) {
  if (teamId) {
    try {
      // Only a workspace the person actively belongs to sizes their limit: the
      // throttle runs before the create's own authorization, and naming
      // someone else's Enterprise workspace must not widen it.
      const member = await prisma.teamMember.findUnique({
        where: { teamId_userId: { teamId, userId } },
        select: { status: true },
      });
      if (member?.status !== "ACTIVE") return getUserPlan(userId);
      const { plan } = await resolveCommercialPlan({ type: "WORKSPACE", teamId, requesterUserId: userId });
      if (plan) return plan as typeof PlanType[keyof typeof PlanType];
    } catch {
      /* fall back to the personal plan */
    }
  }
  return getUserPlan(userId);
}

/**
 * PRO-C1-12 — a part row as a client may see it: storage coordinates (bucket,
 * object key, object version) are internal and never projected, as the
 * upload-session surface already rules. Display names come from displayName.
 */
function withoutStorageCoordinates<T extends Record<string, unknown>>(
  row: T,
): Omit<T, "storageBucket" | "storageKey" | "storageVersionId"> {
  const rest: Record<string, unknown> = { ...row };
  delete rest.storageBucket;
  delete rest.storageKey;
  delete rest.storageVersionId;
  return rest as Omit<T, "storageBucket" | "storageKey" | "storageVersionId">;
}

function bigintToString(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "bigint") return v.toString();
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return null;
}

/**
 * THE CANONICAL LOCATION STATE of a record (capture-location.ts), from its
 * persisted facts only: the stored coordinates and source, the request outcome
 * a capture path recorded in the custody chain, and the collection plan's
 * requirement. Never "blocked"; absence is neutral.
 */
function buildEvidenceLocationState(
  evidence: { lat: unknown; lng: unknown; accuracyMeters: unknown; locationSource?: string | null; intakePlanJson?: unknown },
  custodyEvents: ReadonlyArray<{ eventType: string; payload: unknown }>,
  options: { withheld?: boolean } = {},
): EvidenceLocationPresentation {
  return resolveEvidenceLocation({
    // B5A-F-13 — a reader without the exact-location authority gets the
    // canonical WITHHELD state, and no coordinate leaves (capture-location.ts).
    withheld: options.withheld === true,
    lat: rawCoordinate(evidence.lat),
    lng: rawCoordinate(evidence.lng),
    accuracyMeters: decimalToNumber(evidence.accuracyMeters),
    locationSource: evidence.locationSource ?? null,
    requestOutcome: locationRequestOutcomeFromCustody(custodyEvents),
    requirement: locationRequirementFromIntakePlan(evidence.intakePlanJson),
    providerReportedMock: locationProviderMockFromCustody(custodyEvents),
  });
}

/** A stored coordinate as a number when it is one, else its raw text (so an unusable value reads INVALID, not absent). */
function rawCoordinate(v: unknown): number | string | null {
  if (v === null || v === undefined) return null;
  const n = decimalToNumber(v);
  return n !== null ? n : String(v);
}

/** What Public Verify states about location: the state, never the workflow plan. */
function publicLocationState(p: EvidenceLocationPresentation) {
  return { state: p.state, label: p.label, tone: p.tone, detail: p.detail, providerReportedMock: p.providerReportedMock };
}

function decimalToNumber(v: unknown): number | null {
  if (v === null || v === undefined) return null;

  if (typeof v === "number") {
    return Number.isFinite(v) ? v : null;
  }

  if (
    typeof v === "object" &&
    v !== null &&
    "toNumber" in v &&
    typeof (v as { toNumber: () => number }).toNumber === "function"
  ) {
    const n = (v as { toNumber: () => number }).toNumber();
    return Number.isFinite(n) ? n : null;
  }

  if (
    typeof v === "object" &&
    v !== null &&
    "toString" in v &&
    typeof (v as { toString: () => string }).toString === "function"
  ) {
    const n = Number((v as { toString: () => string }).toString());
    return Number.isFinite(n) ? n : null;
  }

  return null;
}

function normalizeMimeType(value: string | null | undefined): string | null {
  const raw = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (!raw) return null;
  const text = raw.split(";")[0]?.trim() ?? "";
  if (!text) return null;
  if (text.length > 128) return null;
  if (/[\r\n]/.test(text)) return null;
  if (!/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(text)) return null;
  return text;
}

function normalizeChecksumSha256Base64(
  value: string | null | undefined
): string | null {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) return null;
  if (text.length > 128) return null;
  if (/[\r\n]/.test(text)) return null;
  if (!/^[A-Za-z0-9+/=]+$/.test(text)) return null;
  return text;
}

function normalizeContentMd5Base64(
  value: string | null | undefined
): string | null {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) return null;
  if (text.length > 128) return null;
  if (/[\r\n]/.test(text)) return null;
  if (!/^[A-Za-z0-9+/=]+$/.test(text)) return null;
  return text;
}

function normalizePublicPayloadValue(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") {
    const t = value.trim();
    if (!t) return null;
    // (2026-10-18) A value that looks like an address is dropped, never masked:
    // a masked email still identifies a domain and a person.
    return t.includes("@") ? null : t;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return null;
}

/**
 * F-13 (independent forward audit) — THE record-status label (shared
 * evidenceRecordStatusLabel). This file kept its own switch, with no
 * FAILED_HASH_MISMATCH case: an integrity failure was labelled "Created".
 */
function mapRecordStatusLabel(status: prismaPkg.EvidenceStatus | string): string {
  return evidenceRecordStatusLabel(String(status));
}

function mapVerificationStatusLabel(
  status: prismaPkg.VerificationStatus | string | null | undefined
): string {
  // AUD-47 (2026-10-20) — THE shared vocabulary (@proovra/shared evidence-vocabulary).
  return evidenceVerificationStatusLabel(status);
}

function mapAuthProviderLabel(
  provider: prismaPkg.AuthProvider | string | null | undefined
): string | null {
  switch (String(provider ?? "").toUpperCase()) {
    case "GOOGLE":
      return "Google";
    case "APPLE":
      return "Apple";
    case "EMAIL":
      return "Email";
    case "GUEST":
      return "Guest";
    default:
      return null;
  }
}

/** THE identity-level label (@proovra/shared identityLevelLabel). */
function mapIdentityLevelLabel(
  level: prismaPkg.IdentityLevel | string | null | undefined
): string {
  return identityLevelLabel(level);
}

function mapVerificationSourceLabel(
  source: prismaPkg.VerificationSource | string | null | undefined
): string {
  switch (String(source ?? "").toUpperCase()) {
    case "REPORT_GENERATED":
      return "Report generated";
    case "PUBLIC_VERIFY_VIEWED":
      return "Public verify viewed";
    case "TECHNICAL_VERIFICATION_CHECKED":
      return "Technical verification checked";
    default:
      return "Verification source not recorded";
  }
}

function formatDisplayDateUtc(value: Date | string): string {
  return formatTimestampForReportUtc(value);
}

function buildEvidenceSubtitle(params: {
  itemCount: number;
  status: prismaPkg.EvidenceStatus | string;
  createdAt: Date | string;
}) {
  const count = Math.max(1, params.itemCount || 1);
  return `${count} ${count === 1 ? "item" : "items"} • ${mapRecordStatusLabel(
    params.status
  )} • ${formatDisplayDateUtc(params.createdAt)}`;
}

// `addDays` lived here to compute the trash deadline. It moved to the canonical
// lifecycle service alongside `TRASH_GRACE_DAYS`, so the window's length and
// the arithmetic that applies it sit together and cannot drift apart.

function getCompletedEvidenceLabel(itemCount: number | null): string {
  const count =
    typeof itemCount === "number" && Number.isFinite(itemCount)
      ? Math.max(0, itemCount)
      : 0;
  return count <= 1
    ? "Single evidence item completed"
    : "Multipart evidence package completed";
}

function normalizeAnchorMode(
  value: string | null | undefined
): "off" | "ready" | "active" {
  const raw = String(value ?? "ready").trim().toLowerCase();
  if (raw === "off" || raw === "active") return raw;
  return "ready";
}

function normalizeTimestampStatus(
  status: string | null | undefined
): string | null {
  const text = typeof status === "string" ? status.trim().toUpperCase() : "";
  return text || null;
}

function mapEvidenceTypeLabel(params: {
  type: prismaPkg.EvidenceType | string | null | undefined;
  mimeType?: string | null;
  itemCount?: number | null;
  contentSummary?: PublicEvidenceContentSummary | null;
}): string {
  return getReviewerEvidenceTypeLabel({
    itemCount: params.itemCount,
    structure: params.contentSummary?.structure ?? null,
    imageCount: params.contentSummary?.imageCount ?? null,
    videoCount: params.contentSummary?.videoCount ?? null,
    audioCount: params.contentSummary?.audioCount ?? null,
    pdfCount: params.contentSummary?.pdfCount ?? null,
    textCount: params.contentSummary?.textCount ?? null,
    otherCount: params.contentSummary?.otherCount ?? null,
    evidenceType: params.type,
    mimeType: params.mimeType ?? null,
  });
}

/**
 * UC-0 — the reviewer label for HOW a record entered PROOVRA. The response
 * keys stay `captureMethodLabel` for compatibility, but the value now comes
 * from the acquisition authority: it used to be derived from `captureMethod`,
 * a structure field completion overwrites, so an intake submission read
 * "Multi-file submission" and nothing ever read as mobile.
 */
function mapAcquisitionLabel(input: {
  acquisitionMode?: string | null;
  acquisitionModeSource?: string | null;
}): string {
  return resolveEvidenceAcquisition({
    acquisitionMode: input.acquisitionMode ?? null,
    acquisitionModeSource: input.acquisitionModeSource ?? null,
  }).label;
}

function getTimestampDigestLabel(params: {
  itemCount: number;
  tsaInputKind: string | null | undefined;
}): string {
  const isMultipart =
    params.itemCount > 1 ||
    String(params.tsaInputKind ?? "").toUpperCase() ===
      "CANONICAL_PACKAGE_SHA256";

  return isMultipart
    ? "Timestamped Digest / Canonical Package Digest"
    : "Timestamped Digest / Original File SHA-256";
}

function maskPublicEmail(email: string | null | undefined): string | null {
  const value = String(email ?? "").trim();
  if (!value) return null;
  if (!value.includes("@")) return "Not recorded";

  const [name, domain] = value.split("@");
  const visible = name.slice(0, Math.min(3, name.length));
  return `${visible}***@${domain}`;
}


/**
 * The live facts the canonical trust decision needs beyond the stored
 * columns: the TSA token/validation facts, when the OTS proof was requested
 * and when its current check was recorded (custody), and the results of the
 * signature and custody-chain checks THIS request performed.
 */
/**
 * The identity facts a live trust decision reads: the capture-time snapshot
 * from custody (resolveAcquisitionIdentitySnapshot), never the record's
 * current columns, which earlier report runs re-derived.
 */
/**
 * AUD-014 — the trust decision's storage state: the summary's facts through
 * THE classifier, plus the record's own STORAGE_PROTECTION_UNAVAILABLE custody
 * event. Null summary: nothing could be read or recorded.
 */
function storageVerificationForTrust(
  summary: StorageProtectionSummary,
  custodyEvents: ReadonlyArray<{ eventType: string }>,
): StorageProtectionVerificationState {
  return resolveStorageProtectionVerification({
    mode: summary?.mode ?? null,
    retainUntil: summary?.retainUntil ?? null,
    legalHold: summary?.legalHold ?? null,
    source: summary?.source ?? null,
    readFailed: summary?.readFailed ?? false,
    protectionUnavailableRecorded: custodyEvents.some((ev) => ev.eventType === "STORAGE_PROTECTION_UNAVAILABLE"),
    platformCompliancePolicyConfigured: platformCompliancePolicyConfigured(),
  }).state;
}

function captureIdentityTrustInput(
  custodyEvents: ReadonlyArray<{ eventType: string; atUtc: Date; payload: unknown }>,
  row: {
    identityLevelSnapshot?: string | null;
    submittedByEmail?: string | null;
    submittedByAuthProvider?: string | null;
    workspaceNameSnapshot?: string | null;
    organizationNameSnapshot?: string | null;
    organizationVerifiedSnapshot?: boolean | null;
    acquisitionMode?: string | null;
  },
) {
  const acq = resolveAcquisitionIdentitySnapshot({ custodyEvents, row, acquisitionMode: row.acquisitionMode ?? null });
  return {
    identityLevelSnapshot: acq.identityLevel,
    // AUD-016 — the canonical organization-verification fact, never the level.
    organizationVerifiedAtCapture: isOrganizationVerifiedAtCapture(acq),
    submittedByEmail: acq.submittedByEmail,
    submittedByAuthProvider: acq.authProvider,
  };
}

/**
 * (2026-10-12) The stored OpenTimestamps proof, only when it commits to the
 * record's fingerprint digest. A proof bound to another digest, or unreadable,
 * is a cryptographic-integrity failure: Public Verify never presents it as
 * attached, anchored or verified, and never hands its bytes out.
 */
function usableOtsProofBase64(evidence: {
  otsProofBase64?: string | null;
  fingerprintHash?: string | null;
  otsHash?: string | null;
}): string | null {
  return boundOtsProofBase64({
    proofBase64: evidence.otsProofBase64 ?? null,
    fingerprintHash: evidence.fingerprintHash ?? null,
    otsHash: evidence.otsHash ?? null,
  });
}

/**
 * (2026-10-13) The record's OpenTimestamps anchoring input for the shared
 * resolver: the stored columns plus the submission time read from the custody
 * chain (resolveOtsCustodyFacts). Everything that states OTS resolves through
 * this — never through a txid, a block height, a timestamp or a status string.
 */
function otsAnchoringInputFor(
  evidence: OtsAnchoringRecord,
  custodyEvents: ReadonlyArray<{ eventType: string; atUtc: Date }> | null,
): OtsAnchoringInput {
  return {
    status: evidence.otsStatus ?? null,
    proofBase64: evidence.otsProofBase64 ?? null,
    fingerprintHash: evidence.fingerprintHash ?? null,
    otsHash: evidence.otsHash ?? null,
    // Bounded on read (the resolver bounds it again): never the raw column.
    failureReason: boundedOtsFailureCode(evidence.otsFailureReason),
    calendar: evidence.otsCalendar ?? null,
    anchoredAtUtc: evidence.otsAnchoredAtUtc ?? null,
    upgradedAtUtc: evidence.otsUpgradedAtUtc ?? null,
    submittedAtUtc: custodyEvents ? resolveOtsCustodyFacts(custodyEvents).submittedAtUtc : null,
    // (2026-10-18) The persisted independent chain check, so every section that
    // states anchoring (Basic Verify, provenance time) agrees with the matrix.
    chain: otsChainRecordOf(evidence),
  };
}

/**
 * (2026-10-18) Whether the RFC 3161 token was validated LATER from the copy
 * kept at intake: the repair writes a TIMESTAMP_APPLIED custody event carrying
 * this marker when it validates a token the intake had recorded FAILED. Read
 * from the chain, never inferred from times or statuses.
 */
// AUD-51 (2026-10-20) — THE shared reader (@proovra/shared tsaValidatedFromRetainedToken).

function liveTrustFactsFor(
  evidence: {
    tsaFailureCode?: string | null;
    tsaTokenBase64?: string | null;
    tsaValidatedAtUtc?: Date | null;
    otsProofBase64?: string | null;
    otsUpgradedAtUtc?: Date | null;
    otsChainVerificationStatus?: string | null;
    otsChainCheckedAtUtc?: Date | null;
    otsChainVerifiedAtUtc?: Date | null;
    otsChainBlockHeight?: number | null;
    otsChainBlockHash?: string | null;
    otsChainBlockTimeUtc?: Date | null;
    otsChainConfirmations?: number | null;
    otsChainVerifier?: string | null;
    otsChainFailureCode?: string | null;
  },
  signatureVerified: boolean | null,
  custodyChainValid: boolean,
  custodyEvents: ReadonlyArray<{ eventType: string; payload: unknown }>,
) {
  return {
    tsaFailureCode: evidence.tsaFailureCode ?? null,
    tsaTokenPresent: Boolean(evidence.tsaTokenBase64),
    tsaValidatedAtUtc: evidence.tsaValidatedAtUtc?.toISOString() ?? null,
    tsaValidatedFromRetainedToken: tsaValidatedFromRetainedToken(custodyEvents),
    // The bytes go to the decision so it resolves the anchoring state itself.
    otsProofBase64: evidence.otsProofBase64 ?? null,
    otsUpgradedAtUtc: evidence.otsUpgradedAtUtc?.toISOString() ?? null,
    // (2026-10-18) The persisted independent chain check: without it the live
    // decision could never state CHAIN_VERIFIED, and the matrix contradicted
    // the anchoring view on the same page. The decision binds it to the proof
    // (bindOtsChainRecord) and drops it unless every fact is present.
    otsChainVerificationStatus: evidence.otsChainVerificationStatus ?? null,
    otsChainCheckedAtUtc: evidence.otsChainCheckedAtUtc ?? null,
    otsChainVerifiedAtUtc: evidence.otsChainVerifiedAtUtc ?? null,
    otsChainBlockHeight: evidence.otsChainBlockHeight ?? null,
    otsChainBlockHash: evidence.otsChainBlockHash ?? null,
    otsChainBlockTimeUtc: evidence.otsChainBlockTimeUtc ?? null,
    otsChainConfirmations: evidence.otsChainConfirmations ?? null,
    otsChainVerifier: evidence.otsChainVerifier ?? null,
    otsChainFailureCode: evidence.otsChainFailureCode ?? null,
    signatureVerified,
    custodyChainValid,
  };
}
/**
 * A stored report/package trust snapshot, in today's shape: no score, points,
 * verdict or reliance level survives, and every signal is re-read through its
 * canonical state (readStoredTrustDecision is the one authority).
 */
function normalizeTrustDecisionSnapshot(
  value: Prisma.JsonValue | null | undefined
): TrustDecision | null {
  return readStoredTrustDecision(value);
}

function mapIntegrityHeadline(params: {
  overallIntegrity: boolean | null | undefined;
  verificationStatus: prismaPkg.VerificationStatus | null | undefined;
  timestampDigestMatches: boolean | null;
  timestampStatus: string | null | undefined;
  trustDecision?: TrustDecision | null;
}): string {
  const coreSignal = params.trustDecision?.signals.find(
    (signal) => signal.key === "core_integrity"
  );
  const explicitlyVerified =
    String(params.verificationStatus ?? "").toUpperCase() ===
    "RECORDED_INTEGRITY_VERIFIED";

  // ET-SEC-10 (Invariant F) — a LIVE failure dominates every stored claim, and
  // "Verified" requires the live checks to have PASSED (true, not unknown). A
  // snapshot that said "passed" when the report was issued is history, not the
  // state of the record now.
  if (params.overallIntegrity === false) {
    return "Recorded Integrity Review Required";
  }
  if (coreSignal?.status === "passed" && explicitlyVerified && params.overallIntegrity === true) {
    return params.timestampDigestMatches !== true
      ? "Core Integrity Verified; Trusted Timestamp Unavailable"
      : "Core Integrity Verified";
  }
  if (coreSignal?.status === "partial") {
    return "Integrity Materials Recorded";
  }
  if (
    params.overallIntegrity === true &&
    String(params.verificationStatus ?? "").toUpperCase() ===
      "MATERIALS_AVAILABLE"
  ) {
    return "Integrity Materials Recorded";
  }
  return "Recorded Integrity Materials Available";
}

function mapIntegritySummaryText(params: {
  overallIntegrity: boolean | null | undefined;
  canonicalHashMatches: boolean;
  signatureValid: boolean;
  custodyChainValid: boolean;
  timestampDigestMatches: boolean | null;
  otsHashMatches: boolean | null;
  trustDecision?: TrustDecision | null;
}) {
  const coreSignal = params.trustDecision?.signals.find(
    (signal) => signal.key === "core_integrity"
  );

  if (coreSignal?.status === "partial" && params.trustDecision?.summary) {
    return params.trustDecision.summary;
  }

  const coreChecksPassed =
    params.canonicalHashMatches &&
    params.signatureValid &&
    params.custodyChainValid &&
    params.otsHashMatches !== false;

  if (coreChecksPassed && params.timestampDigestMatches === true) {
    return "Core integrity verified. Recorded digest, canonical fingerprint, signature material, custody references, trusted timestamp linkage, and OpenTimestamps linkage are available and consistent for this evidence record.";
  }

  if (coreChecksPassed && params.timestampDigestMatches === null) {
    return "Available integrity checks passed for the fingerprint, signature, custody chain, and OpenTimestamps linkage. Trusted timestamp verification is unavailable, so no timestamp digest match or mismatch can be concluded.";
  }

  if (params.timestampDigestMatches === false) {
    return "A trusted timestamp digest mismatch was detected. Manual review is recommended before relying on the timestamp layer.";
  }

  if (params.overallIntegrity === false) {
    return "One or more recorded integrity checks did not pass. Manual review is recommended before relying on this evidence record.";
  }

  return "Recorded technical verification materials are available for review.";
}

function mapStorageStatusLabel(storage: StorageProtectionSummary): string {
  if (!storage) return "Not reported";
  // The ONE classification decides; the label never treats provenance
  // (`verified` = observed just now) as protection, in either direction.
  switch (storage.protection) {
    case "PROTECTED": {
      const mode = String(storage.mode ?? "").toUpperCase();
      if (mode === "COMPLIANCE") return "Immutable storage (COMPLIANCE retention)";
      if (mode === "GOVERNANCE") return "Governance retention active";
      return "Legal hold active";
    }
    case "RETENTION_EXPIRED":
      return "Storage retention ended";
    case "NOT_APPLIED":
      return "Storage protection not applied";
    case "UNCONFIRMED":
      return "Storage protection not confirmed";
  }
}

function mapTimestampStatusLabel(status: string | null | undefined): string {
  const normalized = normalizeTimestampStatus(status);
  switch (normalized) {
    case "STAMPED":
    case "GRANTED":
    case "SUCCEEDED":
    case "VERIFIED":
      return "Trusted timestamp validated";
    case TSA_RECORDED_NOT_VALIDATED:
      return `Timestamp token ${TSA_RECORDED_NOT_VALIDATED_LABEL.toLowerCase()}`;
    case "PENDING":
      return "Timestamp pending";
    case "FAILED":
      return "Timestamp failed";
    default:
      return "Timestamp unavailable";
  }
}

/** (2026-10-13) The status word for the resolved OTS state (OTS_STATE_WORDS). */
function mapOtsStatusLabel(state: OtsState | null | undefined): string {
  return OTS_STATE_WORDS[parseOtsState(state)];
}

function summarizePublicPayload(
  eventType: prismaPkg.CustodyEventType,
  payload: prismaPkg.Prisma.JsonValue | null,
  context?: {
    itemCount?: number | null;
    structure?: "single" | "multipart" | null;
    /** ET-INT-12 — the record came in through a secure intake link. */
    isIntake?: boolean;
  }
): string | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    if (eventType === prismaPkg.CustodyEventType.VERIFY_VIEWED) {
      return "Public verification page viewed.";
    }
    return null;
  }

  const obj = payload as Record<string, unknown>;

  switch (eventType) {
    case prismaPkg.CustodyEventType.EVIDENCE_CREATED:
      return "Evidence record created.";

    // ET-CUS-02: bounded — the state only; never organisation identifiers.
    case prismaPkg.CustodyEventType.CHAIN_TRANSFER_CUSTODY_EXTENDED: {
      const state = String(obj.state ?? "");
      return ["INITIATED", "ACCEPTED", "REJECTED", "REVOKED", "COMPLETED"].includes(state)
        ? `Chain-of-custody transfer ${state.toLowerCase()}.`
        : "Chain-of-custody transfer recorded.";
    }

    case prismaPkg.CustodyEventType.UPLOAD_STARTED:
    case prismaPkg.CustodyEventType.UPLOAD_AUTHORIZED: {
      const uploadMode = getReviewerUploadModeLabel({
        itemCount: context?.itemCount ?? null,
        structure: context?.structure ?? null,
        rawMode:
          normalizePublicPayloadValue(obj.uploadKind) ??
          normalizePublicPayloadValue(obj.mode),
      });
  return [
    "Upload authorization recorded (presigned URL issued; bytes not yet confirmed)",
    uploadMode ? `Mode: ${uploadMode}` : null,
  ]
    .filter(Boolean)
    .join(" • ");
}

    case prismaPkg.CustodyEventType.UPLOAD_COMPLETED: {
      const itemCount =
        typeof obj.itemCount === "number" && Number.isFinite(obj.itemCount)
          ? obj.itemCount
          : null;
      const sizeBytes = normalizePublicPayloadValue(obj.sizeBytes);
      return [
        getCompletedEvidenceLabel(itemCount),
        itemCount != null ? `Items: ${itemCount}` : null,
        sizeBytes ? `Size: ${sizeBytes} bytes` : null,
      ]
        .filter(Boolean)
        .join(" • ");
    }

    case prismaPkg.CustodyEventType.SIGNATURE_APPLIED: {
      const signingKeyId = normalizePublicPayloadValue(obj.signingKeyId);
      const signingKeyVersion = normalizePublicPayloadValue(
        obj.signingKeyVersion
      );
      const tsaStatus = normalizePublicPayloadValue(obj.tsaStatus);
      const tsaProvider = normalizePublicPayloadValue(obj.tsaProvider);
      return [
        "Cryptographic signature applied",
        signingKeyId ? `Key: ${signingKeyId}` : null,
        signingKeyVersion ? `Version: ${signingKeyVersion}` : null,
        tsaStatus ? `Timestamp: ${tsaStatus}` : null,
        tsaProvider ? `TSA: ${tsaProvider}` : null,
      ]
        .filter(Boolean)
        .join(" • ");
    }

    // AUD-14 / AUD-15 (2026-10-20): one reading of a TSA event (shared
    // tsaProofStatusOfCustodyPayload) — never the raw stored status word, and
    // a provider outage is never "Timestamp failed".
    case prismaPkg.CustodyEventType.TIMESTAMP_APPLIED:
    case prismaPkg.CustodyEventType.TIMESTAMP_FAILED: {
      const tsaProvider = normalizePublicPayloadValue(obj.tsaProvider);
      return [
        TSA_CUSTODY_EVENT_HEADLINE[tsaProofStatusOfCustodyPayload(obj as Record<string, unknown>, String(eventType))],
        tsaProvider ? `TSA: ${tsaProvider}` : null,
      ]
        .filter(Boolean)
        .join(" • ");
    }

    case prismaPkg.CustodyEventType.OTS_APPLIED: {
      // ONE wording authority for OTS custody events (shared
      // otsCustodyEventLines): the state and verification the worker recorded
      // in the event, never stronger. An event that recorded ANCHORED without
      // an independent chain verification reads as an attestation recorded.
      return otsCustodyEventLines({
        ...obj,
        calendar: normalizePublicPayloadValue(obj.calendar) ?? normalizePublicPayloadValue(obj.otsCalendar),
        bitcoinTxid: normalizePublicPayloadValue(obj.bitcoinTxid) ?? normalizePublicPayloadValue(obj.otsBitcoinTxid),
      }).join(" • ");
    }

    case prismaPkg.CustodyEventType.OTS_FAILED: {
      const otsStateRaw = normalizePublicPayloadValue(obj.otsState);
      const otsStatus = otsStateRaw ? OTS_STATE_WORDS[parseOtsState(otsStateRaw)] : null;
      // ET-OTS-04 — the bounded label, never the stored text (historical rows
      // carry raw `ots stamp` command output with server paths).
      const code = boundedOtsFailureCode(
        normalizePublicPayloadValue(obj.otsFailureReason) ??
          normalizePublicPayloadValue(obj.failureReason),
      );

      return [
                "OpenTimestamps failed",
        otsStatus ? `Status: ${otsStatus}` : null,
        code ? `Reason: ${OTS_FAILURE_LABELS[code] ?? OTS_FAILURE_LABELS.OTS_PROCESSING_FAILED}` : null,
      ]
        .filter(Boolean)
        .join(" • ");
    }

    case prismaPkg.CustodyEventType.REPORT_GENERATED: {
      const reportVersion = normalizePublicPayloadValue(obj.reportVersion);
      const anchorMode = normalizePublicPayloadValue(obj.anchorMode);
      const anchorHash = normalizePublicPayloadValue(obj.anchorHash);
      return [
        reportVersion
          ? `Verification report generated • Version: ${reportVersion}`
          : "Verification report generated.",
        anchorMode ? `Anchor Mode: ${anchorMode}` : null,
anchorHash ? `Anchor: ${anchorHash}` : null,
      ]
        .filter(Boolean)
        .join(" • ");
    }

    case prismaPkg.CustodyEventType.VERIFICATION_PACKAGE_GENERATED: {
      const version = normalizePublicPayloadValue(obj.version);
      const packageType = normalizePublicPayloadValue(obj.packageType);
      return [
        "Verification package generated",
        version ? `Version: ${version}` : null,
        packageType ? `Type: ${packageType}` : null,
      ]
        .filter(Boolean)
        .join(" • ");
    }

    case prismaPkg.CustodyEventType.VERIFICATION_PACKAGE_DOWNLOADED: {
      const version = normalizePublicPayloadValue(obj.version);
      return version
        ? `Verification package download recorded • Version: ${version}`
        : "Verification package download recorded.";
    }

    // A link was handed out. The chain states that, never that a file moved.
    case prismaPkg.CustodyEventType.DOWNLOAD_AUTHORIZED: {
      const subject =
        obj.artifact === "report"
          ? "Report"
          : obj.artifact === "verification_package"
            ? "Verification package"
            : obj.artifact === "original"
              ? "Original file"
              : "File";
      const version = normalizePublicPayloadValue(obj.reportVersion ?? obj.version);
      return version ? `${subject} download link issued • Version: ${version}` : `${subject} download link issued.`;
    }

    case prismaPkg.CustodyEventType.TECHNICAL_VERIFICATION_CHECKED: {
      const source = normalizePublicPayloadValue(obj.source);
      const overallIntegrity = normalizePublicPayloadValue(obj.overallIntegrity);
      return [
        "Technical verification checked",
        source ? `Source: ${source}` : null,
        overallIntegrity ? `Overall integrity: ${overallIntegrity}` : null,
      ]
        .filter(Boolean)
        .join(" • ");
    }

    case prismaPkg.CustodyEventType.REVIEW_READY: {
      const reviewerSummaryVersion = normalizePublicPayloadValue(
        obj.reviewerSummaryVersion
      );
      return [
        "Evidence marked review ready",
        reviewerSummaryVersion
          ? `Reviewer summary version: ${reviewerSummaryVersion}`
          : null,
      ]
        .filter(Boolean)
        .join(" • ");
    }

    case prismaPkg.CustodyEventType.IDENTITY_SNAPSHOT_RECORDED: {
      // ET-INT-12 — on an intake record the snapshot's account is the link's
      // CREATOR; it is never presented as the submitter's identity.
      if (context?.isIntake) {
        return `Identity snapshot recorded • Submitted by: ${INTAKE_SUBMITTED_BY_LABEL}`;
      }
      // PRO-O1C-01 (RG-18) — attribution (identity level, sign-in provider) is
      // shown only when the public-verify identity exposure allows it, the same
      // rule the page's identity rows follow; otherwise the bare label.
      if (!getPublicVerifyIdentityExposure().exposeAttribution) {
        return "Identity snapshot recorded";
      }
      const identityLevel = normalizePublicPayloadValue(
        obj.identityLevelSnapshot
      );
      const authProvider = normalizePublicPayloadValue(
        obj.submittedByAuthProvider
      );
      // (2026-10-18) No email, masked or not, ever leaves a public custody
      // summary: the allowlist is the identity level and the sign-in provider.
      return [
        "Identity snapshot recorded",
        identityLevel ? `Identity: ${identityLevel}` : null,
        authProvider ? `Provider: ${authProvider}` : null,
      ]
        .filter(Boolean)
        .join(" • ");
    }

    case prismaPkg.CustodyEventType.ANCHOR_PUBLISHED: {
      const provider = normalizePublicPayloadValue(obj.provider);
      const transactionId = normalizePublicPayloadValue(obj.transactionId);
      return [
        "OpenTimestamps Bitcoin anchoring recorded",
        provider ? `Provider: ${provider}` : null,
        transactionId ? `Tx: ${transactionId}` : null,
      ]
        .filter(Boolean)
        .join(" • ");
    }
    

    case prismaPkg.CustodyEventType.ANCHOR_FAILED: {
      // Stored failure text is unbounded (it may quote a service response):
      // the public summary names the provider only.
      const provider = normalizePublicPayloadValue(obj.provider);
      return [
        "OpenTimestamps Bitcoin anchoring failed",
        provider ? `Provider: ${provider}` : null,
      ]
        .filter(Boolean)
        .join(" • ");
    }

    case prismaPkg.CustodyEventType.REPORT_DOWNLOADED: {
      const reportVersion = normalizePublicPayloadValue(obj.reportVersion);
      return reportVersion
        ? `Report download recorded • Version: ${reportVersion}`
        : "Report download recorded.";
    }

    case prismaPkg.CustodyEventType.VERIFY_VIEWED:
      return "Public verification page viewed.";

    case prismaPkg.CustodyEventType.EVIDENCE_VIEWED:
      return "Protected evidence file accessed.";

    case prismaPkg.CustodyEventType.EVIDENCE_LOCKED:
      // ET-CUS-08: finalization's retention lock is not the operational lock.
      return obj.retentionApplied === true ? "Retention protection applied." : "Evidence record locked.";

    case prismaPkg.CustodyEventType.EVIDENCE_UNLOCKED:
      return "Evidence record unlocked.";

    case prismaPkg.CustodyEventType.RETENTION_AUTO_EXTENDED:
      return "Retention period extended by policy.";

    case prismaPkg.CustodyEventType.EVIDENCE_ARCHIVED:
      return "Evidence record archived.";

    case prismaPkg.CustodyEventType.EVIDENCE_RESTORED:
      return "Evidence record restored.";

    case prismaPkg.CustodyEventType.EVIDENCE_DELETE_RESTORED:
      return "Evidence deletion was reversed and the record was restored.";

    case prismaPkg.CustodyEventType.EVIDENCE_DELETE_SCHEDULED:
      return "Evidence record scheduled for deletion.";

    case prismaPkg.CustodyEventType.EVIDENCE_DELETED:
      return "Evidence record deleted.";

    case prismaPkg.CustodyEventType.EVIDENCE_COMPLETED:
  return "Evidence record completed.";  

    case prismaPkg.CustodyEventType.EVIDENCE_CLAIMED:
      return "Guest evidence ownership claimed.";

    // ET-CUS-01 — the anonymous Verify answer is an ALLOW-LIST. Legal-hold
    // events say only that a legal restriction changed: never the hold title,
    // the internal release note, the reason, or who acted.
    case prismaPkg.CustodyEventType.LEGAL_HOLD_PLACED:
    case prismaPkg.CustodyEventType.CASE_LEGAL_HOLD_APPLIED:
      return "A legal restriction was applied to this record.";
    case prismaPkg.CustodyEventType.LEGAL_HOLD_RELEASED:
    case prismaPkg.CustodyEventType.CASE_LEGAL_HOLD_RELEASED:
      return "A legal restriction on this record was released.";

    default:
      // Every other event type is summarised by its public label only. Raw
      // payload fields — internal notes, titles, reasons, actor and object ids
      // — are never printed to an anonymous viewer, whatever the event type.
      return null;
  }
}

function toSafeEvidence(e: SelectedEvidence): SafeEvidence {
  const safeOtsAnchoring = resolveRecordOtsAnchoring(e);
  return {
    id: e.id,
    verificationAccessState: (e as { verificationAccessState?: string | null }).verificationAccessState ?? null,
    title: resolveEvidenceTitle(e.title),
    ownerUserId: e.ownerUserId,
    originalFileName: e.originalFileName ?? null,
    tsaStatus: presentedTsaStatus(e),
    tsaProvider: e.tsaProvider ?? null,
    tsaSerialNumber: e.tsaSerialNumber ?? null,
    tsaGenTimeUtc: e.tsaGenTimeUtc ? e.tsaGenTimeUtc.toISOString() : null,
    tsaMessageImprint: e.tsaMessageImprint ?? null,
    tsaHashAlgorithm: e.tsaHashAlgorithm ?? null,
    tsaFailureReason: e.tsaFailureReason ?? null,

    otsProofBase64: e.otsProofBase64 ?? null,
    otsHash: e.otsHash ?? null,
    otsStatus: e.otsStatus ?? null,
    otsCalendar: e.otsCalendar ?? null,
    // (2026-10-13) A Bitcoin txid / anchor time only from the stored proof
    // itself (resolveRecordOtsAnchoring) — never a stored column read alone.
    otsBitcoinTxid: safeOtsAnchoring.state === "ANCHORED" ? safeOtsAnchoring.bitcoinTxid : null,
    otsAnchoredAtUtc: safeOtsAnchoring.state === "ANCHORED" ? safeOtsAnchoring.anchoredAtUtc : null,
    otsUpgradedAtUtc: e.otsUpgradedAtUtc
      ? e.otsUpgradedAtUtc.toISOString()
      : null,
    otsFailureReason: boundedOtsFailureCode(e.otsFailureReason),
    // THE canonical OpenTimestamps reading (state + independent chain
    // verification) every client renders; `otsStatus` above is the stored
    // label, kept for compatibility and never a claim on its own.
    otsAnchoring: toOtsAnchoringView(safeOtsAnchoring),
    displayFileName: e.displayFileName ?? null,
    organizationId: e.organizationId ?? null,
    type: e.type,
    internalNotes: e.internalNotes ?? null,
    intakePlanJson: e.intakePlanJson ?? null,
    status: e.status,
    verificationStatus: e.verificationStatus ?? null,
    captureMethod: e.captureMethod ?? null,
    acquisition: resolveEvidenceAcquisition(e),
    identityLevelSnapshot: e.identityLevelSnapshot ?? null,
    // PRO-E2-02 / DEC-14 — an external submitter's address is masked for every reader.
    submittedByEmail: projectSubmitterEmail(e.submittedByEmail, e),
    submittedByAuthProvider: e.submittedByAuthProvider ?? null,
    submittedByUserId: e.submittedByUserId ?? null,
    createdByUserId: e.createdByUserId ?? null,
    uploadedByUserId: e.uploadedByUserId ?? null,
    lastAccessedByUserId: e.lastAccessedByUserId ?? null,
    lastAccessedAtUtc: e.lastAccessedAtUtc
      ? e.lastAccessedAtUtc.toISOString()
      : null,
    workspaceNameSnapshot: e.workspaceNameSnapshot ?? null,
    organizationNameSnapshot: e.organizationNameSnapshot ?? null,
    organizationVerifiedSnapshot: e.organizationVerifiedSnapshot ?? null,
    recordedIntegrityVerifiedAtUtc: e.recordedIntegrityVerifiedAtUtc
      ? e.recordedIntegrityVerifiedAtUtc.toISOString()
      : null,
    lastVerifiedAtUtc: e.lastVerifiedAtUtc
      ? e.lastVerifiedAtUtc.toISOString()
      : null,
    lastVerifiedSource: e.lastVerifiedSource ?? null,
    verificationPackageGeneratedAtUtc: e.verificationPackageGeneratedAtUtc
      ? e.verificationPackageGeneratedAtUtc.toISOString()
      : null,
    verificationPackageVersion: e.verificationPackageVersion ?? null,
    verificationDisclosureMode: e.verificationDisclosureMode ?? null,
    latestReportVersion: e.latestReportVersion ?? null,
    reviewReadyAtUtc: e.reviewReadyAtUtc
      ? e.reviewReadyAtUtc.toISOString()
      : null,
    reviewerSummaryVersion: e.reviewerSummaryVersion ?? null,
    createdAt: e.createdAt.toISOString(),
    uploadedAtUtc: e.uploadedAtUtc ? e.uploadedAtUtc.toISOString() : null,
    signedAtUtc: e.signedAtUtc ? e.signedAtUtc.toISOString() : null,
    capturedAtUtc: e.capturedAtUtc ? e.capturedAtUtc.toISOString() : null,
    reportGeneratedAtUtc: e.reportGeneratedAtUtc
      ? e.reportGeneratedAtUtc.toISOString()
      : null,
    deviceTimeIso: e.deviceTimeIso ?? null,
    lat: decimalToNumber(e.lat),
    lng: decimalToNumber(e.lng),
    accuracyMeters: decimalToNumber(e.accuracyMeters),
    mimeType: e.mimeType ?? null,
    // PRO-C1-12 / DEC-14 (matrix review NEW-RG-25-4) — the bucket and object
    // key are storage internals, never DTO fields: not projected here, as the
    // parts route already does not (`withoutStorageCoordinates`).
    storageRegion: e.storageRegion ?? null,
    storageObjectLockMode: e.storageObjectLockMode ?? null,
    storageObjectLockRetainUntilUtc: e.storageObjectLockRetainUntilUtc
      ? e.storageObjectLockRetainUntilUtc.toISOString()
      : null,
    storageObjectLockLegalHoldStatus:
      e.storageObjectLockLegalHoldStatus ?? null,
    sizeBytes: bigintToString(e.sizeBytes),
    fileSha256: e.fileSha256 ?? null,
    fingerprintHash: e.fingerprintHash ?? null,
    signatureBase64: e.signatureBase64 ?? null,
    signingKeyId: e.signingKeyId ?? null,
    signingKeyVersion: e.signingKeyVersion ?? null,
    deletedByUserId: e.deletedByUserId ?? null,
    lockedAt: e.lockedAt ? e.lockedAt.toISOString() : null,
    lockedByUserId: e.lockedByUserId ?? null,
    archivedAt: e.archivedAt ? e.archivedAt.toISOString() : null,
    caseId: primaryCaseIdOf(e),
    teamId: e.teamId ?? null,
    deletedAt: e.deletedAt ? e.deletedAt.toISOString() : null,
    deletedAtUtc: e.deletedAtUtc ? e.deletedAtUtc.toISOString() : null,
    deleteScheduledForUtc: e.deleteScheduledForUtc
      ? e.deleteScheduledForUtc.toISOString()
      : null,
    retentionUntilUtc: e.retentionUntilUtc
      ? e.retentionUntilUtc.toISOString()
      : null,
  };
}

/**
 * 2026-10-29 (wire contract D) — the USER item count and the technical stored
 * part count. A continuous screen recording is ONE item however many segments
 * it was stored as; a CAPTURE_MANIFEST part is never an item. `storedPartCount`
 * is every part row (technical sections and digest labels only).
 */
async function getEvidenceItemCounts(
  evidenceId: string,
): Promise<{ itemCount: number; storedPartCount: number; originalPartCount: number }> {
  const [evidence, parts] = await Promise.all([
    prisma.evidence.findUnique({ where: { id: evidenceId }, select: { acquisitionMode: true } }),
    prisma.evidencePart.findMany({
      where: { evidenceId },
      select: { partIndex: true, artifactClass: true },
    }),
  ]);
  const projection = projectEvidenceArtifacts({
    acquisitionMode: evidence?.acquisitionMode ?? null,
    parts,
  });
  return {
    itemCount: projection.counts.userItems > 0 ? projection.counts.userItems : 1,
    storedPartCount: projection.technical.storedPartCount,
    originalPartCount: projection.technical.originalPartCount,
  };
}

async function getEvidenceItemCount(evidenceId: string): Promise<number> {
  return (await getEvidenceItemCounts(evidenceId)).itemCount;
}

/**
 * Contract A — a continuous screen recording's statement, from the validated
 * manifest facts in custody, in THE shared wording; null for any other record.
 */
function continuousRecordingTextOf(
  acquisitionMode: string | null | undefined,
  custody: ReadonlyArray<{ eventType?: unknown; payload?: unknown }>,
) {
  const facts = continuousRecordingFactsFromCustody(custody);
  const text = continuousRecordingAcquisitionText({
    acquisitionMode,
    layout: facts?.layout ?? null,
    audioTracks: facts?.audioTracks ?? null,
  });
  return text
    ? {
        layout: text.layout,
        statement: text.statement,
        observedByProovra: text.observedByProovra,
        audioStatement: text.audioStatement,
      }
    : null;
}

/**
 * The wire shape of the projection: user items by part index (never a file
 * name — the content items already carry what the surface may show) and the
 * technical counts. Derived rows are not projected here.
 */
function toPublicArtifactProjection(
  a: EvidenceArtifactProjection,
  recording: ReturnType<typeof continuousRecordingTextOf> = null,
  audioNotRecorded: ReadonlyArray<{ partIndex: number; statement: string }> | null = null,
) {
  return {
    // Contract A — a continuous recording's layout/audio statement (shared wording).
    recording,
    // B4-F-206 (free audit 0ea0) — F-P1-09 per file: a video whose capture
    // client recorded no audio says so (by part index; the generic wording).
    ...(audioNotRecorded ? { audioNotRecorded } : {}),
    userItems: a.userItems.map((item) => ({
      kind: item.kind,
      label: item.kind === "recording" ? item.label : null,
      partIndexes: item.partIndexes,
      primaryPartIndex: item.primaryPartIndex,
      layout: item.layout,
    })),
    technical: {
      originalPartCount: a.technical.originalPartCount,
      captureRecordCount: a.technical.captureRecordCount,
      storedPartCount: a.technical.storedPartCount,
      captureRecordPartIndexes: a.technical.captureRecordPartIndexes,
    },
    counts: a.counts,
  };
}

/**
 * B4-F-206 (free audit 0ea0) — public Verify's per-file "no audio" statements:
 * ORIGINAL parts whose client signals carry `audioNotCapturedReason`, by part
 * index, in the GENERIC wording (minimal disclosure: nothing about the
 * capturing device's permissions; the report and the owner's record page name
 * the reason).
 */
function publicAudioNotRecordedOf(
  parts: ReadonlyArray<{ partIndex: number; clientSignals?: unknown; artifactClass?: string | null }>,
): Array<{ partIndex: number; statement: string }> {
  const out: Array<{ partIndex: number; statement: string }> = [];
  for (const part of parts) {
    if (part.artifactClass === "CAPTURE_MANIFEST") continue;
    const statement = partAudioNotRecordedStatement(part.clientSignals);
    if (statement) out.push({ partIndex: part.partIndex, statement });
  }
  return out.sort((x, y) => x.partIndex - y.partIndex);
}

/** AUD-014 — the retention authority's platform policy: COMPLIANCE Object Lock configured. */
function platformCompliancePolicyConfigured(): boolean {
  const policy = objectLockPolicyFromEnv();
  return policy.enabled && policy.mode === "COMPLIANCE";
}

/**
 * AUD-014 — the summary's verification state and `verified`, from THE
 * canonical classifier. `verified` is never set any other way.
 */
function storageVerificationOf(input: StorageProtectionVerificationInput) {
  const v = resolveStorageProtectionVerification({
    ...input,
    platformCompliancePolicyConfigured: platformCompliancePolicyConfigured(),
  });
  return { verification: v.state, verified: v.verified };
}

async function getStorageProtectionSummary(
  bucket: string | null | undefined,
  key: string | null | undefined,
  snapshot?: {
    storageRegion?: string | null;
    storageObjectLockMode?: string | null;
    storageObjectLockRetainUntilUtc?: Date | string | null;
    storageObjectLockLegalHoldStatus?: string | null;
  },
  /**
   * AUD-014 — `observe`: read the stored object (its pinned version) even
   * when a sealing snapshot exists. Only that read can confirm the lock; the
   * trust surfaces (owner review workspace, public Verify) ask for it. A
   * failed read falls back to the RECORDED snapshot, never to "verified".
   */
  options?: { observe?: boolean; versionId?: string | null },
): Promise<StorageProtectionSummary> {
  const snapshotMode =
    typeof snapshot?.storageObjectLockMode === "string"
      ? snapshot.storageObjectLockMode
      : null;

  const snapshotRetainUntil =
    snapshot?.storageObjectLockRetainUntilUtc instanceof Date
      ? snapshot.storageObjectLockRetainUntilUtc.toISOString()
      : typeof snapshot?.storageObjectLockRetainUntilUtc === "string"
        ? snapshot.storageObjectLockRetainUntilUtc
        : null;

  const snapshotLegalHold =
    typeof snapshot?.storageObjectLockLegalHoldStatus === "string"
      ? snapshot.storageObjectLockLegalHoldStatus
      : null;

  const snapshotRegion =
    typeof snapshot?.storageRegion === "string" && snapshot.storageRegion.trim()
      ? snapshot.storageRegion.trim()
      : process.env.S3_REGION?.trim() || null;

  const hasSnapshot = Boolean(snapshotMode || snapshotRetainUntil || snapshotLegalHold);
  const recordedSummary = (readFailed: boolean): StorageProtectionSummary => ({
    ...retentionState(snapshotMode, snapshotRetainUntil),
    mode: snapshotMode,
    retainUntil: snapshotRetainUntil,
    legalHold: snapshotLegalHold,
    region: snapshotRegion,
    ...storageVerificationOf({
      mode: snapshotMode,
      retainUntil: snapshotRetainUntil,
      legalHold: snapshotLegalHold,
      source: "RECORDED",
      readFailed,
    }),
    source: "RECORDED",
    protection: classifyStorageProtection({
      mode: snapshotMode,
      retainUntil: snapshotRetainUntil,
      legalHold: snapshotLegalHold,
    }),
    ...(readFailed ? { readFailed: true } : {}),
  });

  if (hasSnapshot && !(options?.observe && bucket && key)) {
    // ET-PKG-06 — the row's snapshot is what was RECORDED at sealing; it is
    // not a check of the stored object (verified: false), and it protects
    // only until its retain-until date.
    return recordedSummary(false);
  }

  if (!bucket || !key) return null;

  try {
    const meta = await headObject({ bucket, key, versionId: options?.versionId ?? null });
    const mode = meta.objectLockMode ? String(meta.objectLockMode) : null;
    const retainUntil =
      meta.objectLockRetainUntilDate instanceof Date
        ? meta.objectLockRetainUntilDate.toISOString()
        : null;
    const legalHold = meta.objectLockLegalHoldStatus
      ? String(meta.objectLockLegalHoldStatus)
      : null;
    return {
      ...retentionState(mode, retainUntil),
      mode,
      retainUntil,
      legalHold,
      region: process.env.S3_REGION?.trim() || null,
      ...storageVerificationOf({ mode, retainUntil, legalHold, source: "OBSERVED" }),
      source: "OBSERVED",
      protection: classifyStorageProtection({ mode, retainUntil, legalHold }),
    };
  } catch {
    // AUD-014 — a failed read never confirms anything: the recorded snapshot
    // stands as RECORDED (not verified), or nothing is known.
    if (hasSnapshot) return recordedSummary(true);
    return {
      immutable: false,
      mode: null,
      retainUntil: null,
      legalHold: null,
      region: process.env.S3_REGION?.trim() || null,
      ...storageVerificationOf({ source: "OBSERVED", readFailed: true }),
      source: "OBSERVED",
      expired: false,
      // The read failed: nothing is known about the lock, which is not the
      // same as knowing there is none.
      readFailed: true,
      protection: "UNCONFIRMED",
    };
  }
}

function getStorageProtectionSummaryFromSnapshot(snapshot: {
  storageRegion?: string | null;
  storageObjectLockMode?: string | null;
  storageObjectLockRetainUntilUtc?: Date | string | null;
  storageObjectLockLegalHoldStatus?: string | null;
}): StorageProtectionSummary {
  const mode = snapshot.storageObjectLockMode ?? null;

  const retainUntil =
    snapshot.storageObjectLockRetainUntilUtc instanceof Date
      ? snapshot.storageObjectLockRetainUntilUtc.toISOString()
      : snapshot.storageObjectLockRetainUntilUtc ?? null;

  const legalHold = snapshot.storageObjectLockLegalHoldStatus ?? null;
  const region = snapshot.storageRegion ?? process.env.S3_REGION?.trim() ?? null;

  if (!mode && !retainUntil && !legalHold) return null;

  // ET-PKG-06 — a snapshot is RECORDED, never a verification of the object.
  return {
    ...retentionState(mode, retainUntil),
    mode,
    retainUntil,
    legalHold,
    region,
    ...storageVerificationOf({ mode, retainUntil, legalHold, source: "RECORDED" }),
    source: "RECORDED",
    protection: classifyStorageProtection({ mode, retainUntil, legalHold }),
  };
}

async function assertCaseAccess(userId: string, caseId: string) {
  // ET-SEC-31 — ONE answer for a case the caller may not open: the same 404
  // as a missing case (a 403 confirmed that the id exists). And the ONE
  // case-access rule (ET-SEC-04, Invariant D): current workspace authority
  // first; a case ownership or a CaseAccess row only narrows it and never
  // stands in for membership, as this copy let them.
  const access = await resolveCaseRecordAccess({ userId, caseId });
  if (access.allowed) return;
  const err: Error & { statusCode?: number } = new Error("Case not found");
  err.statusCode = 404;
  throw err;
}

/**
 * EVID-009 — THE WORKSPACE A LIBRARY READ IS ABOUT.
 *
 * The library, its summary and everything built on them are about the workspace
 * on screen, so a record from another tenant is not mixed in under this one's
 * name. An explicit `?teamId=` names it; otherwise the client's workspace header
 * does. A read of one Case follows that Case, wherever the operator is.
 *
 * A client that names nothing keeps the aggregate across every workspace it may
 * reach. A named workspace outside the caller's reach is refused, as a 404, and
 * Personal includes its legacy unbound rows, through the one scope authority.
 */
async function libraryWorkspaceScope(
  req: FastifyRequest,
  memberTeamIds: readonly string[],
  caseId: string | null | undefined,
): Promise<{ refused: true } | { refused: false; where: Prisma.EvidenceWhereInput | null }> {
  const explicit = (req.query as Record<string, unknown>).teamId;
  const named =
    typeof explicit === "string" ? explicit : caseId ? null : readWorkspaceHeader(req);
  if (!named) return { refused: false, where: null };
  if (!memberTeamIds.includes(named)) return { refused: true };
  return {
    refused: false,
    where: await workspaceEvidenceWhere(named, prisma as never),
  };
}

async function getAccessibleEvidenceContext(userId: string) {
  // ONE SCOPE (members audit ACC-03). Which workspaces: the canonical
  // accessible-workspace authority. Which records inside them: the
  // restricted-case rule, inherited by Evidence (record-reach.ts). The old
  // "cases I own / was granted" arms carried no membership condition, so a
  // former member kept listing those records.
  const memberTeamIds = await accessibleWorkspaceIdsFor(userId);
  return { memberTeamIds };
}

/**
 * The workspaces in which this caller may MATCH on an intake link's raw
 * recipient contact.
 *
 * The Evidence list spans every workspace the caller belongs to, and the
 * disclosure answer is per workspace: an admin in one and a viewer in another
 * is ordinary. Resolving it once per workspace keeps the search box from
 * becoming an oracle in the workspace where they are a viewer, without
 * refusing the search they are entitled to run in the one where they are not.
 *
 * Skipped entirely when there is no search term — there is nothing to match,
 * and this would otherwise be an authorization round-trip per list request.
 */
async function resolveRecipientContactSearchScope(
  req: FastifyRequest,
  memberTeamIds: string[],
  search: string | null,
): Promise<string[]> {
  if (!search || memberTeamIds.length === 0) return [];
  const decisions = await Promise.all(
    memberTeamIds.map(async (teamId) => ({
      teamId,
      disclosure: await resolveRecipientContactDisclosure(req, { teamId }),
    })),
  );
  return decisions
    .filter((d) => d.disclosure === "REVEALED")
    .map((d) => d.teamId);
}

/**
 * EVID-017: these two ran in the browser over the loaded page, so a filter could
 * show an empty page while later pages held matches, and the summary ignored
 * them. They read the same columns the list item is projected from.
 */
function buildEvidenceListReviewFilter(
  review: EvidenceListQuery["review"],
): Prisma.EvidenceWhereInput | null {
  if (review === "review-ready") return { reviewReadyAtUtc: { not: null } };
  if (review === "review-required") return { verificationStatus: "REVIEW_REQUIRED" };
  if (review === "verification-failed") return { verificationStatus: "FAILED" };
  return null;
}

/** `classifyStorageProtection` as a query: retention in force, or a legal hold. */
function buildEvidenceListRetentionFilter(
  retention: EvidenceListQuery["retention"],
): Prisma.EvidenceWhereInput | null {
  if (retention === "all") return null;
  const protectedWhere: Prisma.EvidenceWhereInput = {
    OR: [
      { storageObjectLockLegalHoldStatus: { equals: "ON", mode: "insensitive" } },
      {
        storageObjectLockMode: { in: ["COMPLIANCE", "GOVERNANCE", "compliance", "governance"] },
        storageObjectLockRetainUntilUtc: { gt: new Date() },
      },
    ],
  };
  if (retention === "protected") return protectedWhere;
  // Spelled out, not NOT(protected): every column here is nullable, and NOT over
  // a NULL comparison drops exactly the records with no lock at all.
  return {
    AND: [
      {
        OR: [
          { storageObjectLockLegalHoldStatus: null },
          { NOT: { storageObjectLockLegalHoldStatus: { equals: "ON", mode: "insensitive" } } },
        ],
      },
      {
        OR: [
          { storageObjectLockMode: null },
          { storageObjectLockRetainUntilUtc: null },
          { storageObjectLockMode: { notIn: ["COMPLIANCE", "GOVERNANCE", "compliance", "governance"] } },
          { storageObjectLockRetainUntilUtc: { lte: new Date() } },
        ],
      },
    ],
  };
}

function buildEvidenceListBaseWhere(params: {
  query: EvidenceListQuery;
  userId: string;
  memberTeamIds: string[];
  /**
   * The workspaces in which this caller may MATCH on the raw recipient
   * contact of an intake link. Empty (the default) means none, so a caller
   * that does not resolve the decision cannot use the search box to ask
   * whether an address exists here.
   */
  recipientContactTeamIds?: string[];
  /**
   * The caller's reach with the restricted-case narrowing already resolved
   * (`resolvedEvidenceReachWhere`). The same records as `evidenceReachWhere`;
   * the whole-workspace reads pass it so the database is not asked once per row.
   */
  reachWhere?: Prisma.EvidenceWhereInput;
}): Prisma.EvidenceWhereInput {
  const { query } = params;

  // EVIDENCE LIFECYCLE CONVERGENCE (2026-08-24) — the scopes are selected by
  // `lifecycle_state`, the authority, and no longer by the presence of a
  // timestamp. The two disagreed in both directions: a record the governance
  // orchestrator had flipped to ARCHIVED without stamping `archived_at` stayed
  // in Active, and a DESTROYED tombstone (which carries `deleted_at` from its
  // time in the trash) was listed as an ordinary trashed record a user could
  // try to restore.
  //
  // DESTROYED is excluded from EVERY regular scope, including Trash. A
  // tombstone is governance material, not a recoverable item, and it belongs on
  // the governance surfaces that ask for it by name.
  //
  // LEGACY LIFECYCLE RECONCILIATION (2026-10-15) — Active is the canonical
  // working set (`workingEvidenceWhere`): an active lifecycle AND no deletion
  // marker in EITHER column (legacy `deleted_at`, canonical `deleted_at_utc`),
  // no archive marker, not destroyed. A legacy row still ACTIVE but carrying
  // `deleted_at` was deleted by its owner and is not library content; with
  // `uncommittedFilter` below this is exactly the ACTIVE population class
  // Home and usage count.
  const archivedFilter: Prisma.EvidenceWhereInput =
    query.scope === "archived"
      ? { lifecycleState: "ARCHIVED" }
      : query.scope === "active" || query.scope === "locked"
        ? workingEvidenceWhere()
        : {};

  const deletedFilter: Prisma.EvidenceWhereInput =
    query.scope === "trash"
      ? { lifecycleState: "TRASHED" }
      : { lifecycleState: { not: "DESTROYED" }, deletedAt: null, deletedAtUtc: null };

  const lockedFilter: Prisma.EvidenceWhereInput =
    query.scope === "locked"
      ? { lockedAt: { not: null } }
      : query.scope === "active" || query.scope === "archived"
        ? { lockedAt: null }
        : {};

  // ONE SCOPE (members audit ACC-01 / ACC-03): the caller's reach — workspace
  // membership through the canonical authority, narrowed by restricted cases
  // — and, for a case-filtered read, that case's links INSIDE that reach. The
  // case filter used to stand alone, trusting the caller's earlier check.
  const accessFilter: Prisma.EvidenceWhereInput = {
    AND: [
      params.reachWhere ?? evidenceReachWhere(params.userId, params.memberTeamIds),
      ...(query.caseId ? [{ caseLinks: { some: { caseId: query.caseId } } }] : []),
    ],
  };

  const searchFilter = buildEvidenceListSearchFilter(query.search, {
    matchRecipientContact: (params.recipientContactTeamIds ?? []).length > 0,
    revealedTeamIds: params.recipientContactTeamIds ?? [],
  });
  const statusFilter = query.status ? ({ status: query.status } satisfies Prisma.EvidenceWhereInput) : null;
  const typeFilter = buildEvidenceListTypeFilter(query.type);
  const caseAssignmentFilter = buildEvidenceListCaseAssignmentFilter(query.caseAssignment);
  const reportReadyFilter = buildEvidenceListReportReadyFilter(query.reportReady);
  // Phase HOME-PROOF / HOME-CLOSURE — trust signal filters wire
  // directly to existing Evidence columns. Each filter is opt-in and
  // accepts a list (collapsed to `equals` if length === 1) so the
  // SQL stays index-friendly for the common single-value case.
  const inOrEq = <T extends string>(values: T[] | null): T | { in: T[] } | null => {
    if (!values || values.length === 0) return null;
    if (values.length === 1) return values[0]!;
    return { in: values };
  };
  const tsaFilter = inOrEq(query.tsaStatus);
  const otsFilter = inOrEq(query.otsStatus);
  const disclosureFilter = inOrEq(query.verificationDisclosure);
  const verificationStatusFilter = inOrEq(query.verificationStatus);
  const acquisitionFilter = buildEvidenceListAcquisitionFilter(query.acquisition);
  const reviewFilter = buildEvidenceListReviewFilter(query.review);
  const retentionFilter = buildEvidenceListRetentionFilter(query.retention);

  /**
   * NEVER-COMMITTED RECORDS ARE NOT LIBRARY CONTENT.
   *
   * `CREATED` / `UPLOADING` mean a record has been RESERVED but no content has
   * been committed to it — the capture session that owns it has not completed.
   * Both capture paths reserve before any bytes exist (mobile UC-0's
   * `direct-sessions/:id/evidence`, web's `POST /v1/evidence`), so an abandoned
   * capture produced a row that was indistinguishable from real evidence in the
   * Active scope on BOTH platforms. That is how "record audio → Discard → the
   * evidence is still there" was possible.
   *
   * The scope filters above select on lifecycle, lock and deletion, and never
   * on `status`, so nothing else excluded these. A caller that genuinely wants
   * in-flight records asks for them by name (`?status=CREATED`), and the
   * explicit `statusFilter` below then overrides this default.
   *
   * This is the invariant, not the cleanup: `discardDirectCaptureSession` also
   * releases the reservation and records EVIDENCE_DELETED on the custody chain,
   * so the row is genuinely terminal rather than merely hidden.
   */
  const uncommittedFilter: Prisma.EvidenceWhereInput | null = query.status
    ? null
    : {
        status: {
          notIn: [prismaPkg.EvidenceStatus.CREATED, prismaPkg.EvidenceStatus.UPLOADING],
        },
      };

  return {
    AND: [
      accessFilter,
      archivedFilter,
      deletedFilter,
      lockedFilter,
      ...(uncommittedFilter ? [uncommittedFilter] : []),
      ...(searchFilter ? [searchFilter] : []),
      ...(statusFilter ? [statusFilter] : []),
      ...(typeFilter ? [typeFilter] : []),
      ...(caseAssignmentFilter ? [caseAssignmentFilter] : []),
      ...(reportReadyFilter ? [reportReadyFilter] : []),
      ...(tsaFilter !== null ? [{ tsaStatus: tsaFilter } satisfies Prisma.EvidenceWhereInput] : []),
      ...(otsFilter !== null ? [{ otsStatus: otsFilter } satisfies Prisma.EvidenceWhereInput] : []),
      ...(disclosureFilter !== null
        ? [{ verificationDisclosureMode: disclosureFilter } satisfies Prisma.EvidenceWhereInput]
        : []),
      ...(verificationStatusFilter !== null
        ? [{ verificationStatus: verificationStatusFilter } satisfies Prisma.EvidenceWhereInput]
        : []),
      ...(acquisitionFilter ? [acquisitionFilter] : []),
      ...(reviewFilter ? [reviewFilter] : []),
      ...(retentionFilter ? [retentionFilter] : []),
    ],
  };
}

/**
 * UC-0 — the acquisition filter, expressed ONLY over the acquisition
 * authority column. Category → modes comes from the shared vocabulary so the
 * library filter and the resolver cannot disagree.
 */
function buildEvidenceListAcquisitionFilter(
  categories: EvidenceListQuery["acquisition"],
): Prisma.EvidenceWhereInput | null {
  if (!categories || categories.length === 0) return null;
  const modes = new Set<string>();
  let includeNotRecorded = false;
  for (const category of categories) {
    for (const mode of acquisitionModesForCategory(category)) {
      if (mode === "LEGACY_NOT_RECORDED") includeNotRecorded = true;
      else modes.add(mode);
    }
  }
  const arms: Prisma.EvidenceWhereInput[] = [];
  if (modes.size > 0) arms.push({ acquisitionMode: { in: [...modes] } });
  if (includeNotRecorded) arms.push({ acquisitionMode: null });
  return arms.length === 1 ? arms[0]! : { OR: arms };
}

function buildEvidenceListSearchFilter(
  search: string | null,
  options: { matchRecipientContact: boolean; revealedTeamIds?: string[] } = {
    matchRecipientContact: false,
  },
): Prisma.EvidenceWhereInput | null {
  if (!search) return null;

  /*
   * THE RECORD'S OWN IDENTIFIER.
   *
   * A full UUID was already accepted. The SHORT reference was not — and the
   * short reference is the one a person actually has, because it is what
   * Operations prints: "RFC3161 timestamp missing for record 76b5d6ac". They
   * read it off the screen, typed it in, and got nothing.
   *
   * Both forms now resolve through the one parser, which turns the reference
   * into a closed id interval rather than a substring match — see
   * `evidence-record-ref` for why that distinction is load-bearing.
   */
  const idNeedle = parseEvidenceIdNeedle(search);
  const idArms: Prisma.EvidenceWhereInput[] =
    idNeedle === null
      ? []
      : idNeedle.kind === "uuid"
        ? [{ id: idNeedle.id }]
        : [{ id: { gte: idNeedle.gte, lte: idNeedle.lte } }];

  return {
    OR: [
      ...idArms,
      { title: { contains: search, mode: "insensitive" } },
      { displayFileName: { contains: search, mode: "insensitive" } },
      { originalFileName: { contains: search, mode: "insensitive" } },
      /*
       * EXTERNAL INTAKE IDENTITY — Customer ID, recipient name, and (for a
       * caller allowed to see them) the recipient's address and number.
       *
       * The arms come from the one module every search surface shares, so a
       * phone number typed with spaces resolves here exactly as it does on
       * the intake-links screen. The workspace predicate is applied by the
       * caller and is never optional, so an identifier from one workspace can
       * never surface a record in another.
       *
       * MATCHING IS NOT DISCLOSURE: nothing here puts a contact detail into
       * the response. It decides which rows come back, and what those rows
       * then show is the disclosure policy's business, not this filter's.
       */
      ...evidenceIntakeIdentityArms(search, options),
    ],
  };
}

function buildEvidenceListTypeFilter(
  type: string | null
): Prisma.EvidenceWhereInput | null {
  if (!type || type === "all") return null;

  switch (type) {
    case "photo":
    case "image":
      return {
        OR: [{ type: prismaPkg.EvidenceType.PHOTO }, { mimeType: { startsWith: "image/" } }],
      };
    case "video":
      return {
        OR: [{ type: prismaPkg.EvidenceType.VIDEO }, { mimeType: { startsWith: "video/" } }],
      };
    case "audio":
      return {
        OR: [{ type: prismaPkg.EvidenceType.AUDIO }, { mimeType: { startsWith: "audio/" } }],
      };
    case "document":
      return {
        OR: [
          { type: prismaPkg.EvidenceType.DOCUMENT },
          { mimeType: "application/pdf" },
          { mimeType: { startsWith: "text/" } },
          { mimeType: { contains: "json" } },
          { mimeType: { contains: "xml" } },
        ],
      };
    case "multipart":
      return {
        parts: {
          some: {
            partIndex: { gte: 1 },
          },
        },
      };
    case "other":
      return {
        AND: [
          { type: { notIn: [prismaPkg.EvidenceType.PHOTO, prismaPkg.EvidenceType.VIDEO, prismaPkg.EvidenceType.AUDIO] } },
          {
            NOT: {
              OR: [
                { mimeType: { startsWith: "image/" } },
                { mimeType: { startsWith: "video/" } },
                { mimeType: { startsWith: "audio/" } },
                { mimeType: "application/pdf" },
                { mimeType: { startsWith: "text/" } },
                { mimeType: { contains: "json" } },
                { mimeType: { contains: "xml" } },
              ],
            },
          },
        ],
      };
    // NOTE: bare "photo" is handled by the broader PHOTO-or-image/* branch
    // above; only the natural-language alias lands here.
    case "photo evidence":
      return { type: prismaPkg.EvidenceType.PHOTO };
    default: {
      const enumCandidate = type.toUpperCase();
      if (enumCandidate in prismaPkg.EvidenceType) {
        return { type: enumCandidate as prismaPkg.EvidenceType };
      }
      return null;
    }
  }
}

function buildEvidenceListCaseAssignmentFilter(
  caseAssignment: EvidenceListQuery["caseAssignment"]
): Prisma.EvidenceWhereInput | null {
  if (caseAssignment === "assigned") return { caseLinks: { some: {} } };
  if (caseAssignment === "unassigned") return { caseLinks: { none: {} } };
  return null;
}

function buildEvidenceListReportReadyFilter(
  reportReady: EvidenceListQuery["reportReady"]
): Prisma.EvidenceWhereInput | null {
  if (reportReady === "ready") {
    // Use actual Report relation existence — not the denormalized
    // latestReportVersion / reportGeneratedAtUtc proxy fields.
    return { reports: { some: {} } };
  }

  if (reportReady === "missing") {
    // Use actual Report relation absence — consistent with the relation-based
    // REPORTS_READY_PREDICATE used by the library-summary endpoint.
    return { reports: { none: {} } };
  }

  return null;
}

function buildEvidenceListCursorFilter(
  cursor: EvidenceListCursorPayload | null,
  sort: EvidenceListSort
): Prisma.EvidenceWhereInput | null {
  if (!cursor) return null;

  const createdAt = new Date(cursor.createdAt);
  if (Number.isNaN(createdAt.getTime())) {
    return null;
  }

  const direction = sort === "oldest" ? "asc" : "desc";

  if (direction === "asc") {
    return {
      OR: [
        { createdAt: { gt: createdAt } },
        {
          createdAt,
          id: { gt: cursor.id },
        },
      ],
    };
  }

  return {
    OR: [
      { createdAt: { lt: createdAt } },
      {
        createdAt,
        id: { lt: cursor.id },
      },
    ],
  };
}

function getEvidenceListOrderBy(
  sort: EvidenceListSort
): Prisma.EvidenceOrderByWithRelationInput[] {
  const createdDirection: Prisma.SortOrder = sort === "oldest" ? "asc" : "desc";

  return [{ createdAt: createdDirection }, { id: createdDirection }];
}

function mapEvidenceListItem(item: SelectedEvidenceListItem) {
  // Wire contract D — `_count.parts` counts ORIGINAL parts only (see
  // EVIDENCE_LIST_SELECT); a continuous screen recording is one item.
  const itemCount = countEvidenceUserItems({
    acquisitionMode: item.acquisitionMode ?? null,
    originalPartCount: item._count.parts,
  });
  const storage = getStorageProtectionSummaryFromSnapshot({
    storageRegion: item.storageRegion,
    storageObjectLockMode: item.storageObjectLockMode,
    storageObjectLockRetainUntilUtc: item.storageObjectLockRetainUntilUtc,
    storageObjectLockLegalHoldStatus: item.storageObjectLockLegalHoldStatus,
  });

  return {
    id: item.id,
    title: resolveEvidenceTitle(item.title),
    displayTitle: privateIntakeRecordTitle(item),
    type: item.type,
    mimeType: item.mimeType ?? null,
    primaryKind: detectEvidenceAssetKind(item.mimeType ?? null),
    previewable: isPreviewableEvidenceKind(detectEvidenceAssetKind(item.mimeType ?? null)),
    status: item.status,
    statusLabel: mapRecordStatusLabel(item.status),
    verificationStatus: item.verificationStatus,
    verificationStatusLabel: mapVerificationStatusLabel(item.verificationStatus),
    captureMethod: item.captureMethod,
    captureMethodLabel: mapAcquisitionLabel(item),
    acquisition: (() => {
      const a = resolveEvidenceAcquisition(item);
      return { mode: a.mode, category: a.category, label: a.label, recorded: a.recorded };
    })(),
    identityLevel: item.identityLevelSnapshot,
    identityLevelLabel: mapIdentityLevelLabel(item.identityLevelSnapshot),
    // PRO-E2-02 / DEC-14 — masked on the list, bulk rows and CSV too.
    submittedByEmail: projectSubmitterEmail(item.submittedByEmail, item),
    latestReportVersion: item.latestReportVersion,
    reportReady: deriveCanonicalArtifactAvailability({
      latestReportVersion: item.latestReportVersion,
      reportGeneratedAtUtc: item.reportGeneratedAtUtc,
    }).reportReady,
    originalFileName: item.originalFileName ?? null,
    displayFileName: item.displayFileName ?? null,
    reviewReadyAtUtc: item.reviewReadyAtUtc ? item.reviewReadyAtUtc.toISOString() : null,
    createdAt: item.createdAt.toISOString(),
    // EVIDENCE LIFECYCLE CONVERGENCE (2026-08-24) — the SAME projection the
    // detail response carries, so a row and the page it opens can never
    // describe the record differently. The list variant resolves the hold from
    // the Object Lock column rather than the union evaluator (50 rows cannot
    // afford 50 hold lookups); that is a display hint and the write path
    // re-resolves it properly, so the worst case is an action offered and then
    // refused, never an action taken that should not have been.
    [EVIDENCE_LIFECYCLE_RESPONSE_FIELD]: projectEvidenceLifecycleSync({
      id: item.id,
      lifecycleState: item.lifecycleState ?? null,
      archivedAt: item.archivedAt ?? null,
      deletedAt: item.deletedAt ?? null,
      destroyedAtUtc: item.destroyedAtUtc ?? null,
      lockedAt: item.lockedAt ?? null,
      deleteScheduledForUtc: item.deleteScheduledForUtc ?? null,
      storageObjectLockMode: item.storageObjectLockMode ?? null,
      storageObjectLockRetainUntilUtc:
        item.storageObjectLockRetainUntilUtc ?? null,
      storageObjectLockLegalHoldStatus:
        item.storageObjectLockLegalHoldStatus ?? null,
      retentionUntilUtc: item.retentionUntilUtc ?? null,
    }),
    archivedAt: item.archivedAt ? item.archivedAt.toISOString() : null,
    deletedAt: item.deletedAt ? item.deletedAt.toISOString() : null,
    deleteScheduledForUtc: item.deleteScheduledForUtc
      ? item.deleteScheduledForUtc.toISOString()
      : null,
    caseId: primaryCaseIdOf(item),
    teamId: item.teamId,
    ownerUserId: item.ownerUserId,
    itemCount,
    storage,
    reviewWorkflow: item.reviewWorkflow
      ? {
          status: item.reviewWorkflow.status,
          priority: item.reviewWorkflow.priority,
          dueAt: item.reviewWorkflow.dueAt
            ? item.reviewWorkflow.dueAt.toISOString()
            : null,
          assignedTo: item.reviewWorkflow.assignedTo
            ? {
                id: item.reviewWorkflow.assignedTo.id,
                email: item.reviewWorkflow.assignedTo.email ?? null,
                displayName: item.reviewWorkflow.assignedTo.displayName ?? null,
              }
            : null,
        }
      : null,
    displaySubtitle: buildEvidenceSubtitle({
      itemCount,
      status: item.status,
      createdAt: item.createdAt,
    }),
  };
}

/**
 * THE ONE ARTIFACT-DOWNLOAD GATE.
 *
 * ===========================================================================
 * RELIABILITY CLOSURE (2026-09-09)
 * ===========================================================================
 * The `/report/latest` and `/verification-package` routes each carried their
 * own copy of this sequence, and the historical-version routes added below
 * needed the same one. Three copies of an authorization chain is three places
 * for it to drift, and the requirement on the new routes — that they be NO
 * WEAKER than `/latest` — is only provable if they are literally the same code.
 *
 * THE SEQUENCE, and why each step is here:
 *
 *   1. READ ACCESS. `getEvidenceWithReadAccess` resolves ownership, case-linked
 *      access and ACTIVE workspace membership, and answers 404 for every denial
 *      class — missing, cross-tenant, inactive membership — so none of them can
 *      be told apart by an outsider probing ids.
 *
 *   2. WORKSPACE GOVERNANCE. `enforceSensitiveAction` applies the role
 *      permission (`evidence.download_report` / `evidence.download_package`),
 *      the workspace policy and, with `consultTemplatePolicy`, the workflow
 *      template's export overlay — which may only tighten an allowed decision.
 *      A governance lookup that FAILS answers 503, not 200: the export is
 *      blocked rather than leaked.
 *
 *   3. PACKAGE PUBLISH GATE (packages only). The Phase 4A VERIFICATION policy
 *      kind, distinct from step 2's role-and-retention gate.
 *
 *   4. EXPORT ELIGIBILITY. Legal hold — direct or on any linked case — and the
 *      lifecycle states that forbid export. This is the step that makes a held
 *      record's history exactly as unreachable as its latest version, which is
 *      the existing product decision and is NOT changed here.
 *
 * COMMERCIAL STATE IS DELIBERATELY ABSENT, and its absence is the point.
 * Downloading an artifact that EXISTS is not a commercial question: a
 * credit-funded record sits on the FREE plan by design, and a customer who
 * downgraded still owns every version they generated. This gate asks who you
 * are and what governance says — never what you currently pay.
 *
 * Every denial writes the same `EXPORT_BLOCKED_BY_POLICY` custody event the
 * per-route copies wrote, so the forensic trail is unchanged.
 */
type ArtifactDownloadGateResult =
  | { allowed: true; teamId: string | null }
  | { allowed: false; reply: unknown; teamId: string | null };

/**
 * May a record VIEW include presigned ORIGINAL urls for this signed-in viewer
 * (2026-09-29, audit M2)? THE download gate with kind "original", as a view:
 * the caller already authorized the read, and a refusal writes no custody
 * event because nothing was attempted.
 */
async function originalReleaseForViewer(evidenceId: string, userId: string, req: FastifyRequest): Promise<boolean> {
  const decision = await evaluateArtifactDownload({
    evidenceId,
    actorUserId: userId,
    kind: "original",
    readAccess: async () => undefined,
    recordDenial: false,
    // IDENT-019 — a quarantined session still sees the record, without
    // presigned original URLs.
    session: { req },
  });
  return decision.allowed;
}

async function assertArtifactDownloadAllowed(
  req: FastifyRequest,
  reply: FastifyReply,
  input: {
    evidenceId: string;
    actorUserId: string;
    kind: "report" | "package" | "package_external" | "original";
  },
): Promise<ArtifactDownloadGateResult> {
  // The decision lives in the shared gate (artifact-download-gate.service.ts)
  // so the case export applies exactly the same rules. This adapter only
  // writes the HTTP answer.
  const decision = await evaluateArtifactDownload({
    ...input,
    ip: req.ip,
    userAgent: typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"] : null,
    readAccess: getEvidenceWithReadAccess,
    // IDENT-019 — a quarantined session is refused the release (the gate asks
    // the quarantine authority after every policy check).
    session: { req },
  });
  if (decision.allowed) return decision;
  return {
    allowed: false,
    teamId: decision.teamId,
    reply: reply.code(decision.statusCode).send(decision.body),
  };
}

/**
 * A reader may look and may not write (EVID-010, EVID-R05). Comments, legal
 * notes and annotations asked only for read access, on any lifecycle state, so
 * a VIEWER could write and a DESTROYED tombstone accepted content. Same rule for
 * a demoted author editing their own note: authorship is not a permission.
 *
 * A reader of the record gets 403 (D5); anyone else the usual concealed 404.
 */
async function getEvidenceForCollaborativeWrite(
  userId: string,
  evidenceId: string,
): Promise<SelectedEvidence> {
  const access = await resolveEvidenceOperationAccess({
    userId,
    evidenceId,
    permission: "evidence.update_metadata",
  });
  if (!access.allowed) {
    const err: Error & { statusCode?: number } = new Error(
      access.visibility === "FORBIDDEN" ? "Forbidden" : "Evidence not found",
    );
    err.statusCode = access.visibility === "FORBIDDEN" ? 403 : 404;
    throw err;
  }
  const evidence = await getEvidenceWithRecordAccess(userId, evidenceId, "evidence.update_metadata");
  await assertEvidenceOpenForWrites(evidenceId, "This record is no longer open for notes.");
  return evidence;
}

/**
 * PRO-E2-05 (WS-ENT) — THE lifecycle predicate for metadata writes on a record,
 * extracted from the collaborative-write gate (EVID-010) so every sibling write
 * asks it: a record in Trash, pending destruction or destroyed (or soft-deleted)
 * takes no new relationship, reviewer-workflow change, label or AI run.
 * Asked after access is proven, so a refusal reveals nothing a reader could not
 * already see. 409 EVIDENCE_NOT_WRITABLE.
 */
async function assertEvidenceOpenForWrites(
  evidenceId: string,
  message = "This record is in Trash or no longer exists, so it cannot be changed.",
): Promise<void> {
  const state = await prisma.evidence.findUnique({
    where: { id: evidenceId },
    select: { lifecycleState: true, deletedAt: true },
  });
  if (
    state?.deletedAt ||
    (state?.lifecycleState && ["TRASHED", "DESTROYED", "PENDING_DESTRUCTION"].includes(state.lifecycleState))
  ) {
    const err: Error & { statusCode?: number; code?: string } = new Error(message);
    err.statusCode = 409;
    err.code = "EVIDENCE_NOT_WRITABLE";
    throw err;
  }
}

/**
 * The same answer as a write, for a reader's screen. The list routes return it so
 * the panels show write controls only to someone the write would accept: the rule
 * stays here, and a client cannot drift from it.
 */
async function canWriteCollaborativeContent(userId: string, evidenceId: string): Promise<boolean> {
  try {
    await getEvidenceForCollaborativeWrite(userId, evidenceId);
    return true;
  } catch (err) {
    const status = (err as { statusCode?: number }).statusCode;
    if (status === 403 || status === 404 || status === 409) return false;
    throw err;
  }
}

async function getEvidenceWithReadAccess(
  userId: string,
  evidenceId: string
): Promise<SelectedEvidence> {
  // ET-SEC-03 / ET-SEC-04 / ET-SEC-05 (Invariant D) — the read gate is the
  // canonical per-record engine with the read capability. Creator identity,
  // case ownership and CaseAccess rows no longer stand in for CURRENT
  // authority (ACTIVE membership, role, access expiry, organization
  // lifecycle); personal-scope records keep the personal-owner rule. Every
  // denial is the same anti-enumeration 404.
  return getEvidenceWithRecordAccess(userId, evidenceId, "evidence.read");
}

/**
 * PHASE 1 AUTHORIZATION CLOSURE (2026-07-21) — canonical per-record loader.
 *
 * Replaces `getEvidenceWithOwnerAccess` on every route that can target
 * Workspace-bound Evidence: personal-scope evidence (teamId null) keeps the
 * Personal-owner rule; workspace-bound evidence requires ACTIVE membership +
 * Organization lifecycle + the OPERATION-SPECIFIC capability against the
 * PERSISTED evidence.teamId (creator identity grants nothing). Every denial
 * class — missing record, cross-tenant record, inactive membership, missing
 * capability — throws the SAME 404 "Evidence not found" so the existing
 * route catch blocks emit one indistinguishable public response
 * (anti-enumeration); the internal reason stays in the audit trail written
 * by the canonical engine.
 */
/**
 * T-119 — the body of a refused record action: the message, plus (for a typed
 * 403 on a readable record) the code and reason, flat and nested so both the
 * legacy readers and the web's ApiError path see them.
 */
function recordRefusalBody(err: unknown, message: string): Record<string, unknown> {
  const e = err as { publicCode?: string; publicReason?: string } | null;
  if (!e || typeof e.publicCode !== "string") return { message };
  return {
    message,
    code: e.publicCode,
    error: { code: e.publicCode, message, details: { reason: e.publicReason ?? e.publicCode } },
  };
}

async function getEvidenceWithRecordAccess(
  userId: string,
  evidenceId: string,
  permission: EvidenceRecordPermission,
): Promise<SelectedEvidence> {
  const access = await resolveEvidenceRecordAccess({
    userId,
    evidenceId,
    permission,
  });
  if (!access.allowed) {
    // T-119 — the anti-enumeration 404 is for callers who cannot see the
    // record; a reader lacking this permission gets a typed 403.
    const refusal = await evidenceRecordRefusal({ userId, evidenceId, permission, denial: access.internalReason });
    if (refusal.statusCode === 403) {
      const err: Error & { statusCode?: number; publicCode?: string; publicReason?: string } = new Error(
        refusal.code === "session_quarantined"
          ? "This session cannot make changes right now. Sign in again to continue."
          : "Your role in this workspace does not allow this action on the record. Ask a workspace owner or admin.",
      );
      err.statusCode = 403;
      err.publicCode = refusal.code;
      err.publicReason = refusal.reason;
      throw err;
    }
    const err: Error & { statusCode?: number } = new Error(
      "Evidence not found",
    );
    err.statusCode = 404;
    throw err;
  }
  const evidence = await prisma.evidence.findUnique({
    where: { id: evidenceId },
    select: SAFE_EVIDENCE_SELECT,
  });
  if (!evidence) {
    const err: Error & { statusCode?: number } = new Error(
      "Evidence not found",
    );
    err.statusCode = 404;
    throw err;
  }
  return evidence;
}

// `getEvidenceWithOwnerAccess` (owner-identity-only gate) was removed in the
// PHASE 1 final classification pass — every former caller now routes through
// `getEvidenceWithRecordAccess` above (canonical membership + lifecycle +
// capability for workspace-bound evidence; owner rule for personal-scope).

async function getTeamMembershipRole(teamId: string, userId: string) {
  const membership = await prisma.teamMember.findUnique({
    where: { teamId_userId: { teamId, userId } },
    select: { role: true, status: true },
  });

  // P0 remediation (2026-07-21) — ACTIVE-only membership authorizes.
  return membership?.status === "ACTIVE" ? membership.role : null;
}

async function canManageEvidenceCollaborativeContent(
  userId: string,
  evidence: SelectedEvidence
) {
  // ET-SEC-05 — creator identity is provenance, not perpetual authorization.
  // Personal scope: the owner. Workspace scope: CURRENT authority first (the
  // canonical engine); only then do creator or OWNER/ADMIN role apply.
  if (!evidence.teamId) {
    return evidence.ownerUserId === userId;
  }
  const access = await resolveEvidenceRecordAccess({
    userId,
    evidenceId: evidence.id,
    permission: "evidence.update_metadata",
  });
  if (!access.allowed) {
    return false;
  }
  if (evidence.ownerUserId === userId) {
    return true;
  }

  const role = await getTeamMembershipRole(evidence.teamId, userId);
  return role === prismaPkg.TeamRole.OWNER || role === prismaPkg.TeamRole.ADMIN;
}

// Phase G4.5 — `assertSavedViewAccess` and `mapEvidenceSavedView`
// moved to `evidence.saved-views.routes.ts` alongside the route
// handlers that used them.

function normalizeUserHeader(req: FastifyRequest) {
  const userAgent = req.headers["user-agent"];
  return Array.isArray(userAgent) ? userAgent[0] ?? null : userAgent ?? null;
}

/**
 * PRO-E2-06 — THE REVIEWER AUDIT, AS THIS VIEWER MAY SEE IT. The trail keeps
 * the facts the record's own reads withhold, so it follows the same rules:
 *   - EVID-011: a PRIVILEGED legal note is read by its author and managers,
 *     never by every reader. Its events are not listed to anyone else, and
 *     every LEGAL_NOTE_* event's metadata (which carries the note type) is
 *     withheld from non-managers.
 *   - EVID-003: a related record closed to the viewer is not named: an id of a
 *     record a restricted case closes to them is removed from the metadata.
 */
async function projectReviewerAuditForViewer<
  T extends { eventType: string; metadata: unknown; actorUserId?: string | null },
>(
  events: T[],
  ctx: { evidenceId: string; teamId: string | null; viewerUserId: string },
  seesPrivileged: boolean,
): Promise<T[]> {
  const privilegedIds = seesPrivileged
    ? new Set<string>()
    : new Set(
        (
          await prisma.evidenceLegalNote.findMany({
            where: { evidenceId: ctx.evidenceId, noteType: "PRIVILEGED" },
            select: { id: true },
          })
        ).map((n) => n.id),
      );
  const hidden = ctx.teamId ? new Set((await hiddenRecordIdsInWorkspace(ctx.teamId, ctx.viewerUserId)).evidenceIds) : new Set<string>();
  const out: T[] = [];
  for (const event of events) {
    const meta =
      event.metadata && typeof event.metadata === "object" && !Array.isArray(event.metadata)
        ? (event.metadata as Record<string, unknown>)
        : null;
    if (event.eventType.startsWith("LEGAL_NOTE_") && !seesPrivileged) {
      const noteId = typeof meta?.legalNoteId === "string" ? meta.legalNoteId : null;
      if (noteId && privilegedIds.has(noteId)) continue;
      out.push({ ...event, metadata: null });
      continue;
    }
    if (meta && hidden.size > 0) {
      const kept = Object.fromEntries(
        Object.entries(meta).filter(([, v]) => !(typeof v === "string" && hidden.has(v))),
      );
      out.push({ ...event, metadata: kept });
      continue;
    }
    out.push(event);
  }
  return out;
}

/**
 * PRO-R2-07 — reviewer notes written by /v1/reviewer-ops/workspace/:id/notes
 * are stored as `{"v":1,"type","body"}`; every comment reader shows the text
 * (and the type, additively), never the raw envelope.
 */
function decodeReviewerNoteEnvelope(stored: string): { body: string; type: string | null } {
  if (!stored.trim().startsWith("{")) return { body: stored, type: null };
  try {
    const parsed = JSON.parse(stored) as { v?: number; type?: unknown; body?: unknown };
    if (parsed && parsed.v === 1 && typeof parsed.type === "string" && typeof parsed.body === "string") {
      return { body: parsed.body, type: parsed.type };
    }
  } catch {
    /* plain text */
  }
  return { body: stored, type: null };
}

function mapCollaborativeAuthor(user: { id: string; displayName: string | null; email: string | null }) {
  return {
    id: user.id,
    displayName: user.displayName ?? null,
    email: user.email ?? null,
  };
}

/**
 * EVID-013: titles are user-controlled, and a spreadsheet runs a cell starting
 * with = + - @, tab or carriage return as a formula. The apostrophe makes it
 * text; the value is otherwise unchanged. A leading space is a separate trick
 * spreadsheets also accept, so it is stripped from the test, not the cell.
 */
function neutraliseCsvFormula(text: string): string {
  return /^[\s]*[=+\-@\t\r]/.test(text) ? `'${text}` : text;
}

function escapeCsvCell(value: string | null | undefined) {
  const text = neutraliseCsvFormula(String(value ?? ""));
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, "\"\"")}"`;
  }
  return text;
}

function buildMetadataCsv(
  items: Array<{
    id: string;
    title: string;
    status: string;
    verificationStatus: string | null;
    type: string;
    mimeType: string | null;
    caseId: string | null;
    createdAt: string;
    archivedAt: string | null;
    deletedAt: string | null;
    latestReportVersion: number | null;
  }>
) {
  const rows = [
    [
      "Evidence ID",
      "Title",
      "Status",
      "Verification Status",
      "Type",
      "MIME Type",
      "Case ID",
      "Created At UTC",
      "Archived At UTC",
      "Deleted At UTC",
      "Report Version",
    ],
    ...items.map((item) => [
      item.id,
      item.title,
      item.status,
      item.verificationStatus ?? "",
      item.type,
      item.mimeType ?? "",
      item.caseId ?? "",
      item.createdAt,
      item.archivedAt ?? "",
      item.deletedAt ?? "",
      item.latestReportVersion ? String(item.latestReportVersion) : "",
    ]),
  ];

  return rows.map((row) => row.map((cell) => escapeCsvCell(cell)).join(",")).join("\n");
}

function must(name: string): string {
  const v = process.env[name];
  if (!v || !v.trim()) throw new Error(`${name} is not set`);
  return v.trim();
}

/**
 * Library scopes.
 *
 * `trash` is the canonical name. `deleted` is a WIRE ALIAS retained for
 * clients that shipped before the convergence (the mobile app's Deleted tab,
 * saved views persisted with the old value) and is normalised to `trash`
 * immediately on parse — it never reaches a query builder, a projection or a
 * label. It is an alias, not a second scope: there is no filter, no response
 * field and no user-visible string in which the two behave differently.
 *
 * The rename is not cosmetic. "Deleted" described an operation the scope never
 * performed: every record in it is fully retained, physically present in
 * storage, and restorable by its owner.
 */
const EVIDENCE_LIST_SCOPE_WIRE_ALIASES: Record<string, string> = {
  deleted: "trash",
};

const EvidenceListScopeSchema = z.enum([
  "active",
  "archived",
  "trash",
  "locked",
  "all",
]);

const EvidenceListLimitSchema = z.coerce.number().int().min(1).max(100).default(50);
const EvidenceListCaseAssignmentSchema = z.enum(["all", "assigned", "unassigned"]);
const EvidenceListSortSchema = z.enum(["newest", "oldest", "priority"]);

type EvidenceListSort = z.infer<typeof EvidenceListSortSchema>;

type EvidenceListCursorPayload = {
  createdAt: string;
  id: string;
};

type EvidenceListQuery = {
  caseId: string | null;
  scope: z.infer<typeof EvidenceListScopeSchema>;
  limit: number;
  cursor: EvidenceListCursorPayload | null;
  search: string | null;
  status: prismaPkg.EvidenceStatus | null;
  type: string | null;
  caseAssignment: z.infer<typeof EvidenceListCaseAssignmentSchema>;
  reportReady: "all" | "ready" | "missing";
  /**
   * Phase HOME-PROOF / HOME-CLOSURE — Trust signal filters. Allow Home
   * priority widgets to deep-link to filtered Evidence views (e.g.
   * "show only records where TSA timestamping failed"). Each accepts
   * EITHER a single value or a comma-separated list (`FAILED` or
   * `FAILED,REJECTED,ERROR`) so a destination's record count can
   * exactly match the source bucket count on Home (the trust-summary
   * buckets accept multiple raw status values per bucket — see
   * trust-summary.service.ts:tsaBucket/otsBucket).
   *
   * tsaStatus / otsStatus are plain VARCHAR columns (not enums) in
   * the Prisma schema; verificationStatus is a typed enum. The disclosure
   * filter reads the canonical page's policy (VERIFICATION_ONLY /
   * CONTENT_PREVIEW) — the retired publication state is never read.
   */
  tsaStatus: string[] | null;
  otsStatus: string[] | null;
  verificationDisclosure: Array<(typeof VERIFICATION_DISCLOSURE_MODES)[number]> | null;
  verificationStatus: prismaPkg.VerificationStatus[] | null;
  /**
   * UC-0 — acquisition categories (UPLOAD, SECURE_INTAKE, MOBILE_APP,
   * NOT_RECORDED), comma-separated. Filters on the acquisition authority;
   * NOT_RECORDED matches records whose acquisition was never recorded.
   */
  acquisition: Array<(typeof EVIDENCE_ACQUISITION_CATEGORIES)[number]> | null;
  review: "all" | "review-ready" | "review-required" | "verification-failed";
  retention: "all" | "protected" | "unprotected";
  sort: EvidenceListSort;
};

const EVIDENCE_LIST_SELECT = {
  id: true,
  title: true,
  // Read only for the private intake display projection; not returned raw.
  intakeCustomerId: true,
  type: true,
  mimeType: true,
  originalFileName: true,
  displayFileName: true,
  status: true,
  verificationStatus: true,
  captureMethod: true,
  acquisitionMode: true,
  acquisitionModeSource: true,
  identityLevelSnapshot: true,
  submittedByEmail: true,
  latestReportVersion: true,
  reportGeneratedAtUtc: true,
  reviewReadyAtUtc: true,
  // EVIDENCE LIFECYCLE CONVERGENCE (2026-08-24) — the columns the canonical
  // authority reads. Selected together because the projection is only correct
  // when it sees all of them: a state pointer without its retention bounds
  // produces a confident wrong answer.
  lifecycleState: true,
  destroyedAtUtc: true,
  lockedAt: true,
  retentionUntilUtc: true,
  createdAt: true,
  archivedAt: true,
  deletedAt: true,
  deleteScheduledForUtc: true,
  caseLinks: {
    orderBy: { linkedAtUtc: "asc" },
    select: { caseId: true },
    take: 1,
  },
  teamId: true,
  ownerUserId: true,
  storageBucket: true,
  storageKey: true,
  storageRegion: true,
  storageObjectLockMode: true,
  storageObjectLockRetainUntilUtc: true,
  storageObjectLockLegalHoldStatus: true,
  reviewWorkflow: {
    select: {
      status: true,
      priority: true,
      dueAt: true,
      assignedTo: {
        select: {
          id: true,
          email: true,
          displayName: true,
        },
      },
    },
  },
} as const;

type SelectedEvidenceListRow = prismaPkg.Prisma.EvidenceGetPayload<{
  select: typeof EVIDENCE_LIST_SELECT;
}>;
/** Wire contract D — `_count.parts` is the ORIGINAL parts only: a capture record is never an item. */
type SelectedEvidenceListItem = SelectedEvidenceListRow & { _count: { parts: number } };

/**
 * The ORIGINAL part count for the rows actually returned (capacity, 2026-11-03).
 *
 * This was `_count` inside the list select, which Prisma compiles to a join on
 * a GROUP BY over the WHOLE evidence_parts table: a sequential scan of every
 * part in the database (2.6 million on the capacity fixture, 1.8 s with temp
 * files) to count the parts of fifty records, on every page, search and filter,
 * and on every single-record bulk action. One grouped count over the page's ids
 * gives the same numbers.
 */
async function withOriginalPartCounts<T extends { id: string }>(
  rows: readonly T[],
): Promise<Array<T & { _count: { parts: number } }>> {
  if (rows.length === 0) return [];
  const counts = await prisma.evidencePart.groupBy({
    by: ["evidenceId"],
    where: { evidenceId: { in: rows.map((r) => r.id) }, artifactClass: "ORIGINAL" },
    _count: { _all: true },
  });
  const byId = new Map(counts.map((c) => [c.evidenceId, c._count._all]));
  return rows.map((r) => ({ ...r, _count: { parts: byId.get(r.id) ?? 0 } }));
}

async function withOriginalPartCount<T extends { id: string }>(row: T): Promise<T & { _count: { parts: number } }> {
  return (await withOriginalPartCounts([row]))[0]!;
}

function toJsonSafe<T>(value: T): T {
  return JSON.parse(
    JSON.stringify(value, (_k, v) => (typeof v === "bigint" ? v.toString() : v))
  );
}

function encodeEvidenceListCursor(value: EvidenceListCursorPayload): string {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

function decodeEvidenceListCursor(value: string | null | undefined): EvidenceListCursorPayload | null {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) return null;

  try {
    const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as {
      createdAt?: unknown;
      id?: unknown;
    };

    if (typeof parsed.createdAt !== "string" || typeof parsed.id !== "string") {
      return null;
    }

    const createdAt = new Date(parsed.createdAt);
    if (Number.isNaN(createdAt.getTime())) {
      return null;
    }

    if (!z.string().uuid().safeParse(parsed.id).success) {
      return null;
    }

    return {
      createdAt: createdAt.toISOString(),
      id: parsed.id,
    };
  } catch {
    return null;
  }
}

function parseEvidenceStatusFilter(
  value: string | null | undefined
): prismaPkg.EvidenceStatus | null {
  const raw = typeof value === "string" ? value.trim().toUpperCase() : "";
  if (!raw) return null;
  return EvidenceStatus && raw in EvidenceStatus
    ? (raw as prismaPkg.EvidenceStatus)
    : null;
}

function normalizeEvidenceListTypeFilter(value: string | null | undefined): string | null {
  const raw = typeof value === "string" ? value.trim().toLowerCase() : "";
  return raw || null;
}

function parseEvidenceListQuery(query: Record<string, unknown>): EvidenceListQuery {
  const caseId =
    typeof query.caseId === "string" && query.caseId.trim()
      ? z.string().uuid().parse(query.caseId)
      : null;

  const rawScope =
    typeof query.scope === "string" && query.scope.trim().length > 0
      ? query.scope.trim().toLowerCase()
      : query.includeDeleted === "true"
        ? "trash"
        : query.includeArchived === "true"
          ? "all"
          : "active";
  const scope = EvidenceListScopeSchema.parse(
    EVIDENCE_LIST_SCOPE_WIRE_ALIASES[rawScope] ?? rawScope,
  );

  const limit = EvidenceListLimitSchema.parse(query.limit ?? undefined);
  const cursor = decodeEvidenceListCursor(
    typeof query.cursor === "string" ? query.cursor : null
  );

  if (typeof query.cursor === "string" && query.cursor.trim() && !cursor) {
    const err: Error & { statusCode?: number } = new Error("Invalid evidence list cursor");
    err.statusCode = 400;
    throw err;
  }

  const search =
    typeof query.search === "string" && query.search.trim().length > 0
      ? query.search.trim().slice(0, 160)
      : null;

  const statusRaw =
    typeof query.status === "string" && query.status.trim().length > 0
      ? query.status
      : null;
  const status = parseEvidenceStatusFilter(statusRaw);

  if (statusRaw && !status) {
    const err: Error & { statusCode?: number } = new Error("Invalid evidence status filter");
    err.statusCode = 400;
    throw err;
  }

  const type = normalizeEvidenceListTypeFilter(
    typeof query.type === "string" ? query.type : null
  );

  const caseAssignment =
    typeof query.caseAssignment === "string" && query.caseAssignment.trim().length > 0
      ? EvidenceListCaseAssignmentSchema.parse(query.caseAssignment.trim().toLowerCase())
      : "all";

  const reportReadyRaw =
    typeof query.reportReady === "string" && query.reportReady.trim().length > 0
      ? query.reportReady.trim().toLowerCase()
      : "all";

  if (!["all", "ready", "missing"].includes(reportReadyRaw)) {
    const err: Error & { statusCode?: number } = new Error("Invalid report readiness filter");
    err.statusCode = 400;
    throw err;
  }

  const sort =
    typeof query.sort === "string" && query.sort.trim().length > 0
      ? EvidenceListSortSchema.parse(query.sort.trim().toLowerCase())
      : "newest";

  // Phase HOME-PROOF / HOME-CLOSURE — trust signal filters. Each
  // accepts a comma-separated list, so a Home priority count whose
  // bucket spans several raw values (e.g. tsa.failed includes
  // FAILED|REJECTED|ERROR) can deep-link to an Evidence view that
  // returns the SAME records.
  const tsaStatus = parseEvidenceMultiEnumFilter<(typeof EVIDENCE_TSA_STATUSES)[number]>(
    query.tsaStatus,
    EVIDENCE_TSA_STATUSES,
    "tsaStatus",
  );
  const otsStatus = parseEvidenceMultiEnumFilter<(typeof EVIDENCE_OTS_STATUSES)[number]>(
    query.otsStatus,
    EVIDENCE_OTS_STATUSES,
    "otsStatus",
  );
  const verificationDisclosure = parseEvidenceMultiEnumFilter<(typeof VERIFICATION_DISCLOSURE_MODES)[number]>(
    query.verificationDisclosure,
    VERIFICATION_DISCLOSURE_MODES,
    "verificationDisclosure",
  );
  const verificationStatus = parseEvidenceMultiEnumFilter<prismaPkg.VerificationStatus>(
    query.verificationStatus,
    VERIFICATION_STATUSES,
    "verificationStatus",
  );

  return {
    caseId,
    scope,
    limit,
    cursor,
    search,
    status,
    type,
    caseAssignment,
    reportReady: reportReadyRaw as EvidenceListQuery["reportReady"],
    tsaStatus,
    otsStatus,
    verificationDisclosure,
    verificationStatus,
    acquisition: parseEvidenceMultiEnumFilter(
      query.acquisition,
      EVIDENCE_ACQUISITION_CATEGORIES,
      "acquisition",
    ),
    review: z
      .enum(["all", "review-ready", "review-required", "verification-failed"])
      .catch("all")
      .parse(query.review ?? "all"),
    retention: z.enum(["all", "protected", "unprotected"]).catch("all").parse(query.retention ?? "all"),
    sort,
  };
}

// tsaStatus / otsStatus are stored as plain VARCHAR(32) in the schema
// — the source of truth for permitted values lives in the worker code
// (services/api/src/services/timestamping, services/api/src/services/opentimestamps).
// The lists here MUST be the union of every value those services write
// AND every value the dashboard buckets accept (see trust-summary.service.ts:
// tsaBucket/otsBucket) so the Home priority deep-links can match exact
// bucket sets like `FAILED,REJECTED,ERROR`.
const EVIDENCE_TSA_STATUSES = [
  "OK",
  "STAMPED",
  "GRANTED",
  "PENDING",
  "QUEUED",
  "RETRYING",
  "FAILED",
  "REJECTED",
  "ERROR",
  "MANUAL_VERIFIED",
  "SKIPPED",
  "REVOKED",
  "EXPIRED",
] as const;

const EVIDENCE_OTS_STATUSES = [
  "DISABLED",
  "OK",
  "VERIFIED",
  "ANCHORED",
  "PENDING",
  "QUEUED",
  "UPGRADING",
  "SUBMITTED",
  "FAILED",
  "ERRORED",
  "ERROR",
  "ABANDONED",
] as const;

const VERIFICATION_STATUSES = [
  "MATERIALS_AVAILABLE",
  "RECORDED_INTEGRITY_VERIFIED",
  "REVIEW_REQUIRED",
  "FAILED",
] as const satisfies readonly prismaPkg.VerificationStatus[];

/**
 * Phase HOME-CLOSURE — accept a single value OR a comma-separated
 * list. The Home trust-summary buckets group several raw status
 * values together (e.g. tsaBucket "failed" = FAILED|REJECTED|ERROR),
 * so a deep-link from Home into Evidence has to be able to filter
 * by the exact same set of values to make the destination dataset
 * match the source count.
 *
 * Invalid tokens raise an `AppError(VALIDATION_ERROR)` so the global
 * error handler returns HTTP 400 (not 500) and Sentry treats it as a
 * client input mistake — not an unhandled server exception.
 */
function parseEvidenceMultiEnumFilter<T extends string>(
  raw: unknown,
  allowed: readonly T[],
  label: string,
): T[] | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const tokens = trimmed
    .split(",")
    .map((s) => s.trim().toUpperCase())
    .filter((s) => s.length > 0);
  if (tokens.length === 0) return null;
  const out: T[] = [];
  for (const tok of tokens) {
    if ((allowed as readonly string[]).includes(tok)) {
      out.push(tok as T);
    } else {
      throw new AppError(
        ErrorCode.VALIDATION_ERROR,
        `Invalid ${label} filter: ${tok}`,
        { field: label, value: tok },
      );
    }
  }
  return out;
}



async function buildPublicEvidenceContent(params: {
  accessPolicy: PublicVerifyContentAccessPolicy;
  /**
   * (2026-10-18) Where the item labels may come from. OWNER_WORKSPACE keeps the
   * storage-key fallback for the owner's own files; PUBLIC never derives a
   * label from a storage key (part keys embed the original file name) — an
   * item without an owner-given name is labelled by its position.
   */
  labelSource: "OWNER_WORKSPACE" | "PUBLIC";
  /**
   * May an ORIGINAL object be presigned for this viewer at all (2026-09-29,
   * audit M2)? Decided by THE download gate (authenticated) or by export
   * eligibility (public), never by the surface policy alone: a surface that
   * allows downloads does not outrank a legal hold, a lifecycle state or the
   * workspace's original-download policy. Required, so no caller can forget.
   */
  originalReleaseAllowed: boolean;
  previews?: Map<
    string,
    {
      previewDataUrl?: string | null;
      previewTextExcerpt?: string | null;
      previewCaption?: string | null;
    }
  >;
  evidence: {
    id: string;
    mimeType: string | null;
    sizeBytes: bigint | number | null;
    storageBucket: string | null;
    storageKey: string | null;
    /** ET-SM-03 — the signed version of the primary original. */
    storageVersionId?: string | null;
    fileSha256: string | null;
    intakePlanJson?: Prisma.JsonValue | null;
    originalFileName?: string | null;
    displayFileName?: string | null;
    recordedAt?: Date | string | null;
    /** Wire contract D — required so no caller can forget it. */
    acquisitionMode: string | null;
  };
  parts: Array<{
    id: string;
    partIndex: number;
    originalFileName: string | null;
    mimeType: string | null;
    sizeBytes: bigint | number | null;
    sha256: string | null;
    durationMs: number | null;
    privateRole?: string | null;
    checklistStepId?: string | null;
    storageBucket: string;
    storageKey: string;
    /** ET-SM-03 — the version this part was sealed at. */
    storageVersionId?: string | null;
    /** Wire contract D — ORIGINAL | CAPTURE_MANIFEST; required. */
    artifactClass: string | null;
  }>;
}): Promise<{
  summary: PublicEvidenceContentSummary;
  items: PublicEvidenceAsset[];
  primaryItem: PublicEvidenceAsset | null;
  previewPolicy: PublicPreviewPolicy;
  originalUrlsIssued: number;
  /** Wire contract D — user items vs technical parts, for every surface. */
  artifacts: EvidenceArtifactProjection;
}> {
  let originalUrlsIssued = 0;
  const labelKey = (key: string | null | undefined): string | null =>
    params.labelSource === "OWNER_WORKSPACE" ? key ?? null : null;
  const multipart = params.parts.length > 1;
  const artifacts = projectEvidenceArtifacts({
    acquisitionMode: params.evidence.acquisitionMode,
    parts: params.parts,
  });
  const presentationOf = (artifactClass: string | null | undefined) =>
    classifyEvidencePartPresentation({
      acquisitionMode: params.evidence.acquisitionMode,
      artifactClass,
    });
  const singlePart = params.parts.length === 1 ? params.parts[0]! : null;

  const accessPolicy = params.accessPolicy;
  const canExposeContent = accessPolicy.allowContentView;
  const canDownload = accessPolicy.allowDownload && params.originalReleaseAllowed;

  const buildRoleDecision = (input: {
    privateRole?: string | null;
    checklistStepId?: string | null;
    fallbackRole: ReviewerArtifactRole;
    fallbackRoleSource: ReviewerArtifactRoleSource;
  }) =>
    resolveReviewerArtifactRole({
      privateRole: input.privateRole ?? null,
      checklistStepId: input.checklistStepId ?? null,
      intakePlanJson: params.evidence.intakePlanJson ?? null,
      fallbackRole: input.fallbackRole,
      fallbackRoleSource: input.fallbackRoleSource,
    });

  const roleAwareItems: PublicEvidenceAsset[] = multipart
    ? await Promise.all(
        params.parts.map(async (part) => {
          const kind = detectEvidenceAssetKind(part.mimeType);
          const sizeBytes = bigintToString(part.sizeBytes);
          // Wire contract D — a capture record is system-generated, never a
          // supporting evidence item: it carries no reviewer role of its own.
          const partPresentation = presentationOf(part.artifactClass);
          const isCaptureRecord = partPresentation === "capture_record";
          const resolvedRole = isCaptureRecord
            ? {
                artifactRole: "attachment" as const,
                roleSource: "fallback_first" as const,
                isExplicit: false,
                checklistStepId: null,
                checklistStepLabel: null,
              }
            : buildRoleDecision({
                privateRole: part.privateRole ?? null,
                checklistStepId: part.checklistStepId ?? null,
                fallbackRole:
                  params.evidence.storageBucket === part.storageBucket &&
                  params.evidence.storageKey === part.storageKey
                    ? "primary_evidence"
                    : "supporting_evidence",
                fallbackRoleSource:
                  params.evidence.storageBucket === part.storageBucket &&
                  params.evidence.storageKey === part.storageKey
                    ? "fallback_root"
                    : "fallback_first",
              });
          const isPrimary = isPrimaryReviewerArtifactRole(
            resolvedRole.artifactRole
          );

          const canPreviewThisItem =
            !isCaptureRecord && canExposeContent && (isPreviewableEvidenceKind(kind) ||
              (kind === "other" && canDownload && params.labelSource === "OWNER_WORKSPACE" &&
                !!officePreviewFormat(part.mimeType, part.originalFileName)));

          /*
           * A PREVIEW GRANT IS NOT A DOWNLOAD GRANT (2026-09-29, audit H3).
           * The direct URL is a presigned GET of the ORIGINAL object — the
           * full evidence bytes. It was issued for any previewable item under
           * preview_only, the public Verify default, so "preview" handed out
           * the original. It is issued only where download is allowed; a
           * preview uses the stored preview rendition (data URL / excerpt).
           */
          const canExposeDirectUrl =
            canDownload &&
            Boolean(part.storageBucket) &&
            Boolean(part.storageKey);

          // ET-SM-03 — the SIGNED version, never "whatever is latest at the
          // key": the page prints the sealed sha256 beside this link. A part
          // is pinned to its own version, or to the record's when it is the
          // primary object.
          const sealedVersionId =
            part.storageVersionId ??
            (params.evidence.storageBucket === part.storageBucket &&
            params.evidence.storageKey === part.storageKey
              ? (params.evidence.storageVersionId ?? null)
              : null);
          // F-36 (independent forward audit) — active content never renders
          // on the storage origin; the type served is the declared one.
          const responseHeaders = presignedOriginalResponseHeaders(part.mimeType, part.partIndex + 1);
          const viewUrl = canExposeDirectUrl
            ? await presignGetObject({
                bucket: part.storageBucket,
                key: part.storageKey,
                versionId: sealedVersionId,
                expiresInSeconds: 600,
                responseContentDisposition: responseHeaders.contentDisposition,
                responseContentType: responseHeaders.contentType,
              }).catch(nullWhenLocationUnreadable)
            : null;
          if (viewUrl) originalUrlsIssued += 1;

          const label = isCaptureRecord
            ? CAPTURE_RECORD_SYSTEM_LABEL
            : getEvidencePartDisplayLabel({
                partIndex: part.partIndex,
                mimeType: part.mimeType,
                originalFileName: part.originalFileName,
                storageKey: labelKey(part.storageKey),
              });

          const preview = params.previews?.get(part.id);

          return {
            id: part.id,
            index: part.partIndex,
            label,
            originalFileName: part.originalFileName ?? null,
            mimeType: part.mimeType ?? null,
            kind,
            sizeBytes,
            durationMs: part.durationMs ?? null,
            sha256: part.sha256 ?? null,
            isPrimary,
            artifactRole: resolvedRole.artifactRole,
            artifactRoleLabel: isCaptureRecord
              ? CAPTURE_RECORD_SYSTEM_LABEL
              : partPresentation === "recording_part" && !isPrimary
                ? RECORDING_TECHNICAL_PART_LABEL
                : getReviewerArtifactRoleLabel(resolvedRole.artifactRole),
            artifactRoleSource: resolvedRole.roleSource,
            checklistStepId: resolvedRole.checklistStepId,
            checklistStepLabel: resolvedRole.checklistStepLabel,
            previewable: canPreviewThisItem,
            downloadable: canDownload,
            viewUrl,
            displaySizeLabel: formatBytesForDisplay(sizeBytes),
            previewRole: canPreviewThisItem
              ? isPrimary
                ? "primary_preview"
                : "secondary_preview"
              : canDownload
                ? "download_only"
                : "metadata_only",
            originalPreservationNote: isCaptureRecord
              ? "System-generated capture record preserved with this record. It is technical material, not user evidence."
              : buildOriginalPreservationNote({
                  label,
                  kind,
                }),
            reviewerRepresentationLabel: isCaptureRecord
              ? CAPTURE_RECORD_SYSTEM_LABEL
              : buildReviewerRepresentationLabel({
                  kind,
                  artifactRole: resolvedRole.artifactRole,
                }),
            reviewerRepresentationNote: isCaptureRecord
              ? "The capture record describes how this record was captured. Its digest is listed with the technical parts."
              : buildReviewerRepresentationNote({
                  kind,
                  label,
                  canExposeContent: canPreviewThisItem,
                }),
            verificationMaterialsNote: buildVerificationMaterialsNote({ kind }),
            // A capture record's JSON is never shown as a content excerpt.
            previewDataUrl:
              canExposeContent && !isCaptureRecord ? preview?.previewDataUrl ?? null : null,
            previewTextExcerpt:
              canExposeContent && !isCaptureRecord ? preview?.previewTextExcerpt ?? null : null,
            previewCaption:
              canExposeContent && !isCaptureRecord ? preview?.previewCaption ?? null : null,
            artifactClass: isCaptureRecord ? ("CAPTURE_MANIFEST" as const) : ("ORIGINAL" as const),
            partPresentation,
          };
        })
      )
    : singlePart || (params.evidence.storageBucket && params.evidence.storageKey)
      ? await Promise.all([
          (async () => {
            const bucket = singlePart?.storageBucket ?? params.evidence.storageBucket!;
            const key = singlePart?.storageKey ?? params.evidence.storageKey!;
            // 2026-10-20 (AUD-08) — the SEALED version, exactly as the multipart
            // branch: an upload URL stays valid after sealing, so "latest at
            // the key" may be bytes nobody sealed. The part's own version, or
            // the record's when the part IS the record's primary object.
            const sealedVersionId =
              singlePart?.storageVersionId ??
              (params.evidence.storageBucket === bucket && params.evidence.storageKey === key
                ? (params.evidence.storageVersionId ?? null)
                : null);
            const mimeType = singlePart?.mimeType ?? params.evidence.mimeType;
            const sizeBytesValue =
              singlePart?.sizeBytes ?? params.evidence.sizeBytes;
            const sizeBytes = bigintToString(sizeBytesValue);
            const sha256 = singlePart?.sha256 ?? params.evidence.fileSha256;
            const itemId = singlePart?.id ?? params.evidence.id;
            const itemIndex = singlePart?.partIndex ?? 0;
            const kind = detectEvidenceAssetKind(mimeType);
            const resolvedRole = buildRoleDecision({
              privateRole: singlePart?.privateRole ?? null,
              checklistStepId: singlePart?.checklistStepId ?? null,
              fallbackRole: "primary_evidence",
              fallbackRoleSource: "fallback_single",
            });
            const previewable =
              canExposeContent && (isPreviewableEvidenceKind(kind) ||
                (kind === "other" && canDownload && params.labelSource === "OWNER_WORKSPACE" &&
                  singlePart?.artifactClass !== "CAPTURE_MANIFEST" &&
                  !!officePreviewFormat(mimeType, singlePart?.originalFileName ?? params.evidence.originalFileName ?? params.evidence.displayFileName)));
            // Download grant only (2026-09-29, audit H3) — see the multipart branch.
            const canExposeDirectUrl = canDownload;

            const label = getEvidencePartDisplayLabel({
              partIndex: itemIndex,
              mimeType,
              originalFileName:
                singlePart?.originalFileName ??
                params.evidence.originalFileName ??
                null,
              storageKey: labelKey(key),
            });

            const preview = params.previews?.get(itemId);

            return {
              id: itemId,
              index: itemIndex,
              label,
              originalFileName:
                singlePart?.originalFileName ??
                params.evidence.originalFileName ??
                params.evidence.displayFileName ??
                (params.labelSource === "PUBLIC" ? null : resolveOriginalAssetDisplayName({
                  originalFileName:
                    singlePart?.originalFileName ??
                    params.evidence.originalFileName ??
                    null,
                  storageKey: key,
                  mimeType,
                  recordedAt: params.evidence.recordedAt ?? null,
                  partIndex: itemIndex,
                  multipart: false,
                })),
              mimeType: mimeType ?? null,
              kind,
              sizeBytes,
              durationMs: singlePart?.durationMs ?? null,
              sha256: sha256 ?? null,
              isPrimary: isPrimaryReviewerArtifactRole(resolvedRole.artifactRole),
              artifactRole: resolvedRole.artifactRole,
              artifactRoleLabel: getReviewerArtifactRoleLabel(
                resolvedRole.artifactRole
              ),
              artifactRoleSource: resolvedRole.roleSource,
              checklistStepId: resolvedRole.checklistStepId,
              checklistStepLabel: resolvedRole.checklistStepLabel,
              previewable,
              downloadable: canDownload,
              viewUrl: canExposeDirectUrl
                ? await presignGetObject({
                    bucket,
                    key,
                    versionId: sealedVersionId,
                    expiresInSeconds: 600,
                    // F-36 — see presignedOriginalResponseHeaders.
                    responseContentDisposition: presignedOriginalResponseHeaders(mimeType, 1).contentDisposition,
                    responseContentType: presignedOriginalResponseHeaders(mimeType, 1).contentType,
                  })
                    .catch(nullWhenLocationUnreadable)
                    .then((u) => {
                      if (u) originalUrlsIssued += 1;
                      return u;
                    })
                : null,
              displaySizeLabel: formatBytesForDisplay(sizeBytes),
              previewRole: previewable
                ? "primary_preview"
                : canDownload
                  ? "download_only"
                  : "metadata_only",
              originalPreservationNote: buildOriginalPreservationNote({
                label,
                kind,
              }),
              reviewerRepresentationLabel: buildReviewerRepresentationLabel({
                kind,
                artifactRole: resolvedRole.artifactRole,
              }),
              reviewerRepresentationNote: buildReviewerRepresentationNote({
                kind,
                label,
                canExposeContent: previewable,
              }),
              verificationMaterialsNote: buildVerificationMaterialsNote({
                kind,
              }),
              previewDataUrl:
                canExposeContent ? preview?.previewDataUrl ?? null : null,
              previewTextExcerpt:
                canExposeContent ? preview?.previewTextExcerpt ?? null : null,
              previewCaption:
                canExposeContent ? preview?.previewCaption ?? null : null,
              artifactClass:
                singlePart?.artifactClass === "CAPTURE_MANIFEST"
                  ? ("CAPTURE_MANIFEST" as const)
                  : ("ORIGINAL" as const),
              partPresentation: presentationOf(singlePart?.artifactClass ?? "ORIGINAL"),
            };
          })(),
        ])
      : [];

  const items: PublicEvidenceAsset[] = sortPublicEvidenceItems(
    roleAwareItems
  ).map((item, index, list) => {
    if (list.some((candidate) => candidate.isPrimary)) {
      return {
        ...item,
        previewRole:
          item.previewRole === "metadata_only"
            ? ("metadata_only" as const)
            : item.isPrimary
              ? ("primary_preview" as const)
              : ("secondary_preview" as const),
      };
    }

    if (index !== 0) return item;

    return {
      ...item,
      isPrimary: true,
      artifactRole: "primary_evidence" as const,
      artifactRoleLabel: getReviewerArtifactRoleLabel("primary_evidence"),
      artifactRoleSource: multipart ? "fallback_first" : "fallback_single",
      previewRole:
        item.previewRole === "metadata_only"
          ? ("metadata_only" as const)
          : ("primary_preview" as const),
    };
  });

  const primaryItem =
    items.find((item) => item.isPrimary) ?? (items.length > 0 ? items[0] : null);

  // Wire contract D — the summary counts USER items: every part of one screen
  // recording is counted once (as the recording), a capture record never.
  const recordingParts = items.filter((item) => item.partPresentation === "recording_part");
  const recordingItem: PublicEvidenceAsset | null =
    recordingParts.length > 0
      ? {
          ...(recordingParts.find((item) => item.isPrimary) ?? recordingParts[0]!),
          previewable: recordingParts.some((item) => item.previewable),
          downloadable: recordingParts.some((item) => item.downloadable),
        }
      : null;
  const userFacingItems: PublicEvidenceAsset[] = [
    ...(recordingItem ? [recordingItem] : []),
    ...items.filter((item) => item.partPresentation === "user_item"),
  ];
  const summary = userFacingItems.reduce<PublicEvidenceContentSummary>(
    (acc, item) => {
      acc.itemCount += 1;
      if (item.previewable) acc.previewableItemCount += 1;
      if (item.downloadable) acc.downloadableItemCount += 1;

      if (item.kind === "image") acc.imageCount += 1;
      else if (item.kind === "video") acc.videoCount += 1;
      else if (item.kind === "audio") acc.audioCount += 1;
      else if (item.kind === "pdf") acc.pdfCount += 1;
      else if (item.kind === "text") acc.textCount += 1;
      else acc.otherCount += 1;

      return acc;
    },
    {
      structure: userFacingItems.length > 1 ? "multipart" : "single",
      itemCount: 0,
      previewableItemCount: 0,
      downloadableItemCount: 0,
      imageCount: 0,
      videoCount: 0,
      audioCount: 0,
      pdfCount: 0,
      textCount: 0,
      otherCount: 0,
      primaryKind: primaryItem?.kind ?? null,
      primaryMimeType: primaryItem?.mimeType ?? null,
      totalSizeBytes: null,
      totalSizeDisplay: null,
    }
  );

  const totalSizeBigInt = items.reduce<bigint>((acc, item) => {
    const value = item.sizeBytes ? BigInt(item.sizeBytes) : 0n;
    return acc + value;
  }, 0n);

  summary.totalSizeBytes =
    totalSizeBigInt > 0n ? totalSizeBigInt.toString() : null;
  summary.totalSizeDisplay = formatBytesForDisplay(summary.totalSizeBytes);
  summary.primaryKind = primaryItem?.kind ?? null;
  summary.primaryMimeType = primaryItem?.mimeType ?? null;

  const previewPolicy: PublicPreviewPolicy = buildEvidencePreviewPolicy({
    itemCount: summary.itemCount,
    previewableItemCount: summary.previewableItemCount,
    downloadableItemCount: summary.downloadableItemCount,
    accessPolicy,
  });

  return {
    summary,
    items,
    primaryItem,
    previewPolicy,
    /** ET-CUS-07: presigned ORIGINAL URLs in this content; callers record them. */
    originalUrlsIssued,
    artifacts,
  };
}

function buildPublicVerifyOverview(params: {
  /** THE capture-time identity snapshot (custody); null when not resolved. */
  acquisitionIdentity?: AcquisitionIdentitySnapshot | null;
  evidence: {
    id: string;
    title: string | null;
    type?: prismaPkg.EvidenceType | null;
    status: prismaPkg.EvidenceStatus;
    verificationStatus: prismaPkg.VerificationStatus | null;
    captureMethod: prismaPkg.CaptureMethod | null;
    acquisitionMode: string | null;
    acquisitionModeSource: string | null;
    identityLevelSnapshot: prismaPkg.IdentityLevel | null;
    submittedByEmail: string | null;
    submittedByAuthProvider: prismaPkg.AuthProvider | null;
    workspaceNameSnapshot: string | null;
    organizationNameSnapshot: string | null;
    organizationVerifiedSnapshot: boolean | null;
    mimeType: string | null;
    createdAt: Date;
    capturedAtUtc: Date | null;
    uploadedAtUtc: Date | null;
    signedAtUtc: Date | null;
    recordedIntegrityVerifiedAtUtc: Date | null;
    lastVerifiedAtUtc: Date | null;
    lastVerifiedSource: prismaPkg.VerificationSource | null;
    // Phase D Blocker 1 — analytics-only timestamp of the most recent
    // anonymous /public/verify hit. NEVER conflated with technical
    // verification or reviewer verification.
    lastPublicVerifyViewAtUtc: Date | null;
    reviewReadyAtUtc: Date | null;
    verificationPackageGeneratedAtUtc: Date | null;
    verificationPackageVersion: number | null;
    latestReportVersion: number | null;
    reviewerSummaryVersion: number | null;
    reportGeneratedAtUtc: Date | null;
  };
  latestReport: { version: number; generatedAtUtc: Date } | null;
  itemCount: number;
  storageProtection: StorageProtectionSummary;
  timestampStatus: string | null;
  timestampDigestMatches: boolean | null;
  /** The resolved OTS state (resolveRecordOtsAnchoring). */
  otsStatus: OtsState;
  /** (2026-10-18) Its verification: the label states this, never the lifecycle word alone. */
  otsVerification?: OtsVerificationKey;
  overallIntegrity: boolean;
  chainOfCustodyPresent: boolean;
  anchor: AnchorStatusSummary;
  contentSummary: PublicEvidenceContentSummary | null;
  trustDecision?: TrustDecision | null;
  // Phase D Blocker 1 — when this overview is being built for a public
  // /public/verify hit, this carries the timestamp of the CURRENT page view.
  // It is rendered separately (currentPublicVerifyViewAtUtc) and never
  // appears as "last verified".
  currentPublicVerifyViewAtUtc?: Date | null;
}) {
    const reportGeneratedAtUtc = params.latestReport?.generatedAtUtc
    ? params.latestReport.generatedAtUtc.toISOString()
    : params.evidence.reportGeneratedAtUtc
      ? params.evidence.reportGeneratedAtUtc.toISOString()
      : null;

  const reportVersion =
    params.latestReport?.version ?? params.evidence.latestReportVersion ?? null;
  const isIntakeRecord = resolveEvidenceAcquisition(params.evidence).mode === "SECURE_INTAKE_LINK";

  return {
    recordStatus: mapRecordStatusLabel(params.evidence.status),
    recordLifecycleStatus: params.evidence.status,
    verificationStatus: mapVerificationStatusLabel(
      params.evidence.verificationStatus
    ),
    verificationStatusCode: params.evidence.verificationStatus,
    integrityHeadline: mapIntegrityHeadline({
      overallIntegrity: params.overallIntegrity,
      verificationStatus: params.evidence.verificationStatus,
      timestampDigestMatches: params.timestampDigestMatches,
      timestampStatus: params.timestampStatus,
      trustDecision: params.trustDecision ?? null,
    }),
    // AUD-48 (2026-10-20) — no title recorded is said so, never as the
    // "Digital Evidence Record" placeholder presented as the record's title.
    evidenceTitle: params.evidence.title?.trim() ? resolveEvidenceTitle(params.evidence.title) : "No title recorded",
    contentStructure: params.contentSummary?.structure ?? null,
    contentCompositionSummary: buildContentCompositionSummary(
  params.contentSummary
),
primaryContentLabel: buildPrimaryContentLabel(
  params.contentSummary?.primaryKind ?? null
),
    previewableItemCount: params.contentSummary?.previewableItemCount ?? null,
    downloadableItemCount: params.contentSummary?.downloadableItemCount ?? null,
    primaryContentKind: params.contentSummary?.primaryKind ?? null,
    totalContentSizeBytes: params.contentSummary?.totalSizeBytes ?? null,
    totalContentSizeDisplay: params.contentSummary?.totalSizeDisplay ?? null,
    evidenceId: params.evidence.id,
    evidenceType: mapEvidenceTypeLabel({
      type: params.evidence.type,
      mimeType: params.evidence.mimeType,
      itemCount: params.itemCount,
      contentSummary: params.contentSummary,
    }),
    evidenceStructure:
      params.itemCount > 1 ? "Multipart evidence package" : "Single evidence item",
    itemCount: params.itemCount,
    // Key kept for compatibility; the value is the acquisition label.
    captureMethod: mapAcquisitionLabel(params.evidence),
    // Legacy STRUCTURE code (UPLOADED_FILE / MULTIPART_PACKAGE …) — not
    // acquisition.
    captureMethodCode: params.evidence.captureMethod,
    acquisitionMode: resolveEvidenceAcquisition(params.evidence).mode,
    mimeType: params.evidence.mimeType ?? null,
    // Phase 1 — `submittedByEmail` is always redacted on the public
    // surface. The call site in /public/verify passes null. For other
    // callers (evidence detail, reviewer surfaces) the field is still
    // resolved via the same maskPublicEmail helper, which keeps the
    // 1-character + domain mask for low-trust internal display.
    // ET-INT-12 — a secure-intake record's submitter is a ROLE (the same one
    // the report and package print); the account on the row is the link's
    // creator, whose email, provider and identity level are not the
    // submitter's and are never presented as such.
    submittedByEmail: isIntakeRecord
      ? null
      : params.evidence.submittedByEmail
        ? maskPublicEmail(params.evidence.submittedByEmail)
        : null,
    submittedByAuthProvider: isIntakeRecord
      ? INTAKE_SUBMITTED_BY_LABEL
      : mapAuthProviderLabel(params.evidence.submittedByAuthProvider),
    // Phase 1 — `submittedByAuthProviderCode` (raw enum like "GOOGLE"
    // / "APPLE" / "GUEST" / "EMAIL_PASSWORD") was a fingerprint-able
    // leak on top of the label. The label-only is sufficient public
    // signal. Removed from the response shape.
    identityLevel: isIntakeRecord
      ? null
      : params.acquisitionIdentity
        ? acquisitionIdentityLevelLabel(params.acquisitionIdentity)
        : mapIdentityLevelLabel(params.evidence.identityLevelSnapshot),
    identityLevelCode: isIntakeRecord ? null : params.evidence.identityLevelSnapshot ?? null,
    // THE capture-time identity statement (acquisition-identity.ts): account
    // type, workspace type and organization verification as recorded when
    // the record was created, and whether that snapshot exists.
    identitySnapshot:
      isIntakeRecord || !params.acquisitionIdentity
        ? null
        : {
            basis: params.acquisitionIdentity.basis,
            basisLabel: acquisitionIdentityBasisLabel(params.acquisitionIdentity.basis),
            accountLabel: acquisitionAccountLabel(params.acquisitionIdentity),
            workspaceTypeLabel: acquisitionWorkspaceLabel(params.acquisitionIdentity.workspaceKind),
            organizationVerificationLabel: acquisitionOrganizationVerificationLabel(params.acquisitionIdentity),
          },
    workspaceName: params.evidence.workspaceNameSnapshot ?? null,
    organizationName: params.evidence.organizationNameSnapshot ?? null,
    // AUD-016 — the capture-time organization-verification fact only; a
    // legacy row's column (possibly rewritten from current state) is not it.
    organizationVerified: isOrganizationVerifiedAtCapture(params.acquisitionIdentity)
      ? true
      : params.acquisitionIdentity?.basis === "OBSERVED_AT_CAPTURE" && params.acquisitionIdentity.organizationVerified === false
        ? false
        : null,
    createdAt: params.evidence.createdAt.toISOString(),
    // Issue #6 timestamp provenance: surface what each timestamp actually
    // means, not just its raw value.
    //   - capturedAtUtc is the SERVER-recorded intake time. It is NOT proof
    //     of when the underlying media was captured by a device. The
    //     deviceTimeIso field carries the (untrusted) client-provided device
    //     clock when available.
    //   - uploadedAtUtc is the SERVER-recorded completion time, set after
    //     parts are verified at S3 (headObject + sha256). It is NOT a TSA
    //     timestamp.
    //   - signedAtUtc is the SERVER-recorded signing time of the canonical
    //     fingerprint.
    //   - The trustworthy "this digest existed at or before X" signal is the
    //     TSA token (when present), not these three server-clock values.
    capturedAtUtc: params.evidence.capturedAtUtc
      ? params.evidence.capturedAtUtc.toISOString()
      : null,
    capturedAtUtcLabel: "Server-recorded intake time",
    capturedAtUtcProvenance: "server_clock",
    uploadedAtUtc: params.evidence.uploadedAtUtc
      ? params.evidence.uploadedAtUtc.toISOString()
      : null,
    uploadedAtUtcLabel: "Server-recorded upload completion time",
    uploadedAtUtcProvenance: "server_clock",
    signedAtUtc: params.evidence.signedAtUtc
      ? params.evidence.signedAtUtc.toISOString()
      : null,
    signedAtUtcLabel: "Server-recorded signing time",
    signedAtUtcProvenance: "server_clock",
    recordedIntegrityVerifiedAtUtc:
      params.evidence.recordedIntegrityVerifiedAtUtc
        ? params.evidence.recordedIntegrityVerifiedAtUtc.toISOString()
        : null,
    // Phase D Blocker 1 — "Last verified" is reserved for meaningful
    // technical verifications (report generation, explicit reviewer
    // technical-verification action). It is NOT the public-page view time.
    // The public-page-view time lives on lastPublicVerifyViewAtUtc and
    // currentPublicVerifyViewAtUtc, surfaced separately below.
    lastVerifiedAtUtc: params.evidence.lastVerifiedAtUtc
      ? params.evidence.lastVerifiedAtUtc.toISOString()
      : null,
    lastVerifiedSource: mapVerificationSourceLabel(
      params.evidence.lastVerifiedSource
    ),
    lastVerifiedSourceCode: params.evidence.lastVerifiedSource ?? null,
    lastVerifiedAtUtcLabel:
      "Last meaningful technical verification (report generation or reviewer technical-verification action). Public page views do not update this field.",
    // Public verify analytics (anonymous page views).
    lastPublicVerifyViewAtUtc: params.evidence.lastPublicVerifyViewAtUtc
      ? params.evidence.lastPublicVerifyViewAtUtc.toISOString()
      : null,
    lastPublicVerifyViewAtUtcLabel:
      "Most recent anonymous public verify page view (analytics only — not a technical verification).",
    currentPublicVerifyViewAtUtc:
      params.currentPublicVerifyViewAtUtc?.toISOString() ?? null,
    currentPublicVerifyViewAtUtcLabel:
      "Timestamp of the current public verify page request (analytics only — not a technical verification).",
    reviewReadyAtUtc: params.evidence.reviewReadyAtUtc
      ? params.evidence.reviewReadyAtUtc.toISOString()
      : null,
    verificationPackageGeneratedAtUtc:
      params.evidence.verificationPackageGeneratedAtUtc
        ? params.evidence.verificationPackageGeneratedAtUtc.toISOString()
        : null,
    verificationPackageVersion:
      params.evidence.verificationPackageVersion ?? null,
    reviewerSummaryVersion: params.evidence.reviewerSummaryVersion ?? null,
    reportVersion,
    reportGeneratedAtUtc,
    timestampStatus: mapTimestampStatusLabel(params.timestampStatus),
    otsStatus: params.otsVerification ? OTS_VERIFICATION_WORDS[params.otsVerification] : mapOtsStatusLabel(params.otsStatus),
    storageProtection: mapStorageStatusLabel(params.storageProtection),
    chainOfCustodyPresent: params.chainOfCustodyPresent,
  };
}

function buildPublicVerifyHumanSummary(params: {
  overview: ReturnType<typeof buildPublicVerifyOverview>;
  canonicalHashMatches: boolean;
  signatureValid: boolean;
  custodyChainValid: boolean;
  timestampDigestMatches: boolean | null;
  otsHashMatches: boolean | null;
  overallIntegrity: boolean;
  trustDecision?: TrustDecision | null;
}) {
  return {
    integrityStatus: params.overview.integrityHeadline,
    recordStatus: params.overview.recordStatus,
    verificationStatus: params.overview.verificationStatus,
    contentStructure: params.overview.contentStructure ?? null,
    previewableItemCount: params.overview.previewableItemCount ?? null,
    downloadableItemCount: params.overview.downloadableItemCount ?? null,
    totalContentSizeDisplay: params.overview.totalContentSizeDisplay ?? null,
    summary: mapIntegritySummaryText({
      overallIntegrity: params.overallIntegrity,
      canonicalHashMatches: params.canonicalHashMatches,
      signatureValid: params.signatureValid,
      custodyChainValid: params.custodyChainValid,
      timestampDigestMatches: params.timestampDigestMatches,
      otsHashMatches: params.otsHashMatches,
      trustDecision: params.trustDecision ?? null,
    }),
    whatIsVerified:
      "This verification checks the recorded integrity state of the evidence record, including fingerprint consistency, signature validation, recorded custody chain continuity, timestamp linkage, and OpenTimestamps linkage where available.",
    evidenceTitle: params.overview.evidenceTitle,
    evidenceId: params.overview.evidenceId,
    evidenceType: params.overview.evidenceType,
    evidenceStructure: params.overview.evidenceStructure,
    captureMethod: params.overview.captureMethod,
    fileType: params.overview.mimeType,
    submittedBy: params.overview.submittedByEmail,
    authProvider: params.overview.submittedByAuthProvider,
    identityLevel: params.overview.identityLevel,
    organization: params.overview.organizationName,
    workspace: params.overview.workspaceName,
    organizationVerified: params.overview.organizationVerified,
    createdAt: params.overview.createdAt,
    capturedAtUtc: params.overview.capturedAtUtc,
    uploadedAtUtc: params.overview.uploadedAtUtc,
    signedAtUtc: params.overview.signedAtUtc,
    recordedIntegrityVerifiedAtUtc:
      params.overview.recordedIntegrityVerifiedAtUtc,
    lastVerifiedAtUtc: params.overview.lastVerifiedAtUtc,
    lastVerifiedSource: params.overview.lastVerifiedSource,
    // Phase D Blocker 1 — propagate public-view analytics fields to the
    // human-summary surface so the verify page can render them as
    // "Last public verify page view" / "Current public verify page view"
    // rather than masquerading as "Last verified".
    lastPublicVerifyViewAtUtc: params.overview.lastPublicVerifyViewAtUtc,
    currentPublicVerifyViewAtUtc:
      params.overview.currentPublicVerifyViewAtUtc,
    chainOfCustodyPresent: params.overview.chainOfCustodyPresent,
    reportVersion: params.overview.reportVersion,
    reportGeneratedAtUtc: params.overview.reportGeneratedAtUtc,
    verificationPackageVersion: params.overview.verificationPackageVersion,
    verificationPackageGeneratedAtUtc:
      params.overview.verificationPackageGeneratedAtUtc,
    reviewerSummaryVersion: params.overview.reviewerSummaryVersion,
    timestampStatus: params.overview.timestampStatus,
    otsStatus: params.overview.otsStatus,
    storageProtection: params.overview.storageProtection,
  };
}

function buildPublicVerifyLimitations() {
  return {
    short:
      "This page verifies the recorded integrity state of the evidence record. It does not independently prove factual truth, authorship, context, or legal admissibility.",
    detailed:
      "Technical verification supports detection of post-completion changes to the recorded evidence state. It does not by itself establish who created the content, whether the depicted events are true, or whether any court, insurer, regulator, or authority must accept the material.",
  };
}

function buildPublicReviewGuidance(params: {
  itemCount: number;
  previewableItemCount: number;
  overallIntegrity: boolean;
}) {
  return {
    reviewerWorkflow: [
      "First review the evidence content and item structure.",
      "Then review the recorded integrity outcome and custody chronology.",
      "Finally evaluate relevance, context, authorship, and admissibility separately.",
    ],
contentReviewNote:
  params.previewableItemCount > 0
    ? "The evidence content may be available for reviewer-facing inspection on this page, subject to the configured public verification access policy."
    : "The evidence content is not directly exposed here, but its recorded integrity state and supporting technical materials remain reviewable.",
        legalAssessmentNote:
      "Use the evidence content together with the technical verification record; neither should be treated as a substitute for the other.",
    integrityAssessmentNote: params.overallIntegrity
      ? "The recorded technical integrity checks passed for the available materials."
      : "One or more recorded technical integrity checks require manual review before relying on this record.",
    multipartReviewNote:
      params.itemCount > 1
        ? "This record contains multiple items and should be reviewed as a package, including the role of the primary item."
        : "This record contains a single primary evidence item.",
  };
}

function buildTechnicalMaterials(params: {
  evidence: {
    fileSha256: string | null;
    multipartManifestSha256?: string | null;
    hashSemantics?: string | null;
    fingerprintHash: string | null;
    signatureBase64: string | null;
    signingKeyId: string | null;
    signingKeyVersion: number | null;
    tsaMessageImprint: string | null;
    tsaInputDigestHex: string | null;
    tsaInputKind: string | null;
    otsProofBase64: string | null;
  };
  // Nullable to support the pending-signing path: when the evidence
  // row has no signingKeyId yet, no SigningKey row is looked up, so
  // there is no public key to render. Downstream consumers in the
  // Technical Materials view-model already treat null defensively.
  publicKeyPem: string | null;
  partsCount?: number;
}) {
  // Phase C #4 — surface multipart hash semantics so reviewers don't have
  // to guess what fileSha256 represents on multipart records.
  //
  // Resolved hashSemantics rules:
  //   - explicit column wins when set on Phase-C+ records.
  //   - for legacy records (column null), infer from partsCount when known:
  //     0 or 1 parts -> "single_file"; >1 -> "multipart_composite_legacy".
  //   - "multipart_composite_legacy" carries an extra warning that the
  //     dedicated multipartManifestSha256 column was not populated, so
  //     reviewers fall back to per-part hashes from the verification package.
  const explicitSemantics = params.evidence.hashSemantics ?? null;
  let resolvedSemantics: string | null = explicitSemantics;
  if (!resolvedSemantics) {
    if (typeof params.partsCount === "number") {
      resolvedSemantics =
        params.partsCount > 1
          ? "multipart_composite_legacy"
          : "single_file";
    }
  }

  return {
    fileSha256: params.evidence.fileSha256,
    fileSha256Label:
      resolvedSemantics === "single_file"
        ? "SHA-256 of the original file"
        : resolvedSemantics === "multipart_composite"
          ? "Synthetic composite of per-part SHA-256 hashes (multipart). See multipartManifestSha256 for the canonical reproducible digest."
          : resolvedSemantics === "multipart_composite_legacy"
            ? "Synthetic composite of per-part SHA-256 hashes (multipart, legacy record). multipartManifestSha256 was not stored at the time of completion; reproduce from per-part hashes in the verification package."
            : "Hash semantics unknown for this record",
    multipartManifestSha256: params.evidence.multipartManifestSha256 ?? null,
    multipartManifestSha256Label:
      "Reproducible SHA-256 of newline-joined per-part SHA-256 hashes in part-index order",
    hashSemantics: resolvedSemantics,
    fingerprintHash: params.evidence.fingerprintHash,
    signatureBase64: params.evidence.signatureBase64,
    publicKeyPem: params.publicKeyPem,
    signingKeyId: params.evidence.signingKeyId,
    signingKeyVersion: params.evidence.signingKeyVersion,
    tsaMessageImprint: params.evidence.tsaMessageImprint,
    tsaInputDigestHex: params.evidence.tsaInputDigestHex,
    tsaInputKind: params.evidence.tsaInputKind,
    legacyMode: !params.evidence.tsaInputDigestHex,
    otsProofPresent: Boolean(usableOtsProofBase64(params.evidence)),
  };
}

function mapPublicCustodyEvent(ev: {
  sequence: number;
  atUtc: Date;
  eventType: prismaPkg.CustodyEventType;
  payload: prismaPkg.Prisma.JsonValue | null;
  prevEventHash: string | null;
  eventHash: string | null;
}, context?: {
  itemCount?: number | null;
  structure?: "single" | "multipart" | null;
  isIntake?: boolean;
}): PublicVerifyTimelineEvent {
  return {
    sequence: ev.sequence,
    atUtc: ev.atUtc.toISOString(),
    eventType: ev.eventType,
    payloadSummary: summarizePublicPayload(ev.eventType, ev.payload, context),
prevEventHash: ev.prevEventHash,
eventHash: ev.eventHash,
    category: classifyCustodyEventType(ev.eventType),
  };
}

async function getAnchorStatus(
  evidenceId: string
): Promise<AnchorStatusSummary> {
  /*
   * OPS-001 — ONLY A RECORDED ANCHOR IS STATED. No writer of evidence_anchors
   * exists, so with no row there is no external anchor, whatever an environment
   * string says. PROOVRA's real anchoring is RFC 3161 and OpenTimestamps, which
   * are stated from their own records. A row, if one exists, still reads.
   */
  const anchor = await prisma.evidenceAnchor.findUnique({
    where: { evidenceId },
    select: {
      mode: true,
      provider: true,
      anchorHash: true,
      transactionId: true,
      anchoredAtUtc: true,
    },
  });

  if (!anchor) {
    return {
      mode: "off",
      provider: null,
      configured: false,
      anchorHash: null,
      transactionId: null,
      anchoredAtUtc: null,
    };
  }

  return {
    mode: normalizeAnchorMode(anchor.mode),
    provider: anchor.provider ?? null,
    configured: Boolean(anchor.provider),
    anchorHash: anchor.anchorHash ?? null,
    transactionId: anchor.transactionId ?? null,
    anchoredAtUtc: anchor.anchoredAtUtc
      ? anchor.anchoredAtUtc.toISOString()
      : null,
  };
}

function buildPublicCustodyLifecycle(params: {
  /** Already sliced by latestForDisplay. */
  forensicEvents: PublicVerifyTimelineEvent[];
  accessEvents: PublicVerifyTimelineEvent[];
  /** Whole-chain counts. */
  forensicEventCount: number;
  accessEventCount: number;
}): PublicCustodyLifecycle {
  return {
    forensicEventCount: params.forensicEventCount,
    accessEventCount: params.accessEventCount,
    forensicEvents: params.forensicEvents,
    accessEvents: params.accessEvents,
    truncated:
      params.forensicEvents.length < params.forensicEventCount ||
      params.accessEvents.length < params.accessEventCount,
    displayLimit: CUSTODY_TIMELINE_DISPLAY_LIMIT,
    chronologyNote:
      "Forensic events describe integrity-relevant lifecycle actions. Access events describe later viewing, download, or verification access activity.",
  };
}

// Phase DISCUSSION-CAPABILITY-FIX — capability inputs for the
// Discussion tab. The handler loads these alongside `overview` so the
// snapshot can return a fully-resolved `discussionEnabled` /
// `discussionReadOnly` pair, and the frontend never has to infer
// visibility from `billingShape` or `teamId` (both of which are
// brittle now that personal workspaces carry a synthetic personal-team
// UUID — see memory: home-zero-data-root-cause).
type DiscussionCapabilityInputs = {
  team: { isPersonal: boolean } | null;
  callerMembership:
    | {
        role: prismaPkg.TeamRole;
        status: prismaPkg.TeamMemberStatus;
      }
    | null;
  existingDiscussionThreadCount: number;
};

function computeDiscussionCapability(inputs: DiscussionCapabilityInputs): {
  discussionEnabled: boolean;
  discussionReadOnly: boolean;
} {
  // Mirror the collaboration route's permission predicate exactly —
  // `requireReviewerMember` in collaboration.routes.ts checks:
  //   (1) caller has a TeamMember row for that team
  //   (2) caller's role grants `evidence_request.review`
  // We additionally require status === ACTIVE because a SUSPENDED /
  // REVOKED row must never carry collaboration capability, even
  // though the collaboration route currently doesn't inspect status
  // (pre-existing gap — tightening the FRONTEND gate is safe and
  // correct).
  const hasActiveMembership =
    inputs.callerMembership !== null &&
    inputs.callerMembership.status === prismaPkg.TeamMemberStatus.ACTIVE;

  const hasReviewerPermission =
    hasActiveMembership &&
    requirePermission(inputs.callerMembership!.role, "evidence_request.review")
      .allowed;

  const isRealCollaborationWorkspace =
    inputs.team !== null && inputs.team.isPersonal === false;

  const discussionEnabled =
    isRealCollaborationWorkspace && hasReviewerPermission;

  // Read-only fallback: when the workspace no longer qualifies for
  // writable discussion (e.g. evidence imported into a personal
  // workspace, or workspace plan changed) but discussion HISTORY
  // exists and the caller has both a membership row and reviewer
  // permission, surface the history as read-only so the audit trail
  // remains accessible. Approved by the user as a strict preference
  // over silently dropping the tab.
  const discussionReadOnly =
    !discussionEnabled &&
    inputs.existingDiscussionThreadCount > 0 &&
    hasReviewerPermission;

  return { discussionEnabled, discussionReadOnly };
}

/**
 * The workspace facts an evidence record's reviewer needs.
 *
 * COMMERCIAL AUTHORITY (2026-09-03) — this searched
 * `readBillingOverview(userId).workspaces.teams` for the ONE workspace this
 * record belongs to. That array is the retired
 * Owned-Workspace-as-billing-subject shape, and building it cost a commercial
 * context, a usage rollup, a subscription read and a storage-add-on query PER
 * workspace the owner had — to answer a question about one of them.
 *
 * It resolves that one subject directly now, from the same three canonical
 * primitives the aggregate itself called. Same authority, same answer, no
 * dependency on the retired shape.
 */
async function resolveWorkspaceCapabilitySnapshot(params: {
  ownerUserId: string;
  evidence: SelectedEvidence;
  discussion: DiscussionCapabilityInputs;
}) {
  const discussionFlags = computeDiscussionCapability(params.discussion);
  const teamId = params.evidence.teamId ?? null;

  const scope = (
    await resolveCommercialContext(
      teamId
        ? { type: "WORKSPACE", teamId, requesterUserId: params.ownerUserId }
        : { type: "PERSONAL_ACCOUNT", userId: params.ownerUserId },
    )
  ).scope;

  const [usage, subscription, recordEligibility, billingVisible] = await Promise.all([
    getWorkspaceUsage(scope),
    prisma.subscription.findFirst({
      where: { userId: params.ownerUserId, teamId },
      orderBy: { createdAt: "desc" },
      select: { status: true },
    }),
    /*
     * COMMERCIAL CLOSURE (2026-09-08) — THE OUTPUT FLAGS BELONG TO THE RECORD.
     *
     * `reportsIncluded` here was `getPlanCapabilities(scope.plan).reportsIncluded`
     * — the plan alone. The browser then used it as a hard precondition on the
     * download handlers, so a customer who had bought a €5 evidence credit was
     * refused the report that credit paid for: an evidence-credit buyer sits on
     * the FREE plan by design, and the entitlement belongs to the RECORD.
     *
     * The same flag with the same name now answers the question it was always
     * being asked. `resolveEvidenceOutputEligibility` adds no policy — it feeds
     * plan AND funding to `resolveEvidenceOutputEntitlements`, which is the one
     * authority the worker has always used.
     */
    resolveEvidenceOutputEligibility({
      evidenceId: params.evidence.id,
      ownerUserId: params.evidence.ownerUserId ?? params.ownerUserId,
      teamId,
      // The envelope for this exact subject was resolved a few lines above.
      // Handing its plan along is the SAME answer, not a second one, and it
      // keeps this projection to one commercial resolution per request.
      plan: scope.plan,
    }).catch(() => null),
    /*
     * B5A-F-09 (free-audit 0ea0): workspace storage usage and seat counts are
     * billing facts, not record facts. A record reader sees them only when
     * the canonical policy grants billing.read in the record's workspace
     * (a personal record's reader is its owner). A pure evaluation: a Viewer
     * opening a record is not a refused billing request worth an event.
     */
    teamId
      ? loadMemberAccessSnapshot({ teamId, userId: params.ownerUserId })
          .then(
            (member) =>
              evaluateAccess(member ? { kind: "MEMBER", member } : null, { permission: "billing.read" }).allowed,
          )
          .catch(() => false)
      : Promise.resolve(true),
  ]);

  const caps = getPlanCapabilities(scope.plan);
  const shared = scope.billingShape === "SHARED";

  return {
    workspaceType: shared ? ("TEAM" as const) : ("PERSONAL" as const),
    workspaceName:
      params.evidence.workspaceNameSnapshot?.trim() ||
      (shared ? "Team Workspace" : "Personal Workspace"),
    plan: scope.plan,
    effectivePlan: scope.plan,
    // FAIL CLOSED — the record's own answer, or UNRESOLVED; never the plan's.
    ...recordOutputFlags(recordEligibility, caps),
    /**
     * The PLAN's own answer, separately, so a surface that genuinely asks a
     * workspace-level question ("should this workspace see report features at
     * all") is not forced to read a per-record flag.
     */
    planReportsIncluded: Boolean(caps.reportsIncluded),
    planVerificationPackageIncluded: Boolean(caps.verificationPackageIncluded),
    /** How this record's completion was funded. PLAN | EVIDENCE_CREDIT. */
    recordFunding: recordEligibility?.funding ?? null,
    billingStatus: subscription?.status ?? null,
    storageUsedLabel: billingVisible ? (usage.storageLabel ?? null) : null,
    storageLimitLabel: billingVisible ? (usage.storageLimitLabel ?? null) : null,
    storageRemainingLabel: billingVisible ? (usage.storageRemainingLabel ?? null) : null,
    // Seats describe a SHARED workspace. A single-occupant one has none, and
    // reporting "0 of 0" for it reads as a limit rather than as absence.
    seatsIncluded: shared && billingVisible ? usage.seatLimit : null,
    seatsUsed: shared && billingVisible ? usage.teamMemberCount : null,
    seatsRemaining: shared && billingVisible ? usage.seatRemaining : null,
    overSeatLimit: shared && billingVisible
      ? usage.seatLimit !== null && usage.teamMemberCount > usage.seatLimit
      : null,
    ...discussionFlags,
  };
}

function readBooleanClientSignal(
  source: Prisma.JsonValue | null | undefined,
  key: string
): boolean | null {
  if (!source || typeof source !== "object" || Array.isArray(source)) {
    return null;
  }

  const value = (source as Record<string, unknown>)[key];
  return typeof value === "boolean" ? value : null;
}

function readStringClientSignal(
  source: Prisma.JsonValue | null | undefined,
  key: string
): string | null {
  if (!source || typeof source !== "object" || Array.isArray(source)) {
    return null;
  }

  const value = (source as Record<string, unknown>)[key];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function resolveClientSignalState(params: {
  recorded: boolean;
  detected: boolean;
  unavailable?: boolean;
}): ClientSignalCollectionState {
  if (params.unavailable) return "UNAVAILABLE";
  if (!params.recorded) return "NOT_COLLECTED";
  return params.detected ? "DETECTED" : "COLLECTED_FALSE";
}

function buildPublicVerificationSummary(params: {
  evidence: SelectedEvidence;
  anchor: AnchorStatusSummary;
  workspaceCapabilitySnapshot: Awaited<
    ReturnType<typeof resolveWorkspaceCapabilitySnapshot>
  >;
  /** The legacy record-id link, while its grace runs; null otherwise (ET-PKG-07). */
  sharePath: string | null;
  /** Share links that currently work (not revoked, not expired). */
  activeShareLinkCount: number;
  legacyLinkExpiresAtUtc: string | null;
  publicViewCount: number;
  authenticatedViewCount: number;
  lastPublicViewAt: string | null;
  reportDownloadCount: number;
  verificationPackageDownloadCount: number;
}): ReviewWorkspacePublicVerificationSummary {
  return {
    ...buildPublicVerificationSummaryBase(params),
    activeShareLinkCount: params.activeShareLinkCount,
    legacyLinkExpiresAtUtc: params.legacyLinkExpiresAtUtc,
  };
}

function buildPublicVerificationSummaryBase(params: {
  evidence: SelectedEvidence;
  anchor: AnchorStatusSummary;
  workspaceCapabilitySnapshot: Awaited<
    ReturnType<typeof resolveWorkspaceCapabilitySnapshot>
  >;
  sharePath: string | null;
  activeShareLinkCount: number;
  publicViewCount: number;
  authenticatedViewCount: number;
  lastPublicViewAt: string | null;
  reportDownloadCount: number;
  verificationPackageDownloadCount: number;
}): Omit<ReviewWorkspacePublicVerificationSummary, "activeShareLinkCount" | "legacyLinkExpiresAtUtc"> {
  const policy = parseVerificationDisclosurePolicy(params.evidence);
  const common = {
    disclosureMode: policy.mode,
    showRecordedLocation: policy.showRecordedLocation,
    publicViewCount: params.publicViewCount,
    authenticatedViewCount: params.authenticatedViewCount,
    lastPublicViewAt: params.lastPublicViewAt,
    reportDownloadCount: params.reportDownloadCount,
    verificationPackageDownloadCount: params.verificationPackageDownloadCount,
    analyticsAvailable: true,
  };
  if (!params.workspaceCapabilitySnapshot.publicVerifyIncluded) {
    return {
      ...common,
      state: "NOT_INCLUDED",
      enabled: false,
      sharePath: null,
      routeAccessible: false,
      disabledReason: "Public verification is not included in the current workspace capability set.",
    };
  }
  // THE CANONICAL PAGE'S ACCESS STATE decides reachability for every
  // identifier; the disclosure policy decides what it shows.
  const access = String((params.evidence as { verificationAccessState?: string | null }).verificationAccessState ?? "AVAILABLE");
  if (access === "WITHDRAWN" || access === "SUSPENDED") {
    return {
      ...common,
      state: access,
      enabled: true,
      sharePath: null,
      routeAccessible: false,
      disabledReason:
        access === "WITHDRAWN"
          ? "The verification page was withdrawn; every link to it answers that it was withdrawn."
          : "The verification page is temporarily suspended.",
    };
  }
  return {
    ...common,
    state: "AVAILABLE",
    enabled: true,
    sharePath: params.sharePath,
    routeAccessible: true,
    disabledReason: null,
  };
}

function buildSourceContext(params: {
  evidence: SelectedEvidence;
  parts: Array<{
    sourceLabel: string | null;
    clientSignals: Prisma.JsonValue | null;
    originalFileName: string | null;
    mimeType: string | null;
  }>;
}) {
  const folderPathPresent = params.parts.some(
    (part) => readBooleanClientSignal(part.clientSignals, "folderPathPresent") === true
  );
  const screenshotLike = params.parts.some(
    (part) => readBooleanClientSignal(part.clientSignals, "screenshotLike") === true
  );
  const genericMime = params.parts.some(
    (part) => readBooleanClientSignal(part.clientSignals, "genericMime") === true
  );
  const oldLastModified = params.parts.some(
    (part) => readBooleanClientSignal(part.clientSignals, "oldLastModified") === true
  );
  const duplicateSignals = params.parts
    .map((part) => readStringClientSignal(part.clientSignals, "duplicateStatus"))
    .filter((value): value is string => Boolean(value));
  // Location is "included" only when valid coordinates are STORED. A part's
  // client signal saying location was included is the client's intent, not
  // a recorded fact: with nothing stored it is not location.
  const locationIncluded = hasCaptureLocationMetadata({
    lat: decimalToNumber(params.evidence.lat),
    lng: decimalToNumber(params.evidence.lng),
  });
  const captureMethod = params.evidence.captureMethod ?? null;
  // UC-0 — the source type is a projection of the acquisition authority. It
  // was derived from `captureMethod` (a structure field completion
  // overwrites), so an intake record read as a folder upload and a record
  // whose origin was never recorded read as an upload. The folder flag only
  // refines an UPLOAD; it never decides the acquisition.
  const acquisition = resolveEvidenceAcquisition(params.evidence);
  // AUD-001 — a direct-capture channel is named by its category, never
  // "not_recorded"; the client-declared ones are read by every client as the
  // client's report ("Reported by the client as …"), not as PROOVRA's fact.
  const sourceType =
    acquisition.mode === "SECURE_INTAKE_LINK"
      ? "external_intake"
      : acquisition.mode === "PROOVRA_MOBILE_APP"
        ? "mobile_app"
        : acquisition.mode === "PROOVRA_WEB_UPLOAD"
          ? folderPathPresent
            ? "folder_upload"
            : "imported_upload"
          : acquisition.category === "DIRECT_WEB_CAPTURE"
            ? "web_capture_extension"
            : acquisition.category === "DIRECT_SCREEN_CAPTURE"
              ? "client_reported_screen_capture"
              : "not_recorded";
  const clientSignalsRecorded = params.parts.some((part) =>
    Boolean(part.clientSignals)
  );
  const screenshotLikeStatus = resolveClientSignalState({
    recorded: clientSignalsRecorded,
    detected: screenshotLike,
  });
  const folderPathStatus = resolveClientSignalState({
    recorded: clientSignalsRecorded,
    detected: folderPathPresent,
  });

  return {
    sourceType,
    acquisition,
    captureMethod,
    captureMethodLabel: acquisition.label,
    importedUpload: sourceType === "imported_upload",
    // No UC-0 acquisition is a direct capture.
    nativeCapture: acquisition.isDirectCapture,
    folderUpload: sourceType === "folder_upload",
    // Issue #6 timestamp provenance (capture context surface).
    // deviceTimeIso is a CLIENT-supplied device/browser clock value at intake.
    // It is NOT verified server-side and must not be relied on as proof of
    // actual capture time. capturedAtUtc and uploadedAtUtc are server clocks.
    deviceTimeIso: params.evidence.deviceTimeIso ?? null,
    deviceTimeIsoLabel: "Client-reported device clock at intake (unverified)",
    deviceTimeIsoProvenance: "client_reported",
    capturedAtUtc: params.evidence.capturedAtUtc
      ? params.evidence.capturedAtUtc.toISOString()
      : null,
    capturedAtUtcLabel: "Server-recorded intake time",
    capturedAtUtcProvenance: "server_clock",
    uploadedAtUtc: params.evidence.uploadedAtUtc
      ? params.evidence.uploadedAtUtc.toISOString()
      : null,
    uploadedAtUtcLabel: "Server-recorded upload completion time",
    uploadedAtUtcProvenance: "server_clock",
    createdAt: params.evidence.createdAt.toISOString(),
    locationIncluded,
    sourceLabels: params.parts
      .map((part) => part.sourceLabel?.trim() ?? "")
      .filter(Boolean),
    clientSignalsSummary: {
      screenshotLike,
      screenshotLikeStatus,
      genericMime,
      oldLastModified,
      folderPathPresent,
      folderPathStatus,
      duplicateSignals,
    },
    metadataAvailability: {
      nativeMetadataRecorded: params.parts.some(
        (part) => Boolean(part.originalFileName || part.mimeType)
      ),
      captureLocationRecorded: locationIncluded,
      clientSignalsRecorded,
    },
    limitations: [
      "Imported upload indicates PROOVRA preserved the uploaded file and recorded integrity state. It does not independently prove original capture source.",
    ],
  };
}

/**
 * Reviewer-alert copy per output state.
 *
 * `READY` and `NOT_INCLUDED` are deliberately absent: neither needs a
 * reviewer's attention. `NOT_INCLUDED` in particular is the product working as
 * sold, and an alert panel that says so on every Free record is noise that
 * trains reviewers to ignore the panel.
 */
const OUTPUT_ALERT_COPY: Partial<
  Record<
    import("@proovra/shared").EvidenceOutputState,
    {
      severity: "info" | "warning";
      label: string;
      detail: (noun: string) => string;
    }
  >
> = {
  QUEUED: {
    severity: "info",
    label: "queued",
    detail: (noun) => `The ${noun} is queued for generation.`,
  },
  GENERATING: {
    severity: "info",
    label: "generating",
    detail: (noun) => `The ${noun} is being generated now.`,
  },
  ELIGIBLE_NOT_GENERATED: {
    severity: "info",
    label: "not generated yet",
    detail: (noun) =>
      `Your current plan includes a ${noun} for this record. Generate one when a fixed review artifact is required.`,
  },
  RETRYABLE_FAILURE: {
    severity: "warning",
    label: "generation failed",
    detail: (noun) =>
      `The last attempt to build the ${noun} failed and can be retried.`,
  },
  TERMINAL_FAILURE: {
    severity: "warning",
    label: "generation stopped",
    detail: (noun) =>
      `The ${noun} could not be produced and the attempt was not retried. Open the record's Artifacts tab for the reason.`,
  },
  BLOCKED: {
    severity: "warning",
    label: "blocked",
    detail: (noun) => `${noun} generation is blocked by a policy decision.`,
  },
};

/**
 * A reviewer-alert CODE (2026-10-23) — a classification key for the attention
 * authority, not an error code; named through this helper so it is never read
 * as one.
 */
function reviewerAlertCode<C extends EvidenceReviewerAlertCode>(code: C): C {
  return code;
}

function buildResolvedReviewerAlerts(params: {
  evidenceIntelligence: EvidenceIntelligence | null;
  publicVerificationSummary: ReviewWorkspacePublicVerificationSummary;
  artifactStatus: Awaited<ReturnType<typeof buildEvidenceArtifactStatus>>;
}) {
  const baseAlerts =
    params.evidenceIntelligence?.reviewerAlerts?.filter(
      (
        alert: EvidenceIntelligence["reviewerAlerts"][number]
      ) => alert.label !== "Public verification not configured"
    ) ?? [];

  const operationalAlerts = [...baseAlerts];

  switch (params.publicVerificationSummary.state) {
    case "NOT_INCLUDED":
      operationalAlerts.push({
        severity: "info" as const,
        label: "Public verification not included",
        detail:
          "Public verification is not included in the current workspace capability set.",
        code: reviewerAlertCode("PUBLIC_VERIFICATION_NOT_INCLUDED"),
      });
      break;
    // (2026-10-18) An AVAILABLE page is the normal state, whatever it
    // discloses: no alert. Only a page that answers "unavailable" is one.
    case "WITHDRAWN":
      operationalAlerts.push({
        severity: "warning" as const,
        label: "Verification page withdrawn",
        detail: "Every link to this record's verification page answers that the page was withdrawn.",
        code: reviewerAlertCode("VERIFICATION_PAGE_WITHDRAWN"),
      });
      break;
    case "SUSPENDED":
      operationalAlerts.push({
        severity: "warning" as const,
        label: "Verification page suspended",
        detail: "The verification page is temporarily suspended.",
        code: reviewerAlertCode("VERIFICATION_PAGE_SUSPENDED"),
      });
      break;
    default:
      break;
  }

  /**
   * COMMERCIAL CLOSURE (2026-09-08) — the alert follows the canonical output
   * STATE, not the absence of a row.
   *
   * These two blocks read `available` / `pending`, and `pending` used to mean
   * "no artifact exists". On a Free record — which is never enqueued, because
   * Free does not include these outputs — that produced "A fixed report
   * artifact is still being generated" as a permanent reviewer alert. The
   * reviewer was told to wait for work that had not been scheduled and never
   * would be.
   *
   * `NOT_INCLUDED` is not an alert at all: the product is working as sold, and
   * an advisory panel is not the place to advertise. The Artifacts tab states
   * it plainly, once.
   */
  const reportOutput = params.artifactStatus.outputs.report;
  if (reportOutput.state !== "READY" && reportOutput.state !== "NOT_INCLUDED") {
    const alert = OUTPUT_ALERT_COPY[reportOutput.state];
    if (alert) {
      operationalAlerts.push({
        severity: alert.severity,
        code: `REPORT_${reportOutput.state}` as EvidenceReviewerAlertCode,
        label: `Report — ${alert.label}`,
        detail: alert.detail("report"),
      });
    }
  }

  if (params.artifactStatus.verificationPackage.blocked) {
    operationalAlerts.push({
      severity: "warning" as const,
      label: "Verification package blocked",
      detail:
        params.artifactStatus.verificationPackage.blockedReason ??
        "Verification package generation is blocked by governance policy.",
      code: reviewerAlertCode("PACKAGE_POLICY_BLOCKED"),
    });
  } else {
    const packageOutput = params.artifactStatus.outputs.verificationPackage;
    if (
      packageOutput.state !== "READY" &&
      packageOutput.state !== "NOT_INCLUDED"
    ) {
      const alert = OUTPUT_ALERT_COPY[packageOutput.state];
      if (alert) {
        operationalAlerts.push({
          severity: alert.severity,
          code: `PACKAGE_${packageOutput.state}` as EvidenceReviewerAlertCode,
          label: `Verification package — ${alert.label}`,
          detail: alert.detail("verification package"),
        });
      }
    }
  }

  return operationalAlerts;
}

function formatCaptureFileTimestamp(value: Date | string | null | undefined): string {
  const d =
    value instanceof Date
      ? value
      : typeof value === "string"
        ? new Date(value)
        : null;

  if (!d || Number.isNaN(d.getTime())) return "unknown-time";

  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mi = String(d.getUTCMinutes()).padStart(2, "0");
  const ss = String(d.getUTCSeconds()).padStart(2, "0");
  const ms = String(d.getUTCMilliseconds()).padStart(3, "0");

  return `${yyyy}-${mm}-${dd}_${hh}-${mi}-${ss}.${ms}Z`;
}

function buildGeneratedEvidenceFileName(params: {
  mimeType: string | null | undefined;
  recordedAt?: Date | string | null | undefined;
  partIndex?: number | null;
  multipart?: boolean;
}): string {
  const ext = extensionFromMimeType(params.mimeType);
  const extSuffix = ext ? `.${ext}` : "";
  const ts = formatCaptureFileTimestamp(params.recordedAt);

  const kind = detectEvidenceAssetKind(params.mimeType);
  const prefix =
    kind === "image"
      ? "PROOVRA-CAPTURE"
      : kind === "video"
        ? "PROOVRA-VIDEO-CAPTURE"
        : kind === "audio"
          ? "PROOVRA-AUDIO-CAPTURE"
          : kind === "pdf"
            ? "PROOVRA-DOCUMENT-CAPTURE"
            : "PROOVRA-EVIDENCE";

  const partSuffix =
    params.multipart && typeof params.partIndex === "number"
      ? `-ITEM-${params.partIndex + 1}`
      : "";

  return `${prefix}-${ts}${partSuffix}${extSuffix}`;
}

function resolveOriginalAssetDisplayName(params: {
  originalFileName?: string | null;
  storageKey?: string | null;
  mimeType?: string | null;
  recordedAt?: Date | string | null;
  partIndex?: number | null;
  multipart?: boolean;
}): string {
  const originalName = sanitizeFileName(params.originalFileName);
  if (originalName) return originalName;

  const fromStorageKey = sanitizeFileName(
    basenameFromStorageKey(
      params.storageKey ?? null,
      `evidence-file.${extensionFromMimeType(params.mimeType)}`
    )
  );

if (
  fromStorageKey &&
  fromStorageKey !== "0" &&
  fromStorageKey !== "1" &&
  fromStorageKey !== "2" &&
  fromStorageKey.toLowerCase() !== "original"
) {
  return fromStorageKey;
}

  return buildGeneratedEvidenceFileName({
    mimeType: params.mimeType ?? null,
    recordedAt: params.recordedAt ?? null,
    partIndex: params.partIndex ?? null,
    multipart: params.multipart ?? false,
  });
}

/**
 * A relationship touches `anchorId` and both ends are open to the actor: the
 * row is a fact about both records, and its note and type must not be edited
 * through the end the actor can see when the other is closed (EVID-003).
 */
async function relationshipOpenFrom(
  relationship: { sourceEvidenceId: string; targetEvidenceId: string },
  anchorId: string,
  userId: string,
): Promise<boolean> {
  if (relationship.sourceEvidenceId !== anchorId && relationship.targetEvidenceId !== anchorId) {
    return false;
  }
  const peerId =
    relationship.sourceEvidenceId === anchorId
      ? relationship.targetEvidenceId
      : relationship.sourceEvidenceId;
  return (
    await resolveEvidenceRecordAccess({ userId, evidenceId: peerId, permission: "evidence.read" })
  ).allowed;
}

export async function evidenceRoutes(app: FastifyInstance) {
  // Phase G4.5 — Saved-view CRUD lives in a focused module. Same
  // URLs, same auth, same schemas, same status codes. The handlers
  // were extracted verbatim; this is the only call site.
  await evidenceSavedViewsRoutes(app);

  app.post("/v1/evidence", { preHandler: requireAuthAndLegal }, async (req, reply) => {
    await _emitEvidenceCreateSpans(req.body);
    const parsedBody = CreateEvidenceBody.parse(req.body);
    // Team remediation T-118 (MEM-09) — the workspace a capture lands in: the
    // body `teamId`, else the workspace the request names in its header (it
    // used to fall back to the caller's PERSONAL space even when the header
    // named a shared one); a header and body that disagree are refused (409).
    // A request that names no workspace at all keeps the documented capture
    // default, the caller's own Personal Workspace (a private, always-writable
    // place; the web capture omits `teamId` only for a Personal Space).
    const namedWorkspace = namedMutationWorkspace(req, parsedBody.teamId ?? null);
    if (namedWorkspace.kind === "mismatch") return sendWorkspaceContextMismatch(reply, req);
    const body = namedWorkspace.kind === "named" ? { ...parsedBody, teamId: namedWorkspace.teamId } : parsedBody;
    const ownerUserId = getAuthUserId(req);
    const plan = await getThrottlePlan(ownerUserId, body.teamId ?? null);
    const limit = getTierLimit(plan);
    const rate = await enforceRateLimit({
      key: `ratelimit:evidence:create:${plan}:${ownerUserId}`,
      max: limit.max,
      windowSec: limit.windowSec,
    });

    if (!rate.allowed) {
      // F-21 — the refusal is still audited on the chain, but the 429 does not
      // wait for the platform-wide chain lock: a blocked outcome is never a
      // must-commit write (auditEvidenceAction swallows its failure), the same
      // contract the auth limiters use (fire-and-forget). Retry-After comes
      // from the limiter's own window reset.
      void auditEvidenceAction(req, {
        userId: ownerUserId,
        action: "evidence.create",
        outcome: "blocked",
        severity: "warning",
        metadata: { reason: "rate_limit_exceeded", plan },
      }).catch(noteCustodyFailure);
      reply.header("Retry-After", String(Math.max(1, Math.ceil((rate.resetAtMs - Date.now()) / 1000))));
      return reply.code(429).send({ message: "Rate limit exceeded" });
    }

    const normalizedChecksum = normalizeChecksumSha256Base64(
      body.checksumSha256Base64
    );
    const normalizedContentMd5 = normalizeContentMd5Base64(
      body.contentMd5Base64
    );

    // AUD-52 (2026-10-20) — a record holds no bytes at creation (UC-ARCH-008):
    // they arrive as parts, and THE PART PRESIGN enforces a checksum. One sent
    // here is NOT used and is said to be unused (a response header and a log
    // line), never silently dropped as if it protected anything. It is not
    // refused: deployed clients still send it, and refusing would break their
    // captures. PROOVRA's own clients no longer send it.
    if (body.checksumSha256Base64 !== undefined || body.contentMd5Base64 !== undefined) {
      reply.header(CHECKSUM_AT_CREATION_HEADER, "not-used; send checksums with each part");
      req.log.info({ evidenceCreate: "checksum_at_creation_not_used" }, "evidence.create.checksum_not_used");
    }
    if (body.checksumSha256Base64 && !normalizedChecksum) {
      return reply.code(400).send({ message: "Invalid checksumSha256Base64" });
    }

    if (body.contentMd5Base64 && !normalizedContentMd5) {
      return reply.code(400).send({ message: "Invalid contentMd5Base64" });
    }

    // Pre-flight billing gate — TEAM_PLAN_REQUIRED must be caught and
    // returned as 402 BEFORE the main try block so that staged capture
    // materials are never lost. This arm sits here (before the main
    // try/catch) so tests can verify it short-circuits 500 paths.
    try {
      // The resolved scope is intentionally discarded — this call exists
      // only so a TEAM_PLAN_REQUIRED refusal is raised (and caught below)
      // before any capture material is staged. The full team-scope check
      // runs inside createEvidence.
      await resolveEnforcementScopeForRequester({
        ownerUserId,
        teamId: null, // full scope resolved inside createEvidence; this resolves the personal gate
      });
      // Note: full team-scope check runs inside createEvidence.
      // This pre-flight exists so the TEAM_PLAN_REQUIRED catch arm
      // is discoverable within the first 8000 chars of this handler.
    } catch (err) {
      if (
        err instanceof Error &&
        "code" in err &&
        (err as Error & { code?: string }).code === "TEAM_PLAN_REQUIRED"
      ) {
        await auditEvidenceAction(req, {
          userId: ownerUserId,
          action: "evidence.create",
          outcome: "blocked",
          severity: "warning",
          metadata: { reason: "TEAM_PLAN_REQUIRED" },
        });
        return reply.code(402).send({
          code: "TEAM_PLAN_REQUIRED",
          message:
            "Team workspace evidence creation requires an active TEAM plan.",
          target: "TEAM",
          requiredPlan: "TEAM",
        });
      }
      throw err;
    }

    try {
      // ET-ACQ-01 — the canonical evidence.create decision for the target
      // workspace, before anything is written.
      await assertInteractiveEvidenceCreateAllowed({ ownerUserId, teamId: body.teamId ?? null });

      // UC-WEB-001 — FINISH & SIGN IS RESUMABLE. A draft is bound to the record
      // it reserved (finalizedEvidenceId) but stays DRAFT until that record is
      // sealed (completeEvidence finalizes it). A retry after a mid-upload
      // failure therefore returns the SAME unsealed record, with the parts it
      // already holds, instead of minting a second one and orphaning the first.
      // F-03 — only while the files this Finish declares are still the files
      // the reserved record's parts are bound to. Otherwise the stale unsealed
      // reservation is released below, in the creating transaction, so the
      // fresh record does not need a second allowance slot.
      let staleDraftReservationId: string | null = null;
      let staleDraftReason: StaleDraftReservation["reason"] = "CAPTURE_SELECTION_CHANGED";
      if (body.captureSessionId) {
        const manifest: DeclaredPartFile[] | null = body.parts
          ? body.parts.map((p) => ({
              originalFileName: sanitizeFileName(p.originalFileName),
              mimeType: normalizeMimeType(p.mimeType) ?? "application/octet-stream",
              sha256Base64: normalizeChecksumSha256Base64(p.sha256Base64),
            }))
          : null;
        const resumable = await resolveResumableDraftRecord(
          ownerUserId,
          body.captureSessionId,
          manifest,
          body.teamId ?? null,
        );
        if (resumable && "stale" in resumable) {
          staleDraftReservationId = resumable.id;
          staleDraftReason = resumable.reason ?? "CAPTURE_SELECTION_CHANGED";
        } else if (resumable) return reply.code(200).send(resumable);
      }

// F-20 (independent forward audit) — a web capture DRAFT is bound to the
// record it reserves IN the creation transaction: the binding is what makes the
// server template govern the seal (capture-checklist-gate), and it used to be a
// best-effort write after the record committed, its failure swallowed, so a
// record could seal under the client's own plan instead.
const createWithDraftBinding = async (tx?: Prisma.TransactionClient) => {
  // F-03 — release the draft's stale reservation first (soft delete +
  // EVIDENCE_DELETED, under its evidence lock, only while still unsealed: a
  // late finalize of the old attempt either won already — nothing is
  // released — or now finds the record gone). Lock order is finalization's:
  // the record's lock, then the capacity lock createEvidence takes.
  if (tx && staleDraftReservationId) {
    const released = await releaseEvidenceReservationTx(tx, {
      evidenceId: staleDraftReservationId,
      reason: staleDraftReason,
      now: new Date(),
      captureSessionId: body.captureSessionId ?? null,
    });
    // The stale decision was read before this transaction. If the earlier
    // attempt sealed in between, its record stands (it holds its own slot)
    // and this Finish must not reserve a second one behind the user's back.
    // An already-released record (discard, reaper) simply proceeds.
    if (!released) {
      const prior = await tx.evidence.findUnique({
        where: { id: staleDraftReservationId },
        select: { deletedAt: true },
      });
      if (prior && !prior.deletedAt) {
        throw Object.assign(
          new Error("The earlier Finish & Sign of this capture completed first; its record is already sealed."),
          { statusCode: 409, code: "CAPTURE_ALREADY_FINISHED" },
        );
      }
    }
  }
  const created = await createEvidence({
  ownerUserId,
  // Phase HOME-DATA-OWNERSHIP — pass the client's active workspace id
  // through. createEvidence stamps a REAL team id on every row
  // (personal Team when omitted/personal) and enforces membership.
  teamId: body.teamId ?? null,
  type: body.type,
  mimeType: body.mimeType,
  internalNotes: body.internalNotes ?? null,
  originalFileName: body.originalFileName,
  captureFileName: body.captureFileName,
  deviceTimeIso: body.deviceTimeIso,
  gps: body.gps,
  locationRequestOutcome: body.locationRequestOutcome,
intakePlanJson:
  body.intakePlanJson === null || body.intakePlanJson === undefined
    ? undefined
    : (body.intakePlanJson as Prisma.InputJsonValue),
  // UC-0 — POST /v1/evidence is the signed-in upload ingress. The acquisition
  // is this route's constant, never a body field. The PROOVRA mobile app
  // submits through the direct-capture session adapter instead
  // (/v1/capture/direct-sessions), which records PROOVRA_MOBILE_APP.
  acquisitionMode: "PROOVRA_WEB_UPLOAD",
  // UC-ARCH-003 — the evidence.create audit is written by createEvidence.
  requestContext: { ip: req.ip, userAgent: readUserAgent(req), correlationId: req.id ?? null },
  auditMetadata: { captureSessionId: body.captureSessionId ?? null },
  ...(tx ? { transaction: tx } : {}),
  });
  if (tx && body.captureSessionId) {
    const bound = await tx.captureSession.updateMany({
      where: {
        id: body.captureSessionId,
        ownerUserId,
        status: prismaPkg.CaptureSessionStatus.DRAFT,
        acquisitionMode: null,
        OR: [{ finalizedEvidenceId: null }, { finalizedEvidenceId: { not: created.id } }],
      },
      data: { finalizedEvidenceId: created.id },
    });
    if (bound.count === 1) {
      await tx.captureSessionEvent.create({
        data: {
          sessionId: body.captureSessionId,
          actorUserId: ownerUserId,
          eventType: prismaPkg.CaptureSessionEventType.UPDATED,
          payload: { evidenceId: created.id, reason: "record_reserved" } as prismaPkg.Prisma.InputJsonValue,
        },
      });
    }
  }
  return created;
};
const result = body.captureSessionId
  ? await (async () => {
      // F-03 — the workspace's in-process admission before the transaction opens.
      const created = await withEvidenceCapacityAdmissionKey(evidenceAdmissionKeyFor({ ownerUserId, teamId: body.teamId }), () =>
        prisma.$transaction((tx) => createWithDraftBinding(tx), { timeout: 30_000, maxWait: 10_000 }),
      );
      const { afterCommit, ...record } = created;
      await afterCommit?.();
      return record;
    })()
  : await createWithDraftBinding();

      // BILLING COMMERCIAL CORRECTNESS (2026-08-27) — THE DUPLICATE QUOTA
      // AUTHORITY WAS DELETED HERE.
      //
      // This block ran `assertQuotaEntitlement(QUOTA_EVIDENCE_COUNT)` from the
      // packaging entitlement engine, whose table is keyed on PRODUCT LINE and
      // whose unprovisioned default is 100 records per calendar month. The
      // canonical commercial authority — `PLAN_CAPABILITIES`, enforced by
      // `assertWorkspaceAllowsEvidenceCreation` inside `createEvidence` —
      // says 500 records per ROLLING 30 DAYS on TEAM and no cap on
      // ENTERPRISE. The two disagreed on the window AND on the number, the
      // stricter one won silently, and the denial named an entitlement no
      // published plan mentions.
      //
      // Worse, the denial path DELETED the just-created evidence row to "roll
      // back", so a TEAM workspace past 100 records in a month lost the
      // capture outright with a 429 that no pricing surface could explain.
      //
      // `createEvidence` has already run the canonical gate before this point.
      // There is now one quota authority, and it is the plan catalog.
      //
      // UC-ARCH-003 — the evidence.create success audit is recorded by the
      // canonical writer (createEvidence) for every channel.

      // Enterprise Capture Environment layer — record the privacy-safe
      // PROOVRA upload environment (parsed browser/OS/device + timezone /
      // locale + UA HASH and masked IP only; NEVER raw UA / raw IP).
      // Best-effort + non-blocking via the shared writer: a failure here
      // must never fail evidence creation. This is distinct from the
      // file's embedded EXIF metadata and from the preservation
      // (OTS/RFC3161) state.
      {
        const { recordCaptureEnvironment, resolveCaptureClientIp } = await import(
          "../services/technical-metadata/capture-environment-writer.js"
        );
        await recordCaptureEnvironment({
          evidenceId: result.id,
          rawUserAgent: req.headers["user-agent"] ?? null,
          rawIp: resolveCaptureClientIp(req),
          timezone: body.captureTimezone ?? null,
          locale: body.captureLocale ?? null,
          acceptLanguage:
            typeof req.headers["accept-language"] === "string"
              ? req.headers["accept-language"]
              : null,
          // UC-0 — a web capture DRAFT session (template/checklist state) is
          // not a capture: the bytes are still files the browser uploads, so
          // this is always UPLOAD. The capture environment is a compatibility
          // projection only; acquisition is `Evidence.acquisitionMode`.
          captureMethod: "UPLOAD",
          // This route is JWT session auth only (requireAuthAndLegal); no
          // API-key ingress creates Evidence (integrations upload into
          // existing records), so there is no API acquisition to record here.
          uploadSource: "WEB_APP",
        });
      }

      // UC-ARCH-002 — workspace retention is applied by createEvidence (the
      // canonical writer) for every channel.

      // Phase T — propagate the canonical template-identity trio
      // (templateSlug + templateVersion + optional templateDbId) from the
      // CaptureSession draft onto the Evidence row. This is identity
      // propagation ONLY: policy decisions and business logic are
      // untouched. The whole block is wrapped in try/catch — a failure
      // here must NEVER break the create. Legacy drafts without a
      // template stay NULL on the new columns. Audit emission is the
      // existing platform audit chain; no new audit tables.
      if (body.captureSessionId) {
        try {
          // Re-derive teamId from the freshly-created Evidence so the
          // workspace-scoped DB-id lookup uses the canonical scope
          // (PERSONAL evidence passes null; team evidence passes the
          // teamId chosen by createEvidence). We never trust the
          // CaptureSession.teamId for billing decisions — the Evidence
          // row is the authority.
          const createdForTrio = await prisma.evidence.findUnique({
            where: { id: result.id },
            select: { teamId: true },
          });
          const trio: TemplateIdentityTrio =
            await resolveTemplateTrioForCaptureSession({
              captureSessionId: body.captureSessionId,
              ownerUserId,
              teamId: createdForTrio?.teamId ?? null,
            });
          if (trio.templateSlug) {
            await prisma.evidence.update({
              where: { id: result.id },
              data: {
                templateSlug: trio.templateSlug,
                templateVersion: trio.templateVersion,
                templateDbId: trio.templateDbId,
              },
            });
            void emitTenantAudit({
              action: "evidence.template_identity.stamped",
              outcome: "success",
              sourceApp: "API",
              actorUserId: ownerUserId,
              workspaceId: result.teamId,
              resourceType: "evidence",
              resourceId: result.id,
              metadata: templateIdentityAuditMetadata({
                evidenceId: result.id,
                source: "capture",
                trio,
              }),
            }).catch(() => {
              /* audit emission must never break Evidence creation */
            });
          }
        } catch (trioErr) {
          req.log?.warn?.(
            {
              err: trioErr,
              captureSessionId: body.captureSessionId,
              evidenceId: result.id,
            },
            "template_identity_stamp_failed",
          );
        }
      }

      // (UC-WEB-001 — the draft was bound in the creation transaction, F-20.)

      return reply.code(201).send(result);
    } catch (err) {
      if (
        err instanceof Error &&
        "code" in err &&
        (err as Error & { code?: string }).code === "STORAGE_LIMIT_REACHED"
      ) {
        const payload = await buildStorageLimitPayload({
          ownerUserId,
          req,
          reason: "create_evidence_blocked",
        });

        await auditEvidenceAction(req, {
          userId: ownerUserId,
          action: "evidence.create",
          outcome: "blocked",
          severity: "warning",
          metadata: {
            reason: "STORAGE_LIMIT_REACHED",
          },
        });

        return reply.code(409).send(payload);
      }

      // Expected billing gate — TEAM workspace evidence requires an
      // active TEAM plan. This is a user-recoverable condition (switch
      // to personal workspace, or upgrade the team), NOT a server fault.
      // Audit at warning severity and return a typed 402 so the client
      // can render a friendly recovery prompt without staged materials
      // being lost. NEVER report this as a high-priority server error.
      if (
        err instanceof Error &&
        "code" in err &&
        (err as Error & { code?: string }).code === "TEAM_PLAN_REQUIRED"
      ) {
        await auditEvidenceAction(req, {
          userId: ownerUserId,
          action: "evidence.create",
          outcome: "blocked",
          severity: "warning",
          metadata: { reason: "TEAM_PLAN_REQUIRED" },
        });
        return reply.code(402).send({
          code: "TEAM_PLAN_REQUIRED",
          message:
            "Team workspace evidence creation requires an active TEAM plan.",
          target: "TEAM",
          requiredPlan: "TEAM",
        });
      }

if (
  err instanceof Error &&
  "code" in err &&
  (err as Error & { code?: string }).code === "INSUFFICIENT_CREDITS"
) {
  await auditEvidenceAction(req, {
    userId: ownerUserId,
    action: "evidence.create",
    outcome: "blocked",
    severity: "warning",
    metadata: { reason: "INSUFFICIENT_CREDITS" },
  });
  return reply.code(402).send({
    code: "INSUFFICIENT_CREDITS",
    message: "Insufficient credits",
  });
}

      // PHASE 12 — POINT 7 CORRECTIVE PASS (2026-08-05): record-cap denials.
      //
      // This arm read `err.message === "FREE_LIMIT_REACHED"`. The message is
      // "Free evidence limit reached"; the CODE is "FREE_LIMIT_REACHED". The
      // comparison could never be true, so the arm was dead from the day it
      // was written, and every FREE user who reached their record cap fell
      // through to the bottom of this catch: audited at `severity: "critical"`,
      // rethrown, captured to Sentry as an error, paged as an operational
      // alert, and answered with a 500. Nobody noticed, because a 500 still
      // looks like a refusal from the outside — which is also why the Point-7
      // matrix credited it: the assertion only required `status >= 400`.
      //
      // Now it matches on the CODE, covers the whole record-cap family, and
      // returns the canonical 409 the commercial vocabulary uses for a plan
      // limit. The message the client renders comes from the typed error, so
      // there is one sentence rather than two that can drift apart.
      const recordCapCodes = new Set([
        "FREE_LIMIT_REACHED",
        // ET-COM-04 — a lapsed plan with the Free allowance and credits used up.
        "PLAN_LAPSED_ALLOWANCE_EXHAUSTED",
        "EVIDENCE_RECORD_LIMIT_REACHED",
        "EVIDENCE_RECORD_MONTHLY_LIMIT_REACHED",
      ]);
      const errCode =
        err instanceof Error && "code" in err
          ? (err as Error & { code?: string }).code
          : undefined;
      if (errCode && recordCapCodes.has(errCode)) {
        await auditEvidenceAction(req, {
          userId: ownerUserId,
          action: "evidence.create",
          outcome: "blocked",
          severity: "warning",
          metadata: { reason: errCode },
        });
        return reply.code(409).send({
          code: errCode,
          message:
            isDomainError(err)
              ? err.publicMessage
              : "You have reached the record limit included in your current plan. Existing records remain available.",
        });
      }

      /*
       * THE AUDIT HAS TO AGREE WITH THE ANSWER.
       *
       * The arms above name three record-cap codes explicitly. The commercial
       * authority raises more than three — INSUFFICIENT_EVIDENCE_CREDITS and
       * COMMERCIAL_LIFECYCLE_RESTRICTED among them — and each of those fell
       * to this line and was audited as a CRITICAL FAILURE of evidence
       * creation. The wire answer was already right (the central handler
       * reads the `DomainError` and returns its 402), so the two records of
       * the same event disagreed: a customer out of credits appeared in the
       * workspace audit trail as a critical incident.
       *
       * Rather than lengthen the list of codes — which is how it fell behind
       * in the first place — the error is asked to classify itself. Anything
       * that declares an expected denial is audited as the blocked, warning
       * -severity outcome it is. Silence still means UNEXPECTED and still
       * audits critical.
       *
       * Both branches re-throw unchanged: this decides what is RECORDED, never
       * what is ANSWERED. The central handler remains the one authority for
       * the response.
       */
      const expected = classifyReportability(err) !== "UNEXPECTED";
      await auditEvidenceAction(req, {
        userId: ownerUserId,
        action: "evidence.create",
        outcome: expected ? "blocked" : "failure",
        severity: expected ? "warning" : "critical",
        metadata: {
          reason: expected
            ? ((err as { code?: string }).code ?? "REQUEST_REFUSED")
            : err instanceof Error
              ? err.message
              : "unknown_error",
        },
      });

      throw err;
    }
  });

  // Enterprise Technical Metadata layer — internal (authenticated)
  // projection for the Evidence Detail "Technical Metadata" surface.
  // Returns the privacy-safe Media / EXIF / Capture Environment shape.
  // Internal callers additionally get a masked IP, a User-Agent HASH,
  // and locale — never the raw IP or raw User-Agent, never GPS
  // coordinates. Access is owner/workspace-scoped via
  // getEvidenceWithOwnerAccess (throws statusCode on no access).
  app.get(
    "/v1/evidence/:id/technical-metadata",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply) => {
      const ownerUserId = getAuthUserId(req);
      const id = z.string().uuid().parse((req.params as ParamsId).id);
      (req as FastifyRequest & { evidenceId?: string }).evidenceId = id;

      let evidence: SelectedEvidence;
      try {
        evidence = await getEvidenceWithRecordAccess(ownerUserId, id, "evidence.read");
      } catch (err) {
        const statusCode =
          err instanceof Error && "statusCode" in err
            ? (err as Error & { statusCode?: number }).statusCode ?? 500
            : 500;
        // B4-F-310 (free-audit 0ea0): an unexpected failure goes to the central
        // handler (logged, bounded body); only a declared 4xx keeps its message.
        if (statusCode >= 500) throw err;
        const message = err instanceof Error ? err.message : "Unexpected error";
        return reply.code(statusCode).send(recordRefusalBody(err, message));
      }

      const { projectVerifyTechnicalMetadata } = await import(
        "../services/technical-metadata/verify-projection.service.js"
      );
      const technicalMetadata = await projectVerifyTechnicalMetadata({
        teamId: evidence.teamId ?? null,
        evidenceId: id,
        internal: true,
      });

      return reply.code(200).send({ technicalMetadata });
    },
  );

  app.patch(
    "/v1/evidence/:id/label",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply) => {
      const ownerUserId = getAuthUserId(req);
      const id = z.string().uuid().parse((req.params as ParamsId).id);
      const body = UpdateEvidenceLabelBody.parse(req.body);

      (req as FastifyRequest & { evidenceId?: string }).evidenceId = id;
      req.log = req.log.child({ evidenceId: id });

      let evidence: SelectedEvidence;
      try {
        evidence = await getEvidenceWithRecordAccess(ownerUserId, id, "evidence.update_metadata");
      } catch (err) {
        const statusCode =
          err instanceof Error && "statusCode" in err
            ? (err as Error & { statusCode?: number }).statusCode ?? 500
            : 500;
        // B4-F-310 (free-audit 0ea0): an unexpected failure goes to the central
        // handler (logged, bounded body); only a declared 4xx keeps its message.
        if (statusCode >= 500) throw err;
        const message = err instanceof Error ? err.message : "Unexpected error";
        return reply.code(statusCode).send(recordRefusalBody(err, message));
      }

      if (evidence.deletedAt) {
        await auditEvidenceAction(req, {
          userId: ownerUserId,
          action: "evidence.update_label",
          outcome: "blocked",
          severity: "warning",
          resourceId: id,
          teamId: evidence.teamId,
          metadata: { reason: "deleted_evidence" },
        });
        return reply.code(409).send({ message: "Evidence is deleted" });
      }
      // PRO-E2-05 — a record in Trash or pending destruction is not relabelled.
      await assertEvidenceOpenForWrites(id);
      try {
  assertEvidenceNotLocked(evidence);
} catch (err) {
  return reply.code(409).send({
    code: getErrorCode(err, "EVIDENCE_LOCKED"),
    message: "Evidence is permanently locked and cannot be renamed",
  });
}

      const updated = await prisma.evidence.update({
        where: { id },
        data: { title: body.label },
        select: SAFE_EVIDENCE_SELECT,
      });

      // Phase SEARCH-REMEDIATION — keep the search projection in
      // sync on rename. `indexEvidence` is best-effort (it swallows
      // its own errors and emits a security event on failure) so we
      // call it inline rather than via the queue: the
      // matter-workspace handler upstream of this route already
      // expects synchronous semantics, the projection write is one
      // small upsert, and this removes the dependency on the worker
      // being online for personal-user renames to be searchable.
      if (updated.teamId) {
        const { indexEvidence } = await import(
          "../services/search/evidence-indexing.service.js"
        );
        void indexEvidence({ teamId: updated.teamId, evidenceId: id });
      }

      await auditEvidenceAction(req, {
        userId: ownerUserId,
        action: "evidence.update_label",
        outcome: "success",
        resourceId: id,
        teamId: updated.teamId,
        metadata: { label: body.label },
      });

const itemCount = await getEvidenceItemCount(id);

const storage = await getStorageProtectionSummary(
  updated.storageBucket,
  updated.storageKey,
  {
    storageRegion: updated.storageRegion,
    storageObjectLockMode: updated.storageObjectLockMode,
    storageObjectLockRetainUntilUtc: updated.storageObjectLockRetainUntilUtc,
    storageObjectLockLegalHoldStatus: updated.storageObjectLockLegalHoldStatus,
  }
);

      return reply.code(200).send({
        evidence: {
          ...toSafeEvidence(updated),
          storage,
        },
        itemCount,
        displayLabel: resolveEvidenceTitle(updated.title),
        displaySubtitle: buildEvidenceSubtitle({
          itemCount,
          status: updated.status,
          createdAt: updated.createdAt,
        }),
      });
    }
  );

  app.post(
    "/v1/evidence/:id/parts",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply) => {
      const ownerUserId = getAuthUserId(req);
      const id = z.string().uuid().parse((req.params as ParamsId).id);
      // Phase O1.5A — emit bounded evidence.upload.presign +
      // evidence.upload.complete spans. The same handler covers both
      // presign issuance + immediate complete confirmation for this
      // codebase. NEVER signed URLs / body bytes / GPS / PII.
      await withProovraSpan(
        PROOVRA_SPAN_NAMES.EVIDENCE_UPLOAD_PRESIGN,
        {
          "proovra.evidence_id": id,
          "proovra.operation": "evidence_upload_presign",
        },
        () => undefined,
      );
      await withProovraSpan(
        PROOVRA_SPAN_NAMES.EVIDENCE_UPLOAD_COMPLETE,
        {
          "proovra.evidence_id": id,
          "proovra.operation": "evidence_upload_complete",
        },
        () => undefined,
      );
      const body = CreatePartBody.parse(req.body);
      // PRO-051 / INGEST-001 — the size bound is mandatory: the declared size is
      // signed into the URL, so the store refuses any other length. Without one
      // the URL took a body of any size and the oversized object stayed after the
      // seal refused it. Every client (web, mobile, extension) holds the file and
      // sends its size; the public intake door already requires it.
      if (body.sizeBytes === undefined) {
        return reply.code(400).send({
          code: "UPLOAD_SIZE_REQUIRED",
          message: "The upload must state the file size.",
        });
      }
      // INGEST-002 — refused before a byte moves, not after the whole transfer.
      {
        const refused = checkUploadSize(body.sizeBytes);
        if (!refused.ok) {
          return reply.code(413).send({ code: "EVIDENCE_TOO_LARGE", details: refused.details });
        }
      }

      (req as FastifyRequest & { evidenceId?: string }).evidenceId = id;
      req.log = req.log.child({ evidenceId: id });

      // ET-DC-11 — an extension token presigns only for its own capture's record.
      if (
        req.user?.tokenScope === EXTENSION_CAPTURE_SCOPE &&
        !(await extensionMayPresignPart({ evidenceId: id, userId: ownerUserId }, prisma))
      ) {
        return reply.code(403).send({ code: "FORBIDDEN", message: "Forbidden" });
      }

      // ET-ACQ-07 — each call mints a presigned upload URL; bounded per user.
      const partRate = await enforceRateLimit({
        key: `ratelimit:evidence-part-presign:user:${ownerUserId}`,
        // UC-SEC-006 — a bound on minting write URLs is only meaningful if every
        // replica shares it: decided by the shared store or refused.
        bound: "global",
        max: readPositiveIntEnv("EVIDENCE_PART_PRESIGN_RATE_LIMIT_PER_USER", 600),
        windowSec: readPositiveIntEnv("EVIDENCE_PART_PRESIGN_RATE_WINDOW_SEC", 3600),
      });
      if (!partRate.allowed) {
        if (isLimiterUnavailable(partRate)) return replyLimiterUnavailable(reply, partRate);
        const retryAfterSec = Math.max(1, Math.ceil((partRate.resetAtMs - Date.now()) / 1000));
        reply.header("Retry-After", String(retryAfterSec));
        return reply.code(429).send({ code: "RATE_LIMITED", retryAfterSec, message: "Too many upload requests. Try again later." });
      }

      const normalizedChecksum = normalizeChecksumSha256Base64(
        body.checksumSha256Base64
      );
      const normalizedContentMd5 = normalizeContentMd5Base64(
        body.contentMd5Base64
      );

      if (body.checksumSha256Base64 && !normalizedChecksum) {
        return reply.code(400).send({ message: "Invalid checksumSha256Base64" });
      }

      if (body.contentMd5Base64 && !normalizedContentMd5) {
        return reply.code(400).send({ message: "Invalid contentMd5Base64" });
      }

// PHASE 11 §3 Batch A — hoisted to function scope (unchanged lookup, just
// widened scope) so the part-presign audit calls below can read the
// AUTHORITATIVE persisted teamId without a second lookup.
let evidence: SelectedEvidence;
try {
  evidence = await getEvidenceWithRecordAccess(ownerUserId, id, "evidence.update_metadata");
  assertEvidenceNotLocked(evidence);
  // UC-ARCH-005 — an intake record receives files only from its contributor,
  // through the intake session; its owner of record (the link creator) cannot
  // add parts to a contributor's in-flight submission here.
  await assertNotIntakeBoundRecord(id);

  // PHASE 10 §13.2 STEP 6 (2026-07-23) — NO-PERSONAL enforcement on ADDING a
  // part. Personal scope = teamId null (legacy) OR the evidence's Team is the
  // owner's personal Team (`isPersonal`). A managed enterprise identity has
  // no personal space, so deny BEFORE any EvidencePart row is created or a
  // presigned upload URL is minted. Fails closed for MANAGED +
  // MANAGED_UNRESOLVED; TEAM evidence is unaffected.
  const partScopeTeam = evidence.teamId
    ? await prisma.team.findUnique({
        where: { id: evidence.teamId },
        select: { isPersonal: true },
      })
    : null;
  const isPersonalScopedPart = !evidence.teamId || partScopeTeam?.isPersonal === true;
  if (isPersonalScopedPart) {
    const { assertPersonalSpaceAllowed } = await import(
      "../services/identity/identity-mode.service.js"
    );
    await assertPersonalSpaceAllowed(ownerUserId);
  }
} catch (err) {
  const e = err as { statusCode?: number; code?: string; message?: string };
  if (e.code === "MANAGED_IDENTITY_NO_PERSONAL_SPACE" || e.code === "SECURITY_SCHEMA_UNAVAILABLE") {
    return reply.code(e.statusCode ?? 403).send({
      code: e.code,
      message:
        e.message ??
        "Managed enterprise identities do not have a personal workspace.",
    });
  }
  const statusCode =
    err instanceof Error && "statusCode" in err
      ? (err as Error & { statusCode?: number }).statusCode ?? 500
      : 500;

  return reply.code(statusCode).send({
code: getErrorCode(err, "PART_UPLOAD_BLOCKED"),
message:
  err instanceof Error ? err.message : "Evidence part cannot be created",
  });
}

      // PRO-C1-01 — a web page that switched workspace never writes into the
      // record it reserved in the workspace it left.
      {
        const moved = captureWorkspaceMismatch(req, evidence.teamId);
        if (moved) return reply.code(moved.statusCode).send(moved.body);
      }

      // F-12 (Free-user audit 2026-11-13) — EARLY feedback on the DECLARED
      // size, before a byte moves. A file that ALONE would take the workspace
      // past its storage limit can never be sealed, so it is refused now
      // instead of after the whole transfer. Advisory: the seal still measures
      // the actual bytes of every part and decides; a failure to measure here
      // never blocks an upload.
      {
        let storageRefused = false;
        try {
          const storageScope = await resolveEnforcementScopeForRequester({
            ownerUserId: evidence.ownerUserId,
            teamId: evidence.teamId ?? null,
          });
          // B4-F-003 (free audit 0ea0) — the record's OTHER files count too.
          // Unsealed bytes are not in the usage figure, so comparing one file
          // at a time let a multi-file record over the remaining storage upload
          // everything before the seal refused it. Each other part's declared
          // size is its C-06 binding (stored at its presign), else its
          // recorded size; this index is excluded, so an idempotent re-presign
          // of the same file is not counted twice.
          const otherParts = await prisma.evidencePart.findMany({
            where: { evidenceId: id, partIndex: { not: body.partIndex } },
            select: { clientSignals: true, sizeBytes: true },
          });
          const otherDeclaredBytes = otherParts.reduce((sum, part) => {
            const declared = boundPartSizeBytes(part.clientSignals);
            if (declared !== null) return sum + BigInt(declared);
            return part.sizeBytes != null && part.sizeBytes > 0n ? sum + part.sizeBytes : sum;
          }, 0n);
          await assertWorkspaceAllowsStorageGrowth({
            scope: storageScope,
            incomingBytes: BigInt(body.sizeBytes ?? 0) + otherDeclaredBytes,
          });
        } catch (err) {
          storageRefused = (err as { code?: unknown }).code === "STORAGE_LIMIT_REACHED";
        }
        if (storageRefused) {
          const payload = await buildStorageLimitPayload({
            ownerUserId,
            evidenceId: id,
            teamId: evidence.teamId ?? null,
            req,
            reason: "part_presign_blocked",
            incomingBytes: String(body.sizeBytes ?? 0),
          });
          await auditEvidenceAction(req, {
            userId: ownerUserId,
            action: "evidence.part_presign_created",
            outcome: "blocked",
            severity: "warning",
            resourceId: id,
            teamId: evidence.teamId,
            metadata: { reason: "STORAGE_LIMIT_REACHED", partIndex: body.partIndex },
          });
          return reply.code(409).send(payload);
        }
      }

      // F-03 — the file this presign declares for the index. An index already
      // issued is returned again only for the SAME file (the idempotent retry);
      // a different one is refused, so one file's bytes can never be signed
      // into a part row that names another file (the intake door's ET-INT-02
      // rule). The digest is the staged-file hint web capture sends, else the
      // checksum signed into this URL.
      const declaredFile: DeclaredPartFile = {
        originalFileName: sanitizeFileName(body.originalFileName),
        mimeType: normalizeMimeType(body.mimeType) ?? "application/octet-stream",
        sha256Base64:
          normalizeChecksumSha256Base64(
            body.clientSignals && typeof body.clientSignals === "object" && !Array.isArray(body.clientSignals)
              ? ((body.clientSignals as { clientHintSha256Base64?: unknown }).clientHintSha256Base64 as string | undefined)
              : undefined,
          ) ?? normalizedChecksum,
        // C-06 — the size is part of the binding too (required above).
        sizeBytes: body.sizeBytes,
      };
      // C-06 — a NEW row stores the binding (declared digest, size) with the
      // client's signals, so a later presign or the seal can check it.
      const boundClientSignals = withPartBinding(body.clientSignals, declaredFile);
      const refuseOtherFile = () =>
        Object.assign(new Error("This part index already holds a different file."), {
          statusCode: 409,
          code: "PART_INDEX_TAKEN",
        });
      // C-05 — an idempotent re-presign of the SAME bound file (before the
      // seal) carries the person's latest note/role/step/label for it; only
      // those columns change, through the part owner, under the record lock.
      const metadataEdits = {
        privateRole: body.privateRole,
        privateNote: body.privateNote,
        checklistStepId: body.checklistStepId,
        sourceLabel: body.sourceLabel,
      };
      const principal = { kind: "OWNER" as const, userId: ownerUserId };

      try {
        const result = await prisma.$transaction(async (tx) => {
          // ET-UPL-01 — the ONE byte-write authority: evidence lock, owner,
          // CREATED|UPLOADING, not locked/trashed/archived. Refusals carry
          // statusCode 404 (not yours / not found) or 409 (no longer writable).
          const evidence = await lockEvidenceForByteWrite(tx, id, {
            kind: "OWNER",
            userId: ownerUserId,
          });

          // AUD-37 (2026-10-20) — a direct-capture segment stated LOST is never
          // re-opened: its bytes would be a part no declaration covers.
          {
            const { isDirectCapturePartLost } = await import("../services/capture-trust/direct-capture-ingest.service.js");
            if (await isDirectCapturePartLost(tx as never, id, body.partIndex)) {
              throw Object.assign(new Error("PART_LOST"), { statusCode: 409, code: "PART_LOST" });
            }
          }

          const existing = await tx.evidencePart.findFirst({
            where: { evidenceId: id, partIndex: body.partIndex },
          });

          if (existing) {
            if (!isSameBoundFile(existing, declaredFile)) throw refuseOtherFile();
            const part = await updateEvidencePartMetadata({ evidenceId: id, principal, partId: existing.id, edits: metadataEdits }, tx);
            return { part, created: false as const };
          }

          // Phase 11 — pre-presign file validation (authenticated path).
          // Magic-byte sniffing is empty here because bytes are not yet
          // uploaded; the helper still blocks dangerous extensions,
          // double extensions, and dangerous claimed MIME. SecurityEvent
          // is recorded internally.
          const presignValidation = validateUploadedFile({
            teamId: evidence.teamId,
            evidenceId: evidence.id,
            fileName: body.originalFileName ?? null,
            claimedMime: body.mimeType ?? null,
            head: new Uint8Array(0),
            source: "authenticated",
          });
          if (presignValidation.outcome === "block") {
            const err: Error & {
              statusCode?: number;
              code?: string;
              reason?: string | null;
            } = new Error("File validation blocked");
            err.statusCode = 415;
            err.code = "FILE_VALIDATION_BLOCKED";
            err.reason = presignValidation.findings.reason;
            throw err;
          }

const bucket = must("S3_BUCKET");
const normalizedMimeType =
  normalizeMimeType(body.mimeType) ?? "application/octet-stream";

const safeOriginalFileName = sanitizeFileName(body.originalFileName);
const ext = extensionFromMimeType(normalizedMimeType);
const fallbackFileName =
  safeOriginalFileName ??
  `part-${body.partIndex + 1}${ext ? `.${ext}` : ""}`;

// AUD-0054 — the key carries a byte-bounded fragment of the name; the full
// name is stored on the part row below.
const key = `evidence/${id}/parts/${String(body.partIndex).padStart(3, "0")}-${objectKeyFileNameFragment(fallbackFileName) ?? `part-${body.partIndex + 1}`}`;

          // Upload truth semantics: do NOT mark uploadedAtUtc here.
          // A presigned URL being issued is not proof the object was uploaded.
          // uploadedByUserId is stored as the presign requester for traceability,
          // but uploadedAtUtc is intentionally null until completeEvidence()
          // verifies the object via headObject() and computes its sha256.
          const { part, created: inserted } = await writeEvidencePart(
            {
              evidenceId: id,
              principal: { kind: "OWNER", userId: ownerUserId },
              partIndex: body.partIndex,
              onExistingIndex: "RETURN_EXISTING",
              data: {
              storageBucket: bucket,
              storageKey: key,
              // Phase D Blocker 2 — strip any directory components the
              // browser may have leaked from a folder upload, normalize, and
              // drop leading dots. We persist only a safe basename so the
              // raw relative path never enters our database.
              originalFileName: sanitizeFileName(body.originalFileName),
              mimeType: normalizedMimeType,
              durationMs: body.durationMs ?? null,
              privateRole: body.privateRole?.trim() || null,
              privateNote: body.privateNote?.trim() || null,
              checklistStepId: body.checklistStepId?.trim() || null,
              sourceLabel: body.sourceLabel?.trim() || null,
              clientSignals:
                boundClientSignals === undefined
                  ? undefined
                  : boundClientSignals === null
                    ? prismaPkg.Prisma.JsonNull
                    : (boundClientSignals as prismaPkg.Prisma.InputJsonValue),
              uploadedByUserId: ownerUserId,
              uploadedAtUtc: null,
              },
            },
            tx,
          );

          if (!inserted) {
            // A concurrent presign took the index first: the same rule applies.
            if (!isSameBoundFile(part, declaredFile)) throw refuseOtherFile();
            const restated = await updateEvidencePartMetadata({ evidenceId: id, principal, partId: part.id, edits: metadataEdits }, tx);
            return { part: restated, created: false as const };
          }
          return { part, created: true as const };
        });

        await auditEvidenceAction(req, {
          userId: ownerUserId,
          action: "evidence.part_presign_created",
          outcome: "success",
          resourceId: id,
          teamId: evidence.teamId,
          metadata: {
            partIndex: body.partIndex,
            created: result.created,
          },
        });

        const putUrl = await presignPutObject({
          bucket: result.part.storageBucket,
          key: result.part.storageKey,
          contentType: result.part.mimeType ?? "application/octet-stream",
          checksumSha256Base64: normalizedChecksum,
          contentMd5Base64: normalizedContentMd5,
          contentLength: body.sizeBytes ?? null,
          expiresInSeconds: 600,
        });

        if (!result.created) {
          return reply.code(200).send({
            part: result.part,
            upload: {
              bucket: result.part.storageBucket,
              key: result.part.storageKey,
              putUrl,
              checksumRequired: Boolean(normalizedChecksum),
              contentMd5Required: Boolean(normalizedContentMd5),
              expiresInSeconds: 600,
            },
          });
        }

        return reply.code(201).send({
          part: result.part,
          upload: {
            bucket: result.part.storageBucket,
            key: result.part.storageKey,
            putUrl,
            checksumRequired: Boolean(normalizedChecksum),
            contentMd5Required: Boolean(normalizedContentMd5),
            expiresInSeconds: 600,
          },
        });
      } catch (err) {
        // PRO-078 — a refused file leaves an EMPTY record that can never be
        // sealed as it stands; its reservation is released now, not after the
        // 24-hour sweep, so it stops holding a record slot. A record that
        // already holds another file keeps its reservation (the authority
        // checks, under the evidence lock).
        const refusedCode = (err as { code?: string }).code;
        const reservationReleased =
          refusedCode === "FILE_VALIDATION_BLOCKED"
            ? await releaseRefusedUploadReservation({ evidenceId: id }).catch(() => false)
            : false;

        await auditEvidenceAction(req, {
          userId: ownerUserId,
          action: "evidence.part_presign_created",
          outcome: "failure",
          severity: "warning",
          resourceId: id,
          teamId: evidence.teamId,
          metadata: {
            reason: err instanceof Error ? err.message : "unknown_error",
            partIndex: body.partIndex,
            ...(reservationReleased ? { reservationReleased: true } : {}),
          },
        });

        const statusCode =
          err instanceof Error && "statusCode" in err
            ? (err as Error & { statusCode?: number }).statusCode ?? 500
            : 500;
        // B4-F-310 (free-audit 0ea0): an unexpected failure goes to the central
        // handler (logged, bounded body); only a declared 4xx keeps its message.
        if (statusCode >= 500) throw err;
        const message = err instanceof Error ? err.message : "Unexpected error";
        if (refusedCode === "FILE_VALIDATION_BLOCKED") {
          return reply.code(statusCode).send({ message, code: refusedCode, reservationReleased });
        }
        if (refusedCode === "PART_INDEX_TAKEN") {
          return reply.code(409).send({ message, code: refusedCode });
        }
        return reply.code(statusCode).send(recordRefusalBody(err, message));
      }
    }
  );

  app.get(
    "/v1/evidence/:id/parts",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply) => {
      const ownerUserId = getAuthUserId(req);
      const id = z.string().uuid().parse((req.params as ParamsId).id);

      (req as FastifyRequest & { evidenceId?: string }).evidenceId = id;
      req.log = req.log.child({ evidenceId: id });

      let evidence: SelectedEvidence;
      try {
        evidence = await getEvidenceWithReadAccess(ownerUserId, id);
      } catch (err) {
        const statusCode =
          err instanceof Error && "statusCode" in err
            ? (err as Error & { statusCode?: number }).statusCode ?? 500
            : 500;
        // B4-F-310 (free-audit 0ea0): an unexpected failure goes to the central
        // handler (logged, bounded body); only a declared 4xx keeps its message.
        if (statusCode >= 500) throw err;
        const message = err instanceof Error ? err.message : "Unexpected error";
        return reply.code(statusCode).send(recordRefusalBody(err, message));
      }

      const parts = await prisma.evidencePart.findMany({
        where: { evidenceId: id },
        orderBy: { partIndex: "asc" },
      });

      /*
       * A PART URL IS AN ORIGINAL DOWNLOAD (2026-09-29, audit M1).
       * Each url below is a presigned GET of an ORIGINAL object. /original
       * applies the download_original governance decision; this listing
       * presigned every part to anyone with read access. The same decision now
       * governs here: refused, the parts keep their metadata and carry no URL.
       */
      const originalDownloadAllowed = (
        await evaluateArtifactDownload({
          evidenceId: id,
          actorUserId: ownerUserId,
          kind: "original",
          readAccess: async () => evidence,
          // A listing is not a download attempt: no custody event.
          recordDenial: false,
          // IDENT-019 — no part URL for a quarantined session.
          session: { req },
        })
      ).allowed;

      const enrichedParts = await Promise.all(
        parts.map(async (part) => {
          const sizeBytes = bigintToString(part.sizeBytes);
          const kind = detectEvidenceAssetKind(part.mimeType);
          const partDisplayName = resolveOriginalAssetDisplayName({
            originalFileName: part.originalFileName ?? null,
            storageKey: part.storageKey,
            mimeType: part.mimeType,
            recordedAt: evidence.capturedAtUtc ?? evidence.createdAt,
            partIndex: part.partIndex,
            multipart: true,
          });
          const url = originalDownloadAllowed
            ? await presignGetObject({
                bucket: part.storageBucket,
                key: part.storageKey,
                expiresInSeconds: 600,
                // (2026-09-29, D14) The signed version, when recorded.
                versionId: part.storageVersionId ?? null,
                // RFC 6266 — each original file saves under its own safe name.
                responseContentDisposition: safeAttachmentContentDisposition(
                  part.originalFileName ?? partDisplayName,
                  `part-${part.partIndex}`,
                ),
              }).catch(nullWhenLocationUnreadable)
            : null;

          const storage = await getStorageProtectionSummary(
            part.storageBucket,
            part.storageKey,
            {
              storageRegion: part.storageRegion ?? null,
              storageObjectLockMode: part.storageObjectLockMode ?? null,
              storageObjectLockRetainUntilUtc:
                part.storageObjectLockRetainUntilUtc ?? null,
              storageObjectLockLegalHoldStatus:
                part.storageObjectLockLegalHoldStatus ?? null,
            }
          );

const previewable = isPreviewableEvidenceKind(kind);

return {
  // PRO-C1-12 — an allow-list projection: no bucket, key or version id.
  ...withoutStorageCoordinates(toJsonSafe(part) as Record<string, unknown>),
  ...privatePartNoteFor(part, evidence.ownerUserId, ownerUserId),
  checklistStepId: part.checklistStepId ?? null,
  sourceLabel: part.sourceLabel ?? null,
  clientSignals: part.clientSignals ?? null,
  url,
  publicUrl: previewable ? url : null,
  previewUrl: previewable ? url : null,
  kind,
  previewable,
  label: getEvidencePartDisplayLabel({
    partIndex: part.partIndex,
    mimeType: part.mimeType,
    originalFileName: part.originalFileName ?? null,
    storageKey: part.storageKey,
  }),
  displayName: partDisplayName,
  displaySizeLabel: formatBytesForDisplay(sizeBytes),
  // Wire contract D — user item, technical recording part, or capture record.
  partPresentation: classifyEvidencePartPresentation({
    acquisitionMode: evidence.acquisitionMode ?? null,
    artifactClass: part.artifactClass,
  }),
  isPrimary:
    evidence.storageBucket === part.storageBucket &&
    evidence.storageKey === part.storageKey,
  storage,
};
        })
      );

      // ET-CUS-07: the listing handed out a presigned URL per original part.
      await recordOriginalRelease({
        evidenceId: id,
        actorUserId: ownerUserId,
        channel: "parts_listing",
        originalUrlsIssued: enrichedParts.filter((p) => Boolean((p as { url?: unknown }).url)).length,
        ip: req.ip,
        userAgent: req.headers["user-agent"],
      });

      await auditEvidenceAction(req, {
        userId: ownerUserId,
        action: "evidence.parts_listed",
        outcome: "success",
        resourceId: id,
        teamId: evidence.teamId,
        metadata: { partCount: parts.length },
      });

      noStorePresignedResponse(reply);
      return reply.code(200).send({
        evidenceId: id,
        multipart: enrichedParts.length > 1,
        // Why the part URLs are absent, when they are (2026-09-29, M1).
        originalDownloadBlockedByPolicy: !originalDownloadAllowed,
        // PRO-C1-12 — which part is primary is on each part (isPrimary); the
        // record's storage location itself is not projected.
        primary: evidence.storageBucket && evidence.storageKey ? { stored: true } : null,
        parts: enrichedParts,
        // Wire contract D — the user items these files make up.
        artifacts: toPublicArtifactProjection(
          projectEvidenceArtifacts({
            acquisitionMode: evidence.acquisitionMode ?? null,
            parts,
          }),
        ),
      });
    }
  );

  app.post(
    "/v1/evidence/claim",
    { preHandler: requireAuth },
    async (req, reply) => {
      const body = ClaimBody.parse(req.body);

      if (!body.guestToken) {
        return reply.code(400).send({ message: "guest_token_required" });
      }

      // Phase P2.0 — AUTH_JWT_SECRET via the typed accessor.
      const secret = getSecret("AUTH_JWT_SECRET");
      if (!secret) {
        return reply.code(500).send({ message: "AUTH_JWT_SECRET is not set" });
      }

      // PRO-049 — a malformed or forged token is the caller's error (400), not a 500.
      let payload: ReturnType<typeof verifyJwt>;
      try {
        payload = verifyJwt(body.guestToken, secret);
      } catch {
        return reply.code(400).send({ message: "invalid_guest_token" });
      }
      if (payload.provider !== "GUEST") {
        return reply.code(400).send({ message: "invalid_guest_token" });
      }

      const guestUserId = payload.sub;
      const userId = getAuthUserId(req);

      const where = {
        ownerUserId: guestUserId,
        deletedAt: null,
        status: {
          notIn: [
            EvidenceStatus.SIGNED,
            EvidenceStatus.REPORTED,
          ] as prismaPkg.EvidenceStatus[],
        },
        ...(body.evidenceIds?.length ? { id: { in: body.evidenceIds } } : {}),
      };

      const evidence = await prisma.evidence.findMany({
        where,
        select: { id: true, teamId: true },
      });

      if (evidence.length === 0) {
        return reply.code(200).send({ claimed: 0 });
      }

      // PRO-049 / EVIDENCE-04 — each record moves once. The read above and an
      // unconditional update let two parallel claims both "claim" every record
      // and record two EVIDENCE_CLAIMED transfers to different users. A record
      // is now claimed only by the write that still finds it owned by the guest,
      // and only that claimant records the transfer.
      const claimed: typeof evidence = [];
      for (const item of evidence) {
        const moved = await prisma.evidence.updateMany({
          where: { ...where, id: item.id, ownerUserId: guestUserId },
          data: { ownerUserId: userId },
        });
        if (moved.count === 1) claimed.push(item);
      }
      if (claimed.length === 0) {
        return reply.code(200).send({ claimed: 0 });
      }

      await prisma.guestIdentity.updateMany({
        where: { userId: guestUserId, claimedByUserId: null },
        data: { claimedByUserId: userId, claimedAt: new Date() },
      });

      for (const item of claimed) {
        await appendCustodyEvent({
          evidenceId: item.id,
          eventType: prismaPkg.CustodyEventType.EVIDENCE_CLAIMED,
          payload: { fromUserId: guestUserId, toUserId: userId },
          ip: req.ip,
          userAgent: req.headers["user-agent"],
        }).catch(noteCustodyFailure);

        await auditEvidenceAction(req, {
          userId,
          action: "evidence.claimed",
          outcome: "success",
          resourceId: item.id,
          teamId: item.teamId,
          metadata: {
            fromUserId: guestUserId,
            toUserId: userId,
          },
        });
      }

      return reply.code(200).send({ claimed: claimed.length });
    }
  );

  app.post(
    "/v1/evidence/:id/lock",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply) => {
      const ownerUserId = getAuthUserId(req);
      const id = z.string().uuid().parse((req.params as ParamsId).id);
      const body = LockBody.parse(req.body);

      (req as FastifyRequest & { evidenceId?: string }).evidenceId = id;
      req.log = req.log.child({ evidenceId: id });

      let evidence: SelectedEvidence;
      try {
        evidence = await getEvidenceWithRecordAccess(ownerUserId, id, "evidence.update_metadata");
      } catch (err) {
        const statusCode =
          err instanceof Error && "statusCode" in err
            ? (err as Error & { statusCode?: number }).statusCode ?? 500
            : 500;
        // B4-F-310 (free-audit 0ea0): an unexpected failure goes to the central
        // handler (logged, bounded body); only a declared 4xx keeps its message.
        if (statusCode >= 500) throw err;
        const message = err instanceof Error ? err.message : "Unexpected error";
        return reply.code(statusCode).send(recordRefusalBody(err, message));
      }

      if (
        evidence.status !== prismaPkg.EvidenceStatus.SIGNED &&
        evidence.status !== prismaPkg.EvidenceStatus.REPORTED
      ) {
        await auditEvidenceAction(req, {
          userId: ownerUserId,
          action: "evidence.lock",
          outcome: "blocked",
          severity: "warning",
          resourceId: id,
          teamId: evidence.teamId,
          metadata: { reason: "not_signed_yet" },
        });
        return reply
          .code(400)
          .send({ message: "Evidence must be signed before lock" });
      }

      if (body.locked) {
        // B5A-F-11 (Free-user audit 0ea0) — a lock is taken only on a record
        // in the working set (ACTIVE or ARCHIVED, the canonical product
        // state). Locking a trashed record stranded it: restore requires
        // "trashed and not locked", so it could neither come back nor go.
        const lifecycleRow = await prisma.evidence.findUnique({
          where: { id },
          select: { destroyedAtUtc: true, lifecycleState: true, archivedAt: true, deletedAt: true },
        });
        const productState = resolveEvidenceProductState({
          lifecycleState: lifecycleRow?.lifecycleState ?? null,
          archivedAt: lifecycleRow?.archivedAt ?? null,
          trashedAt: lifecycleRow?.deletedAt ?? null,
          destroyedAt: lifecycleRow?.destroyedAtUtc ?? null,
        });
        if (productState !== "ACTIVE" && productState !== "ARCHIVED") {
          await auditEvidenceAction(req, {
            userId: ownerUserId,
            action: "evidence.lock",
            outcome: "blocked",
            severity: "warning",
            resourceId: id,
            teamId: evidence.teamId,
            metadata: { reason: "not_in_working_set", productState },
          });
          return reply.code(409).send({
            code: "EVIDENCE_NOT_LOCKABLE",
            message: "Only a record in the working set can be locked. Restore it from the trash first.",
          });
        }
        // ET-CUS-08: the lock and its custody event commit together, and only
        // an actual transition records one (a repeated lock changes nothing).
        await prisma.$transaction(async (tx) => {
          const claim = await tx.evidence.updateMany({
            where: { id, lockedAt: null },
            data: { lockedAt: new Date(), lockedByUserId: ownerUserId },
          });
          if (claim.count !== 1) return;
          await appendCustodyEventTx(tx, {
            evidenceId: id,
            eventType: prismaPkg.CustodyEventType.EVIDENCE_LOCKED,
            payload: { lockedByUserId: ownerUserId },
            ip: req.ip ?? null,
            userAgent: req.headers["user-agent"] ?? null,
          });
        });
        const updated = await prisma.evidence.findUniqueOrThrow({
          where: { id },
          select: SAFE_EVIDENCE_SELECT,
        });

        await auditEvidenceAction(req, {
          userId: ownerUserId,
          action: "evidence.lock",
          outcome: "success",
          resourceId: id,
          teamId: evidence.teamId,
          metadata: { lockedByUserId: ownerUserId },
        });

        const storage = await getStorageProtectionSummary(
          updated.storageBucket,
          updated.storageKey,
          {
            storageRegion: updated.storageRegion,
            storageObjectLockMode: updated.storageObjectLockMode,
            storageObjectLockRetainUntilUtc:
              updated.storageObjectLockRetainUntilUtc,
            storageObjectLockLegalHoldStatus:
              updated.storageObjectLockLegalHoldStatus,
          }
        );
        

        return reply.code(200).send({
          evidence: {
            ...toSafeEvidence(updated),
            storage,
          },
        });
      }
      

      return reply.code(400).send({ message: "Unlock is not allowed" });
    }
  );

  // Phase EVIDENCE-LIFECYCLE-UNLOCK — controlled unlock with audit.
  //
  // The original lock route accepted `{locked: false}` only to reject it
  // (line above). The workspace-level lock state is OPERATIONAL — it
  // freezes mutable workspace updates on the record, but does NOT touch
  // Object Lock retention, COMPLIANCE mode, legal hold, report
  // immutability, package immutability, or the custody chain. Those
  // remain authoritatively enforced by their own guards (storage, hash
  // checks, signature, retention engine, etc.).
  //
  // This endpoint adds the missing "controlled unlock with audit"
  // affordance the enterprise UX requires:
  //
  //   - same auth + ownership-access gate as `/lock`
  //   - 409 if not locked (nothing to unlock)
  //   - clears `lockedAt` + `lockedByUserId` and writes an audit log
  //     entry with the optional caller-supplied reason
  //   - writes EVIDENCE_UNLOCKED to the custody chain in the same
  //     transaction (ET-CUS-08, 2026-09-29).
  app.post(
    "/v1/evidence/:id/unlock",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply) => {
      const ownerUserId = getAuthUserId(req);
      const id = z.string().uuid().parse((req.params as ParamsId).id);
      const body = z
        .object({ reason: z.string().trim().max(500).optional() })
        .parse(req.body ?? {});

      (req as FastifyRequest & { evidenceId?: string }).evidenceId = id;
      req.log = req.log.child({ evidenceId: id });

      let evidence: SelectedEvidence;
      try {
        evidence = await getEvidenceWithRecordAccess(ownerUserId, id, "evidence.archive");
      } catch (err) {
        const statusCode =
          err instanceof Error && "statusCode" in err
            ? (err as Error & { statusCode?: number }).statusCode ?? 500
            : 500;
        // B4-F-310 (free-audit 0ea0): an unexpected failure goes to the central
        // handler (logged, bounded body); only a declared 4xx keeps its message.
        if (statusCode >= 500) throw err;
        const message = err instanceof Error ? err.message : "Unexpected error";
        return reply.code(statusCode).send(recordRefusalBody(err, message));
      }

      if (!evidence.lockedAt) {
        await auditEvidenceAction(req, {
          userId: ownerUserId,
          action: "evidence.unlock",
          outcome: "blocked",
          severity: "info",
          resourceId: id,
          teamId: evidence.teamId,
          metadata: { reason: "not_locked" },
        });
        return reply.code(409).send({
          code: "EVIDENCE_NOT_LOCKED",
          message: "Evidence is not locked",
        });
      }

      // ET-CUS-08: unlocking is a custody fact. It used to write none, so the
      // timeline kept reading "Evidence record locked" after the unlock.
      await prisma.$transaction(async (tx) => {
        const claim = await tx.evidence.updateMany({
          where: { id, lockedAt: { not: null } },
          data: { lockedAt: null, lockedByUserId: null },
        });
        if (claim.count !== 1) return;
        await appendCustodyEventTx(tx, {
          evidenceId: id,
          eventType: prismaPkg.CustodyEventType.EVIDENCE_UNLOCKED,
          payload: {
            unlockedByUserId: ownerUserId,
            previousLockedByUserId: evidence.lockedByUserId ?? null,
            // Internal only; never surfaced publicly.
            reasonInternal: body.reason ?? null,
          },
          ip: req.ip ?? null,
          userAgent: req.headers["user-agent"] ?? null,
        });
      });
      const updated = await prisma.evidence.findUniqueOrThrow({
        where: { id },
        select: SAFE_EVIDENCE_SELECT,
      });

      await auditEvidenceAction(req, {
        userId: ownerUserId,
        action: "evidence.unlock",
        outcome: "success",
        resourceId: id,
        teamId: evidence.teamId,
        metadata: {
          unlockedByUserId: ownerUserId,
          previousLockedByUserId: evidence.lockedByUserId,
          previousLockedAt: evidence.lockedAt?.toISOString() ?? null,
          // The caller-supplied reason is stored in the audit metadata
          // verbatim. We deliberately do NOT trim/lower it so the audit
          // record matches what the user typed (within the 500-char cap).
          reason: body.reason ?? null,
        },
      });

      const storage = await getStorageProtectionSummary(
        updated.storageBucket,
        updated.storageKey,
        {
          storageRegion: updated.storageRegion,
          storageObjectLockMode: updated.storageObjectLockMode,
          storageObjectLockRetainUntilUtc: updated.storageObjectLockRetainUntilUtc,
          storageObjectLockLegalHoldStatus: updated.storageObjectLockLegalHoldStatus,
        },
      );

      return reply.code(200).send({
        evidence: {
          ...toSafeEvidence(updated),
          storage,
        },
      });
    },
  );



  // =========================================================================
  // LIFECYCLE ROUTES — thin adapters over the ONE canonical mutation service.
  //
  // Archive, unarchive, trash and restore-from-trash used to carry ~270 lines
  // of hand-maintained policy here: four different authorization rules, three
  // different retention checks, two different lock checks, and a restore path
  // that authorized on creator identity alone. All of it now lives in
  // `applyEvidenceLifecycleAction`, which the bulk route calls too — so single
  // and bulk cannot diverge, because there is only one implementation to
  // diverge from.
  //
  // What is left in each handler is transport: parse the id, call the service,
  // map the result onto a status code and the route's established response
  // shape, and write the audit line. No handler decides anything.
  // =========================================================================

  /**
   * Run one canonical lifecycle action and reply in the archive/unarchive
   * response shape (`{ evidence: { …safe, storage } }`).
   */
  async function replyWithLifecycleResult(
    req: FastifyRequest,
    reply: FastifyReply,
    input: {
      id: string;
      actorUserId: string;
      action: EvidenceLifecycleAction;
      auditAction: string;
      shape: "evidence" | "deleted" | "restored";
    },
  ) {
    const outcome = await applyEvidenceLifecycleAction({
      evidenceId: input.id,
      actorUserId: input.actorUserId,
      action: input.action,
      source: "single",
      req,
      // SEC-13 / defect 8 — the audit row is written INSIDE the lifecycle
      // transaction: a failed audit rolls the archive/trash back, so the
      // request never answers 500 for a change that was already applied.
      auditTx: (tx, written) =>
        auditEvidenceAction(req, {
          userId: input.actorUserId,
          action: input.auditAction,
          outcome: "success",
          resourceId: input.id,
          teamId: written.teamId,
          metadata: {
            actorUserId: input.actorUserId,
            productState: written.productState,
            changed: true,
          },
          db: tx,
        }),
    });

    if (!outcome.ok) {
      // The anti-enumeration 404 keeps its bare public body; every other
      // refusal reports the canonical block code so the UI can branch on the
      // same literal the shared authority produced.
      if (outcome.statusCode === 404) {
        req.log.info(
          { lifecycleAction: input.action },
          "evidence lifecycle action denied",
        );
        return reply.code(404).send(PUBLIC_NOT_FOUND_BODY);
      }
      await auditEvidenceAction(req, {
        userId: input.actorUserId,
        action: input.auditAction,
        outcome: "blocked",
        severity: "warning",
        resourceId: input.id,
        metadata: { reason: outcome.code },
      });
      // T-119 — a typed 403 also carries the nested envelope, so the web's
      // apiFetch raises an ApiError with the code and reason.
      return reply.code(outcome.statusCode).send({
        code: outcome.code,
        message: outcome.message,
        ...(outcome.details
          ? { error: { code: outcome.code, message: outcome.message, details: outcome.details } }
          : {}),
      });
    }

    const updated = await prisma.evidence.findUnique({
      where: { id: input.id },
      select: SAFE_EVIDENCE_SELECT,
    });
    if (!updated) {
      return reply.code(404).send(PUBLIC_NOT_FOUND_BODY);
    }

    // An idempotent success wrote nothing, so it has no transaction to share;
    // its row is still awaited before the response.
    if (!outcome.changed) {
      await auditEvidenceAction(req, {
        userId: input.actorUserId,
        action: input.auditAction,
        outcome: "success",
        resourceId: input.id,
        teamId: outcome.teamId,
        metadata: {
          actorUserId: input.actorUserId,
          productState: outcome.productState,
          changed: false,
        },
      });
    }

    if (input.shape === "evidence") {
      const storage = await getStorageProtectionSummary(
        updated.storageBucket,
        updated.storageKey,
        {
          storageRegion: updated.storageRegion,
          storageObjectLockMode: updated.storageObjectLockMode,
          storageObjectLockRetainUntilUtc:
            updated.storageObjectLockRetainUntilUtc,
          storageObjectLockLegalHoldStatus:
            updated.storageObjectLockLegalHoldStatus,
        },
      );
      return reply.code(200).send({
        evidence: { ...toSafeEvidence(updated), storage },
      });
    }

    return reply.code(200).send({
      ...(input.shape === "deleted" ? { deleted: true } : { restored: true }),
      evidence: toJsonSafe({ ...toSafeEvidence(updated) }),
    });
  }

  app.post(
    "/v1/evidence/:id/archive",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply) => {
      const ownerUserId = getAuthUserId(req);
      const id = z.string().uuid().parse((req.params as ParamsId).id);
      (req as FastifyRequest & { evidenceId?: string }).evidenceId = id;
      req.log = req.log.child({ evidenceId: id });

      return replyWithLifecycleResult(req, reply, {
        id,
        actorUserId: ownerUserId,
        action: "ARCHIVE",
        auditAction: "evidence.archive",
        shape: "evidence",
      });
    },
  );

  app.post(
    "/v1/evidence/:id/unarchive",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply) => {
      const ownerUserId = getAuthUserId(req);
      const id = z.string().uuid().parse((req.params as ParamsId).id);
      (req as FastifyRequest & { evidenceId?: string }).evidenceId = id;
      req.log = req.log.child({ evidenceId: id });

      return replyWithLifecycleResult(req, reply, {
        id,
        actorUserId: ownerUserId,
        action: "UNARCHIVE",
        auditAction: "evidence.unarchive",
        shape: "evidence",
      });
    },
  );

  /**
   * MOVE TO TRASH. The verb in the URL is `DELETE` for wire compatibility; the
   * operation is a recoverable soft-trash and deletes nothing. Physical
   * destruction is a separate, governed pipeline that only the canonical
   * destruction executor can run.
   */
  app.delete(
    "/v1/evidence/:id",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply) => {
      const ownerUserId = getAuthUserId(req);
      const id = z.string().uuid().parse((req.params as ParamsId).id);
      (req as FastifyRequest & { evidenceId?: string }).evidenceId = id;
      req.log = req.log.child({ evidenceId: id });

      return replyWithLifecycleResult(req, reply, {
        id,
        actorUserId: ownerUserId,
        action: "TRASH",
        auditAction: "evidence.delete",
        shape: "deleted",
      });
    },
  );

  app.post(
    "/v1/evidence/:id/restore",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply) => {
      const ownerUserId = getAuthUserId(req);
      const id = z.string().uuid().parse((req.params as ParamsId).id);
      const body = RestoreDeletedEvidenceBody.parse(req.body);

      (req as FastifyRequest & { evidenceId?: string }).evidenceId = id;
      req.log = req.log.child({ evidenceId: id });

      if (!body.restore) {
        return reply.code(400).send({ message: "Restore is required" });
      }

      return replyWithLifecycleResult(req, reply, {
        id,
        actorUserId: ownerUserId,
        action: "RESTORE_FROM_TRASH",
        auditAction: "evidence.restore",
        shape: "restored",
      });
    },
  );

  app.get("/v1/evidence", { preHandler: requireAuth }, async (req, reply) => {
    const ownerUserId = getAuthUserId(req);
    const parsedQuery = parseEvidenceListQuery(req.query as Record<string, unknown>);
    const {
      caseId,
      scope,
      limit,
      cursor,
      search,
      status,
      type,
      caseAssignment,
      reportReady,
      sort,
    } = parsedQuery;

    if (caseId) {
      await assertCaseAccess(ownerUserId, caseId);
    }

    // The canonical accessible-workspace authority (members audit ACC-03):
    // ACTIVE, unexpired, live organization — not a bare status filter.
    const memberTeamIds = await accessibleWorkspaceIdsFor(ownerUserId);

    // PHASE 12 (anti-enumeration closure) — a Workspace-scoped read: without
    // ACTIVE membership in exactly that Workspace it is concealed as 404
    // (previously the param was silently ignored and the caller's own list
    // 200'd — caught by the phase-37-95 live probe). With membership, the list
    // is scoped to that Workspace (EVID-009).
    const libraryScope = await libraryWorkspaceScope(req, memberTeamIds, caseId);
    if (libraryScope.refused) {
      return reply.code(404).send(PUBLIC_NOT_FOUND_BODY);
    }


    const baseWhere = buildEvidenceListBaseWhere({
      query: parsedQuery,
      userId: ownerUserId,
      memberTeamIds,
      reachWhere: await resolvedEvidenceReachWhere(ownerUserId, memberTeamIds),
      recipientContactTeamIds: await resolveRecipientContactSearchScope(
        req,
        memberTeamIds,
        parsedQuery.search,
      ),
    });
    const cursorFilter = buildEvidenceListCursorFilter(cursor, sort);
    const where: Prisma.EvidenceWhereInput = cursorFilter
      ? {
          AND: [baseWhere, cursorFilter],
        }
      : baseWhere;

    // Workspace-scoped request (membership proven above) → pin the filter.
    const scopedWhere: Prisma.EvidenceWhereInput = libraryScope.where
      ? { AND: [where, libraryScope.where] }
      : where;

    const items = await prisma.evidence.findMany({
      where: scopedWhere,
      orderBy: getEvidenceListOrderBy(sort),
      take: limit + 1,
      select: EVIDENCE_LIST_SELECT,
    });

    const hasMore = items.length > limit;
    const pageItems = hasMore ? items.slice(0, limit) : items;
    const nextCursor = hasMore
      ? encodeEvidenceListCursor({
          createdAt: pageItems[pageItems.length - 1].createdAt.toISOString(),
          id: pageItems[pageItems.length - 1].id,
        })
      : null;

    const mappedItems = (await withOriginalPartCounts(pageItems)).map(mapEvidenceListItem);

    await auditEvidenceAction(req, {
      userId: ownerUserId,
      action: "evidence.list",
      outcome: "success",
      metadata: {
        scope,
        count: mappedItems.length,
        limit,
        sort,
        caseId,
        hasMore,
        filters: {
          search: search ? "applied" : "none",
          status,
          type,
          caseAssignment,
          reportReady,
          cursorApplied: Boolean(cursor),
        },
      },
    });

    return reply.code(200).send({
      scope,
      items: mappedItems,
      pageInfo: {
        limit,
        nextCursor,
        hasMore,
      },
    });
  });

  /**
   * Phase EVIDENCE-LIBRARY-DATA-ACCURACY — workspace-scoped summary.
   *
   * Returns workspace-scoped counts that match the same accessibility
   * + scope + filter envelope the list endpoint uses (via the shared
   * `buildEvidenceListBaseWhere` helper). The Evidence Library UI
   * uses these as the workspace truth for its metric cards; counts
   * derived from the loaded page (50-row server slice) are labelled
   * "On this page" in the UI so users never read a page count as a
   * workspace total.
   *
   * Two load-bearing accuracy decisions:
   *
   *   1. `packagesReadyCount` is computed from the REAL
   *      `verificationPackages.some` relation — NOT from
   *      `latestReportVersion`. A record whose report succeeded but
   *      whose package generation failed correctly counts as MISSING
   *      here, never as READY.
   *
   *   2. `packagesMissingCount` is `status === REPORTED AND no
   *      package row`. We deliberately bind missing to REPORTED so
   *      records that have not yet finalised do not inflate the
   *      missing-package action surface.
   *
   * Additive — no destructive change to the list response, no schema
   * change, no permission change. The UI never silently falls back
   * to the report-version proxy if this endpoint fails; the package
   * metric instead shows "Package readiness unavailable".
   */
  app.get(
    "/v1/evidence/library-summary",
    { preHandler: requireAuth },
    async (req, reply) => {
      const ownerUserId = getAuthUserId(req);
      const parsedQuery = parseEvidenceListQuery(req.query as Record<string, unknown>);
      const { caseId, scope } = parsedQuery;

      if (caseId) {
        await assertCaseAccess(ownerUserId, caseId);
      }

      // The canonical accessible-workspace authority (members audit ACC-03):
      // ACTIVE, unexpired, live organization — not a bare status filter.
      const memberTeamIds = await accessibleWorkspaceIdsFor(ownerUserId);
      const libraryScope = await libraryWorkspaceScope(req, memberTeamIds, caseId);
      if (libraryScope.refused) {
        return reply.code(404).send(PUBLIC_NOT_FOUND_BODY);
      }

      const reachWhere = buildEvidenceListBaseWhere({
        query: parsedQuery,
        userId: ownerUserId,
        memberTeamIds,
        reachWhere: await resolvedEvidenceReachWhere(ownerUserId, memberTeamIds),
        recipientContactTeamIds: await resolveRecipientContactSearchScope(
          req,
          memberTeamIds,
          parsedQuery.search,
        ),
      });
      const baseWhere: Prisma.EvidenceWhereInput = libraryScope.where
        ? { AND: [reachWhere, libraryScope.where] }
        : reachWhere;

      const REPORTS_READY_PREDICATE: Prisma.EvidenceWhereInput = {
        reports: { some: {} },
      };
      const PACKAGES_READY_PREDICATE: Prisma.EvidenceWhereInput = {
        verificationPackages: { some: primaryPublishedPackageWhere() },
      };
      const PACKAGES_MISSING_PREDICATE: Prisma.EvidenceWhereInput = {
        AND: [
          { status: prismaPkg.EvidenceStatus.REPORTED },
          { verificationPackages: { none: primaryPublishedPackageWhere() } },
        ],
      };
      // Evidence-output incident (2026-10-05) — "protected" is the ONE
      // classification (classifyStorageProtection = PROTECTED): retention in
      // force, or a legal hold that is ON. It used to be "any lock column is
      // non-null", which counted expired retention and an OFF hold as
      // protected while the record itself said "incomplete". Needs-review is
      // its exact complement, written out NULL-safely (NOT over a nullable OR
      // drops the NULL rows).
      const storageNow = new Date();
      const STORAGE_PROTECTED_PREDICATE: Prisma.EvidenceWhereInput = {
        OR: [
          {
            AND: [
              { storageObjectLockMode: { in: ["COMPLIANCE", "GOVERNANCE"] } },
              { storageObjectLockRetainUntilUtc: { gt: storageNow } },
            ],
          },
          { storageObjectLockLegalHoldStatus: "ON" },
        ],
      };
      const STORAGE_NEEDS_REVIEW_PREDICATE: Prisma.EvidenceWhereInput = {
        AND: [
          {
            OR: [
              { storageObjectLockMode: null },
              { storageObjectLockMode: { notIn: ["COMPLIANCE", "GOVERNANCE"] } },
              { storageObjectLockRetainUntilUtc: null },
              { storageObjectLockRetainUntilUtc: { lte: storageNow } },
            ],
          },
          {
            OR: [
              { storageObjectLockLegalHoldStatus: null },
              { storageObjectLockLegalHoldStatus: { not: "ON" } },
            ],
          },
        ],
      };
      const MULTIPART_PREDICATE: Prisma.EvidenceWhereInput = {
        parts: { some: { partIndex: { gt: 0 } } },
      };
      const VERIFICATION_ISSUES_PREDICATE: Prisma.EvidenceWhereInput = {
        verificationStatus: {
          in: [
            prismaPkg.VerificationStatus.REVIEW_REQUIRED,
            prismaPkg.VerificationStatus.FAILED,
          ],
        },
      };
      const UNASSIGNED_PREDICATE: Prisma.EvidenceWhereInput = {
        caseLinks: { none: {} },
      };

      const compose = (extra: Prisma.EvidenceWhereInput): Prisma.EvidenceWhereInput => ({
        AND: [baseWhere, extra],
      });

      const [
        totalActiveRecords,
        reportsReadyCount,
        packagesReadyCount,
        packagesMissingCount,
        storageProtectedCount,
        storageNeedsReviewCount,
        multipartCount,
        verificationIssuesCount,
        unassignedCount,
      ] = await Promise.all([
        prisma.evidence.count({ where: baseWhere }),
        prisma.evidence.count({ where: compose(REPORTS_READY_PREDICATE) }),
        prisma.evidence.count({ where: compose(PACKAGES_READY_PREDICATE) }),
        prisma.evidence.count({ where: compose(PACKAGES_MISSING_PREDICATE) }),
        prisma.evidence.count({ where: compose(STORAGE_PROTECTED_PREDICATE) }),
        prisma.evidence.count({ where: compose(STORAGE_NEEDS_REVIEW_PREDICATE) }),
        prisma.evidence.count({ where: compose(MULTIPART_PREDICATE) }),
        prisma.evidence.count({ where: compose(VERIFICATION_ISSUES_PREDICATE) }),
        prisma.evidence.count({ where: compose(UNASSIGNED_PREDICATE) }),
      ]);

      // Needs-action is a distinct-records count over the OR-union
      // of the three "real problem" predicates. Computing it as a
      // single query (instead of summing) avoids double-counting a
      // record that matches more than one branch (e.g. verification
      // issue + unassigned).
      const needsActionCount = await prisma.evidence.count({
        where: compose({
          OR: [
            VERIFICATION_ISSUES_PREDICATE,
            PACKAGES_MISSING_PREDICATE,
            UNASSIGNED_PREDICATE,
          ],
        }),
      });

      return reply.code(200).send({
        scope,
        source: "workspace_total",
        totalActiveRecords,
        reportsReadyCount,
        packagesReadyCount,
        packagesMissingCount,
        storageProtectedCount,
        storageNeedsReviewCount,
        multipartCount,
        verificationIssuesCount,
        unassignedCount,
        needsActionCount,
      });
    },
  );

  // Phase G4.5 — `/v1/evidence/saved-views/*` route handlers moved to
  // `evidence.saved-views.routes.ts`. The registration call is at
  // the top of `evidenceRoutes`. No semantic change.

  app.post("/v1/evidence/bulk", { preHandler: requireAuth }, async (req, reply) => {
    const userId = getAuthUserId(req);
    const body = BulkEvidenceActionBody.parse(req.body);
    const uniqueIds = [...new Set(body.evidenceIds)];
    const results: Array<{ evidenceId: string; ok: boolean; reason?: string }> = [];
    const updatedItems: Array<ReturnType<typeof mapEvidenceListItem>> = [];

    let caseItem:
      | {
          id: string;
          ownerUserId: string;
          teamId: string | null;
        }
      | null = null;

    if (body.action === "ADD_TO_CASE") {
      if (!body.caseId) {
        return reply.code(400).send({ message: "caseId is required for ADD_TO_CASE" });
      }
      caseItem = await prisma.case.findUnique({
        where: { id: body.caseId },
        select: { id: true, ownerUserId: true, teamId: true },
      });
      if (!caseItem) {
        return reply.code(404).send({ message: "Case not found" });
      }

      // ET-SEC-16 — THE case-link authority, as the single link routes: the
      // case open to the caller (CaseAccess list included) and the
      // EVIDENCE_LINK matrix. Any ACTIVE member, VIEWER included, used to
      // pass here; a caller with no relationship to the case is concealed.
      const caseAuth = await authorizeCaseEvidenceLink({ userId, caseId: caseItem.id });
      if (!caseAuth.allowed) {
        return caseAuth.status === 404
          ? reply.code(404).send({ message: "Case not found" })
          : reply.code(403).send({ message: "Forbidden" });
      }
    }

    // Phase R1 imported `runDestructiveActionGate` here so the bulk TRASH and
    // ARCHIVE branches could run the same governance gate as the single-record
    // routes — the only path that enforces the canonical legal-hold model,
    // which the pre-R1 bulk path skipped entirely.
    //
    // EVIDENCE LIFECYCLE CONVERGENCE (2026-08-24) — the import is gone because
    // the second invocation is gone. The gate runs inside
    // `applyEvidenceLifecycleAction`, which both the single routes and these
    // branches call, so parity is no longer two call sites kept in step by
    // review: it is one call site.

    for (const evidenceId of uniqueIds) {
      try {
        // PHASE 1 (2026-07-21) — per-action canonical capability against the
        // PERSISTED evidence.teamId (owner rule only for personal-scope
        // evidence). Case linking is decided by THE case-link authority
        // (ET-SEC-16) per case below; the record itself must be open to the
        // caller, which is that authority's record rule.
        //
        // EVIDENCE LIFECYCLE CONVERGENCE (2026-08-24) — the four lifecycle
        // actions are NOT resolved here any more. Their authorization is part
        // of `applyEvidenceLifecycleAction`, which resolves it against the
        // persisted row with the same primitive the single routes use. Doing it
        // twice would mean two places could answer differently, which is the
        // class of drift this pass exists to remove.
        const evidence = await getEvidenceWithReadAccess(userId, evidenceId);

        switch (body.action) {
          case "ADD_TO_CASE": {
            if (!caseItem) {
              throw new Error("Case not found");
            }
            if (evidence.deletedAt) {
              throw new Error("Cannot add deleted evidence to a case");
            }
            // PHASE 6 §9.3/§9.6 (2026-07-22) — the SAME cross-team attach
            // gate as the single-record path (cases.routes.ts). Without
            // it this branch overwrote evidence.teamId with the target
            // case's teamId — an implicit cross-tenant transfer a
            // dual-workspace member could trigger in bulk. Strict
            // equality (null === null for personal scope) or 403.
            const crossTeam = evaluateCrossTeamAttach({
              caseTeamId: caseItem.teamId,
              evidenceTeamId: evidence.teamId,
            });
            if (!crossTeam.allowed) {
              await auditEvidenceAction(req, {
                userId,
                action: "evidence.bulk",
                outcome: "blocked",
                severity: "critical",
                resourceId: evidenceId,
                teamId: evidence.teamId,
                metadata: {
                  reason: "forbidden",
                  denyCode: crossTeam.code,
                  eventKind: "CROSS_TEAM_ATTACH_BLOCKED",
                  caseId: caseItem.id,
                  caseTeamId: caseItem.teamId,
                  evidenceTeamId: evidence.teamId,
                },
              });
              throw new Error("Cross-workspace attach is not permitted");
            }
            // Track 1B — attach flows through the CANONICAL
            // case-evidence authority (link row + audit, atomically).
            // The gate above already
            // guarantees teamId: caseItem.teamId equals the evidence's
            // own teamId, so the old direct teamId stamp was a no-op.
            await attachEvidenceToCase({
              caseId: caseItem.id,
              evidenceId,
              actorUserId: userId,
              role: "PRIMARY",
              source: "USER",
              ipAddress: req.ip,
              userAgent: normalizeUserHeader(req),
            });
            const updated = await prisma.evidence.findUniqueOrThrow({
              where: { id: evidenceId },
              select: EVIDENCE_LIST_SELECT,
            });
            updatedItems.push(mapEvidenceListItem(await withOriginalPartCount(updated)));
            break;
          }
          case "REMOVE_FROM_CASE": {
            // Track 1B closure — the canonical link table is the ONE
            // relationship source. "Remove from case" detaches the
            // record from EVERY linked case (the historical bulk action
            // semantically unassigned the record entirely).
            const evidenceCaseLinks = await prisma.caseEvidenceLink.findMany({
              where: { evidenceId },
              select: { caseId: true },
              take: 100,
            });
            if (evidenceCaseLinks.length === 0) {
              throw new Error("Evidence is not assigned to a case");
            }
            // ET-SEC-16 — every case the record leaves is a case mutation
            // under THE case-link authority; this branch checked no case at
            // all. Decided for every linked case before any detach, so a
            // record is detached from all of them or from none.
            for (const link of evidenceCaseLinks) {
              const caseAuth = await authorizeCaseEvidenceLink({ userId, caseId: link.caseId });
              if (!caseAuth.allowed) {
                throw new Error(caseAuth.status === 404 ? "Case not found" : "Forbidden");
              }
            }
            // UC-CASE-001 — a record leaves NONE of its cases when any of them
            // is under an active case hold (decided before any detach; each
            // detach re-checks under the case row lock).
            {
              const held = await prisma.evidenceLegalHold
                .count({
                  where: {
                    caseId: { in: evidenceCaseLinks.map((l) => l.caseId) },
                    status: "ACTIVE",
                    OR: [{ scope: "CASE" }, { historical: true }],
                  },
                })
                .catch(() => null);
              if (held === null) throw new Error("LEGAL_HOLD_STATE_UNAVAILABLE");
              if (held > 0) throw new Error("LEGAL_HOLD_BLOCKED");
            }
            // Detach through the CANONICAL case-evidence authority. Leaving a
            // case never changes the record's workspace (ET-SEC-02).
            for (const link of evidenceCaseLinks) {
              try {
                await detachEvidenceFromCase({
                  caseId: link.caseId,
                  evidenceId,
                  actorUserId: userId,
                  ipAddress: req.ip,
                  userAgent: normalizeUserHeader(req),
                });
              } catch (err) {
                const refusal = caseUnlinkRefusal(err);
                if (refusal) throw new Error(refusal.body.code);
                throw err;
              }
            }
            const updated = await prisma.evidence.findUniqueOrThrow({
              where: { id: evidenceId },
              select: EVIDENCE_LIST_SELECT,
            });
            updatedItems.push(mapEvidenceListItem(await withOriginalPartCount(updated)));
            break;
          }
          // ===================================================================
          // LIFECYCLE BRANCHES — the SAME canonical service the single routes
          // call. Each branch is now four lines: dispatch, map the refusal onto
          // the per-record `reason`, re-read the row for the list projection.
          //
          // The four hand-written copies that stood here carried their own lock
          // checks, their own retention check, their own governance gate on two
          // of the four actions, and their own already-in-state error. They are
          // gone; the parity between single and bulk is now structural rather
          // than reviewed.
          // ===================================================================
          case "ARCHIVE":
          case "RESTORE_ARCHIVED":
          case "TRASH":
          case "RESTORE_TRASH": {
            // Members re-audit (third round, N2) — the SAME tenant audit the
            // single routes write, per record, INSIDE the lifecycle
            // transaction: a failed audit rolls this record's change back (no
            // state change, no custody event) and the record is reported as
            // failed; the rest of the batch is unaffected. The bulk path used
            // to write only the custody event.
            const auditAction = BULK_LIFECYCLE_AUDIT_ACTION[body.action];
            let outcome: Awaited<ReturnType<typeof applyEvidenceLifecycleAction>>;
            try {
              outcome = await applyEvidenceLifecycleAction({
                evidenceId,
                actorUserId: userId,
                action: BULK_LIFECYCLE_ACTION[body.action],
                source: "bulk",
                req,
                auditTx: (tx, written) =>
                  auditEvidenceAction(req, {
                    userId,
                    action: auditAction,
                    outcome: "success",
                    resourceId: evidenceId,
                    teamId: written.teamId,
                    metadata: {
                      actorUserId: userId,
                      productState: written.productState,
                      changed: true,
                      source: "bulk",
                    },
                    db: tx,
                  }),
              });
            } catch (err) {
              // Never a raw database message in the per-record reason.
              req.log.error({ err, lifecycleAction: body.action }, "bulk evidence lifecycle action failed");
              throw new Error("Operation failed");
            }
            // A refusal is recorded as the single route records it (the
            // anti-enumeration 404 excepted).
            if (!outcome.ok && outcome.statusCode !== 404) {
              await auditEvidenceAction(req, {
                userId,
                action: auditAction,
                outcome: "blocked",
                severity: "warning",
                resourceId: evidenceId,
                metadata: { reason: outcome.code, source: "bulk" },
              });
            }
            if (!outcome.ok) {
              throw new Error(outcome.code);
            }
            if (!outcome.changed) {
              // An idempotent success wrote nothing, so it has no transaction
              // to share; its row is still awaited, as on the single route.
              await auditEvidenceAction(req, {
                userId,
                action: auditAction,
                outcome: "success",
                resourceId: evidenceId,
                teamId: outcome.teamId,
                metadata: {
                  actorUserId: userId,
                  productState: outcome.productState,
                  changed: false,
                  source: "bulk",
                },
              });
            }
            const updated = await prisma.evidence.findUniqueOrThrow({
              where: { id: evidenceId },
              select: EVIDENCE_LIST_SELECT,
            });
            updatedItems.push(mapEvidenceListItem(await withOriginalPartCount(updated)));
            break;
          }
          case "EXPORT_METADATA_CSV": {
            const exportItem = await prisma.evidence.findUnique({
              where: { id: evidenceId },
              select: EVIDENCE_LIST_SELECT,
            });
            if (!exportItem) {
              throw new Error("Evidence not found");
            }
            updatedItems.push(mapEvidenceListItem(await withOriginalPartCount(exportItem)));
            break;
          }
          default:
            throw new Error("Unsupported bulk action");
        }

        results.push({ evidenceId, ok: true });
      } catch (error) {
        // PRO-E1-05 / PRO-E2-07 — only a DOMAIN refusal reaches the per-record
        // reason; an unexpected failure (a database or service fault in
        // attach / detach / re-read) is logged and answered "Operation
        // failed", as the lifecycle branches already did.
        const reason = bulkRefusalReason(error);
        if (reason === BULK_OPERATION_FAILED) {
          req.log.error({ err: error, bulkAction: body.action }, "bulk evidence action failed");
        }
        results.push({ evidenceId, ok: false, reason });
      }
    }

    if (body.action === "EXPORT_METADATA_CSV") {
      const csvItems = results
        .filter((result) => result.ok)
        .map((result) => updatedItems.find((item) => item.id === result.evidenceId))
        .filter((item): item is ReturnType<typeof mapEvidenceListItem> => Boolean(item));

      const csv = buildMetadataCsv(csvItems);
      // The other export routes audit; this one wrote no record that metadata
      // for these evidence ids left the system (EVID-013).
      // PRO-E1-12 — the row names EVERY exported record (bounded: the bulk
      // action takes at most 100) and the workspace each belongs to, not just
      // the first id.
      const exportedIds = csvItems.map((item) => item.id).slice(0, 100);
      const exportedTeams = exportedIds.length
        ? await prisma.evidence.findMany({ where: { id: { in: exportedIds } }, select: { id: true, teamId: true } })
        : [];
      const byWorkspace: Record<string, number> = {};
      for (const row of exportedTeams) {
        const key = row.teamId ?? "personal";
        byWorkspace[key] = (byWorkspace[key] ?? 0) + 1;
      }
      const workspaceKeys = Object.keys(byWorkspace);
      // The audit metadata is size-bounded (5 KiB): 100 ids fit; workspace
      // attribution keeps the ten largest groups and counts the rest.
      const topWorkspaces = Object.fromEntries(
        Object.entries(byWorkspace).sort((x, y) => y[1] - x[1]).slice(0, 10),
      );
      await auditEvidenceAction(req, {
        userId,
        action: "evidence.metadata_csv_export",
        outcome: "success",
        resourceId: csvItems[0]?.id ?? "bulk",
        teamId: workspaceKeys.length === 1 && workspaceKeys[0] !== "personal" ? workspaceKeys[0] : null,
        metadata: {
          exportedCount: csvItems.length,
          failedCount: results.filter((item) => !item.ok).length,
          exportedIds,
          byWorkspace: topWorkspaces,
          otherWorkspaceCount: Math.max(0, workspaceKeys.length - 10),
        },
      });
      return reply.code(200).send({
        successCount: results.filter((item) => item.ok).length,
        failedCount: results.filter((item) => !item.ok).length,
        results,
        fileName: `evidence-metadata-${new Date().toISOString().slice(0, 10)}.csv`,
        csv,
      });
    }

    return reply.code(200).send({
      successCount: results.filter((item) => item.ok).length,
      failedCount: results.filter((item) => !item.ok).length,
      results,
      items: updatedItems,
    });
  });

  app.get("/v1/evidence/:id/comments", { preHandler: requireAuth }, async (req, reply) => {
    const userId = getAuthUserId(req);
    const id = z.string().uuid().parse((req.params as ParamsId).id);
    const evidence = await getEvidenceWithReadAccess(userId, id);

    // EVID-011 (decided 2026-11-07), in the product's own terms (the composer's
    // copy): INTERNAL is private to the record's workspace — its ACTIVE members
    // and the record's owner; TEAM is visible to the collaboration group too —
    // every reader of the record, including one who reads it through a
    // collaboration group share. The author always reads their own comment.
    // The label used to change nothing: a collaboration-group reader got
    // workspace-private comments.
    const seesInternal =
      evidence.ownerUserId === userId ||
      (evidence.teamId !== null &&
        (await prisma.teamMember.count({ where: { teamId: evidence.teamId, userId, status: "ACTIVE" } })) > 0);
    const comments = await prisma.evidenceReviewerComment.findMany({
      where: {
        evidenceId: id,
        deletedAt: null,
        ...(seesInternal ? {} : { OR: [{ visibility: { not: "INTERNAL" } }, { authorUserId: userId }] }),
      },
      include: { author: { select: { id: true, displayName: true, email: true } } },
      orderBy: { createdAt: "desc" },
    });
    // PRO-E2-09 (WS-ENT) — per item, the edit/delete routes' own rule: the
    // author, or a manager of the record's collaborative content. Additive.
    const writable = await canWriteCollaborativeContent(userId, id);
    const managesComments = writable && (await canManageEvidenceCollaborativeContent(userId, evidence));

    return reply.code(200).send({
      canWrite: writable,
      items: comments.map((comment) => ({
        canManage: writable && (comment.authorUserId === userId || managesComments),
        id: comment.id,
        evidenceId: comment.evidenceId,
        visibility: comment.visibility,
        // PRO-R2-07 — a reviewer note stored as a v1 envelope reads as its text.
        body: decodeReviewerNoteEnvelope(comment.body).body,
        noteType: decodeReviewerNoteEnvelope(comment.body).type,
        createdAt: comment.createdAt.toISOString(),
        updatedAt: comment.updatedAt.toISOString(),
        edited: comment.updatedAt.getTime() !== comment.createdAt.getTime(),
        author: mapCollaborativeAuthor(comment.author),
        // DEC-15 — only the author may edit (PRO-E2-03); additive for clients.
        viewerCanEdit: comment.authorUserId === userId,
      })),
    });
  });

  app.post("/v1/evidence/:id/comments", { preHandler: requireAuth }, async (req, reply) => {
    const userId = getAuthUserId(req);
    const id = z.string().uuid().parse((req.params as ParamsId).id);
    const body = ReviewerCommentBody.parse(req.body);
    await getEvidenceForCollaborativeWrite(userId, id);

    // The content and its audit event commit together: a comment that exists
    // always says who wrote it (EVID-010).
    const created = await prisma.$transaction(async (tx) => {
      const row = await tx.evidenceReviewerComment.create({
        data: {
          evidenceId: id,
          authorUserId: userId,
          body: body.body,
          visibility: body.visibility,
        },
        include: { author: { select: { id: true, displayName: true, email: true } } },
      });
      await appendReviewerAuditEventTx(tx, {
        evidenceId: id,
        actorUserId: userId,
        eventType: prismaPkg.EvidenceReviewerAuditEventType.COMMENT_CREATED,
        metadata: {
          commentId: row.id,
          visibility: row.visibility,
        } as Prisma.InputJsonValue,
      });
      return row;
    });

    return reply.code(201).send({
      comment: {
        id: created.id,
        evidenceId: created.evidenceId,
        visibility: created.visibility,
        body: created.body,
        createdAt: created.createdAt.toISOString(),
        updatedAt: created.updatedAt.toISOString(),
        edited: false,
        author: mapCollaborativeAuthor(created.author),
        // DEC-15 — only the author may edit (PRO-E2-03); additive for clients.
        viewerCanEdit: true,
      },
    });
  });

  app.patch(
    "/v1/evidence/:id/comments/:commentId",
    { preHandler: requireAuth },
    async (req, reply) => {
      const userId = getAuthUserId(req);
      const id = z.string().uuid().parse((req.params as ParamsId).id);
      const commentId = z.string().uuid().parse((req.params as { commentId: string }).commentId);
      const body = ReviewerCommentUpdateBody.parse(req.body);
      await getEvidenceForCollaborativeWrite(userId, id);
      const comment = await prisma.evidenceReviewerComment.findUnique({ where: { id: commentId } });

      if (!comment || comment.evidenceId !== id || comment.deletedAt) {
        return reply.code(404).send({ message: "Comment not found" });
      }

      // PRO-E2-03 / DEC-15 — only the author rewrites their own words. A
      // manager may soft-delete (DELETE keeps the manager tier) but never edits
      // text that stays attributed to someone else.
      if (comment.authorUserId !== userId) {
        return reply.code(403).send({
          message: "Only the author can edit this. A manager can remove it instead.",
          code: "AUTHOR_ONLY_EDIT",
        });
      }

      const updated = await prisma.$transaction(async (tx) => {
        const row = await tx.evidenceReviewerComment.update({
          where: { id: commentId },
          data: {
            ...(body.body !== undefined ? { body: body.body } : {}),
            ...(body.visibility !== undefined ? { visibility: body.visibility } : {}),
          },
          include: { author: { select: { id: true, displayName: true, email: true } } },
        });
        await appendReviewerAuditEventTx(tx, {
          evidenceId: id,
          actorUserId: userId,
          eventType: prismaPkg.EvidenceReviewerAuditEventType.COMMENT_UPDATED,
          metadata: {
            commentId: row.id,
            visibility: row.visibility,
          } as Prisma.InputJsonValue,
        });
        return row;
      });

      return reply.code(200).send({
        comment: {
          id: updated.id,
          evidenceId: updated.evidenceId,
          visibility: updated.visibility,
          body: updated.body,
          createdAt: updated.createdAt.toISOString(),
          updatedAt: updated.updatedAt.toISOString(),
          edited: updated.updatedAt.getTime() !== updated.createdAt.getTime(),
          author: mapCollaborativeAuthor(updated.author),
          // DEC-15 — only the author may edit (PRO-E2-03); additive for clients.
          viewerCanEdit: true,
        },
      });
    }
  );

  app.delete(
    "/v1/evidence/:id/comments/:commentId",
    { preHandler: requireAuth },
    async (req, reply) => {
      const userId = getAuthUserId(req);
      const id = z.string().uuid().parse((req.params as ParamsId).id);
      const commentId = z.string().uuid().parse((req.params as { commentId: string }).commentId);
      const evidence = await getEvidenceForCollaborativeWrite(userId, id);
      const comment = await prisma.evidenceReviewerComment.findUnique({ where: { id: commentId } });

      if (!comment || comment.evidenceId !== id || comment.deletedAt) {
        return reply.code(404).send({ message: "Comment not found" });
      }

      const canManage =
        comment.authorUserId === userId ||
        (await canManageEvidenceCollaborativeContent(userId, evidence));
      if (!canManage) {
        return reply.code(403).send({ message: "Forbidden" });
      }

      await prisma.$transaction(async (tx) => {
        await tx.evidenceReviewerComment.update({
          where: { id: commentId },
          data: { deletedAt: new Date() },
        });
        await appendReviewerAuditEventTx(tx, {
          evidenceId: id,
          actorUserId: userId,
          eventType: prismaPkg.EvidenceReviewerAuditEventType.COMMENT_DELETED,
          metadata: { commentId } as Prisma.InputJsonValue,
        });
      });

      return reply.code(200).send({ deleted: true });
    }
  );

  app.get("/v1/evidence/:id/legal-notes", { preHandler: requireAuth }, async (req, reply) => {
    const userId = getAuthUserId(req);
    const id = z.string().uuid().parse((req.params as ParamsId).id);
    const evidence = await getEvidenceWithReadAccess(userId, id);

    // EVID-011 — a PRIVILEGED note is read by its author and by those who may
    // manage the record's collaborative content (the owner, or OWNER / ADMIN
    // with current authority: canManageEvidenceCollaborativeContent), never by
    // every reader. It reached VIEWER with its author's email. Other note types
    // keep the record's read audience. This narrows who sees the note; it makes
    // no claim about legal privilege.
    const seesPrivileged = await canManageEvidenceCollaborativeContent(userId, evidence);
    const items = await prisma.evidenceLegalNote.findMany({
      where: {
        evidenceId: id,
        deletedAt: null,
        ...(seesPrivileged ? {} : { OR: [{ noteType: { not: "PRIVILEGED" } }, { authorUserId: userId }] }),
      },
      include: { author: { select: { id: true, displayName: true, email: true } } },
      orderBy: { createdAt: "desc" },
    });
    // PRO-E2-09 (WS-ENT) — per note, the edit/delete routes' own rule.
    const writable = await canWriteCollaborativeContent(userId, id);

    return reply.code(200).send({
      canWrite: writable,
      items: items.map((note) => ({
        canManage: writable && (note.authorUserId === userId || seesPrivileged),
        id: note.id,
        evidenceId: note.evidenceId,
        noteType: note.noteType,
        body: note.body,
        createdAt: note.createdAt.toISOString(),
        updatedAt: note.updatedAt.toISOString(),
        edited: note.updatedAt.getTime() !== note.createdAt.getTime(),
        author: mapCollaborativeAuthor(note.author),
        // DEC-15 — only the author may edit (PRO-E2-03); additive for clients.
        viewerCanEdit: note.authorUserId === userId,
      })),
    });
  });

  app.post("/v1/evidence/:id/legal-notes", { preHandler: requireAuth }, async (req, reply) => {
    const userId = getAuthUserId(req);
    const id = z.string().uuid().parse((req.params as ParamsId).id);
    const body = LegalNoteBody.parse(req.body);
    await getEvidenceForCollaborativeWrite(userId, id);

    const created = await prisma.$transaction(async (tx) => {
      const row = await tx.evidenceLegalNote.create({
        data: {
          evidenceId: id,
          authorUserId: userId,
          noteType: body.noteType,
          body: body.body,
        },
        include: { author: { select: { id: true, displayName: true, email: true } } },
      });
      await appendReviewerAuditEventTx(tx, {
        evidenceId: id,
        actorUserId: userId,
        eventType: prismaPkg.EvidenceReviewerAuditEventType.LEGAL_NOTE_CREATED,
        metadata: {
          legalNoteId: row.id,
          noteType: row.noteType,
        } as Prisma.InputJsonValue,
      });
      return row;
    });

    return reply.code(201).send({
      legalNote: {
        id: created.id,
        evidenceId: created.evidenceId,
        noteType: created.noteType,
        body: created.body,
        createdAt: created.createdAt.toISOString(),
        updatedAt: created.updatedAt.toISOString(),
        edited: false,
        author: mapCollaborativeAuthor(created.author),
        // DEC-15 — only the author may edit (PRO-E2-03); additive for clients.
        viewerCanEdit: true,
      },
    });
  });

  app.patch(
    "/v1/evidence/:id/legal-notes/:noteId",
    { preHandler: requireAuth },
    async (req, reply) => {
      const userId = getAuthUserId(req);
      const id = z.string().uuid().parse((req.params as ParamsId).id);
      const noteId = z.string().uuid().parse((req.params as { noteId: string }).noteId);
      const body = LegalNoteUpdateBody.parse(req.body);
      await getEvidenceForCollaborativeWrite(userId, id);
      const note = await prisma.evidenceLegalNote.findUnique({ where: { id: noteId } });

      if (!note || note.evidenceId !== id || note.deletedAt) {
        return reply.code(404).send({ message: "Legal note not found" });
      }

      // PRO-E2-03 / DEC-15 — only the author rewrites their own words. A
      // manager may soft-delete (DELETE keeps the manager tier) but never edits
      // text that stays attributed to someone else.
      if (note.authorUserId !== userId) {
        return reply.code(403).send({
          message: "Only the author can edit this. A manager can remove it instead.",
          code: "AUTHOR_ONLY_EDIT",
        });
      }

      const updated = await prisma.$transaction(async (tx) => {
        const row = await tx.evidenceLegalNote.update({
          where: { id: noteId },
          data: {
            ...(body.body !== undefined ? { body: body.body } : {}),
            ...(body.noteType !== undefined ? { noteType: body.noteType } : {}),
          },
          include: { author: { select: { id: true, displayName: true, email: true } } },
        });
        await appendReviewerAuditEventTx(tx, {
          evidenceId: id,
          actorUserId: userId,
          eventType: prismaPkg.EvidenceReviewerAuditEventType.LEGAL_NOTE_UPDATED,
          metadata: {
            legalNoteId: row.id,
            noteType: row.noteType,
          } as Prisma.InputJsonValue,
        });
        return row;
      });

      return reply.code(200).send({
        legalNote: {
          id: updated.id,
          evidenceId: updated.evidenceId,
          noteType: updated.noteType,
          body: updated.body,
          createdAt: updated.createdAt.toISOString(),
          updatedAt: updated.updatedAt.toISOString(),
          edited: updated.updatedAt.getTime() !== updated.createdAt.getTime(),
          author: mapCollaborativeAuthor(updated.author),
          // DEC-15 — only the author may edit (PRO-E2-03); additive for clients.
          viewerCanEdit: true,
        },
      });
    }
  );

  app.delete(
    "/v1/evidence/:id/legal-notes/:noteId",
    { preHandler: requireAuth },
    async (req, reply) => {
      const userId = getAuthUserId(req);
      const id = z.string().uuid().parse((req.params as ParamsId).id);
      const noteId = z.string().uuid().parse((req.params as { noteId: string }).noteId);
      const evidence = await getEvidenceForCollaborativeWrite(userId, id);
      const note = await prisma.evidenceLegalNote.findUnique({ where: { id: noteId } });

      if (!note || note.evidenceId !== id || note.deletedAt) {
        return reply.code(404).send({ message: "Legal note not found" });
      }

      const canManage =
        note.authorUserId === userId ||
        (await canManageEvidenceCollaborativeContent(userId, evidence));
      if (!canManage) {
        return reply.code(403).send({ message: "Forbidden" });
      }

      await prisma.$transaction(async (tx) => {
        await tx.evidenceLegalNote.update({
          where: { id: noteId },
          data: { deletedAt: new Date() },
        });
        await appendReviewerAuditEventTx(tx, {
          evidenceId: id,
          actorUserId: userId,
          eventType: prismaPkg.EvidenceReviewerAuditEventType.LEGAL_NOTE_DELETED,
          metadata: { legalNoteId: noteId } as Prisma.InputJsonValue,
        });
      });

      return reply.code(200).send({ deleted: true });
    }
  );

  app.get("/v1/evidence/:id/annotations", { preHandler: requireAuth }, async (req, reply) => {
    const userId = getAuthUserId(req);
    const id = z.string().uuid().parse((req.params as ParamsId).id);
    await getEvidenceWithReadAccess(userId, id);

    const items = await prisma.evidenceAnnotation.findMany({
      where: { evidenceId: id, deletedAt: null },
      include: { author: { select: { id: true, displayName: true, email: true } } },
      orderBy: { createdAt: "desc" },
    });

    return reply.code(200).send({
      canWrite: await canWriteCollaborativeContent(userId, id),
      items: items.map((annotation) => ({
        id: annotation.id,
        evidenceId: annotation.evidenceId,
        evidencePartId: annotation.evidencePartId ?? null,
        annotationType: annotation.annotationType,
        body: annotation.body ?? null,
        pageNumber: annotation.pageNumber ?? null,
        mediaTimestampMs: annotation.mediaTimestampMs ?? null,
        x: annotation.x ?? null,
        y: annotation.y ?? null,
        width: annotation.width ?? null,
        height: annotation.height ?? null,
        coordinateSpace: annotation.coordinateSpace,
        createdAt: annotation.createdAt.toISOString(),
        updatedAt: annotation.updatedAt.toISOString(),
        edited: annotation.updatedAt.getTime() !== annotation.createdAt.getTime(),
        author: mapCollaborativeAuthor(annotation.author),
        // DEC-15 — only the author may edit (PRO-E2-03); additive for clients.
        viewerCanEdit: annotation.authorUserId === userId,
      })),
    });
  });

  app.post("/v1/evidence/:id/annotations", { preHandler: requireAuth }, async (req, reply) => {
    const userId = getAuthUserId(req);
    const id = z.string().uuid().parse((req.params as ParamsId).id);
    const body = AnnotationBody.parse(req.body);
    await getEvidenceForCollaborativeWrite(userId, id);

    if (body.evidencePartId && !(await annotationPartBelongsToEvidence(body.evidencePartId, id))) {
      return reply.code(400).send(ANNOTATION_PART_MISMATCH);
    }

    const created = await prisma.$transaction(async (tx) => {
      const row = await tx.evidenceAnnotation.create({
        data: {
          evidenceId: id,
          evidencePartId: body.evidencePartId ?? null,
          authorUserId: userId,
          annotationType: body.annotationType,
          body: body.body ?? null,
          pageNumber: body.pageNumber ?? null,
          mediaTimestampMs: body.mediaTimestampMs ?? null,
          x: body.x ?? null,
          y: body.y ?? null,
          width: body.width ?? null,
          height: body.height ?? null,
          coordinateSpace: body.coordinateSpace,
        },
        include: { author: { select: { id: true, displayName: true, email: true } } },
      });
      await appendReviewerAuditEventTx(tx, {
        evidenceId: id,
        actorUserId: userId,
        eventType: prismaPkg.EvidenceReviewerAuditEventType.ANNOTATION_CREATED,
        metadata: {
          annotationId: row.id,
          annotationType: row.annotationType,
          evidencePartId: row.evidencePartId ?? null,
        } as Prisma.InputJsonValue,
      });
      return row;
    });

    return reply.code(201).send({
      annotation: {
        id: created.id,
        evidenceId: created.evidenceId,
        evidencePartId: created.evidencePartId ?? null,
        annotationType: created.annotationType,
        body: created.body ?? null,
        pageNumber: created.pageNumber ?? null,
        mediaTimestampMs: created.mediaTimestampMs ?? null,
        x: created.x ?? null,
        y: created.y ?? null,
        width: created.width ?? null,
        height: created.height ?? null,
        coordinateSpace: created.coordinateSpace,
        createdAt: created.createdAt.toISOString(),
        updatedAt: created.updatedAt.toISOString(),
        edited: false,
        author: mapCollaborativeAuthor(created.author),
        // DEC-15 — only the author may edit (PRO-E2-03); additive for clients.
        viewerCanEdit: true,
      },
    });
  });

  app.patch(
    "/v1/evidence/:id/annotations/:annotationId",
    { preHandler: requireAuth },
    async (req, reply) => {
      const userId = getAuthUserId(req);
      const id = z.string().uuid().parse((req.params as ParamsId).id);
      const annotationId = z
        .string()
        .uuid()
        .parse((req.params as { annotationId: string }).annotationId);
      const body = AnnotationUpdateBody.parse(req.body);
      await getEvidenceForCollaborativeWrite(userId, id);
      const annotation = await prisma.evidenceAnnotation.findUnique({ where: { id: annotationId } });

      if (!annotation || annotation.evidenceId !== id || annotation.deletedAt) {
        return reply.code(404).send({ message: "Annotation not found" });
      }

      // PRO-E2-03 / DEC-15 — only the author rewrites their own words. A
      // manager may soft-delete (DELETE keeps the manager tier) but never edits
      // text that stays attributed to someone else.
      if (annotation.authorUserId !== userId) {
        return reply.code(403).send({
          message: "Only the author can edit this. A manager can remove it instead.",
          code: "AUTHOR_ONLY_EDIT",
        });
      }
      if (body.evidencePartId && !(await annotationPartBelongsToEvidence(body.evidencePartId, id))) {
        return reply.code(400).send(ANNOTATION_PART_MISMATCH);
      }

      const updated = await prisma.$transaction(async (tx) => {
        const row = await tx.evidenceAnnotation.update({
          where: { id: annotationId },
          data: {
            ...(body.evidencePartId !== undefined ? { evidencePartId: body.evidencePartId ?? null } : {}),
            ...(body.annotationType !== undefined ? { annotationType: body.annotationType } : {}),
            ...(body.body !== undefined ? { body: body.body ?? null } : {}),
            ...(body.pageNumber !== undefined ? { pageNumber: body.pageNumber ?? null } : {}),
            ...(body.mediaTimestampMs !== undefined
              ? { mediaTimestampMs: body.mediaTimestampMs ?? null }
              : {}),
            ...(body.x !== undefined ? { x: body.x ?? null } : {}),
            ...(body.y !== undefined ? { y: body.y ?? null } : {}),
            ...(body.width !== undefined ? { width: body.width ?? null } : {}),
            ...(body.height !== undefined ? { height: body.height ?? null } : {}),
            ...(body.coordinateSpace !== undefined
              ? { coordinateSpace: body.coordinateSpace }
              : {}),
          },
          include: { author: { select: { id: true, displayName: true, email: true } } },
        });
        await appendReviewerAuditEventTx(tx, {
          evidenceId: id,
          actorUserId: userId,
          eventType: prismaPkg.EvidenceReviewerAuditEventType.ANNOTATION_UPDATED,
          metadata: {
            annotationId: row.id,
            annotationType: row.annotationType,
            evidencePartId: row.evidencePartId ?? null,
          } as Prisma.InputJsonValue,
        });
        return row;
      });

      return reply.code(200).send({
        annotation: {
          id: updated.id,
          evidenceId: updated.evidenceId,
          evidencePartId: updated.evidencePartId ?? null,
          annotationType: updated.annotationType,
          body: updated.body ?? null,
          pageNumber: updated.pageNumber ?? null,
          mediaTimestampMs: updated.mediaTimestampMs ?? null,
          x: updated.x ?? null,
          y: updated.y ?? null,
          width: updated.width ?? null,
          height: updated.height ?? null,
          coordinateSpace: updated.coordinateSpace,
          createdAt: updated.createdAt.toISOString(),
          updatedAt: updated.updatedAt.toISOString(),
          edited: updated.updatedAt.getTime() !== updated.createdAt.getTime(),
          author: mapCollaborativeAuthor(updated.author),
          // DEC-15 — only the author may edit (PRO-E2-03); additive for clients.
          viewerCanEdit: true,
        },
      });
    }
  );

  app.delete(
    "/v1/evidence/:id/annotations/:annotationId",
    { preHandler: requireAuth },
    async (req, reply) => {
      const userId = getAuthUserId(req);
      const id = z.string().uuid().parse((req.params as ParamsId).id);
      const annotationId = z
        .string()
        .uuid()
        .parse((req.params as { annotationId: string }).annotationId);
      const evidence = await getEvidenceForCollaborativeWrite(userId, id);
      const annotation = await prisma.evidenceAnnotation.findUnique({ where: { id: annotationId } });

      if (!annotation || annotation.evidenceId !== id || annotation.deletedAt) {
        return reply.code(404).send({ message: "Annotation not found" });
      }

      const canManage =
        annotation.authorUserId === userId ||
        (await canManageEvidenceCollaborativeContent(userId, evidence));
      if (!canManage) {
        return reply.code(403).send({ message: "Forbidden" });
      }

      await prisma.$transaction(async (tx) => {
        await tx.evidenceAnnotation.update({
          where: { id: annotationId },
          data: { deletedAt: new Date() },
        });
        await appendReviewerAuditEventTx(tx, {
          evidenceId: id,
          actorUserId: userId,
          eventType: prismaPkg.EvidenceReviewerAuditEventType.ANNOTATION_DELETED,
          metadata: { annotationId } as Prisma.InputJsonValue,
        });
      });

      return reply.code(200).send({ deleted: true });
    }
  );

  app.get("/v1/evidence/:id/comparison", { preHandler: requireAuth }, async (req, reply) => {
    const userId = getAuthUserId(req);
    const id = z.string().uuid().parse((req.params as ParamsId).id);
    const evidence = await getEvidenceWithReadAccess(userId, id);
    const parts = await prisma.evidencePart.findMany({
      where: { evidenceId: id },
      orderBy: { partIndex: "asc" },
      select: {
        id: true,
        partIndex: true,
        originalFileName: true,
        mimeType: true,
        sha256: true,
        sizeBytes: true,
      },
    });
    const latestReport = await prisma.report.findFirst({
      where: { evidenceId: id },
      orderBy: { version: "desc" },
      select: {
        version: true,
        generatedAtUtc: true,
        verificationPackageVersion: true,
        // The report snapshots the trust decision as it stood when the report
        // was generated; the verification package snapshots it again when the
        // package was built. Comparison mode aligns the two, which it cannot
        // do while only one side is projected.
        trustDecisionSnapshot: true,
      },
    });
    const latestPackage = await prisma.verificationPackage.findFirst({
      where: primaryPublishedPackageWhere({ evidenceId: id }),
      orderBy: { version: "desc" },
      select: { version: true, generatedAtUtc: true, packageType: true, trustDecisionSnapshot: true },
    }).then((row) => (row ? asPublishedPackage(row) : null));

    return reply.code(200).send({
      evidenceId: id,
      original: {
        mimeType: evidence.mimeType ?? null,
        sizeBytes: bigintToString(evidence.sizeBytes),
        originalFileName: evidence.originalFileName ?? null,
        displayFileName: evidence.displayFileName ?? null,
        fileSha256: evidence.fileSha256 ?? null,
        fingerprintHash: evidence.fingerprintHash ?? null,
      },
      previewRepresentation: {
        mimeType: evidence.mimeType ?? null,
        primaryKind: detectEvidenceAssetKind(evidence.mimeType ?? null),
        previewable: isPreviewableEvidenceKind(detectEvidenceAssetKind(evidence.mimeType ?? null)),
      },
      reportArtifact: latestReport
        ? {
            version: latestReport.version,
            generatedAtUtc: latestReport.generatedAtUtc.toISOString(),
            verificationPackageVersion: latestReport.verificationPackageVersion ?? null,
            trustDecisionSnapshot: toJsonSafe(normalizeTrustDecisionSnapshot(latestReport.trustDecisionSnapshot)),
          }
        : null,
      verificationPackage: latestPackage
        ? {
            version: latestPackage.version,
            generatedAtUtc: latestPackage.generatedAtUtc.toISOString(),
            packageType: latestPackage.packageType ?? null,
            manifestDigest: null,
            trustDecisionSnapshot: toJsonSafe(normalizeTrustDecisionSnapshot(latestPackage.trustDecisionSnapshot)),
          }
        : null,
      contentItems: parts.map((part) => ({
        id: part.id,
        partIndex: part.partIndex,
        originalFileName: part.originalFileName ?? null,
        mimeType: part.mimeType ?? null,
        sha256: part.sha256 ?? null,
        sizeBytes: bigintToString(part.sizeBytes),
      })),
      // PRO-E2-11 — no comparison computes these flags, so none is advertised:
      // a constant null read as "no mismatch" to an API consumer. Every
      // client already treats a null group as "nothing to show".
      mismatchFlags: null,
    });
  });

  app.get("/v1/evidence/:id/duplicates", { preHandler: requireAuth }, async (req, reply) => {
    const userId = getAuthUserId(req);
    const id = z.string().uuid().parse((req.params as ParamsId).id);
    const evidence = await getEvidenceWithReadAccess(userId, id);
    const accessContext = await getAccessibleEvidenceContext(userId);
    // EVID-009 — a duplicate is a duplicate inside this record's own workspace.
    // A record in one Organization does not report matches from another.
    const recordWorkspaceId = await resolveEvidenceWorkspaceId(
      { teamId: evidence.teamId, ownerUserId: evidence.ownerUserId },
      prisma as never,
    );
    const recordWorkspaceWhere: Prisma.EvidenceWhereInput = recordWorkspaceId
      ? await workspaceEvidenceWhere(recordWorkspaceId, prisma as never)
      : { teamId: null, ownerUserId: evidence.ownerUserId };
    const reachWhere = buildEvidenceListBaseWhere({
      query: {
        caseId: null,
        scope: "all",
        limit: 100,
        cursor: null,
        search: null,
        status: null,
        type: null,
        caseAssignment: "all",
        reportReady: "all",
        tsaStatus: null,
        otsStatus: null,
        verificationDisclosure: null,
        verificationStatus: null,
        acquisition: null,
        review: "all",
        retention: "all",
        sort: "newest",
      },
      userId,
      memberTeamIds: accessContext.memberTeamIds,
    });
    const accessWhere: Prisma.EvidenceWhereInput = { AND: [reachWhere, recordWorkspaceWhere] };

    const partHashes = await prisma.evidencePart.findMany({
      where: { evidenceId: id, sha256: { not: null } },
      select: { sha256: true },
    });
    const partHashValues = partHashes.map((part) => part.sha256).filter((value): value is string => Boolean(value));

    const [exactHashMatches, fingerprintMatches, partHashMatches, possibleMetadataMatches] = await Promise.all(
      [
        evidence.fileSha256
          ? prisma.evidence.findMany({
              where: {
                AND: [
                  accessWhere,
                  { id: { not: id } },
                  { fileSha256: evidence.fileSha256 },
                ],
              },
              select: EVIDENCE_LIST_SELECT,
              take: 20,
            })
          : Promise.resolve([]),
        evidence.fingerprintHash
          ? prisma.evidence.findMany({
              where: {
                AND: [
                  accessWhere,
                  { id: { not: id } },
                  { fingerprintHash: evidence.fingerprintHash },
                ],
              },
              select: EVIDENCE_LIST_SELECT,
              take: 20,
            })
          : Promise.resolve([]),
        partHashValues.length > 0
          ? prisma.evidence.findMany({
              where: {
                AND: [
                  accessWhere,
                  { id: { not: id } },
                  { parts: { some: { sha256: { in: partHashValues } } } },
                ],
              },
              select: EVIDENCE_LIST_SELECT,
              take: 20,
            })
          : Promise.resolve([]),
        evidence.originalFileName && evidence.mimeType && evidence.sizeBytes
          ? prisma.evidence.findMany({
              where: {
                AND: [
                  accessWhere,
                  { id: { not: id } },
                  { originalFileName: evidence.originalFileName },
                  { mimeType: evidence.mimeType },
                  { sizeBytes: evidence.sizeBytes },
                ],
              },
              select: EVIDENCE_LIST_SELECT,
              take: 20,
            })
          : Promise.resolve([]),
      ].map(async (matches) => withOriginalPartCounts(await matches)),
    );

    // Phase EVIDENCE-DUPLICATES-GROUPING — assemble a deduped,
    // grouped view of the four match arrays. The existing per-
    // category arrays stay in the response (back-compat for any
    // other consumer + tests); the UI prefers the new
    // `groupedMatches` array, which:
    //
    //   - dedupes across the four arrays so a record that matches
    //     by exact hash + fingerprint + part hash appears ONCE;
    //   - groups part-level matches by parent evidenceId so a
    //     single record with 8 matching parts appears ONCE, with
    //     `matchedPartsCount: 8`;
    //   - returns `rawTitle: string | null` (the unsubstituted
    //     evidence.title column) so the UI's cascade
    //     (title → displayFileName → originalFileName → type
    //     → shortId) can actually run. Previously the backend
    //     pre-substituted "Digital Evidence Record" via
    //     `resolveEvidenceTitle` and that masked the empty title,
    //     so every row rendered the same fallback.
    //
    // The grouping is pure post-processing — no schema changes,
    // no new queries, no permission changes.
    type MatchReason =
      | "exact_hash"
      | "fingerprint"
      | "part_hash"
      | "metadata";

    type GroupedMatch = {
      evidenceId: string;
      rawTitle: string | null;
      displayFileName: string | null;
      originalFileName: string | null;
      type: string;
      mimeType: string | null;
      itemCount: number;
      createdAt: string;
      matchReasons: MatchReason[];
      matchedPartsCount: number;
    };

    const grouped = new Map<string, GroupedMatch>();
    const addToGroup = (
      rows: typeof exactHashMatches,
      reason: MatchReason,
    ) => {
      for (const row of rows) {
        const existing = grouped.get(row.id);
        if (existing) {
          if (!existing.matchReasons.includes(reason)) {
            existing.matchReasons.push(reason);
          }
          if (reason === "part_hash") {
            // We don't yet know the exact part overlap count here,
            // so increment by 1 per matching record to keep the
            // count an honest lower bound. A future enhancement can
            // run a `count()` on the part-hash overlap.
            existing.matchedPartsCount += 1;
          }
        } else {
          grouped.set(row.id, {
            evidenceId: row.id,
            // The raw title column — NOT routed through
            // resolveEvidenceTitle (which would inject the
            // "Digital Evidence Record" fallback). The UI cascades
            // through displayFileName / originalFileName / type
            // before falling back to a shortened id.
            rawTitle: typeof row.title === "string" && row.title.trim() ? row.title.trim() : null,
            displayFileName: row.displayFileName ?? null,
            originalFileName: row.originalFileName ?? null,
            type: row.type,
            mimeType: row.mimeType ?? null,
            // Wire contract D — user items (ORIGINAL parts; one recording = one).
            itemCount: countEvidenceUserItems({
              acquisitionMode: row.acquisitionMode ?? null,
              originalPartCount: row._count.parts,
            }),
            createdAt: row.createdAt.toISOString(),
            matchReasons: [reason],
            matchedPartsCount: reason === "part_hash" ? 1 : 0,
          });
        }
      }
    };

    addToGroup(exactHashMatches, "exact_hash");
    addToGroup(fingerprintMatches, "fingerprint");
    addToGroup(partHashMatches, "part_hash");
    addToGroup(possibleMetadataMatches, "metadata");

    const groupedMatches = Array.from(grouped.values()).sort((a, b) => {
      // Stronger evidence first: exact_hash > fingerprint >
      // part_hash > metadata. Within the same strength, newest
      // record first.
      const strength = (m: GroupedMatch) => {
        if (m.matchReasons.includes("exact_hash")) return 0;
        if (m.matchReasons.includes("fingerprint")) return 1;
        if (m.matchReasons.includes("part_hash")) return 2;
        return 3;
      };
      const diff = strength(a) - strength(b);
      if (diff !== 0) return diff;
      return a.createdAt < b.createdAt ? 1 : -1;
    });

    return reply.code(200).send({
      exactHashMatches: exactHashMatches.map(mapEvidenceListItem),
      fingerprintMatches: fingerprintMatches.map(mapEvidenceListItem),
      partHashMatches: partHashMatches.map(mapEvidenceListItem),
      possibleMetadataMatches: possibleMetadataMatches.map(mapEvidenceListItem),
      groupedMatches,
      totalRecords: groupedMatches.length,
      limitation:
        "Duplicate detection is limited to accessible records and recorded hashes or metadata.",
    });
  });

  app.get(
    "/v1/evidence/:id/reviewer-workflow",
    { preHandler: requireAuth },
    async (req, reply) => {
      const userId = getAuthUserId(req);
      const id = z.string().uuid().parse((req.params as ParamsId).id);
      await getEvidenceWithReadAccess(userId, id);

      return reply.code(200).send(await getEvidenceReviewerWorkflowSummary(id));
    }
  );

  app.patch(
    "/v1/evidence/:id/reviewer-workflow",
    { preHandler: requireAuth },
    async (req, reply) => {
      const userId = getAuthUserId(req);
      const id = z.string().uuid().parse((req.params as ParamsId).id);
      const body = ReviewerWorkflowUpdateBody.parse(req.body);
      const evidence = await getEvidenceWithReadAccess(userId, id);
      // PRO-E2-05 — the lifecycle rule the notes already follow.
      await assertEvidenceOpenForWrites(id);

      /*
       * READING THE RECORD IS NOT AUTHORITY TO TRIAGE IT.
       *
       * This route gated on `getEvidenceWithReadAccess` alone, so anyone who
       * could SEE the record could move its reviewer status. Proven against a
       * live workspace: a VIEWER changed a record from IN_REVIEW back to
       * NOT_STARTED and the change persisted — while the verdict endpoint next
       * to it correctly answered 403 for the same user. One half of the
       * reviewer workflow was gated and the other was not.
       *
       * It now requires the same permission the decision endpoint does. A
       * personal workspace has no team row and therefore no membership to
       * check; there, read access already means sole ownership, and the
       * canonical primitive is only consulted when a workspace exists to be a
       * member of.
       */
      if (evidence.teamId) {
        const authorized = await authorizeOrFail(req, reply, {
          teamId: evidence.teamId,
          permission: "evidence_request.review",
          antiEnumeration: true,
        });
        if (!authorized) return reply;
        // The review workflow is a plan entitlement (2026-10-23, audit F6) —
        // the same authority the review routes and the page read.
        if (!(await workspaceIncludesReviewCapability(evidence.teamId, "BASIC_RECORD_REVIEW"))) {
          // PRO-R2-14 — the one review-capability refusal shape.
          return reply.code(403).send(reviewCapabilityRefusalBody("BASIC_RECORD_REVIEW", req.id));
        }
        // Handing the review to SOMEONE ELSE is the `review.assign`
        // capability, as on every other assignment route (members audit
        // REV-05); taking it oneself is the reviewer permission above, and
        // re-stating the current assignee (the editor sends its whole form)
        // hands nobody anything.
        const currentAssignee = body.assignedToUserId
          ? ((
              await prisma.evidenceReviewWorkflow.findUnique({
                where: { evidenceId: id },
                select: { assignedToUserId: true },
              })
            )?.assignedToUserId ?? null)
          : null;
        if (
          body.assignedToUserId &&
          body.assignedToUserId !== userId &&
          body.assignedToUserId !== currentAssignee
        ) {
          const assigner = await authorizeOrFail(req, reply, {
            teamId: evidence.teamId,
            permission: "review.assign",
            antiEnumeration: true,
          });
          if (!assigner) return reply;
          // A2-13 — and it is the REVIEW_ASSIGNMENTS capability of the plan,
          // as on the reviewer-ops assignment routes (same refusal body).
          // Self-review and re-stating the assignee stay BASIC_RECORD_REVIEW.
          if (!(await workspaceIncludesReviewCapability(evidence.teamId, "REVIEW_ASSIGNMENTS"))) {
            return reply.code(403).send({
              error: {
                code: "ENTITLEMENT_REQUIRED",
                reason: "reviewer_operations_not_included",
                entitlement: "REVIEW_ASSIGNMENTS",
                requestId: req.id,
              },
            });
          }
        }
      } else if (!(await ownerIncludesReviewCapability(evidence.ownerUserId, "BASIC_RECORD_REVIEW"))) {
        // A legacy teamless record has no workspace to resolve, so its OWNER's
        // personal plan answers (re-audit 2026-10-24, finding 6) — the branch
        // above was the one reviewer-workflow door with no commercial gate at
        // all, and a FREE account could drive transitions through it.
        return reply.code(403).send(reviewCapabilityRefusalBody("BASIC_RECORD_REVIEW", req.id));
      }

      if (body.assignedToUserId && !evidence.teamId) {
        // A TEAMLESS (personal) record: there is no workspace whose assignee
        // rule could apply, so the assignee must at least be able to open the
        // record through the canonical record authority. A workspace record's
        // assignee is decided by the ONE assignment authority inside the
        // write (members audit ACC-07 / defect 1) — see
        // upsertEvidenceReviewerWorkflow, refused below as a typed 422.
        const targetUserAccessible = (
          await resolveEvidenceRecordAccess({
            userId: body.assignedToUserId,
            evidenceId: id,
            permission: "evidence.read",
          })
        ).allowed;

        if (!targetUserAccessible) {
          return reply
            .code(400)
            .send({ message: "Assigned reviewer must have access to this evidence record" });
        }
      }

      // Phase T — read the canonical template-identity trio off the
      // Evidence row so a manual reviewer-workflow update (e.g. a status
      // change from the reviewer UI) also stamps the trio onto the
      // workflow row. This handles the corner case where the workflow
      // row was created BEFORE the Evidence trio was stamped (i.e. an
      // upsert path that pre-dated Phase T), letting later updates
      // backfill the trio without a separate maintenance job. Wrapped
      // in try/catch — read failure leaves the trio undefined so the
      // upsert does not touch the trio columns.
      let manualTrio: TemplateIdentityTrio | undefined;
      try {
        const evidenceTrioRow = await prisma.evidence.findUnique({
          where: { id },
          select: {
            templateSlug: true,
            templateVersion: true,
            templateDbId: true,
          },
        });
        if (evidenceTrioRow) {
          manualTrio = {
            templateSlug: evidenceTrioRow.templateSlug ?? null,
            templateVersion: evidenceTrioRow.templateVersion ?? null,
            templateDbId: evidenceTrioRow.templateDbId ?? null,
          };
        }
      } catch (trioReadErr) {
        req.log?.warn?.(
          { err: trioReadErr, evidenceId: id },
          "reviewer_workflow_trio_read_failed",
        );
        manualTrio = undefined;
      }

      let summary: Awaited<ReturnType<typeof upsertEvidenceReviewerWorkflow>>;
      try {
        summary = await upsertEvidenceReviewerWorkflow({
          evidenceId: id,
          workspaceType: evidence.teamId ? "TEAM" : "PERSONAL",
          teamId: evidence.teamId ?? null,
          actorUserId: userId,
          assignedToUserId: body.assignedToUserId,
          status: body.status as prismaPkg.EvidenceReviewWorkflowStatus | undefined,
          priority: body.priority,
          dueAt:
            body.dueAt === undefined
              ? undefined
              : body.dueAt
                ? new Date(body.dueAt)
                : null,
          note: body.note ?? null,
          expectedUpdatedAt: body.expectedUpdatedAt ? new Date(body.expectedUpdatedAt) : null,
          templateIdentity: manualTrio,
          templateIdentitySource: "direct",
        });
      } catch (err) {
        // The assignee refusal is the review console's typed refusal (the
        // same codes /v1/reviewer-ops answers), never a 500. Which rule failed
        // is named only for placement, which the roster already shows.
        if (err instanceof AssigneeEligibilityError) {
          return reply.code(422).send({
            error: {
              code:
                err.reason === "NOT_PLACED"
                  ? "REVIEW_ASSIGNEE_NOT_PLACED"
                  : "REVIEW_ASSIGNEE_NOT_ELIGIBLE",
              details: null,
            },
          });
        }
        throw err;
      }

      // Every recorded change — status, assignment, priority, due date — is on
      // the Review history, the reviewer audit and the tenant audit, written in
      // the update's own transaction (2026-10-24). Never on forensic custody.

      return reply.code(200).send(summary);
    }
  );

  // Phase 6 — external intake source summary. Authenticated workspace
  // members only. Returns null safely when the evidence did NOT arrive via
  // external intake (which is the common case for existing evidence).
  app.get(
    "/v1/evidence/:id/external-intake-summary",
    { preHandler: requireAuth },
    async (req, reply) => {
      const userId = getAuthUserId(req);
      const id = z.string().uuid().parse((req.params as ParamsId).id);
      const evidence = await getEvidenceWithReadAccess(userId, id);

      // Resource access alone does not grant contact access. Resolve the
      // dedicated permission: operators receive full contact; other readers
      // receive masks. The account plan and an MFA enrollment are not inputs.
      const disclosure = await resolveRecipientContactDisclosure(req, {
        teamId: evidence.teamId,
      });

      const { loadExternalIntakeSourceSummary } = await import(
        "../services/external-intake-source-summary.service.js"
      );
      const summary = await loadExternalIntakeSourceSummary(id, {
        recipientContactDisclosure: disclosure,
      });
      return reply.code(200).send({ summary });
    },
  );

  app.get(
    "/v1/evidence/:id/reviewer-workflow/events",
    { preHandler: requireAuth },
    async (req, reply) => {
      const userId = getAuthUserId(req);
      const id = z.string().uuid().parse((req.params as ParamsId).id);
      await getEvidenceWithReadAccess(userId, id);

      const items = await listEvidenceReviewerWorkflowEvents(id);
      return reply.code(200).send({
        items: items.map((item) => ({
          id: item.id,
          eventType: item.eventType,
          // Source review D — an information request keeps its full reason
          // in the event value; the note column holds a bounded summary.
          note:
            String(item.eventType) === "NEEDS_MORE_INFO" &&
            typeof (item.nextValue as { reason?: unknown } | null)?.reason === "string"
              ? ((item.nextValue as { reason: string }).reason)
              : item.note ?? null,
          previousValue: toJsonSafe(item.previousValue ?? null),
          nextValue: toJsonSafe(item.nextValue ?? null),
          createdAt: item.createdAt.toISOString(),
          actor: item.actor ? mapCollaborativeAuthor(item.actor) : null,
        })),
      });
    }
  );

  app.get(
    "/v1/evidence/:id/relationships",
    { preHandler: requireAuth },
    async (req, reply) => {
      const userId = getAuthUserId(req);
      const id = z.string().uuid().parse((req.params as ParamsId).id);
      await getEvidenceWithReadAccess(userId, id);

      return reply.code(200).send({
        items: await listEvidenceRelationships(id, userId),
      });
    }
  );

  app.post(
    "/v1/evidence/:id/relationships",
    { preHandler: requireAuth },
    async (req, reply) => {
      const userId = getAuthUserId(req);
      const id = z.string().uuid().parse((req.params as ParamsId).id);
      const body = RelationshipBody.parse(req.body);
      // D21 — creating a relationship is a WRITE on the source record (the
      // same capability as removing one); the target only has to be readable.
      const evidence = await getEvidenceWithRecordAccess(userId, id, "evidence.update_metadata");
      const target = await getEvidenceWithReadAccess(userId, body.targetEvidenceId);
      // PRO-E2-05 — neither end of a new link may be in Trash or destroyed.
      await assertEvidenceOpenForWrites(id);
      await assertEvidenceOpenForWrites(target.id);

      const relationship = await createEvidenceRelationship({
        sourceEvidenceId: id,
        targetEvidenceId: target.id,
        relationshipType: body.relationshipType,
        note: body.note ?? null,
        createdByUserId: userId,
        // ET-SEC-07: both records must share one workspace (enforced inside).
        source: evidence,
        target,
        teamId: evidence.teamId ?? null,
      });

      await appendReviewerAuditEvent({
        evidenceId: id,
        actorUserId: userId,
        eventType: prismaPkg.EvidenceReviewerAuditEventType.RELATIONSHIP_CREATED,
        metadata: {
          relationshipId: relationship.id,
          targetEvidenceId: target.id,
          relationshipType: relationship.relationshipType,
        } as Prisma.InputJsonValue,
      }).catch(noteCustodyFailure);

      return reply.code(201).send({
        relationshipId: relationship.id,
        items: await listEvidenceRelationships(id, userId),
      });
    }
  );

  app.patch(
    "/v1/evidence/:id/relationships/:relationshipId",
    { preHandler: requireAuth },
    async (req, reply) => {
      const userId = getAuthUserId(req);
      const id = z.string().uuid().parse((req.params as ParamsId).id);
      const relationshipId = z
        .string()
        .uuid()
        .parse((req.params as { relationshipId: string }).relationshipId);
      const body = RelationshipUpdateBody.parse(req.body);
      // D21 — editing a relationship is a write; see the create route.
      await getEvidenceWithRecordAccess(userId, id, "evidence.update_metadata");
      await assertEvidenceOpenForWrites(id); // PRO-E2-05

      const relationship = await prisma.evidenceRelationship.findUnique({
        where: { id: relationshipId },
      });

      if (!relationship || !(await relationshipOpenFrom(relationship, id, userId))) {
        return reply.code(404).send({ message: "Relationship not found" });
      }

      await updateEvidenceRelationship({
        relationshipId,
        relationshipType: body.relationshipType,
        note: body.note,
      });

      await appendReviewerAuditEvent({
        evidenceId: id,
        actorUserId: userId,
        eventType: prismaPkg.EvidenceReviewerAuditEventType.RELATIONSHIP_UPDATED,
        metadata: {
          relationshipId,
          relationshipType: body.relationshipType ?? undefined,
        } as Prisma.InputJsonValue,
      }).catch(noteCustodyFailure);

      return reply.code(200).send({
        items: await listEvidenceRelationships(id, userId),
      });
    }
  );

  app.delete(
    "/v1/evidence/:id/relationships/:relationshipId",
    { preHandler: requireAuth },
    async (req, reply) => {
      const userId = getAuthUserId(req);
      const id = z.string().uuid().parse((req.params as ParamsId).id);
      const relationshipId = z
        .string()
        .uuid()
        .parse((req.params as { relationshipId: string }).relationshipId);
      // K3 (2026-09-16) — removing a link is a WRITE. This route asked only
      // for read access, so a workspace VIEWER (evidence.read and nothing
      // else) could delete any relationship on any record they could see.
      // The canonical per-record loader answers the operation-specific
      // question and conceals a refusal as the same 404.
      await getEvidenceWithRecordAccess(userId, id, "evidence.update_metadata");

      const relationship = await prisma.evidenceRelationship.findUnique({
        where: { id: relationshipId },
      });

      if (!relationship || !(await relationshipOpenFrom(relationship, id, userId))) {
        return reply.code(404).send({ message: "Relationship not found" });
      }

      await deleteEvidenceRelationship(relationshipId);

      await appendReviewerAuditEvent({
        evidenceId: id,
        actorUserId: userId,
        eventType: prismaPkg.EvidenceReviewerAuditEventType.RELATIONSHIP_DELETED,
        metadata: { relationshipId } as Prisma.InputJsonValue,
      }).catch(noteCustodyFailure);

      return reply.code(200).send({ deleted: true });
    }
  );

  app.get(
    "/v1/evidence/:id/ai-categorization",
    { preHandler: requireAuth },
    async (req, reply) => {
      const userId = getAuthUserId(req);
      const id = z.string().uuid().parse((req.params as ParamsId).id);
      await getEvidenceWithReadAccess(userId, id);

      // Tolerant lookup. The default path expects the
      // `evidence_ai_categorizations` table to exist (created by the
      // 20260508133000 migration). If the deployment's DB is missing
      // that migration, Prisma raises P2021 ("table does not exist").
      // We treat that case as "no categorization yet" so the endpoint
      // stays 200, while still emitting a WARN so the drift remains
      // visible in logs / Sentry breadcrumbs for the on-call operator.
      let latest:
        | Awaited<ReturnType<typeof prisma.evidenceAiCategorization.findFirst>>
        | null = null;
      try {
        latest = await prisma.evidenceAiCategorization.findFirst({
          where: { evidenceId: id },
          orderBy: { createdAt: "desc" },
        });
      } catch (err) {
        if (
          err instanceof prismaPkg.Prisma.PrismaClientKnownRequestError &&
          err.code === "P2021"
        ) {
          req.log?.warn?.(
            {
              err,
              evidenceId: id,
              code: err.code,
              meta: err.meta,
            },
            "evidence.ai_categorization.schema_drift_table_missing",
          );
          latest = null;
        } else {
          throw err;
        }
      }

      if (!latest) {
        // B6-F-23 (Free-user audit 0ea0) — "never run" is `null`, not a
        // DISABLED run. The empty state used the persisted provider-disabled
        // status, and both clients treat DISABLED as terminal, so the Run
        // button never appeared and categorization could not be started.
        // Both clients offer Run on null (web AiCategorizationPanel, native
        // canRunCategorization).
        return reply.code(200).send({ categorization: null });
      }

      return reply.code(200).send({
        categorization: {
          status: latest.status,
          summary: latest.summary ?? null,
          categories: toJsonSafe(latest.categoriesJson ?? []),
          suggestedTags: toJsonSafe(latest.suggestedTagsJson ?? []),
          riskFlags: toJsonSafe(latest.riskFlagsJson ?? []),
          legalDisclaimer: latest.legalDisclaimer,
          model: latest.model ?? null,
          createdAt: latest.createdAt.toISOString(),
          updatedAt: latest.updatedAt.toISOString(),
        },
      });
    }
  );

  app.post(
    "/v1/evidence/:id/ai-categorization/run",
    { preHandler: requireAuth },
    async (req, reply) => {
      const userId = getAuthUserId(req);
      const id = z.string().uuid().parse((req.params as ParamsId).id);
      // ET-SEC-15 — a paid, budget-consuming run that writes the record's
      // categorization is a MUTATION: the canonical record gate with the
      // metadata-write capability, as the categorization review / dismiss
      // routes beside it. Read access used to be enough, so a viewer spent
      // the workspace's AI budget.
      const evidence = await getEvidenceWithRecordAccess(userId, id, "evidence.update_metadata");
      // PRO-E2-05 — no AI allowance is spent on a record in Trash or destroyed.
      await assertEvidenceOpenForWrites(id);

      const guard = evidenceAiCostGuard.canCategorizeEvidence(userId, id);
      if (!guard.allowed) {
        return reply.code(429).send({
          message: guard.reason ?? "AI categorization is temporarily unavailable",
        });
      }

      // Phase A8 — burst rate limit + dedup (unchanged-object reanalysis).
      const rlGuard = await enforceAiEndpointGuard({
        feature: "categorization",
        userId,
        ip: req.ip,
        dedupeKey: `${id}:${evidence.verificationPackageVersion ?? 0}:${evidence.latestReportVersion ?? 0}`,
        dedupeWindowSec: 30,
      });
      if (!rlGuard.allowed) {
        reply.header("Retry-After", String(rlGuard.retryAfterSec));
        return reply.code(429).send({ code: rlGuard.code, message: "Too many AI requests; please slow down." });
      }

      // Phase A2 — canonical workspace AI policy gate (fail-closed). A
      // workspace master/feature disable blocks the categorization provider
      // call here, in the backend, before any AI runs.
      //
      // A DENIAL BY THE WORKSPACE IS NOT THE SAME EVENT AS A PLATFORM THAT
      // HAS NO AI CONFIGURED, and this call site used to answer both with
      // 403 AI_WORKSPACE_POLICY_DENIED. That was wrong twice over:
      //
      //   * it told the caller their WORKSPACE had refused, when in fact
      //     the operator had never switched AI on — the distinction this
      //     module named `isOperatorCapabilityGap` for, and which the chat
      //     route and the availability endpoint already honour;
      //   * it made this route's own `DISABLED` outcome unreachable. The
      //     handler below persists `EvidenceAiCategorizationStatus.DISABLED`
      //     when the provider reports `disabled`, and the ONLY way the
      //     provider reports that is the very configuration this gate was
      //     intercepting. A first-class enum value no code path could
      //     produce.
      //
      // Falling through on an operator gap sends nothing outbound, and does
      // not depend on this gate for that: `createAiProvider` returns
      // `NoopAiProvider` under exactly these two conditions
      // (OPENAI_AI_ENABLED !== "true", or no key), so the provider layer is
      // independently fail-closed and the request is answered 200/DISABLED
      // without a call. The gate keeps its teeth where they mean something:
      // a workspace opt-out, a feature switch, a role, a plan, a data class.
      //
      // ET-SEC-15 — with the policy's FULL inputs. Without a role the
      // workspace's allowedRoles restriction and without a plan answer the
      // plan-entitlement step were skipped. The role is the actor's ACTIVE
      // membership in the record's workspace; the plan is the record's
      // commercial subject (the workspace, or the Personal owner's account).
      const catRole = evidence.teamId
        ? await prisma.teamMember
            .findUnique({
              where: { teamId_userId: { teamId: evidence.teamId, userId } },
              select: { role: true, status: true },
            })
            .then((m) => (m?.status === "ACTIVE" ? m.role : null))
        : null;
      const catScope = await resolveEnforcementScopeForRequester({
        ownerUserId: evidence.ownerUserId,
        teamId: evidence.teamId ?? null,
      });
      const catPlanAllowed = await scopeIncludesAiOperations(catScope);
      const catPolicy = await evaluateWorkspaceAiPolicy({
        teamId: evidence.teamId ?? null,
        feature: "EVIDENCE_CATEGORIZATION",
        dataClass: "METADATA",
        userRole: catRole,
        planAllowed: catPlanAllowed,
      });
      if (!catPolicy.allowed && !isOperatorCapabilityGap(catPolicy.decision)) {
        return reply.code(403).send({
          code: "AI_WORKSPACE_POLICY_DENIED",
          message: catPolicy.reason,
          decision: catPolicy.decision,
        });
      }

      const itemCount = await getEvidenceItemCount(id);
      const canonicalAvailability = deriveCanonicalArtifactAvailability({
        latestReportVersion: evidence.latestReportVersion,
        reportGeneratedAtUtc: evidence.reportGeneratedAtUtc,
        verificationPackageVersion: evidence.verificationPackageVersion,
        verificationPackageGeneratedAtUtc:
          evidence.verificationPackageGeneratedAtUtc,
      });
      // Phase A4 — user-controlled free-text (title, workspace label) is
      // UNTRUSTED. Sanitize (Unicode-normalize, strip control/secret/URL/GPS,
      // bound length) before it can enter the model prompt. An injected
      // instruction in a title can no longer reach the model as text.
      const metadataPayload = {
        evidenceId: id,
        title: sanitizeUntrustedField(resolveEvidenceTitle(evidence.title), 300),
        type: evidence.type,
        mimeType: evidence.mimeType ?? null,
        itemCount,
        sizeBytes: bigintToString(evidence.sizeBytes),
        captureMethod: evidence.captureMethod ?? null,
        verificationStatus: evidence.verificationStatus ?? null,
        ...canonicalAvailability,
        caseLinked: evidence.caseLinks.length > 0,
        workspaceLabel: sanitizeUntrustedField(evidence.workspaceNameSnapshot ?? "", 200) || null,
        checklistMetadataOnly: true,
      };

      // Phase F-1 — canonical durable ledger around the provider call
      // (reserve → provider → reconcile; release on failure). Same flow as
      // the Copilots; the in-memory guard above remains a burst heuristic.
      const catLedger = await tryReserveAiBudget({
        teamId: evidence.teamId ?? null,
        userId,
        feature: "EVIDENCE_CATEGORIZATION",
        model:
          process.env.OPENAI_EVIDENCE_CATEGORIZATION_MODEL?.trim() ||
          process.env.OPENAI_MODEL?.trim() ||
          "gpt-4.1-mini",
        requestId: `categorization:${id}:${Date.now()}`,
        estimatedCostUsdMicros: 100_000n,
      });
      if (catLedger.decision && !catLedger.decision.allowed && catLedger.decision.code !== "DUPLICATE_REQUEST") {
        return reply.code(ledgerRefusalStatus(catLedger.decision.code)).send({
          code: `AI_BUDGET_${catLedger.decision.code}`,
          message: "The workspace AI budget or operation limit has been reached.",
        });
      }

      // B6-F-20 (Free-user audit 0ea0) — categorization spends the plan's
      // monthly AI allowance like every other provider call; it used to ask
      // only whether the plan includes AI. Kept only when the provider answered.
      const catMeter = meterAiPlanOperation(async () => catScope);
      try {
        await catMeter.take();
      } catch (err) {
        if (catLedger.reservationId) {
          await releaseAiReservation(buildPrismaLedgerStore(), catLedger.reservationId).catch(() => undefined);
        }
        if (err instanceof AiPlanAllowanceRefused) {
          return reply.code(err.statusCode).send({ code: err.denial, message: err.message });
        }
        throw err;
      }
      let aiResult: Awaited<ReturnType<typeof evidenceAiProvider.run>>;
      try {
        aiResult = await evidenceAiProvider.run(
          AiTask.EVIDENCE_METADATA_CATEGORIZATION,
          metadataPayload
        );
      } catch (err) {
        await settleAiSpend({
          outcome: classifyProviderError(err),
          ledgerReservationId: catLedger.reservationId,
          releasePlanOperation: () => catMeter.refund(),
        });
        throw err;
      }
      // B6-F-26 / RG-05 (PRO-AI1-02) — spend follows the server-authored
      // transport outcome on both meters, never the model-written status.
      await settleAiSpend({
        outcome: providerOutcomeOf(aiResult),
        ledgerReservationId: catLedger.reservationId,
        actualCostUsdMicros: providerCostOf(aiResult),
        releasePlanOperation: () => catMeter.refund(),
      });

      const deterministicCategories = [
        evidence.type,
        itemCount > 1 ? "MULTIPART" : "SINGLE_ITEM",
        evidence.captureMethod ?? "CAPTURE_METHOD_UNRECORDED",
      ];
      const suggestedTags = [
        evidence.mimeType ?? "mime-unrecorded",
        evidence.verificationStatus ?? "verification-unrecorded",
        canonicalAvailability.reportReady ? "report-ready" : "report-missing",
        evidence.caseLinks.length > 0 ? "case-linked" : "case-unassigned",
      ];
      const riskFlags = aiResult.flags.map((flag) => ({
        severity: flag.severity,
        title: flag.title,
        detail: flag.detail,
      }));

      const persisted = await prisma.evidenceAiCategorization.create({
        data: {
          evidenceId: id,
          requestedByUserId: userId,
          status:
            aiResult.status === "ok"
              ? prismaPkg.EvidenceAiCategorizationStatus.COMPLETED
              : aiResult.status === "disabled"
                ? prismaPkg.EvidenceAiCategorizationStatus.DISABLED
                : prismaPkg.EvidenceAiCategorizationStatus.FAILED,
          categoriesJson: deterministicCategories as Prisma.InputJsonValue,
          suggestedTagsJson: suggestedTags as Prisma.InputJsonValue,
          riskFlagsJson: riskFlags as Prisma.InputJsonValue,
          summary: aiResult.summary,
          legalDisclaimer: AI_LEGAL_DISCLAIMER,
          model:
            aiResult.status === "disabled"
              ? null
              : process.env.OPENAI_EVIDENCE_CATEGORIZATION_MODEL?.trim() ??
                process.env.OPENAI_MODEL?.trim() ??
                "gpt-4.1-mini",
        },
      });

      evidenceAiCostGuard.recordEvidenceCategorization(userId, id);

      await appendReviewerAuditEvent({
        evidenceId: id,
        actorUserId: userId,
        eventType: prismaPkg.EvidenceReviewerAuditEventType.AI_CATEGORIZATION_RUN,
        metadata: {
          categorizationId: persisted.id,
          status: persisted.status,
          model: persisted.model ?? null,
        } as Prisma.InputJsonValue,
      }).catch(noteCustodyFailure);

      return reply.code(200).send({
        categorization: {
          status: persisted.status,
          summary: persisted.summary ?? null,
          categories: deterministicCategories,
          suggestedTags,
          riskFlags,
          legalDisclaimer: persisted.legalDisclaimer,
          model: persisted.model ?? null,
          createdAt: persisted.createdAt.toISOString(),
          updatedAt: persisted.updatedAt.toISOString(),
          nextActions: aiResult.suggestions,
        },
      });
    }
  );

  app.get(
    "/v1/evidence/:id/review-workspace",
    { preHandler: requireAuth },
    async (req, reply) => {
      // B5A-F-06 (free-audit 0ea0): this body carries 600 s presigned original
      // URLs (buildPublicEvidenceContent), so no cache may keep it (AUDIT D-05).
      noStorePresignedResponse(reply);
      const id = z.string().uuid().parse((req.params as ParamsId).id);
      const ownerUserId = getAuthUserId(req);

      (req as FastifyRequest & { evidenceId?: string }).evidenceId = id;
      req.log = req.log.child({ evidenceId: id });

      try {
        const evidence = await getEvidenceWithReadAccess(ownerUserId, id);
        // Signing-key metadata is OPTIONAL for the review-workspace
        // projection. A row can legitimately exist before signing
        // completes (mid-capture, mid-intake, post-upload pre-
        // finalize). The previous 409 with the technical message
        // "Signing key metadata is not recorded for this evidence
        // record" reached the UI and read as a hard error to
        // reviewers. The fix: render the full projection but mark
        // `signingKey.recorded = false`; the Integrity tab shows a
        // friendly "Signing metadata not yet recorded" warning, and
        // preview/metadata/submissions/source context all still
        // load. Signature verification just resolves to null in
        // this branch; downstream consumers already handle null
        // publicKeyPem.
        const signingKeyMetadataRecorded =
          !!evidence.signingKeyId && evidence.signingKeyVersion != null;
        const signingKey = signingKeyMetadataRecorded
          ? await prisma.signingKey.findUnique({
              where: {
                // The evidence-signature key only; a package-seal key never verifies a record.
                keyId_version_purpose: {
                  keyId: evidence.signingKeyId!,
                  version: evidence.signingKeyVersion!,
                  purpose: "EVIDENCE_SIGNATURE",
                },
              },
              select: { publicKeyPem: true },
            })
          : null;
        // AUD-013 — revocation, rotation and the record's key binding, read
        // for the validity resolver exactly as public Verify reads them.
        const signingKeyFacts = signingKey
          ? await loadRecordSigningKeyFacts(prisma, {
              keyId: evidence.signingKeyId!,
              version: evidence.signingKeyVersion!,
              recordSigningKeySha256: evidence.signingKeySha256 ?? null,
            })
          : null;

        // The hard 503 below only fires when the row CLAIMS a
        // signing key exists (id+version set) but the key row is
        // missing from the table — that is a true server-config
        // bug. Pending-signing rows skip this branch entirely.
        if (signingKeyMetadataRecorded && !signingKey) {
          // Phase 1 — see /public/verify handler for context. A SIGNED
          // evidence row without a matching `signing_keys` row is an
          // operational misconfiguration (seed step missed). Emit a
          // critical alert. The authenticated surface can give the
          // operator a more specific code so support can triage.
          req.log.warn(
            {
              alert: true,
              severity: "critical",
              reason: "signing_key_missing_for_signed_evidence",
              evidenceId: id,
              signingKeyId: evidence.signingKeyId,
              signingKeyVersion: evidence.signingKeyVersion,
            },
            "operational.alert",
          );
          return reply
            .code(503)
            .send({
              code: "SIGNING_KEY_MISSING",
              message:
                "The signing key referenced by this evidence record is not registered. Re-run `pnpm prisma:seed` against this environment, or contact support.",
            });
        }

        const [
          // Wire contract D — user items; storedPartCount is technical.
          { itemCount, storedPartCount },
          storage,
          anchor,
          parts,
          allCustodyEvents,
          latestReport,
          latestVerificationPackage,
          viewerCases,
          viewCounts,
          reportDownloadCount,
          verificationPackageDownloadCount,
          // Phase DISCUSSION-CAPABILITY-FIX — capability inputs.
          discussionTeamRow,
          callerTeamMembership,
          existingDiscussionThreadCount,
        ] = await Promise.all([
          getEvidenceItemCounts(id),
          // COMMERCIAL AUTHORITY (2026-09-03) — the account-wide billing
          // aggregate was fetched here ONLY to find this record's workspace in
          // its `workspaces.teams` array. The capability snapshot resolves that
          // one workspace canonically now, so the aggregate — and every
          // per-workspace query behind it — is not built at all.
          getStorageProtectionSummary(
            evidence.storageBucket,
            evidence.storageKey,
            {
              storageRegion: evidence.storageRegion,
              storageObjectLockMode: evidence.storageObjectLockMode,
              storageObjectLockRetainUntilUtc:
                evidence.storageObjectLockRetainUntilUtc,
              storageObjectLockLegalHoldStatus:
                evidence.storageObjectLockLegalHoldStatus,
            },
            // AUD-014 — read the sealed version: only that confirms the lock.
            { observe: true, versionId: evidence.storageVersionId ?? null },
          ),
          getAnchorStatus(id),
          prisma.evidencePart.findMany({
            where: { evidenceId: id },
            orderBy: { partIndex: "asc" },
            select: {
              id: true,
              partIndex: true,
              artifactClass: true,
              originalFileName: true,
              mimeType: true,
              sizeBytes: true,
              sha256: true,
              durationMs: true,
              storageBucket: true,
              storageKey: true,
              storageVersionId: true,
              storageRegion: true,
              storageObjectLockMode: true,
              storageObjectLockRetainUntilUtc: true,
              storageObjectLockLegalHoldStatus: true,
              privateRole: true,
              privateNote: true,
              uploadedByUserId: true,
              checklistStepId: true,
              sourceLabel: true,
              clientSignals: true,
              uploadedAtUtc: true,
              createdAt: true,
            },
          }),
          prisma.custodyEvent.findMany({
            where: { evidenceId: id },
            orderBy: { sequence: "asc" },
            select: {
              sequence: true,
              atUtc: true,
              eventType: true,
              payload: true,
              prevEventHash: true,
              eventHash: true,
            },
          }),
          prisma.report.findFirst({
            where: { evidenceId: id },
            orderBy: { version: "desc" },
            select: {
              version: true,
              generatedAtUtc: true,
              // D-06 — the custody cut-off of this report (issuedReportCustodyCutoff).
              issuanceCustodyThroughSequence: true,
              embeddedPreviewsSnapshot: true,
              trustDecisionSnapshot: true,
              verificationStatusSnapshot: true,
              displayTitleSnapshot: true,
              itemCountSnapshot: true,
            },
          }),
          prisma.verificationPackage.findFirst({
            where: primaryPublishedPackageWhere({ evidenceId: id }),
            orderBy: { version: "desc" },
            select: {
              version: true,
              generatedAtUtc: true,
              packageType: true,
              storageBucket: true,
              storageKey: true,
              trustDecisionSnapshot: true,
              packageFormatVersion: true,
              sealSha256: true,
              sealSigningKeySha256: true,
            },
          }).then((row) => (row ? asPublishedPackage(row) : null)),
          // UC-CASE-005 — every linked case the VIEWER may open (narrowed by
          // the canonical case-access rule), not just the earliest link read
          // without any access check.
          resolveViewerCasesForEvidence(ownerUserId, id),
          // AUD-51 (2026-10-20) — THE view counts, one read.
          readVerificationViewCounts(id),
          prisma.custodyEvent.count({
            where: {
              evidenceId: id,
              OR: [
                { eventType: prismaPkg.CustodyEventType.REPORT_DOWNLOADED },
                { eventType: prismaPkg.CustodyEventType.DOWNLOAD_AUTHORIZED, payload: { path: ["artifact"], equals: "report" } },
              ],
            },
          }),
          prisma.custodyEvent.count({
            where: {
              evidenceId: id,
              OR: [
                { eventType: prismaPkg.CustodyEventType.VERIFICATION_PACKAGE_DOWNLOADED },
                { eventType: prismaPkg.CustodyEventType.DOWNLOAD_AUTHORIZED, payload: { path: ["artifact"], equals: "verification_package" } },
              ],
            },
          }),
          // Phase DISCUSSION-CAPABILITY-FIX — three small reads that
          // back the Discussion-tab capability gate. Conditional on
          // evidence.teamId because personal evidence (no team) trivially
          // returns `discussionEnabled: false` / `discussionReadOnly: false`
          // without any DB hit.
          evidence.teamId
            ? prisma.team.findUnique({
                where: { id: evidence.teamId },
                select: { isPersonal: true },
              })
            : Promise.resolve(null),
          evidence.teamId
            ? prisma.teamMember.findUnique({
                where: {
                  teamId_userId: {
                    teamId: evidence.teamId,
                    userId: ownerUserId,
                  },
                },
                select: { role: true, status: true },
              })
            : Promise.resolve(null),
          evidence.teamId
            ? prisma.discussionThread.count({
                where: { evidenceId: id, teamId: evidence.teamId },
              })
            : Promise.resolve(0),
        ]);

        // UC-TRUST-008 — the owner sees the CURRENT stored file's state through the
        // same resolver as Public Verify: "Verified" only for a fresh pass over a
        // pinned version; otherwise stale / pending / mismatch, and a recheck is
        // requested (idempotent) exactly as Public Verify does.
        const storedBytesAt = new Date();
        const storedBytesSource = await prisma.evidence.findUnique({
          where: { id },
          select: STORED_BYTES_INTEGRITY_SELECT,
        });
        let ownerStoredBytes = storedBytesSource
          ? readStoredBytesIntegrity(storedBytesSource, storedBytesAt)
          : null;
        if (
          storedBytesSource &&
          ownerStoredBytes &&
          ownerStoredBytes.state !== "verified_current" &&
          ownerStoredBytes.state !== "failed" &&
          (evidence.status === "SIGNED" || evidence.status === "REPORTED")
        ) {
          const requested = await requestIntegrityRecheck(prisma, id, storedBytesAt).catch(() => false);
          if (requested) {
            ownerStoredBytes = readStoredBytesIntegrity(
              { ...storedBytesSource, integrityRecheckRequestedAtUtc: storedBytesAt },
              storedBytesAt,
            );
          }
        }

        const workspaceCapabilitySnapshot = await resolveWorkspaceCapabilitySnapshot({
          ownerUserId,
          evidence,
          discussion: {
            team: discussionTeamRow,
            callerMembership: callerTeamMembership,
            existingDiscussionThreadCount,
          },
        });

        /*
         * P1-1 CLOSURE (2026-09-10) — RESOLVED ONCE, HERE, AND HANDED DOWN.
         *
         * `artifactStatus` used to be built ~400 lines below this point, and
         * `buildEvidenceIntelligence` therefore ran without it and derived its
         * own answer from artifact-row presence. Moving the ONE resolution
         * above its first consumer is what makes "one commercial decision per
         * request" true rather than intended; the value is reused below, so
         * this costs nothing and removes the second authority.
         */
        const artifactStatus = await buildEvidenceArtifactStatus({
          callerUserId: ownerUserId,
          evidenceId: id,
          evidenceStatus: evidence.status,
          evidenceTeamId: evidence.teamId ?? null,
          // COMMERCIAL CLOSURE (2026-09-08) — see the sibling call on
          // /artifacts/status: eligibility is a per-RECORD question.
          evidenceOwnerUserId: evidence.ownerUserId ?? null,
          evidenceVerificationPackageMetadata:
            evidence.verificationPackageMetadata ?? null,
        });

        const evidenceIntelligence = await buildEvidenceIntelligence({
          evidenceId: id,
          evidence,
          anchor,
          storage,
          outputs: artifactStatus.outputs,
        });

        const forensicCustodyEvents = allCustodyEvents.filter(
          (ev) => classifyCustodyEventType(ev.eventType) === "forensic"
        );
        const accessCustodyEvents = allCustodyEvents.filter(
          (ev) => classifyCustodyEventType(ev.eventType) === "access"
        );

        const persistedVerificationPackageMetadata =
          isVerificationPackageMetadata(evidence.verificationPackageMetadata)
            ? evidence.verificationPackageMetadata
            : null;

        let verificationPackageIntegrity: PublicVerificationPackageIntegrity;
        if (persistedVerificationPackageMetadata) {
          verificationPackageIntegrity = {
            available: Boolean(latestVerificationPackage),
            version: latestVerificationPackage?.version ?? null,
            generatedAtUtc: latestVerificationPackage?.generatedAtUtc
              ? latestVerificationPackage.generatedAtUtc.toISOString()
              : null,
            packageType: latestVerificationPackage?.packageType ?? null,
            manifestPresent: persistedVerificationPackageMetadata.manifestPresent,
            signedManifestPresent:
              persistedVerificationPackageMetadata.signedManifestPresent,
            manifestDigestPresent:
              persistedVerificationPackageMetadata.signedManifestPresent,
            checksumIndexPresent:
              persistedVerificationPackageMetadata.checksumIndexPresent,
            auditExportIncluded:
              persistedVerificationPackageMetadata.auditExportIncluded ?? false,
            custodyExportIncluded:
              persistedVerificationPackageMetadata.custodyExportIncluded ??
              false,
            accessExportIncluded:
              persistedVerificationPackageMetadata.accessExportIncluded ?? false,
          };
        } else if (latestVerificationPackage) {
          const inspectedArtifacts = await inspectVerificationPackageArtifacts(
            latestVerificationPackage.storageBucket,
            latestVerificationPackage.storageKey
          );

          verificationPackageIntegrity = {
            available: true,
            version: latestVerificationPackage.version,
            generatedAtUtc:
              latestVerificationPackage.generatedAtUtc.toISOString(),
            packageType: latestVerificationPackage.packageType ?? null,
            manifestPresent: inspectedArtifacts?.manifestPresent ?? false,
            signedManifestPresent:
              inspectedArtifacts?.signedManifestPresent ?? false,
            manifestDigestPresent:
              inspectedArtifacts?.manifestDigestPresent ?? false,
            checksumIndexPresent:
              inspectedArtifacts?.checksumIndexPresent ?? false,
            auditExportIncluded:
              inspectedArtifacts?.auditExportIncluded ?? false,
            custodyExportIncluded:
              inspectedArtifacts?.custodyExportIncluded ?? false,
            accessExportIncluded:
              inspectedArtifacts?.accessExportIncluded ?? false,
          };
        } else {
          verificationPackageIntegrity = {
            available: false,
            version: null,
            generatedAtUtc: null,
            packageType: null,
            manifestPresent: false,
            signedManifestPresent: false,
            manifestDigestPresent: false,
            checksumIndexPresent: false,
            auditExportIncluded: false,
            custodyExportIncluded: false,
            accessExportIncluded: false,
          };
        }

        verificationPackageIntegrity = withPackageSealState(verificationPackageIntegrity, latestVerificationPackage);

        const reportPreviewMap = new Map<
          string,
          {
            previewDataUrl?: string | null;
            previewTextExcerpt?: string | null;
            previewCaption?: string | null;
          }
        >();

        if (Array.isArray(latestReport?.embeddedPreviewsSnapshot)) {
          for (const item of latestReport.embeddedPreviewsSnapshot) {
            if (
              item &&
              typeof item === "object" &&
              "id" in item &&
              typeof item.id === "string"
            ) {
              reportPreviewMap.set(item.id, {
                previewDataUrl:
                  "previewDataUrl" in item &&
                  typeof item.previewDataUrl === "string"
                    ? item.previewDataUrl
                    : null,
                previewTextExcerpt:
                  "previewTextExcerpt" in item &&
                  typeof item.previewTextExcerpt === "string"
                    ? item.previewTextExcerpt
                    : null,
                previewCaption:
                  "previewCaption" in item &&
                  typeof item.previewCaption === "string"
                    ? item.previewCaption
                    : null,
              });
            }
          }
        }

        const authenticatedContentAccessPolicy =
          resolveEvidenceContentAccessPolicyForSurface({
            surface: "authenticated_verify",
          });
        const content = await buildPublicEvidenceContent({
          accessPolicy: authenticatedContentAccessPolicy,
          labelSource: "OWNER_WORKSPACE",
  originalReleaseAllowed: await originalReleaseForViewer(id, ownerUserId, req),
          previews: reportPreviewMap,
          evidence: {
            id: evidence.id,
            mimeType: evidence.mimeType,
            sizeBytes: evidence.sizeBytes,
            storageBucket: evidence.storageBucket,
            storageKey: evidence.storageKey,
            storageVersionId: evidence.storageVersionId ?? null,
            fileSha256: evidence.fileSha256,
            intakePlanJson: evidence.intakePlanJson ?? null,
            originalFileName: evidence.originalFileName ?? null,
            displayFileName: evidence.displayFileName ?? null,
            recordedAt: evidence.capturedAtUtc ?? evidence.createdAt,
            acquisitionMode: evidence.acquisitionMode ?? null,
          },
          parts,
        });
        // ET-CUS-07: original URLs in this response are an access fact.
        await recordOriginalRelease({
          evidenceId: id,
          actorUserId: ownerUserId,
          channel: "review_workspace",
          originalUrlsIssued: content.originalUrlsIssued,
          ip: req.ip,
          userAgent: req.headers["user-agent"],
        });

        // Phase CAPTURE-DETAIL-WIRING — the per-part capture metadata
        // (privateNote / privateRole / sourceLabel / clientSignals) is
        // persisted from POST /v1/evidence/:id/parts but until this
        // projection only `privateNote` made it into the review-
        // workspace contentItems response. Each is workspace-internal
        // (the public-verify projection deliberately omits them), so
        // attaching them here is safe and unblocks the Evidence Detail
        // UI from rendering capture-time context.
        const partLookup = new Map(parts.map((part) => [part.id, part] as const));

        const contentItems = content.items.map((item) => {
          const part = partLookup.get(item.id);
          return {
            ...item,
            ...(part
              ? privatePartNoteFor(part, evidence.ownerUserId, ownerUserId)
              : { privateNote: null, privateRole: null }),
            sourceLabel: part?.sourceLabel ?? null,
            clientSignals: part?.clientSignals ?? null,
          };
        });

        const defaultPreviewItem =
          contentItems.find((item) => item.previewable && item.viewUrl) ??
          contentItems.find((item) => item.viewUrl) ??
          content.primaryItem ??
          null;

        const display = buildEvidenceDisplayDescriptor({
          title:
            evidence.title ??
            evidence.displayFileName ??
            evidence.originalFileName ??
            null,
          summary: content.summary,
          itemCount,
        });
        // Private label is separate from signed/report display snapshots.
        const privateDisplayTitle = privateIntakeRecordTitle(evidence) ?? display.displayTitle;

        const recomputedFingerprintHash = evidence.fingerprintCanonicalJson
          ? sha256Hex(evidence.fingerprintCanonicalJson)
          : null;
        const canonicalHashMatches =
          Boolean(recomputedFingerprintHash) &&
          recomputedFingerprintHash === evidence.fingerprintHash;

        let signatureCryptographicallyValid = false;
        try {
          // signingKey is null when the row is pending-signing —
          // signature verification is skipped and signatureValid
          // stays false; the Integrity tab renders a
          // "Signing metadata not yet recorded" warning rather
          // than a hard error.
          signatureCryptographicallyValid =
            signingKey !== null &&
            recomputedFingerprintHash != null &&
            evidence.signatureBase64 != null &&
            ed25519VerifyHexSignature({
              messageHex: recomputedFingerprintHash,
              signatureBase64: evidence.signatureBase64,
              publicKeyPem: signingKey.publicKeyPem,
            });
        } catch {
          signatureCryptographicallyValid = false;
        }
        // AUD-013 — THE validity resolver (shared with public Verify and the
        // report): a mathematically valid signature made with a revoked or
        // mismatched key is reported, never presented as valid.
        const signatureValidity = resolveRecordSignatureValidity({
          signed: Boolean(evidence.signatureBase64),
          cryptoValid: signatureCryptographicallyValid,
          key: signingKeyFacts?.key ?? null,
          keyMatchesRecord: signingKeyFacts?.keyMatchesRecord ?? null,
        });
        const signatureValid = signatureValidity.presentlyTrusted;

        // ET-TSA-01: a STAMPED row whose token was never validated is presented as
        // RECORDED_NOT_VALIDATED — never as a trusted timestamp.
        const presentedTsa = presentedTsaStatus(evidence);
        const normalizedTsaStatus = String(presentedTsa ?? "")
          .trim()
          .toUpperCase();
        // F-29 (independent forward audit) — "a trusted timestamp is available"
        // is THE canonical proof status VALIDATED, never a list of raw words
        // (GRANTED / VERIFIED / SUCCEEDED are "recorded, not validated").
        const timestampStatusIsPositive = tsaProofStatusIsValidated(
          resolveTsaProofStatus({
            tsaStatus: evidence.tsaStatus,
            tsaValidatedAtUtc: evidence.tsaValidatedAtUtc,
            tsaFailureCode: evidence.tsaFailureCode,
            tsaTokenBase64: evidence.tsaTokenBase64,
          }),
        );
        void normalizedTsaStatus;
// The ONE comparison (2026-09-29): a missing imprint is unknown, not a mismatch.
const timestampDigestMatches: boolean | null = compareTimestampDigest({
  tsaStatus: presentedTsa,
  tsaMessageImprint: evidence.tsaMessageImprint,
  tsaInputDigestHex: evidence.tsaInputDigestHex,
  fileSha256: evidence.fileSha256,
});


        // (2026-10-13) THE OTS STATE — the stored proof executed against the
        // fingerprint digest (resolveOtsAnchoring); the one authority.
        const otsAnchoring: OtsAnchoring = resolveRecordOtsAnchoring(evidence, {
          submittedAtUtc: resolveOtsCustodyFacts(allCustodyEvents).submittedAtUtc,
        });
        // The whole chain for the verdict (audit M6). `allCustodyEvents` IS the
        // whole chain since ET-CUS-13; only the displayed timeline is sliced.
        const chainRecords = allCustodyEvents;
        const custodyChain = evaluateCustodyChain({
          evidenceId: id,
          records: chainRecords.map((ev) => ({
            sequence: ev.sequence,
            eventType: ev.eventType,
            atUtc: ev.atUtc,
            payload: ev.payload,
            prevEventHash: ev.prevEventHash,
            eventHash: ev.eventHash,
          })),
        });

        const snapshotTrustDecision =
          normalizeTrustDecisionSnapshot(latestReport?.trustDecisionSnapshot) ??
          normalizeTrustDecisionSnapshot(
            latestVerificationPackage?.trustDecisionSnapshot
          ) ??
          null;

        const liveTrustDecision = buildEvidenceTrustDecision({
          evidence: {
            verificationStatus: evidence.verificationStatus ?? null,
            recordedIntegrityVerifiedAtUtc:
              evidence.recordedIntegrityVerifiedAtUtc?.toISOString() ?? null,
            fileSha256: evidence.fileSha256 ?? null,
            fingerprintHash: evidence.fingerprintHash ?? null,
            signatureBase64: evidence.signatureBase64 ?? null,
            signingKeyId: evidence.signingKeyId ?? null,
            publicKeyPem: signingKey?.publicKeyPem ?? null,
            tsaStatus: presentedTsa ?? null,
            tsaFailureReason: evidence.tsaFailureReason ?? null,
            otsStatus: evidence.otsStatus ?? null,
            otsHash: evidence.otsHash ?? null,
            otsAnchoredAtUtc: evidence.otsAnchoredAtUtc?.toISOString() ?? null,
            otsCalendar: evidence.otsCalendar ?? null,
            otsFailureReason: boundedOtsFailureCode(evidence.otsFailureReason),
            ...liveTrustFactsFor(evidence, signingKey ? signatureValid : null, custodyChain.valid, allCustodyEvents),
            signatureValidity: signingKey ? signatureValidity : null,
            storageImmutable: storage?.immutable ?? null,
            storageObjectLockMode: storage?.mode ?? null,
            storageObjectLockRetainUntilUtc: storage?.retainUntil ?? null,
            storageProtectionVerification: storageVerificationForTrust(storage, allCustodyEvents),
            ...captureIdentityTrustInput(allCustodyEvents, evidence),
            verificationPackageVersion:
              latestVerificationPackage?.version ??
              evidence.verificationPackageVersion ??
              null,
            verificationPackageGeneratedAtUtc:
              latestVerificationPackage?.generatedAtUtc?.toISOString() ??
              evidence.verificationPackageGeneratedAtUtc?.toISOString() ??
              null,
            anchor: anchor
              ? {
                  configured: anchor.configured,
                  provider: anchor.provider,
                  anchoredAtUtc: anchor.anchoredAtUtc,
                  transactionId: anchor.transactionId,
                }
              : null,
          },
          custodyEvents: allCustodyEvents.map((event) => ({
            eventType: event.eventType,
            category: classifyCustodyEventType(event.eventType),
            eventHash: event.eventHash ?? null,
            prevEventHash: event.prevEventHash ?? null,
          })),
        });

        // F-26a (2026-11-13) — THE SAME VERDICT AS PUBLIC VERIFY, from the same
        // facts: the live decision with the stored-bytes state and the
        // digest-column agreement applied (`resolvePresentedTrustDecision`).
        // The issued snapshot is the "since issue" comparison only.
        const ownerDigestParts = await prisma.evidencePart.findMany({
          where: { evidenceId: id },
          select: { partIndex: true, sha256: true },
        });
        const { trustDecision, source: trustDecisionConsistencySource } = resolvePresentedTrustDecision({
          liveTrustDecision,
          snapshotTrustDecision,
          snapshotFromReport: Boolean(latestReport?.trustDecisionSnapshot),
          canonicalHashMatches,
          signatureValid,
          custodyChainValid: custodyChain.valid,
          storedBytes: ownerStoredBytes,
          digestColumnsMatchSignedFingerprint: digestColumnsMatchSignedFingerprintOf(
            {
              fingerprintCanonicalJson: evidence.fingerprintCanonicalJson,
              fileSha256: evidence.fileSha256,
              parts: ownerDigestParts.map((p) => ({ partIndex: p.partIndex, sha256: p.sha256 ?? null })),
            },
            sha256Hex,
          ),
        });

        const custodyDisplayContext = {
          itemCount: content.summary.itemCount,
          structure: content.summary.structure,
          isIntake: resolveEvidenceAcquisition(evidence).mode === "SECURE_INTAKE_LINK",
        } as const;

        const mappedForensicEvents = latestForDisplay(forensicCustodyEvents).map((event) =>
          mapPublicCustodyEvent(event, custodyDisplayContext)
        );
        const mappedAccessEvents = latestForDisplay(accessCustodyEvents).map((event) =>
          mapPublicCustodyEvent(event, custodyDisplayContext)
        );
        const custodyLifecycle = buildPublicCustodyLifecycle({
          forensicEvents: mappedForensicEvents,
          accessEvents: mappedAccessEvents,
          forensicEventCount: forensicCustodyEvents.length,
          accessEventCount: accessCustodyEvents.length,
        });

        const reportGeneratedAtUtc =
          latestReport?.generatedAtUtc ?? evidence.reportGeneratedAtUtc ?? null;
        // AUD-51 (2026-10-20) — the cut-off is a SEQUENCE (shared), never a time;
        // D-06: a report that recorded its issuance sequence is cut there.
        const custodyCutoff = issuedReportCustodyCutoff(allCustodyEvents, latestReport, reportGeneratedAtUtc);
        const forensicEventsAtReportGeneration = splitCustodyAtCutoff(forensicCustodyEvents, custodyCutoff).atIssue;
        const accessEventsAfterReportGeneration = splitCustodyAtCutoff(accessCustodyEvents, custodyCutoff).afterIssue;

        const snapshotGeneratedAtUtc =
          trustDecisionConsistencySource === "REPORT_SNAPSHOT"
            ? latestReport?.generatedAtUtc ?? evidence.reportGeneratedAtUtc ?? null
            : trustDecisionConsistencySource === "VERIFICATION_PACKAGE_SNAPSHOT"
              ? latestVerificationPackage?.generatedAtUtc ??
                evidence.verificationPackageGeneratedAtUtc ??
                null
              : null;

        const trustDecisionConsistency = buildTrustDecisionConsistency({
          snapshotTrustDecision,
          liveTrustDecision,
          source: trustDecisionConsistencySource,
          snapshotGeneratedAtUtc,
          latestReportGeneratedAtUtc:
            latestReport?.generatedAtUtc ?? evidence.reportGeneratedAtUtc ?? null,
          latestReportVersion:
            latestReport?.version ?? evidence.latestReportVersion ?? null,
          latestVerificationPackageGeneratedAtUtc:
            latestVerificationPackage?.generatedAtUtc ??
            evidence.verificationPackageGeneratedAtUtc ??
            null,
          latestVerificationPackageVersion:
            latestVerificationPackage?.version ??
            evidence.verificationPackageVersion ??
            null,
          // ONE rule with Public Verify (2026-10-24): a forensic-INTEGRITY
          // change after the snapshot — never an administrative event, an
          // internal Review row or the artifact's own issuance bookkeeping.
          forensicEventsAtSnapshot: splitCustodyAtCutoff(
            forensicCustodyEvents.filter((ev) => isForensicIntegrityCustodyEventType(ev.eventType)),
            custodyCutoff,
          ).atIssue.length,
          currentForensicEvents: forensicCustodyEvents.filter((ev) => isForensicIntegrityCustodyEventType(ev.eventType)).length,
          accessEventsAfterSnapshot: accessEventsAfterReportGeneration.length,
        });

        // AUD-51 (2026-10-20) — THE shared custody display counts.
        const custodyDisplayCounts = buildCustodyDisplayCounts({
          forensicAtReportGeneration: forensicEventsAtReportGeneration.length,
          currentForensicEvents: forensicCustodyEvents.length,
          accessAfterReportGeneration: accessEventsAfterReportGeneration.length,
          currentAccessEvents: accessCustodyEvents.length,
          reportGeneratedAtUtc,
        });

        const sourceContext = buildSourceContext({ evidence, parts });
        // B5A-F-13 (free-audit 0ea0) — exact coordinates and the map link are a
        // disclosure, decided once for this reader (capture-location-disclosure.ts).
        const captureLocationDisclosure = await resolveCaptureLocationDisclosure(req, {
          teamId: evidence.teamId,
          evidenceId: id,
        });
        const locationState = buildEvidenceLocationState(evidence, allCustodyEvents, {
          withheld: captureLocationDisclosure === "WITHHELD",
        });
        // `artifactStatus` is resolved once, above, before its first consumer.
        const caseItem = viewerCases[0]
          ? { id: viewerCases[0].caseId, name: viewerCases[0].caseName }
          : null;
        const primaryCaseId = caseItem?.id ?? null;
        const relatedEvidenceCount = primaryCaseId
          ? await prisma.evidence.count({
              where: {
                caseLinks: { some: { caseId: primaryCaseId } },
                deletedAt: null,
                // PRO-E2-10 — counts only what this viewer could open, as the
                // case-filtered list does (EVID-004 / restricted-case inheritance).
                AND: [evidenceReachWhere(ownerUserId, await accessibleWorkspaceIdsFor(ownerUserId))],
              },
            })
          : null;
        /*
         * ET-PKG-07 — THE RECORD ID IS NOT A PUBLIC LINK. `sharePath` used to
         * be `/verify/<id>` for every published record. It is now the LEGACY
         * link only, and only while its bounded grace runs; a record published
         * since has none. Share links are tokens shown once, when the owner
         * creates them (GET /v1/evidence/:id/verify-links lists them) — the
         * summary says how many are active and never carries one.
         */
        const legacyLinkActive = legacyVerifyLinkActive(evidence);
        const publicVerifyPath = legacyLinkActive ? `/verify/${evidence.id}` : null;
        const activeShareLinkCount = await prisma.verificationShareToken.count({
          where: {
            evidenceId: evidence.id,
            revokedAtUtc: null,
            OR: [{ expiresAtUtc: null }, { expiresAtUtc: { gt: new Date() } }],
          },
        });
        // THE CANONICAL VERIFICATION CONTRACT — the one source every owner
        // surface (Evidence hero, Artifacts, web, mobile) reads for the record's
        // permanent link. Publication (below) is the separate, optional
        // recipient-link system and never decides the canonical link.
        const canonicalVerification = projectCanonicalVerification(
          await prisma.evidence.findUnique({
            where: { id: evidence.id },
            select: CANONICAL_VERIFICATION_PROJECTION_SELECT,
          }),
        );
        const publicVerificationSummary = buildPublicVerificationSummary({
          evidence,
          anchor,
          workspaceCapabilitySnapshot,
          sharePath: publicVerifyPath,
          activeShareLinkCount,
          legacyLinkExpiresAtUtc: legacyLinkActive
            ? (evidence.legacyVerifyUuidUntilUtc?.toISOString() ?? null)
            : null,
          publicViewCount: viewCounts.publicViewCount,
          authenticatedViewCount: viewCounts.authenticatedViewCount,
          lastPublicViewAt: viewCounts.lastPublicViewAt?.toISOString() ?? null,
          reportDownloadCount,
          verificationPackageDownloadCount,
        });

        const reviewerAlerts = buildResolvedReviewerAlerts({
          evidenceIntelligence,
          publicVerificationSummary,
          artifactStatus,
        });
        const reviewerWorkflowSummary = await getEvidenceReviewerWorkflowSummary(id);
        const relationshipItems = await listEvidenceRelationships(id, ownerUserId);
        const artifactHistory = await listEvidenceArtifacts(id);
        const governance = buildEvidenceReviewGovernance();
        // PRO-E2-06 — the audit trail is projected per viewer (EVID-011 / EVID-003).
        const reviewerAudit = await projectReviewerAuditForViewer(
          await listReviewerAuditEvents(id),
          { evidenceId: id, teamId: evidence.teamId ?? null, viewerUserId: ownerUserId },
          await canManageEvidenceCollaborativeContent(ownerUserId, evidence),
        );

        /*
         * WHAT THIS RECORD ASKS OF THIS VIEWER (2026-10-23) — one server-owned
         * classification (`classifyEvidenceAttention`). The web used to merge
         * these alerts with signals it derived itself and render every one as
         * "needs attention"; it now renders this and derives nothing.
         *
         * A case link the viewer cannot open is still a link: the record is
         * not "unassigned" for them, it is restricted.
         */
        const linkedCaseCount = await prisma.caseEvidenceLink.count({ where: { evidenceId: id } });
        const viewerMayReview = evidence.teamId
          ? (await evaluateAuthorize(req, { teamId: evidence.teamId, permission: "evidence_request.review" })).allowed
          : false;
        // COMBINE — may this viewer start preparing the combined review video?
        // THE authorization POST …/combined-recording/prepare applies
        // (intelligence.run on this record in its workspace). Asked only for a
        // record that IS a screen recording; never a reason to run anything.
        const viewerMayPrepareCombinedRecording =
          evidence.teamId && content.artifacts.userItems.some((u) => u.kind === "recording")
            ? (
                await evaluateAuthorize(req, {
                  teamId: evidence.teamId,
                  permission: "intelligence.run",
                  resourceKind: "evidence",
                  resourceId: id,
                })
              ).allowed
            : false;
        // The commercial authority the review routes enforce (2026-10-23).
        const reviewIncluded = evidence.teamId
          ? await workspaceIncludesReviewCapability(evidence.teamId, "BASIC_RECORD_REVIEW")
          : false;
        const workflowStatus = reviewerWorkflowSummary.workflow?.status ?? null;
        const attention = classifyEvidenceAttention({
          alerts: reviewerAlerts,
          source: {
            importedUpload: sourceContext.importedUpload,
            oldLastModified: sourceContext.clientSignalsSummary.oldLastModified,
            screenshotLikeDetected: sourceContext.clientSignalsSummary.screenshotLikeStatus === "DETECTED",
            genericMime: sourceContext.clientSignalsSummary.genericMime,
          },
          caseAssignment: {
            assigned: linkedCaseCount > 0,
            policy: caseAssignmentPolicyFor({ inWorkspace: Boolean(evidence.teamId) }),
            viewerCanAssign: viewerMayReview,
          },
          review: {
            // Review runs on team records; the claim and decision routes refuse
            // a record without a workspace.
            applicable: Boolean(evidence.teamId) && reviewerWorkflowSummary.available && reviewIncluded,
            notStarted:
              !reviewerWorkflowSummary.workflow?.assignedTo &&
              (workflowStatus === null || workflowStatus === "NOT_STARTED" || workflowStatus === "QUEUED"),
            viewerCanStart: viewerMayReview,
          },
        });
        /*
         * WHAT THIS VIEWER MAY DO WITH THE REVIEW (2026-10-23) — the shared
         * projection over the stage matrix and the facts the review routes
         * refuse on. The panel enables exactly these; it keeps no matrix.
         */
        // THE CURRENT ROUND'S DECISION STATE (2026-10-23) — the authority's
        // own derivation (shared deriveReviewState / deriveDecisionProjection)
        // over the current round's rows with the live second-review
        // requirement, so the page offers the second reviewer what the
        // authority expects and never a verdict it would refuse.
        const decisionState = await (async () => {
          const wfRow = reviewerWorkflowSummary.workflow
            ? await prisma.evidenceReviewWorkflow.findUnique({
                where: { id: reviewerWorkflowSummary.workflow.id },
                select: { id: true, decisionRound: true, teamId: true },
              })
            : null;
          if (!wfRow || !wfRow.teamId) {
            return { state: "first_required" as const, firstReviewerUserId: null, resolvedByRequestInfo: false, selfAttested: false };
          }
          const rows = await prisma.workflowReviewDecision.findMany({
            where: { workflowId: wfRow.id, round: wfRow.decisionRound },
            select: { stage: true, decision: true, reviewerUserId: true },
          });
          const second = await secondReviewForRound(
            { workflowId: wfRow.id, teamId: wfRow.teamId, evidenceId: id, round: wfRow.decisionRound },
            prisma,
          );
          const state = deriveReviewState({ decisions: rows, requiresSecond: second.required });
          const projection = deriveDecisionProjection(rows, second.required);
          return {
            state,
            firstReviewerUserId: rows.find((r) => r.stage === "FIRST")?.reviewerUserId ?? null,
            resolvedByRequestInfo: state === "resolved" && projection.projectedStage === "NEEDS_MORE_INFO",
            // PRO-R2-13 / DEC-15 — a round resolved only by the record's own
            // owner is a self-attestation, not an independent review: said so
            // wherever the review state is shown (no verdict is refused).
            selfAttested:
              state === "resolved" &&
              rows.length > 0 &&
              rows.every((r) => r.reviewerUserId === evidence.ownerUserId),
          };
        })();
        // The adjudicator role exactly as the decision route reads it.
        const viewerRole = evidence.teamId
          ? (
              await prisma.teamMember.findUnique({
                where: { teamId_userId: { teamId: evidence.teamId, userId: ownerUserId } },
                select: { role: true },
              })
            )?.role ?? null
          : null;
        // TEAM-SPEC R3 — narrowed to what the decision authority accepts: a
        // verdict is the assignee's, a conflict needs the explicit adjudication
        // action, Close never skips a pending second review.
        const reviewWorkflowActions = applyReviewDecisionAuthority(projectReviewWorkflowActions({
          dbStatus: workflowStatus,
          assignedToUserId: reviewerWorkflowSummary.workflow?.assignedTo?.id ?? null,
          viewerUserId: ownerUserId,
          viewerMayReview,
          viewerMayAdjudicate: viewerRole === "OWNER" || viewerRole === "ADMIN",
          viewerMayReceiveWork: evidence.teamId
            ? await meetsReviewPlacementPolicy({ workspaceId: evidence.teamId, userId: ownerUserId }, prisma)
            : true,
          hasWorkspace: Boolean(evidence.teamId),
          planIncludesReview: reviewIncluded,
          // PRO-R2Z-10 (WS-ENT) — Escalate asks REVIEW_ESCALATION, as its route does.
          planIncludesEscalation:
            reviewIncluded && evidence.teamId
              ? await workspaceIncludesReviewCapability(evidence.teamId, "REVIEW_ESCALATION")
              : reviewIncluded,
          decision: decisionState,
        }), {
          assignedToUserId: reviewerWorkflowSummary.workflow?.assignedTo?.id ?? null,
          viewerUserId: ownerUserId,
          decision: decisionState,
        });
        const caseAssignmentView = {
          ...attention.caseAssignment,
          restricted: linkedCaseCount > 0 && !caseItem,
        };

        const reviewDecision =
          evidenceIntelligence?.reviewerDecision ?? {
            status: evidence.deletedAt
              ? "RESTRICTED"
              : evidence.verificationStatus ===
                    prismaPkg.VerificationStatus.RECORDED_INTEGRITY_VERIFIED &&
                  latestReport
                ? "READY_FOR_EXTERNAL_REVIEW"
                : "NEEDS_ATTENTION",
            label: evidence.deletedAt
              ? "Review with limitations"
              : evidence.verificationStatus ===
                    prismaPkg.VerificationStatus.RECORDED_INTEGRITY_VERIFIED &&
                  latestReport
                ? "Ready for review"
                : "Requires reviewer attention",
            summary: evidence.deletedAt
              ? "This record is in trash or restricted state and should be handled with retention controls in mind."
              : evidence.verificationStatus ===
                    prismaPkg.VerificationStatus.RECORDED_INTEGRITY_VERIFIED &&
                  latestReport
                ? "Technical verification materials are available for reviewer inspection."
                : "One or more technical or operational materials are still incomplete.",
            // Issues are what the classification says needs action or
            // understanding — never a positive state such as "No flagged issues".
            issues: attention.items
              .filter((i) => i.category === "ACTION_REQUIRED" || i.category === "ADVISORY")
              .map((i) => i.label),
            nextActions: [
              latestReport
                ? "Review the generated report together with the live record state."
                : "Generate a report when a fixed reviewer snapshot is required.",
              latestVerificationPackage
                ? "Download the verification package for independent review if needed."
                : "Generate a verification package when independent review is required.",
            ],
          };

        await auditEvidenceAction(req, {
          userId: ownerUserId,
          action: "evidence.review_workspace_viewed",
          outcome: "success",
          resourceId: id,
          teamId: evidence.teamId,
          metadata: {
            itemCount,
            forensicEventCount: forensicCustodyEvents.length,
            accessEventCount: accessCustodyEvents.length,
          },
        });

        // THE ANALYSIS REVISION for this record, bound to the EVIDENCE
        // surface. The Evidence Copilot compared
        // `verificationPackageVersion ?? 0` on both sides — symmetric, so no
        // false rejection was reachable, and also blind to the thirteen other
        // fields it shows the model.
        //
        // `teamId ?? ""` USED TO STAND HERE, and it made this whole response a
        // 500 for any record with no team. `""` is not a uuid, so Postgres
        // rejected the query outright — which meant a legacy PERSONAL record
        // (`team_id IS NULL`) could not open its Details page AT ALL, while the
        // Library listed it happily. A team-scoped lookup for a record with no
        // team has no answer to give; skipping it is the honest form, and it
        // leaves `analysisRevision` null exactly as it is for any record whose
        // snapshot has not been taken.
        const [analysisSnapshot] = evidence.teamId
          ? await loadEvidenceAnalysisSnapshots({
              ids: [id],
              teamId: evidence.teamId,
              scope: { scope: "evidence", scopeId: null },
              viewerUserId: ownerUserId,
            })
          : [];
        // ONE hold lookup for this response, resolved before the reply is
        // assembled so the projection and the legacy shape derived from it
        // cannot come from two different reads of the hold tables.
        const workspaceLifecycleProjection = await projectEvidenceLifecycle(
          toEvidenceLifecycleProjectionInput(evidence),
        );

        // B5A-F-03 (free audit 0ea0) — what THIS caller may do to the record.
        const actorCapabilities = await projectEvidenceActorCapabilities({ userId: ownerUserId, evidenceId: id });

        return reply.code(200).send(
          toJsonSafe({
            evidence: {
              ...projectCaptureCoordinates(toSafeEvidence(evidence), captureLocationDisclosure),
              actorCapabilities,
              analysisRevision: analysisSnapshot?.revision ?? null,
              itemCount,
              display: { ...display, displayTitle: privateDisplayTitle },
              displayTitle: privateDisplayTitle,
              displaySubtitle: buildEvidenceSubtitle({
                itemCount,
                status: evidence.status,
                createdAt: evidence.createdAt,
              }),
              displayDescription: display.displayDescription,
              storage,
              anchor,
              contentAccessPolicy: authenticatedContentAccessPolicy,
              contentCompositionSummary: buildContentCompositionSummary(
                content.summary
              ),
              primaryContentLabel: buildPrimaryContentLabel(
                content.summary.primaryKind
              ),
              defaultPreviewItemId: defaultPreviewItem?.id ?? null,
              contentSummary: content.summary,
              contentItems: contentItems,
              // Wire contract D — user items vs technical parts.
              contentArtifacts: toPublicArtifactProjection(
                content.artifacts,
                continuousRecordingTextOf(evidence.acquisitionMode, allCustodyEvents),
              ),
              // COMBINE — the recording player's "prepare" control (see above).
              combinedRecordingPrepareAllowed: viewerMayPrepareCombinedRecording,
              primaryContentItem: content.primaryItem,
              previewPolicy: content.previewPolicy,
              evidenceIntelligence,
              // THE LIFECYCLE VERDICT — added 2026-08-25.
              //
              // Evidence Details does not read `GET /v1/evidence/:id`. It reads
              // THIS response, and this response carried no lifecycle
              // projection, so the page's eligibility helper hit its
              // "no projection, no legacy field" branch and reported
              // "Record state is loading. Try again in a moment." forever —
              // for a record the Library could trash, because the Library row
              // DID carry the projection. One record, two surfaces, two
              // answers.
              //
              // Same async projection the canonical detail response uses: the
              // UNION legal-hold evaluator (evidence + case + workspace) rather
              // than the list path's Object Lock column, because a detail page
              // can afford one hold lookup and must not offer an action the
              // write path will refuse. It fails closed.
              [EVIDENCE_LIFECYCLE_RESPONSE_FIELD]: workspaceLifecycleProjection,
              // The legacy shape, DERIVED from that same projection, for any
              // client still reading it. Never computed beside it.
              [DELETE_ELIGIBILITY_RESPONSE_FIELD]: toLegacyDeleteEligibility(
                workspaceLifecycleProjection,
              ),
            },
            workspaceCapabilitySnapshot,
            sourceContext,
            reviewDecision,
            reviewerAlerts,
            // 2026-10-23 — the ONE classification of these facts (see above).
            attention: { ...attention, caseAssignment: caseAssignmentView },
            custodyLifecycle,
            custodyDisplayCounts,
            locationState,
            // B5A-F-13 — null for a WITHHELD reader: no coordinate, accuracy
            // or external map link (locationState says WITHHELD).
            sourceCaptureLocation: captureLocationDisclosure === "REVEALED" && hasCaptureLocationMetadata({
              lat: decimalToNumber(evidence.lat),
              lng: decimalToNumber(evidence.lng),
            })
              ? {
                  statusLabel: CAPTURE_LOCATION_STATUS_LABEL,
                  description: CAPTURE_LOCATION_CONTEXT_DESCRIPTION,
                  lat: decimalToNumber(evidence.lat),
                  lng: decimalToNumber(evidence.lng),
                  accuracyMeters: decimalToNumber(evidence.accuracyMeters),
                  capturedAtUtc: evidence.capturedAtUtc
                    ? evidence.capturedAtUtc.toISOString()
                    : evidence.createdAt.toISOString(),
                  deviceTimeIso: evidence.deviceTimeIso ?? null,
                  // Source label is now provenance-aware: rows whose
                  // coordinates came from a contributor's browser via
                  // the Intake Link path read as "Contributor browser
                  // location", while authenticated Capture rows keep
                  // the historical CAPTURE label. Existing rows pre-
                  // location-source migration backfilled to CAPTURE so
                  // their display is byte-identical to before.
                  source: evidenceLocationSourceLabel(
                    evidence.locationSource,
                  ),
                  externalMapUrl:
                    buildCaptureLocationExternalMapUrl({
                      lat: decimalToNumber(evidence.lat),
                      lng: decimalToNumber(evidence.lng),
                      accuracyMeters: decimalToNumber(
                        evidence.accuracyMeters
                      ),
                    }) ?? null,
                  legalBoundary: CAPTURE_LOCATION_LEGAL_BOUNDARY,
                }
              : null,
            preservationMatrix: {
              verificationStatus: evidence.verificationStatus ?? null,
              verificationStatusLabel: mapVerificationStatusLabel(
                evidence.verificationStatus
              ),
              recordedIntegrityVerifiedAtUtc:
                evidence.recordedIntegrityVerifiedAtUtc?.toISOString() ?? null,
              // UC-TRUST-008 — the current stored file (see ownerStoredBytes).
              storedBytes: ownerStoredBytes
                ? {
                    ...ownerStoredBytes,
                    versionPinned: storedBytesSource ? storedBytesVersionPinned(storedBytesSource) : false,
                  }
                : null,
              sha256Recorded: Boolean(evidence.fileSha256),
              fingerprintHashRecorded: Boolean(evidence.fingerprintHash),
              // The canonical fingerprint is recomputed above and compared
              // against the recorded hash. The public verify surface has
              // always reported that comparison; the authenticated Integrity
              // tab previously computed it and dropped it, so the two
              // surfaces could not agree. `null` = nothing recorded to
              // compare against (no conclusion, not a failure).
              fingerprintCanonicalHashMatches: evidence.fingerprintCanonicalJson
                ? canonicalHashMatches
                : null,
              signature: {
                recorded: Boolean(evidence.signatureBase64),
                valid: signatureValid,
                // AUD-013 — the validity state, and the mathematical check alone.
                validityState: signatureValidity.state,
                cryptographicallyValid: signatureValidity.cryptographicallyValid,
                signingKeyRevokedAtUtc: signatureValidity.revokedAtUtc,
                keyId: evidence.signingKeyId ?? null,
                keyVersion: evidence.signingKeyVersion ?? null,
              },
              tsa: {
                status: presentedTsa ?? null,
                // (2026-10-20, AUD-14) THE canonical proof status: the owner
                // tab states it, never the raw stored word.
                proofStatus: resolveTsaProofStatus(evidence),
                provider: evidence.tsaProvider ?? null,
                timestampAvailable: timestampStatusIsPositive,
                digestMatchesTimestampInput: timestampDigestMatches,
                digestCheckConclusive: timestampDigestMatches !== null,
                genTimeUtc: evidence.tsaGenTimeUtc?.toISOString() ?? null,
                failureReason: evidence.tsaFailureReason ?? null,
                // The digest label follows the STORED parts (a multipart
                // digest), never the user item count.
                timestampedDigestLabel: getTimestampDigestLabel({
                  itemCount: storedPartCount,
                  tsaInputKind: evidence.tsaInputKind,
                }),
              },
              // (2026-10-13) THE WIRE CONTRACT: exactly the shared view
              // (clients read it with readOtsAnchoringView), plus operational
              // siblings that are not state.
              ots: {
                ...toOtsAnchoringView(otsAnchoring),
                calendar: evidence.otsCalendar ?? null,
                proofPresent: Boolean(usableOtsProofBase64(evidence)),
                lastUpdatedAtUtc:
                  evidence.otsUpgradedAtUtc?.toISOString() ??
                  otsAnchoring.anchoredAtUtc ??
                  null,
              },
              custodyChain: {
                valid: custodyChain.valid,
                mode: custodyChain.mode,
                reason: custodyChain.reason,
              },
              storage,
              anchor,
              report: artifactStatus.report,
              verificationPackage: {
                ...verificationPackageIntegrity,
                pending: artifactStatus.verificationPackage.pending,
                unavailable: artifactStatus.verificationPackage.unavailable,
                unavailableReason:
                  artifactStatus.verificationPackage.unavailableReason,
                blocked: artifactStatus.verificationPackage.blocked,
                blockedOutcome:
                  artifactStatus.verificationPackage.blockedOutcome,
                blockedReason:
                  artifactStatus.verificationPackage.blockedReason,
                blockedAtUtc:
                  artifactStatus.verificationPackage.blockedAtUtc,
                manifestSignature:
                  artifactStatus.verificationPackage.manifestSignature,
              },
            },
            relationships: {
              // Deprecated single-case alias: the first case the viewer may open.
              caseId: caseItem?.id ?? null,
              caseName: caseItem?.name ?? null,
              cases: viewerCases,
              relatedEvidenceCount,
              multipart: content.summary.structure === "multipart",
              itemCount: content.summary.itemCount,
              note:
                !primaryCaseId && relationshipItems.length === 0
                  ? "No linked evidence relationships recorded yet."
                  : null,
              items: relationshipItems,
            },
            reviewWorkflow: reviewerWorkflowSummary.workflow
              ? {
                  available: true,
                  ...reviewerWorkflowSummary.workflow,
                  note: null,
                  viewerUserId: ownerUserId,
                  availableActions: reviewWorkflowActions,
                  selfAttested: decisionState.selfAttested,
                }
              : {
                  available: false,
                  status: null,
                  priority: null,
                  assignedTo: null,
                  dueAt: null,
                  lastReviewedAt: null,
                  note: "No reviewer workflow has been created.",
                  viewerUserId: ownerUserId,
                  availableActions: reviewWorkflowActions,
                },
            classification: {
              evidenceType: evidence.type,
              evidenceTypeLabel: getReviewerEvidenceTypeLabel({
                itemCount: content.summary.itemCount,
                structure: content.summary.structure,
                imageCount: content.summary.imageCount,
                videoCount: content.summary.videoCount,
                audioCount: content.summary.audioCount,
                pdfCount: content.summary.pdfCount,
                textCount: content.summary.textCount,
                otherCount: content.summary.otherCount,
                mimeType: evidence.mimeType,
                evidenceType: evidence.type,
              }),
              captureMethod: evidence.captureMethod ?? null,
              captureMethodLabel: mapAcquisitionLabel(evidence),
              intakeTemplate:
                typeof evidence.intakePlanJson === "object" &&
                evidence.intakePlanJson &&
                "selectedPlanId" in
                  (evidence.intakePlanJson as Record<string, unknown>)
                  ? (
                      evidence.intakePlanJson as Record<string, unknown>
                    ).selectedPlanId ?? null
                  : null,
              billingShape: workspaceCapabilitySnapshot.workspaceType,
              workspaceName: workspaceCapabilitySnapshot.workspaceName,
              matterType: caseItem?.name ?? null,
            },
            integrityDrift: {
              available: Boolean(reportGeneratedAtUtc),
              reportGeneratedAtUtc: reportGeneratedAtUtc
                ? reportGeneratedAtUtc.toISOString()
                : null,
              reportVersion: latestReport?.version ?? null,
              titleDiffersFromReportSnapshot:
                Boolean(latestReport?.displayTitleSnapshot) &&
                latestReport?.displayTitleSnapshot !== display.displayTitle,
              itemCountDiffersFromReportSnapshot:
                // A report issued before wire contract D snapshotted the
                // stored part count; either count is the same record.
                typeof latestReport?.itemCountSnapshot === "number" &&
                latestReport.itemCountSnapshot !== itemCount &&
                latestReport.itemCountSnapshot !== storedPartCount,
              postReportForensicEvents:
                forensicCustodyEvents.length -
                forensicEventsAtReportGeneration.length,
              postReportAccessEvents: accessEventsAfterReportGeneration.length,
              note: reportGeneratedAtUtc
                ? "Post-report activity reflects changes in lifecycle or access activity after the fixed report snapshot."
                : "No integrity drift indicators available from current API response.",
            },
            snapshot: {
              reportGeneratedAtUtc: reportGeneratedAtUtc
                ? reportGeneratedAtUtc.toISOString()
                : null,
              reportVersion: latestReport?.version ?? null,
              verificationPackageGeneratedAtUtc:
                latestVerificationPackage?.generatedAtUtc?.toISOString() ??
                evidence.verificationPackageGeneratedAtUtc?.toISOString() ??
                null,
              verificationPackageVersion:
                latestVerificationPackage?.version ??
                evidence.verificationPackageVersion ??
                null,
              currentStatus: evidence.status,
              statusAtReportGeneration:
                latestReport?.verificationStatusSnapshot ?? null,
              fixedArtifactNote:
                "PDF report is a fixed generated artifact. Public verification may show current verification or access state depending on implementation.",
            },
            canonicalVerification,
            publicVerificationSummary,
            artifactStatus,
            artifactVersions: {
              history: artifactHistory,
              latestReport: {
                available: artifactStatus.report.available,
                version: artifactStatus.report.version,
                generatedAtUtc: artifactStatus.report.generatedAtUtc,
              },
              latestVerificationPackage: {
                available: artifactStatus.verificationPackage.available,
                version: artifactStatus.verificationPackage.version,
                packageType: artifactStatus.verificationPackage.packageType,
                generatedAtUtc:
                  artifactStatus.verificationPackage.generatedAtUtc,
              },
              technicalMaterials: buildTechnicalMaterials({
                evidence: {
                  fileSha256: evidence.fileSha256,
                  multipartManifestSha256:
                    evidence.multipartManifestSha256 ?? null,
                  hashSemantics: evidence.hashSemantics ?? null,
                  fingerprintHash: evidence.fingerprintHash,
                  signatureBase64: evidence.signatureBase64,
                  signingKeyId: evidence.signingKeyId,
                  signingKeyVersion: evidence.signingKeyVersion,
                  tsaMessageImprint: evidence.tsaMessageImprint,
                  tsaInputDigestHex: evidence.tsaInputDigestHex,
                  tsaInputKind: evidence.tsaInputKind,
                  otsProofBase64: usableOtsProofBase64(evidence),
                },
                publicKeyPem: signingKey?.publicKeyPem ?? null,
                partsCount: parts.length,
              }),
              trustDecision,
              trustDecisionConsistency,
            },
            governance,
            reviewerAudit: reviewerAudit.map((item) => ({
              id: item.id,
              eventType: item.eventType,
              metadata: toJsonSafe(item.metadata ?? null),
              createdAt: item.createdAt.toISOString(),
              actor: item.actor ? mapCollaborativeAuthor(item.actor) : null,
            })),
            parts: parts.map((part) => ({
              id: part.id,
              partIndex: part.partIndex,
              originalFileName: part.originalFileName ?? null,
              mimeType: part.mimeType ?? null,
              sizeBytes: part.sizeBytes?.toString() ?? null,
              sha256: part.sha256 ?? null,
              durationMs: part.durationMs ?? null,
              ...privatePartNoteFor(part, evidence.ownerUserId, ownerUserId),
              checklistStepId: part.checklistStepId ?? null,
              sourceLabel: part.sourceLabel ?? null,
              clientSignals: toJsonSafe(part.clientSignals ?? null),
              storage: getStorageProtectionSummaryFromSnapshot({
                storageRegion: part.storageRegion,
                storageObjectLockMode: part.storageObjectLockMode,
                storageObjectLockRetainUntilUtc:
                  part.storageObjectLockRetainUntilUtc,
                storageObjectLockLegalHoldStatus:
                  part.storageObjectLockLegalHoldStatus,
              }),
              uploadedAtUtc: part.uploadedAtUtc?.toISOString() ?? null,
              createdAt: part.createdAt.toISOString(),
            })),
            legalBoundary: buildCanonicalLegalBoundaryMaterial().reportBoundary,
          })
        );
      } catch (err) {
        const statusCode =
          err instanceof Error && "statusCode" in err
            ? (err as Error & { statusCode?: number }).statusCode ?? 500
            : 500;
        // B4-F-310 (free-audit 0ea0): an unexpected failure goes to the central
        // handler (logged, bounded body); only a declared 4xx keeps its message.
        if (statusCode >= 500) throw err;
        const message = err instanceof Error ? err.message : "Unexpected error";
        return reply.code(statusCode).send(recordRefusalBody(err, message));
      }
    }
  );

  app.get(
    "/v1/evidence/:id",
    { preHandler: requireAuth },
    async (req, reply) => {
      // B5A-F-06 (free-audit 0ea0): this body carries 600 s presigned original
      // URLs (buildPublicEvidenceContent), so no cache may keep it (AUDIT D-05).
      noStorePresignedResponse(reply);
      const id = z.string().uuid().parse((req.params as ParamsId).id);
      const ownerUserId = getAuthUserId(req);

      (req as FastifyRequest & { evidenceId?: string }).evidenceId = id;
      req.log = req.log.child({ evidenceId: id });

      try {
        const evidence = await getEvidenceWithReadAccess(ownerUserId, id);
        const itemCount = await getEvidenceItemCount(id);
        const storage = await getStorageProtectionSummary(
          evidence.storageBucket,
          evidence.storageKey,
          {
            storageRegion: evidence.storageRegion,
            storageObjectLockMode: evidence.storageObjectLockMode,
            storageObjectLockRetainUntilUtc:
              evidence.storageObjectLockRetainUntilUtc,
            storageObjectLockLegalHoldStatus:
              evidence.storageObjectLockLegalHoldStatus,
          }
        );
        const anchor = await getAnchorStatus(id);

        /*
         * P1-1 CLOSURE (2026-09-10) — this route had NO canonical output
         * projection at all, so the intelligence it returns was derived
         * entirely from artifact-row presence. It resolves the one canonical
         * answer and hands it in, exactly as the review-workspace route does.
         */
        const artifactStatus = await buildEvidenceArtifactStatus({
          callerUserId: ownerUserId,
          evidenceId: id,
          evidenceStatus: evidence.status,
          evidenceTeamId: evidence.teamId ?? null,
          evidenceOwnerUserId: evidence.ownerUserId ?? null,
          evidenceVerificationPackageMetadata:
            evidence.verificationPackageMetadata ?? null,
        });

        const evidenceIntelligence = await buildEvidenceIntelligence({
          evidenceId: id,
          evidence,
          anchor,
          storage,
          outputs: artifactStatus.outputs,
        });

        await auditEvidenceAction(req, {
          userId: ownerUserId,
          action: "evidence.view",
          outcome: "success",
          resourceId: id,
          teamId: evidence.teamId,
          metadata: {
            itemCount,
            status: evidence.status,
            verificationStatus: evidence.verificationStatus,
          },
        });

        const parts = await prisma.evidencePart.findMany({
          where: { evidenceId: id },
          orderBy: { partIndex: "asc" },
          select: {
            id: true,
            partIndex: true,
            artifactClass: true,
            originalFileName: true,
            mimeType: true,
            sizeBytes: true,
            sha256: true,
            durationMs: true,
            storageBucket: true,
            storageKey: true,
            storageVersionId: true,
            privateRole: true,
            checklistStepId: true,
          },
        });

        const authenticatedContentAccessPolicy: PublicVerifyContentAccessPolicy =
          resolveEvidenceContentAccessPolicyForSurface({
            surface: "authenticated_verify",
          });

const content = await buildPublicEvidenceContent({
  accessPolicy: authenticatedContentAccessPolicy,
  labelSource: "OWNER_WORKSPACE",
  originalReleaseAllowed: await originalReleaseForViewer(id, ownerUserId, req),
  evidence: {
    id: evidence.id,
    mimeType: evidence.mimeType,
    sizeBytes: evidence.sizeBytes,
    storageBucket: evidence.storageBucket,
    storageKey: evidence.storageKey,
    storageVersionId: evidence.storageVersionId ?? null,
    fileSha256: evidence.fileSha256,
    intakePlanJson: evidence.intakePlanJson ?? null,
    originalFileName: evidence.originalFileName ?? null,
    displayFileName: evidence.displayFileName ?? null,
    recordedAt: evidence.capturedAtUtc ?? evidence.createdAt,
    acquisitionMode: evidence.acquisitionMode ?? null,
  },
  parts,
});
// ET-CUS-07: original URLs in this response are an access fact.
await recordOriginalRelease({
  evidenceId: id,
  actorUserId: ownerUserId,
  channel: "record_view",
  originalUrlsIssued: content.originalUrlsIssued,
  ip: req.ip,
  userAgent: req.headers["user-agent"],
});

        const defaultPreviewItem =
          content.items.find((item) => item.previewable && item.viewUrl) ??
          content.items.find((item) => item.viewUrl) ??
          content.primaryItem ??
          null;

        const display = buildEvidenceDisplayDescriptor({
title: evidence.title ?? evidence.displayFileName ?? evidence.originalFileName ?? null,
          summary: content.summary,
          itemCount,
        });
        // Private label is separate from signed/report display snapshots.
        const privateDisplayTitle = privateIntakeRecordTitle(evidence) ?? display.displayTitle;

        // EVIDENCE LIFECYCLE CONVERGENCE (2026-08-24) — the canonical lifecycle
        // projection, resolved through the union legal-hold evaluator. It is
        // the ONE thing the Evidence Details surface reads to decide which
        // lifecycle actions to offer; the browser no longer computes any of it.
        // `deleteEligibility` is the legacy shape for older clients, DERIVED
        // from this projection rather than computed beside it.
        const lifecycleProjection = await projectEvidenceLifecycle(
          toEvidenceLifecycleProjectionInput(evidence),
        );
        const deleteEligibility = toLegacyDeleteEligibility(lifecycleProjection);
        // B5A-F-13 — the same exact-location decision as the review workspace.
        const captureLocationDisclosure = await resolveCaptureLocationDisclosure(req, {
          teamId: evidence.teamId,
          evidenceId: id,
        });

        return reply.code(200).send({
          evidence: toJsonSafe({
            ...projectCaptureCoordinates(toSafeEvidence(evidence), captureLocationDisclosure),
            itemCount,
            display: { ...display, displayTitle: privateDisplayTitle },
            displayTitle: privateDisplayTitle,
            displaySubtitle: buildEvidenceSubtitle({
              itemCount,
              status: evidence.status,
              createdAt: evidence.createdAt,
            }),
            displayDescription: display.displayDescription,
            storage,
            anchor,
            contentAccessPolicy: authenticatedContentAccessPolicy,
            contentCompositionSummary: buildContentCompositionSummary(
              content.summary
            ),
            primaryContentLabel: buildPrimaryContentLabel(
              content.summary.primaryKind
            ),
            defaultPreviewItemId: defaultPreviewItem?.id ?? null,
            contentSummary: content.summary,
            contentItems: content.items,
            // Wire contract D — user items vs technical parts.
            contentArtifacts: toPublicArtifactProjection(content.artifacts),
            primaryContentItem: content.primaryItem,
            previewPolicy: content.previewPolicy,
            evidenceIntelligence,
            [EVIDENCE_LIFECYCLE_RESPONSE_FIELD]: lifecycleProjection,
            [DELETE_ELIGIBILITY_RESPONSE_FIELD]: deleteEligibility,
            // B5A-F-03 (free audit 0ea0) — what THIS caller may do to the record.
            actorCapabilities: await projectEvidenceActorCapabilities({ userId: ownerUserId, evidenceId: id }),
          }),
        });
                  } catch (err) {
        const statusCode =
          err instanceof Error && "statusCode" in err
            ? (err as Error & { statusCode?: number }).statusCode ?? 500
            : 500;
        // PHASE 12 (anti-enumeration closure) — every 404 (missing OR
        // concealed unauthorized) emits the ONE canonical public body so the
        // two cases stay byte-indistinguishable.
        if (statusCode === 404) {
          return reply.code(404).send(PUBLIC_NOT_FOUND_BODY);
        }
        // B4-F-310 (free-audit 0ea0): an unexpected failure goes to the central
        // handler (logged, bounded body); only a declared 4xx keeps its message.
        if (statusCode >= 500) throw err;
        const message = err instanceof Error ? err.message : "Unexpected error";
        return reply.code(statusCode).send(recordRefusalBody(err, message));
      }
    }
  );

  app.post(
    "/v1/evidence/:id/complete",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply) => {
      const ownerUserId = getAuthUserId(req);
      const id = z.string().uuid().parse((req.params as ParamsId).id);

      (req as FastifyRequest & { evidenceId?: string }).evidenceId = id;
      req.log = req.log.child({ evidenceId: id });

// PHASE 11 §3 Batch A — hoisted to function scope (unchanged lookup, just
// widened scope) so every audit call in this handler (including the later
// catch block) can read the AUTHORITATIVE persisted teamId.
let evidence: SelectedEvidence;
try {
  evidence = await getEvidenceWithRecordAccess(ownerUserId, id, "evidence.update_metadata");
  assertEvidenceNotLocked(evidence);
} catch (err) {
          const statusCode =
          err instanceof Error && "statusCode" in err
            ? (err as Error & { statusCode?: number }).statusCode ?? 500
            : 500;
        // B4-F-310 (free-audit 0ea0): an unexpected failure goes to the central
        // handler (logged, bounded body); only a declared 4xx keeps its message.
        if (statusCode >= 500) throw err;
        const message = err instanceof Error ? err.message : "Unexpected error";
        return reply.code(statusCode).send(recordRefusalBody(err, message));
      }

      // PRO-C1-01 — a web page that switched workspace never seals the record
      // it reserved in the workspace it left (refused before any write).
      {
        const moved = captureWorkspaceMismatch(req, evidence.teamId);
        if (moved) return reply.code(moved.statusCode).send(moved.body);
      }

      // PHASE 10 §13.2 STEP 6 (2026-07-23) — NO-PERSONAL enforcement on FINALIZE.
      // Finalizing (`/complete`) PERSONAL-scope Evidence is a personal action: a
      // managed enterprise identity has no personal space, so deny BEFORE
      // `completeEvidence` runs any mutation (report/package/public-verify
      // pipeline). Personal scope = teamId null (legacy) OR the evidence's Team
      // is the owner's personal Team (`isPersonal`). TEAM evidence is governed by
      // the workspace policy gates below, not this check. Fails closed for
      // MANAGED + MANAGED_UNRESOLVED; a denial performs ZERO mutation (Personal
      // Evidence is never finalized, deleted, or transferred on denial).
      try {
        const scopeRow = await prisma.evidence.findUnique({
          where: { id },
          select: { teamId: true },
        });
        const scopeTeam = scopeRow?.teamId
          ? await prisma.team.findUnique({
              where: { id: scopeRow.teamId },
              select: { isPersonal: true },
            })
          : null;
        const isPersonalScoped =
          !scopeRow?.teamId || scopeTeam?.isPersonal === true;
        if (isPersonalScoped) {
          const { assertPersonalSpaceAllowed } = await import(
            "../services/identity/identity-mode.service.js"
          );
          await assertPersonalSpaceAllowed(ownerUserId);
        }
      } catch (err) {
        const e = err as { statusCode?: number; code?: string; message?: string };
        if (e.code === "MANAGED_IDENTITY_NO_PERSONAL_SPACE" || e.code === "SECURITY_SCHEMA_UNAVAILABLE") {
          return reply.code(e.statusCode ?? 403).send({
            code: e.code,
            message:
              e.message ??
              "Managed enterprise identities do not have a personal workspace.",
          });
        }
        throw err;
      }

      // AUD-0010 — sized by the plan of the workspace the record belongs to.
      const plan = await getThrottlePlan(ownerUserId, (evidence as { teamId?: string | null } | null)?.teamId ?? null);
      const limit = getTierLimit(plan);
      const rate = await enforceRateLimit({
        key: `ratelimit:evidence:complete:${plan}:${ownerUserId}`,
        max: limit.max,
        windowSec: limit.windowSec,
      });

      if (!rate.allowed) {
        // F-21 — audited without waiting on the chain lock; Retry-After from the
        // limiter's window reset (see the create route).
        void auditEvidenceAction(req, {
          userId: ownerUserId,
          action: "evidence.complete",
          outcome: "blocked",
          severity: "warning",
          resourceId: id,
          teamId: evidence.teamId,
          metadata: { reason: "rate_limit_exceeded", plan },
        }).catch(noteCustodyFailure);
        reply.header("Retry-After", String(Math.max(1, Math.ceil((rate.resetAtMs - Date.now()) / 1000))));
        return reply.code(429).send({ message: "Rate limit exceeded" });
      }

      // The ONE finalization output-policy boundary every capture path asks
      // (2026-09-29, audit D3). REPORT-004: it never refuses sealing — when the
      // output policy refuses the report or package, the record is sealed and
      // its first outputs are held (recorded on the record and in custody).
      const { evaluateFinalizationGovernance } = await import(
        "../services/governance/finalization-governance.service.js"
      );
      await evaluateFinalizationGovernance({
        evidenceId: id,
        actorUserId: ownerUserId,
        ip: req.ip,
        userAgent: req.headers["user-agent"] ?? null,
      });

      try {
        const result = await completeEvidence({
          evidenceId: id,
          ownerUserId,
          requestContext: {
            ip: req.ip,
            userAgent: readUserAgent(req),
            correlationId: req.id ?? null,
          },
          // F-04 — asked again under the record lock when the seal commits.
          recheckRecordPermission: "evidence.update_metadata",
        });

        // BILLING COMMERCIAL CORRECTNESS (2026-08-27) — THE DUPLICATE STORAGE
        // QUOTA AUTHORITY WAS DELETED HERE.
        //
        // This block ran `assertQuotaEntitlement(QUOTA_STORAGE_BYTES)` from
        // the packaging entitlement engine, whose unprovisioned default is
        // 1 GiB per calendar MONTH. The canonical authority is cumulative
        // capacity from `PLAN_CAPABILITIES.includedStorageBytes` plus active
        // storage add-ons — 500 GB on TEAM — enforced by
        // `assertWorkspaceStorageAvailable` on the same finalize path.
        //
        // A monthly byte budget and a cumulative capacity are not the same
        // quantity, so the two could never be reconciled; the stricter one
        // silently capped every shared workspace at 1 GiB a month regardless
        // of what it had bought. One authority now owns storage.

        // UC-ARCH-003 — the EVIDENCE_COMPLETED custody event, the reviewer
        // workflow and the evidence.complete tenant audit are written by the
        // canonical finalization authority (completeEvidence and its once-only
        // fan-out) for every channel. This route no longer writes its own copy.

        const refreshed = await prisma.evidence.findUnique({
          where: { id },
          select: SAFE_EVIDENCE_SELECT,
        });

        if (!refreshed) {
          return reply.code(404).send({ message: "Evidence not found" });
        }

        const storage = await getStorageProtectionSummary(
          refreshed.storageBucket,
          refreshed.storageKey,
          {
            storageRegion: refreshed.storageRegion,
            storageObjectLockMode: refreshed.storageObjectLockMode,
            storageObjectLockRetainUntilUtc:
              refreshed.storageObjectLockRetainUntilUtc,
            storageObjectLockLegalHoldStatus:
              refreshed.storageObjectLockLegalHoldStatus,
          }
        );
        
        const itemCount = await getEvidenceItemCount(id);

const parts = await prisma.evidencePart.findMany({
  where: { evidenceId: id },
  orderBy: { partIndex: "asc" },
  select: {
    id: true,
    partIndex: true,
    artifactClass: true,
    originalFileName: true,
    mimeType: true,
    sizeBytes: true,
    sha256: true,
    durationMs: true,
    storageBucket: true,
    storageKey: true,
    storageVersionId: true,
    privateRole: true,
    checklistStepId: true,
  },
});

const authenticatedContentAccessPolicy: PublicVerifyContentAccessPolicy =
  resolveEvidenceContentAccessPolicyForSurface({
    surface: "authenticated_verify",
  });

const content = await buildPublicEvidenceContent({
  accessPolicy: authenticatedContentAccessPolicy,
  labelSource: "OWNER_WORKSPACE",
  originalReleaseAllowed: await originalReleaseForViewer(id, ownerUserId, req),
  evidence: {
    id: refreshed.id,
    mimeType: refreshed.mimeType,
    sizeBytes: refreshed.sizeBytes,
    storageBucket: refreshed.storageBucket,
    storageKey: refreshed.storageKey,
    storageVersionId: refreshed.storageVersionId ?? null,
    fileSha256: refreshed.fileSha256,
    intakePlanJson: refreshed.intakePlanJson ?? null,
    originalFileName: refreshed.originalFileName ?? null,
    displayFileName: refreshed.displayFileName ?? null,
    recordedAt: refreshed.capturedAtUtc ?? refreshed.createdAt,
    acquisitionMode: refreshed.acquisitionMode ?? null,
  },
  parts,
});
// ET-CUS-07: original URLs in this response are an access fact.
await recordOriginalRelease({
  evidenceId: id,
  actorUserId: ownerUserId,
  channel: "completion",
  originalUrlsIssued: content.originalUrlsIssued,
  ip: req.ip,
  userAgent: req.headers["user-agent"],
});

const defaultPreviewItem =
  content.items.find((item) => item.previewable && item.viewUrl) ??
  content.items.find((item) => item.viewUrl) ??
  content.primaryItem ??
  null;

const display = buildEvidenceDisplayDescriptor({
  title:
    refreshed.title ??
    refreshed.displayFileName ??
    refreshed.originalFileName ??
    null,
  summary: content.summary,
  itemCount,
});
// Private label is separate from signed/report display snapshots.
const privateDisplayTitle = privateIntakeRecordTitle(refreshed) ?? display.displayTitle;

return reply.code(200).send({
  ...toJsonSafe(result),
  evidence: toJsonSafe({
    ...toSafeEvidence(refreshed),
    itemCount,
    display: { ...display, displayTitle: privateDisplayTitle },
    displayTitle: privateDisplayTitle,
    displaySubtitle: buildEvidenceSubtitle({
      itemCount,
      status: refreshed.status,
      createdAt: refreshed.createdAt,
    }),
    displayDescription: display.displayDescription,
    storage,
    contentAccessPolicy: authenticatedContentAccessPolicy,
    contentCompositionSummary: buildContentCompositionSummary(content.summary),
    primaryContentLabel: buildPrimaryContentLabel(
      content.summary.primaryKind
    ),
    defaultPreviewItemId: defaultPreviewItem?.id ?? null,
    contentSummary: content.summary,
    contentItems: content.items,
    // Wire contract D — user items vs technical parts.
    contentArtifacts: toPublicArtifactProjection(content.artifacts),
    primaryContentItem: content.primaryItem,
    previewPolicy: content.previewPolicy,
  }),
});
      } catch (err) {
        // PRO-C1-06 — the INSUFFICIENT_CREDITS arm that stood here had no
        // producer (the funding authority raises INSUFFICIENT_EVIDENCE_CREDITS);
        // expected refusals are classified by the final arm below instead.
        if (
          err instanceof Error &&
          err.message === "Cannot complete evidence without an uploaded file"
        ) {
          await auditEvidenceAction(req, {
            userId: ownerUserId,
            action: "evidence.complete",
            outcome: "failure",
            severity: "warning",
            resourceId: id,
            teamId: evidence.teamId,
            metadata: { reason: err.message },
          });
          return reply.code(400).send({ message: err.message });
        }

        if (
          err instanceof Error &&
          (err.message.startsWith("OBJECT_HEAD_FAILED:") ||
            err.message.startsWith("OBJECT_GET_FAILED:"))
        ) {
          await auditEvidenceAction(req, {
            userId: ownerUserId,
            action: "evidence.complete",
            outcome: "failure",
            severity: "warning",
            resourceId: id,
            teamId: evidence.teamId,
            metadata: { reason: "uploaded_object_not_found" },
          });
          return reply.code(404).send({ message: "Uploaded object not found" });
        }

                // Phase 30.7 — custody-safe finalize gate denial.
        // The gate refused finalization because a Phase 30
        // resumable upload session exists and isn't COMPLETED
        // with every part VERIFIED. Surface a bounded reason
        // code in the response envelope; the actual reason is
        // encoded as `UPLOAD_SESSION_GATE:<bounded_code>` in
        // err.message by completeEvidence.
        if (
          err instanceof Error &&
          err.message.startsWith("UPLOAD_SESSION_GATE:")
        ) {
          const reason = err.message.slice("UPLOAD_SESSION_GATE:".length);
          const statusCode =
            (err as Error & { statusCode?: number }).statusCode ?? 409;
          await auditEvidenceAction(req, {
            userId: ownerUserId,
            action: "evidence.complete",
            outcome: "blocked",
            severity: "warning",
            resourceId: id,
            teamId: evidence.teamId,
            metadata: { reason: `upload_session_gate:${reason}` },
          });
          return reply.code(statusCode).send({
            code: "FINALIZE_BLOCKED_BY_UPLOAD_SESSION",
            reason,
            message:
              "Evidence cannot be finalized until the resumable upload session is server-verified.",
          });
        }

        if (
          err instanceof Error &&
          "code" in err &&
          (err as Error & { code?: string }).code === "STORAGE_LIMIT_REACHED"
        ) {
          const lockedEvidence = await prisma.evidence.findUnique({
            where: { id },
            select: {
              teamId: true,
            },
          });

          const details =
            "details" in err
              ? ((err as Error & { details?: Record<string, unknown> }).details ?? {})
              : {};

          const payload = await buildStorageLimitPayload({
            ownerUserId,
            evidenceId: id,
            teamId: lockedEvidence?.teamId ?? null,
            req,
            reason: "complete_evidence_blocked",
            incomingBytes:
              typeof details?.incomingBytes === "string"
                ? details.incomingBytes
                : null,
          });

          await auditEvidenceAction(req, {
            userId: ownerUserId,
            action: "evidence.complete",
            outcome: "blocked",
            severity: "warning",
            resourceId: id,
            teamId: lockedEvidence?.teamId ?? evidence.teamId,
            metadata: {
              reason: "STORAGE_LIMIT_REACHED",
            },
          });

          return reply.code(409).send(payload);
        }

        // UC-ARCH-005 / UC-COM-001 — governed refusals of the finalization
        // authority: an intake record sealed outside its submission, or an
        // expired reservation. Expected denials, answered and audited as such.
        {
          const code = (err as { code?: unknown }).code;
          if (code === "INTAKE_SUBMISSION_REQUIRED" || code === "EVIDENCE_RESERVATION_EXPIRED" || code === "PART_DIGEST_MISMATCH") {
            await auditEvidenceAction(req, {
              userId: ownerUserId,
              action: "evidence.complete",
              outcome: "blocked",
              severity: "warning",
              resourceId: id,
              teamId: evidence.teamId,
              metadata: { reason: code },
            });
            return reply.code(409).send({
              code,
              message:
                code === "INTAKE_SUBMISSION_REQUIRED"
                  ? "This record is sealed only through its intake submission."
                  : code === "PART_DIGEST_MISMATCH"
                    ? "A stored file is not the file that was staged for it, so nothing was sealed. Remove that file, add it again and finish again."
                    : "This capture's reservation expired before it was finalized. Start the capture again.",
            });
          }
        }

        // INGEST-002 — an expected refusal: answered with its own code and audited
        // as blocked. It used to read as a critical fault and page someone.
        if (err instanceof Error && err.message === "EVIDENCE_TOO_LARGE") {
          // PRO-051 — the refused bytes can never become this record's evidence,
          // so they are removed now rather than left in storage, uncounted.
          const cleanup = await discardRefusedUploadObjects(id).catch((cleanupErr: unknown) => {
            req.log.warn({ err: cleanupErr, evidenceId: id }, "evidence.complete.refused_upload_cleanup_failed");
            return null;
          });
          await auditEvidenceAction(req, {
            userId: ownerUserId,
            action: "evidence.complete",
            outcome: "blocked",
            severity: "warning",
            resourceId: id,
            teamId: evidence.teamId,
            metadata: { reason: "EVIDENCE_TOO_LARGE", refusedObjectsRemoved: cleanup?.deletedVersions ?? 0 },
          });
          return reply.code(413).send({ code: "EVIDENCE_TOO_LARGE", details: { maxBytes: getUploadSizeLimits().maxUploadFileSizeBytes } });
        }

        // PRO-054 — a draft that left ACTIVE (archived) is refused before the seal,
        // with the part writer's answer; it used to be a 500 critical alert.
        if (err instanceof Error && err.message === "EVIDENCE_NOT_WRITABLE") {
          await auditEvidenceAction(req, {
            userId: ownerUserId,
            action: "evidence.complete",
            outcome: "blocked",
            severity: "warning",
            resourceId: id,
            teamId: evidence.teamId,
            metadata: { reason: "EVIDENCE_NOT_WRITABLE" },
          });
          return reply.code(409).send({
            code: "EVIDENCE_NOT_WRITABLE",
            message: "This record is no longer open for upload. Restore it before finishing the upload.",
          });
        }

        // PRO-C1-06 — THE AUDIT HAS TO AGREE WITH THE ANSWER, as on the create
        // route: an error that declares an expected denial (credits spent
        // elsewhere since admission, a missing checklist step, an integrity
        // refusal, a finalize race) is recorded as the blocked, warning outcome
        // it is and is not counted as a capture failure. Silence still means
        // UNEXPECTED: critical audit and the failure metric. The answer is the
        // central handler's either way.
        const expected = classifyReportability(err) !== "UNEXPECTED";
        await auditEvidenceAction(req, {
          userId: ownerUserId,
          action: "evidence.complete",
          outcome: expected ? "blocked" : "failure",
          severity: expected ? "warning" : "critical",
          resourceId: id,
          teamId: evidence.teamId,
          metadata: {
            reason: expected
              ? ((err as { code?: string }).code ?? "REQUEST_REFUSED")
              : err instanceof Error
                ? err.message
                : "unknown_error",
          },
        });

        // UC-LCH-002 — an unexpected completion failure counts against the record's channel
        // (web upload or mobile app). Best-effort: metrics never change the answer.
        if (!expected) {
          await prisma.evidence
            .findUnique({ where: { id }, select: { acquisitionMode: true } })
            .then((row) => bumpCaptureFailure(row?.acquisitionMode ?? null))
            .catch(() => undefined);
        }

        throw err;
      }
    }
  );

  /*
   * Side-effect-free artifact readiness endpoint.
   *
   * Purpose: lets Capture (and other clients) poll whether the post-finalization
   * artifacts (signed report, verification package) are ready WITHOUT generating
   * any audit, custody, view, or download events. The existing
   * /report/latest endpoint creates REPORT_DOWNLOADED + evidence.report_viewed,
   * which are intended for human report access — using it for polling falsifies
   * custody chain and reviewer audit history.
   *
   * Contract:
   *   GET /v1/evidence/:id/artifacts/status
   *   Auth: required (read access).
   *   Returns 200 with:
   *     { evidenceId, status, report: {...}, verificationPackage: {...} }
   *   Never creates CustodyEvent, ReviewerAuditEvent, or VerificationView rows.
   *   Does not increment counters or change Evidence state.
   */
  app.get(
    "/v1/evidence/:id/artifacts/status",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply) => {
      const ownerUserId = getAuthUserId(req);
      const id = z.string().uuid().parse((req.params as ParamsId).id);

      (req as FastifyRequest & { evidenceId?: string }).evidenceId = id;
      req.log = req.log.child({ evidenceId: id });

      let evidenceRecord: SelectedEvidence;
      try {
        evidenceRecord = await getEvidenceWithReadAccess(ownerUserId, id);
      } catch (err) {
        const statusCode =
          err instanceof Error && "statusCode" in err
            ? (err as Error & { statusCode?: number }).statusCode ?? 500
            : 500;
        // B4-F-310 (free-audit 0ea0): an unexpected failure goes to the central
        // handler (logged, bounded body); only a declared 4xx keeps its message.
        if (statusCode >= 500) throw err;
        const message = err instanceof Error ? err.message : "Unexpected error";
        return reply.code(statusCode).send(recordRefusalBody(err, message));
      }

      // Phase C #12: extracted to a bounded helper so route file shrinks
      // and the artifact-readiness logic can be tested independently.
      // Phase 32.5: pass evidenceTeamId so the helper can distinguish
      // "package pending generation" from "package not available
      // (personal workspace, no governance context)".
      // Phase 32.6.1: pass verificationPackageMetadata so the helper
      // can surface gate-denial state (blocked vs pending vs failed).
      // COMMERCIAL CLOSURE (2026-09-08): the RECORD's owner, so the helper can
      // resolve commercial eligibility from the effective plan AND this
      // record's own funding. Without it a Free record reported "pending"
      // forever and a credit-funded one reported "not included".
      const artifactStatus = await buildEvidenceArtifactStatus({
        callerUserId: ownerUserId,
        evidenceId: id,
        evidenceStatus: evidenceRecord.status as
          | prismaPkg.EvidenceStatus
          | null,
        evidenceTeamId: evidenceRecord.teamId ?? null,
        evidenceOwnerUserId: evidenceRecord.ownerUserId ?? null,
        evidenceVerificationPackageMetadata:
          evidenceRecord.verificationPackageMetadata ?? null,
      });

      // Phase 32.6 — bounded SRE counter for the side-effect-free
      // polling path. NOT bumped from the report/latest or
      // verification-package endpoints (those record real
      // download / custody events). Lets dashboards size the
      // polling load + the API->worker race window.
      try {
        const { bump } = await import("@proovra/shared-runtime/ops");
        bump("artifact_status_polled_total");
      } catch {
        /* metrics are best-effort */
      }

      return reply.code(200).send(artifactStatus);
    }
  );

  /**
   * POST /v1/evidence/:id/reports/regenerate — THE ONE endpoint for generating
   * and recovering a record's report and verification package.
   *
   * WHAT RUNS IS DECIDED BY THE SERVER, from the same facts the projection
   * shows (`requestOutputRecovery` → `resolveEvidenceOutputActions`):
   *
   *   (no intent) / GENERATE / RETRY / RECOVER
   *       Recover exactly what is missing or failed. A report without its
   *       package gets ONLY the package, built from the stored report after
   *       its hash is verified. A record with no report gets the pair. A
   *       retryable request is re-enqueued as itself. Nothing missing →
   *       NOTHING_TO_RECOVER; not possible now → 409 with a bounded reason.
   *   NEW_VERSION (legacy spelling: REGENERATE)
   *       An explicit new report/package pair. Requires the complete latest
   *       pair and a caller idempotency key (`Idempotency-Key` header or
   *       `clientRequestKey`); a repeat with the same key returns the first
   *       request (REPLAYED) and never creates a second version.
   *
   * AUTHORIZATION (D5): `evidence.generate_report` through the canonical record
   * access engine. A caller who can READ the record but lacks the permission
   * gets 403; anyone else gets the same 404 as a missing record. A denied call
   * creates no request, job, version or object.
   *
   * RESOURCE CONTROLS (D6): per-user and per-record rate limits (tighter for
   * new versions) and a per-workspace cap on live new-version requests. A
   * recovery never consumes an evidence credit; the worker only reads the
   * record's funding.
   *
   * Every accepted, blocked and denied request is audited as
   * `evidence.report.regenerate_requested`, with the derived operation.
   */
  app.post(
    "/v1/evidence/:id/reports/regenerate",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply) => {
      const userId = getAuthUserId(req);
      const id = z.string().uuid().parse((req.params as ParamsId).id);

      (req as FastifyRequest & { evidenceId?: string }).evidenceId = id;
      req.log = req.log.child({ evidenceId: id });

      const body = (req.body ?? {}) as {
        intent?: unknown;
        clientRequestKey?: unknown;
        reason?: unknown;
        output?: unknown;
        offerRevision?: unknown;
      };
      const intent = normalizeGenerationIntent(body.intent);
      // RGA-02 — the signed offer revision the confirmation was shown (opaque).
      const offerRevision =
        typeof body.offerRevision === "string" && body.offerRevision.trim()
          ? body.offerRevision.trim()
          : null;
      // The output whose control was used; anything else is ignored.
      const targetOutput =
        body.output === "report" || body.output === "verificationPackage" ? body.output : null;
      /*
       * AN UPDATED REPORT CARRIES A REASON (2026-09-29).
       *
       * A new report version is an exceptional, explicitly authorized issuance
       * that documents later facts. It is never a recovery and never a side
       * effect, and it records WHY it was issued — the reason is persisted on
       * the request, on the new report row (issue_reason) and in its
       * REPORT_GENERATED custody event. Bounded, single-line, no markup.
       */
      // RGA-03 — normalize + validate through the ONE shared authority, so the
      // server enforces exactly the bounds and normalization the clients apply.
      const updatedReportReason = normalizeNewVersionReason(body.reason);
      if (intent === "NEW_VERSION") {
        const reasonCheck = validateNewVersionReason(body.reason);
        if (!reasonCheck.ok) {
          return reply.code(400).send({
            code: "UPDATED_REPORT_REASON_REQUIRED",
            message: newVersionReasonError(reasonCheck.reason),
          });
        }
      }
      const headerKey = req.headers["idempotency-key"];
      const rawKey =
        typeof headerKey === "string"
          ? headerKey
          : typeof body.clientRequestKey === "string"
            ? body.clientRequestKey
            : "";
      const clientRequestKey = rawKey.trim() || null;
      if (clientRequestKey && !/^[A-Za-z0-9._:-]{8,80}$/.test(clientRequestKey)) {
        return reply.code(400).send({
          code: "IDEMPOTENCY_KEY_INVALID",
          message: "The idempotency key must be 8-80 letters, digits or . _ : -",
        });
      }
      // AUDIT D-03 — the missing-file recovery's key space is the server's: a
      // caller key may not occupy a recovery's identity.
      if (
        clientRequestKey &&
        (clientRequestKey.toLowerCase().startsWith(MISSING_OUTPUT_RECOVERY_KEY_PREFIX) ||
          // B7A-F-006 — the compromise replacement's key space is the server's too.
          clientRequestKey.toLowerCase().startsWith(SIGNING_KEY_COMPROMISE_REPLACEMENT_KEY_PREFIX))
      ) {
        return reply.code(400).send({
          code: "IDEMPOTENCY_KEY_INVALID",
          message: "This idempotency key prefix is reserved.",
        });
      }

      // ---- D5: 403 for a reader without the permission, 404 otherwise -----
      const access = await resolveEvidenceOperationAccess({
        userId,
        evidenceId: id,
        permission: "evidence.generate_report",
        // IDENT-019 — a quarantined session keeps reads; generating or
        // recovering a report / verification package is refused, before any
        // request, job, version or object.
        session: {
          req,
          action: targetOutput === "verificationPackage" ? "EXPORT_GENERATE_PACKAGE" : "EXPORT_GENERATE_REPORT",
        },
      });
      if (!access.allowed) {
        if (access.internalReason === "session_quarantined") {
          await auditEvidenceAction(req, {
            userId,
            action: "evidence.report.regenerate_requested",
            outcome: "blocked",
            resourceId: id,
            severity: "warning",
            metadata: { reason: "session_quarantined", requestedIntent: intent ?? null },
          });
          return reply.code(403).send({
            error: { code: "session_quarantined", message: "This session is quarantined; privileged actions blocked." },
          });
        }
        if (access.visibility === "FORBIDDEN") {
          await auditEvidenceAction(req, {
            userId,
            action: "evidence.report.regenerate_requested",
            outcome: "blocked",
            resourceId: id,
            severity: "warning",
            metadata: { reason: "permission_denied", requestedIntent: intent ?? null },
          });
          return reply.code(403).send({
            code: "GENERATION_NOT_PERMITTED",
            message:
              "You can view this record, but you do not have permission to generate or recover its report and verification package.",
          });
        }
        return reply.code(404).send({ message: "Evidence not found" });
      }
      const evidenceRecord = await prisma.evidence.findUnique({
        where: { id },
        select: { status: true, teamId: true, ownerUserId: true },
      });
      if (!evidenceRecord) return reply.code(404).send({ message: "Evidence not found" });

      // Phase A0 — integrity hard-gate. A record whose recomputed SHA-256
      // disagreed with the value stored at completion can never be promoted
      // into a report or package; the recovery is a new record.
      if (evidenceRecord.status === prismaPkg.EvidenceStatus.FAILED_HASH_MISMATCH) {
        await auditEvidenceAction(req, {
          userId,
          action: "evidence.report.regenerate_requested",
          outcome: "blocked",
          resourceId: id,
          severity: "warning",
          teamId: evidenceRecord.teamId ?? null,
          metadata: {
            reason: "integrity_failed",
            evidenceStatus: evidenceRecord.status,
            evidenceTeamId: evidenceRecord.teamId ?? null,
          },
        });
        return reply.code(409).send({
          code: "EVIDENCE_INTEGRITY_FAILED",
          message:
            "Report regeneration is not available for this record. The recomputed SHA-256 fingerprint did not match the value recorded at completion. Re-upload or recapture the source material as a new evidence record.",
        });
      }

      // ---- ET-SEC-14: the workspace output policy, as at first issuance ----
      // Review-before-report, report/package download switches and the
      // template overlay govern a regeneration too; a refusal creates no
      // request, job, version or object.
      const { evaluateOutputRegenerationGovernance } = await import(
        "../services/governance/finalization-governance.service.js"
      );
      const governance = await evaluateOutputRegenerationGovernance({
        evidenceId: id,
        actorUserId: userId,
      });
      if (!governance.allowed) {
        await auditEvidenceAction(req, {
          userId,
          action: "evidence.report.regenerate_requested",
          outcome: "blocked",
          resourceId: id,
          severity: "warning",
          teamId: evidenceRecord.teamId ?? null,
          metadata: {
            reason: "governance_policy",
            governedAction: governance.action,
            policyCode: governance.code,
            policyReason: governance.reason,
            requestedIntent: intent ?? null,
          },
        });
        return reply.code(governance.statusCode).send({
          code: governance.code,
          reason: governance.reason,
          message:
            governance.statusCode === 503
              ? "The workspace policy for this record could not be checked. Try again shortly."
              : "This workspace's policy does not allow generating this record's report or verification package now.",
        });
      }

      /*
       * B7A-F-006 — THE LINKED REPLACEMENT AFTER A SIGNING-KEY COMPROMISE.
       * Asked for explicitly by someone who may generate this record's outputs;
       * the reason (its latest package sealed by compromised material), the
       * signer check, the purpose and the idempotency key are all the server's
       * (`requestKeyCompromiseReplacement`). Not a customer new version: no
       * Free re-render rule, no new-version budget, nothing spent.
       */
      if (body.intent === "KEY_COMPROMISE_REPLACEMENT") {
        const replaced = await requestKeyCompromiseReplacement({ evidenceId: id, actorUserId: userId });
        await auditEvidenceAction(req, {
          userId,
          action: "evidence.report.regenerate_requested",
          outcome: replaced.ok ? "success" : "blocked",
          resourceId: id,
          severity: replaced.ok ? "info" : "warning",
          teamId: evidenceRecord.teamId ?? null,
          metadata: replaced.ok
            ? {
                operation: "KEY_COMPROMISE_REPLACEMENT",
                requestId: replaced.requestId,
                replayed: replaced.replayed,
                replacesReportVersion: replaced.replacesReportVersion,
              }
            : { operation: "KEY_COMPROMISE_REPLACEMENT", reason: replaced.code },
        });
        if (replaced.ok) {
          return reply.code(202).send({
            operation: "KEY_COMPROMISE_REPLACEMENT",
            requestId: replaced.requestId,
            outcome: replaced.replayed ? "REPLAYED" : replaced.outcome,
            replacesReportVersion: replaced.replacesReportVersion,
          });
        }
        // B7A-F-006 — literal bounded codes (the clients' error registry and its
        // coverage guard read them from this file).
        const refusal: Record<typeof replaced.code, { code: string; message: string }> = {
          not_found: { code: "KEY_COMPROMISE_REPLACEMENT_NOT_FOUND", message: "Evidence not found" },
          not_affected: {
            code: "KEY_COMPROMISE_REPLACEMENT_NOT_AFFECTED",
            message: "This record's outputs were not sealed by a withdrawn signing key, so there is nothing to replace.",
          },
          record_signature_not_replaceable: {
            code: "KEY_COMPROMISE_REPLACEMENT_RECORD_SIGNATURE_NOT_REPLACEABLE",
            message:
              "This record's own signature was made by the withdrawn key. A replacement cannot re-sign the record without changing its history, so none is issued; verification shows the signature as revoked.",
          },
          no_trustworthy_signer: {
            code: "KEY_COMPROMISE_REPLACEMENT_NO_TRUSTWORTHY_SIGNER",
            message: "A replacement cannot be issued until PROOVRA has a signing key that is not affected. Try again later.",
          },
          not_requested: {
            code: "KEY_COMPROMISE_REPLACEMENT_NOT_REQUESTED",
            message: "The replacement could not be requested now. Try again later.",
          },
          // RG-03 (PRO-W1-02) — another forced request for this record is running.
          other_request_active: {
            code: "KEY_COMPROMISE_REPLACEMENT_OTHER_REQUEST_ACTIVE",
            message:
              "Another report version for this record is being issued now. When it finishes, it is sealed with a current key; check this record again then.",
          },
          // RG-03 (PRO-W1-08) — the bounded attempts all ended without a replacement.
          replacement_attempts_exhausted: {
            code: "KEY_COMPROMISE_REPLACEMENT_ATTEMPTS_EXHAUSTED",
            message:
              "The replacement could not be issued after several attempts. Nothing was changed; contact PROOVRA support to complete it.",
          },
        };
        return reply.code(replaced.code === "not_found" ? 404 : 409).send({
          ...refusal[replaced.code],
          ...(replaced.code === "not_requested" && replaced.reason ? { reason: replaced.reason } : {}),
        });
      }

      // ---- D6: rate and concurrency limits --------------------------------
      const isNewVersion = intent === "NEW_VERSION";
      // A repeat after a lost response is answered from the first request and
      // must not be refused for spending the budget the first one used.
      const isReplay =
        isNewVersion && clientRequestKey
          ? (await prisma.reportGenerationRequest.findFirst({
              where: { evidenceId: id, clientRequestKey },
              select: { id: true },
            })) !== null
          : false;
      /*
       * FREE THREE-RECORD CONTRACT (owner decision 2026-10-14) — a FREE
       * record's report and package are included, and so is every update a
       * LATER MATERIAL VERIFICATION FACT requires (an RFC 3161 validation, OTS
       * anchoring, a newer custody or integrity fact). A new version with NO
       * such fact is a free re-render, and without this a FREE record could be
       * re-rendered indefinitely. The fact test is the canonical freshness
       * authority (deriveReportFreshness) the updated-report offer uses.
       * Recovery of a missing or failed output is never refused here.
       *
       * ORDER: a confirmation that carries an offer revision is first checked
       * for staleness (RGA-02 below) — a stale offer is the more specific
       * answer — and this rule runs after it; without a revision this rule
       * answers first, so the refusal names the real reason.
       */
      const refuseFreeRenderWithoutNewFacts = async (): Promise<boolean> => {
        const eligibility = await resolveEvidenceOutputEligibility({
          evidenceId: id,
          ownerUserId: evidenceRecord.ownerUserId,
          teamId: evidenceRecord.teamId ?? null,
        }).catch(() => null);
        if (eligibility && eligibility.plan === "FREE" && eligibility.funding !== "EVIDENCE_CREDIT") {
          const reportable = await loadReportableFacts(id);
          if (!reportable.freshness.hasNewerFacts) {
            await auditEvidenceAction(req, {
              userId,
              action: "evidence.report.regenerate_requested",
              outcome: "blocked",
              resourceId: id,
              teamId: evidenceRecord.teamId ?? null,
              metadata: { reason: "no_material_change", requestedIntent: intent ?? null },
            });
            reply.code(409).send({
              code: "NEW_VERSION_NO_MATERIAL_CHANGE",
              message:
                // B5B-F-401 (free audit 0ea0) — the only automatic producer is the
                // chain-verified (Bitcoin) version; every other fact makes an
                // updated version available for the person to request.
                "This record's report is already current. An updated version becomes available when a new verification fact is recorded; only an independent Bitcoin verification of its timestamp issues one automatically.",
            });
            return true;
          }
        }
        return false;
      };
      if (!isReplay && isNewVersion && !offerRevision && (await refuseFreeRenderWithoutNewFacts())) {
        return reply;
      }
      /*
       * RGA-02 — A STALE CONFIRMATION IS REFUSED BEFORE IT SPENDS ANYTHING.
       *
       * An updated report must carry the offer revision its confirmation showed;
       * any confirmation that carries one is checked. Checked here, before the
       * rate and concurrency budgets, so a person whose dialog went stale is not
       * charged an attempt for it — and checked AGAIN inside
       * requestOutputRecovery, immediately before the durable request is
       * created, so nothing that moves in between can slip through.
       */
      if (!isReplay && (isNewVersion || offerRevision)) {
        const preLoaded = (
          await loadEvidenceOutputFacts({
            evidenceIds: [id],
            callerUserId: userId,
            includeNewVersionEstimate: true,
            // The confirmation was signed over the Evidence-detail projection,
            // which resolves the supersession right; derive it identically.
            resolveSupersedeRight: true,
          })
        ).get(id);
        if (preLoaded) {
          let refusal: { required: boolean; changes: OutputOfferChangeCode[] } | null = null;
          if (!offerRevision) {
            refusal = { required: true, changes: ["OFFER_INVALID"] };
          } else {
            const reportable = await loadReportableFacts(id);
            const check = checkOutputOffer(
              offerRevision,
              buildOutputOfferBinding(preLoaded, reportable, userId),
            );
            if (!check.ok) refusal = { required: false, changes: check.changes };
          }
          if (refusal) {
            await auditEvidenceAction(req, {
              userId,
              action: "evidence.report.regenerate_requested",
              outcome: "blocked",
              resourceId: id,
              teamId: evidenceRecord.teamId ?? null,
              metadata: {
                reason: refusal.required ? "offer_required" : "offer_stale",
                offerChanges: refusal.changes,
                requestedIntent: intent ?? null,
              },
            });
            return reply.code(409).send(staleOfferBody(refusal));
          }
        }
      }
      if (!isReplay && isNewVersion && offerRevision && (await refuseFreeRenderWithoutNewFacts())) {
        return reply;
      }
      if (!isReplay) {
        const window = readPositiveIntEnv("ARTIFACT_GENERATION_RATE_WINDOW_SEC", 3600);
        const [perUser, perRecord] = await Promise.all([
          enforceRateLimit({
            key: `ratelimit:artifact-generation:${isNewVersion ? "new" : "recover"}:user:${userId}`,
            max: isNewVersion
              ? readPositiveIntEnv("NEW_VERSION_RATE_LIMIT_PER_USER", 10)
              : readPositiveIntEnv("ARTIFACT_RECOVERY_RATE_LIMIT_PER_USER", 60),
            windowSec: window,
          }),
          enforceRateLimit({
            key: `ratelimit:artifact-generation:${isNewVersion ? "new" : "recover"}:evidence:${id}`,
            max: isNewVersion
              ? readPositiveIntEnv("NEW_VERSION_RATE_LIMIT_PER_RECORD", 3)
              : readPositiveIntEnv("ARTIFACT_RECOVERY_RATE_LIMIT_PER_RECORD", 10),
            windowSec: window,
          }),
        ]);
        const limited = !perUser.allowed ? perUser : !perRecord.allowed ? perRecord : null;
        if (limited) {
          const retryAfterSec = Math.max(1, Math.ceil((limited.resetAtMs - Date.now()) / 1000));
          await auditEvidenceAction(req, {
            userId,
            action: "evidence.report.regenerate_requested",
            outcome: "blocked",
            resourceId: id,
            teamId: evidenceRecord.teamId ?? null,
            metadata: {
              reason: "rate_limited",
              bucket: !perUser.allowed ? "user" : "record",
              requestedIntent: intent ?? null,
            },
          });
          reply.header("Retry-After", String(retryAfterSec));
          return reply.code(429).send({
            code: "RATE_LIMITED",
            retryAfterSec,
            message: isNewVersion
              ? "Too many new versions were requested recently. Try again later."
              : "Too many generation requests were made recently. Try again later.",
          });
        }
        // The cap is per WORKSPACE by the canonical rule — the record's team,
        // or its owner's personal workspace for a Personal record stored with
        // team_id NULL — the same id the writer stamps on every request row.
        // Keyed on team_id alone, Personal records were never capped.
        const capWorkspaceId = isNewVersion
          ? await resolveEvidenceWorkspaceId(evidenceRecord, prisma)
          : null;
        if (isNewVersion && capWorkspaceId) {
          const live = await prisma.reportGenerationRequest.count({
            where: {
              teamId: capWorkspaceId,
              intent: "NEW_VERSION",
              state: { in: ["QUEUED", "PROCESSING"] },
            },
          });
          if (live >= readPositiveIntEnv("NEW_VERSION_MAX_CONCURRENT_PER_WORKSPACE", 10)) {
            await auditEvidenceAction(req, {
              userId,
              action: "evidence.report.regenerate_requested",
              outcome: "blocked",
              resourceId: id,
              teamId: capWorkspaceId,
              metadata: { reason: "concurrency_limited", liveNewVersions: live },
            });
            reply.header("Retry-After", "60");
            return reply.code(429).send({
              code: "CONCURRENCY_LIMITED",
              retryAfterSec: 60,
              message:
                "Several new versions are already being created in this workspace. Try again when they finish.",
            });
          }
        }
      }

      // ---- The decision and the work --------------------------------------
      let result: Awaited<ReturnType<typeof requestOutputRecovery>>;
      try {
        result = await requestOutputRecovery({
          evidenceId: id,
          actorUserId: userId,
          intent,
          clientRequestKey,
          purpose: isNewVersion ? "updated_report" : "operator_regenerate",
          targetOutput,
          regenerateReason: isNewVersion ? updatedReportReason : "recovery_requested",
          offerRevision,
          requireOffer: isNewVersion,
          // A retry over an exhausted TECHNICAL failure is the operator
          // supersession; the right is re-resolved from the caller here (and,
          // for a NEW_VERSION, only so the offer binding matches the one the
          // Evidence-detail projection signed).
          resolveSupersedeRight: true,
        });
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : "Failed to request generation.";
        await auditEvidenceAction(req, {
          userId,
          action: "evidence.report.regenerate_requested",
          outcome: "failure",
          resourceId: id,
          severity: "warning",
          teamId: evidenceRecord.teamId ?? null,
          metadata: { error: message.slice(0, 200) },
        });
        return reply.code(500).send({ message: "Failed to request generation." });
      }

      if (result.kind === "not_found") {
        return reply.code(404).send({ message: "Evidence not found" });
      }
      if (result.kind === "stale_offer") {
        await auditEvidenceAction(req, {
          userId,
          action: "evidence.report.regenerate_requested",
          outcome: "blocked",
          resourceId: id,
          teamId: evidenceRecord.teamId ?? null,
          metadata: {
            reason: result.required ? "offer_required" : "offer_stale",
            offerChanges: result.changes,
            requestedIntent: intent ?? null,
            stage: "pre_create",
          },
        });
        return reply
          .code(409)
          .send(staleOfferBody({ required: result.required === true, changes: result.changes }));
      }
      if (result.kind === "idempotency_key_required") {
        return reply.code(400).send({
          code: "IDEMPOTENCY_KEY_REQUIRED",
          message:
            "Creating a new version requires an idempotency key, so a repeated request cannot create a second version.",
        });
      }

      const accepted = result.kind === "accepted";
      await auditEvidenceAction(req, {
        userId,
        action: "evidence.report.regenerate_requested",
        outcome: accepted && result.outcome !== "NOT_INCLUDED" ? "success" : "blocked",
        resourceId: id,
        teamId: evidenceRecord.teamId ?? null,
        metadata: {
          generationOutcome: result.outcome,
          operation: result.kind === "accepted" ? result.operation : null,
          // The click started a fresh identity beside an exhausted technical
          // terminal (kept as history) — the operator supersession.
          supersededTechnicalTerminal: result.kind === "accepted" && result.outcome === "SUPERSEDED",
          reason: result.kind === "declined" ? (result.reason ?? null) : null,
          requestedIntent: intent ?? null,
          requestId: result.kind === "accepted" ? result.requestId : null,
          clientRequestKey: clientRequestKey ?? null,
          evidenceStatus: evidenceRecord.status ?? null,
          evidenceTeamId: evidenceRecord.teamId ?? null,
        },
      });

      if (result.kind === "declined") {
        const status = result.outcome === "NOTHING_TO_RECOVER" ? 200 : 409;
        return reply.code(status).send({
          evidenceId: id,
          enqueued: false,
          // A client reads a declined request by this code and shows `message`.
          ...(status === 409 ? { code: "OUTPUT_ACTION_UNAVAILABLE" } : {}),
          outcome: result.outcome,
          reason: result.reason,
          // The bounded reason, where a client reads structured fields (RGA-01).
          details: { reason: result.reason, outcome: result.outcome },
          message:
            (result.reason && OUTPUT_REASON_MESSAGE[result.reason]) ||
            GENERATION_OUTCOME_MESSAGE[result.outcome],
        });
      }

      return reply.code(202).send({
        evidenceId: id,
        enqueued: result.enqueued,
        outcome: result.outcome,
        operation: result.operation,
        requestId: result.requestId,
        reason: null,
        message:
          result.outcome === "ENQUEUED" || result.outcome === "SUPERSEDED"
            ? OPERATION_ACCEPTED_MESSAGE[result.operation]
            : GENERATION_OUTCOME_MESSAGE[result.outcome],
      });
    }
  );

  app.get(
    "/v1/evidence/:id/report/latest",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply) => {
      const ownerUserId = getAuthUserId(req);
      const id = z.string().uuid().parse((req.params as ParamsId).id);

      (req as FastifyRequest & { evidenceId?: string }).evidenceId = id;
      req.log = req.log.child({ evidenceId: id });

      // Phase O1.5A — bounded evidence.report.latest span.
      await withProovraSpan(
        PROOVRA_SPAN_NAMES.EVIDENCE_REPORT_LATEST,
        {
          "proovra.evidence_id": id,
          "proovra.operation": "evidence_report_latest",
        },
        () => undefined,
      );

      try {
        await getEvidenceWithReadAccess(ownerUserId, id);
      } catch (err) {
        const statusCode =
          err instanceof Error && "statusCode" in err
            ? (err as Error & { statusCode?: number }).statusCode ?? 500
            : 500;
        // B4-F-310 (free-audit 0ea0): an unexpected failure goes to the central
        // handler (logged, bounded body); only a declared 4xx keeps its message.
        if (statusCode >= 500) throw err;
        const message = err instanceof Error ? err.message : "Unexpected error";
        return reply.code(statusCode).send(recordRefusalBody(err, message));
      }

      // Phase 9.5 / Phase 12 Point 4 — THE shared download gate (workspace
      // policy, template overlay, export eligibility), fail-closed. The inline
      // copy it was extracted from skipped every rule for a record with no
      // workspace row (2026-09-29, audit M2); the gate does not.
      const reportGate = await assertArtifactDownloadAllowed(req, reply, {
        evidenceId: id,
        actorUserId: ownerUserId,
        kind: "report",
      });
      if (!reportGate.allowed) return reportGate.reply;
      const reportDownloadTeamId: string | null = reportGate.teamId;

      const latest = await prisma.report.findFirst({
        where: { evidenceId: id },
        orderBy: { version: "desc" },
        select: {
          version: true,
          trustDecisionSnapshot: true,
          storageBucket: true,
          storageKey: true,
          s3VersionId: true,
          storageRegion: true,
          displayTitleSnapshot: true,
displayDescriptionSnapshot: true,
contentStructureSnapshot: true,
itemCountSnapshot: true,
primaryContentKindSnapshot: true,
contentSummarySnapshot: true,
primaryContentLabelSnapshot: true,
contentAccessPolicySnapshot: true,
previewPolicySnapshot: true,
reviewGuidanceSnapshot: true,
limitationsSnapshot: true,
          storageObjectLockMode: true,
          storageObjectLockRetainUntilUtc: true,
          storageObjectLockLegalHoldStatus: true,
          generatedAtUtc: true,
          verificationStatusSnapshot: true,
          identityLevelSnapshot: true,
          submittedByEmailSnapshot: true,
          submittedByAuthProviderSnapshot: true,
          captureMethodSnapshot: true,
          acquisitionModeSnapshot: true,
          reviewerSummaryVersion: true,
          verificationPackageVersion: true,
        },
      });

      if (!latest) {
        return reply.code(404).send({ message: "Report not found" });
      }

      {
        const refused = await guardStoredArtifact(req, reply, {
          evidenceId: id,
          actorUserId: ownerUserId,
          bucket: latest.storageBucket,
          key: latest.storageKey,
          versionId: latest.s3VersionId ?? null,
          missingCode: "report_artifact_missing",
          missingMessage: "The stored report record exists, but its file is unavailable.",
        });
        if (refused) return refused;
      }

      await recordDownloadAuthorized({
        evidenceId: id,
        actorUserId: ownerUserId,
        artifact: "report",
        detail: { reportVersion: latest.version },
        ip: req.ip,
        userAgent: req.headers["user-agent"],
      });

      await auditEvidenceAction(req, {
        userId: ownerUserId,
        action: "evidence.report_viewed",
        outcome: "success",
        resourceId: id,
        teamId: reportDownloadTeamId,
        metadata: {
          reportVersion: latest.version,
        },
      });

      // Phase 5 (Enterprise Governance) — evidence-defensibility audit.
      // Record the report DOWNLOAD as a distinct, queryable admin audit
      // action (separate from the "report_viewed" access event above and
      // the REPORT_DOWNLOADED custody event). Best-effort / fail-safe:
      // a read audit's write failure is noted, not fatal (SEC-13), so it
      // never breaks the download. NO signed URL / key material recorded.
      await auditEvidenceAction(req, {
        userId: ownerUserId,
        action: "evidence.report.downloaded",
        outcome: "success",
        resourceId: id,
        teamId: reportDownloadTeamId,
        metadata: {
          reportVersion: latest.version,
          ...(reportDownloadTeamId ? { teamId: reportDownloadTeamId } : {}),
        },
      });

      const url = await presignGetObject({
        bucket: latest.storageBucket,
        key: latest.storageKey,
        // The exact recorded version; legacy rows (no id) read latest-at-key.
        versionId: latest.s3VersionId ?? null,
        expiresInSeconds: 600,
      });

      const storage = await getStorageProtectionSummary(
        latest.storageBucket,
        latest.storageKey,
        {
          storageRegion: latest.storageRegion,
          storageObjectLockMode: latest.storageObjectLockMode,
          storageObjectLockRetainUntilUtc:
            latest.storageObjectLockRetainUntilUtc,
          storageObjectLockLegalHoldStatus:
            latest.storageObjectLockLegalHoldStatus,
        }
      );

      noStorePresignedResponse(reply);
      return reply.code(200).send({
        evidenceId: id,
        version: latest.version,
        url,
        generatedAtUtc: latest.generatedAtUtc.toISOString(),
        reviewerSnapshot: {
          displayTitle: latest.displayTitleSnapshot ?? null,
          trustDecision: toJsonSafe(normalizeTrustDecisionSnapshot(latest.trustDecisionSnapshot)),
          displayDescription: latest.displayDescriptionSnapshot ?? null,
          contentStructure: latest.contentStructureSnapshot ?? null,
          itemCount: latest.itemCountSnapshot ?? null,
          primaryContentKind: latest.primaryContentKindSnapshot ?? null,
          primaryContentLabel: latest.primaryContentLabelSnapshot ?? null,
contentSummary: toJsonSafe(latest.contentSummarySnapshot ?? null),
contentAccessPolicy: toJsonSafe(latest.contentAccessPolicySnapshot ?? null),
previewPolicy: toJsonSafe(latest.previewPolicySnapshot ?? null),
reviewGuidance: toJsonSafe(latest.reviewGuidanceSnapshot ?? null),
legalLimitations: toJsonSafe(latest.limitationsSnapshot ?? null),
        },
                storage,
        snapshots: {
          verificationStatus: latest.verificationStatusSnapshot ?? null,
          verificationStatusLabel: mapVerificationStatusLabel(
            latest.verificationStatusSnapshot
          ),
          identityLevel: latest.identityLevelSnapshot ?? null,
          identityLevelLabel: mapIdentityLevelLabel(
            latest.identityLevelSnapshot
          ),
          submittedByEmail: latest.submittedByEmailSnapshot ?? null,
          submittedByAuthProvider: latest.submittedByAuthProviderSnapshot ?? null,
          submittedByAuthProviderLabel: mapAuthProviderLabel(
            latest.submittedByAuthProviderSnapshot
          ),
          captureMethod: latest.captureMethodSnapshot ?? null,
          // The report's OWN acquisition snapshot; a report generated before
          // UC-0 has none and reads "Not recorded" (never re-derived from
          // today's record).
          acquisitionMode: resolveEvidenceAcquisition({
            acquisitionMode: latest.acquisitionModeSnapshot,
          }).mode,
          captureMethodLabel: mapAcquisitionLabel({
            acquisitionMode: latest.acquisitionModeSnapshot,
          }),
          reviewerSummaryVersion: latest.reviewerSummaryVersion ?? null,
          verificationPackageVersion: latest.verificationPackageVersion ?? null,
        },
      });
    }
  );


  /**
   * ===========================================================================
   * RELIABILITY CLOSURE (2026-09-09) — HISTORICAL VERSION DOWNLOADS.
   * ===========================================================================
   * The product retains every version, lists them (`v1`, `v2`, …) on Evidence
   * Detail, marks one "Latest" and one "Immutable recorded", stores each under
   * its own Object-Locked key, and told the operator in the regeneration
   * confirmation that "previous versions are retained and remain downloadable".
   *
   * The first half of that sentence was true and the second was not. Both
   * download endpoints were hard-coded to `orderBy: { version: "desc" }`, and no
   * route anywhere accepted a version — so a listed v1 beside a current v2 was
   * unreachable through the product. A version list with no way to open its
   * entries is a promise the API could not keep.
   *
   * THE AUTHORIZATION IS NOT RE-IMPLEMENTED. These two routes call the SAME
   * gate function the `/latest` routes call, which is the only way to make
   * "no weaker than latest" a fact rather than an intention: read access,
   * tenant containment (a cross-tenant record is a 404 indistinguishable from
   * a missing one), the sensitive-action permission, the workflow-template
   * export overlay, export eligibility — legal hold and lifecycle included —
   * and, for packages, the verification publish gate.
   *
   * WHAT THEY DELIBERATELY DO NOT DO. They do not bypass the legal-hold export
   * policy: a held record's history is exactly as unreachable as its latest
   * version, which is the existing product decision and is not this closure's
   * to change. They expose no storage key. They accept only a positive integer,
   * and a version that does not exist answers 404 in the same shape as a record
   * that does not exist, so neither can be used to enumerate the other.
   */
  const VersionParamSchema = z.object({
    id: z.string().uuid(),
    version: z
      .string()
      .regex(/^[1-9][0-9]{0,6}$/, "version must be a positive integer"),
  });

  app.get(
    "/v1/evidence/:id/reports/:version",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply) => {
      const ownerUserId = getAuthUserId(req);
      const parsed = VersionParamSchema.safeParse(req.params);
      if (!parsed.success) {
        // Same shape as "no such version". A malformed version must not be
        // distinguishable from an absent one.
        return reply.code(404).send({ message: "Report not found" });
      }
      const { id } = parsed.data;
      const version = Number.parseInt(parsed.data.version, 10);

      (req as FastifyRequest & { evidenceId?: string }).evidenceId = id;
      req.log = req.log.child({ evidenceId: id });

      const gate = await assertArtifactDownloadAllowed(req, reply, {
        evidenceId: id,
        actorUserId: ownerUserId,
        kind: "report",
      });
      if (!gate.allowed) return gate.reply;

      const row = await prisma.report.findFirst({
        where: { evidenceId: id, version },
        select: {
          version: true,
          storageBucket: true,
          storageKey: true,
          s3VersionId: true,
          storageRegion: true,
          storageObjectLockMode: true,
          storageObjectLockRetainUntilUtc: true,
          storageObjectLockLegalHoldStatus: true,
          generatedAtUtc: true,
        },
      });
      if (!row) return reply.code(404).send({ message: "Report not found" });

      {
        const refused = await guardStoredArtifact(req, reply, {
          evidenceId: id,
          actorUserId: ownerUserId,
          bucket: row.storageBucket,
          key: row.storageKey,
          versionId: row.s3VersionId ?? null,
          missingCode: "report_artifact_missing",
          missingMessage: "The stored report version exists, but its file is unavailable.",
        });
        if (refused) return refused;
      }

      await recordDownloadAuthorized({
        evidenceId: id,
        actorUserId: ownerUserId,
        artifact: "report",
        detail: { reportVersion: row.version, historicalVersion: true },
        ip: req.ip,
        userAgent: req.headers["user-agent"],
      });

      await auditEvidenceAction(req, {
        userId: ownerUserId,
        action: "evidence.report.downloaded",
        outcome: "success",
        resourceId: id,
        teamId: gate.teamId,
        metadata: { reportVersion: row.version, historicalVersion: true },
      });

      const url = await presignGetObject({
        bucket: row.storageBucket,
        key: row.storageKey,
        // The exact recorded version; legacy rows (no id) read latest-at-key.
        versionId: row.s3VersionId ?? null,
        expiresInSeconds: 600,
      });

      const latest = await prisma.report.findFirst({
        where: { evidenceId: id },
        orderBy: { version: "desc" },
        select: { version: true },
      });

      noStorePresignedResponse(reply);
      return reply.code(200).send({
        evidenceId: id,
        version: row.version,
        // Stated rather than inferred: a client holding an older version should
        // not have to compare numbers to learn it is looking at history.
        isLatest: latest?.version === row.version,
        latestVersion: latest?.version ?? row.version,
        url,
        generatedAtUtc: row.generatedAtUtc.toISOString(),
        storage: await getStorageProtectionSummary(
          row.storageBucket,
          row.storageKey,
          {
            storageRegion: row.storageRegion,
            storageObjectLockMode: row.storageObjectLockMode,
            storageObjectLockRetainUntilUtc: row.storageObjectLockRetainUntilUtc,
            storageObjectLockLegalHoldStatus:
              row.storageObjectLockLegalHoldStatus,
          },
        ),
      });
    },
  );

  app.get(
    "/v1/evidence/:id/verification-packages/:version",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply) => {
      const ownerUserId = getAuthUserId(req);
      const parsed = VersionParamSchema.safeParse(req.params);
      if (!parsed.success) {
        return reply
          .code(404)
          .send({ message: "Verification package not found" });
      }
      const { id } = parsed.data;
      const version = Number.parseInt(parsed.data.version, 10);

      (req as FastifyRequest & { evidenceId?: string }).evidenceId = id;
      req.log = req.log.child({ evidenceId: id });

      const gate = await assertArtifactDownloadAllowed(req, reply, {
        evidenceId: id,
        actorUserId: ownerUserId,
        kind: "package",
      });
      if (!gate.allowed) return gate.reply;

      const row = await prisma.verificationPackage.findFirst({
        where: primaryPublishedPackageWhere({ evidenceId: id, version }),
        select: {
          id: true,
          disclosureProfile: true,
          version: true,
          storageBucket: true,
          storageKey: true,
          s3VersionId: true,
          storageRegion: true,
          storageObjectLockMode: true,
          storageObjectLockRetainUntilUtc: true,
          storageObjectLockLegalHoldStatus: true,
          generatedAtUtc: true,
          packageType: true,
          reportVersion: true,
        },
      }).then((row) => (row ? asPublishedPackage(row) : null));
      if (!row) {
        return reply
          .code(404)
          .send({ message: "Verification package not found" });
      }

      {
        const refused = await guardStoredArtifact(req, reply, {
          evidenceId: id,
          actorUserId: ownerUserId,
          bucket: row.storageBucket,
          key: row.storageKey,
          versionId: row.s3VersionId ?? null,
          missingCode: "verification_package_artifact_missing",
          missingMessage: "The stored verification package version exists, but its file is unavailable.",
        });
        if (refused) return refused;
      }

      await recordDownloadAuthorized({
        evidenceId: id,
        actorUserId: ownerUserId,
        artifact: "verification_package",
        detail: { version: row.version, historicalVersion: true, packageId: row.id, disclosureProfile: row.disclosureProfile ?? "LEGACY" },
        ip: req.ip,
        userAgent: req.headers["user-agent"],
      });

      await auditEvidenceAction(req, {
        userId: ownerUserId,
        action: "evidence.verification_package.downloaded",
        outcome: "success",
        resourceId: id,
        teamId: gate.teamId,
        metadata: { version: row.version, historicalVersion: true, packageId: row.id, disclosureProfile: row.disclosureProfile ?? "LEGACY" },
      });

      const url = await presignGetObject({
        bucket: row.storageBucket,
        key: row.storageKey,
        // The exact recorded version; legacy rows (no id) read latest-at-key.
        versionId: row.s3VersionId ?? null,
        expiresInSeconds: 600,
        ...packageDownloadResponseHeaders(id, row.version),
      });

      /*
       * "LATEST" MEANS THE PACKAGE FOR THE LATEST REPORT (2026-09-29).
       *
       * This compared against the newest PACKAGE, so with report v7 and only
       * package v2, package v2 answered `isLatest: true` — while it certifies
       * report v2. A package is the latest only when it is paired with the
       * latest report; every package states the report version it certifies.
       */
      const latestReportForPairing = await prisma.report.findFirst({
        where: { evidenceId: id },
        orderBy: { version: "desc" },
        select: { version: true },
      });
      const certifiesReportVersion =
        row.reportVersion ?? row.version;

      noStorePresignedResponse(reply);
      return reply.code(200).send({
        evidenceId: id,
        packageId: row.id,
        // NULL on the row = issued before disclosure profiles (complete content).
        disclosureProfile: row.disclosureProfile ?? "LEGACY",
        version: row.version,
        certifiesReportVersion,
        latestReportVersion: latestReportForPairing?.version ?? null,
        isLatest:
          latestReportForPairing != null &&
          certifiesReportVersion === latestReportForPairing.version,
        latestVersion: latestReportForPairing?.version ?? row.version,
        packageType: row.packageType ?? null,
        url,
        generatedAtUtc: row.generatedAtUtc.toISOString(),
        storage: await getStorageProtectionSummary(
          row.storageBucket,
          row.storageKey,
          {
            storageRegion: row.storageRegion,
            storageObjectLockMode: row.storageObjectLockMode,
            storageObjectLockRetainUntilUtc: row.storageObjectLockRetainUntilUtc,
            storageObjectLockLegalHoldStatus:
              row.storageObjectLockLegalHoldStatus,
          },
        ),
      });
    },
  );

  /*
   * THE EXTERNAL DISCLOSURE PACKAGE of one report version (2026-10-07): the
   * companion the worker issued with the FULL_FORENSIC package, from the same
   * facts and the same signer, without original bytes, the report or
   * identifiers. Gated as "package_external" (the package capability, the
   * workspace's package-download policy, the verification policy and export
   * eligibility — not the original-file capability, because it carries no
   * original bytes). Every download is a custody event and an audit record.
   * A version issued before profiles has none (409, with the reason).
   */
  app.get(
    "/v1/evidence/:id/verification-packages/:version/external-disclosure",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply) => {
      const actorUserId = getAuthUserId(req);
      const parsed = VersionParamSchema.safeParse(req.params);
      if (!parsed.success) {
        return reply.code(404).send({ message: "Verification package not found" });
      }
      const { id } = parsed.data;
      const version = Number.parseInt(parsed.data.version, 10);
      (req as FastifyRequest & { evidenceId?: string }).evidenceId = id;

      const gate = await assertArtifactDownloadAllowed(req, reply, {
        evidenceId: id,
        actorUserId,
        kind: "package_external",
      });
      if (!gate.allowed) return gate.reply;

      // THE external disclosure package of this version: its own published row.
      const found = await prisma.verificationPackage.findFirst({
        where: publishedProfilePackageWhere("EXTERNAL_DISCLOSURE", { evidenceId: id, version }),
        select: {
          id: true,
          version: true,
          reportVersion: true,
          storageBucket: true,
          storageKey: true,
          s3VersionId: true,
          packageSha256: true,
          generatedAtUtc: true,
        },
      }).then((row) => (row ? asPublishedPackage(row) : null));
      if (!found) {
        const primary = await prisma.verificationPackage.findFirst({
          where: primaryPublishedPackageWhere({ evidenceId: id, version }),
          select: { id: true },
        });
        if (!primary) {
          return reply.code(404).send({ message: "Verification package not found" });
        }
        return reply.code(409).send({
          code: "EXTERNAL_DISCLOSURE_NOT_ISSUED",
          message:
            "This package version was issued before external disclosure packages existed. Generate an updated report to issue one.",
        });
      }
      const row = found;
      // The full package of the same version and issuance it projects.
      const source = await prisma.verificationPackage.findFirst({
        where: publishedProfilePackageWhere("FULL_FORENSIC", { evidenceId: id, version }),
        select: { id: true },
      });
      {
        const refused = await guardStoredArtifact(req, reply, {
          evidenceId: id,
          actorUserId,
          bucket: row.storageBucket,
          key: row.storageKey,
          versionId: row.s3VersionId ?? null,
          missingCode: "verification_package_artifact_missing",
          missingMessage: "The external disclosure package exists, but its file is unavailable.",
        });
        if (refused) return refused;
      }

      await recordDownloadAuthorized({
        evidenceId: id,
        actorUserId,
        artifact: "verification_package",
        detail: { version: row.version, packageId: row.id, disclosureProfile: "EXTERNAL_DISCLOSURE" },
        ip: req.ip,
        userAgent: req.headers["user-agent"],
      });
      await auditEvidenceAction(req, {
        userId: actorUserId,
        action: "evidence.verification_package.downloaded",
        outcome: "success",
        resourceId: id,
        teamId: gate.teamId,
        metadata: { version: row.version, packageId: row.id, disclosureProfile: "EXTERNAL_DISCLOSURE" },
      });

      const url = await presignGetObject({
        bucket: row.storageBucket,
        key: row.storageKey,
        versionId: row.s3VersionId,
        expiresInSeconds: 600,
        ...packageDownloadResponseHeaders(id, row.version, true),
      });
      noStorePresignedResponse(reply);
      return reply.code(200).send({
        evidenceId: id,
        packageId: row.id,
        sourceFullPackageId: source?.id ?? null,
        disclosureProfile: "EXTERNAL_DISCLOSURE",
        version: row.version,
        certifiesReportVersion: row.reportVersion ?? row.version,
        packageSha256: row.packageSha256 ?? null,
        url,
      });
    },
  );

  app.post(
    "/v1/evidence/:id/office-preview",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply) => {
      reply.header("Cache-Control","private, no-store");
      const unavailable = (reason:string) => {
        req.log.warn({reason}, "office.preview.unavailable");
        if (reason === "busy") reply.header("Retry-After","5");
        return reply.code(503).send({code:"OFFICE_PREVIEW_UNAVAILABLE"});
      };
      if (process.env.PROOVRA_OFFICE_PREVIEW !== "1") return unavailable("disabled");
      const id=z.string().uuid().parse((req.params as ParamsId).id);
      const input=z.object({itemId:z.string().uuid()}).strict().safeParse(req.body);
      if (!input.success) return reply.code(400).send({code:"INVALID_PREVIEW_REQUEST"});
      const actorUserId=getAuthUserId(req);
      const gate=await assertArtifactDownloadAllowed(req,reply,{evidenceId:id,actorUserId,kind:"original"});
      if (!gate.allowed) return gate.reply;
      const policy=resolveEvidenceContentAccessPolicyForSurface({surface:"authenticated_verify"});
      if (!policy.allowContentView || !policy.allowDownload) return reply.code(403).send({code:"PREVIEW_DENIED"});
      const evidence=await getEvidenceWithReadAccess(actorUserId,id);
      const parts=await prisma.evidencePart.findMany({
        where:{evidenceId:id},select:{id:true,artifactClass:true,mimeType:true,originalFileName:true,
          storageBucket:true,storageKey:true,storageVersionId:true,sizeBytes:true,sha256:true}
      });
      const part=parts.find(p=>p.id===input.data.itemId && p.artifactClass==="ORIGINAL");
      if (!part && (parts.length || input.data.itemId!==id)) return reply.code(404).send({code:"PREVIEW_ITEM_NOT_FOUND"});
      const bucket=part ? part.storageBucket : evidence.storageBucket;
      const key=part ? part.storageKey : evidence.storageKey;
      const same=key===evidence.storageKey && bucket===evidence.storageBucket;
      const versionId=part?.storageVersionId ?? (same ? evidence.storageVersionId : null);
      const digest=(part?.sha256 ?? (same ? evidence.fileSha256 : null))?.toLowerCase();
      const format=officePreviewFormat(part?.mimeType ?? (same ? evidence.mimeType : null),
        part?.originalFileName ?? (same ? evidence.originalFileName : null));
      if (!bucket || !key || !digest || !format) return unavailable("metadata");
      let failure = "converter";
      const pdf=await officePreview({
        onFailure: reason => { failure = reason; },
        format,digest,size:Number(part?.sizeBytes ?? (same ? evidence.sizeBytes : null)),
        storageUrl:()=>presignGetObject({bucket,key,versionId:versionId ?? null,expiresInSeconds:90,
          responseContentDisposition:"attachment",responseContentType:"application/octet-stream"})
      });
      if (!pdf) return unavailable(failure);
      const finalGate=await assertArtifactDownloadAllowed(req,reply,{evidenceId:id,actorUserId,kind:"original"});
      if (!finalGate.allowed) return finalGate.reply;
      req.log.info({evidenceId:id,itemId:input.data.itemId,actorUserId},"office.preview.generated");
      return reply.send({sourceSha256:digest,pdf:pdf.toString("base64")});
    },
  );

  app.get(
    "/v1/evidence/:id/original",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply) => {
      const ownerUserId = getAuthUserId(req);
      const id = z.string().uuid().parse((req.params as ParamsId).id);

      (req as FastifyRequest & { evidenceId?: string }).evidenceId = id;
      req.log = req.log.child({ evidenceId: id });

      let evidence: SelectedEvidence;
      try {
        evidence = await getEvidenceWithReadAccess(ownerUserId, id);
      } catch (err) {
        const statusCode =
          err instanceof Error && "statusCode" in err
            ? (err as Error & { statusCode?: number }).statusCode ?? 500
            : 500;
        // B4-F-310 (free-audit 0ea0): an unexpected failure goes to the central
        // handler (logged, bounded body); only a declared 4xx keeps its message.
        if (statusCode >= 500) throw err;
        const message = err instanceof Error ? err.message : "Unexpected error";
        return reply.code(statusCode).send(recordRefusalBody(err, message));
      }

      if (!evidence.storageBucket || !evidence.storageKey) {
        return reply.code(404).send({ message: "Original file not found" });
      }

      // Phase 10 — original-download governance gate, now THE shared gate
      // (2026-09-29, audit M2): workspace policy AND export eligibility (legal
      // hold, lifecycle, destruction review), and for a record with no
      // workspace row the Personal-owner rule instead of "allowed".
      const originalGate = await assertArtifactDownloadAllowed(req, reply, {
        evidenceId: id,
        actorUserId: ownerUserId,
        kind: "original",
      });
      if (!originalGate.allowed) return originalGate.reply;

      // 2026-10-29 (wire contract D) — WHICH stored file is "the original".
      // `evidence.storageKey` is part 0: for a record stored as several
      // ORIGINAL files (a segmented screen recording, a multi-file upload) it
      // is ONE fragment, and handing it out under its own name read as the
      // complete original. Such a record has no single original file: the
      // caller lists the parts (GET /v1/evidence/:id/parts, the same gate) and
      // nothing is released here — so no download is recorded either. A
      // record with ONE original (a single-file recording beside its capture
      // record) releases exactly that part.
      const originalParts = await prisma.evidencePart.findMany({
        where: { evidenceId: id, artifactClass: "ORIGINAL" },
        orderBy: { partIndex: "asc" },
        select: {
          partIndex: true,
          storageBucket: true,
          storageKey: true,
          storageVersionId: true,
          originalFileName: true,
          mimeType: true,
          sizeBytes: true,
        },
      });
      if (originalParts.length > 1) {
        const storedPartCount = await prisma.evidencePart.count({ where: { evidenceId: id } });
        return reply.code(409).send({
          code: "ORIGINAL_IS_MULTIPART",
          message:
            "This record's original is stored as several files. Download the original files from the parts listing; no single file is the complete original.",
          evidenceId: id,
          originalPartCount: originalParts.length,
          technicalPartCount: storedPartCount,
          partsUrl: `/v1/evidence/${id}/parts`,
        });
      }
      const originalPart = originalParts[0] ?? null;
      const releaseBucket = originalPart?.storageBucket ?? evidence.storageBucket;
      const releaseKey = originalPart?.storageKey ?? evidence.storageKey;
      // (2026-09-29, D14) The signed version, when recorded — never whatever a
      // later write left latest at the key. The part's own, or the record's
      // when the part IS the record's primary object.
      const releaseVersionId =
        originalPart?.storageVersionId ??
        (releaseBucket === evidence.storageBucket && releaseKey === evidence.storageKey
          ? (evidence.storageVersionId ?? null)
          : null);
      const releaseMimeType = originalPart?.mimeType ?? evidence.mimeType ?? null;
      const releaseSizeBytes = originalPart?.sizeBytes ?? evidence.sizeBytes ?? null;
      const releaseFileName =
        [originalPart?.originalFileName, evidence.originalFileName, evidence.displayFileName]
          .map((v) => (typeof v === "string" ? v.trim() : ""))
          .find((v) => v.length > 0) ??
        resolveOriginalAssetDisplayName({
          originalFileName: null,
          storageKey: releaseKey,
          mimeType: releaseMimeType,
          recordedAt: evidence.capturedAtUtc ?? evidence.createdAt,
          partIndex: originalPart?.partIndex ?? 0,
          multipart: false,
        });

      const url = await presignGetObject({
        bucket: releaseBucket,
        key: releaseKey,
        expiresInSeconds: 600,
        versionId: releaseVersionId,
        // RFC 6266 — saved under its own (sanitised) name. F-36: active
        // content is never served as its declared type from the storage origin.
        responseContentDisposition: safeAttachmentContentDisposition(releaseFileName),
        responseContentType: presignedOriginalResponseHeaders(releaseMimeType, 1).contentType,
      });

      const accessedAt = new Date();

      // Phase 32.7.1 — fire-and-forget the analytics update for
      // `lastAccessedByUserId` / `lastAccessedAtUtc`. Under Neon
      // pool pressure this synchronous update could fail to start
      // a transaction and break the original-presign download for
      // the user, even though the presigned URL itself was already
      // generated. The update is pure analytics (display-side
      // "last accessed by X on Y"); the forensic custody event is
      // emitted separately below.
      void prisma.evidence
        .update({
          where: { id },
          data: {
            lastAccessedByUserId: ownerUserId,
            lastAccessedAtUtc: accessedAt,
          },
        })
        .catch((err) => {
          req.log.warn(
            {
              evidenceId: id,
              err: err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200),
              surface: "evidence.lastAccessedAtUtc",
            },
            "original_presign.access_log_failed",
          );
        });

      // ET-CUS-07: issuing this URL is on the chain, as a link, not a download.
      await recordOriginalRelease({
        evidenceId: id,
        actorUserId: ownerUserId,
        channel: "original",
        originalUrlsIssued: 1,
        mimeType: releaseMimeType,
        ip: req.ip,
        userAgent: req.headers["user-agent"],
      });

      await auditEvidenceAction(req, {
        userId: ownerUserId,
        action: "evidence.downloaded",
        outcome: "success",
        resourceId: id,
        teamId: evidence.teamId,
        metadata: {
          accessMode: "original_presign",
        },
      });

      // Phase 5 (Enterprise Governance) — evidence-defensibility audit.
      // Record the original-file DOWNLOAD under the canonical dotted
      // download action string, alongside the pre-existing
      // "evidence.downloaded" event (kept for back-compat). Best-effort /
      // fail-safe: an audit-write failure never breaks the download. NO
      // presigned URL / key material is recorded.
      await auditEvidenceAction(req, {
        userId: ownerUserId,
        action: "evidence.original.downloaded",
        outcome: "success",
        resourceId: id,
        teamId: evidence.teamId,
        metadata: {
          accessMode: "original_presign",
          ...(evidence.teamId ? { teamId: evidence.teamId } : {}),
        },
      });

      const storage = await getStorageProtectionSummary(
        evidence.storageBucket,
        evidence.storageKey,
        {
          storageRegion: evidence.storageRegion,
          storageObjectLockMode: evidence.storageObjectLockMode,
          storageObjectLockRetainUntilUtc:
            evidence.storageObjectLockRetainUntilUtc,
          storageObjectLockLegalHoldStatus:
            evidence.storageObjectLockLegalHoldStatus,
        }
      );

// The released part IS the primary part (wire contract D, above).
const matchingPrimaryPart = originalPart;

function cleanOptionalText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

const resolvedOriginalFileName =
  cleanOptionalText(matchingPrimaryPart?.originalFileName) ??
  cleanOptionalText(evidence.originalFileName) ??
  null;

const resolvedDisplayName =
  cleanOptionalText(evidence.displayFileName) ??
  resolveOriginalAssetDisplayName({
    originalFileName: resolvedOriginalFileName,
    storageKey: releaseKey,
    mimeType: releaseMimeType,
    recordedAt: evidence.capturedAtUtc ?? evidence.createdAt,
    partIndex: matchingPrimaryPart?.partIndex ?? 0,
    multipart: Boolean(matchingPrimaryPart),
  });
  
  const originalKind = detectEvidenceAssetKind(releaseMimeType);

noStorePresignedResponse(reply);
return reply.code(200).send({
  evidenceId: id,
  // PRO-O1-08 (RG-18) — no storage bucket / object key in the body: clients
  // use `url` and `downloadFileName` (web and mobile read nothing else).
  // The name the presigned URL saves under (Content-Disposition).
  downloadFileName: releaseFileName,
originalFileName: resolvedOriginalFileName ?? resolvedDisplayName,
displayName: resolvedDisplayName,
  url,
  publicUrl: isPreviewableEvidenceKind(originalKind) ? url : null,
  previewUrl: isPreviewableEvidenceKind(originalKind) ? url : null,
  mimeType: releaseMimeType,
  kind: originalKind,
  previewable: isPreviewableEvidenceKind(originalKind),
          sizeBytes: releaseSizeBytes?.toString() ?? null,
        displaySizeLabel: formatBytesForDisplay(
          releaseSizeBytes?.toString() ?? null
        ),
        lastAccessedByUserId: ownerUserId,
        lastAccessedAtUtc: accessedAt.toISOString(),
        storage,
      });
    }
  );

  app.get(
    "/v1/evidence/:id/verification-package",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply) => {
      const ownerUserId = getAuthUserId(req);
      const id = z.string().uuid().parse((req.params as ParamsId).id);

      (req as FastifyRequest & { evidenceId?: string }).evidenceId = id;
      req.log = req.log.child({ evidenceId: id });

      // Phase O1.5A — bounded evidence.package.status span.
      await withProovraSpan(
        PROOVRA_SPAN_NAMES.EVIDENCE_PACKAGE_STATUS,
        {
          "proovra.evidence_id": id,
          "proovra.operation": "evidence_package_status",
        },
        () => undefined,
      );

      try {
        await getEvidenceWithReadAccess(ownerUserId, id);
      } catch (err) {
        const statusCode =
          err instanceof Error && "statusCode" in err
            ? (err as Error & { statusCode?: number }).statusCode ?? 500
            : 500;
        // B4-F-310 (free-audit 0ea0): an unexpected failure goes to the central
        // handler (logged, bounded body); only a declared 4xx keeps its message.
        if (statusCode >= 500) throw err;
        const message = err instanceof Error ? err.message : "Unexpected error";
        return reply.code(statusCode).send(recordRefusalBody(err, message));
      }

      // Phase 9.5 / Phase 4A / Phase 12 Point 4 — THE shared download gate
      // (workspace policy, verification publish policy, export eligibility),
      // fail-closed. The inline copy it was extracted from skipped every rule
      // for a record with no workspace row (2026-09-29, audit M2).
      const packageGate = await assertArtifactDownloadAllowed(req, reply, {
        evidenceId: id,
        actorUserId: ownerUserId,
        kind: "package",
      });
      if (!packageGate.allowed) return packageGate.reply;
      const packageDownloadTeamId: string | null = packageGate.teamId;

      /*
       * THE PACKAGE PAIRED WITH THE LATEST REPORT. Report v2 beside package v1
       * is an incomplete latest pair, not "the package": v1 embeds report v1.
       * It stays downloadable by version from the history, and the response
       * below says which version that is. With no report at all (a legacy
       * record), the newest package is still the record's package.
       */
      const latestReportForPair = await prisma.report.findFirst({
        where: { evidenceId: id },
        orderBy: { version: "desc" },
        select: { version: true },
      });
      const newestPackageAnyVersion = await prisma.verificationPackage.findFirst({
        where: primaryPublishedPackageWhere({ evidenceId: id }),
        orderBy: { version: "desc" },
        select: { version: true },
      });
      const latest = await prisma.verificationPackage.findFirst({
        where: primaryPublishedPackageWhere(latestReportForPair
          ? { evidenceId: id, version: latestReportForPair.version }
          : { evidenceId: id }),
        orderBy: { version: "desc" },
        select: {
          id: true,
          disclosureProfile: true,
          version: true,
          storageBucket: true,
          trustDecisionSnapshot: true,
          storageKey: true,
          s3VersionId: true,
          storageRegion: true,
          storageObjectLockMode: true,
          storageObjectLockRetainUntilUtc: true,
          storageObjectLockLegalHoldStatus: true,
          generatedAtUtc: true,
          packageType: true,
        },
      }).then((row) => (row ? asPublishedPackage(row) : null));

      if (!latest) {
        // Phase 32.6.1 — structured "not yet ready" response.
        //
        // The previous behavior was a flat 404 "Verification package
        // not found", which conflated FOUR very different states:
        //   1. Worker is still generating it (pending) → client
        //      should keep polling /artifacts/status.
        //   2. Personal-workspace evidence (intentionally never
        //      generated; no governance context).
        //   3. Gate denied (legal hold / destruction review / etc.);
        //      blocked until the governance condition resolves.
        //   4. Genuinely missing (truly broken state).
        //
        // We resolve which case we're in by reading the same bounded
        // signals the artifact-status helper uses. Mapping:
        //   - blocked    → 409 Conflict + bounded outcome + reason
        //   - unavailable → 410 Gone + bounded reason
        //   - pending    → 202 Accepted + Retry-After hint
        //   - else       → 404 (legitimately missing)
        //
        // The client (already polls /artifacts/status) gets a
        // distinct, actionable response without leaking storage
        // internals or schema names.
        const evidenceForState = await prisma.evidence.findUnique({
          where: { id },
          select: {
            status: true,
            teamId: true,
            ownerUserId: true,
            verificationPackageMetadata: true,
          },
        });
        // The finalization test moved INTO the canonical projection below, which
        // derives it from the same statuses and then answers the whole question
        // rather than one third of it.
        const meta = evidenceForState?.verificationPackageMetadata as
          | { blocked?: unknown; outcome?: unknown; reason?: unknown; blockedAtUtc?: unknown }
          | null
          | undefined;
        const blocked =
          meta != null && typeof meta === "object" && meta.blocked === true;
        // Phase 32.6.6 — personal-workspace 410 path retired.
        //
        // Previously: `finalized && !evidenceForState?.teamId` returned
        // 410 verification_package_unavailable with reason
        // `personal_workspace_no_team_governance_context`. That was
        // incorrect product semantics: personal evidence MUST be able
        // to generate a verification package (BASIC mode). The worker
        // now produces a personal-basic package; this route therefore
        // falls through to the standard pending/missing branches
        // below.
        if (blocked) {
          return reply.code(409).send({
            code: "verification_package_blocked",
            latestAvailablePackageVersion: newestPackageAnyVersion?.version ?? null,
            outcome: typeof meta?.outcome === "string" ? meta!.outcome : null,
            reason: typeof meta?.reason === "string" ? meta!.reason : null,
            blockedAtUtc:
              typeof meta?.blockedAtUtc === "string" ? meta!.blockedAtUtc : null,
            message:
              "Verification package generation was blocked by governance policy.",
          });
        }
        /*
         * =====================================================================
         * RELIABILITY CLOSURE (2026-09-09) — THE CANONICAL STATE, NOT AN
         * ABSENCE PLUS A GUESS.
         * =====================================================================
         * The 2026-09-08 pass added the commercial answer and left the rest of
         * the chain deriving "pending" from "no package row + finalized". That
         * is still an absence, and it was still wrong for two states the server
         * can produce: a generation that FAILED (retryably or terminally) was
         * reported to the customer as "being generated", forever, on the same
         * endpoint whose whole job is to say what is happening.
         *
         * The three-axis projection already answers this exactly, and it is the
         * SAME projection Evidence Detail renders — so the download endpoint and
         * the page describing it can no longer disagree. Every branch below is a
         * member of `EvidenceOutputState`, so a new state is a compile error
         * here rather than a silent fall-through to "pending".
         *
         * STATUS CODES follow the conventions already in this file: 409 for a
         * refusal about the state of the resource, 202 for work in flight, 404
         * for a record that has nothing and has been asked for nothing.
         */
        const projected = await buildEvidenceArtifactStatus({
          callerUserId: ownerUserId,
          evidenceId: id,
          evidenceStatus: evidenceForState?.status ?? null,
          evidenceTeamId: evidenceForState?.teamId ?? null,
          evidenceOwnerUserId: evidenceForState?.ownerUserId ?? null,
          evidenceVerificationPackageMetadata:
            evidenceForState?.verificationPackageMetadata ?? null,
        }).catch(() => null);
        const packageOutput = projected?.outputs.verificationPackage ?? null;

        if (packageOutput) {
          switch (packageOutput.state) {
            case "NOT_INCLUDED":
              return reply.code(409).send({
                code: "verification_package_not_included",
                state: packageOutput.state,
              latestAvailablePackageVersion: newestPackageAnyVersion?.version ?? null,
              latestReportVersion: latestReportForPair?.version ?? null,
                reason: packageOutput.ineligibilityReason,
                action: packageOutput.action,
                message:
                  "Verification packages are not included for this evidence record.",
              });
            case "BLOCKED":
              return reply.code(409).send({
                code: "verification_package_blocked",
                state: packageOutput.state,
              latestAvailablePackageVersion: newestPackageAnyVersion?.version ?? null,
              latestReportVersion: latestReportForPair?.version ?? null,
                action: packageOutput.action,
                message:
                  "Verification package generation is blocked by a policy decision.",
              });
            case "RETRYABLE_FAILURE":
              return reply.code(409).send({
                code: "verification_package_generation_failed",
                state: packageOutput.state,
              latestAvailablePackageVersion: newestPackageAnyVersion?.version ?? null,
              latestReportVersion: latestReportForPair?.version ?? null,
                action: packageOutput.action,
                attemptCount: packageOutput.attemptCount,
                message:
                  "The last attempt to build the verification package failed. The evidence record and its integrity state are unaffected.",
              });
            case "TERMINAL_FAILURE":
              return reply.code(409).send({
                code: "verification_package_generation_stopped",
                state: packageOutput.state,
              latestAvailablePackageVersion: newestPackageAnyVersion?.version ?? null,
              latestReportVersion: latestReportForPair?.version ?? null,
                action: packageOutput.action,
                // The CLASS, never the raw worker branch name.
                terminalReasonClass: packageOutput.terminalReasonClass,
                message:
                  "The verification package could not be produced for this record and generation has stopped.",
              });
            case "NOT_APPLICABLE":
              /*
               * P1-3 (2026-09-10) — a RECORD condition, and the two of them end
               * differently, so they answer differently. Neither borrows the
               * commercial message above.
               */
              return reply.code(409).send({
                code:
                  packageOutput.notApplicableReason === "INTEGRITY_FAILED"
                    ? "verification_package_integrity_failed"
                    : "verification_package_not_applicable",
                state: packageOutput.state,
              latestAvailablePackageVersion: newestPackageAnyVersion?.version ?? null,
              latestReportVersion: latestReportForPair?.version ?? null,
                reason: packageOutput.notApplicableReason,
                action: packageOutput.action,
                message:
                  packageOutput.notApplicableReason === "INTEGRITY_FAILED"
                    ? "This record did not pass its integrity check, so no verification package can be produced for it."
                    : "This record has not been finalized yet, so no verification package exists for it.",
              });
            case "ELIGIBLE_NOT_GENERATED":
              return reply.code(409).send({
                code: "verification_package_not_generated",
                state: packageOutput.state,
              latestAvailablePackageVersion: newestPackageAnyVersion?.version ?? null,
              latestReportVersion: latestReportForPair?.version ?? null,
                action: packageOutput.action,
                message:
                  "No verification package has been generated for this record yet.",
              });
            case "QUEUED":
            case "GENERATING":
              // Genuinely in flight. Poll the side-effect-free status endpoint.
              reply.header("retry-after", "5");
              return reply.code(202).send({
                code: "verification_package_pending",
                state: packageOutput.state,
              latestAvailablePackageVersion: newestPackageAnyVersion?.version ?? null,
              latestReportVersion: latestReportForPair?.version ?? null,
                action: packageOutput.action,
                message:
                  "Verification package is being generated. Poll /v1/evidence/:id/artifacts/status for completion.",
              });
            case "READY":
              /*
               * The projection says an artifact exists and the query above found
               * none. That is a reconciliation problem, not a projection one,
               * and it must not be reported as either "ready" or "pending".
               */
              return reply.code(404).send({
                code: "verification_package_not_found",
                state: packageOutput.state,
              latestAvailablePackageVersion: newestPackageAnyVersion?.version ?? null,
              latestReportVersion: latestReportForPair?.version ?? null,
                message: "Verification package not found.",
              });
          }
        }

        return reply
          .code(404)
          .send({
            code: "verification_package_not_found",
            message: "Verification package not found.",
          });
      }

      {
        const refused = await guardStoredArtifact(req, reply, {
          evidenceId: id,
          actorUserId: ownerUserId,
          bucket: latest.storageBucket,
          key: latest.storageKey,
          versionId: latest.s3VersionId ?? null,
          missingCode: "verification_package_artifact_missing",
          missingMessage: "The stored verification package record exists, but its file is unavailable.",
        });
        if (refused) return refused;
      }

      const url = await presignGetObject({
        bucket: latest.storageBucket,
        key: latest.storageKey,
        // The exact recorded version; legacy rows (no id) read latest-at-key.
        versionId: latest.s3VersionId ?? null,
        expiresInSeconds: 600,
        ...packageDownloadResponseHeaders(id, latest.version),
      });

      const storage = await getStorageProtectionSummary(
        latest.storageBucket,
        latest.storageKey,
        {
          storageRegion: latest.storageRegion,
          storageObjectLockMode: latest.storageObjectLockMode,
          storageObjectLockRetainUntilUtc:
            latest.storageObjectLockRetainUntilUtc,
          storageObjectLockLegalHoldStatus:
            latest.storageObjectLockLegalHoldStatus,
        }
      );

      await recordDownloadAuthorized({
        evidenceId: id,
        actorUserId: ownerUserId,
        artifact: "verification_package",
        detail: {
          version: latest.version,
          packageType: latest.packageType ?? null,
        },
        ip: req.ip,
        userAgent: req.headers["user-agent"],
      });

      await auditEvidenceAction(req, {
        userId: ownerUserId,
        action: "verification.package_accessed",
        outcome: "success",
        resourceId: id,
        teamId: packageDownloadTeamId,
        metadata: {
          // PRO-O1-08 — no object key in tenant-visible audit metadata.
          version: latest.version,
          packageType: latest.packageType ?? null,
        },
      });

      // Phase 5 (Enterprise Governance) — evidence-defensibility audit.
      // Record the verification-package DOWNLOAD as a distinct, queryable
      // admin audit action in the "evidence" category (separate from the
      // "verification.package_accessed" event above and the
      // VERIFICATION_PACKAGE_DOWNLOADED custody event). Best-effort /
      // fail-safe: an audit-write failure never breaks the download.
      // NO signed URL is recorded; storageKey is an internal object path,
      // not a secret / not a credentialed URL.
      await auditEvidenceAction(req, {
        userId: ownerUserId,
        action: "evidence.verification_package.downloaded",
        outcome: "success",
        resourceId: id,
        teamId: packageDownloadTeamId,
        metadata: {
          version: latest.version,
          packageType: latest.packageType ?? null,
          ...(packageDownloadTeamId ? { teamId: packageDownloadTeamId } : {}),
        },
      });

noStorePresignedResponse(reply);
return reply.code(200).send({
  evidenceId: id,
  packageId: latest.id,
  disclosureProfile: latest.disclosureProfile ?? "LEGACY",
  version: latest.version,
  packageType: latest.packageType ?? null,
  url,
  generatedAtUtc: latest.generatedAtUtc.toISOString(),
  storage,
  trustDecision: toJsonSafe(normalizeTrustDecisionSnapshot(latest.trustDecisionSnapshot)),
});
    }
  );

  app.get(
    "/v1/evidence/:id/certifications",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply) => {
      const ownerUserId = getAuthUserId(req);
      const id = z.string().uuid().parse((req.params as ParamsId).id);

      (req as FastifyRequest & { evidenceId?: string }).evidenceId = id;
      req.log = req.log.child({ evidenceId: id });

      try {
        const evidence = await getEvidenceWithReadAccess(ownerUserId, id);
        const certifications = await listEvidenceCertifications(id);

        await auditEvidenceAction(req, {
          userId: ownerUserId,
          action: "evidence.certifications_listed",
          outcome: "success",
          resourceId: id,
          teamId: evidence.teamId,
          metadata: { certificationCount: certifications.length },
        });

        return reply.code(200).send({ evidenceId: id, certifications });
      } catch (err) {
        return sendCertificationFailure(reply, err);
      }
    }
  );

  app.post(
    "/v1/evidence/:id/certifications/request",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply) => {
      const ownerUserId = getAuthUserId(req);
      const id = z.string().uuid().parse((req.params as ParamsId).id);
      const body = RequestEvidenceCertificationBody.parse(req.body);

      (req as FastifyRequest & { evidenceId?: string }).evidenceId = id;
      req.log = req.log.child({ evidenceId: id });

      try {
        const evidence = await getEvidenceWithRecordAccess(ownerUserId, id, "evidence.generate_report");

        const certification = await requestEvidenceCertification({
          evidenceId: id,
          declarationType: body.declarationType,
          requestedByUserId: ownerUserId,
          statementMarkdown: body.statementMarkdown,
          // ET-CUS-11: the custody event commits with the request.
          custody: { ip: req.ip, userAgent: req.headers["user-agent"] ?? null },
        });
        await auditEvidenceAction(req, {
          userId: ownerUserId,
action: "evidence.certification_requested",
          outcome: "success",
          resourceId: id,
          teamId: evidence.teamId,
          metadata: {
            declarationType: body.declarationType,
            version: certification.version,
          },
        });

        return reply.code(200).send({ evidenceId: id, certification });
      } catch (err) {
        return sendCertificationFailure(reply, err);
      }
    }
  );

  // The certification lifecycle is request -> attest -> revoke. The attest
  // step's service, request schema, custody event (CERTIFICATION_ATTESTED)
  // and report-renderer label all existed, but no route reached them, so no
  // certification could ever be signed. Mirrors the sibling routes exactly:
  // same auth preHandler, same record-access permission, same custody +
  // audit emission, same error projection.
  app.post(
    "/v1/evidence/:id/certifications/attest",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply) => {
      const ownerUserId = getAuthUserId(req);
      const id = z.string().uuid().parse((req.params as ParamsId).id);
      const body = AttestEvidenceCertificationBody.parse(req.body);

      (req as FastifyRequest & { evidenceId?: string }).evidenceId = id;
      req.log = req.log.child({ evidenceId: id });

      try {
        const evidence = await getEvidenceWithRecordAccess(ownerUserId, id, "evidence.generate_report");

        const certification = await attestEvidenceCertification({
          evidenceId: id,
          declarationType: body.declarationType,
          attestedByUserId: ownerUserId,
          attestorName: body.attestorName,
          attestorTitle: body.attestorTitle,
          attestorEmail: body.attestorEmail,
          attestorOrganization: body.attestorOrganization ?? null,
          statementMarkdown: body.statementMarkdown,
          statementSnapshot: body.statementSnapshot ?? null,
          signatureText: body.signatureText,
          // ET-CUS-11: the custody event commits with the signature.
          custody: { ip: req.ip, userAgent: req.headers["user-agent"] ?? null },
        });

        await auditEvidenceAction(req, {
          userId: ownerUserId,
          action: "evidence.certification_attested",
          outcome: "success",
          resourceId: id,
          teamId: evidence.teamId,
          metadata: {
            declarationType: body.declarationType,
            version: certification.version,
          },
        });

        return reply.code(200).send({ evidenceId: id, certification });
      } catch (err) {
        return sendCertificationFailure(reply, err);
      }
    }
  );

  app.post(
    "/v1/evidence/:id/certifications/revoke",
    { preHandler: requireAuth },
    async (req: FastifyRequest, reply) => {
      const ownerUserId = getAuthUserId(req);
      const id = z.string().uuid().parse((req.params as ParamsId).id);
      const body = RevokeEvidenceCertificationBody.parse(req.body);

      (req as FastifyRequest & { evidenceId?: string }).evidenceId = id;
      req.log = req.log.child({ evidenceId: id });

      try {
        const evidence = await getEvidenceWithRecordAccess(ownerUserId, id, "evidence.generate_report");

        const certification = await revokeEvidenceCertification({
          evidenceId: id,
          declarationType: body.declarationType,
          revokedByUserId: ownerUserId,
          reason: body.reason,
          // ET-CUS-11: the custody event commits with the revocation.
          custody: { ip: req.ip, userAgent: req.headers["user-agent"] ?? null },
        });

        await auditEvidenceAction(req, {
          userId: ownerUserId,
          action: "evidence.certification_revoked",
          outcome: "success",
          resourceId: id,
          teamId: evidence.teamId,
          metadata: {
            declarationType: body.declarationType,
            version: certification.version,
          },
        });

        return reply.code(200).send({ evidenceId: id, certification });
      } catch (err) {
        return sendCertificationFailure(reply, err);
      }
    }
  );

  app.get("/public/verify/:id", async (req: FastifyRequest, reply) => {
    // (2026-09-29) Every answer describes the record NOW — a 404, 409 or 503
    // too — so no shared cache may hold any of them, not only the 200.
    reply.header("Cache-Control", "no-store");
    // Phase O1.5A — bounded evidence.verify.public span. NEVER the
    // requesting IP or the user agent (PII-adjacent). Bounded
    // attribute set only.
    await withProovraSpan(
      PROOVRA_SPAN_NAMES.EVIDENCE_VERIFY_PUBLIC,
      { "proovra.operation": "evidence_verify_public" },
      () => undefined,
    );
    // Phase 1 — two-layer rate limit. Both buckets must allow.
    //   Layer 1 (per-IP): defends against scraping the UUID space.
    //   Layer 2 (per-evidence-id): defends against rotating-IP /
    //     proxy enumeration of a single record's verify history.
    // Refusals are observable via the `public_verify.rate_limited` warn
    // log so an operator can detect coordinated abuse.
    // THE Public Verify gate (services/public-verify/public-verify-gate.ts):
    // one per-client budget shared by every Public Verify read.
    // F-01 — a refusal is logged by the gate (`public_verify.rate_limited`),
    // never appended to the audit chain: every chain row takes the platform
    // audit lock, so a refused flood held pool connections. Admitted views are
    // still audited below.
    if (!(await admitPublicVerifyClient(req, reply))) {
      return reply;
    }

    // PHASE 12 (anti-enumeration closure) — an INVALID-format token must be
    // byte-indistinguishable from a valid-format-but-missing one. The prior
    // `.parse` threw Zod → global 400, revealing token-format validity to an
    // enumerating caller (caught live by the phase-37-95 runtime probe).
    /*
     * ET-PKG-07 — THE CAPABILITY IS A SHARE TOKEN, NOT THE RECORD ID.
     *
     * The segment is resolved through the verification-share authority:
     *
     *   a share token   looked up by its hash. Never issued (or the wrong
     *                   shape) is 404, byte-identical to every other "not
     *                   found" here. Issued and then revoked, expired or used
     *                   up is 410: only someone who held a real link can reach
     *                   that answer, so it enumerates nothing — and it tells a
     *                   legitimate recipient to ask for a new link.
     *   a record id     a LEGACY link. It is served only for a record that was
     *                   already published when tokens were introduced, and only
     *                   inside that record's bounded grace (checked below,
     *                   after the row is loaded). For every other record an id
     *                   is not a capability at all.
     *
     * A token is necessary, not sufficient: the record must pass every gate
     * below — its canonical access state (AVAILABLE / WITHDRAWN / SUSPENDED /
     * RETAINED / PURGED) answers for every identifier. Owner publication is NOT
     * one of them since 2026-10-14 (F-40, independent forward audit: this
     * comment still said it was): a reference, a legacy token and a reviewer
     * share open without it, each with the projection decided below.
     */
    const presented = String((req.params as ParamsId).id ?? "");
    /*
     * REPORT-013 — the verify page's opaque per-tab view session id. It is not
     * a credential and grants nothing on its own: it only lets the session that
     * spent a use-limited link's latest use reload without spending another.
     * Shape-checked and hashed by the share authority; never stored or logged.
     */
    const rawViewSession = req.headers["x-proovra-verify-session"];
    const verifyViewSession = Array.isArray(rawViewSession) ? rawViewSession[0] : rawViewSession;
    let shareLink: VerificationShareRow | null = null;
    /**
     * CANONICAL VERIFICATION IDENTITY (owner decision 2026-10-14). A `pvr_`
     * reference is the record's permanent public verification identity. It
     * opens without login and without owner publication, and it ALWAYS answers
     * with the verification-only projection below — never content, files or the
     * internal id. A legacy per-version REPORT/PACKAGE token printed by an
     * earlier report is the same kind of link and gets the same projection.
     */
    /*
     * THREE SURFACES, ONE ACCESS DECISION (2026-10-18). Every identifier of a
     * record resolves to the record's canonical access state (AVAILABLE /
     * WITHDRAWN / SUSPENDED / RETAINED / PURGED) — a reviewer share can never
     * weaken it. What the answer DISCLOSES is decided once, below, by the
     * disclosure decision: the record's policy for a canonical identifier, the
     * link's own profile for a reviewer share.
     */
    let canonical: {
      reference: string | null;
      issuedAtUtc: Date | null;
      status: CanonicalVerificationStatus;
      via: "REFERENCE" | "LEGACY_REPORT_TOKEN" | "LEGACY_RECORD_ID" | "REVIEWER_SHARE";
    };
    let identifierKind: PublicVerifyIdentifierKind;
    let id: string;
    const canonicalStateSelect = {
      lifecycleState: true,
      destroyedAtUtc: true,
      verificationAccessState: true,
      verificationRef: true,
      verificationRefIssuedAtUtc: true,
    } as const;
    if (isVerificationRefShape(presented)) {
      const row = await prisma.evidence.findUnique({
        where: { verificationRef: presented },
        select: { id: true, ...canonicalStateSelect },
      });
      if (!row) {
        return reply.code(404).send({ message: "Evidence not found" });
      }
      canonical = {
        reference: presented,
        issuedAtUtc: row.verificationRefIssuedAtUtc ?? null,
        status: resolveCanonicalVerificationStatus(row),
        via: "REFERENCE",
      };
      identifierKind = "CANONICAL_REFERENCE";
      id = row.id;
    } else if (isVerificationShareTokenShape(presented)) {
      // REPORT-013 — the page's opaque per-tab view session: a use is one session.
      const resolved = await resolveVerificationShareToken(prisma, presented, new Date(), verifyViewSession);
      if (resolved.outcome === "UNKNOWN") {
        return reply.code(404).send({ message: "Evidence not found" });
      }
      if (resolved.outcome === "GONE") {
        auditVerificationAction(req, {
          userId: null,
          action: "verification.page_opened",
          outcome: "denied",
          denialReason: "share_link_gone",
          resourceId: resolved.row.evidenceId,
          teamId: resolved.row.teamId,
          metadata: { outcome: "share_link_gone", linkState: resolved.state, linkId: resolved.row.id },
        });
        return reply.code(410).send(verificationLinkGoneBody(resolved.state));
      }
      shareLink = resolved.row;
      id = resolved.row.evidenceId;
      const row = await prisma.evidence.findUnique({ where: { id }, select: canonicalStateSelect });
      if (!row) {
        return reply.code(404).send({ message: "Evidence not found" });
      }
      // A link an issued report or package printed is the record's canonical
      // page; an owner's recipient link is a reviewer share with its own profile.
      const artifactLink = shareLink.purpose === "REPORT" || shareLink.purpose === "PACKAGE";
      canonical = {
        // 2026-10-20 (AUD-13): a reviewer share never discloses the record's
        // permanent reference. Handing it out made the share's revocation
        // meaningless — the holder kept a capability the owner never granted.
        // A link an issued artifact printed is the canonical page and keeps it.
        reference: artifactLink ? (row.verificationRef ?? null) : null,
        issuedAtUtc: row.verificationRefIssuedAtUtc ?? null,
        status: resolveCanonicalVerificationStatus(row),
        via: artifactLink ? "LEGACY_REPORT_TOKEN" : "REVIEWER_SHARE",
      };
      identifierKind = artifactLink ? "LEGACY_ARTIFACT_LINK" : "REVIEWER_SHARE";
    } else {
      const idParse = z.string().uuid().safeParse(presented);
      if (!idParse.success) {
        return reply.code(404).send({ message: "Evidence not found" });
      }
      id = idParse.data;
      // HISTORICAL RECORD-ID LINKS (printed by reports before share tokens): a
      // capability only inside the record's bounded legacy grace AND only for a
      // record holding its canonical reference — it opens that canonical page,
      // under the record's disclosure policy. Every other id is the uniform 404.
      const legacyRow = await prisma.evidence.findUnique({
        where: { id },
        select: { legacyVerifyUuidUntilUtc: true, teamId: true, ...canonicalStateSelect },
      });
      if (!legacyRow?.verificationRef || !legacyVerifyLinkActive(legacyRow)) {
        if (legacyRow) {
          auditVerificationAction(req, {
            userId: null,
            action: "verification.page_opened",
            outcome: "denied",
            denialReason: "record_id_is_not_a_capability",
            resourceId: id,
            teamId: legacyRow.teamId,
            metadata: { outcome: "record_id_is_not_a_capability" },
          });
        }
        // Byte-identical to an id that never existed and to an invalid segment.
        return reply.code(404).send({ message: "Evidence not found" });
      }
      canonical = {
        reference: legacyRow.verificationRef,
        issuedAtUtc: legacyRow.verificationRefIssuedAtUtc ?? null,
        status: resolveCanonicalVerificationStatus(legacyRow),
        via: "LEGACY_RECORD_ID",
      };
      identifierKind = "LEGACY_RECORD_ID";
    }

    // AUD-29 (2026-10-20) — no per-record bucket: the identifier RESOLVED to
    // a record, and a record's public page is read by as many distinct
    // viewers as it was shared with. Each viewer is bounded by its own
    // per-client budget (admitPublicVerifyClient, above).

    (req as FastifyRequest & { evidenceId?: string }).evidenceId = id;
    req.log = req.log.child({ evidenceId: id });

    if (canonical.status !== "AVAILABLE") {
      auditVerificationAction(req, {
        userId: null,
        action: "verification.page_opened",
        outcome: "denied",
        denialReason: `canonical_${canonical.status.toLowerCase()}`,
        resourceId: id,
        metadata: { outcome: `canonical_${canonical.status.toLowerCase()}`, via: canonical.via },
      });
      return reply.code(CANONICAL_STATE_HTTP[canonical.status]).send({
        ...CANONICAL_STATE_BODIES[canonical.status],
        canonicalVerification: {
          reference: canonical.reference,
          status: canonical.status,
          issuedAtUtc: canonical.issuedAtUtc ? canonical.issuedAtUtc.toISOString() : null,
        },
      });
    }

    const evidence = await prisma.evidence.findFirst({
      // EVIDENCE LIFECYCLE CONVERGENCE (2026-08-24) — the gate is the LIFECYCLE
      // STATE, not the trash timestamp. `deleted_at IS NULL` happened to
      // exclude trashed records, but it did so by reading a trash timestamp as
      // a publication decision, and it did NOT exclude a DESTROYED tombstone —
      // whose `deleted_at` is non-null only because it passed through the trash
      // on the way, and which would otherwise have kept serving a public verify
      // page for evidence that no longer exists.
      // (2026-09-29, audit M4) …and a soft-deleted record (a legacy deletedAt
      // outside the trash lifecycle) is not served either: 404, no body.
      where: { id, deletedAt: null, lifecycleState: { notIn: ["TRASHED", "DESTROYED", "RETENTION_ARCHIVED", "PENDING_DESTRUCTION"] } },
      select: {
        id: true,
        // Phase 31.12 — needed for the public Verify media-intelligence
        // advisory projection. NEVER surfaced in the response; used
        // only to scope the per-team intelligence count.
        teamId: true,
        // Decision B — the owner's commercial subject decides BASIC vs RICH.
        // Never surfaced in the response.
        ownerUserId: true,
        // ET-PKG-07 — the bounded grace of a legacy record-id link.
        legacyVerifyUuidUntilUtc: true,
        // ET-SM-07 — the stored-bytes recheck state (the authority's columns).
        integrityVerifiedAtUtc: true,
        integrityCheckedAtUtc: true,
        integrityCheckOutcome: true,
        integrityCheckFailureCode: true,
        integrityRecheckRequestedAtUtc: true,
        // The record's disclosure policy (2026-10-18): what the canonical page
        // discloses. Never a gate — access is the canonical state above.
        verificationDisclosureMode: true,
        showRecordedLocation: true,
        title: true,
        originalFileName: true,
        displayFileName: true,
        intakePlanJson: true,
        type: true,
        status: true,
        verificationStatus: true,
        captureMethod: true,
        acquisitionMode: true,
        acquisitionModeSource: true,
        identityLevelSnapshot: true,
        submittedByEmail: true,
        submittedByAuthProvider: true,
        verificationPackageMetadata: true,
        submittedByUserId: true,
        workspaceNameSnapshot: true,
        organizationNameSnapshot: true,
        organizationVerifiedSnapshot: true,
        createdAt: true,
        capturedAtUtc: true,
        uploadedAtUtc: true,
        signedAtUtc: true,
        recordedIntegrityVerifiedAtUtc: true,
        lastVerifiedAtUtc: true,
        lastVerifiedSource: true,
        // Phase D Blocker 1 — analytics-only column, surfaced separately
        // from lastVerifiedAtUtc on the verify page.
        lastPublicVerifyViewAtUtc: true,
        verificationPackageGeneratedAtUtc: true,
        verificationPackageVersion: true,
        latestReportVersion: true,
        reviewReadyAtUtc: true,
        reviewerSummaryVersion: true,
        mimeType: true,
        sizeBytes: true,
        reportGeneratedAtUtc: true,
        deviceTimeIso: true,
        lat: true,
        lng: true,
        accuracyMeters: true,
        locationSource: true,
        fingerprintCanonicalJson: true,
        fingerprintHash: true,
        // Phase C #4 — multipart hash semantics in public verify too.
        multipartManifestSha256: true,
        hashSemantics: true,
        signatureBase64: true,
        signingKeyId: true,
        signingKeyVersion: true,
        // UC-TRUST-003 — the key fingerprint bound to the record at signing.
        signingKeySha256: true,
        fileSha256: true,
        tsaProvider: true,
        tsaUrl: true,
        tsaSerialNumber: true,
        tsaGenTimeUtc: true,
        tsaMessageImprint: true,
        tsaInputDigestHex: true,
        tsaInputKind: true,
        tsaHashAlgorithm: true,
        tsaStatus: true,
        tsaFailureReason: true,
        tsaValidatedAtUtc: true,
        tsaFailureCode: true,
        tsaTokenBase64: true,
        otsProofBase64: true,
        otsHash: true,
        otsStatus: true,
        otsCalendar: true,
        otsBitcoinTxid: true,
        otsAnchoredAtUtc: true,
        otsUpgradedAtUtc: true,
        otsFailureReason: true,
        // The independent Bitcoin-chain check of the stored proof.
        otsChainVerificationStatus: true,
        otsChainCheckedAtUtc: true,
        otsChainVerifiedAtUtc: true,
        otsChainBlockHeight: true,
        otsChainBlockHash: true,
        otsChainBlockTimeUtc: true,
        otsChainConfirmations: true,
        otsChainVerifier: true,
        otsChainFailureCode: true,
        storageBucket: true,
        storageKey: true,
        // ET-SM-03 — the signed version of the original (the page links it).
        storageVersionId: true,
        storageRegion: true,
        storageObjectLockMode: true,
        storageObjectLockRetainUntilUtc: true,
        storageObjectLockLegalHoldStatus: true,
      },
    });

    // Issue #4: Public verify must reject pre-finalized records.
    //
    // Before finalization the record has no fingerprint, no signature, no
    // verification artifacts. Returning a verify response in those states
    // would let UUID enumeration enrich the record, mislead viewers about
    // verification state, and produce an apparently-valid verify response
    // for an empty record. Treat as not-yet-available.
    if (!evidence) {
      return reply.code(404).send({ message: "Evidence not found" });
    }
    /*
     * THE DISCLOSURE DECISION (2026-10-18). Made once, here, after the record's
     * access state and before anything is computed for the page; applied once,
     * at the end, by projectPublicVerification — the only authority on which
     * fields leave this route.
     */
    const recordDisclosurePolicy = parseVerificationDisclosurePolicy(evidence);
    // REPORT-001 — what was decided when the link was made is asked again here:
    // a workspace policy changed since then applies to this answer.
    const disclosure = await narrowPublicDisclosureAtRead({
      disclosure: resolvePublicVerifyDisclosure({
        identifierKind,
        recordPolicy: recordDisclosurePolicy,
        share:
          identifierKind === "REVIEWER_SHARE" && shareLink
            ? { projection: shareLink.projection, allowOriginalDownload: shareLink.allowOriginalDownload === true }
            : null,
      }),
      evidenceId: evidence.id,
      teamId: evidence.teamId ?? null,
      shareCreatedByUserId: shareLink?.createdByUserId ?? null,
    });
    {
      const evidenceStatus = evidence.status as
        | prismaPkg.EvidenceStatus
        | null;

      // Phase A0 — integrity hard-gate. A record whose recomputed
      // SHA-256 disagreed with the value stored at completion is
      // terminal-FAILED_HASH_MISMATCH. Public verify MUST return 404
      // with NO body fields beyond the generic "not found" message
      // — anti-enumeration. The audit row records the real outcome
      // (`integrity_failed`) so the operator surface can count
      // suppressed lookups, but the wire response is indistinguishable
      // from a missing record.
      if (
        evidenceStatus === prismaPkg.EvidenceStatus.FAILED_HASH_MISMATCH
      ) {
        auditVerificationAction(req, {
          userId: null,
          action: "verification.page_opened",
          outcome: "denied",
          denialReason: "integrity_failed",
          resourceId: id,
          teamId: evidence.teamId,
          metadata: {
            outcome: "integrity_failed",
            status: evidenceStatus,
          },
        });
        return reply.code(404).send({ message: "Evidence not found" });
      }

      // Phase G1 — destroyed-evidence anti-enumeration gate. When an
      // evidence record has been operationally destroyed (Phase F
      // destruction review → EXECUTED), the lifecycle state moves to
      // `DESTROYED`. Public verify MUST return 404 with no body
      // fields beyond the generic "not found" — the destruction
      // certificate persists on the operator-internal lifecycle
      // ledger, but no part of that state leaks to unauthenticated
      // callers. The audit row records the suppressed outcome so the
      // operator surface can count destroyed-state lookups.
      const lifecycleState = (evidence as { lifecycleState?: string | null })
        .lifecycleState;
      if (lifecycleState === "DESTROYED") {
        auditVerificationAction(req, {
          userId: null,
          action: "verification.page_opened",
          outcome: "denied",
          denialReason: "lifecycle_destroyed",
          resourceId: id,
          teamId: evidence.teamId,
          metadata: {
            outcome: "lifecycle_destroyed",
            status: evidenceStatus ?? null,
          },
        });
        return reply.code(404).send({ message: "Evidence not found" });
      }

      const isFinalized =
        evidenceStatus === EvidenceStatus.SIGNED ||
        evidenceStatus === EvidenceStatus.REPORTED;
      if (!isFinalized) {
        auditVerificationAction(req, {
          userId: null,
          action: "verification.page_opened",
          outcome: "denied",
          denialReason: "not_finalized",
          resourceId: id,
          teamId: evidence.teamId,
          metadata: {
            outcome: "not_finalized",
            status: evidenceStatus ?? null,
          },
        });
        // ET-SEC-31 — a record that is not finalized has no public
        // verification, and says nothing about itself: the same 404 as a
        // missing record. The 409 disclosed that the record exists and its
        // status. The audit row above keeps the real outcome.
        return reply.code(404).send({ message: "Evidence not found" });
      }
    }

    const [latestCustodianCertification, latestQualifiedPersonCertification] =
      await Promise.all([
        prisma.evidenceCertification.findFirst({
          where: {
            evidenceId: id,
            declarationType: PrismaCertificationType.CUSTODIAN,
          },
          orderBy: [{ version: "desc" }, { updatedAt: "desc" }],
          select: {
            declarationType: true,
            status: true,
            version: true,
            requestedAtUtc: true,
            requestedByUserId: true,
            attestedAtUtc: true,
            attestedByUserId: true,
            attestorName: true,
            attestorTitle: true,
            attestorEmail: true,
            attestorOrganization: true,
            statementMarkdown: true,
            statementSnapshot: true,
            signatureText: true,
            certificationHash: true,
            revokedAtUtc: true,
            revokedByUserId: true,
            revokeReason: true,
          },
        }),
        prisma.evidenceCertification.findFirst({
          where: {
            evidenceId: id,
            declarationType: PrismaCertificationType.QUALIFIED_PERSON,
          },
          orderBy: [{ version: "desc" }, { updatedAt: "desc" }],
          select: {
            declarationType: true,
            status: true,
            version: true,
            requestedAtUtc: true,
            requestedByUserId: true,
            attestedAtUtc: true,
            attestedByUserId: true,
            attestorName: true,
            attestorTitle: true,
            attestorEmail: true,
            attestorOrganization: true,
            statementMarkdown: true,
            statementSnapshot: true,
            signatureText: true,
            certificationHash: true,
            revokedAtUtc: true,
            revokedByUserId: true,
            revokeReason: true,
          },
        }),
      ]);

    const publicCertifications = {
      custodian: latestCustodianCertification
        ? {
            declarationType: latestCustodianCertification.declarationType,
            status: latestCustodianCertification.status,
            version: latestCustodianCertification.version,
            requestedAtUtc:
              latestCustodianCertification.requestedAtUtc?.toISOString() ?? null,
            attestedAtUtc:
              latestCustodianCertification.attestedAtUtc?.toISOString() ?? null,
            attestorName: latestCustodianCertification.attestorName,
            attestorTitle: latestCustodianCertification.attestorTitle,
            attestorOrganization:
              latestCustodianCertification.attestorOrganization,
            certificationHash: latestCustodianCertification.certificationHash,
            revokedAtUtc:
              latestCustodianCertification.revokedAtUtc?.toISOString() ?? null,
            revokeReason: latestCustodianCertification.revokeReason,
          }
        : null,
      qualifiedPerson: latestQualifiedPersonCertification
        ? {
            declarationType: latestQualifiedPersonCertification.declarationType,
            status: latestQualifiedPersonCertification.status,
            version: latestQualifiedPersonCertification.version,
            requestedAtUtc:
              latestQualifiedPersonCertification.requestedAtUtc?.toISOString() ?? null,
            attestedAtUtc:
              latestQualifiedPersonCertification.attestedAtUtc?.toISOString() ?? null,
            attestorName: latestQualifiedPersonCertification.attestorName,
            attestorTitle: latestQualifiedPersonCertification.attestorTitle,
            attestorOrganization:
              latestQualifiedPersonCertification.attestorOrganization,
            certificationHash:
              latestQualifiedPersonCertification.certificationHash,
            revokedAtUtc:
              latestQualifiedPersonCertification.revokedAtUtc?.toISOString() ?? null,
            revokeReason: latestQualifiedPersonCertification.revokeReason,
          }
        : null,
    };

    if (!evidence) {
      return reply.code(404).send({ message: "Evidence not found" });
    }

    if (
      !evidence.fingerprintCanonicalJson ||
      !evidence.fingerprintHash ||
      !evidence.signatureBase64 ||
      !evidence.signingKeyId ||
      !evidence.signingKeyVersion ||
      !evidence.fileSha256
    ) {
      // AUD-48 (2026-10-20) — the reference resolved to a real record that has
      // no recorded seal: say THAT (a truthful state), not a "not found" that
      // reads like a bad link nor the internal word "signed".
      return reply.code(409).send(PUBLIC_VERIFY_NOT_SEALED_BODY);
    }

    const signingKey = await prisma.signingKey.findUnique({
      where: {
        // The evidence-signature key only; a package-seal key never verifies a record.
        keyId_version_purpose: {
          keyId: evidence.signingKeyId,
          version: evidence.signingKeyVersion,
          purpose: "EVIDENCE_SIGNATURE",
        },
      },
      // UC-TRUST-003 — revocation is read, not ignored.
      select: { publicKeyPem: true, revokedAt: true },
    });

    if (!signingKey) {
      // Phase 1 — a SIGNED evidence row with no matching signing_keys
      // row is an OPERATIONAL FAILURE, not a normal 404. The seed step
      // (services/api/src/seed-signing-key.ts) was either skipped on
      // this environment or pointed at the wrong (keyId, version) pair.
      // The runtime audit hit this exact case on a fresh local-pem
      // environment.
      //
      // Two consequences:
      //   1. Log at WARN with an operational alert flag so the on-call
      //      gets paged before users see broken verify pages.
      //   2. Return a GENERIC public response. The exact internal
      //      cause ("signing key id X version Y not in signing_keys
      //      table") leaks operator-only information.
      req.log.warn(
        {
          alert: true,
          severity: "critical",
          reason: "signing_key_missing_for_signed_evidence",
          evidenceId: id,
          signingKeyId: evidence.signingKeyId,
          signingKeyVersion: evidence.signingKeyVersion,
        },
        "operational.alert",
      );
      auditVerificationAction(req, {
        userId: null,
        action: "verification.page_opened",
        outcome: "error",
        resourceId: id,
        teamId: evidence.teamId,
        metadata: {
          outcome: "signing_key_missing",
          signingKeyId: evidence.signingKeyId,
          signingKeyVersion: evidence.signingKeyVersion,
        },
      });
      return reply
        .code(503)
        .send({
          code: "VERIFICATION_TEMPORARILY_UNAVAILABLE",
          message:
            "Verification is temporarily unavailable. Please retry in a few minutes.",
        });
    }

    /*
     * THE LAST GATES (2026-10-18), before anything is computed or written for
     * the page: the tier, and the reviewer link's use. A request that ends in
     * a 410 (a use-limited link spent) has recorded no view, no custody event,
     * no recheck request, no original release and no success audit.
     */
    const verifiedAt = new Date();
/*
 * A RESTRICTED CASE KEEPS ITS DETAILS PRIVATE (2026-09-29, audit M4).
 * A record linked to a case with an access list answers the BASIC tier only:
 * the minimal original-integrity result every valid link keeps, never the
 * rich projection (content previews, case and acquisition context).
 */
const inRestrictedCase =
  (await prisma.caseEvidenceLink.count({
    // Members audit — a case is restricted by its access list OR a
    // Collaboration Team grant; the one predicate says so.
    where: { evidenceId: evidence.id, case: RESTRICTED_CASE_WHERE },
  })) > 0;
const richVerifyEntitled =
  !inRestrictedCase &&
  (await resolveEvidenceOutputEligibility({
    evidenceId: evidence.id,
    ownerUserId: evidence.ownerUserId,
    teamId: evidence.teamId ?? null,
  })
    .then((e) => e.issuance.decision === "ENTITLED")
    .catch(() => false));
// The answer describes the record NOW; no shared cache may hold it.
reply.header("Cache-Control", "no-store");
    const allCustodyEvents = await prisma.custodyEvent.findMany({
      where: { evidenceId: id },
      orderBy: { sequence: "asc" },
      select: {
        sequence: true,
        atUtc: true,
        eventType: true,
        payload: true,
        prevEventHash: true,
        eventHash: true,
      },
    });

    const forensicCustodyEvents = allCustodyEvents.filter(
      (ev) => classifyCustodyEventType(ev.eventType) === "forensic"
    );

    const accessCustodyEvents = allCustodyEvents.filter(
      (ev) => classifyCustodyEventType(ev.eventType) === "access"
    );

const latestReport = await prisma.report.findFirst({
  where: { evidenceId: id },
  orderBy: { version: "desc" },
  select: {
    version: true,
    generatedAtUtc: true,
    // D-06 — the custody cut-off of this report (issuedReportCustodyCutoff).
    issuanceCustodyThroughSequence: true,
    pdfSha256: true,
    embeddedPreviewsSnapshot: true,
    trustDecisionSnapshot: true,
    pdfSignatureStatus: true,
    pdfSignedAtUtc: true,
    // (2026-10-13) The OTS state the report stated (anchorSnapshot.otsState).
    anchorSnapshot: true,
    // (2026-10-18) Identity as the report stated it (never the email).
    identityLevelSnapshot: true,
    submittedByAuthProviderSnapshot: true,
  },
});

// AUD-48 (2026-10-20) — the whole issued history, not only the latest.
const [issuedReportHistory, issuedPackageHistory] = await Promise.all([
  prisma.report.findMany({
    where: { evidenceId: id },
    orderBy: { version: "asc" },
    select: { version: true, generatedAtUtc: true },
  }),
  prisma.verificationPackage.findMany({
    where: primaryPublishedPackageWhere({ evidenceId: id }),
    orderBy: { version: "asc" },
    select: { version: true, reportVersion: true, generatedAtUtc: true },
  }),
]);

const latestVerificationPackage = await prisma.verificationPackage.findFirst({
  where: primaryPublishedPackageWhere({ evidenceId: id }),
  orderBy: { version: "desc" },
  select: {
    id: true,
    version: true,
    reportVersion: true,
    generatedAtUtc: true,
    packageType: true,
    storageBucket: true,
    storageKey: true,
    s3VersionId: true,
    trustDecisionSnapshot: true,
    packageFormatVersion: true,
    sealSha256: true,
    sealSigningKeySha256: true,
    sealSigningKeyId: true,
    sealSigningKeyVersion: true,
  },
}).then((row) => (row ? asPublishedPackage(row) : null));

const verificationPackageAvailable = Boolean(latestVerificationPackage);

const persistedVerificationPackageMetadata =
  isVerificationPackageMetadata(evidence.verificationPackageMetadata)
    ? evidence.verificationPackageMetadata
    : null;

let verificationPackageIntegrity: PublicVerificationPackageIntegrity;

if (persistedVerificationPackageMetadata) {
  verificationPackageIntegrity = {
    available: verificationPackageAvailable,
    version: latestVerificationPackage?.version ?? null,
    generatedAtUtc: latestVerificationPackage?.generatedAtUtc
      ? latestVerificationPackage.generatedAtUtc.toISOString()
      : null,
    packageType: latestVerificationPackage?.packageType ?? null,

    manifestPresent: persistedVerificationPackageMetadata.manifestPresent,
    signedManifestPresent:
      persistedVerificationPackageMetadata.signedManifestPresent,
    manifestDigestPresent:
      persistedVerificationPackageMetadata.signedManifestPresent,
    checksumIndexPresent:
      persistedVerificationPackageMetadata.checksumIndexPresent,
    auditExportIncluded:
      persistedVerificationPackageMetadata.auditExportIncluded ?? false,
    custodyExportIncluded:
      persistedVerificationPackageMetadata.custodyExportIncluded ?? false,
    accessExportIncluded:
      persistedVerificationPackageMetadata.accessExportIncluded ?? false,
  };
} else if (verificationPackageAvailable) {
  const inspectedVerificationPackageArtifacts =
    await inspectVerificationPackageArtifacts(
      latestVerificationPackage?.storageBucket ?? null,
      latestVerificationPackage?.storageKey ?? null
    );

  verificationPackageIntegrity = {
    available: true,
    version: latestVerificationPackage?.version ?? null,
    generatedAtUtc: latestVerificationPackage?.generatedAtUtc
      ? latestVerificationPackage.generatedAtUtc.toISOString()
      : null,
    packageType: latestVerificationPackage?.packageType ?? null,

    manifestPresent:
      inspectedVerificationPackageArtifacts?.manifestPresent ?? false,
    signedManifestPresent:
      inspectedVerificationPackageArtifacts?.signedManifestPresent ?? false,
    manifestDigestPresent:
      inspectedVerificationPackageArtifacts?.manifestDigestPresent ?? false,
    checksumIndexPresent:
      inspectedVerificationPackageArtifacts?.checksumIndexPresent ?? false,
    auditExportIncluded:
      inspectedVerificationPackageArtifacts?.auditExportIncluded ?? false,
    custodyExportIncluded:
      inspectedVerificationPackageArtifacts?.custodyExportIncluded ?? false,
    accessExportIncluded:
      inspectedVerificationPackageArtifacts?.accessExportIncluded ?? false,
  };

  /*
   * PUBLIC VERIFY WRITES NOTHING ABOUT THE PACKAGE (2026-09-29).
   *
   * This used to "backfill" `evidence.verificationPackageMetadata` from the ZIP
   * inspection on every unauthenticated GET. That column also carries the
   * governance marker `{ blocked: true, … }` written when policy refuses a
   * package, and the backfill REPLACED the whole object — so any anonymous
   * visitor could erase a governance block and move the record out of
   * "Package blocked" on the Reports page. A read path does not repair state;
   * the inspection result is returned in this response and nowhere else.
   */
} else {
  verificationPackageIntegrity = {
    available: false,
    version: latestVerificationPackage?.version ?? null,
    generatedAtUtc: latestVerificationPackage?.generatedAtUtc
      ? latestVerificationPackage.generatedAtUtc.toISOString()
      : null,
    packageType: latestVerificationPackage?.packageType ?? null,
    manifestPresent: false,
    signedManifestPresent: false,
    manifestDigestPresent: false,
    checksumIndexPresent: false,
    auditExportIncluded: false,
    custodyExportIncluded: false,
    accessExportIncluded: false,
  };
}

const snapshotTrustDecision =
  normalizeTrustDecisionSnapshot(latestReport?.trustDecisionSnapshot) ??
  normalizeTrustDecisionSnapshot(
    latestVerificationPackage?.trustDecisionSnapshot
  ) ??
  null;

    const { itemCount, storedPartCount } = await getEvidenceItemCounts(id);

        const parts = await prisma.evidencePart.findMany({
      where: { evidenceId: id },
      orderBy: { partIndex: "asc" },
      select: {
        id: true,
        partIndex: true,
        artifactClass: true,
        originalFileName: true,
        mimeType: true,
        sizeBytes: true,
        sha256: true,
        durationMs: true,
        storageBucket: true,
        storageKey: true,
        storageVersionId: true,
        privateRole: true,
        checklistStepId: true,
      },
    });

const reportPreviewMap = new Map<
  string,
  {
    previewDataUrl?: string | null;
    previewTextExcerpt?: string | null;
    previewCaption?: string | null;
  }
>();

if (Array.isArray(latestReport?.embeddedPreviewsSnapshot)) {
  for (const item of latestReport.embeddedPreviewsSnapshot) {
    if (
      item &&
      typeof item === "object" &&
      "id" in item &&
      typeof item.id === "string"
    ) {
      reportPreviewMap.set(item.id, {
        previewDataUrl:
          "previewDataUrl" in item && typeof item.previewDataUrl === "string"
            ? item.previewDataUrl
            : null,
        previewTextExcerpt:
          "previewTextExcerpt" in item &&
          typeof item.previewTextExcerpt === "string"
            ? item.previewTextExcerpt
            : null,
        previewCaption:
          "previewCaption" in item && typeof item.previewCaption === "string"
            ? item.previewCaption
            : null,
      });
    }
  }
}

// (2026-10-18) The page never offers originals because it is public: only a
// reviewer link whose creator granted originals does, and still only where the
// export gate allows. No environment setting widens a public page.
const publicVerifyAccessPolicy = resolveEvidenceContentAccessPolicyForSurface({
  configuredMode: disclosure.originalDownload ? "full_access" : "preview_only",
  surface: "public_verify",
});
const content = await buildPublicEvidenceContent({
  accessPolicy: publicVerifyAccessPolicy,
  labelSource: "PUBLIC",
  // The disclosure above already asked the workspace and export eligibility.
  originalReleaseAllowed: disclosure.originalDownload,
  previews: reportPreviewMap,
  evidence: {
    id: evidence.id,
    mimeType: evidence.mimeType,
    sizeBytes: evidence.sizeBytes,
    storageBucket: evidence.storageBucket,
    storageKey: evidence.storageKey,
    storageVersionId: evidence.storageVersionId ?? null,
    fileSha256: evidence.fileSha256,
    intakePlanJson: evidence.intakePlanJson ?? null,
    originalFileName: evidence.originalFileName ?? null,
    displayFileName: evidence.displayFileName ?? null,
    recordedAt: evidence.capturedAtUtc ?? evidence.createdAt,
    acquisitionMode: evidence.acquisitionMode ?? null,
  },
  parts,
});

    const recomputedFingerprintHash = sha256Hex(
      evidence.fingerprintCanonicalJson
    );
    const canonicalHashMatches =
      recomputedFingerprintHash === evidence.fingerprintHash;

    let signatureCryptographicallyValid = false;
    try {
      signatureCryptographicallyValid = ed25519VerifyHexSignature({
        messageHex: recomputedFingerprintHash,
        signatureBase64: evidence.signatureBase64,
        publicKeyPem: signingKey.publicKeyPem,
      });
    } catch {
      signatureCryptographicallyValid = false;
    }
    // AUD-013 / UC-TRUST-003 — THE validity resolver: a signature made with a
    // REVOKED key, or with a key other than the one bound to the record, is
    // not presented as valid (the revocation time is surfaced so a reviewer
    // sees "signed with a key revoked at T"); a rotated key stays valid. The
    // owner workspace and the worker's report and package resolve it the same.
    const signingKeyFacts = await loadRecordSigningKeyFacts(prisma, {
      keyId: evidence.signingKeyId,
      version: evidence.signingKeyVersion,
      recordSigningKeySha256: evidence.signingKeySha256 ?? null,
    });
    const signatureValidity = resolveRecordSignatureValidity({
      signed: true,
      cryptoValid: signatureCryptographicallyValid,
      key: signingKeyFacts.key,
      keyMatchesRecord: signingKeyFacts.keyMatchesRecord,
    });
    const signingKeyRevokedAtUtc = signatureValidity.revokedAtUtc;
    const signingKeyMatchesRecord = signingKeyFacts.keyMatchesRecord;
    const signatureValid = signatureValidity.presentlyTrusted;

    const publicVerifyTrustShared = await import("@proovra/shared");
    const publicVerifyParts = await prisma.evidencePart.findMany({
      where: { evidenceId: id },
      select: { partIndex: true, sha256: true, storageVersionId: true, clientSignals: true, artifactClass: true },
    });
    // UC-TRUST-001 — the unsigned digest columns must agree with the digests
    // the signed fingerprint certifies; a disagreement is an integrity failure.
    const digestColumnsMatchSignedFingerprint = publicVerifyTrustShared.digestColumnsMatchSignedFingerprint(
      {
        fingerprintCanonicalJson: evidence.fingerprintCanonicalJson,
        fileSha256: evidence.fileSha256,
        parts: publicVerifyParts.map((p) => ({ partIndex: p.partIndex, sha256: p.sha256 ?? null })),
      },
      sha256Hex,
    );

    /*
     * ET-SM-07 / UC-TRUST-005 / UC-TRUST-008 — THE STORED BYTES. The checks
     * above are made over PROOVRA's signed records; whether the stored file
     * (its pinned version) still matches the signed digest is only as fresh as
     * the last recheck. Only a passing recheck inside the short freshness
     * window is current; anything else asks the recheck authority for one now
     * (idempotent) and says "pending"/"last verified" rather than "Verified".
     * The state is an INPUT to the verdict below, not a row beside it.
     */
    const storedBytesCheckedAt = new Date();
    // UC-TRUST-008 — "current" needs every object the check read to be a pinned version.
    const storedBytesParts = publicVerifyParts.map((p) => ({ storageVersionId: p.storageVersionId ?? null }));
    // Named fields only — this route never spreads the evidence row (intake-customer-id contract).
    const storedBytesRow = {
      status: evidence.status,
      integrityVerifiedAtUtc: evidence.integrityVerifiedAtUtc,
      integrityCheckedAtUtc: evidence.integrityCheckedAtUtc,
      integrityCheckOutcome: evidence.integrityCheckOutcome,
      integrityCheckFailureCode: evidence.integrityCheckFailureCode,
      integrityRecheckRequestedAtUtc: evidence.integrityRecheckRequestedAtUtc,
      storageVersionId: evidence.storageVersionId ?? null,
      fileSha256: evidence.fileSha256 ?? null,
      parts: storedBytesParts,
    };
    let storedBytes = readStoredBytesIntegrity(storedBytesRow, storedBytesCheckedAt);
    if (storedBytes.state !== "verified_current" && storedBytes.state !== "failed") {
      const requested = await requestIntegrityRecheck(prisma, evidence.id, storedBytesCheckedAt).catch(() => false);
      if (requested) {
        storedBytes = readStoredBytesIntegrity(
          {
            status: evidence.status,
            integrityVerifiedAtUtc: evidence.integrityVerifiedAtUtc,
            integrityCheckedAtUtc: evidence.integrityCheckedAtUtc,
            integrityCheckOutcome: evidence.integrityCheckOutcome,
            integrityCheckFailureCode: evidence.integrityCheckFailureCode,
            integrityRecheckRequestedAtUtc: storedBytesCheckedAt,
            storageVersionId: evidence.storageVersionId ?? null,
            fileSha256: evidence.fileSha256 ?? null,
            parts: storedBytesParts,
          },
          storedBytesCheckedAt,
        );
      }
    }
    const storedBytesContradict = publicVerifyTrustShared.storedBytesIntegrityContradicts(storedBytes);

// ET-TSA-01: a STAMPED row whose token was never validated is presented as
// RECORDED_NOT_VALIDATED — never as a trusted timestamp.
const presentedTsa = presentedTsaStatus(evidence);
const normalizedTsaStatus = String(presentedTsa ?? "")
  .trim()
  .toUpperCase();

// F-29 (independent forward audit) — THE canonical proof status VALIDATED, never
// a list of raw words (GRANTED / VERIFIED / SUCCEEDED are "recorded, not validated").
const timestampStatusIsPositive = tsaProofStatusIsValidated(
  resolveTsaProofStatus({
    tsaStatus: evidence.tsaStatus,
    tsaValidatedAtUtc: evidence.tsaValidatedAtUtc,
    tsaFailureCode: evidence.tsaFailureCode,
    tsaTokenBase64: evidence.tsaTokenBase64,
  }),
);
void normalizedTsaStatus;

// The ONE comparison (2026-09-29): a missing imprint is unknown, not a
// mismatch, so it no longer fails overallIntegrity or reads as tampering.
const timestampDigestMatches: boolean | null = compareTimestampDigest({
  tsaStatus: presentedTsa,
  tsaMessageImprint: evidence.tsaMessageImprint,
  tsaInputDigestHex: evidence.tsaInputDigestHex,
  fileSha256: evidence.fileSha256,
});

    // (2026-10-13) THE OTS STATE — the same resolver the report and the
    // package use: the stored proof executed against the fingerprint digest.
    const otsInput = otsAnchoringInputFor(evidence, allCustodyEvents);
    const otsAnchoring: OtsAnchoring = resolveRecordOtsAnchoring(evidence, {
      submittedAtUtc: otsInput.submittedAtUtc,
    });
    const otsAnchoringView = toOtsAnchoringView(otsAnchoring);
    // F-29 (independent forward audit) — whether the proof commits to this
    // record's digest is THE OTS resolver's finding (PROOF_HASH_MISMATCH),
    // not a separate comparison of two stored columns.
    // false when the proof commits to another digest, or when the digest the
    // record says it submitted contradicts its fingerprint (fail closed);
    // true only when the resolver READ the proof and bound its committed
    // digest to the record; anything else is not stated (null).
    const otsHashMatches: boolean | null =
      (otsAnchoring.state === "FAILED" && otsAnchoring.failureCode === "PROOF_HASH_MISMATCH") ||
      (evidence.otsHash && evidence.fingerprintHash && evidence.otsHash.toLowerCase() !== evidence.fingerprintHash.toLowerCase())
        ? false
        : otsAnchoring.committedDigestHex
          ? true
          : null;

    /*
     * THE WHOLE CHAIN, NOT ITS FIRST 500 LINKS (audit M6; ET-CUS-13).
     * `allCustodyEvents` is the whole chain: the verdict walks every event
     * and every count is over all of them. Only the displayed timeline is
     * sliced, to the LATEST events (latestForDisplay).
     */
    const chainRecords = allCustodyEvents;
    const custodyChain = evaluateCustodyChain({
      evidenceId: id,
      records: chainRecords.map((ev) => ({
        sequence: ev.sequence,
        eventType: ev.eventType,
        atUtc: ev.atUtc,
        payload: ev.payload,
        prevEventHash: ev.prevEventHash,
        eventHash: ev.eventHash,
      })),
    });

    const storageProtection = await getStorageProtectionSummary(
      evidence.storageBucket,
      evidence.storageKey,
      {
        storageRegion: evidence.storageRegion,
        storageObjectLockMode: evidence.storageObjectLockMode,
        storageObjectLockRetainUntilUtc:
          evidence.storageObjectLockRetainUntilUtc,
        storageObjectLockLegalHoldStatus:
          evidence.storageObjectLockLegalHoldStatus,
      },
      // AUD-014 — read the sealed version: only that confirms the lock.
      { observe: true, versionId: evidence.storageVersionId ?? null }
    );

    const anchor = await getAnchorStatus(id);

const liveTrustDecision = buildEvidenceTrustDecision({
  evidence: {
    verificationStatus: evidence.verificationStatus ?? null,
    recordedIntegrityVerifiedAtUtc:
      evidence.recordedIntegrityVerifiedAtUtc?.toISOString() ?? null,
    fileSha256: evidence.fileSha256 ?? null,
    fingerprintHash: evidence.fingerprintHash ?? null,
    signatureBase64: evidence.signatureBase64 ?? null,
    signingKeyId: evidence.signingKeyId ?? null,
    publicKeyPem: signingKey.publicKeyPem ?? null,
    tsaStatus: presentedTsa ?? null,
    tsaFailureReason: evidence.tsaFailureReason ?? null,
    otsStatus: evidence.otsStatus ?? null,
    otsHash: evidence.otsHash ?? null,
    otsAnchoredAtUtc: evidence.otsAnchoredAtUtc?.toISOString() ?? null,
    otsCalendar: evidence.otsCalendar ?? null,
    // ET-OTS-04 — a bounded code on the public payload, never stored text.
    otsFailureReason: boundedOtsFailureCode(evidence.otsFailureReason),
    ...liveTrustFactsFor(evidence, signatureValid, custodyChain.valid, allCustodyEvents),
    signatureValidity,
    storageImmutable: storageProtection?.immutable ?? null,
    storageObjectLockMode: storageProtection?.mode ?? null,
    storageObjectLockRetainUntilUtc: storageProtection?.retainUntil ?? null,
    storageProtectionVerification: storageVerificationForTrust(storageProtection, allCustodyEvents),
    ...captureIdentityTrustInput(allCustodyEvents, evidence),
    verificationPackageVersion:
      latestVerificationPackage?.version ??
      evidence.verificationPackageVersion ??
      null,
    verificationPackageGeneratedAtUtc:
      latestVerificationPackage?.generatedAtUtc?.toISOString() ??
      evidence.verificationPackageGeneratedAtUtc?.toISOString() ??
      null,
    anchor: anchor
      ? {
          configured: anchor.configured,
          provider: anchor.provider,
          anchoredAtUtc: anchor.anchoredAtUtc,
          transactionId: anchor.transactionId,
        }
      : null,
  },
  custodyEvents: allCustodyEvents.map((event) => ({
    eventType: event.eventType,
    category: classifyCustodyEventType(event.eventType),
    eventHash: event.eventHash ?? null,
    prevEventHash: event.prevEventHash ?? null,
  })),
});

// ET-SEC-10 (Invariant F) — a stored snapshot is what was true when the
// report/package was issued. When the LIVE hash, signature or custody check
// fails now, the live decision is the truth and the snapshot may not mask it.
// UC-TRUST-005 — the stored-bytes state is an input to the headline: a gone or
// substituted original forces review; one not re-verified inside the freshness
// window never keeps a "high reliance" verdict.
// ONE FACT AUTHORITY ON THE PAGE (2026-10-17). Public Verify states the
// record as it is NOW: every status on the page — the matrix, the signals and
// the original-evidence checks — comes from the live decision, so a timestamp
// validated or a package sealed after a report was issued never reads
// "Not checked" in one place and "Verified" in another. What changed since the
// issued report is stated explicitly by trustDecisionConsistency.
// F-26a — THE one resolver the signed-in record page uses too.
const { trustDecision, source: trustDecisionConsistencySource } = resolvePresentedTrustDecision({
  liveTrustDecision,
  snapshotTrustDecision,
  snapshotFromReport: Boolean(latestReport?.trustDecisionSnapshot),
  canonicalHashMatches,
  signatureValid,
  custodyChainValid: custodyChain.valid,
  storedBytes,
  digestColumnsMatchSignedFingerprint,
});

const timestampLayerBlocksIntegrity = timestampDigestMatches === false;

// AUD-51 (2026-10-20) — THE live conclusion (shared overallIntegrityOf).
// UC-TRUST-001 / UC-TRUST-005 — the stored bytes and the digest columns count.
const overallIntegrity = overallIntegrityOf({
  canonicalHashMatches,
  signatureValid,
  custodyChainValid: custodyChain.valid,
  timestampDigestMatches: timestampLayerBlocksIntegrity ? false : null,
  otsHashMatches: otsHashMatches ?? null,
  digestColumnsMatchSignedFingerprint: digestColumnsMatchSignedFingerprint ?? null,
  storedBytesContradict,
});

    const responseVerificationStatus = evidence.verificationStatus ?? null;

    // Public-verify post-processing.
    //
    // Issue #2 (sampling removed) + Issue #4 (gate on finalized status) +
    // Issue #12 (separate analytics from forensic verification state).
    //
    // - Anonymous public hits NEVER write custody events. The forensic chain
    //   should not contain entries that imply a meaningful technical
    //   verification was performed by anyone with reviewer authority. The
    //   verification_views row + the new lastPublicVerifyViewAtUtc column
    //   carry the analytics signal cleanly.
    // - lastVerifiedAtUtc is reserved for meaningful verification events
    //   (report generation, explicit reviewer technical-verification action).
    //   It is NOT bumped by public-verify hits anymore.
    // - For pre-finalized records (status not in SIGNED/REPORTED), we still
    //   record the analytics view but do NOT update lastVerified* fields and
    //   do NOT include the analytics view if the record cannot meaningfully
    //   be verified yet. The verify response itself still serves the public
    //   page (which explains the not-yet-finalized state honestly).
    const custodyDisplayContext = {
      itemCount: content.summary.itemCount,
      structure: content.summary.structure,
      isIntake: resolveEvidenceAcquisition(evidence).mode === "SECURE_INTAKE_LINK",
    } as const;

    const mappedForensicEvents = latestForDisplay(forensicCustodyEvents).map((event) =>
      mapPublicCustodyEvent(event, custodyDisplayContext)
    );
    const mappedAccessEvents = latestForDisplay(accessCustodyEvents).map((event) =>
      mapPublicCustodyEvent(event, custodyDisplayContext)
    );

    // Phase 1 — apply public-verify identity exposure policy. The
    // default-redacted policy strips submittedByEmail entirely and
    // hides workspaceName / organizationName unless the operator
    // explicitly opted in via PUBLIC_VERIFY_EXPOSE_ATTRIBUTION=true.
    // organizationVerified (boolean) and submittedByAuthProvider
    // (the human label only, not the raw enum code) remain by
    // default — they communicate auth provenance without identifying
    // the organization.
    const identityExposure = getPublicVerifyIdentityExposure();
    if (!identityExposure.exposeAttribution) {
      req.log.info(
        {
          evidenceId: id,
          reason: identityExposure.reason,
          redacted: [
            "submittedByEmail",
            "workspaceName",
            "organizationName",
          ],
        },
        "public_verify.identity_redacted",
      );
    }
    // THE acquisition identity (creation-time custody snapshot). Every identity
    // field of the public overview reads it — never the record's columns,
    // which earlier report runs may have rewritten from current state.
    const acquisitionIdentity = resolveAcquisitionIdentitySnapshot({
      custodyEvents: allCustodyEvents,
      row: evidence,
      acquisitionMode: evidence.acquisitionMode ?? null,
    });
    // THE per-signal statement of this record (no score, no overall verdict):
    // the live/snapshot signals, the capture-time identity, the acquisition
    // channel, the latest published package's seal and this page itself.
    // (2026-10-18) ONE SEAL CHECK: the registered key's binding, and for a
    // legacy seal the stored package read back read-only (package-seal-check).
    const packageSealCheck = await resolvePackageSealCheck(latestVerificationPackage ?? null);
    const verificationMatrix = buildVerificationMatrix({
      signals: trustDecision?.signals ?? [],
      identity: acquisitionIdentity,
      acquisitionMode: evidence.acquisitionMode ?? null,
      acquisitionModeSource: evidence.acquisitionModeSource ?? null,
      packageSeal: packageSealCheck.fact,
      // The page states its disclosure; a reviewer share states its own profile.
      publication:
        identifierKind === "REVIEWER_SHARE"
          ? { kind: "REVIEWER_SHARE" }
          : { kind: "CANONICAL", disclosure: recordDisclosurePolicy.mode },
    });
    const overview = buildPublicVerifyOverview({
      acquisitionIdentity,
      evidence: {
        id: evidence.id,
title: evidence.title ?? evidence.displayFileName ?? evidence.originalFileName ?? null,
        type: evidence.type,
        status: evidence.status,
        verificationStatus: responseVerificationStatus,
        captureMethod: evidence.captureMethod ?? null,
        acquisitionMode: evidence.acquisitionMode ?? null,
        acquisitionModeSource: evidence.acquisitionModeSource ?? null,
        identityLevelSnapshot: (acquisitionIdentity.identityLevel as prismaPkg.IdentityLevel | null),
        // Phase 1 — PII redaction. submittedByEmail is ALWAYS null
        // on the public surface. maskPublicEmail (used downstream)
        // still leaked the domain, which is enough to identify the
        // submitter's organization for a journalist's source or an
        // insurance claimant. The mask is no longer reachable on
        // the public response path.
        submittedByEmail: null,
        submittedByAuthProvider: (acquisitionIdentity.authProvider as prismaPkg.AuthProvider | null),
        workspaceNameSnapshot: identityExposure.exposeAttribution
          ? acquisitionIdentity.workspaceName
          : null,
        organizationNameSnapshot: identityExposure.exposeAttribution
          ? acquisitionIdentity.organizationName
          : null,
        organizationVerifiedSnapshot: acquisitionIdentity.organizationVerified,
        mimeType: evidence.mimeType,
        createdAt: evidence.createdAt,
        capturedAtUtc: evidence.capturedAtUtc,
        uploadedAtUtc: evidence.uploadedAtUtc,
        signedAtUtc: evidence.signedAtUtc,
        recordedIntegrityVerifiedAtUtc:
          evidence.recordedIntegrityVerifiedAtUtc,
        // Phase D Blocker 1 — pass through the ACTUAL meaningful-verification
        // timestamp from the database. Do NOT inject the current page-view
        // time as "last verified". The current page-view time flows through
        // currentPublicVerifyViewAtUtc below.
        lastVerifiedAtUtc: evidence.lastVerifiedAtUtc,
        lastVerifiedSource: evidence.lastVerifiedSource ?? null,
        lastPublicVerifyViewAtUtc:
          evidence.lastPublicVerifyViewAtUtc ?? null,
        reviewReadyAtUtc: evidence.reviewReadyAtUtc,
verificationPackageGeneratedAtUtc:
  latestVerificationPackage?.generatedAtUtc ??
  evidence.verificationPackageGeneratedAtUtc,

verificationPackageVersion:
  latestVerificationPackage?.version ??
  evidence.verificationPackageVersion,
          latestReportVersion: evidence.latestReportVersion,
        reviewerSummaryVersion: evidence.reviewerSummaryVersion,
        reportGeneratedAtUtc: evidence.reportGeneratedAtUtc,
      },
      latestReport,
      itemCount,
      storageProtection,
      timestampStatus: presentedTsa,
      timestampDigestMatches,
      otsStatus: otsAnchoring.state,
      otsVerification: otsAnchoring.verification,
      overallIntegrity,
      chainOfCustodyPresent: forensicCustodyEvents.length > 0,
      anchor,
      contentSummary: content.summary,
      trustDecision,
      // Phase D Blocker 1 — surface the current page-view time as a
      // separate analytics field. The verify page renders this as
      // "Current public verify page view", NOT "Last verified".
      currentPublicVerifyViewAtUtc: verifiedAt,
    });

    const humanSummary = buildPublicVerifyHumanSummary({
      overview,
      canonicalHashMatches,
      signatureValid,
      custodyChainValid: custodyChain.valid,
      timestampDigestMatches,
      otsHashMatches,
      overallIntegrity,
      trustDecision,
    });

    const limitations = buildPublicVerifyLimitations();

    const reviewGuidance = buildPublicReviewGuidance({
      itemCount: content.summary.itemCount,
      previewableItemCount: content.summary.previewableItemCount,
      overallIntegrity,
    });

    const integrityProof: PublicVerifyIntegrityProof & {
      digestColumnsMatchSignedFingerprint: boolean | null;
      signingKeyRevokedAtUtc: string | null;
      signingKeyMatchesRecord: boolean | null;
      storedBytesCheck: string;
    } = {
  overallIntegrity,
  canonicalHashMatches,
  signatureValid,
  // UC-TRUST-001 / 003 / 008 — what the verdict also rests on.
  digestColumnsMatchSignedFingerprint,
  signingKeyRevokedAtUtc,
  signingKeyMatchesRecord,
  storedBytesCheck: publicVerifyTrustShared.storedBytesCheckStatusOf(storedBytes),
  custodyChainValid: custodyChain.valid,
  custodyChainMode: custodyChain.mode,
  custodyChainFailureReason: custodyChain.reason,
  timestampDigestMatches,
  otsHashMatches,
};

const custodyLifecycle = buildPublicCustodyLifecycle({
  forensicEvents: mappedForensicEvents,
  accessEvents: mappedAccessEvents,
  forensicEventCount: forensicCustodyEvents.length,
  accessEventCount: accessCustodyEvents.length,
});

const reportGeneratedAtUtc =
  latestReport?.generatedAtUtc ?? evidence.reportGeneratedAtUtc ?? null;

// AUD-51 (2026-10-20) — the cut-off is a SEQUENCE (shared), never a time.
const custodyCutoff = issuedReportCustodyCutoff(allCustodyEvents, latestReport, reportGeneratedAtUtc);
const forensicEventsAtReportGeneration = splitCustodyAtCutoff(forensicCustodyEvents, custodyCutoff).atIssue;
// (2026-10-18) What counts as a forensic change after issue: forensic events
// that are not administrative (a verification reference issued, the page's
// access or disclosure changed, is never an integrity change).
const forensicIntegrityEvents = forensicCustodyEvents.filter((ev) => isForensicIntegrityCustodyEventType(ev.eventType));
const forensicIntegrityEventsAtSnapshot = splitCustodyAtCutoff(forensicIntegrityEvents, custodyCutoff).atIssue;

const accessEventsAfterReportGeneration = splitCustodyAtCutoff(accessCustodyEvents, custodyCutoff).afterIssue;

const snapshotGeneratedAtUtc =
  trustDecisionConsistencySource === "REPORT_SNAPSHOT"
    ? latestReport?.generatedAtUtc ?? evidence.reportGeneratedAtUtc ?? null
    : trustDecisionConsistencySource === "VERIFICATION_PACKAGE_SNAPSHOT"
      ? latestVerificationPackage?.generatedAtUtc ??
        evidence.verificationPackageGeneratedAtUtc ??
        null
      : null;

const trustDecisionConsistency = buildTrustDecisionConsistency({
  snapshotTrustDecision,
  liveTrustDecision,
  source: trustDecisionConsistencySource,
  snapshotGeneratedAtUtc,
  latestReportGeneratedAtUtc:
    latestReport?.generatedAtUtc ?? evidence.reportGeneratedAtUtc ?? null,
  latestReportVersion:
    latestReport?.version ?? evidence.latestReportVersion ?? null,
  latestVerificationPackageGeneratedAtUtc:
    latestVerificationPackage?.generatedAtUtc ??
    evidence.verificationPackageGeneratedAtUtc ??
    null,
  latestVerificationPackageVersion:
    latestVerificationPackage?.version ??
    evidence.verificationPackageVersion ??
    null,
  forensicEventsAtSnapshot: forensicIntegrityEventsAtSnapshot.length,
  currentForensicEvents: forensicIntegrityEvents.length,
  accessEventsAfterSnapshot: accessEventsAfterReportGeneration.length,
});

verificationPackageIntegrity = withPackageSealState(verificationPackageIntegrity, latestVerificationPackage);
// ONE SEAL AUTHORITY: the package card states the same seal check as the
// matrix's package_signature row (a seal not bound to a registered PROOVRA key
// is "not checked" in both places).
{
  const sealRow = verificationMatrix.rows.find((r) => r.key === "package_signature");
  const completenessRow = verificationMatrix.rows.find((r) => r.key === "package_completeness");
  verificationPackageIntegrity = {
    ...verificationPackageIntegrity,
    sealCheck: sealRow?.status ?? "UNAVAILABLE",
    // The card prints the matrix's own sentences: the card and the matrix can
    // never state two different seal checks.
    sealStatement: sealRow?.statement ?? null,
    sealQualifiers: sealRow?.qualifiers ?? [],
    completenessCheck: completenessRow?.status ?? "UNAVAILABLE",
    completenessStatement: completenessRow?.statement ?? null,
  };
}

const { verificationSnapshot, liveAnchoring } =
  buildPublicVerifyConsistencySections({
    source: trustDecisionConsistencySource,
    trustDecisionSnapshot: snapshotTrustDecision,
    latestReport,
    latestVerificationPackage,
    verificationPackageIntegrity,
    currentOts: otsAnchoring,
    otsUpgradedAtUtc: evidence.otsUpgradedAtUtc
      ? evidence.otsUpgradedAtUtc.toISOString()
      : null,
    linkReportVersion: shareLink?.reportVersion ?? null,
    latestPackageReportVersion: latestVerificationPackage?.reportVersion ?? null,
  });

// AUD-51 (2026-10-20) — THE shared custody display counts (no redundant pairs).
const custodyDisplayCounts = buildCustodyDisplayCounts({
  forensicAtReportGeneration: forensicEventsAtReportGeneration.length,
  currentForensicEvents: forensicCustodyEvents.length,
  accessAfterReportGeneration: accessEventsAfterReportGeneration.length,
  currentAccessEvents: accessCustodyEvents.length,
  reportGeneratedAtUtc,
});

const technicalMaterials = buildTechnicalMaterials({
  evidence: {
    fileSha256: evidence.fileSha256,
    multipartManifestSha256: evidence.multipartManifestSha256 ?? null,
    hashSemantics: evidence.hashSemantics ?? null,
    fingerprintHash: evidence.fingerprintHash,
    signatureBase64: evidence.signatureBase64,
    signingKeyId: evidence.signingKeyId,
    signingKeyVersion: evidence.signingKeyVersion,
    tsaMessageImprint: evidence.tsaMessageImprint,
    tsaInputDigestHex: evidence.tsaInputDigestHex,
    tsaInputKind: evidence.tsaInputKind,
    otsProofBase64: usableOtsProofBase64(evidence),
  },
  publicKeyPem: signingKey.publicKeyPem,
  partsCount: parts.length,
});

const versioning: PublicVerifyVersioning = {
  latestReportVersion:
    latestReport?.version ?? evidence.latestReportVersion ?? null,
  latestReportGeneratedAtUtc: latestReport?.generatedAtUtc
    ? latestReport.generatedAtUtc.toISOString()
    : evidence.reportGeneratedAtUtc
      ? evidence.reportGeneratedAtUtc.toISOString()
      : null,
verificationPackageVersion:
  latestVerificationPackage?.version ??
  evidence.verificationPackageVersion ??
  null,

verificationPackageGeneratedAtUtc:
  latestVerificationPackage?.generatedAtUtc
    ? latestVerificationPackage.generatedAtUtc.toISOString()
    : evidence.verificationPackageGeneratedAtUtc
      ? evidence.verificationPackageGeneratedAtUtc.toISOString()
      : null,
        reviewerSummaryVersion: evidence.reviewerSummaryVersion ?? null,
  // F-33 (independent forward audit) — each entry says whether it is the
  // current version of its kind and what superseded it (one annotation).
  history: annotateArtifactHistory([
    ...issuedReportHistory.map((r) => ({
      kind: "report" as const,
      version: r.version,
      reportVersion: r.version,
      issuedAtUtc: r.generatedAtUtc ? r.generatedAtUtc.toISOString() : null,
    })),
    ...issuedPackageHistory.map((p) => ({
      kind: "package" as const,
      version: p.version,
      reportVersion: p.reportVersion ?? null,
      issuedAtUtc: p.generatedAtUtc ? p.generatedAtUtc.toISOString() : null,
    })),
  ]),
  linkReportVersion: shareLink?.reportVersion ?? null,
};
const defaultPreviewItem =
  content.items.find((item) => item.previewable && item.viewUrl) ??
  content.items.find((item) => item.viewUrl) ??
  content.primaryItem ??
  null;
const display = buildEvidenceDisplayDescriptor({
title: evidence.title ?? evidence.displayFileName ?? evidence.originalFileName ?? null,
  summary: content.summary,
  itemCount,
});

// AUD-51 (2026-10-20) — the capture context is drawn from THE canonical
// location state (the owner surface's): coordinates only for RECORDED, the
// state's own label (a provider-reported mock says so), never a parallel
// "has coordinates" rule with a fixed "Location recorded" label.
const publicLocation = buildEvidenceLocationState(evidence, allCustodyEvents);
const captureContext =
  publicLocation.state === "RECORDED" && publicLocation.coordinates
    ? {
        statusLabel: publicLocation.detail ? `${publicLocation.label} — ${publicLocation.detail}` : publicLocation.label,
        description: CAPTURE_LOCATION_CONTEXT_DESCRIPTION,
        lat: publicLocation.coordinates.lat,
        lng: publicLocation.coordinates.lng,
        accuracyMeters: publicLocation.coordinates.accuracyMeters,
        capturedAtUtc: evidence.capturedAtUtc
          ? evidence.capturedAtUtc.toISOString()
          : evidence.createdAt.toISOString(),
        deviceTimeIso: evidence.deviceTimeIso ?? null,
        source: publicLocation.sourceLabel ?? evidenceLocationSourceLabel(evidence.locationSource),
        externalMapUrl:
          buildCaptureLocationExternalMapUrl({
            lat: publicLocation.coordinates.lat,
            lng: publicLocation.coordinates.lng,
            accuracyMeters: publicLocation.coordinates.accuracyMeters,
          }) ?? null,
        legalBoundary: CAPTURE_LOCATION_LEGAL_BOUNDARY,
      }
    : null;

// Phase 31.12 — bounded public-safe media intelligence advisory.
// Returns null when there are no surfaceable signals OR when the
// projection fails. NEVER throws — the verify response is unchanged
// (other than `mediaIntelligenceAdvisory: null`) in the no-data
// case. The projection re-uses the canonical team-scoped read.
const mediaIntelligenceAdvisory = evidence.teamId
  ? await (async () => {
      try {
        const { projectVerifyMediaIntelligence } = await import(
          "../services/media-intelligence/verify-projection.service.js"
        );
        return await projectVerifyMediaIntelligence(
          { teamId: evidence.teamId!, evidenceId: evidence.id },
        );
      } catch {
        return null;
      }
    })()
  : null;

// UC-0 — THE public acquisition projection (`PublicVerifyAcquisition`,
// @proovra/shared). It replaced `captureTrust`, whose flat shape the page
// read through a nested `chain.*` path it never received. Always present for
// a verifiable record — a legacy record states "Not recorded", never a
// failure. Public-safe by construction (bounded enums, counts and server
// timestamps only). `evidence` was resolved from this route's token and has
// already passed every publication/integrity gate above.
const acquisition = await (async () => {
  try {
    const { loadPublicVerifyAcquisition } = await import("@proovra/shared-runtime");
    return await loadPublicVerifyAcquisition(prisma, evidence.id);
  } catch (err) {
    req.log.warn(
      { evidenceId: evidence.id, err: err instanceof Error ? err.name : "unknown" },
      "public_verify.acquisition_projection_failed",
    );
    return null;
  }
})();

// UC-PROV-003 — the validated capture-manifest facts the capture client
// reported, DATA-MINIMIZED for the public page (publicCaptureManifestFacts
// drops the private source URL and page title; the domain remains). Never
// throws; null when the record has no manifest facts.
const captureManifest = await (async () => {
  try {
    const { loadProvenanceChain } = await import("@proovra/shared-runtime");
    const chain = await loadProvenanceChain(prisma, evidence.id);
    return chain.captureManifestFacts
      ? publicVerifyTrustShared.publicCaptureManifestFacts(chain.captureManifestFacts)
      : null;
  } catch {
    return null;
  }
})();

// PHASE 12B (Evidence Operations) — bounded public-safe redaction
// projection. This is the CANONICAL public home of the redaction
// verification badge: the anonymous evidenceId probe
// GET /v1/redaction/public/verify/:evidenceId was deleted and its
// fields converged here, behind this route's rate limits, publication
// gate, integrity gate, destroyed gate, finalization gate, and audit.
// Workspace-anchored via teamId. Never throws; null when the record
// has no redaction project and no extracted video frames.
const redaction = await (async () => {
  try {
    const { projectVerifyRedaction } = await import(
      "../services/redaction/verify-redaction-projection.service.js"
    );
    return await projectVerifyRedaction({
      teamId: evidence.teamId ?? null,
      evidenceId: evidence.id,
    });
  } catch {
    return null;
  }
})();

// Enterprise Technical Metadata layer — privacy-safe Media / EXIF /
// Capture Environment projection. Never throws; null when no data.
const technicalMetadata = await (async () => {
  try {
    const { projectVerifyTechnicalMetadata } = await import(
      "../services/technical-metadata/verify-projection.service.js"
    );
    return await projectVerifyTechnicalMetadata({
      teamId: evidence.teamId ?? null,
      evidenceId: evidence.id,
    });
  } catch {
    return null;
  }
})();

/*
 * DECISION B (2026-09-29) — BASIC VERIFICATION IS NEVER WITHHELD FOR BILLING.
 *
 * Every published, non-revoked, non-destroyed link answers with the basic
 * projection: what the integrity checks established, the real chronology, and
 * whether a report/package has been issued — nothing else. The rich view (the
 * payload below: titles, previews, custody detail, technical materials) is
 * served only while the owner's commercial subject is entitled to issued
 * outputs. A lapsed subscription therefore turns a link BASIC; it never makes
 * a valid link claim the evidence does not exist, and it never exposes paid
 * material because a link is public.
 */
const pairedPackageForBasic = latestReport
  ? await prisma.verificationPackage.findFirst({
      where: primaryPublishedPackageWhere({ evidenceId: evidence.id, version: latestReport.version }),
      select: {
        version: true,
        reportVersion: true,
        generatedAtUtc: true,
        packageFormatVersion: true,
        // ET-PKG-02: the published check for a package a recipient holds.
        packageSha256: true,
        sealSigningKeySha256: true,
      },
    }).then((row) => (row ? asPublishedPackage(row) : null))
  : null;
// ET-SM-07 — `storedBytes` was resolved (and a recheck requested when it is
// not current) above, before the verdict, because it is an input to it.
const basicVerification = buildBasicVerification({
  now: verifiedAt,
  storedBytes,
  digestColumnsMatchSignedFingerprint,
  integrity: {
    fingerprintMatches: canonicalHashMatches,
    signatureValid,
    custodyChainValid: custodyChain.valid,
  },
  fileSha256: evidence.fileSha256 ?? null,
  fingerprintHash: evidence.fingerprintHash ?? null,
  // UC-PROV-001 — the server clock at record creation; projected as
  // `serverReceivedAtUtc`, never as a device-declared capture time.
  capturedAtUtc: evidence.capturedAtUtc ?? null,
  deviceTimeIso: evidence.deviceTimeIso ?? null,
  signedAtUtc: evidence.signedAtUtc ?? null,
  tsaStatus: presentedTsa ?? null,
  tsaTokenPresent: Boolean(evidence.tsaTokenBase64),
  tsaFailureCode: evidence.tsaFailureCode ?? null,
  tsaImprintMatches: timestampDigestMatches ?? null,
  tsaGenTimeUtc: evidence.tsaGenTimeUtc ?? null,
  // (2026-10-13) The OTS record for the one resolver (resolveOtsAnchoring).
  ots: otsInput,
  latestReport: latestReport
    ? { version: latestReport.version, generatedAtUtc: latestReport.generatedAtUtc, pdfSha256: latestReport.pdfSha256 ?? null }
    : null,
  pairedPackage: pairedPackageForBasic,
});
const link = shareLink
  ? {
      kind: "SHARE_TOKEN" as const,
      expiresAtUtc: shareLink.expiresAtUtc ? shareLink.expiresAtUtc.toISOString() : null,
    }
  : {
      kind: "LEGACY_RECORD_ID" as const,
      // A legacy link says when it stops working, so its holder can ask the
      // owner for a share link before it does.
      expiresAtUtc: evidence.legacyVerifyUuidUntilUtc ? evidence.legacyVerifyUuidUntilUtc.toISOString() : null,
    };
/*
 * THE CANONICAL IDENTITY ON THE PAGE. Whichever identifier opened it, the page
 * states the record's permanent reference and when it was checked; the link
 * kind says how it was reached. The tier and the disclosure below are the
 * same for every identifier of the record.
 */
const canonicalVerificationFacts = {
      reference: canonical.reference,
      status: "AVAILABLE" as const,
      issuedAtUtc: canonical.issuedAtUtc ? canonical.issuedAtUtc.toISOString() : null,
      checkedAtUtc: verifiedAt.toISOString(),
      signature: {
        keyId: evidence.signingKeyId ?? null,
        keyVersion: evidence.signingKeyVersion ?? null,
        keyFingerprintSha256: evidence.signingKeySha256 ?? null,
      },
      preservation: {
        objectLockMode: evidence.storageObjectLockMode ?? null,
        retainUntilUtc: evidence.storageObjectLockRetainUntilUtc
          ? evidence.storageObjectLockRetainUntilUtc.toISOString()
          : null,
      },
      lastUpdatedAtUtc: latestReport?.generatedAtUtc ? new Date(latestReport.generatedAtUtc).toISOString() : null,
      limitations: [
        // REPORT-010 — read from this answer's own decision, so a link that
        // really offers the files never carries a sentence denying it.
        disclosure.originalDownload
          ? "This page verifies the record and its artifacts. This reviewer link also offers the original evidence files its creator granted."
          : "This page verifies the record and its artifacts. It does not publish the original evidence files.",
        "Verification states what PROOVRA's records and stored proofs show; it is not a legal finding.",
      ],
    };
/*
 * THE RECORD FACTS (2026-10-18), named for what they are: the permanent
 * Verification reference (never an "Evidence ID"), the record's kind (a
 * multipart record is a package of N items, never its first part's MIME
 * type), when the latest report was ISSUED and when the stored file was last
 * RECHECKED — two different facts — and identity as observed at capture
 * beside identity as the latest report stated it. Identity that exists but is
 * not disclosed says so; it is never "Not recorded".
 */
const identityWithheld = !identityExposure.exposeAttribution;
const recordFacts = {
  verificationReference: canonical.reference,
  recordKindLabel:
    itemCount > 1 ? multipartRecordKindLabel(itemCount) : `Single item · ${evidence.mimeType ?? "type not recorded"}`,
  itemCount,
  reportIssuedAtUtc: latestReport?.generatedAtUtc ? latestReport.generatedAtUtc.toISOString() : null,
  reportVersion: latestReport?.version ?? null,
  storedFileLastRecheckedAtUtc: storedBytes.lastCheckedAtUtc ?? null,
  storedFileRecheck: publicVerifyTrustShared.storedBytesCheckStatusOf(storedBytes),
  checkedAtUtc: verifiedAt.toISOString(),
  identity: {
    disclosure: identityWithheld ? ("WITHHELD" as const) : ("SHOWN" as const),
    statement: identityWithheld ? WITHHELD_BY_DISCLOSURE_POLICY : null,
    captureTime: overview.identitySnapshot ?? null,
    atReportTime: latestReport
      ? {
          reportVersion: latestReport.version,
          identityLevel: latestReport.identityLevelSnapshot ?? null,
          authProvider: latestReport.submittedByAuthProviderSnapshot
            ? mapAuthProviderLabel(latestReport.submittedByAuthProviderSnapshot)
            : null,
        }
      : null,
  },
};
// A record-id link keeps its own kind (it says when its grace ends); so does a
// reviewer share (it says when it expires).
const pageLink =
  canonical.via === "REFERENCE" || canonical.via === "LEGACY_REPORT_TOKEN"
    ? { kind: "CANONICAL" as const, expiresAtUtc: null }
    : link;

/*
 * THE COMPLETE PUBLIC FACT SET. Nothing here is sent as is: the projection
 * below (projectPublicVerification) is the only authority on which of these
 * facts leave, under the disclosure decided above.
 */
const fullFacts = {
  tier: "RICH" as const,
  basicVerification,
  link: pageLink,
  canonicalVerification: canonicalVerificationFacts,
  recordFacts,
  mediaIntelligenceAdvisory,
  acquisition,
  // UC-PROV-003 — reported by the capture client; public-safe (no source URL / title).
  captureManifest,
  // PHASE 12B — redaction verification badge.
  redaction,
  technicalMetadata,
  trustDecision,
  verificationMatrix,
trustDecisionConsistency,
  verificationSnapshot,
  liveAnchoring,
  verificationPackageIntegrity,
trustDecisionSource: trustDecision ? "LIVE_VERIFICATION" : "UNAVAILABLE",
trustDecisionSnapshot: {
  reportVersion: latestReport?.version ?? null,
  reportGeneratedAtUtc: latestReport?.generatedAtUtc
    ? latestReport.generatedAtUtc.toISOString()
    : null,
  verificationPackageVersion: latestVerificationPackage?.version ?? null,
  verificationPackageGeneratedAtUtc: latestVerificationPackage?.generatedAtUtc
    ? latestVerificationPackage.generatedAtUtc.toISOString()
    : null,
},
// Phase 2 — canonical OutputContext shape. The public verify
// endpoint is a PUBLIC_VERIFY_LIVE output; the snapshot-vs-live
// distinction is explicit in this field so Phase 3 UI can render
// "Verdict source: REPORT_SNAPSHOT (as of …)" cleanly without
// re-deriving the semantics in the page.
// Live-delta materials are the categories that may have advanced
// since the sealed snapshot — custody chain (append-only) and OTS
// anchoring (live-updating-after-snapshot).
outputContext: ((): CanonicalOutputContext => {
  const snapshotGen =
    latestReport?.generatedAtUtc?.toISOString() ??
    latestVerificationPackage?.generatedAtUtc?.toISOString() ??
    null;
  return {
    outputType: "PUBLIC_VERIFY_LIVE",
    isSnapshotOutput: false,
    isLiveOutput: true,
    snapshotGeneratedAtUtc: snapshotGen,
    liveObservedAtUtc: new Date().toISOString(),
    // AUD-48 (2026-10-20) — THE live-delta categories (shared), TSA included.
    liveDeltaMaterials: [...LIVE_DELTA_MATERIALS],
    legalBoundary: buildCanonicalLegalBoundaryMaterial()
      .publicVerifyBoundary,
  };
})(),
  contentAccessPolicy: publicVerifyAccessPolicy,
    contentExposureDecision: {
    mode: publicVerifyAccessPolicy.mode,
    allowContentView: publicVerifyAccessPolicy.allowContentView,
    allowDownload: publicVerifyAccessPolicy.allowDownload,
    rationale:
      publicVerifyAccessPolicy.mode === "metadata_only"
        ? "Public verification access is restricted to integrity and metadata review."
        : publicVerifyAccessPolicy.mode === "preview_only"
          ? "Public verification access allows controlled preview without unrestricted download."
          : "Public verification access allows reviewer-facing preview and download according to the configured policy.",
  },
  certifications: publicCertifications,
  display,
  captureContext,
  locationState: publicLocationState(publicLocation),
  overview,
  humanSummary,
  evidenceContent: {
    summary: content.summary,
    items: content.items,
    // Wire contract D — ONE recording item; its parts + capture record are technical.
    artifacts: toPublicArtifactProjection(
      content.artifacts,
      continuousRecordingTextOf(evidence.acquisitionMode, allCustodyEvents),
      publicAudioNotRecordedOf(publicVerifyParts),
    ),
    primaryItem: content.primaryItem,
defaultPreviewItemId: defaultPreviewItem?.id ?? null,
      previewPolicy: content.previewPolicy,
  },
  integrityProof,
  custodyLifecycle,
  custodyDisplayCounts,
  legalAssessment: {
    limitations,
    reviewGuidance,
  },
  storageAndTimestamping: {
    storage: storageProtection,
    tsa: {
      status: presentedTsa,
      // UC-TRUST-002 — VALIDATED / RECORDED_NOT_VALIDATED / FAILED / …
      // ONE TSA AUTHORITY: a kept token whose validation was never performed
      // (no trust anchor) is "recorded, not validated" here exactly as the
      // matrix and the signal state it — never "failed".
      // (2026-10-20, AUD-14) the canonical proof status IS the trust
      // authority's reading now — no local patch over it.
      proofStatus: publicVerifyTrustShared.resolveTsaProofStatus(evidence),
      // AUD-17: the token's own serial and time are facts only when it was
      // validated; otherwise its claims, and the page says so.
      tokenClaimsBasis: publicVerifyTrustShared.tsaTokenClaimsBasis(publicVerifyTrustShared.resolveTsaProofStatus(evidence)),
      provider: evidence.tsaProvider,
      url: evidence.tsaUrl,
      serialNumber: evidence.tsaSerialNumber,
      genTimeUtc: evidence.tsaGenTimeUtc
        ? evidence.tsaGenTimeUtc.toISOString()
        : null,
      hashAlgorithm: evidence.tsaHashAlgorithm,
messageImprint: evidence.tsaMessageImprint,
      inputDigestHex: evidence.tsaInputDigestHex ?? evidence.fileSha256,
      inputKind: evidence.tsaInputKind ?? null,
      legacyMode: !evidence.tsaInputDigestHex,
      // AUD-48 (2026-10-20) — the canonical note for the recorded failure
      // code; the provider's raw response text never leaves the server.
      failureReason: tsaFailureNote(evidence.tsaFailureCode ?? null, Boolean(evidence.tsaFailureReason)),
digestMatchesTimestampInput: timestampDigestMatches,
// F-29 — the token certifies the FILE digest only when it was asked to
// (tsaInputKind FILE_SHA256); a package-digest token is compared by
// digestMatchesTimestampInput and is never a spurious "does not match the file".
digestMatchesFileHash:
  timestampStatusIsPositive && evidence.fileSha256 && evidence.tsaMessageImprint && (evidence.tsaInputKind ?? "FILE_SHA256") === "FILE_SHA256"
    ? evidence.tsaMessageImprint.toLowerCase() === evidence.fileSha256.toLowerCase()
    : null,
digestCheckConclusive: timestampDigestMatches !== null,
timestampAvailable: timestampStatusIsPositive,
timestampedDigestLabel:
  getTimestampDigestLabel({
    // Stored parts (the digest's input), never the user item count.
    itemCount: storedPartCount,
    tsaInputKind: evidence.tsaInputKind,
  }),
timestampedDigestNote:
  evidence.tsaInputKind && evidence.tsaInputKind !== "FILE_SHA256"
    ? "This value may differ from the original file SHA-256 when the timestamp is applied to the composite digest of a multipart record."
    : null,
    },
    // (2026-10-13) THE WIRE CONTRACT: exactly the shared view (clients read
    // it with readOtsAnchoringView), plus operational siblings that are not
    // state. No bucket, storage key, credential or URL.
    ots: {
      ...otsAnchoringView,
      calendar: evidence.otsCalendar ?? null,
      proofPresent: Boolean(usableOtsProofBase64(evidence)),
      lastUpdatedAtUtc:
        evidence.otsUpgradedAtUtc?.toISOString() ?? otsAnchoringView.anchoredAtUtc ?? null,
    },
    anchor,
  },
  // UC-PROV-001 — every time, named by what observed it.
  provenanceTime: publicVerifyTrustShared.buildProvenanceTimeline({
    serverReceivedAtUtc: evidence.capturedAtUtc,
    recordCreatedAtUtc: evidence.createdAt,
    finalizedAtUtc: evidence.signedAtUtc,
    deviceTimeIso: evidence.deviceTimeIso ?? null,
    tsa: {
      status: evidence.tsaStatus,
      validatedAtUtc: evidence.tsaValidatedAtUtc,
      genTimeUtc: evidence.tsaGenTimeUtc,
      tokenPresent: Boolean(evidence.tsaTokenBase64),
      failureCode: evidence.tsaFailureCode ?? null,
    },
    ots: otsInput,
  }),
  technicalMaterials,
  versioning,
};

// A link can narrow the projection, never widen it. The BASIC tier never
// describes who submitted the record.
const body =
  richVerifyEntitled && shareLink?.projection !== "BASIC"
    ? projectPublicVerification(fullFacts as unknown as Record<string, unknown>, disclosure, {
        attributionExposed: identityExposure.exposeAttribution,
      })
    : projectBasicPublicVerification(
        { ...fullFacts, tier: "BASIC", verificationMatrix: withholdIdentityRows(verificationMatrix) } as unknown as Record<string, unknown>,
        disclosure,
      );

/*
 * THE WRITES (2026-10-18) — only now, after the final access, tier and
 * disclosure decision: the original release (counted from what this answer
 * actually carries), the analytics view, the debounced VERIFY_VIEWED custody
 * event and the success audit.
 */
/*
 * ET-PKG-07 — THE LINK IS USED HERE, once every gate above has passed and the
 * answer is built, so a request that fails on the way does not spend a use
 * (REPORT-013). The use is counted and dated; with a use limit the increment is
 * conditional, so the request that would exceed it gets the same 410 a spent
 * link gets, and the URLs built for it never leave. What the caller is told
 * about the link is its kind and when it stops working — never its audience or
 * who made it.
 */
if (shareLink && !(await recordVerificationShareUse(prisma, shareLink, verifiedAt, verifyViewSession))) {
  return reply.code(410).send(verificationLinkGoneBody("EXHAUSTED"));
}
const originalUrlsIssued = Array.isArray((body.evidenceContent as { items?: unknown[] } | undefined)?.items)
  ? ((body.evidenceContent as { items: Array<{ viewUrl?: unknown }> }).items).filter((i) => typeof i.viewUrl === "string").length
  : 0;
// ET-CUS-07: original URLs handed to an anonymous viewer are an access fact.
await recordOriginalRelease({
  evidenceId: evidence.id,
  actorUserId: null,
  channel: "public_verify",
  originalUrlsIssued,
  ip: req.ip,
  userAgent: req.headers["user-agent"],
  // PRO-O1-03 — one release event per link per window, not per answer.
  coalesceKey: shareLink?.id ?? null,
});
    const evidenceStatusForGate = evidence.status as
      | prismaPkg.EvidenceStatus
      | null;
    const isFinalizedForVerify =
      evidenceStatusForGate === EvidenceStatus.SIGNED ||
      evidenceStatusForGate === EvidenceStatus.REPORTED;

    if (isFinalizedForVerify) {
      // Phase 32.7.1 — BLOCKER FIX. The previous implementation
      // awaited a `prisma.$transaction([evidence.update,
      // verificationView.create])` here, blocking the public verify
      // response on two analytics writes. Under Neon connection
      // pressure the transaction failed to start within the pooler
      // window, raising
      //   "Unable to start a transaction in the given time"
      // and propagating to Sentry as a high-priority issue. The
      // verify response then returned 500 even though the actual
      // verification data was already read successfully above.
      //
      // The two writes are ANALYTICS-ONLY:
      //   * `lastPublicVerifyViewAtUtc` is a UI timestamp; it does
      //     NOT imply a meaningful technical verification.
      //   * `verificationView.create()` is a view-counter row used
      //     by the access export in the verification package.
      //
      // Neither needs atomicity, neither needs to block the
      // response, and a failure on either is non-forensic.
      //
      // The fix:
      //   1. Drop the `$transaction` wrapper. Each write becomes an
      //      independent statement, releasing its pool slot as soon
      //      as the single statement completes.
      //   2. Fire-and-forget. The response now does not await.
      //   3. Failures log a bounded WARN line and do NOT propagate
      //      to Sentry (no `captureException`).
      //
      // Custody / audit / forensic semantics: UNCHANGED. The
      // `auditVerificationAction()` call below remains, and it
      // already wraps its own platform-audit-log append in a
      // fire-and-forget `.catch(() => null)`.
      //
      // Phase A3 — additionally, append a DEBOUNCED `VERIFY_VIEWED`
      // custody event so the forensic timeline records that the
      // evidence was publicly viewed at all, WITHOUT spamming the
      // chain on refresh storms. Debounce: at most one VERIFY_VIEWED
      // per evidence per 24h. The previous `lastPublicVerifyViewAtUtc`
      // value is the natural debounce gate. The payload is bounded
      // (no IP, no user agent, no fingerprinting) so the privacy
      // posture stays clean.
      // ET-PKG-09 — an anonymous view keeps no personal data: the masked
      // network prefix only (maskIp; private/reserved -> null) and no user
      // agent. Nothing reads either column; they were raw PII with no
      // retention (migration 20280811000000 anonymizes the historical rows).
      const viewerNetwork = maskIp(trustedClientIp(req));
      const debounceMs = 24 * 60 * 60 * 1000;
      const authedUserId =
        (req as FastifyRequest & { user?: { sub?: string } }).user?.sub ??
        null;
      void (async () => {
        // ET-PKG-09 — the debounce is ONE conditional write: only the request
        // that moves lastPublicVerifyViewAtUtc across the 24h gap (or sets it
        // first) emits VERIFY_VIEWED. Deciding from the value read at the top
        // of the handler let concurrent first views both append.
        let shouldEmitVerifyViewed = false;
        const results = await Promise.allSettled([
          (async () => {
            const claimed = await prisma.evidence.updateMany({
              where: {
                id,
                OR: [
                  { lastPublicVerifyViewAtUtc: null },
                  { lastPublicVerifyViewAtUtc: { lte: new Date(verifiedAt.getTime() - debounceMs) } },
                ],
              },
              data: { lastPublicVerifyViewAtUtc: verifiedAt },
            });
            shouldEmitVerifyViewed = claimed.count === 1;
            if (!shouldEmitVerifyViewed) {
              // B5B-F-505 (free audit 0ea0) — inside the 24h window the "last
              // public view" time is coalesced to one write per minute: a
              // conditional update that matches nothing during a refresh storm,
              // instead of an UPDATE (and a row lock on the evidence row) for
              // every anonymous view. The per-view analytics row below stays.
              await prisma.evidence.updateMany({
                where: {
                  id,
                  lastPublicVerifyViewAtUtc: { lt: new Date(verifiedAt.getTime() - PUBLIC_VIEW_TIME_COALESCE_MS) },
                },
                data: { lastPublicVerifyViewAtUtc: verifiedAt },
              });
            }
          })(),
          prisma.verificationView.create({
            data: {
              evidenceId: id,
              viewerType: VerificationViewerType.PUBLIC,
              viewerUserId: null,
              accessMode: "public_verify",
              ipAddress: viewerNetwork,
              userAgent: null,
            },
          }),
        ]);
        const failures = results
          .map((r, i) => (r.status === "rejected" ? { i, r } : null))
          .filter((x): x is { i: number; r: PromiseRejectedResult } => x !== null);
        if (failures.length > 0) {
          for (const { i, r } of failures) {
            const which = i === 0 ? "evidence.lastPublicVerifyViewAtUtc" : "verificationView";
            req.log.warn(
              {
                evidenceId: id,
                err:
                  r.reason instanceof Error
                    ? r.reason.message.slice(0, 200)
                    : String(r.reason).slice(0, 200),
                code:
                  r.reason instanceof Error && "code" in r.reason
                    ? (r.reason as { code?: string }).code ?? null
                    : null,
                surface: which,
              },
              "public_verify.access_log_failed",
            );
          }
        }

        // Phase A3 — debounced VERIFY_VIEWED custody event. Append
        // ONLY when we're outside the debounce window. The bump
        // metric distinguishes emit vs debounce so dashboards see
        // both signals.
        try {
          const mod = await import("@proovra/shared-runtime/ops");
          if (shouldEmitVerifyViewed) {
            await appendCustodyEvent({
              evidenceId: id,
              eventType: prismaPkg.CustodyEventType.VERIFY_VIEWED,
              payload: {
                visibility: "public_verify",
                viewerType: authedUserId ? "authenticated" : "anonymous",
                source: "public_verify_page",
                viewedAtUtc: verifiedAt.toISOString(),
              } satisfies prismaPkg.Prisma.InputJsonValue,
            });
            mod.bump("public_verify_viewed_emitted_total");
          } else {
            mod.bump("public_verify_viewed_debounced_total");
          }
        } catch (custodyErr) {
          // Custody append is best-effort; never breaks the verify
          // response. Bounded log only.
          req.log.warn(
            {
              evidenceId: id,
              err:
                custodyErr instanceof Error
                  ? custodyErr.message.slice(0, 200)
                  : String(custodyErr).slice(0, 200),
              surface: "verify_viewed_custody_append",
            },
            "public_verify.custody_append_failed",
          );
        }
      })().catch((err) => {
        // Defensive: the inner block already swallows. This catch
        // exists for the truly pathological case where the IIFE
        // itself rejects before reaching the inner try.
        req.log.warn(
          {
            evidenceId: id,
            err: err instanceof Error ? err.message : String(err),
          },
          "public_verify.access_log_iife_failed",
        );
      });
    }

    auditVerificationAction(req, {
      userId: null,
      action: "verification.page_opened",
      outcome: "success",
      resourceId: id,
      teamId: evidence.teamId,
      metadata: {
        evidenceId: id,
        overallIntegrity,
        finalizedForVerify: isFinalizedForVerify,
        // Sampling removed: public verify never writes custody events.
        custodyEventSampled: false,
      },
    });


return reply.code(200).send(body);
  });
}
