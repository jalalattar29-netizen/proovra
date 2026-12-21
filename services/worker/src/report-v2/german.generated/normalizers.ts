// GENERATED: source-bound German display literals; original record expressions stay unchanged.
import {ownedReportText} from "../owned-german-copy.js";
import { custodyEventLabel, evidenceVerificationStatusLabel, objectLockModeLabel } from "@proovra/shared";
import { acquisitionAccountLabel, acquisitionIdentityBasisLabel, acquisitionIdentityLevelLabel, acquisitionOrganizationVerificationLabel, acquisitionWorkspaceLabel, identityLevelLabel, type AcquisitionIdentitySnapshot } from "@proovra/shared";
import { ReportEvidenceAssetKind } from "../types.js";
import { safe } from "./formatters.js";
export function mapRecordStatusLabel(status: string | null | undefined): string {
    switch (safe(status, "").toUpperCase()) {
        case "CREATED":
            return "Erstellt";
        case "UPLOADING":
            return "Wird hochgeladen";
        case "UPLOADED":
            return "Hochgeladen";
        case "SIGNED":
            return "Signiert";
        case "REPORTED":
            return "Gemeldet";
        default:
            return safe(status);
    }
}
export function mapVerificationStatusLabel(status: string | null | undefined): string {
    // AUD-47 (2026-10-20) — THE shared vocabulary (@proovra/shared evidence-vocabulary).
    return ownedReportText(evidenceVerificationStatusLabel(status));
}
export function mapCertificationStatusLabel(value: string | null | undefined): string {
    switch (safe(value, "").toUpperCase()) {
        case "ATTESTED":
            return "Best\u00E4tigt";
        case "REQUESTED":
            return "Angefordert";
        case "DRAFT":
            return "Entwurf";
        case "REVOKED":
            return "Widerrufen";
        default:
            return safe(value, "Nicht erfasst");
    }
}
// UC-0 — `mapCaptureMethodLabel` (structure enum → method label) was removed.
// Every report "Capture Method" row reads `captureMethodDisplayLabel` over
// the record's acquisition snapshot instead.
/** THE identity-level label (@proovra/shared identityLevelLabel), for rows without a capture snapshot. */
export function mapIdentityLevelLabel(value: string | null | undefined): string {
    return ownedReportText(identityLevelLabel(value));
}
export function mapAuthProviderLabel(value: string | null | undefined): string {
    switch (safe(value, "").toUpperCase()) {
        case "GOOGLE":
            return "Google";
        case "APPLE":
            return "Apple";
        case "EMAIL":
            return "E-Mail";
        case "GUEST":
            return "Gast";
        default:
            return "Anbieter nicht erfasst";
    }
}
export function mapVerificationSourceLabel(value: string | null | undefined): string {
    switch (safe(value, "").toUpperCase()) {
        case "REPORT_GENERATED":
            return "Bericht erstellt";
        case "PUBLIC_VERIFY_VIEWED":
            // Legacy value: meaningful technical verifications are no longer tagged
            // with PUBLIC_VERIFY_VIEWED; public hits are tracked separately on
            // lastPublicVerifyViewAtUtc (analytics) without bumping lastVerified.
            return "\u00D6ffentliche Verifizierungsseite aufgerufen (Altdaten)";
        case "TECHNICAL_VERIFICATION_CHECKED":
            return "Technische Verifizierung gepr\u00FCft";
        default:
            return "Verifizierungsquelle nicht erfasst";
    }
}
/**
 * Rewrite intake-specific custody wording to submission/upload wording for
 * NON-intake (normal Web Capture / Web Upload / mobile) evidence. Presentation
 * only — event types, hashes, ordering, and the raw custody.json are
 * unchanged. For real intake evidence (isIntake === true) the intake wording
 * is correct and preserved.
 */
export function applyFlowAwareCustodyWording(text: string, isIntake: boolean): string {
    if (isIntake || !text)
        return text;
    return text
        .replace(/recorded at intake/gi, "bei Einreichung erfasst")
        .replace(/initial intake authorization/gi, "urspr\u00FCngliche Upload-Autorisierung")
        .replace(/intake authorization/gi, "Upload-Autorisierung");
}
/**
 * For INTAKE evidence, the IDENTITY_SNAPSHOT_RECORDED custody event captures
 * the LINK CREATOR / workspace-owner's identity at link authorization — NOT
 * the remote contributor. The generated report must therefore NOT label it
 * "Identity snapshot recorded at intake" (which implies the contributor
 * captured the evidence). This returns the role-safe DISPLAY label for that
 * event, or null to fall through to the normal label. The raw custody event
 * type + hash chain + raw custody.json payloads are untouched — this is
 * presentation only.
 */
export function intakeCustodyEventLabel(eventType: string | null | undefined, isIntake: boolean): string | null {
    if (!isIntake)
        return null;
    return safe(eventType, "").toUpperCase() === "IDENTITY_SNAPSHOT_RECORDED"
        ? "Identit\u00E4t der Link-erstellenden Person erfasst" : null;
}
/**
 * Role-safe DISPLAY summary for the intake IDENTITY_SNAPSHOT_RECORDED event.
 * Replaces the payload-derived summary (which embeds the workspace owner's
 * email/provider) so the public report never shows the owner's contact
 * details nor implies the owner is the remote contributor. Raw custody data
 * is unchanged.
 */
export const INTAKE_IDENTITY_SNAPSHOT_SUMMARY = "Die Identit\u00E4t der Person, die den Intake-Link erstellte (Arbeitsbereichskonto), wurde bei Autorisierung des sicheren Links erfasst. Die Identit\u00E4t der extern beitragenden Person wurde nicht unabh\u00E4ngig verifiziert.";
/**
 * Role-safe DISPLAY summary for the NON-intake (authenticated Capture / Web
 * Upload / Mobile Capture) IDENTITY_SNAPSHOT_RECORDED event. The submitter is
 * the authenticated workspace user themselves — NOT a remote contributor — so
 * the intake "link creator / not independently verified" wording must never
 * appear. It names no sign-in method: the snapshot line that follows states
 * the account type recorded at capture (acquisitionIdentitySummary).
 * Raw custody data is unchanged.
 */
export const CAPTURE_IDENTITY_SNAPSHOT_SUMMARY = "Die Identit\u00E4t des authentifizierten Arbeitsbereichsbenutzers wurde bei Einreichung erfasst.";
/**
 * ET-CUS-13: the report names custody events through THE shared label
 * (@proovra/shared custody-labels); this name is kept for its callers.
 */
export function mapCustodyEventLabel(eventType: string | null | undefined, payload?: unknown): string {
    return ownedReportText(custodyEventLabel(eventType, payload));
}
export function mapObjectLockModePublicLabel(mode: string | null | undefined): string {
    // AUD-47 (2026-10-20) — THE shared vocabulary (@proovra/shared evidence-vocabulary).
    return ownedReportText(objectLockModeLabel(mode)) ?? "Nicht erfasst";
}
export function mapEvidenceAssetKindLabel(kind: ReportEvidenceAssetKind | null | undefined): string {
    switch (kind) {
        case "image":
            return "Bild";
        case "video":
            return "Video";
        case "audio":
            return "Audio";
        case "pdf":
            return "PDF";
        case "text":
            return "Text";
        case "other":
            return "Sonstiges";
        default:
            return "Nicht erfasst";
    }
}
export function normalizeReviewerText(value: string | null | undefined): string {
    return safe(value, "")
        .replace(/\bOAUTH_BACKED_IDENTITY\b/g, ownedReportText(identityLevelLabel("OAUTH_BACKED_IDENTITY")))
        .replace(/\bMULTIPART_PACKAGE\b/g, "Mehrteiliges Paket")
        // UC-PROV-008 — no production writer emits SECURE_CAMERA; a legacy value
        // is named as what it is, never as a PROOVRA secure-camera capture.
        .replace(/\bSECURE_CAMERA\b/g, "Historischer Wert der Erfassungsmethode")
        .replace(/\bUPLOADED_FILE\b/g, "Vorhandene Datei hochgeladen")
        .replace(/\bIMPORTED_DOCUMENT\b/g, "Importiertes Dokument")
        .replace(/\bBASIC_ACCOUNT\b/g, ownedReportText(identityLevelLabel("BASIC_ACCOUNT")))
        .replace(/\bVERIFIED_EMAIL\b/g, ownedReportText(identityLevelLabel("VERIFIED_EMAIL")))
        .replace(/\bORGANIZATION_ACCOUNT\b/g, ownedReportText(identityLevelLabel("ORGANIZATION_ACCOUNT")))
        .replace(/\bVERIFIED_ORGANIZATION\b/g, ownedReportText(identityLevelLabel("VERIFIED_ORGANIZATION")))
        .replace(/_/g, " ");
}
/**
 * The report's identity rows, from THE capture-time acquisition snapshot when
 * the record has one (acquisition-identity.ts), else the legacy level label.
 */
export function reportIdentityLevelLabel(evidence: {
    identityLevelSnapshot?: string | null;
    acquisitionIdentity?: AcquisitionIdentitySnapshot | null;
}): string {
    return evidence.acquisitionIdentity
        ? ownedReportText(acquisitionIdentityLevelLabel(evidence.acquisitionIdentity)) : mapIdentityLevelLabel(evidence.identityLevelSnapshot);
}
export function reportIdentityRows(evidence: {
    acquisitionIdentity?: AcquisitionIdentitySnapshot | null;
}): Array<{
    label: string;
    value: string;
}> {
    const s = evidence.acquisitionIdentity;
    if (!s)
        return [];
    return [
        { label: "Kontotyp", value: ownedReportText(acquisitionAccountLabel(s)) },
        { label: "Arbeitsbereichstyp", value: ownedReportText(acquisitionWorkspaceLabel(s.workspaceKind)) },
        { label: "Organisationsverifizierung", value: ownedReportText(acquisitionOrganizationVerificationLabel(s)) },
        { label: "Identit\u00E4tsmomentaufnahme", value: ownedReportText(acquisitionIdentityBasisLabel(s.basis)) },
    ];
}
