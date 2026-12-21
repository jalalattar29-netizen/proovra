// GENERATED: source-bound German display literals; original record expressions stay unchanged.
import { ReportViewModel } from "../../types.js";
import { renderCallout, renderKeyValueGrid, renderPageSection } from "../ui.js";
export function renderCertificationsSection(vm: ReportViewModel): string {
    if (!vm.certifications.hasAny) {
        return "";
    }
    return renderPageSection("Bescheinigung und Best\u00E4tigung", `
      ${renderCallout({
        title: "Umfang der Bescheinigung",
        body: "Dieser Abschnitt erfasst beigef\u00FCgte Erkl\u00E4rungen von Unterlagenverantwortlichen oder qualifizierten Personen, die mit den Berichtsdaten aufbewahrt werden. Diese Erkl\u00E4rungen sind von den kryptografischen Integrit\u00E4tskontrollen des Systems getrennt. Sie sind gemeinsam zu lesen und ersetzen einander nicht.",
        tone: "neutral",
    })}

      ${vm.certificationBlocks
        .map((block) => `
            ${renderCallout(block.callout)}
            ${renderKeyValueGrid(block.rows)}
          `)
        .join("")}
    `, { pageBreakBefore: true });
}
