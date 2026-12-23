import { conditionSourceLabel } from "@proovra/shared";
import { HOME_OPERATIONS_SOURCE_IDS } from "../components/home-experience/operations-condition-map";
import type { ExecutiveSummary } from "../components/home-experience/home-view-model";

// Only the view model's application-owned summary copy enters this formatter.
// Evidence titles, reasons written by people, identifiers and URLs do not.
const COPY: Record<string, string> = {
  "Critical": "Kritisch", "Action required": "Handlung nötig", "Needs attention": "Prüfung nötig", "Healthy": "In Ordnung", "Getting started": "Erste Schritte",
  "Start your first evidence workflow": "Starten Sie Ihren ersten Beweisablauf",
  "Capture evidence, create a case, generate a report, and share verification — this summary becomes live workspace health as you work.": "Erfassen Sie Beweismittel, erstellen Sie einen Fall und einen Bericht und teilen Sie die Verifizierung. Diese Übersicht zeigt dabei den aktuellen Zustand Ihres Arbeitsbereichs.",
  "Capture your first evidence record.": "Erfassen Sie Ihr erstes Beweismittel.", "Capture evidence": "Beweismittel erfassen",
  "Workspace is healthy": "Arbeitsbereich in Ordnung", "Workspace needs review": "Arbeitsbereich prüfen",
  "Evidence, reports, packages, and verification are operating normally.": "Beweismittel, Berichte, Pakete und Verifizierung funktionieren regulär.",
  "Operational signals need review.": "Betriebsmeldungen müssen geprüft werden.",
  "Record limit reached": "Datensatzlimit erreicht", "Storage limit reached": "Speicherlimit erreicht", "Storage is close to its limit": "Speicher fast voll",
  "Failed timestamping weakens time-based evidence confidence for these records.": "Fehlgeschlagene Zeitstempel schwächen den zeitbezogenen Nachweis für diese Datensätze.",
  "Open the affected records and review their timestamp state.": "Öffnen Sie die betroffenen Datensätze und prüfen Sie deren Zeitstempelstatus.",
  "Open affected records": "Betroffene öffnen", "Review escalated": "Prüfung eskaliert", "Identity security condition": "Meldung zur Anmeldesicherheit",
  "New captures are blocked until space is freed or the plan is topped up.": "Neue Erfassungen sind gesperrt, bis Speicher freigegeben oder der Tarif erweitert wird.",
  "Manage storage or upgrade before capturing more evidence.": "Verwalten Sie den Speicher oder erweitern Sie den Tarif vor weiteren Erfassungen.",
  "View plan": "Tarif ansehen", "Manage storage": "Speicher verwalten",
  "Add an evidence credit or upgrade before capturing more evidence.": "Fügen Sie ein Beweismittelguthaben hinzu oder erweitern Sie den Tarif vor weiteren Erfassungen.",
  "Blockchain anchoring cannot be retried for these records — they will stay unanchored.": "Die Blockchain-Verankerung kann für diese Datensätze nicht wiederholt werden. Sie bleiben unverankert.",
  "Open each failure to decide how to document the gap.": "Öffnen Sie jeden Fehler und entscheiden Sie, wie die Lücke dokumentiert wird.",
  "These records may not be ready for trusted reports or external verification.": "Diese Datensätze sind möglicherweise noch nicht für verlässliche Berichte oder eine externe Verifizierung bereit.",
  "Review each flagged record's integrity verdict.": "Prüfen Sie das Integritätsergebnis jedes markierten Datensatzes.", "Review integrity": "Integrität prüfen",
  "External evidence is not part of the trusted record until you review it.": "Extern eingereichte Beweismittel werden erst nach Ihrer Prüfung Teil des verlässlichen Datensatzes.",
  "Review and accept or return each submission.": "Prüfen Sie jede Einreichung und nehmen Sie sie an oder geben Sie sie zurück.", "Review submissions": "Einreichungen prüfen",
  "Verification packages are needed for portable external review of reported evidence.": "Verifizierungspakete ermöglichen die unabhängige externe Prüfung von Beweismitteln mit Bericht.",
  "Complete the missing packages from the reports surface.": "Erstellen Sie die fehlenden Pakete auf der Berichtsseite.", "Complete packages": "Pakete erstellen",
  "These matters have gaps or missing deliverables in their evidence chain.": "Bei diesen Fällen bestehen Lücken oder fehlende Ergebnisse in der Beweiskette.",
  "Open each matter and complete its report, package, or review work.": "Öffnen Sie jeden Fall und vervollständigen Sie Bericht, Paket oder Prüfung.", "Open matters": "Fälle öffnen",
  "Uploads may be blocked if the workspace reaches its storage limit.": "Uploads können gesperrt werden, wenn der Arbeitsbereich sein Speicherlimit erreicht.",
  "Free space or extend storage before it runs out.": "Geben Sie Speicher frei oder erweitern Sie ihn rechtzeitig.",
  "Bitcoin anchoring can take time, but long-pending proofs should be checked.": "Die Bitcoin-Verankerung kann dauern. Prüfen Sie jedoch Nachweise, die lange ausstehen.",
  "Review the anchoring status of the pending records.": "Prüfen Sie den Verankerungsstatus der ausstehenden Datensätze.", "Review anchoring": "Verankerung prüfen",
  "These records already have report output available for download or review.": "Für diese Datensätze steht bereits ein Bericht zum Herunterladen oder Prüfen bereit.",
  "Open report production to download or share them.": "Öffnen Sie die Berichte, um sie herunterzuladen oder zu teilen.", "Open reports": "Berichte öffnen",
  "Create an intake link to request evidence": "Fordern Sie Beweismittel über einen Eingangslink an",
  "Evidence from clients, witnesses, or sources arrives tracked and reviewable.": "Beweismittel von Kunden, Zeugen oder Quellen gehen nachvollziehbar und prüfbar ein.",
  "Create a secure intake link and send it to your contributor.": "Erstellen Sie einen sicheren Eingangslink und senden Sie ihn an die einreichende Person.", "Create link": "Link erstellen",
  "Plan your next capture, or add an evidence credit or upgrade.": "Planen Sie die nächste Erfassung oder fügen Sie Beweismittelguthaben hinzu beziehungsweise erweitern Sie den Tarif.",
};
const conditionLabels = new Map(HOME_OPERATIONS_SOURCE_IDS.map(id => [conditionSourceLabel("en", id), conditionSourceLabel("de", id)]));
function ownedText(text: string): string {
  if (COPY[text]) return COPY[text];
  const condition = conditionLabels.get(text); if (condition) return condition;
  const patterns: [RegExp, (...args: string[]) => string][] = [
    [/^(\d+) TSA timestamps? failed$/, n => `${n} TSA-Zeitstempel fehlgeschlagen`],
    [/^(\d+) anchoring failures? are terminal$/, n => `${n} endgültige Verankerungsfehler`],
    [/^(\d+) records? need integrity review$/, n => `${n} ${n === "1" ? "Datensatz erfordert" : "Datensätze erfordern"} eine Integritätsprüfung`],
    [/^(\d+) submissions? waiting for review$/, n => `${n} ${n === "1" ? "Einreichung wartet" : "Einreichungen warten"} auf Prüfung`],
    [/^(\d+) packages? (?:is|are) missing$/, n => `${n} ${n === "1" ? "Paket fehlt" : "Pakete fehlen"}`],
    [/^(\d+) matters? needs? evidence work$/, n => `${n} ${n === "1" ? "Fall erfordert" : "Fälle erfordern"} weitere Beweisarbeit`],
    [/^(\d+) of (\d+) records used$/, (n, cap) => `${n} von ${cap} Datensätzen genutzt`],
    [/^(\d+) OTS proofs? (?:is|are) still pending$/, n => `${n} ${n === "1" ? "OTS-Nachweis steht" : "OTS-Nachweise stehen"} noch aus`],
    [/^(\d+) reports? (?:is|are) ready to share$/, n => `${n} ${n === "1" ? "Bericht ist" : "Berichte sind"} zum Teilen bereit`],
    [/^All (\d+) records? your plan includes are in use, so a new capture cannot be sealed\.$/, n => `Alle ${n} im Tarif enthaltenen Datensätze sind belegt. Eine neue Erfassung kann daher nicht versiegelt werden.`],
    [/^(\d+) records? left on your plan; captures beyond that are refused\.$/, n => `Im Tarif sind noch ${n} Datensätze verfügbar. Weitere Erfassungen werden abgelehnt.`],
    [/^(\d+) records? are not signed yet — signing completes their integrity chain\.$/, n => `${n} Datensätze sind noch nicht signiert. Die Signatur vervollständigt ihre Integritätskette.`],
  ];
  for (const [pattern, format] of patterns) { const m = text.match(pattern); if (m) return format(...m.slice(1)); }
  return text;
}
export function homeExecutiveCopy(summary: ExecutiveSummary, locale: string): ExecutiveSummary {
  if (locale !== "de") return summary;
  // Translate the whole onboarding sentence first; then owned cause/consequence parts.
  const sentence = COPY[summary.summarySentence] ?? summary.summarySentence.split(" — ").map(ownedText).join(" — ");
  return {...summary, statusLabel: ownedText(summary.statusLabel), summaryTitle: ownedText(summary.summaryTitle), summarySentence: sentence,
    actionLabel: summary.actionLabel ? ownedText(summary.actionLabel) : null,
    recommendedAction: summary.recommendedAction ? ownedText(summary.recommendedAction) : null,
    secondarySignals: summary.secondarySignals.map(ownedText)};
}
