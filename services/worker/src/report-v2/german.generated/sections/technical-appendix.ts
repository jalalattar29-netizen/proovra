// GENERATED: source-bound German display literals; original record expressions stay unchanged.
import {englishReportControlText} from "../../owned-german-copy.js";
import { ReportViewModel, KeyValueRow } from "../../types.js";
import { describeTsaDigestSource, formatTimestampForReportUtc } from "@proovra/shared";
import { combinedRecordingReportLine } from "../combined-recording-line.js";
import { renderCallout, renderKeyValueGrid, renderMonoBlock, renderPageSection } from "../ui.js";
import { renderTechnicalSummaryAppendixInner } from "./technical-summary.js";
import { escapeHtml, safe } from "../formatters.js";
/**
 * THE MULTIPART NOTE OF THE PDF (2026-12-04) — one short statement, once.
 *
 * The appendix used to print four notes back to back (the reviewer
 * explanation, the recomputation note, both digest separators and the legal
 * boundary): a long card that repeated what the fingerprint rows, the
 * limitation and the verification package already state, and pushed the
 * Digital Signature off the first appendix page. The exact construction —
 * which digest joins the per-part hashes with '|' and which with LF, in
 * partIndex order — stays in the verification package (README and
 * verification.json, verification-package.ts), where a reviewer recomputes it.
 * Presentation only; no digest is changed.
 */
export const MULTIPART_RECORD_NOTE_TITLE = "Mehrteiliger Datensatz";
export const MULTIPART_RECORD_NOTE = "Dieser Datensatz enth\u00E4lt mehrere aufbewahrte Dateien. Jede Datei besitzt einen eigenen SHA-256-Wert. Der kanonische Paket-Hash ist der SHA-256-Wert dieser einzelnen Datei-Hashwerte in ihrer erfassten Reihenfolge. Die genaue Hash-Konstruktion und Pr\u00FCfanleitung stehen im Verifizierungspaket.";
/**
 * Wire contract D — the system-generated capture records (CAPTURE_MANIFEST
 * parts). They are technical material, never evidence items: listed here with
 * their digest, not in the evidence gallery.
 */
function renderCaptureRecords(vm: ReportViewModel): string {
    const records = Array.isArray(vm.captureRecords) ? vm.captureRecords : [];
    if (records.length === 0)
        return "";
    // Contract A — the recording's statement in THE shared wording (a
    // single-file recording "preserved as one video file"; legacy wording otherwise).
    const recording = vm.continuousRecording;
    const recordingCallout = recording
        ? renderCallout({
            title: recording.layout === "SINGLE_FILE" ? "Bildschirmaufzeichnung \u2013 eine Videodatei" : "Bildschirmaufzeichnung \u2013 als geordnete Teile gespeichert",
            body: [recording.statement, recording.audioStatement].filter(Boolean).join(" "),
            tone: "neutral",
        })
        : "";
    // COMBINE — the derived combined review video (when COMPLETED at report time).
    const combined = vm.combinedRecording
        ? renderCallout({
            title: "Zusammengef\u00FChrtes Pr\u00FCfvideo (abgeleitet, kein Original)",
            body: `${combinedRecordingReportLine(vm.combinedRecording, formatTimestampForReportUtc)}. PROOVRA hat es aus den Originalsegmenten zur Pr\u00FCfung erzeugt. Die Originale, ihre Hashwerte und der versiegelte Datensatz bleiben unver\u00E4ndert und bilden weiterhin das Beweismittel.`,
            tone: "neutral",
        })
        : "";
    const rows: KeyValueRow[] = records.flatMap((record) => [
        {
            label: `${record.label} \u2013 gespeicherter Teil ${record.partIndex + 1}`,
            value: [
                record.mimeType ? `Format: ${record.mimeType}` : null,
                record.sizeBytes ? `Size: ${record.sizeBytes} bytes` : null,
            ]
                .filter(Boolean)
                .join(" · ") || "Format nicht aufgezeichnet",
        },
        { label: "SHA-256", value: safe(record.sha256, "Nicht erfasst") },
    ]);
    return renderAppendixSection("Erfassungsdatensatz (systemgeneriert)", "Vom erfassenden PROOVRA-Client erstellt, um die Art der Erfassung zu beschreiben. Er wird mit dem Datensatz aufbewahrt und gehasht und ist kein vom Benutzer eingereichtes Beweismittel.", `${recordingCallout}${combined}${renderKeyValueGrid(rows)}`, { className: "technical-appendix-capture-record-block" });
}
/**
 * Phase D Blocker 3 — render a per-component package-presence flag truthfully.
 *
 *   true  -> the supplied "presentLabel" (e.g. "Present" / "Included").
 *   false -> "Not available".
 *   null  -> "Presence not independently confirmed (legacy package)".
 *
 * The third state is critical: prior to Phase D, packages did not persist
 * per-component artifact presence. Treating those as success would
 * overclaim. Treating them as "Not available" would falsely contradict the
 * archive. We name them honestly.
 */
function renderAppendixSection(title: string, subtitle: string, body: string, opts?: {
    className?: string;
}): string {
    const className = opts?.className ? ` ${escapeHtml(opts.className)}` : "";
    return `
    <section class="technical-appendix-block${className}">
      <div class="technical-appendix-block-head">
        <h3 class="technical-appendix-block-title">${escapeHtml(title)}</h3>
        <div class="technical-appendix-block-subtitle">${escapeHtml(subtitle)}</div>
      </div>
      <div class="technical-appendix-block-body">
        ${body}
      </div>
    </section>
  `;
}
function hasMeaningfulTechnicalValue(value: string | null | undefined): boolean {
    const normalized = englishReportControlText(String(value ?? "")).trim().toLowerCase();
    return Boolean(normalized &&
        normalized !== "n/a" &&
        normalized !== "na" &&
        normalized !== "not recorded" &&
        normalized !== "not reported" &&
        normalized !== "none" &&
        normalized !== "null" &&
        normalized !== "undefined");
}
function hasRecordedPublicAnchoring(vm: ReportViewModel): boolean {
    const rows = vm.technicalAppendix.anchoringRows;
    return rows.some((row) => [
        "Verankerung erfasst am (UTC)",
        "Transaktions-ID der Verankerung",
    ].includes(row.label) && hasMeaningfulTechnicalValue(row.value));
}
function normalizeAnchoringRows(vm: ReportViewModel): KeyValueRow[] {
    const publicAnchoringRecorded = hasRecordedPublicAnchoring(vm);
    return vm.technicalAppendix.anchoringRows
        .filter((row) => hasMeaningfulTechnicalValue(row.value))
        .map((row) => {
        if (englishReportControlText(row.label) === "Anchor Mode" && publicAnchoringRecorded) {
            return { ...row, value: "Bitcoin-Verankerung erfasst" };
        }
        return row;
    });
}
export function renderTechnicalAppendixSection(vm: ReportViewModel): string {
    const hasSignatureRows = Array.isArray(vm.technicalAppendix.signatureRows) &&
        vm.technicalAppendix.signatureRows.some((row) => hasMeaningfulTechnicalValue(row.value));
    const shouldRenderSignature = hasSignatureRows;
    const anchoringRows = normalizeAnchoringRows(vm);
    const filteredIdentityRows = vm.technicalIdentityRows.filter((row) => !englishReportControlText(row.label).toLowerCase().includes("last accessed"));
    const tsaMessageImprint = hasMeaningfulTechnicalValue(vm.technicalAppendix.tsaMessageImprint)
        ? String(vm.technicalAppendix.tsaMessageImprint)
        : "";
    // Phase IA-digest-policy — the timestamped-digest label MUST be
    // sourced from the persisted `tsaInputKind` column (CANONICAL_PACKAGE_SHA256
    // or FILE_SHA256), not hard-coded. The technical-model already maps
    // the kind into `vm.technicalAppendix.timestampDigestLabel`; the
    // fallback below covers the edge case where that field is empty (e.g.
    // a legacy snapshot model). Both paths now go through the same
    // shared helper so a future divergence is caught by the digest-policy
    // tests.
    const timestampDigestLabel = vm.technicalAppendix.timestampDigestLabel ??
        describeTsaDigestSource(vm.technicalAppendix.tsaInputKind ?? null);
    const anchorHash = hasMeaningfulTechnicalValue(vm.technicalAppendix.anchorHash)
        ? String(vm.technicalAppendix.anchorHash)
        : "";
    const otsDetail = hasMeaningfulTechnicalValue(vm.technicalAppendix.otsDetail)
        ? String(vm.technicalAppendix.otsDetail)
        : "";
    // The Digital Signature block is built once and placed ONCE: on the first
    // appendix page, after the Cryptographic Fingerprint, for every acquisition
    // channel (2026-12-04). An intake report used to carry it at the top of the
    // Timestamp & Anchoring page; with the long multipart card above it, the
    // timestamp block did not fit beneath it and the page printed the signature
    // almost alone. Values are unchanged — placement only.
    const signatureBlock = shouldRenderSignature
        ? renderAppendixSection("Digitale Signatur", "Signatur- und Signierschl\u00FCsselreferenzen zur unabh\u00E4ngigen Verifizierung des erfassten Beweiszustands.", `
          ${renderKeyValueGrid(vm.technicalAppendix.signatureRows)}
          ${renderCallout({
            title: "Umgang mit Signaturmaterial",
            body: vm.technicalAppendix.signatureReferenceNote,
            tone: "neutral",
        })}
        `, { className: "technical-appendix-signature-block" })
        : "";
    // Camera/EXIF that did NOT warrant a standalone Technical Summary page (no
    // capture-environment device context — e.g. intake) is a compact appendix
    // subsection, so there is never a mostly-empty standalone page. It follows
    // the signature: the page states identity, fingerprint and signature first.
    const cameraInner = renderTechnicalSummaryAppendixInner(vm);
    const cameraBlock = cameraInner
        ? renderAppendixSection("Metadaten zu Erfassungsger\u00E4t und Kamera", "Vom Erfassungsger\u00E4t in die Datei eingebetteter Ger\u00E4te- und Kamerakontext. Erg\u00E4nzende Informationen f\u00FCr Pr\u00FCfende; sie \u00E4ndern das Integrit\u00E4tsergebnis nicht.", cameraInner, { className: "technical-appendix-camera-block" })
        : "";
    const pages: string[] = [];
    pages.push(renderPageSection("Technischer Anhang \u2013 Identit\u00E4t, Herkunft & Fingerabdruck", `
      <div class="technical-appendix-page technical-appendix-identity-fingerprint-signature-page">
        ${renderAppendixSection("Identit\u00E4t & Herkunft", "Wer das Beweismittel eingereicht hat, welche Identit\u00E4tsstufe erfasst wurde und welcher Arbeitsbereichs- oder Organisationskontext vorhanden ist.", renderKeyValueGrid(filteredIdentityRows), { className: "technical-appendix-identity-block" })}

        ${renderAppendixSection("Kryptografischer Fingerabdruck", "Referenzen zum prim\u00E4ren Hashwert und kanonischen Fingerabdruck zur Identifizierung des aufbewahrten Beweiszustands.", `
            ${renderCallout({
        title: "Einordnung des Fingerabdrucks",
        body: vm.technicalFingerprintNarrative,
        tone: "neutral",
    })}
            ${
    // Wire contract D — digest semantics follow the STORED parts.
    vm.technicalPartCount > 1
        ? renderCallout({
            title: MULTIPART_RECORD_NOTE_TITLE,
            body: MULTIPART_RECORD_NOTE,
            tone: "neutral",
        })
        : ""}
            ${renderKeyValueGrid(vm.technicalAppendix.fingerprintRows)}
          `, { className: "technical-appendix-fingerprint-block" })}

        ${signatureBlock}

        ${cameraBlock}

        ${renderCaptureRecords(vm)}
      </div>
    `, { pageBreakBefore: true, className: "technical-appendix-section" }));
    pages.push(renderPageSection("Technischer Anhang \u2013 Zeitstempel & Verankerung", `
        <div class="technical-appendix-page technical-appendix-timestamp-anchor-page">
          ${renderAppendixSection("Vertrauensw\u00FCrdiger Zeitstempel", timestampDigestLabel.includes("Canonical Package Digest")
        ? "RFC-3161-Zeitstempelmetadaten und Referenz zum gestempelten Hashwert. Dieser ist der zusammengesetzte Hash eines mehrteiligen Datensatzes, nicht der SHA-256-Wert einer einzelnen Datei." : "RFC-3161-Zeitstempelmetadaten und Referenz zum gestempelten SHA-256-Wert der aufbewahrten Originaldatei.", `
              ${renderKeyValueGrid(vm.technicalAppendix.timestampRows)}
              ${tsaMessageImprint
        ? renderMonoBlock(timestampDigestLabel, tsaMessageImprint)
        : ""}
              ${renderCallout({
        title: "Umgang mit Zeitstempelmaterial",
        body: vm.technicalAppendix.timestampReferenceNote,
        tone: "neutral",
    })}
            `, { className: "technical-appendix-timestamp-block" })}

          ${renderAppendixSection("Verankerung", "Mit dem erfassten Hashzustand verbundene OpenTimestamps- und Bitcoin-Verankerungsreferenzen.", `
              ${renderKeyValueGrid(anchoringRows)}

              ${
    // The proof's committed digest is already a row of the table above.
    anchorHash
        ? `
                    <div class="technical-mono-grid">
                      ${renderMonoBlock("Verankerungs-Hash", anchorHash)}
                    </div>
                  `
        : ""}

              ${otsDetail
        ? renderCallout({
            title: vm.technicalAppendix.otsDetailTitle ?? "Verankerungsdetails",
            body: otsDetail,
            tone: vm.technicalAppendix.otsDetailTone ?? "neutral",
        })
        : ""}
            `, { className: "technical-appendix-anchoring-block" })}
        </div>
      `, { pageBreakBefore: true, className: "technical-appendix-section" }));
    return pages.join("");
}
