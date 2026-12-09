import { INTAKE_SUBMITTED_BY_LABEL, acquisitionRecordedByQualified, intakeLinkLocationProvenanceSentence, isIntakeLinkLocationSource } from "@proovra/shared";
import QRCode from "qrcode";
import { captureMethodDisplayLabel } from "@proovra/shared-runtime/technical-metadata";
import { buildProvenanceTimeline, CAPTURE_TIME_NOT_AVAILABLE, tsaFailureNote } from "@proovra/shared";
import sharp from "sharp";
import {
  evidenceLocationMeaning,
  CAPTURE_LOCATION_LEGAL_BOUNDARY,
  CAPTURE_LOCATION_REPORT_MAP_UNAVAILABLE_NOTE,
  buildCaptureLocationDisplayModel,
  deriveCanonicalArtifactAvailability,
  evidenceLocationSourceLabel,
  formatCaptureLocationAccuracy,
  formatCaptureLocationCoordinate,
  getReviewerEvidenceTypeLabel,
  hasCaptureLocationMetadata,
  resolveEvidenceLocation,
  formatTimestampForReportUtc,
  absoluteInternalUrl,
  buildVerificationMatrix,
} from "@proovra/shared";
import type { CanonicalEvidenceMaterials } from "@proovra/shared";
import { buildOtsAnchoringRows, otsReportVerificationSentence, otsVerificationLabelFor } from "./ots-presentation.js";
import type {
  CalloutModel,
  CustodyHashRow,
  InfoCard,
  KeyValueRow,
  PresentationMode,
  ReportAnchorSummary,
  ReportArtifactMode,
  ReportCertificationSnapshot,
  ReportCustodyEvent,
  ReportEvidence,
  ReportEvidenceAsset,
  ReportEvidenceContentSummary,
  ReportPresentationBuckets,
  ReportPresentationDecisions,
  ReportPreviewPolicy,
  ReportReviewGuidance,
  ReportV2Input,
  ReportViewModel,
  ReportVariant,
  ReportAcquisitionInput,
  ReportRecordLegalHold,
} from "./types.js";
import {
  buildPublicVerificationReference,
  buildPublicSigningKeyReference,
  formatBytesHuman,
  maskEmail,
  safe,
  safeBooleanLabel,
} from "./formatters.js";
import {
  mapCertificationStatusLabel,
  mapEvidenceAssetKindLabel,
  reportIdentityLevelLabel,
  reportIdentityRows,
  mapObjectLockModePublicLabel,
  mapRecordStatusLabel,
  mapCustodyEventLabel,
  mapVerificationSourceLabel,
  mapVerificationStatusLabel,
  applyFlowAwareCustodyWording,
  intakeCustodyEventLabel,
} from "./normalizers.js";
import {
  buildFingerprintNarrative,
  buildPresentationBuckets,
  buildInventoryRows,
  evidenceStructureLabel,
  isPreviewRenderable,
  parseFingerprintSummary,
  resolveContentItems,
  resolveContentSummary,
  resolvePrimaryContentItem,
} from "./content-model.js";
import {
  buildMismatchNarrative,
  buildTimelineRows,
  splitCustodyEvents,
} from "./custody-model.js";
import {
  buildExecutiveConclusion,
  buildIntegrityReadinessSummary,
  buildLegalLimitationShort,
  buildOtsCallout,
  buildReviewSequence,
  buildStorageCallout,
  buildTimestampCallout,
  buildTrustDecision,
  buildReportCanonicalMaterials,
  hasCoreCryptoMaterials,
  isIntegrityVerified,
  storageToneOf,
  storageVerificationLabelOf,
  timestampToneOf,
  timestampStatusLabelOf,
} from "./truth-model.js";
import {
  buildOrganizationDisplay,
  buildTechnicalAppendixModel,
  buildTechnicalIdentityRows,
  buildTimestampRows,
  buildOtsRows,
  buildAnchorRows,
  resolveAnchorSummary,
} from "./technical-model.js";
import { renderCaptureLocationReportMap } from "../report-map-imagery.js";

type DisplayDescriptor = {
  displayTitle: string;
  displayDescription: string | null;
};

const PREVIEW_DATA_URL_RE = /^data:image\/[a-z0-9.+-]+;base64,(.+)$/i;

// PHASE 11 — the public /verify surface. Composed via `absoluteInternalUrl`
// since "verify" sits outside the canonical INTERNAL_RESOURCE_TYPES
// vocabulary.
//
// ET-PKG-07 (2026-09-30) — THE EVIDENCE ID IS NEVER THE LINK. When the caller
// supplied no usable link, this used to fall back to /verify/<evidence id>,
// printing the record's primary key as a public capability. The only link a
// report may carry is the share-token URL the caller supplies; without one the
// report points at the Verify page itself, where a link is entered by whoever
// was given one.
function buildVerifyUrl(provided?: string | null): string {
  const base = (
    process.env.REPORT_VERIFY_BASE_URL ?? "https://app.proovra.com/verify"
  )
    .trim()
    .replace(/\/+$/, "");

  const fallback = absoluteInternalUrl(base, "");

  const v = typeof provided === "string" ? provided.trim() : "";
  if (!v) return fallback;

  try {
    const url = new URL(v);
    const token = url.pathname.split("/").filter(Boolean).at(-1) ?? "";

    // reject broken/short verify tokens like /verify/814c5
    if (token.length < 12) return fallback;

    return url.toString();
  } catch {
    return fallback;
  }
}

async function generateQrDataUrl(value: string): Promise<string | null> {
  const text = safe(value, "");
  if (!text) return null;

  try {
    return await QRCode.toDataURL(text, {
      margin: 1,
      width: 256,
      errorCorrectionLevel: "M",
    });
  } catch (error) {
    console.error("[report-v2] Failed to generate QR data URL:", error);
    return null;
  }
}

function resolveDisplayDescriptor(
  evidence: ReportEvidence,
  contentSummary: ReportEvidenceContentSummary
): DisplayDescriptor {
  if (evidence.display?.displayTitle) {
    return {
      displayTitle: evidence.display.displayTitle,
      displayDescription: evidence.display.displayDescription ?? null,
    };
  }

  const displayTitle =
    safe(evidence.displayTitle, "") ||
    safe(evidence.title, "") ||
    "Digital Evidence Record";

  const displayDescription =
    safe(evidence.displayDescription, "") ||
    safe(evidence.contentCompositionSummary, "") ||
    (contentSummary.totalSizeDisplay
      ? `${evidenceStructureLabel(contentSummary)} • ${contentSummary.totalSizeDisplay}`
      : evidenceStructureLabel(contentSummary));

  return {
    displayTitle,
    displayDescription: displayDescription || null,
  };
}

function resolvePreviewPolicy(evidence: ReportEvidence): ReportPreviewPolicy {
  return (
    evidence.previewPolicy ?? {
      contentVisible: false,
      previewEnabled: false,
      downloadableFromVerify: false,
      rationale:
        "Evidence content may be described in the report while technical verification separately validates the recorded integrity state.",
      privacyNotice:
        "Anyone with access to the report or verification page may be able to inspect evidence-related materials exposed there.",
    }
  );
}

function resolveReviewGuidance(
  evidence: ReportEvidence,
  itemCount: number,
  previewableItemCount: number,
  integrityVerified: boolean
): ReportReviewGuidance {
  return (
    evidence.reviewGuidance ?? {
      reviewerWorkflow: [
        "First review the evidence content and item structure.",
        "Then review the recorded integrity outcome and custody chronology.",
        "Finally evaluate relevance, context, authorship, and admissibility separately.",
      ],
      contentReviewNote:
        previewableItemCount > 0
          ? "The report includes a structured evidence inventory and supports direct review of recorded evidence content where preview is appropriate."
          : "The recorded evidence content is not directly previewable in a standard way, but its structure and recorded integrity state remain reviewable.",
      legalAssessmentNote:
        "Use the evidence content together with the technical verification record; neither should be treated as a substitute for the other.",
      integrityAssessmentNote: integrityVerified
        ? "The recorded technical integrity checks passed for the available materials at report generation time."
        : "One or more recorded technical integrity checks require manual review before relying on this record.",
      multipartReviewNote:
        itemCount > 1
          ? "This record contains multiple items and should be reviewed as a package, including the role of the primary item."
          : "This record contains a single primary evidence item.",
    }
  );
}

function resolveLegalLimitations(evidence: ReportEvidence) {
  return (
    evidence.limitations ?? {
      short:
        "This report verifies the recorded integrity state of the evidence record. It does not independently prove factual truth, authorship, context, or legal admissibility.",
      detailed:
        "Technical verification supports detection of post-completion changes to the recorded evidence state. It does not by itself establish who created the content, whether the depicted events are true, or whether any court, insurer, regulator, employer, or authority must accept the material. Admissibility, evidentiary weight, authenticity disputes, and procedural acceptance remain matters for the competent decision-maker under applicable law.",
    }
  );
}

function mapPublicEvidenceTypeLabel(
  evidence: ReportEvidence,
  summary: ReportEvidenceContentSummary
): string {
  return getReviewerEvidenceTypeLabel({
    itemCount: summary.itemCount,
    structure: summary.structure,
    imageCount: summary.imageCount,
    videoCount: summary.videoCount,
    audioCount: summary.audioCount,
    pdfCount: summary.pdfCount,
    textCount: summary.textCount,
    otherCount: summary.otherCount,
    evidenceType: evidence.type,
    mimeType: evidence.mimeType,
  });
}

function buildExecutiveRows(
  canonicalMaterials: CanonicalEvidenceMaterials,
  evidence: ReportEvidence,
  structureLabel: string,
  contentSummary: ReportEvidenceContentSummary,
  primaryContentItem: ReportEvidenceAsset | null,
  externalMode: boolean,
  acquisition: ReportAcquisitionInput | null,
  verificationReference: string
): KeyValueRow[] {
  const explicitPrimaryItems =
    evidence.contentItems?.filter(
      (item) => item.artifactRole === "primary_evidence"
    ) ?? [];
  const multipleExplicitPrimary = explicitPrimaryItems.length > 1;
  const rows: KeyValueRow[] = [];
  const add = (label: string, value: string | null | undefined) => {
    if (value === null || value === undefined || value === "") return;
    rows.push({ label, value: String(value) });
  };

  add("Verification Reference", verificationReference);
  add("Evidence Type", mapPublicEvidenceTypeLabel(evidence, contentSummary));
  add(
    "Verification Status",
    mapVerificationStatusLabel(
      canonicalMaterials.evidenceRecord.verificationStatus
    )
  );
  add("Evidence Structure", structureLabel);
  add("Item Count", String(contentSummary.itemCount));
  add(
    multipleExplicitPrimary ? "Primary Evidence Set" : "Lead Review Item",
    multipleExplicitPrimary
      ? `${explicitPrimaryItems.length} items explicitly marked primary`
      : primaryContentItem
        ? safe(primaryContentItem.originalFileName || primaryContentItem.label)
        : "No identified lead item"
  );
  add(
    multipleExplicitPrimary ? "Primary Evidence Coverage" : "Lead Item Type",
    multipleExplicitPrimary
      ? explicitPrimaryItems
          .map((item) => safe(item.originalFileName || item.label))
          .filter(Boolean)
          .slice(0, 3)
          .join(" • ")
      : primaryContentItem
        ? mapEvidenceAssetKindLabel(primaryContentItem.kind)
        : null
  );
  // The Executive Summary is a DOCUMENT SUMMARY: its LEAD ITEM field must show
  // exactly ONE canonical lead item, never the full list of primary filenames
  // (that list stays in "Primary Evidence Coverage" and the Evidence Gallery).
  // Multiple-primary support and role/gallery mapping are UNCHANGED — this is a
  // compact single-item presentation label only. First primary is the canonical
  // lead when several are marked primary.
  if (multipleExplicitPrimary) {
    add(
      "Executive Lead Item",
      safe(
        explicitPrimaryItems[0]?.originalFileName ||
          explicitPrimaryItems[0]?.label,
      ),
    );
    add("Executive Primary Set Size", String(explicitPrimaryItems.length));
  }
  add("Total Content Size", safe(contentSummary.totalSizeDisplay));
  // Issue #6: be precise about timestamp provenance. capturedAtUtc / signedAtUtc
  // are SERVER clocks recorded at intake / signing — not device-witnessed times.
  // NOTE: this row KEY is an internal lookup key (the executive summary renders
  // it under the visible "Captured & Signed" label); the reviewer-facing
  // "intake vs submission" wording is on the Capture Context panel, which uses
  // getCaptureContextTimestampLabel. Keep this key stable for the lookup.
  const isIntake = acquisition?.isIntake === true;
  add("Recorded at intake (server UTC)", formatReportTimestamp(evidence.capturedAtUtc));
  add("Signed (server UTC)", formatReportTimestamp(evidence.signedAtUtc));
  if (isIntake || evidence.acquisitionMode === "SECURE_INTAKE_LINK") {
    add("Record created (server UTC)", formatReportTimestamp(evidence.createdAtUtc));
    add("Upload completed (server UTC)", formatReportTimestamp(evidence.uploadedAtUtc));
    add("Intake submitted (server UTC)", formatReportTimestamp(evidence.intakeReceipt?.submittedAtUtc));
  }
  // UC-PROV-001 — the capture time is stated only from a client-declared
  // source (device clock), labelled as such; a server time is never one.
  {
    const timeline = buildProvenanceTimeline({ deviceTimeIso: evidence.deviceTimeIso ?? null });
    add(
      "Capture time (client-declared)",
      timeline.captureTime
        ? `${formatReportTimestamp(timeline.captureTime.atUtc)} — ${timeline.captureTime.label}, not proven`
        : CAPTURE_TIME_NOT_AVAILABLE,
    );
  }
  // Role modeling: for remote intake, the authenticated workspace account is
  // the requester/link-creator — NOT the person who captured the evidence.
  // Never imply the workspace owner submitted it; show a contributor role.
  if (isIntake) {
    add("Submitted By", INTAKE_SUBMITTED_BY_LABEL);
    add("Contributor Identity", acquisition?.identityVerification ?? null);
  } else {
    add(
      "Submitted By",
      externalMode
        ? maskEmail(evidence.submittedByEmail)
        : safe(evidence.submittedByEmail),
    );
  }
  add("Organization / Workspace", buildOrganizationDisplay(evidence));
  add(
    "Integrity Verified At (UTC)",
    formatReportTimestamp(canonicalMaterials.evidenceRecord.recordedIntegrityVerifiedAtUtc)
  );

  return rows;
}

// PROOVRA Global Timestamp Display Policy — the PDF report renders every
// visible system timestamp in UTC only ("03 Jul 2026, 00:48:42 UTC"), never
// the viewer timezone / GMT+X / raw ISO. Single shared helper; the report is
// legally stable and viewer-independent.
function formatReportTimestamp(value: string | null | undefined): string {
  return formatTimestampForReportUtc(value);
}

async function optimizePreviewDataUrl(
  value: string | null | undefined,
  presentationMode: PresentationMode
): Promise<string | null | undefined> {
  const dataUrl = safe(value, "");
  if (!dataUrl) return value;

  const match = dataUrl.match(PREVIEW_DATA_URL_RE);
  if (!match?.[1]) return value;

  const source = Buffer.from(match[1], "base64");
  const shouldProcess = source.length > 80_000 || presentationMode !== "heavy";
  if (!shouldProcess) return value;

  const maxEdge =
    presentationMode === "simple"
      ? 820
      : presentationMode === "medium"
        ? 880
        : 940;

  try {
    const optimized = await sharp(source, { limitInputPixels: 24_000_000 })
      .rotate()
      .resize({
        width: maxEdge,
        height: maxEdge,
        fit: "inside",
        withoutEnlargement: true,
      })
      .jpeg({ quality: 70, mozjpeg: true })
      .toBuffer();

    return `data:image/jpeg;base64,${optimized.toString("base64")}`;
  } catch (error) {
    console.warn("[report-v2] Failed to optimize preview image:", error);
    return value;
  }
}

async function optimizeEvidencePreviews(
  items: ReportEvidenceAsset[],
  presentationMode: PresentationMode
): Promise<ReportEvidenceAsset[]> {
  return Promise.all(
    items.map(async (item) =>
      Object.assign({}, item, {
        previewDataUrl: await optimizePreviewDataUrl(
          item.previewDataUrl,
          presentationMode
        ),
      })
    )
  );
}

function buildVerificationSummaryRows(
  canonicalMaterials: CanonicalEvidenceMaterials,
  evidence: ReportEvidence,
  custody: ReturnType<typeof splitCustodyEvents>,
  structureLabel: string,
  contentSummary: ReportEvidenceContentSummary,
  primaryContentItem: ReportEvidenceAsset | null,
  externalMode: boolean,
  verificationReference: string,
  /** Wire contract D — stored parts (digest semantics), not user items. */
  technicalPartCount: number = contentSummary.itemCount
): KeyValueRow[] {
  const explicitPrimaryItems =
    evidence.contentItems?.filter(
      (item) => item.artifactRole === "primary_evidence"
    ) ?? [];
  const multipleExplicitPrimary = explicitPrimaryItems.length > 1;
  const rows: KeyValueRow[] = [];
  const add = (label: string, value: string | null | undefined) => {
    if (value === null || value === undefined || value === "") return;
    rows.push({ label, value: String(value) });
  };

  add("Verification Reference", verificationReference);
  add(
    "Integrity State",
    mapVerificationStatusLabel(
      canonicalMaterials.evidenceRecord.verificationStatus
    )
  );

  const recordedDigestLabel =
    technicalPartCount > 1
      ? "Canonical Package Digest (SHA-256)"
      : "Original File SHA-256";

  add(recordedDigestLabel, safe(canonicalMaterials.fingerprint.fileSha256));
  add(
    "Canonical Fingerprint Hash",
    safe(canonicalMaterials.fingerprint.fingerprintHash)
  );

  if (technicalPartCount > 1 && primaryContentItem?.sha256) {
    add(
      multipleExplicitPrimary
        ? "Representative Primary Item SHA-256"
        : "Lead Item SHA-256",
      safe(primaryContentItem.sha256)
    );
  }

  add("Primary MIME Type", safe(contentSummary.primaryMimeType));
  add("Content Size", formatBytesHuman(evidence.sizeBytes));
  add("Forensic Custody Events", String(custody.forensic.length));
  add(
    "Signature Materials",
    canonicalMaterials.fingerprint.signatureBase64 &&
      canonicalMaterials.fingerprint.signingKeyId
      ? "Recorded"
      : "Incomplete"
  );
  add(
    "Timestamp Status",
    timestampStatusLabelOf(canonicalMaterials.trustDecision?.decision)
  );
  add(
    "Anchoring Status",
    otsVerificationLabelFor(canonicalMaterials.otsState.verification)
  );
  add("Last Verified At (UTC)", formatReportTimestamp(evidence.lastVerifiedAtUtc));
  add(
    "Last Verified Source",
    mapVerificationSourceLabel(evidence.lastVerifiedSource)
  );
  add(
    "Storage Lock Mode",
    mapObjectLockModePublicLabel(
      canonicalMaterials.storageState.storageObjectLockMode
    )
  );
  add(
    "Retention Until (UTC)",
    safe(canonicalMaterials.storageState.storageObjectLockRetainUntilUtc)
  );
  add("Report Generated At (UTC)", formatReportTimestamp(evidence.reportGeneratedAtUtc));
  add("Evidence Structure", structureLabel);
  add("Previewable Items", String(contentSummary.previewableItemCount));
  add("Downloadable Items", String(contentSummary.downloadableItemCount));
  add(
    "Verification Package Version",
    !externalMode && evidence.verificationPackageVersion
      ? String(evidence.verificationPackageVersion)
      : null
  );

  return rows;
}

/**
 * (2026-10-13) The OTS columns are presented as stored: the canonical state is
 * resolved from the proof bytes (ots-anchoring.ts), never rewritten from a
 * status, a txid or a time here.
 */
function resolveOtsPresentationEvidence(evidence: ReportEvidence): ReportEvidence {
  return evidence;
}

function buildReviewReadinessRows(
  canonicalMaterials: CanonicalEvidenceMaterials,
  evidence: ReportEvidence,
  custody: ReturnType<typeof splitCustodyEvents>,
  externalMode: boolean,
  // Intake role modeling (see buildTechnicalIdentityRows / executiveRows). For
  // intake evidence "Submitted By" is a role, never the contributor email.
  // Web/mobile capture is unchanged (isIntake defaults false).
  isIntake = false
): KeyValueRow[] {
  return [
    {
      label: "Human Summary Ready",
      value: evidence.reviewReadyAtUtc ? "Yes" : "Not recorded",
    },
    {
      label: "Verification Status",
      value: mapVerificationStatusLabel(
        canonicalMaterials.evidenceRecord.verificationStatus
      ),
    },
    {
      label: "Timestamp Status",
      value: timestampStatusLabelOf(canonicalMaterials.trustDecision?.decision),
    },

// (2026-10-29) The bounded failure CATEGORY — the shared sentence the
// technical appendix's "Timestamp Outcome" row states — never provider text.
{
  label: "Timestamp Outcome",
  value: tsaFailureNote(evidence.tsaFailureCode ?? null, Boolean(evidence.tsaFailureReason)) ?? "",
},

{
  label: "Bitcoin Anchoring Status",
  value: otsVerificationLabelFor(canonicalMaterials.otsState.verification),
},
    {
      label: "Immutable Storage",
      value: storageVerificationLabelOf(evidence.storageProtectionVerification),
    },
    {
      label: "Chain of Custody Present",
      value: custody.forensic.length > 0 ? "Yes" : "No",
    },
    {
      label: "Technical Materials Available",
      value:
        canonicalMaterials.fingerprint.fileSha256 &&
        canonicalMaterials.fingerprint.fingerprintHash &&
        canonicalMaterials.fingerprint.signatureBase64 &&
        canonicalMaterials.fingerprint.signingKeyId
          ? "Yes"
          : "Incomplete",
    },
    {
      label: "Submitted By",
      value: isIntake
        ? INTAKE_SUBMITTED_BY_LABEL
        : externalMode
          ? maskEmail(evidence.submittedByEmail)
          : safe(evidence.submittedByEmail),
    },
    {
      label: "Identity Level",
      value: reportIdentityLevelLabel(evidence),
    },
    ...(isIntake ? [] : reportIdentityRows(evidence)),
    {
      label: "Capture Method",
      // AUD-52 (2026-10-20) — how the channel came to be recorded is part of
      // the fact: a value derived later from a proven link is stated as such,
      // never presented as recorded at creation.
      value: acquisitionRecordedByQualified(
        captureMethodDisplayLabel({
          acquisitionMode: evidence.acquisitionMode ?? null,
        }),
        evidence.acquisitionModeSource ?? null,
      ),
    },
    {
      label: "Organization / Workspace",
      value: buildOrganizationDisplay(evidence),
    },
  ];
}

function buildEvidenceContentSummaryRows(
  contentSummary: ReportEvidenceContentSummary,
  primaryItem: ReportEvidenceAsset | null,
  evidence?: ReportEvidence
): KeyValueRow[] {
  const explicitPrimaryItems =
    evidence?.contentItems?.filter(
      (item) => item.artifactRole === "primary_evidence"
    ) ?? [];
  const multipleExplicitPrimary = explicitPrimaryItems.length > 1;
  const rows: KeyValueRow[] = [];
  const add = (label: string, value: string | null | undefined) => {
    if (value === null || value === undefined || value === "") return;
    rows.push({ label, value: String(value) });
  };

  add(
    "Structure",
    contentSummary.structure === "multipart"
      ? "Multipart evidence package"
      : "Single evidence item"
  );
  add("Total Items", String(contentSummary.itemCount));
  add("Previewable Items", String(contentSummary.previewableItemCount));
  add("Downloadable Items", String(contentSummary.downloadableItemCount));
  add(
    "Images",
    contentSummary.imageCount > 0 ? String(contentSummary.imageCount) : null
  );
  add(
    "Videos",
    contentSummary.videoCount > 0 ? String(contentSummary.videoCount) : null
  );
  add(
    "Audio",
    contentSummary.audioCount > 0 ? String(contentSummary.audioCount) : null
  );
  add(
    "PDF",
    contentSummary.pdfCount > 0 ? String(contentSummary.pdfCount) : null
  );
  add(
    "Text",
    contentSummary.textCount > 0 ? String(contentSummary.textCount) : null
  );
  add(
    "Other",
    contentSummary.otherCount > 0 ? String(contentSummary.otherCount) : null
  );
  add(
    multipleExplicitPrimary ? "Primary Evidence Set" : "Lead Review Item",
    multipleExplicitPrimary
      ? `${explicitPrimaryItems.length} items explicitly marked primary`
      : primaryItem
        ? safe(primaryItem.originalFileName || primaryItem.label)
        : null
  );
  add(
    multipleExplicitPrimary ? "Primary Evidence Coverage" : "Lead Item Type",
    multipleExplicitPrimary
      ? explicitPrimaryItems
          .map((item) => mapEvidenceAssetKindLabel(item.kind))
          .filter(Boolean)
          .slice(0, 3)
          .join(" • ")
      : primaryItem
        ? mapEvidenceAssetKindLabel(primaryItem.kind)
        : null
  );
  add("Primary MIME Type", safe(contentSummary.primaryMimeType));
  add("Total Size", safe(contentSummary.totalSizeDisplay));
  add("Composition Summary", safe(evidence?.contentCompositionSummary));
  add("Content Access Mode", safe(evidence?.contentAccessPolicy?.mode));
  add(
    "Content View Allowed",
    evidence?.contentAccessPolicy
      ? safeBooleanLabel(
          evidence.contentAccessPolicy.allowContentView,
          "Yes",
          "No",
          "Not recorded"
        )
      : null
  );
  add(
    "Download Allowed",
    evidence?.contentAccessPolicy
      ? safeBooleanLabel(
          evidence.contentAccessPolicy.allowDownload,
          "Yes",
          "No",
          "Not recorded"
        )
      : null
  );

  return rows;
}

const LEGAL_HOLD_SCOPE_LABEL: Record<string, string> = {
  EVIDENCE: "this record",
  CASE: "a linked case",
  WORKSPACE: "the workspace",
  UNRESOLVED: "an unresolved historical hold",
};

/**
 * ET-RPT-03 — the preservation hold line states the CANONICAL hold for this
 * record. It printed the S3 object-lock legal-hold header, which production
 * never sets (S3_OBJECT_LOCK_LEGAL_HOLD is deliberately inert), so an
 * evidence record under an active legal hold was reported "Legal Hold: OFF".
 */
export function reportLegalHoldLabel(hold: ReportRecordLegalHold | null | undefined): string {
  if (!hold) return "Not evaluated for this report";
  if (hold.state === "UNAVAILABLE") return "Could not be determined at report generation";
  if (hold.state === "NONE") return "None active at report generation";
  const scopes = [...new Set(hold.scopes)].map((s) => LEGAL_HOLD_SCOPE_LABEL[s] ?? s.toLowerCase());
  return scopes.length > 0 ? `Active (held through ${scopes.join(", ")})` : "Active";
}

function storageObjectLockLegalHoldLabel(status: string | null | undefined): string {
  return String(status ?? "").trim().toUpperCase() === "ON" ? "On" : "Not used";
}

function buildStorageRows(
  canonicalMaterials: CanonicalEvidenceMaterials,
  anchorSummary: ReportAnchorSummary | null,
  evidence: ReportEvidence,
  recordLegalHold: ReportRecordLegalHold | null | undefined,
): KeyValueRow[] {
  const rows: KeyValueRow[] = [
    { label: "Storage Region", value: safe(evidence.storageRegion) },
    {
      label: "Storage Protection Mode",
      value: mapObjectLockModePublicLabel(
        canonicalMaterials.storageState.storageObjectLockMode
      ),
    },
    {
      label: "Protected from modification until",
      value: formatReportTimestamp(
        canonicalMaterials.storageState.storageObjectLockRetainUntilUtc,
      ),
    },
    {
      label: "Legal Hold (preservation)",
      value: reportLegalHoldLabel(recordLegalHold),
    },
    {
      label: "Storage Object Lock legal hold",
      value: storageObjectLockLegalHoldLabel(evidence.storageObjectLockLegalHoldStatus),
    },
    {
      label: "Immutable Storage",
      value: storageVerificationLabelOf(evidence.storageProtectionVerification),
    },
    { label: "RFC 3161 Provider", value: safe(evidence.tsaProvider) },
    {
      label: "RFC 3161 URL",
      value: safe(evidence.tsaUrl),
    },
    { label: "RFC 3161 Serial", value: safe(evidence.tsaSerialNumber) },
    { label: "RFC 3161 Time (UTC)", value: formatReportTimestamp(evidence.tsaGenTimeUtc) },
    {
      label: "RFC 3161 Hash Algorithm",
      value: safe(evidence.tsaHashAlgorithm),
    },
    {
      label: "RFC 3161 Status",
      value: timestampStatusLabelOf(canonicalMaterials.trustDecision?.decision),
    },
    {
      label: "Bitcoin Anchoring Status",
      value: otsVerificationLabelFor(canonicalMaterials.otsState.verification),
    },
    {
      label: "Timestamp Outcome",
      value: tsaFailureNote(evidence.tsaFailureCode ?? null, Boolean(evidence.tsaFailureReason)) ?? "",
    },
  ].filter((row) => safe(row.value, "") !== "");
  
  // (2026-10-13) The facts the stored proof yields; the anchored time is
  // PROOVRA's recording time, never a Bitcoin block time.
  const otsRows: KeyValueRow[] = buildOtsAnchoringRows(evidence).filter(
    (row) => row.label !== "Bitcoin Anchoring" && safe(row.value, "") !== "",
  );

  rows.push(...otsRows);

  if (anchorSummary?.provider) {
    rows.push(
      {
        label: "External Anchor Provider",
        value: safe(anchorSummary.provider),
      },
    );
  }

  return rows;
}

function buildCustodyHashRows(
  events: ReportCustodyEvent[],
  isIntake = false,
): CustodyHashRow[] {
  return events
    .filter((event) => safe(event.eventHash, "") || safe(event.prevEventHash, ""))
    .map((event, index) => {
      const sequence =
        event.sequence !== null && event.sequence !== undefined
          ? String(event.sequence)
          : String(index + 1);

      return {
        sequence,
        atUtc: formatReportTimestamp(event.atUtc),
        // Flow-aware display label only — event hashes / chain are untouched.
        // Intake identity-snapshot is relabeled to the link creator (owner),
        // never implying the remote contributor.
        eventLabel:
          intakeCustodyEventLabel(event.eventType, isIntake) ??
          applyFlowAwareCustodyWording(
            mapCustodyEventLabel(event.eventType, event.labelHints),
            isIntake,
          ),
        prevEventHash: safe(event.prevEventHash),
        eventHash: safe(event.eventHash),
      };
    });
}

function determinePresentationMode(
  contentSummary: ReportEvidenceContentSummary,
  contentItems: ReportEvidenceAsset[],
  custody: ReturnType<typeof splitCustodyEvents>,
  evidence: ReportEvidence
): PresentationMode {
  let score = 0;

  if (contentSummary.itemCount >= 4) score += 1;
  if (contentSummary.itemCount >= 8) score += 2;
  if (contentSummary.previewableItemCount >= 4) score += 1;
  if (custody.forensic.length > 8) score += 1;
  if (evidence.certifications?.custodian || evidence.certifications?.qualifiedPerson) {
    score += 1;
  }

  const kinds = new Set(contentItems.map((item) => item.kind));
  if (kinds.size > 2) score += 1;
  if (kinds.has("video") || kinds.has("audio")) score += 1;

  const totalBytes = Number(contentSummary.totalSizeBytes ?? evidence.sizeBytes ?? 0);
  if (Number.isFinite(totalBytes) && totalBytes > 10 * 1024 * 1024) score += 1;

  if (score <= 1) return "simple";
  if (score <= 4) return "medium";
  return "heavy";
}

function mapReportVariant(mode: PresentationMode): ReportVariant {
  if (mode === "simple") return "compact";
  if (mode === "medium") return "balanced";
  return "full";
}

function buildPresentationDecisions(params: {
  presentationMode: PresentationMode;
  contentSummary: ReportEvidenceContentSummary;
  certifications: boolean;
}): ReportPresentationDecisions {
  const { presentationMode, contentSummary, certifications } = params;

  return {
    showAllPreviewableItems: true,
    showSupportingPreviewCards: contentSummary.previewableItemCount > 1,
    compactExecutiveSummary: presentationMode === "simple",
    compactForensicStatement: presentationMode === "simple",
    showHashChainDetailsInMainFlow: false,
    showEvidenceContentSection: presentationMode !== "simple",
    showCertificationSection: certifications,
    appendixDepth:
      presentationMode === "simple"
        ? "compact"
        : presentationMode === "medium"
          ? "balanced"
          : "full",
  };
}

function buildCertificationBlockTitle(
  kind: "custodian" | "qualified"
): string {
  return kind === "custodian"
    ? "Custodian declaration (not verified by PROOVRA)"
    : "Qualified-person declaration (not verified by PROOVRA)";
}

function buildCertificationCallout(
  cert: ReportCertificationSnapshot,
  kind: "custodian" | "qualified"
): CalloutModel {
  const title = buildCertificationBlockTitle(kind);
  const status = safe(cert?.status, "").toUpperCase();

  if (status === "ATTESTED") {
    // PRO-O1-05 (RG-18, DEC-25) — a DECLARATION, stated as one: the attestor's
    // name, title and organization are what a workspace member entered.
    // PROOVRA records that the declaration was made and binds it to the
    // preserved evidence state; it does not verify the person, their
    // qualification or the truth of the statement.
    return {
      title,
      body:
        kind === "custodian"
          ? "A custodian declaration is recorded for the preserved evidence state. The attestor's name, title and organization are as entered by a workspace member; PROOVRA has not verified the person's identity or role, or the truth of the statement."
          : "A qualified-person declaration is recorded for the preserved evidence state. The attestor's name, title and organization are as entered by a workspace member; PROOVRA has not verified the person's identity or qualification, or the truth of the statement.",
      tone: "neutral",
    };
  }

  if (status === "REVOKED") {
    return {
      title,
      body:
        kind === "custodian"
          ? "A custodian certification record was revoked. Review the record carefully and use the attached state information to understand the revocation context."
          : "A qualified-person certification record was revoked. Review the record carefully and use the attached state information to understand the revocation context.",
      tone: "danger",
    };
  }

  return {
    title,
    body:
      kind === "custodian"
        ? "A custodian certification workflow exists but is not yet fully attested."
        : "A qualified-person certification workflow exists but is not yet fully attested.",
    tone: status === "REQUESTED" || status === "DRAFT" ? "warning" : "neutral",
  };
}

function buildCertificationRows(
  cert: ReportCertificationSnapshot,
  kind: "custodian" | "qualified"
): KeyValueRow[] {
  const prefix = kind === "custodian" ? "Custodian" : "Qualified Person";

  return [
    {
      label: `${prefix} Status`,
      value: mapCertificationStatusLabel(cert?.status),
    },
    { label: `${prefix} Version`, value: String(cert?.version ?? "N/A") },
    { label: `${prefix} Requested At`, value: safe(cert?.requestedAtUtc) },
    { label: `${prefix} Attested At`, value: safe(cert?.attestedAtUtc) },
    // PRO-O1-05 — declared values, labelled as declared (not verified).
    { label: `${prefix} Attestor Name (declared)`, value: safe(cert?.attestorName) },
    { label: `${prefix} Attestor Title (declared)`, value: safe(cert?.attestorTitle) },
    {
      label: `${prefix} Organization (declared)`,
      value: safe(cert?.attestorOrganization),
    },
    {
      label: `${prefix} Certification Hash`,
      value: safe(cert?.certificationHash),
    },
    { label: `${prefix} Revoked At`, value: safe(cert?.revokedAtUtc) },
  ];
}

function buildForensicIntegrityStatementModel(
  verifyUrl: string,
  structureLabel: string,
  externalMode: boolean,
  evidence?: ReportEvidence
) {
  const explicitPrimaryCount =
    evidence?.contentItems?.filter(
      (item) => item.artifactRole === "primary_evidence"
    ).length ?? 0;
  const multipleExplicitPrimary = explicitPrimaryCount > 1;
  return {
    introLead:
      "Procedural verification checklist",
    introBody:
      "Use this section as a review workflow for validating the report against the preserved evidence package and the verification endpoint.",
    includedBulletItems: [
      multipleExplicitPrimary
        ? "Confirm the verification reference, package structure, and the explicit primary evidence set."
        : "Confirm the verification reference, package structure, and lead review item.",
      multipleExplicitPrimary
        ? "Validate the representative primary-item SHA-256, the canonical package digest, and the canonical fingerprint hash against the preserved materials."
        : "Validate the lead item SHA-256, original file or canonical package digest, and canonical fingerprint hash against the preserved materials.",
"Review custody chronology before relying on the evidence record.",
      "Use the verification endpoint for signature, timestamp token, and anchoring proof validation.",
    ],
    reviewSteps:
      structureLabel === "Single evidence item"
        ? [
            "Obtain the original evidence file.",
            "Compute the SHA-256 hash of the evidence file.",
            "Compare the computed hash with the value listed in this report.",
            "Verify the digital signature using the provided public key.",
            "Verify the RFC 3161 timestamp token, when present.",
            "Verify the OpenTimestamps proof, when present.",
            "Review the forensic chain of custody events.",
            "Review immutable storage details, when present.",
          ]
        : [
            "Obtain the complete multipart evidence set.",
            "Review the canonical fingerprint and listed evidence parts.",
"Validate the canonical package digest against the recorded package structure and item SHA-256 values.",
            "Verify the digital signature using the provided public key.",
            "Verify the RFC 3161 timestamp token, when present.",
            "Verify the OpenTimestamps proof, when present.",
            "Review the forensic chain of custody events.",
            "Review immutable storage details, when present.",
          ],
    note:
      "Where a timestamp, anchoring record, or signature package exists, this PDF identifies the exact reference values while the verification workflow preserves the heavier validation payloads.",
    legalNotice: {
      title: "Procedural note",
      body:
        "This checklist is operational only and is intentionally separate from the report's legal interpretation section.",
      tone: "neutral" as const,
    },
    verificationLinkLabel: externalMode
      ? "Public verification page:"
      : "Verification link:",
    verificationLinkText: externalMode
      ? "Open public verification page"
      : verifyUrl,
  };
}

function buildTechnicalAppendixCourtRows(params: {
  canonicalMaterials: CanonicalEvidenceMaterials;
  evidence: ReportEvidence;
  structureLabel: string;
  contentSummary: ReportEvidenceContentSummary;
  primaryContentItem: ReportEvidenceAsset | null;
  custody: ReturnType<typeof splitCustodyEvents>;
  reportVersion: number;
  verificationReference: string;
  /** Wire contract D — stored parts (digest semantics), not user items. */
  technicalPartCount?: number;
}): KeyValueRow[] {
  const technicalMultipart =
    (params.technicalPartCount ?? params.contentSummary.itemCount) > 1;
  const explicitPrimaryItems =
    params.evidence.contentItems?.filter(
      (item) => item.artifactRole === "primary_evidence"
    ) ?? [];
  const multipleExplicitPrimary = explicitPrimaryItems.length > 1;

  return [
    {
      label: "Verification Reference",
      value: params.verificationReference,
    },
    {
      label: "Package Structure",
      value: `${params.structureLabel} • ${params.contentSummary.itemCount} item${
        params.contentSummary.itemCount === 1 ? "" : "s"
      }`,
    },
    {
      label: multipleExplicitPrimary ? "Primary Evidence Set" : "Lead Review Item",
      value: multipleExplicitPrimary
        ? `${explicitPrimaryItems.length} items explicitly marked primary`
        : params.primaryContentItem?.originalFileName ??
          params.primaryContentItem?.label ??
          "No identified lead item",
    },
    {
  label: "File Digest Present",
  value: params.canonicalMaterials.fingerprint.fileSha256 ? "Yes" : "No",
},
{
  label: "Canonical Fingerprint Present",
  value: params.canonicalMaterials.fingerprint.fingerprintHash ? "Yes" : "No",
},
{
  label: "Signature Present",
  value: params.canonicalMaterials.fingerprint.signatureBase64 ? "Yes" : "No",
},
{
  label: "Public Key Reference",
  value:
    params.evidence.signingKeyId && params.evidence.signingKeyVersion != null
      ? buildPublicSigningKeyReference(
          params.evidence.signingKeyId,
          params.evidence.signingKeyVersion
        )
      : "Not recorded",
},
{
  label: "Custody Chain Present",
  value: params.custody.forensic.length > 0 ? "Yes" : "No",
},
{
  label: "Report Schema Version",
  value: `v${params.reportVersion}`,
},
{
  label: "Verification Package Version",
  value: params.evidence.verificationPackageVersion
    ? `v${params.evidence.verificationPackageVersion}`
    : `Aligned with report v${params.reportVersion} when generated`,
},
{
  label: "Canonical JSON",
  value: params.evidence.fingerprintCanonicalJson
    ? "Available in technical materials / verification package"
    : "Not embedded in appendix",
},
{
  label: technicalMultipart
    ? "Primary Package Digest Type"
    : "Primary Digest Type",
  value:
    technicalMultipart
      ? "Canonical multipart package digest"
      : "Original file digest",
},
    {
      label: "Signature Material",
      value:
        params.evidence.signatureBase64 &&
        params.evidence.signingKeyId &&
        params.evidence.signingKeyVersion != null
          ? "Recorded"
          : "Incomplete",
    },
    {
      label: "Timestamp Material",
      value: timestampStatusLabelOf(params.canonicalMaterials.trustDecision?.decision),
    },
{
  // The Bitcoin anchoring card's sentence (canonical materials).
  label: "Bitcoin anchoring",
  value: otsReportVerificationSentence(params.canonicalMaterials.otsState, formatTimestampForReportUtc).replace(/\.$/, ""),
},
    {
      label: "Forensic Custody Events",
      value: String(params.custody.forensic.length),
    },
{
  label: "Access Activity",
  value:
    "Recorded in the verification package with the complete custody chain.",
},
    {
      label: "Immutable Storage",
      value: storageVerificationLabelOf(params.evidence.storageProtectionVerification),
    },
  ];
}

function attachDuplicateDigestGroups(
  items: ReportEvidenceAsset[]
): ReportEvidenceAsset[] {
  const bySha = new Map<string, ReportEvidenceAsset[]>();

  for (const item of items) {
    const sha = safe(item.sha256, "").toLowerCase();
    if (!sha || sha === "n/a" || sha === "not recorded") continue;

    const group = bySha.get(sha) ?? [];
    group.push(item);
    bySha.set(sha, group);
  }

  let groupNumber = 0;
  const duplicateById = new Map<
    string,
    NonNullable<ReportEvidenceAsset["duplicateDigest"]>
  >();

  for (const group of bySha.values()) {
    if (group.length < 2) continue;

    groupNumber += 1;

    const groupId = `D-${String(groupNumber).padStart(2, "0")}`;
    const matchingFileNames = group.map((item) =>
      safe(item.originalFileName || item.label, "Unnamed evidence item")
    );

    for (const item of group) {
      duplicateById.set(item.id, {
        groupId,
        groupNumber,
        groupSize: group.length,
        matchingFileNames,
      });
    }
  }

  return items.map((item) => ({
    ...item,
    duplicateDigest: duplicateById.get(item.id) ?? null,
  }));
}

function buildCustodyCounts(custody: ReturnType<typeof splitCustodyEvents>) {
  const displayedForensicEvents = custody.forensic.length;
  const packageForensicEvents = custody.forensic.length;
  const accessEvents = custody.access.length;
  const totalPackageEvents = custody.all.length;

  return {
    displayedForensicEvents,
    packageForensicEvents,
    accessEvents,
    totalPackageEvents,
    label:
      displayedForensicEvents === packageForensicEvents
        ? `${displayedForensicEvents} forensic events`
        : `Displayed forensic events: ${displayedForensicEvents} / Package forensic events: ${packageForensicEvents}`,
  };
}

export async function buildReportViewModel(
  input: ReportV2Input
): Promise<ReportViewModel> {
  const mode: ReportArtifactMode = input.externalMode ? "external" : "internal";
  const verifyUrl = buildVerifyUrl(input.verifyUrl);
  const verificationReference = buildPublicVerificationReference(input.verificationRef);
  const technicalUrl = verifyUrl.includes("?")
    ? `${verifyUrl}&tab=technical`
    : `${verifyUrl}?tab=technical`;

  const parsedFingerprintSummary = parseFingerprintSummary(
    input.evidence.fingerprintCanonicalJson
  );

  const contentSummary = resolveContentSummary(
    input.evidence,
    parsedFingerprintSummary
  );
  const resolvedContentItems = resolveContentItems(input.evidence);
  // Wire contract D (2026-10-29) — the counts above are USER items (one
  // screen recording is one item). Digest semantics (package vs file digest,
  // the multipart explanation, the timestamped-digest label) follow the
  // STORED parts: a recording's technical parts plus its capture records. A
  // snapshot without them stored one part per item.
  const captureRecords = Array.isArray(input.evidence.captureRecords)
    ? input.evidence.captureRecords
    : [];
  const technicalPartCount = Math.max(
    contentSummary.itemCount,
    resolvedContentItems.reduce(
      (acc, item) => acc + Math.max(1, item.technicalParts?.length ?? 1),
      0
    ) + captureRecords.length
  );
  const technicalContentSummary: ReportEvidenceContentSummary =
    technicalPartCount > contentSummary.itemCount
      ? { ...contentSummary, itemCount: technicalPartCount, structure: "multipart" }
      : contentSummary;
  const structureLabel =
    input.evidence.evidenceStructure?.trim() ||
    evidenceStructureLabel(contentSummary);

  const previewPolicy = resolvePreviewPolicy(input.evidence);
  const display = resolveDisplayDescriptor(input.evidence, contentSummary);
  const custody = splitCustodyEvents(input.custodyEvents);
  const otsEvidence = resolveOtsPresentationEvidence(input.evidence);
  const integrityVerified = isIntegrityVerified(input.evidence);
  const trustDecision = buildTrustDecision({
    evidence: otsEvidence,
    custodyEvents: custody.forensic,
    isIntake: input.acquisition?.isIntake === true,
  });
  // Phase 2/3 — seal canonical evidence materials at report generation
  // time. The bundle is the single chokepoint through which Report-v2
  // consumes lifecycle truth (reviewer evidence type, OTS effective
  // status / honesty rule, workspace scope, legal boundary copy).
  // Every material carries `snapshotSemantics: "report-snapshot-only"`
  // because outputType is REPORT_SNAPSHOT — the report cannot
  // accidentally drift to live state.
  const canonicalMaterials = buildReportCanonicalMaterials({
    evidence: otsEvidence,
    custodyEvents: input.custodyEvents,
    trustDecision,
    snapshotGeneratedAtUtc: input.generatedAtUtc,
    mediaIntelligence: input.mediaIntelligence ?? null,
  });
  const reviewGuidance = resolveReviewGuidance(
    input.evidence,
    contentSummary.itemCount,
    contentSummary.previewableItemCount,
    integrityVerified
  );
  const legalLimitations = resolveLegalLimitations(input.evidence);
  const anchorSummary = resolveAnchorSummary(input.evidence);
  const externalMode = mode === "external";
  const presentationMode = determinePresentationMode(
    contentSummary,
    resolvedContentItems,
    custody,
    input.evidence
  );
  const reportVariant: ReportVariant = mapReportVariant(presentationMode);
const optimizedContentItems = await optimizeEvidencePreviews(
  resolvedContentItems,
  presentationMode
);

const contentItems = attachDuplicateDigestGroups(optimizedContentItems);

const primaryContentItem = resolvePrimaryContentItem(
  input.evidence,
  contentItems
);
  const presentationBuckets: ReportPresentationBuckets = buildPresentationBuckets({
    items: contentItems,
    primaryItem: primaryContentItem,
    presentationMode,
  });
  const presentationDecisions = buildPresentationDecisions({
    presentationMode,
    contentSummary,
    certifications: Boolean(
      input.evidence.certifications?.custodian ||
        input.evidence.certifications?.qualifiedPerson
    ),
  });

  const verificationMatrix = buildVerificationMatrix({
    signals: trustDecision.signals,
    identity: input.evidence.acquisitionIdentity ?? null,
    acquisitionMode: input.evidence.acquisitionMode ?? null,
    packageSeal: { kind: "SELF" },
    publication: { kind: "DOCUMENT" },
  });
  const executiveConclusion = buildExecutiveConclusion(trustDecision);
  const legalLimitationShort = buildLegalLimitationShort();
  const reviewSequence = buildReviewSequence(
    primaryContentItem?.originalFileName ?? primaryContentItem?.label
  );
  const mismatchSummary = buildMismatchNarrative({
    trustDecision,
    integrityVerified,
    forensicEventCount: custody.forensic.length,
  });

  // THE canonical TSA reading (the trust decision's signal), never a raw word.
  const timestampTone = timestampToneOf(trustDecision);
  // AUD-44 — the canonical storage verification state, never the row's facts.
  const storageTone = storageToneOf(input.evidence.storageProtectionVerification);
  const storageAndTimestampTone =
    timestampTone === "danger" || storageTone === "danger"
      ? "danger"
      : timestampTone === "success" && storageTone === "success"
        ? "success"
        : "warning";

  const technicalQrEnabled =
    !externalMode &&
    (Boolean(input.downloadUrl) ||
      process.env.REPORT_INCLUDE_TECHNICAL_QR === "true");

  // UC-OUT-001 — no QR code to a page that answers "not found".
  const publicVerificationPublished = input.publicVerificationPublished !== false;
  const [publicQrDataUrl, technicalQrDataUrl] = await Promise.all([
    publicVerificationPublished ? generateQrDataUrl(verifyUrl) : Promise.resolve(null),
    technicalQrEnabled
      ? generateQrDataUrl(technicalUrl)
      : Promise.resolve(null),
  ]);

  const leadItemName =
    primaryContentItem?.originalFileName ??
    primaryContentItem?.label ??
    "No identified lead item";

  const heroCards: InfoCard[] = [
    {
      label: "Lead Review Item",
      value: primaryContentItem
        ? `${safe(leadItemName)} (${mapEvidenceAssetKindLabel(
            primaryContentItem.kind
          )})`
        : "No primary item identified",
      tone: "neutral",
    },
    {
      label: "Evidence Package",
      value: `${structureLabel} • ${contentSummary.itemCount} item${
        contentSummary.itemCount === 1 ? "" : "s"
      }`,
      tone: "neutral",
    },
    {
      label: "Storage & Timestamp",
      value: buildIntegrityReadinessSummary(canonicalMaterials, input.evidence.storageProtectionVerification),
      tone: storageAndTimestampTone,
    },
    {
      label: "Publication Posture",
      value: trustDecision.anchoringStatusLabel,
      tone:
        trustDecision.presentationState === "VERIFIED_FINALIZED"
          ? "success"
          : trustDecision.presentationTone === "danger"
            ? "danger"
            : "warning",
    },
  ];

const technicalAppendix = buildTechnicalAppendixModel(
  canonicalMaterials,
  otsEvidence,
  externalMode,
  anchorSummary,
  technicalContentSummary
);

const { packageReady: verificationPackageAvailable } = deriveCanonicalArtifactAvailability({
  verificationPackageVersion: input.evidence.verificationPackageVersion,
  verificationPackageGeneratedAtUtc: input.evidence.verificationPackageGeneratedAtUtc,
});

// Phase D Blocker 3 — per-artifact completeness must come from the
// per-artifact presence record persisted by the worker at package
// generation time. The previous code inferred ALL artifacts as present
// purely because a package record existed. That overclaimed completeness
// for any package that was generated with reduced artifact coverage
// (rate-limited, partial regeneration, future variants).
//
// Resolution order:
//   1. If verificationPackageMetadata.manifestPresent etc are present, use
//      them directly.
//   2. If the metadata blob is absent (legacy records before Phase D),
//      fall back to a CONSERVATIVE wording ("Package record present;
//      component-level artifact presence not independently confirmed").
const packageMetadata =
  input.evidence.verificationPackageMetadata ?? null;
const packageMetadataPresent = packageMetadata !== null;

const componentFlag = (
  field: keyof NonNullable<typeof input.evidence.verificationPackageMetadata>
): boolean | null => {
  if (!verificationPackageAvailable) return false;
  if (!packageMetadata) return null;
  const value = packageMetadata[field];
  return typeof value === "boolean" ? value : null;
};

const verificationPackageIntegrity = {
  available: verificationPackageAvailable,
  version: verificationPackageAvailable
    ? input.evidence.verificationPackageVersion ?? null
    : null,
  generatedAtUtc: verificationPackageAvailable
    ? input.evidence.verificationPackageGeneratedAtUtc ?? null
    : null,
  // Per-component presence: boolean when known from the persisted
  // metadata, null when it is a legacy record without per-component
  // tracking. Renderers MUST surface "presence not independently
  // confirmed" for nulls and never present them as success.
  manifestPresent: componentFlag("manifestPresent"),
  signedManifestPresent: componentFlag("signedManifestPresent"),
  // The legacy code claimed manifestDigestPresent unconditionally; we
  // collapse it onto signedManifestPresent (the digest IS the signed
  // manifest payload) and emit null when unknown.
  manifestDigestPresent: componentFlag("signedManifestPresent"),
  checksumIndexPresent: componentFlag("checksumIndexPresent"),
  auditExportIncluded: componentFlag("auditExportIncluded"),
  custodyExportIncluded: componentFlag("custodyExportIncluded"),
  accessExportIncluded: componentFlag("accessExportIncluded"),
  // Truthful summary so downstream renderers can choose conservative
  // copy without re-deriving the same logic.
  componentPresenceSource: packageMetadataPresent
    ? ("verification_package_metadata" as const)
    : verificationPackageAvailable
      ? ("legacy_inferred_unknown" as const)
      : ("not_generated" as const),
  componentPresenceNote: packageMetadataPresent
    ? "Per-component presence is reported from the verification package's persisted artifact-presence record."
    : verificationPackageAvailable
      ? "Package record present; component-level artifact presence not independently confirmed for this legacy record. Inspect the verification package archive to verify which components are included."
      : "No verification package has been generated for this evidence record yet.",
};

  const forensicIntegrityStatement = buildForensicIntegrityStatementModel(
    verifyUrl,
    structureLabel,
    externalMode,
    input.evidence
  );

// The report's AUDIENCE decides whether coordinates print. The authorized
// report (the owner's and the full forensic package's) always prints the
// location the submitter opted in to and the device recorded — the processor
// passes true. Only an external projection passes false, and then the record's
// coordinates read WITHHELD, never "not recorded".
const recordedLocationDisclosed = input.recordedLocationDisclosed === true;
const captureLat = recordedLocationDisclosed ? input.evidence.gps.lat : null;
const captureLng = recordedLocationDisclosed ? input.evidence.gps.lng : null;

const hasCaptureContext = hasCaptureLocationMetadata({
  lat: captureLat,
  lng: captureLng,
});

const captureLocationModel =
  hasCaptureContext && captureLat !== null && captureLng !== null
    ? buildCaptureLocationDisplayModel({
        lat: captureLat,
        lng: captureLng,
        accuracyMeters: input.evidence.gps.accuracyMeters,
        width: 1200,
        height: 720,
      })
    : null;

// Provenance-aware labels.
//
// Intake-link contributions carry locationSource = INTAKE_LINK_GEOLOCATION
// and MUST NOT borrow the Capture title/description — they were
// recorded by an external contributor's browser at upload time, not by
// the PROOVRA secure-capture flow. Authenticated capture (and every
// legacy row, which the migration backfilled to CAPTURE_BROWSER_GEOLOCATION
// or left null) keeps the historical title verbatim.
//
// Copy is deliberately humble: "Location was provided by the
// contributor's browser during upload" — never "this proves where the
// evidence was captured" — so the report cannot be read as legal
// proof of physical presence. The shared legal-boundary string is
// retained at the bottom so the long-form disclaimer is identical in
// both branches.
const reportedLocationSource = input.evidence.gps.locationSource ?? null;
// THE canonical location state — the same reading every surface states.
const locationState = resolveEvidenceLocation({
  lat: captureLat,
  lng: captureLng,
  accuracyMeters: input.evidence.gps.accuracyMeters,
  locationSource: reportedLocationSource,
  requestOutcome: input.evidence.gps.requestOutcome ?? null,
  requirement: input.evidence.gps.requirement ?? null,
  providerReportedMock: input.evidence.gps.providerReportedMock === true,
  // Stored coordinates this audience may not see: WITHHELD, never NOT_RECORDED.
  ...(recordedLocationDisclosed ? {} : { lat: input.evidence.gps.lat, lng: input.evidence.gps.lng, withheld: true }),
});
const isIntakeLinkLocation = isIntakeLinkLocationSource(reportedLocationSource);

// 2026-11-12 — THE STREET MAP (owner decision revising AUD-025 / AUD-19 for
// this feature): requested ONLY here, for a newly generated report that prints
// a saved, authorized location (captureLat / captureLng are null otherwise),
// from the one configured source; the composed PNG is embedded in the PDF.
// A source that is not configured, refused, slow or failing yields the honest
// "Map preview unavailable" note; generation always continues.
const captureMap =
  hasCaptureContext && captureLat !== null && captureLng !== null
    ? await renderCaptureLocationReportMap({
        lat: captureLat,
        lng: captureLng,
        accuracyMeters: input.evidence.gps.accuracyMeters,
      })
    : null;

const captureContext = hasCaptureContext && captureLat !== null && captureLng !== null
  ? {
      title: isIntakeLinkLocation ? "Upload session location" : "Capture location",
      // AUD-37 — a fix the device provider reported as MOCKED is stated with
      // its warning; the label alone would read as an ordinary recorded location.
      statusLabel: locationState.providerReportedMock && locationState.detail
        ? `${locationState.label} · ${locationState.detail}`
        : locationState.label,
      description: isIntakeLinkLocation
        ? `${intakeLinkLocationProvenanceSentence(reportedLocationSource)} Captured after an explicit Share click — not silently. Coordinates are evidence of what the contributor's device reported at the moment of upload, not independent proof of physical presence.`
        : evidenceLocationMeaning(input.evidence.acquisitionMode ?? null),
      lat:
        captureLocationModel?.latLabel ??
        formatCaptureLocationCoordinate(captureLat),
      lng:
        captureLocationModel?.lngLabel ??
        formatCaptureLocationCoordinate(captureLng),
      accuracyRadius:
        captureLocationModel?.accuracyLabel ??
        formatCaptureLocationAccuracy(input.evidence.gps.accuracyMeters),
      // UC-PROV-001 — a "(server UTC)" label never falls back to the
      // device clock.
      capturedAtLabel: formatReportTimestamp(
        input.evidence.acquisitionMode === "SECURE_INTAKE_LINK" || input.acquisition?.isIntake === true
          ? input.evidence.intakeReceipt?.submittedAtUtc
          : input.evidence.capturedAtUtc ?? input.evidence.createdAtUtc
      ),
      // Provenance-aware source label. Defaults to the historical
      // CAPTURE label when locationSource is null so every report
      // produced before this feature shipped renders byte-identically.
      sourceLabel: evidenceLocationSourceLabel(reportedLocationSource),
      legalBoundary: CAPTURE_LOCATION_LEGAL_BOUNDARY,
      // Never the locally synthesised grid "map" (2026-11-12): a real street
      // map from the configured source, or the outage note.
      map:
        captureMap?.status === "rendered"
          ? { dataUrl: captureMap.dataUrl, attribution: captureMap.attribution }
          : null,
      mapUnavailableNote: CAPTURE_LOCATION_REPORT_MAP_UNAVAILABLE_NOTE,
    }
  : null;

  // AUD-025 — never the coordinates: a log line is not evidence storage.
  console.info("[report-v2] capture-context build", {
    evidenceId: input.evidence.id,
    hasCaptureContext,
    mapPreview: captureMap ? captureMap.status : "none",
    ...(captureMap?.status === "unavailable" ? { mapUnavailableReason: captureMap.reason } : {}),
  });

  return {
    mode,
    presentationMode,
    reportVariant,
    generatedAtUtc: input.generatedAtUtc,
    intakeReceipt: input.evidence.acquisitionMode === "SECURE_INTAKE_LINK" ? input.evidence.intakeReceipt ?? null : null,
    buildInfo: input.buildInfo ?? null,
    verifyUrl,
    technicalUrl,
    publicVerificationPublished,
    captureManifest: input.captureManifest ?? null,
    supersession: input.supersession ?? null,
    certifiedOriginal: input.certifiedOriginal ?? null,
    version: input.version,

    title: display.displayTitle,
    subtitle: display.displayDescription,

    evidenceReference: verificationReference,
    recordStatusLabel: mapRecordStatusLabel(input.evidence.status),
    verificationStatusLabel: mapVerificationStatusLabel(
      canonicalMaterials.evidenceRecord.verificationStatus
    ),
    integrityVerified,
    trustDecision,
    verificationMatrix,
    acquisitionIdentity: input.evidence.acquisitionIdentity ?? null,
    // Phase 2/3 — canonical materials snapshot. Renderers consume this
    // for reviewer-evidence-type, OTS effective status, workspace
    // scope, legal boundary copy. Sealed at report-snapshot time.
    canonicalMaterials,
    anchorSummary,
    verificationPackageIntegrity,
    executiveConclusion,
    legalLimitationShort,
    reviewSequence,
    mismatchSummary,

    heroCards,

    executiveRows: buildExecutiveRows(
      canonicalMaterials,
      input.evidence,
      structureLabel,
      contentSummary,
      primaryContentItem,
      externalMode,
      input.acquisition ?? null,
      verificationReference
    ),
    verificationSummaryRows: buildVerificationSummaryRows(
      canonicalMaterials,
      input.evidence,
      custody,
      structureLabel,
      contentSummary,
      primaryContentItem,
      externalMode,
      verificationReference,
      technicalPartCount
    ),
    reviewReadinessRows: buildReviewReadinessRows(
      canonicalMaterials,
      input.evidence,
      custody,
      externalMode,
      input.acquisition?.isIntake === true
    ),
    contentSummaryRows: buildEvidenceContentSummaryRows(
      contentSummary,
      primaryContentItem,
      input.evidence
    ),

    reviewGuidance,
    legalLimitations,

    contentSummary,
    contentItems,
    captureRecords,
    continuousRecording: input.evidence.continuousRecording ?? null,
    combinedRecording: input.evidence.combinedRecording ?? null,
    technicalPartCount,
    primaryContentItem,
    structureLabel,
    presentation: {
      decisions: presentationDecisions,
      buckets: presentationBuckets,
    },

    galleryEnabled: contentItems.some((item) => isPreviewRenderable(item)),
    inventoryRows: buildInventoryRows(contentItems),

    certifications: {
      custodian: input.evidence.certifications?.custodian ?? null,
      qualifiedPerson: input.evidence.certifications?.qualifiedPerson ?? null,
      hasAny: Boolean(
        input.evidence.certifications?.custodian ||
          input.evidence.certifications?.qualifiedPerson
      ),
    },

    certificationBlocks: [
      input.evidence.certifications?.custodian
        ? {
            kind: "custodian",
            callout: buildCertificationCallout(
              input.evidence.certifications.custodian,
              "custodian"
            ),
            rows: buildCertificationRows(
              input.evidence.certifications.custodian,
              "custodian"
            ),
          }
        : null,
      input.evidence.certifications?.qualifiedPerson
        ? {
            kind: "qualified",
            callout: buildCertificationCallout(
              input.evidence.certifications.qualifiedPerson,
              "qualified"
            ),
            rows: buildCertificationRows(
              input.evidence.certifications.qualifiedPerson,
              "qualified"
            ),
          }
        : null,
    ].filter(Boolean) as ReportViewModel["certificationBlocks"],

    storageRows: buildStorageRows(canonicalMaterials, anchorSummary, input.evidence, input.recordLegalHold),
    storageCallouts: [
      buildStorageCallout(input.evidence.storageProtectionVerification),
      buildTimestampCallout(canonicalMaterials, input.evidence.tsaFailureReason),
      buildOtsCallout(canonicalMaterials),
    ],

    forensicRows: buildTimelineRows(
      custody.forensic,
      input.acquisition?.isIntake === true,
    ),
    accessRows: buildTimelineRows(
      custody.access,
      input.acquisition?.isIntake === true,
    ),
    custodyHashRows: buildCustodyHashRows(
      custody.forensic,
      input.acquisition?.isIntake === true,
    ),
    custodyCounts: buildCustodyCounts(custody),

    technicalIdentityRows: buildTechnicalIdentityRows(
      input.evidence,
      externalMode,
      input.acquisition?.isIntake === true,
    ),
    technicalFingerprintNarrative: buildFingerprintNarrative(
      parsedFingerprintSummary,
      technicalContentSummary
    ),
    technicalAppendix,

    forensicIntegrityStatement,

    qr: {
      publicEnabled: true,
      technicalEnabled: technicalQrEnabled,
      publicLabel: "Open verification page",
      technicalLabel: "Technical materials",
      publicDataUrl: publicQrDataUrl,
      technicalDataUrl: technicalQrDataUrl,
    },

    // Phase 31.10 — pass-through. When the caller doesn't supply
    // intelligence (every legacy caller), the field is null and
    // the renderer emits NO additional HTML.
    mediaIntelligence: input.mediaIntelligence ?? null,

    // Enterprise Technical Metadata layer — compact technical summary
    // carried verbatim. Null for callers that don't supply it.
    technicalSummary: input.technicalSummary ?? null,

    // Phase 4A Final Closure — intelligence summary carried verbatim.
    intelligenceSummary: input.intelligenceSummary ?? null,

    // UC-4 — DERIVED screen-review summary carried verbatim.
    derivedReview: input.derivedReview ?? null,

    // Phase 4B Final Closure (I2) — lifecycle summary carried verbatim.
    lifecycleSummary: input.lifecycleSummary ?? null,

    meta: {
      hasCoreCrypto: hasCoreCryptoMaterials(input.evidence),
      acquisition: input.acquisition ?? null,
      acquisitionMode: input.evidence.acquisitionMode ?? null,
      captureContext,
      captureLocationState: captureContext
        ? "recorded"
        : locationState.state === "INVALID"
          ? "incomplete"
          : "absent",
      locationState: {
        state: locationState.state,
        label: locationState.label,
        tone: locationState.tone,
        detail: locationState.detail,
        requirement: locationState.requirement,
        providerReportedMock: locationState.providerReportedMock,
      },
      previewPolicy,
      anchorSummary,
      display,
      publicEvidenceTypeLabel: mapPublicEvidenceTypeLabel(
        input.evidence,
        contentSummary
      ),
      reviewReadinessSummary: buildReviewReadinessRows(
        canonicalMaterials,
        input.evidence,
        custody,
        externalMode,
        input.acquisition?.isIntake === true
      ),
      timestampRows: buildTimestampRows(canonicalMaterials.timestampState, technicalContentSummary, canonicalMaterials.trustDecision?.decision),
      otsRows: buildOtsRows(otsEvidence),
      anchorRows: buildAnchorRows(anchorSummary),
      signingKeyReference: buildPublicSigningKeyReference(
        input.evidence.signingKeyId,
        input.evidence.signingKeyVersion
      ),
      fileSizeLabel: formatBytesHuman(input.evidence.sizeBytes),
      primaryHash: primaryContentItem?.sha256 ?? "N/A",
      // Intake: role label, never the contributor/workspace email (role model
      // consistent with the Executive Summary + Technical Appendix). Web/mobile
      // capture keeps the authenticated uploader email exactly as before.
      submittedByLabel:
        input.acquisition?.isIntake === true
          ? "Remote Contributor via Secure Intake Link"
          : externalMode
            ? maskEmail(input.evidence.submittedByEmail)
            : safe(input.evidence.submittedByEmail),
      verificationPackageVersionLabel: input.evidence.verificationPackageVersion
        ? String(input.evidence.verificationPackageVersion)
        : "N/A",
      reviewerSummaryVersionLabel: input.evidence.reviewerSummaryVersion
        ? String(input.evidence.reviewerSummaryVersion)
        : "N/A",
      lastVerifiedSourceLabel: mapVerificationSourceLabel(
        input.evidence.lastVerifiedSource
      ),
courtAppendixRows: buildTechnicalAppendixCourtRows({
  canonicalMaterials,
  evidence: otsEvidence,
  structureLabel,
  contentSummary,
  primaryContentItem,
  custody,
  reportVersion: input.version,
  verificationReference,
  technicalPartCount,
}),
      signingKeyLabel: buildPublicSigningKeyReference(
        input.evidence.signingKeyId,
        input.evidence.signingKeyVersion
      ),
      tsaMessageImprint: input.evidence.tsaMessageImprint ?? "N/A",
      otsHash: canonicalMaterials.otsState.otsHash ?? "N/A",
      anchorHash: anchorSummary?.anchorHash ?? "N/A",
    },
  };
}
