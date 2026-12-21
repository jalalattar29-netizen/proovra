// GENERATED: source-bound German display literals; original record expressions stay unchanged.
import {ownedReportText} from "../../owned-german-copy.js";
import { ReportViewModel } from "../../types.js";
import { escapeHtml } from "../formatters.js";
import { CAPTURE_LOCATION_REPORT_MAP_UNAVAILABLE_LABEL, captureCompletenessNote, captureCompletenessRows, redactCapturedPageAddress } from "@proovra/shared";
import { getCaptureContextTimestampLabel, captureMethodDisplayLabel } from "@proovra/shared-runtime/technical-metadata";
import { renderPageSection, renderSignalCardGrid, renderKeyValueGrid, renderFieldGrid } from "../ui.js";
import { supersessionStatement } from "../required-statements.js";
import { buildSignalCards } from "../signal-cards.js";
import { INTAKE_CONTRIBUTOR_IDENTITY_LABEL } from "../technical-model.js";
/**
 * Server-time label for the capture location panel — never says "intake" for
 * non-intake (web/mobile) evidence. Uppercased to match the panel styling.
 */
function captureTimestampLabel(vm: ReportViewModel): string {
    const a = vm.meta.acquisition;
    return getCaptureContextTimestampLabel({
        acquisitionMode: vm.meta.acquisitionMode ?? null,
        isIntake: a?.isIntake ?? false,
    });
}
/**
 * An UPDATED report says, in one line, which version it supersedes and which
 * canonical facts changed (or that none did). The earlier version is unchanged.
 */
function renderSupersession(vm: ReportViewModel): string {
    const s = vm.supersession;
    if (!s)
        return "";
    const what = s.changes.length
        ? `Changed: ${s.changes.map((c) => c.replace(/.$/, "")).join("; ")}.`
        : "Auf Anfrage neu ausgestellt; keine Verifizierungsfakten ge\u00E4ndert.";
    return `
    <section class="capture-context-panel report-supersession-panel" data-report-supersession>
      <div class="executive-confirmation-kicker">Aktualisierter Bericht</div>
      <div class="capture-context-note">${escapeHtml(supersessionStatement(s.previousVersion))}. ${escapeHtml(what)}</div>
    </section>
  `;
}
/**
 * UC-PROV-003 — what the capture client reported about this capture, as
 * validated at seal: the page URL and title (owner artifact), the client and
 * its version, the client-reported capture window, completeness, a page that
 * changed during capture and every limitation the client detected. Labelled
 * as reported by the capture client; none of it is proven by PROOVRA.
 */
function renderCaptureManifestFacts(vm: ReportViewModel): string {
    const f = vm.captureManifest;
    if (!f)
        return "";
    const humanise = (code: string) => {
        const s = code.replace(/_/g, " ").toLowerCase();
        return s.charAt(0).toUpperCase() + s.slice(1);
    };
    const rows: Array<[
        string,
        string
    ]> = [];
    // B4-F-102 (free audit 0ea0) — never a credential/signature value or a fragment.
    if (f.web?.sourceUrlPrivate)
        rows.push(["URL der erfassten Seite", redactCapturedPageAddress(f.web.sourceUrlPrivate)]);
    if (f.web?.titlePrivate)
        rows.push(["Seitentitel", f.web.titlePrivate]);
    const browser = [f.client.browserName, f.client.browserVersion].filter(Boolean).join(" ");
    rows.push([
        "Erfassungsclient",
        `${f.client.kind === "BROWSER_EXTENSION" ? "PROOVRA-Browsererweiterung" : "PROOVRA-App"} ${f.client.appVersion}${browser ? ` · ${browser}` : ""}${f.client.platform ? ` · ${f.client.platform}` : ""}`,
    ]);
    rows.push(["Erfassungszeitraum", `${f.clientCaptureWindow.startedAtUtc} – ${f.clientCaptureWindow.endedAtUtc}`]);
    // AUD-017 — THE shared completeness wording (client-reported, delivered of recorded).
    for (const r of captureCompletenessRows(f))
        rows.push([r.label, r.value]);
    const completenessNote = captureCompletenessNote(f);
    if (f.web?.pageMutatedDuringCapture)
        rows.push(["Seite w\u00E4hrend der Erfassung ge\u00E4ndert", "Ja"]);
    if (f.limitations.length > 0)
        rows.push(["Festgestellte Einschr\u00E4nkungen", f.limitations.map(humanise).join(", ")]);
    const items = rows
        .map(([k, v]) => `<li><strong>${escapeHtml(k)}:</strong> ${escapeHtml(v)}</li>`)
        .join("");
    return `
      <div class="capture-context-note" data-capture-manifest="${f.reportedComplete ? "complete" : "partial"}">
        <strong>Vom Erfassungsclient gemeldet</strong> (bei Versiegelung auf Struktur gepr\u00FCft; nicht durch PROOVRA nachgewiesen)${f.reportedComplete ? "" : " \u2013 der Client meldete diese Erfassung als NICHT vollst\u00E4ndig"}:
        <ul class="acquisition-limitations">${items}</ul>${completenessNote ? `<div class="capture-context-note" data-capture-completeness-note>${escapeHtml(completenessNote)}</div>` : ""}
      </div>`;
}
/**
 * Capture-device rows for the UNIFIED Executive Summary grid. Returned for
 * normal desktop/browser capture where there is NO camera EXIF (mobile EXIF
 * device/camera is shown on the Technical Summary page) and NOT an intake
 * (intake submission context lives in the Evidence Acquisition table). These
 * rows are merged with the Evidence Overview into a single field-card grid.
 */
function buildCaptureDeviceRows(vm: ReportViewModel): Array<{
    label: string;
    value: string;
}> {
    const ts = vm.technicalSummary;
    if (!ts)
        return [];
    if (vm.meta.acquisition?.isIntake)
        return [];
    const ce = ts.captureEnvironment;
    const hasExif = Boolean(ts.exif && ts.exif.exifPresent);
    if (hasExif || !ce)
        return [];
    const titleCaseWord = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
    const rows: Array<{
        label: string;
        value: string;
    }> = [];
    const push = (label: string, value: string | null | undefined) => {
        const v = (value ?? "").trim();
        if (v && v.toUpperCase() !== "UNKNOWN")
            rows.push({ label, value: v });
    };
    // UC-PROV-005 — the SUBMISSION environment (the uploading browser's
    // User-Agent), never presented as the capture device.
    push("Betriebssystem beim Upload (User-Agent)", [ce.osName, ce.osVersion].filter(Boolean).join(" ") || null);
    push("Ger\u00E4teklasse beim Upload (User-Agent)", ce.deviceClass ? titleCaseWord(ce.deviceClass) : null);
    push("Browser beim Upload (User-Agent)", [ce.browserName, ce.browserVersion].filter(Boolean).join(" ") || null);
    // UC-0 — the acquisition authority, not the environment's legacy labels.
    push("Eingereicht \u00FCber", ownedReportText(captureMethodDisplayLabel({ acquisitionMode: vm.meta.acquisitionMode ?? null })));
    push("Zeitzone (vom Upload-Browser gemeldet)", ce.timezone);
    return rows;
}
/**
 * Unified Executive Summary metadata grid — a single two-column field-card
 * grid that merges the Capture Device rows and the Evidence Overview rows.
 * Replaces the old separate one-column Capture Device table and two-column
 * key/value Evidence table. Empty/"N/A" fields are omitted; cards never split
 * across a page boundary.
 */
function renderUnifiedExecutiveGrid(deviceRows: Array<{
    label: string;
    value: string;
}>, overviewRows: Array<{
    label: string;
    value: string;
}>): string {
    const rows = [...deviceRows, ...overviewRows].filter((r) => {
        const v = (r.value ?? "").trim();
        return v !== "" && v.toUpperCase() !== "N/A";
    });
    if (rows.length === 0)
        return "";
    return `<section class="executive-unified-grid">${renderKeyValueGrid(rows)}</section>`;
}
function findRowValue(rows: Array<{
    label: string;
    value: string;
}>, label: string, fallback = "N/A"): string {
    return rows.find((row) => row.label === label)?.value ?? fallback;
}
/**
 * The Executive Summary LEAD ITEM is a DOCUMENT SUMMARY field: it always
 * displays exactly ONE canonical lead item, regardless of how many items are
 * marked primary. This applies to every report path (web / mobile / secure
 * capture / intake). Multiple-primary support, roles, and the Evidence Gallery
 * are unchanged — this only controls the compact summary label.
 *
 *   - Multiple explicit primary items → the FIRST primary's filename (never the
 *     full list), with an optional "Primary evidence set: N items" note line.
 *   - Single primary item → "<filename> • <kind>" (unchanged).
 *   - No explicit primary → existing lead/default fallback (unchanged).
 */
function formatExecutiveLeadItem(vm: ReportViewModel): string {
    // Multiple-primary case: build-view-model emits a single canonical lead.
    const execLead = findRowValue(vm.executiveRows, "F\u00FChrendes Element der Zusammenfassung", "");
    if (execLead) {
        const size = findRowValue(vm.executiveRows, "Umfang des prim\u00E4ren Satzes in der Zusammenfassung", "");
        const count = Number(size);
        return count > 1
            ? `${execLead} Prim\u00E4rer Beweismittelsatz: ${count} Elemente` : execLead;
    }
    // Single / fallback case — unchanged behavior ("<filename> • <kind>").
    const leadItemName = findRowValue(vm.executiveRows, "F\u00FChrendes Pr\u00FCfelement", "");
    const leadItemType = findRowValue(vm.executiveRows, "Typ des f\u00FChrenden Elements", "");
    return leadItemName && leadItemType
        ? `${leadItemName} • ${leadItemType}`
        : leadItemName || leadItemType || "Nicht erfasst";
}
/**
 * Compact Evidence Acquisition table — how the evidence reached PROOVRA.
 * Lives INSIDE the Executive Summary (above the capture location panel), NOT a new page
 * or section. Public-safe: NO recipient value, NO provider IDs. Only
 * meaningful rows render; returns "" when there is nothing to show.
 */
function renderEvidenceAcquisition(vm: ReportViewModel): string {
    const a = vm.meta.acquisition;
    // Intake-only. Normal web / mobile capture never shows this section.
    if (!a || !a.isIntake)
        return "";
    // Two-column field-card grid — same enterprise style as the Web Capture
    // Executive Summary metadata grid (label above value). MAX 5 fields to keep
    // the Executive Summary from overflowing. NEVER any recipient value (phone/
    // email/masked/hash) or provider ID — those are not in this list and live
    // only in the package/internal surfaces. Location is NOT here — it belongs
    // to the capture location panel.
    const grid = renderFieldGrid([
        { label: "Erfassungsmethode", value: a.method },
        { label: "\u00DCbermittlungsweg", value: a.deliveryChannel },
        { label: "Einreichungsart", value: a.submissionType },
        {
            label: "Einreichungsstatus",
            value: a.submissionStatus.length
                ? a.submissionStatus.join(" • ")
                : null,
        },
        { label: "Einwilligung", value: a.consentAccepted === true ? "Akzeptiert" : null },
    ], { className: "evidence-acquisition-grid" });
    if (!grid)
        return "";
    return `
    <section class="capture-context-panel evidence-acquisition-panel">
      <div class="capture-context-header">
        <div class="executive-confirmation-kicker">Beweismittel\u00FCbernahme</div>
      </div>
      ${grid}
    </section>
  `;
}
/**
 * THE RECORDED CAPTURE FACTS on the Executive Summary (2026-10-14): the stored
 * location (map and coordinates from the same stored values) and what the
 * capture client reported. A record with neither prints no panel at all — no
 * heading, no "not recorded" line and no observation-boundary sentence; the
 * canonical facts and the verification package are unchanged.
 *
 * (2026-10-16) Location is stated through the canonical location state. When
 * no coordinates are shown but the record holds a recorded fact about location
 * (a request that was declined or produced nothing, stored coordinates that
 * failed validation, or a plan that required it), that fact is ONE row — the
 * canonical label — never an empty map. Plain absence (NOT_RECORDED: a legacy
 * record or client that recorded no outcome at all) still prints nothing.
 * Every recorded outcome prints: declined, unavailable, timed out, not
 * included by the submitter, and WITHHELD for an audience that may not see
 * stored coordinates — a withheld location is never silence.
 */
function renderLocationStateRow(vm: ReportViewModel): string {
    const ls = vm.meta.locationState;
    if (!ls || ls.state === "RECORDED")
        return "";
    const requirementUnmet = ls.requirement?.unmet === true;
    if (ls.state === "NOT_RECORDED" && !requirementUnmet)
        return "";
    const detail = [ls.detail, requirementUnmet ? ls.requirement?.label : null].filter(Boolean).join(" ");
    return `
      <div class="capture-context-row" data-capture-location="${escapeHtml(ls.state.toLowerCase())}">
        <div class="capture-context-label">Standort</div>
        <div class="capture-context-value" data-capture-field="Location">${escapeHtml(ls.label)}${detail ? ` · ${escapeHtml(detail)}` : ""}</div>
      </div>`;
}
function renderCaptureLocation(vm: ReportViewModel): string {
    const cc = vm.meta.captureContext;
    const manifest = renderCaptureManifestFacts(vm);
    const stateRow = cc ? "" : renderLocationStateRow(vm);
    if (!cc && !manifest && !stateRow)
        return "";
    const location = cc
        ? `
      <div class="capture-context-header">
        <div class="executive-confirmation-kicker">${escapeHtml(cc.title ?? "Aufnahmeort")}</div>
        <div class="capture-context-intro">${escapeHtml(cc.description)}</div>
      </div>
      <div class="capture-context-layout${cc.map ? "" : " capture-context-layout-no-map"}" data-capture-location="recorded" data-capture-map="${cc.map ? "rendered" : "unavailable"}">
        ${cc.map
            ? `<figure class="capture-context-map-shell">
          <img class="capture-context-map" src="${escapeHtml(cc.map.dataUrl)}" alt="Street map centred on the recorded location, with its accuracy radius" />
          <figcaption class="capture-context-map-attribution">${escapeHtml(cc.map.attribution)}</figcaption>
        </figure>`
            : `<div class="capture-context-map-unavailable">
          <div class="capture-context-label">${escapeHtml(CAPTURE_LOCATION_REPORT_MAP_UNAVAILABLE_LABEL)}</div>
          <div class="capture-context-map-unavailable-note">${escapeHtml(cc.mapUnavailableNote)}</div>
        </div>`}
        <div class="capture-context-metadata">
          ${[
            ["Standort", cc.statusLabel],
            ["Breitengrad", cc.lat],
            ["L\u00E4ngengrad", cc.lng],
            ["Genauigkeitsradius", cc.accuracyRadius],
            [captureTimestampLabel(vm), cc.capturedAtLabel],
            ["Quelle", cc.sourceLabel],
        ]
            .map(([label, value]) => `
                <div class="capture-context-row">
                  <div class="capture-context-label">${escapeHtml(label)}</div>
                  <div class="capture-context-value" data-capture-field="${escapeHtml(label)}">${escapeHtml(value)}</div>
                </div>`)
            .join("")}
        </div>
      </div>
      <div class="capture-context-note">${escapeHtml(cc.legalBoundary)}</div>`
        : "";
    return `
    <section class="capture-context-panel" data-capture-context>
      ${location}
      ${stateRow}
      ${manifest}
    </section>
  `;
}
function renderTrustSignalAnalysisPage(vm: ReportViewModel): string {
    return renderPageSection("Analyse der Vertrauenssignale", `
      <div class="trust-signal-analysis-page">
        ${renderSupersession(vm)}
        <section class="trust-signal-analysis-hero">
          <div class="executive-confirmation-kicker">Pr\u00FCfung der Verifizierungsebenen</div>
          <div class="executive-confirmation-title">Verifizierungsebenen des Beweismitteldatensatzes</div>
        </section>
        ${renderSignalCardGrid(buildSignalCards(vm))}
      </div>
    `, { pageBreakBefore: true, className: "trust-signal-analysis-section" });
}
function renderCourtReviewIndexPage(vm: ReportViewModel): string {
    return renderPageSection("Technischer Pr\u00FCfindex", `
      <div class="trust-signal-analysis-page court-review-index-page">
        <section class="trust-signal-analysis-hero">
          <div class="executive-confirmation-kicker">Pr\u00FCf\u00FCbersicht</div>
          <div class="executive-confirmation-title">
            Kontrollpunkte f\u00FCr rechtliche, forensische und technische Pr\u00FCfungen
          </div>
          <div class="executive-confirmation-body">
            Diese Seite b\u00FCndelt die wichtigsten Pr\u00FCfpunkte, die Bericht, aufbewahrte Beweismittel, kryptografische Materialien, Verwahrungshistorie, Verifizierungspaket und technischen Anhang verbinden. Sie ist eine Orientierung f\u00FCr Pr\u00FCfpersonen und keine rechtliche Schlussfolgerung.
          </div>
        </section>

        <section class="executive-trust-decision-panel">
          ${renderKeyValueGrid(vm.meta.courtAppendixRows ?? [])}
        </section>

      </div>
    `, {
        pageBreakBefore: true,
        className: "court-review-index-section",
    });
}
export function renderExecutiveSummarySection(vm: ReportViewModel): string {
    const leadItemValue = formatExecutiveLeadItem(vm);
    const isIntake = vm.meta.acquisitionMode === "SECURE_INTAKE_LINK" || vm.meta.acquisition?.isIntake === true;
    const executiveRows = [
        {
            label: "Beweismitteltyp",
            value: findRowValue(vm.executiveRows, "Beweismitteltyp"),
        },
        {
            label: "Elemente insgesamt",
            value: findRowValue(vm.executiveRows, "Anzahl der Elemente"),
        },
        {
            label: "Beweismittelstruktur",
            value: findRowValue(vm.executiveRows, "Beweismittelstruktur"),
        },
        {
            label: "Gesamtgr\u00F6\u00DFe",
            value: findRowValue(vm.executiveRows, "Gesamtgr\u00F6\u00DFe des Inhalts"),
        },
        ...(isIntake
            ? [
                { label: "Datensatz erstellt (Server-UTC)", value: findRowValue(vm.executiveRows, "Datensatz erstellt (Server-UTC)") },
                { label: "Upload abgeschlossen (Server-UTC)", value: findRowValue(vm.executiveRows, "Upload abgeschlossen (Server-UTC)") },
                { label: "Intake eingereicht (Server-UTC)", value: findRowValue(vm.executiveRows, "Intake eingereicht (Server-UTC)") },
                { label: "Signiert (Server-UTC)", value: findRowValue(vm.executiveRows, "Signiert (Server-UTC)") },
            ]
            : [{
                    label: "Vom Server empfangen und signiert (UTC)",
                    value: [
                        findRowValue(vm.executiveRows, "Bei Einreichung erfasst (Server-UTC)", ""),
                        findRowValue(vm.executiveRows, "Signiert (Server-UTC)", ""),
                    ].filter(Boolean).join(" / ") || "Nicht erfasst",
                }]),
        {
            label: "Aufnahmezeit",
            value: findRowValue(vm.executiveRows, "Aufnahmezeit (Client-Angabe)", "Erfassungszeit nicht verf\u00FCgbar"),
        },
        {
            label: "Eingereicht von",
            value: findRowValue(vm.executiveRows, "Eingereicht von"),
        },
        {
            label: "Organisation / Arbeitsbereich",
            value: findRowValue(vm.executiveRows, "Organisation / Arbeitsbereich"),
        },
        ...(isIntake
            ? [
                { label: "Kontoauthentifizierung der anfragenden Person", value: findRowValue(vm.reviewReadinessRows, "Identit\u00E4tsstufe") },
                { label: "Identit\u00E4tspr\u00FCfung der beitragenden Person", value: INTAKE_CONTRIBUTOR_IDENTITY_LABEL },
            ]
            : [{ label: "Identit\u00E4tsstufe", value: findRowValue(vm.reviewReadinessRows, "Identit\u00E4tsstufe") }]),
        { label: "Arbeitsbereichstyp", value: findRowValue(vm.reviewReadinessRows, "Arbeitsbereichstyp", "") },
        {
            label: "F\u00FChrendes Element",
            value: leadItemValue,
        },
    ].filter((row) => row.value !== "");
    // Phase D Blocker 4 — render the executiveConclusion callout from the
    // view model (truth-model.buildExecutiveConclusion). The viewmodel
    // computed it from the verified state of the recorded integrity, but
    // no template was rendering it before this pass. Both the report cover
    // and the executive summary should make the conclusion explicit so a
    // reviewer scanning the front of the PDF cannot miss it. Using the
    // computed callout (not hard-coded copy) preserves the verified-vs-
    // reviewable two-state honest wording from truth-model.
    const conclusion = vm.executiveConclusion;
    const conclusionToneClass = conclusion.tone === "success"
        ? "tone-success"
        : conclusion.tone === "warning"
            ? "tone-warning"
            : conclusion.tone === "danger"
                ? "tone-danger"
                : "tone-neutral";
    const executivePage = renderPageSection("Zusammenfassung", `
      <div class="executive-summary-page executive-summary-page-enterprise">
        <section class="executive-confirmation-card executive-conclusion-card ${escapeHtml(conclusionToneClass)}">
          <div class="executive-confirmation-kicker">${escapeHtml(conclusion.title)}</div>
          <div class="executive-confirmation-body">
            ${escapeHtml(conclusion.body)}
          </div>
        </section>

        ${renderEvidenceAcquisition(vm)}

        ${renderCaptureLocation(vm)}

        ${renderUnifiedExecutiveGrid(buildCaptureDeviceRows(vm), executiveRows)}

      </div>
    `, { className: "executive-summary-section" });
    return `${executivePage}${renderTrustSignalAnalysisPage(vm)}${renderCourtReviewIndexPage(vm)}`;
}
