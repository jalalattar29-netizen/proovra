import { buildReadmeDe, buildCustodianDeclarationTemplateDe, buildQualifiedPersonTemplateDe, buildSystemProcessDeclarationDe, buildVerificationReadmeDe } from "./german-package-guides.generated.js";
import { germanGuideReadingCopy, buildGermanManifestVerificationGuide } from "./german-package-guide-documents.js";
import archiver from "archiver";
import {
  DISCLOSURE_MANIFEST_FILE,
  DISCLOSURE_PROFILE_DESCRIPTIONS,
  DISCLOSURE_PROFILE_LABELS,
  buildDisclosureManifest,
  captureCompletenessNote,
  captureCompletenessRows,
  externalRecordValues,
  projectJsonForDisclosure,
  EXTERNAL_LOCATION_FILES,
  projectTextForDisclosure,
  validatePackageConsistency,
  TSA_VALIDATED_QUALIFICATION_STATEMENT,
  type DisclosureProfile,
  type PackageAcquisitionIdentity,
  type DisclosureReason,
  type DisclosureRecord,
  type TimestampValidationRecord,
} from "@proovra/shared";
import path from "node:path";
import { resolveReportSnapshotForensicCount, withPackageFingerprintSemantics } from "./verification-package-snapshot-facts.js";
// Phase 4B — lifecycle + exchange manifests integration.
import { buildLifecycleAndExchangeManifests } from "./verification-package-lifecycle.js";
void buildLifecycleAndExchangeManifests; // tree-shake guard
import { createHash, createPublicKey, verify as verifySignature } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdtemp, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Transform, type Readable } from "stream";
import { getObjectStream } from "./storage.js";
import { HashingMeter, cleanupStagedTemp, type StagedPackage } from "./verification-package-staging.js";
// Phase O1.5C — bounded verification package pipeline spans.
// NEVER proof contents / signatures / TSA tokens / OTS proof bytes /
// private keys in attributes.
import { PROOVRA_SPAN_NAMES, withProovraSpan } from "./otel.js";

const _pkgNoop = () => undefined;
async function _emitPackagePipelineSpans(evidenceId: string) {
  const attrs = { "proovra.operation": "package_pipeline", "proovra.evidence_id": evidenceId };
  await withProovraSpan(PROOVRA_SPAN_NAMES.PACKAGE_GENERATE, attrs, _pkgNoop);
  await withProovraSpan(PROOVRA_SPAN_NAMES.PACKAGE_MANIFEST_CREATE, attrs, _pkgNoop);
  await withProovraSpan(PROOVRA_SPAN_NAMES.PACKAGE_ATTESTATIONS_COLLECT, attrs, _pkgNoop);
  await withProovraSpan(PROOVRA_SPAN_NAMES.PACKAGE_SIGNER_SNAPSHOT_GENERATE, attrs, _pkgNoop);
  await withProovraSpan(PROOVRA_SPAN_NAMES.PACKAGE_ZIP_FINALIZE, attrs, _pkgNoop);
  await withProovraSpan(PROOVRA_SPAN_NAMES.PACKAGE_UPLOAD, attrs, _pkgNoop);
}
import {
  CAPTURE_LOCATION_CONTEXT_DESCRIPTION,
  CAPTURE_LOCATION_LEGAL_BOUNDARY,
  buildCaptureLocationExternalMapUrl,
  deriveAnchorSemantics,
  OTS_FAILURE_LABELS,
  OTS_STATE_SENTENCES,
  OTS_STATE_WORDS,
  otsBlocksPublication,
  otsBoundaryFor,
  presentOtsAnchoring,
  resolveOtsAnchoring,
  withShippedAnchoring,
  type AnchorMode as SharedAnchorMode,
  type OtsAnchoring,
  type OtsChainRecord,
  type OtsState,
  type OtsVerificationKey,
  type TrustSignal,
  deriveCanonicalWorkspaceScope,
  describeCanonicalWorkspaceScope,
  evidenceLocationSourceLabel,
  intakeLinkLocationProvenanceSentence,
  isIntakeLinkLocationSource,
  getReviewerArtifactRoleLabel,
  getReviewerEvidenceCategories,
  getReviewerEvidenceTypeLabel,
  hasCaptureLocationMetadata,
  resolveEvidenceLocation,
  classifyCustodyEventType,
  buildVerificationMatrix,
  type CanonicalEvidenceMaterials,
  // UC-0 — acquisition authority + artifact classes.
  ACQUISITION_GLOBAL_QUALIFIER,
  ACQUISITION_LIMITATION_TEXT,
  normalizePartArtifactClass,
  resolveEvidenceAcquisition,
  // Format 5 — the seal that binds every entry, including the report.
  PACKAGE_FORMAT_VERSION_SEALED,
  PACKAGE_SEAL_FILE,
  PACKAGE_SEAL_SIGNATURE_FILE,
  buildPackageSeal,
  serializePackageSeal,
  type PackageSealSignature,
  findForbiddenArtifactPhrases,
  // 2026-10-29 — wire contract D: user evidence items vs technical parts.
  projectEvidenceArtifacts,
  SCREEN_RECORDING_COMBINED_ASSET_KIND,
  continuousRecordingFactsFromCustody,
  continuousRecordingAcquisitionText,
} from "@proovra/shared";
import {
  PROOVRA_MULTIPART_LEGAL_BOUNDARY_NOTE,
  PROOVRA_MULTIPART_RECOMPUTATION_NOTE,
  PROOVRA_MULTIPART_REVIEWER_EXPLANATION,
} from "@proovra/shared-evidence-presentation";
import type { ReportTrustDecision } from "./report-v2/types.js";
import { otsVerificationLabelFor } from "./report-v2/ots-presentation.js";
import { renderCaptureLocationMapPreviewPng } from "./capture-location-map.js";
import { captureMethodDisplayLabel } from "@proovra/shared-runtime/technical-metadata";
import { publicKeySpkiSha256 } from "@proovra/shared-runtime";
import { bindPackageSealKey } from "./signing/package-seal-key.js";
import { assertWorkerSignerUsable } from "./signing/signer-control-guard.js";
import { signPackageManifestDigest } from "./signing/package-signer.js";
import { OutputVerificationError } from "./output-verification-error.js";

type VerificationEvidenceFile = {
  name: string;
  /** Optional: present only on legacy/in-memory callers. ORIGINAL parts are
   *  STREAMED from storage (storageBucket/storageKey + sha256 + sizeBytes). */
  buffer?: Buffer | null;
  sha256?: string | null;
  mimeType?: string | null;
  sizeBytes?: number | null;
  originalFileName?: string | null;
  partIndex?: number | null;
  storageBucket?: string | null;
  storageKey?: string | null;
  /** ET-PKG-15 — the version the integrity pre-read hashed; the package streams it. */
  storageVersionId?: string | null;
  storageRegion?: string | null;
  storageObjectLockMode?: string | null;
  storageObjectLockRetainUntilUtc?: string | null;
  storageObjectLockLegalHoldStatus?: string | null;
  artifactRole?: "primary_evidence" | "supporting_evidence" | "attachment" | null;
  artifactRoleSource?: string | null;
  checklistStepId?: string | null;
  checklistStepLabel?: string | null;
  sourceLabel?: string | null;
  /** UC-0 — EvidencePart.artifactClass (ORIGINAL | CAPTURE_MANIFEST). */
  artifactClass?: string | null;
};

type VerificationPackageArtifactPresence = {
  manifestPresent: boolean;
  signedManifestPresent: boolean;
  checksumIndexPresent: boolean;
  auditExportIncluded: boolean;
  custodyExportIncluded: boolean;
  accessExportIncluded: boolean;
};

type VerificationCertificationRecord = {
  declarationType: "CUSTODIAN" | "QUALIFIED_PERSON";
  status: "DRAFT" | "REQUESTED" | "ATTESTED" | "REVOKED";
  version: number;
  requestedAtUtc: string | null;
  requestedByUserId: string | null;
  attestedAtUtc: string | null;
  attestedByUserId: string | null;
  attestorName: string | null;
  attestorTitle: string | null;
  attestorEmail: string | null;
  attestorOrganization: string | null;
  statementMarkdown: string | null;
  statementSnapshot: unknown;
  signatureText: string | null;
  certificationHash: string | null;
  revokedAtUtc: string | null;
  revokedByUserId: string | null;
  revokeReason: string | null;
};

type AnchorMode = SharedAnchorMode;

type AnchorPayload = {
  version: 1;
  evidenceId: string;
  reportVersion: number;
  fileSha256: string;
  fingerprintHash: string;
  lastEventHash: string | null;
  anchorHash: string;
  generatedAtUtc: string;
  status?: AnchorMode;
  statusLabel?: string;
  transactionId?: string | null;
  anchoredAtUtc?: string | null;
  /** The record's canonical OTS state (2026-10-13). */
  otsState?: OtsState | null;
};

type PackageManifest = {
  packageType: "PROOVRA_VERIFICATION_PACKAGE";
  version: number;
  /** THE package identity, minted before any child document (2026-10-07). */
  packageId: string | null;
  /** FULL_FORENSIC | EXTERNAL_DISCLOSURE (see disclosure-manifest.json). */
  disclosureProfile: DisclosureProfile;
  /** The previous report version's package this one supersedes, if any. */
  supersedesPackage: { packageId: string; reportVersion: number } | null;
  /** EXTERNAL_DISCLOSURE: the FULL_FORENSIC package of the same version. */
  sourceFullPackageId: string | null;
  /**
   * THE digest the evidence signature and the RFC 3161 token certify
   * (README "timestamp.tsr" and step 4 reference this exact field).
   * Single file: SHA-256 of the file. Multipart: see evidenceFileSha256Semantics.
   */
  evidenceFileSha256: string | null;
  evidenceFileSha256Semantics: string | null;
  /** Where PROOVRA publishes this package's identity and seal key. */
  packageVerificationUrl: string | null;
  /**
   * CANONICAL VERIFICATION IDENTITY (owner decision 2026-10-14) — the record's
   * permanent verification page: the same URL the report's QR code and text
   * carry, for every version. It verifies the record; it serves no files.
   */
  recordVerificationUrl: string | null;
  evidenceId: string | null;
  reportVersion: number | null;
  signingKeyId: string | null;
  signingKeyVersion: string | null;
  multipart: boolean;
  // Phase D Blocker 5 — multipart hash semantics in the package manifest
  // so downstream tooling can interpret
  // evidence.fileSha256 correctly without out-of-band knowledge.
  hashSemantics?: string | null;
  fileSha256Label?: string | null;
  multipartManifestSha256?: string | null;
  multipartManifestRecomputationMethod?: string | null;
  rawEvidenceType?: string | null;
  rawEvidenceTypeSource?: string | null;
  reviewerEvidenceType?: string | null;
  evidenceStructure?: string | null;
  itemCount?: number | null;
  contentCategories?: string[] | null;
  fileCount: number;
  generatedAtUtc: string;
  accessSnapshotGeneratedAtUtc?: string | null;
  anchorIncluded: boolean;
  anchorMode: AnchorMode;
  anchorStatusLabel?: string | null;
  anchorProvider: string | null;
  /** THE canonical OpenTimestamps state (2026-10-13); opentimestamps.json states it too. */
  otsState: OtsState;
  /** THE canonical verification (CHAIN_VERIFIED only from an independent Bitcoin-chain check). */
  otsVerification: OtsVerificationKey;
  /** Only when the executed proof path derives it (ANCHORED). */
  transactionId: string | null;
  verificationProfile: "FORENSIC_INTEGRITY";
  contents: {
    evidenceFiles: boolean;
    fingerprint: boolean;
    signature: boolean;
    publicKey: boolean;
    custody: boolean;
    timestampToken: boolean;
    anchor: boolean;
    evidenceManifest: boolean;
    originalLinkage: boolean;
    forensicCustody: boolean;
    accessActivity: boolean;
    reportArtifact: boolean;
    courtReadiness: boolean;
    certificationTemplates: boolean;
    verifyHtml: boolean;
    readme: boolean;
    actualCertifications: boolean;
    duplicateDigests: boolean;
    trustDecision: boolean;
    packageChecksums: boolean;
    signedPackageManifest: boolean;
    verificationInstructions: boolean;
    verificationScript: boolean;
    caseMetadata: boolean;
    auditAccessReport: boolean;
    captureContext: boolean;
    captureContextMapPreview: boolean;
  };
};

type VerificationPackageMetadata = {
  title?: string | null;
  rawEvidenceType?: string | null;
  rawEvidenceTypeSource?: string | null;
  reviewerEvidenceType?: string | null;
  evidenceStructure?: string | null;
  itemCount?: number | null;
  // Phase D Blocker 5 — multipart hash semantics surfaced as first-class
  // package metadata. Reviewers must be able to tell from the package
  // alone whether evidence.fileSha256 is the SHA-256 of an original file
  // (single_file) or a synthetic composite of per-part SHA-256s
  // (multipart_composite, with multipartManifestSha256 reproducible).
  hashSemantics?: string | null;
  multipartManifestSha256?: string | null;
  fileSha256Label?: string | null;
  contentCategories?: string[] | null;
  imageCount?: number | null;
  videoCount?: number | null;
  audioCount?: number | null;
  pdfCount?: number | null;
  textCount?: number | null;
  otherCount?: number | null;
  mimeType?: string | null;
  evidenceStatus?: string | null;
  verificationStatus?: string | null;
  captureMethod?: string | null;
  identityLevelSnapshot?: string | null;
  submittedByEmail?: string | null;
  /** Intake only: the link issuer's email, by role (closure re-audits R-1 / R-2). */
  linkIssuerEmail?: string | null;
  submittedByAuthProvider?: string | null;
  /**
   * THE acquisition identity snapshot's facts (creation-time custody event):
   * who acted, on what footing, recorded when. No email, user id or name —
   * those stay in the role-safe fields above.
   */
  acquisitionIdentity?: PackageAcquisitionIdentity | null;
  /** True when this evidence was acquired via a Secure Intake Link. Drives
   *  role-safe labeling of the submitter/capture-method fields in
   *  case-metadata.json + original-linkage.json (the identity-snapshot email
   *  is the LINK CREATOR / workspace owner, NOT the remote contributor). */
  isIntake?: boolean | null;
  /**
   * UC-0 — Evidence.acquisitionMode as snapshotted for this output. The ONE
   * source of every capture-method / acquisition label in the package.
   */
  acquisitionMode?: string | null;
  createdAtUtc?: string | null;
  capturedAtUtc?: string | null;
  deviceTimeIso?: string | null;
  uploadedAtUtc?: string | null;
  signedAtUtc?: string | null;
  reportGeneratedAtUtc?: string | null;
  storageRegion?: string | null;
  storageObjectLockMode?: string | null;
  storageObjectLockRetainUntilUtc?: string | null;
  storageObjectLockLegalHoldStatus?: string | null;
  storageImmutable?: boolean | null;
  tsaStatus?: string | null;
  otsStatus?: string | null;
  verificationPackageVersion?: number | null;
  recordedIntegrityVerifiedAtUtc?: string | null;
  caseId?: string | null;
  caseName?: string | null;
  matterNumber?: string | null;
  clientName?: string | null;
  /** Organization-supplied customer identifier; see buildCaseMetadata. */
  customerId?: string | null;
  reviewer?: string | null;
  jurisdiction?: string | null;
  retentionPolicy?: string | null;
  workspaceId?: string | null;
  organizationId?: string | null;
  teamId?: string | null;
  ownerUserId?: string | null;
  captureLocation?: {
    lat?: number | null;
    lng?: number | null;
    accuracyMeters?: number | null;
    /** Provenance — drives the package's source label. Null is treated
     * as the historical CAPTURE label for byte-identical legacy output. */
    locationSource?: string | null;
    /** A location request outcome recorded in the custody chain. */
    requestOutcome?: string | null;
    /** The collection plan's location requirement. */
    requirement?: string | null;
    /** AUD-37 — the device's provider marked the fix as mocked. */
    providerReportedMock?: boolean | null;
  } | null;
};

/**
 * THE canonical location state of the packaged record (capture-location.ts).
 * Coordinates leave the package only through `coordinates` (valid pairs).
 */
function packageLocationState(metadata: VerificationPackageMetadata) {
  return resolveEvidenceLocation(metadata.captureLocation ?? null);
}

/** The case-metadata location block: valid coordinates only, plus the canonical state. */
function packageCaptureLocationBlock(metadata: VerificationPackageMetadata) {
  const location = packageLocationState(metadata);
  return {
    captureLocation: location.coordinates
      ? {
          lat: location.coordinates.lat,
          lng: location.coordinates.lng,
          accuracyMeters: location.coordinates.accuracyMeters,
          legalBoundary: CAPTURE_LOCATION_LEGAL_BOUNDARY,
        }
      : null,
    // AUD-37 — providerReportedMock: the device provider marked the fix as mocked.
    locationState: {
      state: location.state,
      label: location.label,
      detail: location.detail,
      // Only when true: an ordinary package keeps its exact shape.
      ...(location.providerReportedMock ? { providerReportedMock: true } : {}),
    },
  };
}

type CustodyEventRecord = {
  sequence?: number | null;
  atUtc?: string | null;
  eventType?: string | null;
  payload?: unknown;
  prevEventHash?: string | null;
  eventHash?: string | null;
};

export type PackageEntry =
  | { name: string; buffer: Buffer; contentType?: string }
  // A STREAMED entry (an ORIGINAL evidence part) whose bytes were streamed from
  // storage into the archive, never buffered. Its digest/size are the canonical
  // values already computed at ingest, recorded here for the checksums index.
  | { name: string; streamed: true; sha256: string; sizeBytes: number; contentType?: string };

function splitCustodyEvents(
  custody: unknown
): { forensic: CustodyEventRecord[]; access: CustodyEventRecord[] } {
  if (!Array.isArray(custody)) {
    return { forensic: [], access: [] };
  }

  const forensic: CustodyEventRecord[] = [];
  const access: CustodyEventRecord[] = [];

  for (const item of custody) {
    const event =
      item && typeof item === "object" ? (item as CustodyEventRecord) : null;
    if (!event) continue;

    // A withheld entry (internal workspace activity, not evidence custody)
    // stays in custody.json for chain continuity and is neither of these.
    const category = classifyCustodyEventType(String(event.eventType ?? ""));
    if (category === "access") {
      access.push(event);
    } else if (category === "forensic") {
      forensic.push(event);
    }
  }

  return { forensic, access };
}

/** Characters no filesystem path segment may carry. */
const RESERVED_FILENAME_CHARS: ReadonlySet<string> = new Set([
  "<",
  ">",
  ":",
  '"',
  "/",
  "\\",
  "|",
  "?",
  "*",
]);

/**
 * Replace reserved filename characters and C0 controls (0x00-0x1F) with "-".
 * Written as an explicit code-point check rather than a regex character class
 * containing the control range, so the sanitizer needs no lint suppression.
 * Identical character set, identical output.
 */
function replaceUnsafeFilenameCharacters(value: string): string {
  let out = "";
  for (const ch of value) {
    out +=
      RESERVED_FILENAME_CHARS.has(ch) || ch.charCodeAt(0) <= 0x1f ? "-" : ch;
  }
  return out;
}

function normalizeFileName(name: string, fallback: string): string {
  const trimmed = typeof name === "string" ? name.trim() : "";
  if (!trimmed) return fallback;

  const normalized = replaceUnsafeFilenameCharacters(trimmed)
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);

  return normalized || fallback;
}

function formatTimestampForFile(value: string | null | undefined): string | null {
  if (!value || typeof value !== "string") return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().replace(/:\d{2}\.\d{3}Z$/, "Z").replace(/:/g, "-");
}

function mapMimeTypeToExtension(mimeType: string | null | undefined): string {
  const normalized =
    typeof mimeType === "string" ? mimeType.trim().toLowerCase() : "";
  switch (normalized) {
    case "image/png":
      return "png";
    case "image/jpeg":
    case "image/jpg":
    case "photo":
      return "jpg";
    case "image/webp":
      return "webp";
    case "video/mp4":
    case "video":
      return "mp4";
    case "video/quicktime":
      return "mov";
    case "audio/mpeg":
    case "audio":
      return "mp3";
    case "audio/wav":
      return "wav";
    case "application/pdf":
    case "document":
    case "pdf":
      return "pdf";
    case "text/plain":
      return "txt";
    case "application/json":
      return "json";
    default:
      return "bin";
  }
}

/**
 * Phase D Blocker 2 — strip directory components before exposing a filename
 * through the verification package JSON. Defensive against legacy
 * EvidencePart rows that may still carry raw "Folder/Subfolder/file.ext"
 * paths persisted before the API-side sanitization landed.
 *
 * Returns null on null/empty/path-only inputs.
 */
function stripPathForPackageExposure(
  value: string | null | undefined
): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const normalized = trimmed.replace(/\\/g, "/");
  const segments = normalized.split("/");
  for (let i = segments.length - 1; i >= 0; i -= 1) {
    const seg = segments[i]?.trim();
    if (!seg) continue;
    if (seg === "." || seg === "..") continue;
    // Drop leading dots so ".env" / "..." don't display as hidden.
    const noLeadingDots = seg.replace(/^\.+/, "").trim();
    if (!noLeadingDots) continue;
    return noLeadingDots.length > 255
      ? noLeadingDots.slice(0, 254) + "…"
      : noLeadingDots;
  }
  return null;
}

/**
 * A file-name stem safe in any ZIP tool: letters and digits of EVERY script are
 * kept (an Arabic, Cyrillic or CJK name used to be stripped to nothing and fall
 * back to "evidence", so the package lost the contributor's name); everything
 * else becomes "-". Accents are still dropped from LATIN letters only ("Café"
 * → "cafe", as before); other scripts keep their marks (Arabic "إيصال" keeps
 * its hamza), and the result is recomposed (NFC). archiver marks a non-ASCII
 * entry name as UTF-8 (general purpose bit 11). Cut by code point, so the cut
 * never splits a character.
 */
function sanitizeFileBaseName(value: string, maxLen = 120): string {
  const normalized = Array.from(
    value
      .normalize("NFKD")
      .replace(/(?<=[A-Za-z])\p{M}+/gu, "")
      .normalize("NFC")
      .replace(/[^\p{L}\p{M}\p{N}]+/gu, "-")
      .replace(/-+/g, "-")
      .replace(/^[-.]+|[-.]+$/g, "")
      .toLowerCase(),
  )
    .slice(0, maxLen)
    .join("")
    .replace(/-+$/g, "");

  return normalized || "evidence";
}

function deriveEvidenceDescriptor(params: {
  evidenceType?: string | null;
  mimeType?: string | null;
  captureMethod?: string | null;
}): string {
  const typeLabel =
    typeof params.evidenceType === "string" && params.evidenceType.trim()
      ? params.evidenceType.trim().toLowerCase()
      : params.mimeType
        ? params.mimeType.split("/")[0]
        : "evidence";

  // UC-PROV-008 — the file name describes the CONTENT, never an origin: the
  // captureMethod column is a structure value (UPLOADED_FILE for a direct
  // screen capture), so it no longer prefixes the name.
  void params.captureMethod;
  const methodLabel = "evidence";

  if (typeLabel === "document" || typeLabel === "pdf") {
    return `${methodLabel}-document`;
  }
  if (typeLabel === "photo" || typeLabel === "image") {
    return `${methodLabel}-image`;
  }
  if (typeLabel === "video") {
    return `${methodLabel}-video`;
  }
  if (typeLabel === "audio") {
    return `${methodLabel}-audio`;
  }

  return `${methodLabel}-evidence`;
}

function normalizeFileNameSegments(parts: Array<string | null | undefined>): string {
  return parts
    .filter(
      (part): part is string => typeof part === "string" && part.trim().length > 0
    )
    .map((part) => sanitizeFileBaseName(part))
    .filter((part) => part !== "")
    .join("-");
}

/**
 * ET-PKG-14 — every ROOT entry name the generator writes itself. A single-file
 * record is placed at the package root under a name derived from its title, so
 * a record titled "fingerprint" with no capture/upload time became
 * "fingerprint.json" — a second entry with the path of the fixed fingerprint,
 * listed twice in the checksum index while Map-based verifiers saw one. Kept
 * exhaustive by test/package-entry-name-collision.test.ts.
 */
export const RESERVED_ROOT_ENTRY_NAMES: ReadonlySet<string> = new Set([
  "README.txt",
  "README.de.txt",
  "package-manifest.verify.de.txt",
  "disclosure-manifest.json",
  "timestamp-validation.json",
  "access-activity.json",
  "acquisition.json",
  "anchor.json",
  "audit-access-report.json",
  "canonical-record.json",
  "capture-context.json",
  "case-metadata.json",
  // UC-PROV-007 — neutral naming (no forbidden artifact phrase in a package name).
  "reviewer-readiness-checklist.json",
  "custody.json",
  "duplicate-digests.json",
  "evidence-manifest.json",
  "fingerprint.json",
  "forensic-custody.json",
  "integrity-summary.json",
  "map-preview.png",
  "opentimestamps-proof.ots",
  "opentimestamps.json",
  "original-linkage.json",
  "package-checksums.json",
  "package-manifest-public-key.pem",
  "package-manifest.json",
  "package-manifest.sig",
  "package-manifest.verify.txt",
  "package-mode.json",
  PACKAGE_SEAL_FILE,
  PACKAGE_SEAL_SIGNATURE_FILE,
  "public-key.pem",
  "review-artifact-boundaries.json",
  "signature.txt",
  "timestamp.tsr",
  "trust-decision.json",
]);

const RESERVED_ROOT_ENTRY_NAMES_FOLDED = new Set([...RESERVED_ROOT_ENTRY_NAMES].map((n) => n.toLowerCase()));

/** A root evidence file never takes a reserved entry name. */
export function avoidReservedRootEntryName(name: string): string {
  // Case-insensitive: most extractors (Windows, macOS) fold case, so README.txt
  // and readme.txt collide on disk even though ZIP paths are case-sensitive.
  return RESERVED_ROOT_ENTRY_NAMES_FOLDED.has(name.toLowerCase())
    ? `evidence-${name}`
    : name;
}

export function buildEvidencePackageFileName(params: {
  evidenceTitle?: string | null;
  originalFileName?: string | null;
  evidenceType?: string | null;
  mimeType?: string | null;
  captureMethod?: string | null;
  capturedAtUtc?: string | null;
  uploadedAtUtc?: string | null;
  partIndex?: number | null;
  totalParts: number;
  fileOrder: number;
}): string {
  const extension = mapMimeTypeToExtension(params.mimeType);
  const timestamp = formatTimestampForFile(
    params.capturedAtUtc ?? params.uploadedAtUtc
  );
  const hasTitle =
    typeof params.evidenceTitle === "string" &&
    params.evidenceTitle.trim().length > 0;
  const hasOriginal =
    typeof params.originalFileName === "string" &&
    params.originalFileName.trim().length > 0;

  const originalNameBase = hasOriginal
    ? sanitizeFileBaseName(
        path.basename(
          params.originalFileName!.trim(),
          path.extname(params.originalFileName!)
        )
      )
    : null;

  const titleBase = hasTitle
    ? sanitizeFileBaseName(params.evidenceTitle!.trim())
    : null;

  const descriptor = deriveEvidenceDescriptor({
    evidenceType: params.evidenceType,
    mimeType: params.mimeType,
    captureMethod: params.captureMethod,
  });

  const partLabel =
    params.totalParts > 1
      ? `part-${String(params.partIndex ?? params.fileOrder).padStart(2, "0")}`
      : null;

  let baseName: string;

  if (params.totalParts > 1) {
    if (originalNameBase) {
      baseName = normalizeFileNameSegments([originalNameBase, timestamp]);
    } else if (titleBase) {
      baseName = normalizeFileNameSegments([titleBase, partLabel, timestamp]);
    } else {
      baseName = normalizeFileNameSegments([descriptor, partLabel, timestamp]);
    }
  } else if (titleBase) {
    baseName = normalizeFileNameSegments([titleBase, timestamp]);
  } else if (originalNameBase) {
    baseName = normalizeFileNameSegments([originalNameBase, timestamp]);
  } else {
    baseName = normalizeFileNameSegments([descriptor, timestamp]);
  }

  if (!baseName) {
    baseName = timestamp ? `evidence-${timestamp}` : "evidence-item";
  }

  if (params.totalParts > 1) {
    const orderPrefix = String(params.fileOrder).padStart(
      String(params.totalParts).length,
      "0"
    );
    baseName = `${orderPrefix}-${baseName}`;
  }

  const fileName = `${baseName}.${extension}`;
  // Multi-part files live under evidence-parts/; only a root file can collide.
  return params.totalParts > 1 ? fileName : avoidReservedRootEntryName(fileName);
}

function safeText(value: string | null | undefined, fallback = "N/A"): string {
  const text = typeof value === "string" ? value.trim() : "";
  // A stored "null" / "undefined" (a stringified absent value) is absent: the
  // package's human-readable material never prints it as text.
  if (/^(?:null|undefined)$/i.test(text)) return fallback;
  return text || fallback;
}

function buildReviewerEvidenceMetadata(metadata: VerificationPackageMetadata) {
  return {
    rawEvidenceType: metadata.rawEvidenceType ?? null,
    rawEvidenceTypeSource: metadata.rawEvidenceTypeSource ?? null,
    reviewerEvidenceType:
      metadata.reviewerEvidenceType ??
      getReviewerEvidenceTypeLabel({
        itemCount: metadata.itemCount ?? null,
        structure:
          metadata.evidenceStructure === "Multipart evidence package"
            ? "multipart"
            : metadata.evidenceStructure === "Single evidence item"
              ? "single"
              : null,
        imageCount: metadata.imageCount ?? null,
        videoCount: metadata.videoCount ?? null,
        audioCount: metadata.audioCount ?? null,
        pdfCount: metadata.pdfCount ?? null,
        textCount: metadata.textCount ?? null,
        otherCount: metadata.otherCount ?? null,
        evidenceType: metadata.rawEvidenceType ?? null,
        mimeType: metadata.mimeType ?? null,
      }),
    evidenceStructure:
      metadata.evidenceStructure ??
      ((metadata.itemCount ?? 0) > 1
        ? "Multipart evidence package"
        : "Single evidence item"),
    itemCount: metadata.itemCount ?? null,
    contentCategories:
      metadata.contentCategories ??
      getReviewerEvidenceCategories({
        itemCount: metadata.itemCount ?? null,
        structure:
          metadata.evidenceStructure === "Multipart evidence package"
            ? "multipart"
            : metadata.evidenceStructure === "Single evidence item"
              ? "single"
              : null,
        imageCount: metadata.imageCount ?? null,
        videoCount: metadata.videoCount ?? null,
        audioCount: metadata.audioCount ?? null,
        pdfCount: metadata.pdfCount ?? null,
        textCount: metadata.textCount ?? null,
        otherCount: metadata.otherCount ?? null,
        evidenceType: metadata.rawEvidenceType ?? null,
        mimeType: metadata.mimeType ?? null,
      }),
    imageCount: metadata.imageCount ?? null,
    videoCount: metadata.videoCount ?? null,
    audioCount: metadata.audioCount ?? null,
    pdfCount: metadata.pdfCount ?? null,
    textCount: metadata.textCount ?? null,
    otherCount: metadata.otherCount ?? null,
  };
}

function sha256Hex(bufferOrText: Buffer | string): string {
  return createHash("sha256").update(bufferOrText).digest("hex");
}

function jsonBuffer(value: unknown): Buffer {
  return Buffer.from(JSON.stringify(value, null, 2), "utf8");
}

// -----------------------------------------------------------------------------
// THE PACKAGE'S OPENTIMESTAMPS MATERIAL (2026-10-13) — pure, unit-testable.
//
// The state is the ONE canonical resolution (`resolveOtsAnchoring`), computed
// against THIS package's fingerprint digest (the SHA-256 of the fingerprint.json
// bytes it carries). Rules:
//   * `opentimestamps-proof.ots` is the stored proof's exact bytes, included
//     only when they parse and commit to that digest. Never fabricated.
//   * `opentimestamps.json` states the canonical state, the digest ↔ proof
//     mapping, the proof's SHA-256, the attestation facts the proof yields and
//     the validator — for every state except NOT_REQUESTED.
//   * A proof-integrity failure (malformed, digest mismatch, unsupported
//     operation, invalid attestation) refuses the package (otsBlocksPublication).
//   * A txid appears only when the executed proof path derived it; the
//     anchored time is when PROOVRA recorded the anchor, not a block time.
// -----------------------------------------------------------------------------

export type OtsPackageArtifactInput = {
  status: string | null;
  proofBase64: string | null;
  hash: string | null;
  calendar: string | null;
  bitcoinTxid?: string | null;
  anchoredAtUtc: string | null;
  upgradedAtUtc: string | null;
  failureReason: string | null;
  /** When the digest was submitted (the first OTS custody event), when known. */
  submittedAtUtc?: string | null;
  /**
   * The digest every proof must commit to: the SHA-256 of the package's own
   * fingerprint.json bytes. Required to include a proof.
   */
  fingerprintHash?: string | null;
  /** The OpenTimestamps client the worker ran, e.g. "opentimestamps-client 0.7.2". */
  otsClient?: string | null;
  /** The independent Bitcoin-chain check of the stored proof (evidence.ots_chain_*). */
  chain?: OtsChainRecord | null;
};

export type OtsPackageArtifactCompanion = {
  schema: "PROOVRA_OPENTIMESTAMPS_STATE";
  version: 3;
  /** THE canonical state (packages/shared ots-anchoring.ts). */
  state: OtsState;
  /** THE canonical verification: CHAIN_VERIFIED only from an independent Bitcoin-chain check. */
  verification: OtsVerificationKey;
  title: string;
  status: string;
  label: string;
  sentence: string;
  failureCode: string | null;
  failureLabel: string | null;
  /** The record's evidence digest: the SHA-256 of fingerprint.json. */
  evidenceDigest: { algorithm: "sha256"; hex: string | null; file: "fingerprint.json" };
  /** The digest the INCLUDED proof commits to, read from its bytes. */
  committedDigest: { algorithm: "sha256"; hex: string; matchesEvidenceDigest: boolean } | null;
  proof: { file: "opentimestamps-proof.ots"; sha256: string; sizeBytes: number } | null;
  attestation: {
    type: "BITCOIN_BLOCK_HEADER" | "PENDING_CALENDAR";
    bitcoinBlockHeight: number | null;
    /** Only when the executed proof path derives it. */
    bitcoinTxid: string | null;
    merkleRootHex: string | null;
    pendingCalendarCount: number;
  } | null;
  calendar: string | null;
  submittedAtUtc: string | null;
  /** When PROOVRA recorded ANCHORED — not a Bitcoin block time. */
  anchoredRecordedAtUtc: string | null;
  upgradedAtUtc: string | null;
  validator: string;
  /** Stated for an ANCHORED proof: what PROOVRA does and does not establish. */
  boundary: string | null;
  otsClient: string | null;
  /**
   * The independent Bitcoin-chain check of the INCLUDED proof (bounded; no
   * node address, user or secret). null when no check is recorded for it.
   */
  chainVerification: {
    status: string;
    failureCode: string | null;
    chain: "main";
    blockHeight: number | null;
    blockHash: string | null;
    blockTimeUtc: string | null;
    confirmations: number | null;
    minConfirmations: number | null;
    checkedAtUtc: string | null;
    verifiedAtUtc: string | null;
    verifier: string | null;
  } | null;
};

export type OtsPackageArtifactDecision = {
  proofBytes: Buffer | null;
  companion: OtsPackageArtifactCompanion | null;
  anchoring: OtsAnchoring;
};

/**
 * THE PACKAGE CONTRADICTS ITSELF (2026-10-13). Deterministic: the same inputs
 * contradict on every attempt, so it is not retried. It used to be a plain
 * `Error`, whose bounded code was its class name, so the request recorded
 * VERIFICATION_PACKAGE_INCOMPLETE_PREPARE, burned every BullMQ attempt and
 * stayed FAILED_RETRYABLE (production). The code now names the first check
 * that failed — PACKAGE_INCONSISTENT_OTS_STATE — and the request goes terminal
 * with it; the gate itself is unchanged.
 */
export class PackageInconsistentError extends Error {
  readonly code: string;
  readonly retriable = false;
  constructor(readonly findings: ReadonlyArray<{ check: string; detail: string }>) {
    super(`PACKAGE_INCONSISTENT: ${findings.map((x) => `${x.check} (${x.detail})`).join("; ").slice(0, 900)}`);
    this.name = "PackageInconsistentError";
    this.code = `PACKAGE_INCONSISTENT_${findings[0]?.check ?? "UNKNOWN"}`.replace(/[^A-Z0-9_]/gi, "_").toUpperCase().slice(0, 64);
  }
}

export function decideOtsPackageArtifact(input: OtsPackageArtifactInput): OtsPackageArtifactDecision {
  const anchoring = resolveOtsAnchoring({
    status: input.status,
    proofBase64: input.proofBase64,
    fingerprintHash: input.fingerprintHash ?? null,
    otsHash: input.hash ?? null,
    failureReason: input.failureReason,
    calendar: input.calendar,
    anchoredAtUtc: input.anchoredAtUtc,
    upgradedAtUtc: input.upgradedAtUtc,
    submittedAtUtc: input.submittedAtUtc ?? null,
    chain: input.chain ?? null,
  });
  if (anchoring.state === "NOT_REQUESTED") return { proofBytes: null, companion: null, anchoring };
  if (otsBlocksPublication(anchoring)) {
    throw new OutputVerificationError("PACKAGE_OUTPUT_INCONSISTENT", [
      {
        check: anchoring.failureCode === "PROOF_HASH_MISMATCH" ? "OTS_PROOF_DIGEST_MISMATCH" : "OTS_PROOF_INVALID",
        detail: `the stored OpenTimestamps proof failed validation (${String(anchoring.failureCode)})`,
      },
    ]);
  }
  const bound = anchoring.committedDigestHex !== null && anchoring.proofSha256 !== null;
  const proofBytes = bound ? Buffer.from(String(input.proofBase64).trim(), "base64") : null;
  const anchored = anchoring.state === "ANCHORED";
  const presented = presentOtsAnchoring(anchoring);
  const evidenceDigest = input.fingerprintHash ? input.fingerprintHash.toLowerCase() : null;

  const companion: OtsPackageArtifactCompanion = {
    schema: "PROOVRA_OPENTIMESTAMPS_STATE",
    version: 3,
    state: anchoring.state,
    verification: anchoring.verification,
    title: presented.title,
    status: presented.status,
    label: presented.label,
    sentence: presented.sentence,
    failureCode: anchoring.failureCode,
    failureLabel: anchoring.failureCode
      ? (OTS_FAILURE_LABELS[anchoring.failureCode] ?? OTS_FAILURE_LABELS.OTS_PROCESSING_FAILED!)
      : null,
    evidenceDigest: { algorithm: "sha256", hex: evidenceDigest, file: "fingerprint.json" },
    committedDigest: anchoring.committedDigestHex
      ? {
          algorithm: "sha256",
          hex: anchoring.committedDigestHex,
          matchesEvidenceDigest: anchoring.committedDigestHex === evidenceDigest,
        }
      : null,
    proof:
      proofBytes && anchoring.proofSha256
        ? { file: "opentimestamps-proof.ots", sha256: anchoring.proofSha256, sizeBytes: proofBytes.length }
        : null,
    attestation: anchoring.attestationType
      ? {
          type: anchoring.attestationType,
          bitcoinBlockHeight: anchored ? anchoring.bitcoinBlockHeight : null,
          bitcoinTxid: anchored ? anchoring.bitcoinTxid : null,
          merkleRootHex: anchored ? anchoring.merkleRootHex : null,
          pendingCalendarCount: anchoring.pendingCalendars.length,
        }
      : null,
    calendar: input.calendar ?? null,
    submittedAtUtc: anchoring.submittedAtUtc,
    anchoredRecordedAtUtc: anchored ? anchoring.anchoredAtUtc : null,
    upgradedAtUtc: input.upgradedAtUtc ?? null,
    validator: anchoring.validator,
    boundary: otsBoundaryFor(anchoring),
    otsClient: input.otsClient ?? null,
    chainVerification:
      anchored && anchoring.chain
        ? {
            status: anchoring.chain.status,
            failureCode: anchoring.chain.failureCode,
            chain: "main",
            blockHeight: anchoring.chain.blockHeight,
            blockHash: anchoring.chain.blockHash,
            blockTimeUtc: anchoring.chain.blockTimeUtc,
            confirmations: anchoring.chain.confirmations,
            minConfirmations: anchoring.chain.minConfirmations,
            checkedAtUtc: anchoring.chain.checkedAtUtc,
            verifiedAtUtc: anchoring.chain.verifiedAtUtc,
            verifier: anchoring.chain.verifier,
          }
        : null,
  };

  return { proofBytes, companion, anchoring };
}

function textBuffer(value: string): Buffer {
  return Buffer.from(value, "utf8");
}

function appendPackageEntry(
  archive: archiver.Archiver,
  entries: PackageEntry[],
  name: string,
  buffer: Buffer,
  contentType?: string
): void {
  assertPackageEntryNameHonest(name);
  entries.push(
    contentType === undefined ? { name, buffer } : { name, buffer, contentType }
  );
  archive.append(buffer, { name });
}

/**
 * UC-PROV-007 — no PROOVRA-named package entry may carry a forbidden artifact
 * phrase (FORBIDDEN_ARTIFACT_PHRASES). Evidence parts keep the names
 * their owners gave them and are appended elsewhere.
 */
export function assertPackageEntryNameHonest(name: string): void {
  const found = findForbiddenArtifactPhrases(name);
  if (found.length > 0) {
    throw new Error(`PACKAGE_ENTRY_NAME_FORBIDDEN_PHRASE: ${name} (${found.join(", ")})`);
  }
}

/**
 * Append ONE ORIGINAL evidence part. Prefers STREAMING from storage (never
 * buffering the bytes); falls back to an in-memory buffer only for legacy callers
 * that still supply one. The canonical ingest digest + size are recorded for the
 * checksums index and match the bytes placed in the archive.
 */
/**
 * The evidence files a package can actually be built from — exactly the ones
 * `appendEvidencePart` can append: a STREAMED part (storage coordinates plus
 * its verified digest and size) or a legacy in-memory buffer.
 *
 * UC-3 moved ORIGINAL parts to streaming and the processor stopped attaching
 * buffers, but this filter kept requiring one, so every part-based package was
 * rejected with "requires at least one evidence file".
 */
export function selectPackageEvidenceFiles(data: {
  evidenceFiles?: ReadonlyArray<VerificationEvidenceFile | null | undefined> | null;
  evidenceBuffer?: Buffer | null;
}): VerificationEvidenceFile[] {
  return Array.isArray(data.evidenceFiles) && data.evidenceFiles.length > 0
    ? data.evidenceFiles.filter(
        (file): file is VerificationEvidenceFile =>
          Boolean(file) &&
          typeof file!.name === "string" &&
          (Buffer.isBuffer(file!.buffer) ||
            (Boolean(file!.storageBucket) &&
              Boolean(file!.storageKey) &&
              Boolean(file!.sha256) &&
              file!.sizeBytes != null)),
      )
    : data.evidenceBuffer
      ? [{ name: "evidence-file", buffer: data.evidenceBuffer }]
      : [];
}

async function appendEvidencePart(
  archive: archiver.Archiver,
  entries: PackageEntry[],
  name: string,
  file: {
    buffer?: Buffer | null;
    sha256?: string | null;
    sizeBytes?: number | null;
    storageBucket?: string | null;
    storageKey?: string | null;
    storageVersionId?: string | null;
    mimeType?: string | null;
  },
): Promise<void> {
  const contentType = file.mimeType ?? "application/octet-stream";
  if (file.storageBucket && file.storageKey && file.sha256 && file.sizeBytes != null) {
    // ET-PKG-15 — the SAME version the integrity pre-read hashed. Latest-at-
    // the-key made a newer object at the key fail the build as a digest
    // mismatch instead of packaging the sealed bytes.
    const body = await getObjectStream({
      bucket: file.storageBucket,
      key: file.storageKey,
      versionId: file.storageVersionId ?? null,
    });
    appendStreamedPartEntry(
      archive,
      entries,
      name,
      body as unknown as Readable,
      file.sha256,
      Number(file.sizeBytes),
      contentType,
    );
    return;
  }
  if (file.buffer) {
    appendPackageEntry(archive, entries, name, file.buffer, contentType);
    return;
  }
  throw new Error(`evidence part '${name}' has neither storage coordinates nor buffer bytes`);
}

/**
 * Append an ORIGINAL evidence part by STREAMING its bytes from storage into the
 * archive — the part is never materialised as a Buffer. Its canonical ingest digest
 * and size (already verified upstream) are recorded for the checksums index, exactly
 * matching the bytes that flow into the ZIP.
 */
function appendStreamedPartEntry(
  archive: archiver.Archiver,
  entries: PackageEntry[],
  name: string,
  source: Readable,
  sha256: string,
  sizeBytes: number,
  contentType?: string
): void {
  entries.push(
    contentType === undefined
      ? { name, streamed: true, sha256, sizeBytes }
      : { name, streamed: true, sha256, sizeBytes, contentType },
  );
  /*
   * THE INDEX RECORDS WHAT WAS STREAMED, NOT WHAT WAS EXPECTED.
   *
   * The checksum index lists this part under its canonical ingest digest. That
   * is only true if the bytes read back from storage ARE those bytes, and a
   * sealed package asserts it under a signature. So the stream is hashed on its
   * way into the archive and the build fails closed on any difference in size
   * or digest — a package never seals a claim the worker did not observe.
   */
  const verifier = new ExpectedDigestStream(name, sha256, sizeBytes);
  source.on("error", (error: Error) => verifier.destroy(error));
  verifier.on("error", (error: Error) => archive.emit("error", error));
  archive.append(source.pipe(verifier), { name });
}

/** Pass-through that fails if the bytes it carried do not match the expected digest. */
class ExpectedDigestStream extends Transform {
  private readonly hash = createHash("sha256");
  private bytes = 0;
  constructor(
    private readonly entryName: string,
    private readonly expectedSha256: string,
    private readonly expectedSize: number,
  ) {
    super();
  }
  override _transform(chunk: Buffer, _enc: BufferEncoding, cb: (e?: Error | null, d?: Buffer) => void): void {
    this.hash.update(chunk);
    this.bytes += chunk.length;
    cb(null, chunk);
  }
  override _flush(cb: (e?: Error | null) => void): void {
    const digest = this.hash.digest("hex");
    if (this.bytes !== this.expectedSize || digest !== this.expectedSha256.toLowerCase()) {
      cb(
        new Error(
          `EVIDENCE_PART_DIGEST_MISMATCH:${this.entryName.slice(0, 80)}`,
        ),
      );
      return;
    }
    cb();
  }
}

/**
 * The THIRD and last archive write site: the seal and its signature. They are
 * deliberately not recorded in `packageEntries`, because they seal the index
 * built from it — an index that listed its own seal would be circular.
 */
/**
 * ET-PKG-05 — the seal's signature must verify with the key the package ships
 * before the seal is written; otherwise the build fails and nothing is
 * published. Ed25519 over the 32 raw bytes of SHA-256(package-seal.json).
 */
export function assertSealSignatureVerifies(input: {
  sealSha256: string;
  signatureBase64: string;
  publicKeyPem: string;
}): void {
  let ok = false;
  try {
    ok = verifySignature(
      null,
      Buffer.from(input.sealSha256, "hex"),
      createPublicKey(input.publicKeyPem),
      Buffer.from(input.signatureBase64, "base64"),
    );
  } catch {
    ok = false;
  }
  if (!ok) throw new Error("PACKAGE_SEAL_SIGNATURE_DOES_NOT_VERIFY");
}

function appendSealEntries(
  archive: archiver.Archiver,
  sealBytes: Buffer,
  signatureBytes: Buffer,
): void {
  for (const [name, bytes] of [
    [PACKAGE_SEAL_FILE, sealBytes],
    [PACKAGE_SEAL_SIGNATURE_FILE, signatureBytes],
  ] as const) {
    archive.append(bytes, { name });
  }
}

export type PackageSealResult = {
  packageFormatVersion: typeof PACKAGE_FORMAT_VERSION_SEALED;
  sealSha256: string;
  signingKeyFingerprint: string;
  /** The exact registry identity (purpose PACKAGE_SEAL) of the seal key. */
  signingKeyId: string;
  signingKeyVersion: number;
};

export { PackageSealKeyRegistrationError } from "./signing/package-seal-key.js";

export function buildPackageChecksums(entries: PackageEntry[]) {
  return {
    schema: "PROOVRA_PACKAGE_CHECKSUMS",
    version: 1,
    generatedAtUtc: new Date().toISOString(),
    algorithm: "SHA-256",
    fileCount: entries.length,
    files: entries
      .map((entry) => ({
        path: entry.name,
        sizeBytes: "buffer" in entry ? entry.buffer.length : entry.sizeBytes,
        // Streamed ORIGINAL parts use their canonical ingest digest (identical to
        // the bytes streamed into the archive); buffer entries are hashed inline.
        sha256: "buffer" in entry ? sha256Hex(entry.buffer) : entry.sha256,
        contentType: entry.contentType ?? null,
      }))
      // AUD-49 (2026-10-20) — code-point order, never the host's locale: the
      // same package lists its files in the same order on every machine.
      .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)),
  };
}

async function buildSignedManifest(params: {
  manifestBuffer: Buffer;
  signingKeyId?: string | null;
  signingKeyVersion?: number | null;
}) {
  const manifestSha256 = sha256Hex(params.manifestBuffer);
  const signature = await signPackageManifestDigest(manifestSha256);

  return {
    publicKeyPem: signature.publicKeyPem,
    manifest: {
      schema: "PROOVRA_SIGNED_PACKAGE_MANIFEST",
      version: 2,
      generatedAtUtc: new Date().toISOString(),
      signatureAlgorithm:
        signature.provider === "aws-kms" ? "ED25519_SHA_512" : "ED25519",
      digestAlgorithm: "SHA-256",
      signingKeyId: signature.signingKeyId ?? params.signingKeyId ?? null,
      signingKeyVersion:
        signature.signingKeyVersion ??
        (params.signingKeyVersion != null
          ? String(params.signingKeyVersion)
          : null),
      manifestFile: "package-manifest.json",
      manifestSha256,
      publicKeyFile: "package-manifest-public-key.pem",
      signerProvider: signature.provider,
      signatureBase64: signature.signatureBase64,
      signatureInput:
        "SHA-256 digest bytes of package-manifest.json signed by the identified Ed25519 signer",
      note:
        "This is an Ed25519 cryptographic signature over the SHA-256 digest of package-manifest.json.",
    },
  };
}

/**
 * Role-safe submitter + capture-method fields for the verification package
 * (case-metadata.json, original-linkage.json).
 *
 * For INTAKE the identity-snapshot email/provider is the LINK CREATOR /
 * workspace owner — NOT the remote contributor — so it must NOT be surfaced as
 * `submittedByEmail`/`submittedByAuthProvider` (that would imply the
 * contributor submitted with that identity). It is relabeled as
 * `linkCreatorEmail`, `submittedByEmail` is nulled, and a `submittedByRole`
 * marks the actual submitter. `MULTIPART_PACKAGE` is an evidence STRUCTURE, not
 * an acquisition method, so intake capture method reads `SECURE_INTAKE_LINK`
 * (the structure stays in `evidenceStructure`). Web/mobile capture is
 * UNCHANGED. NO recipient phone/email or provider IDs are ever added here.
 */
function buildPackageSubmitterFields(metadata: VerificationPackageMetadata): {
  submittedByEmail: string | null;
  submittedByAuthProvider: string | null;
  submittedByRole?: string;
  linkCreatorEmail?: string;
  captureMethod: string | null;
} {
  if (metadata.isIntake) {
    // The link ISSUER, read from its own role-named field (closure re-audits
    // R-1 / R-2); never from submittedByEmail, which names a submitter.
    const linkCreatorEmail = metadata.linkIssuerEmail ?? null;
    return {
      submittedByEmail: null,
      submittedByAuthProvider: null,
      submittedByRole: "Remote Contributor",
      ...(linkCreatorEmail ? { linkCreatorEmail } : {}),
      captureMethod: "Secure Intake Link",
    };
  }
  return {
    submittedByEmail: metadata.submittedByEmail ?? null,
    submittedByAuthProvider: metadata.submittedByAuthProvider ?? null,
    // UC-0 — the acquisition authority, never the structure enum.
    captureMethod: resolvePackageCaptureMethodLabel(metadata),
  };
}

/**
 * Single source of truth for the reviewer-facing capture-method label emitted
 * anywhere in the package (case-metadata, original-linkage,
 * court-admissibility-checklist, system-process-declaration, canonical-record).
 * Intake → "Secure Intake Link"; otherwise the flow-aware display label
 * (e.g. "PROOVRA Web Upload"). The internal structure enum (MULTIPART_PACKAGE,
 * BULK_IMPORT, …) is NEVER surfaced as a capture method.
 */
function resolvePackageCaptureMethodLabel(
  metadata: VerificationPackageMetadata,
): string | null {
  return captureMethodDisplayLabel({
    acquisitionMode: metadata.acquisitionMode ?? null,
    isIntake: metadata.isIntake === true,
  });
}

/**
 * UC-0 — `acquisition.json`: the package's statement of HOW the record
 * entered PROOVRA, when PROOVRA established integrity, and which facts a
 * reviewer can check independently versus which depend on PROOVRA's record.
 * Always emitted (a legacy record states "not recorded"). Built from the same
 * provenance chain as `provenance/chain.json`, so the two cannot disagree.
 * Exported for focused tests. Pure.
 */
export function buildPackageAcquisitionRecord(params: {
  evidenceId: string | null;
  chain: import("@proovra/shared").ProvenanceChain | null;
  acquisitionMode: string | null;
  signedAtUtc: string | null;
  evidenceFiles: ReadonlyArray<{ artifactClass?: string | null }>;
  /**
   * Contract A — the custody events, read ONLY for a continuous recording's
   * manifest facts (layout, audio tracks). Absent ⇒ the legacy wording.
   */
  custody?: ReadonlyArray<{ eventType?: unknown; payload?: unknown }> | null;
}): Record<string, unknown> {
  const acquisition =
    params.chain?.acquisition ??
    resolveEvidenceAcquisition({ acquisitionMode: params.acquisitionMode });
  const continuousFacts = continuousRecordingFactsFromCustody(params.custody ?? null);
  const continuousText = continuousRecordingAcquisitionText({
    acquisitionMode: acquisition.mode,
    layout: continuousFacts?.layout ?? null,
    audioTracks: continuousFacts?.audioTracks ?? null,
  });
  const session = params.chain?.captureSession ?? null;
  const captureRecordCount = params.evidenceFiles.filter(
    (f) => normalizePartArtifactClass(f.artifactClass) === "CAPTURE_MANIFEST",
  ).length;
  // AUD-017 — the capture client's completeness statement (delivered of
  // recorded segments for a continuous session), in THE shared wording.
  const manifestFacts =
    (params.chain as (import("@proovra/shared").ProvenanceChain & {
      captureManifestFacts?: import("@proovra/shared").CaptureManifestFacts | null;
    }) | null)?.captureManifestFacts ?? null;
  return {
    schema: "PROOVRA_PACKAGE_ACQUISITION",
    version: 1,
    evidenceId: params.evidenceId,
    acquisition: {
      mode: acquisition.mode,
      category: acquisition.category,
      recorded: acquisition.recorded,
      recordedBy: acquisition.recordedBy,
      label: acquisition.label,
      // Contract A — a single-file recording is "preserved as one video file".
      statement: continuousText?.statement ?? acquisition.statement,
      // What PROOVRA observed, what was attested, and what preceded its
      // visibility — always from THE current mapping for the recorded mode.
      ...(() => {
        const wording = resolveEvidenceAcquisition({ acquisitionMode: acquisition.mode === "LEGACY_NOT_RECORDED" ? null : acquisition.mode });
        return {
          observedByProovra: continuousText?.observedByProovra ?? wording.observedByProovra,
          attested: wording.attested,
          beforeProovraVisibility: wording.beforeProovraVisibility,
          // AUD-015 — the one observation boundary (receipt onward only).
          boundary: wording.boundary,
        };
      })(),
      isDirectCapture: acquisition.isDirectCapture,
      provenanceTier: acquisition.provenanceTier,
      // AUD-001 — who established the channel name. Only a verified attestation
      // (carried by the chain) can make a client-declared channel anything else.
      channelAuthority: acquisition.channelAuthority ?? resolveEvidenceAcquisition({ acquisitionMode: params.acquisitionMode }).channelAuthority,
      channelAuthorityLabel:
        acquisition.channelAuthorityLabel ?? resolveEvidenceAcquisition({ acquisitionMode: params.acquisitionMode }).channelAuthorityLabel,
      limitations: acquisition.limitations.map((code) => ({
        code,
        text: (continuousText?.limitationText ?? ACQUISITION_LIMITATION_TEXT)[code],
      })),
      // Contract A — exactly which audio tracks were recorded (null: not stated).
      ...(continuousText
        ? { recordingLayout: continuousText.layout, audioStatement: continuousText.audioStatement }
        : {}),
    },
    captureSession: session
      ? {
          sessionId: session.sessionId,
          status: session.status,
          startedAtUtc: session.startedAtUtc,
          endedAtUtc: session.endedAtUtc,
          digestsConfirmed: session.digestsConfirmed,
          trustChainHeadHash: session.trustChainHeadHash,
        }
      : null,
    integrity: {
      establishedAtUtc: params.signedAtUtc,
      establishedBy: "PROOVRA_SERVER_COMPLETION",
      note: "PROOVRA computed the SHA-256 of every stored original on its server, signed the resulting fingerprint and requested a trusted timestamp at completion. Integrity statements in this package run from that moment.",
    },
    artifacts: {
      original: params.evidenceFiles.length - captureRecordCount,
      captureRecord: captureRecordCount,
      derived: (params.chain?.derivedArtifacts ?? []).filter((d) => d.status === "COMPLETED").length,
    },
    captureCompleteness: manifestFacts
      ? {
          reportedBy: "CAPTURE_CLIENT",
          completeness: manifestFacts.completeness,
          reportedComplete: manifestFacts.reportedComplete,
          segmentsDelivered: manifestFacts.kind === "SCREEN_CONTINUOUS" ? manifestFacts.screen?.artifactCount ?? null : null,
          segmentsRecordedClientReported:
            manifestFacts.kind === "SCREEN_CONTINUOUS" ? manifestFacts.screen?.recordedSegmentCount ?? null : null,
          statements: captureCompletenessRows(manifestFacts),
          note: captureCompletenessNote(manifestFacts),
        }
      : null,
    verifiability: {
      independentlyVerifiable: [
        "per-file SHA-256 digests and the multipart composite",
        "the PROOVRA fingerprint signature",
        "the RFC 3161 timestamp token, when present",
        "the OpenTimestamps proof, when present",
      ],
      dependsOnProovraRecord: [
        "the acquisition mode assignment",
        "the capture session window and its binding",
        "device signature and attestation verdicts",
      ],
    },
    qualifier: ACQUISITION_GLOBAL_QUALIFIER,
  };
}

/** UC-0 — `derived/derived-manifest.json`: lineage only; no derived bytes. */
export function buildDerivedManifest(params: {
  evidenceId: string | null;
  chain: import("@proovra/shared").ProvenanceChain | null;
}): Record<string, unknown> {
  const items = params.chain?.derivedArtifacts ?? [];
  // UC-DER-007 — the lineage is bounded; its true total and whether it was
  // truncated are stated (the projection counts the rows).
  const ext = params.chain as
    | (import("@proovra/shared").ProvenanceChain & { derivedArtifactsTotalCount?: number })
    | null;
  const totalCount = typeof ext?.derivedArtifactsTotalCount === "number" ? ext.derivedArtifactsTotalCount : items.length;
  return {
    schema: "PROOVRA_PACKAGE_DERIVED_MANIFEST",
    version: 1,
    evidenceId: params.evidenceId,
    count: items.length,
    totalCount,
    truncated: totalCount > items.length,
    boundary:
      "Derived review materials are generated by PROOVRA from the preserved originals. They are not originals, are not part of the sealed fingerprint, and are not included under evidence-parts/. Each entry names its source part and the digest that source had when the derivative was generated.",
    items: items.map((d) => ({
      artifactClass: d.artifactClass,
      sourcePartIndex: d.sourcePartIndex,
      // A combined recording is derived from several parts (COMBINE); absent otherwise.
      sourcePartIndexes: d.sourcePartIndexes,
      sourceSha256AtGeneration: d.sourceSha256AtGeneration,
      assetKind: d.assetKind,
      variantKey: d.variantKey,
      transformation: d.transformation,
      engineVersion: d.engineVersion,
      parametersSha256: d.parametersSha256,
      derivedSha256: d.derivedSha256,
      status: d.status,
      generatedAtUtc: d.generatedAtUtc,
      // COMBINE — the combined review video is named for what it is; its
      // bytes are not in this package (only its lineage and digest).
      ...(d.assetKind === SCREEN_RECORDING_COMBINED_ASSET_KIND
        ? { label: COMBINED_REVIEW_VIDEO_PACKAGE_LABEL, bytesIncluded: false }
        : {}),
    })),
  };
}

/** COMBINE — how the package names the derived combined review video. */
export const COMBINED_REVIEW_VIDEO_PACKAGE_LABEL =
  "Combined review video (derived from the original segments; not an original)";

/** The README line for a COMPLETED combined review video (null when there is none). */
export function combinedReviewVideoReadmeLine(
  chain: import("@proovra/shared").ProvenanceChain | null | undefined,
): string | null {
  const combined = (chain?.derivedArtifacts ?? []).find(
    (d) => d.assetKind === SCREEN_RECORDING_COMBINED_ASSET_KIND && d.status === "COMPLETED",
  );
  if (!combined) return null;
  const sources = Array.isArray(combined.sourcePartIndexes) ? combined.sourcePartIndexes.length : null;
  return `- ${COMBINED_REVIEW_VIDEO_PACKAGE_LABEL}: SHA-256 ${combined.derivedSha256 ?? "not recorded"}${
    sources !== null ? `, from ${sources} source segment${sources === 1 ? "" : "s"}` : ""
  }. Its lineage is in derived/derived-manifest.json; the video's bytes are not included in this package.`;
}

// Exported for focused tests / artifact harnesses that verify the emitted
// case-metadata.json shape without running the full package pipeline. Pure.
export function buildCaseMetadata(
  metadata: VerificationPackageMetadata,
  evidenceId?: string | null
) {
  const reviewerEvidence = buildReviewerEvidenceMetadata(metadata);
  const submitterFields = buildPackageSubmitterFields(metadata);

  return {
    schema: "PROOVRA_CASE_METADATA",
    version: 1,
    generatedAtUtc: new Date().toISOString(),
    evidence: {
      evidenceId: evidenceId ?? null,
      title: metadata.title ?? null,
      rawEvidenceType: reviewerEvidence.rawEvidenceType,
      rawEvidenceTypeSource: reviewerEvidence.rawEvidenceTypeSource,
      reviewerEvidenceType: reviewerEvidence.reviewerEvidenceType,
      evidenceStructure: reviewerEvidence.evidenceStructure,
      itemCount: reviewerEvidence.itemCount,
      contentCategories: reviewerEvidence.contentCategories,
      imageCount: reviewerEvidence.imageCount,
      videoCount: reviewerEvidence.videoCount,
      audioCount: reviewerEvidence.audioCount,
      pdfCount: reviewerEvidence.pdfCount,
      textCount: reviewerEvidence.textCount,
      otherCount: reviewerEvidence.otherCount,
      mimeType: metadata.mimeType ?? null,
      evidenceStatus: metadata.evidenceStatus ?? null,
      verificationStatus: metadata.verificationStatus ?? null,
      // Intake: SECURE_INTAKE_LINK (acquisition), not the structure enum.
      // The structure is preserved above in `evidenceStructure`.
      captureMethod: submitterFields.captureMethod,
    },
    case: {
      caseId: metadata.caseId ?? null,
      caseName: metadata.caseName ?? null,
      matterNumber: metadata.matterNumber ?? null,
      clientName: metadata.clientName ?? null,
      // The organization's identifier for its own customer, carried through
      // from the intake link. It sits beside matterNumber and clientName
      // because it is the same class of value: supplied by the organization,
      // meaningful only in their system, and NOT issued, validated or verified
      // by PROOVRA. Null for every record not acquired through an intake link.
      customerId: metadata.customerId ?? null,
      reviewer: metadata.reviewer ?? null,
      jurisdiction: metadata.jurisdiction ?? null,
    },
    workspace: {
      ownerUserId: metadata.ownerUserId ?? null,
      teamId: metadata.teamId ?? null,
      workspaceId: metadata.workspaceId ?? null,
      organizationId: metadata.organizationId ?? null,
      retentionPolicy: metadata.retentionPolicy ?? null,
    },
    submitter: {
      // Intake: submittedByEmail is nulled and the identity-snapshot email is
      // relabeled as linkCreatorEmail with submittedByRole; web/mobile keep the
      // authenticated submitter's email/provider unchanged.
      submittedByEmail: submitterFields.submittedByEmail,
      submittedByAuthProvider: submitterFields.submittedByAuthProvider,
      ...(submitterFields.submittedByRole
        ? { submittedByRole: submitterFields.submittedByRole }
        : {}),
      ...(submitterFields.linkCreatorEmail
        ? { linkCreatorEmail: submitterFields.linkCreatorEmail }
        : {}),
      identityLevelSnapshot: metadata.identityLevelSnapshot ?? null,
      acquisitionIdentity: metadata.acquisitionIdentity ?? null,
    },
    timestamps: {
      createdAtUtc: metadata.createdAtUtc ?? null,
      capturedAtUtc: metadata.capturedAtUtc ?? null,
      deviceTimeIso: metadata.deviceTimeIso ?? null,
      uploadedAtUtc: metadata.uploadedAtUtc ?? null,
      signedAtUtc: metadata.signedAtUtc ?? null,
      reportGeneratedAtUtc: metadata.reportGeneratedAtUtc ?? null,
      accessSnapshotGeneratedAtUtc: new Date().toISOString(),
      recordedIntegrityVerifiedAtUtc:
        metadata.recordedIntegrityVerifiedAtUtc ?? null,
    },
    ...packageCaptureLocationBlock(metadata),
    retention: {
      policy: metadata.retentionPolicy ?? null,
      storageRegion: metadata.storageRegion ?? null,
      storageImmutable: metadata.storageImmutable ?? null,
      objectLockMode: metadata.storageObjectLockMode ?? null,
      retainUntilUtc: metadata.storageObjectLockRetainUntilUtc ?? null,
      legalHoldStatus: metadata.storageObjectLockLegalHoldStatus ?? null,
    },
  };
}

function buildAuditAccessReport(params: {
  custody: CustodyEventRecord[];
  forensic: CustodyEventRecord[];
  access: CustodyEventRecord[];
}) {
  const accessTypes = new Map<string, number>();

  for (const ev of params.access) {
    const key = String(ev.eventType ?? "UNKNOWN");
    accessTypes.set(key, (accessTypes.get(key) ?? 0) + 1);
  }

  return {
    schema: "PROOVRA_AUDIT_ACCESS_REPORT",
    version: 1,
    generatedAtUtc: new Date().toISOString(),
    accessSnapshotGeneratedAtUtc: new Date().toISOString(),
    summary: {
      totalCustodyEvents: params.custody.length,
      forensicCustodyEvents: params.forensic.length,
      accessActivityEvents: params.access.length,
      accessTypes: Object.fromEntries(accessTypes.entries()),
    },
    boundary:
      "Access activity records later viewing, download, verification, or package access events. It is separate from forensic custody and does not by itself prove authenticity, admissibility, authorship, or factual truth.",
    accessActivity:
      params.access.length > 0
        ? params.access
        : [
            {
              note:
                "No access activity events were present at package generation time. This does not mean no future access occurred after this package was generated.",
            },
          ],
  };
}

// Exported for focused tests / artifact harnesses that verify the emitted
// capture-context.json shape without spinning up the full package pipeline
// (S3 + PDF + canonical materials). Pure function — no behavior change.
export function buildCaptureContext(
  metadata: VerificationPackageMetadata,
  evidenceId?: string | null
) {
  if (!hasCaptureLocationMetadata(metadata.captureLocation ?? null)) {
    return null;
  }

  return {
    schema: "PROOVRA_CAPTURE_CONTEXT",
    version: 1,
    evidenceId: evidenceId ?? null,
    capturedAtUtc: metadata.capturedAtUtc ?? null,
    deviceTimeIso: metadata.deviceTimeIso ?? null,
    source: evidenceLocationSourceLabel(
      metadata.captureLocation?.locationSource ?? null,
    ),
    title:
      isIntakeLinkLocationSource(metadata.captureLocation?.locationSource)
        ? "Upload Session Location"
        : "Capture Context",
    // AUD-37 — a mocked fix is stated, never an ordinary recorded location.
    statusLabel: (() => {
      const l = packageLocationState(metadata);
      return l.providerReportedMock && l.detail ? `${l.label} · ${l.detail}` : l.label;
    })(),
    locationState: "RECORDED",
    subtitle: isIntakeLinkLocationSource(metadata.captureLocation?.locationSource)
      ? intakeLinkLocationProvenanceSentence(metadata.captureLocation?.locationSource)
      : CAPTURE_LOCATION_CONTEXT_DESCRIPTION,
    integrityContext:
      "Device/browser-reported capture-location metadata was included in the signed integrity state for this evidence record.",
    custodyReference: {
      initialEventType: "EVIDENCE_CREATED",
      note: "The initial evidence-creation custody event records whether capture-location metadata was present at session creation time.",
    },
    location: {
      lat: metadata.captureLocation?.lat ?? null,
      lng: metadata.captureLocation?.lng ?? null,
      accuracyMeters: metadata.captureLocation?.accuracyMeters ?? null,
    },
    externalMapUrl:
      buildCaptureLocationExternalMapUrl(metadata.captureLocation ?? null) ??
      null,
    legalBoundary: CAPTURE_LOCATION_LEGAL_BOUNDARY,
  };
}

async function buildCaptureContextMapPreview(
  metadata: VerificationPackageMetadata
): Promise<Buffer | null> {
  if (!hasCaptureLocationMetadata(metadata.captureLocation ?? null)) {
    return null;
  }

  try {
    return await renderCaptureLocationMapPreviewPng({
      lat: metadata.captureLocation?.lat ?? 0,
      lng: metadata.captureLocation?.lng ?? 0,
      accuracyMeters: metadata.captureLocation?.accuracyMeters ?? null,
      width: 1200,
      height: 720,
    });
  } catch (error) {
    console.warn("[verification-package] Failed to build capture map preview:", error);
    return null;
  }
}

/**
 * THE README'S BITCOIN ANCHORING SECTION (2026-10-13): what PROOVRA
 * established, and what an external reviewer can do with their own tools.
 */
function buildAnchorReadmeSection(params: { ots: OtsPackageArtifactCompanion | null }): string {
  const ots = params.ots;
  if (!ots) {
    return `BITCOIN ANCHORING (OPENTIMESTAMPS)

Status: ${OTS_STATE_WORDS.NOT_REQUESTED}. ${OTS_STATE_SENTENCES.NOT_REQUESTED}`;
  }
  const established: string[] = [];
  const chain = ots.chainVerification;
  if (ots.state === "ANCHORED") {
    established.push(
      ots.committedDigest ? `The proof commits to the record fingerprint ${ots.committedDigest.hex} (the SHA-256 of fingerprint.json). It binds the files through that signed fingerprint, so it is not the file digest.` : "",
      ots.attestation?.bitcoinBlockHeight != null ? `Bitcoin block height named by the proof: ${ots.attestation.bitcoinBlockHeight}.` : "",
      ots.attestation?.bitcoinTxid ? `Bitcoin transaction derived from the proof: ${ots.attestation.bitcoinTxid}.` : "",
      ots.anchoredRecordedAtUtc ? `PROOVRA recorded the attestation at ${ots.anchoredRecordedAtUtc} (a PROOVRA time, not a Bitcoin block time).` : "",
    );
    if (ots.verification === "CHAIN_VERIFIED" && chain) {
      established.push(
        `Verified against the Bitcoin main chain by PROOVRA: the proof's commitment equals the merkle root of block ${chain.blockHeight} (${chain.blockHash}), ${chain.confirmations} confirmations at ${chain.checkedAtUtc}.`,
        chain.blockTimeUtc ? `Bitcoin block time: ${chain.blockTimeUtc}.` : "",
        chain.verifier ? `Chain verifier: ${chain.verifier}.` : "",
      );
    } else if (ots.verification === "CHAIN_CONFIRMATIONS_PENDING" && chain) {
      established.push(`The proof matches Bitcoin block ${chain.blockHeight} (${chain.blockHash}); ${chain.confirmations} of ${chain.minConfirmations ?? "the required"} confirmations recorded at ${chain.checkedAtUtc}.`);
    } else if (ots.verification === "CHAIN_FAILED" && chain) {
      established.push(`Bitcoin verification failed (${chain.failureCode ?? "chain contradiction"}): the proof does not match the referenced block in the active Bitcoin main chain.`);
    } else {
      established.push("Not independently checked against Bitcoin: PROOVRA has not compared the proof with the Bitcoin main chain.");
    }
    if (ots.boundary) established.push(ots.boundary);
  } else if (ots.state === "PENDING") {
    established.push(
      "The record fingerprint was submitted to OpenTimestamps calendars. The included proof does not yet carry a Bitcoin block attestation.",
      ots.committedDigest ? `The proof commits to the record fingerprint ${ots.committedDigest.hex} (the SHA-256 of fingerprint.json). It binds the files through that signed fingerprint, so it is not the file digest.` : "",
    );
  } else if (ots.state === "FAILED") {
    established.push(ots.failureLabel ?? "Bitcoin anchoring did not complete for this record.");
  } else {
    established.push(ots.failureLabel ?? "The OpenTimestamps proof material cannot currently be read.");
  }
  if (ots.proof) established.push(`opentimestamps-proof.ots SHA-256: ${ots.proof.sha256}. Validated by ${ots.validator}.`);

  const reviewer = ots.proof && ots.committedDigest
    ? `
WHAT AN EXTERNAL REVIEWER CAN DO
Tool: the OpenTimestamps client (pip install opentimestamps-client)${ots.otsClient ? `; PROOVRA ran ${ots.otsClient}` : ""}.
1) Check the digest the proof commits to (offline):
   sha256sum fingerprint.json
   The result must equal ${ots.committedDigest.hex}.
2) Check the proof file is the one PROOVRA stored (offline):
   sha256sum opentimestamps-proof.ots
   The result must equal ${ots.proof.sha256}.
3) Inspect the proof's operations and attestations (offline):
   ots info opentimestamps-proof.ots
${
  ots.state === "ANCHORED"
    ? `4) Verify the Bitcoin block attestation independently, against a Bitcoin node YOU operate or trust:
   ots --bitcoin-node <your node> verify -d ${ots.committedDigest.hex} opentimestamps-proof.ots${
     ots.verification === "CHAIN_VERIFIED" && chain
       ? `
   PROOVRA's own check matched block ${chain.blockHeight} (${chain.blockHash}); your node should report the same block.`
       : `
   PROOVRA has not independently verified this attestation against the Bitcoin main chain.`
   }`
    : `4) The proof carries no Bitcoin attestation yet. A later \`ots upgrade opentimestamps-proof.ots\` may add one; then verify it as above against a node you operate or trust.`
}`
    : "";

  return `BITCOIN ANCHORING (OPENTIMESTAMPS)

Status: ${ots.label}. ${ots.sentence}

WHAT PROOVRA ESTABLISHED
${established.filter(Boolean).map((l) => `- ${l}`).join("\n")}
${reviewer}`;
}

/**
 * Wire contract D (2026-10-29) — how many EVIDENCE ITEMS a user sees in the
 * package's files: one continuous screen recording is one item however many
 * parts it was stored as; a capture record is never an item. Additive and
 * presentation-only: the files, their paths (evidence-parts/), order and
 * digests are unchanged, and `partCount` stays the technical file count.
 */
function packageUserItemCount(
  evidenceFiles: VerificationEvidenceFile[],
  acquisitionMode: string | null | undefined,
): number {
  const projection = projectEvidenceArtifacts({
    acquisitionMode: acquisitionMode ?? null,
    parts: evidenceFiles.map((file, index) => ({
      partIndex: file.partIndex ?? index,
      artifactClass: normalizePartArtifactClass(file.artifactClass),
    })),
  });
  return Math.max(1, projection.counts.userItems);
}

function buildEvidenceManifest(
  evidenceFiles: Array<VerificationEvidenceFile & { finalName: string }>,
  acquisitionMode?: string | null
): Record<string, unknown> {
  const multipart = evidenceFiles.length > 1;

  return {
    multipart,
    // Technical: every stored file (originals + capture records).
    partCount: evidenceFiles.length,
    // Wire contract D — the evidence items those files make up.
    userItemCount: packageUserItemCount(evidenceFiles, acquisitionMode),
    files: evidenceFiles.map((file, index) => ({
      index: index + 1,
      partIndex: file.partIndex ?? index + 1,
      name: file.finalName,
      packagePath: multipart ? `evidence-parts/${file.finalName}` : file.finalName,
      artifactRole: file.artifactRole ?? null,
      artifactRoleLabel: file.artifactRole
        ? getReviewerArtifactRoleLabel(file.artifactRole)
        : null,
      artifactRoleSource: file.artifactRoleSource ?? null,
      checklistStepId: file.checklistStepId ?? null,
      checklistStepLabel: file.checklistStepLabel ?? null,
      sourceLabel: file.sourceLabel ?? null,
      // AUD-52 (2026-10-20) — free text typed by the submitter, copied as
      // written; never a PROOVRA observation. Stated with it, not left to be
      // read as a recorded fact.
      sourceLabelBasis: file.sourceLabel ? "SUBMITTER_TEXT_NOT_VERIFIED" : null,
      // UC-0 — original vs capture record. Derivatives are never listed here.
      artifactClass: normalizePartArtifactClass(file.artifactClass),
      sizeBytes: file.sizeBytes ?? file.buffer?.length ?? 0,
      mimeType: file.mimeType ?? null,
      sha256:
        typeof file.sha256 === "string" && /^[a-f0-9]{64}$/i.test(file.sha256)
          ? file.sha256.toLowerCase()
          : null,
    })),
  };
}

function buildDuplicateDigests(
  evidenceFiles: Array<VerificationEvidenceFile & { finalName: string }>
): Record<string, unknown> {
  const groups = new Map<
    string,
    Array<{
      packageIndex: number;
      partIndex: number | null;
      name: string;
      originalFileName: string | null;
      mimeType: string | null;
      sizeBytes: number;
    }>
  >();

  evidenceFiles.forEach((file, index) => {
    const sha256 =
      typeof file.sha256 === "string" && file.sha256.trim()
        ? file.sha256.trim().toLowerCase()
        : null;

    if (!sha256) return;

    const existing = groups.get(sha256) ?? [];
    existing.push({
      packageIndex: index + 1,
      partIndex: file.partIndex ?? null,
      name: file.finalName,
      // Phase D Blocker 2 — strip directory components before exposing
      // through the verification package JSON. file.originalFileName comes
      // from EvidencePart.originalFileName which has already been
      // sanitized at the API layer for new records, but legacy records may
      // still carry raw paths; defensive strip here protects them too.
      originalFileName: stripPathForPackageExposure(file.originalFileName),
      mimeType: file.mimeType ?? null,
      sizeBytes: file.sizeBytes ?? file.buffer?.length ?? 0,
    });
    groups.set(sha256, existing);
  });

  const duplicateGroups = Array.from(groups.entries())
    .filter(([, files]) => files.length > 1)
    .map(([sha256, files]) => ({
      sha256,
      count: files.length,
      files,
    }));

  return {
    duplicatesDetected: duplicateGroups.length > 0,
    duplicateGroupCount: duplicateGroups.length,
    groups: duplicateGroups,
    note:
      duplicateGroups.length > 0
        ? "One or more packaged evidence files have identical SHA-256 digests. This may be legitimate duplicate content, but reviewers should confirm whether the duplication is expected."
        : "No duplicate SHA-256 digests were detected among packaged evidence files with available hashes.",
  };
}

// Exported for focused tests / artifact harnesses (pure function).
export function buildOriginalLinkage(
  evidenceFiles: Array<VerificationEvidenceFile & { finalName: string }>,
  metadata: VerificationPackageMetadata
): Record<string, unknown> {
  const reviewerEvidence = buildReviewerEvidenceMetadata(metadata);
  const submitterFields = buildPackageSubmitterFields(metadata);

  return {
    evidenceTitle: metadata.title ?? null,
    rawEvidenceType: reviewerEvidence.rawEvidenceType,
    rawEvidenceTypeSource: reviewerEvidence.rawEvidenceTypeSource,
    reviewerEvidenceType: reviewerEvidence.reviewerEvidenceType,
    evidenceStructure: reviewerEvidence.evidenceStructure,
    itemCount: reviewerEvidence.itemCount,
    contentCategories: reviewerEvidence.contentCategories,
    imageCount: reviewerEvidence.imageCount,
    videoCount: reviewerEvidence.videoCount,
    audioCount: reviewerEvidence.audioCount,
    pdfCount: reviewerEvidence.pdfCount,
    textCount: reviewerEvidence.textCount,
    otherCount: reviewerEvidence.otherCount,
    mimeType: metadata.mimeType ?? null,
    evidenceStatus: metadata.evidenceStatus ?? null,
    verificationStatus: metadata.verificationStatus ?? null,
    // Intake: SECURE_INTAKE_LINK acquisition (structure stays in
    // evidenceStructure above); submitter email relabeled as linkCreatorEmail
    // with a submittedByRole. Web/mobile unchanged.
    captureMethod: submitterFields.captureMethod,
    identityLevelSnapshot: metadata.identityLevelSnapshot ?? null,
    submittedByEmail: submitterFields.submittedByEmail,
    submittedByAuthProvider: submitterFields.submittedByAuthProvider,
    ...(submitterFields.submittedByRole
      ? { submittedByRole: submitterFields.submittedByRole }
      : {}),
    ...(submitterFields.linkCreatorEmail
      ? { linkCreatorEmail: submitterFields.linkCreatorEmail }
      : {}),
    createdAtUtc: metadata.createdAtUtc ?? null,
    // UC-PROV-001 — capturedAtUtc is the PROOVRA SERVER clock when the record
    // was created (kept under its historical key); deviceTimeIso is the device
    // clock the client reported. Neither is a proven capture time.
    capturedAtUtc: metadata.capturedAtUtc ?? null,
    capturedAtUtcMeaning: "PROOVRA server time the record was created (server received); not a capture time",
    deviceTimeIso: metadata.deviceTimeIso ?? null,
    deviceTimeIsoMeaning: "capturing device clock as reported by the client; not proven",
    uploadedAtUtc: metadata.uploadedAtUtc ?? null,
    signedAtUtc: metadata.signedAtUtc ?? null,
    reportGeneratedAtUtc: metadata.reportGeneratedAtUtc ?? null,
    ...packageCaptureLocationBlock(metadata),
    storageProtection: {
      region: metadata.storageRegion ?? null,
      immutable: metadata.storageImmutable ?? null,
      objectLockMode: metadata.storageObjectLockMode ?? null,
      retainUntilUtc: metadata.storageObjectLockRetainUntilUtc ?? null,
      legalHoldStatus: metadata.storageObjectLockLegalHoldStatus ?? null,
    },
    preservedOriginals: evidenceFiles.map((file, index) => ({
      packageIndex: index + 1,
      partIndex: file.partIndex ?? null,
      packageName: file.finalName,
      artifactRole: file.artifactRole ?? null,
      artifactRoleLabel: file.artifactRole
        ? getReviewerArtifactRoleLabel(file.artifactRole)
        : null,
      artifactRoleSource: file.artifactRoleSource ?? null,
      checklistStepId: file.checklistStepId ?? null,
      checklistStepLabel: file.checklistStepLabel ?? null,
      sourceLabel: file.sourceLabel ?? null,
      // AUD-52 (2026-10-20) — free text typed by the submitter, copied as
      // written; never a PROOVRA observation. Stated with it, not left to be
      // read as a recorded fact.
      sourceLabelBasis: file.sourceLabel ? "SUBMITTER_TEXT_NOT_VERIFIED" : null,
      // Phase D Blocker 2 — strip path components before exposing.
      originalFileName: stripPathForPackageExposure(file.originalFileName),
      mimeType: file.mimeType ?? null,
      sizeBytes: file.sizeBytes ?? file.buffer?.length ?? 0,
      sha256: file.sha256 ?? null,
      storageBucket: file.storageBucket ?? null,
      storageKey: file.storageKey ?? null,
      // UC-TRUST-008 — the exact object version whose bytes this package carries.
      storageVersionId: file.storageVersionId ?? null,
      storageRegion: file.storageRegion ?? metadata.storageRegion ?? null,
      objectLockMode:
        file.storageObjectLockMode ?? metadata.storageObjectLockMode ?? null,
      objectLockRetainUntilUtc:
        file.storageObjectLockRetainUntilUtc ??
        metadata.storageObjectLockRetainUntilUtc ??
        null,
      legalHoldStatus:
        file.storageObjectLockLegalHoldStatus ??
        metadata.storageObjectLockLegalHoldStatus ??
        null,
    })),
  };
}

function buildPackageManifest(params: {
  packageId: string | null;
  disclosureProfile: DisclosureProfile;
  supersedesPackage: { packageId: string; reportVersion: number } | null;
  sourceFullPackageId: string | null;
  evidenceFileSha256: string | null;
  packageVerificationUrl: string | null;
  recordVerificationUrl?: string | null;
  evidenceId?: string;
  reportVersion?: number;
  signingKeyId?: string;
  signingKeyVersion?: number;
  evidenceFiles: VerificationEvidenceFile[];
  anchorIncluded: boolean;
  anchorMode: AnchorMode;
  anchorStatusLabel: string;
  anchorProvider?: string | null;
  anchor?: AnchorPayload | null;
  otsState: OtsState;
  otsVerification: OtsVerificationKey;
  /** Only when the executed proof path derives it (ANCHORED). */
  transactionId: string | null;
  hasTimestampToken: boolean;
  hasActualCertifications: boolean;
  hasReportArtifact: boolean;
  hasCaptureContext: boolean;
  hasCaptureContextMapPreview: boolean;
  metadata: VerificationPackageMetadata;
}): PackageManifest {
  const reviewerEvidence = buildReviewerEvidenceMetadata(params.metadata);

  // Phase D Blocker 5 — derive a reproducible multipart manifest digest
  // from the per-part SHA-256 hashes when the API did not persist one
  // (legacy records). This guarantees the package always carries either
  // the persisted manifest digest or one independently computable from
  // the contents of package-checksums.json.
  const isMultipartPackage = params.evidenceFiles.length > 1;
  const partsForManifest = isMultipartPackage
    ? params.evidenceFiles
        .filter(
          (file): file is typeof file & { sha256: string } =>
            typeof file.sha256 === "string" && /^[a-f0-9]{64}$/i.test(file.sha256)
        )
        .slice()
        .sort((a, b) => (a.partIndex ?? 0) - (b.partIndex ?? 0))
    : [];
  const derivedMultipartManifestSha256 =
    isMultipartPackage && partsForManifest.length === params.evidenceFiles.length
      ? createHash("sha256")
          .update(partsForManifest.map((p) => p.sha256.toLowerCase()).join("\n"))
          .digest("hex")
      : null;

  const evidenceFileSha256 =
    params.evidenceFileSha256 && /^[a-f0-9]{64}$/i.test(params.evidenceFileSha256)
      ? params.evidenceFileSha256.toLowerCase()
      : null;
  return {
    packageType: "PROOVRA_VERIFICATION_PACKAGE",
    version: 4,
    packageId: params.packageId,
    disclosureProfile: params.disclosureProfile,
    supersedesPackage: params.supersedesPackage,
    sourceFullPackageId: params.sourceFullPackageId,
    evidenceFileSha256,
    evidenceFileSha256Semantics: evidenceFileSha256
      ? isMultipartPackage
        ? "SHA-256 of the per-part lowercase hex SHA-256 digests in partIndex order joined with a single '|' character. It is not multipartManifestSha256."
        : "SHA-256 of the original evidence file."
      : null,
    packageVerificationUrl: params.packageVerificationUrl,
    recordVerificationUrl: params.recordVerificationUrl ?? null,
    evidenceId: params.evidenceId ?? null,
    reportVersion: params.reportVersion ?? null,
    signingKeyId: params.signingKeyId ?? null,
    signingKeyVersion:
      params.signingKeyVersion != null ? String(params.signingKeyVersion) : null,
    multipart: isMultipartPackage,
    // Phase D Blocker 5 — first-class multipart hash semantics in the
    // package manifest. Surfaced from VerificationPackageMetadata when
    // present (Phase C+ records) and derived from per-part hashes
    // otherwise (legacy records). Either way the package is honest about
    // what evidence.fileSha256 represents.
    hashSemantics:
      params.metadata.hashSemantics ??
      (isMultipartPackage ? "multipart_composite" : "single_file"),
    fileSha256Label:
      params.metadata.fileSha256Label ??
      (isMultipartPackage
        ? "Composite SHA-256: the per-part lowercase hex SHA-256 digests in partIndex order, joined with a single '|' character, then SHA-256'd. This is the digest the RFC 3161 timestamp certifies. multipartManifestSha256 is a different digest over the same per-part hashes (joined with LF)."
        : "SHA-256 of the original file"),
    multipartManifestSha256:
      params.metadata.multipartManifestSha256 ??
      derivedMultipartManifestSha256,
    multipartManifestRecomputationMethod: isMultipartPackage
      ? "Sort per-part hex SHA-256 digests by partIndex ascending, lowercase them, join with a single '\\n' (LF), and SHA-256 the resulting UTF-8 string. Per-part SHA-256s are also recorded in package-checksums.json."
      : null,
    rawEvidenceType: reviewerEvidence.rawEvidenceType,
    rawEvidenceTypeSource: reviewerEvidence.rawEvidenceTypeSource,
    reviewerEvidenceType: reviewerEvidence.reviewerEvidenceType,
    evidenceStructure: reviewerEvidence.evidenceStructure,
    itemCount: reviewerEvidence.itemCount,
    contentCategories: reviewerEvidence.contentCategories,
    fileCount: params.evidenceFiles.length,
    generatedAtUtc: new Date().toISOString(),
    accessSnapshotGeneratedAtUtc: new Date().toISOString(),
    anchorIncluded: params.anchorIncluded,
    anchorMode: params.anchorMode,
    anchorStatusLabel: params.anchorStatusLabel,
    anchorProvider: params.anchorProvider ?? null,
    otsState: params.otsState,
    otsVerification: params.otsVerification,
    transactionId: params.transactionId,
    verificationProfile: "FORENSIC_INTEGRITY",
    contents: {
      // EXTERNAL_DISCLOSURE withholds the original files (their digests stay).
      evidenceFiles: params.disclosureProfile === "FULL_FORENSIC",
      fingerprint: params.disclosureProfile === "FULL_FORENSIC",
      signature: true,
      publicKey: true,
      custody: true,
      timestampToken: params.hasTimestampToken,
      anchor: params.anchorIncluded,
      evidenceManifest: params.evidenceFiles.length > 1,
      originalLinkage: true,
      duplicateDigests: true,
      trustDecision: true,
      forensicCustody: true,
      accessActivity: true,
      reportArtifact: params.hasReportArtifact,
      courtReadiness: true,
      certificationTemplates: true,
      // ET-PKG-04 — the local verify page and verification script were removed
      // from the package; the signed manifest must not claim them.
      verifyHtml: false,
      readme: true,
      actualCertifications: params.hasActualCertifications,
      packageChecksums: true,
      signedPackageManifest: true,
      verificationInstructions: true,
      verificationScript: false,
      caseMetadata: true,
      auditAccessReport: true,
      captureContext: params.hasCaptureContext,
      captureContextMapPreview: params.hasCaptureContextMapPreview,
    },
  };
}

function buildIntegritySummary(params: {
  evidenceFiles: VerificationEvidenceFile[];
  hasTimestampToken: boolean;
  anchorIncluded: boolean;
  anchorMode: AnchorMode;
  anchorStatusLabel: string;
}) {
  return {
    verificationProfile: "FORENSIC_INTEGRITY",
    containsFingerprint: true,
    containsSignature: true,
    containsPublicKey: true,
    containsCustody: true,
    containsTimestamp: params.hasTimestampToken,
    containsAnchor: params.anchorIncluded,
    anchorMode: params.anchorMode,
    anchorStatusLabel: params.anchorStatusLabel,
    multipart: params.evidenceFiles.length > 1,
    fileCount: params.evidenceFiles.length,
  };
}

/**
 * THE README timestamp line (2026-10-18): the TSA truth from the shared
 * reading — the package trust decision's trusted-timestamp signal
 * (resolveTsaTrustState, with the retained-token qualifier) — never from a raw
 * status word. A token whose validation FAILED is never "not validated", and a
 * kept token that was never validated is never a failure.
 */
export function readmeTimestampTruth(
  signal: Pick<TrustSignal, "state" | "qualifiers"> | null | undefined,
): "VALIDATED" | "VALIDATED_FROM_RETAINED_TOKEN" | "TOKEN_KEPT_NOT_VALIDATED" | "VALIDATION_FAILED" | "PENDING" | "NOT_OBTAINED" {
  switch (signal?.state) {
    case "PASSED":
      return signal.qualifiers?.includes("VALIDATED_FROM_RETAINED_TOKEN") ? "VALIDATED_FROM_RETAINED_TOKEN" : "VALIDATED";
    case "PRESENT_NOT_INDEPENDENTLY_VERIFIED":
    case "NOT_CHECKED":
      return "TOKEN_KEPT_NOT_VALIDATED";
    case "FAILED":
      return "VALIDATION_FAILED";
    case "PENDING":
    case "STALE":
      return "PENDING";
    default:
      return "NOT_OBTAINED";
  }
}

export function buildReadmeTimestampLine(params: {
  hasTimestampToken: boolean;
  timestampSignal: Pick<TrustSignal, "state" | "summary" | "qualifiers"> | null;
  timestampStateLabel: string | null;
  hasTimestampValidationRecord: boolean;
  evidenceFileSha256: string | null;
}): string {
  const truth = readmeTimestampTruth(params.timestampSignal);
  const digest = params.evidenceFileSha256;
  const validationRecord = params.hasTimestampValidationRecord
    ? " timestamp-validation.json records the bounded validation state."
    : "";
  if (params.hasTimestampToken) {
    const what =
      truth === "VALIDATED_FROM_RETAINED_TOKEN"
        ? "the RFC 3161 reply (DER) received and retained at intake, which PROOVRA validated later from that retained token"
        : "the RFC 3161 reply (DER) PROOVRA validated";
    return `timestamp.tsr
Included in this package: ${what}. timestamp-validation.json records what that validation established — signature, certificate chain to PROOVRA's configured trust anchor, signer validity at the stamped time, message imprint, nonce and policy — and what it did not (qualified status was not evaluated). The certified digest is evidenceFileSha256 in package-manifest.json${digest ? ` (${digest})` : ""}. See "TIMESTAMP VERIFICATION LEVELS" and "COMMANDS" below.`;
  }
  const label =
    (params.timestampSignal?.summary ?? "").trim() || params.timestampStateLabel || "Not recorded";
  const statement: Record<ReturnType<typeof readmeTimestampTruth>, string> = {
    VALIDATED: " It was validated, but the token is not included in this package.",
    VALIDATED_FROM_RETAINED_TOKEN:
      " It was validated later from the timestamp token retained at intake, but the token is not included in this package.",
    TOKEN_KEPT_NOT_VALIDATED:
      " A reply was received from the timestamp authority and kept, but it was not validated, so it is not presented as a trusted timestamp and is not included.",
    VALIDATION_FAILED:
      " A reply was received from the timestamp authority and validating it failed, so it must not be relied on as a trusted timestamp and is not included.",
    PENDING: " The trusted timestamp was not finalized when this package was assembled.",
    NOT_OBTAINED: " No trusted timestamp was obtained for this record.",
  };
  return `timestamp.tsr
Not included in this package. Trusted timestamp: ${label}.${statement[truth]}${validationRecord} Integrity verification still relies on hashes, digital signature, preserved originals, custody continuity, and any available anchoring material.`;
}

function buildReadme(params: {
  evidenceFiles: VerificationEvidenceFile[];
  anchorMode: AnchorMode;
  anchorStatusLabel: string;
  anchorIncluded: boolean;
  anchorProvider?: string | null;
  evidenceId?: string;
  reportVersion?: number;
  signingKeyId?: string;
  signingKeyVersion?: number;
  hasReportArtifact: boolean;
  hasTimestampToken: boolean;
  /** THE package trust decision's trusted-timestamp signal (resolveTsaTrustState). */
  timestampSignal?: Pick<TrustSignal, "state" | "summary" | "qualifiers"> | null;
  ots?: OtsPackageArtifactCompanion | null;
  metadata: VerificationPackageMetadata;
  /** From the seal: when the report was issued and this package assembled. */
  chronology?: {
    reportIssuedAtUtc: string;
    packageAssembledAtUtc: string;
    proofMaterialsObservedAtUtc: string;
    assembly: "WITH_REPORT_ISSUE" | "AFTER_REPORT_ISSUE";
  } | null;
  /** False only when the record's canonical verification page was withdrawn at assembly. */
  publicVerificationPublished?: boolean | null;
  packageId?: string | null;
  disclosureProfile?: DisclosureProfile;
  supersedesPackage?: { packageId: string; reportVersion: number } | null;
  sourceFullPackageId?: string | null;
  packageVerificationUrl?: string | null;
  recordVerificationUrl?: string | null;
  /** package-manifest.json → evidenceFileSha256 (the certified digest). */
  evidenceFileSha256?: string | null;
  /** The record's timestamp trust state label (resolveTsaTrustState). */
  timestampStateLabel?: string | null;
  hasTimestampValidationRecord?: boolean;
  /** The in-package name of the single original file (FULL profile). */
  singleEvidenceEntryName?: string | null;
  /** SHA-256 of the canonical fingerprint (the evidence signature's message). */
  fingerprintHash?: string | null;
}): string {
  const profile: DisclosureProfile = params.disclosureProfile ?? "FULL_FORENSIC";
  const external = profile === "EXTERNAL_DISCLOSURE";
  const digest = params.evidenceFileSha256 ?? null;
  // CANONICAL VERIFICATION IDENTITY (owner decision 2026-10-14) — every
  // record with an issued report has a permanent verification page that opens
  // without login. Only a legal/privacy/security withdrawal makes it answer
  // "withdrawn", and the package says so when that was the case at assembly.
  const recordVerifyLine = params.recordVerificationUrl
    ? `
   The record's verification page (the same link as the report's QR code):
   ${params.recordVerificationUrl}
   It verifies the record and its artifacts without login. It does not
   publish the original evidence files.`
    : "";
  const publicVerifyNote =
    params.publicVerificationPublished === false
      ? `
   NOTE: this record's verification page was withdrawn when this package was
   assembled (a legal, privacy or security action), so it answers "withdrawn".
   The seal key fingerprint and the package SHA-256 can then not be confirmed
   from outside this package.`
      : recordVerifyLine;
  const multipart = params.evidenceFiles.length > 1;
  /*
   * CHRONOLOGY (2026-09-29). A package assembled after its report — a
   * recovery, or a first issuance of an older record — states it in words, not
   * only in package-seal.json: the embedded report is unchanged and describes
   * the record as of its issuance, while the timestamp and anchoring files
   * describe what was observed at assembly and may be later facts.
   */
  const chronologySection =
    params.chronology && params.chronology.assembly === "AFTER_REPORT_ISSUE"
      ? `CHRONOLOGY

This package was assembled on ${params.chronology.packageAssembledAtUtc}, after report version ${
          typeof params.reportVersion === "number" ? String(params.reportVersion) : "(not included)"
        } was issued on ${params.chronology.reportIssuedAtUtc}.
The embedded report is unchanged and describes the record as of its issuance.
The OpenTimestamps and RFC 3161 materials in this package (anchor.json, opentimestamps.json, timestamp.tsr) were observed on ${params.chronology.proofMaterialsObservedAtUtc} and may record facts that are later than the report.

`
      : "";
  const reviewerEvidence = buildReviewerEvidenceMetadata(params.metadata);

  const timestampReadmeLine = buildReadmeTimestampLine({
    hasTimestampToken: params.hasTimestampToken,
    timestampSignal: params.timestampSignal ?? null,
    timestampStateLabel: params.timestampStateLabel ?? null,
    hasTimestampValidationRecord: params.hasTimestampValidationRecord === true,
    evidenceFileSha256: digest,
  });

  const verifyUrl = params.packageVerificationUrl ?? null;
  const identitySection = `Package ID: ${safeText(params.packageId, "Not recorded (issued before package identities)")}
Certified file digest (package-manifest.json → evidenceFileSha256): ${digest ?? "Not recorded"}
Disclosure Profile: ${DISCLOSURE_PROFILE_LABELS[profile]}
${DISCLOSURE_PROFILE_DESCRIPTIONS[profile]}
${
  external
    ? `THIS IS NOT THE COMPLETE FORENSIC PACKAGE. disclosure-manifest.json lists every withheld or coarsened field and file and why.${params.sourceFullPackageId ? ` The complete package for this report version is package ${params.sourceFullPackageId}.` : ""}`
    : "This is the complete forensic package for the report version it certifies. disclosure-manifest.json states that nothing was withheld."
}
${
  params.supersedesPackage
    ? `Supersedes: package ${params.supersedesPackage.packageId} (report version ${params.supersedesPackage.reportVersion}). That earlier package is unchanged and remains valid for what it stated when it was issued.`
    : "Supersedes: no earlier package (this is the first package for this record)."
}
`;

  const keyBindingStep = verifyUrl
    ? `   f. Confirm the package with PROOVRA: open ${verifyUrl}
      PROOVRA's public package record must show this Package ID, the SHA-256 of
      the exact ZIP you hold, the seal digest (sealSha256 in package-seal.sig)
      and the seal key fingerprint (signingKeyFingerprint in package-seal.sig),
      with that key's status (active, superseded or revoked) and validity. If
      the page is unreachable or does not list this package, external key
      binding is unavailable: the seal proves the package is internally
      consistent, but its attribution to PROOVRA cannot be confirmed from
      outside the package.`
    : `   f. External key binding is unavailable for this package (no PROOVRA
      package record was named when it was issued). The seal proves internal
      consistency only; attribution to PROOVRA cannot be confirmed from outside
      the package.`;

  const commandsSection = `COMMANDS (copy and paste; run in the extracted package folder)

Linux and macOS (bash), Windows (Git Bash or WSL; OpenSSL 3 is required):

  # SHA-256 of a file  (macOS: shasum -a 256 FILE; Windows PowerShell:
  #                     Get-FileHash -Algorithm SHA256 FILE)
  sha256sum package-seal.json

  # Seal signature: Ed25519 over the 32 raw bytes of SHA-256(package-seal.json)
  grep -o '"signatureBase64": *"[^"]*"' package-seal.sig | cut -d'"' -f4 | openssl base64 -d -A > seal-signature.bin
  openssl dgst -sha256 -binary package-seal.json > seal-digest.bin
  openssl pkeyutl -verify -pubin -inkey package-manifest-public-key.pem -rawin -in seal-digest.bin -sigfile seal-signature.bin

  # Seal key fingerprint (compare with signingKeyFingerprint and with PROOVRA)
  openssl pkey -pubin -in package-manifest-public-key.pem -outform DER | openssl dgst -sha256

  # Evidence signature: Ed25519 over the 32 raw bytes of fingerprintHash
${
  external
    ? `  # (fingerprint.json is withheld in this profile; fingerprintHash is
  #  ${params.fingerprintHash ?? "not recorded"}, also in package-seal.json)
  echo ${params.fingerprintHash ? Buffer.from(params.fingerprintHash, "hex").toString("base64") : "NOT_RECORDED"} | openssl base64 -d -A > fingerprint-digest.bin`
    : `  sha256sum fingerprint.json
  openssl dgst -sha256 -binary fingerprint.json > fingerprint-digest.bin`
}
  openssl base64 -d -A -in signature.txt > evidence-signature.bin
  openssl pkeyutl -verify -pubin -inkey public-key.pem -rawin -in fingerprint-digest.bin -sigfile evidence-signature.bin
${
  params.hasTimestampToken && digest
    ? `
  # RFC 3161 token (TSA-ROOT.pem: the authority's root from a trust store
  # YOU select; add -untrusted INTERMEDIATES.pem if the authority uses them)
  openssl ts -verify -in timestamp.tsr -digest ${digest} -CAfile TSA-ROOT.pem
`
    : ""
}${
  !external && digest && params.singleEvidenceEntryName
    ? `
  # The original file must hash to evidenceFileSha256 (${digest})
  sha256sum "${params.singleEvidenceEntryName}"
`
    : ""
}
Every file listed in package-checksums.json must match its sha256 with the same
command; no other file may be present except package-checksums.json,
package-seal.json and package-seal.sig.
`;

  const tsaLevelsSection = `TIMESTAMP VERIFICATION LEVELS

These are four separate questions. A "yes" to one is not a "yes" to the next.
1) Token structure and message imprint: the token is a well-formed RFC 3161
   token whose message imprint equals evidenceFileSha256. (openssl ts -verify
   checks this together with level 2.)
2) Certificate chain: the token's signer certificate chains to a trust anchor
   YOU select, and was valid at the stamped time. PROOVRA validated against the
   anchor configured for its environment (timestamp-validation.json →
   trustAnchor); a root is not trustworthy merely because a package names it.
3) Service status: whether the timestamp authority's service was qualified (for
   example on an EU Trusted List) at the stamped time. PROOVRA did not evaluate
   this and claims no qualified status. A validated token reads, exactly:
   "${TSA_VALIDATED_QUALIFICATION_STATEMENT}"
4) Legal effect: depends on the jurisdiction and the context in which the
   timestamp is presented. This package does not state it.
`;

  // AUD-49 (2026-10-20) — the FULL package states what it carries and who it
  // is for: internal identifiers and storage details are retained by policy.
  const disclosureSection = external
    ? `DISCLOSURE

This EXTERNAL DISCLOSURE package withholds the original files and the issued
report (their SHA-256 commitments are in disclosure-manifest.json and
package-seal.json → reportSha256) and removes personal identifiers and internal
infrastructure from the JSON files (each field is listed in
disclosure-manifest.json). Redacted custody payloads cannot be re-hashed to
their eventHash; the chain links (each prevEventHash equals the previous
eventHash) remain checkable. A withheld entry (eventType
WITHHELD_INTERNAL_RECORD) stands for internal workspace activity that is not
evidence custody: it keeps its sequence and hashes only. A file received separately through an authorized
channel can be checked against its digest here.
`
    : `HANDLING

This FULL FORENSIC package carries internal PROOVRA account, workspace and
organization identifiers and internal storage details (bucket, object key,
version id, region) by design. It is for authorized custodians and
investigators only. For anyone else, issue the External disclosure package,
which removes them and keeps every cryptographic commitment.
`;

  const anchorReadmeLine = params.anchorIncluded
    ? `anchor.json
Included in this package. Status: ${params.anchorStatusLabel}.`
    : `anchor.json
Not included in this package. Anchoring status: ${params.anchorStatusLabel}.`;

  return `PROOVRA Evidence Verification Package

PACKAGE OVERVIEW

This package allows independent verification of the recorded digital evidence state.

${chronologySection}${identitySection}
Evidence ID: ${safeText(params.evidenceId, "Not included")}
Report Version: ${
    typeof params.reportVersion === "number"
      ? String(params.reportVersion)
      : "Not included"
  }
Package Format Version: ${PACKAGE_FORMAT_VERSION_SEALED} (the layout and seal format of this package)
Signing Key ID: ${safeText(params.signingKeyId, "Not included")}
Signing Key Version: ${
    typeof params.signingKeyVersion === "number"
      ? String(params.signingKeyVersion)
      : "Not included"
  }
Reviewer Evidence Type: ${safeText(reviewerEvidence.reviewerEvidenceType, "Not included")}
Raw Evidence Type Enum: ${safeText(reviewerEvidence.rawEvidenceType, "Not included")}
Evidence Structure: ${safeText(reviewerEvidence.evidenceStructure, multipart ? "Multipart evidence package" : "Single evidence item")}

Version labels: "Report Version" is the version of the issued report this package certifies; "Package Format Version" is the format of this package (package-seal.json packageFormatVersion); "Signing Key Version" is the registry version of the key that signed the record. The "version" field inside each JSON file is that file's own schema version and is none of these.

Verification Profile: FORENSIC_INTEGRITY
Verification Status Note: Integrity materials may be present even when the record still requires legal or reviewer assessment.

FILES INCLUDED

${
  multipart
    ? `evidence-parts/
All evidence parts included in this multipart evidence set.

evidence-manifest.json
Lists all included evidence parts and sizes.`
    : `Original evidence file
The original uploaded evidence item is included at the root of this package.`
}

fingerprint.json
Canonical fingerprint used to generate the signature. This is raw, immutable signed technical material: its "type" field is a low-level canonical enum fixed at capture (e.g. DOCUMENT, even for a mixed-media set) — NOT the reviewer-facing evidence classification. See reviewerEvidenceTypeLabel in canonical-record.json or the report's "Evidence Structure" row (e.g. "Mixed media package").

signature.txt
Ed25519 signature of the fingerprint hash material.

${timestampReadmeLine}

public-key.pem
Public key used to verify the signature.

custody.json
Chain of custody events recorded by the system. Each event's eventHash can be recomputed from this file: eventHash = lowercase hex SHA-256 of the UTF-8 canonical JSON of {"v":1,"evidenceId":<Evidence ID>,"sequence":<sequence>,"eventType":<eventType>,"atUtc":<atUtc>,"payload":<payload, or null>,"prevEventHash":<prevEventHash, or null>}. Canonical JSON: object keys sorted by code point at every level, no whitespace, strings and numbers as JSON.stringify writes them. Use "payload" exactly as it appears; "presentationPayload", where present, is a reader-friendly relabelling and is not part of the hash. Each event's prevEventHash equals the previous event's eventHash. A withheld entry (eventType WITHHELD_INTERNAL_RECORD) stands for internal workspace activity that is not evidence custody: it keeps only its sequence, time and hashes, so its own eventHash cannot be recomputed from this file, while its links to the events before and after it remain checkable.

${anchorReadmeLine}

package-manifest.json
Package metadata describing the verification bundle.

package-manifest.sig
Ed25519 signature record for package-manifest.json.

package-checksums.json
SHA-256 checksum manifest for packaged files.

case-metadata.json
Case, matter, workspace, retention, and reviewer context when available.

capture-context.json
Included when valid location coordinates are recorded for the evidence record. case-metadata.json states the record's location state in every package.

map-preview.png
Optional deterministic location preview derived from capture-context.json for reviewer-facing context only.

audit-access-report.json
Reviewer-friendly access and audit activity summary.

integrity-summary.json
High-level package integrity profile.

trust-decision.json
The verification matrix: every signal stated as VERIFIED, FAILED, NOT_CHECKED, NOT_APPLICABLE or UNAVAILABLE with one factual statement each, the bounded summary and the fixed limitation. There is no score and no overall verdict. NOT_CHECKED means the material was not independently verified.

canonical-record.json
Single self-describing snapshot of every canonical lifecycle material (evidence record, fingerprint, part index, custody snapshot, identity snapshot, timestamp state, storage state, OTS state with the honesty rule applied, trust decision, media intelligence snapshot, legal boundary). Schema: proovra.canonical-record/v1. Every material inside carries snapshotSemantics = "package-snapshot-only". Reviewers may read this single file to inspect the package-snapshot truth without re-aggregating per-artifact files.

original-linkage.json
Links the included file(s), storage preservation details, and report artifact back to the preserved original record.

duplicate-digests.json
Lists any packaged evidence files that share the same SHA-256 digest.

forensic-custody.json
Integrity-relevant system lifecycle events separated from later reviewer access activity.

access-activity.json
Viewer and package-access activity that should not be confused with forensic custody.

review-artifact-boundaries.json
Explains which artifact is the preserved original, which is the court/report artifact, and which files are reviewer representations.

reviewer-readiness-checklist.json
Structured readiness checklist describing what is present versus what still requires human/legal completion.

certifications/
Templates and declarations to support custodian or qualified-person certification workflows.

reports/
${params.hasReportArtifact ? "Includes the generated PROOVRA verification report bundled with this package." : "No embedded report artifact was attached."}

CUSTODY CHAIN INTERPRETATION

custody.json contains every custody event recorded for this record up to and including the package's own issuance events, as stored and hashed.
forensic-custody.json contains a curated subset of integrity-relevant events used for forensic review.
access-activity.json contains access, viewing, download, and verification activity that is not part of the forensic custody chronology shown in the PDF report.
It is a package access snapshot at generation time. Current live access activity may increase later on the verification page.

Sequence numbers reflect the original immutable event log. Gaps in forensic views may appear where non-forensic events are excluded.

HOW TO VERIFY

1) Extract the package.
${params.chronology ? `2) Verify the seal (this package is sealed, format 5):
   a. SHA-256 of package-seal.json must equal sealSha256 in package-seal.sig.
   b. signatureBase64 in package-seal.sig must verify with
      package-manifest-public-key.pem, as its signatureAlgorithm and
      signatureInput describe.
   c. The SHA-256 fingerprint of that key (DER SubjectPublicKeyInfo) must equal
      signingKeyFingerprint in package-seal.sig AND the seal key fingerprint
      PROOVRA shows for this package on the record's Public Verify page. A key
      found only inside a package proves nothing by itself: anyone can re-seal
      an altered package with their own key. Public Verify also shows the
      SHA-256 of the exact package file PROOVRA issued.${publicVerifyNote}
   d. SHA-256 of package-checksums.json must equal checksumsSha256 in
      package-seal.json; every file must match its line in
      package-checksums.json, and no file may exist outside it other than
      package-checksums.json, package-seal.json and package-seal.sig.
   e. ${external ? "The report is withheld in this profile; reportSha256 in package-seal.json commits to it." : "The report named by reportFile must hash to reportSha256."}
${keyBindingStep}
   package-manifest.sig covers package-manifest.json only; it does not cover
   the report or the checksum index.` : `2) Verify the packaged files against package-checksums.json (SHA-256) and
   validate package-manifest.sig over package-manifest.json with standard
   tooling. This package is not sealed: package-manifest.sig does not cover the
   report or package-checksums.json, so it cannot show those were not replaced.`}
   For live integrity and current-trust status, open the PROOVRA Public Verify
   page referenced in the report.
3) Review fingerprint.json.
4) ${external ? "The original files are withheld in this profile; their SHA-256 digests are in disclosure-manifest.json and evidence-manifest.json (multipart). A file received separately must hash to its digest; for a single file that is evidenceFileSha256 in package-manifest.json." : "Calculate the SHA-256 of the included evidence file(s); a single file must equal evidenceFileSha256 in package-manifest.json."}
5) Compare computed hashes against original-linkage.json, fingerprint.json, and package-checksums.json.
${params.evidenceFiles.length > 1 ? `   ${PROOVRA_MULTIPART_REVIEWER_EXPLANATION}
   ${PROOVRA_MULTIPART_RECOMPUTATION_NOTE}
   ${PROOVRA_MULTIPART_LEGAL_BOUNDARY_NOTE}` : ""}
6) Verify signature.txt as an Ed25519 signature over the 32 raw bytes of fingerprintHash (hex-decoded) with public-key.pem, and check that public-key.pem is the evidence signing key PROOVRA publishes for this record on Public Verify (a key found only inside the package vouches for nothing by itself).
7) Verify the RFC 3161 token, if included, with the command under COMMANDS, against a trust store you select (see TIMESTAMP VERIFICATION LEVELS).
8) Review custody.json and, where present, anchor.json.
9) Review capture-context.json and map-preview.png, if present, as contextual device/browser-reported metadata only.
10) Use original-linkage.json to tie every included file and the bundled report back to the preserved record.
11) Complete the certification templates inside certifications/ before using this package as a court-facing packet.

${buildAnchorReadmeSection({ ots: params.ots ?? null })}

${commandsSection}
${tsaLevelsSection}
${disclosureSection}
EVIDENCE CONTAINER BOUNDARY

This package verifies the exported evidence container.
It does not represent the current live server state.
Use Public Verify to inspect the current live state.

LEGAL NOTE

This package supports integrity verification of the recorded evidence state.
It does not independently establish authorship, truthfulness, legal admissibility,
or probative weight. Court-facing use typically also requires a custodian or qualified-person declaration.
`;
}

function buildArtifactBoundaries(params: {
  evidenceFiles: VerificationEvidenceFile[];
  reportIncluded: boolean;
  derivedCount?: number;
}): Record<string, unknown> {
  const captureRecords = params.evidenceFiles.filter(
    (f) => normalizePartArtifactClass(f.artifactClass) === "CAPTURE_MANIFEST",
  ).length;
  return {
    preservedOriginal: {
      role: "primary evidentiary source",
      description:
        "The included evidence file(s) are the preserved original binary content used to compute the recorded hashes and fingerprint state.",
      fileCount: params.evidenceFiles.length,
      // UC-0 — additive classification of the sealed set.
      originalCount: params.evidenceFiles.length - captureRecords,
      captureRecordCount: captureRecords,
    },
    // UC-0 — derived review materials are never originals.
    derivedReviewMaterials: {
      count: params.derivedCount ?? 0,
      role: "derived review material",
      description:
        "Thumbnails, frames, proxies and machine-extracted text are generated from the originals for review. They are listed in derived/derived-manifest.json with their source digests and are not part of the sealed set.",
    },
    reportArtifact: {
      included: params.reportIncluded,
      role: "review and court presentation artifact",
      description:
        "The bundled PDF report is a presentation artifact that summarizes the preserved evidence record and integrity materials. It is not a substitute for the preserved original binaries.",
    },
    reviewerRepresentations: {
      description:
        "Any preview image, PDF first-page render, text excerpt, or verify-page representation is reviewer-facing only and should not be treated as the preserved original.",
    },
  };
}

function buildCertificationSummary(params: {
  custodian?: VerificationCertificationRecord | null;
  qualifiedPerson?: VerificationCertificationRecord | null;
}) {
  return {
    custodian: params.custodian ?? null,
    qualifiedPerson: params.qualifiedPerson ?? null,
    hasActualCertifications:
      Boolean(params.custodian) || Boolean(params.qualifiedPerson),
  };
}

/**
 * =============================================================================
 * P3-1 CLOSURE (2026-09-10) — A CLAIM ABOUT AN ARCHIVE MUST READ THE ARCHIVE.
 * =============================================================================
 * `status` had five fields hard-coded `true`: `reportArtifactIncluded`,
 * `certificationTemplateIncluded`, `originalLinkageIncluded`,
 * `caseMetadataIncluded` and `verificationInstructionsIncluded`. Two of those
 * describe entries the builder appends CONDITIONALLY —
 * `createVerificationPackage`'s `reportPdf` parameter is optional, and the
 * linkage and case blocks depend on inputs that can be absent.
 *
 * Today the single caller always supplies a report, so `true` happened to be
 * accurate. That is the least reassuring possible reason for a forensic
 * artifact to be correct: the file is called
 * `court-admissibility-checklist.json`, an external reviewer reads it as an
 * inventory of what they are holding, and the fields were asserting rather
 * than reporting. A future caller — an exchange variant, a redacted export, a
 * partial rebuild — would have made the archive lie about itself.
 *
 * The presence facts are now INPUTS, resolved by the caller from the same
 * values it uses to decide whether to append each entry. `buildArtifactBoundaries`
 * already took `reportIncluded` that way and was the model.
 *
 * The four that remain `true` are unconditional appends: hashes, signature,
 * public key, the checksum manifest and the manifest digest are written on
 * every path with no branch, and the custody split is performed for every
 * package. Those are structural properties of the builder, not of its inputs.
 */
export function buildCourtReadinessChecklist(params: {
  evidenceFiles: VerificationEvidenceFile[];
  hasTimestampToken: boolean;
  anchorIncluded: boolean;
  forensicCustodyCount: number;
  accessActivityCount: number;
  metadata: VerificationPackageMetadata;
  /** Whether the PDF report was actually appended to this archive. */
  reportIncluded: boolean;
  /** Whether a custodian-declaration template was appended. */
  certificationTemplateIncluded: boolean;
  /** Whether `original-linkage.json` was appended. */
  originalLinkageIncluded: boolean;
  /** Whether `case-metadata.json` was appended. */
  caseMetadataIncluded: boolean;
  certifications?: {
    custodian?: VerificationCertificationRecord | null;
    qualifiedPerson?: VerificationCertificationRecord | null;
  };
}): Record<string, unknown> {
  const reviewerEvidence = buildReviewerEvidenceMetadata(params.metadata);

  return {
    // UC-PROV-007 — the profile names what the packet is, never a legal status.
    packetProfile: "SUPPORTING_REVIEW_PACKET",
    status: {
      preservedOriginalIncluded: params.evidenceFiles.length > 0,
      // Unconditional appends — see the note above.
      hashMaterialIncluded: true,
      signatureMaterialIncluded: true,
      publicKeyIncluded: true,
      forensicCustodySeparated: true,
      accessActivitySeparated: true,
      auditAccessReportIncluded: true,
      packageChecksumManifestIncluded: true,
      packageManifestDigestIncluded: true,
      verificationInstructionsIncluded: true,
      systemProcessDeclarationIncluded: true,
      // Conditional appends — reported, not asserted.
      timestampIncluded: params.hasTimestampToken,
      anchorIncluded: params.anchorIncluded,
      reportArtifactIncluded: params.reportIncluded,
      certificationTemplateIncluded: params.certificationTemplateIncluded,
      originalLinkageIncluded: params.originalLinkageIncluded,
      caseMetadataIncluded: params.caseMetadataIncluded,
    },
    remainingHumanRequirements: [
      "Custodian declaration or qualified-person certification must be completed for court-facing use.",
      "Applicable business-record, electronic-process, notice, and jurisdiction-specific admissibility requirements must be assessed by counsel.",
      "The preserved original should remain available for deeper inspection, comparison, and evidentiary challenge.",
    ],
    context: {
      rawEvidenceType: reviewerEvidence.rawEvidenceType,
      rawEvidenceTypeSource: reviewerEvidence.rawEvidenceTypeSource,
      reviewerEvidenceType: reviewerEvidence.reviewerEvidenceType,
      evidenceStructure: reviewerEvidence.evidenceStructure,
      itemCount: reviewerEvidence.itemCount,
      contentCategories: reviewerEvidence.contentCategories,
      verificationStatus: params.metadata.verificationStatus ?? null,
      // Role-safe display: intake → "Secure Intake Link"; otherwise the
      // flow-aware label. Never the raw structure enum (MULTIPART_PACKAGE).
      captureMethod: resolvePackageCaptureMethodLabel(params.metadata),
      forensicCustodyEventCount: params.forensicCustodyCount,
      accessActivityEventCount: params.accessActivityCount,
      caseId: params.metadata.caseId ?? null,
      caseName: params.metadata.caseName ?? null,
      jurisdiction: params.metadata.jurisdiction ?? null,
      retentionPolicy: params.metadata.retentionPolicy ?? null,
    },
  };
}

export function buildCustodianDeclarationTemplate(params: {
  evidenceId?: string;
  reportVersion?: number;
  metadata: VerificationPackageMetadata;
}): string {
  return `# PROOVRA Custodian Declaration Template

Use this template with counsel review before court-facing submission.

- Evidence ID: ${safeText(params.evidenceId, "Not included")}
- Report Version: ${
    typeof params.reportVersion === "number" ? String(params.reportVersion) : "Not included"
  }
- Evidence Title: ${safeText(params.metadata.title, "Not included")}
- Case ID: ${safeText(params.metadata.caseId, "Not included")}
- Jurisdiction: ${safeText(params.metadata.jurisdiction, "Not included")}

## Declarant

I, ________________________, declare under penalty of perjury that:

1. I am a records custodian or otherwise qualified person for the PROOVRA evidence record identified above.
2. The attached package was produced from the PROOVRA system in the regular course of the system's operation.
3. The preserved original evidence item(s), cryptographic hash material, signature record, timestamping records, and custody-event records were maintained by the system as part of its regular evidence-preservation workflow.
4. The included report artifact is a reviewer/court presentation summary derived from the preserved record and should be read together with the preserved original and technical materials.
5. The original evidence file(s) referenced in original-linkage.json are the same preserved item(s) used to compute the recorded integrity state reflected in this package.
6. The PROOVRA system is regularly used to preserve digital evidence and generate integrity records as part of a consistent and repeatable process.

Executed on: ________________________
Name: ________________________
Title/Role: ________________________
Signature: ________________________
`;
}

export function buildQualifiedPersonTemplate(params: {
  evidenceId?: string;
  reportVersion?: number;
}): string {
  return `# PROOVRA Qualified-Person Certification Template

Use this template where a jurisdiction or evidentiary posture requires a qualified-person certification for electronic process or system-generated integrity records.

- Evidence ID: ${safeText(params.evidenceId, "Not included")}
- Report Version: ${
    typeof params.reportVersion === "number" ? String(params.reportVersion) : "Not included"
  }

## Certification

I, ________________________, certify that:

1. I am qualified to describe the PROOVRA evidence-preservation and integrity-verification process.
2. The accompanying package contains the preserved original evidence item(s) or parts, the recorded fingerprint and hash materials, signature verification materials, custody-event records, and associated timestamp/anchoring materials where available.
3. The process used to generate these materials operates in a consistent and documented manner designed to preserve and verify the recorded integrity state of the evidence.
4. The attached report is a presentation artifact and does not replace the preserved originals or the underlying technical materials.
5. The cryptographic methods used, including hashing and digital signatures, are standard publicly verifiable mechanisms designed to support integrity verification.
6. The integrity materials in the verification package can be checked with standard tools; confirming that the signing keys are PROOVRA's requires comparing their fingerprints with those PROOVRA publishes for this record on Public Verify.

Executed on: ________________________
Name: ________________________
Title/Role: ________________________
Signature: ________________________
`;
}

export function buildSystemProcessDeclaration(params: {
  evidenceFiles: VerificationEvidenceFile[];
  metadata: VerificationPackageMetadata;
  /** COMBINE — read only to name a derived combined review video. */
  chain?: import("@proovra/shared").ProvenanceChain | null;
}): string {
  const reviewerEvidence = buildReviewerEvidenceMetadata(params.metadata);
  const combinedLine = combinedReviewVideoReadmeLine(params.chain ?? null);

  return `# PROOVRA System Process Declaration

This package documents a PROOVRA evidence record and the integrity-verification materials generated around it.

## Preserved originals

- Evidence items: ${packageUserItemCount(params.evidenceFiles, params.metadata.acquisitionMode)}
- Preserved original files (technical parts, including any system-generated capture record): ${params.evidenceFiles.length}
- Reviewer evidence type: ${safeText(reviewerEvidence.reviewerEvidenceType, "Not included")}
- Raw evidence type enum: ${safeText(reviewerEvidence.rawEvidenceType, "Not included")}
- Capture method: ${safeText(resolvePackageCaptureMethodLabel(params.metadata), "Not included")}
${combinedLine ? `\n## Derived review files\n\n${combinedLine}\n` : ""}
## Integrity process

1. The preserved original file(s) are stored and referenced as the source evidence.
2. SHA-256 values are recorded for the preserved file or package parts.
3. A canonical fingerprint record is generated to describe the evidence state and package structure.
4. The fingerprint-derived material is digitally signed.
5. Timestamp and anchoring records are attached where available.
6. System custody events are recorded separately from later access activity.
7. Reviewer-facing artifacts such as reports or previews are generated from, and linked back to, the preserved record.
8. The verification package includes package-checksums.json and package-manifest.sig so reviewers can detect package artifact changes after export.

## Timestamping and anchoring availability

Timestamping may not be present in all records depending on external provider availability. In such cases, integrity verification relies on recorded hashes, digital signatures, preserved original files, and custody-chain continuity.

Anchoring may also be pending, unavailable, or completed after initial report generation depending on external network and calendar availability.

## Review posture

This declaration describes the process and artifact boundaries. It does not independently determine legal admissibility, authenticity disputes, authorship, or factual truth.
`;
}

/**
 * Worker error thrown when the canonical package-eligibility gate
 * refuses package generation. Caller MUST NOT emit success metrics,
 * write download-ready state, or persist package artifacts when this
 * error is thrown.
 */
/** PRO-W1C-01 — technical-metadata files withheld whole from the external profile. */
const EXTERNAL_WITHHELD_TECHNICAL_FILES: ReadonlySet<string> = new Set([
  "technical-metadata/intake-delivery.json",
  "technical-metadata/capture-environment.json",
  "technical-metadata/exif-details.json",
  "technical-metadata/device-enrichment.json",
]);

export class PackageGateDeniedError extends Error {
  readonly code: "PACKAGE_GATE_DENIED";
  readonly outcome: string;
  readonly reason: string;
  readonly label: string;
  constructor(outcome: string, reason: string, label: string) {
    super(`Package generation denied: ${outcome}`);
    this.name = "PackageGateDeniedError";
    this.code = "PACKAGE_GATE_DENIED";
    this.outcome = outcome;
    this.reason = reason;
    this.label = label;
  }
}

export async function createVerificationPackage(data: {
  /**
   * Optional team id — required when `evidenceId` is also provided so
   * the fail-closed package-eligibility gate can run. When either is
   * absent the function STILL runs the gate but with a denial
   * outcome of GOVERNANCE_STATE_UNAVAILABLE. The gate decides; this
   * field is informational.
   */
  teamId?: string;
  /**
   * Phase 2 canonical workspace scope inputs. `isPersonalTeam=true`
   * means the attached Team row is a personal-account workspace
   * (Team.isPersonal=true); the legacy "teamId truthy = team_governed"
   * inference does NOT distinguish this. When null/undefined the
   * package conservatively treats the workspace as personal — that is
   * the safer wording.
   */
  isPersonalTeam?: boolean | null;
  /**
   * Human-readable workspace label captured at package generation
   * time. Surfaced verbatim in package-mode.json so reviewers
   * can read the workspace name without consulting the live API.
   */
  workspaceLabelAtPackageTime?: string | null;
  /**
   * Phase 3 — canonical evidence materials snapshot sealed at
   * verification-package generation time (outputType =
   * VERIFICATION_PACKAGE_SNAPSHOT). When provided, the package
   * emits `canonical-record.json` carrying the full canonical
   * bundle so reviewers can read a single self-describing
   * snapshot of every lifecycle material. Optional for backward
   * compatibility — old callers still produce valid packages.
   */
  canonicalMaterials?: CanonicalEvidenceMaterials | null;
  evidenceBuffer?: Buffer;
  evidenceFiles?: VerificationEvidenceFile[];
  fingerprint: string;
  signature: string;
  timestampToken: string | null;
  publicKey: string;
  custody: unknown;
  evidenceId?: string;
  trustDecision: ReportTrustDecision;
  reportVersion?: number;
  signingKeyId?: string;
  signingKeyVersion?: number;
  anchor?: AnchorPayload | null;
  anchorMode?: string | null;
  anchorProvider?: string | null;
  certifications?: {
    custodian?: VerificationCertificationRecord | null;
    qualifiedPerson?: VerificationCertificationRecord | null;
  };
  reportPdf?: Buffer | null;
  reportFileName?: string | null;
  /** The report's own PDF signature, as its row records it. */
  reportPdfSignature?: { status: string | null; signerKeyId: string | null } | null;
  /**
   * FORMAT 5 SEAL INPUTS (2026-09-29). When present, the package is sealed:
   * `package-seal.json` binds the checksum index — and through it every entry,
   * including the embedded report — under one Ed25519 signature. Required for
   * every package the report pipeline publishes; optional only so legacy
   * callers and fixtures keep building the format-4 layout.
   */
  seal?: {
    reportSha256: string;
    reportIssuedAtUtc: string;
    packageAssembledAtUtc: string;
    assembly: "WITH_REPORT_ISSUE" | "AFTER_REPORT_ISSUE";
    custodyThroughSequence: number | null;
    proofMaterialsObservedAtUtc: string;
    fileSha256: string | null;
    fingerprintHash: string | null;
  } | null;
  metadata?: VerificationPackageMetadata;
  /**
   * Hotfix — OTS proof material for inclusion in the package zip. When
   * present, the package emits `opentimestamps-proof.ots` (binary, the
   * raw OTS file written by the OpenTimestamps client) alongside an
   * `opentimestamps.json` companion that names the canonical OTS state
   * frozen at package generation time.
   *
   * Honest semantics:
   *   - `otsProofBase64 === null` → NO file is emitted. The user gets
   *     the same package shape as before. The `opentimestamps.json`
   *     companion is still emitted when any OTS state exists, so the
   *     status (DISABLED / PENDING / FAILED with no proof) is auditable
   *     from inside the package without fabricating a proof file.
   *   - `otsStatus === "DISABLED"` → no `.ots` file, no companion. The
   *     package shape is unchanged from pre-hotfix builds.
   *   - Every other state: the companion records the canonical state
   *     (decideOtsPackageArtifact); the `.ots` file is the stored proof,
   *     included when it commits to this package's fingerprint digest.
   */
  ots?: {
    status: string | null;
    proofBase64: string | null;
    hash: string | null;
    calendar: string | null;
    bitcoinTxid: string | null;
    anchoredAtUtc: string | null;
    upgradedAtUtc: string | null;
    failureReason: string | null;
    /** When the digest was submitted (first OTS custody event), when known. */
    submittedAtUtc?: string | null;
    /** The digest the record says the proof commits to (not used: the package recomputes it). */
    fingerprintHash?: string | null;
    /** The independent Bitcoin-chain check of the stored proof. */
    chain?: OtsChainRecord | null;
    otsClient?: string | null;
  } | null;
  /**
   * Phase 31.9 — OPTIONAL advisory intelligence manifests. When
   * `intelligence` is undefined / null / empty, the package shape is
   * UNCHANGED from prior generations — downstream tooling still
   * receives exactly the same files it received before this phase.
   * When intelligence is supplied, up to 5 bounded advisory JSON
   * files are emitted into the `intelligence/` subdirectory:
   *   - media_intelligence.json
   *   - derived_assets_manifest.json
   *   - ocr_transcript_manifest.json
   *   - graph_relationships.json
   *   - timeline_manifest.json
   *
   * Each manifest is OPTIONAL — only emitted when the corresponding
   * input array is non-empty. Manifests are advisory only and
   * carry inline disclaimers; downstream tooling MUST NOT depend
   * on any of them.
   */
  intelligence?: import("./verification-package-intelligence.js").IntelligencePackageInput | null;
  /**
   * Phase 1B Closure — bounded ProvenanceChain projection. When supplied,
   * the builder emits `provenance/chain.json` so downstream tooling sees the
   * device → attestation → signature → server-countersign chain. Always
   * additive — downstream tooling works without it; null skips the file.
   * NEVER carries raw assertion bytes or device public keys in plaintext —
   * only the bounded projection (hashes + fingerprints + bounded labels).
   */
  provenanceChain?: import("@proovra/shared").ProvenanceChain | null;
  /**
   * UC-OUT-001 — was the record PUBLISHED for public verification when this
   * package was assembled? The README's seal check (2c) and key check (6)
   * compare with Public Verify, which answers only for a published record.
   * Absent = not stated (legacy callers); the README then says it depends on
   * publication.
   */
  publicVerification?: { publishedAtIssuance: boolean } | null;
  /**
   * THE package identity (2026-10-07), minted by the caller BEFORE this
   * function builds any child document; it becomes the package row's id.
   * Required for every sealed package.
   */
  packageId?: string | null;
  /** One generator, two projections (@proovra/shared disclosure-profile). */
  disclosureProfile?: DisclosureProfile;
  /** The previous report version's package, which this one supersedes. */
  supersedesPackage?: { packageId: string; reportVersion: number } | null;
  /**
   * F-14 (independent forward audit) — the record's location disclosure
   * (CONTENT_PREVIEW + showRecordedLocation), read when the package is
   * assembled. An EXTERNAL_DISCLOSURE package withholds the recorded location
   * unless it is true. FULL_FORENSIC (authorized custodians: its signed
   * fingerprint.json commits to the fix) is unaffected. Absent = withheld.
   */
  recordedLocationDisclosed?: boolean;
  /**
   * F-14 closure — the record's own sealed latitude / longitude. When the
   * location is not disclosed, an EXTERNAL_DISCLOSURE package withholds any
   * value matching them wherever it appears (any key, any text entry), not
   * only under the location keys the projection names.
   */
  recordedCoordinates?: ReadonlyArray<number>;
  /** EXTERNAL_DISCLOSURE: the FULL_FORENSIC package built in the same run. */
  sourceFullPackageId?: string | null;
  /** The Public Verify page that publishes this package's identity and seal key. */
  packageVerificationUrl?: string | null;
  /** The record's canonical verification page (the report's QR target). */
  recordVerificationUrl?: string | null;
  /** timestamp-validation.json (@proovra/shared buildTimestampValidationRecord). */
  timestampValidation?: TimestampValidationRecord | null;
}): Promise<{
  staged: StagedPackage;
  artifactPresence: VerificationPackageArtifactPresence;
  /** Present when the package was sealed (format 5). */
  seal: PackageSealResult | null;
}> {
  // THE SIGNING BOUNDARY for the verification package.
  //
  // Every package this function returns carries a signed manifest —
  // `buildSignedManifest` -> `signPackageManifestDigest`, which reads the
  // PACKAGE_SIGNING_KEY_ID / SIGNING_KEY_ID pair. Those two are synchronous
  // and deep in the builder, so the check is made HERE, at the async entry
  // that every caller reaches and before any work is done: refusing after the
  // archive is assembled would only waste the work it took to get there.
  //
  // Read from the database on every call, deliberately. A package job queued
  // before a revocation and executed after it must observe the revocation, and
  // a process-lifetime cache is exactly how that guarantee is lost.
  await assertWorkerSignerUsable("verification_package");

  await _emitPackagePipelineSpans(data.evidenceId ?? "");
  // -------------------------------------------------------------------------
  // Package mode selection.
  //
  // Phase 32.6.6 — personal BASIC mode + team GOVERNED mode.
  //
  //   PERSONAL BASIC: evidence with no team context (teamId is null /
  //     missing). No team governance POLICY to consult — but the
  //     package-eligibility gate still runs (ET-PKG-08: lifecycle, pending
  //     destruction and immutable drift are not team concepts). The package still requires
  //     `evidenceId` so it can anchor a real record. The archive
  //     includes the same forensic primitives (manifest, evidence,
  //     custody, signatures, TSA, OTS, downstream tooling) but the
  //     workspace policy / governance-audit sections are absent, and
  //     a `package-mode.json` notice declares the personal-basic
  //     mode for downstream consumers.
  //
  //   TEAM GOVERNED: evidence with a teamId. The package-eligibility
  //     gate runs as before (legal hold / destruction review /
  //     workspace policy / etc.). Denial still surfaces as
  //     PackageGateDeniedError; no governance enforcement weakened.
  //
  // Both modes still require `evidenceId` — without it we cannot
  // anchor or attest the package to a real record.
  // -------------------------------------------------------------------------
  if (!data.evidenceId) {
    throw new PackageGateDeniedError(
      "GOVERNANCE_STATE_UNAVAILABLE",
      "evidence_id_missing",
      "evidenceId is required for package generation",
    );
  }

  const packageMode: "personal_basic" | "team_governed" =
    data.teamId && data.isPersonalTeam === false
      ? "team_governed"
      : "personal_basic";

  // ET-PKG-08 — THE eligibility gate runs for EVERY package. It was run only
  // for team_governed packages, so a Personal record — and any record whose
  // workspace row was not loaded (isPersonalTeam null) — skipped the
  // lifecycle, pending-destruction and immutable-drift checks, none of which
  // is a team concept. A workspace whose kind could not be resolved is denied
  // (fail closed); a legacy Personal record with no workspace row is gated by
  // its own row. Plan/product limits are still enforced separately by
  // `assertWorkspaceAllowsVerificationPackageArtifact` after the build.
  if (data.teamId && data.isPersonalTeam !== true && data.isPersonalTeam !== false) {
    throw new PackageGateDeniedError(
      "GOVERNANCE_STATE_UNAVAILABLE",
      "workspace_kind_unresolved",
      "Package generation is paused: the record's workspace could not be resolved.",
    );
  }
  {
    const { assertPackageEligibleOrDeny } = await import(
      "./governance/package-eligibility-gate.js"
    );
    const gateDecision = await assertPackageEligibleOrDeny({
      teamId: (data.teamId as string | null | undefined) ?? null,
      evidenceId: data.evidenceId,
      triggerSource: "createVerificationPackage",
    });
    if (!gateDecision.allowed) {
      throw new PackageGateDeniedError(
        gateDecision.outcome,
        gateDecision.reason,
        gateDecision.label,
      );
    }
  }

  // STREAMING OUTPUT SINK (UC-3 streaming closure): the archive is piped through a
  // hashing/byte-counting meter into a PRIVATE TEMP FILE — never accumulated as one
  // in-RAM Buffer. On completion we know the EXACT byte size + incremental SHA-256,
  // which the caller measures BEFORE the canonical allowance gate.
  const tempDir = await mkdtemp(join(tmpdir(), "proovra-vpkg-"));
  const tempPath = join(tempDir, "package.zip");

  return new Promise((resolve, reject) => {
    const archive = archiver("zip", { zlib: { level: 9 } });
    const meter = new HashingMeter();
    const out = createWriteStream(tempPath);
    const packageEntries: PackageEntry[] = [];
    let reportEntryPath: string | null = null;
    let sealResult: PackageSealResult | null = null;
    const artifactPresence: VerificationPackageArtifactPresence = {
      manifestPresent: false,
      signedManifestPresent: false,
      checksumIndexPresent: false,
      auditExportIncluded: false,
      custodyExportIncluded: false,
      accessExportIncluded: false,
    };

    let settled = false;

    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      // Fail closed: no half-written temp file survives a generation failure.
      void cleanupStagedTemp({ tempDir });
      reject(error instanceof Error ? error : new Error(String(error)));
    };

    const succeed = () => {
      if (settled) return;
      settled = true;
      void (async () => {
        try {
          const { size } = await stat(tempPath);
          const digest = meter.hash.digest();
          if (meter.bytes !== size) {
            // The digest describes the bytes that passed the meter; the file
            // on disk must be exactly those bytes, or the digest describes
            // nothing that will be published.
            await cleanupStagedTemp({ tempDir });
            reject(new Error("PACKAGE_TEMP_FILE_SIZE_MISMATCH"));
            return;
          }
          resolve({
            staged: {
              tempPath,
              tempDir,
              sizeBytes: size,
              sha256Hex: digest.toString("hex"),
              sha256Base64: digest.toString("base64"),
            },
            artifactPresence,
            seal: sealResult,
          });
        } catch (e) {
          reject(e instanceof Error ? e : new Error(String(e)));
        }
      })();
    };

    // out 'finish' is the authoritative completion signal — it fires only once the
    // whole archive has flowed through the meter and been flushed to disk.
    out.on("finish", succeed);
    out.on("error", fail);
    meter.on("error", fail);
    archive.on("error", fail);
    archive.on("warning", (warning) => {
      const code = (warning as Error & { code?: string }).code;
      if (code === "ENOENT") {
        console.warn("[ZIP] Non-fatal archiver warning:", warning);
        return;
      }
      fail(warning);
    });

    archive.pipe(meter).pipe(out);
    void (async () => {
  try {
    // THE DISCLOSURE PROJECTION (2026-10-07). Every entry passes through
    // appendEntry: FULL_FORENSIC appends it unchanged; EXTERNAL_DISCLOSURE
    // withholds what the profile withholds (recording its digest) and
    // projects JSON through the shared field policy, recording each action
    // for disclosure-manifest.json. Signed and commitment-bearing documents
    // are never projected.
    const profile: DisclosureProfile = data.disclosureProfile ?? "FULL_FORENSIC";
    const packageId = data.packageId ?? null;
    if (data.seal && !packageId) throw new Error("PACKAGE_ID_REQUIRED");
    const disclosureRecords: DisclosureRecord[] = [];
    const withheldFiles: Array<{ file: string; sha256: string | null; reason: DisclosureReason }> = [];
    // REPORT-002 — only documents whose exact bytes are signed stay as built.
    // package-manifest.json is projected BEFORE it is signed (below); every
    // other document is built for this package and goes through the policy.
    const NEVER_PROJECTED = new Set(["fingerprint.json", "package-manifest.json", "package-manifest.sig"]);
    const NEVER_PROJECTED_TEXT = new Set(["signature.txt"]);
    // Set once the record's values are read, before any entry is projected.
    let externalValues: string[] = [];
    const projectionOptions = () => ({
      recordedLocationDisclosed: data.recordedLocationDisclosed === true,
      recordedCoordinates: data.recordedCoordinates,
      recordValues: externalValues,
    });
    const appendEntry = (name: string, buffer: Buffer, contentType?: string) => {
      if (profile === "EXTERNAL_DISCLOSURE") {
        if (name === "fingerprint.json") {
          withheldFiles.push({ file: name, sha256: sha256Hex(buffer), reason: "SIGNED_CONTAINS_INFRASTRUCTURE" });
          return;
        }
        // F-14 (independent forward audit) — the map is always the precise
        // location; capture-context.json IS the recorded location, withheld
        // unless the owner disclosed it (the report's and Public Verify's rule).
        // PRO-W1C-01 (RG-18) — advisory files whose fields identify a person or
        // device (the intake recipient's masked contact + its stable hash, the
        // submitter's browser / OS / timezone / locale / network, camera make,
        // model, lens and unique image id) leave the external profile WHOLE-FILE
        // withheld, digest kept, as fingerprint.json is.
        if (EXTERNAL_WITHHELD_TECHNICAL_FILES.has(name)) {
          withheldFiles.push({
            file: name,
            sha256: sha256Hex(buffer),
            reason: name === "technical-metadata/intake-delivery.json" ? "DIRECT_IDENTIFIER" : "NETWORK_OR_DEVICE_IDENTIFIER",
          });
          return;
        }
        if (name === "map-preview.png" || (EXTERNAL_LOCATION_FILES.has(name) && data.recordedLocationDisclosed !== true)) {
          withheldFiles.push({ file: name, sha256: sha256Hex(buffer), reason: "PRECISE_LOCATION" });
          return;
        }
        if (contentType === "application/json" && !NEVER_PROJECTED.has(name)) {
          const projected = projectJsonForDisclosure(profile, name, JSON.parse(buffer.toString("utf8")), projectionOptions());
          disclosureRecords.push(...projected.records);
          appendPackageEntry(archive, packageEntries, name, jsonBuffer(projected.value), contentType);
          return;
        }
        // Text documents (README, Markdown templates, verification notes) are
        // projected by value with the same policy; signatures and keys are
        // material, never text to redact.
        if ((contentType === "text/plain" || contentType === "text/markdown") && !NEVER_PROJECTED_TEXT.has(name) && !/\.(pem|sig)$/.test(name)) {
          const projected = projectTextForDisclosure(profile, name, buffer.toString("utf8"), projectionOptions());
          disclosureRecords.push(...projected.records);
          appendPackageEntry(archive, packageEntries, name, Buffer.from(projected.value, "utf8"), contentType);
          return;
        }
      }
      appendPackageEntry(archive, packageEntries, name, buffer, contentType);
    };

    const evidenceFiles = selectPackageEvidenceFiles(data);

    if (evidenceFiles.length === 0) {
      fail(new Error("Verification package requires at least one evidence file"));
      return;
    }

    /*
     * REPORT-002 — what describes the record stops here for an outsider, so no
     * builder below can print it. The values are also kept to withhold them by
     * value in every entry: they can reach a document by other routes, such as a
     * custody payload or a canonical snapshot.
     */
    const sourceMetadata = data.metadata ?? {};
    if (profile === "EXTERNAL_DISCLOSURE") {
      externalValues = externalRecordValues([
        data.evidenceId,
        data.workspaceLabelAtPackageTime,
        data.reportFileName,
        sourceMetadata.title,
        sourceMetadata.caseName,
        sourceMetadata.matterNumber,
        sourceMetadata.clientName,
        sourceMetadata.caseId,
        ...evidenceFiles.flatMap((file) => [file.name, file.originalFileName, file.sourceLabel, file.checklistStepLabel]),
      ]);
    }
    const metadata: VerificationPackageMetadata =
      profile === "EXTERNAL_DISCLOSURE"
        ? { ...sourceMetadata, title: null, caseName: null, matterNumber: null, clientName: null, caseId: null }
        : sourceMetadata;
    const captureContextData = buildCaptureContext(
      metadata,
      data.evidenceId ?? null
    );
    const captureContextMapPreview = await buildCaptureContextMapPreview(
      metadata
    );
    const evidenceFilesWithFinalName = evidenceFiles.map((file, index) => {
      const fileOrder = index + 1;
      const totalParts = evidenceFiles.length;
      // Withheld in this profile, so the name is only a position to refer to.
      if (profile === "EXTERNAL_DISCLOSURE") {
        const finalName = `item-${fileOrder}`;
        return { ...file, name: finalName, originalFileName: null, sourceLabel: null, checklistStepLabel: null, finalName };
      }
      const finalName = buildEvidencePackageFileName({
        evidenceTitle: metadata.title ?? null,
        originalFileName: file.originalFileName ?? file.name,
        evidenceType: metadata.rawEvidenceType ?? null,
        mimeType: file.mimeType ?? null,
        captureMethod: metadata.captureMethod ?? null,
        capturedAtUtc: metadata.capturedAtUtc ?? null,
        uploadedAtUtc: metadata.uploadedAtUtc ?? null,
        partIndex: file.partIndex ?? null,
        totalParts,
        fileOrder,
      });

      return {
        ...file,
        finalName,
      };
    });

    /*
     * ONE ANCHORING STATE (2026-10-13). The proof is resolved against THIS
     * package's fingerprint digest; the manifest, anchor.json,
     * opentimestamps.json, the integrity summary and the README all state it.
     */
    const otsDecision: OtsPackageArtifactDecision | null = data.ots
      ? decideOtsPackageArtifact({
          ...data.ots,
          fingerprintHash: sha256Hex(Buffer.from(data.fingerprint, "utf8")),
        })
      : null;
    // German guide only. Preserve the canonical companion and English guide.
    const germanOts = presentOtsAnchoring(otsDecision?.anchoring ?? { state: "NOT_REQUESTED" }, "de");
    const otsCompanion: OtsPackageArtifactCompanion | null = otsDecision?.companion ?? null;
    // The matrix states the anchoring of THIS resolution — the proof the
    // package ships — like the manifest, anchor.json and opentimestamps.json.
    // No OTS material is NOT_REQUESTED here exactly as in the manifest.
    const packageTrustDecision = withShippedAnchoring(
      data.trustDecision,
      otsDecision?.anchoring ?? { state: "NOT_REQUESTED", anchoredAtUtc: null },
    );
    const anchorSemantics = deriveAnchorSemantics({
      transactionId: otsDecision?.anchoring.state === "ANCHORED" ? otsDecision.anchoring.bitcoinTxid : null,
      otsState: otsDecision?.anchoring.state ?? "NOT_REQUESTED",
      otsVerification: otsDecision?.anchoring.verification ?? null,
    });
    const anchorMode: AnchorMode = anchorSemantics.anchorMode;
    const anchorIncluded = Boolean(data.anchor);
    // AUD-48 (2026-10-20) — the package is a snapshot too: an outage when it is
    // assembled is stated as of issue, never "temporarily unavailable".
    const anchorStatusLabel = otsVerificationLabelFor(anchorSemantics.otsVerification);
    const hasTimestampToken = Boolean(data.timestampToken);
    const certificationSummary = buildCertificationSummary({
      custodian: data.certifications?.custodian ?? null,
      qualifiedPerson: data.certifications?.qualifiedPerson ?? null,
    });
    const custodySplit = splitCustodyEvents(data.custody);
    const custodyArray = Array.isArray(data.custody)
      ? (data.custody as CustodyEventRecord[])
      : [];

    if (profile === "EXTERNAL_DISCLOSURE") {
      // The original content is withheld; each file's digest is the
      // commitment a recipient checks a separately received file against.
      for (const file of evidenceFilesWithFinalName) {
        withheldFiles.push({
          file: evidenceFilesWithFinalName.length === 1 ? file.finalName : `evidence-parts/${file.finalName}`,
          sha256: file.sha256 ?? null,
          reason: "ORIGINAL_CONTENT",
        });
      }
      if (evidenceFilesWithFinalName.length > 1) {
        appendEntry(
          "evidence-manifest.json",
          jsonBuffer(buildEvidenceManifest(evidenceFilesWithFinalName, metadata.acquisitionMode ?? null)),
          "application/json"
        );
      }
    } else if (evidenceFilesWithFinalName.length === 1) {
      const file = evidenceFilesWithFinalName[0];
      await appendEvidencePart(archive, packageEntries, file.finalName, file);
    } else {
      for (const file of evidenceFilesWithFinalName) {
        await appendEvidencePart(archive, packageEntries, `evidence-parts/${file.finalName}`, file);
      }

      appendEntry(
        "evidence-manifest.json",
        jsonBuffer(buildEvidenceManifest(evidenceFilesWithFinalName, metadata.acquisitionMode ?? null)),
        "application/json"
      );
    }

    appendEntry(
        "fingerprint.json",
      textBuffer(data.fingerprint),
      "application/json"
    );

    appendEntry(
        "signature.txt",
      textBuffer(data.signature),
      "text/plain"
    );

    if (data.timestampToken) {
      appendEntry(
        "timestamp.tsr",
        Buffer.from(data.timestampToken, "base64"),
        "application/octet-stream"
      );
    }

    // Hotfix — OTS proof artifact emission. Honest semantics:
    //   * Emit `opentimestamps-proof.ots` ONLY when the proof bytes
    //     actually exist on the evidence record. Never fabricated.
    //   * Emit `opentimestamps.json` whenever any OTS state exists
    //     (status / hash / failureReason / DISABLED / etc.) so the
    //     canonical OTS state is auditable from inside the package
    //     even when the proof file is absent (DISABLED / probe-failed).
    //   * `ANCHORED` without a valid txid degrades to `PENDING` in the
    //     companion. The package never overclaims anchoring.
    if (otsDecision?.proofBytes) {
      appendEntry("opentimestamps-proof.ots", otsDecision.proofBytes, "application/octet-stream");
    }
    if (otsCompanion) {
      appendEntry("opentimestamps.json", jsonBuffer(otsCompanion), "application/json");
    }

    appendEntry(
        "public-key.pem",
      textBuffer(data.publicKey),
      "application/x-pem-file"
    );

    appendEntry(
        "custody.json",
      jsonBuffer(data.custody),
      "application/json"
    );
    artifactPresence.custodyExportIncluded = true;

    appendEntry(
        "forensic-custody.json",
      jsonBuffer(custodySplit.forensic),
      "application/json"
    );

    appendEntry(
        "access-activity.json",
      jsonBuffer(custodySplit.access),
      "application/json"
    );
    artifactPresence.accessExportIncluded = true;

    if (data.anchor) {
      appendEntry(
        "anchor.json",
        jsonBuffer({
          ...data.anchor,
          status: anchorMode,
          statusLabel: anchorStatusLabel,
          otsState: anchorSemantics.otsState,
          otsVerification: anchorSemantics.otsVerification,
          // Only for a proof that resolves to ANCHORED, and only as the
          // executed proof path derives it.
          transactionId: anchorSemantics.transactionId,
          anchoredAtUtc: otsCompanion?.anchoredRecordedAtUtc ?? null,
          anchoredAtUtcMeaning: "When PROOVRA recorded the attestation; not a Bitcoin block time.",
          chainVerification: otsCompanion?.chainVerification ?? null,
          // The digest the OpenTimestamps proof commits to — and what anchorHash is NOT.
          otsProofCommitsTo: {
            digest: data.anchor.fingerprintHash,
            file: "fingerprint.json",
            check: "sha256sum fingerprint.json",
          },
          anchorHashDescription:
            "A PROOVRA composite of evidenceId, reportVersion, fileSha256, fingerprintHash and lastEventHash. The OpenTimestamps proof does not commit to it; it commits to otsProofCommitsTo.digest.",
        }),
        "application/json"
      );
    }

    const packageManifest = buildPackageManifest({
      packageId,
      disclosureProfile: profile,
      supersedesPackage: data.supersedesPackage ?? null,
      sourceFullPackageId: data.sourceFullPackageId ?? null,
      evidenceFileSha256: data.seal?.fileSha256 ?? null,
      packageVerificationUrl: data.packageVerificationUrl ?? null,
      recordVerificationUrl: data.recordVerificationUrl ?? null,
      evidenceId: data.evidenceId,
      reportVersion: data.reportVersion,
      signingKeyId: data.signingKeyId,
      signingKeyVersion: data.signingKeyVersion,
      evidenceFiles: evidenceFilesWithFinalName,
      anchorIncluded,
      anchorMode,
      anchorStatusLabel,
      anchorProvider: data.anchorProvider,
      anchor: data.anchor ?? null,
      otsState: anchorSemantics.otsState,
      otsVerification: anchorSemantics.otsVerification,
      transactionId: anchorSemantics.transactionId,
      hasTimestampToken,
      hasActualCertifications: certificationSummary.hasActualCertifications,
      hasReportArtifact: Boolean(data.reportPdf) && profile === "FULL_FORENSIC",
      hasCaptureContext: Boolean(captureContextData),
      hasCaptureContextMapPreview: Boolean(captureContextMapPreview),
      metadata,
    });

    // Projected before it is signed, so the manifest signature covers what an
    // outsider receives. (The FULL_FORENSIC bytes are untouched.)
    const projectedManifest = projectJsonForDisclosure(profile, "package-manifest.json", packageManifest, projectionOptions());
    disclosureRecords.push(...projectedManifest.records);
    const packageManifestBuffer = jsonBuffer(projectedManifest.value);

    appendEntry(
        "package-manifest.json",
      packageManifestBuffer,
      "application/json"
    );
    artifactPresence.manifestPresent = true;

    // Phase 32.6.6 + Phase 2 — bounded `package-mode.json` notice.
    //
    // Legacy `mode` field (`personal_basic` | `team_governed`) is
    // retained verbatim for downstream tooling and historical
    // consumers. Phase 2 audit found the legacy derivation was
    // misleading: every record has a teamId because personal
    // workspaces are stored as `Team` rows with `isPersonal=true`,
    // so `teamId ? "team_governed" : "personal_basic"` mislabelled
    // every personal-account record as "team_governed".
    //
    // The Phase 2 canonical fields below carry the correct
    // workspace scope semantics derived through the shared
    // `deriveCanonicalWorkspaceScope()` helper:
    //   - workspaceScope: one of PERSONAL_ACCOUNT_WORKSPACE
    //     | TEAM_ACCOUNT_WORKSPACE
    //     | ORGANIZATION_WORKSPACE_RESERVED_OR_DISABLED
    //   - workspaceLabelAtPackageTime: the human label captured at
    //     build time, so reviewers can read it without
    //     consulting the live API.
    //   - isPersonalWorkspaceAtPackageTime: convenience boolean.
    //   - governanceMeaning: a neutral, plain-language description
    //     of what the scope means; the package never overclaims
    //     "team-governed = enterprise governance".
    //
    // The notice deliberately stays neutral: it never overclaims
    // authenticity, never asserts admissibility, never marks
    // personal packages as "less real" — the forensic primitives
    // (manifest, signatures, TSA, OTS, custody export) are
    // identical between scopes.
    const workspaceScope = deriveCanonicalWorkspaceScope({
      teamId: data.teamId ?? null,
      isPersonalTeam: data.isPersonalTeam ?? null,
    });
    const isPersonalWorkspaceAtPackageTime =
      workspaceScope === "PERSONAL_ACCOUNT_WORKSPACE";
    const governanceMeaning = describeCanonicalWorkspaceScope(workspaceScope);
    appendEntry(
        "package-mode.json",
      jsonBuffer({
        mode: packageMode,
        packageId,
        disclosureProfile: profile,
        notice:
          packageMode === "personal_basic"
            ? "No team governance context; personal package"
            : "Team-governed package; workspace governance policy applied at build time",
        evidenceId: data.evidenceId,
        teamId: data.teamId ?? null,
        reportVersion: data.reportVersion ?? null,
        generatedAtUtc: new Date().toISOString(),
        // Phase 2 canonical workspace scope fields (additive; legacy
        // `mode` above is preserved for downstream tooling).
        workspaceScope,
        workspaceLabelAtPackageTime:
          (data.workspaceLabelAtPackageTime ?? null) || null,
        isPersonalWorkspaceAtPackageTime,
        governanceMeaning,
      }),
      "application/json"
    );

    const signed = await buildSignedManifest({
      manifestBuffer: packageManifestBuffer,
      signingKeyId: data.signingKeyId ?? null,
      signingKeyVersion: data.signingKeyVersion ?? null,
    });

    appendEntry(
        "package-manifest-public-key.pem",
      textBuffer(signed.publicKeyPem),
      "application/x-pem-file"
    );

appendEntry(
        "package-manifest.sig",
  jsonBuffer(signed.manifest),
  "application/json"
);
    artifactPresence.signedManifestPresent = true;

    appendEntry(
        "package-manifest.verify.txt",
      textBuffer(
        `PROOVRA package manifest verification

Manifest file:
package-manifest.json

Expected SHA-256:
${sha256Hex(packageManifestBuffer)}

Verify with:
sha256sum package-manifest.json

The result must match the expected SHA-256 above and the manifestSha256 field in package-manifest.sig.
`
      ),
      "text/plain"
    );

    appendEntry("package-manifest.verify.de.txt", textBuffer(germanGuideReadingCopy("package-manifest.verify.txt", buildGermanManifestVerificationGuide(sha256Hex(packageManifestBuffer)))), "text/plain");

    appendEntry(
        "integrity-summary.json",
      jsonBuffer(
        buildIntegritySummary({
          evidenceFiles: evidenceFilesWithFinalName,
          hasTimestampToken,
          anchorIncluded,
          anchorMode,
          anchorStatusLabel,
        })
      ),
      "application/json"
    );

    appendEntry(
        "trust-decision.json",
      jsonBuffer(
        // THE per-signal verification matrix — the same rows for both
        // disclosure profiles (one call site builds both), no score, no
        // overall verdict. A package cannot attest to its own seal, and its
        // publication state can change after it was built.
        {
          ...buildVerificationMatrix({
            signals: packageTrustDecision.signals,
            identity: metadata.acquisitionIdentity ?? null,
            acquisitionMode: metadata.acquisitionMode ?? null,
            packageSeal: { kind: "SELF" },
            publication: { kind: "DOCUMENT" },
          }),
          reviewerAction: packageTrustDecision.reviewerAction,
        }
      ),
      "application/json"
    );

    // Phase 3 — canonical evidence materials snapshot.
    //
    // Emits the single self-describing JSON snapshot of every
    // canonical lifecycle material (evidence record, fingerprint,
    // part index, custody snapshot, identity snapshot, timestamp
    // state, storage state, OTS state with the honesty rule applied,
    // trust decision, media intelligence snapshot, legal boundary).
    //
    // Every material inside carries
    // `snapshotSemantics: "package-snapshot-only"` because the
    // bundle is built with outputType = VERIFICATION_PACKAGE_SNAPSHOT.
    //
    // The file is OPTIONAL for backward compatibility — packages
    // built before this version simply omit it; downstream tooling
    // continues to read every other artefact as before.
    if (data.canonicalMaterials) {
      appendEntry(
        "canonical-record.json",
        jsonBuffer({
          schema: "proovra.canonical-record/v1",
          generatedAtUtc: new Date().toISOString(),
          evidenceId: data.evidenceId ?? null,
          reportVersion: data.reportVersion ?? null,
          outputType: "VERIFICATION_PACKAGE_SNAPSHOT",
          notice:
            "Canonical evidence materials sealed at package generation. This file represents the package-snapshot only; for current live state see the Public Verify page.",
          legalBoundary:
            data.canonicalMaterials.legalBoundary.packageBoundary,
          materials: withPackageFingerprintSemantics(data.canonicalMaterials, packageManifest),
        }),
        "application/json"
      );
    }

    appendEntry(
        "original-linkage.json",
      jsonBuffer(buildOriginalLinkage(evidenceFilesWithFinalName, metadata)),
      "application/json"
    );

    appendEntry(
        "case-metadata.json",
      jsonBuffer(buildCaseMetadata(metadata, data.evidenceId ?? null)),
      "application/json"
    );

    if (captureContextData) {
      appendEntry(
        "capture-context.json",
        jsonBuffer(captureContextData),
        "application/json"
      );
    }

    if (captureContextMapPreview) {
      appendEntry(
        "map-preview.png",
        captureContextMapPreview,
        "image/png"
      );
    }

    appendEntry(
        "audit-access-report.json",
      jsonBuffer(
        buildAuditAccessReport({
          custody: custodyArray,
          forensic: custodySplit.forensic,
          access: custodySplit.access,
        })
      ),
      "application/json"
    );
    artifactPresence.auditExportIncluded = true;

    // The embedded local package-inspection materials were removed with the
    // discontinued local package-inspection tool. Reviewers confirm integrity
    // online via Public Verify, or independently with standard tooling against
    // the checksum + signed-manifest files.

    appendEntry(
        "duplicate-digests.json",
      jsonBuffer(buildDuplicateDigests(evidenceFilesWithFinalName)),
      "application/json"
    );

    appendEntry(
        "review-artifact-boundaries.json",
      jsonBuffer(
        buildArtifactBoundaries({
          evidenceFiles: evidenceFilesWithFinalName,
          reportIncluded: Boolean(data.reportPdf),
          // UC-DER-007 — the COUNT of the inventory, not the length of a
          // bounded list.
          derivedCount:
            (data.provenanceChain as { derivedArtifactsCompletedCount?: number } | null | undefined)
              ?.derivedArtifactsCompletedCount ??
            (data.provenanceChain?.derivedArtifacts ?? []).filter((d) => d.status === "COMPLETED").length,
        })
      ),
      "application/json"
    );

    appendEntry(
        "reviewer-readiness-checklist.json",
      jsonBuffer(
        buildCourtReadinessChecklist({
          evidenceFiles: evidenceFilesWithFinalName,
          hasTimestampToken,
          anchorIncluded,
          forensicCustodyCount: custodySplit.forensic.length,
          accessActivityCount: custodySplit.access.length,
          metadata,
          /*
           * P3-1 — the presence facts, from the same values that decide the
           * appends.
           *
           * `reportIncluded` is the one that could differ: the `reports/…pdf`
           * entry above is guarded by `if (data.reportPdf)`, and the parameter
           * is optional, so the checklist's old hard-coded `true` was a claim
           * the archive could contradict. It is the SAME expression
           * `buildArtifactBoundaries` is given three lines up, deliberately —
           * two files describing the same archive must not disagree.
           *
           * The other three are appended unconditionally on every path, and
           * they are stated here rather than inside the builder so that
           * removing or guarding one of those appends forces this line to
           * change with it.
           */
          reportIncluded: Boolean(data.reportPdf),
          certificationTemplateIncluded: true,
          originalLinkageIncluded: true,
          caseMetadataIncluded: true,
          certifications: data.certifications,
        })
      ),
      "application/json"
    );

    appendEntry(
        "README.txt",
      textBuffer(
        buildReadme({
          evidenceFiles,
          anchorMode,
          anchorStatusLabel,
          anchorIncluded,
          anchorProvider: data.anchorProvider,
          evidenceId: data.evidenceId,
          reportVersion: data.reportVersion,
          signingKeyId: data.signingKeyId,
          signingKeyVersion: data.signingKeyVersion,
          hasReportArtifact: Boolean(data.reportPdf),
          hasTimestampToken,
          timestampSignal: packageTrustDecision.signals.find((s) => s.key === "trusted_timestamp") ?? null,
          ots: otsCompanion,
          metadata,
          chronology: data.seal
            ? {
                reportIssuedAtUtc: data.seal.reportIssuedAtUtc,
                packageAssembledAtUtc: data.seal.packageAssembledAtUtc,
                proofMaterialsObservedAtUtc: data.seal.proofMaterialsObservedAtUtc,
                assembly: data.seal.assembly,
              }
            : null,
          publicVerificationPublished: data.publicVerification?.publishedAtIssuance ?? null,
          packageId,
          disclosureProfile: profile,
          supersedesPackage: data.supersedesPackage ?? null,
          sourceFullPackageId: data.sourceFullPackageId ?? null,
          packageVerificationUrl: data.packageVerificationUrl ?? null,
          recordVerificationUrl: data.recordVerificationUrl ?? null,
          evidenceFileSha256: data.seal?.fileSha256 ?? null,
          timestampStateLabel: data.timestampValidation?.statusLabel ?? null,
          hasTimestampValidationRecord: Boolean(data.timestampValidation),
          fingerprintHash: data.seal?.fingerprintHash ?? null,
          singleEvidenceEntryName:
            evidenceFilesWithFinalName.length === 1 ? evidenceFilesWithFinalName[0]!.finalName : null,
        })
      ),
      "text/plain"
    );

    appendEntry(
        "README.de.txt",
      textBuffer(
        germanGuideReadingCopy("README.txt", buildReadmeDe({
          evidenceFiles,
          anchorMode,
          anchorStatusLabel: germanOts.label,
          anchorIncluded,
          anchorProvider: data.anchorProvider,
          evidenceId: data.evidenceId,
          reportVersion: data.reportVersion,
          signingKeyId: data.signingKeyId,
          signingKeyVersion: data.signingKeyVersion,
          hasReportArtifact: Boolean(data.reportPdf),
          hasTimestampToken,
          timestampSignal: packageTrustDecision.signals.find((s) => s.key === "trusted_timestamp") ?? null,
          ots: otsCompanion ? { ...otsCompanion, label: germanOts.label, sentence: germanOts.sentence } : null,
          metadata,
          chronology: data.seal
            ? {
                reportIssuedAtUtc: data.seal.reportIssuedAtUtc,
                packageAssembledAtUtc: data.seal.packageAssembledAtUtc,
                proofMaterialsObservedAtUtc: data.seal.proofMaterialsObservedAtUtc,
                assembly: data.seal.assembly,
              }
            : null,
          publicVerificationPublished: data.publicVerification?.publishedAtIssuance ?? null,
          packageId,
          disclosureProfile: profile,
          supersedesPackage: data.supersedesPackage ?? null,
          sourceFullPackageId: data.sourceFullPackageId ?? null,
          packageVerificationUrl: data.packageVerificationUrl ?? null,
          recordVerificationUrl: data.recordVerificationUrl ?? null,
          evidenceFileSha256: data.seal?.fileSha256 ?? null,
          timestampStateLabel: data.timestampValidation?.statusLabel ?? null,
          hasTimestampValidationRecord: Boolean(data.timestampValidation),
          fingerprintHash: data.seal?.fingerprintHash ?? null,
          singleEvidenceEntryName:
            evidenceFilesWithFinalName.length === 1 ? evidenceFilesWithFinalName[0]!.finalName : null,
        })
      )),
      "text/plain"
    );

    appendEntry(
        "certifications/custodian-declaration-template.md",
      textBuffer(
        buildCustodianDeclarationTemplate({
          evidenceId: data.evidenceId,
          reportVersion: data.reportVersion,
          metadata,
        })
      ),
      "text/markdown"
    );

    appendEntry(
        "certifications/custodian-declaration-template.de.md",
      textBuffer(
        germanGuideReadingCopy("certifications/custodian-declaration-template.md", buildCustodianDeclarationTemplateDe({
          evidenceId: data.evidenceId,
          reportVersion: data.reportVersion,
          metadata,
        })
      )),
      "text/markdown"
    );

    appendEntry(
        "certifications/qualified-person-certification-template.md",
      textBuffer(
        buildQualifiedPersonTemplate({
          evidenceId: data.evidenceId,
          reportVersion: data.reportVersion,
        })
      ),
      "text/markdown"
    );

    appendEntry(
        "certifications/qualified-person-certification-template.de.md",
      textBuffer(
        germanGuideReadingCopy("certifications/qualified-person-certification-template.md", buildQualifiedPersonTemplateDe({
          evidenceId: data.evidenceId,
          reportVersion: data.reportVersion,
        })
      )),
      "text/markdown"
    );

    appendEntry(
        "certifications/system-process-declaration.md",
      textBuffer(
        buildSystemProcessDeclaration({
          evidenceFiles,
          metadata,
          chain: data.provenanceChain ?? null,
        })
      ),
      "text/markdown"
    );

    appendEntry(
        "certifications/system-process-declaration.de.md",
      textBuffer(
        germanGuideReadingCopy("certifications/system-process-declaration.md", buildSystemProcessDeclarationDe({
          evidenceFiles,
          metadata,
          chain: data.provenanceChain ?? null,
        })
      )),
      "text/markdown"
    );

    if (data.certifications?.custodian) {
      appendEntry(
        "certifications/custodian-record.json",
        jsonBuffer(data.certifications.custodian),
        "application/json"
      );
    }

    if (data.certifications?.qualifiedPerson) {
      appendEntry(
        "certifications/qualified-person-record.json",
        jsonBuffer(data.certifications.qualifiedPerson),
        "application/json"
      );
    }

    if (certificationSummary.hasActualCertifications) {
      appendEntry(
        "certifications/certification-summary.json",
        jsonBuffer(certificationSummary),
        "application/json"
      );
    }

    if (data.reportPdf && profile === "EXTERNAL_DISCLOSURE") {
      withheldFiles.push({ file: "reports/", sha256: sha256Hex(data.reportPdf), reason: "CONTAINS_DIRECT_IDENTIFIERS" });
    } else if (data.reportPdf) {
      reportEntryPath = `reports/${normalizeFileName(
        data.reportFileName ??
          `proovra-report-v${data.reportVersion ?? "latest"}.pdf`,
        "proovra-report.pdf"
      )}`;
      appendEntry(
        reportEntryPath,
        data.reportPdf,
        "application/pdf"
      );
    }

    // Phase 31.9 — emit OPTIONAL advisory intelligence manifests.
    // MUST be appended BEFORE the checksums index so each manifest's
    // SHA-256 is recorded in `package-checksums.json` alongside the
    // canonical artifacts. Downstream tooling ignores
    // these files; they're operator-facing only.
    {
      const { buildIntelligencePackageManifests } = await import(
        "./verification-package-intelligence.js"
      );
      const manifestEntries = buildIntelligencePackageManifests(
        data.intelligence ?? null,
      );
      for (const entry of manifestEntries) {
        appendEntry(
        entry.path,
          jsonBuffer(entry.json),
          "application/json"
        );
      }
    }

    // Enterprise Technical Metadata layer — emit the compact
    // technical-metadata/*.json files (media summary, EXIF summary when
    // applicable, capture environment). Appended BEFORE the checksums
    // index so each file's SHA-256 is recorded. Best-effort: a failure
    // returns no entries and package generation continues unchanged.
    if (data.evidenceId) {
      try {
        const [
          { buildTechnicalMetadataPackageFiles },
          { prisma },
        ] = await Promise.all([
          import("./verification-package-technical-metadata.js"),
          import("./db.js"),
        ]);
        const tmEntries = await buildTechnicalMetadataPackageFiles({
          prisma,
          teamId: data.teamId ?? null,
          evidenceId: data.evidenceId as string,
        });
        for (const entry of tmEntries) {
          appendEntry(
        entry.path,
            jsonBuffer(entry.json),
            "application/json"
          );
        }
      } catch {
        // additive only — never fail package generation on technical metadata
      }
    }

    // Phase 1B Closure — emit `provenance/chain.json` when a chain
    // projection was loaded. Appended BEFORE the checksums index so the
    // chain's SHA-256 is recorded in `package-checksums.json` alongside
    // the canonical artifacts. Downstream tooling treats this file as
    // additive: it surfaces the capture → device → attestation → signature
    // sub-chain, but its absence does NOT break verification of the
    // primary fingerprint signature.
    if (data.provenanceChain) {
      appendEntry(
        "provenance/chain.json",
        jsonBuffer(data.provenanceChain),
        "application/json",
      );
    }

    // UC-0 — the acquisition record (always) and the derivative lineage
    // manifest (when derivatives exist). Emitted before the checksums index so
    // both are covered by package-checksums.json and the signed manifest.
    appendEntry(
        "acquisition.json",
      jsonBuffer(
        buildPackageAcquisitionRecord({
          evidenceId: data.evidenceId ?? null,
          chain: data.provenanceChain ?? null,
          acquisitionMode: metadata.acquisitionMode ?? null,
          signedAtUtc: metadata.signedAtUtc ?? null,
          evidenceFiles: evidenceFilesWithFinalName,
          custody: Array.isArray(data.custody)
            ? (data.custody as Array<{ eventType?: unknown; payload?: unknown }>)
            : null,
        }),
      ),
      "application/json",
    );
    if ((data.provenanceChain?.derivedArtifacts ?? []).length > 0) {
      appendEntry(
        "derived/derived-manifest.json",
        jsonBuffer(
          buildDerivedManifest({
            evidenceId: data.evidenceId ?? null,
            chain: data.provenanceChain ?? null,
          }),
        ),
        "application/json",
      );
    }

    // Phase 4A Closure — emit OPTIONAL advisory trust + governance manifests.
    // Same emit-before-checksums contract as the intelligence block above so each
    // manifest's SHA-256 is recorded in `package-checksums.json` alongside the
    // canonical artifacts. The manifests are:
    //   * intelligence/trust-manifest.json
    //   * intelligence/governance-manifest.json
    //   * intelligence/methodology-manifest.json
    //   * intelligence/ai-disclosure-manifest.json
    //   * intelligence/subprocessor-manifest.json
    //
    // Wrapped in a try/catch — these manifests are advisory; a failure here must
    // NOT block package generation (downstream tooling works without them).
    // Skipped for personal-mode packages (no teamId) since governance + trust
    // articles are workspace-anchored; personal packages get nothing here.
    if (data.teamId) {
      try {
        const [{ buildTrustAndGovernanceManifests }, { prisma }] =
          await Promise.all([
            import("./verification-package-trust-and-governance.js"),
            import("./db.js"),
          ]);
        const tgEntries = await buildTrustAndGovernanceManifests({
          prisma,
          teamId: data.teamId as string,
        });
        for (const entry of tgEntries) {
          appendEntry(
        entry.path,
            jsonBuffer(entry.json),
            "application/json"
          );
        }
      } catch {
        // advisory only — never fail package generation on T+G manifest failure
      }
    }

    // Phase P3.1.1 — emit OPTIONAL detached custody attestations +
    // the signer registry snapshot. ADDITIVE only — existing files
    // are NOT modified. Default mode is best-effort: package
    // generation continues with a `degradedReason` recorded inside
    // `custody/attestations.json` if the attestation lookup is
    // unavailable. Strict mode (env
    // `VERIFICATION_PACKAGE_REQUIRE_CUSTODY_ATTESTATIONS=true`)
    // makes the collector throw `AttestationStrictModeFailureError`
    // when attestations would be degraded.
    //
    // The new files are appended BEFORE `package-checksums.json` so
    // their SHA-256 is recorded in the canonical checksums index.
    // We do NOT emit duplicate `.sha256` companions — the checksums
    // index is the single source of file-hash truth.
    {
      const { collectVerificationPackageAttestations } = await import(
        "./verification-package-attestations.js"
      );
      // `data.evidenceId` is guaranteed to be a string by the
      // `PackageGateDeniedError` throw at the top of this function.
      const attestationFiles = await collectVerificationPackageAttestations({
        teamId: data.teamId ?? null,
        evidenceId: data.evidenceId as string,
        packageId,
        // The PDF excludes its own subsequent issuance events; custody.json
        // includes them. Use the cut-off the report recorded, or explicit null
        // for older reports without one. Never pass the package's live count.
        reportSnapshotForensicCount: resolveReportSnapshotForensicCount(data.custody, data.reportVersion),
      });
      appendEntry(
        "custody/attestations.json",
        jsonBuffer(attestationFiles.attestationsJson),
        "application/json"
      );
      appendEntry(
        "custody/attestation-verification.md",
        Buffer.from(attestationFiles.verificationReadme, "utf8"),
        "text/markdown"
      );

    appendEntry("custody/attestation-verification.de.md", textBuffer(germanGuideReadingCopy("custody/attestation-verification.md", buildVerificationReadmeDe())), "text/markdown");
      appendEntry(
        "signers/signer-registry-snapshot.json",
        jsonBuffer(attestationFiles.signerSnapshotJson),
        "application/json"
      );
    }

    // Phase M1.1 — historical verification material. Bounded snapshot
    // of PUBLIC signer material so a third party running the offline
    // verifier can actually verify signatures without calling
    // PROOVRA APIs. NEVER contains private keys. ALWAYS marked
    // historical-only. Failure to extract is best-effort and does
    // NOT fail the package build.
    {
      const { buildHistoricalVerificationMaterial } = await import(
        "./verification-package-historical-material.js"
      );
      const historicalFile = await buildHistoricalVerificationMaterial({
        evidenceId: data.evidenceId as string,
        packageId,
        // CRYPTO-002 — the record's own key: the one public-key.pem ships.
        recordSignature: {
          keyId: data.signingKeyId ?? null,
          keyVersion: data.signingKeyVersion != null ? String(data.signingKeyVersion) : null,
          publicKeyPem: data.publicKey ?? null,
        },
        reportPdfSignature: data.reportPdfSignature ?? null,
      });
      appendEntry(
        "signers/historical-verification-material.json",
        jsonBuffer(historicalFile),
        "application/json"
      );
    }

    if (data.timestampValidation) {
      appendEntry("timestamp-validation.json", jsonBuffer(data.timestampValidation), "application/json");
    }

    // What this profile withheld or coarsened, and why — in every package
    // issued with a profile, so a FULL package states that it is complete.
    if (packageId) {
      appendPackageEntry(
        archive,
        packageEntries,
        DISCLOSURE_MANIFEST_FILE,
        jsonBuffer(
          buildDisclosureManifest({
            packageId,
            profile,
            sourceFullPackageId: data.sourceFullPackageId ?? null,
            records: disclosureRecords,
            withheldFiles,
          }),
        ),
        "application/json",
      );
    }

    // A CONTRADICTION IS A GENERATION FAILURE (2026-10-07): the documents
    // about to be sealed are checked against one another first, with THE
    // shared validator the end-to-end proof also runs.
    if (packageId && data.seal) {
      const findings = validatePackageConsistency({
        texts: new Map(
          packageEntries.flatMap((entry) =>
            "buffer" in entry && /\.(json|txt|md)$/.test(entry.name)
              ? [[entry.name, entry.buffer.toString("utf8")] as const]
              : [],
          ),
        ),
        paths: packageEntries.map((entry) => entry.name),
        expect: {
          packageId,
          evidenceId: data.evidenceId as string,
          reportVersion: Number(data.reportVersion),
          disclosureProfile: profile,
          evidenceFileSha256: data.seal.fileSha256,
        },
      });
      if (findings.length > 0) throw new PackageInconsistentError(findings);
    }

    // Compute the package checksum index over all packaged entries.
    const checksumsBuffer = jsonBuffer(buildPackageChecksums(packageEntries));
    const checksummedFileCount = packageEntries.length;
    appendEntry(
        "package-checksums.json",
      checksumsBuffer,
      "application/json"
    );
    artifactPresence.checksumIndexPresent = true;

    // FORMAT 5 — seal the index, and through it every entry above.
    if (data.seal) {
      if (!data.reportPdf || (!reportEntryPath && profile === "FULL_FORENSIC")) {
        throw new Error("PACKAGE_SEAL_REQUIRES_REPORT");
      }
      const reportSha = sha256Hex(data.reportPdf);
      if (reportSha !== data.seal.reportSha256.toLowerCase()) {
        // The caller named one report and handed us different bytes.
        throw new Error("PACKAGE_SEAL_REPORT_DIGEST_MISMATCH");
      }
      const seal = buildPackageSeal({
        packageId: packageId as string,
        disclosureProfile: profile,
        supersedesPackageId: data.supersedesPackage?.packageId ?? null,
        ...(profile === "EXTERNAL_DISCLOSURE" ? { sourceFullPackageId: data.sourceFullPackageId ?? null } : {}),
        // REPORT-002 — the package id identifies an external package.
        ...(profile === "EXTERNAL_DISCLOSURE" ? {} : { evidenceId: data.evidenceId as string }),
        reportVersion: Number(data.reportVersion),
        reportFile: profile === "EXTERNAL_DISCLOSURE" ? null : reportEntryPath,
        reportSha256: reportSha,
        reportIssuedAtUtc: data.seal.reportIssuedAtUtc,
        packageAssembledAtUtc: data.seal.packageAssembledAtUtc,
        assembly: data.seal.assembly,
        custodyThroughSequence: data.seal.custodyThroughSequence,
        proofMaterialsObservedAtUtc: data.seal.proofMaterialsObservedAtUtc,
        fileSha256: data.seal.fileSha256,
        fingerprintHash: data.seal.fingerprintHash,
        checksumsSha256: sha256Hex(checksumsBuffer),
        fileCount: checksummedFileCount,
      });
      const sealBytes = Buffer.from(serializePackageSeal(seal), "utf8");
      const sealSha256 = sha256Hex(sealBytes);
      const signature = await signPackageManifestDigest(sealSha256);
      const signingKeyFingerprint = publicKeySpkiSha256(signature.publicKeyPem);
      const sealSignature: PackageSealSignature = {
        schema: "PROOVRA_PACKAGE_SEAL_SIGNATURE",
        version: 1,
        signedFile: PACKAGE_SEAL_FILE,
        digestAlgorithm: "SHA-256",
        signatureAlgorithm:
          signature.provider === "aws-kms" ? "ED25519_SHA_512" : "ED25519",
        sealSha256,
        signatureBase64: signature.signatureBase64,
        signingKeyId: signature.signingKeyId ?? null,
        signingKeyVersion: signature.signingKeyVersion ?? null,
        signingKeyFingerprint,
        publicKeyFile: "package-manifest-public-key.pem",
        signatureInput:
          "Ed25519 signature over the 32 raw bytes of SHA-256(package-seal.json bytes)",
      };
      // ET-PKG-05 — a package is never published with a seal its own verifier
      // would refuse: the signature over the seal digest is checked with the
      // key the package ships before the seal is written. A package the
      // registry records as sealed (format 5, seal digest, key fingerprint)
      // therefore carries a seal that verifies.
      assertSealSignatureVerifies({
        sealSha256,
        signatureBase64: signature.signatureBase64,
        publicKeyPem: signature.publicKeyPem,
      });
      // The seal key, bound to PROOVRA's registry as PACKAGE_SEAL (or the
      // package is not issued) — signing/package-seal-key.ts.
      const sealKey = await bindPackageSealKey(signature);
      // Not listed in the index they seal; the verifier knows these two names.
      appendSealEntries(archive, sealBytes, jsonBuffer(sealSignature));
      sealResult = {
        packageFormatVersion: PACKAGE_FORMAT_VERSION_SEALED,
        sealSha256,
        signingKeyFingerprint,
        ...sealKey,
      };
    }

    await archive.finalize();
  } catch (error) {
    fail(error);
  }
})();
  });
}
