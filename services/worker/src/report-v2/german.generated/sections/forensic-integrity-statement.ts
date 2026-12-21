// GENERATED: source-bound German display literals; original record expressions stay unchanged.
import {englishReportControlText} from "../../owned-german-copy.js";
import { ReportViewModel } from "../../types.js";
import { escapeHtml } from "../formatters.js";
import { renderBulletList, renderCallout, renderPageSection } from "../ui.js";
function renderWorkflowStep(params: {
    index: number;
    title: string;
    action: string;
    result: string;
}): string {
    return `
    <div class="workflow-step workflow-step-compact">
      <div class="workflow-step-index">${params.index}</div>
      <div class="workflow-step-body">
        <div class="workflow-step-title">${escapeHtml(params.title)}</div>
        <div class="workflow-step-action">${escapeHtml(params.action)}</div>
        <div class="workflow-step-result">
          <strong>Was dies belegt:</strong> ${escapeHtml(params.result)}
        </div>
      </div>
    </div>
  `;
}
function buildWorkflowResult(step: string, index: number): string {
    const normalized = englishReportControlText(step).toLowerCase();
    if (index === 0 && normalized.includes("complete multipart evidence set")) {
        return "Stellt sicher, dass die Pr\u00FCfperson das vollst\u00E4ndige Paket und nicht nur eine Vorschau oder eine einzelne extrahierte Datei validiert.";
    }
    if (index === 2 &&
        (normalized.includes("canonical package digest") ||
            normalized.includes("package digest") ||
            normalized.includes("multipart composite hash") ||
            normalized.includes("composite hash"))) {
        return "Best\u00E4tigt, dass der erfasste Paket-Hash mit der Paketstruktur und den SHA-256-Werten der Elemente \u00FCbereinstimmt.";
    }
    if (index === 2 &&
        (normalized.includes("multipart composite hash") ||
            normalized.includes("composite hash"))) {
        return "Best\u00E4tigt, dass der erfasste Paketfingerabdruck mit der aufbewahrten Elementstruktur und den Hashwerten \u00FCbereinstimmt.";
    }
    if (normalized.includes("sha")) {
        return "Best\u00E4tigt, dass die aufbewahrte Datei nach ihrer Erfassung nicht ver\u00E4ndert wurde.";
    }
    if (normalized.includes("signature")) {
        return "Validiert die Konsistenz von Signatur und Integrit\u00E4t des erfassten Beweismittelpakets.";
    }
    if (normalized.includes("opentimestamp")) {
        return "Verkn\u00FCpft den Beweismittel-Hash mit einem \u00F6ffentlichen, unabh\u00E4ngig pr\u00FCfbaren Zeitstempelnachweis.";
    }
    if (normalized.includes("timestamp")) {
        return "Unterst\u00FCtzt die Pr\u00FCfung, ob der erfasste Hash sp\u00E4testens zum referenzierten Zeitstempel existierte.";
    }
    if (normalized.includes("custody")) {
        return "Liefert eine chronologische Aufzeichnung des Umgangs mit dem Beweismittel.";
    }
    if (normalized.includes("storage")) {
        return "Zeigt Schutz vor \u00C4nderungen nach der Aufbewahrung an.";
    }
    return "Unterst\u00FCtzt eine strukturierte technische Pr\u00FCfung der Beweismittel.";
}
export function renderForensicIntegrityStatementSection(vm: ReportViewModel): string {
    const compact = vm.presentation.decisions.compactForensicStatement;
    const steps = vm.forensicIntegrityStatement.reviewSteps
        .map((step, i) => renderWorkflowStep({
        index: i + 1,
        title: `Schritt ${i + 1}`,
        action: step,
        result: buildWorkflowResult(step, i),
    }))
        .join("");
    return renderPageSection("Verifizierungsablauf f\u00FCr Pr\u00FCfpersonen", `
      <div class="workflow-page">
        ${renderCallout({
        title: vm.forensicIntegrityStatement.introLead,
        body: vm.forensicIntegrityStatement.introBody,
        tone: "neutral",
    })}

        <div class="workflow-grid">
          <section class="workflow-card workflow-card-checkpoints">
            <div class="workflow-card-title">Verfahrensbezogene Pr\u00FCfpunkte</div>
            ${renderBulletList(vm.forensicIntegrityStatement.includedBulletItems)}
          </section>

          <section class="workflow-card workflow-card-steps">
            <div class="workflow-card-title">Verifizierungsschritte</div>
            <div class="workflow-steps">
              ${steps}
            </div>
          </section>
        </div>

        ${compact
        ? ""
        : renderCallout({
            title: vm.forensicIntegrityStatement.legalNotice.title,
            body: vm.forensicIntegrityStatement.legalNotice.body,
            tone: vm.forensicIntegrityStatement.legalNotice.tone,
        })}

        <div class="workflow-note-block">
          ${renderCallout({
        title: "Hinweis zum Verifizierungsablauf",
        body: vm.forensicIntegrityStatement.note,
        tone: "neutral",
    })}
        </div>
      </div>
    `, { pageBreakBefore: true, className: "workflow-section" });
}
