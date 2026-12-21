// GENERATED: source-bound German display literals; original record expressions stay unchanged.
import {englishReportControlText} from "../../owned-german-copy.js";
import { ReportViewModel, TimelineRow } from "../../types.js";
import { escapeHtml } from "../formatters.js";
import { renderCallout, renderPageSection } from "../ui.js";
/** The custody introduction, in full. */
export const CUSTODY_INTRO = "Dieses PDF zeigt eine ausgew\u00E4hlte forensische Teilmenge in Kettenreihenfolge. Das Verifizierungspaket enth\u00E4lt die vollst\u00E4ndige Beweismittelkette, Hashwerte und Zugriffsaufzeichnungen.";
/**
 * Items rendered so that neither end of a list is stranded alone on a page:
 * the first two and the last two travel together (break-inside: avoid).
 */
export function keepEndsTogether(items: string[], className: string): string {
    if (items.length < 4)
        return `<div class="${className} report-keep-together">${items.join("")}</div>`;
    const head = items.slice(0, 2).join("");
    const body = items.slice(2, -2).join("");
    const tail = items.slice(-2).join("");
    return `<div class="${className} report-keep-together">${head}</div>${body}<div class="${className} report-keep-together">${tail}</div>`;
}
function renderLifecycleSummary(vm: ReportViewModel): string {
    const anchoringStatus = vm.storageRows.find((row) => englishReportControlText(row.label) === "Bitcoin Anchoring Status")?.value;
    const timestampStatus = vm.storageRows.find((row) => englishReportControlText(row.label) === "RFC 3161 Status")?.value;
    // The canonical Bitcoin anchoring label ("Bitcoin anchored", "Bitcoin
    // anchoring pending", …), the same state the trust card shows.
    const anchoringStep = String(anchoringStatus ?? "Bitcoin-Verankerung nicht verf\u00FCgbar");
    return `
    <div class="custody-lifecycle-summary">
      <div class="custody-lifecycle-label">Lebenszykluszusammenfassung</div>
      <div class="custody-lifecycle-flow">
        <span>Erstellt</span>
        <span>Identit\u00E4t erfasst</span>
        <span>Upload abgeschlossen</span>
        <span>Signiert</span>
        <span>${
    // "Timestamped" only for a VALIDATED token (the presented status).
    englishReportControlText(String(timestampStatus ?? "")).toUpperCase() === "STAMPED" ||
        /validated/i.test(englishReportControlText(String(timestampStatus ?? ""))) && !/not validated/i.test(englishReportControlText(String(timestampStatus ?? "")))
        ? "Mit Zeitstempel" : "Zeitstempel nicht validiert"}</span>
        <span>Gesperrt</span>
        <span>Bericht erstellt</span>
        <span>${escapeHtml(anchoringStep)}</span>
      </div>
    </div>
  `;
}
function isOtsPendingRow(row: TimelineRow): boolean {
    const text = `${englishReportControlText(row.eventLabel)} ${englishReportControlText(row.summary)}`.toLowerCase();
    return ((text.includes("opentimestamp") || text.includes("ots")) &&
        text.includes("pending"));
}
function hasAnchoringCompletion(rows: TimelineRow[]): boolean {
    return rows.some((row) => {
        const text = `${englishReportControlText(row.eventLabel)} ${englishReportControlText(row.summary)}`.toLowerCase();
        // A later OTS custody event that recorded a Bitcoin attestation (or the
        // independent chain verification of one) — the wording comes from the
        // shared otsCustodyEventLines authority.
        return (text.includes("bitcoin attestation recorded") ||
            text.includes("independently verified against the bitcoin main chain"));
    });
}
function renderForensicTimeline(rows: TimelineRow[], opts: {
    sequenceOffset: number;
    anchoringCompletesLater: boolean;
    pendingNoteAlreadyRendered: boolean;
}): {
    html: string;
    pendingNoteRendered: boolean;
} {
    let pendingNoteRendered = opts.pendingNoteAlreadyRendered;
    if (rows.length === 0) {
        return { html: "", pendingNoteRendered };
    }
    const items = rows.map((row, index) => {
        const displaySequence = String(opts.sequenceOffset + index + 1);
        const shouldShowPendingNote = !pendingNoteRendered &&
            opts.anchoringCompletesLater &&
            isOtsPendingRow(row);
        if (shouldShowPendingNote)
            pendingNoteRendered = true;
        return `
            <article class="timeline-card custody-forensic-event">
              <div class="timeline-seq">${escapeHtml(displaySequence)}</div>
              <div class="timeline-content">
                <div class="timeline-top">
                  <div class="timeline-event">${escapeHtml(row.eventLabel)}</div>
                  <div class="timeline-time">${escapeHtml(row.atUtc)}</div>
                </div>
                <div class="timeline-summary">${escapeHtml(row.summary)}</div>
                ${shouldShowPendingNote
            ? "\n                      <div class=\"custody-inline-note\">\n                        Ein sp\u00E4teres OpenTimestamps-Ereignis erfasst eine Bitcoin-Best\u00E4tigung.\n                      </div>\n                    " : ""}
              </div>
            </article>
          `;
    });
    const html = `<div class="timeline-list custody-forensic-timeline">${keepEndsTogether(items, "custody-timeline-group")}</div>`;
    return { html, pendingNoteRendered };
}
export function renderCustodySection(vm: ReportViewModel): string {
    if (vm.forensicRows.length === 0) {
        return renderPageSection("Verwahrungskette", `
        <div class="custody-page">
          <div class="custody-intro">${escapeHtml(CUSTODY_INTRO)}</div>
          ${renderCallout({
            title: "Keine forensischen Verwahrungsereignisse zur\u00FCckgegeben",
            body: "Dieser Bericht hat keine forensischen Verwahrungsereignisse f\u00FCr diesen Datensatz erhalten. Dies beweist nicht, dass keine Handhabung stattgefunden hat.",
            tone: "warning",
        })}
        </div>
      `, { pageBreakBefore: true, className: "custody-section" });
    }
    // ONE flowing timeline: it continues onto as many pages as it needs, and
    // no page is cut to a fixed number of events.
    const timeline = renderForensicTimeline(vm.forensicRows, {
        sequenceOffset: 0,
        anchoringCompletesLater: hasAnchoringCompletion(vm.forensicRows),
        pendingNoteAlreadyRendered: false,
    });
    return renderPageSection("Verwahrungskette", `
      <div class="custody-page">
        <div class="custody-intro">${escapeHtml(CUSTODY_INTRO)}</div>
        ${renderLifecycleSummary(vm)}
        <div class="custody-timeline-panel">
          ${timeline.html}
        </div>
      </div>
    `, { pageBreakBefore: true, className: "custody-section" });
}
