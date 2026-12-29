import { reviewText } from "./review-hub-copy";

const de = new Map<string, string>([
  ["No deadline", "Keine Frist"],
  ["All deadlines met", "Alle Fristen eingehalten"],
  ["You", "Sie"],
  ["More", "Mehr"],
  ["Observation", "Beobachtung"],
  ["Concern", "Bedenken"],
  ["Request info", "Informationen anfordern"],
  ["Escalation context", "Eskalationskontext"],
  ["Decision rationale", "Entscheidungsgrund"],
  ["Legal hold context", "Kontext der Aufbewahrungssperre"],
  ["Redaction context", "Kontext der Schwärzung"],
  ["Note", "Notiz"],
  ["Decision — first review", "Entscheidung zur Erstprüfung"],
  ["Decision — second review", "Entscheidung zur Zweitprüfung"],
  ["Adjudication outcome", "Ergebnis der Schlichtung"],
  ["First review required", "Erstprüfung erforderlich"],
  ["Second review required", "Zweitprüfung erforderlich"],
  ["The reviews disagree — adjudication needed", "Abweichende Prüfergebnisse – Schlichtung erforderlich"],
  ["Adjudication needed", "Schlichtung erforderlich"],
  ["Review resolved", "Prüfung abgeschlossen"],
  ["Two decisions are needed: yours is recorded first and stays pending until a different reviewer confirms it.", "Zwei Entscheidungen sind erforderlich. Ihre Entscheidung wird zuerst erfasst und bleibt offen, bis eine andere prüfende Person sie bestätigt."],
  ["This is the independent second decision. The reviewer who made the first decision cannot make it.", "Dies ist die unabhängige Zweitentscheidung. Wer die erste Entscheidung getroffen hat, darf die zweite nicht treffen."],
  ["This file type is not previewable here. Open evidence to download it.", "Für diesen Dateityp ist hier keine Vorschau verfügbar. Öffnen Sie das Beweismittel, um die Datei herunterzuladen."],
  ["This workspace's download policy does not allow the original file to be shown.", "Die Downloadrichtlinie dieses Arbeitsbereichs erlaubt keine Anzeige der Originaldatei."],
  ["This record has no stored file to preview.", "Für diesen Datensatz ist keine Datei zur Vorschau gespeichert."],
  ["The preview could not be loaded. Open evidence to view the file.", "Die Vorschau konnte nicht geladen werden. Öffnen Sie das Beweismittel, um die Datei anzusehen."],
  ["Loading preview…", "Vorschau wird geladen…"],
  ["PROOVRA verifies the recorded integrity state of evidence records. It does not independently establish factual truth, authorship, identity, legal admissibility, or evidentiary weight.", "PROOVRA verifiziert den aufgezeichneten Integritätsstatus von Beweisdatensätzen. Inhaltliche Wahrheit, Urheberschaft, Identität, rechtliche Zulässigkeit und Beweiswert werden dadurch nicht unabhängig festgestellt."],
]);

export function inspectorText(label: string, locale: string): string {
  return locale === "de" ? de.get(label) ?? reviewText(label, locale) : label;
}
