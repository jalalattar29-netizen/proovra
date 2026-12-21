// GENERATED: source-bound German display literals; original record expressions stay unchanged.
/**
 * UC-4 — Report section: Machine-Derived Review Materials.
 *
 * Bounded, provenance-only summary of the DERIVED screen-intelligence layer:
 * coverage, counts and transformation versions. It NEVER reproduces reconstructed
 * conversation text, OCR text or keyframe images — the Report distinguishes what
 * PROOVRA ACQUIRED (ORIGINAL integrity facts) from what PROOVRA DERIVED, and this
 * section is strictly the latter. Returns "" when there is no derived review, so
 * a report for evidence without UC-4 renders byte-identical to before.
 */
import type { ScreenOcrCounts, ScreenOcrOutcome } from "@proovra/shared";
import { escapeHtml } from "../formatters.js";
import { renderCallout, renderPageSection } from "../ui.js";
export type DerivedReviewSection = {
    coverage: "COMPLETE" | "PARTIAL";
    ocrEnabled: boolean;
    /**
     * UC-DER-008 — WHY OCR did or did not run, when the descriptor recorded it.
     * Policy-off and engine-missing are different facts; absent, the section
     * falls back to the runtime limitation and otherwise claims neither.
     */
    ocrStatus?: "ENABLED" | "DISABLED_BY_POLICY" | "RUNTIME_UNAVAILABLE";
    /**
     * AUD-003 — what OCR produced and the per-keyframe counts behind it. When
     * present the OCR chip states the OUTCOME, never just "enabled".
     */
    ocrOutcome?: ScreenOcrOutcome;
    ocrCounts?: ScreenOcrCounts;
    /** AUD-019 — the language model(s) OCR actually ran with, and any missing. */
    ocrLanguage?: string | null;
    ocrLanguagesMissing?: ReadonlyArray<string>;
    acquisitionComplete: boolean;
    sourcePartCount: number;
    keyframeCount: number;
    observationCount: number;
    blockCount: number;
    transformationVersions: {
        keyframe: string;
        ocr: string;
        reconstruction: string;
    };
    limitations: ReadonlyArray<string>;
    generatedAtUtc: string;
    /**
     * UC-DER-015 — SHA-256 of the exact reconstruction descriptor bytes these
     * figures were read from; with generatedAtUtc it binds the report to one
     * descriptor across regenerations.
     */
    descriptorSha256?: string | null;
};
/** AUD-003 — the OCR outcome in plain words. Never stronger than the counts. */
const OCR_OUTCOME_LABELS: Record<ScreenOcrOutcome, string> = {
    TEXT_FOUND: "Text erkannt",
    NO_TEXT_PRESENT: "auf allen Schl\u00FCsselbildern ausgef\u00FChrt, kein Text erkannt",
    PARTIAL_FAILURE: "bei einigen Schl\u00FCsselbildern fehlgeschlagen",
    ATTEMPTED_ALL_FAILED: "auf allen Schl\u00FCsselbildern fehlgeschlagen \u2013 kein Text gelesen",
    NO_FRAMES_PROCESSED: "kein Schl\u00FCsselbild verarbeitet",
    OCR_DISABLED: "durch die Arbeitsbereichsrichtlinie deaktiviert",
    ENGINE_UNAVAILABLE: "Engine nicht verf\u00FCgbar",
    LANGUAGE_UNAVAILABLE: "Sprachmodell nicht verf\u00FCgbar",
};
export function renderDerivedReviewSection(section: DerivedReviewSection | null): string {
    if (!section)
        return "";
    // Nothing meaningful to report — no keyframes and no reconstructed blocks.
    if (section.keyframeCount === 0 && section.blockCount === 0)
        return "";
    const intro = renderCallout({
        tone: "neutral",
        title: "Maschinell abgeleitetes Pr\u00FCfmaterial \u00B7 keine erfassten Beweismittel",
        body: "Die folgenden Zahlen beschreiben ABGELEITETES Pr\u00FCfmaterial, das PROOVRA aus " + "den ORIGINALEN Bildschirmbeweismitteln erzeugt hat: eine begrenzte Menge von Schl\u00FCsselbildern, lokal maschinell extrahierter " + "Text (OCR) und eine rekonstruierte Lesereihenfolge. Sie sind mit den Quellen verkn\u00FCpft und " + "erneut erzeugbar. Sie sind KEINE urspr\u00FCngliche Erfassung: Eine sichtbare Absenderbezeichnung ist " + "keine verifizierte Identit\u00E4t, ein angezeigter Zeitstempel keine vom Anbieter verifizierte " + "Zeit und maschinell extrahierter Text keine verifizierte Wahrheit. Dieser Abschnitt " + "nennt nur Anzahlen und Abdeckung. Er gibt niemals rekonstruierte " + "Gespr\u00E4che oder OCR-Texte wieder.",
    });
    const coverageChip = section.coverage === "COMPLETE"
        ? "<span class=\"redaction-chip\">Abdeckung: VOLLST\u00C4NDIG</span>" : "<span class=\"redaction-chip\">Abdeckung: TEILWEISE</span>";
    const ocrState = section.ocrStatus ??
        (section.ocrEnabled
            ? "ENABLED"
            : section.limitations.includes("RECONSTRUCTION_OCR_RUNTIME_UNAVAILABLE")
                ? "RUNTIME_UNAVAILABLE"
                : null);
    const ocrLabel = section.ocrOutcome
        ? OCR_OUTCOME_LABELS[section.ocrOutcome]
        : ocrState === "ENABLED"
            ? "enabled" : ocrState === "DISABLED_BY_POLICY"
            ? "durch die Arbeitsbereichsrichtlinie deaktiviert" : ocrState === "RUNTIME_UNAVAILABLE"
            ? "Engine nicht verf\u00FCgbar" : "nicht ausgef\u00FChrt";
    const counts = section.ocrCounts;
    const ocrCountsBlock = counts
        ? `<p class="muted small">
        <span class="redaction-chip">OCR-Schl\u00FCsselbilder versucht: ${counts.keyframesAttempted}</span>
        <span class="redaction-chip">gelesen: ${counts.keyframesSucceeded}</span>
        <span class="redaction-chip">fehlgeschlagen: ${counts.keyframesFailed}</span>${section.ocrLanguage
            ? ` <span class="redaction-chip">OCR-Sprache: ${escapeHtml(section.ocrLanguage)}</span>` : ""}${section.ocrLanguagesMissing && section.ocrLanguagesMissing.length > 0
            ? ` <span class="redaction-chip">Sprachmodelle nicht installiert: ${escapeHtml(section.ocrLanguagesMissing.join(", "))}</span>` : ""}
      </p>` : "";
    const limitationsBlock = section.limitations.length > 0
        ? `<p class="muted small">Einschr\u00E4nkungen: ${section.limitations
            .map((l) => `<span class="redaction-chip">${escapeHtml(l)}</span>`)
            .join(" ")}</p>` : "";
    return renderPageSection("Maschinell abgeleitete Pr\u00FCfmaterialien", `
      ${intro}
      <p class="muted small">
        ${coverageChip}
        <span class="redaction-chip">OCR: ${ocrLabel}</span>
        <span class="redaction-chip">Erfassung: ${section.acquisitionComplete ? "complete" : "interrupted"}</span>
      </p>
      ${ocrCountsBlock}
      <p class="muted small">
        <span class="redaction-chip">Quellteile: ${section.sourcePartCount}</span>
        <span class="redaction-chip">Schl\u00FCsselbilder: ${section.keyframeCount}</span>
        <span class="redaction-chip">Beobachtungen: ${section.observationCount}</span>
        <span class="redaction-chip">Rekonstruierte Bl\u00F6cke: ${section.blockCount}</span>
      </p>
      <p class="muted small">
        Transformationen:
        <span class="redaction-chip">${escapeHtml(section.transformationVersions.keyframe)}</span>
        <span class="redaction-chip">${escapeHtml(section.transformationVersions.ocr)}</span>
        <span class="redaction-chip">${escapeHtml(section.transformationVersions.reconstruction)}</span>
      </p>
      ${limitationsBlock}
      <p class="muted small" data-derived-review-binding>
        Rekonstruktionsbeschreibung erstellt ${escapeHtml(section.generatedAtUtc)}${section.descriptorSha256
        ? ` \u00B7 SHA-256 <span class="mono">${escapeHtml(section.descriptorSha256)}</span>` : ""}
      </p>
      <p class="muted small">
        Die Rekonstruktionsabdeckung ist von der Vollst\u00E4ndigkeit der Erfassung getrennt. Eine unterbrochene Aufnahme wird niemals als vollst\u00E4ndiges Gespr\u00E4ch rekonstruiert. Die vollst\u00E4ndige quellenbezogene Pr\u00FCfung ist im Beweismittel-Inspector verf\u00FCgbar.
      </p>
    `);
}
