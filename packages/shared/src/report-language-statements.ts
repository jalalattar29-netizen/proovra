/** Reviewed canonical report statements, applied only to validation and owned presentation. */
import type { ReportLanguage } from "./report-language.js";
export const GERMAN_REPORT_STATEMENTS: Readonly<Record<string,string>> = {
  "Bitcoin anchoring": "Bitcoin-Verankerung",
  "RFC 3161 timestamp verified": "RFC-3161-Zeitstempel verifiziert",
  "Timestamp token and certificate chain validated; qualified-service status was not independently evaluated.": "Zeitstempeltoken und Zertifikatskette validiert; der Status als qualifizierter Dienst wurde nicht unabhängig bewertet.",
  "This record does not by itself establish authorship, factual truth, pre-PROOVRA history or legal admissibility.": "Dieser Datensatz allein belegt weder Urheberschaft noch Tatsachenwahrheit, Vorgeschichte vor PROOVRA oder rechtliche Zulässigkeit.",
  "Account authentication Verified": "Kontoauthentifizierung Verifiziert",
  "Verification package Verified": "Verifizierungspaket Verifiziert",
  "Pre-PROOVRA provenance": "Herkunft vor PROOVRA",
  "Package completeness": "Paketvollständigkeit",
  "Package signature": "Paketsignatur",
  "Public Verify publication": "Veröffentlichung auf der öffentlichen Verifizierungsseite",
  "PROOVRA custody chain": "PROOVRA-Beweismittelkette",
  "Account identity": "Kontoidentität",
  "What this report is": "Was dieser Bericht ist",
  "What it does not establish": "Was er nicht belegt",
  "Embedded previews are reviewer aids": "Eingebettete Vorschauen dienen als Prüfhilfen",
  "Location metadata was not recorded for this evidence": "Für diesen Beweis wurden keine Standortmetadaten erfasst",
  "Location metadata was recorded incompletely": "Standortmetadaten wurden unvollständig erfasst",
  "Workspace identity": "Arbeitsbereichsidentität",
  "paired with this report": "mit diesem Bericht verknüpft",
  "Not requested": "Nicht angefordert",
  "OpenTimestamps proof pending": "OpenTimestamps-Nachweis ausstehend",
  "Bitcoin attestation recorded": "Bitcoin-Attestierung erfasst",
  "Bitcoin verification pending": "Bitcoin-Prüfung ausstehend",
  "Bitcoin verification temporarily unavailable": "Bitcoin-Prüfung vorübergehend nicht verfügbar",
  "Bitcoin verification failed": "Bitcoin-Prüfung fehlgeschlagen",
  "Verified against the Bitcoin main chain by PROOVRA": "Von PROOVRA gegen die Bitcoin-Hauptkette geprüft",
  "Bitcoin anchoring failed": "Bitcoin-Verankerung fehlgeschlagen",
  "Bitcoin anchoring unavailable": "Bitcoin-Verankerung nicht verfügbar",
  "Submitted to OpenTimestamps calendars; no Bitcoin attestation yet.": "An OpenTimestamps-Kalender übermittelt; noch keine Bitcoin-Attestierung.",
  "Bitcoin attestation recorded; not independently checked when this report was issued": "Bitcoin-Bestätigung erfasst; bei Ausstellung dieses Berichts nicht unabhängig geprüft",
  "Bitcoin anchoring proof could not be read when this report was issued": "Bitcoin-Verankerungsnachweis konnte bei Ausstellung dieses Berichts nicht gelesen werden",
  "The stored OpenTimestamps proof names a Bitcoin block for the recorded evidence digest. It is not independently checked against the Bitcoin main chain until PROOVRA's verifier confirms the block's merkle root.": "Der gespeicherte OpenTimestamps-Nachweis nennt einen Bitcoin-Block für den erfassten Beweis-Digest. Er gilt erst als unabhängig gegen die Bitcoin-Hauptkette geprüft, wenn PROOVRAs Prüfdienst die Merkle-Wurzel des Blocks bestätigt.",
  "PROOVRA proves receipt, the preserved bytes, their integrity and custody from upload onward; it did not observe creation or editing before receipt.": "PROOVRA weist den Empfang, die aufbewahrten Bytes, ihre Integrität und die Beweismittelkette ab dem Upload nach. Erstellung oder Bearbeitung vor dem Empfang wurde nicht beobachtet.",
  "PROOVRA proves receipt, the preserved bytes, their integrity and custody from intake onward; it did not observe creation or editing before receipt, or verify the contributor's identity.": "PROOVRA weist den Empfang, die aufbewahrten Bytes, ihre Integrität und die Beweismittelkette ab Einreichung nach. Erstellung oder Bearbeitung vor dem Empfang wurde nicht beobachtet; die Identität der einreichenden Person wurde nicht verifiziert.",
  "PROOVRA proves receipt, the preserved bytes, their integrity and custody from intake onward; it did not observe how the material was produced on the device or any editing before receipt.": "PROOVRA weist den Empfang, die aufbewahrten Bytes, ihre Integrität und die Beweismittelkette ab Einreichung nach. Die Erstellung des Materials auf dem Gerät oder eine Bearbeitung vor dem Empfang wurden nicht beobachtet.",
  "PROOVRA proves receipt, the preserved bytes, their integrity and custody from intake onward; it did not observe the capture, or how the page was served or altered before it.": "PROOVRA weist den Empfang, die aufbewahrten Bytes, ihre Integrität und die Beweismittelkette ab Einreichung nach. Die Erfassung und die vorherige Auslieferung oder Veränderung der Seite wurden nicht beobachtet.",
  "PROOVRA proves receipt, the preserved bytes, their integrity and custody from intake onward; it did not observe the capture or what produced the on-screen content.": "PROOVRA weist den Empfang, die aufbewahrten Bytes, ihre Integrität und die Beweismittelkette ab Einreichung nach. Die Erfassung und der Ursprung des Bildschirminhalts wurden nicht beobachtet.",
  "PROOVRA proves the preserved bytes, their integrity and custody from intake onward; how the record entered PROOVRA was not recorded, and creation or editing before receipt was not observed.": "PROOVRA weist die aufbewahrten Bytes, ihre Integrität und die Beweismittelkette ab Einreichung nach. Wie der Datensatz zu PROOVRA gelangte, wurde nicht erfasst; Erstellung oder Bearbeitung vor dem Empfang wurde nicht beobachtet."
};
export function reportLanguageStatement(english:string,locale:ReportLanguage="en"):string {
 if(locale!=="de")return english;
 const result=GERMAN_REPORT_STATEMENTS[english.replace(/\s+/g," ").trim()];
 if(result===undefined)throw new Error("Unreviewed canonical report statement");return result;
}
