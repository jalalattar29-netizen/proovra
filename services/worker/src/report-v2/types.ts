import type {
  AcquisitionIdentitySnapshot,
  CustodyLabelHints,
  EvidenceLocationState,
  EvidenceLocationTone,
  OtsState,
  RecordSignatureValidityState,
  StorageProtectionVerificationState,
} from "@proovra/shared";
import type {
  TrustDecision,
  TrustDecisionTone,
  TrustSignal,
  TrustSignalStatus,
  ReviewerArtifactRoleSource,
  VerificationMatrix,
} from "@proovra/shared";
import type { IntelligenceSummarySection } from "./sections/intelligence-summary.js";
import type { DerivedReviewSection } from "./sections/derived-review.js";
import type { LifecycleSummaryData } from "./sections/lifecycle-summary.js";

export type ReportArtifactMode = "external" | "internal";
export type PresentationMode = "simple" | "medium" | "heavy";
export type ReportVariant = "compact" | "balanced" | "full";

export type ReportEvidenceAssetKind =
  | "image"
  | "video"
  | "audio"
  | "pdf"
  | "text"
  | "other";

export type ReportEvidenceAsset = {
  id: string;
  index: number;
  label: string;
  originalFileName: string | null;
  mimeType: string | null;
  kind: ReportEvidenceAssetKind;
  duplicateDigest?: {
  groupId: string;
  groupNumber: number;
  groupSize: number;
  matchingFileNames: string[];
} | null;
  sizeBytes: string | null;
  durationMs: number | null;
  sha256: string | null;
  isPrimary: boolean;
  previewable: boolean;
  downloadable: boolean;
  viewUrl: string | null;
  displaySizeLabel: string | null;
  previewRole?:
    | "primary_preview"
    | "secondary_preview"
    | "download_only"
    | "metadata_only";
  embedPreference?:
    | "image"
    | "pdf_first_page"
    | "audio_placeholder"
    | "video_placeholder"
    | "text_excerpt"
    | "metadata_only";
  artifactRole?: "primary_evidence" | "supporting_evidence" | "attachment";
  artifactRoleSource?: ReviewerArtifactRoleSource;
  checklistStepId?: string | null;
  checklistStepLabel?: string | null;
  /** B4-F-206 — "No audio was recorded…" for a video whose client stated it. */
  audioNotRecordedStatement?: string | null;
  originalPreservationNote?: string | null;
  reviewerRepresentationLabel?: string | null;
  reviewerRepresentationNote?: string | null;
  verificationMaterialsNote?: string | null;
  previewDataUrl?: string | null;
  previewTextExcerpt?: string | null;
  previewCaption?: string | null;
  /**
   * Wire contract D (2026-10-29) — set on the ONE item a continuous screen
   * recording is; `technicalParts` are its stored parts in part order.
   */
  userItemKind?: "recording" | "file";
  recordingLayout?: "SINGLE_FILE" | "SEGMENTED" | null;
  technicalParts?: ReportTechnicalPart[] | null;
};

export type ReportTechnicalPart = {
  partIndex: number;
  sha256: string | null;
  sizeBytes: string | null;
  displaySizeLabel: string | null;
  mimeType: string | null;
};

/** Contract A — THE shared wording (continuousRecordingAcquisitionText). */
export type ReportContinuousRecording = {
  layout: "SINGLE_FILE" | "SEGMENTED";
  statement: string;
  observedByProovra: string;
  audioStatement: string | null;
};

/** COMBINE — the derived combined review video's lineage facts (never an original). */
export type ReportCombinedRecording = {
  derivedSha256: string | null;
  sourceSegmentCount: number;
  completeness: "COMPLETE" | "PARTIAL";
  gapCount: number;
  /** Sum of the gaps whose length is known. */
  gapTotalMs: number;
  gapDurationUnknown: boolean;
  generatedAtUtc: string | null;
};

/** Wire contract D — a CAPTURE_MANIFEST part: technical appendix only. */
export type ReportCaptureRecord = {
  id: string;
  partIndex: number;
  label: string;
  mimeType: string | null;
  sizeBytes: string | null;
  sha256: string | null;
};

export type PreviewRenderKind =
  | "image"
  | "document"
  | "text"
  | "video"
  | "audio"
  | "placeholder";

export type PresentationEvidenceItem = {
  asset: ReportEvidenceAsset;
  previewRenderKind: PreviewRenderKind;
  hasRenderablePreview: boolean;
  prominent: boolean;
};

export type ReportEvidenceContentSummary = {
  structure: "single" | "multipart";
  itemCount: number;
  previewableItemCount: number;
  downloadableItemCount: number;
  imageCount: number;
  videoCount: number;
  audioCount: number;
  pdfCount: number;
  textCount: number;
  otherCount: number;
  primaryKind: ReportEvidenceAssetKind | null;
  primaryMimeType: string | null;
  totalSizeBytes: string | null;
  totalSizeDisplay: string | null;
};

export type ReportPreviewPolicy = {
  contentVisible: boolean;
  previewEnabled: boolean;
  downloadableFromVerify: boolean;
  rationale: string;
  privacyNotice: string;
};

export type ReportReviewGuidance = {
  reviewerWorkflow: string[];
  contentReviewNote: string;
  legalAssessmentNote: string;
  integrityAssessmentNote: string;
  multipartReviewNote: string;
};

export type ReportLegalLimitations = {
  short: string;
  detailed: string;
};

export type ReportAnchorSummary = {
  mode:
    | "not_configured"
    | "bitcoin_anchoring_pending"
    | "anchored"
    | "failed"
    | "off"
    | "ready"
    | "active";
  provider: string | null;
  configured: boolean;
  anchorHash: string | null;
  transactionId: string | null;
  anchoredAtUtc: string | null;
  /**
   * (2026-10-13) The canonical OpenTimestamps state this report STATED, and
   * the proof it was resolved from — read back to decide the one automatic
   * version when the proof later anchors (ots-anchored-version.ts).
   */
  otsState?: OtsState | null;
  otsProofSha256?: string | null;
};

export type ReportCertificationSnapshot = {
  declarationType?: string | null;
  status?: string | null;
  version?: number | null;
  requestedAtUtc?: string | null;
  attestedAtUtc?: string | null;
  attestorName?: string | null;
  attestorTitle?: string | null;
  attestorOrganization?: string | null;
  certificationHash?: string | null;
  revokedAtUtc?: string | null;
} | null;

export type ReportEvidence = {
  /** Context read for this issued PDF version; never part of public acquisition JSON. */
  intakeReceipt?: import("./intake-receipt.js").ReportIntakeReceipt | null;
  id: string;
  title?: string | null;
  type?: string | null;
  status: string;
  verificationStatus?: string | null;
  /** Legacy STRUCTURE field — not acquisition. */
  captureMethod?: string | null;
  /**
   * UC-0 — the acquisition mode snapshotted for THIS report version
   * (incl. LEGACY_NOT_RECORDED). The only input to acquisition labels.
   */
  acquisitionMode?: string | null;
  /** AUD-52 — how the acquisition mode came to be recorded (RECORDED_AT_CREATION | BACKFILL_*). */
  acquisitionModeSource?: string | null;
  identityLevelSnapshot?: string | null;
  submittedByEmail?: string | null;
  submittedByAuthProvider?: string | null;
  /**
   * The organization's own identifier for its customer, snapshotted onto the
   * evidence row when it was submitted through an intake link. Business
   * metadata: PROOVRA did not issue it and did not verify it.
   */
  intakeCustomerId?: string | null;
  submittedByUserId?: string | null;
  createdByUserId?: string | null;
  uploadedByUserId?: string | null;
  lastAccessedByUserId?: string | null;
  lastAccessedAtUtc?: string | null;
  workspaceNameSnapshot?: string | null;
  organizationNameSnapshot?: string | null;
  organizationVerifiedSnapshot?: boolean | null;
  recordedIntegrityVerifiedAtUtc?: string | null;
  lastVerifiedAtUtc?: string | null;
  lastVerifiedSource?: string | null;
  verificationPackageGeneratedAtUtc?: string | null;
  verificationPackageVersion?: number | null;
  // Phase D Blocker 3 — per-artifact presence flags persisted on the
  // Evidence row when the verification package is generated. Pass through
  // so the report does NOT have to infer all artifacts are present from
  // the mere existence of a package record.
  verificationPackageMetadata?: {
    manifestPresent?: boolean;
    signedManifestPresent?: boolean;
    checksumIndexPresent?: boolean;
    auditExportIncluded?: boolean;
    custodyExportIncluded?: boolean;
    accessExportIncluded?: boolean;
    packageVersion?: string;
    generatedAtUtc?: string;
    source?: string;
  } | null;
  latestReportVersion?: number | null;
  reviewReadyAtUtc?: string | null;
  reviewerSummaryVersion?: number | null;
  createdAtUtc?: string | null;
  capturedAtUtc: string | null;
  deviceTimeIso?: string | null;
  uploadedAtUtc: string | null;
  signedAtUtc: string | null;
  reportGeneratedAtUtc: string | null;
  mimeType: string | null;
  sizeBytes: string | null;
  durationSec?: string | null;
  storageBucket: string | null;
  storageKey: string | null;
  publicUrl: string | null;
  storageRegion?: string | null;
  storageImmutable?: boolean | null;
  storageObjectLockMode?: string | null;
  storageObjectLockRetainUntilUtc?: string | null;
  storageObjectLockLegalHoldStatus?: string | null;
  gps: {
    lat: string | null;
    lng: string | null;
    accuracyMeters: string | null;
    /**
     * Provenance of (lat, lng, accuracyMeters). Drives the report's
     * source label. Reads from `Evidence.locationSource` — known
     * values include CAPTURE_BROWSER_GEOLOCATION (default for legacy
     * authenticated capture) and INTAKE_LINK_GEOLOCATION (contributor
     * browser via the Intake Link path). Null is treated as the
     * historical CAPTURE label so pre-migration rows render exactly
     * as they did before this feature shipped.
     */
    locationSource?: string | null;
    /** A location request outcome recorded in the custody chain (locationRequestOutcomeFromCustody). */
    requestOutcome?: string | null;
    /** The collection plan's location requirement (intakePlanJson). */
    requirement?: string | null;
    /** AUD-37 — the device's provider marked the fix as mocked. */
    providerReportedMock?: boolean | null;
  };
  evidenceStructure?: string | null;
  itemCount?: number | null;
  display?: {
    displayTitle: string;
    displayDescription: string | null;
  } | null;
  displayTitle?: string | null;
  displayDescription?: string | null;
  contentCompositionSummary?: string | null;
  primaryContentLabel?: string | null;
  contentSummary?: ReportEvidenceContentSummary | null;
  contentItems?: ReportEvidenceAsset[] | null;
  /** Wire contract D — system-generated capture records (never evidence items). */
  captureRecords?: ReportCaptureRecord[] | null;
  /** Contract A — a continuous screen recording's layout/audio statement. */
  continuousRecording?: ReportContinuousRecording | null;
  /** COMBINE — the derived combined review video, when COMPLETED at report time. */
  combinedRecording?: ReportCombinedRecording | null;
  primaryContentItem?: ReportEvidenceAsset | null;
  defaultPreviewItemId?: string | null;
  previewPolicy?: ReportPreviewPolicy | null;
  reviewGuidance?: ReportReviewGuidance | null;
  limitations?: ReportLegalLimitations | null;
  contentAccessPolicy?: {
    mode?: string | null;
    allowContentView?: boolean;
    allowDownload?: boolean;
  } | null;
  fileSha256: string | null;
  fingerprintCanonicalJson: string | null;
  fingerprintHash: string | null;
  signatureBase64: string | null;
  signingKeyId: string | null;
  signingKeyVersion: number | null;
  publicKeyPem: string | null;
  tsaProvider: string | null;
  tsaUrl: string | null;
  tsaSerialNumber: string | null;
  tsaGenTimeUtc: string | null;
  tsaTokenBase64: string | null;
  tsaMessageImprint: string | null;
  tsaInputDigestHex?: string | null;
  tsaInputKind?: string | null;
  tsaHashAlgorithm: string | null;
  tsaStatus: string | null;
  tsaFailureReason: string | null;
  tsaFailureCode?: string | null;
  tsaValidatedAtUtc?: string | null;
  /**
   * (2026-10-18) The validation was performed later, from the token retained
   * at intake: a TIMESTAMP_APPLIED custody event carries payload.repair_source
   * "tsa_kept_token_validated" (reportLifecycleFields reads it from the chain).
   */
  tsaValidatedFromRetainedToken?: boolean | null;
  otsProofBase64?: string | null;
  otsHash?: string | null;
  otsStatus?: string | null;
  otsCalendar?: string | null;
  otsBitcoinTxid?: string | null;
  otsAnchoredAtUtc?: string | null;
  otsUpgradedAtUtc?: string | null;
  otsFailureReason?: string | null;
  /** The independent Bitcoin-chain check of the stored proof (evidence.ots_chain_*). */
  otsChainVerificationStatus?: string | null;
  otsChainCheckedAtUtc?: string | null;
  otsChainVerifiedAtUtc?: string | null;
  otsChainBlockHeight?: number | null;
  otsChainBlockHash?: string | null;
  otsChainBlockTimeUtc?: string | null;
  otsChainConfirmations?: number | null;
  otsChainVerifier?: string | null;
  otsChainFailureCode?: string | null;
  /** THE capture-time identity snapshot (custody IDENTITY_SNAPSHOT_RECORDED). */
  acquisitionIdentity?: AcquisitionIdentitySnapshot | null;
  otsSubmittedAtUtc?: string | null;
  /** The Ed25519 check this report run performed (null: not run). */
  signatureVerified?: boolean | null;
  /** AUD-014 — THE storage verification state this run resolved. */
  storageProtectionVerification?: StorageProtectionVerificationState | null;
  /** AUD-013 — the validity state this run resolved (revoked / rotated key). */
  signatureValidity?: { state: RecordSignatureValidityState; revokedAtUtc: string | null } | null;
  /** The custody hash-chain recomputation this run performed (null: not run). */
  custodyChainValid?: boolean | null;
  anchor?: ReportAnchorSummary | null;
  certifications?: {
    custodian?: ReportCertificationSnapshot;
    qualifiedPerson?: ReportCertificationSnapshot;
  } | null;
  anchorMode?: string | null;
  anchorProvider?: string | null;
  anchorHash?: string | null;
  anchorTransactionId?: string | null;
  anchorAnchoredAtUtc?: string | null;
  embeddedPreviewsSnapshot?: Array<{
    id: string;
    previewDataUrl?: string | null;
    previewTextExcerpt?: string | null;
    previewCaption?: string | null;
  }> | null;
};

export type ReportCustodyEvent = {
  sequence: number;
  atUtc: string;
  eventType: string;
  payloadSummary: string;
  /** ET-CUS-13 — the bounded payload facts the one custody label reads. */
  labelHints?: CustodyLabelHints | null;
  prevEventHash?: string | null;
  eventHash?: string | null;
  category?: "forensic" | "access" | "withheld";
};

/**
 * Enterprise Technical Metadata layer — compact, reviewer-facing
 * projection rendered by the "Media Technical Summary" report section.
 * Privacy-safe by construction: no raw GPS, no raw IP, no raw UA.
 */
export type TechnicalSummaryReportData = {
  mediaFilesAnalyzed: number;
  mediaFilesTotal: number;
  metadataStatus: "Complete" | "Partial" | "Missing" | "Unavailable";
  primaryMediaType: string;
  resolutionSummary: string | null;
  primaryMedia: {
    mediaKind: string;
    durationMs: number | null;
    videoCodec: string | null;
    frameRate: number | null;
    pageCount: number | null;
  } | null;
  exif: {
    exifPresent: boolean;
    camera: string | null;
    cameraMake: string | null;
    cameraModel: string | null;
    lensModel: string | null;
    originalCaptureTime: string | null;
    iso: number | null;
    aperture: string | null;
    exposureTime: string | null;
    shutterSpeed: string | null;
    whiteBalance: string | null;
    orientation: number | null;
    gpsPresent: boolean;
    resolution: string | null;
    softwareTag: string | null;
    metadataStatus: "PRESENT" | "PARTIAL" | "MISSING" | "CONFLICT" | "UNKNOWN";
  } | null;
  captureEnvironment: {
    uploadSource: string | null;
    captureMethod: string | null;
    /** UC-0 — acquisition authority; the two labels above are legacy. */
    acquisitionMode?: string | null;
    browserName: string | null;
    browserVersion: string | null;
    osName: string | null;
    osVersion: string | null;
    deviceClass: string | null;
    engine: string | null;
    platform: string | null;
    timezone: string | null;
    locale: string | null;
  } | null;
  network: {
    maskedIp: string | null;
    country: string | null;
    region: string | null;
    networkType: string | null;
  } | null;
};

export type ReportV2Input = {
  reportLocale?: import("@proovra/shared").ReportLanguage;
  evidence: ReportEvidence;
  custodyEvents: ReportCustodyEvent[];
  version: number;
  generatedAtUtc: string;
  buildInfo?: string | null;
  verifyUrl?: string | null;
  /**
   * (2026-10-20, AUD-18) The record's permanent verification reference
   * (`pvr_…`), printed on the cover, the summaries and every page footer.
   * Absent = "Not recorded"; the internal evidence id is never printed.
   */
  verificationRef?: string | null;
  /**
   * (2026-10-20, AUD-19) Did the record's disclosure policy show its recorded
   * location when this report was issued (CONTENT_PREVIEW + showRecordedLocation,
   * parseVerificationDisclosurePolicy)? Only then does the report print the
   * coordinates, the accuracy and the map. Fails closed: absent = withheld, and
   * a withheld location is stated nowhere — not "not recorded", not a flag
   * that one exists.
   */
  recordedLocationDisclosed?: boolean;
  /**
   * UC-OUT-001 — was the record PUBLISHED for public verification when this
   * report was issued? A link to Public Verify answers only for a published
   * record; for a private one the report prints no link or QR code and says
   * the owner can publish and create a link. Absent = published (legacy).
   */
  publicVerificationPublished?: boolean | null;
  /**
   * UC-PROV-003 — the validated capture-manifest facts the capture client
   * reported (private projection: the report is an owner artifact). Rendered
   * as "reported by the capture client". Absent = no manifest facts.
   */
  captureManifest?: import("@proovra/shared").CaptureManifestFacts | null;
  /**
   * UC-TRUST-008 — WHICH stored bytes this report certifies: the digest from
   * the signed fingerprint, the exact object version(s) re-read, and when they
   * were re-read and matched (at issuance).
   */
  certifiedOriginal?: {
    recordedSha256: string;
    objectVersionIds: ReadonlyArray<string | null>;
    rereadAtUtc: string;
  } | null;
  downloadUrl?: string | null;
  externalMode?: boolean;
  /**
   * Phase 31.10 — OPTIONAL advisory media intelligence bundle.
   *
   * When omitted (the default for every existing caller), the
   * rendered report HTML is BYTE-IDENTICAL to the pre-Phase-31.10
   * output. The media intelligence section emits `""` and the
   * render pipeline filters it out before joining.
   *
   * When supplied, the bounded "Media Intelligence Observations"
   * section is appended between the Reviewer Verification
   * Workflow and the Legal Interpretation & Report Boundary
   * sections. The section is advisory only and carries an inline
   * disclaimer; the legal hierarchy is unchanged.
   *
   * Anti-leak: this input shape carries ONLY the bounded,
   * operator-safe fields. Storage keys, signed URLs, raw GPS,
   * private notes, multipart upload ids — none can be passed.
   */
  mediaIntelligence?: MediaIntelligenceReportInput | null;
  /**
   * Enterprise Technical Metadata layer — OPTIONAL compact technical
   * summary (media facts + EXIF summary + capture environment). When
   * null/omitted, the "Media Technical Summary" section emits nothing
   * and the report is byte-identical to the pre-feature output.
   */
  technicalSummary?: TechnicalSummaryReportData | null;
  /**
   * Phase 4A Final Closure — OPTIONAL bounded intelligence summary.
   * When null/omitted, NO new HTML is emitted.
   */
  intelligenceSummary?: IntelligenceSummarySection | null;
  /**
   * UC-4 — OPTIONAL bounded DERIVED screen-review summary (provenance-only
   * counts + coverage). When null/omitted, NO new HTML is emitted.
   */
  derivedReview?: DerivedReviewSection | null;
  /**
   * Phase 4B Final Closure (I2) — OPTIONAL bounded lifecycle summary.
   * When null/omitted, NO new HTML is emitted.
   */
  lifecycleSummary?: LifecycleSummaryData | null;
  /**
   * ET-RPT-03 — THIS record's canonical preservation (legal) hold at report
   * generation, from evaluateEffectiveLegalHold (evidence, case and
   * workspace scope). UNAVAILABLE when it could not be read: the report
   * never states "no hold" on a failed read. Omitted = not evaluated.
   */
  recordLegalHold?: ReportRecordLegalHold | null;
  /**
   * Evidence Acquisition context (how the evidence reached PROOVRA).
   * PUBLIC-safe only — NO recipient values. When null/omitted the
   * Executive Summary emits no acquisition table.
   */
  acquisition?: ReportAcquisitionInput | null;
  /**
   * An UPDATED report names the version it supersedes and what changed since
   * it (from the shared freshness authority). Absent for a first issue.
   */
  supersession?: ReportSupersession | null;
};

export type ReportSupersession = {
  previousVersion: number;
  previousGeneratedAtUtc: string | null;
  /** One sentence per recorded change since the previous version. */
  changes: string[];
  /** The bounded reason recorded with the request, when one was given. */
  reason: string | null;
};

/** Public Evidence Acquisition context for the PDF (no recipient). */
export type ReportAcquisitionInput = {
  method: string;
  deliveryChannel: string | null;
  submissionType: string;
  submissionStatus: string[];
  identityVerification: string;
  consentAccepted: boolean | null;
  consentVersion: string | null;
  submittedAtUtc: string | null;
  /** True only for intake/delivery acquisitions. Non-intake (web/mobile/API)
   *  contexts are still supplied so the Capture Context timestamp label can
   *  read the source, but the Evidence Acquisition table stays intake-only. */
  isIntake: boolean;
};

// ===========================================================================
// Phase 31.10 — Media Intelligence Observations report input
// ===========================================================================

/**
 * Bounded report-side input for media intelligence. The caller
 * (services/api evidence/report route) projects from the canonical
 * media_intelligence_signals + evidence_part_exif_summaries +
 * derived_assets tables INTO this shape, applying every
 * anti-leak invariant. The report renderer never re-projects.
 */
export type MediaIntelligenceReportInput = {
  signals?: ReadonlyArray<MediaIntelligenceReportSignal>;
  /** Optional bounded derived-thumbnail data URLs. Each entry
   *  links to a material id; the renderer displays only thumbnails
   *  that fit a tiny size budget. Bytes themselves are inline data
   *  URLs already produced by the caller — the renderer never
   *  reaches out to S3. */
  derivedThumbnails?: ReadonlyArray<MediaIntelligenceReportThumbnail>;
  /** Optional bounded OCR / transcript availability per material.
   *  Provenance only — never carries the actual extracted prose. */
  ocrTranscript?: ReadonlyArray<MediaIntelligenceReportOcrTranscript>;
};

export type MediaIntelligenceReportSignal = {
  id: string;
  signalType: string;
  materialId: string | null;
  /** Bounded display label — typically the material's filename or
   *  the safe label projected by the caller. Bounded length. */
  materialLabel: string | null;
  severity: "INFO" | "REVIEW_RECOMMENDED" | "ATTENTION";
  confidence: "LOW" | "MEDIUM" | "HIGH";
  safeSummary: string;
  status: "PENDING" | "ACKNOWLEDGED" | "DISMISSED";
  createdAtUtc: string;
};

export type MediaIntelligenceReportThumbnail = {
  materialId: string;
  /** Inline data URL — `data:image/...;base64,...`. Bounded
   *  upstream so the report PDF stays compact. */
  dataUrl: string;
  /** Operator-readable kind: image_thumbnail / video_frame /
   *  audio_waveform / low_res_proxy. */
  assetKind: string;
};

export type MediaIntelligenceReportOcrTranscript = {
  materialId: string;
  ocrAvailable: boolean;
  transcriptAvailable: boolean;
  ocrIndexed: boolean;
  transcriptIndexed: boolean;
};

export type Tone = TrustDecisionTone;
export type ReportTrustSignal = TrustSignal;
export type ReportTrustSignalStatus = TrustSignalStatus;
export type ReportTrustDecision = TrustDecision;

export type KeyValueRow = {
  label: string;
  value: string;
};

export type InfoCard = {
  label: string;
  value: string;
  tone?: Tone;
};

export type CalloutModel = {
  title: string;
  body: string;
  tone?: Tone;
};

export type InventoryRow = {
  indexLabel: string;
  fileName: string;
  displayLabel: string | null;
  kindLabel: string;
  formatAndSize: string;
  sha256: string;
  roleAndStatus: string;
};

export type TimelineRow = {
  sequence: string;
  atUtc: string;
  eventLabel: string;
  summary: string;
};

export type CustodyHashRow = {
  sequence: string;
  atUtc: string;
  eventLabel: string;
  prevEventHash: string;
  eventHash: string;
};

export type ReportPresentationDecisions = {
  showAllPreviewableItems: boolean;
  showSupportingPreviewCards: boolean;
  compactExecutiveSummary: boolean;
  compactForensicStatement: boolean;
  showHashChainDetailsInMainFlow: boolean;
  showEvidenceContentSection: boolean;
  showCertificationSection: boolean;
  appendixDepth: "compact" | "balanced" | "full";
};

export type ReportPresentationBuckets = {
  heroItem: PresentationEvidenceItem | null;
  primaryPreviewItems: PresentationEvidenceItem[];
  supportingPreviewItems: PresentationEvidenceItem[];
  metadataOnlyItems: PresentationEvidenceItem[];
};

export type ReportViewModel = {
  intakeReceipt?: import("./intake-receipt.js").ReportIntakeReceipt | null;
  /** See ReportV2Input.supersession. */
  supersession?: ReportSupersession | null;
  mode: ReportArtifactMode;
  presentationMode: PresentationMode;
  reportVariant: ReportVariant;
  generatedAtUtc: string;
  buildInfo: string | null;
  verifyUrl: string;
  technicalUrl: string;
  /** UC-OUT-001 — false: the record was private at issuance; no link is printed. */
  publicVerificationPublished?: boolean;
  /** UC-PROV-003 — see ReportV2Input.captureManifest. */
  captureManifest?: import("@proovra/shared").CaptureManifestFacts | null;
  /** UC-TRUST-008 — see ReportV2Input.certifiedOriginal. */
  certifiedOriginal?: ReportV2Input["certifiedOriginal"];
  version: number;

  title: string;
  subtitle: string | null;

  evidenceReference: string;
  recordStatusLabel: string;
  verificationStatusLabel: string;
  integrityVerified: boolean;
  trustDecision: ReportTrustDecision;
  /**
   * THE per-signal statement of this report (no score, no overall verdict),
   * built from the same signals, the capture-time identity and the
   * acquisition channel. The report is a document: it states its package
   * seal and publication as not attestable by itself.
   */
  verificationMatrix: VerificationMatrix;
  /**
   * The submission-time identity snapshot the matrix's account rows were
   * built from (custody IDENTITY_SNAPSHOT_RECORDED); null when none exists.
   */
  acquisitionIdentity: AcquisitionIdentitySnapshot | null;
  /**
   * Phase 2/3 — canonical evidence materials bundle sealed at report
   * generation time. Sections consume this for reviewer evidence
   * type, OTS effective status (honesty rule), workspace scope, legal
   * boundary copy, etc., instead of re-deriving lifecycle truth.
   * Semantics across the bundle are `report-snapshot-only`.
   */
  canonicalMaterials: import("@proovra/shared").CanonicalEvidenceMaterials;
  anchorSummary: ReportAnchorSummary | null;
  verificationPackageIntegrity: {
  available: boolean;
  version: number | null;
  generatedAtUtc: string | null;
  // Phase D Blocker 3 — per-component flags can be:
  //   true  — present (verified from package metadata)
  //   false — explicitly absent OR no package generated
  //   null  — legacy package without per-component metadata; component
  //           presence is unknown to the report layer.
  // Renderers MUST NOT show null as success; conservative wording belongs
  // alongside componentPresenceNote.
  manifestPresent: boolean | null;
  signedManifestPresent: boolean | null;
  manifestDigestPresent: boolean | null;
  checksumIndexPresent: boolean | null;
  auditExportIncluded: boolean | null;
  custodyExportIncluded?: boolean | null;
  accessExportIncluded?: boolean | null;
  componentPresenceSource?:
    | "verification_package_metadata"
    | "legacy_inferred_unknown"
    | "not_generated";
  componentPresenceNote?: string;
};
  executiveConclusion: CalloutModel;
  legalLimitationShort: CalloutModel;
  reviewSequence: CalloutModel;
  mismatchSummary: CalloutModel;

  heroCards: InfoCard[];

  executiveRows: KeyValueRow[];
  verificationSummaryRows: KeyValueRow[];
  reviewReadinessRows: KeyValueRow[];
  contentSummaryRows: KeyValueRow[];

  reviewGuidance: ReportReviewGuidance;
  legalLimitations: ReportLegalLimitations;

  contentSummary: ReportEvidenceContentSummary;
  contentItems: ReportEvidenceAsset[];
  /** Wire contract D — capture records, listed in the technical appendix. */
  captureRecords: ReportCaptureRecord[];
  continuousRecording: ReportContinuousRecording | null;
  combinedRecording: ReportCombinedRecording | null;
  /**
   * Every stored part (ORIGINAL + capture records): the multipart digest's
   * input. Technical — never a user item count.
   */
  technicalPartCount: number;
  primaryContentItem: ReportEvidenceAsset | null;
  structureLabel: string;
  presentation: {
    decisions: ReportPresentationDecisions;
    buckets: ReportPresentationBuckets;
  };

  galleryEnabled: boolean;
  inventoryRows: InventoryRow[];

  certifications: {
    custodian: ReportCertificationSnapshot;
    qualifiedPerson: ReportCertificationSnapshot;
    hasAny: boolean;
  };

  certificationBlocks: Array<{
    kind: "custodian" | "qualified";
    callout: CalloutModel;
    rows: KeyValueRow[];
  }>;

  storageRows: KeyValueRow[];
  storageCallouts: CalloutModel[];

  forensicRows: TimelineRow[];
  accessRows: TimelineRow[];
  custodyHashRows: CustodyHashRow[];
  custodyCounts: {
  displayedForensicEvents: number;
  packageForensicEvents: number;
  accessEvents: number;
  totalPackageEvents: number;
  label: string;
};

  technicalIdentityRows: KeyValueRow[];
  technicalFingerprintNarrative: string;
  technicalAppendix: {
    fileSha256: string;
    fingerprintHash: string;
    signingKeyReference: string;
    signatureRows: KeyValueRow[];
    fingerprintRows: KeyValueRow[];
    timestampRows: KeyValueRow[];
    anchoringRows: KeyValueRow[];
    timestampStatusLabel: string;
    timestampStatusTone: Tone;
    otsStatusLabel: string;
    otsStatusTone: Tone;
    tsaMessageImprint: string | null;
    tsaInputDigestHex?: string | null;
    tsaInputKind?: string | null;
    otsHash: string | null;
    otsDetail: string | null;
    otsDetailTitle?: string | null;
    otsDetailTone?: Tone;
    anchorHash: string | null;
    timestampDigestLabel?: string | null;
    timestampReferenceNote: string;
    signatureReferenceNote: string;
  };

  forensicIntegrityStatement: {
    introLead: string;
    introBody: string;
    includedBulletItems: string[];
    reviewSteps: string[];
    note: string;
    legalNotice: CalloutModel;
    verificationLinkLabel: string;
    verificationLinkText: string;
  };

  qr: {
    publicEnabled: boolean;
    technicalEnabled: boolean;
    publicLabel: string;
    technicalLabel: string;
    publicDataUrl: string | null;
    technicalDataUrl: string | null;
  };

  /**
   * Phase 31.10 — OPTIONAL bounded media intelligence projection.
   * When `null`, the renderer emits NO new HTML. Same data shape
   * as `ReportV2Input.mediaIntelligence`; carried through from
   * `buildReportViewModel` verbatim.
   */
  mediaIntelligence: MediaIntelligenceReportInput | null;

  /**
   * Enterprise Technical Metadata layer — compact technical summary
   * projection. `null` => renderer emits NO new HTML.
   */
  technicalSummary: TechnicalSummaryReportData | null;

  /**
   * Phase 4A Final Closure — bounded intelligence summary projection.
   * `null` => renderer emits NO new HTML. Carried verbatim from
   * `ReportV2Input.intelligenceSummary`.
   */
  intelligenceSummary: IntelligenceSummarySection | null;

  /**
   * UC-4 — bounded DERIVED screen-review summary. `null` => renderer emits NO
   * new HTML. Carried verbatim from `ReportV2Input.derivedReview`.
   */
  derivedReview: DerivedReviewSection | null;

  /**
   * Phase 4B Final Closure (I2) — bounded lifecycle summary projection.
   * `null` => renderer emits NO new HTML. Carried verbatim from
   * `ReportV2Input.lifecycleSummary`.
   */
  lifecycleSummary: LifecycleSummaryData | null;

  meta: {
    hasCoreCrypto: boolean;
    /** Evidence Acquisition context (public-safe, no recipient). */
    acquisition: ReportAcquisitionInput | null;
    /** UC-0 — this report's acquisition snapshot (incl. LEGACY_NOT_RECORDED). */
    acquisitionMode: string | null;
    /**
     * What the record holds for location: coordinates ("recorded"), nothing
     * ("absent" — never asked, declined or unavailable), or a partial or
     * invalid reading that is not shown ("incomplete").
     */
    captureLocationState?: "recorded" | "absent" | "incomplete";
    /** THE canonical location state (capture-location.ts resolveEvidenceLocation). */
    locationState?: {
      state: EvidenceLocationState;
      label: string;
      tone: EvidenceLocationTone;
      detail: string | null;
      requirement: { level: string; label: string; unmet: boolean } | null;
      /** AUD-37 — the device provider marked the fix as mocked. */
      providerReportedMock?: boolean;
    } | null;
    captureContext: {
      /** The panel heading: "Upload session location" for intake, else "Capture location". */
      title?: string;
      statusLabel: string;
      description: string;
      lat: string;
      lng: string;
      accuracyRadius: string;
      capturedAtLabel: string;
      sourceLabel: string;
      legalBoundary: string;
      /**
       * The street map composed from the configured map source at generation
       * (2026-11-12), with the source's required credit; null when the source
       * is not configured or failed — then `mapUnavailableNote` is stated.
       */
      map: { dataUrl: string; attribution: string } | null;
      mapUnavailableNote: string;
    } | null;
    previewPolicy: ReportPreviewPolicy;
    anchorSummary: ReportAnchorSummary | null;
    display: {
      displayTitle: string;
      displayDescription: string | null;
    };
    publicEvidenceTypeLabel: string;
    courtAppendixRows?: KeyValueRow[];
    reviewReadinessSummary: KeyValueRow[];
    timestampRows: KeyValueRow[];
    otsRows: KeyValueRow[];
    anchorRows: KeyValueRow[];
    signingKeyReference: string;
    fileSizeLabel: string;
    primaryHash: string;
    submittedByLabel: string;
    verificationPackageVersionLabel: string;
    reviewerSummaryVersionLabel: string;
    lastVerifiedSourceLabel: string;
    signingKeyLabel: string;
    tsaMessageImprint: string;
    otsHash: string;
    anchorHash: string;
  };
};

/** ET-RPT-03 — the record's canonical legal hold at report generation. */
export type ReportRecordLegalHold = {
  state: "ACTIVE" | "NONE" | "UNAVAILABLE";
  /** Resolved scopes of the active holds (EVIDENCE / CASE / WORKSPACE); UNRESOLVED when only a historical hold matched. */
  scopes: string[];
};
