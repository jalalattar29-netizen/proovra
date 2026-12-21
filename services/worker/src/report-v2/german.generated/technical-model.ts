// GENERATED: source-bound German display literals; original record expressions stay unchanged.
import {englishReportControlText,ownedOtsPresentation,ownedReportText} from "../owned-german-copy.js";
import { acquisitionRecordedByQualified } from "@proovra/shared";
import type { CanonicalEvidenceMaterials, CanonicalTimestampStateMaterial } from "@proovra/shared";
import { OTS_FAILURE_LABELS, TSA_UNVALIDATED_CLAIM_QUALIFIER, isOrganizationVerifiedAtCapture, presentOtsAnchoring } from "@proovra/shared";
import { ReportEvidence, ReportAnchorSummary, KeyValueRow, Tone, ReportEvidenceContentSummary } from "../types.js";
import { safe, buildPublicSigningKeyReference, redactIdentifier, maskEmail } from "./formatters.js";
import { mapAuthProviderLabel, reportIdentityLevelLabel, reportIdentityRows } from "./normalizers.js";
import { TSA_VALIDATED_QUALIFICATION_STATEMENT, tsaFailureNote, type TrustSignal, formatTimestampForReportUtc } from "@proovra/shared";
import { timestampStateOf, timestampStatusLabelOf, timestampToneOf } from "./truth-model.js";
import { buildOtsAnchoringRows, otsReportBoundary, otsVerificationLabelFor, reportOtsAnchoring } from "./ots-presentation.js";
import { captureMethodDisplayLabel } from "@proovra/shared-runtime/technical-metadata";
export function getTimestampDigestValueLabel(params: {
    structure?: string | null;
    itemCount?: number | null;
    tsaInputKind?: string | null;
}): string {
    const isMultipart = params.structure === "multipart" ||
        Number(params.itemCount ?? 0) > 1 ||
        String(params.tsaInputKind ?? "").toUpperCase() ===
            "CANONICAL_PACKAGE_SHA256";
    return isMultipart
        ? "Zeitgestempelter Digest / kanonischer Paket-Digest" : "Zeitgestempelter Digest / SHA-256 der Originaldatei";
}
function isMeaningfulTechnicalRow(row: KeyValueRow): boolean {
    const value = safe(row.value, "");
    return value !== "" && value !== "N/A" && englishReportControlText(value) !== "Not recorded";
}
export function resolveAnchorSummary(evidence: ReportEvidence): ReportAnchorSummary | null {
    if (evidence.anchor)
        return evidence.anchor;
    const hasLegacyAnchor = Boolean(evidence.anchorMode) ||
        Boolean(evidence.anchorProvider) ||
        Boolean(evidence.anchorHash) ||
        Boolean(evidence.anchorAnchoredAtUtc) ||
        Boolean(evidence.anchorTransactionId);
    if (!hasLegacyAnchor)
        return null;
    // A legacy evidence-anchor row: its own material only. The OpenTimestamps
    // state is never inferred from it (ots-presentation.ts states that).
    return {
        mode: normalizeLegacyAnchorMode(evidence.anchorMode),
        provider: evidence.anchorProvider ?? null,
        configured: Boolean(evidence.anchorProvider),
        anchorHash: evidence.anchorHash ?? null,
        transactionId: null,
        anchoredAtUtc: null,
    };
}
function normalizeLegacyAnchorMode(mode: string | null | undefined): ReportAnchorSummary["mode"] {
    const value = safe(mode, "").toLowerCase();
    return value === "ready" || value === "active" ? value : "off";
}
export function buildOrganizationDisplay(evidence: ReportEvidence): string {
    const org = safe(evidence.organizationNameSnapshot, "");
    const workspace = safe(evidence.workspaceNameSnapshot, "");
    if (org) {
        // AUD-016 — only the capture-time verification fact says "verified".
        return isOrganizationVerifiedAtCapture(evidence.acquisitionIdentity ?? null) ? `${org} (verifiziert)` : org;
    }
    if (workspace)
        return workspace;
    return "Nicht erfasst";
}
export function buildOrganizationStatus(evidence: ReportEvidence): string {
    const hasOrg = safe(evidence.organizationNameSnapshot, "") !== "";
    const hasWorkspace = safe(evidence.workspaceNameSnapshot, "") !== "";
    if (isOrganizationVerifiedAtCapture(evidence.acquisitionIdentity ?? null)) {
        return "Verifizierte Organisation";
    }
    if (hasOrg)
        return "Organisation erfasst";
    if (hasWorkspace)
        return "Arbeitsbereich erfasst";
    return "Nicht erfasst";
}
/** Role label shown for intake evidence instead of the contributor's email.
 *  Kept identical to the Executive Summary "Submitted By" wording so the PDF
 *  is internally consistent across surfaces. */
export const INTAKE_SUBMITTED_BY_ROLE_LABEL = "Externe beitragende Person \u00FCber sicheren Intake-Link";
/** Intake Contributor Identity — the remote contributor is never independently
 *  verified by an intake link, so the Technical Appendix states this plainly,
 *  matching the Chain of Custody. (The requester's verification level is shown
 *  separately under "Requester Identity".) */
export const INTAKE_CONTRIBUTOR_IDENTITY_LABEL = "Nicht unabh\u00E4ngig verifiziert";
export function buildTechnicalIdentityRows(evidence: ReportEvidence, externalMode: boolean, 
// Intake-only role modeling. For remote intake the authenticated workspace
// account is the link creator / requester — NOT the person who captured the
// evidence. The Technical Appendix must never expose the contributor's (or
// workspace's) email as "Submitted By Email"; it shows a role label instead.
// Web/mobile capture is UNCHANGED (isIntake defaults to false).
isIntake = false): KeyValueRow[] {
    const lastAccessedRows: KeyValueRow[] = [
        {
            label: "Benutzerreferenz des letzten Zugriffs",
            value: redactIdentifier(evidence.lastAccessedByUserId),
        },
        { label: "Letzter Zugriff am (UTC)", value: formatTimestampForReportUtc(evidence.lastAccessedAtUtc) },
    ];
    const orgRows: KeyValueRow[] = [
        { label: "Organisation / Arbeitsbereich", value: buildOrganizationDisplay(evidence) },
        { label: "Organisationsstatus", value: buildOrganizationStatus(evidence) },
    ];
    if (isIntake) {
        // Remote-contributor role model. The authenticated workspace account is the
        // LINK CREATOR / requester — NOT the person who captured the evidence — so
        // owner-scoped identity fields (auth provider, submitter/uploader user refs)
        // are NOT shown as if they belonged to the contributor. `createdByUserId`
        // is the link creator, shown under a role-accurate label. Capture Method
        // reads the flow label ("Secure Intake Link"), never the raw upload enum
        // (which is MULTIPART_PACKAGE / UPLOADED_FILE after completion). Identity
        // Level is the REQUESTER's snapshot, labeled as such.
        return [
            { label: "Eingereicht von", value: INTAKE_SUBMITTED_BY_ROLE_LABEL },
            // Contributor Identity is the REMOTE CONTRIBUTOR's — which for an intake
            // link is not independently verified. It must NOT be the requester/
            // workspace-owner identity level (`identityVerification` is derived from
            // the REQUESTER's snapshot, not the contributor). This keeps the
            // Technical Appendix consistent with the Chain of Custody, which states
            // "the remote contributor's identity is not independently verified".
            // The requester-derived identity level is intentionally NOT shown here;
            // it is surfaced separately as "Requester Identity".
            { label: "Identit\u00E4t der beitragenden Person", value: INTAKE_CONTRIBUTOR_IDENTITY_LABEL },
            {
                label: "Benutzerreferenz der Link-erstellenden Person",
                value: redactIdentifier(evidence.createdByUserId),
            },
            ...lastAccessedRows,
            // AUD-52 — a channel recorded later (backfill) says so.
            { label: "Erfassungsmethode", value: ownedReportText(acquisitionRecordedByQualified("Sicherer Einreichungslink", evidence.acquisitionModeSource ?? null)) },
            {
                label: "Identit\u00E4t der anfragenden Person",
                value: reportIdentityLevelLabel(evidence),
            },
            // Business metadata, not a PROOVRA identifier. The label says who
            // supplied it precisely so the reader does not read it as something the
            // platform issued, checked, or matched against the contributor. Omitted
            // entirely when the organization did not supply one — an empty
            // "Customer Reference: —" row invites the reader to wonder what failed.
            ...(evidence.intakeCustomerId
                ? [
                    {
                        label: "Kundenreferenz (von der Organisation angegeben)",
                        value: evidence.intakeCustomerId,
                    },
                ]
                : []),
            ...orgRows,
        ];
    }
    // Non-intake (web / mobile capture) — UNCHANGED authenticated-uploader model.
    return [
        {
            label: "E-Mail der einreichenden Person",
            value: externalMode
                ? maskEmail(evidence.submittedByEmail)
                : safe(evidence.submittedByEmail),
        },
        {
            label: "Anbieter der einreichenden Person",
            value: mapAuthProviderLabel(evidence.submittedByAuthProvider),
        },
        {
            label: "Benutzerreferenz der einreichenden Person",
            value: redactIdentifier(evidence.submittedByUserId),
        },
        { label: "Benutzerreferenz der erstellenden Person", value: redactIdentifier(evidence.createdByUserId) },
        {
            label: "Benutzerreferenz der hochladenden Person",
            value: redactIdentifier(evidence.uploadedByUserId),
        },
        ...lastAccessedRows,
        {
            label: "Erfassungsmethode",
            // UC-0 — the report's acquisition snapshot, the same label every other
            // report and package surface shows.
            // AUD-52 — a channel recorded later (backfill) says so.
            value: ownedReportText(acquisitionRecordedByQualified(ownedReportText(captureMethodDisplayLabel({
                acquisitionMode: evidence.acquisitionMode ?? null,
                isIntake,
            })), evidence.acquisitionModeSource ?? null)),
        },
        {
            label: "Identit\u00E4tsstufe",
            value: reportIdentityLevelLabel(evidence),
        },
        ...reportIdentityRows(evidence),
        ...orgRows,
    ];
}
export function buildTimestampRows(evidence: ReportEvidence | CanonicalTimestampStateMaterial, contentSummary: ReportEvidenceContentSummary | undefined, 
/** THE trust decision: the canonical trusted-timestamp signal states the status. */
trustDecision: {
    signals: ReadonlyArray<TrustSignal>;
} | null | undefined): KeyValueRow[] {
    const timestampDigestLabel = getTimestampDigestValueLabel({
        structure: contentSummary?.structure ?? null,
        itemCount: contentSummary?.itemCount ?? null,
        tsaInputKind: evidence.tsaInputKind,
    });
    // AUD-17 (2026-10-20): a token's own serial and generation time are facts
    // only when the token was validated; otherwise they are its claims, and the
    // row says so.
    const validatedToken = timestampStateOf(trustDecision) === "PASSED";
    const claimed = (label: string, value: unknown) => validatedToken || value == null || value === "" ? label : `${label} (${TSA_UNVALIDATED_CLAIM_QUALIFIER})`;
    const ev = evidence as ReportEvidence;
    const failureNote = String(ev.tsaStatus ?? "").trim().toUpperCase() === "FAILED"
        ? tsaFailureNote(ev.tsaFailureCode ?? null, Boolean(ev.tsaFailureReason))
        : null;
    return [
        { label: "Zeitstempelanbieter", value: safe(ev.tsaProvider) },
        { label: "Zeitstempel-URL", value: safe(ev.tsaUrl) },
        { label: claimed("Seriennummer", ev.tsaSerialNumber), value: safe(ev.tsaSerialNumber) },
        { label: claimed("Erstellungszeit (UTC)", ev.tsaGenTimeUtc), value: formatTimestampForReportUtc(ev.tsaGenTimeUtc) },
        { label: "Hashalgorithmus", value: safe((evidence as ReportEvidence).tsaHashAlgorithm) },
        {
            label: "Zeitstempelstatus",
            value: timestampStatusLabelOf(trustDecision),
        },
        // The validation's scope, stated here once rather than in the signal card.
        ...(timestampStateOf(trustDecision) === "PASSED"
            ? [{ label: "Validierungsumfang", value: ownedReportText(TSA_VALIDATED_QUALIFICATION_STATEMENT) }]
            : []),
        // (2026-10-29) A FAILED request states its bounded failure CATEGORY — the
        // shared sentence, never the provider's raw text.
        ...(failureNote ? [{ label: "Zeitstempelergebnis", value: failureNote }] : []),
        {
            label: "Typ des zeitgestempelten Hashs",
            value: timestampDigestLabel,
        },
    ];
}
/**
 * (2026-10-13) The OTS technical rows: the canonical anchoring state and the
 * facts the stored proof yields (ots-presentation.ts), from the payload the
 * report renders. The anchored time is PROOVRA's recording time.
 */
export function buildOtsRows(evidence: ReportEvidence): KeyValueRow[] {
    return buildOtsAnchoringRows(evidence).filter(isMeaningfulTechnicalRow);
}
/** The legacy anchor record's own rows (provider). Never an OTS state. */
export function buildAnchorRows(anchorSummary: ReportAnchorSummary | null): KeyValueRow[] {
    if (!anchorSummary)
        return [];
    return [{ label: "Verankerungsanbieter", value: safe(anchorSummary.provider) }].filter(isMeaningfulTechnicalRow);
}
export function buildTechnicalAppendixModel(canonicalMaterials: CanonicalEvidenceMaterials, evidence: ReportEvidence, externalMode: boolean, anchorSummary: ReportAnchorSummary | null, contentSummary: ReportEvidenceContentSummary) {
    const signatureRows: KeyValueRow[] = [
        {
            label: "Referenz des Signierschl\u00FCssels",
            value: buildPublicSigningKeyReference(evidence.signingKeyId, evidence.signingKeyVersion),
        },
        {
            label: "Signaturmaterial",
            value: evidence.signatureBase64
                ? "Im Verifizierungspaket und im Verifizierungsablauf erfasst" : "Nicht erfasst",
        },
        {
            label: "\u00D6ffentliches Schl\u00FCsselmaterial",
            value: evidence.publicKeyPem
                ? "Im Verifizierungsablauf erfasst" : "Nicht erfasst",
        },
    ];
    const usesCanonicalTimestampDigest = canonicalMaterials.timestampState.tsaInputKind != null &&
        canonicalMaterials.timestampState.tsaInputKind !== "FILE_SHA256";
    const isMultipart = contentSummary.structure === "multipart" || contentSummary.itemCount > 1;
    const recordedDigestLabel = isMultipart
        ? "Kanonischer Paket-Digest (SHA-256)" : "SHA-256 der Originaldatei";
    const timestampDigestLabel = getTimestampDigestValueLabel({
        structure: contentSummary.structure,
        itemCount: contentSummary.itemCount,
        tsaInputKind: canonicalMaterials.timestampState.tsaInputKind,
    });
    const fingerprintRows: KeyValueRow[] = [
        {
            label: recordedDigestLabel,
            value: safe(canonicalMaterials.fingerprint.fileSha256),
        },
        {
            label: "Kanonischer Fingerabdruck-Hash",
            value: safe(canonicalMaterials.fingerprint.fingerprintHash),
        },
        {
            label: "Kanonischer Fingerabdruckdatensatz",
            value: canonicalMaterials.fingerprint.fingerprintCanonicalJsonPresent
                ? "Im Verifizierungspaket erfasst; im PDF zur besseren Lesbarkeit und Begrenzung der Dateigr\u00F6\u00DFe ausgelassen" : "Nicht erfasst",
        },
    ];
    const otsAnchoring = reportOtsAnchoring(evidence);
    const otsPresentation = ownedOtsPresentation(presentOtsAnchoring(canonicalMaterials.otsState));
    const otsTone: Tone = otsPresentation.tone === "success" ? "success" : otsPresentation.tone === "danger" ? "danger" : "neutral";
    return {
        fileSha256: safe(canonicalMaterials.fingerprint.fileSha256),
        fingerprintHash: safe(canonicalMaterials.fingerprint.fingerprintHash),
        signingKeyReference: buildPublicSigningKeyReference(evidence.signingKeyId, evidence.signingKeyVersion),
        signatureRows,
        fingerprintRows,
        timestampRows: buildTimestampRows(evidence, contentSummary, canonicalMaterials.trustDecision?.decision),
        anchoringRows: buildOtsRows(evidence).concat(buildAnchorRows(anchorSummary)),
        // A token validated later from the copy retained at intake keeps the
        // VERIFIED status and states how (the shared matrix's TSA status words).
        // The same signal states the words and the tone: they always agree.
        timestampStatusLabel: timestampStatusLabelOf(canonicalMaterials.trustDecision?.decision),
        // THE canonical TSA reading (resolveTsaTrustState via the trust decision),
        // projected to its verification status — never a raw status word.
        timestampStatusTone: timestampToneOf(canonicalMaterials.trustDecision?.decision),
        otsStatusLabel: otsVerificationLabelFor(canonicalMaterials.otsState.verification),
        otsStatusTone: otsTone,
        tsaMessageImprint: safe(evidence.tsaMessageImprint),
        tsaInputDigestHex: safe(canonicalMaterials.timestampState.tsaInputDigestHex),
        tsaInputKind: safe(canonicalMaterials.timestampState.tsaInputKind),
        otsHash: safe(canonicalMaterials.otsState.otsHash),
        // ANCHORED: the boundary, stated once — none for a chain-verified proof
        // (2026-11-12: its "What the Bitcoin verification establishes" callout is
        // retired; the rows carry the verified status and block facts).
        // FAILED / UNAVAILABLE: the bounded reason in words, never the stored code.
        otsDetail: otsAnchoring.state === "ANCHORED"
            ? (otsReportBoundary(otsAnchoring) ?? "")
            : otsAnchoring.failureCode
                ? (ownedReportText(OTS_FAILURE_LABELS[otsAnchoring.failureCode]) ?? ownedReportText(OTS_FAILURE_LABELS.OTS_PROCESSING_FAILED)!)
                : "",
        otsDetailTitle: otsAnchoring.state === "ANCHORED"
            ? "Was die Bitcoin-Best\u00E4tigung belegt" : "Verankerungsdetails",
        otsDetailTone: otsAnchoring.state === "ANCHORED" ? "neutral" : otsTone,
        anchorHash: safe(anchorSummary?.anchorHash),
        timestampReferenceNote: (canonicalMaterials.timestampState.tokenPresent ||
            ((evidence as ReportEvidence).tsaTokenBase64 ? true : false)) &&
            !externalMode
            ? usesCanonicalTimestampDigest
                ? "Das RFC-3161-Token ist als timestamp.tsr im Verifizierungspaket enthalten, wenn PROOVRA es validiert hat. Dieser Wert kann vom SHA-256-Wert einer Originaldatei abweichen, wenn der Zeitstempel auf den zusammengesetzten Hash eines mehrteiligen Datensatzes angewendet wird." : "Das RFC-3161-Token ist als timestamp.tsr im Verifizierungspaket enthalten, wenn PROOVRA es validiert hat."
            : usesCanonicalTimestampDigest
                ? "Die Bytes des RFC-3161-Tokens sind bewusst nicht im PDF-Hauptteil enthalten. Dieser Wert kann vom SHA-256-Wert einer Originaldatei abweichen, wenn der Zeitstempel auf den zusammengesetzten Hash eines mehrteiligen Datensatzes angewendet wird." : "Die Bytes des RFC-3161-Tokens sind bewusst nicht im PDF-Hauptteil enthalten.",
        signatureReferenceNote: evidence.signatureBase64 && !externalMode
            ? "Vollst\u00E4ndiges Signatur- und \u00F6ffentliches Schl\u00FCsselmaterial ist im Verifizierungspaket enthalten." : "Signaturdaten sind bewusst nicht im PDF-Hauptteil enthalten.",
        timestampDigestLabel,
    };
}
